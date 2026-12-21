/**
 * QuickMart — Firebase Authentication & Customer Profile Service (Phase 4)
 *
 * - Uses native @react-native-firebase/auth modular SDK for secure authentication,
 *   session persistence, email verification, and password reset.
 * - Stores sanitized customer profile metadata in Cloud Firestore `users/{uid}`.
 * - NEVER stores passwords, OTPs, or authentication tokens in Firestore or SQLite.
 * - Prepares mobile OTP structure for future activation without enabling paid SMS services.
 */

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile as updateFirebaseAuthProfile,
  reload,
  getIdToken,
  getIdTokenResult,
  User,
} from '@react-native-firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
} from '@react-native-firebase/firestore';
import { FIREBASE_CONFIG, getFirebaseAuth, getFirebaseFirestore } from './firebase';

export const USERS_COLLECTION = 'users';

export interface CustomerProfile {
  uid: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  emailVerified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RegisterCustomerInput {
  fullName: string;
  email: string;
  phoneNumber: string;
  password: string;
}

export interface AuthActionResult {
  success: boolean;
  profile?: CustomerProfile;
  isAdminClaim?: boolean;
  verificationEmailSent?: boolean;
  message?: string;
  error?: string;
  errorCode?: string;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface PasswordValidationResult {
  valid: boolean;
  reason?: string;
}

/**
 * Strong Password Policy (Phase 11):
 * Minimum 8 characters, at least 1 uppercase, 1 lowercase, 1 digit, and 1 special character.
 */
export const validateStrongPassword = (password: string): PasswordValidationResult => {
  if (!password || password.length < 8) {
    return { valid: false, reason: 'Password must be at least 8 characters long.' };
  }
  if (password.length > 128) {
    return { valid: false, reason: 'Password must not exceed 128 characters.' };
  }
  if (!/[A-Z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one uppercase letter.' };
  }
  if (!/[a-z]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one lowercase letter.' };
  }
  if (!/\d/.test(password)) {
    return { valid: false, reason: 'Password must include at least one number.' };
  }
  if (!/[^A-Za-z0-9]/.test(password)) {
    return { valid: false, reason: 'Password must include at least one special character (e.g. @, #, !).' };
  }
  return { valid: true };
};

// Client-side login rate-limit / cooldown guard (defense-in-depth alongside Firebase Auth rate limiting)
const MAX_CONSECUTIVE_LOGIN_FAILURES = 5;
const LOGIN_COOLDOWN_MS = 30_000;
let consecutiveLoginFailures = 0;
let loginCooldownUntilMs = 0;

export const validateEmailAddress = (email: string): boolean => {
  return EMAIL_REGEX.test(email.trim().toLowerCase());
};

export const normalizeIndianPhone = (rawPhone: string): string => {
  const digits = rawPhone.replace(/\D/g, '');
  const tenDigits = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  return tenDigits.length === 10 ? `+91${tenDigits}` : digits;
};

export const extractTenDigitPhone = (phone?: string | null): string => {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  return digits.slice(-10);
};

const formatFirestoreTimestamp = (val: any): string => {
  if (!val) return new Date().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val?.toDate === 'function') {
    try {
      return val.toDate().toISOString();
    } catch {
      return new Date().toISOString();
    }
  }
  if (typeof val?.seconds === 'number') {
    return new Date(val.seconds * 1000).toISOString();
  }
  return new Date().toISOString();
};

/**
 * Converts Firebase Authentication & Firestore error codes into clear, customer-friendly messages.
 */
export const mapFirebaseAuthError = (error: any): string => {
  const code = String(error?.code || '').toLowerCase();
  const msg = String(error?.message || '');

  if (typeof __DEV__ !== 'undefined' && __DEV__ && (code || msg)) {
    console.warn('[AuthDebug] Auth error code:', code || 'unknown');
  }

  if (code.includes('email-already-in-use')) {
    return 'An account with this email address already exists. Please log in instead.';
  }
  if (code.includes('invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (code.includes('weak-password')) {
    return 'Password is too weak. Please choose a stronger password.';
  }
  if (
    code.includes('user-not-found') ||
    code.includes('wrong-password') ||
    code.includes('invalid-credential') ||
    code.includes('invalid-login-credentials')
  ) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (code.includes('user-disabled')) {
    return 'This customer account has been disabled. Please contact QuickMart support.';
  }
  if (code.includes('too-many-requests')) {
    return 'Too many attempts detected. Please wait a moment and try again.';
  }
  if (code.includes('network-request-failed')) {
    return 'Network connection unavailable. Please check your internet connection.';
  }
  if (
    code.includes('configuration-not') ||
    code.includes('operation-not-allowed') ||
    msg.toUpperCase().includes('CONFIGURATION_NOT_FOUND')
  ) {
    return 'Sign-in is temporarily unavailable. Please try again in a moment.';
  }
  if (code.includes('permission-denied')) {
    return 'Session expired or access restricted. Please sign in again.';
  }
  return 'Authentication could not be completed. Please try again.';
};

const mapSnapshotDataToProfile = (uid: string, data: any, fallbackUser?: User | null): CustomerProfile => {
  return {
    uid: String(data?.uid || uid),
    fullName: String(data?.fullName || fallbackUser?.displayName || 'QuickMart Customer'),
    email: String(data?.email || fallbackUser?.email || ''),
    phoneNumber: String(data?.phoneNumber || fallbackUser?.phoneNumber || ''),
    emailVerified: Boolean(fallbackUser?.emailVerified ?? data?.emailVerified ?? false),
    createdAt: formatFirestoreTimestamp(data?.createdAt),
    updatedAt: formatFirestoreTimestamp(data?.updatedAt),
  };
};

/**
 * Fetches `users/{uid}` from Cloud Firestore (preferring fresh server read, falling back to cache).
 */
export const fetchCustomerProfileFromFirestore = async (
  uid: string,
  fallbackUser?: User | null
): Promise<CustomerProfile | null> => {
  try {
    const db = getFirebaseFirestore();
    if (!db || !uid) return null;

    const userRef = doc(db, USERS_COLLECTION, uid);
    try {
      const serverSnap = await getDocFromServer(userRef);
      if (serverSnap && serverSnap.exists()) {
        return mapSnapshotDataToProfile(uid, serverSnap.data(), fallbackUser);
      }
    } catch {
      const cachedSnap = await getDoc(userRef);
      if (cachedSnap && cachedSnap.exists()) {
        return mapSnapshotDataToProfile(uid, cachedSnap.data(), fallbackUser);
      }
    }
    return null;
  } catch (error) {
    console.warn('[AuthService] Error reading customer profile:', error);
    return null;
  }
};

/**
 * Real-time listener for the signed-in customer's own `users/{uid}` document.
 */
export const subscribeToCustomerProfile = (
  uid: string,
  onUpdate: (profile: CustomerProfile) => void,
  onError?: (err: Error) => void
): (() => void) => {
  try {
    const db = getFirebaseFirestore();
    if (!db || !uid) return () => {};

    const userRef = doc(db, USERS_COLLECTION, uid);
    return onSnapshot(
      userRef,
      (snapshot) => {
        if (snapshot && snapshot.exists()) {
          const auth = getFirebaseAuth();
          const profile = mapSnapshotDataToProfile(uid, snapshot.data(), auth?.currentUser);
          onUpdate(profile);
        }
      },
      (err) => {
        console.warn('[AuthService] Customer profile listener notice:', err?.message || err);
        if (onError) onError(err);
      }
    );
  } catch {
    return () => {};
  }
};

/**
 * Registers a new customer with Firebase Auth, sends verification email,
 * and creates `users/{uid}` in Cloud Firestore without storing any secrets/passwords.
 */
export const registerCustomerWithFirebase = async (
  input: RegisterCustomerInput
): Promise<AuthActionResult> => {
  const cleanName = input.fullName.trim();
  const cleanEmail = input.email.trim().toLowerCase();
  const tenDigits = input.phoneNumber.replace(/\D/g, '');
  const password = input.password;

  if (cleanName.length < 2) {
    return { success: false, error: 'Please enter your full name (at least 2 characters).' };
  }
  if (!validateEmailAddress(cleanEmail)) {
    return { success: false, error: 'Please enter a valid email address.' };
  }
  if (tenDigits.length !== 10 || !/^[6-9]\d{9}$/.test(tenDigits)) {
    return { success: false, error: 'Please enter a valid 10-digit Indian mobile number.' };
  }
  const pwdCheck = validateStrongPassword(password);
  if (!pwdCheck.valid) {
    return { success: false, error: pwdCheck.reason || 'Please choose a stronger password.' };
  }

  const auth = getFirebaseAuth();
  const db = getFirebaseFirestore();
  if (!auth || !db) {
    return { success: false, error: 'Authentication service is temporarily unavailable. Please try again.' };
  }

  try {
    const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
    const user = cred.user;
    const formattedPhone = normalizeIndianPhone(tenDigits);

    await updateFirebaseAuthProfile(user, { displayName: cleanName });

    let verificationEmailSent = false;
    try {
      await sendEmailVerification(user);
      verificationEmailSent = true;
    } catch (verifyErr) {
      console.warn('[AuthService] Verification email dispatch notice:', verifyErr);
    }

    // Strictly sanitized schema: NO passwords, OTPs, tokens, or admin flags
    if (db) {
      try {
        const userDocRef = doc(db, USERS_COLLECTION, user.uid);
        await setDoc(userDocRef, {
          uid: user.uid,
          fullName: cleanName,
          email: cleanEmail,
          phoneNumber: formattedPhone,
          emailVerified: Boolean(user.emailVerified),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (fsErr: any) {
        console.warn(
          '[AuthDiag] Firestore profile write deferred (registration):',
          fsErr?.code || fsErr?.message || 'unknown'
        );
      }
    }

    const nowIso = new Date().toISOString();
    const profile: CustomerProfile = {
      uid: user.uid,
      fullName: cleanName,
      email: cleanEmail,
      phoneNumber: formattedPhone,
      emailVerified: Boolean(user.emailVerified),
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    console.log(
      `[AuthVerify] Registered Firebase customer uid=${user.uid}, email=${maskEmailForLog(cleanEmail)}, verificationSent=${verificationEmailSent}`
    );

    return {
      success: true,
      profile,
      isAdminClaim: false,
      verificationEmailSent,
      message: verificationEmailSent
        ? 'Account created! A verification link has been sent to your email.'
        : 'Account created successfully!',
    };
  } catch (error: any) {
    console.warn('[AuthService] Registration error:', error?.code, error?.message);
    return {
      success: false,
      errorCode: error?.code,
      error: mapFirebaseAuthError(error),
    };
  }
};

/**
 * Authenticates an existing customer with Email & Password and synchronizes `users/{uid}`.
 */
export const loginCustomerWithFirebase = async (
  email: string,
  password: string
): Promise<AuthActionResult> => {
  const cleanEmail = email.trim().toLowerCase();
  if (!validateEmailAddress(cleanEmail)) {
    return { success: false, error: 'Please enter a valid email address.' };
  }
  if (!password) {
    return { success: false, error: 'Please enter your account password.' };
  }

  const auth = getFirebaseAuth();
  const db = getFirebaseFirestore();
  if (!auth) {
    console.warn(`[AuthDiag] Firebase Auth instance unavailable (project=${FIREBASE_CONFIG.projectId})`);
    return { success: false, error: 'Authentication service is temporarily unavailable. Please try again.' };
  }

  const nowMs = Date.now();
  if (nowMs < loginCooldownUntilMs) {
    const secs = Math.ceil((loginCooldownUntilMs - nowMs) / 1000);
    return {
      success: false,
      errorCode: 'auth/client-rate-limited',
      error: `Too many failed login attempts. Please wait ${secs} seconds before trying again.`,
    };
  }

  try {
    console.log(`[AuthDiag] Firebase signInWithEmailAndPassword start (project=${FIREBASE_CONFIG.projectId})`);
    const cred = await signInWithEmailAndPassword(auth, cleanEmail, password);
    const user = cred.user;
    consecutiveLoginFailures = 0;
    loginCooldownUntilMs = 0;
    console.log(`[AuthDiag] Firebase Auth signIn success uid=${user.uid}`);

    try {
      await reload(user);
    } catch {
      // Ignore reload failure if offline
    }

    let isAdminClaim = false;
    try {
      const tokenRes = await getIdTokenResult(user);
      isAdminClaim = Boolean(tokenRes?.claims?.admin === true);
    } catch {
      isAdminClaim = false;
    }

    if (isAdminClaim) {
      await signOut(auth).catch(() => {});
      return {
        success: false,
        isAdminClaim: true,
        errorCode: 'auth/admin-portal-only',
        error: 'Administrative accounts must sign in through the separate Admin Portal.',
      };
    }

    if (db) {
      const userRef = doc(db, USERS_COLLECTION, user.uid);
      // Check if account was suspended by an administrator in Firestore
      try {
        const rawSnap = await getDocFromServer(userRef);
        if (rawSnap && rawSnap.exists() && rawSnap.data()?.accountStatus === 'Suspended') {
          await signOut(auth);
          return {
            success: false,
            errorCode: 'auth/account-suspended',
            error: 'This customer account has been suspended. Please contact QuickMart support.',
          };
        }
      } catch {
        // Offline fallback: proceed to cached profile read
      }
    }

    let profile = await fetchCustomerProfileFromFirestore(user.uid, user);
    console.log(`[AuthDiag] Firestore profile fetch result: found=${Boolean(profile)} uid=${user.uid}`);

    if (!profile) {
      // Backfill Firestore profile document if user existed in Auth without profile doc
      const nowIso = new Date().toISOString();
      const rawFallback = String(user.displayName || cleanEmail.split('@')[0] || '').trim();
      const fallbackName = rawFallback.length >= 2 ? rawFallback : 'QuickMart Customer';
      const fallbackPhone =
        user.phoneNumber && user.phoneNumber.length >= 10 ? user.phoneNumber : '+910000000000';

      if (db) {
        try {
          const userRef = doc(db, USERS_COLLECTION, user.uid);
          await setDoc(userRef, {
            uid: user.uid,
            fullName: fallbackName,
            email: cleanEmail,
            phoneNumber: fallbackPhone,
            emailVerified: Boolean(user.emailVerified),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (fsErr: any) {
          console.warn(
            '[AuthDiag] Firestore profile backfill deferred:',
            fsErr?.code || fsErr?.message || 'unknown'
          );
        }
      }

      profile = {
        uid: user.uid,
        fullName: fallbackName,
        email: cleanEmail,
        phoneNumber: fallbackPhone,
        emailVerified: Boolean(user.emailVerified),
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    } else if (db && Boolean(user.emailVerified) !== profile.emailVerified) {
      try {
        const userRef = doc(db, USERS_COLLECTION, user.uid);
        await updateDoc(userRef, {
          emailVerified: Boolean(user.emailVerified),
          updatedAt: serverTimestamp(),
        });
        profile = { ...profile, emailVerified: Boolean(user.emailVerified) };
      } catch {
        // Ignore offline sync warning
      }
    }

    console.log(
      `[AuthDiag] Logged in Firebase customer uid=${user.uid} emailVerified=${profile.emailVerified}`
    );

    return {
      success: true,
      profile,
      isAdminClaim: false,
    };
  } catch (error: any) {
    consecutiveLoginFailures += 1;
    if (consecutiveLoginFailures >= MAX_CONSECUTIVE_LOGIN_FAILURES) {
      loginCooldownUntilMs = Date.now() + LOGIN_COOLDOWN_MS;
      consecutiveLoginFailures = 0;
    }
    console.warn(
      `[AuthDiag] Firebase Auth login failure code=${error?.code || 'unknown'} msg=${error?.message || ''}`
    );
    return {
      success: false,
      errorCode: error?.code,
      error: mapFirebaseAuthError(error),
    };
  }
};

const maskEmailForLog = (email: string): string => {
  const [local, domain] = String(email || '').split('@');
  if (!domain) return '***';
  return `${local.slice(0, 2)}***@${domain}`;
};

const maskPhoneForLog = (phone: string): string => {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '***';
  return `***${digits.slice(-4)}`;
};

/**
 * Sends a Firebase password reset email to the customer's registered email address.
 */
export const sendCustomerPasswordReset = async (email: string): Promise<AuthActionResult> => {
  const cleanEmail = email.trim().toLowerCase();
  if (!validateEmailAddress(cleanEmail)) {
    return { success: false, error: 'Please enter a valid registered email address.' };
  }

  const auth = getFirebaseAuth();
  if (!auth) {
    return { success: false, error: 'Authentication service is temporarily unavailable. Please try again.' };
  }

  try {
    await sendPasswordResetEmail(auth, cleanEmail);
    if (__DEV__) {
      console.log(`[AuthVerify] Password reset email dispatched to ${maskEmailForLog(cleanEmail)}`);
    }
    return {
      success: true,
      message: `Password reset instructions have been sent to ${cleanEmail}.`,
    };
  } catch (error: any) {
    console.warn('[AuthService] Password reset error:', error?.code, error?.message);
    return {
      success: false,
      errorCode: error?.code,
      error: mapFirebaseAuthError(error),
    };
  }
};

/**
 * Resends verification email to the currently signed-in Firebase customer.
 */
export const resendCustomerVerificationEmail = async (): Promise<AuthActionResult> => {
  const auth = getFirebaseAuth();
  const user = auth?.currentUser;
  if (!user) {
    return { success: false, error: 'Please log in first to verify your email.' };
  }

  try {
    await reload(user);
    if (user.emailVerified) {
      return { success: true, message: 'Your email address is already verified!' };
    }
    await sendEmailVerification(user);
    if (__DEV__) {
      console.log(`[AuthVerify] Verification email sent to ${maskEmailForLog(user.email || '')}`);
    }
    return {
      success: true,
      verificationEmailSent: true,
      message: `Verification email sent to ${user.email}. Please check your inbox.`,
    };
  } catch (error: any) {
    return {
      success: false,
      errorCode: error?.code,
      error: mapFirebaseAuthError(error),
    };
  }
};

/**
 * Reloads Firebase Auth user state to check if `emailVerified` is now true and syncs to Firestore.
 */
export const refreshCustomerEmailVerification = async (): Promise<AuthActionResult> => {
  const auth = getFirebaseAuth();
  const db = getFirebaseFirestore();
  const user = auth?.currentUser;
  if (!user || !db) {
    return { success: false, error: 'No active customer session.' };
  }

  try {
    await reload(user);
    const refreshedUser = auth.currentUser || user;
    const verified = Boolean(refreshedUser.emailVerified);
    if (verified) {
      const userRef = doc(db, USERS_COLLECTION, refreshedUser.uid);
      await updateDoc(userRef, {
        emailVerified: true,
        updatedAt: serverTimestamp(),
      });
    }
    const profile = await fetchCustomerProfileFromFirestore(refreshedUser.uid, refreshedUser);
    return {
      success: true,
      profile: profile || undefined,
      message: verified
        ? 'Email verified successfully!'
        : 'Email is not verified yet. Please click the link sent to your inbox.',
    };
  } catch (error: any) {
    return {
      success: false,
      error: mapFirebaseAuthError(error),
    };
  }
};

/**
 * Updates the customer's full name and contact mobile number in Firebase Auth & Firestore `users/{uid}`.
 */
export const updateCustomerProfileInFirestore = async (
  uid: string,
  updates: { fullName: string; phoneNumber: string }
): Promise<AuthActionResult> => {
  const cleanName = updates.fullName.trim();
  const tenDigits = updates.phoneNumber.replace(/\D/g, '');

  if (cleanName.length < 2) {
    return { success: false, error: 'Full name must be at least 2 characters.' };
  }
  if (tenDigits.length !== 10 || !/^[6-9]\d{9}$/.test(tenDigits)) {
    return { success: false, error: 'Please enter a valid 10-digit Indian mobile number.' };
  }

  const auth = getFirebaseAuth();
  const db = getFirebaseFirestore();
  if (!auth || !db || !auth.currentUser || auth.currentUser.uid !== uid) {
    return { success: false, error: 'You must be signed in to update your profile.' };
  }

  try {
    const formattedPhone = normalizeIndianPhone(tenDigits);
    await updateFirebaseAuthProfile(auth.currentUser, { displayName: cleanName });

    const userRef = doc(db, USERS_COLLECTION, uid);
    await updateDoc(userRef, {
      fullName: cleanName,
      phoneNumber: formattedPhone,
      updatedAt: serverTimestamp(),
    });

    const updatedProfile = await fetchCustomerProfileFromFirestore(uid, auth.currentUser);
    if (__DEV__) {
      console.log(`[AuthVerify] Updated profile for uid=${uid} (phone=${maskPhoneForLog(formattedPhone)})`);
    }

    return {
      success: true,
      profile: updatedProfile || undefined,
      message: 'Profile updated successfully!',
    };
  } catch (error: any) {
    console.warn('[AuthService] Profile update error:', error?.code, error?.message);
    return {
      success: false,
      error: mapFirebaseAuthError(error),
    };
  }
};

/**
 * Signs out the active Firebase Authentication session.
 */
export const logoutFirebaseCustomer = async (): Promise<void> => {
  const auth = getFirebaseAuth();
  if (auth && auth.currentUser) {
    await signOut(auth);
    console.log('[AuthVerify] Signed out Firebase customer session');
  }
};

/**
 * Subscribes to persistent Firebase Authentication session changes.
 */
export const subscribeToAuthChanges = (
  onSessionChange: (payload: {
    user: User | null;
    profile: CustomerProfile | null;
    isAdminClaim: boolean;
  }) => void
): (() => void) => {
  const auth = getFirebaseAuth();
  if (!auth) {
    onSessionChange({ user: null, profile: null, isAdminClaim: false });
    return () => {};
  }

  return onAuthStateChanged(auth, async (firebaseUser) => {
    if (!firebaseUser) {
      onSessionChange({ user: null, profile: null, isAdminClaim: false });
      return;
    }

    let isAdminClaim = false;
    try {
      const tokenRes = await getIdTokenResult(firebaseUser);
      isAdminClaim = Boolean(tokenRes?.claims?.admin === true);
    } catch {
      isAdminClaim = false;
    }

    const profile =
      (await fetchCustomerProfileFromFirestore(firebaseUser.uid, firebaseUser)) || {
        uid: firebaseUser.uid,
        fullName: firebaseUser.displayName || 'QuickMart Customer',
        email: firebaseUser.email || '',
        phoneNumber: firebaseUser.phoneNumber || '',
        emailVerified: Boolean(firebaseUser.emailVerified),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };

    onSessionChange({ user: firebaseUser, profile, isAdminClaim });
  });
};

export const getCurrentFirebaseIdToken = async (
  forceRefresh = false
): Promise<string | null> => {
  try {
    const auth = getFirebaseAuth();
    const user = auth?.currentUser;
    if (!user) return null;
    const token = await getIdToken(user, forceRefresh);
    return token || null;
  } catch {
    return null;
  }
};

/**
 * Prepared Mobile OTP Login handler for future activation (Spark-plan safe — does NOT invoke paid SMS billing).
 */
export const requestPreparedMobileOtp = async (phoneNumber: string): Promise<AuthActionResult> => {
  const tenDigits = phoneNumber.replace(/\D/g, '');
  if (tenDigits.length !== 10 || !/^[6-9]\d{9}$/.test(tenDigits)) {
    return { success: false, error: 'Please enter a valid 10-digit mobile number.' };
  }
  return {
    success: false,
    error: 'Mobile OTP login is coming soon. Please sign in using your email and password.',
  };
};
