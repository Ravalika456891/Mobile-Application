import {
  ALL_29_CATEGORIES,
  CATEGORIES,
  MARKETPLACE_CATEGORIES,
} from '../data/categories';
import {
  MASTER_80_CATEGORIES,
  MASTER_DEPARTMENTS,
  MasterDepartmentId,
} from '../data/masterCatalog';
import { Category, Product } from '../types';

export const isAllCategory = (categoryId?: string | null): boolean => {
  const token = String(categoryId || '').trim().toLowerCase();
  return token === '' || token === 'all' || token === 'all-departments';
};

const CATEGORY_EQUIVALENCE_GROUPS: string[][] = [
  ['fruits-vegetables', 'fruits', 'vegetables', 'mc-01-fresh-vegetables', 'mc-02-fresh-fruits'],
  ['dairy-bread-eggs', 'dairy', 'mc-03-dairy-bread-eggs'],
  ['atta-rice-dal-grains', 'rice-grains', 'mc-04-atta-rice-dal', 'mc-09-organic-health-foods'],
  ['cooking-oils-essentials', 'cooking-essentials', 'mc-05-edible-oils-ghee'],
  ['masala-spices', 'mc-06-masala-spices'],
  ['dry-fruits-nuts-seeds', 'mc-07-dry-fruits-seeds'],
  ['meat-seafood-eggs', 'mc-08-meat-fish-seafood'],
  ['instant-food', 'mc-10-batter-idli-dosa', 'mc-17-noodles-pasta'],
  ['snacks-munchies', 'snacks', 'mc-11-chips-namkeen', 'mc-13-chocolates-sweets'],
  ['biscuits-bakery', 'bakery', 'mc-12-biscuits-cookies', 'mc-20-bakery-cakes'],
  ['beverages-drinks', 'beverages', 'mc-14-cold-drinks-juices'],
  ['tea-coffee-breakfast', 'mc-15-tea-coffee-drinks', 'mc-16-breakfast-cereals'],
  ['sauces-spreads', 'mc-18-sauces-spreads'],
  ['frozen-icecream', 'frozen-foods', 'icecreams', 'mc-19-ice-creams-desserts'],
  [
    'personal-care',
    'mc-21-bath-body-care',
    'mc-22-hair-care',
    'mc-23-skin-face-care',
    'mc-24-oral-care',
    'mc-25-fragrances-deos',
    'mc-26-mens-grooming',
    'mc-28-feminine-hygiene',
  ],
  ['beauty-cosmetics', 'mc-27-makeup-cosmetics'],
  [
    'pharmacy',
    'health-wellness',
    'mc-29-pharmacy-medicines',
    'mc-30-vitamins-nutrition',
    'mc-31-ayurveda-herbal',
    'mc-32-health-devices',
  ],
  ['baby-care', 'mc-33-baby-diapers-wipes', 'mc-34-baby-food-bath'],
  ['pet-care', 'pet-supplies', 'mc-35-dog-food-treats', 'mc-36-cat-food-pet-care'],
  [
    'home-care',
    'household',
    'mc-37-laundry-detergents',
    'mc-38-dishwash-kitchen-clean',
    'mc-39-floor-toilet-cleaners',
    'mc-40-air-fresheners-repellents',
  ],
  ['kitchen-dining', 'kitchen-home', 'mc-41-kitchen-storage-containers', 'mc-42-cookware-utensils'],
  [
    'home-living',
    'mc-43-home-furnishing',
    'mc-44-electricals-hardware',
    'mc-72-automotive-bike-care',
    'mc-73-travel-emergency',
  ],
  [
    'electronics-accessories',
    'electronics',
    'mc-45-mobile-chargers-cables',
    'mc-46-earbuds-headphones',
    'mc-47-smartwatches-wearables',
    'mc-48-computer-peripherals',
    'mc-49-kitchen-appliances',
    'mc-50-grooming-appliances',
    'mc-51-home-appliances',
    'mc-52-storage-memory',
  ],
  [
    'fashion-accessories',
    'fashion',
    'clothing',
    'mc-53-mens-apparel',
    'mc-54-womens-apparel',
    'mc-55-kids-wear',
    'mc-56-footwear-slippers',
    'mc-57-bags-wallets-luggage',
    'mc-59-watches-eyewear',
    'mc-60-umbrellas-rainwear',
  ],
  ['jewellery-accessories', 'accessories', 'mc-58-jewellery-hair-acc'],
  ['stationery-office', 'stationery', 'mc-61-notebooks-pens', 'mc-62-office-desk-supplies', 'mc-63-art-craft-supplies'],
  ['toys-games', 'toys', 'mc-64-kids-toys-puzzles', 'mc-65-board-card-games'],
  ['books-gifts', 'mc-66-books-magazines', 'mc-69-party-celebration'],
  ['pooja-essentials', 'mc-67-pooja-essentials'],
  [
    'cafe-services',
    'mc-68-gift-hampers',
    'mc-70-fresh-flowers-plants',
    'mc-71-seasonal-festivals',
    'mc-74-quickmart-cafe-coffee',
    'mc-75-quickmart-cafe-snacks',
    'mc-76-quickmart-cafe-desserts',
    'mc-77-print-store-docs',
    'mc-78-print-store-photos',
    'mc-79-bulk-party-packs',
    'mc-80-gift-wrapping-express',
  ],
];

const ID_TO_EQUIV_GROUP = new Map<string, string[]>();
for (const group of CATEGORY_EQUIVALENCE_GROUPS) {
  for (const id of group) {
    const existing = ID_TO_EQUIV_GROUP.get(id) || [];
    ID_TO_EQUIV_GROUP.set(id, Array.from(new Set([...existing, ...group])));
  }
}

const DEPARTMENT_ALIASES: Record<string, MasterDepartmentId> = {
  grocery: 'grocery-kitchen',
  groceries: 'grocery-kitchen',
  'grocery-kitchen': 'grocery-kitchen',
  snacks: 'snacks-beverages',
  'snacks-beverages': 'snacks-beverages',
  beauty: 'beauty-personal-care',
  'beauty-personal-care': 'beauty-personal-care',
  health: 'health-baby-pet',
  'health-baby-pet': 'health-baby-pet',
  home: 'household-cleaning',
  'household-cleaning': 'household-cleaning',
  electronics: 'electronics-appliances',
  'electronics-appliances': 'electronics-appliances',
  fashion: 'fashion-lifestyle',
  'fashion-lifestyle': 'fashion-lifestyle',
  toys: 'stationery-toys',
  'stationery-toys': 'stationery-toys',
  gifting: 'festivals-gifting',
  festivals: 'festivals-gifting',
  'festivals-gifting': 'festivals-gifting',
  cafe: 'cafe-special-services',
  café: 'cafe-special-services',
  'cafe-special-services': 'cafe-special-services',
};

const DEPARTMENT_TO_CATEGORY_IDS = new Map<MasterDepartmentId, string[]>();
for (const dept of MASTER_DEPARTMENTS) {
  const bucket = new Set<string>([dept.id]);
  for (const mc of MASTER_80_CATEGORIES) {
    if (mc.departmentId !== dept.id) continue;
    bucket.add(mc.id);
    if (mc.legacyId) {
      // mc-10-batter-idli-dosa uses legacyId 'instant-food' which overlaps noodles; prefer mc-10 for grocery-kitchen
      if (!(dept.id === 'grocery-kitchen' && mc.id === 'mc-10-batter-idli-dosa')) {
        getEquivGroup(mc.legacyId).forEach((id) => bucket.add(id));
      } else {
        bucket.add('mc-10-batter-idli-dosa');
      }
    }
    if (mc.specialModule) {
      getEquivGroup(mc.specialModule).forEach((id) => bucket.add(id));
    }
  }
  DEPARTMENT_TO_CATEGORY_IDS.set(dept.id, Array.from(bucket));
}

function getEquivGroup(id: string): string[] {
  return ID_TO_EQUIV_GROUP.get(id) || [id];
}

export const resolveDepartmentAlias = (rawId?: string | null): MasterDepartmentId | null => {
  const clean = String(rawId || '').trim().toLowerCase();
  return DEPARTMENT_ALIASES[clean] || null;
};

export const resolveCategoryMatchIds = (categoryOrDeptId: string): string[] => {
  const clean = String(categoryOrDeptId || '').trim().toLowerCase();
  if (isAllCategory(clean)) return [];

  const deptId = resolveDepartmentAlias(clean);
  if (deptId && DEPARTMENT_TO_CATEGORY_IDS.has(deptId)) {
    // Disambiguate legacy 'snacks' when used directly vs department 'snacks-beverages'
    if (clean === 'snacks') {
      return getEquivGroup('snacks');
    }
    return DEPARTMENT_TO_CATEGORY_IDS.get(deptId) || [];
  }

  return ID_TO_EQUIV_GROUP.get(clean) || [clean];
};

export const resolveDepartmentForCategory = (categoryId: string): MasterDepartmentId | null => {
  const clean = String(categoryId || '').trim().toLowerCase();
  if (isAllCategory(clean)) return null;
  const directDept = resolveDepartmentAlias(clean);
  if (directDept) return directDept;

  const mcMatch = MASTER_80_CATEGORIES.find(
    (mc) => mc.id === clean || mc.legacyId === clean || mc.specialModule === clean
  );
  if (mcMatch) return mcMatch.departmentId;

  for (const [deptId, catIds] of DEPARTMENT_TO_CATEGORY_IDS.entries()) {
    if (catIds.includes(clean)) return deptId;
  }
  return null;
};

export const matchesProductCategory = (
  product: Product & { masterCategoryId?: string; departmentId?: string },
  selectedCategoryOrDeptId?: string | null
): boolean => {
  const selected = String(selectedCategoryOrDeptId || '').trim().toLowerCase();
  if (isAllCategory(selected)) return true;

  const prodCat = String(product.category || '').trim().toLowerCase();
  const prodSub = String(product.subcategory || '').toLowerCase();
  const prodTags = (product.tags || []).map((t) => String(t).toLowerCase());
  const prodMasterCat = String((product as any).masterCategoryId || '').trim().toLowerCase();
  const prodDept = String((product as any).departmentId || '').trim().toLowerCase();

  // Handle Fruits vs Vegetables split cleanly
  if (selected === 'fruits' || selected === 'mc-02-fresh-fruits') {
    return (
      prodCat === 'fruits' ||
      prodCat === 'mc-02-fresh-fruits' ||
      prodMasterCat === 'mc-02-fresh-fruits' ||
      (prodCat === 'fruits-vegetables' &&
        (prodSub.includes('fruit') || prodTags.some((t) => t.includes('fruit'))))
    );
  }
  if (selected === 'vegetables' || selected === 'mc-01-fresh-vegetables') {
    return (
      prodCat === 'vegetables' ||
      prodCat === 'mc-01-fresh-vegetables' ||
      prodMasterCat === 'mc-01-fresh-vegetables' ||
      (prodCat === 'fruits-vegetables' && !prodSub.includes('fruit') && !prodTags.some((t) => t.includes('fruit')))
    );
  }

  // If filtering by a Department ID/shortName (e.g. 'grocery', 'grocery-kitchen', 'electronics')
  const deptId = resolveDepartmentAlias(selected);
  if (deptId && selected !== 'snacks') {
    if (prodDept) {
      return prodDept === deptId;
    }
    const allowed = resolveCategoryMatchIds(deptId);
    return (
      allowed.includes(prodCat) ||
      (prodMasterCat ? allowed.includes(prodMasterCat) : false)
    );
  }

  // Regular category / legacy / mc-* ID
  const targetIds = resolveCategoryMatchIds(selected);
  return (
    targetIds.includes(prodCat) ||
    (prodMasterCat ? targetIds.includes(prodMasterCat) : false)
  );
};

const SUBCATEGORY_SYNONYM_GROUPS: string[][] = [
  ['fresh vegetables', 'vegetables', 'everyday vegetables', 'daily veggies', 'root vegetables', 'leafy vegetables', 'leafy greens', 'exotic vegetables', 'organic vegetables'],
  ['fresh fruits', 'fruits', 'everyday fruits', 'seasonal fruits', 'exotic fruits', 'tropical fruits', 'organic fruits', 'freshly cut'],
  ['milk curd', 'milk & curd', 'milk', 'fresh milk', 'curd yogurt', 'curd & yogurt', 'curd/yogurt', 'curd', 'yogurt', 'lassi & buttermilk'],
  ['paneer tofu', 'paneer & tofu', 'paneer', 'tofu'],
  ['cheese butter', 'cheese & butter', 'cheese', 'butter'],
  ['bread pav', 'bread & pav', 'fresh breads & buns', 'breads', 'bread', 'buns', 'pav', 'rusks'],
  ['farm eggs', 'eggs'],
  ['soft drinks', 'cold drinks & sodas', 'sodas'],
  ['fruit juices', 'juices & smoothies', 'juices'],
  ['energy & sports drinks', 'energy drinks'],
  ['water & hydration', 'mineral water', 'water'],
  ['whole wheat atta', 'atta & flours', 'wheat atta & flours', 'millets & flours'],
  ['basmati & sona rice', 'rice varieties', 'basmati rice', 'sona masoori'],
  ['toor & moong dal', 'pulses & dals', 'dals', 'pulses'],
  ['sunflower & vegetable oil', 'sunflower & groundnut oil', 'mustard & olive oil', 'cooking oils', 'cold-pressed oils'],
  ['desi cow ghee', 'ghee', 'butter & ghee'],
  ['sugar & jaggery', 'salts', 'salt & sugar'],
  ['ground spices', 'powdered spices', 'turmeric, chilli & coriander'],
  ['whole spices', 'blended masalas', 'curry powders'],
  ['ice creams & tubs', 'ice cream', 'tubs & family packs', 'cones & bars', 'kulfi'],
  ['frozen peas & veggies', 'frozen vegetables', 'frozen snacks'],
  ['cakes & bakery snacks', 'cakes', 'croissants', 'cupcakes & brownies', 'bakery, cakes & muffins'],
  ['biscuits & cookies', 'cookies & cream biscuits', 'cream biscuits', 'butter cookies', 'digestive & marie'],
  ['chips & crisps', 'potato chips'],
  ['namkeen & indian snacks', 'bhujia & mixtures'],
];

const normSub = (val: string): string =>
  String(val || '')
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/[/,+-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export const matchesProductSubcategory = (product: Product, subcategoryLabel: string): boolean => {
  const cleanLabel = String(subcategoryLabel || '').trim();
  if (!cleanLabel || /^all\b/i.test(cleanLabel)) return true;

  const target = normSub(cleanLabel);
  const prodSub = normSub(product.subcategory || '');
  const prodName = normSub(product.name || '');

  if (prodSub === target || (prodSub && (prodSub.includes(target) || target.includes(prodSub)))) {
    return true;
  }

  for (const group of SUBCATEGORY_SYNONYM_GROUPS) {
    const groupNorms = group.map(normSub);
    if (groupNorms.some((g) => g === target || g.includes(target) || target.includes(g))) {
      if (groupNorms.some((g) => prodSub === g || (prodSub && prodSub.includes(g)) || prodName.includes(g))) {
        return true;
      }
    }
  }

  const tokens = target.split(' ').filter((w) => w.length >= 3);
  if (tokens.length > 0 && tokens.some((tok) => prodSub.includes(tok))) {
    return true;
  }
  return false;
};

export const getEffectiveSubcategories = (
  categoryProducts: Product[],
  staticSubcategories: string[] = []
): string[] => {
  const actualSubs = Array.from(
    new Set(
      categoryProducts
        .map((p) => String(p.subcategory || '').trim())
        .filter(Boolean)
    )
  );
  if (staticSubcategories.length === 0) return actualSubs;

  const matchingStatic = staticSubcategories.filter((sub) =>
    categoryProducts.some((p) => matchesProductSubcategory(p, sub))
  );

  // Merge non-empty static labels + any distinct actual product subcategories not already covered
  const extraActual = actualSubs.filter(
    (sub) => !matchingStatic.some((m) => matchesProductSubcategory({ subcategory: sub } as Product, m))
  );
  const combined = Array.from(new Set([...matchingStatic, ...extraActual]));
  return combined.length > 0 ? combined : actualSubs;
};

export const resolveCategoryMeta = (
  categoryOrDeptId: string,
  liveCategories: Category[] = []
): { id: string; name: string; subcategories: string[] } => {
  const clean = String(categoryOrDeptId || '').trim().toLowerCase();
  if (isAllCategory(clean)) {
    return { id: 'all', name: 'All Products', subcategories: [] };
  }

  const deptId = resolveDepartmentAlias(clean);
  if (deptId && clean !== 'snacks') {
    const dept = MASTER_DEPARTMENTS.find((d) => d.id === deptId);
    if (dept) {
      return { id: dept.id, name: dept.name, subcategories: [] };
    }
  }

  const pool = [...liveCategories, ...ALL_29_CATEGORIES, ...MARKETPLACE_CATEGORIES];
  const direct = pool.find((c) => c.id === clean);
  if (direct) {
    return {
      id: direct.id,
      name: direct.name,
      subcategories: direct.subcategories || [],
    };
  }

  const masterCat = MASTER_80_CATEGORIES.find((m) => m.id === clean);
  if (masterCat) {
    return {
      id: masterCat.id,
      name: masterCat.name,
      subcategories: masterCat.subcategories || [],
    };
  }

  // Fallback via equivalence group
  const eqIds = resolveCategoryMatchIds(clean);
  for (const eq of eqIds) {
    const match = pool.find((c) => c.id === eq);
    if (match) {
      return {
        id: clean,
        name: match.name,
        subcategories: match.subcategories || [],
      };
    }
  }

  const fallbackName = clean
    .replace(/^mc-\d+-/, '')
    .replace(/-/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
  return { id: clean, name: fallbackName || 'Catalog', subcategories: [] };
};
