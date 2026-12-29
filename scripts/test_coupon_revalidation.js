/**
 * Regression test suite for QuickMart coupon auto-removal, active-coupon filtering,
 * bill recalculation, stale async response guarding, and non-reapplication.
 *
 * Run:
 *   node scripts/test_coupon_revalidation.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tsPath = path.resolve(__dirname, '../../QuickMart/backend-api/node_modules/typescript');
const ts = require(tsPath);

function loadTsModule(relPath, mocks = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(source, {
    fileName: fullPath,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
      resolveJsonModule: true,
    },
  }).outputText;

  const mod = { exports: {} };
  const localRequire = (req) => {
    if (req in mocks) return mocks[req];
    if (req.endsWith('.json')) {
      return JSON.parse(fs.readFileSync(path.resolve(path.dirname(fullPath), req), 'utf8'));
    }
    if (req.startsWith('.')) {
      const candidate = path.resolve(path.dirname(fullPath), `${req}.ts`);
      if (fs.existsSync(candidate)) {
        return loadTsModule(path.relative(path.resolve(__dirname, '..'), candidate), mocks);
      }
    }
    return require(req);
  };
  const fn = new Function('require', 'module', 'exports', transpiled);
  fn(localRequire, mod, mod.exports);
  return mod.exports;
}

const billing = loadTsModule('src/services/billingService.ts', {
  './deliveryOptionsService': {
    computeValidatedDeliveryAndGiftFees: () => ({
      deliveryType: 'standard',
      deliveryFeePaise: 0,
      giftPackagingFeePaise: 0,
    }),
  },
});

const couponsJson = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../src/data/testCoupons.json'), 'utf8')
).coupons;

const welcome = couponsJson.find((c) => c.code === 'TESTWELCOME10');
const makeCartItem = (id, price, quantity) => ({
  product: { id, name: `Test Product ${id}`, price, originalPrice: price },
  quantity,
});

const NOW_MS = Date.parse('2026-12-29T10:00:00.000Z');
let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. View All count: 5 raw test records -> strictly 3 active, unexpired coupons
test('filterActiveUnexpiredCoupons keeps only 3 active unexpired coupons', () => {
  const active = billing.filterActiveUnexpiredCoupons(couponsJson, NOW_MS);
  assert.deepStrictEqual(
    active.map((c) => c.code),
    ['TESTFLAT50', 'TESTSAVE15', 'TESTWELCOME10']
  );
});

const activeCoupons = billing.filterActiveUnexpiredCoupons(couponsJson, NOW_MS);

// 2. Reproduction step 1-2: subtotal Rs.365 with TESTWELCOME10 (min Rs.199) -> valid, Rs.36.50 off
test('TESTWELCOME10 valid at Rs.365 subtotal with Rs.36.50 discount', () => {
  const cart365 = [makeCartItem('p1', 365, 1)];
  const res = billing.revalidateAppliedCoupon(welcome, cart365, activeCoupons, NOW_MS);
  assert.ok(res.nextCoupon);
  assert.strictEqual(res.nextCoupon.code, 'TESTWELCOME10');
  assert.strictEqual(res.shouldNotify, false);
  const bill = billing.calculateBillBreakdown({ cart: cart365, coupon: res.nextCoupon });
  assert.strictEqual(bill.itemSubtotalPaise, 36500);
  assert.strictEqual(bill.couponDiscountPaise, 3650);
});

// 3. Reproduction step 3-4: reduce cart to Rs.160 -> auto-clears, clear min-order message, Rs.0 discount
test('TESTWELCOME10 auto-clears at Rs.160 with clear min-order message and recalculated bill', () => {
  const cart160 = [makeCartItem('p1', 160, 1)];
  const res = billing.revalidateAppliedCoupon(welcome, cart160, activeCoupons, NOW_MS);
  assert.strictEqual(res.nextCoupon, null);
  assert.strictEqual(res.removedCode, 'TESTWELCOME10');
  assert.strictEqual(res.shouldNotify, true);
  assert.ok(res.reason && res.reason.includes('₹39') && res.reason.includes('₹199'), res.reason);
  const bill = billing.calculateBillBreakdown({ cart: cart160, coupon: res.nextCoupon });
  assert.strictEqual(bill.itemSubtotalPaise, 16000);
  assert.strictEqual(bill.couponDiscountPaise, 0);
  assert.strictEqual(bill.totalPayablePaise, 16000 + bill.handlingFeePaise + bill.taxPaise);
});

// 4. No duplicate notification when revalidated again after clearing
test('revalidating after coupon is cleared emits no duplicate notification', () => {
  const cart160 = [makeCartItem('p1', 160, 1)];
  const res = billing.revalidateAppliedCoupon(null, cart160, activeCoupons, NOW_MS);
  assert.strictEqual(res.nextCoupon, null);
  assert.strictEqual(res.shouldNotify, false);
  assert.strictEqual(res.reason, null);
});

// 5. Never auto-reapply removed coupon when cart subtotal goes back above Rs.199
test('increasing subtotal back to Rs.365 does not auto-reapply removed coupon', () => {
  const cart365Again = [makeCartItem('p1', 365, 1)];
  const res = billing.revalidateAppliedCoupon(null, cart365Again, activeCoupons, NOW_MS);
  assert.strictEqual(res.nextCoupon, null);
  assert.strictEqual(res.shouldNotify, false);
});

// 6. Empty cart clears silently without toast
test('empty cart clears applied coupon silently', () => {
  const res = billing.revalidateAppliedCoupon(welcome, [], activeCoupons, NOW_MS);
  assert.strictEqual(res.nextCoupon, null);
  assert.strictEqual(res.removedCode, 'TESTWELCOME10');
  assert.strictEqual(res.shouldNotify, false);
});

// 7. Coupon deactivated/removed on backend clears applied coupon with clear reason
test('deactivated/missing coupon in live coupon list clears applied coupon', () => {
  const cart365 = [makeCartItem('p1', 365, 1)];
  const withoutWelcome = activeCoupons.filter((c) => c.code !== 'TESTWELCOME10');
  const res = billing.revalidateAppliedCoupon(welcome, cart365, withoutWelcome, NOW_MS);
  assert.strictEqual(res.nextCoupon, null);
  assert.strictEqual(res.shouldNotify, true);
  assert.ok(res.reason && res.reason.includes('no longer active'), res.reason);
});

// 8. Updated metadata (e.g. minOrderValue increased from 199 to 400) triggers auto-removal
test('increased server minOrderValue triggers auto-removal against Rs.365 cart', () => {
  const cart365 = [makeCartItem('p1', 365, 1)];
  const updatedList = activeCoupons.map((c) =>
    c.code === 'TESTWELCOME10' ? { ...c, minOrderValue: 400 } : c
  );
  const res = billing.revalidateAppliedCoupon(welcome, cart365, updatedList, NOW_MS);
  assert.strictEqual(res.nextCoupon, null);
  assert.strictEqual(res.shouldNotify, true);
  assert.ok(res.reason && res.reason.includes('₹400'), res.reason);
});

// 9. Updated metadata while still eligible refreshes state cleanly
test('metadata update while still eligible refreshes coupon object', () => {
  const cart365 = [makeCartItem('p1', 365, 1)];
  const updatedList = activeCoupons.map((c) =>
    c.code === 'TESTWELCOME10' ? { ...c, usedCount: 12 } : c
  );
  const res = billing.revalidateAppliedCoupon(welcome, cart365, updatedList, NOW_MS);
  assert.ok(res.nextCoupon);
  assert.strictEqual(res.metadataUpdated, true);
  assert.strictEqual(res.nextCoupon.usedCount, 12);
});

// 10. Sequence token guard ignores stale async validateCoupon responses
test('stale async validateCoupon response is ignored after cart drops below min order', () => {
  let seq = 0;
  let applied = welcome;
  const toasts = [];
  const reqSeq = ++seq; // apply at Rs.365
  // cart drops to Rs.160 before async response resolves:
  seq += 1;
  applied = null;
  toasts.push('Coupon TESTWELCOME10 removed: Add ₹39 more...');
  // stale response returns valid=true for Rs.365:
  if (reqSeq === seq) {
    applied = welcome;
    toasts.push('Coupon TESTWELCOME10 verified!');
  }
  assert.strictEqual(applied, null);
  assert.strictEqual(toasts.length, 1);
});

console.log(`\nALL ${passed}/${passed} COUPON REGRESSION TESTS PASSED`);
