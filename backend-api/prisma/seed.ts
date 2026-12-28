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

// Diagnostic baseline record '101' is stored separately (isActive: false)
// so it never pollutes the 498 normal customer-facing storefront listings.
const DIAGNOSTIC_PRODUCT_IDS = new Set<string>(['101']);

async function main() {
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
    `[Seed] Loaded ${SNAPSHOT_FILE} (categories=${snapshot.categories.length}, storefrontProducts=${storefrontCount}, totalProducts=${snapshot.products.length}, zones=${snapshot.serviceableZones?.length || 0}, coupons=${snapshot.coupons?.length || 0})`
  );

  console.log('[Seed] Seeding QuickMart RBAC Roles & Permissions...');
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

  for (const r of roleDefs) {
    await prisma.role.upsert({
      where: { code: r.code },
      update: { displayName: r.displayName },
      create: r,
    });
  }

  const permDefs = [
    { code: 'catalog:write', resource: 'catalog', action: 'write' },
    { code: 'inventory:adjust', resource: 'inventory', action: 'adjust' },
    { code: 'orders:manage', resource: 'orders', action: 'manage' },
    { code: 'orders:refund', resource: 'orders', action: 'refund' },
    { code: 'rx:review', resource: 'pharmacy', action: 'review' },
    { code: 'audit:read', resource: 'audit', action: 'read' },
  ];
  for (const p of permDefs) {
    await prisma.permission.upsert({
      where: { code: p.code },
      update: { resource: p.resource, action: p.action },
      create: p,
    });
  }

  console.log('[Seed] Seeding Warehouses from catalogSnapshot.json...');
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

  let primaryWarehouse = await prisma.warehouse.findUnique({ where: { code: 'WH-BLR-01' } });
  if (zonesByCity.size === 0) {
    primaryWarehouse = await prisma.warehouse.upsert({
      where: { code: 'WH-BLR-01' },
      update: {},
      create: {
        code: 'WH-BLR-01',
        name: 'QuickMart Central Bengaluru Hub',
        city: 'Bengaluru',
        state: 'Karnataka',
        serviceablePincodes: ['560001', '560034', '560064', '560068', '560100'],
        deliveryFeePaise: 2500,
        freeThresholdPaise: 29900,
      },
    });
  } else {
    let idx = 1;
    for (const [city, info] of zonesByCity.entries()) {
      const code = idx === 1 ? 'WH-BLR-01' : `WH-${city.slice(0, 3).toUpperCase()}-0${idx}`;
      const wh = await prisma.warehouse.upsert({
        where: { code },
        update: {
          serviceablePincodes: info.pins,
          deliveryFeePaise: info.fee,
          freeThresholdPaise: info.thresh,
        },
        create: {
          code,
          name: `QuickMart ${city} Fulfillment Hub`,
          city: info.city,
          state: info.state,
          serviceablePincodes: info.pins,
          deliveryFeePaise: info.fee,
          freeThresholdPaise: info.thresh,
        },
      });
      if (!primaryWarehouse) primaryWarehouse = wh;
      idx++;
    }
  }

  console.log('[Seed] Seeding Coupons from catalogSnapshot.json...');
  for (const c of snapshot.coupons || []) {
    await prisma.coupon.upsert({
      where: { code: String(c.code).toUpperCase() },
      update: {
        isActive: Boolean(c.isActive),
        usageLimit: Number(c.usageLimit || 100),
      },
      create: {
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
      },
    });
  }

  console.log(`[Seed] Seeding ${snapshot.categories.length} Categories & Subcategories...`);
  for (let i = 0; i < snapshot.categories.length; i++) {
    const c = snapshot.categories[i];
    await prisma.category.upsert({
      where: { id: c.id },
      update: { name: c.name, image: c.image || null, displayOrder: i },
      create: {
        id: c.id,
        name: c.name,
        image: c.image || null,
        displayOrder: i,
        isActive: true,
      },
    });
    for (const subName of c.subcategories || []) {
      const cleanSub = String(subName || '').trim();
      if (!cleanSub) continue;
      await prisma.subcategory.upsert({
        where: { categoryId_name: { categoryId: c.id, name: cleanSub } },
        update: {},
        create: {
          id: `${c.id}__${cleanSub.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          categoryId: c.id,
          name: cleanSub,
        },
      });
    }
  }

  const activeWarehouses = await prisma.warehouse.findMany({ where: { isActive: true } });
  const targetWarehouses =
    activeWarehouses.length > 0 ? activeWarehouses : primaryWarehouse ? [primaryWarehouse] : [];

  console.log(`[Seed] Seeding ${snapshot.products.length} Products, Variants & Inventory...`);
  const seenSkus = new Set<string>();
  for (const prod of snapshot.products) {
    const prodId = String(prod.id);
    const isDiagnostic = DIAGNOSTIC_PRODUCT_IDS.has(prodId);
    const catId = String(prod.categoryId || 'fruits-vegetables');

    await prisma.category.upsert({
      where: { id: catId },
      update: {},
      create: { id: catId, name: catId, displayOrder: 99 },
    });

    await prisma.product.upsert({
      where: { id: prodId },
      update: {
        categoryId: catId,
        name: prod.name,
        brand: prod.brand || null,
        description: prod.description || null,
        image: prod.image || null,
        isVeg: typeof prod.isVeg === 'boolean' ? prod.isVeg : null,
        collectionSlugs: Array.isArray(prod.collections) ? prod.collections : [],
        isActive: !isDiagnostic,
      },
      create: {
        id: prodId,
        categoryId: catId,
        name: prod.name,
        brand: prod.brand || null,
        description: prod.description || null,
        image: prod.image || null,
        requiresPrescription: Boolean(prod.requiresPrescription),
        isVeg: typeof prod.isVeg === 'boolean' ? prod.isVeg : null,
        collectionSlugs: Array.isArray(prod.collections) ? prod.collections : [],
        isActive: !isDiagnostic,
      },
    });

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
      const variantRow = await prisma.productVariant.upsert({
        where: { sku },
        update: {
          pricePaise: toPaise(v.price ?? prod.price),
          mrpPaise: toPaise(v.originalPrice ?? prod.originalPrice ?? v.price ?? prod.price),
        },
        create: {
          productId: prodId,
          sku,
          weightLabel: String(v.size || prod.weightOrSize || '1 pack'),
          baseUnitQty: parsedUnit.qty,
          baseUnitType: parsedUnit.unit,
          pricePaise: toPaise(v.price ?? prod.price),
          mrpPaise: toPaise(v.originalPrice ?? prod.originalPrice ?? v.price ?? prod.price),
          isActive: !isDiagnostic,
        },
      });

      const qty = Math.max(0, Number(v.stockCount ?? prod.stockCount ?? 25));
      for (const wh of targetWarehouses) {
        // update: {} strictly preserves live stockAvailable & stockReserved on repeated runs
        await prisma.inventory.upsert({
          where: {
            warehouseId_variantId: {
              warehouseId: wh.id,
              variantId: variantRow.id,
            },
          },
          update: {},
          create: {
            warehouseId: wh.id,
            variantId: variantRow.id,
            stockAvailable: qty,
            stockReserved: 0,
            lowStockThreshold: 5,
          },
        });
      }
    }
  }

  console.log(
    `[Seed] Completed! Upserted ${snapshot.categories.length} categories, ${storefrontCount} active storefront products (${snapshot.products.length} total incl. inactive diagnostic IDs), and ${roleDefs.length} roles.`
  );
}

main()
  .catch((err) => {
    console.error('[Seed] Error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
