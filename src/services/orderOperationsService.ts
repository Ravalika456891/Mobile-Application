/**
 * QuickMart Client Order Lifecycle, Returns, Refunds & Post-Purchase Helpers (Phase 8D)
 *
 * Strictly deterministic TypeScript logic using local SQLite storage:
 * - Never auto-approves refunds or fabricates bank/payment settlement confirmation.
 * - Never auto-restocks returned food, medicine, or hygiene categories.
 * - Prevents duplicate My Kitchen order imports & duplicate order notifications.
 */

import { CartItem, Order } from '../types';
import {
  KitchenInventoryItem,
  MeasurementUnit,
  StorageLocation,
  mapProductCategoryToKitchen,
} from './kitchenService';
import { loadLocalRecord, saveLocalRecord } from './localStorageService';

export const CANCELLATION_REASONS = [
  'Ordered by mistake',
  'Need to change delivery address or slot',
  'Found better price / changed items',
  'Order taking longer than expected',
  'Other reason',
] as const;

export const RETURN_REASONS = [
  'Damaged product',
  'Incorrect product',
  'Missing product',
  'Quality issue',
  'Defective product',
  'Other eligible policy reason',
] as const;

export type CancellationReason = (typeof CANCELLATION_REASONS)[number];
export type ReturnReason = (typeof RETURN_REASONS)[number];

const NON_RESTOCKABLE_CATEGORIES = new Set([
  'fruits-vegetables',
  'fruits',
  'vegetables',
  'dairy-bread-eggs',
  'dairy',
  'pharmacy',
  'pharmacy-healthcare',
  'cafe',
  'cafe-food',
  'bakery',
  'meat-seafood-eggs',
  'personal-care',
  'hygiene',
]);

export const isCategoryRestockProhibited = (categoryId?: string | null): boolean => {
  const key = String(categoryId || '').trim().toLowerCase();
  if (!key) return true;
  return NON_RESTOCKABLE_CATEGORIES.has(key);
};

export interface CancellationEligibility {
  eligible: boolean;
  reason?: string;
  policyNote: string;
  willRequireRefundReview: boolean;
}

export const evaluateCancellationEligibility = (order: Order): CancellationEligibility => {
  const status = String(order.orderStatus || order.status || '').toUpperCase();
  const isPaidOnline =
    !String(order.paymentMethod || '').toUpperCase().includes('COD') &&
    (String(order.paymentStatus || '').toUpperCase() === 'PAID' ||
      String(order.paymentStatus || '').toUpperCase() === 'CAPTURED');

  if (status === 'CANCELLED' || order.cancellationRequested) {
    return {
      eligible: false,
      reason: 'Order is already cancelled or cancellation requested.',
      policyNote: 'Duplicate cancellation requests are blocked.',
      willRequireRefundReview: false,
    };
  }

  if (status === 'DELIVERED' || status === 'OUT FOR DELIVERY' || status === 'READY FOR DISPATCH') {
    return {
      eligible: false,
      reason: 'Order has already been packed/dispatched; use Return or Support if damaged.',
      policyNote: 'Dispatched orders cannot be cancelled mid-transit.',
      willRequireRefundReview: false,
    };
  }

  return {
    eligible: true,
    policyNote: isPaidOnline
      ? 'If approved, refund review applies only to verified captured payment amount (not instant cash).'
      : 'COD / Pending orders release reserved items upon approval with zero payment settlement required.',
    willRequireRefundReview: isPaidOnline,
  };
};

export const evaluateReturnEligibility = (order: Order): {
  eligible: boolean;
  reason?: string;
  policyNotice: string;
} => {
  const status = String(order.orderStatus || order.status || '').toUpperCase();
  if (status !== 'DELIVERED') {
    return {
      eligible: false,
      reason: 'Returns are available only after verified order delivery.',
      policyNotice: 'Order must be Delivered before opening a return request.',
    };
  }
  return {
    eligible: true,
    policyNotice:
      'All return requests are reviewed by support under category policy. Food, medicine & hygiene items are inspected and never auto-restocked; refunds are processed only after approval.',
  };
};

export const calculateMaxRefundablePaise = (
  capturedPaise: number,
  alreadyRefundedPaise: number
): number => {
  return Math.max(0, Math.round(capturedPaise) - Math.max(0, Math.round(alreadyRefundedPaise)));
};

export interface OrderReturnRequestDraft {
  id: string;
  orderId: string;
  customerId: string;
  reason: ReturnReason;
  items: Array<{ productId: string; productName: string; quantity: number; restockProhibited: boolean }>;
  notes?: string;
  status: 'requested_pending_review';
  createdAt: string;
}

const returnRequestsMem = new Map<string, OrderReturnRequestDraft[]>();

export const saveOrderReturnRequestLocal = async (
  customerId: string,
  req: Omit<OrderReturnRequestDraft, 'id' | 'customerId' | 'status' | 'createdAt'>
): Promise<OrderReturnRequestDraft[]> => {
  const key = String(customerId || 'guest').trim();
  const existing =
    returnRequestsMem.get(key) ||
    (await loadLocalRecord<OrderReturnRequestDraft[]>(`qm_returns_${key}`)) ||
    [];
  if (existing.some((r) => r.orderId === req.orderId)) {
    return existing;
  }
  const created: OrderReturnRequestDraft = {
    id: `ret_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    customerId: key,
    status: 'requested_pending_review',
    createdAt: new Date().toISOString(),
    ...req,
  };
  const next = [created, ...existing];
  returnRequestsMem.set(key, next);
  await saveLocalRecord(`qm_returns_${key}`, next);
  return next;
};

export const getOrderReturnRequestsLocal = async (
  customerId: string
): Promise<OrderReturnRequestDraft[]> => {
  const key = String(customerId || 'guest').trim();
  const cached = returnRequestsMem.get(key);
  if (cached) return [...cached];
  const stored = (await loadLocalRecord<OrderReturnRequestDraft[]>(`qm_returns_${key}`)) || [];
  returnRequestsMem.set(key, stored);
  return [...stored];
};

// ============================================================
// DUPLICATE-SAFE MY KITCHEN IMPORT FROM DELIVERED ORDERS
// ============================================================
const importedOrdersMem = new Map<string, string[]>();

export const getImportedKitchenOrderIds = async (customerId: string): Promise<string[]> => {
  const key = String(customerId || 'guest').trim();
  if (importedOrdersMem.has(key)) return [...(importedOrdersMem.get(key) || [])];
  const stored = (await loadLocalRecord<string[]>(`qm_kitchen_imported_orders_${key}`)) || [];
  importedOrdersMem.set(key, stored);
  return [...stored];
};

export const markOrderImportedToKitchen = async (
  customerId: string,
  orderId: string
): Promise<string[]> => {
  const key = String(customerId || 'guest').trim();
  const current = await getImportedKitchenOrderIds(key);
  if (current.includes(orderId)) return current;
  const next = [orderId, ...current].slice(0, 100);
  importedOrdersMem.set(key, next);
  await saveLocalRecord(`qm_kitchen_imported_orders_${key}`, next);
  return next;
};

export const buildKitchenImportCandidatesFromOrder = (
  order: Order,
  alreadyImportedOrderIds: string[],
  customerId: string
): { allowed: boolean; reason?: string; items: KitchenInventoryItem[] } => {
  const oid = order.orderId || order.id;
  if (alreadyImportedOrderIds.includes(oid)) {
    return {
      allowed: false,
      reason: `Order #${oid} items were already imported to My Kitchen.`,
      items: [],
    };
  }
  const status = String(order.orderStatus || order.status || '').toUpperCase();
  if (status !== 'DELIVERED' && status !== 'COMPLETED') {
    return {
      allowed: false,
      reason: 'Only delivered orders can be imported into My Kitchen inventory.',
      items: [],
    };
  }

  const nowIso = new Date().toISOString();
  const inferUnit = (raw?: string): MeasurementUnit => {
    const s = String(raw || '').toLowerCase();
    if (s.includes('kg')) return 'kg';
    if (s.includes('ml')) return 'ml';
    if (s.includes('l') || s.includes('litre')) return 'L';
    if (s.includes('g')) return 'g';
    if (s.includes('bottle')) return 'bottle';
    if (s.includes('box')) return 'box';
    if (s.includes('pc')) return 'pcs';
    return 'pack';
  };
  const inferStorage = (cat: string): StorageLocation => {
    if (cat === 'milk-dairy' || cat === 'fruits-vegetables') return 'Fridge';
    if (cat === 'frozen-foods') return 'Freezer';
    if (cat === 'personal-care') return 'Bathroom';
    return 'Pantry';
  };

  const items: KitchenInventoryItem[] = (order.items || [])
    .filter((ci: CartItem) => Boolean(ci.product))
    .map((ci: CartItem) => {
      const cat = mapProductCategoryToKitchen(String(ci.product.category));
      return {
        id: `kit_ord_${oid}_${ci.product.id}`,
        customerId,
        productId: ci.product.id,
        productName: ci.product.name,
        productImage: ci.product.image,
        category: cat,
        availableQuantity: Math.max(1, ci.quantity),
        purchasedQuantity: Math.max(1, ci.quantity),
        unit: inferUnit(ci.product.weightOrSize),
        minStockThreshold: 1,
        purchaseDate: nowIso.slice(0, 10),
        storageLocation: inferStorage(cat),
        sourceOrderId: oid,
        lastUpdatedAt: nowIso,
      };
    });

  return { allowed: items.length > 0, items };
};

// ============================================================
// DEDUPLICATED PRIVACY-SAFE ORDER NOTIFICATIONS
// ============================================================
export interface OrderNotificationRecord {
  id: string;
  orderId: string;
  eventKey: string;
  title: string;
  body: string;
  createdAt: string;
}

export const createDeduplicatedOrderNotification = (
  existing: OrderNotificationRecord[],
  event: { orderId: string; eventType: string; title: string; body: string }
): OrderNotificationRecord[] => {
  const eventKey = `${event.orderId}::${event.eventType}`;
  if (existing.some((n) => n.eventKey === eventKey)) {
    return existing;
  }
  // Never include OTPs or card digits in customer notification text
  const sanitizedBody = event.body
    .replace(/\b\d{4,6}\b(?=\s*(?:is|otp|pin|code))/gi, '****')
    .slice(0, 160);
  return [
    {
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      orderId: event.orderId,
      eventKey,
      title: event.title,
      body: sanitizedBody,
      createdAt: new Date().toISOString(),
    },
    ...existing,
  ];
};
