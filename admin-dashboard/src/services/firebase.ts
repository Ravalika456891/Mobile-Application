import { initializeApp, getApps, getApp, FirebaseApp } from 'firebase/app';
import { Auth, getAuth, connectAuthEmulator } from 'firebase/auth';
import { Firestore, getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { Functions, getFunctions, connectFunctionsEmulator } from 'firebase/functions';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || '',
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || 'quickmart-9d228.firebaseapp.com',
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || 'quickmart-9d228',
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || 'quickmart-9d228.firebasestorage.app',
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '',
  appId: import.meta.env.VITE_FIREBASE_APP_ID || '',
};

export const isFirebaseWebConfigured = Boolean(
  firebaseConfig.apiKey &&
    !firebaseConfig.apiKey.includes('REPLACE_WITH') &&
    firebaseConfig.appId &&
    !firebaseConfig.appId.includes('REPLACE_WITH')
);

let app: FirebaseApp | null = null;
let auth: Auth = null as unknown as Auth;
let db: Firestore = null as unknown as Firestore;
let functions: Functions = null as unknown as Functions;

const useEmulators = String(import.meta.env.VITE_USE_FIREBASE_EMULATORS || 'false') === 'true';

if (isFirebaseWebConfigured) {
  try {
    app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
    auth = getAuth(app);
    db = getFirestore(app);
    functions = getFunctions(app, 'asia-south1');

    if (useEmulators) {
      connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
      connectFirestoreEmulator(db, '127.0.0.1', 8080);
      connectFunctionsEmulator(functions, '127.0.0.1', 5001);
    }
  } catch {
    // Keep null exports safely when Firebase Web App is left unconfigured
  }
}

export { auth, db, functions };
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const IS_EMULATOR_MODE = useEmulators;
