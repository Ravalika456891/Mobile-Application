# QuickMart — Master Test Plan (Phase 13)

**Project**: QuickMart Grocery Ecosystem (`QuickMart` Customer App, `admin-dashboard`, `delivery-partner`, `functions`)  
**Firebase Project**: `quickmart-9d228` (Spark Plan — Billing Disabled; Cash on Delivery Active; Razorpay Postponed)  
**Test Date**: 2026-11-27  
**Environment**: Windows 11 Workstation, Node `v24.18.0`, TypeScript `~5.8`/`~6.0`, Vite `6.4.6`, Android ADB (Device `93856498` attached in `unauthorized` state), No macOS/Xcode, No Java JVM on PATH.

---

## 1. Objectives & Scope

Verify functional correctness, cross-app synchronization, transactional integrity, security boundaries, negative/edge-case resilience, performance baselines, and production readiness across:
1. **Customer Mobile App (`QuickMart`, `com.mygroceries.app`)**
2. **Admin Web Dashboard (`admin-dashboard`, React + Vite + Tailwind)**
3. **Delivery Partner Mobile App (`delivery-partner`, `com.mygroceries.delivery`)**
4. **Trusted Backend Engine (`backend/trustedOrderEngine.js` & `functions/src/*.ts`)**
5. **Firebase Security Rules (`firestore.rules`), Indexes (`firestore.indexes.json`), and Hosting Headers (`firebase.json`)**

### Out of Scope / Postponed
- **Razorpay Live & Test Online Payments**: Postponed per project direction; NOT counted toward completion percentage.
- **Firebase Blaze / Paid Cloud Services**: Billing remains disabled; Cloud Functions are compiled and tested locally via deterministic transactional harness.
- **Destructive Live Database Testing**: Strictly prohibited; zero mutations performed against live customer/product records in `quickmart-9d228`.

---

## 2. Actual Module Status Classification (Task 1 Audit)

| Workspace / Module | Classification | Evidence & Notes |
| :--- | :--- | :--- |
| **Customer App — Auth, Catalog, Cart, Addresses, Checkout, Tracking, Profile, Support** | Implemented and tested (unit/static/prior Android UI + Phase 11/13 suites) | 8 screens + modals; `tsc --noEmit` = 0 errors; Phase 1–8 prior live Android/Firestore verification; Phase 11/13 security & E2E logic verified. Current USB device `93856498` unauthorized blocks fresh Phase 13 on-device UI run. |
| **Customer App — Razorpay Online Checkout** | **Postponed (Disabled in Production Path)** | SDK installed & server HMAC verified in Phase 7; server rejects non-COD (`PAYMENT_METHOD_DISABLED`) while postponed. |
| **Admin Dashboard (14 Modules, 6-Role RBAC)** | Implemented and tested (build + CSP + backend RBAC + static) | `tsc --noEmit && vite build` = 0 errors (`3.73s`, `233.27 kB` entry); interactive multi-browser (Edge/Firefox/Safari) manual UI testing `Not Tested`. |
| **Delivery Partner App (12 Views, `com.mygroceries.delivery`)** | **Partially implemented (JS/TS Complete; Native Android/iOS Blocked)** | `tsc --noEmit` = 0 errors and all backend partner workflows verified (`15/15` E2E). Missing `delivery-partner/google-services.json` and `delivery-partner/android/` native prebuild. |
| **Trusted Backend (`functions/` & `trustedOrderEngine.js`)** | Implemented and tested locally (**Blocked for Live Deploy on Spark Plan**) | Compiles cleanly (`0` errors); `15/15` E2E & negative tests + `11/11` security tests passed. Requires Firebase Blaze upgrade to deploy Cloud Functions to `asia-south1`. |
| **Firestore Security Rules & Indexes** | Implemented and tested (Phase 10 rules live; Phase 11 tightening pending approval) | Live rules deployed in Phase 10; Phase 11 recommendations (`SEC-10`) documented without unapproved live deployment. |
| **Android Physical Device Testing (Phase 13)** | **Blocked** | Physical device `93856498` detected by ADB in `unauthorized` state (requires user to approve USB debugging prompt on phone). |
| **iOS Native Build & Device Testing** | **Blocked / Not Implemented** | Windows host (no macOS/Xcode); `ios/` native directory and `GoogleService-Info.plist` not yet generated. |

---

## 3. Test Strategy & Tools

- **Automated Business Logic & E2E Harness**: Node.js `assert` + deterministic transactional in-memory Firestore runner (`run_phase13_e2e_suite.js`) executing real compiled `backend/trustedOrderEngine.js`, `functions/lib/adminCore.js`, `functions/lib/deliveryPartnerCore.js`, and `functions/lib/security.js`.
- **Security Verification Suite**: `verify_phase11_security.js` (`11` automated security & hardening assertions).
- **Static Type & Bundle Verification**: `tsc --noEmit` across all 4 workspaces + `vite build` for `admin-dashboard`.
- **Status Definitions**:
  - **Passed**: Executed and verified against actual output.
  - **Failed**: Executed and observed defect.
  - **Blocked**: Cannot execute due to environment/hardware/plan constraint (e.g., unauthorized ADB device, Spark Plan, Windows host for iOS, missing Java for Firebase Emulator).
  - **Not Tested**: Out of automated reach in this environment (e.g., manual Safari/Firefox visual checks).
