/**
 * Secure Local CLI Script: Assign Firebase Custom Claims to an Administrator Account
 *
 * Usage:
 *   node scripts/bootstrap_admin_claims.js <admin-email> [role]
 *
 * Supported roles:
 *   super_admin | store_manager | inventory_manager | order_manager | customer_support | delivery_manager
 *
 * Security:
 * - Runs strictly locally via Admin SDK (`serviceAccountKey.json`, gitignored).
 * - Public self-registration of admin accounts is never permitted.
 */

const fs = require('fs');
const path = require('path');
const { initializeApp, cert } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');

const VALID_ROLES = [
  'super_admin',
  'store_manager',
  'inventory_manager',
  'order_manager',
  'customer_support',
  'delivery_manager',
];

async function run() {
  const email = process.argv[2];
  const role = process.argv[3] || 'super_admin';

  if (!email || !VALID_ROLES.includes(role)) {
    console.error('Usage: node scripts/bootstrap_admin_claims.js <admin-email> <role>');
    console.error('Valid roles:', VALID_ROLES.join(', '));
    process.exit(1);
  }

  const keyPath = path.resolve(__dirname, '..', 'serviceAccountKey.json');
  const serviceAccount = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  const app = initializeApp({ credential: cert(serviceAccount), projectId: 'quickmart-9d228' });

  const auth = getAuth(app);
  const db = getFirestore(app);

  const user = await auth.getUserByEmail(email);
  await auth.setCustomUserClaims(user.uid, { admin: true, role });
  await db.collection('adminUsers').doc(user.uid).set(
    {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName || email.split('@')[0],
      role,
      isActive: true,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log(`SUCCESS: Granted { admin: true, role: "${role}" } to ${user.email} (uid=${user.uid}).`);
  console.log('The user must sign out and sign back in for the new custom claim token to take effect.');
}

run().catch((err) => {
  console.error('Error assigning admin claims:', err.message || err);
  process.exit(1);
});
