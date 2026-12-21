import { Product } from '../types';
import { extractVerifiedNutrition } from './healthyService';
import { isRxRestrictedProduct } from './voiceAndScanService';

export type SubstitutionPolicy =
  | 'ask_before_replacing'
  | 'allow_within_limit'
  | 'remove_unavailable'
  | 'do_not_replace';

export interface ItemSubstitutionPreference {
  productId: string;
  policy: SubstitutionPolicy;
  preferredBrand?: string;
  maxPriceRupees?: number | null;
  acceptableSize?: string;
  avoidAllergens?: string[];
}

export interface CustomerSubstitutionPreferences {
  customerId: string;
  defaultPolicy: SubstitutionPolicy;
  maxPriceIncreasePercent: number;
  maxReplacementPriceRupees: number | null;
  preferredBrand: string;
  acceptablePackageSize: string;
  avoidAllergens: string[];
  itemOverrides: Record<string, ItemSubstitutionPreference>;
  updatedAt: string;
}

/**
 * Post-order automatic stock swaps and payment price adjustments stay inactive until
 * centralized warehouse inventory + refund/adjustment backend workflows are activated.
 */
export const LIVE_POST_ORDER_SUBSTITUTION_ACTIVE = false;

export const SUBSTITUTION_POLICY_LABELS: Record<SubstitutionPolicy, string> = {
  ask_before_replacing: 'Ask before replacing',
  allow_within_limit: 'Allow eligible swap within price limit',
  remove_unavailable: 'Remove unavailable item',
  do_not_replace: 'Do not replace',
};

export const createDefaultSubstitutionPreferences = (
  customerId: string
): CustomerSubstitutionPreferences => ({
  customerId: String(customerId || 'guest').trim() || 'guest',
  defaultPolicy: 'ask_before_replacing',
  maxPriceIncreasePercent: 10,
  maxReplacementPriceRupees: null,
  preferredBrand: '',
  acceptablePackageSize: '',
  avoidAllergens: [],
  itemOverrides: {},
  updatedAt: new Date().toISOString(),
});

/**
 * Prescription / healthcare items must NEVER be auto-substituted.
 */
export const isSubstitutionProhibitedForProduct = (product: Product): boolean => {
  return isRxRestrictedProduct(product);
};

export const validateCandidateSubstitution = (params: {
  original: Product;
  candidate: Product;
  prefs: CustomerSubstitutionPreferences;
}): { allowed: boolean; reason: string } => {
  const { original, candidate, prefs } = params;
  if (isSubstitutionProhibitedForProduct(original) || isSubstitutionProhibitedForProduct(candidate)) {
    return {
      allowed: false,
      reason: 'Prescription and regulated pharmacy medicines cannot be automatically substituted.',
    };
  }

  const override = prefs.itemOverrides[original.id];
  const effectivePolicy = override?.policy || prefs.defaultPolicy;
  if (effectivePolicy === 'do_not_replace' || effectivePolicy === 'remove_unavailable') {
    return { allowed: false, reason: `Blocked by customer preference (${SUBSTITUTION_POLICY_LABELS[effectivePolicy]}).` };
  }
  if (effectivePolicy === 'ask_before_replacing') {
    return { allowed: false, reason: 'Explicit customer confirmation is required before replacing.' };
  }

  // Allergen conflict check across declared allergens, verified ingredients & product name
  const combinedAvoid = Array.from(
    new Set([
      ...(prefs.avoidAllergens || []),
      ...(override?.avoidAllergens || []),
    ].map((a) => a.trim().toLowerCase()).filter(Boolean))
  );
  if (combinedAvoid.length > 0) {
    const nutr = extractVerifiedNutrition(candidate);
    const hay = `${nutr.allergens.join(' ')} ${nutr.ingredients || ''} ${candidate.name || ''}`.toLowerCase();
    const hit = combinedAvoid.find((avoid) => hay.includes(avoid));
    if (hit) {
      return {
        allowed: false,
        reason: `Blocked due to conflicting allergen requirement (${hit}).`,
      };
    }
  }

  // Price cap enforcement
  const maxByItem = override?.maxPriceRupees ?? null;
  const maxByGlobal = prefs.maxReplacementPriceRupees ?? null;
  const maxByPct = Math.round(
    original.price * (1 + Math.max(0, prefs.maxPriceIncreasePercent || 0) / 100)
  );
  const priceCaps = [maxByItem, maxByGlobal, maxByPct].filter(
    (v): v is number => typeof v === 'number' && v > 0
  );
  const ceiling = priceCaps.length > 0 ? Math.min(...priceCaps) : original.price;
  if (candidate.price > ceiling) {
    return {
      allowed: false,
      reason: `Candidate price ₹${candidate.price} exceeds approved limit of ₹${ceiling}.`,
    };
  }

  if (!candidate.inStock || (candidate.stockCount ?? 0) <= 0) {
    return { allowed: false, reason: 'Candidate replacement is out of stock.' };
  }

  return { allowed: true, reason: 'Eligible replacement within customer-confirmed limits.' };
};
