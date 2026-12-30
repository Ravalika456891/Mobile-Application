/**
 * Guarded, staging-only script to provision an initial Super Administrator account
 * when no active super_admin exists yet.
 *
 * SECURITY REQUIREMENTS:
 * - Default mode is --dry-run (zero database writes). Pass --apply to create.
 * - Restricts execution to APP_ENV=staging AND exact staging DB host/name
 *   (quickmart.postgres.database.azure.com / quickmart_db).
 * - Requires CONFIRM_PROVISION_ADMIN=YES AND interactive confirmation "PROVISION".
 * - Refuses to overwrite or promote any existing user account (email OR phone).
 * - Reads password via hidden interactive stdin input (min 12 chars; no CLI args,
 *   no env vars, no shell history).
 * - Uses existing backend hashing: bcryptjs cost 12.
 * - Runs User create, UserRole link, and secret-free AuditLog inside one transaction.
 * - Never prints passwords, hashes, tokens, or DATABASE_URL.
 *
 * Usage (Azure Portal -> App Service -> SSH):
 *   cd /home/site/wwwroot
 *   node prisma/provision_staging_admin.js <email> <phoneE164> "<fullName>"          # dry-run
 *   CONFIRM_PROVISION_ADMIN=YES node prisma/provision_staging_admin.js <email> <phoneE164> "<fullName>" --apply
 */
const readline = require('readline');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const BCRYPT_SALT_ROUNDS = 12;
const TARGET_ROLE_CODE = 'super_admin';

function assertProvisionAllowed(mode, env = process.env) {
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
  if (env.CONFIRM_PROVISION_ADMIN !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_PROVISION_ADMIN=YES to confirm staging admin provisioning.');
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

async function main() {
  const rawArgs = process.argv.slice(2);
  const mode = rawArgs.includes('--apply') ? 'apply' : 'dry-run';
  const positional = rawArgs.filter((a) => !a.startsWith('--'));
  const email = String(positional[0] || '').trim().toLowerCase();
  const phoneE164 = String(positional[1] || '').trim();
  const fullName = String(positional[2] || '').trim();

  assertProvisionAllowed(mode, process.env);

  if (!email.includes('@') || !/^\+\d{10,15}$/.test(phoneE164) || fullName.length < 2) {
    throw new Error(
      'Usage: node prisma/provision_staging_admin.js <email> <+E164phone> "<fullName>" [--apply]'
    );
  }

  const bcrypt = require('bcryptjs');
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const [existingUser, existingSuperAdminCount, role] = await Promise.all([
      prisma.user.findFirst({
        where: { OR: [{ email }, { phoneE164 }] },
        select: { id: true, email: true },
      }),
      prisma.user.count({
        where: {
          isActive: true,
          userRoles: { some: { role: { code: TARGET_ROLE_CODE } } },
        },
      }),
      prisma.role.findUnique({ where: { code: TARGET_ROLE_CODE } }),
    ]);

    if (!role) {
      throw new Error(`Role "${TARGET_ROLE_CODE}" is missing in DB. Run seed roles first.`);
    }
    if (existingUser) {
      throw new Error(
        `BLOCKED: A user with that email or phone already exists (${existingUser.email}). Never overwrites or promotes existing accounts.`
      );
    }

    console.log(`[Provision Admin] Mode: ${mode.toUpperCase()}`);
    console.log(`[Provision Admin] Target: ${email} | Role: ${TARGET_ROLE_CODE} | Name: ${fullName}`);
    console.log(`[Provision Admin] Existing active super_admin count: ${existingSuperAdminCount}`);

    if (mode === 'dry-run') {
      console.log('[Provision Admin] Dry run complete — ZERO database records modified.');
      return;
    }

    const confirmation = await promptVisible(
      `Type PROVISION to create staging ${TARGET_ROLE_CODE} account for ${email}: `
    );
    if (confirmation.trim() !== 'PROVISION') {
      console.log('[Provision Admin] Aborted by operator — ZERO database records modified.');
      return;
    }

    const pw1 = await promptHidden('Enter initial admin password (min 12 chars): ');
    if (pw1.length < 12) {
      throw new Error('Password must be at least 12 characters long.');
    }
    const pw2 = await promptHidden('Confirm initial admin password: ');
    if (pw1 !== pw2) {
      throw new Error('Passwords do not match.');
    }

    const passwordHash = await bcrypt.hash(pw1, BCRYPT_SALT_ROUNDS);
    const now = new Date();

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          fullName,
          email,
          phoneE164,
          passwordHash,
          emailVerified: true,
          isActive: true,
        },
      });
      await tx.userRole.create({
        data: { userId: user.id, roleId: role.id },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: user.id,
          actorRole: TARGET_ROLE_CODE,
          action: 'ADMIN_ACCOUNT_PROVISIONED_CLI',
          entityType: 'User',
          entityId: user.id,
          diffJson: {
            email: user.email,
            role: TARGET_ROLE_CODE,
            source: 'ssh-provision-helper',
            environment: 'staging',
          },
        },
      });
      return user;
    });

    console.log(
      `[Provision Admin] SUCCESS: Created ${created.email} (${TARGET_ROLE_CODE}) with AuditLog entry at ${now.toISOString()}.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { assertProvisionAllowed, BCRYPT_SALT_ROUNDS, TARGET_ROLE_CODE };

if (require.main === module) {
  main().catch((err) => {
    console.error('[Provision Admin] Error:', err.message || err);
    process.exit(1);
  });
}
