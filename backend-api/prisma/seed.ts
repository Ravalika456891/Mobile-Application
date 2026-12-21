import { PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { parseWeightToBaseUnits, toPaise } from '../src/common/money.util';

const prisma = new PrismaClient();

const DATA_DIR = path.resolve(__dirname, '../../src/data');

const readJsonSafe = <T>(fileName: string, fallback: T): T => {
  const full = path.join(DATA_DIR, fileName);
  if (!fs.existsSync(full)) return fallback;
  return JSON.parse(fs.readFileSync(full, 'utf8')) as T;
};

async function main() {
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

  console.log('[Seed] Seeding Warehouses from serviceabilityConfig.json...');
  const servCfg = readJsonSafe<{ serviceableZones: any[] }>('serviceabilityConfig.json', {
    serviceableZones: [],
  });
  const zonesByCity = new Map<string, { city: string; state: string; pins: string[]; fee: number; thresh: number }>();
  for (const z of servCfg.serviceableZones || []) {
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

  console.log('[Seed] Seeding Coupons from testCoupons.json...');
  const couponsJson = readJsonSafe<{ coupons: any[] }>('testCoupons.json', { coupons: [] });
  for (const c of couponsJson.coupons || []) {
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

  console.log('[Seed] Seeding Categories, Products, Variants & Inventory...');
  const master80 = readJsonSafe<{ categories: any[]; products: any[] }>('masterCatalog80.json', {
    categories: [],
    products: [],
  });
  for (let i = 0; i < (master80.categories || []).length; i++) {
    const c = master80.categories[i];
    await prisma.category.upsert({
      where: { id: c.id },
      update: { name: c.name, image: c.image, displayOrder: i },
      create: {
        id: c.id,
        name: c.name,
        image: c.image || null,
        displayOrder: i,
        isActive: true,
      },
    });
    for (const subName of c.subcategories || []) {
      await prisma.subcategory.upsert({
        where: { categoryId_name: { categoryId: c.id, name: subName } },
        update: {},
        create: {
          id: `${c.id}__${String(subName).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          categoryId: c.id,
          name: subName,
        },
      });
    }
  }

  const dryFruits = readJsonSafe<{ categoryId: string; categoryName: string; subcategories: string[]; products: any[] }>(
    'dryFruitsCatalog.json',
    { categoryId: 'dry-fruits-nuts-seeds', categoryName: 'Dry Fruits, Nuts & Seeds', subcategories: [], products: [] }
  );
  await prisma.category.upsert({
    where: { id: dryFruits.categoryId },
    update: { name: dryFruits.categoryName },
    create: { id: dryFruits.categoryId, name: dryFruits.categoryName, displayOrder: 90 },
  });

  const personalCare = readJsonSafe<{ categoryId: string; categoryName: string; subcategories: string[]; products: any[] }>(
    'personalCareCatalog.json',
    { categoryId: 'personal-care', categoryName: 'Personal Care & Hygiene', subcategories: [], products: [] }
  );
  await prisma.category.upsert({
    where: { id: personalCare.categoryId },
    update: { name: personalCare.categoryName },
    create: { id: personalCare.categoryId, name: personalCare.categoryName, displayOrder: 91 },
  });
  for (const rawSub of personalCare.subcategories || []) {
    const subName = typeof rawSub === 'string' ? rawSub : String((rawSub as any)?.name || (rawSub as any)?.id || '');
    if (!subName) continue;
    await prisma.subcategory.upsert({
      where: { categoryId_name: { categoryId: personalCare.categoryId, name: subName } },
      update: {},
      create: {
        id: `${personalCare.categoryId}__${String((rawSub as any)?.id || subName).toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        categoryId: personalCare.categoryId,
        name: subName,
      },
    });
  }

  const multiPlatform = readJsonSafe<{ products: any[] }>(
    'multiPlatformCatalog.json',
    { products: [] }
  );
  const fruitsJson = readJsonSafe<any[]>('quickmart_fruits.json', []);

  const combinedProducts: any[] = [
    ...(master80.products || []),
    ...(dryFruits.products || []).map((p) => ({ ...p, categoryId: dryFruits.categoryId })),
    ...(personalCare.products || []).map((p) => ({
      ...p,
      categoryId: String(p.masterCategoryId || p.categoryId || personalCare.categoryId),
    })),
    ...(multiPlatform.products || []).map((p) => ({
      ...p,
      categoryId: String(p.masterCategoryId || p.categoryId || p.category || 'superstore'),
    })),
    ...(Array.isArray(fruitsJson) ? fruitsJson : []).map((p) => ({
      ...p,
      id: `fruit-${p.id}`,
      categoryId: 'fruits-vegetables',
      weightOrSize: p.weightOrSize || p.unit || '500 g',
      stockCount: p.stockCount ?? 30,
      inStock: p.inStock ?? true,
    })),
  ];

  // Baseline verified sample item ID '101' used by QuickMart diagnostics
  combinedProducts.push({
    id: '101',
    categoryId: master80.categories?.[1]?.id || dryFruits.categoryId,
    name: 'Fresh Red Apple (Shimla)',
    brand: 'FarmFresh',
    weightOrSize: '500 g',
    price: 89,
    originalPrice: 110,
    stockCount: 40,
    inStock: true,
    description: 'Crisp handpicked Shimla apples.',
  });

  const activeWarehouses = await prisma.warehouse.findMany({ where: { isActive: true } });
  const targetWarehouses = activeWarehouses.length > 0 ? activeWarehouses : primaryWarehouse ? [primaryWarehouse] : [];

  for (const prod of combinedProducts) {
    const catId = String(prod.masterCategoryId || prod.categoryId || prod.category || dryFruits.categoryId);
    const existingCat = await prisma.category.findUnique({ where: { id: catId } });
    if (!existingCat) {
      await prisma.category.upsert({
        where: { id: catId },
        update: {},
        create: { id: catId, name: catId, displayOrder: 99 },
      });
    }

    await prisma.product.upsert({
      where: { id: String(prod.id) },
      update: {
        name: prod.name,
        brand: prod.brand || null,
        description: prod.description || null,
        image: prod.image || null,
      },
      create: {
        id: String(prod.id),
        categoryId: catId,
        name: prod.name,
        brand: prod.brand || null,
        description: prod.description || null,
        image: prod.image || null,
        requiresPrescription: Boolean(prod.requiresPrescription),
        isVeg: typeof prod.isVeg === 'boolean' ? prod.isVeg : null,
        collectionSlugs: Array.isArray(prod.collections) ? prod.collections : [],
        isActive: true,
      },
    });

    const variants = Array.isArray(prod.variants) && prod.variants.length > 0
      ? prod.variants
      : [
          {
            id: `${prod.id}-default`,
            size: prod.weightOrSize || '1 pack',
            price: prod.price,
            originalPrice: prod.originalPrice || prod.price,
            stockCount: prod.stockCount ?? 25,
          },
        ];

    for (let vIdx = 0; vIdx < variants.length; vIdx++) {
      const v = variants[vIdx];
      const sku = String(
        v.sku ||
          (variants.length > 1
            ? `${prod.sku || prod.id}-${v.id || vIdx}`
            : prod.sku || v.id || `${prod.id}-var`)
      );
      const parsedUnit = parseWeightToBaseUnits(v.size || v.name || prod.weightOrSize);
      const variantRow = await prisma.productVariant.upsert({
        where: { sku },
        update: {
          pricePaise: toPaise(v.price ?? prod.price),
          mrpPaise: toPaise(v.originalPrice ?? prod.originalPrice ?? v.price ?? prod.price),
        },
        create: {
          productId: String(prod.id),
          sku,
          weightLabel: String(v.size || v.name || prod.weightOrSize || '1 pack'),
          baseUnitQty: parsedUnit.qty,
          baseUnitType: parsedUnit.unit,
          pricePaise: toPaise(v.price ?? prod.price),
          mrpPaise: toPaise(v.originalPrice ?? prod.originalPrice ?? v.price ?? prod.price),
          isActive: true,
        },
      });

      const qty = Math.max(0, Number(v.stockCount ?? prod.stockCount ?? 25));
      for (const wh of targetWarehouses) {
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

  console.log(`[Seed] Completed! Seeded ${combinedProducts.length} products and ${roleDefs.length} roles.`);
}

main()
  .catch((err) => {
    console.error('[Seed] Error:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
