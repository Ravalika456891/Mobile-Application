/**
 * Test script to verify real-time Firestore updates on Document 101 (Apple).
 * 1. Attaches real-time onSnapshot listener to products/101.
 * 2. Updates price in Cloud Firestore to ₹199.
 * 3. Observes real-time snapshot emission with new price.
 * 4. Reverts price back to ₹180.
 * 5. Observes real-time snapshot emission with restored price.
 */

const { initializeApp, getApps, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const fs = require('fs');
const path = require('path');

const PROJECT_ID = 'quickmart-9d228';
const keyPath = path.resolve(__dirname, '..', 'serviceAccountKey.json');
const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));

const app = !getApps().length
  ? initializeApp({
      credential: cert(serviceAccount),
      projectId: PROJECT_ID,
    })
  : getApps()[0];

const db = getFirestore(app);

async function testRealtime() {
  console.log('================================================================');
  console.log('   QuickMart — Real-time Firestore Price Update Verification   ');
  console.log('================================================================');

  const docRef = db.collection('products').doc('101');
  const initialSnap = await docRef.get();

  if (!initialSnap.exists) {
    console.error('[ERROR] Document 101 does not exist in Firestore!');
    process.exit(1);
  }

  const initialData = initialSnap.data();
  const originalPrice = initialData.price || 180;
  console.log(`[INITIAL] Document 101: "${initialData.name}" Current Price: ₹${originalPrice}`);

  let receivedUpdates = [];

  // Attach real-time onSnapshot listener
  const unsubscribe = docRef.onSnapshot(snap => {
    if (snap.exists) {
      const data = snap.data();
      console.log(`   [SNAPSHOT RECEIVED] Time: ${new Date().toISOString()} | Price: ₹${data.price}`);
      receivedUpdates.push(data.price);
    }
  });

  // Wait 1.5s for initial listener ready
  await new Promise(r => setTimeout(r, 1500));

  // Update Price to ₹199
  const testPrice = 199;
  console.log(`\n[STEP 1] Updating price in Cloud Firestore to ₹${testPrice}...`);
  await docRef.update({ price: testPrice, updatedAt: new Date().toISOString() });

  // Wait for update snapshot
  await new Promise(r => setTimeout(r, 2000));

  if (receivedUpdates.includes(testPrice)) {
    console.log(`[PASS] Real-time listener successfully caught price change to ₹${testPrice}!`);
  } else {
    console.error(`[FAIL] Real-time listener did not capture price update.`);
  }

  // Restore Price back to original
  console.log(`\n[STEP 2] Restoring price in Cloud Firestore back to original ₹${originalPrice}...`);
  await docRef.update({ price: originalPrice, updatedAt: new Date().toISOString() });

  // Wait for restore snapshot
  await new Promise(r => setTimeout(r, 2000));

  unsubscribe();

  if (receivedUpdates[receivedUpdates.length - 1] === originalPrice) {
    console.log(`[PASS] Real-time listener caught price restoration to ₹${originalPrice}!`);
    console.log('\n================================================================');
    console.log('   >>> REAL-TIME ON-SNAPSHOT PRICE TEST PASSED SUCCESSFULLY! <<<');
    console.log('================================================================\n');
  } else {
    console.error('[FAIL] Could not verify price restoration.');
    process.exit(1);
  }
}

testRealtime().catch(err => {
  console.error('[FATAL ERROR]:', err);
  process.exit(1);
});
