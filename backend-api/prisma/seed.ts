import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { parseWeightToBaseUnits, toPaise } from '../src/common/money.util';

const prisma = new PrismaClient();

// Resolves cleanly whether executed via ts-node (prisma/seed.ts) or compiled JS (dist/prisma/seed.js)
const SNAPSHOT_CANDIDATES = [
  path.resolve(__dirname, 'data/catalogSnapshot.json'),
  path.resolve(__dirname, '../../prisma/data/catalogSnapshot.json'),
];
const SNAPSHOT_FILE =
  SNAPSHOT_CANDIDATES.find((candidate) => fs.existsSync(candidate)) || SNAPSHOT_CANDIDATES[0];

// Batch sizes tuned for high-latency cross-region PostgreSQL (Central India <-> Canada Central)
const PRODUCT_BATCH_SIZE = 100;
const VARIANT_BATCH_SIZE = 100;
const INVENTORY_BATCH_SIZE = 500;
const MAX_RETRIES = 3;

// Optional flag: pass --refresh-metadata only if you explicitly want to update existing product/category metadata
// Default mode is strictly non-destructive & resumable (skipDuplicates: true) so partial imports complete fast
// without overwriting live stock, prices, orders, or customer records.
const REFRESH_METADATA = process.argv.includes('--refresh-metadata');

// Diagnostic baseline record '101' and approved Phase A/B duplicates are stored
// with isActive: false so fresh/empty DB seeds never reactivate them.
const DIAGNOSTIC_PRODUCT_IDS = new Set<string>([
  '101',
  'fv-1',
  'kd-1',
  'sn-inst-maggi-noodles',
  'fruit-108',
  'pc-sf-03',
  'pc-sf-01',
  'sn-cake-britannia-rusk',
]);

interface CatalogSnapshot {
  generatedAt?: string;
  categories: Array<{
    id: string;
    name: string;
    image?: string | null;
    subcategories?: string[];
  }>;
  products: Array<{
    id: string;
    sku?: string | null;
    categoryId: string;
    subcategory?: string | null;
    name: string;
    brand?: string | null;
    description?: string | null;
    image?: string | null;
    weightOrSize?: string;
    price: number;
    originalPrice?: number;
    stockCount?: number;
    inStock?: boolean;
    isVeg?: boolean | null;
    requiresPrescription?: boolean;
    collections?: string[];
    variants?: Array<{
      id?: string;
      sku?: string | null;
      size?: string;
      price?: number;
      originalPrice?: number;
      stockCount?: number;
    }>;
  }>;
  serviceableZones?: any[];
  coupons?: any[];
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

function formatElapsed(startMs: number): string {
  return `${((Date.now() - startMs) / 1000).toFixed(1)}s`;
}

function isTransientError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '');
  return (
    ['P1001', 'P1002', 'P1008', 'P1017', 'P2024', 'P2034'].includes(code) ||
    /ECONNRESET|ETIMEDOUT|EPIPE|Connection terminated|socket hang up|Server has closed the connection/i.test(
      msg
    )
  );
}

async function withRetry<T>(label: string, fn: () => Promise<T>): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err: any) {
      attempt++;
      if (!isTransientError(err) || attempt > MAX_RETRIES) {
        console.error(`[Seed][ERROR] ${label} failed after ${attempt} attempt(s):`, {
          code: err?.code || 'UNKNOWN',
          message: String(err?.message || err).slice(0, 300),
        });
        throw err;
      }
      const delayMs = 750 * attempt;
      console.warn(
        `[Seed][RETRY] ${label} hit transient error (${err?.code || 'network'}), retrying ${attempt}/${MAX_RETRIES} in ${delayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function main() {
  const startedAt = Date.now();
  if (!fs.existsSync(SNAPSHOT_FILE)) {
    throw new Error(
      `[Seed] FATAL: Missing canonical catalog snapshot. Checked: ${SNAPSHOT_CANDIDATES.join(', ')}`
    );
  }

  const snapshot = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8')) as CatalogSnapshot;
  if (!Array.isArray(snapshot.products) || snapshot.products.length === 0) {
    throw new Error('[Seed] FATAL: catalogSnapshot.json contains 0 products.');
  }

  const storefrontCount = snapshot.products.filter(
    (p) => !DIAGNOSTIC_PRODUCT_IDS.has(String(p.id))
  ).length;
  console.log(
    `[Seed] Loaded ${SNAPSHOT_FILE} | categories=${snapshot.categories.length} storefrontProducts=${storefrontCount} totalProducts=${snapshot.products.length} zones=${snapshot.serviceableZones?.length || 0} coupons=${snapshot.coupons?.length || 0} mode=${REFRESH_METADATA ? 'resumable+refresh-metadata' : 'resumable-skipDuplicates'}`
  );

  // 1. RBAC Roles & Permissions (batched skipDuplicates — zero overwrites of UserRole / RolePermission)
  const roleDefs = [
    { code: 'customer', displayName: 'Customer' },
    { code: 'super_admin', displayName: 'Super Administrator' },
    { code: 'store_manager', displayName: 'Store Manager' },
    { code: 'inventory_manager', displayName: 'Inventory Manager' },
    { code: 'order_manager', displayName: 'Order & Refund Manager' },
    { code: 'delivery_manager', displayName: 'Delivery Operations Manager' },
    { code: 'customer_support', displayName: 'Customer Support Agent' },
    { code: 'pharmacist', displayName: 'Licensed Pharmacist' },
    { code: 'delivery_partner', displayName: 'Delivery Partner' },
  ];
  await withRetry('roles.createMany', () =>
    prisma.role.createMany({ data: roleDefs, skipDuplicates: true })
  );

  const permDefs = [
    { code: 'catalog:write', resource: 'catalog', action: 'write' },
    { code: 'inventory:adjust', resource: 'inventory', action: 'adjust' },
    { code: 'orders:manage', resource: 'orders', action: 'manage' },
    { code: 'orders:refund', resource: 'orders', action: 'refund' },
    { code: 'rx:review', resource: 'pharmacy', action: 'review' },
    { code: 'audit:read', resource: 'audit', action: 'read' },
  ];
  await withRetry('permissions.createMany', () =>
    prisma.permission.createMany({ data: permDefs, skipDuplicates: true })
  );
  console.log(`[Seed] Step 1/6 Roles & Permissions ready | elapsed=${formatElapsed(startedAt)}`);

  // 2. Warehouses (few rows, batched skipDuplicates)
  const zonesByCity = new Map<
    string,
    { city: string; state: string; pins: string[]; fee: number; thresh: number }
  >();
  for (const z of snapshot.serviceableZones || []) {
    const cityKey = String(z.city || 'Bengaluru');
    const existing = zonesByCity.get(cityKey) || {
      city: cityKey,
      state: String(z.state || 'Karnataka'),
      pins: [],
      fee: toPaise(z.deliveryFee ?? 25),
      thresh: toPaise(z.freeDeliveryThreshold ?? 299),
    };
    if (z.postalCode) existing.pins.push(String(z.postalCode));
    zonesByCity.set(cityKey, existing);
  }

  const warehouseRows: Array<{
    code: string;
    name: string;
    city: string;
    state: string;
    serviceablePincodes: string[];
    deliveryFeePaise: number;
    freeThresholdPaise: number;
  }> = [];

  if (zonesByCity.size === 0) {
    warehouseRows.push({
      code: 'WH-BLR-01',
      name: 'QuickMart Central Bengaluru Hub',
      city: 'Bengaluru',
      state: 'Karnataka',
      serviceablePincodes: ['560001', '560034', '560064', '560068', '560100'],
      deliveryFeePaise: 2500,
      freeThresholdPaise: 29900,
    });
  } else {
    let idx = 1;
    for (const [city, info] of zonesByCity.entries()) {
      const code = idx === 1 ? 'WH-BLR-01' : `WH-${city.slice(0, 3).toUpperCase()}-0${idx}`;
      warehouseRows.push({
        code,
        name: `QuickMart ${city} Fulfillment Hub`,
        city: info.city,
        state: info.state,
        serviceablePincodes: info.pins,
        deliveryFeePaise: info.fee,
        freeThresholdPaise: info.thresh,
      });
      idx++;
    }
  }
  await withRetry('warehouses.createMany', () =>
    prisma.warehouse.createMany({ data: warehouseRows, skipDuplicates: true })
  );
  const activeWarehouses = await withRetry('warehouses.findMany', () =>
    prisma.warehouse.findMany({ where: { isActive: true }, select: { id: true, code: true } })
  );
  console.log(
    `[Seed] Step 2/6 Warehouses ready (${activeWarehouses.length} active) | elapsed=${formatElapsed(startedAt)}`
  );

  // 3. Coupons (batched skipDuplicates — preserves usedCount & existing coupons)
  const couponRows = (snapshot.coupons || []).map((c) => ({
    code: String(c.code).toUpperCase(),
    discountType: String(c.discountType || 'fixed'),
    discountValue: Number(c.discountValue || 0),
    minOrderPaise: toPaise(c.minOrderValue || 0),
    maxDiscPaise: toPaise(c.maxDiscount || 0),
    usageLimit: Number(c.usageLimit || 100),
    usedCount: Number(c.usedCount || 0),
    expiresAt: new Date(c.expiryDate || '2027-12-31T23:59:59.000Z'),
    isActive: Boolean(c.isActive),
    isTestCoupon: Boolean(c.isTestCoupon),
    description: c.description || null,
  }));
  if (couponRows.length > 0) {
    await withRetry('coupons.createMany', () =>
      prisma.coupon.createMany({ data: couponRows, skipDuplicates: true })
    );
  }
  console.log(
    `[Seed] Step 3/6 Coupons ready (${couponRows.length}) | elapsed=${formatElapsed(startedAt)}`
  );

  // 4. Categories & Subcategories (include any category referenced by products)
  const categoryMap = new Map<
    string,
    { id: string; name: string; image: string | null; displayOrder: number; isActive: boolean }
  >();
  snapshot.categories.forEach((c, i) => {
    categoryMap.set(c.id, {
      id: c.id,
      name: c.name,
      image: c.image || null,
      displayOrder: i,
      isActive: true,
    });
  });
  for (const prod of snapshot.products) {
    const catId = String(prod.categoryId || 'fruits-vegetables');
    if (!categoryMap.has(catId)) {
      categoryMap.set(catId, {
        id: catId,
        name: catId,
        image: null,
        displayOrder: 99,
        isActive: true,
      });
    }
  }
  const categoryRows = Array.from(categoryMap.values());
  const subcatRows: Array<{ id: string; categoryId: string; name: string }> = [];
  const seenSubKeys = new Set<string>();
  for (const c of snapshot.categories) {
    for (const rawSub of c.subcategories || []) {
      const name = String(rawSub || '').trim();
      if (!name) continue;
      const key = `${c.id}::${name.toLowerCase()}`;
      if (seenSubKeys.has(key)) continue;
      seenSubKeys.add(key);
      subcatRows.push({
        id: `${c.id}__${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        categoryId: c.id,
        name,
      });
    }
  }

  for (const batch of chunk(categoryRows, PRODUCT_BATCH_SIZE)) {
    await withRetry('categories.createMany', () =>
      prisma.category.createMany({ data: batch, skipDuplicates: true })
    );
  }
  for (const batch of chunk(subcatRows, 200)) {
    await withRetry('subcategories.createMany', () =>
      prisma.subcategory.createMany({ data: batch, skipDuplicates: true })
    );
  }
  console.log(
    `[Seed] Step 4/6 Categories (${categoryRows.length}) & Subcategories (${subcatRows.length}) ready | elapsed=${formatElapsed(startedAt)}`
  );

  // 5. Products (batched skipDuplicates — preserves already-imported 140+ products)
  const productRows = snapshot.products.map((prod) => {
    const prodId = String(prod.id);
    const isDiagnostic = DIAGNOSTIC_PRODUCT_IDS.has(prodId);
    return {
      id: prodId,
      categoryId: String(prod.categoryId || 'fruits-vegetables'),
      name: prod.name,
      brand: prod.brand || null,
      description: prod.description || null,
      image: prod.image || null,
      requiresPrescription: Boolean(prod.requiresPrescription),
      isVeg: typeof prod.isVeg === 'boolean' ? prod.isVeg : null,
      collectionSlugs: Array.isArray(prod.collections) ? prod.collections : [],
      isActive: !isDiagnostic,
    };
  });

  const existingProdRows = await withRetry('products.findExisting', () =>
    prisma.product.findMany({ select: { id: true } })
  );
  const existingProdIds = new Set(existingProdRows.map((p) => p.id));
  const newProductRows = productRows.filter((p) => !existingProdIds.has(p.id));
  console.log(
    `[Seed] Step 5/6 Products: existing=${existingProdIds.size}, missing=${newProductRows.length}, totalTarget=${productRows.length}`
  );

  const prodBatches = chunk(newProductRows, PRODUCT_BATCH_SIZE);
  let insertedProducts = 0;
  for (let i = 0; i < prodBatches.length; i++) {
    const batch = prodBatches[i];
    const res = await withRetry(`products.batch[${i + 1}/${prodBatches.length}]`, () =>
      prisma.product.createMany({ data: batch, skipDuplicates: true })
    );
    insertedProducts += res.count;
    const remaining = newProductRows.length - Math.min(newProductRows.length, (i + 1) * PRODUCT_BATCH_SIZE);
    console.log(
      `[Seed]   Product batch ${i + 1}/${prodBatches.length}: +${res.count} inserted | remaining=${remaining} | elapsed=${formatElapsed(startedAt)}`
    );
  }

  // Ensure diagnostic item '101' stays inactive even if previously imported as active
  if (existingProdIds.has('101')) {
    await withRetry('product.101.deactivate', () =>
      prisma.product.updateMany({ where: { id: '101', isActive: true }, data: { isActive: false } })
    );
  }

  // 6. Product Variants & Inventory (complete ANY partially imported variants/inventory without overwriting stock)
  const variantRows: Array<{
    productId: string;
    sku: string;
    weightLabel: string;
    baseUnitQty: number | null;
    baseUnitType: string | null;
    pricePaise: number;
    mrpPaise: number;
    isActive: boolean;
  }> = [];
  const skuToQty = new Map<string, number>();
  const seenSkus = new Set<string>();

  for (const prod of snapshot.products) {
    const prodId = String(prod.id);
    const isDiagnostic = DIAGNOSTIC_PRODUCT_IDS.has(prodId);
    const variants =
      Array.isArray(prod.variants) && prod.variants.length > 0
        ? prod.variants
        : [
            {
              id: `${prodId}-default`,
              sku: prod.sku || undefined,
              size: prod.weightOrSize || '1 pack',
              price: prod.price,
              originalPrice: prod.originalPrice ?? prod.price,
              stockCount: prod.stockCount ?? 25,
            },
          ];

    for (let vIdx = 0; vIdx < variants.length; vIdx++) {
      const v = variants[vIdx];
      const baseSku = String(
        v.sku ||
          (variants.length > 1
            ? `${prod.sku || prodId}-${v.id || vIdx}`
            : prod.sku || v.id || `${prodId}-var`)
      );
      let sku = baseSku;
      let sfx = 2;
      while (seenSkus.has(sku)) {
        sku = `${baseSku}-${sfx++}`;
      }
      seenSkus.add(sku);

      const parsedUnit = parseWeightToBaseUnits(v.size || prod.weightOrSize);
      variantRows.push({
        productId: prodId,
        sku,
        weightLabel: String(v.size || prod.weightOrSize || '1 pack'),
        baseUnitQty: parsedUnit.qty,
        baseUnitType: parsedUnit.unit,
        pricePaise: toPaise(v.price ?? prod.price),
        mrpPaise: toPaise(v.originalPrice ?? prod.originalPrice ?? v.price ?? prod.price),
        isActive: !isDiagnostic,
      });
      skuToQty.set(sku, Math.max(0, Number(v.stockCount ?? prod.stockCount ?? 25)));
    }
  }

  const varBatches = chunk(variantRows, VARIANT_BATCH_SIZE);
  let insertedVariants = 0;
  for (let i = 0; i < varBatches.length; i++) {
    const batch = varBatches[i];
    const res = await withRetry(`variants.batch[${i + 1}/${varBatches.length}]`, () =>
      prisma.productVariant.createMany({ data: batch, skipDuplicates: true })
    );
    insertedVariants += res.count;
    const remaining = variantRows.length - Math.min(variantRows.length, (i + 1) * VARIANT_BATCH_SIZE);
    console.log(
      `[Seed]   Variant batch ${i + 1}/${varBatches.length}: +${res.count} inserted | remaining=${remaining} | elapsed=${formatElapsed(startedAt)}`
    );
  }

  // Fetch all variant IDs for SKUs in snapshot so we can insert missing Inventory rows cleanly
  const allDbVariants = await withRetry('variants.findAll', () =>
    prisma.productVariant.findMany({
      where: { sku: { in: Array.from(skuToQty.keys()) } },
      select: { id: true, sku: true },
    })
  );

  // Build Inventory rows (strictly skipDuplicates: true -> NEVER overwrites existing stockAvailable/stockReserved)
  const inventoryRows: Array<{
    warehouseId: string;
    variantId: string;
    stockAvailable: number;
    stockReserved: number;
    lowStockThreshold: number;
  }> = [];
  for (const v of allDbVariants) {
    const qty = skuToQty.get(v.sku) ?? 25;
    for (const wh of activeWarehouses) {
      inventoryRows.push({
        warehouseId: wh.id,
        variantId: v.id,
        stockAvailable: qty,
        stockReserved: 0,
        lowStockThreshold: 5,
      });
    }
  }

  const invBatches = chunk(inventoryRows, INVENTORY_BATCH_SIZE);
  let insertedInventory = 0;
  for (let i = 0; i < invBatches.length; i++) {
    const batch = invBatches[i];
    const res = await withRetry(`inventory.batch[${i + 1}/${invBatches.length}]`, () =>
      prisma.inventory.createMany({ data: batch, skipDuplicates: true })
    );
    insertedInventory += res.count;
    const remaining = inventoryRows.length - Math.min(inventoryRows.length, (i + 1) * INVENTORY_BATCH_SIZE);
    console.log(
      `[Seed]   Inventory batch ${i + 1}/${invBatches.length}: +${res.count} inserted | remaining=${remaining} | elapsed=${formatElapsed(startedAt)}`
    );
  }

  // Final authoritative DB count verification
  const [finalCats, finalActiveProds, finalInactiveProds, finalVariants, finalInv] =
    await Promise.all([
      prisma.category.count(),
      prisma.product.count({ where: { isActive: true } }),
      prisma.product.count({ where: { isActive: false } }),
      prisma.productVariant.count(),
      prisma.inventory.count(),
    ]);

  console.log(
    `[Seed] COMPLETED in ${formatElapsed(startedAt)} | inserted={products:${insertedProducts},variants:${insertedVariants},inventory:${insertedInventory}} | dbTotals={categories:${finalCats},activeProducts:${finalActiveProds},inactiveProducts:${finalInactiveProds},variants:${finalVariants},inventory:${finalInv}}`
  );
}

main()
  .catch((err) => {
    console.error('[Seed] FATAL:', err?.message || err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
