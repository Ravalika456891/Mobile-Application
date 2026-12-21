import { CartItem, FirestoreCoupon } from '../types';
import { formatPaise, toPaise } from './billingService';

export interface EvaluatedCoupon {
  coupon: FirestoreCoupon;
  eligible: boolean;
  discountPaise: number;
  finalPayablePaise: number;
  reason?: string;
}

export interface SmartCouponAnalysis {
  bestCoupon: EvaluatedCoupon | null;
  eligibleCoupons: EvaluatedCoupon[];
  ineligibleCoupons: EvaluatedCoupon[];
}

export interface SmartCouponEvaluationInput {
  coupons: FirestoreCoupon[];
  cart: CartItem[];
  itemSubtotalPaise: number;
  deliveryFeePaise: number;
  handlingFeePaise?: number;
  taxPaise?: number;
  completedOrderCount?: number;
  paymentMethod?: string;
  now?: Date;
}

/**
 * Evaluate a single coupon against current cart items, subtotal, delivery fee,
 * expiry, category/product/brand restrictions, first-order rules, and max discount cap.
 */
export const evaluateSingleCoupon = (
  coupon: FirestoreCoupon,
  input: SmartCouponEvaluationInput
): EvaluatedCoupon => {
  const basePayablePaise =
    input.itemSubtotalPaise +
    input.deliveryFeePaise +
    (input.handlingFeePaise || 0) +
    (input.taxPaise || 0);

  if (!coupon || !coupon.code) {
    return { coupon, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: 'Invalid coupon' };
  }

  if (!coupon.isActive) {
    return { coupon, eligible: false, discountPaise: 0, finalPayablePaise: basePayablePaise, reason: 'Coupon is currently inactive' };
  }

  const now = input.now || new Date();
  const expRaw = (coupon as any).expiresAt || (coupon as any).expiryDate;
  if (expRaw) {
    const exp = new Date(expRaw);
    if (!Number.isNaN(exp.getTime()) && exp.getTime() < now.getTime()) {
      return {
        coupon,
        eligible: false,
        discountPaise: 0,
        finalPayablePaise: basePayablePaise,
        reason: `Expired on ${exp.toISOString().slice(0, 10)}`,
      };
    }
  }

  const startAt = (coupon as any).startDate || (coupon as any).startsAt;
  if (startAt) {
    const st = new Date(startAt);
    if (!Number.isNaN(st.getTime()) && st.getTime() > now.getTime()) {
      return {
        coupon,
        eligible: false,
        discountPaise: 0,
        finalPayablePaise: basePayablePaise,
        reason: `Starts on ${st.toISOString().slice(0, 10)}`,
      };
    }
  }

  // First-order eligibility check
  if ((coupon as any).firstOrderOnly && (input.completedOrderCount || 0) > 0) {
    return {
      coupon,
      eligible: false,
      discountPaise: 0,
      finalPayablePaise: basePayablePaise,
      reason: 'Valid on first QuickMart order only',
    };
  }

  // Payment method eligibility check
  const allowedPayments: string[] | undefined = (coupon as any).applicablePaymentMethods;
  if (
    allowedPayments &&
    allowedPayments.length > 0 &&
    input.paymentMethod &&
    !allowedPayments.map((p) => p.toLowerCase()).includes(input.paymentMethod.toLowerCase())
  ) {
    return {
      coupon,
      eligible: false,
      discountPaise: 0,
      finalPayablePaise: basePayablePaise,
      reason: `Valid only with ${allowedPayments.join(' / ')}`,
    };
  }

  // Filter eligible cart items for category/product/brand-specific coupons
  const applicableCategories: string[] | undefined = (coupon as any).applicableCategories;
  const applicableProducts: string[] | undefined = (coupon as any).applicableProducts;
  const applicableBrands: string[] | undefined = (coupon as any).applicableBrands;

  let eligibleSubtotalPaise = input.itemSubtotalPaise;
  const hasItemScope =
    (applicableCategories && applicableCategories.length > 0) ||
    (applicableProducts && applicableProducts.length > 0) ||
    (applicableBrands && applicableBrands.length > 0);

  if (hasItemScope) {
    const matchingItems = input.cart.filter((item) => {
      const p = item.product;
      const catOk =
        !applicableCategories ||
        applicableCategories.length === 0 ||
        applicableCategories.includes(String(p.category));
      const prodOk =
        !applicableProducts ||
        applicableProducts.length === 0 ||
        applicableProducts.includes(p.id);
      const brandOk =
        !applicableBrands ||
        applicableBrands.length === 0 ||
        (p.brand && applicableBrands.map((b) => b.toLowerCase()).includes(p.brand.toLowerCase()));
      return catOk && prodOk && brandOk;
    });

    eligibleSubtotalPaise = matchingItems.reduce(
      (sum, item) => sum + toPaise(item.selectedVariant?.price ?? item.product.price) * item.quantity,
      0
    );

    if (eligibleSubtotalPaise <= 0) {
      return {
        coupon,
        eligible: false,
        discountPaise: 0,
        finalPayablePaise: basePayablePaise,
        reason: 'No eligible items in cart for this offer',
      };
    }
  }

  // Minimum order value check
  const minOrderPaise = toPaise(coupon.minOrderValue || 0);
  if (eligibleSubtotalPaise < minOrderPaise) {
    const diff = minOrderPaise - eligibleSubtotalPaise;
    return {
      coupon,
      eligible: false,
      discountPaise: 0,
      finalPayablePaise: basePayablePaise,
      reason: `Add ${formatPaise(diff)} more (min order ${formatPaise(minOrderPaise)})`,
    };
  }

  // Compute actual discount in integer paise
  let discountPaise = 0;
  const isFreeDelivery =
    (coupon as any).discountType === 'free_delivery' ||
    /freedel/i.test(coupon.code);

  if (isFreeDelivery) {
    discountPaise = input.deliveryFeePaise;
    if (discountPaise <= 0) {
      return {
        coupon,
        eligible: false,
        discountPaise: 0,
        finalPayablePaise: basePayablePaise,
        reason: 'Delivery is already FREE on this order',
      };
    }
  } else if (coupon.discountType === 'percentage') {
    discountPaise = Math.round((eligibleSubtotalPaise * Number(coupon.discountValue || 0)) / 100);
    if (coupon.maxDiscount && coupon.maxDiscount > 0) {
      discountPaise = Math.min(discountPaise, toPaise(coupon.maxDiscount));
    }
  } else {
    discountPaise = toPaise(coupon.discountValue || 0);
  }

  // Never discount more than eligible subtotal (except free delivery)
  if (!isFreeDelivery) {
    discountPaise = Math.min(discountPaise, eligibleSubtotalPaise);
  }

  if (discountPaise <= 0) {
    return {
      coupon,
      eligible: false,
      discountPaise: 0,
      finalPayablePaise: basePayablePaise,
      reason: 'No discount applicable',
    };
  }

  return {
    coupon,
    eligible: true,
    discountPaise,
    finalPayablePaise: Math.max(0, basePayablePaise - discountPaise),
  };
};

/**
 * Evaluate all available coupons and recommend the single best eligible coupon
 * providing the highest valid savings (respecting non-stacking rules).
 */
export const analyzeBestCoupon = (
  input: SmartCouponEvaluationInput
): SmartCouponAnalysis => {
  const seenCodes = new Set<string>();
  const eligibleCoupons: EvaluatedCoupon[] = [];
  const ineligibleCoupons: EvaluatedCoupon[] = [];

  for (const coupon of input.coupons || []) {
    const code = String(coupon.code || '').trim().toUpperCase();
    if (!code || seenCodes.has(code)) continue;
    seenCodes.add(code);

    const evaluated = evaluateSingleCoupon(coupon, input);
    if (evaluated.eligible) {
      eligibleCoupons.push(evaluated);
    } else {
      ineligibleCoupons.push(evaluated);
    }
  }

  // Sort eligible by highest actual savings, then lowest final payable
  eligibleCoupons.sort((a, b) => {
    if (b.discountPaise !== a.discountPaise) return b.discountPaise - a.discountPaise;
    return a.finalPayablePaise - b.finalPayablePaise;
  });

  return {
    bestCoupon: eligibleCoupons[0] || null,
    eligibleCoupons,
    ineligibleCoupons,
  };
};
