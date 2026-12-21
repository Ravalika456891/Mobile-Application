const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');

const BASE_URL = 'http://localhost:4000/api/v1';
const backendRoot = path.join(__dirname, '..');
const repoRoot = path.join(backendRoot, '..');
const { RolesGuard } = require(path.join(backendRoot, 'dist', 'common', 'guards', 'roles.guard.js'));

async function http(route, options = {}) {
  const res = await fetch(`${BASE_URL}${route}`, {
    method: options.method || 'GET',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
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

  try {
    const ts = Date.now();
    const pass = 'QuickMart@2026';
    const custEmail = `sep_cust_${ts}@quickmart.local`;
    const staffEmail = `sep_staff_${ts}@quickmart.local`;
    cleanupEmails.push(custEmail, staffEmail);

    // 1. Register Customer & verify Customer login works on /auth/customer/login ONLY
    const regCust = await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Portal Customer', email: custEmail, phoneE164: '+919876511101', password: pass },
    });
    assert.strictEqual(regCust.status, 201);

    const custLoginOk = await http('/auth/customer/login', {
      method: 'POST',
      body: { email: custEmail, password: pass },
    });
    assert.strictEqual(custLoginOk.status, 201, `Customer login failed: ${JSON.stringify(custLoginOk.json)}`);
    assert.strictEqual(custLoginOk.json.portal, 'customer');
    assert.ok(custLoginOk.json.accessToken);
    assert.deepStrictEqual(custLoginOk.json.user.allowedModules, []);

    // Customer trying to sign in via /auth/admin/login must fail with 403 and receive no tokens
    const custOnAdmin = await http('/auth/admin/login', {
      method: 'POST',
      body: { email: custEmail, password: pass },
    });
    assert.strictEqual(custOnAdmin.status, 403, 'Customer login via Admin Portal endpoint must return 403');
    assert.strictEqual(custOnAdmin.json.accessToken, undefined);

    // 2. Register & promote Staff Admin, verify login works on /auth/admin/login ONLY
    await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Portal Admin', email: staffEmail, phoneE164: '+919876511102', password: pass },
    });
    const staffUser = await prisma.user.findUnique({ where: { email: staffEmail } });
    const roleRow = await prisma.role.findUnique({ where: { code: 'order_manager' } });
    await prisma.userRole.create({ data: { userId: staffUser.id, roleId: roleRow.id } });

    // Staff trying to sign in via Customer login endpoint must fail with 403 and receive no tokens
    const staffOnCustomer = await http('/auth/customer/login', {
      method: 'POST',
      body: { email: staffEmail, password: pass },
    });
    assert.strictEqual(staffOnCustomer.status, 403, 'Staff login via Customer App endpoint must return 403');
    assert.strictEqual(staffOnCustomer.json.accessToken, undefined);

    // Staff signing in via Admin Portal endpoint succeeds with portal='admin' and accesses admin APIs
    const staffOnAdmin = await http('/auth/admin/login', {
      method: 'POST',
      body: { email: staffEmail, password: pass },
    });
    assert.strictEqual(staffOnAdmin.status, 201, `Admin login failed: ${JSON.stringify(staffOnAdmin.json)}`);
    assert.strictEqual(staffOnAdmin.json.portal, 'admin');
    assert.ok(staffOnAdmin.json.accessToken);
    assert.ok(staffOnAdmin.json.user.allowedModules.length > 0);

    const adminPaymentsRes = await http('/admin/payments', { token: staffOnAdmin.json.accessToken });
    assert.strictEqual(adminPaymentsRes.status, 200, 'Admin portal token must authorize GET /admin/payments');

    const custAdminPaymentsRes = await http('/admin/payments', { token: custLoginOk.json.accessToken });
    assert.strictEqual(custAdminPaymentsRes.status, 403, 'Customer portal token must receive 403 on /admin/payments');

    // 3. RolesGuard Unit Check: portal='customer' token is strictly blocked on admin routes even if role check evaluated
    const rolesGuard = new RolesGuard({ getAllAndOverride: () => ['order_manager'] });
    assert.throws(
      () =>
        rolesGuard.canActivate({
          getHandler: () => ({}),
          getClass: () => ({}),
          switchToHttp: () => ({
            getRequest: () => ({ user: { roles: ['order_manager'], portal: 'customer' } }),
          }),
        }),
      /Admin portal authentication is required/
    );
    assert.strictEqual(
      rolesGuard.canActivate({
        getHandler: () => ({}),
        getClass: () => ({}),
        switchToHttp: () => ({
          getRequest: () => ({ user: { roles: ['order_manager'], portal: 'admin' } }),
        }),
      }),
      true
    );

    // 4. Client Portal Separation & Separate Vercel Configuration Verification
    const mobileClientSrc = fs.readFileSync(path.join(repoRoot, 'src', 'services', 'apiClient.ts'), 'utf8');
    assert.ok(mobileClientSrc.includes('/auth/customer/login'), 'Customer app must call /auth/customer/login');
    assert.ok(!mobileClientSrc.includes('/auth/admin/login'), 'Customer app must never call /auth/admin/login');

    const adminClientSrc = fs.readFileSync(path.join(repoRoot, 'admin-dashboard', 'src', 'services', 'adminApi.ts'), 'utf8');
    assert.ok(adminClientSrc.includes('/auth/admin/login'), 'Admin Portal must call /auth/admin/login');
    assert.ok(!adminClientSrc.includes('/auth/customer/login'), 'Admin Portal must never call /auth/customer/login');

    const customerVercel = JSON.parse(fs.readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8'));
    const adminVercel = JSON.parse(fs.readFileSync(path.join(repoRoot, 'admin-dashboard', 'vercel.json'), 'utf8'));
    assert.strictEqual(customerVercel.buildCommand, 'npx expo export -p web');
    assert.strictEqual(adminVercel.buildCommand, 'npm run build');
    assert.strictEqual(adminVercel.framework, 'vite');
    assert.ok(Array.isArray(adminVercel.headers) && adminVercel.headers.length > 0);

    // 5. Backend-Only Permission Enforcement (no client fallback permission tables or customer-app admin toggle)
    const adminTypesSrc = fs.readFileSync(path.join(repoRoot, 'admin-dashboard', 'src', 'types', 'admin.ts'), 'utf8');
    assert.ok(!adminTypesSrc.includes('ROLE_PERMISSIONS'), 'Client-side ROLE_PERMISSIONS fallback map must not exist');
    assert.ok(adminTypesSrc.includes('allowedModules.includes(module)'), 'canAccessModule must enforce backend allowedModules only');

    const adminAuthSrc = fs.readFileSync(path.join(repoRoot, 'admin-dashboard', 'src', 'context', 'AuthContext.tsx'), 'utf8');
    assert.ok(adminAuthSrc.includes('backendModules.length === 0'), 'Admin AuthContext must fail-closed when backend allowedModules is empty');

    const appCtxSrc = fs.readFileSync(path.join(repoRoot, 'src', 'context', 'AppContext.tsx'), 'utf8');
    assert.ok(appCtxSrc.includes('const isAdmin = false;'), 'Customer app must hold zero client-side admin permission state');

    console.log('ALL_SEPARATE_LOGIN_TESTS_PASSED (5/5 suites verified)');
  } finally {
    for (const email of cleanupEmails) {
      await prisma.user.deleteMany({ where: { email } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

runTests().catch((err) => {
  console.error('SEPARATE_LOGIN_TEST_FAILED:', err);
  process.exit(1);
});
