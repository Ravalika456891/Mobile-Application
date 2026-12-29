/**
 * Guarded, reversible staging script to fix the 6 highest-impact cross-category
 * mismatched product images using verified HTTPS URLs already present in QuickMart.
 *
 * SAFETY:
 * - Default mode is --dry-run (zero DB writes).
 * - Requires APP_ENV=staging, approved DB target (quickmart.postgres.database.azure.com / quickmart_db),
 *   and CONFIRM_STAGING_IMAGE_FIX=YES for --apply and --restore.
 * - Saves prior image URLs to prisma/p1_images_prev_state.json before --apply.
 *
 * Usage:
 *   node prisma/fix_p1_mismatched_images.js            # --dry-run
 *   CONFIRM_STAGING_IMAGE_FIX=YES node prisma/fix_p1_mismatched_images.js --apply
 *   CONFIRM_STAGING_IMAGE_FIX=YES node prisma/fix_p1_mismatched_images.js --restore
 */
const fs = require('fs');
const path = require('path');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const SNAPSHOT_FILE = path.join(__dirname, 'p1_images_prev_state.json');

const IMAGE_FIXES = [
  {
    id: 'dairy-yogurt-honey',
    label: 'Greek Yogurt with Pure Honey (was watermelon photo)',
    newImage: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?w=600&auto=format&fit=crop&q=80',
  },
  {
    id: 'dairy-yogurt-pistachio',
    label: 'Royal Pistachio Gourmet Yogurt (was bread/flour photo)',
    newImage: 'https://images.unsplash.com/photo-1488477181946-6428a0291777?w=600&auto=format&fit=crop&q=80',
  },
  {
    id: 'dairy-yogurt-strawberry',
    label: 'Strawberry Fruit Yogurt (was biscuit/cake photo)',
    newImage: 'https://images.unsplash.com/photo-1511688878353-3a2f5be94cd7?w=600&auto=format&fit=crop&q=80',
  },
  {
    id: 'veg-157',
    label: 'Leek (was watermelon photo)',
    newImage: 'https://images.unsplash.com/photo-1618512496248-a07fe83aa8cb?w=600&auto=format&fit=crop&q=80',
  },
  {
    id: 'pj-2',
    label: 'Mangaldeep Bhimseni Camphor Pooja Jar (was spice photo)',
    newImage: 'https://images.unsplash.com/photo-1604608672516-f1b9b1d37076?w=600&auto=format&fit=crop&q=80',
  },
  {
    id: 'ss-4',
    label: 'Nutella Hazelnut Spread with Cocoa (was biscuit photo)',
    newImage: 'https://images.unsplash.com/photo-1511381939415-e44015466834?w=600&auto=format&fit=crop&q=80',
  },
];

function parseDatabaseTarget(databaseUrl) {
  if (!databaseUrl || typeof databaseUrl !== 'string') {
    throw new Error('BLOCKED: DATABASE_URL is missing.');
  }
  let parsed;
  try {
    parsed = new URL(databaseUrl.trim());
  } catch {
    throw new Error('BLOCKED: DATABASE_URL could not be parsed.');
  }
  const hostname = String(parsed.hostname || '').trim().toLowerCase();
  const dbName = String(parsed.pathname || '').replace(/^\/+/, '').trim();
  return { hostname, dbName };
}

function assertStagingMutationAllowed(mode, env = process.env) {
  if (mode === 'dry-run') return;
  const appEnv = String(env.APP_ENV || '').trim().toLowerCase();
  if (appEnv !== 'staging') {
    throw new Error(`BLOCKED: Only APP_ENV=staging is allowed (got "${appEnv || 'missing'}").`);
  }
  const { hostname, dbName } = parseDatabaseTarget(env.DATABASE_URL);
  if (hostname !== APPROVED_STAGING_DB_HOST || dbName !== APPROVED_STAGING_DB_NAME) {
    throw new Error(`BLOCKED: Database target mismatch (host="${hostname}", db="${dbName}").`);
  }
  if (env.CONFIRM_STAGING_IMAGE_FIX !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_STAGING_IMAGE_FIX=YES to confirm staging-only image update.');
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--apply') ? 'apply' : args.has('--restore') ? 'restore' : 'dry-run';
  assertStagingMutationAllowed(mode, process.env);

  const ids = IMAGE_FIXES.map((x) => x.id);
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.product.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true, image: true, isActive: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));

    console.log(`[P1 Images] Mode: ${mode.toUpperCase()} | Targets: ${IMAGE_FIXES.length}`);
    for (const fix of IMAGE_FIXES) {
      const cur = byId.get(fix.id);
      console.log(`  - ${fix.id}: ${fix.label} | exists=${Boolean(cur)}`);
    }

    if (mode === 'dry-run') {
      console.log('[P1 Images] Dry run complete — ZERO database records modified.');
      return;
    }

    if (mode === 'apply') {
      const prevState = {};
      for (const id of ids) {
        const cur = byId.get(id);
        if (cur) prevState[id] = { image: cur.image, savedAt: new Date().toISOString() };
      }
      fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(prevState, null, 2));
      for (const fix of IMAGE_FIXES) {
        await prisma.product.updateMany({ where: { id: fix.id }, data: { image: fix.newImage } });
      }
      console.log(`[P1 Images] APPLY complete: updated ${IMAGE_FIXES.length} product image(s).`);
      return;
    }

    if (mode === 'restore') {
      if (!fs.existsSync(SNAPSHOT_FILE)) {
        throw new Error(`Snapshot file ${path.basename(SNAPSHOT_FILE)} not found.`);
      }
      const prevState = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      for (const id of ids) {
        if (!(id in prevState)) continue;
        await prisma.product.updateMany({ where: { id }, data: { image: prevState[id].image } });
      }
      console.log('[P1 Images] RESTORE complete.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { IMAGE_FIXES, assertStagingMutationAllowed };

if (require.main === module) {
  main().catch((err) => {
    console.error('[P1 Images] Error:', err.message || err);
    process.exit(1);
  });
}
