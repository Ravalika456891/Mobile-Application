'use strict';

/**
 * Generates self-contained QuickMart/backend-api/prisma/data/catalogSnapshot.json
 * from the frontend's authoritative TypeScript + JSON catalog modules.
 *
 * Zero new dependencies: uses backend-api's existing ts-node + TypeScript compiler.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'src', 'data');
const OUT_DIR = path.join(ROOT, 'backend-api', 'prisma', 'data');
const OUT_FILE = path.join(OUT_DIR, 'catalogSnapshot.json');

// Register ts-node from backend-api so we can load src/data/products.ts directly
const tsNode = require(path.join(ROOT, 'backend-api', 'node_modules', 'ts-node'));
tsNode.register({
  transpileOnly: true,
  skipProject: true,
  compiler: path.join(ROOT, 'backend-api', 'node_modules', 'typescript'),
  compilerOptions: {
    module: 'commonjs',
    target: 'es2020',
    esModuleInterop: true,
    resolveJsonModule: true,
    skipLibCheck: true,
  },
});

const { PRODUCTS, ALL_28_CATEGORIES, CATALOG_DEDUP_STATS } = require(path.join(DATA_DIR, 'products.ts'));

const readJsonSafe = (fileName, fallback) => {
  const full = path.join(DATA_DIR, fileName);
  if (!fs.existsSync(full)) return fallback;
  return JSON.parse(fs.readFileSync(full, 'utf8'));
};

const master80 = readJsonSafe('masterCatalog80.json', { categories: [], products: [] });
const serviceability = readJsonSafe('serviceabilityConfig.json', { serviceableZones: [] });
const testCoupons = readJsonSafe('testCoupons.json', { coupons: [] });

// Merge categories from ALL_28_CATEGORIES + masterCatalog80.json (deduplicated by id)
const catMap = new Map();
for (const c of ALL_28_CATEGORIES || []) {
  if (!c || !c.id) continue;
  catMap.set(String(c.id), {
    id: String(c.id),
    name: String(c.name || c.id),
    image: c.image || null,
    subcategories: Array.isArray(c.subcategories)
      ? c.subcategories.map((s) => (typeof s === 'string' ? s : String(s?.name || s?.id || ''))).filter(Boolean)
      : [],
  });
}
for (const c of master80.categories || []) {
  if (!c || !c.id) continue;
  const id = String(c.id);
  const existing = catMap.get(id);
  const subs = Array.isArray(c.subcategories)
    ? c.subcategories.map((s) => (typeof s === 'string' ? s : String(s?.name || s?.id || ''))).filter(Boolean)
    : [];
  if (!existing) {
    catMap.set(id, {
      id,
      name: String(c.name || id),
      image: c.image || null,
      subcategories: subs,
    });
  } else {
    existing.subcategories = Array.from(new Set([...existing.subcategories, ...subs]));
    if (!existing.image && c.image) existing.image = c.image;
  }
}

// Normalize all deduplicated PRODUCTS from src/data/products.ts
const products = (PRODUCTS || []).map((p) => {
  const catId = String(p.masterCategoryId || p.categoryId || p.category || 'fruits-vegetables');
  if (!catMap.has(catId)) {
    catMap.set(catId, { id: catId, name: catId, image: null, subcategories: [] });
  }
  return {
    id: String(p.id),
    sku: p.sku || null,
    categoryId: catId,
    subcategory: p.subcategory || null,
    name: String(p.name),
    brand: p.brand || null,
    description: p.description || null,
    image: p.image || null,
    weightOrSize: p.weightOrSize || p.unit || '1 pack',
    price: Number(p.price || 0),
    originalPrice: Number(p.originalPrice || p.price || 0),
    stockCount: Math.max(0, Number(p.stockCount ?? 25)),
    inStock: p.inStock !== false,
    isVeg: typeof p.isVeg === 'boolean' ? p.isVeg : null,
    requiresPrescription: Boolean(p.requiresPrescription),
    collections: Array.isArray(p.collections) ? p.collections : [],
    variants: Array.isArray(p.variants) && p.variants.length > 0
      ? p.variants.map((v, idx) => ({
          id: String(v.id || `${p.id}-v${idx}`),
          sku: v.sku || null,
          size: String(v.size || v.name || p.weightOrSize || '1 pack'),
          price: Number(v.price ?? p.price ?? 0),
          originalPrice: Number(v.originalPrice ?? p.originalPrice ?? v.price ?? p.price ?? 0),
          stockCount: Math.max(0, Number(v.stockCount ?? p.stockCount ?? 25)),
        }))
      : [],
  };
});

// Ensure baseline sample ID '101' exists for QuickMart diagnostics
if (!products.some((p) => p.id === '101')) {
  products.push({
    id: '101',
    sku: 'QM-FRUI-101',
    categoryId: 'fruits-vegetables',
    subcategory: 'Fruits',
    name: 'Fresh Red Apple (Shimla)',
    brand: 'FarmFresh',
    description: 'Crisp handpicked Shimla apples.',
    image: null,
    weightOrSize: '500 g',
    price: 89,
    originalPrice: 110,
    stockCount: 40,
    inStock: true,
    isVeg: true,
    requiresPrescription: false,
    collections: ['fruits-vegetables'],
    variants: [],
  });
}

fs.mkdirSync(OUT_DIR, { recursive: true });

const snapshot = {
  generatedAt: new Date().toISOString(),
  sourceStats: CATALOG_DEDUP_STATS,
  categories: Array.from(catMap.values()),
  products,
  serviceableZones: serviceability.serviceableZones || [],
  coupons: testCoupons.coupons || [],
};

fs.writeFileSync(OUT_FILE, JSON.stringify(snapshot, null, 2), 'utf8');
console.log(
  `EXPORTED catalogSnapshot.json -> categories=${snapshot.categories.length}, products=${snapshot.products.length}, zones=${snapshot.serviceableZones.length}, coupons=${snapshot.coupons.length}`
);
