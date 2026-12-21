# QuickMart — Security Audit & Hardening Report (Phase 11)

**Date**: 2026-11-27  
**Scope**: Complete 4-workspace QuickMart ecosystem (`QuickMart` Customer App, `admin-dashboard`, `delivery-partner`, `functions`, `firestore.rules`, `firebase.json`, Android/iOS native configs)  
**Firebase Project**: `quickmart-9d228` (Spark Plan — Billing Disabled; Cash on Delivery Active; Razorpay Postponed)  
**Confidentiality Notice**: No passwords, API keys, service account contents, tokens, or live customer PII are printed in this report.

---

## 1. Executive Summary

A full-stack security audit and hardening pass was performed across the QuickMart mobile applications, web admin dashboard, Cloud Functions backend, Firestore security rules, and dependency trees. **All critical client-side hardcoded credential leaks and high-impact web/mobile misconfigurations identified during the audit were remediated and verified with automated non-destructive tests (11/11 passing) and clean TypeScript builds across all 4 workspaces.**

Remaining production blockers are clearly documented in Section 9 (Android release signing/minification, Firebase Blaze upgrade & Functions deployment, App Check activation, and live Firestore rules tightening pending user approval).

---

## 2. Security Findings, Severity & Remediation Status

| ID | Severity | Category | Affected Files | Finding Summary | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **SEC-01** | **CRITICAL** | Hardcoded Credentials / Local Admin Backdoor | `src/services/database.ts`, `src/screens/LoginScreen.tsx` | Client bundle contained hardcoded demo passwords and a 1-tap Store Admin auto-fill button exposing an admin email/password in the customer app UI. | **FIXED & VERIFIED** — Removed all hardcoded passwords from `memoryStore.users` and removed `fillDemoAdmin` & credential banner from `LoginScreen.tsx`. |
| **SEC-02** | **HIGH** | Weak Password & Brute-Force Protection | `src/services/authService.ts` | Registration accepted 6-character weak passwords; login lacked client-side cooldown throttling and did not check admin-set `accountStatus === 'Suspended'` on sign-in. | **FIXED & VERIFIED** — Added `validateStrongPassword` (≥ 8 chars, upper, lower, digit, symbol), 5-attempt 30s login cooldown, and Firestore `accountStatus === 'Suspended'` sign-out enforcement. |
| **SEC-03** | **HIGH** | OWASP MASVS-STORAGE (Android Backup) | `android/app/src/main/AndroidManifest.xml` | `android:allowBackup="true"` permitted ADB backup extraction of local SQLite databases and shared preferences. | **FIXED & VERIFIED** — Hardened to `android:allowBackup="false"`. |
| **SEC-04** | **HIGH** | Android Release Signing & Obfuscation | `android/app/build.gradle` | `release` buildType uses `signingConfig signingConfigs.debug` and `enableMinifyInReleaseBuilds` defaults to `false`. | **OPEN (Release Blocker)** — Requires production upload keystore (stored outside Git) and R8/ProGuard minification before Play Store release. |
| **SEC-05** | **MEDIUM** | Missing HTTP Security Headers & CSP | `firebase.json`, `admin-dashboard/index.html` | Admin web dashboard lacked `Content-Security-Policy`, `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security`. | **FIXED & VERIFIED** — Added all 6 security headers to `firebase.json` Hosting config and CSP + Referrer `<meta>` tags to `admin-dashboard/index.html`. |
| **SEC-06** | **MEDIUM** | CSV Formula Injection (DDE) | `admin-dashboard/src/services/adminFirestore.ts` | `downloadCsv` did not neutralize spreadsheet formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r`), allowing malicious customer/product text to execute formulas in Excel/Sheets. | **FIXED & VERIFIED** — Added `sanitizeCsvCell` prefixing formula-leading cells with `'`. |
| **SEC-07** | **MEDIUM** | Unbounded Bulk File Upload & XSS Risk | `admin-dashboard/src/pages/ProductsPage.tsx` | `handleBulkImport` had no file-size cap, row limit, extension whitelist, or product ID regex validation. | **FIXED & VERIFIED** — Enforced `.json`/`.csv` whitelist, 2 MB file cap, 500-row batch cap, `^[a-zA-Z0-9_-]+$` ID validation, price bounds, and `<`/`>` stripping. |
| **SEC-08** | **MEDIUM** | Backend Payload Size & App Check Readiness | `functions/src/security.ts` | Callable endpoints lacked a reusable payload byte-size guard and centralized App Check readiness flag. | **FIXED & VERIFIED** — Added `assertSafePayloadSize` (64 KB default cap) and `APP_CHECK_ENFORCE_READY = false` flag (kept off until Play Integrity / App Attest / reCAPTCHA are tested). |
| **SEC-09** | **MEDIUM** | Local Service Account File on Disk | `QuickMart/serviceAccountKey.json` | Admin SDK JSON key exists locally for Node bootstrap scripts. Confirmed gitignored via `.gitignore` and NOT imported in any mobile or web bundle. | **DOCUMENTED** — Never commit or bundle; rotate key immediately if ever shared or exposed; prefer Application Default Credentials (ADC) in CI/CD. |
| **SEC-10** | **MEDIUM** | Firestore Rules Tightening Opportunities | `firestore.rules` | (1) `hasAdminRole` includes legacy fallback `\|\| !('role' in request.auth.token)`. (2) `coupons/{couponCode}` allows unauthenticated `list` (`allow get, list: if true;`), permitting coupon enumeration. | **RECOMMENDED (Not Deployed Without Approval)** — Remove legacy role fallback once all admins have explicit `role` claims, and restrict `coupons` `list` to authenticated users or admins only. |
| **SEC-11** | **LOW** | Android Legacy / Dev Permissions | `android/app/src/main/AndroidManifest.xml` | `SYSTEM_ALERT_WINDOW` and `READ/WRITE_EXTERNAL_STORAGE (maxSdkVersion 32)` remain in main manifest for dev builds. | **OPEN (Release Hardening)** — Move `SYSTEM_ALERT_WINDOW` to `android/app/src/debug/AndroidManifest.xml` before production release. |
| **SEC-12** | **LOW** | Git CLI Absent in Current Environment | Local workstation | `.git` directory exists, but `git.exe` is not installed on PATH; automated Git history secret scanning could not be executed locally. | **LIMITATION** — Run `gitleaks` or `trufflehog` on a workstation with Git installed before pushing to any remote repository. |

---

## 3. Authentication, RBAC & Session Security Matrix

| Role / Actor | Auth Mechanism | Custom Claims Required | Verified Boundaries |
| :--- | :--- | :--- | :--- |
| **Guest Customer** | Anonymous / Unauthenticated | None | Browse public catalog & local SQLite cart only; blocked from checkout, orders, addresses, admin, and delivery collections. |
| **Authenticated Customer** | Firebase Auth (Email/Password) | None | Read/write ONLY own `users/{uid}`, `addresses`, `cart`, `devices`, mark own `notifications` read; read ONLY own `orders`, `statusHistory`, `deliveryAssignments`. Cannot modify prices, stock, roles, or order status. |
| **Delivery Partner** | Firebase Auth (Admin-Approved) | `deliveryPartner: true` | Read/toggle `isAvailable` ONLY on own `deliveryPartners/{uid}`; read ONLY assigned `deliveryAssignments`; status updates & COD confirmation routed through trusted backend functions with server-side Delivery Verification Code check. |
| **Admin Dashboard (6 Roles)** | Firebase Auth (Custom Claims) | `admin: true` + `role` | Enforced in UI (`canAccessModule`), Firestore Rules (`hasAdminRole`), and Cloud Functions (`adminCore.ts`). Roles: `super_admin`, `store_manager`, `inventory_manager`, `order_manager`, `customer_support`, `delivery_manager`. |

---

## 4. Dependency Security Audit (`npm audit`)

Executed across all 4 workspaces without modifying lockfiles or running destructive `npm audit fix --force`:

| Workspace | Total Vulnerabilities | Critical | High | Moderate | Low | Recommended Action |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `QuickMart` (Customer Mobile) | 12 | 0 | 9 | 3 | 0 | Review transitive Expo/Metro dev-tooling advisories; update patch versions during next scheduled Expo SDK maintenance window. |
| `admin-dashboard` (Web Admin) | 4 | 0 | 4 | 0 | 0 | Review Vite/Rollup/esbuild dev-dependency advisories; apply minor patch updates in a tested PR. |
| `delivery-partner` (Partner Mobile) | 12 | 0 | 9 | 3 | 0 | Matches Customer Mobile dependency tree; upgrade in lockstep with `QuickMart`. |
| `functions` (Cloud Functions) | 8 | 0 | 0 | 8 | 0 | Moderate transitive advisories only (0 critical, 0 high); monitor `firebase-admin` and `firebase-functions` patch releases. |

> **Zero Critical vulnerabilities** across all 4 workspaces.

---

## 5. Order, Inventory & Payment Security Review

- **Integer-Paise Pricing**: `billingService.ts` and `functions/src/paymentCore.ts` compute totals in integer paise using server-fetched product prices — client-submitted prices and totals are never trusted.
- **Atomic Inventory Protection**: Order creation and cancellation use transactional stock checks to prevent negative inventory and overselling under concurrent requests (verified in Test #10).
- **Razorpay Isolation (Postponed)**: `loadRazorpayServerConfig` strictly rejects `rzp_live_*` keys whenever `PAYMENT_ENVIRONMENT !== 'live'`, and `verifyPaymentSignature` / `verifyWebhookSignature` use constant-time `crypto.timingSafeEqual` HMAC-SHA256 verification (verified in Test #9).
- **Sensitive Log Redaction**: `redactSensitiveData` recursively masks `password`, `token`, `secret`, `signature`, `authorization`, `cvv`, `card`, `pin`, and `otp` fields before server logging (verified in Test #7).

---

## 6. Customer Privacy, Compliance & Data Retention Strategy

- **Data Minimization**: `users/{uid}` strictly whitelists 7 non-sensitive profile keys (`uid`, `fullName`, `email`, `phoneNumber`, `emailVerified`, `createdAt`, `updatedAt`). Passwords, OTPs, and auth tokens are never stored in Firestore or SQLite.
- **PII Masking in Admin UI**: `adminFirestore.ts` provides `maskPhone` and `maskEmail` helpers to minimize unnecessary PII exposure in operator tables.
- **Account Deletion Policy**: Direct client deletion of `users/{uid}` is blocked (`allow delete: if false;`) to preserve legal/tax order audit trails. Account deletion requests should anonymize PII (`fullName`, `email`, `phoneNumber`, `addresses`, `devices`) via an authenticated backend Cloud Function while retaining anonymized financial order records.

---

## 7. Backup, Recovery & Incident Response Plan

1. **Firestore Automated Backups**: Upon upgrading to Firebase Blaze for production, enable scheduled Cloud Firestore managed exports to a versioned, private Google Cloud Storage bucket (`asia-south1`) with 30-day retention.
2. **Configuration & Rules Versioning**: Keep `firestore.rules`, `firestore.indexes.json`, and `firebase.json` under protected Git branches with mandatory PR review before deployment.
3. **Incident Response Steps**:
   - **Credential Leak**: Immediately revoke leaked service account keys / API keys in Google Cloud IAM & Firebase Console, force-refresh affected user tokens (`revokeRefreshTokens`), and audit `auditLogs`.
   - **Abuse / Spike**: Enable Firebase App Check enforcement (`APP_CHECK_ENFORCE_READY = true`), tighten `enforceRateLimit` thresholds, and toggle `maintenanceMode: true` in `businessSettings/default` if needed.

---

## 8. Automated Non-Destructive Security Test Results

Executed locally via `verify_phase11_security.js` (0 writes to live Firestore):

- **11 / 11 tests PASSED** (`functions=0`, `adminTsc=0`, `adminBuild=0`, `customerTsc=0`, `deliveryTsc=0`, `securityTests=0`):
  1. No hardcoded `Password123` or `Admin@123` or `fillDemoAdmin` in mobile `src/`
  2. `AndroidManifest.xml` enforces `android:allowBackup="false"`
  3. `firebase.json` enforces all 6 HTTP security headers
  4. Strong password policy rejects weak passwords and accepts compliant passwords
  5. CSV export neutralizes `=`, `+`, `-`, `@` formula injection payloads
  6. Bulk product import enforces extension whitelist, 2 MB cap, 500-row cap, and ID regex
  7. Backend `redactSensitiveData` masks secrets, tokens, passwords, OTPs, and auth headers
  8. Backend `assertSafePayloadSize` rejects payloads > 64 KB
  9. Backend blocks `rzp_live_*` in test mode and rejects tampered HMAC signatures
  10. Concurrent atomic inventory reservation prevents overselling and negative stock
  11. Mobile `Header.tsx` implements 250ms debounced search with timer cleanup

---

## 9. Production Blockers (Must Complete Before Public Launch)

1. **Android Release Keystore & R8 Minification**: Replace debug signing in `android/app/build.gradle` `release` buildType and enable `enableMinifyInReleaseBuilds = true` + ProGuard rules.
2. **Firebase Blaze Plan & Backend Deployment**: Deploy `functions/` to `asia-south1` so all callable order, payment, tracking, admin, and delivery endpoints execute server-side.
3. **Approve & Deploy Tightened `firestore.rules`**: Remove legacy `!('role' in request.auth.token)` fallback and restrict unauthenticated `coupons` listing.
4. **Enable Firebase App Check**: Configure Play Integrity (Android), App Attest (iOS), and reCAPTCHA Enterprise (Web), test in monitor mode, then enforce.
5. **iOS & Physical Device Verification**: Perform native iOS Xcode release build verification (not executable on Windows) and physical Android release APK smoke testing.
6. **Git History Secret Scan**: Run `gitleaks` once Git is installed prior to pushing to any remote repository.
