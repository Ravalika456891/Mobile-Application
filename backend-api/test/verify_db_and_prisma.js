'use strict';

const assert = require('assert');
const { PrismaClient } = require('@prisma/client');

async function main() {
  const prisma = new PrismaClient();
  const ts = Date.now();
  let testUserId = null;
  let testAddressId = null;
  let testCartId = null;
  let testCartItemId = null;
  let testCampaignId = null;
  let testNotifId = null;

  try {
    // 1. PostgreSQL version & live connectivity
    const verRows = await prisma.$queryRaw`SELECT version() AS version, current_database() AS db, current_schema() AS schema`;
    console.log('DB_INFO:', JSON.stringify(verRows[0]));

    // 2. Table counts in public schema
    const tables = await prisma.$queryRaw`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `;
    console.log('PUBLIC_TABLES_COUNT:', tables.length);

    // 3. Core entity row counts (read-only)
    const counts = {
      users: await prisma.user.count(),
      roles: await prisma.role.count(),
      permissions: await prisma.permission.count(),
      addresses: await prisma.address.count(),
      categories: await prisma.category.count(),
      subcategories: await prisma.subcategory.count(),
      products: await prisma.product.count(),
      productVariants: await prisma.productVariant.count(),
      warehouses: await prisma.warehouse.count(),
      inventory: await prisma.inventory.count(),
      suppliers: await prisma.supplier.count(),
      vendors: await prisma.vendor.count(),
      carts: await prisma.cart.count(),
      orders: await prisma.order.count(),
      orderItems: await prisma.orderItem.count(),
      coupons: await prisma.coupon.count(),
      payments: await prisma.payment.count(),
      refunds: await prisma.refund.count(),
      notifications: await prisma.notificationEvent.count(),
      shoppingLists: await prisma.shoppingList.count(),
      householdInventory: await prisma.householdInventory.count(),
      supportRequests: await prisma.supportRequest.count(),
      auditLogs: await prisma.auditLog.count(),
    };
    console.log('ROW_COUNTS:', JSON.stringify(counts));

    // 4. Data integrity checks (read-only)
    const negInv = await prisma.inventory.count({ where: { stockAvailable: { lt: 0 } } });
    assert.strictEqual(negInv, 0, `Found ${negInv} inventory rows with negative stockAvailable`);
    const negRes = await prisma.inventory.count({ where: { stockReserved: { lt: 0 } } });
    assert.strictEqual(negRes, 0, `Found ${negRes} inventory rows with negative stockReserved`);
    console.log('INTEGRITY_INVENTORY: PASS (0 negative stockAvailable, 0 negative stockReserved)');

    const fkCount = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt
      FROM information_schema.table_constraints
      WHERE constraint_schema = 'public' AND constraint_type = 'FOREIGN KEY'
    `;
    const idxCount = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt
      FROM pg_indexes
      WHERE schemaname = 'public'
    `;
    const uqIdxCount = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt
      FROM pg_indexes
      WHERE schemaname = 'public' AND indexdef LIKE 'CREATE UNIQUE INDEX%'
    `;
    console.log(`CONSTRAINTS: foreignKeys=${fkCount[0].cnt} uniqueIndexes=${uqIdxCount[0].cnt} totalIndexes=${idxCount[0].cnt}`);

    // Orphan checks via parameterized SQL
    const orphanOrderItems = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt FROM "OrderItem" oi
      LEFT JOIN "Order" o ON o.id = oi."orderId"
      WHERE o.id IS NULL
    `;
    const orphanCartItems = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt FROM "CartItem" ci
      LEFT JOIN "Cart" c ON c.id = ci."cartId"
      WHERE c.id IS NULL
    `;
    const orphanAddresses = await prisma.$queryRaw`
      SELECT COUNT(*)::int AS cnt FROM "Address" a
      LEFT JOIN "User" u ON u.id = a."userId"
      WHERE u.id IS NULL
    `;
    assert.strictEqual(orphanOrderItems[0].cnt, 0, 'Orphan OrderItem rows detected');
    assert.strictEqual(orphanCartItems[0].cnt, 0, 'Orphan CartItem rows detected');
    assert.strictEqual(orphanAddresses[0].cnt, 0, 'Orphan Address rows detected');
    console.log('INTEGRITY_ORPHANS: PASS (0 orphan OrderItem, CartItem, Address rows)');

    // 5. Query performance benchmark (cold vs warm)
    const t0 = performance.now();
    await prisma.product.findMany({ take: 20, include: { variants: true, category: true } });
    const t1 = performance.now();
    await prisma.product.findMany({ take: 20, include: { variants: true, category: true } });
    const t2 = performance.now();
    console.log(`PERF_PRODUCT_QUERY: cold=${(t1 - t0).toFixed(1)}ms warm=${(t2 - t1).toFixed(1)}ms`);

    const t3 = performance.now();
    await prisma.category.findMany({ include: { subcategories: true } });
    const t4 = performance.now();
    console.log(`PERF_CATEGORY_QUERY: ${(t4 - t3).toFixed(1)}ms`);

    // 6. Isolated CRUD Tests (Create -> Read -> Update -> Delete) + Unique constraint rejection
    const testEmail = `db-verify-${ts}@quickmart.local`;
    const testPhone = `+9199${String(ts).slice(-8)}`;
    const createdUser = await prisma.user.create({
      data: {
        fullName: 'DB Verify Temp User',
        email: testEmail,
        phoneE164: testPhone,
        passwordHash: '$2a$10$synthetic_hash_not_a_real_password_000000000000000',
        isActive: true,
      },
    });
    testUserId = createdUser.id;
    const readUser = await prisma.user.findUnique({ where: { id: testUserId } });
    assert.strictEqual(readUser.email, testEmail);

    // Duplicate account prevention (unique email constraint P2002)
    let duplicateRejected = false;
    try {
      await prisma.user.create({
        data: {
          fullName: 'Duplicate User',
          email: testEmail,
          phoneE164: `+9196${String(ts).slice(-8)}`,
          passwordHash: '$2a$10$synthetic_hash_not_a_real_password_000000000000000',
        },
      });
    } catch (e) {
      if (e && e.code === 'P2002') duplicateRejected = true;
    }
    assert.strictEqual(duplicateRejected, true, 'Duplicate email MUST be rejected by unique constraint');
    console.log('CRUD_USER_AND_DUPLICATE_GUARD: PASS');

    // Address CRUD
    const createdAddr = await prisma.address.create({
      data: {
        userId: testUserId,
        labelType: 'home',
        contactName: 'DB Verify User',
        phoneNumber: testPhone,
        houseLine: 'Flat 101',
        streetLine: 'Test Street',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        isDefault: true,
      },
    });
    testAddressId = createdAddr.id;
    const updatedAddr = await prisma.address.update({
      where: { id: testAddressId },
      data: { city: 'Hyderabad' },
    });
    assert.strictEqual(updatedAddr.city, 'Hyderabad');
    console.log('CRUD_ADDRESS: PASS');

    // Cart + CartItem CRUD
    const sampleVariant = await prisma.productVariant.findFirst({ select: { id: true, pricePaise: true } });
    if (sampleVariant) {
      const cart = await prisma.cart.create({ data: { userId: testUserId } });
      testCartId = cart.id;
      const item = await prisma.cartItem.create({
        data: {
          cartId: testCartId,
          variantId: sampleVariant.id,
          quantity: 1,
        },
      });
      testCartItemId = item.id;
      const updatedItem = await prisma.cartItem.update({
        where: { id: testCartItemId },
        data: { quantity: 3 },
      });
      assert.strictEqual(updatedItem.quantity, 3);
      console.log('CRUD_CART_ITEM: PASS');
    } else {
      console.log('CRUD_CART_ITEM: SKIPPED (no product variants)');
    }

    // Notification CRUD + Dedupe unique constraint check
    const camp = await prisma.notificationCampaign.create({
      data: {
        channelType: 'transactional',
        category: 'test',
        title: `DB Verify ${ts}`,
        bodyTemplate: 'Temporary verification event',
        status: 'active',
      },
    });
    testCampaignId = camp.id;
    const dedupeKey = `db_verify_${ts}`;
    const n1 = await prisma.notificationEvent.create({
      data: {
        campaignId: testCampaignId,
        userId: testUserId,
        dedupeKey,
        status: 'queued',
      },
    });
    testNotifId = n1.id;
    let dedupeRejected = false;
    try {
      await prisma.notificationEvent.create({
        data: {
          campaignId: testCampaignId,
          userId: testUserId,
          dedupeKey,
          status: 'queued',
        },
      });
    } catch (e) {
      if (e && e.code === 'P2002') dedupeRejected = true;
    }
    assert.strictEqual(dedupeRejected, true, 'Duplicate NotificationEvent dedupeKey MUST be rejected');
    console.log('CRUD_NOTIFICATION_AND_DEDUPE: PASS');

    // Currency precision verification (integer paise fields)
    const sampleProducts = await prisma.productVariant.findMany({
      take: 10,
      select: { id: true, pricePaise: true, mrpPaise: true },
    });
    for (const sp of sampleProducts) {
      assert.ok(Number.isInteger(sp.pricePaise), 'pricePaise must be integer paise');
      assert.ok(Number.isInteger(sp.mrpPaise), 'mrpPaise must be integer paise');
      assert.ok(sp.pricePaise >= 0, 'pricePaise must be non-negative');
    }
    console.log('INTEGRITY_CURRENCY_PRECISION: PASS (integer paise verified)');

    console.log('\nALL_DB_AND_PRISMA_VERIFICATION_CHECKS_PASSED');
  } finally {
    // Cleanup strictly isolated synthetic rows
    if (testNotifId) await prisma.notificationEvent.deleteMany({ where: { id: testNotifId } }).catch(() => {});
    if (testCampaignId) await prisma.notificationCampaign.deleteMany({ where: { id: testCampaignId } }).catch(() => {});
    if (testCartItemId) await prisma.cartItem.deleteMany({ where: { id: testCartItemId } }).catch(() => {});
    if (testCartId) await prisma.cart.deleteMany({ where: { id: testCartId } }).catch(() => {});
    if (testAddressId) await prisma.address.deleteMany({ where: { id: testAddressId } }).catch(() => {});
    if (testUserId) await prisma.user.deleteMany({ where: { id: testUserId } }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('DB_VERIFY_FAILED:', err);
  process.exit(1);
});
