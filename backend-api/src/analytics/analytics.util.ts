export type AnalyticsTimeframe =
  | 'today'
  | 'weekly'
  | 'monthly'
  | 'quarterly'
  | 'annual'
  | 'custom';

export const EXPENSE_CATEGORIES = [
  { code: 'warehouse_rent', label: 'Warehouse Rent' },
  { code: 'employee_salaries', label: 'Employee Salaries' },
  { code: 'delivery_expenses', label: 'Delivery Expenses' },
  { code: 'packaging_materials', label: 'Packaging Materials' },
  { code: 'utilities', label: 'Utilities' },
  { code: 'electricity', label: 'Electricity' },
  { code: 'software_subscriptions', label: 'Software Subscriptions' },
  { code: 'cloud_infrastructure', label: 'Cloud Infrastructure' },
  { code: 'payment_processing', label: 'Payment Processing Charges' },
  { code: 'marketing_expenses', label: 'Marketing Expenses' },
  { code: 'equipment_maintenance', label: 'Equipment Maintenance' },
  { code: 'transportation', label: 'Transportation' },
  { code: 'administrative', label: 'Administrative Expenses' },
  { code: 'other_approved', label: 'Other Approved Expenses' },
] as const;

export interface AnalyticsOrderItemInput {
  productId: string;
  productName: string;
  categoryId: string;
  quantity: number;
  unitPricePaise: number;
  mrpPaise: number;
  cogsUnitPaise?: number;
}

export interface AnalyticsOrderInput {
  id: string;
  userId: string;
  warehouseId: string;
  city?: string;
  status: string;
  paymentMethod: string;
  paymentStatus: string;
  subtotalPaise: number;
  discountPaise: number;
  deliveryFeePaise: number;
  giftFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  refundedPaise?: number;
  capturedPaise?: number;
  settledPaise?: number;
  paymentProviderFeePaise?: number;
  channelType?: 'standard' | 'cafe' | 'print' | 'membership';
  isTestOrder?: boolean;
  createdAt: Date | string;
  deliveredAt?: Date | string | null;
  promisedMins?: number | null;
  items: AnalyticsOrderItemInput[];
}

export interface SalesFilterOptions {
  timeframe: AnalyticsTimeframe;
  fromDate?: string;
  toDate?: string;
  warehouseId?: string;
  categoryId?: string;
  productId?: string;
  orderStatus?: string;
  paymentStatus?: string;
  referenceDate?: Date;
}

export function resolveTimeframeBounds(
  opts: SalesFilterOptions
): { startMs: number; endMs: number } {
  const ref = opts.referenceDate || new Date();
  if (opts.timeframe === 'custom' && opts.fromDate && opts.toDate) {
    const startMs = Date.parse(`${opts.fromDate}T00:00:00.000Z`);
    const endMs = Date.parse(`${opts.toDate}T23:59:59.999Z`);
    return {
      startMs: Number.isFinite(startMs) ? startMs : 0,
      endMs: Number.isFinite(endMs) ? endMs : ref.getTime(),
    };
  }
  const endMs = ref.getTime();
  const y = ref.getUTCFullYear();
  const m = ref.getUTCMonth();
  const d = ref.getUTCDate();
  if (opts.timeframe === 'today') {
    return { startMs: Date.UTC(y, m, d, 0, 0, 0), endMs };
  }
  if (opts.timeframe === 'weekly') {
    return { startMs: endMs - 7 * 86400_000, endMs };
  }
  if (opts.timeframe === 'monthly') {
    return { startMs: Date.UTC(y, m, 1, 0, 0, 0), endMs };
  }
  if (opts.timeframe === 'quarterly') {
    const qStartMonth = Math.floor(m / 3) * 3;
    return { startMs: Date.UTC(y, qStartMonth, 1, 0, 0, 0), endMs };
  }
  return { startMs: Date.UTC(y, 0, 1, 0, 0, 0), endMs };
}

/**
 * Pure Sales & Revenue Report Engine.
 * Excludes test orders, cancelled orders, and failed payments from realized sales.
 * Separates customer taxes collected (liability to authorities) from business net sales.
 */
export function computeSalesAndRevenueReport(
  orders: AnalyticsOrderInput[],
  filters: SalesFilterOptions
) {
  const { startMs, endMs } = resolveTimeframeBounds(filters);

  let grossOrderValuePaise = 0;
  let discountsPaise = 0;
  let returnsAndRefundsPaise = 0;
  let netSalesPaise = 0;
  let taxesCollectedPaise = 0; // Liability collected on behalf of tax authorities (NOT business income)
  let deliveryChargesPaise = 0;
  let giftPackagingPaise = 0;
  let cafeSalesPaise = 0;
  let printStoreSalesPaise = 0;
  let membershipRevenuePaise = 0;
  let paymentFeesPaise = 0;
  let capturedPaise = 0;
  let settledPaise = 0;
  let outstandingCodPaise = 0;
  let completedOrderCount = 0;
  let soldCogsPaise = 0;

  const byCategory = new Map<string, number>();
  const byProduct = new Map<string, { productName: string; qty: number; netRevenuePaise: number }>();
  const byWarehouse = new Map<string, number>();
  const byCity = new Map<string, number>();
  const byPaymentMethod = new Map<string, { count: number; totalPaise: number }>();

  for (const ord of orders) {
    if (ord.isTestOrder) continue;
    const createdMs = Date.parse(String(ord.createdAt));
    if (Number.isFinite(createdMs) && (createdMs < startMs || createdMs > endMs)) continue;
    if (filters.warehouseId && ord.warehouseId !== filters.warehouseId) continue;
    if (filters.orderStatus && ord.status !== filters.orderStatus) continue;
    if (filters.paymentStatus && ord.paymentStatus !== filters.paymentStatus) continue;

    const st = ord.status;
    const paySt = ord.paymentStatus;
    const isCancelledOrFailed =
      st === 'Cancelled' || paySt === 'Failed' || paySt === 'Expired';

    if (isCancelledOrFailed) continue;

    if (filters.categoryId && !ord.items.some((i) => i.categoryId === filters.categoryId)) {
      continue;
    }
    if (filters.productId && !ord.items.some((i) => i.productId === filters.productId)) {
      continue;
    }

    const isCod = ord.paymentMethod.toUpperCase().includes('COD');
    const isPaid = paySt === 'Captured' || paySt === 'Paid' || paySt === 'Partially Refunded' || paySt === 'Refunded';
    if (isCod && !isPaid) {
      outstandingCodPaise += ord.totalPaise;
    }

    const refunded = Math.min(ord.totalPaise, Math.max(0, ord.refundedPaise || 0));
    returnsAndRefundsPaise += refunded;

    if (!isPaid && !isCod) continue; // Do not count uncaptured online pending orders as realized sales
    if (isCod && !isPaid) continue; // Do not count uncollected COD as realized sales

    completedOrderCount += 1;
    grossOrderValuePaise += ord.totalPaise;
    discountsPaise += ord.discountPaise;
    taxesCollectedPaise += ord.taxPaise;
    deliveryChargesPaise += ord.deliveryFeePaise;
    giftPackagingPaise += ord.giftFeePaise;
    paymentFeesPaise += ord.paymentProviderFeePaise || 0;
    capturedPaise += ord.capturedPaise ?? ord.totalPaise;
    settledPaise += ord.settledPaise ?? 0;

    // Net sales strictly excludes taxes collected on behalf of authorities & refunded amount
    const orderNetExTax = Math.max(
      0,
      ord.subtotalPaise - ord.discountPaise + ord.deliveryFeePaise + ord.giftFeePaise - refunded
    );
    netSalesPaise += orderNetExTax;

    if (ord.channelType === 'cafe') cafeSalesPaise += orderNetExTax;
    if (ord.channelType === 'print') printStoreSalesPaise += orderNetExTax;
    if (ord.channelType === 'membership') membershipRevenuePaise += orderNetExTax;

    byWarehouse.set(ord.warehouseId, (byWarehouse.get(ord.warehouseId) || 0) + orderNetExTax);
    if (ord.city) {
      byCity.set(ord.city, (byCity.get(ord.city) || 0) + orderNetExTax);
    }
    const pmEntry = byPaymentMethod.get(ord.paymentMethod) || { count: 0, totalPaise: 0 };
    pmEntry.count += 1;
    pmEntry.totalPaise += ord.totalPaise;
    byPaymentMethod.set(ord.paymentMethod, pmEntry);

    for (const item of ord.items) {
      if (filters.categoryId && item.categoryId !== filters.categoryId) continue;
      if (filters.productId && item.productId !== filters.productId) continue;
      const linePaise = item.unitPricePaise * item.quantity;
      byCategory.set(item.categoryId, (byCategory.get(item.categoryId) || 0) + linePaise);
      const pCur = byProduct.get(item.productId) || {
        productName: item.productName,
        qty: 0,
        netRevenuePaise: 0,
      };
      pCur.qty += item.quantity;
      pCur.netRevenuePaise += linePaise;
      byProduct.set(item.productId, pCur);
      soldCogsPaise += (item.cogsUnitPaise ?? 0) * item.quantity;
    }
  }

  const averageOrderValuePaise =
    completedOrderCount > 0 ? Math.round(netSalesPaise / completedOrderCount) : 0;

  return {
    completedOrderCount,
    averageOrderValuePaise,
    grossOrderValuePaise,
    discountsPaise,
    returnsAndRefundsPaise,
    netSalesPaise,
    taxesCollectedPaise,
    deliveryChargesPaise,
    giftPackagingPaise,
    cafeSalesPaise,
    printStoreSalesPaise,
    membershipRevenuePaise,
    paymentFeesPaise,
    capturedPaise,
    settledPaise,
    outstandingCodPaise,
    soldCogsPaise,
    categorySales: Array.from(byCategory.entries()).map(([categoryId, revenuePaise]) => ({
      categoryId,
      revenuePaise,
    })),
    productSales: Array.from(byProduct.entries()).map(([productId, v]) => ({
      productId,
      ...v,
    })),
    warehouseSales: Array.from(byWarehouse.entries()).map(([warehouseId, netSalesPaise]) => ({
      warehouseId,
      netSalesPaise,
    })),
    citySales: Array.from(byCity.entries()).map(([city, netSalesPaise]) => ({
      city,
      netSalesPaise,
    })),
    paymentDistribution: Array.from(byPaymentMethod.entries()).map(([method, v]) => ({
      method,
      ...v,
    })),
  };
}

/**
 * Pure P&L calculator enforcing accounting definitions:
 * Gross Profit = Net Sales - Sold COGS (excludes raw unsold inventory purchases)
 * Operating Profit = Gross Profit - Operating Expenses
 * Handles zero-revenue periods cleanly without NaN/Infinity.
 */
export function computeProfitAndLossReport(params: {
  netSalesPaise: number;
  cogsPaise: number;
  expenses: Array<{ categoryCode: string; amountPaise: number; approvalStatus: string }>;
  otherIncomePaise?: number;
  otherExpensesPaise?: number;
}) {
  const netSalesPaise = Math.max(0, Math.round(params.netSalesPaise));
  const cogsPaise = Math.max(0, Math.round(params.cogsPaise));
  const grossProfitPaise = netSalesPaise - cogsPaise;

  const byExpenseCategory = new Map<string, number>();
  let operatingExpensesPaise = 0;
  for (const exp of params.expenses) {
    if (exp.approvalStatus !== 'approved') continue;
    operatingExpensesPaise += exp.amountPaise;
    byExpenseCategory.set(
      exp.categoryCode,
      (byExpenseCategory.get(exp.categoryCode) || 0) + exp.amountPaise
    );
  }

  const operatingProfitPaise = grossProfitPaise - operatingExpensesPaise;
  const operatingProfitMarginPercent =
    netSalesPaise > 0
      ? Math.round((operatingProfitPaise / netSalesPaise) * 10000) / 100
      : 0;
  const netProfitPaise =
    operatingProfitPaise + (params.otherIncomePaise || 0) - (params.otherExpensesPaise || 0);

  return {
    netSalesPaise,
    cogsPaise,
    grossProfitPaise,
    operatingExpensesPaise,
    operatingProfitPaise,
    operatingProfitMarginPercent,
    netProfitPaise,
    expensesByCategory: Array.from(byExpenseCategory.entries()).map(([categoryCode, totalPaise]) => ({
      categoryCode,
      totalPaise,
    })),
    accountingNotice:
      'COGS reflects only cost of goods sold for completed orders, separate from stock procurement cash outflow and collected tax liabilities.',
  };
}

/**
 * Aggregate privacy-safe customer analytics.
 * Explicitly omits individual shopping lists, household inventory, meal plans, and dietary records.
 */
export function computePrivacySafeCustomerAnalytics(params: {
  totalRegisteredCustomers: number;
  newCustomerIdsInPeriod: string[];
  completedOrders: AnalyticsOrderInput[];
  averageRating: number | null;
}) {
  const orderCountByUser = new Map<string, number>();
  let totalOrderSpendPaise = 0;
  let validOrderCount = 0;
  const categoryCounts = new Map<string, number>();

  for (const ord of params.completedOrders) {
    if (ord.status === 'Cancelled' || ord.isTestOrder) continue;
    validOrderCount += 1;
    orderCountByUser.set(ord.userId, (orderCountByUser.get(ord.userId) || 0) + 1);
    totalOrderSpendPaise += ord.totalPaise;
    for (const item of ord.items) {
      categoryCounts.set(item.categoryId, (categoryCounts.get(item.categoryId) || 0) + item.quantity);
    }
  }

  const activePurchasingCustomers = orderCountByUser.size;
  const returningCustomers = Array.from(orderCountByUser.values()).filter((c) => c > 1).length;
  const repeatPurchaseRatePercent =
    activePurchasingCustomers > 0
      ? Math.round((returningCustomers / activePurchasingCustomers) * 10000) / 100
      : 0;
  const averageOrderValuePaise =
    validOrderCount > 0 ? Math.round(totalOrderSpendPaise / validOrderCount) : 0;

  return {
    totalRegisteredCustomers: params.totalRegisteredCustomers,
    newCustomersCount: params.newCustomerIdsInPeriod.length,
    activePurchasingCustomers,
    returningCustomers,
    repeatPurchaseRatePercent,
    averageOrderValuePaise,
    customerSatisfactionRating: params.averageRating,
    aggregateCategoryPreferences: Array.from(categoryCounts.entries())
      .map(([categoryId, unitsSold]) => ({ categoryId, unitsSold }))
      .sort((a, b) => b.unitsSold - a.unitsSold)
      .slice(0, 8),
    privacyNotice:
      'Aggregated metrics only; private shopping lists, My Kitchen stocks, meal plans, and dietary records are excluded.',
  };
}

export function computeProductPerformanceReport(params: {
  orders: AnalyticsOrderInput[];
  stockByProduct: Map<string, number>;
}) {
  const map = new Map<
    string,
    { productId: string; name: string; soldQty: number; cancelledQty: number; revenuePaise: number }
  >();

  for (const ord of params.orders) {
    if (ord.isTestOrder) continue;
    const isCancelled = ord.status === 'Cancelled';
    for (const it of ord.items) {
      const cur = map.get(it.productId) || {
        productId: it.productId,
        name: it.productName,
        soldQty: 0,
        cancelledQty: 0,
        revenuePaise: 0,
      };
      if (isCancelled) {
        cur.cancelledQty += it.quantity;
      } else {
        cur.soldQty += it.quantity;
        cur.revenuePaise += it.unitPricePaise * it.quantity;
      }
      map.set(it.productId, cur);
    }
  }

  const rows = Array.from(map.values()).map((r) => {
    const stock = params.stockByProduct.get(r.productId) ?? 0;
    const totalAttempts = r.soldQty + r.cancelledQty;
    const cancellationRatePercent =
      totalAttempts > 0 ? Math.round((r.cancelledQty / totalAttempts) * 10000) / 100 : 0;
    const turnoverRatio = stock > 0 ? Math.round((r.soldQty / stock) * 100) / 100 : null;
    return { ...r, currentStock: stock, cancellationRatePercent, turnoverRatio };
  });

  const bestSellers = [...rows].sort((a, b) => b.soldQty - a.soldQty).slice(0, 10);
  const slowMovers = [...rows].sort((a, b) => a.soldQty - b.soldQty).slice(0, 10);
  return { bestSellers, slowMovers, totalTrackedProducts: rows.length };
}

export function computeDeliveryPerformanceReport(orders: AnalyticsOrderInput[]) {
  let assignedCount = 0;
  let completedCount = 0;
  let failedCount = 0;
  let cancelledCount = 0;
  let durationSumMins = 0;
  let durationSamples = 0;
  let onTimeCount = 0;

  for (const o of orders) {
    if (o.isTestOrder) continue;
    if (o.status === 'Cancelled') {
      cancelledCount += 1;
      continue;
    }
    if (o.status === 'Delivery Failed') {
      assignedCount += 1;
      failedCount += 1;
      continue;
    }
    if (o.status === 'Out for Delivery' || o.status === 'Delivered') {
      assignedCount += 1;
    }
    if (o.status === 'Delivered') {
      completedCount += 1;
      if (o.deliveredAt) {
        const mins = Math.max(
          1,
          Math.round((Date.parse(String(o.deliveredAt)) - Date.parse(String(o.createdAt))) / 60000)
        );
        if (Number.isFinite(mins)) {
          durationSumMins += mins;
          durationSamples += 1;
          if (!o.promisedMins || mins <= o.promisedMins) onTimeCount += 1;
        }
      }
    }
  }

  return {
    assignedDeliveries: assignedCount,
    completedDeliveries: completedCount,
    failedDeliveries: failedCount,
    cancelledDeliveries: cancelledCount,
    averageDeliveryDurationMins:
      durationSamples > 0 ? Math.round(durationSumMins / durationSamples) : null,
    onTimeRatePercent:
      durationSamples > 0 ? Math.round((onTimeCount / durationSamples) * 10000) / 100 : null,
  };
}
