# QuickMart — Bug & Blocker Report (Phase 13)

**Date**: 2026-11-27  
**Summary**: 0 open functional defects in verified business logic; **6 open release/environment blockers** documented honestly below.

---

## 1. Open Bugs & Release Blockers

| Bug ID | Severity | Component | Description | Evidence | Recommended Fix | Status |
| :--- | :---: | :--- | :--- | :--- | :--- | :---: |
| **BUG-01** | **Critical** | `delivery-partner` (Android) | `delivery-partner/google-services.json` and `delivery-partner/android/` native project do not exist yet; app cannot be compiled into an Android APK/AAB until registered in Firebase and prebuilt. | `Test-Path` returned `False` for both (`task-12331.log`) | Register `com.mygroceries.delivery` in Firebase Console (`quickmart-9d228`), download `google-services.json`, and run `npx expo prebuild --platform android`. | **Open (Blocker)** |
| **BUG-02** | **Critical** | `QuickMart/android/app/build.gradle` | Android `release` buildType uses `signingConfig signingConfigs.debug` and `enableMinifyInReleaseBuilds` defaults to `false`. | Audited in Phase 11 (`SECURITY_REPORT.md` `SEC-04`) | Generate production upload keystore (stored outside Git), configure `signingConfigs.release`, and enable R8 minification. | **Open (Blocker)** |
| **BUG-03** | **Critical** | Firebase Backend (`functions/`) | Cloud Functions cannot be deployed to live `quickmart-9d228` while project remains on the Spark Plan (no billing enabled). | Spark Plan policy | Upgrade to Blaze Plan with billing alerts when ready for staging/production deployment, then run `firebase deploy --only functions`. | **Open (Blocker)** |
| **BUG-04** | **High** | iOS (`QuickMart` & `delivery-partner`) | Neither mobile app has an `ios/` Xcode workspace or `GoogleService-Info.plist` registered in Firebase Console. | `Get-ChildItem` found no `GoogleService-Info.plist` or `.xcodeproj` (`task-12331.log`) | Register both iOS bundle IDs (`com.mygroceries.app`, `com.mygroceries.delivery`) in Firebase Console, download plists, and build on macOS/Xcode. | **Open (Blocker)** |
| **BUG-05** | **Medium** | `firestore.rules` | Legacy `hasAdminRole` includes `\|\| !('role' in request.auth.token)` fallback, and `coupons` allows unauthenticated `list`. | Audited in Phase 11 (`SEC-10`) | Approve and deploy tightened `firestore.rules` after confirming all admin users have explicit `role` custom claims. | **Open (Awaiting Approval)** |
| **BUG-06** | **Low** | Local QA Environment | Physical Android device `93856498` is in `unauthorized` USB debugging state, and Java JVM is not installed on PATH for Firebase Emulator Suite. | `task-12330.log`, `task-12322.log` | Tap "Allow USB debugging" on device `93856498` and install JDK 17+ to run live ADB and Firebase Emulator tests. | **Open (Env)** |

---

## 2. Recently Resolved Defects (Verified Closed in Phase 11 & 13)

| Bug ID | Severity | Description | Verification |
| :--- | :---: | :--- | :--- |
| **FIX-01** | Critical | Hardcoded demo passwords (`Password123`, `Admin@123`) and 1-tap Store Admin backdoor in customer app (`database.ts`, `LoginScreen.tsx`) | Verified removed (`verify_phase11_security.js` PASS) |
| **FIX-02** | High | `android:allowBackup="true"` enabled in `AndroidManifest.xml` | Hardened to `"false"` (`verify_phase11_security.js` PASS) |
| **FIX-03** | Medium | Missing CSP & HTTP security headers on Admin Dashboard (`firebase.json`, `index.html`) | Added 6 headers + CSP meta (`verify_phase11_security.js` PASS) |
| **FIX-04** | Medium | CSV formula injection vulnerability in `adminFirestore.ts` (`downloadCsv`) | Fixed with `sanitizeCsvCell` (`verify_phase11_security.js` PASS) |
| **FIX-05** | Medium | Unbounded bulk product file import in `ProductsPage.tsx` | Added `.json`/`.csv` whitelist, 2 MB & 500-row caps (`verify_phase11_security.js` PASS) |
| **FIX-06** | Medium | Monolithic `815.86 kB` Admin Dashboard JS bundle triggering Vite size warning | Split into `233.27 kB` entry + 8 lazy chunks (`vite build` 0 warnings) |
