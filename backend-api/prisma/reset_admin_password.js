/**
 * Guarded, atomic helper to safely reset an existing staging ADMIN user's password.
 *
 * SECURITY REQUIREMENTS:
 * - Default mode is --dry-run (zero database writes). Pass --apply to mutate.
 * - Restricts execution to APP_ENV=staging AND exact staging DB host/name
 *   (quickmart.postgres.database.azure.com / quickmart_db).
 * - Requires CONFIRM_ADMIN_RESET=YES AND interactive confirmation typing "RESET".
 * - Resets ONLY an explicitly identified existing admin account
 *   (never creates or promotes accounts).
 * - Reads the new password via hidden interactive stdin input (no CLI args,
 *   no env vars, no shell history).
 * - Uses existing backend password hashing mechanism: bcryptjs cost 12.
 * - Atomically updates passwordHash, revokes ALL active RefreshToken rows,
 *   and writes an AuditLog record (with zero secrets stored).
 * - Never hardcodes, prints, or logs passwords, hashes, or DATABASE_URL.
 *
 * Usage (Azure Portal -> App Service -> SSH):
 *   cd /home/site/wwwroot
 *   node prisma/reset_admin_password.js <admin-email>                    # dry-run
 *   CONFIRM_ADMIN_RESET=YES node prisma/reset_admin_password.js <admin-email> --apply
 */
const readline = require('readline');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const BCRYPT_SALT_ROUNDS = 12; // Matches backend-api/src/auth/auth.service.ts
const ADMIN_ROLES = [
  'super_admin',
  'store_manager',
  'inventory_manager',
  'order_manager',
  'customer_support',
  'delivery_manager',
  'pharmacist',
];

function assertResetAllowed(mode, env = process.env) {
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
  if (env.CONFIRM_ADMIN_RESET !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_ADMIN_RESET=YES to confirm staging admin password reset.');
  }
}

function promptVisible(label) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    rl.question(label, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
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
  const args = process.argv.slice(2);
  const mode = args.includes('--apply') ? 'apply' : 'dry-run';
  const emailArg = args.find((a) => !a.startsWith('--')) || '';
  const email = String(emailArg).trim().toLowerCase();

  assertResetAllowed(mode, process.env);

  if (!email || !email.includes('@')) {
    throw new Error(
      'Usage: node prisma/reset_admin_password.js <admin-email> [--apply]'
    );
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
        _count: {
          select: {
            refreshTokens: { where: { revokedAt: null } },
          },
        },
      },
    });
    if (!user) {
      throw new Error(`Admin user not found for email "${email}". (Accounts are never auto-created.)`);
    }
    const roles = user.userRoles.map((ur) => ur.role.code);
    const adminRoles = roles.filter((r) => ADMIN_ROLES.includes(r));
    if (adminRoles.length === 0) {
      throw new Error(
        `BLOCKED: "${email}" does not hold an admin role (roles: ${roles.join(', ') || 'none'}). Accounts are never auto-promoted.`
      );
    }

    console.log(`[Admin Reset] Mode: ${mode.toUpperCase()}`);
    console.log(`[Admin Reset] Target: ${user.email} | Active: ${user.isActive} | Roles: ${roles.join(', ')}`);
    console.log(`[Admin Reset] Active refresh sessions to revoke: ${user._count.refreshTokens}`);

    if (mode === 'dry-run') {
      console.log('[Admin Reset] Dry run complete — ZERO database records modified.');
      return;
    }

    const confirmation = await promptVisible(
      `Type RESET to confirm password reset & session revocation for ${user.email}: `
    );
    if (confirmation.trim() !== 'RESET') {
      console.log('[Admin Reset] Aborted by operator — ZERO database records modified.');
      return;
    }

    const pw1 = await promptHidden('Enter new admin password (min 12 chars): ');
    if (pw1.length < 12) {
      throw new Error('Password must be at least 12 characters long.');
    }
    const pw2 = await promptHidden('Confirm new admin password: ');
    if (pw1 !== pw2) {
      throw new Error('Passwords do not match.');
    }

    const passwordHash = await bcrypt.hash(pw1, BCRYPT_SALT_ROUNDS);
    const now = new Date();
    const primaryRole = adminRoles[0];

    const result = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash },
      });
      const revoked = await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          actorRole: primaryRole,
          action: 'ADMIN_PASSWORD_RESET_CLI',
          entityType: 'User',
          entityId: user.id,
          diffJson: {
            email: user.email,
            roles,
            revokedSessions: revoked.count,
            source: 'ssh-reset-helper',
            environment: 'staging',
            passwordReset: true,
          },
        },
      });
      return { revokedCount: revoked.count };
    });

    console.log(
      `[Admin Reset] SUCCESS: ${user.email} password updated, ${result.revokedCount} refresh session(s) revoked, and AuditLog entry recorded at ${now.toISOString()}.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { assertResetAllowed, ADMIN_ROLES, BCRYPT_SALT_ROUNDS };

if (require.main === module) {
  main().catch((err) => {
    console.error('[Admin Reset] Error:', err.message || err);
    process.exit(1);
  });
}
