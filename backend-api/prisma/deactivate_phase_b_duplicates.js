/**
 * Phase B — Reversible soft-deactivation script for 3 additional approved QuickMart duplicates.
 *
 * Included (approved):
 *   - pc-sf-03 -> pc-3 (Nivea Soft Light Moisturizing Cream, 200 ml)
 *   - pc-sf-01 -> pc-6 (Himalaya Purifying Neem Face Wash, 150 ml)
 *   - sn-cake-britannia-rusk -> bk-6 (Britannia Toastea Premium Wheat Rusk)
 *
 * Kept active (distinct / separate review):
 *   - grain-corn-flour & cook-corn-flour (different primary variant sizes: 200g vs 100g)
 *   - dairy-ghee-1 & cook-ghee (unbranded vs Amul A2)
 *
 * SAFETY:
 * - Soft-deactivates only (`isActive: false`); NEVER hard-deletes rows or merges warehouse inventory.
 * - Requires APP_ENV=staging (blocks missing, production, and unknown deployment environments).
 * - Verifies DATABASE_URL targets quickmart.postgres.database.azure.com / quickmart_db without printing secrets.
 * - Requires CONFIRM_STAGING_DUPLICATE_DEACTIVATION=YES for --apply and --restore.
 * - Saves previous per-product `isActive` states before --apply so --restore restores exact prior state.
 *
 * Usage:
 *   node prisma/deactivate_phase_b_duplicates.js            # --dry-run (default, zero DB writes)
 *   CONFIRM_STAGING_DUPLICATE_DEACTIVATION=YES node prisma/deactivate_phase_b_duplicates.js --apply
 *   CONFIRM_STAGING_DUPLICATE_DEACTIVATION=YES node prisma/deactivate_phase_b_duplicates.js --restore
 */
const fs = require('fs');
const path = require('path');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';

const DUPLICATE_TO_CANONICAL = [
  { duplicateId: 'pc-sf-03', canonicalId: 'pc-3', label: 'Nivea Soft Light Moisturizing Cream (200 ml)' },
  { duplicateId: 'pc-sf-01', canonicalId: 'pc-6', label: 'Himalaya Purifying Neem Face Wash (150 ml)' },
  { duplicateId: 'sn-cake-britannia-rusk', canonicalId: 'bk-6', label: 'Britannia Toastea Premium Wheat Rusk' },
];

const SNAPSHOT_FILE = path.join(__dirname, 'phase_b_prev_state.json');

function parseDatabaseTarget(databaseUrl) {
  if (!databaseUrl || typeof databaseUrl !== 'string') {
    throw new Error('BLOCKED: DATABASE_URL is missing; cannot verify approved staging database target.');
  }
  let parsed;
  try {
    parsed = new URL(databaseUrl.trim());
  } catch {
    throw new Error('BLOCKED: DATABASE_URL could not be parsed; cannot verify approved staging database target.');
  }
  const protocol = String(parsed.protocol || '').toLowerCase();
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
    throw new Error(`BLOCKED: Unsupported database protocol "${protocol}". Expected postgres/postgresql.`);
  }
  const hostname = String(parsed.hostname || '').trim().toLowerCase();
  const dbName = String(parsed.pathname || '').replace(/^\/+/, '').trim();
  return { hostname, dbName };
}

function assertStagingMutationAllowed(mode, env = process.env) {
  if (mode === 'dry-run') return;

  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  if (!appEnv) {
    throw new Error('BLOCKED: APP_ENV is missing. Refusing to run Phase B mutation without APP_ENV=staging.');
  }
  if (appEnv !== 'staging') {
    throw new Error(
      `BLOCKED: Refusing to run Phase B mutation for APP_ENV="${appEnv}". Only APP_ENV=staging is allowed.`
    );
  }

  for (const conflictKey of ['DEPLOYMENT_ENV', 'ENVIRONMENT', 'STAGE']) {
    const val = String(env[conflictKey] || '').trim().toLowerCase();
    if (val && val !== 'staging') {
      throw new Error(
        `BLOCKED: Conflicting deployment environment detected (${conflictKey}="${val}" while APP_ENV="staging").`
      );
    }
  }

  const { hostname, dbName } = parseDatabaseTarget(env.DATABASE_URL);
  if (hostname !== APPROVED_STAGING_DB_HOST || dbName !== APPROVED_STAGING_DB_NAME) {
    throw new Error(
      `BLOCKED: Database target mismatch (host="${hostname || 'unknown'}", db="${dbName || 'unknown'}"). Expected host="${APPROVED_STAGING_DB_HOST}", db="${APPROVED_STAGING_DB_NAME}".`
    );
  }

  if (env.CONFIRM_STAGING_DUPLICATE_DEACTIVATION !== 'YES') {
    throw new Error(
      'BLOCKED: Set CONFIRM_STAGING_DUPLICATE_DEACTIVATION=YES to confirm staging-only mutation.'
    );
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--apply')
    ? 'apply'
    : args.has('--restore')
    ? 'restore'
    : 'dry-run';

  assertStagingMutationAllowed(mode, process.env);

  const duplicateIds = DUPLICATE_TO_CANONICAL.map((x) => x.duplicateId);
  const canonicalIds = DUPLICATE_TO_CANONICAL.map((x) => x.canonicalId);

  console.log(
    `[Phase B] Mode: ${mode.toUpperCase()} | APP_ENV=${process.env.APP_ENV || 'unset'} | NODE_ENV=${process.env.NODE_ENV || 'unset'} | Duplicate IDs: ${duplicateIds.length}`
  );
  if (mode !== 'dry-run') {
    console.log(
      `[Phase B] Verified approved staging DB target: host=${APPROVED_STAGING_DB_HOST} db=${APPROVED_STAGING_DB_NAME}`
    );
  }

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.product.findMany({
      where: { id: { in: [...duplicateIds, ...canonicalIds] } },
      select: { id: true, name: true, categoryId: true, isActive: true },
    });
    const byId = new Map(existing.map((p) => [p.id, p]));

    for (const pair of DUPLICATE_TO_CANONICAL) {
      const dup = byId.get(pair.duplicateId);
      const can = byId.get(pair.canonicalId);
      console.log(
        `  - ${pair.label}: dup=${pair.duplicateId} (${dup ? `isActive=${dup.isActive}` : 'MISSING'}) -> keep=${pair.canonicalId} (${can ? `isActive=${can.isActive}` : 'MISSING'})`
      );
      if (mode === 'apply' && (!can || !can.isActive)) {
        throw new Error(
          `Aborting: canonical product ${pair.canonicalId} is missing or inactive in DB.`
        );
      }
    }

    if (mode === 'dry-run') {
      console.log('[Phase B] Dry run complete — ZERO database records modified.');
      return;
    }

    if (mode === 'apply') {
      const prevState = {};
      for (const id of duplicateIds) {
        const row = byId.get(id);
        if (row) prevState[id] = { isActive: row.isActive, savedAt: new Date().toISOString() };
      }
      fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(prevState, null, 2));
      console.log(`[Phase B] Saved previous isActive snapshot to ${path.basename(SNAPSHOT_FILE)}.`);

      const result = await prisma.product.updateMany({
        where: { id: { in: duplicateIds } },
        data: { isActive: false },
      });
      console.log(`[Phase B] APPLY complete: soft-deactivated ${result.count} product row(s).`);
      return;
    }

    if (mode === 'restore') {
      if (!fs.existsSync(SNAPSHOT_FILE)) {
        throw new Error(
          `Cannot restore safely: snapshot file ${path.basename(SNAPSHOT_FILE)} not found.`
        );
      }
      const prevState = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      let restored = 0;
      for (const id of duplicateIds) {
        if (!(id in prevState)) continue;
        const target = Boolean(prevState[id].isActive);
        await prisma.product.updateMany({
          where: { id },
          data: { isActive: target },
        });
        console.log(`  - Restored ${id} -> isActive=${target}`);
        restored += 1;
      }
      console.log(`[Phase B] RESTORE complete: restored ${restored} product row(s) to prior DB state.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = {
  APPROVED_STAGING_DB_HOST,
  APPROVED_STAGING_DB_NAME,
  DUPLICATE_TO_CANONICAL,
  assertStagingMutationAllowed,
};

if (require.main === module) {
  main().catch((err) => {
    console.error('[Phase B] Error:', err.message || err);
    process.exit(1);
  });
}
