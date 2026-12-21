import { Product } from '../types';
import { formatPaise, fromPaise, toPaise } from './billingService';
import {
  PackageSizeOption,
  StoragePreference,
  isBudgetEligibleProduct,
  recommendPackageSizes,
} from './budgetService';
import { KitchenInventoryItem, evaluateInventoryStatus } from './kitchenService';

export type ShoppingDuration = 'weekly' | 'fortnightly' | 'monthly';
export type ConsumptionIntensity = 'light' | 'moderate' | 'heavy';

export type QuantityCalcCategoryId =
  | 'rice'
  | 'atta'
  | 'dal-pulses'
  | 'vegetables'
  | 'fruits'
  | 'milk-dairy'
  | 'cooking-oil'
  | 'breakfast'
  | 'household-essentials';

export const DURATION_DAYS: Record<ShoppingDuration, number> = {
  weekly: 7,
  fortnightly: 14,
  monthly: 30,
};

export const INTENSITY_MULTIPLIER: Record<ConsumptionIntensity, number> = {
  light: 0.8,
  moderate: 1.0,
  heavy: 1.25,
};

export const QUANTITY_CALC_DISCLAIMER =
  'General household estimation guide only — not personalized medical or nutritional advice. Adjust consumption assumptions and quantities freely to match your household.';

export interface QuantityCategorySpec {
  id: QuantityCalcCategoryId;
  label: string;
  unit: 'kg' | 'L' | 'pack';
  basePerPersonPerWeek: number;
  catalogKeywords: string[];
  catalogCategories: string[];
  kitchenCategories: string[];
  isPerishable: boolean;
  shelfLifeGuidance: string;
}

export const QUANTITY_CALC_CATEGORIES: QuantityCategorySpec[] = [
  {
    id: 'rice',
    label: 'Rice',
    unit: 'kg',
    basePerPersonPerWeek: 1.2,
    catalogKeywords: ['rice', 'basmati', 'sona masoori', 'poha'],
    catalogCategories: ['atta-rice-dal-grains', 'rice-grains'],
    kitchenCategories: ['rice-atta-grains'],
    isPerishable: false,
    shelfLifeGuidance: 'Long dry-pantry shelf life (sealed airtight)',
  },
  {
    id: 'atta',
    label: 'Atta & Flour',
    unit: 'kg',
    basePerPersonPerWeek: 1.2,
    catalogKeywords: ['atta', 'flour', 'wheat', 'besan', 'maida'],
    catalogCategories: ['atta-rice-dal-grains', 'rice-grains'],
    kitchenCategories: ['rice-atta-grains'],
    isPerishable: false,
    shelfLifeGuidance: 'Store cool & dry; avoid buying more than 30 days supply',
  },
  {
    id: 'dal-pulses',
    label: 'Dal & Pulses',
    unit: 'kg',
    basePerPersonPerWeek: 0.5,
    catalogKeywords: ['dal', 'moong', 'toor', 'masoor', 'chana', 'rajma', 'pulse'],
    catalogCategories: ['atta-rice-dal-grains', 'rice-grains'],
    kitchenCategories: ['dals-pulses', 'rice-atta-grains'],
    isPerishable: false,
    shelfLifeGuidance: 'Long pantry shelf life when sealed',
  },
  {
    id: 'vegetables',
    label: 'Vegetables',
    unit: 'kg',
    basePerPersonPerWeek: 2.0,
    catalogKeywords: ['tomato', 'onion', 'potato', 'carrot', 'spinach', 'palak', 'beans', 'capsicum'],
    catalogCategories: ['fruits-vegetables', 'vegetables'],
    kitchenCategories: ['fruits-vegetables'],
    isPerishable: true,
    shelfLifeGuidance: 'Fresh perishable — prefer smaller packs for ≤7d use to minimize waste',
  },
  {
    id: 'fruits',
    label: 'Fruits',
    unit: 'kg',
    basePerPersonPerWeek: 1.0,
    catalogKeywords: ['apple', 'banana', 'orange', 'mango', 'pomegranate', 'grapes'],
    catalogCategories: ['fruits-vegetables', 'fruits'],
    kitchenCategories: ['fruits-vegetables'],
    isPerishable: true,
    shelfLifeGuidance: 'Fresh perishable — avoid oversized bulk quantities',
  },
  {
    id: 'milk-dairy',
    label: 'Milk & Dairy',
    unit: 'L',
    basePerPersonPerWeek: 2.5,
    catalogKeywords: ['milk', 'curd', 'paneer', 'butter', 'ghee', 'yogurt', 'cheese'],
    catalogCategories: ['dairy-bread-eggs', 'dairy'],
    kitchenCategories: ['milk-dairy'],
    isPerishable: true,
    shelfLifeGuidance: 'Refrigerated short shelf life — smaller regular packs prevent spoilage',
  },
  {
    id: 'cooking-oil',
    label: 'Cooking Oil',
    unit: 'L',
    basePerPersonPerWeek: 0.25,
    catalogKeywords: ['oil', 'sunflower', 'mustard', 'groundnut', 'olive'],
    catalogCategories: ['cooking-oils-essentials', 'cooking-essentials'],
    kitchenCategories: ['cooking-oils-ghee'],
    isPerishable: false,
    shelfLifeGuidance: 'Shelf-stable; multi-month storage if sealed cool/dark',
  },
  {
    id: 'breakfast',
    label: 'Breakfast Products',
    unit: 'pack',
    basePerPersonPerWeek: 1.0,
    catalogKeywords: ['oats', 'cereal', 'bread', 'poha', 'muesli', 'tea', 'coffee'],
    catalogCategories: ['tea-coffee-breakfast', 'dairy-bread-eggs', 'snacks-munchies'],
    kitchenCategories: ['snacks-beverages', 'rice-atta-grains'],
    isPerishable: false,
    shelfLifeGuidance: 'Dry breakfast staples last well; check bread expiry dates',
  },
  {
    id: 'household-essentials',
    label: 'Household Essentials',
    unit: 'pack',
    basePerPersonPerWeek: 0.5,
    catalogKeywords: ['detergent', 'soap', 'dish', 'clean', 'tissue', 'paper', 'surf'],
    catalogCategories: ['home-care-cleaning', 'personal-care'],
    kitchenCategories: ['household-essentials', 'personal-care'],
    isPerishable: false,
    shelfLifeGuidance: 'Non-food household staple — bulk OK if storage space allows',
  },
];

export interface QuantityCalculatorPrefs {
  customerId: string;
  householdSize: number;
  duration: ShoppingDuration;
  selectedCategories: QuantityCalcCategoryId[];
  consumptionIntensity: ConsumptionIntensity;
  customRatesPerPersonPerWeek: Partial<Record<QuantityCalcCategoryId, number>>;
  storagePreference: StoragePreference;
  budgetRupees: number;
  deductKitchenInventory: boolean;
  updatedAt: string;
}

export interface CalculatedCategoryRequirement {
  categoryId: QuantityCalcCategoryId;
  label: string;
  unit: 'kg' | 'L' | 'pack';
  ratePerPersonPerWeek: number;
  isCustomRate: boolean;
  isManualOverride: boolean;
  estimatedRequiredQty: number;
  existingHouseholdQty: number;
  additionalRequiredQty: number;
  matchedProduct: Product | null;
  selectedOption: PackageSizeOption | null;
  alternativeOptions: PackageSizeOption[];
  packsToBuy: number;
  estimatedCostPaise: number;
  wasteWarning: string | null;
  shelfLifeGuidance: string;
  isPerishable: boolean;
}

export interface HouseholdQuantityCalculationResult {
  householdSize: number;
  duration: ShoppingDuration;
  days: number;
  consumptionIntensity: ConsumptionIntensity;
  storagePreference: StoragePreference;
  deductKitchenInventory: boolean;
  budgetPaise: number;
  estimatedTotalCostPaise: number;
  remainingBudgetPaise: number;
  isWithinBudget: boolean;
  requirements: CalculatedCategoryRequirement[];
  actionableCount: number;
  disclaimer: string;
  wasteAndStorageNotes: string[];
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

const parseSizeInCategoryUnit = (
  sizeText: string,
  targetUnit: 'kg' | 'L' | 'pack'
): number | null => {
  const raw = String(sizeText || '').toLowerCase().trim();
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|grams|ml|l|ltr|litre|litres|pcs|pc|pieces|pack|packs|units|unit)/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const u = m[2].toLowerCase();
  if (!Number.isFinite(val) || val <= 0) return null;

  if (targetUnit === 'kg') {
    if (u === 'kg') return val;
    if (u === 'g' || u === 'gm' || u === 'gms' || u === 'grams') return val / 1000;
  } else if (targetUnit === 'L') {
    if (u === 'l' || u === 'ltr' || u === 'litre' || u === 'litres') return val;
    if (u === 'ml') return val / 1000;
  } else {
    return val;
  }
  return null;
};

const sumMatchingKitchenStock = (
  spec: QuantityCategorySpec,
  kitchenItems: KitchenInventoryItem[],
  ref: Date
): number => {
  let total = 0;
  for (const item of kitchenItems || []) {
    if (!item || item.availableQuantity <= 0) continue;
    const ev = evaluateInventoryStatus(item, ref);
    if (ev.expiryStatus === 'expired') continue; // Never count expired stock

    const nameLower = item.productName.toLowerCase();
    const matchesKeyword = spec.catalogKeywords.some((kw) => nameLower.includes(kw));
    const matchesCat = spec.kitchenCategories.includes(item.category);
    if (!matchesKeyword && (!matchesCat || spec.id === 'rice' || spec.id === 'atta')) {
      if (!matchesKeyword) continue;
    }

    const u = String(item.unit || '').toLowerCase();
    if (spec.unit === 'kg') {
      if (u === 'kg') total += item.availableQuantity;
      else if (u === 'g') total += item.availableQuantity / 1000;
      else if (u === 'pack') total += item.availableQuantity; // fallback 1 pack ~ 1 unit when unit is pack
    } else if (spec.unit === 'L') {
      if (u === 'l') total += item.availableQuantity;
      else if (u === 'ml') total += item.availableQuantity / 1000;
      else if (u === 'bottle' || u === 'pack') total += item.availableQuantity;
    } else {
      total += item.availableQuantity;
    }
  }
  return round1(total);
};

const findBestCategoryProduct = (
  spec: QuantityCategorySpec,
  liveProducts: Product[]
): Product | null => {
  const candidates = (liveProducts || []).filter((p) => {
    if (!isBudgetEligibleProduct(p)) return false;
    const hay = `${p.name} ${p.subcategory} ${(p.tags || []).join(' ')}`.toLowerCase();
    const kwHit = spec.catalogKeywords.some((kw) => hay.includes(kw));
    const catHit = spec.catalogCategories.includes(String(p.category));
    return kwHit || (catHit && spec.id !== 'rice' && spec.id !== 'atta');
  });

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    const hayA = `${a.name} ${a.subcategory}`.toLowerCase();
    const hayB = `${b.name} ${b.subcategory}`.toLowerCase();
    const primaryKw = spec.catalogKeywords[0];
    const hitA = hayA.includes(primaryKw) ? 1 : 0;
    const hitB = hayB.includes(primaryKw) ? 1 : 0;
    if (hitA !== hitB) return hitB - hitA;
    return a.price - b.price;
  });

  return candidates[0];
};

/**
 * Computes household grocery quantity estimates across selected staple/household
 * categories, subtracts confirmed usable My Kitchen inventory, matches live
 * catalog pack sizes with shelf-life/waste protection, and compares against budget.
 */
export const calculateHouseholdQuantities = (params: {
  householdSize: number;
  duration: ShoppingDuration;
  selectedCategories: QuantityCalcCategoryId[];
  consumptionIntensity?: ConsumptionIntensity;
  customRatesPerPersonPerWeek?: Partial<Record<QuantityCalcCategoryId, number>>;
  manualQuantityOverrides?: Partial<Record<QuantityCalcCategoryId, number>>;
  preferredOptionIds?: Partial<Record<QuantityCalcCategoryId, string>>;
  storagePreference?: StoragePreference;
  budgetRupees?: number;
  deductKitchenInventory?: boolean;
  kitchenItems?: KitchenInventoryItem[];
  liveProducts: Product[];
  referenceDate?: Date;
}): HouseholdQuantityCalculationResult => {
  const ref = params.referenceDate || new Date();
  const householdSize = Math.max(1, Math.min(12, Math.round(params.householdSize || 2)));
  const duration: ShoppingDuration = params.duration || 'monthly';
  const days = DURATION_DAYS[duration] || 30;
  const consumptionIntensity: ConsumptionIntensity = params.consumptionIntensity || 'moderate';
  const intensityMult = INTENSITY_MULTIPLIER[consumptionIntensity] || 1;
  const storagePreference: StoragePreference = params.storagePreference || 'standard';
  const deductKitchenInventory = params.deductKitchenInventory !== false;
  const budgetPaise = toPaise(Math.max(0, Number(params.budgetRupees || 0)));

  const activeSpecs = QUANTITY_CALC_CATEGORIES.filter((c) =>
    params.selectedCategories.includes(c.id)
  );

  const requirements: CalculatedCategoryRequirement[] = [];
  const wasteSet = new Set<string>();

  for (const spec of activeSpecs) {
    const customRate = params.customRatesPerPersonPerWeek?.[spec.id];
    const isCustomRate =
      typeof customRate === 'number' && Number.isFinite(customRate) && customRate >= 0;
    const ratePerPersonPerWeek = isCustomRate ? customRate! : spec.basePerPersonPerWeek;

    const rawEstimated = round1(
      householdSize * ratePerPersonPerWeek * (days / 7) * intensityMult
    );
    const manualVal = params.manualQuantityOverrides?.[spec.id];
    const isManualOverride =
      typeof manualVal === 'number' && Number.isFinite(manualVal) && manualVal >= 0;

    const existingHouseholdQty = deductKitchenInventory
      ? sumMatchingKitchenStock(spec, params.kitchenItems || [], ref)
      : 0;

    const estimatedRequiredQty = isManualOverride ? round1(manualVal!) : rawEstimated;
    const additionalRequiredQty = isManualOverride
      ? round1(manualVal!)
      : deductKitchenInventory
        ? Math.max(0, round1(estimatedRequiredQty - existingHouseholdQty))
        : estimatedRequiredQty;

    const matchedProduct = findBestCategoryProduct(spec, params.liveProducts);
    let selectedOption: PackageSizeOption | null = null;
    let alternativeOptions: PackageSizeOption[] = [];
    let packsToBuy = 0;
    let estimatedCostPaise = 0;
    let wasteWarning: string | null = null;

    if (additionalRequiredQty > 0 && matchedProduct) {
      const basePackQty = parseSizeInCategoryUnit(matchedProduct.weightOrSize, spec.unit) || 1;
      const requiredMult = Math.max(1, Math.ceil(additionalRequiredQty / basePackQty));

      // Guard against food waste: perishables over >7d planning enforce 'compact' waste protection
      const effectiveStoragePref: StoragePreference =
        spec.isPerishable && days > 7 ? 'compact' : storagePreference;

      const packRec = recommendPackageSizes({
        target: matchedProduct,
        allProducts: params.liveProducts,
        requiredMultiplier: requiredMult,
        storagePreference: effectiveStoragePref,
        budgetCapRupees: budgetPaise > 0 ? fromPaise(budgetPaise) : null,
      });

      alternativeOptions = packRec.options.slice(0, 4);
      const preferredOptId = params.preferredOptionIds?.[spec.id];
      selectedOption =
        (preferredOptId
          ? alternativeOptions.find((o) => o.optionId === preferredOptId)
          : null) ||
        packRec.recommendedOption ||
        alternativeOptions[0] ||
        null;

      if (selectedOption) {
        packsToBuy = selectedOption.packsNeeded;
        estimatedCostPaise = selectedOption.totalCostForNeedPaise;
        if (spec.isPerishable && days > 7) {
          wasteWarning =
            'Perishable item: smaller fresh pack sizing recommended instead of bulk to reduce spoilage.';
          wasteSet.add(
            `${spec.label}: Avoid buying full ${days}-day perishable volume all at once; restock weekly.`
          );
        } else if (selectedOption.excessPercent > 25) {
          wasteWarning = `Selected pack includes ~${selectedOption.excessPercent}% extra above needed quantity.`;
        }
      } else {
        packsToBuy = Math.max(1, Math.ceil(additionalRequiredQty / basePackQty));
        estimatedCostPaise = toPaise(matchedProduct.price) * packsToBuy;
      }
    }

    requirements.push({
      categoryId: spec.id,
      label: spec.label,
      unit: spec.unit,
      ratePerPersonPerWeek,
      isCustomRate,
      isManualOverride,
      estimatedRequiredQty,
      existingHouseholdQty,
      additionalRequiredQty,
      matchedProduct,
      selectedOption,
      alternativeOptions,
      packsToBuy,
      estimatedCostPaise,
      wasteWarning,
      shelfLifeGuidance: spec.shelfLifeGuidance,
      isPerishable: spec.isPerishable,
    });
  }

  const estimatedTotalCostPaise = requirements.reduce(
    (sum, r) => sum + r.estimatedCostPaise,
    0
  );
  const remainingBudgetPaise = budgetPaise - estimatedTotalCostPaise;
  const actionableCount = requirements.filter(
    (r) => r.additionalRequiredQty > 0 && r.matchedProduct
  ).length;

  return {
    householdSize,
    duration,
    days,
    consumptionIntensity,
    storagePreference,
    deductKitchenInventory,
    budgetPaise,
    estimatedTotalCostPaise,
    remainingBudgetPaise,
    isWithinBudget: budgetPaise <= 0 || estimatedTotalCostPaise <= budgetPaise,
    requirements,
    actionableCount,
    disclaimer: QUANTITY_CALC_DISCLAIMER,
    wasteAndStorageNotes: Array.from(wasteSet),
  };
};

export const formatQuantityPlanAsShoppingList = (
  result: HouseholdQuantityCalculationResult
): {
  title: string;
  rawText: string;
  matchedCount: number;
  unmatchedCount: number;
  estimatedTotalPaise: number;
} => {
  const needed = result.requirements.filter((r) => r.additionalRequiredQty > 0);
  const lines = needed.map((r) => {
    if (r.selectedOption) {
      return `${r.selectedOption.product.name} (${r.selectedOption.variantSizeLabel}) x ${r.packsToBuy}`;
    }
    if (r.matchedProduct) {
      return `${r.matchedProduct.name} x ${r.packsToBuy || 1}`;
    }
    return `${r.label} - ${r.additionalRequiredQty} ${r.unit}`;
  });

  const matchedCount = needed.filter((r) => Boolean(r.matchedProduct)).length;
  const unmatchedCount = needed.length - matchedCount;
  const durLabel =
    result.duration === 'weekly'
      ? 'Weekly'
      : result.duration === 'fortnightly'
        ? 'Fortnightly'
        : 'Monthly';

  return {
    title: `${durLabel} Household Plan (${result.householdSize} people)`,
    rawText: lines.join('\n'),
    matchedCount,
    unmatchedCount,
    estimatedTotalPaise: result.estimatedTotalCostPaise,
  };
};
