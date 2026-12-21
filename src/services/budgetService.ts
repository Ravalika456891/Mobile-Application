import { CartItem, CategoryId, Order, Product, ServiceabilityEvaluation } from '../types';
import { BILLING_CONFIG, calculateBillBreakdown, fromPaise, toPaise } from './billingService';
import { KitchenInventoryItem, evaluateInventoryStatus } from './kitchenService';
import {
  HealthyCollectionId,
  extractVerifiedNutrition,
  ParsedNutritionProfile,
  matchesHealthyCollection,
} from './healthyService';

export const QUICK_BUDGET_PRESETS = [100, 250, 500, 1000, 2000, 5000] as const;

export type HouseholdSize = '1' | '2' | '3-4' | '5+';

export interface BudgetPreference {
  customerId: string;
  budgetRupees: number;
  selectedCategories: CategoryId[];
  householdSize: HouseholdSize;
  requiredProductIds: string[];
  preferredBrands: string[];
  updatedAt: string;
}

export interface UnitPriceInfo {
  unitPricePaise: number;
  unitLabel: string; // e.g. '₹40 / kg', '₹12 / 100g', '₹60 / L', '₹15 / pc'
  normalizedUnit: 'kg' | 'L' | 'pc' | 'pack';
  normalizedQty: number;
  dimension: 'weight' | 'volume' | 'count' | 'pack';
  perKgPaise?: number;
  per100gPaise?: number;
  perLitrePaise?: number;
  per100mlPaise?: number;
  perPiecePaise?: number;
}

export interface BudgetBasketItem {
  product: Product;
  quantity: number;
  lineTotalPaise: number;
  savingsPaise: number;
  unitPrice: UnitPriceInfo | null;
  isRequired: boolean;
  cheaperAlternative: Product | null;
}

export interface UnfulfilledRequirement {
  productId: string;
  productName: string;
  reason: 'out_of_stock' | 'exceeds_budget' | 'not_found';
  priceRupees: number;
}

export interface BudgetRecommendationResult {
  budgetPaise: number;
  basketSubtotalPaise: number;
  estimatedDeliveryPaise: number;
  estimatedHandlingPaise: number;
  estimatedTotalPaise: number;
  remainingBudgetPaise: number;
  utilizationPercent: number;
  statusColor: 'green' | 'orange' | 'red';
  estimatedSavingsPaise: number;
  items: BudgetBasketItem[];
  unfulfilled: UnfulfilledRequirement[];
}

export interface BudgetGenerationInput {
  budgetRupees: number;
  products: Product[];
  selectedCategories?: CategoryId[];
  householdSize?: HouseholdSize;
  requiredProductIds?: string[];
  preferredBrands?: string[];
  includeFeesInLimit?: boolean;
}

/**
 * Parse a product's weight/volume/count string (e.g., "500 g", "1 kg", "1 L", "250ml", "6 pcs", "280g (4-pack)")
 * and compute a normalized unit price for fair comparison.
 */
export const computeUnitPrice = (product: Product): UnitPriceInfo | null => {
  const raw = String(product.weightOrSize || '').toLowerCase().trim();
  const pricePaise = toPaise(product.price);
  if (!raw || pricePaise <= 0) return null;

  const match = raw.match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|grams|ml|l|ltr|litre|litres|pcs|pc|pieces|pack|packs|units|unit)/i);
  if (!match) return null;

  const value = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  if (!Number.isFinite(value) || value <= 0) return null;

  if (unit === 'kg') {
    const perKg = Math.round(pricePaise / value);
    const per100g = Math.round(perKg / 10);
    return {
      unitPricePaise: perKg,
      unitLabel: `₹${Math.round(fromPaise(perKg))}/kg`,
      normalizedUnit: 'kg',
      normalizedQty: value,
      dimension: 'weight',
      perKgPaise: perKg,
      per100gPaise: per100g,
    };
  }
  if (unit === 'g' || unit === 'gm' || unit === 'gms' || unit === 'grams') {
    const kgQty = value / 1000;
    const perKg = Math.round(pricePaise / kgQty);
    const per100g = Math.round(pricePaise / (value / 100));
    return {
      unitPricePaise: perKg,
      unitLabel: value < 500 ? `₹${Math.round(fromPaise(per100g))}/100g` : `₹${Math.round(fromPaise(perKg))}/kg`,
      normalizedUnit: 'kg',
      normalizedQty: kgQty,
      dimension: 'weight',
      perKgPaise: perKg,
      per100gPaise: per100g,
    };
  }
  if (unit === 'l' || unit === 'ltr' || unit === 'litre' || unit === 'litres') {
    const perL = Math.round(pricePaise / value);
    const per100ml = Math.round(perL / 10);
    return {
      unitPricePaise: perL,
      unitLabel: `₹${Math.round(fromPaise(perL))}/L`,
      normalizedUnit: 'L',
      normalizedQty: value,
      dimension: 'volume',
      perLitrePaise: perL,
      per100mlPaise: per100ml,
    };
  }
  if (unit === 'ml') {
    const lQty = value / 1000;
    const perL = Math.round(pricePaise / lQty);
    const per100ml = Math.round(pricePaise / (value / 100));
    return {
      unitPricePaise: perL,
      unitLabel: value < 500 ? `₹${Math.round(fromPaise(per100ml))}/100ml` : `₹${Math.round(fromPaise(perL))}/L`,
      normalizedUnit: 'L',
      normalizedQty: lQty,
      dimension: 'volume',
      perLitrePaise: perL,
      per100mlPaise: per100ml,
    };
  }
  if (unit === 'pcs' || unit === 'pc' || unit === 'pieces' || unit === 'units' || unit === 'unit') {
    const perPc = Math.round(pricePaise / value);
    return {
      unitPricePaise: perPc,
      unitLabel: `₹${Math.round(fromPaise(perPc))}/pc`,
      normalizedUnit: 'pc',
      normalizedQty: value,
      dimension: 'count',
      perPiecePaise: perPc,
    };
  }
  const perPack = Math.round(pricePaise / value);
  return {
    unitPricePaise: perPack,
    unitLabel: `₹${Math.round(fromPaise(perPack))}/pack`,
    normalizedUnit: 'pack',
    normalizedQty: value,
    dimension: 'pack',
    perPiecePaise: perPack,
  };
};

/**
 * Determine if a product is eligible for automated budget recommendations
 * (excludes prescription medicines so medical items are never auto-recommended).
 */
export const isBudgetEligibleProduct = (product: Product): boolean => {
  if (!product || !product.inStock || (product.stockCount ?? 0) <= 0) return false;
  if (product.price <= 0) return false;
  if ((product as any).prescriptionRequired || (product as any).isPrescriptionRequired) return false;
  const cat = String(product.category || '');
  if (cat === 'pharmacy-healthcare' || cat === 'pharmacy') return false;
  return true;
};

/**
 * Find a lower-priced in-stock alternative in the same category/subcategory.
 */
export const findCheaperAlternative = (
  target: Product,
  allProducts: Product[],
  excludedIds: Set<string>
): Product | null => {
  const candidates = allProducts.filter(
    (p) =>
      p.id !== target.id &&
      !excludedIds.has(p.id) &&
      isBudgetEligibleProduct(p) &&
      p.price < target.price &&
      (p.subcategory === target.subcategory || p.category === target.category)
  );
  if (candidates.length === 0) return null;

  // Prefer same subcategory first, then best unit value or lowest price
  candidates.sort((a, b) => {
    const sameSubA = a.subcategory === target.subcategory ? 1 : 0;
    const sameSubB = b.subcategory === target.subcategory ? 1 : 0;
    if (sameSubA !== sameSubB) return sameSubB - sameSubA;
    const unitA = computeUnitPrice(a)?.unitPricePaise ?? toPaise(a.price);
    const unitB = computeUnitPrice(b)?.unitPricePaise ?? toPaise(b.price);
    return unitA - unitB;
  });

  return candidates[0];
};

const ESSENTIAL_CATEGORY_PRIORITY: Record<string, number> = {
  'fruits-vegetables': 10,
  vegetables: 10,
  fruits: 9,
  'dairy-bread-eggs': 10,
  dairy: 10,
  'atta-rice-dal-grains': 9,
  'rice-grains': 9,
  'cooking-oils-essentials': 8,
  'cooking-essentials': 8,
  'masala-spices': 7,
  'tea-coffee-breakfast': 7,
  'home-care-cleaning': 6,
  'personal-care': 6,
  'snacks-munchies': 5,
  'beverages-drinks': 5,
};

const HOUSEHOLD_QTY_MULTIPLIER: Record<HouseholdSize, number> = {
  '1': 1,
  '2': 1,
  '3-4': 2,
  '5+': 2,
};

/**
 * Compute fees, utilization %, status color, and savings for any list of budget basket items.
 */
export const evaluateBudgetBasket = (
  budgetRupees: number,
  items: BudgetBasketItem[],
  unfulfilled: UnfulfilledRequirement[] = []
): BudgetRecommendationResult => {
  const safeBudget = Number.isFinite(budgetRupees) && budgetRupees > 0 ? budgetRupees : 0;
  const budgetPaise = toPaise(safeBudget);

  const basketSubtotalPaise = items.reduce((sum, item) => sum + item.lineTotalPaise, 0);
  const estimatedSavingsPaise = items.reduce((sum, item) => sum + item.savingsPaise, 0);

  const estimatedDeliveryPaise =
    basketSubtotalPaise === 0
      ? 0
      : basketSubtotalPaise >= BILLING_CONFIG.freeDeliveryThresholdPaise
      ? 0
      : BILLING_CONFIG.defaultDeliveryFeePaise;

  const estimatedHandlingPaise =
    basketSubtotalPaise === 0
      ? 0
      : basketSubtotalPaise >= BILLING_CONFIG.handlingFeeWaiverThresholdPaise
      ? 0
      : BILLING_CONFIG.handlingFeePaise;

  const estimatedTotalPaise =
    basketSubtotalPaise + estimatedDeliveryPaise + estimatedHandlingPaise;

  const remainingBudgetPaise = budgetPaise - basketSubtotalPaise;
  const utilizationPercent =
    budgetPaise > 0 ? Math.round((basketSubtotalPaise / budgetPaise) * 100) : 0;

  let statusColor: 'green' | 'orange' | 'red' = 'green';
  if (basketSubtotalPaise > budgetPaise) {
    statusColor = 'red';
  } else if (utilizationPercent >= 80) {
    statusColor = 'orange';
  }

  return {
    budgetPaise,
    basketSubtotalPaise,
    estimatedDeliveryPaise,
    estimatedHandlingPaise,
    estimatedTotalPaise,
    remainingBudgetPaise,
    utilizationPercent,
    statusColor,
    estimatedSavingsPaise,
    items,
    unfulfilled,
  };
};

/**
 * Deterministically generate a smart budget shopping basket from the existing catalogue.
 * Guarantees automatic recommendations NEVER exceed the selected budget.
 */
export const generateBudgetBasket = (
  input: BudgetGenerationInput
): BudgetRecommendationResult => {
  const safeBudget = Number.isFinite(input.budgetRupees) && input.budgetRupees > 0
    ? Math.min(input.budgetRupees, 100000)
    : 0;
  const budgetPaise = toPaise(safeBudget);
  const householdSize: HouseholdSize = input.householdSize || '2';
  const selectedCategories = input.selectedCategories || [];
  const requiredIds = input.requiredProductIds || [];
  const preferredBrands = (input.preferredBrands || []).map((b) => b.toLowerCase());

  if (budgetPaise <= 0) {
    return evaluateBudgetBasket(0, [], []);
  }

  const productMap = new Map<string, Product>();
  input.products.forEach((p) => productMap.set(p.id, p));

  const chosenItems: BudgetBasketItem[] = [];
  const chosenIds = new Set<string>();
  const unfulfilled: UnfulfilledRequirement[] = [];
  let spentPaise = 0;

  const buildItem = (product: Product, quantity: number, isRequired: boolean): BudgetBasketItem => {
    const unitPaise = toPaise(product.price);
    const origPaise =
      product.originalPrice && product.originalPrice > product.price
        ? toPaise(product.originalPrice)
        : unitPaise;
    return {
      product,
      quantity,
      lineTotalPaise: unitPaise * quantity,
      savingsPaise: Math.max(0, origPaise - unitPaise) * quantity,
      unitPrice: computeUnitPrice(product),
      isRequired,
      cheaperAlternative: findCheaperAlternative(product, input.products, chosenIds),
    };
  };

  // 1. Prioritize customer-selected required products first
  for (const reqId of requiredIds) {
    const prod = productMap.get(reqId);
    if (!prod) {
      unfulfilled.push({
        productId: reqId,
        productName: reqId,
        reason: 'not_found',
        priceRupees: 0,
      });
      continue;
    }
    if (!isBudgetEligibleProduct(prod)) {
      unfulfilled.push({
        productId: prod.id,
        productName: prod.name,
        reason: 'out_of_stock',
        priceRupees: prod.price,
      });
      continue;
    }
    const pricePaise = toPaise(prod.price);
    if (spentPaise + pricePaise > budgetPaise) {
      unfulfilled.push({
        productId: prod.id,
        productName: prod.name,
        reason: 'exceeds_budget',
        priceRupees: prod.price,
      });
      continue;
    }
    chosenIds.add(prod.id);
    spentPaise += pricePaise;
    chosenItems.push(buildItem(prod, 1, true));
  }

  // 2. Build candidate pool filtered by selected categories (if any)
  const pool = input.products.filter((p) => {
    if (chosenIds.has(p.id)) return false;
    if (!isBudgetEligibleProduct(p)) return false;
    if (selectedCategories.length > 0 && !selectedCategories.includes(p.category)) {
      return false;
    }
    return toPaise(p.price) <= budgetPaise - spentPaise;
  });

  // Score candidates: essential priority + preferred brand + discount value + affordability
  const scored = pool.map((p) => {
    let score = ESSENTIAL_CATEGORY_PRIORITY[p.category] || 3;
    if (p.brand && preferredBrands.includes(p.brand.toLowerCase())) {
      score += 8;
    }
    if (p.originalPrice && p.originalPrice > p.price) {
      const discPct = ((p.originalPrice - p.price) / p.originalPrice) * 100;
      score += Math.min(5, discPct / 5);
    }
    if (p.reviewsCount >= 200) score += 2;
    // Slight boost for affordable unit-value staples so small budgets get diverse essentials
    const priceRatio = toPaise(p.price) / Math.max(1, budgetPaise);
    if (priceRatio <= 0.35) score += 2;
    return { product: p, score };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.product.price - b.product.price;
  });

  const maxItems = safeBudget <= 250 ? 5 : safeBudget <= 500 ? 8 : safeBudget <= 1000 ? 12 : 16;
  const perCategoryCount = new Map<string, number>();
  const maxPerCategory = selectedCategories.length === 1 ? maxItems : 3;
  const qtyCap = HOUSEHOLD_QTY_MULTIPLIER[householdSize];

  for (const { product } of scored) {
    if (chosenItems.length >= maxItems) break;
    const catCount = perCategoryCount.get(product.category) || 0;
    if (catCount >= maxPerCategory) continue;

    const unitPaise = toPaise(product.price);
    const remaining = budgetPaise - spentPaise;
    if (unitPaise > remaining) continue;

    // For larger households & bigger budgets, allow qty 2 on low-cost daily staples if it fits comfortably
    let qty = 1;
    if (
      qtyCap > 1 &&
      safeBudget >= 1000 &&
      (ESSENTIAL_CATEGORY_PRIORITY[product.category] || 0) >= 9 &&
      unitPaise * 2 <= remaining &&
      unitPaise * 2 <= budgetPaise * 0.25 &&
      (product.stockCount ?? 0) >= 2
    ) {
      qty = 2;
    }

    chosenIds.add(product.id);
    spentPaise += unitPaise * qty;
    perCategoryCount.set(product.category, catCount + 1);
    chosenItems.push(buildItem(product, qty, false));
  }

  return evaluateBudgetBasket(safeBudget, chosenItems, unfulfilled);
};

/**
 * Revalidate a user-edited budget basket against current live catalogue prices & stock.
 */
export const revalidateBudgetBasket = (
  budgetRupees: number,
  currentItems: BudgetBasketItem[],
  liveProducts: Product[],
  unfulfilled: UnfulfilledRequirement[] = []
): {
  result: BudgetRecommendationResult;
  removedForStock: string[];
  priceChangedCount: number;
} => {
  const liveMap = new Map<string, Product>();
  liveProducts.forEach((p) => liveMap.set(p.id, p));

  const removedForStock: string[] = [];
  let priceChangedCount = 0;
  const chosenIds = new Set(currentItems.map((i) => i.product.id));
  const updatedItems: BudgetBasketItem[] = [];

  for (const item of currentItems) {
    const live = liveMap.get(item.product.id);
    if (!live || !live.inStock || (live.stockCount ?? 0) <= 0) {
      removedForStock.push(item.product.name);
      continue;
    }
    if (live.price !== item.product.price) {
      priceChangedCount += 1;
    }
    const safeQty = Math.max(1, Math.min(item.quantity, live.stockCount, BILLING_CONFIG.maxQuantityPerItem));
    const unitPaise = toPaise(live.price);
    const origPaise =
      live.originalPrice && live.originalPrice > live.price
        ? toPaise(live.originalPrice)
        : unitPaise;
    updatedItems.push({
      product: live,
      quantity: safeQty,
      lineTotalPaise: unitPaise * safeQty,
      savingsPaise: Math.max(0, origPaise - unitPaise) * safeQty,
      unitPrice: computeUnitPrice(live),
      isRequired: item.isRequired,
      cheaperAlternative: findCheaperAlternative(live, liveProducts, chosenIds),
    });
  }

  return {
    result: evaluateBudgetBasket(budgetRupees, updatedItems, unfulfilled),
    removedForStock,
    priceChangedCount,
  };
};

// ============================================================
// PHASE 7 PART A: UNIT PRICE COMPARISON
// ============================================================
export interface UnitPriceComparisonRow {
  product: Product;
  unitPrice: UnitPriceInfo;
  primaryRateLabel: string;
  secondaryRateLabel: string | null;
  isLowestPurchasePrice: boolean;
  isBestUnitValue: boolean;
  unitSavingsPercentVsTarget: number;
}

export interface UnitPriceComparisonResult {
  target: Product;
  rows: UnitPriceComparisonRow[];
  lowestPriceProduct: Product | null;
  bestUnitValueProduct: Product | null;
  affordableAlternative: Product | null;
  comparisonNote: string;
}

/**
 * Compare compatible package sizes for a target product across weight (kg/100g),
 * volume (L/100ml), or pieces, identifying Lowest Purchase Price vs Best Unit Value.
 */
export const compareProductsByUnitPrice = (
  target: Product,
  allProducts: Product[]
): UnitPriceComparisonResult => {
  if (!target || !isBudgetEligibleProduct({ ...target, inStock: true, stockCount: 1 })) {
    return {
      target,
      rows: [],
      lowestPriceProduct: null,
      bestUnitValueProduct: null,
      affordableAlternative: null,
      comparisonNote: 'Comparison is unavailable for pharmacy or prescription products.',
    };
  }

  const targetUnit = computeUnitPrice(target);
  const pool = allProducts.filter(
    (p) =>
      isBudgetEligibleProduct(p) &&
      (p.id === target.id ||
        p.subcategory === target.subcategory ||
        p.category === target.category)
  );

  const compatible: Array<{ product: Product; unitPrice: UnitPriceInfo; sameSub: boolean }> = [];
  for (const p of pool) {
    const u = computeUnitPrice(p);
    if (!u) continue;
    if (targetUnit && u.dimension !== targetUnit.dimension) continue;
    compatible.push({
      product: p,
      unitPrice: u,
      sameSub: p.subcategory === target.subcategory,
    });
  }

  if (compatible.length === 0) {
    return {
      target,
      rows: [],
      lowestPriceProduct: null,
      bestUnitValueProduct: null,
      affordableAlternative: null,
      comparisonNote: 'No compatible package sizes found in this category.',
    };
  }

  compatible.sort((a, b) => {
    if (a.sameSub !== b.sameSub) return a.sameSub ? -1 : 1;
    return a.unitPrice.unitPricePaise - b.unitPrice.unitPricePaise;
  });

  const topGroup = compatible.slice(0, 6);
  let minPurchasePaise = Infinity;
  let minUnitPaise = Infinity;
  let lowestPriceProduct: Product | null = null;
  let bestUnitValueProduct: Product | null = null;

  for (const c of topGroup) {
    const pPaise = toPaise(c.product.price);
    if (pPaise < minPurchasePaise) {
      minPurchasePaise = pPaise;
      lowestPriceProduct = c.product;
    }
    if (c.unitPrice.unitPricePaise < minUnitPaise) {
      minUnitPaise = c.unitPrice.unitPricePaise;
      bestUnitValueProduct = c.product;
    }
  }

  const rows: UnitPriceComparisonRow[] = topGroup.map(({ product, unitPrice }) => {
    let primaryRateLabel = unitPrice.unitLabel;
    let secondaryRateLabel: string | null = null;
    if (unitPrice.dimension === 'weight' && unitPrice.perKgPaise && unitPrice.per100gPaise) {
      primaryRateLabel = `₹${Math.round(fromPaise(unitPrice.perKgPaise))}/kg`;
      secondaryRateLabel = `₹${(fromPaise(unitPrice.per100gPaise)).toFixed(1)}/100g`;
    } else if (unitPrice.dimension === 'volume' && unitPrice.perLitrePaise && unitPrice.per100mlPaise) {
      primaryRateLabel = `₹${Math.round(fromPaise(unitPrice.perLitrePaise))}/L`;
      secondaryRateLabel = `₹${(fromPaise(unitPrice.per100mlPaise)).toFixed(1)}/100ml`;
    } else if (unitPrice.perPiecePaise) {
      primaryRateLabel = `₹${Math.round(fromPaise(unitPrice.perPiecePaise))}/pc`;
    }

    const savingsPct =
      targetUnit && targetUnit.unitPricePaise > unitPrice.unitPricePaise
        ? Math.round(((targetUnit.unitPricePaise - unitPrice.unitPricePaise) / targetUnit.unitPricePaise) * 100)
        : 0;

    return {
      product,
      unitPrice,
      primaryRateLabel,
      secondaryRateLabel,
      isLowestPurchasePrice: toPaise(product.price) === minPurchasePaise,
      isBestUnitValue: unitPrice.unitPricePaise === minUnitPaise,
      unitSavingsPercentVsTarget: savingsPct,
    };
  });

  const affordableAlternative =
    rows.find((r) => r.product.id !== target.id && r.product.price < target.price)?.product ||
    rows.find((r) => r.product.id !== target.id && r.isBestUnitValue)?.product ||
    null;

  return {
    target,
    rows,
    lowestPriceProduct,
    bestUnitValueProduct,
    affordableAlternative,
    comparisonNote: `Comparing ${rows.length} compatible ${targetUnit?.dimension || 'unit'} option(s).`,
  };
};

// ============================================================
// CONSOLIDATED MODULE 3: CENTRALIZED PRODUCT COMPARISON (UNIT PRICE + NUTRITION)
// ============================================================
export interface UnifiedProductComparisonRow extends UnitPriceComparisonRow {
  brand: string;
  attributesCount: number;
  nutrition: ParsedNutritionProfile;
}

export interface UnifiedProductComparisonResult {
  target: Product;
  rows: UnifiedProductComparisonRow[];
  lowestPriceProduct: Product | null;
  bestUnitValueProduct: Product | null;
  affordableAlternative: Product | null;
  comparisonNote: string;
}

export const compareProductsUnified = (
  target: Product,
  allProducts: Product[]
): UnifiedProductComparisonResult => {
  const base = compareProductsByUnitPrice(target, allProducts);
  const rows: UnifiedProductComparisonRow[] = base.rows.map((r) => ({
    ...r,
    brand: r.product.brand || 'QuickMart',
    attributesCount: (r.product.attributes || []).length,
    nutrition: extractVerifiedNutrition(r.product),
  }));
  return { ...base, rows };
};

// ============================================================
// CONSOLIDATED MODULE 1: SMART BUDGET & GROCERY PLANNER (DAILY / WEEKLY / MONTHLY + ALERTS)
// ============================================================
export type MonthlyPlanHorizon = 'daily' | 'weekly' | 'monthly';

export interface BudgetAlertStatus {
  level: 'ok' | 'warning' | 'exceeded';
  utilizationPercent: number;
  remainingPaise: number;
  message: string;
}

export const evaluateBudgetAlert = (params: {
  budgetPaise: number;
  spentPaise: number;
}): BudgetAlertStatus => {
  const budget = Math.max(0, Math.round(params.budgetPaise));
  const spent = Math.max(0, Math.round(params.spentPaise));
  const remainingPaise = budget - spent;
  const utilizationPercent = budget > 0 ? Math.round((spent / budget) * 100) : 0;

  if (budget > 0 && spent > budget) {
    return {
      level: 'exceeded',
      utilizationPercent,
      remainingPaise,
      message: `Budget exceeded by ₹${Math.round(fromPaise(Math.abs(remainingPaise)))}.`,
    };
  }
  if (budget > 0 && utilizationPercent >= 80) {
    return {
      level: 'warning',
      utilizationPercent,
      remainingPaise,
      message: `Budget alert: ${utilizationPercent}% used (₹${Math.round(fromPaise(remainingPaise))} left).`,
    };
  }
  return {
    level: 'ok',
    utilizationPercent,
    remainingPaise,
    message: `On track: ${utilizationPercent}% of budget allocated.`,
  };
};

export interface CategoryBudgetAllocation {
  categoryId: string;
  label: string;
  percent: number;
  allocatedPaise: number;
  estimatedSpendPaise: number;
}

export interface MonthlyPlanPreference {
  customerId: string;
  monthlyBudgetRupees: number;
  horizon: MonthlyPlanHorizon;
  householdSize: HouseholdSize;
  categoryWeights: Record<string, number>;
  updatedAt: string;
}

export interface MonthlyPlannerItem {
  product: Product;
  recommendedQty: number;
  lineCostPaise: number;
  inKitchenQty: number;
  kitchenCovered: boolean;
  reason: string;
}

export interface MonthlyGroceryPlanResult {
  horizon: MonthlyPlanHorizon;
  monthlyBudgetPaise: number;
  effectivePlanBudgetPaise: number;
  completedMonthSpendPaise: number;
  remainingMonthlyBudgetPaise: number;
  estimatedPlanExpensePaise: number;
  allocations: CategoryBudgetAllocation[];
  requiredGroceries: MonthlyPlannerItem[];
  coveredByKitchen: MonthlyPlannerItem[];
}

export const DEFAULT_CATEGORY_BUDGET_WEIGHTS: Record<string, number> = {
  'fruits-vegetables': 25,
  'dairy-bread-eggs': 20,
  'atta-rice-dal-grains': 25,
  'cooking-oils-essentials': 15,
  'snacks-munchies': 15,
};

export const generateMonthlyGroceryPlan = (params: {
  monthlyBudgetRupees: number;
  horizon: MonthlyPlanHorizon;
  householdSize: HouseholdSize;
  categoryWeights?: Record<string, number>;
  products: Product[];
  kitchenItems: KitchenInventoryItem[];
  orders: Order[];
  referenceDate?: Date;
}): MonthlyGroceryPlanResult => {
  const ref = params.referenceDate || new Date();
  const safeMonthly = Math.max(500, Math.min(200000, params.monthlyBudgetRupees || 4000));
  const monthlyBudgetPaise = toPaise(safeMonthly);
  const horizonFactor =
    params.horizon === 'daily' ? 1 / 30 : params.horizon === 'weekly' ? 0.25 : 1;
  const weights = params.categoryWeights || DEFAULT_CATEGORY_BUDGET_WEIGHTS;

  // Completed non-cancelled spend in current calendar month
  const curYear = ref.getFullYear();
  const curMonth = ref.getMonth();
  let completedMonthSpendPaise = 0;
  const seenOrderIds = new Set<string>();
  for (const ord of params.orders || []) {
    if (!ord || !ord.id || seenOrderIds.has(ord.id)) continue;
    seenOrderIds.add(ord.id);
    const st = String(ord.orderStatus || ord.status || '').toUpperCase();
    const pay = String(ord.paymentStatus || '').toUpperCase();
    if (st === 'CANCELLED' || st === 'REFUNDED' || st === 'FAILED' || pay === 'REFUNDED') continue;
    const dt = new Date(ord.createdAt || ref);
    if (!Number.isNaN(dt.getTime()) && dt.getFullYear() === curYear && dt.getMonth() === curMonth) {
      completedMonthSpendPaise += toPaise(ord.totalAmount ?? ord.total ?? 0);
    }
  }

  const remainingMonthlyBudgetPaise = monthlyBudgetPaise - completedMonthSpendPaise;
  const effectivePlanBudgetPaise = Math.max(0, Math.round(monthlyBudgetPaise * horizonFactor));

  const qtyMult =
    params.householdSize === '1'
      ? 1
      : params.householdSize === '2'
      ? 1
      : params.householdSize === '3-4'
      ? 2
      : 3;

  // Active non-expired kitchen map
  const kitchenStockByProductId = new Map<string, number>();
  const kitchenStockByName = new Map<string, number>();
  for (const item of params.kitchenItems || []) {
    const ev = evaluateInventoryStatus(item, ref);
    if (ev.expiryStatus === 'expired' || item.availableQuantity <= 0) continue;
    if (item.productId) {
      kitchenStockByProductId.set(
        item.productId,
        (kitchenStockByProductId.get(item.productId) || 0) + item.availableQuantity
      );
    }
    const normName = String(item.productName || '').toLowerCase().trim();
    if (normName) {
      kitchenStockByName.set(normName, (kitchenStockByName.get(normName) || 0) + item.availableQuantity);
    }
  }

  const totalWeight = Math.max(
    1,
    Object.values(weights).reduce((s, v) => s + Math.max(0, v), 0)
  );

  const requiredGroceries: MonthlyPlannerItem[] = [];
  const coveredByKitchen: MonthlyPlannerItem[] = [];
  const allocations: CategoryBudgetAllocation[] = [];

  for (const [catId, rawW] of Object.entries(weights)) {
    const pct = Math.round((Math.max(0, rawW) / totalWeight) * 100);
    const allocatedPaise = Math.round((effectivePlanBudgetPaise * pct) / 100);

    const candidates = params.products
      .filter((p) => isBudgetEligibleProduct(p) && String(p.category) === catId)
      .sort((a, b) => a.price - b.price);

    let spentInCat = 0;
    for (const prod of candidates.slice(0, 4)) {
      const kitchenQty =
        kitchenStockByProductId.get(prod.id) ||
        kitchenStockByName.get(prod.name.toLowerCase()) ||
        0;

      const desiredQty = Math.min(
        Math.max(1, params.horizon === 'monthly' ? qtyMult * 2 : qtyMult),
        Math.max(1, prod.stockCount || 1)
      );

      if (kitchenQty >= desiredQty) {
        coveredByKitchen.push({
          product: prod,
          recommendedQty: 0,
          lineCostPaise: 0,
          inKitchenQty: kitchenQty,
          kitchenCovered: true,
          reason: `In My Kitchen (${kitchenQty} available)`,
        });
        continue;
      }

      const neededQty = Math.max(1, desiredQty - Math.floor(kitchenQty));
      const costPaise = toPaise(prod.price) * neededQty;
      if (spentInCat + costPaise > allocatedPaise && requiredGroceries.length > 0) continue;

      spentInCat += costPaise;
      requiredGroceries.push({
        product: prod,
        recommendedQty: neededQty,
        lineCostPaise: costPaise,
        inKitchenQty: kitchenQty,
        kitchenCovered: false,
        reason:
          kitchenQty > 0
            ? `Partial in Kitchen (${kitchenQty}) • Buy ${neededQty} more`
            : `Planned for ${params.householdSize} person household`,
      });
    }

    allocations.push({
      categoryId: catId,
      label: catId.replace(/-/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase()),
      percent: pct,
      allocatedPaise,
      estimatedSpendPaise: spentInCat,
    });
  }

  const estimatedPlanExpensePaise = requiredGroceries.reduce((s, r) => s + r.lineCostPaise, 0);

  return {
    horizon: params.horizon,
    monthlyBudgetPaise,
    effectivePlanBudgetPaise,
    completedMonthSpendPaise,
    remainingMonthlyBudgetPaise,
    estimatedPlanExpensePaise,
    allocations,
    requiredGroceries,
    coveredByKitchen,
  };
};

// ============================================================
// PHASE 11A: SMART BASKET OPTIMIZATION (CURRENT CART)
// ============================================================
export interface BasketOptimizationSuggestion {
  cartItemKey: string;
  originalProduct: Product;
  originalVariantId?: string;
  suggestedProduct: Product | null;
  quantity: number;
  quantityDifference: number; // Strictly 0 — never reduce customer's required quantity
  originalLinePaise: number;
  suggestedLinePaise: number;
  lineSavingsPaise: number;
  unitPriceComparisonText: string | null;
  reason: string;
  isRxLocked: boolean;
}

export interface BasketOptimizationResult {
  originalSubtotalPaise: number;
  suggestedSubtotalPaise: number;
  originalDeliveryFeePaise: number;
  suggestedDeliveryFeePaise: number;
  originalTotalPaise: number;
  suggestedTotalPaise: number;
  potentialSavingsPaise: number;
  budgetPaise: number;
  withinBudgetAfterOptimization: boolean;
  suggestions: BasketOptimizationSuggestion[];
  actionableCount: number;
}

export const optimizeCurrentBasket = (params: {
  cart: CartItem[];
  liveProducts: Product[];
  budgetRupees: number;
  preferredBrands?: string[];
  avoidAllergens?: string[];
  dietaryCollections?: HealthyCollectionId[];
  serviceability?: ServiceabilityEvaluation;
}): BasketOptimizationResult => {
  const safeBudgetPaise = toPaise(Math.max(0, params.budgetRupees || 0));
  const liveMap = new Map<string, Product>();
  params.liveProducts.forEach((p) => liveMap.set(p.id, p));

  const preferredSet = new Set(
    (params.preferredBrands || []).map((b) => b.trim().toLowerCase()).filter(Boolean)
  );
  const avoidedAllergens = (params.avoidAllergens || [])
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  const requiredDietary = params.dietaryCollections || [];

  const suggestions: BasketOptimizationSuggestion[] = [];
  const simulatedCart: CartItem[] = [];

  for (const item of params.cart || []) {
    const liveOrig = liveMap.get(item.product.id) || item.product;
    const qty = Math.max(1, Number(item.quantity || 1));
    const unitOrigRupees = item.selectedVariant ? item.selectedVariant.price : liveOrig.price;
    const origLinePaise = toPaise(unitOrigRupees) * qty;
    const cartItemKey = `${liveOrig.id}::${item.selectedVariant?.id || 'default'}`;

    // Strictly keep Rx/pharmacy products untouched
    if (!isBudgetEligibleProduct({ ...liveOrig, inStock: true, stockCount: 1 })) {
      suggestions.push({
        cartItemKey,
        originalProduct: liveOrig,
        originalVariantId: item.selectedVariant?.id,
        suggestedProduct: null,
        quantity: qty,
        quantityDifference: 0,
        originalLinePaise: origLinePaise,
        suggestedLinePaise: origLinePaise,
        lineSavingsPaise: 0,
        unitPriceComparisonText: null,
        reason: 'Regulated healthcare/Rx item kept unchanged',
        isRxLocked: true,
      });
      simulatedCart.push({ ...item, product: liveOrig, quantity: qty });
      continue;
    }

    const origUnit = computeUnitPrice({ ...liveOrig, price: unitOrigRupees });
    const origUnitPaise = origUnit?.unitPricePaise ?? toPaise(unitOrigRupees);

    const candidates = params.liveProducts.filter((cand) => {
      if (cand.id === liveOrig.id) return false;
      if (!isBudgetEligibleProduct(cand)) return false;
      if ((cand.stockCount ?? 0) < qty) return false;
      if (cand.subcategory !== liveOrig.subcategory && String(cand.category) !== String(liveOrig.category)) {
        return false;
      }
      // Require same subcategory unless unit dimension also matches to avoid incompatible swaps
      if (cand.subcategory !== liveOrig.subcategory) {
        const candUnit = computeUnitPrice(cand);
        if (!origUnit || !candUnit || candUnit.dimension !== origUnit.dimension) {
          return false;
        }
      }
      // Check allergen & dietary compatibility across declared allergens, ingredients & product name
      if (avoidedAllergens.length > 0) {
        const candNutrition = extractVerifiedNutrition(cand);
        const hay = `${candNutrition.allergens.join(' ')} ${candNutrition.ingredients || ''} ${cand.name || ''}`.toLowerCase();
        const conflict = avoidedAllergens.some((avoid) => hay.includes(avoid));
        if (conflict) return false;
      }
      if (
        requiredDietary.length > 0 &&
        !requiredDietary.every((col) => matchesHealthyCollection(cand, col))
      ) {
        return false;
      }
      // Must offer real line savings without reducing required quantity
      return toPaise(cand.price) * qty < origLinePaise;
    });

    candidates.sort((a, b) => {
      const subA = a.subcategory === liveOrig.subcategory ? 1 : 0;
      const subB = b.subcategory === liveOrig.subcategory ? 1 : 0;
      if (subA !== subB) return subB - subA;
      const prefA = a.brand && preferredSet.has(a.brand.toLowerCase()) ? 1 : 0;
      const prefB = b.brand && preferredSet.has(b.brand.toLowerCase()) ? 1 : 0;
      if (prefA !== prefB) return prefB - prefA;
      const unitA = computeUnitPrice(a)?.unitPricePaise ?? toPaise(a.price);
      const unitB = computeUnitPrice(b)?.unitPricePaise ?? toPaise(b.price);
      return unitA - unitB;
    });

    const best = candidates[0] || null;
    if (!best) {
      suggestions.push({
        cartItemKey,
        originalProduct: liveOrig,
        originalVariantId: item.selectedVariant?.id,
        suggestedProduct: null,
        quantity: qty,
        quantityDifference: 0,
        originalLinePaise: origLinePaise,
        suggestedLinePaise: origLinePaise,
        lineSavingsPaise: 0,
        unitPriceComparisonText: origUnit ? origUnit.unitLabel : null,
        reason: 'Already best compatible option for your constraints',
        isRxLocked: false,
      });
      simulatedCart.push({ ...item, product: liveOrig, quantity: qty });
      continue;
    }

    const bestLinePaise = toPaise(best.price) * qty;
    const bestUnit = computeUnitPrice(best);
    const lineSavingsPaise = Math.max(0, origLinePaise - bestLinePaise);
    const brandNote =
      best.brand && preferredSet.has(best.brand.toLowerCase())
        ? ` • Preferred brand (${best.brand})`
        : '';

    suggestions.push({
      cartItemKey,
      originalProduct: liveOrig,
      originalVariantId: item.selectedVariant?.id,
      suggestedProduct: best,
      quantity: qty,
      quantityDifference: 0,
      originalLinePaise: origLinePaise,
      suggestedLinePaise: bestLinePaise,
      lineSavingsPaise,
      unitPriceComparisonText:
        origUnit && bestUnit
          ? `${origUnit.unitLabel} → ${bestUnit.unitLabel}${bestUnit.unitPricePaise <= origUnitPaise ? ' (Better unit value)' : ''}`
          : null,
      reason: `Save ₹${fromPaise(lineSavingsPaise).toFixed(0)} keeping ${qty}× quantity${brandNote}`,
      isRxLocked: false,
    });
    simulatedCart.push({ product: best, quantity: qty });
  }

  const origBill = calculateBillBreakdown({
    cart: params.cart || [],
    coupon: null,
    serviceability: params.serviceability || null,
  });
  const optBill = calculateBillBreakdown({
    cart: simulatedCart,
    coupon: null,
    serviceability: params.serviceability || null,
  });

  const potentialSavingsPaise = Math.max(0, origBill.totalPayablePaise - optBill.totalPayablePaise);
  const actionableCount = suggestions.filter((s) => s.suggestedProduct !== null).length;

  return {
    originalSubtotalPaise: origBill.itemSubtotalPaise,
    suggestedSubtotalPaise: optBill.itemSubtotalPaise,
    originalDeliveryFeePaise: origBill.deliveryFeePaise,
    suggestedDeliveryFeePaise: optBill.deliveryFeePaise,
    originalTotalPaise: origBill.totalPayablePaise,
    suggestedTotalPaise: optBill.totalPayablePaise,
    potentialSavingsPaise,
    budgetPaise: safeBudgetPaise,
    withinBudgetAfterOptimization:
      safeBudgetPaise <= 0 || optBill.totalPayablePaise <= safeBudgetPaise,
    suggestions,
    actionableCount,
  };
};

// ============================================================
// PHASE 11A: SMART PACKAGE SIZE RECOMMENDATION
// ============================================================
export type StoragePreference = 'compact' | 'standard' | 'bulk_ok';

export interface PackageSizeOption {
  optionId: string;
  product: Product;
  variantSizeLabel: string;
  baseQty: number; // grams, ml, or pieces
  baseUnitLabel: 'g' | 'ml' | 'pc' | 'pack';
  pricePaise: number;
  unitPricePaise: number;
  unitRateLabel: string;
  packsNeeded: number;
  totalCostForNeedPaise: number;
  excessBaseQty: number;
  excessPercent: number;
  hasVerifiedShelfLife: boolean;
  shelfLifeLabel: string;
  isCurrentTarget: boolean;
  isLowestImmediateCost: boolean;
  isLowestUnitPrice: boolean;
  isRecommendedFit: boolean;
}

export interface PackageSizeRecommendationResult {
  eligible: boolean;
  reason?: string;
  requiredBaseQty: number;
  requiredBaseUnit: 'g' | 'ml' | 'pc' | 'pack';
  options: PackageSizeOption[];
  lowestImmediateCostOption: PackageSizeOption | null;
  lowestUnitPriceOption: PackageSizeOption | null;
  recommendedOption: PackageSizeOption | null;
  recommendationNote: string;
  verifiedVsEstimateNote: string;
}

const parsePackBaseQty = (
  sizeText: string
): { qty: number; unit: 'g' | 'ml' | 'pc' | 'pack'; dim: 'weight' | 'volume' | 'count' | 'pack' } | null => {
  const raw = String(sizeText || '').toLowerCase().trim();
  const m = raw.match(/(\d+(?:\.\d+)?)\s*(kg|g|gm|gms|grams|ml|l|ltr|litre|litres|pcs|pc|pieces|pack|packs|units|unit)/i);
  if (!m) return null;
  const val = parseFloat(m[1]);
  const u = m[2].toLowerCase();
  if (!Number.isFinite(val) || val <= 0) return null;
  if (u === 'kg') return { qty: Math.round(val * 1000), unit: 'g', dim: 'weight' };
  if (u === 'g' || u === 'gm' || u === 'gms' || u === 'grams') return { qty: Math.round(val), unit: 'g', dim: 'weight' };
  if (u === 'l' || u === 'ltr' || u === 'litre' || u === 'litres') return { qty: Math.round(val * 1000), unit: 'ml', dim: 'volume' };
  if (u === 'ml') return { qty: Math.round(val), unit: 'ml', dim: 'volume' };
  if (u === 'pcs' || u === 'pc' || u === 'pieces' || u === 'units' || u === 'unit') {
    return { qty: Math.round(val), unit: 'pc', dim: 'count' };
  }
  return { qty: Math.round(val), unit: 'pack', dim: 'pack' };
};

export const recommendPackageSizes = (params: {
  target: Product;
  allProducts: Product[];
  requiredMultiplier?: number;
  storagePreference?: StoragePreference;
  budgetCapRupees?: number | null;
}): PackageSizeRecommendationResult => {
  const { target, allProducts } = params;
  if (!target || !isBudgetEligibleProduct({ ...target, inStock: true, stockCount: 1 })) {
    return {
      eligible: false,
      reason: 'Package size recommendations are disabled for prescription/pharmacy products.',
      requiredBaseQty: 0,
      requiredBaseUnit: 'pack',
      options: [],
      lowestImmediateCostOption: null,
      lowestUnitPriceOption: null,
      recommendedOption: null,
      recommendationNote: 'Consult a pharmacist for medicine pack quantities.',
      verifiedVsEstimateNote: 'No calculation performed.',
    };
  }

  const targetParsed = parsePackBaseQty(target.weightOrSize || '');
  if (!targetParsed) {
    return {
      eligible: false,
      reason: 'Comparable weight/volume unit is not listed for this item.',
      requiredBaseQty: 0,
      requiredBaseUnit: 'pack',
      options: [],
      lowestImmediateCostOption: null,
      lowestUnitPriceOption: null,
      recommendedOption: null,
      recommendationNote: 'Select your preferred variant manually.',
      verifiedVsEstimateNote: 'Measured unit not specified in product data.',
    };
  }

  const mult = Math.max(1, Math.min(20, Math.round(params.requiredMultiplier || 1)));
  const requiredBaseQty = targetParsed.qty * mult;
  const storagePref: StoragePreference = params.storagePreference || 'standard';
  const budgetCapPaise =
    params.budgetCapRupees && params.budgetCapRupees > 0 ? toPaise(params.budgetCapRupees) : null;

  interface RawCandidate {
    optionId: string;
    product: Product;
    sizeLabel: string;
    baseQty: number;
    baseUnit: 'g' | 'ml' | 'pc' | 'pack';
    pricePaise: number;
    unitPricePaise: number;
    unitRateLabel: string;
    isCurrentTarget: boolean;
  }

  const rawList: RawCandidate[] = [];
  const seenKey = new Set<string>();

  const pushCandidate = (
    optionId: string,
    prod: Product,
    sizeLabel: string,
    priceRupees: number,
    isCurrentTarget: boolean
  ) => {
    const parsed = parsePackBaseQty(sizeLabel);
    if (!parsed || parsed.dim !== targetParsed.dim) return;
    const pricePaise = toPaise(priceRupees);
    if (pricePaise <= 0) return;
    const key = `${prod.id}::${parsed.qty}${parsed.unit}::${pricePaise}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);

    const up = computeUnitPrice({ ...prod, weightOrSize: sizeLabel, price: priceRupees });
    rawList.push({
      optionId,
      product: prod,
      sizeLabel,
      baseQty: parsed.qty,
      baseUnit: parsed.unit,
      pricePaise,
      unitPricePaise: up?.unitPricePaise ?? Math.round((pricePaise * 1000) / parsed.qty),
      unitRateLabel: up?.unitLabel || `₹${fromPaise(pricePaise).toFixed(0)}`,
      isCurrentTarget,
    });
  };

  pushCandidate(`target:${target.id}:base`, target, target.weightOrSize, target.price, true);
  (target.volumeOptions || []).forEach((vo, idx) =>
    pushCandidate(`vol:${target.id}:${idx}`, target, vo.size, vo.price, vo.size === target.weightOrSize)
  );
  (target.variants || []).forEach((v, idx) => {
    const sz = v.size || v.name || '';
    if (sz) pushCandidate(`var:${target.id}:${v.id || idx}`, target, sz, v.price, sz === target.weightOrSize);
  });

  // Also inspect same-subcategory compatible products
  for (const p of allProducts) {
    if (p.id === target.id || !isBudgetEligibleProduct(p)) continue;
    if (p.subcategory !== target.subcategory) continue;
    pushCandidate(`peer:${p.id}`, p, p.weightOrSize, p.price, false);
  }

  if (rawList.length === 0) {
    return {
      eligible: false,
      reason: 'No compatible pack size alternatives found.',
      requiredBaseQty,
      requiredBaseUnit: targetParsed.unit,
      options: [],
      lowestImmediateCostOption: null,
      lowestUnitPriceOption: null,
      recommendedOption: null,
      recommendationNote: '',
      verifiedVsEstimateNote: '',
    };
  }

  const minImmediate = Math.min(...rawList.map((r) => r.pricePaise));
  const minUnit = Math.min(...rawList.map((r) => r.unitPricePaise));

  const built: PackageSizeOption[] = rawList.map((r) => {
    const packsNeeded = Math.max(1, Math.ceil(requiredBaseQty / r.baseQty));
    const totalPurchased = packsNeeded * r.baseQty;
    const excessBaseQty = Math.max(0, totalPurchased - requiredBaseQty);
    const excessPercent = Math.round((excessBaseQty / Math.max(1, requiredBaseQty)) * 100);
    const hasVerifiedShelfLife = Boolean(r.product.shelfLife && String(r.product.shelfLife).trim());
    return {
      optionId: r.optionId,
      product: r.product,
      variantSizeLabel: r.sizeLabel,
      baseQty: r.baseQty,
      baseUnitLabel: r.baseUnit,
      pricePaise: r.pricePaise,
      unitPricePaise: r.unitPricePaise,
      unitRateLabel: r.unitRateLabel,
      packsNeeded,
      totalCostForNeedPaise: packsNeeded * r.pricePaise,
      excessBaseQty,
      excessPercent,
      hasVerifiedShelfLife,
      shelfLifeLabel: hasVerifiedShelfLife
        ? String(r.product.shelfLife)
        : 'Not listed (check packaging)',
      isCurrentTarget: r.isCurrentTarget,
      isLowestImmediateCost: r.pricePaise === minImmediate,
      isLowestUnitPrice: r.unitPricePaise === minUnit,
      isRecommendedFit: false,
    };
  });

  // Score best balanced option: penalize excess waste (>30%) & compact storage penalties
  let bestOpt = built[0];
  let bestScore = Infinity;
  for (const opt of built) {
    if (budgetCapPaise !== null && opt.totalCostForNeedPaise > budgetCapPaise && built.some((b) => b.totalCostForNeedPaise <= budgetCapPaise)) {
      continue;
    }
    const wastePenaltyWeight =
      storagePref === 'compact' ? 0.55 : storagePref === 'standard' ? 0.25 : 0.08;
    const wastePenalty = opt.totalCostForNeedPaise * (opt.excessPercent / 100) * wastePenaltyWeight;
    const storagePenalty = storagePref === 'compact' && opt.excessPercent > 25 ? 5000 : 0;
    const score = opt.totalCostForNeedPaise + wastePenalty + storagePenalty;
    if (score < bestScore) {
      bestScore = score;
      bestOpt = opt;
    }
  }
  bestOpt.isRecommendedFit = true;

  built.sort((a, b) => a.baseQty - b.baseQty || a.pricePaise - b.pricePaise);

  const lowestImmediateCostOption = built.find((o) => o.isLowestImmediateCost) || null;
  const lowestUnitPriceOption = built.find((o) => o.isLowestUnitPrice) || null;
  const recommendedOption = built.find((o) => o.isRecommendedFit) || bestOpt;

  const excessNote =
    recommendedOption.excessBaseQty > 0
      ? `Includes ~${recommendedOption.excessBaseQty} ${recommendedOption.baseUnitLabel} extra (${recommendedOption.excessPercent}% above needed qty).`
      : 'Exact match for your needed quantity with zero excess.';

  return {
    eligible: true,
    requiredBaseQty,
    requiredBaseUnit: targetParsed.unit,
    options: built,
    lowestImmediateCostOption,
    lowestUnitPriceOption,
    recommendedOption,
    recommendationNote: `Best fit (${storagePref} storage): ${recommendedOption.product.name} (${recommendedOption.variantSizeLabel}) × ${recommendedOption.packsNeeded} = ₹${fromPaise(recommendedOption.totalCostForNeedPaise).toFixed(0)}. ${excessNote}`,
    verifiedVsEstimateNote:
      'Verified: catalog selling prices & pack sizes. Estimated: packs needed & leftover quantity for your target amount.',
  };
};


