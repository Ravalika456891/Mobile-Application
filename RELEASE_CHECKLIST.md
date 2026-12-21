# QuickMart — Standalone Production Build & Release Checklist (Phase 10B)

> **Important**: Standalone release builds MUST NEVER expose `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, or database credentials in client bundles. Do NOT initiate paid cloud deployments or live Razorpay transactions without explicit owner approval.

---

## 1. Pre-Release Environment & Security Verification

| Check | Customer App (`QuickMart`) | Backend API (`backend-api`) | Admin Portal (`admin-dashboard`) |
| :--- | :--- | :--- | :--- |
| **Backend Endpoint Source** | `EXPO_PUBLIC_API_BASE_URL` (`eas.json`) | Host `0.0.0.0:$PORT` + `env-safety.util.ts` | `VITE_API_BASE_URL` (`resolveAdminApiBaseUrl()`) |
| **Live Payment Guard** | Client rejects `rzp_live_*` in Test Mode | Blocks `rzp_live_*` / `ALLOW_LIVE_RAZORPAY=true` outside production | Displays active Razorpay Test Mode status |
| **Secrets in Client Code** | **None** | N/A (injected via host secret store) | **None** |
| **Security Headers** | N/A | Helmet + CORS allowlist + `/health/ready` | `public/_headers` (CSP, HSTS, `DENY`, `nosniff`) |
| **Store Privacy Compliance** | Account deletion UI + auth gates | `DELETE /api/v1/customers/me` anonymization | Admin RBAC (`JwtAuthGuard` + `RolesGuard`) |

---

## 2. Staging Deployment & Verification Steps (Requires Provider Approval)

1. Provision managed PostgreSQL + Render Docker service from [render.yaml](render.yaml) in Staging with `ALLOW_LIVE_RAZORPAY="false"`.
2. Run migrations and idempotent catalog seeding:
   ```bash
   npx prisma migrate deploy
   npm run prisma:seed
   node scripts/bootstrap_super_admin.js
   ```
3. Deploy `admin-dashboard/` (`npm run build`) to Cloudflare Pages with `VITE_API_BASE_URL=https://api-staging.quickmart.example/api/v1`.
4. Verify `GET https://api-staging.quickmart.example/api/v1/health/ready` returns `200 OK` (`database: "connected"`).
5. Build native staging APK via `eas.json` `preview` profile (`eas build --profile preview --platform android`) and verify Razorpay Test Mode UPI/card checkout + webhook delivery end-to-end on physical hardware.

---

## 3. Production Cutover Checklist (Requires Explicit Owner Sign-Off)

- [ ] Trigger `.github/workflows/release-pipeline.yml` via `workflow_dispatch` with manual `production` approval.
- [ ] Confirm encrypted pre-deployment PostgreSQL snapshot and tested restore drill.
- [ ] Provision production Super Admin via `scripts/bootstrap_super_admin.js` and clear bootstrap env vars immediately.
- [ ] Confirm `GET https://api.quickmart.example/api/v1/health/ready` returns `200 OK` and rollback procedure is ready.
- [ ] Complete Razorpay KYC & production webhook registration before switching `ALLOW_LIVE_RAZORPAY` with explicit owner approval.
