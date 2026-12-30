/**
 * Guarded, atomic staging-only helper to update an existing QuickMart Super Admin
 * account's details (name, email, phoneE164, password) IN PLACE.
 *
 * Pre-configured non-secret target values (override via flags if needed):
 *   fullName : ravalika
 *   email    : illuriravalika28@gmail.com
 *   phoneE164: +919392353129
 * Password is NEVER hardcoded — read strictly via hidden interactive stdin.
 *
 * SECURITY REQUIREMENTS:
 * - Default mode is --dry-run (zero database writes). Pass --apply only after review.
 * - Restricts execution to APP_ENV=staging AND exact DB target
 *   (quickmart.postgres.database.azure.com / quickmart_db).
 * - Requires CONFIRM_ADMIN_UPDATE=YES AND interactively typing "UPDATE".
 * - Stops and reports if 0 Super Admins exist (never creates/promotes/deletes).
 * - If >1 Super Admin exists, requires explicit --current-email=<email>.
 * - Validates email & phone uniqueness across ALL other accounts (id != target.id).
 * - Updates emailVerified=false when email changes (preserves if unchanged).
 *   (Note: User model has no phoneVerified column in current Prisma schema.)
 * - Uses existing backend password hashing: bcryptjs cost 12.
 * - Preserves account ID, UserRole links, RolePermission links, AuditLogs & history.
 * - Revokes ALL active RefreshToken sessions atomically (short-lived access JWTs
 *   expire naturally at JWT_ACCESS_EXPIRES_IN, default 15m).
 * - Records a secret-free AuditLog entry inside the same prisma.$transaction().
 * - Never prints or logs passwords, hashes, tokens, or DATABASE_URL.
 *
 * Usage (Azure Portal -> App Service -> SSH):
 *   cd /home/site/wwwroot
 *   node prisma/update_admin_details.js                                     # dry-run
 *   node prisma/update_admin_details.js --current-email=<email>             # dry-run (explicit)
 *   CONFIRM_ADMIN_UPDATE=YES node prisma/update_admin_details.js --apply    # apply
 */
const readline = require('readline');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const BCRYPT_SALT_ROUNDS = 12;

const DEFAULT_NEW_FULL_NAME = 'ravalika';
const DEFAULT_NEW_EMAIL = 'illuriravalika28@gmail.com';
const DEFAULT_NEW_PHONE = '+919392353129';

function assertUpdateAllowed(mode, env = process.env) {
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
  if (env.CONFIRM_ADMIN_UPDATE !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_ADMIN_UPDATE=YES to confirm staging Super Admin update.');
  }
}

function parseFlag(args, name) {
  const prefix = `--${name}=`;
  const found = args.find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length).trim() : '';
}

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validatePhoneE164(phone) {
  return /^\+\d{10,15}$/.test(phone);
}

function promptVisible(label) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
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
  assertUpdateAllowed(mode, process.env);

  const currentEmailFilter = parseFlag(args, 'current-email').toLowerCase();
  const nextName = (parseFlag(args, 'name') || DEFAULT_NEW_FULL_NAME).trim();
  const nextEmail = (parseFlag(args, 'email') || DEFAULT_NEW_EMAIL).trim().toLowerCase();
  const nextPhone = (parseFlag(args, 'phone') || DEFAULT_NEW_PHONE).trim();

  if (nextName.length < 2) throw new Error('Full name must be at least 2 characters.');
  if (!validateEmail(nextEmail)) throw new Error(`Invalid new email format: "${nextEmail}".`);
  if (!validatePhoneE164(nextPhone)) throw new Error(`Invalid new phone E.164 format: "${nextPhone}".`);

  const bcrypt = require('bcryptjs');
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const superAdmins = await prisma.user.findMany({
      where: {
        userRoles: { some: { role: { code: 'super_admin' } } },
        ...(currentEmailFilter ? { email: currentEmailFilter } : {}),
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneE164: true,
        emailVerified: true,
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
        _count: { select: { refreshTokens: { where: { revokedAt: null } } } },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (superAdmins.length === 0) {
      throw new Error(
        currentEmailFilter
          ? `STOPPED: No Super Admin found matching --current-email="${currentEmailFilter}". No account created or modified.`
          : 'STOPPED: No Super Admin account exists in staging DB. No account created or modified.'
      );
    }
    if (superAdmins.length > 1) {
      console.log('[Update Admin] Multiple Super Admin accounts found:');
      console.table(
        superAdmins.map((u) => ({
          id: u.id,
          name: u.fullName,
          email: u.email,
          phone: u.phoneE164,
          active: u.isActive,
          roles: u.userRoles.map((r) => r.role.code).join(', '),
        }))
      );
      throw new Error('STOPPED: Re-run with --current-email=<email> to select exactly one account.');
    }

    const target = superAdmins[0];
    const roles = target.userRoles.map((ur) => ur.role.code);

    // Check email & phone uniqueness across ALL other accounts
    const conflicts = await prisma.user.findMany({
      where: {
        id: { not: target.id },
        OR: [{ email: nextEmail }, { phoneE164: nextPhone }],
      },
      select: { id: true, email: true, phoneE164: true },
    });
    if (conflicts.length > 0) {
      const emailTaken = conflicts.some((c) => c.email === nextEmail);
      const phoneTaken = conflicts.some((c) => c.phoneE164 === nextPhone);
      throw new Error(
        `BLOCKED: Uniqueness conflict (${[emailTaken ? `email "${nextEmail}" already in use` : '', phoneTaken ? `phone "${nextPhone}" already in use` : ''].filter(Boolean).join(', ')}).`
      );
    }

    const emailChanged = nextEmail !== target.email;
    const phoneChanged = nextPhone !== target.phoneE164;
    const nextEmailVerified = emailChanged ? false : target.emailVerified;

    console.log(`[Update Admin] Mode: ${mode.toUpperCase()}`);
    console.log(`[Update Admin] Account ID: ${target.id} (preserved)`);
    console.log(`[Update Admin] Current   : name="${target.fullName}" | email=${target.email} | phone=${target.phoneE164} | emailVerified=${target.emailVerified}`);
    console.log(`[Update Admin] Target    : name="${nextName}" | email=${nextEmail} | phone=${nextPhone} | emailVerified=${nextEmailVerified}`);
    console.log(`[Update Admin] Roles preserved: ${roles.join(', ')}`);
    console.log(`[Update Admin] Active refresh sessions to revoke: ${target._count.refreshTokens}`);
    console.log('[Update Admin] Note: phoneVerified column does not exist on User model; short-lived access JWTs expire naturally (15m default).');

    if (mode === 'dry-run') {
      console.log('[Update Admin] Dry run complete — ZERO database records modified.');
      return;
    }

    const confirmation = await promptVisible(
      `Type UPDATE to modify Super Admin id=${target.id} (${target.email} -> ${nextEmail}): `
    );
    if (confirmation.trim() !== 'UPDATE') {
      console.log('[Update Admin] Aborted by operator — ZERO database records modified.');
      return;
    }

    const pw1 = await promptHidden('Enter new Super Admin password (min 12 chars): ');
    if (pw1.length < 12) {
      throw new Error('Password must be at least 12 characters long.');
    }
    const pw2 = await promptHidden('Confirm new Super Admin password: ');
    if (pw1 !== pw2) {
      throw new Error('Passwords do not match.');
    }

    const passwordHash = await bcrypt.hash(pw1, BCRYPT_SALT_ROUNDS);
    const now = new Date();
    const updatedFields = [
      ...(nextName !== target.fullName ? ['fullName'] : []),
      ...(emailChanged ? ['email', 'emailVerified'] : []),
      ...(phoneChanged ? ['phoneE164'] : []),
      'passwordHash',
    ];

    const result = await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: target.id },
        data: {
          fullName: nextName,
          email: nextEmail,
          phoneE164: nextPhone,
          emailVerified: nextEmailVerified,
          passwordHash,
        },
      });
      const revoked = await tx.refreshToken.updateMany({
        where: { userId: target.id, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: target.id,
          actorRole: 'super_admin',
          action: 'ADMIN_DETAILS_UPDATED_CLI',
          entityType: 'User',
          entityId: target.id,
          diffJson: {
            updatedFields,
            previousEmail: emailChanged ? target.email : undefined,
            newEmail: emailChanged ? nextEmail : undefined,
            rolesPreserved: roles,
            emailVerified: nextEmailVerified,
            revokedRefreshSessions: revoked.count,
            passwordUpdated: true,
            source: 'ssh-update-admin-details-helper',
            environment: 'staging',
          },
        },
      });
      return { revokedCount: revoked.count };
    });

    console.log(
      `[Update Admin] SUCCESS: Updated id=${target.id} (${nextEmail}), fields=[${updatedFields.join(', ')}], revoked ${result.revokedCount} refresh session(s), preserved roles [${roles.join(', ')}], AuditLog recorded at ${now.toISOString()}.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = {
  assertUpdateAllowed,
  validateEmail,
  validatePhoneE164,
  BCRYPT_SALT_ROUNDS,
  DEFAULT_NEW_FULL_NAME,
  DEFAULT_NEW_EMAIL,
  DEFAULT_NEW_PHONE,
};

if (require.main === module) {
  main().catch((err) => {
    console.error('[Update Admin] Error:', err.message || err);
    process.exit(1);
  });
}
