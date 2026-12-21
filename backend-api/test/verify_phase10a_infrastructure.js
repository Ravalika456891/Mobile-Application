const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const BASE_URL = 'http://localhost:4000/api/v1';
const backendRoot = path.join(__dirname, '..');
const repoRoot = path.join(backendRoot, '..');
const envSafety = require(path.join(backendRoot, 'dist', 'common', 'env-safety.util.js'));

async function http(route, options = {}) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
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
  return { status: res.status, ok: res.ok, headers: res.headers, json };
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function runTests() {
  const prisma = new PrismaClient();
  try {
    // 1. Live Backend Health, Liveness & Readiness Probes
    const health = await http('/health');
    assert.strictEqual(health.status, 200, `Expected /health 200, got ${health.status}`);
    assert.strictEqual(health.json.status, 'ok');
    assert.strictEqual(health.json.database, 'connected');
    assert.strictEqual(health.json.environment, 'development');

    const live = await http('/health/live');
    assert.strictEqual(live.status, 200, 'Expected /health/live 200');
    assert.strictEqual(live.json.status, 'alive');

    const ready = await http('/health/ready');
    assert.strictEqual(ready.status, 200, 'Expected /health/ready 200');
    assert.strictEqual(ready.json.status, 'ready');
    assert.strictEqual(ready.json.database, 'connected');

    // 2. Helmet Security Headers & CORS Origin Policy Verification
    assert.strictEqual(
      health.headers.get('x-content-type-options'),
      'nosniff',
      'Helmet x-content-type-options: nosniff header must be set'
    );
    assert.ok(health.headers.get('x-frame-options'), 'Helmet x-frame-options header must be set');

    const allowedCors = await http('/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.strictEqual(allowedCors.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const blockedCors = await http('/health', { headers: { Origin: 'https://evil-untrusted.example' } });
    assert.strictEqual(blockedCors.headers.get('access-control-allow-origin'), null);

    // 3. Centralized PostgreSQL Authoritative Table Counts
    const [rolesCount, warehousesCount, categoriesCount, productsCount, variantsCount, inventoryCount, couponsCount] =
      await Promise.all([
        prisma.role.count(),
        prisma.warehouse.count(),
        prisma.category.count(),
        prisma.product.count(),
        prisma.productVariant.count(),
        prisma.inventory.count(),
        prisma.coupon.count(),
      ]);
    assert.ok(rolesCount >= 9, `Expected >= 9 RBAC roles, got ${rolesCount}`);
    assert.ok(warehousesCount >= 1, `Expected >= 1 seeded warehouse, got ${warehousesCount}`);
    assert.ok(categoriesCount >= 10, `Expected >= 10 categories, got ${categoriesCount}`);
    assert.ok(productsCount >= 1, `Expected seeded products >= 1, got ${productsCount}`);
    assert.ok(variantsCount >= productsCount, `Expected variants >= products, got ${variantsCount}`);
    assert.ok(inventoryCount >= 1, `Expected inventory rows >= 1, got ${inventoryCount}`);

    // 4. Environment Separation & Safety Validation
    const devLiveBlocked = envSafety.validateEnvironmentSafety({
      APP_ENV: 'development',
      RAZORPAY_KEY_ID: 'rzp_live_123456',
    });
    assert.strictEqual(devLiveBlocked.valid, false, 'Live Razorpay key must be blocked in development');

    const stagingLiveBlocked = envSafety.validateEnvironmentSafety({
      APP_ENV: 'staging',
      ALLOW_LIVE_RAZORPAY: 'true',
      RAZORPAY_KEY_ID: 'rzp_test_123456',
    });
    assert.strictEqual(stagingLiveBlocked.valid, false, 'ALLOW_LIVE_RAZORPAY=true must be blocked in staging');

    const prodLocalDbBlocked = envSafety.validateEnvironmentSafety({
      APP_ENV: 'production',
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a'.repeat(64),
      JWT_REFRESH_SECRET: 'b'.repeat(64),
      DATABASE_URL: 'postgresql://app:pass@localhost:5432/quickmart_prod',
      CORS_ORIGIN: 'https://admin.quickmart.example',
    });
    assert.strictEqual(prodLocalDbBlocked.valid, false, 'Production must reject localhost DATABASE_URL');

    const prodLocalCorsBlocked = envSafety.validateEnvironmentSafety({
      APP_ENV: 'production',
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a'.repeat(64),
      JWT_REFRESH_SECRET: 'b'.repeat(64),
      DATABASE_URL: 'postgresql://app:StrongPass!2026@db.quickmart.internal:5432/quickmart_prod?sslmode=require',
      CORS_ORIGIN: 'http://localhost:5173',
    });
    assert.strictEqual(prodLocalCorsBlocked.valid, false, 'Production must reject localhost CORS_ORIGIN');

    const prodValid = envSafety.validateEnvironmentSafety({
      APP_ENV: 'production',
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: 'a'.repeat(64),
      JWT_REFRESH_SECRET: 'b'.repeat(64),
      DATABASE_URL: 'postgresql://app:StrongPass!2026@db.quickmart.internal:5432/quickmart_prod?sslmode=require',
      CORS_ORIGIN: 'https://admin.quickmart.example,https://quickmart.example',
      RAZORPAY_KEY_ID: 'rzp_test_staging_123',
      ALLOW_LIVE_RAZORPAY: 'false',
    });
    assert.strictEqual(prodValid.valid, true, `Valid production config must pass: ${prodValid.errors.join(', ')}`);

    // 5. Guest Access Restrictions on Protected Customer & Admin Endpoints
    for (const ep of [
      { route: '/orders', method: 'GET' },
      { route: '/orders', method: 'POST', body: {} },
      { route: '/payments/razorpay/order', method: 'POST', body: { orderId: 'test' } },
      { route: '/admin/payments', method: 'GET' },
      { route: '/admin/dashboard-data', method: 'GET' },
    ]) {
      const r = await http(ep.route, { method: ep.method, body: ep.body });
      assert.strictEqual(r.status, 401, `Guest request to ${ep.method} ${ep.route} must return 401`);
    }

    // 6. Template, Dockerfile, Gitignore, Admin Portal & Mobile Navigation Hygiene
    const templatePaths = [
      path.join(backendRoot, '.env.development.example'),
      path.join(backendRoot, '.env.staging.example'),
      path.join(backendRoot, '.env.production.example'),
      path.join(repoRoot, 'admin-dashboard', '.env.development.example'),
      path.join(repoRoot, 'admin-dashboard', '.env.staging.example'),
      path.join(repoRoot, 'admin-dashboard', '.env.production.example'),
      path.join(repoRoot, '.env.development.example'),
      path.join(repoRoot, '.env.staging.example'),
      path.join(repoRoot, '.env.production.example'),
    ];
    for (const tp of templatePaths) {
      assert.ok(fs.existsSync(tp), `Missing environment template: ${tp}`);
      const content = fs.readFileSync(tp, 'utf8');
      assert.ok(!content.includes('ae875448cd16'), `Dev secret leaked into template: ${tp}`);
      assert.ok(!content.includes('qm_test_razorpay_secret_local_only'), `Local test secret leaked into template: ${tp}`);
      assert.ok(
        !/^\s*RAZORPAY_KEY_ID\s*=\s*["']?rzp_live_/m.test(content),
        `Live Razorpay key assigned in template: ${tp}`
      );
    }

    const dockerfileSrc = fs.readFileSync(path.join(backendRoot, 'Dockerfile'), 'utf8');
    assert.ok(dockerfileSrc.includes('USER node'), 'Dockerfile must run as non-root user node');
    assert.ok(dockerfileSrc.includes('/api/v1/health/live'), 'Dockerfile must configure live healthcheck');

    const mainSrc = fs.readFileSync(path.join(backendRoot, 'src', 'main.ts'), 'utf8');
    assert.ok(mainSrc.includes('enableShutdownHooks'), 'main.ts must enable graceful shutdown hooks');
    assert.ok(mainSrc.includes('assertEnvironmentSafetyOnBoot'), 'main.ts must enforce env safety at boot');

    const adminApiSrc = fs.readFileSync(path.join(repoRoot, 'admin-dashboard', 'src', 'services', 'adminApi.ts'), 'utf8');
    assert.ok(adminApiSrc.includes('ADMIN_API_CONFIG_ERROR'), 'Admin Portal must block localhost fallback in production');

    const navSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'BottomNav.tsx'), 'utf8');
    for (const label of ['Home', 'Categories', 'Cart', 'Live Track', 'Account']) {
      assert.ok(navSrc.includes(label), `Customer navigation must preserve tab: ${label}`);
    }

    // 7. Controlled Local Load Test (50 concurrent requests across health, categories, products)
    const routes = ['/health/live', '/categories', '/products?limit=20'];
    const totalRequests = 50;
    const t0 = Date.now();
    const timings = [];
    let okCount = 0;

    await Promise.all(
      Array.from({ length: totalRequests }, async (_, i) => {
        const route = routes[i % routes.length];
        const reqStart = performance.now();
        const r = await http(route);
        const dt = performance.now() - reqStart;
        timings.push(dt);
        if (r.status === 200) okCount += 1;
      })
    );
    const totalMs = Math.max(1, Date.now() - t0);
    timings.sort((a, b) => a - b);
    const avgMs = timings.reduce((a, b) => a + b, 0) / timings.length;
    const p50Ms = percentile(timings, 50);
    const p95Ms = percentile(timings, 95);
    const rps = (totalRequests * 1000) / totalMs;
    assert.strictEqual(okCount, totalRequests, `Load test expected 50/50 200 responses, got ${okCount}/${totalRequests}`);

    console.log(
      JSON.stringify(
        {
          status: 'ALL_PHASE10A_INFRASTRUCTURE_CHECKS_PASSED',
          dbCounts: {
            roles: rolesCount,
            warehouses: warehousesCount,
            categories: categoriesCount,
            products: productsCount,
            variants: variantsCount,
            inventory: inventoryCount,
            coupons: couponsCount,
          },
          loadTest50Concurrent: {
            totalRequests,
            succeeded: okCount,
            wallTimeMs: totalMs,
            requestsPerSec: Number(rps.toFixed(1)),
            avgLatencyMs: Number(avgMs.toFixed(1)),
            p50LatencyMs: Number(p50Ms.toFixed(1)),
            p95LatencyMs: Number(p95Ms.toFixed(1)),
          },
        },
        null,
        2
      )
    );
  } finally {
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error('PHASE10A_INFRASTRUCTURE_TEST_FAILED:', err);
  process.exit(1);
});
