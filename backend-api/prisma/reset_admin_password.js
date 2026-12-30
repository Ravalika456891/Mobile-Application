/**
 * Guarded helper to safely reset an existing staging ADMIN user's password.
 *
 * SECURITY:
 * - Reads the new password interactively from stdin with echo disabled
 *   (never passed via CLI args, env vars, or shell history).
 * - Requires APP_ENV=staging, exact DB host/name, and CONFIRM_ADMIN_RESET=YES.
 * - Verifies the target account already holds an admin role (never promotes customers).
 * - Never prints passwords, hashes, or DATABASE_URL.
 *
 * Usage (Azure Portal -> App Service -> SSH):
 *   cd /home/site/wwwroot
 *   CONFIRM_ADMIN_RESET=YES node prisma/reset_admin_password.js <admin-email>
 */
const readline = require('readline');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const ADMIN_ROLES = [
  'super_admin',
  'store_manager',
  'inventory_manager',
  'order_manager',
  'customer_support',
  'delivery_manager',
  'pharmacist',
];

function assertResetAllowed(env = process.env) {
  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  if (appEnv !== 'staging') {
    throw new Error(`BLOCKED: Only APP_ENV=staging is allowed (got "${appEnv || 'missing'}").`);
  }
  const parsed = new URL(String(env.DATABASE_URL || '').trim());
  const host = String(parsed.hostname || '').trim().toLowerCase();
  const db = String(parsed.pathname || '').replace(/^\/+/, '').trim();
  if (host !== APPROVED_STAGING_DB_HOST || db !== APPROVED_STAGING_DB_NAME) {
    throw new Error(`BLOCKED: Database target mismatch (host="${host}", db="${db}").`);
  }
  if (env.CONFIRM_ADMIN_RESET !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_ADMIN_RESET=YES to confirm staging admin password reset.');
  }
}

function promptHidden(label) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: Boolean(process.stdin.isTTY),
    });
    const onData = (char) => {
      const s = String(char);
      if (s === '\n' || s === '\r' || s === '\u0004') {
        process.stdin.removeListener('data', onData);
      } else if (process.stdout.isTTY) {
        process.stdout.clearLine(0);
        process.stdout.cursorTo(0);
        process.stdout.write(label + '*'.repeat(rl.line.length));
      }
    };
    process.stdout.write(label);
    if (process.stdin.isTTY) process.stdin.on('data', onData);
    rl.question('', (answer) => {
      if (process.stdin.isTTY) process.stdin.removeListener('data', onData);
      process.stdout.write('\n');
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  assertResetAllowed(process.env);

  const email = String(process.argv[2] || '').trim().toLowerCase();
  if (!email || !email.includes('@')) {
    throw new Error('Usage: CONFIRM_ADMIN_RESET=YES node prisma/reset_admin_password.js <admin-email>');
  }

  const bcrypt = require('bcryptjs');
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
      },
    });
    if (!user) {
      throw new Error(`Admin user not found for email "${email}".`);
    }
    const roles = user.userRoles.map((ur) => ur.role.code);
    const hasAdminRole = roles.some((r) => ADMIN_ROLES.includes(r));
    if (!hasAdminRole) {
      throw new Error(`BLOCKED: "${email}" does not hold an admin role (roles: ${roles.join(', ') || 'none'}).`);
    }

    const pw1 = await promptHidden('Enter new admin password (min 12 chars): ');
    if (pw1.length < 12) {
      throw new Error('Password must be at least 12 characters long.');
    }
    const pw2 = await promptHidden('Confirm new admin password: ');
    if (pw1 !== pw2) {
      throw new Error('Passwords do not match.');
    }

    const passwordHash = await bcrypt.hash(pw1, 12);
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash },
    });

    console.log(
      `[Admin Reset] Password updated for ${user.email} (roles: ${roles.join(', ')}) at ${new Date().toISOString()}.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { assertResetAllowed, ADMIN_ROLES };

if (require.main === module) {
  main().catch((err) => {
    console.error('[Admin Reset] Error:', err.message || err);
    process.exit(1);
  });
}
