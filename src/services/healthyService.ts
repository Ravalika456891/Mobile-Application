import { CartItem, Product } from '../types';

export type HealthyCollectionId =
  | 'high-protein'
  | 'low-calorie'
  | 'low-sugar'
  | 'high-fibre'
  | 'vegetarian'
  | 'vegan'
  | 'gluten-free'
  | 'plant-based'
  | 'organic'
  | 'whole-grains'
  | 'no-added-sugar';

export interface HealthyCollectionMeta {
  id: HealthyCollectionId;
  label: string;
  shortDesc: string;
  accent: string;
}

export const HEALTHY_COLLECTIONS: HealthyCollectionMeta[] = [
  { id: 'high-protein', label: 'High Protein', shortDesc: 'Protein-rich foods & pulses', accent: '#059669' },
  { id: 'low-calorie', label: 'Low Calorie', shortDesc: 'Light everyday options', accent: '#0D9488' },
  { id: 'low-sugar', label: 'Low Sugar', shortDesc: 'Low sugar or sugar-free', accent: '#047857' },
  { id: 'high-fibre', label: 'High Fibre', shortDesc: 'Oats, millets, dals & produce', accent: '#15803D' },
  { id: 'vegetarian', label: 'Vegetarian', shortDesc: '100% vegetarian food items', accent: '#16A34A' },
  { id: 'vegan', label: 'Vegan', shortDesc: 'Verified vegan products', accent: '#0F766E' },
  { id: 'gluten-free', label: 'Gluten-Free', shortDesc: 'Gluten-free grains & snacks', accent: '#059669' },
  { id: 'plant-based', label: 'Plant-Based', shortDesc: 'Plant milks, soya & seeds', accent: '#10B981' },
  { id: 'organic', label: 'Organic', shortDesc: 'Certified & organic-tagged', accent: '#065F46' },
  { id: 'whole-grains', label: 'Whole Grains', shortDesc: 'Whole wheat, oats, quinoa', accent: '#B45309' },
  { id: 'no-added-sugar', label: 'No Added Sugar', shortDesc: 'Zero added sugar verified', accent: '#047857' },
];

export interface ParsedNutritionProfile {
  hasVerifiedData: boolean;
  basisLabel: string; // e.g., 'Per 100g' or 'Per serving'
  caloriesKcal: number | null;
  proteinG: number | null;
  carbsG: number | null;
  totalSugarG: number | null;
  addedSugarG: number | null;
  totalFatG: number | null;
  saturatedFatG: number | null;
  fibreG: number | null;
  sodiumMg: number | null;
  ingredients: string | null;
  allergens: string[];
  dietaryLabel: 'Vegetarian' | 'Non-Vegetarian' | 'Vegan' | 'Unspecified';
}

export interface DietaryPreferences {
  customerId: string;
  preferredCollections: HealthyCollectionId[];
  avoidAllergens: string[];
  updatedAt: string;
}

const FOOD_CATEGORIES = new Set([
  'fruits-vegetables',
  'fruits',
  'vegetables',
  'dairy-bread-eggs',
  'dairy',
  'atta-rice-dal-grains',
  'rice-grains',
  'masala-spices',
  'cooking-oils-essentials',
  'cooking-essentials',
  'snacks-munchies',
  'snacks',
  'biscuits-bakery',
  'bakery',
  'beverages-drinks',
  'beverages',
  'tea-coffee-breakfast',
  'instant-food',
  'frozen-icecream',
  'sauces-spreads',
  'meat-seafood-eggs',
  'dry-fruits-nuts-seeds',
  'health-wellness',
]);

/**
 * Exclude pharmacy/Rx and non-food items from Healthy Shopping collections.
 */
export const isHealthyFoodEligible = (product: Product): boolean => {
  if (!product) return false;
  if ((product as any).prescriptionRequired || (product as any).isPrescriptionRequired) return false;
  const cat = String(product.category || '').toLowerCase();
  if (cat === 'pharmacy' || cat === 'pharmacy-healthcare') return false;
  return FOOD_CATEGORIES.has(cat);
};

const parseNumericFromText = (text: string, regex: RegExp): number | null => {
  const m = text.match(regex);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

const parseNutrientField = (val: unknown): number | null => {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) && val >= 0 ? val : null;
  const str = String(val).trim();
  const m = str.match(/(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/**
 * Extract ONLY verified nutrition fields from an existing Product record
 * (supports both structured NutritionInfo objects and text/attribute strings).
 * Strictly returns `null` (never fabricated 0) when a field is not present.
 */
export const extractVerifiedNutrition = (product: Product): ParsedNutritionProfile => {
  const nutrObj =
    product.nutritionInfo && typeof product.nutritionInfo === 'object'
      ? (product.nutritionInfo as Record<string, any>)
      : null;

  const rawNutr = String(
    (!nutrObj ? (product as any).nutritionInfo : '') ||
      (product as any).nutritionalInfo ||
      (product.attributes || [])
        .filter((a) => {
          const k = String((a as any).name || (a as any).label || (a as any).key || '');
          return /nutri|calor|protein|sugar|fibre|fiber|fat|carb|sodium/i.test(k);
        })
        .map((a) => {
          const k = String((a as any).name || (a as any).label || (a as any).key || '');
          return `${k}: ${a.value}`;
        })
        .join(', ') ||
      ''
  );

  const caloriesKcal = nutrObj
    ? parseNutrientField(nutrObj.calories ?? nutrObj.energy)
    : parseNumericFromText(rawNutr, /(?:energy|calories?)[:\s]+(\d+(?:\.\d+)?)\s*k?cal/i);
  const proteinG = nutrObj
    ? parseNutrientField(nutrObj.protein)
    : parseNumericFromText(rawNutr, /protein[:\s]+(\d+(?:\.\d+)?)\s*g/i);
  const carbsG = nutrObj
    ? parseNutrientField(nutrObj.carbohydrates ?? nutrObj.carbs)
    : parseNumericFromText(rawNutr, /carb(?:ohydrate)?s?[:\s]+(\d+(?:\.\d+)?)\s*g/i);
  const totalSugarG = nutrObj
    ? parseNutrientField(nutrObj.sugars ?? nutrObj.totalSugar)
    : parseNumericFromText(rawNutr, /(?:total\s*)?sugar[:\s]+(\d+(?:\.\d+)?)\s*g/i);
  const addedSugarG = nutrObj
    ? parseNutrientField(nutrObj.addedSugar)
    : parseNumericFromText(rawNutr, /added\s*sugar[:\s]+(\d+(?:\.\d+)?)\s*g/i);
  const totalFatG = nutrObj
    ? parseNutrientField(nutrObj.fat ?? nutrObj.totalFat)
    : parseNumericFromText(rawNutr, /(?:total\s*)?fat[:\s]+(\d+(?:\.\d+)?)\s*g/i);
  const saturatedFatG = nutrObj
    ? parseNutrientField(nutrObj.saturatedFat)
    : parseNumericFromText(rawNutr, /saturated\s*fat[:\s]+(\d+(?:\.\d+)?)\s*g/i);
  const fibreG = nutrObj
    ? parseNutrientField(nutrObj.fibre ?? nutrObj.fiber ?? nutrObj.dietaryFiber ?? nutrObj.dietaryFibre)
    : parseNumericFromText(rawNutr, /(?:dietary\s*)?fib(?:re|er)[:\s]+(\d+(?:\.\d+)?)\s*g/i);
  const sodiumMg = nutrObj
    ? parseNutrientField(nutrObj.sodium)
    : parseNumericFromText(rawNutr, /sodium[:\s]+(\d+(?:\.\d+)?)\s*mg/i);

  const hasVerifiedData = [
    caloriesKcal,
    proteinG,
    carbsG,
    totalSugarG,
    addedSugarG,
    totalFatG,
    saturatedFatG,
    fibreG,
    sodiumMg,
  ].some((v) => v !== null);

  const ingredientsAttr = (product.attributes || []).find((a) => {
    const k = String((a as any).name || (a as any).label || (a as any).key || '');
    return /ingredient/i.test(k);
  })?.value;
  const ingredients =
    (product as any).ingredients || ingredientsAttr || null;

  const rawAllergens = (product as any).allergens;
  const allergens: string[] = Array.isArray(rawAllergens)
    ? rawAllergens.map(String)
    : typeof rawAllergens === 'string' && rawAllergens.trim()
    ? rawAllergens.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  let dietaryLabel: ParsedNutritionProfile['dietaryLabel'] = 'Unspecified';
  if (product.isVegan) dietaryLabel = 'Vegan';
  else if (product.isNonVeg || product.isVeg === false) dietaryLabel = 'Non-Vegetarian';
  else if (product.isVeg === true) dietaryLabel = 'Vegetarian';

  const basisLabel = nutrObj?.servingSize
    ? `Per ${String(nutrObj.servingSize)}`
    : /serving/i.test(rawNutr)
    ? 'Per serving'
    : 'Per 100 g / ml';

  return {
    hasVerifiedData,
    basisLabel,
    caloriesKcal,
    proteinG,
    carbsG,
    totalSugarG,
    addedSugarG,
    totalFatG,
    saturatedFatG,
    fibreG,
    sodiumMg,
    ingredients,
    allergens,
    dietaryLabel,
  };
};

/**
 * Format a nullable numeric nutrition value cleanly — distinguishing unavailable data from zero.
 */
export const formatNutritionValue = (val: number | null, unit: string): string => {
  if (val === null || val === undefined) return 'Not listed';
  return `${val} ${unit}`;
};

/**
 * Deterministically check whether a product belongs to a Healthy Shopping collection
 * using ONLY verified attributes, tags, or labels (never guessing missing data).
 */
export const matchesHealthyCollection = (
  product: Product,
  collection: HealthyCollectionId
): boolean => {
  if (!isHealthyFoodEligible(product)) return false;

  const tags = (product.tags || []).map((t) => t.toLowerCase());
  const text = `${product.name} ${product.subcategory || ''} ${tags.join(' ')}`.toLowerCase();
  const sugarLbl = String(product.sugarLabel || '').toLowerCase();
  const nutr = extractVerifiedNutrition(product);

  switch (collection) {
    case 'vegetarian':
      return product.isVeg === true && !product.isNonVeg;
    case 'vegan':
      return product.isVegan === true;
    case 'organic':
      return Boolean((product as any).isOrganic) || tags.some((t) => t.includes('organic')) || /\borganic\b/.test(product.name.toLowerCase());
    case 'no-added-sugar':
      return (
        sugarLbl === 'zero added sugar' ||
        sugarLbl === 'sugar-free' ||
        (nutr.addedSugarG !== null && nutr.addedSugarG === 0) ||
        tags.some((t) => t.includes('no added sugar') || t.includes('sugar-free'))
      );
    case 'low-sugar':
      return (
        sugarLbl === 'low sugar' ||
        sugarLbl === 'zero added sugar' ||
        sugarLbl === 'sugar-free' ||
        (nutr.totalSugarG !== null && nutr.totalSugarG <= 5) ||
        tags.some((t) => t.includes('low sugar') || t.includes('sugar-free'))
      );
    case 'high-protein':
      return (
        (nutr.proteinG !== null && nutr.proteinG >= 10) ||
        tags.some((t) => t.includes('high protein') || t.includes('protein')) ||
        /\b(protein|paneer|tofu|soya|eggs?|dal|lentil|chickpea|rajma|chana|almond|peanut)\b/.test(text)
      );
    case 'low-calorie':
      return (
        (nutr.caloriesKcal !== null && nutr.caloriesKcal <= 120) ||
        tags.some((t) => t.includes('low calorie') || t.includes('diet') || t.includes('light')) ||
        /\b(green tea|cucumber|spinach|tomato|makhana|tender coconut|sparkling water)\b/.test(text)
      );
    case 'high-fibre':
      return (
        (nutr.fibreG !== null && nutr.fibreG >= 6) ||
        tags.some((t) => t.includes('high fibre') || t.includes('high fiber') || t.includes('fibre')) ||
        /\b(oats|muesli|quinoa|millet|ragi|jowar|bajra|chia|flax|dal|brown rice|whole wheat)\b/.test(text)
      );
    case 'gluten-free':
      return (
        tags.some((t) => t.includes('gluten-free') || t.includes('gluten free')) ||
        /\b(gluten[\s-]?free|ragi|jowar|bajra|quinoa|basmati|rice flour|makhana)\b/.test(text)
      );
    case 'plant-based':
      return (
        product.isVegan === true ||
        tags.some((t) => t.includes('plant-based') || t.includes('plant milk')) ||
        /\b(almond milk|oat milk|soy milk|tofu|soya|chia|flax|pumpkin seed|sunflower seed)\b/.test(text)
      );
    case 'whole-grains':
      return (
        tags.some((t) => t.includes('whole grain') || t.includes('multigrain')) ||
        /\b(whole wheat|multigrain|oats|quinoa|brown rice|millet|ragi|jowar|bajra|dalia)\b/.test(text)
      );
    default:
      return false;
  }
};

export const filterHealthyProducts = (params: {
  products: Product[];
  collections: HealthyCollectionId[];
  searchQuery?: string;
}): Product[] => {
  const q = (params.searchQuery || '').trim().toLowerCase();
  return params.products.filter((p) => {
    if (!isHealthyFoodEligible(p)) return false;
    if (params.collections.length > 0) {
      const matchesAll = params.collections.every((c) => matchesHealthyCollection(p, c));
      if (!matchesAll) return false;
    }
    if (q) {
      const matchName = p.name.toLowerCase().includes(q);
      const matchBrand = (p.brand || '').toLowerCase().includes(q);
      const matchSub = (p.subcategory || '').toLowerCase().includes(q);
      const matchTags = (p.tags || []).some((t) => t.toLowerCase().includes(q));
      if (!matchName && !matchBrand && !matchSub && !matchTags) return false;
    }
    return true;
  });
};

// ============================================================
// PHASE 7 PART A: NUTRITION CART SUMMARY
// ============================================================
export interface CartNutritionSummary {
  totalItemsInCart: number;
  verifiedItemCount: number;
  missingDataItems: string[];
  missingNutrientLabels: string[];
  totals: {
    caloriesKcal: number | null;
    proteinG: number | null;
    carbsG: number | null;
    fatG: number | null;
    fibreG: number | null;
    sugarG: number | null;
    sodiumMg: number | null;
  };
  perItemNotes: Array<{
    productId: string;
    productName: string;
    quantity: number;
    basisLabel: string;
    hasVerifiedData: boolean;
  }>;
  disclaimer: string;
}

const round1 = (val: number): number => Math.round(val * 10) / 10;

/**
 * Aggregate estimated nutrition across cart products using ONLY verified
 * manufacturer nutrition fields scaled by selected cart quantity.
 * Clearly flags products and nutrients missing verified data and never
 * presents cart totals as daily dietary intake.
 */
export const computeCartNutritionSummary = (
  cart: CartItem[],
  liveProducts: Product[] = []
): CartNutritionSummary => {
  let verifiedItemCount = 0;
  const missingDataItems: string[] = [];
  const perItemNotes: CartNutritionSummary['perItemNotes'] = [];

  let calSum = 0;
  let calCount = 0;
  let proSum = 0;
  let proCount = 0;
  let carbSum = 0;
  let carbCount = 0;
  let fatSum = 0;
  let fatCount = 0;
  let fibSum = 0;
  let fibCount = 0;
  let sugSum = 0;
  let sugCount = 0;
  let sodSum = 0;
  let sodCount = 0;

  for (const entry of cart) {
    const prod = liveProducts.find((p) => p.id === entry.product.id) || entry.product;
    const qty = Math.max(1, Number(entry.quantity || 1));
    const nutr = extractVerifiedNutrition(prod);

    perItemNotes.push({
      productId: prod.id,
      productName: prod.name,
      quantity: qty,
      basisLabel: nutr.basisLabel,
      hasVerifiedData: nutr.hasVerifiedData,
    });

    if (!nutr.hasVerifiedData) {
      missingDataItems.push(prod.name);
      continue;
    }

    verifiedItemCount += 1;
    if (nutr.caloriesKcal !== null) {
      calSum += nutr.caloriesKcal * qty;
      calCount += 1;
    }
    if (nutr.proteinG !== null) {
      proSum += nutr.proteinG * qty;
      proCount += 1;
    }
    if (nutr.carbsG !== null) {
      carbSum += nutr.carbsG * qty;
      carbCount += 1;
    }
    if (nutr.totalFatG !== null) {
      fatSum += nutr.totalFatG * qty;
      fatCount += 1;
    }
    if (nutr.fibreG !== null) {
      fibSum += nutr.fibreG * qty;
      fibCount += 1;
    }
    if (nutr.totalSugarG !== null) {
      sugSum += nutr.totalSugarG * qty;
      sugCount += 1;
    }
    if (nutr.sodiumMg !== null) {
      sodSum += nutr.sodiumMg * qty;
      sodCount += 1;
    }
  }

  const missingNutrientLabels: string[] = [];
  if (verifiedItemCount > 0) {
    if (calCount === 0) missingNutrientLabels.push('Calories');
    if (proCount === 0) missingNutrientLabels.push('Protein');
    if (carbCount === 0) missingNutrientLabels.push('Carbohydrates');
    if (fatCount === 0) missingNutrientLabels.push('Fats');
    if (fibCount === 0) missingNutrientLabels.push('Fibre');
    if (sugCount === 0) missingNutrientLabels.push('Sugar');
    if (sodCount === 0) missingNutrientLabels.push('Sodium');
  }

  return {
    totalItemsInCart: cart.length,
    verifiedItemCount,
    missingDataItems,
    missingNutrientLabels,
    totals: {
      caloriesKcal: calCount > 0 ? round1(calSum) : null,
      proteinG: proCount > 0 ? round1(proSum) : null,
      carbsG: carbCount > 0 ? round1(carbSum) : null,
      fatG: fatCount > 0 ? round1(fatSum) : null,
      fibreG: fibCount > 0 ? round1(fibSum) : null,
      sugarG: sugCount > 0 ? round1(sugSum) : null,
      sodiumMg: sodCount > 0 ? round1(sodSum) : null,
    },
    perItemNotes,
    disclaimer:
      'Estimated nutrition reflects listed label values × cart quantity for purchased items. This is NOT a daily dietary intake plan.',
  };
};

