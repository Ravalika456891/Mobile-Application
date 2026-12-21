/**
 * QuickMart Checkout Single-Session Authentication & Draft Preservation Verification
 * Covers all 12 Mandatory Test Cases from the Repeated-Login Checkout Bug Report.
 *
 * Usage:
 *   node scripts/verify_checkout_auth_fix.js
 *   node scripts/verify_checkout_auth_fix.js --live
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..');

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

let mockFirebaseUser = {
  uid: 'fb_uid_quickmart_test_01',
  email: 'fb.customer@example.com',
  displayName: 'Firebase Customer',
  emailVerified: true,
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'react-native') {
    return { Platform: { OS: 'android' }, Alert: { alert: () => {} } };
  }
  if (request === '@react-native-firebase/auth') {
    return {
      getIdToken: async () => 'mock.firebase.id.token',
      createUserWithEmailAndPassword: async () => {},
      signInWithEmailAndPassword: async () => {},
      signOut: async () => {},
      onAuthStateChanged: () => () => {},
      sendEmailVerification: async () => {},
      sendPasswordResetEmail: async () => {},
      updateProfile: async () => {},
      reload: async () => {},
      getIdTokenResult: async () => ({ claims: {} }),
    };
  }
  if (request === '@react-native-firebase/firestore') {
    return { doc: () => ({}), getDoc: async () => ({}), serverTimestamp: () => new Date() };
  }
  if (request.startsWith('expo-') || request.startsWith('@react-native-firebase/')) {
    return {};
  }
  return origLoad.call(this, request, parent, isMain);
};

// Ensure Firebase mock resolves for getFirebaseAuth().currentUser
const firebaseSvc = require(path.join(repoRoot, 'src', 'services', 'firebase.ts'));
firebaseSvc.getFirebaseAuth = () => ({ currentUser: mockFirebaseUser });

const localStorageSvc = require(path.join(repoRoot, 'src', 'services', 'localStorageService.ts'));
const apiClient = require(path.join(repoRoot, 'src', 'services', 'apiClient.ts'));
const rzpSvc = require(path.join(repoRoot, 'src', 'services', 'razorpayService.ts'));
const { verifyFirebaseIdToken } = require(
  path.join(repoRoot, 'backend-api', 'dist', 'auth', 'firebase-token.util.js')
);

function signRs256Jwt(header, payload, privateKeyPem) {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKeyPem).toString('base64url');
  return `${h}.${p}.${sig}`;
}

async function runOfflineAndCryptoTests() {
  console.log('=== QuickMart Checkout Auth & Repeated-Login Fix Verification ===');

  // Test A: Backend RS256 Firebase ID Token verifier (quickmart-9d228)
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const certs = { 'kid-qm-1': publicKey };
  const nowSec = Math.floor(Date.now() / 1000);

  const validToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-qm-1', typ: 'JWT' },
    {
      aud: 'quickmart-9d228',
      iss: 'https://securetoken.google.com/quickmart-9d228',
      sub: 'uid_abc_123',
      email: 'Buyer@Example.com',
      email_verified: true,
      name: 'Ravi Buyer',
      iat: nowSec - 10,
      exp: nowSec + 3600,
      auth_time: nowSec - 10,
    },
    privateKey
  );
  const verified = await verifyFirebaseIdToken(validToken, { certsOverride: certs, nowSec });
  assert.strictEqual(verified.uid, 'uid_abc_123');
  assert.strictEqual(verified.email, 'buyer@example.com');
  assert.strictEqual(verified.isAdminClaim, false);

  const wrongAudToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-qm-1' },
    {
      aud: 'other-project',
      iss: 'https://securetoken.google.com/quickmart-9d228',
      sub: 'uid_abc_123',
      iat: nowSec - 10,
      exp: nowSec + 3600,
    },
    privateKey
  );
  await assert.rejects(() => verifyFirebaseIdToken(wrongAudToken, { certsOverride: certs, nowSec }), /audience/);

  const expiredToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-qm-1' },
    {
      aud: 'quickmart-9d228',
      iss: 'https://securetoken.google.com/quickmart-9d228',
      sub: 'uid_abc_123',
      iat: nowSec - 7200,
      exp: nowSec - 60,
    },
    privateKey
  );
  await assert.rejects(() => verifyFirebaseIdToken(expiredToken, { certsOverride: certs, nowSec }), /expired/);

  const adminClaimToken = signRs256Jwt(
    { alg: 'RS256', kid: 'kid-qm-1' },
    {
      aud: 'quickmart-9d228',
      iss: 'https://securetoken.google.com/quickmart-9d228',
      sub: 'uid_staff',
      admin: true,
      iat: nowSec - 10,
      exp: nowSec + 3600,
    },
    privateKey
  );
  const verifiedAdmin = await verifyFirebaseIdToken(adminClaimToken, { certsOverride: certs, nowSec });
  assert.strictEqual(verifiedAdmin.isAdminClaim, true);

  // Cert-fetch failure must throw FirebaseCertFetchError (mapped to HTTP 503, never 401 logout)
  const origFetchForCert = global.fetch;
  global.fetch = async () => new Response('Service Unavailable', { status: 503 });
  try {
    await assert.rejects(
      () => verifyFirebaseIdToken(validToken, { nowSec }),
      (err) => err && err.name === 'FirebaseCertFetchError'
    );
  } finally {
    global.fetch = origFetchForCert;
  }
  console.log('PASS Tests A: RS256 Firebase ID Token Verification & Claims Validation (quickmart-9d228)');

  // Test 9 & 10: Backend unavailable (status === 0) must NOT log out or call onSessionExpired!
  const prevApiUrl = process.env.EXPO_PUBLIC_API_BASE_URL;
  const origFetch = global.fetch;
  process.env.EXPO_PUBLIC_API_BASE_URL = 'http://127.0.0.1:4000/api/v1';
  await localStorageSvc.clearAuthTokensSecure();
  global.fetch = async () => {
    throw new Error('connect ECONNREFUSED 127.0.0.1:4000');
  };

  let sessionExpiredTriggered = false;
  let resultState = null;
  const flowRes = await rzpSvc.startRazorpayStandardCheckoutFlow({
    customerKey: 'fb_uid_quickmart_test_01',
    addressSnapshot: {
      addressId: 'addr_local_1',
      userId: 'fb_uid_quickmart_test_01',
      customerName: 'Firebase Customer',
      phoneNumber: '+919876543210',
      addressType: 'home',
      houseNumber: '12',
      buildingName: 'Residency',
      street: 'MG Road',
      locality: 'Bengaluru',
      landmark: '',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      country: 'India',
      latitude: null,
      longitude: null,
      isDefault: true,
      createdAt: '',
      updatedAt: '',
    },
    deliveryInstructions: 'Leave at door',
    paymentMethod: 'UPI',
    idempotencyKey: 'idem-offline-check-1',
    cartItems: [{ productId: 'cafe-01', variantId: 'cafe-01', quantity: 1 }],
    customerName: 'Firebase Customer',
    customerEmail: 'fb.customer@example.com',
    customerPhone: '+919876543210',
    onSessionExpired: () => {
      sessionExpiredTriggered = true;
    },
    onPaymentVerified: () => {},
    onStateTransition: (st) => {
      resultState = st;
    },
  });

  assert.strictEqual(sessionExpiredTriggered, false, 'Test 10: Backend unreachable MUST NOT trigger session expired / login redirect');
  assert.strictEqual(flowRes.sessionExpired, false);
  assert.strictEqual(flowRes.canSafeRetry, true);
  assert(flowRes.title.includes('Unavailable'), `Expected connection error title, got ${flowRes.title}`);

  // Test Firebase bridge success -> syncs address + creates order without calling onSessionExpired
  mockFirebaseUser = { uid: 'fb_uid_2', email: 'fb2@example.com', displayName: 'FB2', emailVerified: true };
  let exchanged = false;
  let createdOrderCalled = false;
  let expiredWhenValid = false;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.endsWith('/auth/firebase/exchange')) {
      exchanged = true;
      return new Response(
        JSON.stringify({ accessToken: 'jwt.access.fb', refreshToken: 'jwt.refresh.fb', portal: 'customer' }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.endsWith('/customers/me/addresses')) {
      return new Response(JSON.stringify([{ id: '11111111-1111-4111-8111-111111111111', postalCode: '560001', houseLine: '12' }]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (u.endsWith('/orders')) {
      createdOrderCalled = true;
      return new Response(
        JSON.stringify({ order: { id: '22222222-2222-4222-8222-222222222222', orderNumber: 'QM-TEST-1', totalPaise: 15000 } }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (u.endsWith('/payments/razorpay/order')) {
      return new Response(
        JSON.stringify({
          gatewayOrderId: 'order_qm_mock_1',
          orderId: '22222222-2222-4222-8222-222222222222',
          orderNumber: 'QM-TEST-1',
          amountPaise: 15000,
          currency: 'INR',
          keyId: 'rzp_test_placeholder',
          isTestMode: true,
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  await rzpSvc.startRazorpayStandardCheckoutFlow({
    customerKey: 'fb_uid_2',
    addressSnapshot: {
      addressId: 'addr_local_non_uuid',
      userId: 'fb_uid_2',
      customerName: 'FB2',
      phoneNumber: '+919876543210',
      addressType: 'home',
      houseNumber: '12',
      streetAddress: 'MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      isDefault: true,
    },
    deliveryInstructions: 'Leave at door',
    paymentMethod: 'UPI',
    idempotencyKey: 'idem-fb-bridge-1',
    cartItems: [{ productId: 'cafe-01', variantId: 'cafe-01', quantity: 1 }],
    customerName: 'FB2',
    customerEmail: 'fb2@example.com',
    customerPhone: '+919876543210',
    onSessionExpired: () => {
      expiredWhenValid = true;
    },
    onPaymentVerified: () => {},
    onStateTransition: () => {},
  });
  assert.strictEqual(exchanged, true, 'Firebase ID token must exchange silently for backend JWT');
  assert.strictEqual(createdOrderCalled, true, 'Order must proceed cleanly after Firebase->backend exchange');
  assert.strictEqual(expiredWhenValid, false, 'Authenticated Firebase checkout must NEVER trigger login prompt');

  // Test HTTP 503 on /auth/firebase/exchange must NOT trigger onSessionExpired / logout
  await localStorageSvc.clearAuthTokensSecure();
  global.fetch = async () => new Response(JSON.stringify({ message: 'Auth key service temporarily unavailable' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  });
  let expiredOn503 = false;
  const res503 = await rzpSvc.startRazorpayStandardCheckoutFlow({
    customerKey: 'fb_uid_2',
    addressSnapshot: {
      addressId: 'addr_local_non_uuid',
      userId: 'fb_uid_2',
      customerName: 'FB2',
      phoneNumber: '+919876543210',
      addressType: 'home',
      houseNumber: '12',
      streetAddress: 'MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      isDefault: true,
    },
    deliveryInstructions: 'Leave at door',
    paymentMethod: 'UPI',
    idempotencyKey: 'idem-503-bridge-1',
    cartItems: [{ productId: 'cafe-01', variantId: 'cafe-01', quantity: 1 }],
    customerName: 'FB2',
    customerEmail: 'fb2@example.com',
    customerPhone: '+919876543210',
    onSessionExpired: () => {
      expiredOn503 = true;
    },
    onPaymentVerified: () => {},
    onStateTransition: () => {},
  });
  assert.strictEqual(expiredOn503, false, 'HTTP 503 during Firebase exchange MUST NOT trigger session expired / login redirect');
  assert.strictEqual(res503.sessionExpired, false);
  assert.strictEqual(res503.canSafeRetry, true);

  await localStorageSvc.clearAuthTokensSecure();
  global.fetch = origFetch;
  if (prevApiUrl === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
  else process.env.EXPO_PUBLIC_API_BASE_URL = prevApiUrl;

  // Source guards for Test 7, 8 & 9: authInitializing barrier, non-sensitive PendingCheckoutDraft, hoisted apiClient & COD safety
  const appSrc = fs.readFileSync(path.join(repoRoot, 'App.tsx'), 'utf8');
  assert(appSrc.includes('if (authInitializing) return;'), 'App.tsx must wait for authInitializing before protected redirects');
  const checkoutSrc = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'CheckoutModal.tsx'), 'utf8');
  assert(checkoutSrc.includes('if (checkoutModalVisible && authInitializing)'), 'CheckoutModal must wait for authInitializing');
  assert(checkoutSrc.includes('pendingCheckoutDraft'), 'CheckoutModal must restore preserved PendingCheckoutDraft');
  const apiSrc = fs.readFileSync(path.join(repoRoot, 'src', 'services', 'apiClient.ts'), 'utf8');
  assert(apiSrc.includes('async function executeApiFetch('), 'apiClient must hoist executeApiFetch outside apiRequest to avoid minifier shadowing');
  const orderBackendSrc = fs.readFileSync(path.join(repoRoot, 'src', 'services', 'orderBackendService.ts'), 'utf8');
  assert(orderBackendSrc.includes('EXPO_PUBLIC_USE_FIREBASE_FUNCTIONS'), 'orderBackendService must gate callable behind EXPO_PUBLIC_USE_FIREBASE_FUNCTIONS');
  const ctxSrc = fs.readFileSync(path.join(repoRoot, 'src', 'context', 'AppContext.tsx'), 'utf8');
  assert(ctxSrc.includes('initDone && firebaseAuthChecked'), 'AppContext must wait for both init() and Firebase listener before finishing authInitializing');
  assert(ctxSrc.includes('saveSessionDB(user)'), 'completeCustomerPostAuth must persist user session via saveSessionDB');
  assert(!ctxSrc.includes("authProviderRef.current === 'firebase' || authProviderRef.current === 'none'"), 'Firebase null event must never wipe in-flight none/backend session');
  assert(!/PendingCheckoutDraft\s*=\s*\{[^}]*(cvv|pin|password)/i.test(ctxSrc), 'PendingCheckoutDraft must never store CVV/PIN/password');

  console.log('PASS Tests B: Backend Offline No-Logout, Firebase Exchange Bridge, Init Barrier & Draft Preservation');
}

async function runLiveCheckoutAuthTests() {
  const baseUrl = 'http://localhost:4000/api/v1';
  const reqJson = async (p, opts = {}) => {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(apiClient.buildApiUrl(baseUrl, p), {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };

  // Test 1 & 11: Guest order/checkout/payment API requests rejected (401)
  for (const [method, ep, body] of [
    ['POST', '/checkout/preview', { items: [{ variantId: 'cafe-01', quantity: 1 }], addressId: 'a1', deliveryType: 'standard' }],
    ['POST', '/orders', { items: [{ variantId: 'cafe-01', quantity: 1 }], addressId: 'a1', deliveryType: 'standard', paymentMethod: 'UPI' }],
    ['POST', '/payments/razorpay/order', { orderId: '00000000-0000-0000-0000-000000000001' }],
  ]) {
    const g = await reqJson(ep, { method, body });
    assert.strictEqual(g.status, 401, `Test 11: Guest must receive 401 on ${method} ${ep}`);
  }

  // Test 2–8, 12: Register -> Login -> Address -> Client productId 'cafe-01' checkout -> Razorpay Test order -> Refresh -> Cleanup
  const stamp = Date.now().toString();
  const phone = `+9198${stamp.slice(-8)}`;
  const email = `checkout.auth.${stamp}@example.com`;
  const pass = 'QuickMart@2026';

  const reg = await reqJson('/auth/register', {
    method: 'POST',
    body: { fullName: 'Checkout Flow Tester', email, phoneE164: phone, password: pass },
  });
  assert.strictEqual(reg.status, 201);
  assert(reg.data.accessToken && reg.data.portal === 'customer');

  const login = await reqJson('/auth/customer/login', {
    method: 'POST',
    body: { email, password: pass },
  });
  assert.strictEqual(login.status, 201);
  const accessToken = login.data.accessToken;
  const refreshToken = login.data.refreshToken;

  // Test 7 & 8: Restart / Browser Refresh restoration (/auth/me & /auth/refresh)
  const me = await reqJson('/auth/me', { token: accessToken });
  assert.strictEqual(me.status, 200);
  const ref = await reqJson('/auth/refresh', { method: 'POST', body: { refreshToken } });
  assert.strictEqual(ref.status, 201);
  const activeToken = ref.data.accessToken;

  // Test 4: Address selection / creation
  const addr = await reqJson('/customers/me/addresses', {
    method: 'POST',
    token: activeToken,
    body: {
      labelType: 'home',
      contactName: 'Checkout Flow Tester',
      phoneNumber: phone,
      houseLine: '402',
      streetLine: 'Indiranagar 100ft Rd',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560001',
      isDefault: true,
    },
  });
  assert.strictEqual(addr.status, 201);

  // Test 5 & 6: Order checkout using client productId ('cafe-01'!) resolved authoritatively on server + Razorpay Test Mode
  const idemKey = `chk-auth-${stamp}`;
  const orderRes = await reqJson('/orders', {
    method: 'POST',
    token: activeToken,
    headers: { 'Idempotency-Key': idemKey },
    body: {
      items: [{ variantId: 'cafe-01', quantity: 1 }],
      addressId: addr.data.id,
      deliveryType: 'standard',
      paymentMethod: 'UPI',
    },
  });
  assert.strictEqual(orderRes.status, 201, `Expected 201 creating order with client productId cafe-01: ${JSON.stringify(orderRes.data)}`);
  const orderId = orderRes.data.order.id;

  // Test 12: Duplicate submission with same Idempotency-Key deduplicates cleanly
  const dupOrder = await reqJson('/orders', {
    method: 'POST',
    token: activeToken,
    headers: { 'Idempotency-Key': idemKey },
    body: {
      items: [{ variantId: 'cafe-01', quantity: 1 }],
      addressId: addr.data.id,
      deliveryType: 'standard',
      paymentMethod: 'UPI',
    },
  });
  assert.strictEqual(dupOrder.status, 201);
  assert.strictEqual(dupOrder.data.deduplicated, true);

  const payIntent = await reqJson('/payments/razorpay/order', {
    method: 'POST',
    token: activeToken,
    body: { orderId },
  });
  assert.strictEqual(payIntent.status, 201);
  assert.strictEqual(payIntent.data.isTestMode, true);

  // COD order creation via authenticated backend + Idempotency-Key deduplication
  const codIdemKey = `chk-cod-${stamp}`;
  const codOrderRes = await reqJson('/orders', {
    method: 'POST',
    token: activeToken,
    headers: { 'Idempotency-Key': codIdemKey },
    body: {
      items: [{ variantId: 'cafe-01', quantity: 1 }],
      addressId: addr.data.id,
      deliveryType: 'standard',
      paymentMethod: 'COD',
    },
  });
  assert.strictEqual(codOrderRes.status, 201, `Expected 201 on COD order: ${JSON.stringify(codOrderRes.data)}`);
  const codOrderId = codOrderRes.data.order.id;
  const dupCodOrder = await reqJson('/orders', {
    method: 'POST',
    token: activeToken,
    headers: { 'Idempotency-Key': codIdemKey },
    body: {
      items: [{ variantId: 'cafe-01', quantity: 1 }],
      addressId: addr.data.id,
      deliveryType: 'standard',
      paymentMethod: 'COD',
    },
  });
  assert.strictEqual(dupCodOrder.status, 201);
  assert.strictEqual(dupCodOrder.data.deduplicated, true);

  // Invalid Firebase exchange token rejected cleanly with 401
  const badFbExchange = await reqJson('/auth/firebase/exchange', {
    method: 'POST',
    body: { idToken: 'invalid.jwt.token' },
  });
  assert.strictEqual(badFbExchange.status, 401);

  // Cancel test orders & clean up test customer
  await reqJson(`/orders/${codOrderId}/cancel`, {
    method: 'POST',
    token: activeToken,
    body: { reason: 'qa-cleanup-cod' },
  });
  await reqJson(`/orders/${orderId}/cancel`, {
    method: 'POST',
    token: activeToken,
    body: { reason: 'qa-cleanup' },
  });
  const del = await reqJson('/customers/me', {
    method: 'DELETE',
    token: activeToken,
    body: { password: pass, reason: 'checkout-auth-qa-cleanup' },
  });
  assert.strictEqual(del.status, 200);

  console.log('PASS Tests C: Live All-12 Checkout Auth Scenarios, Client SKU Resolution, Refresh & Cleanup Verified');
}

async function main() {
  await runOfflineAndCryptoTests();
  if (process.argv.includes('--live')) {
    await runLiveCheckoutAuthTests();
  } else {
    console.log('SKIPPED Live Checkout Auth HTTP suite (pass --live to execute against http://localhost:4000/api/v1).');
  }
  console.log('\nALL CHECKOUT AUTH FIX TESTS PASSED.');
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
