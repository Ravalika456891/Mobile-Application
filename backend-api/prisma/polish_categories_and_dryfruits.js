/**
 * Guarded, reversible staging script to:
 *   1. Capitalize the 4 remaining lowercase category display names.
 *   2. Replace the chocolate-like dry-fruits-nuts-seeds category image with
 *      a clear roasted nuts/almonds HTTPS image already in QuickMart.
 *
 * Usage:
 *   node prisma/polish_categories_and_dryfruits.js            # --dry-run
 *   CONFIRM_STAGING_CATEGORY_POLISH=YES node prisma/polish_categories_and_dryfruits.js --apply
 *   CONFIRM_STAGING_CATEGORY_POLISH=YES node prisma/polish_categories_and_dryfruits.js --restore
 */
const fs = require('fs');
const path = require('path');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const SNAPSHOT_FILE = path.join(__dirname, 'category_polish_prev_state.json');

const CATEGORY_UPDATES = [
  { id: 'stationery', name: 'Stationery' },
  { id: 'kitchen-home', name: 'Kitchen & Home' },
  { id: 'pet-supplies', name: 'Pet Supplies' },
  { id: 'household', name: 'Household' },
  {
    id: 'dry-fruits-nuts-seeds',
    image: 'https://images.unsplash.com/photo-1508061252224-4039410f2555?w=600&auto=format&fit=crop&q=80',
  },
];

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
  if (env.CONFIRM_STAGING_CATEGORY_POLISH !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_STAGING_CATEGORY_POLISH=YES to confirm.');
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--apply') ? 'apply' : args.has('--restore') ? 'restore' : 'dry-run';
  assertStagingMutationAllowed(mode, process.env);

  const ids = CATEGORY_UPDATES.map((x) => x.id);
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.category.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, image: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    console.log(`[Category Polish] Mode: ${mode.toUpperCase()} | Targets: ${ids.length}`);
    for (const u of CATEGORY_UPDATES) {
      const cur = byId.get(u.id);
      console.log(`  - ${u.id}: curName="${cur?.name}" -> next=${JSON.stringify({ name: u.name, image: u.image })}`);
    }
    if (mode === 'dry-run') {
      console.log('[Category Polish] Dry run complete — ZERO DB writes.');
      return;
    }
    if (mode === 'apply') {
      fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(rows, null, 2));
      for (const u of CATEGORY_UPDATES) {
        const data = {};
        if (u.name !== undefined) data.name = u.name;
        if (u.image !== undefined) data.image = u.image;
        await prisma.category.updateMany({ where: { id: u.id }, data });
      }
      console.log(`[Category Polish] APPLY complete (${CATEGORY_UPDATES.length} updated).`);
      return;
    }
    if (mode === 'restore') {
      if (!fs.existsSync(SNAPSHOT_FILE)) throw new Error('Snapshot not found.');
      const prev = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      for (const r of prev) {
        await prisma.category.updateMany({ where: { id: r.id }, data: { name: r.name, image: r.image } });
      }
      console.log('[Category Polish] RESTORE complete.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { CATEGORY_UPDATES, assertStagingMutationAllowed };
if (require.main === module) {
  main().catch((err) => {
    console.error('[Category Polish] Error:', err.message || err);
    process.exit(1);
  });
}
