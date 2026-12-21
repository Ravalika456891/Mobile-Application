#!/usr/bin/env node
/**
 * QuickMart Staging / Deployment Smoke Check
 * Usage: node scripts/verify_staging_health.js [baseUrl]
 * Example: node scripts/verify_staging_health.js http://localhost:4000
 */
const assert = require('assert');

const rawBase = process.argv[2] || process.env.STAGING_API_BASE_URL || 'http://localhost:4000';
const baseUrl = rawBase.replace(/\/+$/, '');

async function fetchJson(route) {
  const res = await fetch(`${baseUrl}${route}`);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { status: res.status, headers: res.headers, json };
}

async function main() {
  // 1. Liveness probe
  const live = await fetchJson('/api/v1/health/live');
  assert.strictEqual(live.status, 200, `Expected 200 from /health/live, got ${live.status}`);
  assert.strictEqual(live.json?.status, 'alive');

  // 2. Readiness + database connection
  const ready = await fetchJson('/api/v1/health/ready');
  assert.strictEqual(ready.status, 200, `Expected 200 from /health/ready, got ${ready.status}`);
  assert.strictEqual(ready.json?.status, 'ready');
  assert.strictEqual(ready.json?.database, 'connected');

  // 3. Security headers
  assert.strictEqual(
    ready.headers.get('x-content-type-options'),
    'nosniff',
    'Expected x-content-type-options: nosniff header'
  );
  assert.ok(ready.headers.get('x-frame-options'), 'Expected x-frame-options header');

  // 4. Guest restrictions on private customer and admin routes
  const guestOrders = await fetchJson('/api/v1/orders');
  assert.strictEqual(guestOrders.status, 401, 'Guest GET /orders must return 401');
  const guestAdmin = await fetchJson('/api/v1/admin/payments');
  assert.strictEqual(guestAdmin.status, 401, 'Guest GET /admin/payments must return 401');

  // 5. Public catalog smoke check
  const catalog = await fetchJson('/api/v1/products?limit=5');
  assert.strictEqual(catalog.status, 200, `Expected 200 from /products?limit=5, got ${catalog.status}`);
  const items = Array.isArray(catalog.json) ? catalog.json : catalog.json?.items || [];
  assert.ok(items.length >= 1, 'Expected at least 1 product from public catalog');

  console.log(
    JSON.stringify(
      {
        status: 'STAGING_HEALTH_SMOKE_PASSED',
        baseUrl,
        environment: ready.json?.environment,
        database: ready.json?.database,
        sampleCatalogItems: items.length,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error('STAGING_HEALTH_SMOKE_FAILED:', err?.message || err);
  process.exit(1);
});
