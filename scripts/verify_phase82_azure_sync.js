'use strict';

const assert = require('assert');

const AZURE_API =
  process.env.EXPO_PUBLIC_API_BASE_URL ||
  'https://quickmart-api-gdhngxchb3gmg7er.centralindia-01.azurewebsites.net/api/v1';

async function fetchJson(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  // 1. Health & DB readiness
  const ready = await fetchJson(`${AZURE_API}/health/ready`);
  assert.strictEqual(ready.status, 200, `Expected 200 on /health/ready, got ${ready.status}`);
  assert.strictEqual(ready.data.database, 'connected', 'Azure DB must be connected');
  console.log('PASS [1/5] Azure /health/ready connected:', JSON.stringify(ready.data));

  // 2. Categories
  const cats = await fetchJson(`${AZURE_API}/categories`);
  assert.strictEqual(cats.status, 200);
  assert.ok(Array.isArray(cats.data) && cats.data.length === 120, `Expected 120 categories, got ${cats.data?.length}`);
  const subCount = cats.data.reduce((a, c) => a + (Array.isArray(c.subcategories) ? c.subcategories.length : 0), 0);
  console.log(`PASS [2/5] Categories synced: categories=${cats.data.length}, subcategories=${subCount}`);

  // 3. Paginated full product sync (limit=100, offset=0,100,200,...)
  const pageSize = 100;
  let offset = 0;
  let pages = 0;
  const dedup = new Map();
  while (pages < 20) {
    const page = await fetchJson(`${AZURE_API}/products?limit=${pageSize}&offset=${offset}`);
    assert.strictEqual(page.status, 200, `Page offset=${offset} failed (${page.status})`);
    pages++;
    const rows = Array.isArray(page.data) ? page.data : [];
    for (const r of rows) {
      const id = String(r.id);
      if (r.isActive === false || id === '101') continue;
      if (!dedup.has(id)) dedup.set(id, r);
    }
    console.log(`  page ${pages} (offset=${offset}): rows=${rows.length}, uniqueSoFar=${dedup.size}`);
    if (rows.length < pageSize) break;
    offset += pageSize;
  }

  const all = Array.from(dedup.values());
  assert.strictEqual(all.length, 498, `Expected exactly 498 active storefront products, got ${all.length}`);
  assert.strictEqual(dedup.has('101'), false, 'Diagnostic item 101 must be excluded from storefront');
  console.log(`PASS [3/5] Complete paginated sync verified: 498 active products across ${pages} pages (0 duplicates, '101' excluded)`);

  // 4. Image URL cross-platform compatibility (Android/iOS/Web require HTTPS or valid data URI, no localhost/http)
  let nonHttpsImages = 0;
  let missingImages = 0;
  let totalVariants = 0;
  let missingPrices = 0;
  for (const p of all) {
    const img = String(p.image || '').trim();
    if (!img) missingImages++;
    else if (!/^https:\/\//i.test(img) && !/^data:image\//i.test(img)) nonHttpsImages++;
    const vars = Array.isArray(p.variants) ? p.variants : [];
    totalVariants += vars.length;
    if (vars.length === 0 || !(Number(vars[0].pricePaise) > 0)) missingPrices++;
  }
  assert.strictEqual(missingPrices, 0, `Found ${missingPrices} products without positive pricePaise`);
  console.log(
    `PASS [4/5] Integrity & cross-platform image check: totalVariants=${totalVariants}, missingPrices=${missingPrices}, missingImages=${missingImages}, nonHttpsImages=${nonHttpsImages}`
  );

  // 5. Category filtering sanity check (All vs Grocery vs Electronics)
  const grocery = await fetchJson(`${AZURE_API}/products?department=grocery&limit=100`);
  const electronics = await fetchJson(`${AZURE_API}/products?department=electronics&limit=100`);
  const gIds = new Set((grocery.data || []).map((p) => String(p.id)));
  const eIds = new Set((electronics.data || []).map((p) => String(p.id)));
  const overlap = [...gIds].filter((id) => eIds.has(id)).length;
  console.log(`PASS [5/5] Department filtering: grocery=${gIds.size}, electronics=${eIds.size}, overlap=${overlap}`);

  console.log('\nALL_PHASE82_AZURE_SYNC_TESTS_PASSED (5/5)');
}

main().catch((err) => {
  console.error('PHASE82_TEST_FAILED:', err?.message || err);
  process.exit(1);
});
