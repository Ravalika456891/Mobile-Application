/**
 * Phase 90 — Guarded, reversible staging test script for dynamic pricing & inventory sync.
 *
 * Temporarily updates veg-101 primary variant price (₹28 -> ₹31) and ONE warehouse row
 * (stockAvailable -> 3, below lowStockThreshold=5). Saves exact prior state to
 * prisma/phase90_prev_state.json so --restore reverts 100%.
 *
 * Usage:
 *   node prisma/test_dynamic_pricing_inventory.js            # --dry-run
 *   CONFIRM_STAGING_PRICING_TEST=YES node prisma/test_dynamic_pricing_inventory.js --apply
 *   CONFIRM_STAGING_PRICING_TEST=YES node prisma/test_dynamic_pricing_inventory.js --restore
 */
const fs = require('fs');
const path = require('path');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const TARGET_PRODUCT_ID = 'veg-101';
const TEST_PRICE_PAISE = 3100; // ₹31
const TEST_STOCK_AVAILABLE = 3; // low-stock (<= 5)
const SNAPSHOT_FILE = path.join(__dirname, 'phase90_prev_state.json');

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
  if (env.CONFIRM_STAGING_PRICING_TEST !== 'YES') {
    throw new Error('BLOCKED: Set CONFIRM_STAGING_PRICING_TEST=YES to confirm.');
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
      if (!fs.existsSync(SNAPSHOT_FILE)) throw new Error('Snapshot phase90_prev_state.json not found.');
      const prev = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      await prisma.productVariant.update({
        where: { id: prev.variantId },
        data: { pricePaise: prev.pricePaise },
      });
      await prisma.inventory.update({
        where: { id: prev.inventoryId },
        data: { stockAvailable: prev.stockAvailable },
      });
      console.log(`[Phase 90] RESTORE complete: price=₹${prev.pricePaise / 100}, stock=${prev.stockAvailable}`);
      return;
    }

    const variant = await prisma.productVariant.findFirst({
      where: { productId: TARGET_PRODUCT_ID, isActive: true },
      include: { inventories: { orderBy: { id: 'asc' }, take: 1 } },
    });
    if (!variant || variant.inventories.length === 0) {
      throw new Error(`Target variant/inventory not found for ${TARGET_PRODUCT_ID}.`);
    }
    const inv = variant.inventories[0];
    console.log(
      `[Phase 90] Mode: ${mode.toUpperCase()} | ${TARGET_PRODUCT_ID} | curPrice=₹${variant.pricePaise / 100} -> ₹${TEST_PRICE_PAISE / 100} | inv(${inv.id.slice(0, 8)}): curStock=${inv.stockAvailable} -> ${TEST_STOCK_AVAILABLE}`
    );

    if (mode === 'dry-run') {
      console.log('[Phase 90] Dry run complete — ZERO DB writes.');
      return;
    }

    fs.writeFileSync(
      SNAPSHOT_FILE,
      JSON.stringify(
        {
          savedAt: new Date().toISOString(),
          variantId: variant.id,
          pricePaise: variant.pricePaise,
          inventoryId: inv.id,
          stockAvailable: inv.stockAvailable,
        },
        null,
        2
      )
    );
    await prisma.productVariant.update({
      where: { id: variant.id },
      data: { pricePaise: TEST_PRICE_PAISE },
    });
    await prisma.inventory.update({
      where: { id: inv.id },
      data: { stockAvailable: TEST_STOCK_AVAILABLE },
    });
    console.log(`[Phase 90] APPLY complete. Verify live API, then run --restore.`);
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { assertStagingMutationAllowed };
if (require.main === module) {
  main().catch((err) => {
    console.error('[Phase 90] Error:', err.message || err);
    process.exit(1);
  });
}
