/**
 * Secure Local CLI Script: Grant Delivery Partner Custom Claims & Approval Profile
 *
 * Usage:
 *   node scripts/bootstrap_partner_claims.js <partner-email> "<Partner Name>" "<Approved Contact>"
 *
 * Security:
 * - Public users cannot self-assign deliveryPartner privileges.
 * - Uses local Admin SDK (`serviceAccountKey.json`, gitignored).
 */

const fs = require('fs');
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

async function run() {
  const email = process.argv[2];
  const name = process.argv[3] || 'Delivery Partner';
  const contact = process.argv[4] || '+91 1800-456-7890';

  if (!email) {
    console.error('Usage: node scripts/bootstrap_partner_claims.js <email> "<Name>" "<Contact>"');
    process.exit(1);
  }

  const keyPath = path.resolve(__dirname, '..', 'serviceAccountKey.json');
  const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  const app = initializeApp({ credential: cert(serviceAccount), projectId: 'quickmart-9d228' });

  const auth = getAuth(app);
  const db = getFirestore(app);
  const user = await auth.getUserByEmail(email);

  await auth.setCustomUserClaims(user.uid, { deliveryPartner: true });
  await db.collection('deliveryPartners').doc(user.uid).set(
    {
      partnerId: user.uid,
      email: user.email,
      name,
      approvedContact: contact,
      approvalStatus: 'Approved',
      isAvailable: false,
      isActive: true,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log(`SUCCESS: Granted { deliveryPartner: true } to ${user.email} (uid=${user.uid}).`);
}

run().catch((err) => {
  console.error('Error bootstrapping delivery partner:', err.message || err);
  process.exit(1);
});
