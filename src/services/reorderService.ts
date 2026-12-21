import { Order, Product } from '../types';
import { BILLING_CONFIG, toPaise } from './billingService';
import { KitchenInventoryItem, evaluateInventoryStatus } from './kitchenService';

export type ReorderAvailability = 'in_stock' | 'out_of_stock' | 'discontinued';

export interface ReorderRecommendation {
  productId: string;
  productName: string;
  productImage?: string;
  category: string;
  subcategory?: string;
  weightOrSize?: string;
  purchaseCount: number;
  lastPurchasedAt: string; // YYYY-MM-DD
  daysSinceLastPurchase: number;
  lastPurchasedQty: number;
  estimatedCadenceDays: number | null; // null if < 2 completed orders
  previousPriceRupees: number;
  currentPriceRupees: number | null;
  priceDeltaRupees: number; // positive = increased, negative = decreased
  availability: ReorderAvailability;
  liveProduct: Product | null;
  suggestedAlternative: Product | null;
  lowInKitchen: boolean;
  needsReplenishment: boolean;
  suggestionReason: string;
}

export interface ReorderValidationResult {
  validItems: { product: Product; quantity: number; priceChanged: boolean; previousPrice: number }[];
  skippedUnavailable: { productName: string; reason: 'out_of_stock' | 'discontinued' }[];
  priceChanges: { productName: string; previousPrice: number; currentPrice: number }[];
}

const isCompletedOrder = (order: Order): boolean => {
  const st = String(order.orderStatus || order.status || '').toUpperCase();
  return st === 'DELIVERED' || st === 'COMPLETED';
};

const findAvailableAlternative = (
  category: string,
  subcategory: string | undefined,
  excludedProductId: string,
  liveProducts: Product[]
): Product | null => {
  const candidates = liveProducts.filter(
    (p) =>
      p.id !== excludedProductId &&
      p.inStock &&
      (p.stockCount ?? 0) > 0 &&
      !(p as any).prescriptionRequired &&
      String(p.category) !== 'pharmacy-healthcare' &&
      String(p.category) !== 'pharmacy' &&
      (p.subcategory === subcategory || String(p.category) === category)
  );
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const subA = a.subcategory === subcategory ? 1 : 0;
    const subB = b.subcategory === subcategory ? 1 : 0;
    if (subA !== subB) return subB - subA;
    return a.price - b.price;
  });
  return candidates[0];
};

/**
 * Deterministically build Smart Reorder (Buy Again) recommendations from completed orders,
 * live catalogue prices/stock, and My Kitchen inventory status.
 */
export const buildReorderRecommendations = (params: {
  orders: Order[];
  liveProducts: Product[];
  kitchenItems?: KitchenInventoryItem[];
  referenceDate?: Date;
}): ReorderRecommendation[] => {
  const refDate = params.referenceDate || new Date();
  const refUtc = Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate());

  const liveMap = new Map<string, Product>();
  params.liveProducts.forEach((p) => liveMap.set(p.id, p));

  const lowKitchenProductIds = new Set<string>();
  const lowKitchenNames = new Set<string>();
  (params.kitchenItems || []).forEach((item) => {
    const ev = evaluateInventoryStatus(item, refDate);
    if (ev.stockStatus === 'running_low' || ev.stockStatus === 'out_of_stock') {
      if (item.productId) lowKitchenProductIds.add(item.productId);
      lowKitchenNames.add(item.productName.toLowerCase());
    }
  });

  interface Agg {
    productId: string;
    productName: string;
    productImage?: string;
    category: string;
    subcategory?: string;
    weightOrSize?: string;
    dates: number[]; // UTC ms sorted desc
    lastQty: number;
    lastPrice: number;
  }

  const aggMap = new Map<string, Agg>();
  const completedOrders = params.orders.filter(isCompletedOrder);

  for (const order of completedOrders) {
    const d = order.createdAt ? new Date(order.createdAt) : refDate;
    const orderUtc = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

    for (const item of order.items || []) {
      const prod = item.product;
      if (!prod?.id) continue;
      // Do not auto-recommend prescription medicines in smart reorder
      if ((prod as any).prescriptionRequired || String(prod.category) === 'pharmacy-healthcare') {
        continue;
      }

      const existing = aggMap.get(prod.id);
      const qty = Math.max(1, Number(item.quantity || 1));
      const price = Number(prod.price || 0);

      if (!existing) {
        aggMap.set(prod.id, {
          productId: prod.id,
          productName: prod.name,
          productImage: prod.image,
          category: String(prod.category || ''),
          subcategory: prod.subcategory,
          weightOrSize: prod.weightOrSize,
          dates: [orderUtc],
          lastQty: qty,
          lastPrice: price,
        });
      } else {
        existing.dates.push(orderUtc);
        if (orderUtc >= Math.max(...existing.dates)) {
          existing.lastQty = qty;
          existing.lastPrice = price;
        }
      }
    }
  }

  const recommendations: ReorderRecommendation[] = [];

  for (const agg of aggMap.values()) {
    agg.dates.sort((a, b) => b - a);
    const latestUtc = agg.dates[0];
    const lastPurchasedAt = new Date(latestUtc).toISOString().slice(0, 10);
    const daysSinceLastPurchase = Math.max(
      0,
      Math.round((refUtc - latestUtc) / (1000 * 60 * 60 * 24))
    );

    // Compute average purchasing cadence only when >= 2 completed purchases exist
    let estimatedCadenceDays: number | null = null;
    if (agg.dates.length >= 2) {
      let totalGapDays = 0;
      for (let i = 0; i < agg.dates.length - 1; i += 1) {
        totalGapDays += Math.max(1, Math.round((agg.dates[i] - agg.dates[i + 1]) / (1000 * 60 * 60 * 24)));
      }
      estimatedCadenceDays = Math.max(1, Math.round(totalGapDays / (agg.dates.length - 1)));
    }

    const live = liveMap.get(agg.productId) || null;
    let availability: ReorderAvailability = 'discontinued';
    if (live) {
      availability = live.inStock && (live.stockCount ?? 0) > 0 ? 'in_stock' : 'out_of_stock';
    }

    const currentPriceRupees = live ? live.price : null;
    const priceDeltaRupees =
      currentPriceRupees !== null ? Math.round((currentPriceRupees - agg.lastPrice) * 100) / 100 : 0;

    const lowInKitchen =
      lowKitchenProductIds.has(agg.productId) ||
      lowKitchenNames.has(agg.productName.toLowerCase());

    const cadenceDue =
      estimatedCadenceDays !== null &&
      daysSinceLastPurchase >= Math.floor(estimatedCadenceDays * 0.85);

    const needsReplenishment = lowInKitchen || cadenceDue;

    let suggestionReason = `Ordered ${agg.dates.length}x • Last on ${lastPurchasedAt}`;
    if (lowInKitchen) {
      suggestionReason = 'Running low or out in My Kitchen';
    } else if (cadenceDue && estimatedCadenceDays) {
      suggestionReason = `Usually reordered every ~${estimatedCadenceDays} days`;
    }

    const suggestedAlternative =
      availability !== 'in_stock'
        ? findAvailableAlternative(agg.category, agg.subcategory, agg.productId, params.liveProducts)
        : null;

    recommendations.push({
      productId: agg.productId,
      productName: live?.name || agg.productName,
      productImage: live?.image || agg.productImage,
      category: String(live?.category || agg.category),
      subcategory: live?.subcategory || agg.subcategory,
      weightOrSize: live?.weightOrSize || agg.weightOrSize,
      purchaseCount: agg.dates.length,
      lastPurchasedAt,
      daysSinceLastPurchase,
      lastPurchasedQty: agg.lastQty,
      estimatedCadenceDays,
      previousPriceRupees: agg.lastPrice,
      currentPriceRupees,
      priceDeltaRupees,
      availability,
      liveProduct: live,
      suggestedAlternative,
      lowInKitchen,
      needsReplenishment,
      suggestionReason,
    });
  }

  recommendations.sort((a, b) => {
    if (a.needsReplenishment !== b.needsReplenishment) return a.needsReplenishment ? -1 : 1;
    if (b.purchaseCount !== a.purchaseCount) return b.purchaseCount - a.purchaseCount;
    return a.daysSinceLastPurchase - b.daysSinceLastPurchase;
  });

  return recommendations;
};

/**
 * Validate selected reorder items against live stock, quantity limits, and price changes
 * before adding to cart (never auto-places orders or charges customers).
 */
export const validateReorderSelection = (
  selections: { recommendation: ReorderRecommendation; quantity: number }[],
  liveProducts: Product[]
): ReorderValidationResult => {
  const liveMap = new Map<string, Product>();
  liveProducts.forEach((p) => liveMap.set(p.id, p));

  const validItems: ReorderValidationResult['validItems'] = [];
  const skippedUnavailable: ReorderValidationResult['skippedUnavailable'] = [];
  const priceChanges: ReorderValidationResult['priceChanges'] = [];
  const seenIds = new Set<string>();

  for (const sel of selections) {
    const rec = sel.recommendation;
    if (seenIds.has(rec.productId)) continue;
    seenIds.add(rec.productId);

    const live = liveMap.get(rec.productId);
    if (!live) {
      skippedUnavailable.push({ productName: rec.productName, reason: 'discontinued' });
      continue;
    }
    if (!live.inStock || (live.stockCount ?? 0) <= 0) {
      skippedUnavailable.push({ productName: live.name, reason: 'out_of_stock' });
      continue;
    }

    const safeQty = Math.max(
      1,
      Math.min(Math.round(sel.quantity || 1), live.stockCount, BILLING_CONFIG.maxQuantityPerItem)
    );
    const priceChanged = live.price !== rec.previousPriceRupees && rec.previousPriceRupees > 0;
    if (priceChanged) {
      priceChanges.push({
        productName: live.name,
        previousPrice: rec.previousPriceRupees,
        currentPrice: live.price,
      });
    }

    validItems.push({
      product: live,
      quantity: safeQty,
      priceChanged,
      previousPrice: rec.previousPriceRupees,
    });
  }

  return { validItems, skippedUnavailable, priceChanges };
};

// ============================================================
// PHASE 11A: INTERACTIVE REPEAT ENTIRE ORDER PREVIEW
// ============================================================
export interface RepeatOrderLinePreview {
  lineId: string;
  originalProductId: string;
  productName: string;
  productImage?: string;
  weightOrSize?: string;
  previousQty: number;
  previousPriceRupees: number;
  currentPriceRupees: number | null;
  priceDeltaRupees: number;
  availability: ReorderAvailability;
  liveProduct: Product | null;
  suggestedAlternative: Product | null;
  isRxRestricted: boolean;
}

export interface RepeatOrderPreview {
  orderId: string;
  lines: RepeatOrderLinePreview[];
  availableCount: number;
  unavailableCount: number;
  priceChangedCount: number;
  estimatedTotalPaise: number;
}

export const buildRepeatOrderPreview = (
  order: Order,
  liveProducts: Product[]
): RepeatOrderPreview => {
  const liveMap = new Map<string, Product>();
  liveProducts.forEach((p) => liveMap.set(p.id, p));

  const lines: RepeatOrderLinePreview[] = [];
  let availableCount = 0;
  let unavailableCount = 0;
  let priceChangedCount = 0;
  let estimatedTotalPaise = 0;

  (order.items || []).forEach((item, idx) => {
    const prod = item.product;
    if (!prod?.id) return;
    const live = liveMap.get(prod.id) || null;
    const isRxRestricted = Boolean(
      (prod as any).prescriptionRequired ||
        (prod as any).isPrescriptionRequired ||
        String(prod.category) === 'pharmacy-healthcare' ||
        String(prod.category) === 'pharmacy'
    );

    const prevQty = Math.max(1, Number(item.quantity || 1));
    const prevPrice = Number(item.selectedVariant ? item.selectedVariant.price : prod.price || 0);
    let availability: ReorderAvailability = 'discontinued';
    if (live) {
      availability = live.inStock && (live.stockCount ?? 0) > 0 ? 'in_stock' : 'out_of_stock';
    }

    const currPrice = live ? live.price : null;
    const priceDelta = currPrice !== null ? Math.round((currPrice - prevPrice) * 100) / 100 : 0;
    if (currPrice !== null && prevPrice > 0 && currPrice !== prevPrice) {
      priceChangedCount += 1;
    }

    const suggestedAlternative =
      availability !== 'in_stock' && !isRxRestricted
        ? findAvailableAlternative(String(prod.category || ''), prod.subcategory, prod.id, liveProducts)
        : null;

    if (availability === 'in_stock' && live) {
      availableCount += 1;
      estimatedTotalPaise += toPaise(live.price) * Math.min(prevQty, live.stockCount || prevQty);
    } else {
      unavailableCount += 1;
    }

    lines.push({
      lineId: `${prod.id}::${idx}`,
      originalProductId: prod.id,
      productName: live?.name || prod.name,
      productImage: live?.image || prod.image,
      weightOrSize: live?.weightOrSize || prod.weightOrSize,
      previousQty: prevQty,
      previousPriceRupees: prevPrice,
      currentPriceRupees: currPrice,
      priceDeltaRupees: priceDelta,
      availability,
      liveProduct: live,
      suggestedAlternative,
      isRxRestricted,
    });
  });

  return {
    orderId: String(order.orderId || order.id),
    lines,
    availableCount,
    unavailableCount,
    priceChangedCount,
    estimatedTotalPaise,
  };
};

