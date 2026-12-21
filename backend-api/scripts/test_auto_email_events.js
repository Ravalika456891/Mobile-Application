'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { PrismaClient } = require('@prisma/client');
const { NotificationsService } = require('../dist/notifications/notifications.service');

function loadEnvFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

async function main() {
  loadEnvFile(path.join(__dirname, '../.env'));
  const to = String(process.env.ADMIN_EMAIL || process.env.SMTP_USER || '').trim();
  assert.ok(to && to.includes('@'), 'Missing test recipient ADMIN_EMAIL/SMTP_USER');

  const prisma = new PrismaClient();
  const service = new NotificationsService(prisma, { log: async () => {} });

  // Clean synthetic dedupe key prefix so we don't collide across runs
  const ts = Date.now();
  const status = service.getSmtpStatus();
  console.log('SMTP_STATUS:', JSON.stringify(status));
  assert.strictEqual(status.configured, true, 'SMTP must be configured');
  assert.strictEqual(status.transportInstalled, true, 'nodemailer must be installed');

  // Temporarily allow auto-send ONLY inside this isolated verification process (never mutates .env)
  process.env.SMTP_AUTO_SEND_ENABLED = 'true';

  const events = [
    {
      eventType: 'order_confirmation',
      category: 'order',
      title: 'Test Order Confirmed',
      body: 'Synthetic test order confirmation notification.',
      emailTemplate: 'order_confirmation',
      templateData: { customerName: 'QuickMart Test Customer', orderNumber: `QM-TEST-${String(ts).slice(-4)}`, totalPaise: 49900, paymentMethod: 'COD (Test)' },
    },
    {
      eventType: 'order_dispatched',
      category: 'delivery',
      title: 'Test Order Dispatched',
      body: 'Synthetic test order dispatch notification.',
      emailTemplate: 'order_dispatched',
      templateData: { customerName: 'QuickMart Test Customer', orderNumber: `QM-TEST-${String(ts).slice(-4)}` },
    },
    {
      eventType: 'order_delivered',
      category: 'delivery',
      title: 'Test Order Delivered',
      body: 'Synthetic test order delivered notification.',
      emailTemplate: 'order_delivered',
      templateData: { customerName: 'QuickMart Test Customer', orderNumber: `QM-TEST-${String(ts).slice(-4)}` },
    },
    {
      eventType: 'order_cancelled',
      category: 'order',
      title: 'Test Order Cancelled',
      body: 'Synthetic test order cancellation notification.',
      emailTemplate: 'order_cancelled',
      templateData: { customerName: 'QuickMart Test Customer', orderNumber: `QM-TEST-${String(ts).slice(-4)}`, reason: 'Automated verification test' },
    },
    {
      eventType: 'password_reset',
      category: 'auth',
      title: 'Account Security Update',
      body: 'A single-use account recovery request was recorded for your QuickMart account.',
      emailTemplate: 'password_reset',
      templateData: { customerName: 'QuickMart Test Customer' },
    },
    {
      eventType: 'admin_alert',
      category: 'admin',
      title: 'Admin Alert Test',
      body: 'Synthetic new order alert for administrator verification.',
      emailTemplate: 'admin_alert',
      templateData: { title: 'New Test Order Received', orderNumber: `QM-TEST-${String(ts).slice(-4)}`, summary: 'Automated admin alert verification.' },
    },
    {
      eventType: 'low_stock_alert',
      category: 'admin',
      title: 'Low Stock Alert Test',
      body: 'Synthetic low-stock warning for administrator verification.',
      emailTemplate: 'low_stock_alert',
      templateData: { productName: 'Test Basmati Rice 1kg', sku: 'QM-TEST-SKU', availableQty: 3, threshold: 10 },
    },
  ];

  // Use a temporary synthetic user for FK constraint on NotificationEvent
  const tempUser = await prisma.user.create({
    data: {
      fullName: 'Auto Email Test User',
      email: `auto-email-test-${ts}@quickmart.local`,
      phoneE164: `+9195${String(ts).slice(-8)}`,
      passwordHash: '$2a$10$synthetic_hash_not_a_real_password_000000000000000',
      isActive: true,
    },
  });

  try {
    for (const ev of events) {
      const dedupeKey = `auto_verify_${ev.eventType}_${ts}`;
      const res = await service.dispatchEventNotification({
        userId: tempUser.id,
        recipientEmail: to,
        channelType: 'transactional',
        category: ev.category,
        eventType: ev.eventType,
        title: ev.title,
        body: ev.body,
        dedupeKey,
        emailTemplate: ev.emailTemplate,
        templateData: ev.templateData,
      });
      console.log(`EVENT [${ev.eventType}]:`, JSON.stringify(res));
      assert.strictEqual(res.emailStatus, 'sent', `Expected emailStatus=sent for ${ev.eventType}, got ${res.emailStatus}`);

      // Verify duplicate suppression using the EXACT same dedupeKey
      const dup = await service.dispatchEventNotification({
        userId: tempUser.id,
        recipientEmail: to,
        channelType: 'transactional',
        category: ev.category,
        eventType: ev.eventType,
        title: ev.title,
        body: ev.body,
        dedupeKey,
        emailTemplate: ev.emailTemplate,
        templateData: ev.templateData,
      });
      assert.strictEqual(dup.deduped, true, `Duplicate email MUST be suppressed for ${ev.eventType}`);
    }
    console.log('PASS: All 7 live automatic event emails sent & duplicate-suppressed!');

    // Verify failure handling does NOT throw on invalid recipient
    const badRes = await service.sendEmailViaSmtp({
      to: 'invalid-address-no-domain',
      subject: 'QuickMart Failure Handling Test',
      html: '<p>Test</p>',
      text: 'Test',
    });
    assert.strictEqual(badRes.sent, false, 'Invalid recipient must not report sent=true');
    console.log('PASS: Failure handling caught invalid recipient safely:', JSON.stringify(badRes));
  } finally {
    await prisma.notificationEvent.deleteMany({ where: { userId: tempUser.id } }).catch(() => {});
    await prisma.user.deleteMany({ where: { id: tempUser.id } }).catch(() => {});
    await prisma.systemEvent.deleteMany({
      where: {
        category: 'notification',
        createdAt: { gte: new Date(ts - 2000) },
      },
    }).catch(() => {});
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('AUTO_EMAIL_VERIFY_FAILED:', err?.message || err);
  process.exit(1);
});
