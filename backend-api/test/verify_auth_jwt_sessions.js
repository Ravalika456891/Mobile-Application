'use strict';

const assert = require('assert');
const { PrismaClient } = require('@prisma/client');

const BASE_URL = process.env.API_BASE_URL || 'http://127.0.0.1:4000/api/v1';

async function http(path, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

async function main() {
  const prisma = new PrismaClient();
  const ts = Date.now();
  const email = `auth-jwt-${ts}@quickmart.local`;
  const phone = `+9198${String(ts).slice(-8)}`;
  const password = 'StrongPass!2026';
  const newPassword = 'RotatedPass!2026';
  let userId = null;

  try {
    // 1. Register validation rejects empty/invalid payload
    const badReg = await http('/auth/register', { method: 'POST', body: { email: 'not-an-email' } });
    assert.strictEqual(badReg.status, 400, `Expected 400 for invalid register payload, got ${badReg.status}`);
    console.log('PASS [1/10] Registration validation rejects invalid payload (400)');

    // 2. Valid customer registration + DB persistence + bcrypt hash check
    const reg = await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'JWT Test Customer', email, phoneE164: phone, password },
    });
    assert.strictEqual(reg.status, 201, `Register failed: ${JSON.stringify(reg.json)}`);
    userId = reg.json.user.id;
    assert.ok(reg.json.accessToken && reg.json.refreshToken, 'Missing JWT tokens on register');
    const dbUser = await prisma.user.findUnique({ where: { id: userId } });
    assert.ok(dbUser && dbUser.passwordHash !== password, 'Password MUST be hashed');
    assert.ok(dbUser.passwordHash.startsWith('$2'), 'Expected bcrypt hash ($2...)');
    console.log('PASS [2/10] Registration persists user with bcrypt passwordHash & issues JWT pair');

    // 3. Duplicate registration rejected
    const dupReg = await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Dup User', email, phoneE164: `+9197${String(ts).slice(-8)}`, password },
    });
    assert.ok([400, 409].includes(dupReg.status), `Expected 400/409 on duplicate register, got ${dupReg.status}`);
    console.log(`PASS [3/10] Duplicate account rejected (${dupReg.status})`);

    // 4. Invalid login rejected (401)
    const badLogin = await http('/auth/customer/login', {
      method: 'POST',
      body: { email, password: 'WrongPassword!123' },
    });
    assert.strictEqual(badLogin.status, 401, `Expected 401 on wrong password, got ${badLogin.status}`);
    console.log('PASS [4/10] Invalid login rejected (401)');

    // 5. Valid customer login + GET /auth/me + invalid JWT rejection
    const login = await http('/auth/customer/login', {
      method: 'POST',
      body: { email, password },
    });
    assert.strictEqual(login.status, 201, `Login failed: ${JSON.stringify(login.json)}`);
    const accessToken = login.json.accessToken;
    const refreshToken1 = login.json.refreshToken;

    const me = await http('/auth/me', { token: accessToken });
    assert.strictEqual(me.status, 200, `GET /auth/me failed: ${JSON.stringify(me.json)}`);
    assert.strictEqual(me.json.email, email);

    const badJwt = await http('/auth/me', { token: `${accessToken.slice(0, -4)}xxxx` });
    assert.strictEqual(badJwt.status, 401, `Tampered JWT must return 401, got ${badJwt.status}`);
    console.log('PASS [5/10] Valid login, GET /auth/me (200) & tampered JWT rejection (401)');

    // 6. Refresh token rotation + old refresh token replay rejection
    const refreshed = await http('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: refreshToken1 },
    });
    assert.strictEqual(refreshed.status, 201, `Refresh failed: ${JSON.stringify(refreshed.json)}`);
    const refreshToken2 = refreshed.json.refreshToken;
    assert.ok(refreshed.json.accessToken && refreshToken2 && refreshToken2 !== refreshToken1, 'Refresh MUST rotate token');

    const replay = await http('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: refreshToken1 },
    });
    assert.strictEqual(replay.status, 401, `Replayed old refresh token MUST be rejected (401), got ${replay.status}`);
    console.log('PASS [6/10] Refresh token rotates cleanly & rejects replayed old token (401)');

    // 7. Forgot password issues single-use dev token & reset-password enforces single-use
    const forgot = await http('/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
    assert.strictEqual(forgot.status, 201, `Forgot password failed: ${JSON.stringify(forgot.json)}`);
    const resetToken = forgot.json.devResetToken;
    assert.ok(resetToken, 'Expected devResetToken in non-production development environment');

    const resetOk = await http('/auth/reset-password', {
      method: 'POST',
      body: { token: resetToken, newPassword },
    });
    assert.strictEqual(resetOk.status, 201, `Reset password failed: ${JSON.stringify(resetOk.json)}`);

    const resetReuse = await http('/auth/reset-password', {
      method: 'POST',
      body: { token: resetToken, newPassword: 'AnotherPass!2026' },
    });
    assert.ok([400, 401].includes(resetReuse.status), `Reused reset token MUST be rejected, got ${resetReuse.status}`);
    console.log(`PASS [7/10] Forgot/Reset password single-use token enforced (reuse -> ${resetReuse.status})`);

    // 8. Old password rejected, new password succeeds
    const oldPwLogin = await http('/auth/customer/login', {
      method: 'POST',
      body: { email, password },
    });
    assert.strictEqual(oldPwLogin.status, 401, 'Old password must fail after reset');
    const newPwLogin = await http('/auth/customer/login', {
      method: 'POST',
      body: { email, password: newPassword },
    });
    assert.strictEqual(newPwLogin.status, 201, 'New password must succeed after reset');
    console.log('PASS [8/10] Password change verified (old rejected 401, new succeeds 201)');

    // 9. Logout revokes refresh token
    const logoutRes = await http('/auth/logout', {
      method: 'POST',
      token: newPwLogin.json.accessToken,
      body: { refreshToken: newPwLogin.json.refreshToken },
    });
    assert.strictEqual(logoutRes.status, 201, `Logout failed: ${JSON.stringify(logoutRes.json)}`);
    const afterLogoutRefresh = await http('/auth/refresh', {
      method: 'POST',
      body: { refreshToken: newPwLogin.json.refreshToken },
    });
    assert.strictEqual(afterLogoutRefresh.status, 401, 'Revoked refresh token after logout MUST return 401');
    console.log('PASS [9/10] Logout revokes refresh token (post-logout refresh -> 401)');

    // 10. Customer blocked from admin portal login (403)
    const custOnAdmin = await http('/auth/admin/login', {
      method: 'POST',
      body: { email, password: newPassword },
    });
    assert.strictEqual(custOnAdmin.status, 403, `Customer MUST be blocked from admin login (403), got ${custOnAdmin.status}`);
    console.log('PASS [10/10] Customer blocked from admin portal login (403)');

    console.log('\nALL_10_10_AUTH_JWT_SESSION_TESTS_PASSED');
  } finally {
    if (userId) {
      await prisma.notificationEvent.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.customerPreference.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.userRole.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.refreshToken.deleteMany({ where: { userId } }).catch(() => {});
      await prisma.auditLog.deleteMany({ where: { actorUserId: userId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: userId } }).catch(() => {});
    }
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('AUTH_TEST_FAILED:', err);
  process.exit(1);
});
