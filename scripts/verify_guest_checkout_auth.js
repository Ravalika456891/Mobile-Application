const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const repoRoot = path.join(__dirname, '..');

// In-memory TypeScript loader using existing repo TypeScript compiler (zero new deps)
require.extensions['.ts'] = function compileTs(mod, filename) {
  const src = fs.readFileSync(filename, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      jsx: ts.JsxEmit.React,
    },
    fileName: filename,
  });
  return mod._compile(transpiled.outputText, filename);
};
require.extensions['.tsx'] = require.extensions['.ts'];

// Stub React Native / Expo native requires when executing pure TypeScript services in Node
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'react-native') {
    return { Platform: { OS: 'android' }, Alert: { alert: () => {} } };
  }
  if (request.startsWith('expo-')) {
    return {};
  }
  if (request.startsWith('@react-native-firebase/')) {
    return {};
  }
  return origLoad.call(this, request, parent, isMain);
};

const guestSvc = require(path.join(repoRoot, 'src', 'services', 'guestCheckoutService.ts'));
const dbSvc = require(path.join(repoRoot, 'src', 'services', 'database.ts'));
const cartSyncSvc = require(path.join(repoRoot, 'src', 'services', 'cartSyncService.ts'));

const readSrc = (relPath) => fs.readFileSync(path.join(repoRoot, relPath), 'utf8');

async function runTests() {
  let passed = 0;

  // Suite 1: Exact Auth Popup Contract & Screen Gates
  assert.strictEqual(guestSvc.CHECKOUT_AUTH_MODAL_TITLE, 'Login to Continue');
  assert.strictEqual(
    guestSvc.CHECKOUT_AUTH_MODAL_MESSAGE,
    'Please log in or create an account to complete your purchase. Your cart items will be saved.'
  );
  assert.deepStrictEqual(guestSvc.CHECKOUT_AUTH_MODAL_OPTIONS, [
    'Login',
    'Create Account',
    'Continue Shopping',
  ]);

  const authModalsSrc = readSrc('src/components/GuestCheckoutAuthModals.tsx');
  assert(authModalsSrc.includes('CHECKOUT_AUTH_MODAL_TITLE'));
  assert(authModalsSrc.includes('CHECKOUT_AUTH_MODAL_MESSAGE'));
  assert(authModalsSrc.includes('>Login<'));
  assert(authModalsSrc.includes('>Create Account<'));
  assert(authModalsSrc.includes('>Continue Shopping<'));
  assert(authModalsSrc.includes('Merge Your Carts?'));

  const cartSrc = readSrc('src/screens/CartScreen.tsx');
  assert(cartSrc.includes("if (!currentUser) {\n      openCheckoutAuthPrompt('checkout');\n      return;\n    }"));
  const trackingSrc = readSrc('src/screens/TrackingScreen.tsx');
  assert(trackingSrc.includes('if (!currentUser)') && trackingSrc.includes('Login to Track Orders'));
  const profileSrc = readSrc('src/screens/ProfileScreen.tsx');
  assert(profileSrc.includes('{!currentUser ? (') && profileSrc.includes('Login to View Orders'));
  const rewardsSrc = readSrc('src/screens/RewardsScreen.tsx');
  assert(rewardsSrc.includes('if (!currentUser)') && rewardsSrc.includes('Login to Earn'));
  const rewardsHubSrc = readSrc('src/screens/RewardsBenefitsHubScreen.tsx');
  assert(rewardsHubSrc.includes('if (!currentUser)') && rewardsHubSrc.includes('Login to View Rewards'));
  const checkoutSrc = readSrc('src/components/CheckoutModal.tsx');
  assert(checkoutSrc.includes('handleSessionExpiredDuringCheckout'));
  const loginSrc = readSrc('src/screens/LoginScreen.tsx');
  const regSrc = readSrc('src/screens/RegisterScreen.tsx');
  assert(loginSrc.includes('cancelAuthFlow') && regSrc.includes('cancelAuthFlow'));
  console.log('PASS Suite 1: Exact Auth Popup Contract & Screen Gates');
  passed++;

  // Suite 2: Guest Cart Persistence & Variant Preservation
  await dbSvc.clearCartDB();
  await dbSvc.saveCartDB([
    { productId: 'fv-1', variantId: 'fv-1-500g', quantity: 2 },
    { productId: 'fv-1', variantId: 'fv-1-1kg', quantity: 1 },
    { productId: 'dairy-1', quantity: 3 },
  ]);
  const loadedGuest = await dbSvc.loadCartDB();
  assert.strictEqual(loadedGuest.length, 3, 'Distinct variants should be preserved separately');
  const v500 = loadedGuest.find((i) => i.product_id === 'fv-1' && i.variant_id === 'fv-1-500g');
  const v1kg = loadedGuest.find((i) => i.product_id === 'fv-1' && i.variant_id === 'fv-1-1kg');
  assert(v500 && v500.quantity === 2);
  assert(v1kg && v1kg.quantity === 1);

  const sampleCatalog = [
    {
      id: 'fv-1',
      name: 'Fresh Organic Tomatoes',
      price: 45,
      inStock: true,
      stockCount: 15,
      variants: [
        { id: 'fv-1-500g', name: '500 g', price: 45, stock: 12 },
        { id: 'fv-1-1kg', name: '1 kg', price: 82, stock: 8 },
      ],
    },
    {
      id: 'dairy-1',
      name: 'Amul Taaza Milk 1L',
      price: 68,
      inStock: true,
      stockCount: 4,
    },
    {
      id: 'snack-oos',
      name: 'Out of Stock Chips',
      price: 20,
      inStock: false,
      stockCount: 0,
    },
  ];

  const hydratedGuest = cartSyncSvc.hydrateCartDocsWithCatalog(
    loadedGuest.map((c) => ({
      productId: c.product_id,
      variantId: c.variant_id,
      quantity: c.quantity,
      addedAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-01T00:00:00Z',
    })),
    sampleCatalog
  );
  assert.strictEqual(hydratedGuest.length, 3);
  assert.strictEqual(hydratedGuest[0].selectedVariant.id, 'fv-1-500g');

  // Strict guest key isolation in DB helpers
  await dbSvc.saveAccountCartDB('guest', [{ productId: 'fv-1', quantity: 5 }]);
  assert.deepStrictEqual(await dbSvc.loadAccountCartDB('guest'), []);
  await dbSvc.saveCustomerAddressesDB('guest', [{ id: 'fake' }]);
  assert.deepStrictEqual(await dbSvc.loadCustomerAddressesDB('guest'), []);
  console.log('PASS Suite 2: Guest Cart Persistence, Variant Preservation & Guest Isolation');
  passed++;

  // Suite 3: Empty Guest Personal Addresses & Email Customer Auth (Firebase Left Aside)
  const initialAddresses = await dbSvc.getDeliveryAddressesDB();
  assert.strictEqual(initialAddresses.length, 0, 'Guests must never receive hardcoded addresses');

  const reg1 = await dbSvc.registerUserDB('Test Buyer', '9876500001', 'StrongPass123!', 'buyer@quickmart.test');
  assert.strictEqual(reg1.success, true);
  assert.strictEqual(reg1.user.email, 'buyer@quickmart.test');
  assert.strictEqual(reg1.user.role, 'user');

  const dupEmailReg = await dbSvc.registerUserDB('Another', '9876500002', 'StrongPass123!', 'buyer@quickmart.test');
  assert.strictEqual(dupEmailReg.success, false);

  const loginOk = await dbSvc.loginUserDB('buyer@quickmart.test', 'StrongPass123!');
  assert.strictEqual(loginOk.success, true);
  const loginFail = await dbSvc.loginUserDB('buyer@quickmart.test', 'WrongPass');
  assert.strictEqual(loginFail.success, false);
  // Guest cart must still exist after failed login!
  assert.strictEqual((await dbSvc.loadCartDB()).length, 3);
  console.log('PASS Suite 3: Guest Address Privacy & Non-Firebase Customer Auth');
  passed++;

  // Suite 4: Conflicting Account Cart Detection, Duplicate-Free Merge & Live Revalidation
  const guestCartForMerge = [
    {
      product: { ...sampleCatalog[0], price: 40 },
      selectedVariant: { id: 'fv-1-500g', name: '500 g', price: 40, stock: 12 },
      quantity: 2,
    },
    {
      product: { ...sampleCatalog[1], price: 68 },
      quantity: 6, // Exceeds live stock (4) -> should cap to 4
    },
    {
      product: { ...sampleCatalog[2], inStock: true, stockCount: 5 },
      quantity: 1, // Went out of stock -> should be removed
    },
  ];
  const existingAccountCart = [
    {
      product: { ...sampleCatalog[0], price: 45 },
      selectedVariant: { id: 'fv-1-500g', name: '500 g', price: 45, stock: 12 },
      quantity: 3, // Overlap with guest item!
    },
  ];

  assert.strictEqual(
    guestSvc.detectCartMergeConflict(guestCartForMerge, []).hasConflict,
    false,
    'Empty account cart should not prompt conflict'
  );
  const conflict = guestSvc.detectCartMergeConflict(guestCartForMerge, existingAccountCart);
  assert.strictEqual(conflict.hasConflict, true);
  assert.strictEqual(conflict.overlappingCount, 1);
  assert.strictEqual(conflict.overlappingProductNames[0], 'Fresh Organic Tomatoes');

  const couponHighMin = {
    code: 'SAVE100',
    discountType: 'fixed',
    discountValue: 100,
    minOrderValue: 1000,
    maxDiscount: 100,
    expiryDate: '2099-12-31T23:59:59Z',
    usageLimit: 100,
    usedCount: 0,
    isActive: true,
    isTestCoupon: true,
    description: 'Min 1000',
  };

  const revalReport = guestSvc.mergeAndRevalidateCarts({
    guestCart: guestCartForMerge,
    accountCart: existingAccountCart,
    strategy: 'dedupe_max',
    catalogProducts: sampleCatalog,
    appliedCoupon: couponHighMin,
  });

  // Dedupe max prevents accidental doubling (3 vs 2 -> keeps max 3, NOT 5!)
  const mergedTomato = revalReport.mergedCart.find((i) => i.product.id === 'fv-1');
  assert(mergedTomato && mergedTomato.quantity === 3, 'dedupe_max must prevent duplicate qty');
  assert.strictEqual(mergedTomato.selectedVariant.price, 45, 'Live variant price should update');
  assert.strictEqual(
    revalReport.mergedCart.find((i) => i.product.id === 'dairy-1').quantity,
    4,
    'Quantity exceeding live stock must be capped'
  );
  assert.strictEqual(revalReport.removedOutOfStock.length, 1);
  assert.strictEqual(revalReport.removedOutOfStock[0], 'Out of Stock Chips');
  assert.strictEqual(revalReport.quantityCapped.length, 1);
  assert.strictEqual(revalReport.validCoupon, null, 'Ineligible coupon after revalidation must clear');
  assert(revalReport.couponNotice);

  const combineReport = guestSvc.mergeAndRevalidateCarts({
    guestCart: guestCartForMerge,
    accountCart: existingAccountCart,
    strategy: 'combine',
    catalogProducts: sampleCatalog,
    appliedCoupon: null,
  });
  assert.strictEqual(
    combineReport.mergedCart.find((i) => i.product.id === 'fv-1').quantity,
    5,
    'combine strategy should sum distinct user choice cleanly'
  );
  console.log('PASS Suite 4: Cart Conflict Detection, Dedupe & Live Revalidation');
  passed++;

  // Suite 5: Session Expiration & Duplicate Order Reconciliation
  assert.strictEqual(guestSvc.isAuthSessionExpiredError(401, null), true);
  assert.strictEqual(guestSvc.isAuthSessionExpiredError(0, 'Session expired please log in'), true);
  assert.strictEqual(guestSvc.isAuthSessionExpiredError(400, 'Bad input'), false);

  const reconFound = guestSvc.reconcilePendingOrderAttempt('idem-checkout-999', [
    { id: 'ORD-101', idempotencyKey: 'idem-checkout-999', total: 200 },
  ]);
  assert.strictEqual(reconFound.alreadyCreated, true);
  assert.strictEqual(reconFound.existingOrder.id, 'ORD-101');
  const reconMissing = guestSvc.reconcilePendingOrderAttempt('idem-new-1', [
    { id: 'ORD-101', idempotencyKey: 'idem-checkout-999', total: 200 },
  ]);
  assert.strictEqual(reconMissing.alreadyCreated, false);
  console.log('PASS Suite 5: Session Expiration & Duplicate-Order Prevention');
  passed++;

  // Suite 6: Exact 5 Bottom Tabs & Strict Customer/Admin Separation
  const bottomNavSrc = readSrc('src/components/BottomNav.tsx');
  assert(/id:\s*'home'[\s\S]*?label:\s*'Home'/.test(bottomNavSrc));
  assert(/id:\s*'categories'[\s\S]*?label:\s*'Categories'/.test(bottomNavSrc));
  assert(/id:\s*'cart'[\s\S]*?label:\s*'Cart'/.test(bottomNavSrc));
  assert(/id:\s*'tracking'[\s\S]*?label:\s*'Live Track'/.test(bottomNavSrc));
  assert(/id:\s*'profile'[\s\S]*?label:\s*'Account'/.test(bottomNavSrc));

  const appCtxSrc = readSrc('src/context/AppContext.tsx');
  assert(appCtxSrc.includes('Administrative access is strictly separated and unavailable in the customer app.'));
  const appTsxSrc = readSrc('App.tsx');
  assert(!appTsxSrc.includes('AdminDashboard') && !appTsxSrc.includes('admin-dashboard'));
  console.log('PASS Suite 6: 5-Tab BottomNav Preserved & Customer/Admin Strictly Separated');
  passed++;

  console.log(`\nALL GUEST CHECKOUT AUTH SUITES PASSED (${passed}/6)`);
}

runTests().catch((err) => {
  console.error('TEST FAILURE:', err);
  process.exit(1);
});
