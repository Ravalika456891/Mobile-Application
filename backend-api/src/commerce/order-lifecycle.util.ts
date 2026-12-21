export type Phase8DOrderStatus =
  | 'Pending'
  | 'Awaiting Payment'
  | 'Confirmed'
  | 'Picking'
  | 'Packing'
  | 'Ready for Dispatch'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancellation Requested'
  | 'Cancelled'
  | 'Delivery Failed'
  | 'Partially Fulfilled';

export type Phase8DPaymentStatus =
  | 'Initiated'
  | 'Pending'
  | 'Authorized'
  | 'Captured'
  | 'Failed'
  | 'Expired'
  | 'Partially Refunded'
  | 'Refunded';

export type Phase8DFulfillmentStatus =
  | 'Unfulfilled'
  | 'Reserved'
  | 'Picking'
  | 'Packing'
  | 'ReadyForDispatch'
  | 'Dispatched'
  | 'Delivered'
  | 'PartiallyFulfilled'
  | 'Failed';

export type Phase8DReturnStatus =
  | 'None'
  | 'Requested'
  | 'Approved'
  | 'Rejected'
  | 'PickupScheduled'
  | 'Inspected'
  | 'Completed';

export type Phase8DRefundStatus =
  | 'None'
  | 'PendingApproval'
  | 'Approved'
  | 'Processing'
  | 'PartiallyRefunded'
  | 'Refunded'
  | 'Rejected';

export const ORDER_STATUSES: Phase8DOrderStatus[] = [
  'Pending',
  'Awaiting Payment',
  'Confirmed',
  'Picking',
  'Packing',
  'Ready for Dispatch',
  'Out for Delivery',
  'Delivered',
  'Cancellation Requested',
  'Cancelled',
  'Delivery Failed',
  'Partially Fulfilled',
];

export const PAYMENT_STATUSES: Phase8DPaymentStatus[] = [
  'Initiated',
  'Pending',
  'Authorized',
  'Captured',
  'Failed',
  'Expired',
  'Partially Refunded',
  'Refunded',
];

export const ALLOWED_ORDER_TRANSITIONS: Record<Phase8DOrderStatus, Phase8DOrderStatus[]> = {
  Pending: ['Awaiting Payment', 'Confirmed', 'Cancellation Requested', 'Cancelled'],
  'Awaiting Payment': ['Confirmed', 'Cancellation Requested', 'Cancelled'],
  Confirmed: ['Picking', 'Cancellation Requested', 'Cancelled'],
  Picking: ['Packing', 'Partially Fulfilled', 'Cancellation Requested', 'Cancelled'],
  Packing: ['Ready for Dispatch', 'Partially Fulfilled', 'Cancellation Requested', 'Cancelled'],
  'Ready for Dispatch': ['Out for Delivery', 'Cancelled'],
  'Out for Delivery': ['Delivered', 'Delivery Failed'],
  'Partially Fulfilled': ['Ready for Dispatch', 'Out for Delivery', 'Delivered', 'Cancelled'],
  'Delivery Failed': ['Ready for Dispatch', 'Out for Delivery', 'Cancelled'],
  'Cancellation Requested': ['Cancelled', 'Confirmed'],
  Delivered: [],
  Cancelled: [],
};

const CUSTOMER_FORBIDDEN_TARGET_STATUSES = new Set<Phase8DOrderStatus>([
  'Confirmed',
  'Picking',
  'Packing',
  'Ready for Dispatch',
  'Out for Delivery',
  'Delivered',
  'Delivery Failed',
  'Partially Fulfilled',
]);

export function assertValidOrderTransition(params: {
  from: string;
  to: string;
  actorRole: string;
}): { ok: boolean; error?: string } {
  const from = params.from as Phase8DOrderStatus;
  const to = params.to as Phase8DOrderStatus;
  if (!ORDER_STATUSES.includes(from) || !ORDER_STATUSES.includes(to)) {
    return { ok: false, error: `Unknown order status transition: ${from} -> ${to}` };
  }
  if (params.actorRole === 'customer') {
    if (CUSTOMER_FORBIDDEN_TARGET_STATUSES.has(to) || to === 'Cancelled') {
      return {
        ok: false,
        error: `Customers are not permitted to transition orders directly to "${to}".`,
      };
    }
  }
  const allowed = ALLOWED_ORDER_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    return {
      ok: false,
      error: `Invalid order lifecycle transition from "${from}" to "${to}".`,
    };
  }
  return { ok: true };
}

export interface CheckoutRequestedSnapshot {
  variantId: string;
  quantity: number;
  expectedUnitPricePaise?: number;
}

export interface LiveVariantSnapshot {
  id: string;
  name: string;
  pricePaise: number;
  availableStock: number;
}

export interface CheckoutDeltaReport {
  hasChanges: boolean;
  requiresCustomerConfirmation: boolean;
  priceChanges: Array<{ variantId: string; name: string; expectedPaise: number; currentPaise: number }>;
  stockIssues: Array<{ variantId: string; name: string; requestedQty: number; availableQty: number }>;
}

/**
 * Compares client cart expectation vs authoritative DB price/stock before order confirmation.
 */
export function detectCheckoutPriceOrStockChanges(
  requested: CheckoutRequestedSnapshot[],
  liveVariants: Map<string, LiveVariantSnapshot>
): CheckoutDeltaReport {
  const priceChanges: CheckoutDeltaReport['priceChanges'] = [];
  const stockIssues: CheckoutDeltaReport['stockIssues'] = [];

  for (const item of requested) {
    const live = liveVariants.get(item.variantId);
    if (!live) {
      stockIssues.push({
        variantId: item.variantId,
        name: item.variantId,
        requestedQty: item.quantity,
        availableQty: 0,
      });
      continue;
    }
    if (
      typeof item.expectedUnitPricePaise === 'number' &&
      item.expectedUnitPricePaise !== live.pricePaise
    ) {
      priceChanges.push({
        variantId: item.variantId,
        name: live.name,
        expectedPaise: item.expectedUnitPricePaise,
        currentPaise: live.pricePaise,
      });
    }
    if (item.quantity > live.availableStock) {
      stockIssues.push({
        variantId: item.variantId,
        name: live.name,
        requestedQty: item.quantity,
        availableQty: live.availableStock,
      });
    }
  }

  return {
    hasChanges: priceChanges.length > 0 || stockIssues.length > 0,
    requiresCustomerConfirmation: priceChanges.length > 0 || stockIssues.length > 0,
    priceChanges,
    stockIssues,
  };
}
