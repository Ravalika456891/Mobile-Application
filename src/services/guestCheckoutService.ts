import { CartItem, FirestoreCoupon, Order, Product, ProductVariant } from '../types';
import { evaluateCouponPreview, toPaise } from './billingService';

export const CHECKOUT_AUTH_MODAL_TITLE = 'Login to Continue';
export const CHECKOUT_AUTH_MODAL_MESSAGE =
  'Please log in or create an account to complete your purchase. Your cart items will be saved.';
export const CHECKOUT_AUTH_SESSION_EXPIRED_MESSAGE =
  'Your session has expired. Please log in again to complete your purchase. Your cart items will be saved.';
export const CHECKOUT_AUTH_MODAL_OPTIONS = [
  'Login',
  'Create Account',
  'Continue Shopping',
] as const;

export type CartMergeStrategy = 'dedupe_max' | 'combine' | 'keep_guest' | 'keep_account';

export interface CartConflictSummary {
  hasConflict: boolean;
  guestItemCount: number;
  accountItemCount: number;
  overlappingCount: number;
  overlappingProductNames: string[];
}

export interface CartPriceChange {
  productId: string;
  productName: string;
  oldPriceRupees: number;
  newPriceRupees: number;
}

export interface CartQuantityCapNotice {
  productId: string;
  productName: string;
  requestedQty: number;
  availableQty: number;
}

export interface CartRevalidationReport {
  mergedCart: CartItem[];
  priceChanges: CartPriceChange[];
  removedOutOfStock: string[];
  quantityCapped: CartQuantityCapNotice[];
  validCoupon: FirestoreCoupon | null;
  couponNotice: string | null;
}

export const getCartItemKey = (productId: string, variantId?: string | null): string =>
  `${String(productId || '').trim()}::${variantId ? String(variantId).trim() : 'default'}`;

/**
 * Detects whether merging a guest cart with an existing account cart requires
 * user confirmation (conflicting / existing account cart items).
 */
export const detectCartMergeConflict = (
  guestCart: CartItem[],
  accountCart: CartItem[]
): CartConflictSummary => {
  const cleanGuest = (guestCart || []).filter((i) => i && i.quantity > 0 && i.product?.id);
  const cleanAccount = (accountCart || []).filter((i) => i && i.quantity > 0 && i.product?.id);

  if (cleanGuest.length === 0 || cleanAccount.length === 0) {
    return {
      hasConflict: false,
      guestItemCount: cleanGuest.length,
      accountItemCount: cleanAccount.length,
      overlappingCount: 0,
      overlappingProductNames: [],
    };
  }

  const accountKeys = new Map<string, CartItem>();
  for (const item of cleanAccount) {
    accountKeys.set(getCartItemKey(item.product.id, item.selectedVariant?.id), item);
  }

  const overlappingNames: string[] = [];
  for (const gItem of cleanGuest) {
    const key = getCartItemKey(gItem.product.id, gItem.selectedVariant?.id);
    if (accountKeys.has(key)) {
      overlappingNames.push(gItem.product.name);
    }
  }

  return {
    hasConflict: true,
    guestItemCount: cleanGuest.length,
    accountItemCount: cleanAccount.length,
    overlappingCount: overlappingNames.length,
    overlappingProductNames: overlappingNames,
  };
};

const resolveLiveVariant = (
  liveProduct: Product,
  previousVariant?: ProductVariant
): ProductVariant | undefined => {
  if (!previousVariant) return undefined;
  const liveMatch = (liveProduct.variants || []).find((v) => v.id === previousVariant.id);
  return liveMatch || previousVariant;
};

/**
 * Merges guest + account carts according to the chosen strategy while preventing
 * accidental duplicate quantities and revalidating live prices, stock availability,
 * and active coupon eligibility.
 */
export const mergeAndRevalidateCarts = (params: {
  guestCart: CartItem[];
  accountCart: CartItem[];
  strategy: CartMergeStrategy;
  catalogProducts: Product[];
  appliedCoupon: FirestoreCoupon | null;
}): CartRevalidationReport => {
  const { guestCart, accountCart, strategy, catalogProducts, appliedCoupon } = params;

  const byKey = new Map<string, CartItem>();

  const ingest = (items: CartItem[], mode: 'set' | 'dedupe_max' | 'combine') => {
    for (const rawItem of items || []) {
      if (!rawItem?.product?.id || rawItem.quantity <= 0) continue;
      const key = getCartItemKey(rawItem.product.id, rawItem.selectedVariant?.id);
      const existing = byKey.get(key);
      if (!existing || mode === 'set') {
        byKey.set(key, {
          product: rawItem.product,
          selectedVariant: rawItem.selectedVariant,
          quantity: Math.floor(rawItem.quantity),
        });
      } else if (mode === 'dedupe_max') {
        existing.quantity = Math.max(existing.quantity, Math.floor(rawItem.quantity));
      } else if (mode === 'combine') {
        existing.quantity = existing.quantity + Math.floor(rawItem.quantity);
      }
    }
  };

  if (strategy === 'keep_guest') {
    ingest(guestCart, 'dedupe_max');
  } else if (strategy === 'keep_account') {
    ingest(accountCart, 'dedupe_max');
  } else if (strategy === 'combine') {
    ingest(accountCart, 'dedupe_max');
    ingest(guestCart, 'combine');
  } else {
    // Default 'dedupe_max': prevents accidental duplicate quantities across overlapping items
    ingest(accountCart, 'dedupe_max');
    ingest(guestCart, 'dedupe_max');
  }

  const mergedCart: CartItem[] = [];
  const priceChanges: CartPriceChange[] = [];
  const removedOutOfStock: string[] = [];
  const quantityCapped: CartQuantityCapNotice[] = [];

  for (const item of byKey.values()) {
    const liveProd = catalogProducts.find((p) => p.id === item.product.id) || item.product;
    const liveVariant = resolveLiveVariant(liveProd, item.selectedVariant);

    const oldUnitPrice = Number(
      item.selectedVariant ? item.selectedVariant.price : item.product.price
    );
    const liveUnitPrice = Number(liveVariant ? liveVariant.price : liveProd.price);

    if (
      Number.isFinite(oldUnitPrice) &&
      Number.isFinite(liveUnitPrice) &&
      oldUnitPrice !== liveUnitPrice
    ) {
      priceChanges.push({
        productId: liveProd.id,
        productName: liveProd.name,
        oldPriceRupees: oldUnitPrice,
        newPriceRupees: liveUnitPrice,
      });
    }

    const rawStock = liveVariant
      ? liveVariant.stock ?? liveVariant.stockCount ?? liveProd.stockCount ?? 0
      : liveProd.stockCount ?? 0;
    const maxStock = Math.max(0, Math.floor(Number(rawStock) || 0));

    if (!liveProd.inStock || maxStock <= 0) {
      removedOutOfStock.push(liveProd.name);
      continue;
    }

    const cappedQty = Math.min(item.quantity, maxStock, 99);
    if (cappedQty < item.quantity) {
      quantityCapped.push({
        productId: liveProd.id,
        productName: liveProd.name,
        requestedQty: item.quantity,
        availableQty: cappedQty,
      });
    }

    if (cappedQty > 0) {
      mergedCart.push({
        product: liveProd,
        selectedVariant: liveVariant,
        quantity: cappedQty,
      });
    }
  }

  // Revalidate active coupon against live revalidated cart subtotal
  let validCoupon: FirestoreCoupon | null = appliedCoupon;
  let couponNotice: string | null = null;
  if (appliedCoupon) {
    const subtotalPaise = mergedCart.reduce((sum, ci) => {
      const unitPaise = toPaise(ci.selectedVariant ? ci.selectedVariant.price : ci.product.price);
      return sum + unitPaise * ci.quantity;
    }, 0);

    if (mergedCart.length === 0) {
      validCoupon = null;
      couponNotice = `Coupon ${appliedCoupon.code} removed because your cart is empty.`;
    } else {
      const evalRes = evaluateCouponPreview(appliedCoupon, subtotalPaise);
      if (!evalRes.valid) {
        validCoupon = null;
        couponNotice =
          evalRes.reason || `Coupon ${appliedCoupon.code} is no longer valid after cart update.`;
      }
    }
  }

  return {
    mergedCart,
    priceChanges,
    removedOutOfStock,
    quantityCapped,
    validCoupon,
    couponNotice,
  };
};

export const isAuthSessionExpiredError = (
  status?: number,
  errorMessage?: string | null
): boolean => {
  if (status === 401) return true;
  const msg = String(errorMessage || '').toLowerCase();
  if (!msg) return false;
  return (
    msg.includes('unauthorized') ||
    msg.includes('session expired') ||
    msg.includes('token expired') ||
    msg.includes('authentication required') ||
    msg.includes('http 401')
  );
};

/**
 * Prevents duplicate order creation or payment retries after a mid-checkout
 * session expiration by reconciling any already-completed order matching the key.
 */
export const reconcilePendingOrderAttempt = (
  idempotencyKey: string | null | undefined,
  existingOrders: Order[]
): { alreadyCreated: boolean; existingOrder: Order | null } => {
  const cleanKey = String(idempotencyKey || '').trim();
  if (!cleanKey || !Array.isArray(existingOrders) || existingOrders.length === 0) {
    return { alreadyCreated: false, existingOrder: null };
  }

  const matched =
    existingOrders.find(
      (ord) =>
        (ord.idempotencyKey && String(ord.idempotencyKey).trim() === cleanKey) ||
        String(ord.id || '').trim() === cleanKey
    ) || null;

  return {
    alreadyCreated: Boolean(matched),
    existingOrder: matched,
  };
};
