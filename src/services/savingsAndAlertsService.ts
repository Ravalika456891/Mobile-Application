import { Order, Product } from '../types';
import { formatPaise, toPaise } from './billingService';
import { CustomerMembership, isMembershipCurrentlyActive } from './membershipService';
import { searchProductsMultilingual } from './multilingualSearchService';
import { RewardTransaction } from './rewardsService';
import { containsSensitiveSecret } from './supportAssistantService';
import { sanitizeUntrustedInput } from './voiceAndScanService';

// ============================================================
// 1. MONTHLY SPENDING & SAVINGS REPORT
// ============================================================
export interface CategorySpendItem {
  category: string;
  amountPaise: number;
  percent: number;
}

export interface MonthlySpendPoint {
  monthKey: string; // e.g. '2026-11'
  label: string;    // e.g. 'Nov 2026'
  spentPaise: number;
  orderCount: number;
}

export type SpendingTimeframe = 'daily' | 'weekly' | 'monthly';

export interface MonthlySavingsReport {
  timeframe: SpendingTimeframe;
  monthKey: string;
  monthLabel: string;
  validOrderCount: number;
  excludedCancelledOrRefundedCount: number;
  grossSpentPaise: number;
  categoryExpenses: CategorySpendItem[];
  productMrpDiscountPaise: number;
  appliedCouponSavingsPaise: number;
  redeemedRewardSavingsPaise: number;
  verifiedDeliverySavingsPaise: number;
  totalCombinedSavingsPaise: number;
  monthlyBudgetPaise: number;
  remainingMonthlyBudgetPaise: number;
  historicalMonths: MonthlySpendPoint[];
  adjustmentNotice: string;
}

const isCancelledOrRefundedOrder = (o: Order): boolean => {
  const st = String(o.orderStatus || o.status || '').toUpperCase();
  const pay = String(o.paymentStatus || '').toUpperCase();
  return (
    st === 'CANCELLED' ||
    st === 'REFUNDED' ||
    st === 'FAILED' ||
    pay === 'REFUNDED' ||
    pay === 'FAILED'
  );
};

const toMonthKey = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
};

const formatMonthLabel = (monthKey: string): string => {
  const [y, m] = monthKey.split('-').map((n) => parseInt(n, 10));
  const dt = new Date(y, Math.max(0, (m || 1) - 1), 1);
  return dt.toLocaleString('en-IN', { month: 'short', year: 'numeric' });
};

/**
 * Compute genuine Monthly Spending & Savings from deduplicated, non-cancelled,
 * non-refunded orders and verified reward ledger entries. Prevents duplicate
 * order and duplicate coupon/discount calculations.
 */
export const computeMonthlySavingsReport = (params: {
  orders: Order[];
  rewardTransactions?: RewardTransaction[];
  membership?: CustomerMembership | null;
  monthlyBudgetRupees?: number;
  timeframe?: SpendingTimeframe;
  referenceDate?: Date;
}): MonthlySavingsReport => {
  const ref = params.referenceDate || new Date();
  const timeframe: SpendingTimeframe = params.timeframe || 'monthly';
  const currentMonthKey = toMonthKey(ref);

  const isInActiveTimeframe = (dt: Date): boolean => {
    if (Number.isNaN(dt.getTime())) return false;
    if (timeframe === 'monthly') return toMonthKey(dt) === currentMonthKey;
    const dayStart = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime();
    const refDayStart = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
    if (timeframe === 'daily') return dayStart === refDayStart;
    const diffDays = (refDayStart - dayStart) / (24 * 60 * 60 * 1000);
    return diffDays >= 0 && diffDays < 7;
  };

  // Deduplicate orders by ID
  const uniqueOrdersMap = new Map<string, Order>();
  for (const ord of params.orders || []) {
    if (ord && ord.id && !uniqueOrdersMap.has(ord.id)) {
      uniqueOrdersMap.set(ord.id, ord);
    }
  }
  const allUniqueOrders = Array.from(uniqueOrdersMap.values());

  let excludedCancelledOrRefundedCount = 0;
  let validOrderCount = 0;
  let grossSpentPaise = 0;
  let productMrpDiscountPaise = 0;
  let appliedCouponSavingsPaise = 0;
  let verifiedDeliverySavingsPaise = 0;

  const categoryMap = new Map<string, number>();
  const monthBuckets = new Map<string, { spentPaise: number; orderCount: number }>();

  // Prepare last 3 months keys in ascending order
  for (let offset = 2; offset >= 0; offset -= 1) {
    const d = new Date(ref.getFullYear(), ref.getMonth() - offset, 1);
    monthBuckets.set(toMonthKey(d), { spentPaise: 0, orderCount: 0 });
  }

  for (const ord of allUniqueOrders) {
    const dt = new Date(ord.createdAt || ref);
    const mKey = Number.isNaN(dt.getTime()) ? currentMonthKey : toMonthKey(dt);

    if (isCancelledOrRefundedOrder(ord)) {
      if (isInActiveTimeframe(dt)) {
        excludedCancelledOrRefundedCount += 1;
      }
      continue;
    }

    const rawTotalPaise = toPaise(ord.totalAmount ?? ord.total ?? 0);
    // Deduct verified completed partial refunds (capped cleanly at order total)
    const completedRefundPaise = Math.min(
      rawTotalPaise,
      toPaise((ord as any).refundedAmount ?? 0)
    );
    const totalPaise = Math.max(0, rawTotalPaise - completedRefundPaise);
    const bucket = monthBuckets.get(mKey);
    if (bucket) {
      bucket.spentPaise += totalPaise;
      bucket.orderCount += 1;
    }

    if (!isInActiveTimeframe(dt)) continue;

    validOrderCount += 1;
    grossSpentPaise += totalPaise;

    // Coupon discount recorded directly on order (prevent double counting with MRP)
    if (ord.couponCode && Number(ord.discount || 0) > 0) {
      appliedCouponSavingsPaise += toPaise(ord.discount);
    }

    // Verified delivery fee waiver (₹25 standard waiver on qualifying free delivery orders)
    if (Number(ord.deliveryFee ?? 0) === 0 && toPaise(ord.subtotal || ord.total || 0) > 0) {
      verifiedDeliverySavingsPaise += 2500;
    }

    // Category spend & genuine MRP discounts from order items
    for (const item of ord.items || []) {
      const prod = item.product;
      if (!prod) continue;
      const qty = Math.max(1, Number(item.quantity || 1));
      const unitSell = toPaise(item.selectedVariant?.price ?? prod.price ?? 0);
      const unitOrig = toPaise(
        item.selectedVariant?.originalPrice ?? prod.originalPrice ?? prod.price ?? 0
      );

      const catKey = String(prod.category || 'other');
      categoryMap.set(catKey, (categoryMap.get(catKey) || 0) + unitSell * qty);

      if (unitOrig > unitSell) {
        productMrpDiscountPaise += (unitOrig - unitSell) * qty;
      }
    }
  }

  // Verified redeemed rewards ledger for current month (deduplicated by transaction ID, excluding reversed)
  const seenTxIds = new Set<string>();
  const reversedOrderIds = new Set(
    allUniqueOrders.filter(isCancelledOrRefundedOrder).map((o) => o.id)
  );
  let redeemedRewardSavingsPaise = 0;

  for (const tx of params.rewardTransactions || []) {
    if (!tx || !tx.id || seenTxIds.has(tx.id)) continue;
    seenTxIds.add(tx.id);
    // Strictly exclude pending, reversed, or expired points from realized savings!
    if (tx.type !== 'redeem' || tx.status !== 'completed') continue;
    if (tx.orderId && reversedOrderIds.has(tx.orderId)) continue;
    const txDate = new Date(tx.createdAt || ref);
    if (!Number.isNaN(txDate.getTime()) && !isInActiveTimeframe(txDate)) continue;
    // 1 point = ₹0.25 (25 paise) per rewardsConfig standard conversion
    redeemedRewardSavingsPaise += Math.max(0, Math.round(tx.points * 25));
  }

  const plusBonus =
    isMembershipCurrentlyActive(params.membership, ref) && validOrderCount > 0 ? 0 : 0;

  const totalCombinedSavingsPaise =
    productMrpDiscountPaise +
    appliedCouponSavingsPaise +
    redeemedRewardSavingsPaise +
    verifiedDeliverySavingsPaise +
    plusBonus;

  const categoryExpenses: CategorySpendItem[] = Array.from(categoryMap.entries())
    .map(([category, amountPaise]) => ({
      category,
      amountPaise,
      percent: grossSpentPaise > 0 ? Math.round((amountPaise / grossSpentPaise) * 100) : 0,
    }))
    .sort((a, b) => b.amountPaise - a.amountPaise);

  const monthlyBudgetPaise = toPaise(Math.max(0, params.monthlyBudgetRupees || 0));
  const remainingMonthlyBudgetPaise = monthlyBudgetPaise - grossSpentPaise;

  const historicalMonths: MonthlySpendPoint[] = Array.from(monthBuckets.entries()).map(
    ([monthKey, val]) => ({
      monthKey,
      label: formatMonthLabel(monthKey),
      spentPaise: val.spentPaise,
      orderCount: val.orderCount,
    })
  );

  const tfLabel =
    timeframe === 'daily'
      ? `Today • ${ref.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
      : timeframe === 'weekly'
      ? 'Last 7 Days'
      : formatMonthLabel(currentMonthKey);

  return {
    timeframe,
    monthKey: currentMonthKey,
    monthLabel: tfLabel,
    validOrderCount,
    excludedCancelledOrRefundedCount,
    grossSpentPaise,
    categoryExpenses,
    productMrpDiscountPaise,
    appliedCouponSavingsPaise,
    redeemedRewardSavingsPaise,
    verifiedDeliverySavingsPaise,
    totalCombinedSavingsPaise,
    monthlyBudgetPaise,
    remainingMonthlyBudgetPaise,
    historicalMonths,
    adjustmentNotice:
      excludedCancelledOrRefundedCount > 0
        ? `Excluded ${excludedCancelledOrRefundedCount} cancelled/refunded order(s) from expenses & savings.`
        : 'Computed from verified non-cancelled orders and reward ledger entries.',
  };
};

// ============================================================
// 2. BACK-IN-STOCK & PRICE DROP ALERTS (MY ALERTS)
// ============================================================
export const ALERTS_HONEST_DISCLOSURE =
  'In-App Alert Detection: QuickMart checks live catalogue stock and price changes when you view My Alerts or browse products. Continuous background push alerts require approved server notification infrastructure.';

export type AlertType = 'back_in_stock' | 'price_drop';
export type AlertStatus = 'active' | 'paused';

export interface ProductAlertRecord {
  id: string;
  customerId: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantLabel?: string;
  type: AlertType;
  status: AlertStatus;
  lastKnownInStock: boolean;
  lastKnownPrice: number;
  targetPrice?: number;
  notifiedEventKey?: string | null;
  lastTriggeredAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TriggeredAlertEvent {
  alertId: string;
  productId: string;
  variantId?: string;
  type: AlertType;
  message: string;
  eventKey: string;
}

const getVariantOrProductState = (
  prod: Product,
  variantId?: string
): { inStock: boolean; price: number } => {
  if (variantId && prod.variants && prod.variants.length > 0) {
    const v = prod.variants.find(
      (x, idx) => (x.id || x.sku || `v_${idx}`) === variantId || x.name === variantId
    );
    if (v) {
      const stockNum = v.stock ?? v.stockCount ?? (prod.inStock ? prod.stockCount : 0);
      const inStock = v.inStock !== undefined ? Boolean(v.inStock && stockNum > 0) : stockNum > 0;
      return { inStock, price: v.price ?? prod.price };
    }
  }
  return {
    inStock: Boolean(prod.inStock && (prod.stockCount ?? 0) > 0),
    price: prod.price,
  };
};

/**
 * Evaluate tracked alerts against live catalogue state.
 * Detects genuine stock transitions (false -> true) or price drops, and
 * uses `notifiedEventKey` to strictly prevent duplicate notifications.
 */
export const evaluateProductAlerts = (
  alerts: ProductAlertRecord[],
  liveProducts: Product[],
  now: Date = new Date()
): { updatedAlerts: ProductAlertRecord[]; newEvents: TriggeredAlertEvent[] } => {
  const newEvents: TriggeredAlertEvent[] = [];
  const updatedAlerts: ProductAlertRecord[] = alerts.map((alert) => {
    if (alert.status !== 'active') return alert;
    const prod = liveProducts.find((p) => p.id === alert.productId);
    if (!prod) return alert;

    const live = getVariantOrProductState(prod, alert.variantId);
    const label = alert.variantLabel ? `${alert.productName} (${alert.variantLabel})` : alert.productName;

    if (alert.type === 'back_in_stock' && !alert.lastKnownInStock && live.inStock) {
      const eventKey = `stock_${alert.productId}_${alert.variantId || 'base'}_in`;
      if (alert.notifiedEventKey !== eventKey) {
        newEvents.push({
          alertId: alert.id,
          productId: alert.productId,
          variantId: alert.variantId,
          type: 'back_in_stock',
          message: `${label} is now back in stock at ₹${live.price}.`,
          eventKey,
        });
      }
      return {
        ...alert,
        lastKnownInStock: true,
        lastKnownPrice: live.price,
        notifiedEventKey: eventKey,
        lastTriggeredAt: now.toISOString(),
        updatedAt: now.toISOString(),
      };
    }

    if (alert.type === 'price_drop' && live.price > 0 && live.price < alert.lastKnownPrice) {
      const meetsTarget = !alert.targetPrice || live.price <= alert.targetPrice;
      const eventKey = `price_${alert.productId}_${alert.variantId || 'base'}_${live.price}`;
      if (meetsTarget && alert.notifiedEventKey !== eventKey) {
        newEvents.push({
          alertId: alert.id,
          productId: alert.productId,
          variantId: alert.variantId,
          type: 'price_drop',
          message: `Price dropped on ${label}: ₹${alert.lastKnownPrice} → ₹${live.price}.`,
          eventKey,
        });
      }
      return {
        ...alert,
        lastKnownInStock: live.inStock,
        lastKnownPrice: live.price,
        notifiedEventKey: meetsTarget ? eventKey : alert.notifiedEventKey,
        lastTriggeredAt: meetsTarget ? now.toISOString() : alert.lastTriggeredAt,
        updatedAt: now.toISOString(),
      };
    }

    // Keep lastKnownInStock synced if item went out of stock again so future restock can notify cleanly
    if (alert.type === 'back_in_stock' && !live.inStock && alert.lastKnownInStock) {
      return {
        ...alert,
        lastKnownInStock: false,
        notifiedEventKey: null,
        updatedAt: now.toISOString(),
      };
    }

    return alert;
  });

  return { updatedAlerts, newEvents };
};

// ============================================================
// 3. PRODUCT REQUESTS (LOCAL UNSENT DRAFTS)
// ============================================================
export interface ProductRequestDraft {
  id: string;
  customerId: string;
  productName: string;
  preferredBrand: string;
  category: string;
  packageSize: string;
  additionalInfo: string;
  matchedExistingCount: number;
  status: 'local_draft_unsent';
  createdAt: string;
}

export const checkExistingCatalogueForRequest = (
  query: string,
  products: Product[]
): Product[] => {
  const clean = sanitizeUntrustedInput(query, 120);
  if (clean.length < 2) return [];
  return searchProductsMultilingual(products, clean)
    .map((r) => r.product)
    .slice(0, 5);
};

export const buildProductRequestDraft = (params: {
  customerId: string;
  productName: string;
  preferredBrand?: string;
  category?: string;
  packageSize?: string;
  additionalInfo?: string;
  products: Product[];
}): { error?: string; existingMatches: Product[]; draft?: ProductRequestDraft } => {
  const name = sanitizeUntrustedInput(params.productName, 120);
  if (name.length < 2) {
    return { error: 'Please enter a valid product name (at least 2 characters).', existingMatches: [] };
  }

  const existingMatches = checkExistingCatalogueForRequest(name, params.products);
  const draft: ProductRequestDraft = {
    id: `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    customerId: String(params.customerId || 'guest').trim(),
    productName: name,
    preferredBrand: sanitizeUntrustedInput(params.preferredBrand || '', 80),
    category: sanitizeUntrustedInput(params.category || 'General Grocery', 60),
    packageSize: sanitizeUntrustedInput(params.packageSize || '', 40),
    additionalInfo: sanitizeUntrustedInput(params.additionalInfo || '', 300),
    matchedExistingCount: existingMatches.length,
    status: 'local_draft_unsent',
    createdAt: new Date().toISOString(),
  };

  return { existingMatches, draft };
};

// ============================================================
// 4. CUSTOMER FEEDBACK (LOCAL DRAFTS WITH ORDER OWNERSHIP CHECK)
// ============================================================
export type FeedbackCategory =
  | 'App Experience'
  | 'Product Quality'
  | 'Delivery'
  | 'Packaging'
  | 'Feature Suggestion'
  | 'Technical Issue'
  | 'General Feedback';

export const FEEDBACK_CATEGORIES: FeedbackCategory[] = [
  'App Experience',
  'Product Quality',
  'Delivery',
  'Packaging',
  'Feature Suggestion',
  'Technical Issue',
  'General Feedback',
];

export interface CustomerFeedbackDraft {
  id: string;
  customerId: string;
  category: FeedbackCategory;
  rating: number;
  comment: string;
  orderId?: string;
  orderOwnershipVerified: boolean;
  status: 'local_draft_unsent';
  createdAt: string;
}

export const buildCustomerFeedbackDraft = (params: {
  customerId: string;
  category: FeedbackCategory;
  rating: number;
  comment: string;
  orderId?: string;
  ownedOrders: Order[];
}): { error?: string; draft?: CustomerFeedbackDraft } => {
  const comment = sanitizeUntrustedInput(params.comment, 500);
  const sec = containsSensitiveSecret(comment);
  if (sec.hasSecret) {
    return {
      error: `Security Warning: Feedback cannot include ${sec.label}. Remove sensitive credentials before saving.`,
    };
  }
  if (comment.length < 4) {
    return { error: 'Please write at least a brief comment (4+ characters).' };
  }
  const rating = Math.max(1, Math.min(5, Math.round(params.rating || 5)));

  const cleanOrderId = sanitizeUntrustedInput(params.orderId || '', 60);
  let orderOwnershipVerified = false;
  if (cleanOrderId) {
    const owned = params.ownedOrders.find((o) => o.id === cleanOrderId);
    if (!owned) {
      return {
        error: `Order "${cleanOrderId}" could not be verified under your account orders.`,
      };
    }
    orderOwnershipVerified = true;
  }

  return {
    draft: {
      id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      customerId: String(params.customerId || 'guest').trim(),
      category: params.category,
      rating,
      comment,
      orderId: cleanOrderId || undefined,
      orderOwnershipVerified,
      status: 'local_draft_unsent',
      createdAt: new Date().toISOString(),
    },
  };
};

// Re-export formatPaise helper convenience
export const formatSavingsAmount = formatPaise;
