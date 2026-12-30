/**
 * Phase 93 Visual Polish — Guarded, Reversible Image Fix for `ss-1` and `grain-rajma`.
 *
 * Usage (Azure SSH from /home/site/wwwroot):
 *   node prisma/fix_p93_two_images.js                                    # dry-run (default)
 *   CONFIRM_P93_IMAGES=YES node prisma/fix_p93_two_images.js --apply     # apply + save snapshot
 *   CONFIRM_P93_IMAGES=YES node prisma/fix_p93_two_images.js --restore   # rollback from snapshot
 */
const fs = require('fs');
const path = require('path');

const SNAPSHOT_FILE = path.join(__dirname, 'p93_two_images_prev_state.json');

const UPDATES = [
  {
    id: 'ss-1',
    name: 'Kissan Fresh Tomato Ketchup',
    image: 'https://images.unsplash.com/photo-1472476443507-c7a5948772fc?w=600&auto=format&fit=crop&q=80',
  },
  {
    id: 'grain-rajma',
    name: 'Kashmiri Red Rajma (Chitra Kidney Beans)',
    image: 'https://images.pexels.com/photos/7717469/pexels-photo-7717469.jpeg?auto=compress&cs=tinysrgb&w=600',
  },
];

async function main() {
  const appEnv = String(process.env.APP_ENV || '').trim().toLowerCase();
  if (appEnv !== 'staging') {
    console.error(`[P93 Images] REFUSED: APP_ENV must be 'staging' (got '${appEnv || '(unset)'}').`);
    process.exit(1);
  }

  const isApply = process.argv.includes('--apply');
  const isRestore = process.argv.includes('--restore');
  if (isApply && isRestore) {
    console.error('[P93 Images] REFUSED: Specify only one of --apply or --restore.');
    process.exit(1);
  }
  if ((isApply || isRestore) && process.env.CONFIRM_P93_IMAGES !== 'YES') {
    console.error('[P93 Images] REFUSED: --apply / --restore requires CONFIRM_P93_IMAGES=YES.');
    process.exit(1);
  }

  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();

  try {
    if (isRestore) {
      if (!fs.existsSync(SNAPSHOT_FILE)) {
        throw new Error(`Snapshot file missing: ${SNAPSHOT_FILE}`);
      }
      const prev = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      for (const row of prev) {
        await prisma.product.update({ where: { id: row.id }, data: { image: row.image } });
        console.log(`[P93 Images] RESTORED ${row.id} -> ${row.image}`);
      }
      return;
    }

    const currentRows = await prisma.product.findMany({
      where: { id: { in: UPDATES.map((u) => u.id) } },
      select: { id: true, name: true, image: true },
    });

    console.log(`[P93 Images] Mode: ${isApply ? 'APPLY' : 'DRY-RUN (read-only)'}`);
    for (const u of UPDATES) {
      const cur = currentRows.find((r) => r.id === u.id);
      console.log(`- ${u.id} (${u.name}):`);
      console.log(`    BEFORE: ${cur ? cur.image : '(NOT FOUND)'}`);
      console.log(`    AFTER : ${u.image}`);
    }

    if (!isApply) {
      console.log('[P93 Images] DRY-RUN COMPLETE — ZERO database records modified.');
      return;
    }

    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(currentRows, null, 2), 'utf8');
    console.log(`[P93 Images] Saved rollback snapshot to ${SNAPSHOT_FILE}`);

    for (const u of UPDATES) {
      await prisma.product.update({ where: { id: u.id }, data: { image: u.image } });
      console.log(`[P93 Images] UPDATED ${u.id} -> ${u.image}`);
    }
    console.log('[P93 Images] DONE. Rollback available via: CONFIRM_P93_IMAGES=YES node prisma/fix_p93_two_images.js --restore');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[P93 Images] ERROR:', err.message);
  process.exit(1);
});
