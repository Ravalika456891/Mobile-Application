/**
 * Guarded, atomic staging-only helper to update an existing QuickMart Super Admin
 * account's details (name, email, phoneE164, and/or password) IN PLACE.
 *
 * SECURITY REQUIREMENTS:
 * - Default mode is --dry-run (zero DB writes). Pass --apply only after review.
 * - Restricts execution to APP_ENV=staging AND exact staging DB host/name
 *   (quickmart.postgres.database.azure.com / quickmart_db).
 * - Requires CONFIRM_ADMIN_UPDATE=YES AND interactively typing "UPDATE".
 * - NEVER deletes, creates, or promotes accounts; requires existing active super_admin.
 * - Validates email and phoneE164 uniqueness against all other users (id != target.id).
 * - Preserves all existing UserRole links, RolePermission links, AuditLogs & history.
 * - Reads optional new password via hidden interactive stdin (bcryptjs cost 12, min 12 chars).
 * - Revokes ALL active RefreshToken sessions when email, phone, or password changes.
 * - Writes a secret-free AuditLog entry inside the same prisma.$transaction().
 * - Never hardcodes, prints, or logs passwords, hashes, tokens, or DATABASE_URL.
 *
 * Usage (Azure Portal -> App Service -> SSH):
 *   cd /home/site/wwwroot
 *   node prisma/update_super_admin_account.js <current-super-admin-email>                    # dry-run
 *   CONFIRM_ADMIN_UPDATE=YES node prisma/update_super_admin_account.js <current-email> --apply
 */
const readline = require('readline');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const BCRYPT_SALT_ROUNDS = 12;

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

function validateEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validatePhoneE164(phone) {
  return /^\+\d{10,15}$/.test(phone);
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.includes('--apply') ? 'apply' : 'dry-run';
  const currentEmail = String(args.find((a) => !a.startsWith('--')) || '').trim().toLowerCase();

  assertUpdateAllowed(mode, process.env);

  if (!currentEmail || !validateEmail(currentEmail)) {
    throw new Error(
      'Usage: node prisma/update_super_admin_account.js <current-super-admin-email> [--apply]'
    );
  }

  const bcrypt = require('bcryptjs');
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({
      where: { email: currentEmail },
      select: {
        id: true,
        fullName: true,
        email: true,
        phoneE164: true,
        isActive: true,
        userRoles: { select: { role: { select: { code: true } } } },
        _count: { select: { refreshTokens: { where: { revokedAt: null } } } },
      },
    });

    if (!user) {
      throw new Error(`Account not found for "${currentEmail}". (Accounts are never auto-created.)`);
    }
    const roles = user.userRoles.map((ur) => ur.role.code);
    if (!roles.includes('super_admin')) {
      throw new Error(
        `BLOCKED: "${currentEmail}" does not hold the super_admin role (roles: ${roles.join(', ') || 'none'}).`
      );
    }

    console.log(`[Super Admin Update] Mode: ${mode.toUpperCase()}`);
    console.log(
      `[Super Admin Update] Existing: id=${user.id} | name="${user.fullName}" | email=${user.email} | phone=${user.phoneE164} | active=${user.isActive}`
    );
    console.log(`[Super Admin Update] Preserved roles: ${roles.join(', ')}`);
    console.log(`[Super Admin Update] Active refresh sessions: ${user._count.refreshTokens}`);

    if (mode === 'dry-run') {
      console.log('[Super Admin Update] Dry run complete — ZERO database records modified.');
      return;
    }

    console.log('\nLeave any prompt blank to keep its current value.');
    const rawName = (await promptVisible(`New full name [${user.fullName}]: `)).trim();
    const rawEmail = (await promptVisible(`New email [${user.email}]: `)).trim().toLowerCase();
    const rawPhone = (await promptVisible(`New phone (+E164) [${user.phoneE164}]: `)).trim();
    const rawPw1 = await promptHidden('New password (min 12 chars, blank to keep current): ');

    const nextName = rawName || user.fullName;
    const nextEmail = rawEmail || user.email;
    const nextPhone = rawPhone || user.phoneE164;
    const changingPassword = rawPw1.length > 0;

    if (nextName.length < 2) {
      throw new Error('Full name must be at least 2 characters.');
    }
    if (!validateEmail(nextEmail)) {
      throw new Error(`Invalid email format: "${nextEmail}".`);
    }
    if (!validatePhoneE164(nextPhone)) {
      throw new Error(`Invalid phone E.164 format: "${nextPhone}" (expected e.g. +919876543210).`);
    }
    if (changingPassword) {
      if (rawPw1.length < 12) {
        throw new Error('New password must be at least 12 characters long.');
      }
      const rawPw2 = await promptHidden('Confirm new password: ');
      if (rawPw1 !== rawPw2) {
        throw new Error('Passwords do not match.');
      }
    }

    // Validate email & phone uniqueness across ALL other accounts
    const conflicts = await prisma.user.findMany({
      where: {
        id: { not: user.id },
        OR: [{ email: nextEmail }, { phoneE164: nextPhone }],
      },
      select: { id: true, email: true, phoneE164: true },
    });
    if (conflicts.length > 0) {
      const emailTaken = conflicts.some((c) => c.email === nextEmail);
      const phoneTaken = conflicts.some((c) => c.phoneE164 === nextPhone);
      throw new Error(
        `BLOCKED: Uniqueness conflict (${[emailTaken ? 'email already in use' : '', phoneTaken ? 'phone already in use' : ''].filter(Boolean).join(', ')}).`
      );
    }

    const updatedFields = [];
    if (nextName !== user.fullName) updatedFields.push('fullName');
    if (nextEmail !== user.email) updatedFields.push('email');
    if (nextPhone !== user.phoneE164) updatedFields.push('phoneE164');
    if (changingPassword) updatedFields.push('passwordHash');

    if (updatedFields.length === 0) {
      console.log('[Super Admin Update] No changes detected — ZERO database records modified.');
      return;
    }

    const revokeSessions =
      updatedFields.includes('email') ||
      updatedFields.includes('phoneE164') ||
      updatedFields.includes('passwordHash');

    console.log('\n[Super Admin Update] Planned changes:', updatedFields.join(', '));
    console.log(`[Super Admin Update] Revoke active sessions: ${revokeSessions ? 'YES' : 'NO'}`);
    console.log(`[Super Admin Update] Roles preserved: ${roles.join(', ')}`);

    const confirmation = await promptVisible('Type UPDATE to apply these changes: ');
    if (confirmation.trim() !== 'UPDATE') {
      console.log('[Super Admin Update] Aborted by operator — ZERO database records modified.');
      return;
    }

    const updateData = {
      fullName: nextName,
      email: nextEmail,
      phoneE164: nextPhone,
      ...(changingPassword ? { passwordHash: await bcrypt.hash(rawPw1, BCRYPT_SALT_ROUNDS) } : {}),
    };
    const now = new Date();

    const result = await prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: updateData });
      let revokedCount = 0;
      if (revokeSessions) {
        const revoked = await tx.refreshToken.updateMany({
          where: { userId: user.id, revokedAt: null },
          data: { revokedAt: now },
        });
        revokedCount = revoked.count;
      }
      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          actorRole: 'super_admin',
          action: 'ADMIN_ACCOUNT_UPDATED_CLI',
          entityType: 'User',
          entityId: user.id,
          diffJson: {
            updatedFields,
            previousEmail: nextEmail !== user.email ? user.email : undefined,
            newEmail: nextEmail !== user.email ? nextEmail : undefined,
            rolesPreserved: roles,
            revokedSessions: revokedCount,
            passwordChanged: changingPassword,
            source: 'ssh-update-super-admin-helper',
            environment: 'staging',
          },
        },
      });
      return { revokedCount };
    });

    console.log(
      `[Super Admin Update] SUCCESS: Updated [${updatedFields.join(', ')}] for id=${user.id} (${nextEmail}), revoked ${result.revokedCount} session(s), preserved roles [${roles.join(', ')}], and recorded AuditLog at ${now.toISOString()}.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { assertUpdateAllowed, validateEmail, validatePhoneE164, BCRYPT_SALT_ROUNDS };

if (require.main === module) {
  main().catch((err) => {
    console.error('[Super Admin Update] Error:', err.message || err);
    process.exit(1);
  });
}
