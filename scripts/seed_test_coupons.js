/**
 * Seed clearly labeled Test Coupons into Firestore `coupons` collection
 * and deploy hardened Phase 6 `firestore.rules` to project `quickmart-9d228`.
 *
 * Uses local Firebase Admin SDK (`serviceAccountKey.json`, gitignored).
 * Never enables billing or deploys paid Cloud Functions.
 */

const fs = require('fs');
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getSecurityRules } = require('firebase-admin/security-rules');

const rootDir = path.resolve(__dirname, '..');
const serviceAccount = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'serviceAccountKey.json'), 'utf8')
);
const testCouponsFile = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'src/data/testCoupons.json'), 'utf8')
);
const rulesSource = fs.readFileSync(path.join(rootDir, 'firestore.rules'), 'utf8');

const app = initializeApp({
  credential: cert(serviceAccount),
  projectId: 'quickmart-9d228',
});

const db = getFirestore(app);
const securityRules = getSecurityRules(app);

async function run() {
  console.log('1. Deploying hardened Phase 6 firestore.rules to quickmart-9d228...');
  const ruleset = await securityRules.releaseFirestoreRulesetFromSource(rulesSource);
  console.log('   DEPLOYED_PHASE6_RULESET:', ruleset.name);

  console.log('2. Seeding clearly labeled test coupons into `coupons` collection...');
  const batch = db.batch();
  for (const coupon of testCouponsFile.coupons) {
    const code = String(coupon.code).toUpperCase();
    const ref = db.collection('coupons').doc(code);
    batch.set(
      ref,
      {
        code,
        discountType: coupon.discountType,
        discountValue: coupon.discountValue,
        minOrderValue: coupon.minOrderValue,
        maxDiscount: coupon.maxDiscount,
        expiryDate: coupon.expiryDate,
        usageLimit: coupon.usageLimit,
        usedCount: coupon.usedCount ?? 0,
        isActive: Boolean(coupon.isActive),
        isTestCoupon: true,
        description: coupon.description,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }
  await batch.commit();

  const snap = await db.collection('coupons').get();
  console.log(`   SEEDED_TEST_COUPONS (${snap.size}):`, snap.docs.map((d) => d.id).join(', '));
}

run().catch((err) => {
  console.error('Phase 6 deploy/seed error:', err);
  process.exit(1);
});
