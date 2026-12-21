import recipesCatalogData from '../data/recipesCatalog.json';
import { CartItem, FirestoreCoupon, Order, Product } from '../types';
import { formatPaise, fromPaise, toPaise } from './billingService';
import { computeUnitPrice } from './budgetService';
import {
  HealthyCollectionId,
  extractVerifiedNutrition,
  isHealthyFoodEligible,
  matchesHealthyCollection,
} from './healthyService';
import { KitchenInventoryItem, evaluateInventoryStatus } from './kitchenService';
import { CustomerMembership, isMembershipCurrentlyActive } from './membershipService';
import { buildReorderRecommendations } from './reorderService';
import { analyzeBestCoupon } from './smartCouponService';
import {
  GrocerySubscription,
  getUpcomingSubscriptionDeliveries,
} from './subscriptionService';

export interface RecommendationPreferences {
  customerId: string;
  personalizationEnabled: boolean;
  dismissedPredictionIds: string[];
  savedOfferIds: string[];
  savedRecipeIds: string[];
  updatedAt: string;
}

const isRxProduct = (p: Product): boolean => {
  if (!p) return true;
  if ((p as any).prescriptionRequired || (p as any).isPrescriptionRequired) return true;
  const cat = String(p.category || '').toLowerCase();
  return cat === 'pharmacy' || cat === 'pharmacy-healthcare';
};

// ============================================================
// 1. INTELLIGENT PRODUCT ALTERNATIVES
// ============================================================
export interface AlternativeRecommendation {
  product: Product;
  priceDiffRupees: number; // negative = cheaper
  unitPriceLabel: string | null;
  targetUnitPriceLabel: string | null;
  reason: string;
  score: number;
}

export const getIntelligentProductAlternatives = (params: {
  target: Product;
  allProducts: Product[];
  dietaryCollections?: HealthyCollectionId[];
  budgetRupees?: number;
  limit?: number;
}): AlternativeRecommendation[] => {
  const { target, allProducts } = params;
  if (!target || isRxProduct(target)) {
    // Strictly never suggest prescription/pharmacy substitutions
    return [];
  }

  const targetUnit = computeUnitPrice(target);
  const targetOutOfStock = !target.inStock || (target.stockCount ?? 0) <= 0;
  const limit = params.limit ?? 5;

  const candidates = allProducts.filter(
    (p) =>
      p.id !== target.id &&
      !isRxProduct(p) &&
      p.inStock &&
      (p.stockCount ?? 0) > 0 &&
      (p.subcategory === target.subcategory || p.category === target.category)
  );

  const scored: AlternativeRecommendation[] = [];

  for (const cand of candidates) {
    if (params.budgetRupees && params.budgetRupees > 0 && cand.price > params.budgetRupees) {
      continue;
    }

    const candUnit = computeUnitPrice(cand);
    const sameSub = cand.subcategory === target.subcategory;
    const priceDiffRupees = Math.round((cand.price - target.price) * 100) / 100;
    const betterUnitValue =
      targetUnit && candUnit && candUnit.normalizedUnit === targetUnit.normalizedUnit
        ? candUnit.unitPricePaise < targetUnit.unitPricePaise
        : false;
    const hasDiscount = Boolean(cand.originalPrice && cand.originalPrice > cand.price);
    const matchesDiet =
      Boolean(params.dietaryCollections?.length) &&
      params.dietaryCollections!.every((col) => matchesHealthyCollection(cand, col));

    let score = sameSub ? 40 : 15;
    const reasons: string[] = [];

    if (targetOutOfStock) {
      score += 30;
      reasons.push('Available replacement');
    }
    if (priceDiffRupees < 0) {
      score += 25;
      reasons.push(`Save ₹${Math.abs(priceDiffRupees)}`);
    }
    if (betterUnitValue) {
      score += 20;
      reasons.push('Better unit value');
    }
    if (matchesDiet) {
      score += 20;
      reasons.push('Matches dietary preference');
    }
    if (hasDiscount) {
      score += 10;
      reasons.push('On offer');
    }
    if (cand.brand && target.brand && cand.brand !== target.brand && reasons.length === 0) {
      reasons.push(`Alternative from ${cand.brand}`);
    }
    if (cand.weightOrSize !== target.weightOrSize && reasons.length === 0) {
      reasons.push(`Pack size: ${cand.weightOrSize}`);
    }

    if (reasons.length === 0 && sameSub) {
      reasons.push(`Similar in ${cand.subcategory}`);
    }

    if (reasons.length > 0) {
      scored.push({
        product: cand,
        priceDiffRupees,
        unitPriceLabel: candUnit?.unitLabel || null,
        targetUnitPriceLabel: targetUnit?.unitLabel || null,
        reason: reasons.slice(0, 2).join(' • '),
        score,
      });
    }
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.priceDiffRupees - b.priceDiffRupees;
  });

  return scored.slice(0, limit);
};

// ============================================================
// 2. SMART GROCERY PREDICTION ("PREDICT MY GROCERIES")
// ============================================================
export type PredictionIndicator =
  | 'Running low based on recorded inventory'
  | 'Frequently purchased'
  | 'Possible replenishment needed'
  | 'Upcoming subscription'
  | 'Recently purchased';

export interface GroceryPredictionItem {
  productId: string;
  productName: string;
  productImage?: string;
  liveProduct: Product | null;
  lastPurchasedAt: string | null;
  estimatedNextPurchaseDate: string | null;
  purchaseCount: number;
  indicator: PredictionIndicator;
  reason: string;
}

export interface GroceryPredictionReport {
  predictions: GroceryPredictionItem[];
  insufficientHistoryNotice: string | null;
}

export const predictHouseholdGroceries = (params: {
  orders: Order[];
  liveProducts: Product[];
  kitchenItems: KitchenInventoryItem[];
  subscriptions?: GrocerySubscription[];
  dismissedProductIds?: string[];
  referenceDate?: Date;
}): GroceryPredictionReport => {
  const ref = params.referenceDate || new Date();
  const dismissed = new Set(params.dismissedProductIds || []);

  const upcomingSubs = new Map<string, string>();
  getUpcomingSubscriptionDeliveries({
    subscriptions: params.subscriptions || [],
    liveProducts: params.liveProducts,
    referenceDate: ref,
  }).forEach((u) => upcomingSubs.set(u.subscription.productId, u.scheduledDate));

  const kitchenByProduct = new Map<string, { item: KitchenInventoryItem; stockStatus: string }>();
  params.kitchenItems.forEach((item) => {
    const ev = evaluateInventoryStatus(item, ref);
    if (item.productId) {
      kitchenByProduct.set(item.productId, { item, stockStatus: ev.stockStatus });
    }
  });

  const recs = buildReorderRecommendations({
    orders: params.orders,
    liveProducts: params.liveProducts,
    kitchenItems: params.kitchenItems,
    referenceDate: ref,
  });

  const predictions: GroceryPredictionItem[] = [];
  const seenProductIds = new Set<string>();

  for (const r of recs) {
    if (dismissed.has(r.productId)) continue;
    if (r.availability !== 'in_stock' || !r.liveProduct) continue;

    const kInfo = kitchenByProduct.get(r.productId);
    const isLowKitchen =
      r.lowInKitchen ||
      kInfo?.stockStatus === 'running_low' ||
      kInfo?.stockStatus === 'out_of_stock';

    // Suppress very recently purchased items unless explicitly low/out in My Kitchen
    if (r.daysSinceLastPurchase <= 2 && !isLowKitchen) {
      continue;
    }

    let estimatedNextPurchaseDate: string | null = null;
    if (r.estimatedCadenceDays !== null) {
      const lastMs = new Date(`${r.lastPurchasedAt}T00:00:00Z`).getTime();
      estimatedNextPurchaseDate = new Date(
        lastMs + r.estimatedCadenceDays * 24 * 60 * 60 * 1000
      )
        .toISOString()
        .slice(0, 10);
    }

    const subDate = upcomingSubs.get(r.productId);
    let indicator: PredictionIndicator = 'Possible replenishment needed';
    if (isLowKitchen) {
      indicator = 'Running low based on recorded inventory';
    } else if (subDate) {
      indicator = 'Upcoming subscription';
    } else if (r.purchaseCount >= 2) {
      indicator = 'Frequently purchased';
    } else if (r.daysSinceLastPurchase <= 5) {
      indicator = 'Recently purchased';
    }

    seenProductIds.add(r.productId);
    predictions.push({
      productId: r.productId,
      productName: r.productName,
      productImage: r.productImage,
      liveProduct: r.liveProduct,
      lastPurchasedAt: r.lastPurchasedAt,
      estimatedNextPurchaseDate,
      purchaseCount: r.purchaseCount,
      indicator,
      reason: subDate
        ? `Scheduled via My Subscriptions on ${subDate}`
        : r.suggestionReason,
    });
  }

  // Also include low/out-of-stock My Kitchen items linked to QuickMart products even with 0 orders
  for (const item of params.kitchenItems) {
    if (!item.productId || seenProductIds.has(item.productId) || dismissed.has(item.productId)) {
      continue;
    }
    const ev = evaluateInventoryStatus(item, ref);
    if (ev.stockStatus !== 'running_low' && ev.stockStatus !== 'out_of_stock') continue;
    const live = params.liveProducts.find(
      (p) => p.id === item.productId && p.inStock && (p.stockCount ?? 0) > 0 && !isRxProduct(p)
    );
    if (!live) continue;

    seenProductIds.add(live.id);
    predictions.unshift({
      productId: live.id,
      productName: live.name,
      productImage: live.image,
      liveProduct: live,
      lastPurchasedAt: item.purchaseDate || null,
      estimatedNextPurchaseDate: null,
      purchaseCount: 0,
      indicator: 'Running low based on recorded inventory',
      reason: `My Kitchen: ${item.availableQuantity} ${item.unit} left (min ${item.minStockThreshold})`,
    });
  }

  const completedCount = params.orders.filter((o) => {
    const st = String(o.orderStatus || o.status || '').toUpperCase();
    return st === 'DELIVERED' || st === 'COMPLETED';
  }).length;

  const insufficientHistoryNotice =
    completedCount < 2 && params.kitchenItems.length === 0
      ? 'Purchase interval estimates need at least 2 completed orders or recorded My Kitchen inventory.'
      : null;

  return { predictions, insufficientHistoryNotice };
};

// ============================================================
// 3. INTELLIGENT MEAL RECOMMENDATIONS
// ============================================================
export interface RecipeIngredientSpec {
  name: string;
  keyword: string;
  quantity: number;
  unit: string;
}

export interface RecipeDefinition {
  id: string;
  name: string;
  image: string;
  description: string;
  categories: string[];
  dietary: 'vegetarian' | 'vegan' | 'non-vegetarian';
  prepMins: number;
  cookMins: number;
  baseServings: number;
  difficulty: string;
  estimatedCaloriesPerServing: number;
  estimatedProteinPerServingG: number;
  allergens: string[];
  ingredients: RecipeIngredientSpec[];
  steps: string[];
}

export const RECIPES_CATALOG: RecipeDefinition[] = recipesCatalogData as RecipeDefinition[];

export interface EvaluatedRecipeIngredient {
  name: string;
  scaledQuantity: number;
  unit: string;
  availableInKitchen: boolean;
  expiringSoonInKitchen: boolean;
  matchedProduct: Product | null;
}

export interface RecommendedMealResult {
  recipe: RecipeDefinition;
  servings: number;
  ingredients: EvaluatedRecipeIngredient[];
  availableCount: number;
  missingCount: number;
  estimatedAdditionalCostRupees: number;
  usesExpiringIngredients: boolean;
  compatibilityPercent: number;
}

export const getIntelligentMealRecommendations = (params: {
  kitchenItems: KitchenInventoryItem[];
  liveProducts: Product[];
  servings?: number;
  categoryFilter?: string;
  dietaryCollections?: HealthyCollectionId[];
  maxBudgetRupees?: number;
  referenceDate?: Date;
}): RecommendedMealResult[] => {
  const ref = params.referenceDate || new Date();
  const servings = params.servings && params.servings > 0 ? params.servings : 2;
  const wantVeg =
    params.dietaryCollections?.includes('vegetarian') ||
    params.dietaryCollections?.includes('vegan');
  const wantVegan = params.dietaryCollections?.includes('vegan');

  // Exclude expired and out-of-stock kitchen items strictly!
  const activeKitchen = params.kitchenItems
    .map((item) => ({ item, eval: evaluateInventoryStatus(item, ref) }))
    .filter(
      (entry) =>
        entry.item.availableQuantity > 0 && entry.eval.expiryStatus !== 'expired'
    );

  const eligibleProducts = params.liveProducts.filter(
    (p) => isHealthyFoodEligible(p) && p.inStock && (p.stockCount ?? 0) > 0
  );

  const results: RecommendedMealResult[] = [];

  for (const recipe of RECIPES_CATALOG) {
    if (wantVegan && recipe.dietary !== 'vegan') continue;
    if (wantVeg && recipe.dietary === 'non-vegetarian') continue;

    if (params.categoryFilter && params.categoryFilter !== 'All') {
      if (params.categoryFilter === 'Quick Breakfast') {
        if (!recipe.categories.includes('Breakfast') && recipe.prepMins + recipe.cookMins > 25) {
          continue;
        }
      } else if (params.categoryFilter === 'Lunch & Dinner') {
        if (!recipe.categories.includes('Lunch') && !recipe.categories.includes('Dinner')) {
          continue;
        }
      } else if (params.categoryFilter === 'High Protein') {
        if (!recipe.categories.includes('High-Protein Meals') && recipe.estimatedProteinPerServingG < 12) {
          continue;
        }
      } else if (
        params.categoryFilter !== 'Available Ingredients' &&
        params.categoryFilter !== 'Budget-Friendly' &&
        params.categoryFilter !== 'Fewest Extra Items'
      ) {
        if (!recipe.categories.includes(params.categoryFilter)) continue;
      }
    }

    const scale = servings / Math.max(1, recipe.baseServings);
    let availableCount = 0;
    let missingCount = 0;
    let estimatedAdditionalCostRupees = 0;
    let usesExpiringIngredients = false;

    const evaluatedIngredients: EvaluatedRecipeIngredient[] = recipe.ingredients.map((ing) => {
      const kw = ing.keyword.toLowerCase();
      const scaledQty = Math.round(ing.quantity * scale * 10) / 10;

      const kitchenMatch = activeKitchen.find((k) =>
        k.item.productName.toLowerCase().includes(kw)
      );
      const availableInKitchen = Boolean(kitchenMatch);
      const expiringSoonInKitchen = Boolean(
        kitchenMatch && kitchenMatch.eval.expiryStatus === 'expiring_soon'
      );

      if (availableInKitchen) {
        availableCount += 1;
        if (expiringSoonInKitchen) usesExpiringIngredients = true;
      } else {
        missingCount += 1;
      }

      const matchedProduct =
        eligibleProducts.find((p) => p.name.toLowerCase().includes(kw)) || null;

      if (!availableInKitchen && matchedProduct) {
        estimatedAdditionalCostRupees += matchedProduct.price;
      }

      return {
        name: ing.name,
        scaledQuantity: scaledQty,
        unit: ing.unit,
        availableInKitchen,
        expiringSoonInKitchen,
        matchedProduct,
      };
    });

    if (
      params.maxBudgetRupees &&
      params.maxBudgetRupees > 0 &&
      estimatedAdditionalCostRupees > params.maxBudgetRupees
    ) {
      continue;
    }

    const totalIng = Math.max(1, evaluatedIngredients.length);
    const compatibilityPercent = Math.round((availableCount / totalIng) * 100);

    results.push({
      recipe,
      servings,
      ingredients: evaluatedIngredients,
      availableCount,
      missingCount,
      estimatedAdditionalCostRupees,
      usesExpiringIngredients,
      compatibilityPercent,
    });
  }

  results.sort((a, b) => {
    if (a.usesExpiringIngredients !== b.usesExpiringIngredients) {
      return a.usesExpiringIngredients ? -1 : 1;
    }
    if (b.compatibilityPercent !== a.compatibilityPercent) {
      return b.compatibilityPercent - a.compatibilityPercent;
    }
    return a.estimatedAdditionalCostRupees - b.estimatedAdditionalCostRupees;
  });

  return results;
};

// ============================================================
// 4. PERSONALIZED OFFERS ("OFFERS FOR YOU")
// ============================================================
export interface PersonalizedOfferItem {
  id: string;
  kind: 'coupon' | 'product_deal' | 'membership';
  title: string;
  subtitle: string;
  savingsLabel: string;
  couponCode?: string;
  product?: Product;
  isPersonalized: boolean;
  terms: string;
}

export const getPersonalizedOffers = (params: {
  personalizationEnabled: boolean;
  products: Product[];
  wishlistIds: string[];
  orders: Order[];
  coupons: FirestoreCoupon[];
  cart: CartItem[];
  itemSubtotalPaise: number;
  deliveryFeePaise: number;
  membership: CustomerMembership | null;
  now?: Date;
}): PersonalizedOfferItem[] => {
  const now = params.now || new Date();
  const offers: PersonalizedOfferItem[] = [];

  // 1. Verified non-expired active coupons via Smart Coupon Selection
  const couponAnalysis = analyzeBestCoupon({
    coupons: params.coupons,
    cart: params.cart,
    itemSubtotalPaise: params.itemSubtotalPaise,
    deliveryFeePaise: params.deliveryFeePaise,
    now,
  });

  for (const ec of couponAnalysis.eligibleCoupons.slice(0, 4)) {
    offers.push({
      id: `off-cpn-${ec.coupon.code}`,
      kind: 'coupon',
      title: `Coupon ${ec.coupon.code}`,
      subtitle: ec.coupon.description || `Final payable preview: ${formatPaise(ec.finalPayablePaise)}`,
      savingsLabel: `Save ${formatPaise(ec.discountPaise)}`,
      couponCode: ec.coupon.code,
      isPersonalized: false,
      terms: `Min order ₹${ec.coupon.minOrderValue || 0}. Cannot be combined with other coupons or points.`,
    });
  }

  // Build non-Rx favorite categories & brands only when personalization is enabled
  const favCategories = new Set<string>();
  const favBrands = new Set<string>();
  if (params.personalizationEnabled) {
    for (const order of params.orders) {
      const st = String(order.orderStatus || order.status || '').toUpperCase();
      if (st !== 'DELIVERED' && st !== 'COMPLETED') continue;
      for (const item of order.items || []) {
        if (!item.product || isRxProduct(item.product)) continue;
        favCategories.add(String(item.product.category));
        if (item.product.brand) favBrands.add(item.product.brand.toLowerCase());
      }
    }
  }

  // 2. Real product discounts (wishlist or favorite categories/brands when personalized; generic deals otherwise)
  const discountedProducts = params.products.filter(
    (p) =>
      !isRxProduct(p) &&
      p.inStock &&
      (p.stockCount ?? 0) > 0 &&
      p.originalPrice &&
      p.originalPrice > p.price
  );

  const scoredDeals = discountedProducts
    .map((p) => {
      const isWish = params.personalizationEnabled && params.wishlistIds.includes(p.id);
      const isFavCat = params.personalizationEnabled && favCategories.has(String(p.category));
      const isFavBrand =
        params.personalizationEnabled &&
        Boolean(p.brand && favBrands.has(p.brand.toLowerCase()));
      const discRupees = Math.round((p.originalPrice! - p.price) * 100) / 100;
      const score = (isWish ? 50 : 0) + (isFavBrand ? 30 : 0) + (isFavCat ? 20 : 0) + discRupees;
      return { p, isWish, isFavBrand, isFavCat, discRupees, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);

  for (const d of scoredDeals) {
    const tag = d.isWish
      ? 'Wishlist price drop'
      : d.isFavBrand
      ? `Favorite brand (${d.p.brand})`
      : d.isFavCat
      ? 'Based on your category history'
      : 'Storewide instant discount';
    offers.push({
      id: `off-prod-${d.p.id}`,
      kind: 'product_deal',
      title: d.p.name,
      subtitle: `${d.p.weightOrSize} • ${tag}`,
      savingsLabel: `₹${d.p.price} (MRP ₹${d.p.originalPrice})`,
      product: d.p,
      isPersonalized: d.isWish || d.isFavBrand || d.isFavCat,
      terms: 'Active catalogue discount while stock lasts.',
    });
  }

  // 3. Approved Membership Benefits if active
  if (params.membership && isMembershipCurrentlyActive(params.membership, now)) {
    offers.push({
      id: `off-member-${params.membership.planId}`,
      kind: 'membership',
      title: `${params.membership.planName} Benefits Active`,
      subtitle: 'Free delivery threshold & 2x QuickMart Reward Points unlocked',
      savingsLabel: 'Member Perk',
      isPersonalized: true,
      terms: 'Preview member perk subject to server verification in production.',
    });
  }

  return offers;
};

// ============================================================
// CONSOLIDATED MODULE 4: WEEKLY MEAL PLANNER AGGREGATOR
// ============================================================
export type MealDay = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat' | 'Sun';
export type MealSlot = 'Breakfast' | 'Lunch' | 'Dinner';

export const MEAL_DAYS: MealDay[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const MEAL_SLOTS: MealSlot[] = ['Breakfast', 'Lunch', 'Dinner'];

export interface WeeklyMealPlanEntry {
  day: MealDay;
  slot: MealSlot;
  recipeId: string;
  servings: number;
}

export interface DeduplicatedWeeklyIngredient {
  key: string;
  name: string;
  keyword: string;
  totalQuantity: number;
  unit: string;
  availableInKitchen: boolean;
  matchedProduct: Product | null;
  estimatedLineCostPaise: number;
}

export interface WeeklyMealPlanSummary {
  totalPlannedMeals: number;
  totalIngredients: DeduplicatedWeeklyIngredient[];
  coveredCount: number;
  missingIngredients: DeduplicatedWeeklyIngredient[];
  estimatedMissingCostPaise: number;
}

/**
 * Aggregate all planned weekly recipes, deduplicate shared ingredients, check confirmed
 * non-expired My Kitchen inventory without modifying kitchen stock automatically,
 * and match missing items to available catalogue products.
 */
export const computeWeeklyMealPlanGroceryNeeds = (params: {
  entries: WeeklyMealPlanEntry[];
  kitchenItems: KitchenInventoryItem[];
  liveProducts: Product[];
  referenceDate?: Date;
}): WeeklyMealPlanSummary => {
  const ref = params.referenceDate || new Date();
  const activeKitchen = (params.kitchenItems || [])
    .map((item) => ({ item, eval: evaluateInventoryStatus(item, ref) }))
    .filter((k) => k.item.availableQuantity > 0 && k.eval.expiryStatus !== 'expired');

  const eligibleProducts = (params.liveProducts || []).filter(
    (p) => isHealthyFoodEligible(p) && p.inStock && (p.stockCount ?? 0) > 0
  );

  const aggMap = new Map<string, DeduplicatedWeeklyIngredient>();

  for (const entry of params.entries || []) {
    const recipe = RECIPES_CATALOG.find((r) => r.id === entry.recipeId);
    if (!recipe) continue;
    const scale = Math.max(1, entry.servings || recipe.baseServings) / Math.max(1, recipe.baseServings);

    for (const ing of recipe.ingredients) {
      const kw = ing.keyword.toLowerCase().trim();
      const unitKey = ing.unit.toLowerCase().trim();
      const mapKey = `${kw}__${unitKey}`;
      const scaledQty = Math.round(ing.quantity * scale * 10) / 10;

      const existing = aggMap.get(mapKey);
      if (existing) {
        existing.totalQuantity = Math.round((existing.totalQuantity + scaledQty) * 10) / 10;
      } else {
        const availableInKitchen = activeKitchen.some((k) =>
          k.item.productName.toLowerCase().includes(kw)
        );
        const matchedProduct =
          eligibleProducts.find((p) =>
            `${p.name} ${p.subcategory} ${(p.tags || []).join(' ')}`.toLowerCase().includes(kw)
          ) || null;
        const estimatedLineCostPaise =
          !availableInKitchen && matchedProduct ? toPaise(matchedProduct.price) : 0;

        aggMap.set(mapKey, {
          key: mapKey,
          name: ing.name,
          keyword: kw,
          totalQuantity: scaledQty,
          unit: ing.unit,
          availableInKitchen,
          matchedProduct,
          estimatedLineCostPaise,
        });
      }
    }
  }

  const totalIngredients = Array.from(aggMap.values());
  const coveredCount = totalIngredients.filter((i) => i.availableInKitchen).length;
  const missingIngredients = totalIngredients.filter((i) => !i.availableInKitchen);
  const estimatedMissingCostPaise = missingIngredients.reduce(
    (s, i) => s + i.estimatedLineCostPaise,
    0
  );

  return {
    totalPlannedMeals: (params.entries || []).length,
    totalIngredients,
    coveredCount,
    missingIngredients,
    estimatedMissingCostPaise,
  };
};

// ============================================================
// PHASE 11C: COOK WITH WHAT YOU HAVE (LEFTOVER RECIPE SUGGESTIONS)
// ============================================================
export const FOOD_SAFETY_REMINDER =
  'Always check smell, appearance, and storage condition before cooking. Do not assume food is safe based only on an expiry date.';
export const UNVERIFIED_ALLERGEN_NOTICE =
  'Allergen information is incomplete or unverified on recipe or product records — always verify packaging labels before preparing food.';

export interface UsableKitchenIngredient {
  item: KitchenInventoryItem;
  expiryStatus: 'fresh' | 'expiring_soon' | 'expiry_unknown';
  daysUntilExpiry: number | null;
  prioritizeUseSoon: boolean;
  safetyNote: string;
}

export type IngredientCoverageStatus = 'sufficient' | 'partial' | 'check_unit' | 'missing';

export interface LeftoverRecipeIngredientMatch {
  name: string;
  keyword: string;
  requiredQuantity: number;
  requiredUnit: string;
  kitchenItemId: string | null;
  kitchenItemName: string | null;
  availableQuantityLabel: string | null;
  coverageStatus: IngredientCoverageStatus;
  missingQuantityLabel: string | null;
  expiringSoonInKitchen: boolean;
  matchedByUserSelection: boolean;
  matchedProduct: Product | null;
  allergenWarning: string | null;
  hasUnverifiedAllergenInfo: boolean;
}

export interface CookWithWhatYouHaveResult {
  recipe: RecipeDefinition;
  servings: number;
  ingredients: LeftoverRecipeIngredientMatch[];
  matchedSelectedCount: number;
  availableCount: number;
  partialCount: number;
  missingCount: number;
  usesExpiringIngredients: boolean;
  expiringSoonCount: number;
  compatibilityPercent: number;
  estimatedAdditionalCostRupees: number;
  recipeAllergens: string[];
  hasUnverifiedAllergenInfo: boolean;
  allergenNotice: string | null;
}

export interface ConsumptionDraftItem {
  inventoryItemId: string;
  productName: string;
  currentAvailable: number;
  unit: KitchenInventoryItem['unit'];
  suggestedDeduct: number;
}

/**
 * Return confirmed usable kitchen ingredients (excluding expired, zero-stock,
 * and manually flagged spoiled/unsafe items), prioritizing expiring-soon items.
 */
export const getUsableKitchenIngredients = (
  kitchenItems: KitchenInventoryItem[],
  excludedSpoiledIds: string[] = [],
  referenceDate?: Date
): UsableKitchenIngredient[] => {
  const ref = referenceDate || new Date();
  const excludedSet = new Set(excludedSpoiledIds || []);
  const usable: UsableKitchenIngredient[] = [];

  for (const item of kitchenItems || []) {
    if (!item || item.availableQuantity <= 0 || excludedSet.has(item.id)) continue;
    const ev = evaluateInventoryStatus(item, ref);
    if (ev.expiryStatus === 'expired') continue;

    const expiryStatus = ev.expiryStatus;
    const prioritizeUseSoon = expiryStatus === 'expiring_soon';
    const safetyNote = prioritizeUseSoon
      ? `Use soon (${ev.daysUntilExpiry === 0 ? 'today' : `${ev.daysUntilExpiry}d left`}) — inspect freshness & storage (${item.storageLocation}) before use`
      : expiryStatus === 'expiry_unknown'
        ? `No expiry date recorded — inspect smell/appearance in ${item.storageLocation} before use`
        : `Stored in ${item.storageLocation} — check condition before cooking`;

    usable.push({
      item,
      expiryStatus,
      daysUntilExpiry: ev.daysUntilExpiry,
      prioritizeUseSoon,
      safetyNote,
    });
  }

  usable.sort((a, b) => {
    if (a.prioritizeUseSoon !== b.prioritizeUseSoon) {
      return a.prioritizeUseSoon ? -1 : 1;
    }
    if (a.prioritizeUseSoon && b.prioritizeUseSoon) {
      return (a.daysUntilExpiry ?? 999) - (b.daysUntilExpiry ?? 999);
    }
    return a.item.productName.localeCompare(b.item.productName);
  });

  return usable;
};

const toComparableBaseAmount = (
  qty: number,
  unit: string
): { amount: number; baseUnit: 'g' | 'ml' | 'pcs' } | null => {
  const cleanUnit = String(unit || '').toLowerCase().trim();
  if (!Number.isFinite(qty) || qty <= 0) return null;
  if (cleanUnit === 'kg') return { amount: qty * 1000, baseUnit: 'g' };
  if (cleanUnit === 'g' || cleanUnit === 'gm' || cleanUnit === 'gms') {
    return { amount: qty, baseUnit: 'g' };
  }
  if (cleanUnit === 'l' || cleanUnit === 'ltr' || cleanUnit === 'litre') {
    return { amount: qty * 1000, baseUnit: 'ml' };
  }
  if (cleanUnit === 'ml') return { amount: qty, baseUnit: 'ml' };
  if (cleanUnit === 'pcs' || cleanUnit === 'pc' || cleanUnit === 'piece' || cleanUnit === 'pieces') {
    return { amount: qty, baseUnit: 'pcs' };
  }
  return null;
};

const formatBaseQuantityLabel = (amount: number, baseUnit: 'g' | 'ml' | 'pcs'): string => {
  if (baseUnit === 'g' && amount >= 1000) return `${Math.round((amount / 1000) * 100) / 100} kg`;
  if (baseUnit === 'ml' && amount >= 1000) return `${Math.round((amount / 1000) * 100) / 100} L`;
  return `${Math.round(amount * 10) / 10} ${baseUnit}`;
};

const compareKitchenQtyWithRecipe = (
  kitchenItem: KitchenInventoryItem,
  requiredQty: number,
  requiredUnit: string
): { status: IngredientCoverageStatus; missingLabel: string | null } => {
  const kBase = toComparableBaseAmount(kitchenItem.availableQuantity, kitchenItem.unit);
  const rBase = toComparableBaseAmount(requiredQty, requiredUnit);

  if (!kBase || !rBase || kBase.baseUnit !== rBase.baseUnit) {
    return {
      status: 'check_unit',
      missingLabel: null,
    };
  }

  if (kBase.amount >= rBase.amount) {
    return { status: 'sufficient', missingLabel: null };
  }

  const diff = rBase.amount - kBase.amount;
  return {
    status: 'partial',
    missingLabel: `${formatBaseQuantityLabel(diff, rBase.baseUnit)} more needed`,
  };
};

/**
 * Deterministic Cook with What You Have matcher using verified recipe data
 * and confirmed non-expired household inventory. Never modifies inventory
 * automatically and never fabricates recipe steps, nutrition, or allergen claims.
 */
export const getCookWithWhatYouHaveSuggestions = (params: {
  kitchenItems: KitchenInventoryItem[];
  liveProducts: Product[];
  selectedKitchenItemIds?: string[];
  excludedSpoiledIds?: string[];
  servings?: number;
  dietaryCollections?: HealthyCollectionId[];
  avoidAllergens?: string[];
  maxExtraCostRupees?: number;
  referenceDate?: Date;
}): CookWithWhatYouHaveResult[] => {
  const ref = params.referenceDate || new Date();
  const servings = params.servings && params.servings > 0 ? Math.min(12, Math.round(params.servings)) : 2;
  const usable = getUsableKitchenIngredients(params.kitchenItems, params.excludedSpoiledIds, ref);

  const selectedSet = new Set(params.selectedKitchenItemIds || []);
  const wantVeg =
    params.dietaryCollections?.includes('vegetarian') ||
    params.dietaryCollections?.includes('vegan');
  const wantVegan = params.dietaryCollections?.includes('vegan');
  const wantGlutenFree = params.dietaryCollections?.includes('gluten-free');
  const avoidedAllergens = (params.avoidAllergens || [])
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);

  const eligibleProducts = (params.liveProducts || []).filter(
    (p) => isHealthyFoodEligible(p) && p.inStock && (p.stockCount ?? 0) > 0
  );

  const results: CookWithWhatYouHaveResult[] = [];

  for (const recipe of RECIPES_CATALOG) {
    if (wantVegan && recipe.dietary !== 'vegan') continue;
    if (wantVeg && recipe.dietary === 'non-vegetarian') continue;

    const declaredAllergens = Array.isArray(recipe.allergens) ? recipe.allergens : [];
    const recipeAllergensLower = declaredAllergens.map((a) => a.toLowerCase());
    if (wantGlutenFree && recipeAllergensLower.some((a) => a.includes('gluten') || a.includes('wheat'))) {
      continue;
    }

    if (avoidedAllergens.length > 0) {
      const ingredientHaystack = `${recipe.ingredients.map((i) => i.name).join(' ')} ${declaredAllergens.join(' ')}`.toLowerCase();
      const hasConflict = avoidedAllergens.some((avoid) => ingredientHaystack.includes(avoid));
      if (hasConflict) continue;
    }

    const scale = servings / Math.max(1, recipe.baseServings);
    let matchedSelectedCount = 0;
    let availableCount = 0;
    let partialCount = 0;
    let missingCount = 0;
    let expiringSoonCount = 0;
    let estimatedAdditionalCostPaise = 0;
    let anyUnverifiedAllergen = declaredAllergens.length === 0;

    const evaluatedIngredients: LeftoverRecipeIngredientMatch[] = recipe.ingredients.map((ing) => {
      const kw = ing.keyword.toLowerCase().trim();
      const scaledQty = Math.round(ing.quantity * scale * 10) / 10;

      // Prefer user-selected or expiring-soon matching kitchen item first
      const matchingEntries = usable.filter((u) => {
        const kName = u.item.productName.toLowerCase();
        return kName.includes(kw) || kw.includes(kName);
      });
      matchingEntries.sort((a, b) => {
        const aSel = selectedSet.has(a.item.id) ? 1 : 0;
        const bSel = selectedSet.has(b.item.id) ? 1 : 0;
        if (aSel !== bSel) return bSel - aSel;
        if (a.prioritizeUseSoon !== b.prioritizeUseSoon) return a.prioritizeUseSoon ? -1 : 1;
        return 0;
      });
      const kitchenMatch = matchingEntries[0] || null;

      const matchedProduct =
        eligibleProducts.find((p) => {
          const text = `${p.name} ${p.subcategory} ${(p.tags || []).join(' ')}`.toLowerCase();
          return text.includes(kw);
        }) || null;

      let ingredientUnverifiedAllergen = declaredAllergens.length === 0;
      let ingredientAllergenWarning: string | null = null;

      if (matchedProduct) {
        const nutr = extractVerifiedNutrition(matchedProduct);
        if (nutr.allergens.length > 0) {
          ingredientAllergenWarning = `Contains: ${nutr.allergens.join(', ')}`;
        } else if (!nutr.ingredients) {
          ingredientUnverifiedAllergen = true;
          anyUnverifiedAllergen = true;
        }
      }

      if (!kitchenMatch) {
        missingCount += 1;
        if (matchedProduct) {
          estimatedAdditionalCostPaise += toPaise(matchedProduct.price);
        }
        return {
          name: ing.name,
          keyword: kw,
          requiredQuantity: scaledQty,
          requiredUnit: ing.unit,
          kitchenItemId: null,
          kitchenItemName: null,
          availableQuantityLabel: null,
          coverageStatus: 'missing',
          missingQuantityLabel: `${scaledQty} ${ing.unit}`,
          expiringSoonInKitchen: false,
          matchedByUserSelection: false,
          matchedProduct,
          allergenWarning: ingredientAllergenWarning,
          hasUnverifiedAllergenInfo: ingredientUnverifiedAllergen,
        };
      }

      const matchedByUserSelection = selectedSet.has(kitchenMatch.item.id);
      if (matchedByUserSelection) matchedSelectedCount += 1;
      if (kitchenMatch.prioritizeUseSoon) expiringSoonCount += 1;

      const qtyEval = compareKitchenQtyWithRecipe(kitchenMatch.item, scaledQty, ing.unit);
      if (qtyEval.status === 'partial') {
        partialCount += 1;
        if (matchedProduct) {
          estimatedAdditionalCostPaise += toPaise(matchedProduct.price);
        }
      } else {
        availableCount += 1;
      }

      return {
        name: ing.name,
        keyword: kw,
        requiredQuantity: scaledQty,
        requiredUnit: ing.unit,
        kitchenItemId: kitchenMatch.item.id,
        kitchenItemName: kitchenMatch.item.productName,
        availableQuantityLabel: `${kitchenMatch.item.availableQuantity} ${kitchenMatch.item.unit}`,
        coverageStatus: qtyEval.status,
        missingQuantityLabel: qtyEval.missingLabel,
        expiringSoonInKitchen: kitchenMatch.prioritizeUseSoon,
        matchedByUserSelection,
        matchedProduct,
        allergenWarning: ingredientAllergenWarning,
        hasUnverifiedAllergenInfo: ingredientUnverifiedAllergen,
      };
    });

    // If customer explicitly picked specific ingredients, require at least 1 selected match
    if (selectedSet.size > 0 && matchedSelectedCount === 0) {
      continue;
    }

    const estimatedAdditionalCostRupees = fromPaise(estimatedAdditionalCostPaise);
    if (
      params.maxExtraCostRupees &&
      params.maxExtraCostRupees > 0 &&
      estimatedAdditionalCostRupees > params.maxExtraCostRupees
    ) {
      continue;
    }

    const totalIng = Math.max(1, evaluatedIngredients.length);
    const weightedMatch = availableCount + partialCount * 0.5;
    const compatibilityPercent = Math.round((weightedMatch / totalIng) * 100);

    const allergenNotice =
      declaredAllergens.length > 0
        ? `Declared recipe allergens: ${declaredAllergens.join(', ')}${anyUnverifiedAllergen ? ' • Verify missing ingredient labels' : ''}`
        : UNVERIFIED_ALLERGEN_NOTICE;

    results.push({
      recipe,
      servings,
      ingredients: evaluatedIngredients,
      matchedSelectedCount,
      availableCount,
      partialCount,
      missingCount,
      usesExpiringIngredients: expiringSoonCount > 0,
      expiringSoonCount,
      compatibilityPercent,
      estimatedAdditionalCostRupees,
      recipeAllergens: declaredAllergens,
      hasUnverifiedAllergenInfo: anyUnverifiedAllergen,
      allergenNotice,
    });
  }

  results.sort((a, b) => {
    if (b.matchedSelectedCount !== a.matchedSelectedCount) {
      return b.matchedSelectedCount - a.matchedSelectedCount;
    }
    if (b.expiringSoonCount !== a.expiringSoonCount) {
      return b.expiringSoonCount - a.expiringSoonCount;
    }
    if (b.compatibilityPercent !== a.compatibilityPercent) {
      return b.compatibilityPercent - a.compatibilityPercent;
    }
    if (a.missingCount !== b.missingCount) {
      return a.missingCount - b.missingCount;
    }
    return a.estimatedAdditionalCostRupees - b.estimatedAdditionalCostRupees;
  });

  return results;
};

/**
 * Builds an editable consumption draft for explicit customer confirmation after
 * cooking. Never automatically deducts kitchen stock.
 */
export const buildConsumptionConfirmationDraft = (
  meal: CookWithWhatYouHaveResult,
  kitchenItems: KitchenInventoryItem[]
): ConsumptionDraftItem[] => {
  const byId = new Map<string, KitchenInventoryItem>();
  (kitchenItems || []).forEach((k) => byId.set(k.id, k));

  const seenIds = new Set<string>();
  const draft: ConsumptionDraftItem[] = [];

  for (const ing of meal.ingredients) {
    if (!ing.kitchenItemId || seenIds.has(ing.kitchenItemId)) continue;
    const kItem = byId.get(ing.kitchenItemId);
    if (!kItem || kItem.availableQuantity <= 0) continue;
    seenIds.add(kItem.id);

    const kBase = toComparableBaseAmount(1, kItem.unit);
    const rBase = toComparableBaseAmount(ing.requiredQuantity, ing.requiredUnit);
    let suggested = 1;
    if (kBase && rBase && kBase.baseUnit === rBase.baseUnit) {
      suggested = Math.min(
        kItem.availableQuantity,
        Math.max(0.1, Math.round((rBase.amount / kBase.amount) * 100) / 100)
      );
    } else {
      suggested = Math.min(kItem.availableQuantity, 1);
    }

    draft.push({
      inventoryItemId: kItem.id,
      productName: kItem.productName,
      currentAvailable: kItem.availableQuantity,
      unit: kItem.unit,
      suggestedDeduct: suggested,
    });
  }

  return draft;
};

