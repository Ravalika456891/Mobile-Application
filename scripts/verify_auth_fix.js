/**
 * QuickMart Critical Authentication Fix Verification Suite
 *
 * Run without `--live` for sandboxed static + unit checks.
 * Run with `--live` to execute full E2E checks against running NestJS + PostgreSQL backend on http://localhost:4000.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ts = require('typescript');

const repoRoot = path.resolve(__dirname, '..');
const runLive = process.argv.includes('--live');

const loadTsModule = (relPath, customRequire = null) => {
  const fullPath = path.join(repoRoot, relPath);
  const src = fs.readFileSync(fullPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: fullPath,
  }).outputText;

  const mod = { exports: {} };
  const fn = new vm.Script(
    `(function(exports, require, module, __filename, __dirname) {\n${transpiled}\n})`,
    { filename: fullPath }
  ).runInThisContext();

  fn(mod.exports, customRequire || require, mod, fullPath, path.dirname(fullPath));
  return mod.exports;
};

const main = async () => {
  console.log('=== QuickMart Authentication Issue Fix Verification ===');

  // Suite 1: API URL normalization prevents double /api/v1/api/v1
  const apiClientMod = loadTsModule('src/services/apiClient.ts', (id) => {
    if (id === './localStorageService') {
      return {
        clearAuthTokensSecure: async () => {},
        getAuthTokensSecure: async () => ({ accessToken: null, refreshToken: null }),
        saveAuthTokensSecure: async () => {},
      };
    }
    return require(id);
  });

  assert.strictEqual(apiClientMod.normalizeApiBaseUrl('http://localhost:4000/api/v1'), 'http://localhost:4000');
  assert.strictEqual(apiClientMod.normalizeApiBaseUrl('https://api.quickmart.in/'), 'https://api.quickmart.in');
  assert.strictEqual(apiClientMod.normalizeApiBaseUrl(''), null);
  assert.strictEqual(
    apiClientMod.buildApiUrl('http://localhost:4000/api/v1', '/auth/register'),
    'http://localhost:4000/api/v1/auth/register'
  );
  assert.strictEqual(
    apiClientMod.buildApiUrl('http://localhost:4000/', 'auth/customer/login'),
    'http://localhost:4000/api/v1/auth/customer/login'
  );
  console.log('PASS Suite 1: API Base URL Normalization & Endpoints Verified');

  // Suite 2: Customer UI Copy, Password Policy, Hidden Passwords & No Unverified Badges
  const registerSrc = fs.readFileSync(path.join(repoRoot, 'src/screens/RegisterScreen.tsx'), 'utf8');
  const loginSrc = fs.readFileSync(path.join(repoRoot, 'src/screens/LoginScreen.tsx'), 'utf8');
  const profileSrc = fs.readFileSync(path.join(repoRoot, 'src/screens/ProfileScreen.tsx'), 'utf8');
  const trackingSrc = fs.readFileSync(path.join(repoRoot, 'src/screens/TrackingScreen.tsx'), 'utf8');
  const authSvcSrc = fs.readFileSync(path.join(repoRoot, 'src/services/authService.ts'), 'utf8');

  assert(
    registerSrc.includes('Create your QuickMart account and enjoy a smarter shopping experience.'),
    'RegisterScreen must show approved QuickMart subtitle'
  );
  assert(
    !registerSrc.includes('Sign up with Firebase'),
    'RegisterScreen must not contain Firebase signup subtitle'
  );
  // Checkmark-circle allowed ONLY inside the Terms checkbox; never on mobile/email fields
  const checkmarkMatches = registerSrc.match(/name="checkmark-circle"/g) || [];
  assert.strictEqual(
    checkmarkMatches.length,
    1,
    `Expected only 1 checkmark-circle in RegisterScreen (Terms checkbox), found ${checkmarkMatches.length}`
  );
  assert(registerSrc.includes('validateStrongPassword(password)'), 'RegisterScreen must validate strong password');
  assert(registerSrc.includes('useState(false)') && registerSrc.includes('secureTextEntry={!showPassword}'), 'RegisterScreen passwords must stay hidden by default');
  assert(loginSrc.includes('secureTextEntry={!showPassword}'), 'LoginScreen password must stay hidden by default');
  assert(!loginSrc.includes('mapFirebaseAuthError'), 'LoginScreen should not expose Firebase error mapper');

  for (const [name, content] of [
    ['RegisterScreen.tsx', registerSrc],
    ['LoginScreen.tsx', loginSrc],
    ['ProfileScreen.tsx', profileSrc],
    ['TrackingScreen.tsx', trackingSrc],
  ]) {
    assert(
      !/Firebase|PostgreSQL|SQLite|Cloud Firestore|Firestore/i.test(content),
      `${name} still exposes internal technical brand/stack text to customers`
    );
  }
  assert(
    !authSvcSrc.includes('Firebase Console') && !authSvcSrc.includes('Firebase Blaze'),
    'authService.ts error strings must not expose Firebase Console or Blaze plan details'
  );
  console.log('PASS Suite 2: Customer UI Sanitization, Subtitle, Policy & Hidden Passwords Verified');

  // Suite 3: AppContext, Auth Decoupling, SecureStore Resilience & Firebase Config Preservation
  const appCtxSrc = fs.readFileSync(path.join(repoRoot, 'src/context/AppContext.tsx'), 'utf8');
  const dbSrc = fs.readFileSync(path.join(repoRoot, 'src/services/database.ts'), 'utf8');
  const lsSrc = fs.readFileSync(path.join(repoRoot, 'src/services/localStorageService.ts'), 'utf8');

  assert(appCtxSrc.includes('QuickMartBackendApi.getMe()'), 'AppContext must restore sessions via GET /auth/me');
  assert(appCtxSrc.includes('QuickMartBackendApi.logout('), 'AppContext logout must revoke refresh token');
  assert(appCtxSrc.includes('emailVerified: Boolean(u.emailVerified)'), 'AppContext must not hardcode emailVerified: true');
  assert(appCtxSrc.includes('hasNativeFirebase'), 'AppContext must gate Firebase fallback strictly to native when available');
  assert(appCtxSrc.includes('finalizeCartMergeAndProceed'), 'AppContext must isolate post-auth cart merge failures cleanly');
  assert(authSvcSrc.includes('Firestore profile backfill deferred'), 'authService.ts must decouple Firestore write failures from Firebase login');
  assert(lsSrc.includes('SecureStore save warning'), 'localStorageService.ts must wrap SecureStore writes in try/catch');
  assert(dbSrc.includes('LOCAL_USERS_KEY') && dbSrc.includes('LOCAL_SESSION_KEY'), 'database.ts must persist local fallback users & session');

  for (const fbPath of [
    'google-services.json',
    'android/app/google-services.json',
    'src/services/firebase.ts',
    'firebase.json',
  ]) {
    assert(fs.existsSync(path.join(repoRoot, fbPath)), `Firebase config file must remain intact: ${fbPath}`);
  }
  console.log('PASS Suite 3: Centralized Auth Wiring, Persistence & Config Preservation Verified');

  if (!runLive) {
    console.log('\nSKIPPED Live Backend E2E (pass --live to run HTTP checks against http://localhost:4000/api/v1).');
    return;
  }

  // Suite 4: Live End-to-End Authentication & Guest Restriction Verification against NestJS + PostgreSQL
  const baseUrl = 'http://localhost:4000/api/v1';
  const reqJson = async (p, opts = {}) => {
    const url = apiClientMod.buildApiUrl(baseUrl, p);
    const headers = { 'Content-Type': 'application/json' };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return { status: res.status, data };
  };

  // 4A. Mandatory Guest Restrictions (401 without auth)
  const guestOrderCreate = await reqJson('/orders', {
    method: 'POST',
    body: { items: [], addressId: '00000000-0000-0000-0000-000000000001' },
  });
  assert.strictEqual(guestOrderCreate.status, 401, 'Guest must be blocked from POST /orders');
  const guestOrdersList = await reqJson('/orders');
  assert.strictEqual(guestOrdersList.status, 401, 'Guest must be blocked from GET /orders');
  const guestPaymentInit = await reqJson('/payments/razorpay/order', {
    method: 'POST',
    body: { orderId: '00000000-0000-0000-0000-000000000001' },
  });
  assert.strictEqual(guestPaymentInit.status, 401, 'Guest must be blocked from initiating payments');

  // 4B. Input Validation + New Customer Registration
  const stamp = Date.now().toString();
  const suffix = stamp.slice(-8);
  const testEmail = `auth.verify.${stamp}@example.com`;
  const testPhone = `+9198${suffix}`;
  const initialPass = 'QuickMart@2026';
  const updatedPass = 'QuickMart#2027';

  const weakReg = await reqJson('/auth/register', {
    method: 'POST',
    body: { fullName: 'Test Customer', email: testEmail, phoneE164: testPhone, password: 'weak' },
  });
  assert.strictEqual(weakReg.status, 400, 'Weak password registration must return 400');

  const badPhoneReg = await reqJson('/auth/register', {
    method: 'POST',
    body: { fullName: 'Test Customer', email: testEmail, phoneE164: '+911234567890', password: initialPass },
  });
  assert.strictEqual(badPhoneReg.status, 400, 'Invalid mobile registration must return 400');

  const regRes = await reqJson('/auth/register', {
    method: 'POST',
    body: { fullName: 'Auth Fix Customer', email: testEmail, phoneE164: testPhone, password: initialPass },
  });
  assert.strictEqual(regRes.status, 201, `Expected 201 on registration, got ${regRes.status}: ${JSON.stringify(regRes.data)}`);
  assert.strictEqual(regRes.data.portal, 'customer');
  assert(regRes.data.accessToken && regRes.data.refreshToken, 'Registration must issue JWT access + refresh tokens');

  // 4C. Duplicate email and duplicate mobile rejection
  const dupEmailRes = await reqJson('/auth/register', {
    method: 'POST',
    body: { fullName: 'Dup Email', email: testEmail, phoneE164: `+9197${suffix}`, password: initialPass },
  });
  assert.strictEqual(dupEmailRes.status, 409, 'Duplicate email must return 409');

  const dupPhoneRes = await reqJson('/auth/register', {
    method: 'POST',
    body: { fullName: 'Dup Phone', email: `other.${stamp}@example.com`, phoneE164: testPhone, password: initialPass },
  });
  assert.strictEqual(dupPhoneRes.status, 409, 'Duplicate mobile must return 409');

  // 4D. Login (Wrong password -> 401, Correct -> 201 + tokens)
  const badLogin = await reqJson('/auth/customer/login', {
    method: 'POST',
    body: { email: testEmail, password: 'WrongPassword@1' },
  });
  assert.strictEqual(badLogin.status, 401, 'Invalid password login must return 401');

  const loginRes = await reqJson('/auth/customer/login', {
    method: 'POST',
    body: { email: testEmail, password: initialPass },
  });
  assert.strictEqual(loginRes.status, 201, `Valid login failed: ${loginRes.status}`);
  assert.strictEqual(loginRes.data.portal, 'customer');

  // 4E. Session persistence (GET /auth/me) & Refresh Rotation
  const meRes = await reqJson('/auth/me', { token: loginRes.data.accessToken });
  assert.strictEqual(meRes.status, 200, 'GET /auth/me must verify active customer session');
  assert.strictEqual(meRes.data.email, testEmail);

  const refreshRes = await reqJson('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: loginRes.data.refreshToken },
  });
  assert.strictEqual(refreshRes.status, 201, 'POST /auth/refresh must rotate tokens');
  assert(refreshRes.data.refreshToken && refreshRes.data.refreshToken !== loginRes.data.refreshToken);

  // 4F. Forgot Password & Reset Password Flow
  const unknownForgot = await reqJson('/auth/forgot-password', {
    method: 'POST',
    body: { email: `nonexistent.${stamp}@example.com` },
  });
  assert.strictEqual(unknownForgot.status, 201);
  assert.strictEqual(unknownForgot.data.requested, true);
  assert(!unknownForgot.data.devResetToken, 'Unknown email must not emit reset token');

  const forgotRes = await reqJson('/auth/forgot-password', {
    method: 'POST',
    body: { email: testEmail },
  });
  assert.strictEqual(forgotRes.status, 201);
  assert.strictEqual(forgotRes.data.requested, true);
  assert(forgotRes.data.devResetToken, 'Development environment should provide single-use devResetToken for automated testing');

  const badReset = await reqJson('/auth/reset-password', {
    method: 'POST',
    body: { token: 'invalid-token', newPassword: updatedPass },
  });
  assert.strictEqual(badReset.status, 400, 'Invalid reset token must return 400');

  const resetRes = await reqJson('/auth/reset-password', {
    method: 'POST',
    body: { token: forgotRes.data.devResetToken, newPassword: updatedPass },
  });
  assert.strictEqual(resetRes.status, 201);
  assert.strictEqual(resetRes.data.reset, true);

  const replayReset = await reqJson('/auth/reset-password', {
    method: 'POST',
    body: { token: forgotRes.data.devResetToken, newPassword: updatedPass },
  });
  assert.strictEqual(replayReset.status, 400, 'Reset token must be single-use');

  const oldPassLogin = await reqJson('/auth/customer/login', {
    method: 'POST',
    body: { email: testEmail, password: initialPass },
  });
  assert.strictEqual(oldPassLogin.status, 401, 'Old password must fail after reset');

  const newPassLogin = await reqJson('/auth/customer/login', {
    method: 'POST',
    body: { email: testEmail, password: updatedPass },
  });
  assert.strictEqual(newPassLogin.status, 201, 'Updated password login must succeed');

  // 4G. Logout & Refresh Token Revocation
  const logoutRes = await reqJson('/auth/logout', {
    method: 'POST',
    token: newPassLogin.data.accessToken,
    body: { refreshToken: newPassLogin.data.refreshToken },
  });
  assert.strictEqual(logoutRes.status, 201);
  assert.strictEqual(logoutRes.data.loggedOut, true);

  const revokedRefresh = await reqJson('/auth/refresh', {
    method: 'POST',
    body: { refreshToken: newPassLogin.data.refreshToken },
  });
  assert.strictEqual(revokedRefresh.status, 401, 'Logged out refresh token must be rejected');

  // 4H. Clean up temporary E2E test customer record
  const reloginCleanup = await reqJson('/auth/customer/login', {
    method: 'POST',
    body: { email: testEmail, password: updatedPass },
  });
  assert.strictEqual(reloginCleanup.status, 201);
  const cleanupRes = await reqJson('/customers/me', {
    method: 'DELETE',
    token: reloginCleanup.data.accessToken,
    body: { password: updatedPass, reason: 'auth-e2e-test-cleanup' },
  });
  assert.strictEqual(cleanupRes.status, 200);
  assert.strictEqual(cleanupRes.data.deleted, true);

  console.log('PASS Suite 4: Live NestJS + PostgreSQL E2E Auth, Reset, Logout, Guest Guard & Cleanup Verified');
  console.log('\nALL CRITICAL AUTH FIX SUITES PASSED.');
};

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
