import * as fs from 'fs';
import * as path from 'path';

export interface BillingRulesConfig {
  defaultDeliveryFeePaise: number;
  freeDeliveryThresholdPaise: number;
  handlingFeePaise: number;
  handlingFeeWaiverThresholdPaise: number;
  taxRateBps: number;
}

const DEFAULT_BILLING_RULES: BillingRulesConfig = {
  defaultDeliveryFeePaise: 2500,
  freeDeliveryThresholdPaise: 29900,
  handlingFeePaise: 500,
  handlingFeeWaiverThresholdPaise: 79900,
  taxRateBps: 500,
};

export const loadBillingRules = (): BillingRulesConfig => {
  const candidates = [
    path.resolve(process.cwd(), '../src/data/billingConfig.json'),
    path.resolve(__dirname, '../../../src/data/billingConfig.json'),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
        return {
          defaultDeliveryFeePaise: Number(parsed.defaultDeliveryFeePaise ?? DEFAULT_BILLING_RULES.defaultDeliveryFeePaise),
          freeDeliveryThresholdPaise: Number(parsed.freeDeliveryThresholdPaise ?? DEFAULT_BILLING_RULES.freeDeliveryThresholdPaise),
          handlingFeePaise: Number(parsed.handlingFeePaise ?? DEFAULT_BILLING_RULES.handlingFeePaise),
          handlingFeeWaiverThresholdPaise: Number(parsed.handlingFeeWaiverThresholdPaise ?? DEFAULT_BILLING_RULES.handlingFeeWaiverThresholdPaise),
          taxRateBps: Number(parsed.taxRateBps ?? DEFAULT_BILLING_RULES.taxRateBps),
        };
      } catch {
        return DEFAULT_BILLING_RULES;
      }
    }
  }
  return DEFAULT_BILLING_RULES;
};

export const toPaise = (rupees: number | string | null | undefined): number => {
  const num = Number(rupees);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.round(num * 100);
};

export const fromPaise = (paise: number): number => Math.round(paise) / 100;

export const parseWeightToBaseUnits = (
  weightLabel?: string | null
): { qty: number | null; unit: 'g' | 'ml' | 'pc' | null } => {
  if (!weightLabel) return { qty: null, unit: null };
  const s = weightLabel.toLowerCase().trim();
  const match = s.match(/(\d+(?:\.\d+)?)\s*(kg|g|l|litre|liter|ml|pcs|pc|pack|tabs?)/i);
  if (!match) return { qty: null, unit: null };
  const val = parseFloat(match[1]);
  const u = match[2].toLowerCase();
  if (u === 'kg') return { qty: val * 1000, unit: 'g' };
  if (u === 'g') return { qty: val, unit: 'g' };
  if (u === 'l' || u === 'litre' || u === 'liter') return { qty: val * 1000, unit: 'ml' };
  if (u === 'ml') return { qty: val, unit: 'ml' };
  return { qty: val, unit: 'pc' };
};

export type DeliveryTypeChoice = 'express' | 'standard' | 'saver' | 'scheduled';

export interface AuthoritativeBillInput {
  subtotalPaise: number;
  warehouseDeliveryFeePaise: number;
  warehouseFreeThresholdPaise: number;
  deliveryType: DeliveryTypeChoice;
  containsRxItems: boolean;
  couponDiscountPaise?: number;
  rewardDiscountPaise?: number;
  hasActivePlusMembership?: boolean;
  isGift?: boolean;
  giftWrapEnabled?: boolean;
  rules?: BillingRulesConfig;
}

export interface AuthoritativeBillOutput {
  subtotalPaise: number;
  couponDiscountPaise: number;
  rewardDiscountPaise: number;
  totalDiscountPaise: number;
  deliveryFeePaise: number;
  handlingFeePaise: number;
  giftFeePaise: number;
  taxPaise: number;
  totalPaise: number;
  effectiveDeliveryType: DeliveryTypeChoice;
}

/**
 * Pure server-authoritative integer-paise calculation matching QuickMart billing rules.
 * Blocks Express surcharge bypass when Rx items exist and applies gift fee only when gifted+wrapped.
 */
export const computeAuthoritativeBill = (
  input: AuthoritativeBillInput
): AuthoritativeBillOutput => {
  const rules = input.rules || loadBillingRules();
  const subtotal = Math.max(0, Math.round(input.subtotalPaise));
  const couponDisc = Math.min(subtotal, Math.max(0, Math.round(input.couponDiscountPaise || 0)));
  const rewardDisc = Math.min(
    Math.max(0, subtotal - couponDisc),
    Math.max(0, Math.round(input.rewardDiscountPaise || 0))
  );
  const netGoodsPaise = Math.max(0, subtotal - couponDisc - rewardDisc);

  // Rx carts cannot select Express delivery
  const effectiveDeliveryType: DeliveryTypeChoice =
    input.containsRxItems && input.deliveryType === 'express' ? 'standard' : input.deliveryType;

  let baseDelivery =
    subtotal >= input.warehouseFreeThresholdPaise || input.hasActivePlusMembership
      ? 0
      : input.warehouseDeliveryFeePaise;

  if (effectiveDeliveryType === 'express') {
    baseDelivery += 2900; // ₹29 express priority surcharge
  } else if (effectiveDeliveryType === 'saver' && baseDelivery > 0) {
    baseDelivery = Math.max(0, baseDelivery - 1000); // ₹10 saver discount when fee applies
  }

  const handlingFeePaise =
    subtotal >= rules.handlingFeeWaiverThresholdPaise || input.hasActivePlusMembership
      ? 0
      : rules.handlingFeePaise;

  const giftFeePaise = input.isGift && input.giftWrapEnabled ? 1900 : 0;

  const taxPaise = Math.round((netGoodsPaise * rules.taxRateBps) / 10000);
  const totalPaise = netGoodsPaise + baseDelivery + handlingFeePaise + giftFeePaise + taxPaise;

  return {
    subtotalPaise: subtotal,
    couponDiscountPaise: couponDisc,
    rewardDiscountPaise: rewardDisc,
    totalDiscountPaise: couponDisc + rewardDisc,
    deliveryFeePaise: baseDelivery,
    handlingFeePaise,
    giftFeePaise,
    taxPaise,
    totalPaise,
    effectiveDeliveryType,
  };
};
