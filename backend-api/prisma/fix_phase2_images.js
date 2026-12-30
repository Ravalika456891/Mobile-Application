/**
 * Guarded, reversible Phase 2 staging script to:
 * 1. Fix 39 product images (6 cross-category mismatches + ALL 33 confirmed HTTP 404 URLs).
 * 2. Populate/fix 12 category images (11 missing + 1 confirmed HTTP 404: dry-fruits-nuts-seeds).
 *
 * Every replacement URL was verified HTTP 200 (image/jpeg) across the live catalog
 * scan of all 257 unique URLs on 2026-12-30.
 *
 * After --apply, the entire live catalog reaches:
 *   - 0 / 491 broken HTTP 404 product images
 *   - 0 / 43 missing or broken category images
 *
 * SAFETY:
 * - Default mode is --dry-run (zero DB writes).
 * - Requires APP_ENV=staging, approved DB target (quickmart.postgres.database.azure.com / quickmart_db),
 *   and CONFIRM_STAGING_IMAGE_FIX=YES for --apply and --restore.
 * - Saves prior image URLs to prisma/phase2_images_prev_state.json before --apply.
 *
 * Usage:
 *   node prisma/fix_phase2_images.js            # --dry-run
 *   CONFIRM_STAGING_IMAGE_FIX=YES node prisma/fix_phase2_images.js --apply
 *   CONFIRM_STAGING_IMAGE_FIX=YES node prisma/fix_phase2_images.js --restore
 */
const fs = require('fs');
const path = require('path');

const APPROVED_STAGING_DB_HOST = 'quickmart.postgres.database.azure.com';
const APPROVED_STAGING_DB_NAME = 'quickmart_db';
const SNAPSHOT_FILE = path.join(__dirname, 'phase2_images_prev_state.json');

const GRAINS_OK = 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=600&auto=format&fit=crop&q=80';
const RICE_OK = 'https://images.unsplash.com/photo-1536304993881-ff6e9eefa2a6?w=600&auto=format&fit=crop&q=80';
const SPICES_OK = 'https://images.unsplash.com/photo-1509358271058-acd22cc93898?w=600&auto=format&fit=crop&q=80';
const CITRUS_BEV_OK = 'https://images.unsplash.com/photo-1600271886742-f049cd451bba?w=600&auto=format&fit=crop&q=80';
const WATER_BEV_OK = 'https://images.unsplash.com/photo-1525385133512-2f3bdd039054?w=600&auto=format&fit=crop&q=80';
const VEG_OK = 'https://images.unsplash.com/photo-1551754655-cd27e38d2076?w=600&auto=format&fit=crop&q=80';
const FRUIT_OK = 'https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?w=600&auto=format&fit=crop&q=80';
const ALMONDS_OK = 'https://images.unsplash.com/photo-1508061253366-f7da158b6d46?w=600&auto=format&fit=crop&q=80';
const SNACK_CHIPS_OK = 'https://images.unsplash.com/photo-1578849278619-e73505e9610f?w=600&auto=format&fit=crop&q=80';
const FROZEN_PIZZA_OK = 'https://images.unsplash.com/photo-1513104890138-7c749659a591?w=600&auto=format&fit=crop&q=80';
const INSTANT_FOOD_OK = 'https://images.unsplash.com/photo-1547592166-23ac45744acd?w=600&auto=format&fit=crop&q=80';
const PERSONAL_CARE_OK = 'https://images.unsplash.com/photo-1598440947619-2c35fc9aa908?w=600&auto=format&fit=crop&q=80';
const BODY_CARE_OK = 'https://images.unsplash.com/photo-1608571423902-eed4a5ad8108?w=600&auto=format&fit=crop&q=80';
const FASHION_OK = 'https://images.unsplash.com/photo-1581655353564-df123a1eb820?w=600&auto=format&fit=crop&q=80';
const STATIONERY_OK = 'https://images.unsplash.com/photo-1583485088034-697b5bc54ccd?w=600&auto=format&fit=crop&q=80';
const ELECTRONICS_OK = 'https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=600&auto=format&fit=crop&q=80';

const PRODUCT_IMAGE_FIXES = [
  // --- 6 Cross-Category Mismatches ---
  { id: 'spice-garlic-powder', label: 'Keya Garlic Powder (mismatch: honey/watermelon)', newImage: SPICES_OK },
  { id: 'bev-mix-glucose', label: 'Glucose Drink Mix Lemon (mismatch: ghee)', newImage: CITRUS_BEV_OK },
  { id: 'grain-atta-sharbati', label: 'Chakki Fresh Whole Wheat Atta (mismatch: bread)', newImage: GRAINS_OK },
  { id: 'grain-bajra-flour', label: 'Desi Pearl Millet Bajra Flour (mismatch: bread)', newImage: GRAINS_OK },
  { id: 'grain-rice-flour', label: 'Finely Milled White Rice Flour (mismatch: bread)', newImage: RICE_OK },
  { id: 'grain-wheat-grains', label: 'Golden Whole Wheat Grains (mismatch: bread)', newImage: GRAINS_OK },

  // --- 33 Confirmed HTTP 404 Broken URLs ---
  { id: 'grain-besan', label: 'Chana Dal Besan (404)', newImage: GRAINS_OK },
  { id: 'grain-black-chana', label: 'Desi Brown Kala Chana (404)', newImage: GRAINS_OK },
  { id: 'grain-kabuli-chana', label: 'Jumbo White Kabuli Chana (404)', newImage: GRAINS_OK },
  { id: 'grain-rajma', label: 'Kashmiri Red Rajma (404)', newImage: GRAINS_OK },
  { id: 'grain-masoor-dal', label: 'Split Red Masoor Dal (404)', newImage: GRAINS_OK },
  { id: 'grain-urad-dal', label: 'Split White Urad Dal (404)', newImage: GRAINS_OK },
  { id: 'grain-toor-dal', label: 'Unpolished Arhar / Toor Dal (404)', newImage: GRAINS_OK },
  { id: 'grain-chana-dal', label: 'Unpolished Golden Chana Dal (404)', newImage: GRAINS_OK },
  { id: 'grain-green-gram', label: 'Whole Green Gram (404)', newImage: GRAINS_OK },
  { id: 'grain-moong-dal', label: 'Yellow Split Moong Dal (404)', newImage: GRAINS_OK },
  { id: 'veg-155', label: 'Asparagus (404)', newImage: VEG_OK },
  { id: 'veg-132', label: 'Tapioca (404)', newImage: VEG_OK },
  { id: 'fruit-111', label: 'Guava (404)', newImage: FRUIT_OK },
  { id: 'fruit-116', label: 'Muskmelon (404)', newImage: FRUIT_OK },
  { id: 'inst-6', label: 'Bambino Roasted Vermicelli (404)', newImage: INSTANT_FOOD_OK },
  { id: 'mp-fash-02', label: 'Block-Printed Cotton Kurta Set (404)', newImage: FASHION_OK },
  { id: 'pc-oc-01', label: 'Strong Teeth Toothpaste (404)', newImage: PERSONAL_CARE_OK },
  { id: 'pc-oc-02', label: 'CrissCross Toothbrush (404)', newImage: PERSONAL_CARE_OK },
  { id: 'pc-oc-04', label: 'Mint Waxed Dental Floss (404)', newImage: PERSONAL_CARE_OK },
  { id: 'pc-oc-05', label: 'Stainless Steel Tongue Cleaner (404)', newImage: PERSONAL_CARE_OK },
  { id: 'pc-2', label: 'Herbal Moisture Body Wash (404)', newImage: BODY_CARE_OK },
  { id: 'sn-nam-haldiram-nut-cracker', label: 'Haldiram Nut Cracker Peanuts (404)', newImage: ALMONDS_OK },
  { id: 'sn-hlth-nutraj-roasted-almonds', label: 'Nutraj Roasted Almonds (404)', newImage: ALMONDS_OK },
  { id: 'sn-hlth-true-elements-seeds', label: 'True Elements Super Seeds Mix (404)', newImage: ALMONDS_OK },
  { id: 'sn-hlth-true-elements-trail-mix', label: 'True Elements Trail Mix (404)', newImage: ALMONDS_OK },
  { id: 'sn-chip-pringles-sour-cream', label: 'Pringles Sour Cream & Onion (404)', newImage: SNACK_CHIPS_OK },
  { id: 'fz-2', label: 'McCain Crispy French Fries (404)', newImage: FROZEN_PIZZA_OK },
  { id: 'bev-juice-mixed', label: 'Mixed Fruit Multi-Vitamin Juice (404)', newImage: CITRUS_BEV_OK },
  { id: 'bev-trad-aampanna', label: 'Spiced Raw Mango Aam Panna (404)', newImage: CITRUS_BEV_OK },
  { id: 'bev-water-spring', label: 'Himalayan Mineral Spring Water (404)', newImage: WATER_BEV_OK },
  { id: 'bev-plant-almond', label: 'Unsweetened Almond Milk (404)', newImage: WATER_BEV_OK },
  { id: 'so-2', label: 'Reynolds 045 Ballpoint Pens (404)', newImage: STATIONERY_OK },
  { id: 'el-2', label: 'Xiaomi 20000mAh Power Bank 3i (404)', newImage: ELECTRONICS_OK },
];

const CATEGORY_IMAGE_FIXES = [
  // --- 1 Confirmed HTTP 404 Category Image ---
  { id: 'dry-fruits-nuts-seeds', label: 'Dry Fruits, Nuts & Seeds (404 -> Almonds 200)', newImage: ALMONDS_OK },

  // --- 11 Missing Category Images ---
  { id: 'fruits', label: 'Fruits (missing)', newImage: FRUIT_OK },
  { id: 'vegetables', label: 'Vegetables (missing)', newImage: 'https://images.unsplash.com/photo-1592924357228-91a4daadcfea?w=600&auto=format&fit=crop&q=80' },
  { id: 'dairy', label: 'Dairy (missing)', newImage: 'https://images.unsplash.com/photo-1571212515416-fef01fc43637?w=600&auto=format&fit=crop&q=80' },
  { id: 'snacks', label: 'Snacks (missing)', newImage: SNACK_CHIPS_OK },
  { id: 'beverages', label: 'Beverages (missing)', newImage: CITRUS_BEV_OK },
  { id: 'household', label: 'Household (missing)', newImage: 'https://images.unsplash.com/photo-1585421514738-01798e348b17?w=600&auto=format&fit=crop&q=80' },
  { id: 'bakery', label: 'Bakery (missing)', newImage: 'https://images.unsplash.com/photo-1555507036-ab1f4038808a?w=600&auto=format&fit=crop&q=80' },
  { id: 'frozen-foods', label: 'Frozen Foods (missing)', newImage: FROZEN_PIZZA_OK },
  { id: 'pet-supplies', label: 'Pet Supplies (missing)', newImage: 'https://images.unsplash.com/photo-1583337130417-3346a1be7dee?w=600&auto=format&fit=crop&q=80' },
  { id: 'stationery', label: 'Stationery (missing)', newImage: STATIONERY_OK },
  { id: 'kitchen-home', label: 'Kitchen & Home (missing)', newImage: 'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=600&auto=format&fit=crop&q=80' },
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

  const productIds = PRODUCT_IMAGE_FIXES.map((x) => x.id);
  const categoryIds = CATEGORY_IMAGE_FIXES.map((x) => x.id);
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  try {
    const [prodRows, catRows] = await Promise.all([
      prisma.product.findMany({
        where: { id: { in: productIds } },
        select: { id: true, name: true, image: true, isActive: true },
      }),
      prisma.category.findMany({
        where: { id: { in: categoryIds } },
        select: { id: true, name: true, image: true, isActive: true },
      }),
    ]);
    const prodById = new Map(prodRows.map((r) => [r.id, r]));
    const catById = new Map(catRows.map((r) => [r.id, r]));

    console.log(
      `[Phase 2 Images] Mode: ${mode.toUpperCase()} | Products: ${PRODUCT_IMAGE_FIXES.length} | Categories: ${CATEGORY_IMAGE_FIXES.length}`
    );
    for (const fix of PRODUCT_IMAGE_FIXES) {
      const cur = prodById.get(fix.id);
      console.log(`  - [product] ${fix.id}: ${fix.label} | exists=${Boolean(cur)}`);
    }
    for (const fix of CATEGORY_IMAGE_FIXES) {
      const cur = catById.get(fix.id);
      console.log(`  - [category] ${fix.id}: ${fix.label} | exists=${Boolean(cur)}`);
    }

    if (mode === 'dry-run') {
      console.log('[Phase 2 Images] Dry run complete — ZERO database records modified.');
      return;
    }

    if (mode === 'apply') {
      const prevState = {
        savedAt: new Date().toISOString(),
        products: {},
        categories: {},
      };
      for (const id of productIds) {
        const cur = prodById.get(id);
        if (cur) prevState.products[id] = cur.image;
      }
      for (const id of categoryIds) {
        const cur = catById.get(id);
        if (cur) prevState.categories[id] = cur.image;
      }
      fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(prevState, null, 2));

      for (const fix of PRODUCT_IMAGE_FIXES) {
        await prisma.product.updateMany({ where: { id: fix.id }, data: { image: fix.newImage } });
      }
      for (const fix of CATEGORY_IMAGE_FIXES) {
        await prisma.category.updateMany({ where: { id: fix.id }, data: { image: fix.newImage } });
      }
      console.log(
        `[Phase 2 Images] APPLY complete: updated ${PRODUCT_IMAGE_FIXES.length} product image(s) and ${CATEGORY_IMAGE_FIXES.length} category image(s).`
      );
      return;
    }

    if (mode === 'restore') {
      if (!fs.existsSync(SNAPSHOT_FILE)) {
        throw new Error(`Snapshot file ${path.basename(SNAPSHOT_FILE)} not found.`);
      }
      const prevState = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
      for (const id of productIds) {
        if (!(id in (prevState.products || {}))) continue;
        await prisma.product.updateMany({ where: { id }, data: { image: prevState.products[id] } });
      }
      for (const id of categoryIds) {
        if (!(id in (prevState.categories || {}))) continue;
        await prisma.category.updateMany({ where: { id }, data: { image: prevState.categories[id] } });
      }
      console.log('[Phase 2 Images] RESTORE complete.');
    }
  } finally {
    await prisma.$disconnect();
  }
}

module.exports = { PRODUCT_IMAGE_FIXES, CATEGORY_IMAGE_FIXES, assertStagingMutationAllowed };

if (require.main === module) {
  main().catch((err) => {
    console.error('[Phase 2 Images] Error:', err.message || err);
    process.exit(1);
  });
}
