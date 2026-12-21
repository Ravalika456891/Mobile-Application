import { Product } from '../types';
import { BILLING_CONFIG, toPaise } from './billingService';

export type FamilyMemberRole = 'owner' | 'member' | 'viewer';

export interface FamilyMember {
  id: string;
  name: string;
  role: FamilyMemberRole;
  canEditLists: boolean;
  canAddToFamilyCart: boolean;
  addedAt: string;
}

export interface FamilyProfile {
  id: string;
  customerId: string;
  familyName: string;
  isLocalPrototype: true;
  members: FamilyMember[];
  householdBudgetRupees: number;
  createdAt: string;
  updatedAt: string;
}

export type FamilyListTemplateId =
  | 'daily-essentials'
  | 'weekly-groceries'
  | 'monthly-groceries'
  | 'household-cleaning'
  | 'personal-care'
  | 'kids-essentials'
  | 'festival-shopping'
  | 'custom';

export interface FamilyListTemplate {
  id: FamilyListTemplateId;
  label: string;
  keywords: string[];
}

export const FAMILY_LIST_TEMPLATES: FamilyListTemplate[] = [
  { id: 'daily-essentials', label: 'Daily Essentials', keywords: ['milk', 'bread', 'egg', 'tomato', 'onion'] },
  { id: 'weekly-groceries', label: 'Weekly Groceries', keywords: ['rice', 'dal', 'potato', 'apple', 'curd', 'paneer'] },
  { id: 'monthly-groceries', label: 'Monthly Groceries', keywords: ['atta', 'basmati', 'oil', 'ghee', 'sugar', 'tea'] },
  { id: 'household-cleaning', label: 'Household Cleaning', keywords: ['detergent', 'dishwash', 'cleaner', 'soap'] },
  { id: 'personal-care', label: 'Personal Care', keywords: ['shampoo', 'toothpaste', 'face wash', 'soap'] },
  { id: 'kids-essentials', label: "Kids' Essentials", keywords: ['biscuit', 'milk', 'banana', 'oats', 'diaper'] },
  { id: 'festival-shopping', label: 'Festival Shopping', keywords: ['ghee', 'almond', 'cashew', 'sugar', 'sweets'] },
  { id: 'custom', label: 'Custom Shopping List', keywords: [] },
];

export interface FamilyListItem {
  id: string;
  productId?: string;
  variantId?: string;
  name: string;
  weightOrSize?: string;
  unitPriceRupees: number;
  quantity: number;
  requestedByMemberId: string;
  requestedByMemberName: string;
  purchased: boolean;
  addedAt: string;
}

export interface FamilyShoppingList {
  id: string;
  customerId: string;
  name: string;
  templateId: FamilyListTemplateId;
  budgetRupees: number;
  items: FamilyListItem[];
  createdAt: string;
  updatedAt: string;
}

export type FamilyPurchaseApprovalStatus =
  | 'requested'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'added_to_cart'
  | 'purchased';

export interface FamilyCartItem {
  id: string;
  productId: string;
  variantId?: string;
  productName: string;
  productImage?: string;
  weightOrSize?: string;
  unitPriceRupees: number;
  quantity: number;
  requestedByMemberId: string;
  requestedByMemberName: string;
  approvalStatus: FamilyPurchaseApprovalStatus;
  rejectionReason?: string;
  addedAt: string;
  updatedAt: string;
}

export interface FamilyCartSummary {
  totalPaise: number;
  approvedTotalPaise: number;
  pendingCount: number;
  approvedCount: number;
  rejectedCount: number;
  memberSubtotals: { memberId: string; memberName: string; subtotalPaise: number; itemCount: number }[];
  budgetPaise: number;
  remainingBudgetPaise: number;
}

export interface FamilyCartCheckoutValidation {
  validItems: { product: Product; quantity: number; familyItemId: string }[];
  skippedItems: { name: string; reason: 'out_of_stock' | 'discontinued' | 'not_approved' }[];
  priceChanges: { name: string; previousPrice: number; currentPrice: number }[];
  subtotalPaise: number;
  estimatedDeliveryPaise: number;
  estimatedHandlingPaise: number;
  estimatedPayablePaise: number;
}

// ============================================================
// ROLE PERMISSION HELPERS
// ============================================================
export const canMemberEditLists = (member?: FamilyMember | null): boolean =>
  Boolean(member && (member.role === 'owner' || (member.role === 'member' && member.canEditLists)));

export const canMemberApprovePurchases = (member?: FamilyMember | null): boolean =>
  Boolean(member && member.role === 'owner');

export const createDefaultFamilyProfile = (
  customerId: string,
  ownerName?: string
): FamilyProfile => {
  const now = new Date().toISOString();
  return {
    id: `fam-${customerId}`,
    customerId,
    familyName: `${ownerName ? `${ownerName}'s` : 'My'} Household`,
    isLocalPrototype: true,
    householdBudgetRupees: 2000,
    members: [
      {
        id: `mem-owner-${customerId}`,
        name: ownerName || 'Family Owner',
        role: 'owner',
        canEditLists: true,
        canAddToFamilyCart: true,
        addedAt: now,
      },
    ],
    createdAt: now,
    updatedAt: now,
  };
};

// ============================================================
// FAMILY SHOPPING LIST HELPERS (DUPLICATE DETECTION & MERGING)
// ============================================================
export const addOrMergeFamilyListItem = (
  items: FamilyListItem[],
  incoming: Omit<FamilyListItem, 'id' | 'addedAt' | 'purchased'>
): { items: FamilyListItem[]; merged: boolean } => {
  const qty = Math.max(1, Math.min(Math.round(incoming.quantity || 1), 99));
  const normName = incoming.name.trim().toLowerCase();

  const existingIdx = items.findIndex((it) => {
    if (incoming.productId && it.productId) {
      return it.productId === incoming.productId && (it.variantId || '') === (incoming.variantId || '');
    }
    return !incoming.productId && !it.productId && it.name.trim().toLowerCase() === normName;
  });

  if (existingIdx >= 0) {
    const next = [...items];
    next[existingIdx] = {
      ...next[existingIdx],
      quantity: Math.min(99, next[existingIdx].quantity + qty),
      unitPriceRupees: incoming.unitPriceRupees || next[existingIdx].unitPriceRupees,
    };
    return { items: next, merged: true };
  }

  const created: FamilyListItem = {
    ...incoming,
    id: `fli-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    quantity: qty,
    purchased: false,
    addedAt: new Date().toISOString(),
  };

  return { items: [created, ...items], merged: false };
};

export const buildTemplateFamilyListItems = (
  templateId: FamilyListTemplateId,
  products: Product[],
  owner: FamilyMember
): FamilyListItem[] => {
  const tpl = FAMILY_LIST_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl || tpl.keywords.length === 0) return [];

  let list: FamilyListItem[] = [];
  for (const kw of tpl.keywords) {
    const match = products.find(
      (p) =>
        p.inStock &&
        (p.stockCount ?? 0) > 0 &&
        !(p as any).prescriptionRequired &&
        p.name.toLowerCase().includes(kw)
    );
    if (match) {
      list = addOrMergeFamilyListItem(list, {
        productId: match.id,
        name: match.name,
        weightOrSize: match.weightOrSize,
        unitPriceRupees: match.price,
        quantity: 1,
        requestedByMemberId: owner.id,
        requestedByMemberName: owner.name,
      }).items;
    }
  }
  return list;
};

export const computeFamilyListTotals = (list: FamilyShoppingList) => {
  const estimatedTotalPaise = list.items.reduce(
    (sum, it) => sum + toPaise(it.unitPriceRupees) * Math.max(1, it.quantity),
    0
  );
  const budgetPaise = toPaise(list.budgetRupees || 0);
  const purchasedCount = list.items.filter((it) => it.purchased).length;
  return {
    estimatedTotalPaise,
    budgetPaise,
    remainingBudgetPaise: budgetPaise > 0 ? budgetPaise - estimatedTotalPaise : 0,
    purchasedCount,
    totalCount: list.items.length,
  };
};

// ============================================================
// FAMILY SHOPPING CART & APPROVAL WORKFLOW
// ============================================================
export const addOrMergeFamilyCartItem = (
  cartItems: FamilyCartItem[],
  params: {
    product: Product;
    quantity: number;
    member: FamilyMember;
    requireApproval: boolean;
  }
): { items: FamilyCartItem[]; merged: boolean; error?: string } => {
  if (params.member.role === 'viewer' || !params.member.canAddToFamilyCart) {
    return { items: cartItems, merged: false, error: 'Viewer role cannot add items to the Family Cart.' };
  }
  const qty = Math.max(1, Math.min(Math.round(params.quantity || 1), 99));
  const initialStatus: FamilyPurchaseApprovalStatus =
    params.member.role === 'owner' || !params.requireApproval ? 'approved' : 'pending_approval';

  const idx = cartItems.findIndex(
    (it) =>
      it.productId === params.product.id &&
      it.requestedByMemberId === params.member.id &&
      it.approvalStatus !== 'purchased' &&
      it.approvalStatus !== 'rejected'
  );

  if (idx >= 0) {
    const next = [...cartItems];
    next[idx] = {
      ...next[idx],
      quantity: Math.min(99, next[idx].quantity + qty),
      unitPriceRupees: params.product.price,
      updatedAt: new Date().toISOString(),
    };
    return { items: next, merged: true };
  }

  const now = new Date().toISOString();
  const created: FamilyCartItem = {
    id: `fci-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    productId: params.product.id,
    productName: params.product.name,
    productImage: params.product.image,
    weightOrSize: params.product.weightOrSize,
    unitPriceRupees: params.product.price,
    quantity: qty,
    requestedByMemberId: params.member.id,
    requestedByMemberName: params.member.name,
    approvalStatus: initialStatus,
    addedAt: now,
    updatedAt: now,
  };

  return { items: [created, ...cartItems], merged: false };
};

export const transitionFamilyCartApproval = (
  cartItems: FamilyCartItem[],
  itemId: string,
  actor: FamilyMember,
  decision: 'approved' | 'rejected',
  rejectionReason?: string
): { items: FamilyCartItem[]; success: boolean; error?: string } => {
  if (!canMemberApprovePurchases(actor)) {
    return {
      items: cartItems,
      success: false,
      error: 'Only the Family Owner can approve or reject purchase requests.',
    };
  }
  const next = cartItems.map((it) =>
    it.id === itemId
      ? {
          ...it,
          approvalStatus: decision,
          rejectionReason: decision === 'rejected' ? rejectionReason || 'Rejected by Family Owner' : undefined,
          updatedAt: new Date().toISOString(),
        }
      : it
  );
  return { items: next, success: true };
};

export const computeFamilyCartSummary = (
  cartItems: FamilyCartItem[],
  householdBudgetRupees: number
): FamilyCartSummary => {
  const activeItems = cartItems.filter((i) => i.approvalStatus !== 'purchased');
  const memberMap = new Map<string, { memberId: string; memberName: string; subtotalPaise: number; itemCount: number }>();

  let totalPaise = 0;
  let approvedTotalPaise = 0;
  let pendingCount = 0;
  let approvedCount = 0;
  let rejectedCount = 0;

  for (const item of activeItems) {
    const linePaise = toPaise(item.unitPriceRupees) * Math.max(1, item.quantity);
    if (item.approvalStatus !== 'rejected') {
      totalPaise += linePaise;
    }
    if (item.approvalStatus === 'approved' || item.approvalStatus === 'added_to_cart') {
      approvedTotalPaise += linePaise;
      approvedCount += 1;
    } else if (item.approvalStatus === 'pending_approval' || item.approvalStatus === 'requested') {
      pendingCount += 1;
    } else if (item.approvalStatus === 'rejected') {
      rejectedCount += 1;
    }

    const existing = memberMap.get(item.requestedByMemberId);
    if (!existing) {
      memberMap.set(item.requestedByMemberId, {
        memberId: item.requestedByMemberId,
        memberName: item.requestedByMemberName,
        subtotalPaise: item.approvalStatus === 'rejected' ? 0 : linePaise,
        itemCount: 1,
      });
    } else {
      if (item.approvalStatus !== 'rejected') existing.subtotalPaise += linePaise;
      existing.itemCount += 1;
    }
  }

  const budgetPaise = toPaise(householdBudgetRupees || 0);
  return {
    totalPaise,
    approvedTotalPaise,
    pendingCount,
    approvedCount,
    rejectedCount,
    memberSubtotals: Array.from(memberMap.values()),
    budgetPaise,
    remainingBudgetPaise: budgetPaise > 0 ? budgetPaise - totalPaise : 0,
  };
};

/**
 * Validate approved Family Cart items against live catalogue prices & stock
 * before transferring into the existing personal Cart/Checkout flow.
 */
export const validateApprovedFamilyCartForCheckout = (
  cartItems: FamilyCartItem[],
  liveProducts: Product[]
): FamilyCartCheckoutValidation => {
  const liveMap = new Map<string, Product>();
  liveProducts.forEach((p) => liveMap.set(p.id, p));

  const validItems: FamilyCartCheckoutValidation['validItems'] = [];
  const skippedItems: FamilyCartCheckoutValidation['skippedItems'] = [];
  const priceChanges: FamilyCartCheckoutValidation['priceChanges'] = [];
  const mergedQtyByProduct = new Map<string, { product: Product; quantity: number; familyItemId: string }>();

  for (const item of cartItems) {
    if (item.approvalStatus !== 'approved') {
      if (item.approvalStatus === 'pending_approval' || item.approvalStatus === 'requested') {
        skippedItems.push({ name: item.productName, reason: 'not_approved' });
      }
      continue;
    }

    const live = liveMap.get(item.productId);
    if (!live) {
      skippedItems.push({ name: item.productName, reason: 'discontinued' });
      continue;
    }
    if (!live.inStock || (live.stockCount ?? 0) <= 0) {
      skippedItems.push({ name: live.name, reason: 'out_of_stock' });
      continue;
    }
    if (live.price !== item.unitPriceRupees) {
      priceChanges.push({
        name: live.name,
        previousPrice: item.unitPriceRupees,
        currentPrice: live.price,
      });
    }

    const prev = mergedQtyByProduct.get(live.id);
    const desiredQty = (prev?.quantity || 0) + item.quantity;
    const clampedQty = Math.max(
      1,
      Math.min(desiredQty, live.stockCount, BILLING_CONFIG.maxQuantityPerItem)
    );
    mergedQtyByProduct.set(live.id, {
      product: live,
      quantity: clampedQty,
      familyItemId: item.id,
    });
  }

  let subtotalPaise = 0;
  for (const entry of mergedQtyByProduct.values()) {
    validItems.push(entry);
    subtotalPaise += toPaise(entry.product.price) * entry.quantity;
  }

  const estimatedDeliveryPaise =
    subtotalPaise === 0
      ? 0
      : subtotalPaise >= BILLING_CONFIG.freeDeliveryThresholdPaise
      ? 0
      : BILLING_CONFIG.defaultDeliveryFeePaise;

  const estimatedHandlingPaise =
    subtotalPaise === 0
      ? 0
      : subtotalPaise >= BILLING_CONFIG.handlingFeeWaiverThresholdPaise
      ? 0
      : BILLING_CONFIG.handlingFeePaise;

  return {
    validItems,
    skippedItems,
    priceChanges,
    subtotalPaise,
    estimatedDeliveryPaise,
    estimatedHandlingPaise,
    estimatedPayablePaise: subtotalPaise + estimatedDeliveryPaise + estimatedHandlingPaise,
  };
};
