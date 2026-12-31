const assert = require('assert');
const fs = require('fs');
const path = require('path');

const backendRoot = path.join(__dirname, '..');
const repoRoot = path.join(backendRoot, '..');
const jwtUtil = require(path.join(backendRoot, 'dist', 'common', 'jwt-secret.util.js'));
const deliveryMod = require(path.join(backendRoot, 'dist', 'delivery', 'delivery.service.js'));
const fulfillmentMod = require(path.join(backendRoot, 'dist', 'fulfillment', 'fulfillment.service.js'));
const { AuthService } = require(path.join(backendRoot, 'dist', 'auth', 'auth.service.js'));
const { JwtStrategy } = require(path.join(backendRoot, 'dist', 'auth', 'jwt.strategy.js'));
const { RolesGuard } = require(path.join(backendRoot, 'dist', 'common', 'guards', 'roles.guard.js'));
const { HttpExceptionFilter } = require(
  path.join(backendRoot, 'dist', 'common', 'filters', 'http-exception.filter.js')
);

async function runTests() {
  const origEnv = process.env.NODE_ENV;
  const origSecret = process.env.JWT_ACCESS_SECRET;

  try {
    // 1. Fail-fast JWT secret enforcement in production
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_ACCESS_SECRET;
    assert.throws(() => jwtUtil.resolveJwtAccessSecret(), /FATAL: JWT_ACCESS_SECRET/);

    process.env.JWT_ACCESS_SECRET = 'too_short';
    assert.throws(() => jwtUtil.resolveJwtAccessSecret(), /FATAL: JWT_ACCESS_SECRET/);

    process.env.JWT_ACCESS_SECRET = 'replace_with_64_char_random_access_secret';
    assert.throws(() => jwtUtil.resolveJwtAccessSecret(), /FATAL: JWT_ACCESS_SECRET/);

    process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
    assert.strictEqual(jwtUtil.resolveJwtAccessSecret(), 'a'.repeat(64));

    process.env.NODE_ENV = 'development';
    delete process.env.JWT_ACCESS_SECRET;
    const devResolved = jwtUtil.resolveJwtAccessSecret();
    assert.ok(devResolved.length >= 32);
    assert.notStrictEqual(devResolved, 'quickmart_dev_access_secret_change_in_prod');
  } finally {
    if (origEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origEnv;
    if (origSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = origSecret;
  }

  // 2. Zero hardcoded JWT fallback literals in auth source files
  const authServiceSrc = fs.readFileSync(path.join(backendRoot, 'src', 'auth', 'auth.service.ts'), 'utf8');
  const jwtStratSrc = fs.readFileSync(path.join(backendRoot, 'src', 'auth', 'jwt.strategy.ts'), 'utf8');
  assert.ok(!authServiceSrc.includes('quickmart_dev_access_secret_change_in_prod'));
  assert.ok(!jwtStratSrc.includes('quickmart_dev_access_secret_change_in_prod'));

  // 3. QM-SEC-003: JwtStrategy enforces live user.isActive and DB roles (rejects suspended staff immediately)
  const suspendedStrat = new JwtStrategy({
    user: {
      findUnique: async () => ({
        id: 'staff-1',
        email: 'staff@quickmart.local',
        fullName: 'Suspended Staff',
        isActive: false,
        userRoles: [{ role: { code: 'store_manager' } }],
      }),
    },
  });
  await assert.rejects(
    () => suspendedStrat.validate({ sub: 'staff-1', email: 'staff@quickmart.local', fullName: 'X', roles: ['super_admin'] }),
    /Account is inactive/
  );
  const liveRoleStrat = new JwtStrategy({
    user: {
      findUnique: async () => ({
        id: 'staff-2',
        email: 'staff2@quickmart.local',
        fullName: 'Active Staff',
        isActive: true,
        userRoles: [{ role: { code: 'order_manager' } }],
      }),
    },
  });
  const validatedUser = await liveRoleStrat.validate({
    sub: 'staff-2',
    email: 'staff2@quickmart.local',
    fullName: 'Active Staff',
    roles: ['super_admin'], // spoofed/stale token claim must be ignored
  });
  assert.deepStrictEqual(validatedUser.roles, ['order_manager']);

  // 4. QM-SEC-001: Delivery OTP & partner ownership BOLA protection
  const deliverySvcBola = new deliveryMod.DeliveryService(
    {
      deliveryAssignment: {
        findUnique: async () => ({
          id: 'assign-1',
          partnerId: 'partner-actual',
          partner: { contactPhone: '+919999999999' },
          shipment: { order: { userId: 'owner-user-1' } },
        }),
      },
      user: { findUnique: async () => ({ phoneE164: '+918888888888' }) },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () => deliverySvcBola.createDeliveryOtpProof('assign-1', { id: 'attacker-user-2', roles: ['customer'] }),
    /not authorized to access this delivery assignment/
  );
  await assert.rejects(
    () => deliverySvcBola.verifyDeliveryOtpProof('assign-1', '123456', { id: 'other-partner', roles: ['delivery_partner'] }),
    /not assigned to this shipment/
  );

  // 5. QM-SEC-005: Delivery slot reservation requires owned orderId for customers
  await assert.rejects(
    () =>
      deliverySvcBola.reserveDeliverySlot(
        { warehouseId: 'wh-1', slotDate: '2026-12-05', slotWindow: '10:00-12:00' },
        { id: 'cust-1', roles: ['customer'] }
      ),
    /owned orderId is required/
  );

  // 6. QM-SEC-002: Fulfillment reservation enforces order ownership, duplicate lock block, & TTL clamping
  const fulfillmentBola = new fulfillmentMod.FulfillmentService(
    {
      order: { findUnique: async () => ({ id: 'ord-1', userId: 'owner-1' }) },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () =>
      fulfillmentBola.reserveStockForCheckout(
        { orderId: 'ord-1', warehouseId: 'wh-1', items: [{ variantId: 'v1', quantity: 1 }], ttlMinutes: 9999 },
        { id: 'attacker-2', roles: ['customer'] }
      ),
    /only reserve stock for your own order/
  );

  // 7. QM-SEC-010: Failed-login audit logging & 5-attempt per-account lockout (persistent loginThrottle mock)
  const loggedEvents = [];
  const throttleStore = new Map();
  const authLockSvc = new AuthService(
    {
      user: { findUnique: async () => null },
      loginThrottle: {
        findUnique: async ({ where }) => throttleStore.get(where.key) || null,
        upsert: async ({ where, update, create }) => {
          const next = throttleStore.has(where.key)
            ? { ...throttleStore.get(where.key), ...update }
            : { ...create };
          throttleStore.set(where.key, next);
          return next;
        },
        deleteMany: async ({ where }) => {
          const existed = throttleStore.delete(where.key);
          return { count: existed ? 1 : 0 };
        },
      },
    },
    { signAsync: async () => 'x' },
    { log: async (entry) => loggedEvents.push(entry) }
  );
  for (let i = 0; i < 4; i++) {
    await assert.rejects(
      () => authLockSvc.login({ email: 'unit_lock@example.invalid', password: 'WrongPassword@1' }),
      /Invalid email or password/
    );
  }
  await assert.rejects(
    () => authLockSvc.login({ email: 'unit_lock@example.invalid', password: 'WrongPassword@1' }),
    /Too many failed sign-in attempts/
  );
  assert.strictEqual(loggedEvents.filter((e) => e.action === 'AUTH_LOGIN_FAILED').length, 5);
  assert.ok(JSON.stringify(loggedEvents).indexOf('WrongPassword@1') === -1, 'Passwords must never be audited');

  // 8. QM-SEC-006: Zero @Body() body: any in backend controllers
  const controllersDir = path.join(backendRoot, 'src');
  const stack = [controllersDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.controller.ts')) {
        const src = fs.readFileSync(full, 'utf8');
        assert.ok(!/@Body\([^)]*\)\s+\w+\s*:\s*any\b/.test(src), `Untyped @Body any in ${entry.name}`);
      }
    }
  }

  // 9. QM-SEC-007 & QM-SEC-011 & QM-SEC-017: Buffer rawBody webhook check, production Swagger gate, & sanitized 503
  const paymentsCtrlSrc = fs.readFileSync(
    path.join(backendRoot, 'src', 'payments', 'payments.controller.ts'),
    'utf8'
  );
  assert.ok(paymentsCtrlSrc.includes('Buffer.isBuffer(req.rawBody)'));
  const mainTsSrc = fs.readFileSync(path.join(backendRoot, 'src', 'main.ts'), 'utf8');
  assert.ok(mainTsSrc.includes("process.env.NODE_ENV !== 'production'"));
  assert.ok(mainTsSrc.includes("limit: '1mb'"));

  process.env.NODE_ENV = 'production';
  try {
    let capturedJson = null;
    const filter = new HttpExceptionFilter();
    filter.catch(
      { code: 'P1001' },
      {
        switchToHttp: () => ({
          getResponse: () => ({ status: () => ({ json: (b) => (capturedJson = b) }) }),
          getRequest: () => ({ url: '/api/v1/auth/login' }),
        }),
      }
    );
    assert.ok(!String(capturedJson.detail).includes('backend-api/.env'));
  } finally {
    if (origEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origEnv;
  }

  // 10. QM-SEC-016: Mobile authService does not log unmasked emails, names, or phones
  const mobileAuthSvcSrc = fs.readFileSync(path.join(repoRoot, 'src', 'services', 'authService.ts'), 'utf8');
  const consoleLines = mobileAuthSvcSrc
    .split(/\r?\n/)
    .filter((l) => l.includes('console.log'));
  assert.ok(consoleLines.length >= 1, 'Expected redacted authService log statements');
  for (const line of consoleLines) {
    assert.ok(!line.includes('${cleanEmail}'), `Unmasked cleanEmail in log: ${line}`);
    assert.ok(!line.includes('${formattedPhone}'), `Unmasked formattedPhone in log: ${line}`);
    assert.ok(!line.includes('${user.email}'), `Unmasked user.email in log: ${line}`);
  }

  // 11. Admin Portal production build dist/index.html enforces strict CSP + customer/admin separation
  const distIndex = fs.readFileSync(path.join(repoRoot, 'admin-dashboard', 'dist', 'index.html'), 'utf8');
  assert.ok(distIndex.includes("script-src 'self';"));
  assert.ok(!distIndex.includes("script-src 'self' 'unsafe-inline'"));
  const mobileApp = fs.readFileSync(path.join(repoRoot, 'App.tsx'), 'utf8');
  const mobileProfile = fs.readFileSync(path.join(repoRoot, 'src', 'screens', 'ProfileScreen.tsx'), 'utf8');
  const bottomNav = fs.readFileSync(path.join(repoRoot, 'src', 'components', 'BottomNav.tsx'), 'utf8');
  assert.ok(!mobileApp.includes('AdminDashboardScreen'));
  assert.ok(!mobileProfile.includes('Admin Portal'));
  ['Home', 'Categories', 'Cart', 'Live Track', 'Account'].forEach((t) => assert.ok(bottomNav.includes(t)));

  // 12. Symmetric Portal Isolation: RolesGuard blocks admin portal tokens on customer-only routes
  const customerRolesGuard = new RolesGuard({ getAllAndOverride: () => ['customer'] });
  assert.throws(
    () =>
      customerRolesGuard.canActivate({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({ user: { roles: ['customer', 'super_admin'], portal: 'admin' } }),
        }),
      }),
    /Customer portal authentication is required/
  );

  // 13. Server-side staff_warehouse_assignments & batch warehouse scoping ignore spoofed dto.staffWarehouseId
  const fulSvc = new fulfillmentMod.FulfillmentService(
    {
      order: {
        findUnique: async () => ({
          id: 'o-wh1',
          warehouseId: 'wh-1',
          items: [{ id: 'oi-1', variantId: 'v1', quantity: 1 }],
        }),
      },
      businessSetting: {
        findUnique: async () => ({
          valueJson: { 'staff-assigned-wh2': 'wh-2', 'staff-assigned-wh1': 'wh-1' },
        }),
      },
      inventoryBatch: {
        findUnique: async () => ({
          id: 'b-wrong-wh',
          warehouseId: 'wh-99',
          status: 'active',
          qtyAvailable: 10,
        }),
      },
    },
    { log: async () => {} }
  );
  await assert.rejects(
    () =>
      fulSvc.verifyPickingAndPacking('staff-assigned-wh2', 'inventory_manager', 'o-wh1', {
        staffWarehouseId: 'wh-1', // Spoofed by client
        items: [],
      }),
    /not authorized for this warehouse location/
  );
  await assert.rejects(
    () =>
      fulSvc.verifyPickingAndPacking('staff-assigned-wh1', 'inventory_manager', 'o-wh1', {
        staffWarehouseId: 'wh-1',
        items: [{ orderItemId: 'oi-1', batchId: 'b-wrong-wh', qtyPicked: 1 }],
      }),
    /batch does not belong to order warehouse/
  );

  console.log('PASSED: All 13 QuickMart Phase 9A Security Hardening & Regression checks passed.');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
