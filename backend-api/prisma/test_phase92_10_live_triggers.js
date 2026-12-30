/**
 * Phase 92.10–92.11 — Controlled Live Application-Trigger SMTP Integration Runner.
 *
 * SAFETY:
 * - Default mode is --dry-run (ZERO emails sent, ZERO DB writes).
 * - Authorized recipient ONLY: illuriravalika28@gmail.com.
 * - Requires APP_ENV=staging, exact staging DB target, CONFIRM_PHASE92_10=YES, and
 *   server-side SMTP_RECIPIENT_ALLOWLIST check before sending.
 * - Calls the real compiled NotificationsService.dispatchEventNotification() pipeline
 *   for all 9 triggers + DB-backed deduplication + unauthorized-recipient block + retry classifier.
 * - Never modifies existing Super Admin, customer, product, or inventory records.
 * - Never prints SMTP secrets, passwords, OTP codes, or reset tokens.
 * - Refund emails remain deferred until Razorpay integration.
 *
 * Usage (Azure Portal -> App Service -> SSH):
 *   cd /home/site/wwwroot
 *   node prisma/test_phase92_10_live_triggers.js                               # dry-run
 *   CONFIRM_PHASE92_10=YES node prisma/test_phase92_10_live_triggers.js --send # live allowlisted send
 */
const crypto = require('crypto');

const ALLOWED_TEST_MAILBOX = 'illuriravalika28@gmail.com';
const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';

function assertGuards(isSend, env = process.env) {
  if (!isSend) return;
  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  if (appEnv !== 'staging') {
    throw new Error(`BLOCKED: APP_ENV must be 'staging' (got '${appEnv || 'missing'}').`);
  }
  let parsed;
  try {
    parsed = new URL(String(env.DATABASE_URL || '').trim());
  } catch {
    throw new Error('BLOCKED: DATABASE_URL is missing or invalid.');
  }
  const host = String(parsed.hostname || '').trim().toLowerCase();
  const db = String(parsed.pathname || '').replace(/^\/+/, '').trim();
  if (host !== APPROVED_STAGING_DB_HOST || db !== APPROVED_STAGING_DB_NAME) {
    throw new Error(`BLOCKED: Database target mismatch (host='${host}', db='${db}').`);
  }
  if (env.CONFIRM_PHASE92_10 !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_PHASE92_10=YES to execute live send.');
  }
  const allowRaw = String(env.SMTP_RECIPIENT_ALLOWLIST || '').trim().toLowerCase();
  const allowSet = new Set(allowRaw.split(',').map((s) => s.trim()).filter(Boolean));
  if (allowSet.size !== 1 || !allowSet.has(ALLOWED_TEST_MAILBOX)) {
    throw new Error(
      `BLOCKED: SMTP_RECIPIENT_ALLOWLIST must be set strictly to '${ALLOWED_TEST_MAILBOX}' before live trigger test.`
    );
  }
}

async function main() {
  const isSend = process.argv.includes('--send');
  assertGuards(isSend, process.env);

  const {
    NotificationsService,
    classifySmtpError,
    evaluateSmtpRecipientAllowlist,
  } = require('../dist/notifications/notifications.service');

  // 1. Verify server-side allowlist guard & retry classifier (always runs)
  const allowOk = evaluateSmtpRecipientAllowlist(ALLOWED_TEST_MAILBOX, {
    APP_ENV: 'staging',
    SMTP_AUTO_SEND_ENABLED: 'true',
    SMTP_RECIPIENT_ALLOWLIST: ALLOWED_TEST_MAILBOX,
  });
  const blockOther = evaluateSmtpRecipientAllowlist('unauthorized@example.invalid', {
    APP_ENV: 'staging',
    SMTP_AUTO_SEND_ENABLED: 'true',
    SMTP_RECIPIENT_ALLOWLIST: ALLOWED_TEST_MAILBOX,
  });
  const failClosedEmpty = evaluateSmtpRecipientAllowlist(ALLOWED_TEST_MAILBOX, {
    APP_ENV: 'staging',
    SMTP_AUTO_SEND_ENABLED: 'true',
    SMTP_RECIPIENT_ALLOWLIST: '',
  });
  const retryOk =
    classifySmtpError({ code: 'ETIMEDOUT', command: 'CONN' }).category === 'transient' &&
    classifySmtpError({ code: 'EAUTH', responseCode: 535 }).category === 'permanent' &&
    classifySmtpError({ code: 'ETIMEDOUT', command: 'DATA' }).category === 'ambiguous';

  const guardPass =
    allowOk.allowed === true &&
    blockOther.allowed === false &&
    blockOther.status === 'blocked_by_allowlist' &&
    failClosedEmpty.allowed === false &&
    failClosedEmpty.status === 'blocked_allowlist_required_in_staging' &&
    retryOk;

  console.log(`[Phase 92.10] Mode: ${isSend ? 'LIVE-SEND' : 'DRY-RUN (zero emails, zero DB writes)'}`);
  console.log(`[Phase 92.10] Recipient allowlist: ${ALLOWED_TEST_MAILBOX} ONLY`);
  console.log(`[Phase 92.10] Allowlist + retry classifier guards: ${guardPass ? 'PASS' : 'FAIL'}`);
  if (!guardPass) {
    process.exit(1);
  }

  const runId = crypto.randomBytes(4).toString('hex');
  const testOrderNum = `QM-P9210-${runId.toUpperCase()}`;

  // Synthetic non-secret placeholders only (never real OTPs or reset tokens printed)
  const triggers = [
    {
      key: 'welcome',
      category: 'auth',
      eventType: 'customer_registered',
      title: 'Welcome to QuickMart (Phase 92.10)',
      body: 'Staging trigger test for welcome email.',
      emailTemplate: 'welcome',
      templateData: { customerName: 'QuickMart Staging Test' },
    },
    {
      key: 'email_verification',
      category: 'auth',
      eventType: 'email_verification',
      title: 'Email Verification Requested (Phase 92.10)',
      body: 'A single-use verification code was requested for your registered email address.',
      emailTemplate: 'email_verification',
      templateData: { customerName: 'QuickMart Staging Test', otpCode: '000000', expiresMinutes: 10 },
    },
    {
      key: 'password_reset',
      category: 'auth',
      eventType: 'password_reset',
      title: 'Account Security Update (Phase 92.10)',
      body: 'A single-use account recovery request was recorded for your QuickMart account.',
      emailTemplate: 'password_reset',
      templateData: { customerName: 'QuickMart Staging Test', resetToken: 'STAGING-SYNTHETIC-TOKEN', expiresMinutes: 15 },
    },
    {
      key: 'password_changed',
      category: 'auth',
      eventType: 'password_changed',
      title: 'Account Credentials Updated (Phase 92.10)',
      body: 'Your QuickMart sign-in credentials were updated and previous sessions were signed out.',
      emailTemplate: 'password_changed',
      templateData: { customerName: 'QuickMart Staging Test' },
    },
    {
      key: 'order_confirmation',
      category: 'order',
      eventType: 'order_placed_cod',
      title: `Order #${testOrderNum} Confirmed`,
      body: 'Staging trigger test for COD order confirmation.',
      emailTemplate: 'order_confirmation',
      templateData: { customerName: 'QuickMart Staging Test', orderNumber: testOrderNum, totalLabel: '₹156.25', paymentMethod: 'COD' },
    },
    {
      key: 'order_cancelled',
      category: 'order',
      eventType: 'order_cancelled',
      title: `Order #${testOrderNum} Cancelled`,
      body: 'Staging trigger test for order cancellation.',
      emailTemplate: 'order_cancelled',
      templateData: { customerName: 'QuickMart Staging Test', orderNumber: testOrderNum, reason: 'Phase 92.10 controlled test' },
    },
    {
      key: 'order_dispatched',
      category: 'delivery',
      eventType: 'order_dispatched',
      title: `Order #${testOrderNum} Dispatched`,
      body: 'Staging trigger test for order dispatch.',
      emailTemplate: 'order_dispatched',
      templateData: { customerName: 'QuickMart Staging Test', orderNumber: testOrderNum },
    },
    {
      key: 'order_delivered',
      category: 'delivery',
      eventType: 'order_delivered',
      title: `Order #${testOrderNum} Delivered`,
      body: 'Staging trigger test for order delivery.',
      emailTemplate: 'order_delivered',
      templateData: { customerName: 'QuickMart Staging Test', orderNumber: testOrderNum },
    },
    {
      key: 'low_stock_alert',
      category: 'admin',
      eventType: 'low_stock_alert',
      title: 'Low Stock Alert (Phase 92.10)',
      body: 'Staging trigger test for low-stock admin alert.',
      emailTemplate: 'low_stock_alert',
      templateData: { productName: 'Tomato (Phase 92.10 Staging Test)', stockAvailable: 3, threshold: 5 },
    },
  ];

  if (!isSend) {
    for (const t of triggers) {
      console.log(`[DRY-RUN] ${t.key.padEnd(20)} | category=${t.category.padEnd(8)} | event=${t.eventType}`);
    }
    console.log(`\n[Phase 92.10] DRY-RUN SUMMARY: triggers=${triggers.length} | sent=0 | failed=0 | guards=PASS`);
    console.log('[Phase 92.10] Refund emails remain deferred until Razorpay integration.');
    return;
  }

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  const auditNoop = { log: async () => {} };
  const service = new NotificationsService(prisma, auditNoop);

  let sent = 0;
  let failed = 0;
  let dedupePassed = false;
  const statusRows = [];

  try {
    console.log('[Phase 92.10] SMTP status (no secrets):', service.getSmtpStatus());

    for (const t of triggers) {
      const dedupeKey = `p92_10_${runId}_${t.key}`;
      const res = await service.dispatchEventNotification({
        userId: null,
        recipientEmail: ALLOWED_TEST_MAILBOX,
        channelType: 'transactional',
        category: t.category,
        eventType: t.eventType,
        title: t.title,
        body: t.body,
        dedupeKey,
        emailTemplate: t.emailTemplate,
        templateData: t.templateData,
      });

      const ok = res.emailStatus === 'sent';
      if (ok) sent++;
      else failed++;
      statusRows.push({ trigger: t.key, status: res.status, emailStatus: res.emailStatus, deduped: res.deduped });
      console.log(`[${ok ? 'PASS' : 'FAIL'}] ${t.key.padEnd(20)} -> emailStatus=${res.emailStatus} | deduped=${res.deduped}`);

      // Verify DB-backed deduplication on the first trigger
      if (t.key === 'welcome') {
        const dup = await service.dispatchEventNotification({
          userId: null,
          recipientEmail: ALLOWED_TEST_MAILBOX,
          channelType: 'transactional',
          category: t.category,
          eventType: t.eventType,
          title: t.title,
          body: t.body,
          dedupeKey,
          emailTemplate: t.emailTemplate,
          templateData: t.templateData,
        });
        dedupePassed = dup.deduped === true && dup.emailStatus === 'deduped';
        console.log(`[${dedupePassed ? 'PASS' : 'FAIL'}] dedupe_check         -> emailStatus=${dup.emailStatus} | deduped=${dup.deduped}`);
      }
    }

    const negativeStockRows = await prisma.inventory.count({ where: { stockAvailable: { lt: 0 } } });
    console.log('\n[Phase 92.10] LIVE SUMMARY:', {
      runId,
      triggers: triggers.length,
      sent,
      failed,
      dedupePassed,
      negativeStockRows,
      refundEmails: 'DEFERRED_RAZORPAY',
    });
    console.log('\n[IMPORTANT] Immediately restore SMTP_AUTO_SEND_ENABLED=false in Azure App Service environment variables!');
  } finally {
    await prisma.$disconnect();
  }

  if (failed > 0 || !dedupePassed) process.exit(1);
}

main().catch((err) => {
  console.error('[Phase 92.10] ERROR:', err.message);
  process.exit(1);
});
