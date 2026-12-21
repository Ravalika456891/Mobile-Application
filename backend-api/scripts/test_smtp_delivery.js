'use strict';

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { renderQuickMartEmail } = require('../dist/notifications/email-templates.util');

function loadEnvFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

async function main() {
  loadEnvFile(path.join(__dirname, '../.env'));

  const host = String(process.env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = String(process.env.SMTP_SECURE || 'false').trim().toLowerCase() === 'true';
  const user = String(process.env.SMTP_USER || '').trim();
  const pass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '').trim();
  const from = String(process.env.SMTP_FROM || user).trim();
  const to = String(process.env.ADMIN_EMAIL || user).trim();

  console.log('SMTP_CONFIG_CHECK:', JSON.stringify({
    host,
    port,
    secure,
    tlsRejectUnauthorized: true,
    hasUser: Boolean(user),
    hasPass: Boolean(pass),
    passLength: pass.length,
    hasFrom: Boolean(from),
    hasRecipient: Boolean(to),
    autoSendEnabled: String(process.env.SMTP_AUTO_SEND_ENABLED || 'false').trim().toLowerCase() === 'true',
  }));

  if (!host || !port || !user || !pass || !from || !to) {
    console.log('SMTP_STATUS: MISSING_CONFIG');
    process.exit(1);
  }

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    tls: { rejectUnauthorized: true },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });

  console.log('STEP_1_VERIFY_HANDSHAKE: connecting via STARTTLS...');
  await transporter.verify();
  console.log('STEP_1_VERIFY_HANDSHAKE: PASS (authenticated & TLS verified)');

  const rendered = renderQuickMartEmail('welcome', {
    customerName: 'QuickMart Admin',
    message: 'This is a one-time SMTP STARTTLS verification test email.',
  });

  const info = await transporter.sendMail({
    from,
    to,
    subject: 'QuickMart SMTP Verification Test (STARTTLS)',
    html: rendered.html,
    text: rendered.text,
  });

  console.log('STEP_2_TEST_EMAIL: SENT', JSON.stringify({
    recipient: to,
    acceptedCount: Array.isArray(info.accepted) ? info.accepted.length : 0,
    rejectedCount: Array.isArray(info.rejected) ? info.rejected.length : 0,
    messageId: info.messageId || null,
    responseCode: String(info.response || '').split(' ')[0] || null,
  }));
}

main().catch((err) => {
  console.error('SMTP_TEST_ERROR:', JSON.stringify({
    code: err?.code || 'UNKNOWN',
    command: err?.command || null,
    responseCode: err?.responseCode || null,
    reason: String(err?.message || 'SMTP error')
      .replace(/\S+@\S+/g, '[EMAIL]')
      .slice(0, 180),
  }));
  process.exit(1);
});
