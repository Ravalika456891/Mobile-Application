const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const BASE_URL = 'http://localhost:4000/api/v1';
const backendRoot = path.join(__dirname, '..');
const repoRoot = path.join(backendRoot, '..');

async function http(route, options = {}) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, ok: res.ok, json };
}

async function runTests() {
  const prisma = new PrismaClient();
  const cleanupEmails = [];
  const cleanupOrderIds = [];

  try {
    // 1. Expanded Authoritative Catalog & Multi-Warehouse Inventory Verification
    const [productsCount, variantsCount, warehousesCount, inventoryCount] = await Promise.all([
      prisma.product.count(),
      prisma.productVariant.count(),
      prisma.warehouse.count({ where: { isActive: true } }),
      prisma.inventory.count(),
    ]);
    assert.ok(productsCount >= 100, `Expected >= 100 migrated products in PostgreSQL, got ${productsCount}`);
    assert.ok(variantsCount >= 110, `Expected >= 110 migrated variants in PostgreSQL, got ${variantsCount}`);
    assert.ok(warehousesCount >= 5, `Expected >= 5 active warehouses, got ${warehousesCount}`);
    assert.ok(
      inventoryCount >= productsCount * warehousesCount,
      `Expected multi-warehouse inventory (${inventoryCount}) >= products*warehouses (${productsCount * warehousesCount})`
    );

    const apiProds = await http('/products?limit=200');
    assert.strictEqual(apiProds.status, 200, 'GET /products?limit=200 must succeed');
    const apiList = Array.isArray(apiProds.json) ? apiProds.json : apiProds.json?.items || [];
    assert.ok(apiList.length >= 100, `Live API should serve >= 100 products, got ${apiList.length}`);

    // 2. Customer Self-Service Account Deletion Compliance (DELETE /api/v1/customers/me)
    const ts = Date.now();
    const pass = 'QuickMart@2026';

    // 2a. Clean customer deletion
    const delEmail = `del_cust_${ts}@quickmart.local`;
    cleanupEmails.push(delEmail);
    const reg = await http('/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Delete Test Customer',
        email: delEmail,
        phoneE164: '+919876500001',
        password: pass,
      },
    });
    assert.strictEqual(reg.status, 201, `Register failed: ${JSON.stringify(reg.json)}`);
    const token = reg.json.accessToken;
    const deletedUserId = reg.json.user.id;

    // Add private address to verify redaction/removal
    await http('/customers/me/addresses', {
      method: 'POST',
      token,
      body: {
        labelType: 'home',
        contactName: 'Delete Test Customer',
        phoneNumber: '+919876500001',
        houseLine: '42 Secret Lane',
        streetLine: 'MG Road',
        city: 'Bengaluru',
        state: 'Karnataka',
        postalCode: '560001',
        isDefault: true,
      },
    });

    // Wrong password rejected with 401
    const wrongPassDel = await http('/customers/me', {
      method: 'DELETE',
      token,
      body: { password: 'WrongPassword@1' },
    });
    assert.strictEqual(wrongPassDel.status, 401, 'Wrong password on DELETE /customers/me must return 401');

    // Correct password succeeds & anonymizes user
    const okDel = await http('/customers/me', {
      method: 'DELETE',
      token,
      body: { password: pass, reason: 'Phase 10B compliance check' },
    });
    assert.strictEqual(okDel.status, 200, `Account deletion failed: ${JSON.stringify(okDel.json)}`);
    assert.strictEqual(okDel.json.deleted, true);
    assert.strictEqual(okDel.json.anonymized, true);

    const dbUserAfter = await prisma.user.findUnique({ where: { id: deletedUserId } });
    assert.strictEqual(dbUserAfter.isActive, false);
    assert.strictEqual(dbUserAfter.fullName, 'Deleted Customer');
    assert.ok(dbUserAfter.email.includes('@redacted.quickmart.local'));
    const dbAddrsAfter = await prisma.address.count({ where: { userId: deletedUserId } });
    assert.strictEqual(dbAddrsAfter, 0, 'Unlinked personal addresses must be deleted on account deletion');

    // Old token & old credentials are rejected
    const oldTokenMe = await http('/customers/me', { token });
    assert.strictEqual(oldTokenMe.status, 401, 'Old JWT must fail once user is inactive');
    const oldCredLogin = await http('/auth/login', { method: 'POST', body: { email: delEmail, password: pass } });
    assert.strictEqual(oldCredLogin.status, 401, 'Deleted account must not log in with prior credentials');

    // Cleanup redacted user row
    await prisma.user.delete({ where: { id: deletedUserId } }).catch(() => {});

    // 2b. Customer with active order is blocked (409) until order completes/cancels
    const activeEmail = `del_active_ord_${ts}@quickmart.local`;
    cleanupEmails.push(activeEmail);
    const regAct = await http('/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Active Order Customer',
        email: activeEmail,
        phoneE164: '+919876500002',
        password: pass,
      },
    });
    assert.strictEqual(regAct.status, 201);
    const actToken = regAct.json.accessToken;

    const stockedInv = await prisma.inventory.findFirst({
      where: {
        stockAvailable: { gte: 5 },
        variant: { isActive: true, product: { isActive: true, requiresPrescription: false } },
        warehouse: { isActive: true },
      },
      include: { warehouse: true },
    });
    const addrAct = await http('/customers/me/addresses', {
      method: 'POST',
      token: actToken,
      body: {
        labelType: 'home',
        contactName: 'Active Order Customer',
        phoneNumber: '+919876500002',
        houseLine: 'Flat 7',
        streetLine: 'Indiranagar',
        city: stockedInv.warehouse.city || 'Bengaluru',
        state: stockedInv.warehouse.state || 'Karnataka',
        postalCode: stockedInv.warehouse.serviceablePincodes[0],
        isDefault: true,
      },
    });
    const ordAct = await http('/orders', {
      method: 'POST',
      token: actToken,
      headers: { 'Idempotency-Key': `idem_p10b_del_${ts}` },
      body: {
        items: [{ variantId: stockedInv.variantId, quantity: 1 }],
        addressId: addrAct.json.id,
        deliveryType: 'standard',
        paymentMethod: 'COD',
      },
    });
    assert.strictEqual(ordAct.status, 201);
    cleanupOrderIds.push(ordAct.json.order.id);

    const blockedActDel = await http('/customers/me', {
      method: 'DELETE',
      token: actToken,
      body: { password: pass },
    });
    assert.strictEqual(blockedActDel.status, 409, 'Active non-terminal order must block self-delete with 409');

    // 2c. Staff account cannot self-delete via customer endpoint (403)
    const staffEmail = `del_staff_${ts}@quickmart.local`;
    cleanupEmails.push(staffEmail);
    await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Staff User', email: staffEmail, phoneE164: '+919876500003', password: pass },
    });
    const staffUser = await prisma.user.findUnique({ where: { email: staffEmail } });
    const mgrRole = await prisma.role.findUnique({ where: { code: 'store_manager' } });
    await prisma.userRole.create({ data: { userId: staffUser.id, roleId: mgrRole.id } });
    const staffLogin = await http('/auth/login', {
      method: 'POST',
      body: { email: staffEmail, password: pass },
    });
    const staffDel = await http('/customers/me', {
      method: 'DELETE',
      token: staffLogin.json.accessToken,
      body: { password: pass },
    });
    assert.strictEqual(staffDel.status, 403, 'Staff accounts must not self-delete via customer endpoint');

    // 3. Release & Deployment Artifacts Validation
    const easJson = JSON.parse(fs.readFileSync(path.join(repoRoot, 'eas.json'), 'utf8'));
    assert.strictEqual(easJson.build.development.env.EXPO_PUBLIC_APP_ENV, 'development');
    assert.strictEqual(easJson.build.preview.env.EXPO_PUBLIC_APP_ENV, 'staging');
    assert.strictEqual(easJson.build.production.env.EXPO_PUBLIC_APP_ENV, 'production');
    assert.ok(String(easJson.build.production.env.EXPO_PUBLIC_API_BASE_URL).startsWith('https://'));

    const renderYaml = fs.readFileSync(path.join(repoRoot, 'render.yaml'), 'utf8');
    assert.ok(renderYaml.includes('ALLOW_LIVE_RAZORPAY') && renderYaml.includes('"false"'));
    assert.ok(renderYaml.includes('/api/v1/health/ready'));
    assert.ok(!renderYaml.includes('rzp_live_'));

    const distHeadersPath = path.join(repoRoot, 'admin-dashboard', 'dist', '_headers');
    assert.ok(fs.existsSync(distHeadersPath), 'admin-dashboard build must emit dist/_headers security policy');
    const headersText = fs.readFileSync(distHeadersPath, 'utf8');
    assert.ok(headersText.includes('Content-Security-Policy'));
    assert.ok(headersText.includes('X-Frame-Options: DENY'));
    assert.ok(headersText.includes('Strict-Transport-Security'));

    const prodTemplate = fs.readFileSync(path.join(backendRoot, '.env.production.example'), 'utf8');
    for (const k of ['SUPER_ADMIN_NAME', 'SUPER_ADMIN_EMAIL', 'SUPER_ADMIN_PHONE', 'SUPER_ADMIN_PASSWORD']) {
      assert.ok(prodTemplate.includes(k), `.env.production.example must define ${k}`);
    }

    console.log(
      JSON.stringify(
        {
          status: 'ALL_PHASE10B_RELEASE_CHECKS_PASSED',
          catalog: { productsCount, variantsCount, warehousesCount, inventoryCount, apiProductsServed: apiList.length },
          accountDeletionChecks: ['wrong_password_401', 'anonymized_200', 'revoked_jwt_401', 'active_order_409', 'staff_blocked_403'],
          releaseArtifacts: ['eas.json', 'render.yaml', 'admin-dashboard/dist/_headers', '.env.production.example'],
        },
        null,
        2
      )
    );
  } finally {
    for (const oid of cleanupOrderIds) {
      await prisma.order.deleteMany({ where: { id: oid } }).catch(() => {});
    }
    for (const em of cleanupEmails) {
      await prisma.user.deleteMany({ where: { email: em } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error('PHASE10B_RELEASE_TEST_FAILED:', err);
  process.exit(1);
});
