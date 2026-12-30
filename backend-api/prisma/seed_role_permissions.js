/**
 * Guarded, idempotent staging script to populate default RolePermission mappings
 * matching QuickMart's least-privilege RBAC design.
 *
 * SAFETY:
 * - Default mode is --dry-run (zero DB writes).
 * - Uses skipDuplicates: true (never overwrites or deletes existing mappings).
 * - Requires APP_ENV=staging, approved DB target (quickmart.postgres.database.azure.com / quickmart_db),
 *   and CONFIRM_STAGING_RBAC_SEED=YES for --apply.
 *
 * Usage:
 *   node prisma/seed_role_permissions.js            # --dry-run
 *   CONFIRM_STAGING_RBAC_SEED=YES node prisma/seed_role_permissions.js --apply
 */
const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';

const DEFAULT_ROLE_PERMISSIONS = {
  super_admin: ['catalog:write', 'inventory:adjust', 'orders:manage', 'orders:refund', 'rx:review', 'audit:read'],
  store_manager: ['catalog:write', 'inventory:adjust', 'orders:manage', 'orders:refund', 'audit:read'],
  inventory_manager: ['catalog:write', 'inventory:adjust'],
  order_manager: ['orders:manage', 'orders:refund'],
  delivery_manager: ['orders:manage'],
  customer_support: ['orders:manage'],
  pharmacist: ['rx:review'],
};

function assertStagingMutationAllowed(mode, env = process.env) {
  if (mode === 'dry-run') return;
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
  if (env.CONFIRM_STAGING_RBAC_SEED !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_STAGING_RBAC_SEED=YES to confirm.');
  }
}

async function main() {
  const mode = process.argv.includes('--apply') ? 'apply' : 'dry-run';
  assertStagingMutationAllowed(mode, process.env);

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const [roles, perms] = await Promise.all([
      prisma.role.findMany({ select: { id: true, code: true } }),
      prisma.permission.findMany({ select: { id: true, code: true } }),
    ]);
    const roleByCode = new Map(roles.map((r) => [r.code, r.id]));
    const permByCode = new Map(perms.map((p) => [p.code, p.id]));

    const rows = [];
    for (const [roleCode, permCodes] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
      const roleId = roleByCode.get(roleCode);
      if (!roleId) continue;
      for (const permCode of permCodes) {
        const permissionId = permByCode.get(permCode);
        if (permissionId) rows.push({ roleId, permissionId });
      }
    }

    console.log(`[RBAC Seed] Mode: ${mode.toUpperCase()} | RolePermission pairs prepared: ${rows.length}`);
    if (mode === 'dry-run') {
      console.log('[RBAC Seed] Dry run complete — ZERO DB writes.');
      return;
    }

    const res = await prisma.rolePermission.createMany({ data: rows, skipDuplicates: true });
    console.log(`[RBAC Seed] APPLY complete: inserted ${res.count} new RolePermission row(s).`);
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { DEFAULT_ROLE_PERMISSIONS, assertStagingMutationAllowed };
if (require.main === module) {
  main().catch((err) => {
    console.error('[RBAC Seed] Error:', err.message || err);
    process.exit(1);
  });
}
