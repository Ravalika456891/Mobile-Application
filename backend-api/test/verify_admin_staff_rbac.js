const assert = require('assert');
const fs = require('fs');
const path = require('path');

const distDir = path.join(__dirname, '..', 'dist');
const rbac = require(path.join(distDir, 'admin', 'rbac.util.js'));

function runTests() {
  // 1. Rejects non-staff / customer / empty / unknown roles (never defaults to super_admin)
  for (const badRoles of [['customer'], [], ['unknown_role'], ['vip_buyer']]) {
    const res = rbac.resolveEffectiveAdminAccess(badRoles);
    assert.strictEqual(res.authorized, false, `Must reject unauthorized roles: ${JSON.stringify(badRoles)}`);
    assert.strictEqual(res.primaryRole, null);
    assert.deepStrictEqual(res.allowedModules, []);
  }

  // 2. All 7 administrative roles authorize cleanly with strictly scoped defaults
  assert.strictEqual(rbac.ADMIN_ROLE_CODES.length, 7, 'Must define all 7 QuickMart staff roles');
  for (const roleCode of rbac.ADMIN_ROLE_CODES) {
    const res = rbac.resolveEffectiveAdminAccess([roleCode]);
    assert.strictEqual(res.authorized, true, `Role ${roleCode} must be authorized`);
    assert.strictEqual(res.primaryRole, roleCode);
    assert.ok(res.allowedModules.includes('dashboard'), `${roleCode} must retain dashboard`);
    if (roleCode !== 'super_admin') {
      assert.ok(
        !res.allowedModules.includes('staff-management'),
        `${roleCode} must NOT have staff-management by default`
      );
      assert.ok(
        !res.allowedModules.includes('roles-permissions'),
        `${roleCode} must NOT have roles-permissions by default`
      );
    } else {
      assert.ok(res.allowedModules.includes('staff-management'));
      assert.ok(res.allowedModules.includes('roles-permissions'));
    }
  }

  // Pharmacist isolation
  const pharmacistRes = rbac.resolveEffectiveAdminAccess(['pharmacist']);
  assert.deepStrictEqual(
    pharmacistRes.allowedModules,
    ['dashboard', 'pharmacy'],
    'Pharmacist must only see dashboard and pharmacy'
  );

  // 3. Super Admin self-protection blocks self-deactivation and self-demotion
  assert.strictEqual(
    rbac.assertSuperAdminSelfProtection({
      actorUserId: 'admin-1',
      targetUserId: 'admin-1',
      nextIsActive: false,
    }).ok,
    false
  );
  assert.strictEqual(
    rbac.assertSuperAdminSelfProtection({
      actorUserId: 'admin-1',
      targetUserId: 'admin-1',
      nextRoleCode: 'store_manager',
    }).ok,
    false
  );
  assert.strictEqual(
    rbac.assertSuperAdminSelfProtection({
      actorUserId: 'admin-1',
      targetUserId: 'staff-2',
      nextIsActive: false,
      nextRoleCode: 'order_manager',
    }).ok,
    true
  );

  // 4. sanitizeRoleModulePermissions prevents super_admin lockout & strips invalid keys
  const sanitizedSuper = rbac.sanitizeRoleModulePermissions('super_admin', ['invalid_mod']);
  assert.ok(sanitizedSuper.includes('dashboard'));
  assert.ok(sanitizedSuper.includes('staff-management'));
  assert.ok(sanitizedSuper.includes('roles-permissions'));
  assert.ok(!sanitizedSuper.includes('invalid_mod'));

  // 5. validateStaffInput rejects weak passwords & customer role
  assert.strictEqual(
    rbac.validateStaffInput({
      fullName: 'Test Employee',
      email: 'staff@quickmart.in',
      phoneE164: '+919876543210',
      password: 'weak',
      roleCode: 'store_manager',
    }).valid,
    false
  );
  assert.strictEqual(
    rbac.validateStaffInput({
      fullName: 'Test Employee',
      email: 'staff@quickmart.in',
      phoneE164: '+919876543210',
      password: 'StrongPassword@2026',
      roleCode: 'customer',
    }).valid,
    false
  );
  assert.strictEqual(
    rbac.validateStaffInput({
      fullName: 'Test Employee',
      email: 'staff@quickmart.in',
      phoneE164: '+919876543210',
      password: 'StrongPassword@2026',
      roleCode: 'inventory_manager',
    }).valid,
    true
  );

  // 6. Static checks: Admin Portal uses JWT Auth (not Firebase Auth) & has zero super_admin fallback
  const rootDir = path.join(__dirname, '..', '..');
  const authCtx = fs.readFileSync(
    path.join(rootDir, 'admin-dashboard', 'src', 'context', 'AuthContext.tsx'),
    'utf8'
  );
  assert.ok(!authCtx.includes('firebase/auth'), 'Admin AuthContext must not depend on firebase/auth');
  assert.ok(!authCtx.includes("|| 'super_admin'"), 'Admin AuthContext must never fall back to super_admin');

  const layoutTsx = fs.readFileSync(
    path.join(rootDir, 'admin-dashboard', 'src', 'components', 'Layout.tsx'),
    'utf8'
  );
  assert.ok(layoutTsx.includes("'staff-management'"), 'Admin Layout must include Staff Management');
  assert.ok(layoutTsx.includes("'roles-permissions'"), 'Admin Layout must include Roles & Permissions');

  // Bootstrap script must contain zero hardcoded default passwords or emails
  const bootstrapJs = fs.readFileSync(
    path.join(__dirname, '..', 'scripts', 'bootstrap_super_admin.js'),
    'utf8'
  );
  assert.ok(bootstrapJs.includes('SUPER_ADMIN_PASSWORD'));
  assert.ok(!bootstrapJs.includes('admin@quickmart'));

  // Customer mobile app remains strictly separated from admin UI
  const mobileApp = fs.readFileSync(path.join(rootDir, 'App.tsx'), 'utf8');
  const mobileProfile = fs.readFileSync(path.join(rootDir, 'src', 'screens', 'ProfileScreen.tsx'), 'utf8');
  const mobileLogin = fs.readFileSync(path.join(rootDir, 'src', 'screens', 'LoginScreen.tsx'), 'utf8');
  assert.ok(!mobileApp.includes('AdminDashboardScreen'));
  assert.ok(!mobileProfile.includes('Admin Portal'));
  assert.ok(!mobileLogin.includes('Store Admin'));

  console.log('PASSED: All 6 QuickMart Admin JWT/RBAC, Staff Management & separation checks passed.');
}

runTests();
