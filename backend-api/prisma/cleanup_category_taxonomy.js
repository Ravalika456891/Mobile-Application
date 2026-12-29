/**
 * Guarded, reversible staging script for QuickMart category taxonomy cleanup:
 *   1. Reassigns fv-2 (Spinach) -> vegetables and fv-3 (Hass Avocados) -> fruits.
 *   2. Standardizes lowercase category display names (7 categories).
 *   3. Soft-hides empty categories (isActive: false) — ZERO hard deletes.
 *
 * SAFETY:
 * - Default mode is --dry-run (zero DB writes).
 * - Requires APP_ENV=staging, approved DB target (quickmart.postgres.database.azure.com / quickmart_db),
 *   and CONFIRM_STAGING_CATEGORY_CLEANUP=YES for --apply and --restore.
 * - Saves exact prior state to prisma/category_cleanup_prev_state.json before --apply.
 *
 * Usage:
 *   node prisma/cleanup_category_taxonomy.js            # --dry-run
 *   CONFIRM_STAGING_CATEGORY_CLEANUP=YES node prisma/cleanup_category_taxonomy.js --apply
 *   CONFIRM_STAGING_CATEGORY_CLEANUP=YES node prisma/cleanup_category_taxonomy.js --restore
 */
const fs = require('fs');
const path = require('path');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const SNAPSHOT_FILE = path.join(__dirname, 'category_cleanup_prev_state.json');

const PRODUCT_REASSIGNMENTS = [
  { productId: 'fv-2', targetCategoryId: 'vegetables', label: 'Tender Baby Spinach Bunch' },
  { productId: 'fv-3', targetCategoryId: 'fruits', label: 'Fresh Hass Avocados' },
];

const CATEGORY_DISPLAY_NAMES = {
  snacks: 'Snacks',
  vegetables: 'Vegetables',
  dairy: 'Dairy',
  beverages: 'Beverages',
  fruits: 'Fruits',
  bakery: 'Bakery',
  'frozen-foods': 'Frozen Foods',
};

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
  return {
    hostname: String(parsed.hostname || '').trim().toLowerCase(),
    dbName: String(parsed.pathname || '').replace(/^\/+/, '').trim(),
  };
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
  if (env.CONFIRM_STAGING_CATEGORY_CLEANUP !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_STAGING_CATEGORY_CLEANUP=YES to confirm staging-only cleanup.');
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--apply') ? 'apply' : args.has('--restore') ? 'restore' : 'dry-run';
  assertStagingMutationAllowed(mode, process.env);

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    if (mode === 'restore') {
      if (!fs.existsSync(SNAPSHOT_FILE)) {
        throw new Error(`Snapshot file ${path.basename(SNAPSHOT_FILE)} not found.`);
      }
      const prev = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      for (const p of prev.products || []) {
        await prisma.product.updateMany({ where: { id: p.id }, data: { categoryId: p.categoryId } });
      }
      for (const c of prev.categories || []) {
        await prisma.category.updateMany({
          where: { id: c.id },
          data: { name: c.name, isActive: c.isActive },
        });
      }
      console.log(
        `[Category Cleanup] RESTORE complete: ${(prev.products || []).length} product(s), ${(prev.categories || []).length} category row(s).`
      );
      return;
    }

    const [categories, activeProducts] = await Promise.all([
      prisma.category.findMany({ select: { id: true, name: true, isActive: true } }),
      prisma.product.findMany({
        where: { isActive: true },
        select: { id: true, categoryId: true },
      }),
    ]);

    const reassignMap = new Map(PRODUCT_REASSIGNMENTS.map((r) => [r.productId, r.targetCategoryId]));
    const activeCountByCat = new Map();
    for (const p of activeProducts) {
      const effectiveCat = reassignMap.get(p.id) || p.categoryId;
      activeCountByCat.set(effectiveCat, (activeCountByCat.get(effectiveCat) || 0) + 1);
    }

    const emptyCategories = categories.filter(
      (c) => c.isActive && (activeCountByCat.get(c.id) || 0) === 0
    );
    const renameTargets = categories.filter(
      (c) => c.id in CATEGORY_DISPLAY_NAMES && c.name !== CATEGORY_DISPLAY_NAMES[c.id]
    );

    console.log(`[Category Cleanup] Mode: ${mode.toUpperCase()}`);
    console.log(`  - Product reassignments: ${PRODUCT_REASSIGNMENTS.length} (fv-2->vegetables, fv-3->fruits)`);
    console.log(`  - Lowercase category renames: ${renameTargets.length}`);
    console.log(`  - Empty active categories to soft-hide (isActive=false): ${emptyCategories.length}`);

    if (mode === 'dry-run') {
      console.log('[Category Cleanup] Dry run complete — ZERO database records modified.');
      return;
    }

    // Save exact prior snapshot before mutating
    const affectedProdIds = PRODUCT_REASSIGNMENTS.map((r) => r.productId);
    const prevProducts = await prisma.product.findMany({
      where: { id: { in: affectedProdIds } },
      select: { id: true, categoryId: true },
    });
    const affectedCatIds = Array.from(
      new Set([...emptyCategories.map((c) => c.id), ...renameTargets.map((c) => c.id)])
    );
    const prevCategories = categories.filter((c) => affectedCatIds.includes(c.id));
    fs.writeFileSync(
      SNAPSHOT_FILE,
      JSON.stringify({ savedAt: new Date().toISOString(), products: prevProducts, categories: prevCategories }, null, 2)
    );

    // 1. Reassign products
    for (const r of PRODUCT_REASSIGNMENTS) {
      await prisma.product.updateMany({ where: { id: r.productId }, data: { categoryId: r.targetCategoryId } });
    }
    // 2. Rename lowercase display names
    for (const c of renameTargets) {
      await prisma.category.updateMany({ where: { id: c.id }, data: { name: CATEGORY_DISPLAY_NAMES[c.id] } });
    }
    // 3. Soft-hide empty categories
    if (emptyCategories.length > 0) {
      await prisma.category.updateMany({
        where: { id: { in: emptyCategories.map((c) => c.id) } },
        data: { isActive: false },
      });
    }

    console.log(
      `[Category Cleanup] APPLY complete: reassigned ${PRODUCT_REASSIGNMENTS.length}, renamed ${renameTargets.length}, soft-hid ${emptyCategories.length} empty categories.`
    );
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = {
  PRODUCT_REASSIGNMENTS,
  CATEGORY_DISPLAY_NAMES,
  assertStagingMutationAllowed,
};

if (require.main === module) {
  main().catch((err) => {
    console.error('[Category Cleanup] Error:', err.message || err);
    process.exit(1);
  });
}
