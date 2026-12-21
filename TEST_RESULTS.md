# QuickMart — Test Execution Results Summary (Phase 13)

**Execution Date**: 2026-11-27  
**Total Executed Automated Assertions**: **26 / 26 Passed (0 Failed)**  
**Platform / Environment-Blocked Test Groups**: **4 Blocked, 1 Not Tested**

---

## 1. Execution Summary by Suite

| Test Suite | Executed | Passed | Failed | Blocked | Not Tested | Notes |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **24-Step E2E COD Order Lifecycle (`E2E-01`..`05`)** | 5 | **5** | 0 | 0 | 0 | Real compiled backend engines via deterministic transactional harness |
| **Negative & Edge Cases (`NEG-01`..`10`)** | 10 | **10** | 0 | 0 | 0 | Stock, concurrency, idempotency, coupons, PIN, RBAC, delivery code, cancellation |
| **Security & Hardening (`SEC-01`..`11`)** | 11 | **11** | 0 | 0 | 0 | No hardcoded secrets, `allowBackup=false`, CSP, CSV sanitization, payload cap |
| **4-Workspace TypeScript & Vite Build (`BLD-01`)** | 4 | **4** | 0 | 0 | 0 | `QuickMart`, `admin-dashboard`, `delivery-partner`, `functions` all 0 errors |
| **Android Physical Device (`AND-01`, `AND-02`)** | 0 | 0 | 0 | **2** | 0 | Device `93856498` USB `unauthorized`; `delivery-partner` native Android not prebuilt |
| **Firebase Local Emulator (`FB-EMU-01`)** | 0 | 0 | 0 | **1** | 0 | Java JVM not installed on PATH |
| **iOS Native Build & Device (`IOS-01`)** | 0 | 0 | 0 | **1** | 0 | Windows host (requires macOS + Xcode + `GoogleService-Info.plist`) |
| **Multi-Browser Manual UI (`WEB-01`)** | 0 | 0 | 0 | 0 | **1** | Requires manual visual QA across Chrome, Edge, Firefox, Safari |

---

## 2. Recorded Performance Measurements (Task 13)

| Metric | Measured Value | Measurement Source |
| :--- | :--- | :--- |
| **Trusted Backend Order Creation (`createOrderTrusted`)** | **`1.61 ms`** (in-memory transactional execution) | `run_phase13_e2e_suite.js` |
| **Admin Status Transition (`transitionOrderStatusAdminCore`)** | **`0.37 ms`** (3 transitions: Confirmed → Preparing → Packed) | `run_phase13_e2e_suite.js` |
| **Partner Approval + Order Assignment + Acceptance** | **`1.50 ms`** | `run_phase13_e2e_suite.js` |
| **Delivery Code Verification + COD Report + Reconciliation** | **`0.85 ms`** | `run_phase13_e2e_suite.js` |
| **Admin Dashboard Production Build Time** | **`3.73 s`** (down from `5.63 s`, -33.7%) | `vite build` (`task-12308.log`) |
| **Admin Dashboard Entry JS Bundle** | **`233.27 kB`** (`73.04 kB` gzip; down from `815.86 kB`, -71.4%) | `vite build` (`task-12308.log`) |
| **Customer Android Debug APK Size** | **`59.69 MB`** (`app-debug.apk`, unminified multi-ABI debug) | Phase 11 measurement |
| **Mobile Search Debounce Interval** | **`250 ms`** (with `clearTimeout` + stale-promise guard) | `src/components/Header.tsx` |
| **Mobile Cold Startup / Live FPS / Memory Heap** | **Blocked** (ADB device `93856498` unauthorized) | `task-12330.log` |
