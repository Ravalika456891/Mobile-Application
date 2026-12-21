'use strict';

const assert = require('assert');
const { PrismaClient } = require('@prisma/client');
const { renderQuickMartEmail } = require('../dist/notifications/email-templates.util');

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
  const custEmail = `notif-cust-${ts}@quickmart.local`;
  const staffEmail = `notif-admin-${ts}@quickmart.local`;
  const phone1 = `+9198${String(ts).slice(-8)}`;
  const phone2 = `+9197${String(ts).slice(-8)}`;
  const pass = 'QmTest!2026';

  let custId = null;
  let staffId = null;

  try {
    // 1. All 10 email templates render with escaping & secret redaction
    const templates = [
      'welcome',
      'email_verification',
      'password_reset',
      'order_confirmation',
      'order_cancelled',
      'order_dispatched',
      'order_delivered',
      'support_update',
      'admin_alert',
      'low_stock_alert',
    ];
    for (const tpl of templates) {
      const rendered = renderQuickMartEmail(tpl, {
        name: '<script>alert(1)</script>Ravalika',
        orderId: 'QM-TEST-1001',
        total: '499',
        message: 'Check password=SuperSecret123&token=abc',
        actionUrl: 'https://quickmart.local/verify?token=exp123',
      });
      assert.ok(rendered.subject && rendered.subject.length > 0, `Template ${tpl} missing subject`);
      assert.ok(rendered.html.includes('QuickMart'), `Template ${tpl} missing branding`);
      assert.ok(!rendered.html.includes('<script>'), `Template ${tpl} did not escape HTML`);
      assert.ok(!rendered.html.includes('SuperSecret123'), `Template ${tpl} leaked password value`);
      assert.ok(rendered.text && rendered.text.length > 0, `Template ${tpl} missing text fallback`);
    }
    console.log('PASS [1/9] All 10 QuickMart HTML/text email templates escape HTML & redact secrets');

    // 2. Unauthenticated access rejected (401)
    const unauthCust = await http('/notifications');
    assert.strictEqual(unauthCust.status, 401, `Expected 401 for guest GET /notifications, got ${unauthCust.status}`);
    const unauthAdmin = await http('/admin/notifications/delivery-logs');
    assert.strictEqual(unauthAdmin.status, 401, `Expected 401 for guest GET /admin/notifications/delivery-logs, got ${unauthAdmin.status}`);
    console.log('PASS [2/9] Guest access blocked (401) on customer & admin notification endpoints');

    // 3. Register customer -> welcome notification event & non-blocking email log
    const reg = await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Notif Test User', email: custEmail, phoneE164: phone1, password: pass },
    });
    assert.strictEqual(reg.status, 201, `Customer register failed: ${JSON.stringify(reg.json)}`);
    custId = reg.json.user.id;
    const custToken = reg.json.accessToken;
    assert.ok(custToken, 'Missing customer accessToken');

    // Give fire-and-forget async notification dispatch a brief moment to settle
    await new Promise((r) => setTimeout(r, 400));

    const custEvents = await prisma.notificationEvent.findMany({
      where: { userId: custId },
      include: { campaign: true },
    });
    assert.ok(custEvents.length >= 1, 'Expected welcome NotificationEvent after register');
    console.log('PASS [3/9] Customer registration emits non-blocking welcome NotificationEvent');

    // 4. Forgot password logs password_reset event without blocking or leaking secrets
    const forgot = await http('/auth/forgot-password', {
      method: 'POST',
      body: { email: custEmail },
    });
    assert.strictEqual(forgot.status, 201, `Forgot password failed: ${JSON.stringify(forgot.json)}`);
    await new Promise((r) => setTimeout(r, 300));
    const resetLogs = await prisma.systemEvent.findMany({
      where: { category: 'notification', message: { contains: 'password_reset' } },
      orderBy: { createdAt: 'desc' },
      take: 3,
    });
    assert.ok(resetLogs.length >= 1, 'Expected SystemEvent email log for password_reset');
    console.log('PASS [4/9] Forgot password records password_reset notification log non-blockingly');

    // 5. GET /notifications returns unread welcome notification & default prefs
    const list1 = await http('/notifications', { token: custToken });
    assert.strictEqual(list1.status, 200, `GET /notifications failed: ${JSON.stringify(list1.json)}`);
    assert.ok(list1.json.items.length >= 1, 'Expected at least 1 notification item');
    assert.ok(list1.json.unreadCount >= 1, 'Expected unreadCount >= 1');
    const firstId = list1.json.items[0].notificationId;
    console.log('PASS [5/9] GET /notifications returns unread notifications and preferences');

    // 6. Customer blocked from admin delivery logs (403)
    const custOnAdmin = await http('/admin/notifications/delivery-logs', { token: custToken });
    assert.strictEqual(custOnAdmin.status, 403, `Expected 403 for customer on admin delivery-logs, got ${custOnAdmin.status}`);
    console.log('PASS [6/9] Customer blocked (403) from admin notification delivery logs');

    // 7. Mark single read + mark all read persist in DB
    const markOne = await http(`/notifications/${encodeURIComponent(firstId)}/read`, {
      method: 'PATCH',
      token: custToken,
    });
    assert.strictEqual(markOne.status, 200, `PATCH read failed: ${JSON.stringify(markOne.json)}`);
    const markAll = await http('/notifications/read-all', { method: 'POST', token: custToken });
    assert.strictEqual(markAll.status, 201, `POST read-all failed: ${JSON.stringify(markAll.json)}`);
    const list2 = await http('/notifications', { token: custToken });
    assert.strictEqual(list2.json.unreadCount, 0, 'Expected unreadCount === 0 after read-all');
    console.log('PASS [7/9] Mark single read & Mark All Read persist and reset unreadCount to 0');

    // 7b. Cross-customer notification isolation: another user cannot mark customer A's notification read
    const otherCust = await http('/auth/register', {
      method: 'POST',
      body: {
        fullName: 'Other User',
        email: `notif-other-${ts}@quickmart.local`,
        phoneE164: `+9196${String(ts).slice(-8)}`,
        password: pass,
      },
    });
    const otherId = otherCust.json?.user?.id;
    try {
      const crossRead = await http(`/notifications/${encodeURIComponent(firstId)}/read`, {
        method: 'PATCH',
        token: otherCust.json.accessToken,
      });
      assert.ok([403, 404].includes(crossRead.status), `Expected 403/404 on cross-user mark read, got ${crossRead.status}`);
      console.log(`PASS [7b] Cross-customer notification isolation enforced (${crossRead.status})`);
    } finally {
      if (otherId) {
        await prisma.notificationEvent.deleteMany({ where: { userId: otherId } }).catch(() => {});
        await prisma.customerPreference.deleteMany({ where: { userId: otherId } }).catch(() => {});
        await prisma.userRole.deleteMany({ where: { userId: otherId } }).catch(() => {});
        await prisma.refreshToken.deleteMany({ where: { userId: otherId } }).catch(() => {});
        await prisma.user.deleteMany({ where: { id: otherId } }).catch(() => {});
      }
    }

    // 8. Promotional notification preference toggle persists
    const prefUpdate = await http('/notifications/preferences', {
      method: 'PUT',
      token: custToken,
      body: { promotionalNotifications: false },
    });
    assert.strictEqual(prefUpdate.status, 200, `PUT preferences failed: ${JSON.stringify(prefUpdate.json)}`);
    const list3 = await http('/notifications', { token: custToken });
    assert.strictEqual(list3.json.preferences.promotionalOffers, false, 'Expected promotionalOffers === false');
    console.log('PASS [8/9] Promotional notification opt-out persists via PUT /notifications/preferences');

    // 9. Authorized Admin can view delivery logs & SMTP status
    const staffReg = await http('/auth/register', {
      method: 'POST',
      body: { fullName: 'Notif Admin', email: staffEmail, phoneE164: phone2, password: pass },
    });
    staffId = staffReg.json.user.id;
    const superRole = await prisma.role.findFirst({ where: { code: 'super_admin' } });
    assert.ok(superRole, 'super_admin role missing');
    await prisma.userRole.create({ data: { userId: staffId, roleId: superRole.id } });
    const adminLogin = await http('/auth/admin/login', {
      method: 'POST',
      body: { email: staffEmail, password: pass },
    });
    assert.strictEqual(adminLogin.status, 201, `Admin login failed: ${JSON.stringify(adminLogin.json)}`);
    const adminLogs = await http('/admin/notifications/delivery-logs', {
      token: adminLogin.json.accessToken,
    });
    assert.strictEqual(adminLogs.status, 200, `Admin delivery-logs failed: ${JSON.stringify(adminLogs.json)}`);
    assert.ok(adminLogs.json.smtp, 'Missing smtp status object');
    assert.ok(Array.isArray(adminLogs.json.emailLogs), 'Missing emailLogs array');
    assert.ok(Array.isArray(adminLogs.json.pushEvents), 'Missing pushEvents array');
    console.log('PASS [9/9] Authorized Admin reads delivery logs & SMTP status:', JSON.stringify(adminLogs.json.smtp));

    console.log('\nALL 9/9 NOTIFICATION & EMAIL INTEGRATION TESTS PASSED');
  } finally {
    // Cleanup synthetic test records
    if (custId) {
      await prisma.notificationEvent.deleteMany({ where: { userId: custId } }).catch(() => {});
      await prisma.customerPreference.deleteMany({ where: { userId: custId } }).catch(() => {});
      await prisma.userRole.deleteMany({ where: { userId: custId } }).catch(() => {});
      await prisma.refreshToken.deleteMany({ where: { userId: custId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: custId } }).catch(() => {});
    }
    if (staffId) {
      await prisma.notificationEvent.deleteMany({ where: { userId: staffId } }).catch(() => {});
      await prisma.userRole.deleteMany({ where: { userId: staffId } }).catch(() => {});
      await prisma.refreshToken.deleteMany({ where: { userId: staffId } }).catch(() => {});
      await prisma.user.deleteMany({ where: { id: staffId } }).catch(() => {});
    }
    await prisma.systemEvent.deleteMany({
      where: {
        category: 'notification',
        createdAt: { gte: new Date(ts - 5000) },
      },
    }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
