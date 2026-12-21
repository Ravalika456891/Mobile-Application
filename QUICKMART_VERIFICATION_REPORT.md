# QuickMart — Final Technical Verification Report (Steps 1–14)

**Generated**: `2026-12-21`  
**Audit Type**: Live verification against actual source code, installed packages, local PostgreSQL 16.8 + NestJS API, Gmail STARTTLS SMTP, Vercel deployment, and external HTTPS probes.  
**Cloud Deployment Confirmation**: **No Microsoft Azure resources are currently deployed** — only deployment configurations, Dockerfiles, and plans have been prepared. The Customer Web App is live on **Vercel** (`https://quickmart-neon.vercel.app`).  
**On-Hold Integrations**: **Razorpay** (`RAZORPAY_MODE=test`, `ALLOW_LIVE_RAZORPAY=false`, payment/refund emails disabled) and **Firebase** remain **On Hold**.  
**Security Guarantee**: Zero passwords, JWT secrets, SMTP App Passwords, database credentials, API keys, or Android signing keys appear in this report.

---

## Consolidated Status Summary (Steps 1–14)

| # | Module | Classification | Est. Cloud Cost / Mo |
| --- | --- | --- | --- |
| **1** | Git and GitHub connectivity | **Completed** | \$0 |
| **2** | NestJS backend | **Completed** *(local; cloud hosting is Step 10)* | \$0 (local) |
| **3** | PostgreSQL and Prisma ORM | **Completed** *(local; cloud DB is Step 11)* | \$0 (local) |
| **4** | Authentication and JWT | **Completed** | \$0 |
| **5** | Authorization and RBAC | **Completed** | \$0 |
| **6** | REST API testing | **Partially Working** *(`31/32` PASS; `TC-PAY-01` On Hold)* | \$0 |
| **7** | SMTP and automated email events | **Completed** *(live STARTTLS verified; `autoSendEnabled=false`)* | \$0 (Gmail App Password) |
| **8** | Push and in-app notifications | **Partially Working** *(in-app `10/10` PASS; remote push On Hold)* | \$0 |
| **9** | Website and business policies | **Partially Working** *(in-app `5/5`; 7 external `.html` paths `404`)* | \$0 |
| **10** | Azure App Service deployment | **Pending** *(prepared only — NOT deployed)* | ~\$13/mo (`B1 Basic`) |
| **11** | Production PostgreSQL database | **Pending** *(prepared only — local DB only)* | ~\$12–\$15/mo (`B1ms`) |
| **12** | Azure Blob Storage | **Pending** *(planned only — NOT provisioned)* | ~\$1–\$3/mo (`Standard LRS`) |
| **13** | Backup and disaster recovery | **Partially Working** *(Git/Vercel protected; cloud PITR pending)* | \$0 incremental inside B1ms + `< \$1/mo` Cool blob |
| **14** | Azure networking and security | **Pending** *(local Helmet/CORS/loopback verified; Azure N/A yet)* | \$0 extra Day-1 (optional WAF/Private Endpoints extra) |

### Totals Across 14 Modules
- **Completed**: `6` (Steps 1, 2, 3, 4, 5, 7)
- **Partially Working**: `4` (Steps 6, 8, 9, 13)
- **Pending**: `4` (Steps 10, 11, 12, 14 — Azure resources **not** deployed)
- **Failed**: `0`
- **Blocked**: `0`
- **On Hold (Cross-Cutting)**: **Razorpay** (live payments/refunds & payment emails) and **Firebase** (client SDK/FCM changes)

---

## Module-by-Module Details

### 1. Git and GitHub Connectivity — **Completed**
- **Actual Tests & Evidence**: Windows User `PATH` updated; `git 2.56.1.windows.1`; `main...origin/main` connected to `https://github.com/Ravalika456891/Mobile-Application.git` (latest pushed commit `f32d930`; `2` local uncommitted doc/test files: `QUICKMART_VERIFICATION_REPORT.md` and `backend-api/scripts/test_auto_email_events.js`). `.gitignore` excludes `.env`, keystores, APKs, ZIPs, CSV exports, and local DBs.
- **Unresolved / Remaining**: Switch GitHub default branch from `origin/project-init` to `main` and enable branch protection.
- **Est. Cost**: \$0.

### 2. NestJS Backend — **Completed**
- **Actual Tests & Evidence**: Node `v24.18.0`, NestJS `^10.4.15`, TypeScript `^5.8.2`, Helmet `^8.1.0`. Live daemon bound to `0.0.0.0:4000/api/v1`; `GET /api/v1/health/ready` → `200 OK` (`"database":"connected"`). `16` domain modules + `HealthController`. Multi-stage Linux `Dockerfile` ready.
- **Errors / Missing**: `QuickMart/.env` uses `http://localhost:4000/api/v1` (`BUG-011` — physical Android/iOS devices require LAN IP or HTTPS URL).
- **Remaining**: Deploy to Azure App Service (Step 10) and update mobile/admin API URLs.
- **Est. Cost**: \$0 locally.

### 3. PostgreSQL and Prisma ORM — **Completed**
- **Actual Tests & Evidence**: PostgreSQL `16.8` listening on loopback `127.0.0.1:5432`, Prisma `^6.6.0` (runtime `6.19.3`). `npx prisma validate` PASS, `npx prisma migrate status` up to date (`20261201072024_init`). `70` tables (`69` models + `_prisma_migrations`), `69` FKs, `104` unique indexes, `146` total indexes. `verify_db_and_prisma.js` PASS (`0` negative stock, `0` orphans, integer paise precision, `product` query `2.0ms` warm).
- **Missing / Unresolved**: Dedicated `ProductReview` & `PriceHistory` models not yet in PostgreSQL; catalog count split (`BUG-010`).
- **Remaining**: Provision hosted PostgreSQL 16 (Step 11).
- **Est. Cost**: \$0 locally.

### 4. Authentication and JWT — **Completed**
- **Actual Tests & Evidence**: `verify_auth_jwt_sessions.js` **`10/10 PASS`** (validation `400`, bcrypt hashing, duplicate `409`, invalid login `401`, `/auth/me`, tampered JWT `401`, refresh rotation + replay rejection `401`, single-use reset token, logout revocation `401`, cross-portal block `403`). `verify_separate_logins.js` **`5/5 PASS`**, `verify_guest_checkout_auth.js` **`6/6 PASS`**. Single-flight refresh lock in `apiClient.ts`; `expo-secure-store` on native.
- **Unresolved**: `failedAttempts` & `passwordResetTokens` maps live in memory (`BUG-013B`); web tokens are in-memory (clear on F5 refresh).
- **Remaining**: Persist lockouts/reset tokens in DB/Redis before multi-instance scaling; optionally adopt HttpOnly refresh cookies for web.
- **Est. Cost**: \$0.

### 5. Authorization and RBAC — **Completed**
- **Actual Tests & Evidence**: `JwtAuthGuard` + `RolesGuard` (portal-bound + live DB role lookup) across `17` controllers (`123` routes). `9` seeded roles, `14` permissions, `435+` audit logs. `verify_admin_staff_rbac.js` **`6/6 PASS`**, `verify_phase9a_security.js` **`13/13 PASS`**, `verify_separate_logins.js` **`5/5 PASS`**.
- **Unresolved**: `finance_manager`, `marketing_manager`, `business_analyst`, `technical_admin` roles not yet seeded; `RolePermission` join rows populated only for `delivery_manager`.
- **Remaining**: Optional seed of additional roles/permission mappings when approved.
- **Est. Cost**: \$0.

### 6. REST API Testing — **Partially Working**
- **Actual Tests & Evidence**: `verify_complete_api_suite.js` **`31/32 PASS`** (`TC-PAY-01` returned `good=400` **expectedly** — Razorpay On Hold with real `rzp_test_*` keys rejecting synthetic `pay_test_*` IDs). Also PASS: `verify_backend_api.js` **`10/10`**, `phase8d` **`12/12`**, `phase8e` **`15/15`**, `search_cart_category_fix` **PASS**, `phase11a` **`8/8`**, `phase11c` **`6/6`**.
- **Unresolved**: Cold `GET /api/v1/admin/dashboard-data` load is `2163ms` (`79ms` warm); `TC-PAY-01` On Hold.
- **Remaining**: Optimize cold dashboard query; re-test `TC-PAY-01` when Razorpay is unheld.
- **Est. Cost**: \$0.

### 7. SMTP and Automated Email Events — **Completed**
- **Actual Tests & Evidence**: `nodemailer` `^10.6.10` + `@types/nodemailer` installed and configured with STARTTLS (`smtp.gmail.com:587`, `tlsRejectUnauthorized: true`). Live handshake **PASS**; test email received in Gmail inbox (`250 OK`, `<b2997af0-8e2b-63ac-0b7c-5cdbc4bd9e32@gmail.com>`). Backend restarted (`configured: true`, `transportInstalled: true`, `autoSendEnabled: false`). All **7** live automatic event emails (`order_confirmation`, `order_dispatched`, `order_delivered`, `order_cancelled`, `password_reset`, `admin_alert`, `low_stock_alert`) sent via `scripts/test_auto_email_events.js` strictly to `illuriravalika28@gmail.com`, **duplicate-suppressed**, and invalid recipient safely caught (`EENVELOPE`). `verify_notifications_and_email.js` **`10/10 PASS`**.
- **Missing / Safety Setting**: `SMTP_AUTO_SEND_ENABLED=false` kept disabled in `.env` until approved for automatic customer sends; payment/refund emails kept On Hold for Razorpay.
- **Remaining**: Flip `SMTP_AUTO_SEND_ENABLED=true` in approved test/prod environment when ready; replicate `SMTP_*` keys in Azure App Service (Step 10).
- **Est. Cost**: \$0 (Gmail App Password).

### 8. Push and In-App Notifications — **Partially Working**
- **Actual Tests & Evidence**: Homepage bell icon (`Header.tsx`) + `NotificationCenterModal.tsx` + backend `GET /notifications`, `PATCH /:id/read`, `POST /read-all`, `PUT /preferences`, `GET /admin/notifications/delivery-logs` all **`10/10 PASS`**, including cross-customer isolation (`404`) and customer block on admin logs (`403`).
- **Missing / On Hold**: Remote push (`@react-native-firebase/messaging` On Hold; no backend push sender installed) and Web Push (no Service Worker/VAPID).
- **Remaining**: Decide remote push provider (Expo Push vs. activating FCM/APNs) when ready.
- **Est. Cost**: \$0 for in-app.

### 9. Website and Business Policies — **Partially Working**
- **Actual Tests & Evidence**: All **8** policy drafts wired into Account, Register, Help & Support, Checkout, and Web Footer (`verify_policies.js` **`5/5 PASS`**); Payment Policy draft held separately. Existing external site `https://quickmart-privacy.biggerdeer1.chatgpt.site` and `/privacy-policy.html` return **`200 OK`**. Vercel web app live at `https://quickmart-neon.vercel.app`.
- **Errors / Missing**: 7 of 8 `.html` policy paths on the external ChatGPT site return **`404`**; Vercel has `vercel_authentication` Deployment Protection enabled; policy drafts contain `[To be confirmed ...]` placeholders.
- **Remaining**: Confirm legal entity name, registered address, support email/phone, Grievance Officer, delivery zones/fees, return windows, and refund timelines; disable Vercel Deployment Protection when ready for public visitors.
- **Est. Cost**: \$0.

### 10. Azure App Service Deployment — **Pending**
- **Deployment Status**: **Configuration prepared only — NOT deployed.** `az` CLI is not installed locally.
- **Evidence**: `backend-api/Dockerfile` (Node 22 Alpine, non-root, `HEALTHCHECK`), `env-safety.util.ts`, and `PORT`/`HOST=0.0.0.0` binding ready.
- **Missing**: Azure subscription, resource group `rg-quickmart-prod`, App Service `app-quickmart-api-ind`, and live HTTPS URL.
- **Remaining**: Provision Linux `B1 Basic` App Service in `Central India`, set production env vars, deploy container/code, probe `GET /api/v1/health/ready`.
- **Est. Cost**: ~**\$13/month** (`B1 Basic`; `F1 Free` lacks custom SSL & Always On).

### 11. Production PostgreSQL Database — **Pending**
- **Deployment Status**: **Configuration prepared only — NOT deployed.** Only local PostgreSQL `16.8` (`127.0.0.1:5432`) exists.
- **Missing**: Hosted PostgreSQL 16 instance, TLS `DATABASE_URL`, firewall allowlist for App Service outbound IPs.
- **Remaining**: Provision Azure Database for PostgreSQL Flexible Server (`B1ms`, `32 GiB`, 7-day PITR), run staging restore test, then `npx prisma migrate deploy`.
- **Est. Cost**: ~**\$12–\$15/month**.

### 12. Azure Blob Storage — **Pending**
- **Deployment Status**: **Planned only — NOT provisioned.** Zero storage SDKs or upload routes exist yet.
- **Remaining**: Provision `stquickmartprodind` (`Standard LRS`, 4 containers: public-read `product-media`, private `invoices-receipts`, `support-attachments`, `db-backups`), enable 7-day soft delete & versioning, approve `@azure/storage-blob`.
- **Est. Cost**: ~**\$1–\$3/month**.

### 13. Backup and Disaster Recovery — **Partially Working**
- **Actual Tests & Evidence**: Source code & migrations protected on GitHub (`f32d930`); frontend builds protected on Vercel; `.gitignore` protects secrets/keystores; 8 DR runbooks documented in `DISASTER_RECOVERY.md`.
- **Missing**: Automated cloud PostgreSQL PITR backups, cloud restore test drill, and offline/Key Vault backup of Android signing keystore.
- **Remaining**: Enable PITR inside Step 11, configure Cool `db-backups` container inside Step 12, and execute an isolated staging restore drill.
- **Est. Cost**: \$0 incremental inside `B1ms` quota + `< \$1/mo` Cool blob tier.

### 14. Azure Networking and Security — **Pending**
- **Deployment Status**: **Local controls verified; Azure networking NOT provisioned.**
- **Actual Tests & Evidence**: Local PostgreSQL bound strictly to loopback `127.0.0.1:5432`; Helmet headers active (`nosniff`, `SAMEORIGIN`, `HSTS`, `no-referrer`, `CSP`); unauth admin route returns `401`; dev CORS allows `5173`/`8081` and blocks `evil.example` (note: `https://quickmart-neon.vercel.app` must be added to prod `CORS_ORIGIN` on Azure).
- **Missing**: Azure HTTPS-only/TLS 1.2+ config, PostgreSQL outbound IP firewall, real backend URL in `admin-dashboard/vercel.json` CSP and mobile `EXPO_PUBLIC_API_BASE_URL`.
- **Est. Cost**: \$0 extra Day-1 (optional Private Endpoints ~\$7/mo each; Front Door/WAF ~\$35+/mo).

---

## Total Estimated Starter Azure Cost
**~\$26–\$31 / month** (`Central India`: App Service `B1` ~\$13 + PostgreSQL `B1ms` ~\$12–\$15 + Blob Storage `LRS` ~\$1–\$3).

## Next Highest-Priority Incomplete Task
**Provision Azure Production PostgreSQL (`B1ms`) + Azure App Service (`B1`) [Steps 10–11]**.  
Without a hosted PostgreSQL database and public HTTPS backend URL, the Vercel web app and physical Android/iOS builds cannot connect to the live NestJS API (`BUG-011`).
