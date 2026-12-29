import * as fs from 'fs';
import * as path from 'path';

interface MasterDepartmentJson {
  id: string;
  name?: string;
  shortName?: string;
}

interface MasterCategoryJson {
  id: string;
  departmentId: string;
  name: string;
  legacyId?: string;
  specialModule?: string;
  subcategories?: string[];
}

/**
 * Normalize Unicode search text while preserving Indic combining marks (\p{M})
 * such as Telugu and Hindi vowel signs (matras), virama, and anusvara.
 */
export function normalizeUnicodeSearchText(text: string): string {
  return String(text || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAllCategoryToken(raw?: string | null): boolean {
  const token = String(raw || '').trim().toLowerCase();
  return token === '' || token === 'all' || token === 'all-departments';
}

const CANONICAL_EQUIVALENCE_GROUPS: string[][] = [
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
  ['pharmacy', 'health-wellness', 'mc-29-pharmacy-medicines', 'mc-30-vitamins-nutrition', 'mc-31-ayurveda-herbal', 'mc-32-health-devices'],
  ['baby-care', 'mc-33-baby-diapers-wipes', 'mc-34-baby-food-bath'],
  ['pet-care', 'pet-supplies', 'mc-35-dog-food-treats', 'mc-36-cat-food-pet-care'],
  ['home-care', 'household', 'mc-37-laundry-detergents', 'mc-38-dishwash-kitchen-clean', 'mc-39-floor-toilet-cleaners', 'mc-40-air-fresheners-repellents'],
  ['kitchen-dining', 'kitchen-home', 'mc-41-kitchen-storage-containers', 'mc-42-cookware-utensils'],
  ['home-living', 'mc-43-home-furnishing', 'mc-44-electricals-hardware', 'mc-72-automotive-bike-care', 'mc-73-travel-emergency'],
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

const CATEGORY_TO_GROUP = new Map<string, Set<string>>();
for (const group of CANONICAL_EQUIVALENCE_GROUPS) {
  const combined = new Set<string>(group);
  for (const id of group) {
    const existing = CATEGORY_TO_GROUP.get(id);
    if (existing) {
      existing.forEach((v) => combined.add(v));
    }
  }
  for (const id of combined) {
    CATEGORY_TO_GROUP.set(id, combined);
  }
}

interface TaxonomyData {
  departmentCategoryIds: Map<string, Set<string>>;
  departmentAliases: Map<string, string>;
  categoryNameToIds: Map<string, Set<string>>;
}

function loadTaxonomyData(): TaxonomyData {
  const departmentCategoryIds = new Map<string, Set<string>>();
  const departmentAliases = new Map<string, string>();
  const categoryNameToIds = new Map<string, Set<string>>();

  const addNameMapping = (label: string | undefined, catId: string) => {
    const key = String(label || '').trim().toLowerCase();
    if (!key) return;
    if (!categoryNameToIds.has(key)) categoryNameToIds.set(key, new Set<string>());
    categoryNameToIds.get(key)!.add(catId);
  };

  const candidates = [
    path.resolve(__dirname, '../../prisma/data/masterCatalog80.json'),
    path.resolve(process.cwd(), 'prisma/data/masterCatalog80.json'),
    path.resolve(__dirname, '../../../src/data/masterCatalog80.json'),
    path.resolve(process.cwd(), '../src/data/masterCatalog80.json'),
    path.resolve(process.cwd(), 'src/data/masterCatalog80.json'),
  ];
  const jsonPath = candidates.find((p) => fs.existsSync(p));
  if (jsonPath) {
    try {
      const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      const depts: MasterDepartmentJson[] = Array.isArray(raw?.departments) ? raw.departments : [];
      const cats: MasterCategoryJson[] = Array.isArray(raw?.categories) ? raw.categories : [];

      for (const d of depts) {
        if (!d?.id) continue;
        const deptId = d.id.toLowerCase();
        departmentCategoryIds.set(deptId, new Set<string>([deptId]));
        departmentAliases.set(deptId, deptId);
        if (d.shortName) {
          departmentAliases.set(d.shortName.trim().toLowerCase(), deptId);
        }
        if (d.name) {
          departmentAliases.set(d.name.trim().toLowerCase(), deptId);
        }
      }

      // Friendly short aliases for departments
      departmentAliases.set('grocery', 'grocery-kitchen');
      departmentAliases.set('groceries', 'grocery-kitchen');
      departmentAliases.set('beauty', 'beauty-personal-care');
      departmentAliases.set('health', 'health-baby-pet');
      departmentAliases.set('home', 'household-cleaning');
      departmentAliases.set('electronics', 'electronics-appliances');
      departmentAliases.set('fashion', 'fashion-lifestyle');
      departmentAliases.set('toys', 'stationery-toys');
      departmentAliases.set('gifting', 'festivals-gifting');
      departmentAliases.set('festivals', 'festivals-gifting');
      departmentAliases.set('cafe', 'cafe-special-services');
      departmentAliases.set('café', 'cafe-special-services');

      for (const c of cats) {
        if (!c?.id || !c?.departmentId) continue;
        const deptId = c.departmentId.toLowerCase();
        if (!departmentCategoryIds.has(deptId)) {
          departmentCategoryIds.set(deptId, new Set<string>([deptId]));
        }
        const bucket = departmentCategoryIds.get(deptId)!;
        bucket.add(c.id);
        addNameMapping(c.name, c.id);
        addNameMapping(c.id, c.id);
        if (c.legacyId) {
          bucket.add(c.legacyId);
          addNameMapping(c.name, c.legacyId);
          const group = CATEGORY_TO_GROUP.get(c.legacyId);
          group?.forEach((g) => bucket.add(g));
        }
        if (c.specialModule) {
          bucket.add(c.specialModule);
          const group = CATEGORY_TO_GROUP.get(c.specialModule);
          group?.forEach((g) => bucket.add(g));
        }
        const ownGroup = CATEGORY_TO_GROUP.get(c.id);
        ownGroup?.forEach((g) => bucket.add(g));
      }
    } catch {
      // Fallback gracefully to static groups if JSON unreadable
    }
  }

  return { departmentCategoryIds, departmentAliases, categoryNameToIds };
}

const TAXONOMY = loadTaxonomyData();

export interface ResolvedCategoryFilter {
  isAll: boolean;
  requested: string;
  categoryIds: string[];
  matchedDepartmentId?: string;
}

export function resolveBackendCategoryIds(rawCategoryOrDept?: string | null): ResolvedCategoryFilter {
  const cleaned = String(rawCategoryOrDept || '').trim().toLowerCase();
  if (isAllCategoryToken(cleaned)) {
    return { isAll: true, requested: cleaned || 'all', categoryIds: [] };
  }

  // 1. Check explicit department ID or shortName alias (e.g. 'grocery', 'grocery-kitchen', 'electronics')
  const deptId = TAXONOMY.departmentAliases.get(cleaned);
  if (deptId) {
    const deptIds = TAXONOMY.departmentCategoryIds.get(deptId);
    if (deptIds && deptIds.size > 0) {
      return {
        isAll: false,
        requested: cleaned,
        matchedDepartmentId: deptId,
        categoryIds: Array.from(deptIds),
      };
    }
  }

  // 2. Check exact or canonical equivalence group
  const group = CATEGORY_TO_GROUP.get(cleaned);
  if (group && group.size > 0) {
    return {
      isAll: false,
      requested: cleaned,
      categoryIds: Array.from(group),
    };
  }

  // 3. Check display category name match
  const byName = TAXONOMY.categoryNameToIds.get(cleaned);
  if (byName && byName.size > 0) {
    const expanded = new Set<string>(byName);
    for (const id of byName) {
      CATEGORY_TO_GROUP.get(id)?.forEach((g) => expanded.add(g));
    }
    return {
      isAll: false,
      requested: cleaned,
      categoryIds: Array.from(expanded),
    };
  }

  // 4. Unknown category slug/id -> return strict [cleaned] so Prisma returns 0 matches (never unfiltered all)
  return {
    isAll: false,
    requested: cleaned,
    categoryIds: [cleaned],
  };
}
