/**
 * Phase A — Reversible soft-deactivation script for verified equivalent QuickMart duplicates.
 *
 * SAFETY:
 * - Soft-deactivates only (`isActive: false`); NEVER hard-deletes rows or merges warehouse inventory.
 * - Preserves historical OrderItem, CartItem, Inventory, ShipmentItem, and ReturnItem foreign keys.
 * - Hard-blocks NODE_ENV=production and requires CONFIRM_STAGING_DUPLICATE_DEACTIVATION=YES for mutations.
 * - Saves previous per-product `isActive` states before --apply so --restore restores exact prior state.
 *
 * Usage:
 *   node prisma/deactivate_confirmed_duplicates.js            # --dry-run (default, zero DB writes)
 *   CONFIRM_STAGING_DUPLICATE_DEACTIVATION=YES node prisma/deactivate_confirmed_duplicates.js --apply
 *   CONFIRM_STAGING_DUPLICATE_DEACTIVATION=YES node prisma/deactivate_confirmed_duplicates.js --restore
 */
const fs = require('fs');
const path = require('path');

// Only truly equivalent duplicate SKUs are included here.
// Held for manual business review (different weight/brand/price/MRP):
//   - sn-cake-britannia-rusk (273g, MRP 50) vs bk-6 (300g, MRP 55)
//   - fruit-107 (1 pc, Rs.75) vs fruit-122 (Kiran ~2.5 kg, Rs.99)
//   - bk-3 (unbranded, Rs.110) vs bk-5 (Artisan Bakery, Rs.95)
const DUPLICATE_TO_CANONICAL = [
  { duplicateId: 'fv-1', canonicalId: 'veg-101', label: 'Tomato (500g, unbranded)' },
  { duplicateId: 'kd-1', canonicalId: 'kh-1', label: 'Prestige Omega Deluxe Granite Frying Pan (24cm)' },
  { duplicateId: 'sn-inst-maggi-noodles', canonicalId: 'inst-1', label: 'Maggi 2-Minute Masala Noodles (280g, 4-pack)' },
  { duplicateId: 'fruit-108', canonicalId: 'fruit-121', label: 'Papaya (1 pc, unbranded, Rs.65)' },
];

const SNAPSHOT_FILE = path.join(__dirname, 'phase_a_prev_state.json');

function assertStagingMutationAllowed(mode) {
  if (mode === 'dry-run') return;
  const nodeEnv = String(process.env.NODE_ENV || '').toLowerCase();
  if (nodeEnv === 'production') {
    throw new Error('BLOCKED: Refusing to run Phase A mutation when NODE_ENV=production.');
  }
  if (process.env.CONFIRM_STAGING_DUPLICATE_DEACTIVATION !== 'YES') {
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

  assertStagingMutationAllowed(mode);

  const duplicateIds = DUPLICATE_TO_CANONICAL.map((x) => x.duplicateId);
  const canonicalIds = DUPLICATE_TO_CANONICAL.map((x) => x.canonicalId);

  console.log(`[Phase A] Mode: ${mode.toUpperCase()} | Equivalent Duplicate IDs: ${duplicateIds.length}`);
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
      console.log('[Phase A] Dry run complete — ZERO database records modified.');
      return;
    }

    if (mode === 'apply') {
      const prevState = {};
      for (const id of duplicateIds) {
        const row = byId.get(id);
        if (row) prevState[id] = { isActive: row.isActive, savedAt: new Date().toISOString() };
      }
      fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(prevState, null, 2));
      console.log(`[Phase A] Saved previous isActive snapshot to ${path.basename(SNAPSHOT_FILE)}.`);

      const result = await prisma.product.updateMany({
        where: { id: { in: duplicateIds } },
        data: { isActive: false },
      });
      console.log(`[Phase A] APPLY complete: soft-deactivated ${result.count} product row(s).`);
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
      console.log(`[Phase A] RESTORE complete: restored ${restored} product row(s) to prior DB state.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { DUPLICATE_TO_CANONICAL, assertStagingMutationAllowed };

if (require.main === module) {
  main().catch((err) => {
    console.error('[Phase A] Error:', err.message || err);
    process.exit(1);
  });
}
