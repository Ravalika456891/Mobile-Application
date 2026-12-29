import billingConfigData from '../data/billingConfig.json';
import {
  BillBreakdown,
  CartItem,
  Coupon,
  DeliveryType,
  FirestoreCoupon,
  ServiceabilityEvaluation,
} from '../types';
import { computeValidatedDeliveryAndGiftFees } from './deliveryOptionsService';

export interface BillingConfig {
  version: string;
  currency: string;
  currencySymbol: string;
  isSampleConfiguration: boolean;
  defaultDeliveryFeePaise: number;
  freeDeliveryThresholdPaise: number;
  handlingFeePaise: number;
  handlingFeeWaiverThresholdPaise: number;
  taxRateBps: number;
  taxLabel: string;
  maxQuantityPerItem: number;
  disclaimer: string;
}

export const BILLING_CONFIG: BillingConfig = billingConfigData as BillingConfig;

/**
 * Convert rupees to integer paise (1 INR = 100 paise) safely without floating-point drift.
 */
export const toPaise = (rupees: number | string | undefined | null): number => {
  const num = Number(rupees);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
};

/**
 * Convert integer paise back to rupee number (2 decimal precision).
 */
export const fromPaise = (paise: number): number => {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  return safe / 100;
};

/**
 * Format integer paise cleanly as INR currency string (e.g. ₹180 or ₹180.50).
 */
export const formatPaise = (paise: number): string => {
  const safe = Number.isFinite(paise) ? Math.round(paise) : 0;
  const isWholeRupee = safe % 100 === 0;
  const rupees = safe / 100;
  return `${BILLING_CONFIG.currencySymbol}${isWholeRupee ? rupees.toFixed(0) : rupees.toFixed(2)}`;
};

export interface CouponValidationResult {
  valid: boolean;
  discountPaise: number;
  reason?: string;
  coupon?: FirestoreCoupon;
  validatedBy: 'client-preview' | 'trusted-backend';
}

/**
 * Normalize legacy Coupon or FirestoreCoupon into FirestoreCoupon shape.
 */
export const normalizeCoupon = (c: Coupon | FirestoreCoupon): FirestoreCoupon => {
  const discountType: 'fixed' | 'percentage' =
    (c as FirestoreCoupon).discountType === 'fixed' ? 'fixed' : 'percentage';
  const discountValue =
    typeof (c as FirestoreCoupon).discountValue === 'number'
      ? (c as FirestoreCoupon).discountValue
      : Number((c as Coupon).discountPercentage || 0);
  const minOrderValue =
    typeof (c as FirestoreCoupon).minOrderValue === 'number'
      ? (c as FirestoreCoupon).minOrderValue
      : Number((c as Coupon).minOrder || 0);

  return {
    code: String(c.code || '').trim().toUpperCase(),
    discountType,
    discountValue,
    minOrderValue,
    maxDiscount: Number(c.maxDiscount || 0),
    expiryDate: (c as FirestoreCoupon).expiryDate || '2027-12-31T23:59:59.000Z',
    usageLimit:
      typeof (c as FirestoreCoupon).usageLimit === 'number'
        ? (c as FirestoreCoupon).usageLimit
        : 100,
    usedCount:
      typeof (c as FirestoreCoupon).usedCount === 'number'
        ? (c as FirestoreCoupon).usedCount
        : 0,
    isActive:
      typeof (c as FirestoreCoupon).isActive === 'boolean'
        ? (c as FirestoreCoupon).isActive
        : true,
    isTestCoupon:
      typeof (c as FirestoreCoupon).isTestCoupon === 'boolean'
        ? (c as FirestoreCoupon).isTestCoupon
        : true,
    description: c.description || '',
  };
};

/**
 * Client-side coupon eligibility & integer-paise discount preview.
 * Final eligibility and usage limits MUST be validated by the trusted backend before order confirmation.
 */
export const evaluateCouponPreview = (
  rawCoupon: Coupon | FirestoreCoupon | null | undefined,
  itemSubtotalPaise: number,
  nowMs: number = Date.now()
): CouponValidationResult => {
  if (!rawCoupon) {
    return { valid: false, discountPaise: 0, reason: 'No coupon selected.', validatedBy: 'client-preview' };
  }

  const coupon = normalizeCoupon(rawCoupon);

  if (!coupon.isActive) {
    return {
      valid: false,
      discountPaise: 0,
      reason: `Coupon ${coupon.code} is currently inactive.`,
      coupon,
      validatedBy: 'client-preview',
    };
  }

  const expiryMs = Date.parse(coupon.expiryDate);
  if (Number.isFinite(expiryMs) && nowMs > expiryMs) {
    return {
      valid: false,
      discountPaise: 0,
      reason: `Coupon ${coupon.code} has expired.`,
      coupon,
      validatedBy: 'client-preview',
    };
  }

  if (coupon.usageLimit > 0 && coupon.usedCount >= coupon.usageLimit) {
    return {
      valid: false,
      discountPaise: 0,
      reason: `Coupon ${coupon.code} has reached its usage limit.`,
      coupon,
      validatedBy: 'client-preview',
    };
  }

  const minOrderPaise = toPaise(coupon.minOrderValue);
  if (itemSubtotalPaise < minOrderPaise) {
    const remaining = minOrderPaise - itemSubtotalPaise;
    return {
      valid: false,
      discountPaise: 0,
      reason: `Add ${formatPaise(remaining)} more to use ${coupon.code} (Min order ${formatPaise(minOrderPaise)}).`,
      coupon,
      validatedBy: 'client-preview',
    };
  }

  let discountPaise = 0;
  if (coupon.discountType === 'fixed') {
    discountPaise = toPaise(coupon.discountValue);
  } else {
    // Integer arithmetic: (subtotalPaise * percentage) / 100 rounded to nearest paise
    discountPaise = Math.round((itemSubtotalPaise * coupon.discountValue) / 100);
  }

  const maxDiscountPaise = toPaise(coupon.maxDiscount);
  if (maxDiscountPaise > 0) {
    discountPaise = Math.min(discountPaise, maxDiscountPaise);
  }
  discountPaise = Math.max(0, Math.min(discountPaise, itemSubtotalPaise));

  return {
    valid: true,
    discountPaise,
    coupon,
    validatedBy: 'client-preview',
  };
};

/**
 * Full integer-paise bill breakdown for Cart & Checkout display.
 * All intermediate calculations use integer paise to prevent IEEE-754 floating-point errors.
 */
export const calculateBillBreakdown = (params: {
  cart: CartItem[];
  coupon?: Coupon | FirestoreCoupon | null;
  serviceability?: ServiceabilityEvaluation | null;
  tipRupees?: number;
  deliveryType?: DeliveryType | null;
  isGift?: boolean;
  giftWrapEnabled?: boolean;
  config?: BillingConfig;
}): BillBreakdown => {
  const cfg = params.config || BILLING_CONFIG;
  const cart = params.cart || [];

  let itemSubtotalPaise = 0;
  let mrpTotalPaise = 0;

  for (const item of cart) {
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    if (qty === 0) continue;

    const unitPricePaise = toPaise(
      item.selectedVariant ? item.selectedVariant.price : item.product.price
    );
    const unitMrpRaw = item.selectedVariant?.originalPrice ?? item.product.originalPrice;
    const unitMrpPaise = Math.max(unitPricePaise, toPaise(unitMrpRaw || 0));

    itemSubtotalPaise += unitPricePaise * qty;
    mrpTotalPaise += unitMrpPaise * qty;
  }

  const productDiscountPaise = Math.max(0, mrpTotalPaise - itemSubtotalPaise);

  let couponDiscountPaise = 0;
  if (params.coupon && itemSubtotalPaise > 0) {
    const evalRes = evaluateCouponPreview(params.coupon, itemSubtotalPaise);
    if (evalRes.valid) {
      couponDiscountPaise = evalRes.discountPaise;
    }
  }

  const taxableBasePaise = Math.max(0, itemSubtotalPaise - couponDiscountPaise);

  // Configurable delivery charge (can also respect serviceable zone override)
  const zoneFeePaise =
    params.serviceability && params.serviceability.isServiceable
      ? toPaise(params.serviceability.deliveryFee)
      : cfg.defaultDeliveryFeePaise;
  const freeThresholdPaise =
    params.serviceability && params.serviceability.isServiceable && params.serviceability.freeDeliveryThreshold > 0
      ? toPaise(params.serviceability.freeDeliveryThreshold)
      : cfg.freeDeliveryThresholdPaise;

  const baseStandardFeePaise =
    itemSubtotalPaise === 0
      ? 0
      : itemSubtotalPaise >= freeThresholdPaise
      ? 0
      : zoneFeePaise;

  const validatedFees = computeValidatedDeliveryAndGiftFees({
    deliveryType: params.deliveryType,
    baseStandardFeePaise,
    subtotalPaise: itemSubtotalPaise,
    isServiceable: Boolean(params.serviceability?.isServiceable),
    hasCartItems: itemSubtotalPaise > 0,
    cart,
    isGift: params.isGift,
    giftWrapEnabled: params.giftWrapEnabled,
  });

  const deliveryFeePaise = validatedFees.deliveryFeePaise;
  const giftPackagingFeePaise = validatedFees.giftPackagingFeePaise;

  const handlingFeePaise =
    itemSubtotalPaise === 0
      ? 0
      : cfg.handlingFeeWaiverThresholdPaise > 0 &&
        itemSubtotalPaise >= cfg.handlingFeeWaiverThresholdPaise
      ? 0
      : cfg.handlingFeePaise;

  // Tax in integer paise using basis points (e.g., 500 bps = 5.00%)
  const taxPaise =
    taxableBasePaise === 0
      ? 0
      : Math.round((taxableBasePaise * cfg.taxRateBps) / 10000);

  const tipPaise = itemSubtotalPaise === 0 ? 0 : toPaise(params.tipRupees || 0);

  const totalPayablePaise = Math.max(
    0,
    taxableBasePaise + deliveryFeePaise + handlingFeePaise + giftPackagingFeePaise + taxPaise + tipPaise
  );

  const deliverySavingsPaise =
    itemSubtotalPaise > 0 && deliveryFeePaise < zoneFeePaise ? zoneFeePaise - deliveryFeePaise : 0;
  const totalSavingsPaise = productDiscountPaise + couponDiscountPaise + deliverySavingsPaise;

  return {
    currency: cfg.currency,
    currencySymbol: cfg.currencySymbol,
    itemSubtotalPaise,
    mrpTotalPaise,
    productDiscountPaise,
    couponDiscountPaise,
    deliveryFeePaise,
    handlingFeePaise,
    taxPaise,
    tipPaise,
    giftPackagingFeePaise,
    deliveryType: validatedFees.deliveryType,
    totalPayablePaise,
    totalSavingsPaise,
    taxLabel: cfg.taxLabel,
    isClientEstimate: true,
    disclaimer: cfg.disclaimer,
    itemSubtotal: fromPaise(itemSubtotalPaise),
    productDiscount: fromPaise(productDiscountPaise),
    couponDiscount: fromPaise(couponDiscountPaise),
    deliveryFee: fromPaise(deliveryFeePaise),
    handlingFee: fromPaise(handlingFeePaise),
    tax: fromPaise(taxPaise),
    tip: fromPaise(tipPaise),
    giftPackagingFee: fromPaise(giftPackagingFeePaise),
    totalPayable: fromPaise(totalPayablePaise),
    totalSavings: fromPaise(totalSavingsPaise),
  };
};

/**
 * Return only active, non-expired coupons so expired/inactive test records
 * never leak into customer-facing "View All" counts or quick-apply chips.
 */
export const filterActiveUnexpiredCoupons = (
  coupons: (Coupon | FirestoreCoupon)[] | null | undefined,
  nowMs: number = Date.now()
): FirestoreCoupon[] => {
  if (!Array.isArray(coupons)) return [];
  return coupons
    .map((c) => normalizeCoupon(c))
    .filter((c) => {
      if (!c.code || !c.isActive) return false;
      const expiryMs = Date.parse(c.expiryDate);
      if (Number.isFinite(expiryMs) && nowMs > expiryMs) return false;
      return true;
    });
};

export interface CouponRevalidationResult {
  nextCoupon: FirestoreCoupon | null;
  removedCode: string | null;
  reason: string | null;
  shouldNotify: boolean;
  metadataUpdated: boolean;
}

/**
 * Pure helper to revalidate an already-applied coupon whenever cart subtotal,
 * cart contents, or live available coupons change. Never auto-reapplies a
 * removed coupon when `appliedCoupon` is null.
 */
export const revalidateAppliedCoupon = (
  appliedCoupon: Coupon | FirestoreCoupon | null | undefined,
  cart: CartItem[],
  availableCoupons: (Coupon | FirestoreCoupon)[] = [],
  nowMs: number = Date.now()
): CouponRevalidationResult => {
  if (!appliedCoupon) {
    return {
      nextCoupon: null,
      removedCode: null,
      reason: null,
      shouldNotify: false,
      metadataUpdated: false,
    };
  }

  const normalizedApplied = normalizeCoupon(appliedCoupon);
  const code = normalizedApplied.code;

  if (!Array.isArray(cart) || cart.length === 0) {
    return {
      nextCoupon: null,
      removedCode: code,
      reason: null,
      shouldNotify: false,
      metadataUpdated: false,
    };
  }

  const subtotalPaise = cart.reduce((sum, item) => {
    const qty = Math.max(0, Math.floor(Number(item.quantity) || 0));
    if (qty === 0) return sum;
    const unitPaise = toPaise(
      item.selectedVariant ? item.selectedVariant.price : item.product.price
    );
    return sum + unitPaise * qty;
  }, 0);

  if (subtotalPaise <= 0) {
    return {
      nextCoupon: null,
      removedCode: code,
      reason: null,
      shouldNotify: false,
      metadataUpdated: false,
    };
  }

  let latestCoupon = normalizedApplied;
  if (Array.isArray(availableCoupons) && availableCoupons.length > 0) {
    const match = availableCoupons.find(
      (c) => String(c.code || '').trim().toUpperCase() === code
    );
    if (!match) {
      return {
        nextCoupon: null,
        removedCode: code,
        reason: `Coupon ${code} was removed because it is no longer active or available.`,
        shouldNotify: true,
        metadataUpdated: false,
      };
    }
    latestCoupon = normalizeCoupon(match);
  }

  const evalRes = evaluateCouponPreview(latestCoupon, subtotalPaise, nowMs);
  if (!evalRes.valid) {
    const baseReason = evalRes.reason || `Coupon ${code} is no longer eligible.`;
    const reason = baseReason.includes(`Coupon ${code}`)
      ? baseReason
      : `Coupon ${code} removed: ${baseReason}`;
    return {
      nextCoupon: null,
      removedCode: code,
      reason,
      shouldNotify: true,
      metadataUpdated: false,
    };
  }

  const metadataUpdated =
    latestCoupon.discountType !== normalizedApplied.discountType ||
    latestCoupon.discountValue !== normalizedApplied.discountValue ||
    latestCoupon.minOrderValue !== normalizedApplied.minOrderValue ||
    latestCoupon.maxDiscount !== normalizedApplied.maxDiscount ||
    latestCoupon.expiryDate !== normalizedApplied.expiryDate ||
    latestCoupon.usageLimit !== normalizedApplied.usageLimit ||
    latestCoupon.usedCount !== normalizedApplied.usedCount ||
    latestCoupon.isActive !== normalizedApplied.isActive;

  return {
    nextCoupon: latestCoupon,
    removedCode: null,
    reason: null,
    shouldNotify: false,
    metadataUpdated,
  };
};
