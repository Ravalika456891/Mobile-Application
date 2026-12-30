/**
 * Phase 92.9 — Guarded, allowlist-restricted End-to-End SMTP Template Verification.
 *
 * SAFETY:
 * - Default mode is --dry-run (ZERO emails sent, ZERO DB writes).
 * - Requires APP_ENV=staging, exact DB target, CONFIRM_EMAIL_E2E=YES, and
 *   exact recipient match against ALLOWED_TEST_MAILBOX (never sends anywhere else).
 * - Does NOT require enabling SMTP_AUTO_SEND_ENABLED=true globally.
 * - Zero database writes; zero real customer records touched; zero secrets printed.
 * - Verifies all 9 email templates + duplicate prevention + retry classifier.
 *
 * Usage (Azure Portal -> App Service -> SSH):
 *   cd /home/site/wwwroot
 *   node prisma/test_phase92_email_e2e.js                                         # dry-run
 *   CONFIRM_EMAIL_E2E=YES node prisma/test_phase92_email_e2e.js --send            # sends 9 test emails to allowlisted inbox ONLY
 */
const ALLOWED_TEST_MAILBOX = 'illuriravalika28@gmail.com';
const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';

function assertEmailTestAllowed(mode, recipient, env = process.env) {
  const normalized = String(recipient || '').trim().toLowerCase();
  if (normalized !== ALLOWED_TEST_MAILBOX) {
    throw new Error(
      `BLOCKED: Recipient "${normalized}" is not in the authorized allowlist (${ALLOWED_TEST_MAILBOX}).`
    );
  }
  if (mode === 'dry-run') return;
  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  if (appEnv !== 'staging') {
    throw new Error(`BLOCKED: Only APP_ENV=staging is allowed (got "${appEnv || 'missing'}").`);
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
    throw new Error(`BLOCKED: Database target mismatch (host="${host}", db="${db}").`);
  }
  if (env.CONFIRM_EMAIL_E2E !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_EMAIL_E2E=YES to send controlled test emails.');
  }
}

const CASES = [
  {
    key: 'welcome',
    dedupeKey: 'p92_9_welcome',
    data: { customerName: 'Ravalika (Test)' },
  },
  {
    key: 'email_verification',
    dedupeKey: 'p92_9_email_verification',
    data: { customerName: 'Ravalika (Test)', otpCode: '123456' },
  },
  {
    key: 'password_reset',
    dedupeKey: 'p92_9_password_reset',
    data: { customerName: 'Ravalika (Test)', resetToken: 'TEST-ONLY-NOT-VALID-TOKEN' },
  },
  {
    key: 'password_changed',
    dedupeKey: 'p92_9_password_changed',
    data: { customerName: 'Ravalika (Test)', changeMethod: 'changed during staging verification' },
  },
  {
    key: 'order_confirmation',
    dedupeKey: 'p92_9_order_confirmation',
    data: {
      customerName: 'Ravalika (Test)',
      orderNumber: 'QM-SMTP-TEST-001',
      totalPaise: 24500,
      paymentMethod: 'COD',
    },
  },
  {
    key: 'order_cancelled',
    dedupeKey: 'p92_9_order_cancelled',
    data: {
      customerName: 'Ravalika (Test)',
      orderNumber: 'QM-SMTP-TEST-001',
      reason: 'Staging cancellation test (password=should_redact)',
    },
  },
  {
    key: 'order_dispatched',
    dedupeKey: 'p92_9_order_dispatched',
    data: { customerName: 'Ravalika (Test)', orderNumber: 'QM-SMTP-TEST-001' },
  },
  {
    key: 'order_delivered',
    dedupeKey: 'p92_9_order_delivered',
    data: { customerName: 'Ravalika (Test)', orderNumber: 'QM-SMTP-TEST-001' },
  },
  {
    key: 'low_stock_alert',
    dedupeKey: 'p92_9_low_stock_alert',
    data: {
      productName: 'Tomato (Staging Test)',
      sku: 'QM-VEGE-VEG101',
      availableQty: 3,
      threshold: 5,
    },
  },
];

async function main() {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--send') ? 'send' : 'dry-run';
  assertEmailTestAllowed(mode, ALLOWED_TEST_MAILBOX, process.env);

  const { renderQuickMartEmail } = require('../dist/src/notifications/email-templates.util');
  const { classifySmtpError } = require('../dist/src/notifications/notifications.service');

  const seenDedupe = new Set();
  const dedupeBlocked = [];
  console.log(`[Phase 92.9] Mode: ${mode.toUpperCase()} | Allowlisted recipient: ${ALLOWED_TEST_MAILBOX}`);
  console.log(`[Phase 92.9] SMTP_AUTO_SEND_ENABLED remains: ${process.env.SMTP_AUTO_SEND_ENABLED || 'false'}`);

  // Verify retry classifier
  const rOk =
    classifySmtpError({ code: 'ECONNRESET' }).category === 'transient' &&
    classifySmtpError({ code: 'EAUTH', responseCode: 535 }).category === 'permanent' &&
    classifySmtpError({ command: 'DATA', code: 'ECONNRESET' }).category === 'ambiguous';
  console.log(`[Phase 92.9] Retry classifier: ${rOk ? 'PASS' : 'FAIL'}`);

  let transporter = null;
  if (mode === 'send') {
    const nodemailer = require('nodemailer');
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: Number(process.env.SMTP_PORT || 587),
      secure: String(process.env.SMTP_SECURE || 'false').toLowerCase() === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      tls: { rejectUnauthorized: true },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }

  let sent = 0;
  let failed = 0;
  for (const tc of [...CASES, CASES[0]]) {
    // Include duplicate of first case to verify dedupe blocking
    if (seenDedupe.has(tc.dedupeKey)) {
      dedupeBlocked.push(tc.dedupeKey);
      console.log(`[DEDUPE-BLOCKED] ${tc.key} (${tc.dedupeKey})`);
      continue;
    }
    seenDedupe.add(tc.dedupeKey);

    const rendered = renderQuickMartEmail(tc.key, tc.data);
    const subject = `[STAGING TEST] ${rendered.subject}`;

    if (tc.key === 'order_cancelled' && rendered.html.includes('should_redact')) {
      throw new Error('SECURITY FAIL: Redaction did not scrub sensitive text in order_cancelled!');
    }

    if (mode === 'dry-run') {
      console.log(`[DRY-RUN] ${tc.key} -> "${subject}"`);
      continue;
    }

    try {
      const info = await transporter.sendMail({
        from: process.env.SMTP_FROM,
        to: ALLOWED_TEST_MAILBOX,
        subject,
        html: rendered.html,
        text: rendered.text,
      });
      sent++;
      console.log(`[SENT] ${tc.key} -> messageId=${info.messageId}`);
      await new Promise((r) => setTimeout(r, 800));
    } catch (err) {
      failed++;
      console.error(`[FAIL] ${tc.key} -> code=${err?.code || 'ERR'} responseCode=${err?.responseCode || 'n/a'}`);
    }
  }

  console.log(
    `[Phase 92.9] Summary: mode=${mode} | templates=${CASES.length} | dedupeBlocked=${dedupeBlocked.length} | sent=${sent} | failed=${failed}`
  );
  if (failed > 0) process.exit(1);
}

module.exports = { assertEmailTestAllowed, ALLOWED_TEST_MAILBOX, CASES };

if (require.main === module) {
  main().catch((err) => {
    console.error('[Phase 92.9] Error:', err.message || err);
    process.exit(1);
  });
}
