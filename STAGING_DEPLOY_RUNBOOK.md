# QuickMart — Staging Provisioning & Verification Runbook

> **Policy**: Keep `ALLOW_LIVE_RAZORPAY="false"` and `rzp_test_*` keys on Staging at all times. Do not provision paid services or custom domains without owner sign-off.

---

## 1. Backend API + PostgreSQL Staging Provisioning (Render)
1. Push repository to your private Git host (`git` CLI must be installed locally).
2. In Render Dashboard, select **New + -> Blueprint** and connect [render.yaml](render.yaml).
3. In the Render environment secret store for `quickmart-backend-api`, set:
   - `APP_ENV=staging`
   - `NODE_ENV=production`
   - `CORS_ORIGIN=https://admin-staging.<your-domain>`
   - `JWT_ACCESS_SECRET=<64-char-random-hex>`
   - `JWT_REFRESH_SECRET=<64-char-random-hex>` *(distinct from access secret)*
   - `RAZORPAY_KEY_ID=rzp_test_<your-staging-test-key>`
   - `RAZORPAY_KEY_SECRET=<your-staging-razorpay-test-secret>`
   - `RAZORPAY_WEBHOOK_SECRET=<your-staging-razorpay-webhook-secret>`
   - `ALLOW_LIVE_RAZORPAY=false`
4. Open a one-off Render Shell on `quickmart-backend-api` and initialize schema, catalog, and Super Admin:
   ```bash
   npx prisma migrate deploy
   npm run prisma:seed
   export SUPER_ADMIN_NAME="QuickMart Owner"
   export SUPER_ADMIN_EMAIL="admin@quickmart.example"
   export SUPER_ADMIN_PHONE="+919876543210"
   export SUPER_ADMIN_PASSWORD="<strong-unique-password>"
   node scripts/bootstrap_super_admin.js
   ```
5. Run the smoke test from your local workstation:
   ```bash
   node backend-api/scripts/verify_staging_health.js https://<your-render-service>.onrender.com
   ```

---

## 2. Separate Admin Portal Staging Deployment (Cloudflare Pages)
1. Build the Admin SPA with your staging API URL:
   ```powershell
   cd QuickMart/admin-dashboard
   $env:VITE_API_BASE_URL="https://<your-render-service>.onrender.com/api/v1"
   npm run typecheck
   npm run build
   ```
2. Deploy `admin-dashboard/dist` to Cloudflare Pages (`wrangler pages deploy dist --project-name quickmart-admin-staging` or Git integration; `_headers` enforces CSP, HSTS, and `X-Frame-Options: DENY`).
3. Verify Super Admin sign-in on the staging Admin Portal URL and confirm non-admin customer credentials cannot access `/admin/*` endpoints (`403`).

---

## 3. Native Android Staging APK (EAS `preview` Profile)
1. Update `EXPO_PUBLIC_API_BASE_URL` in [eas.json](eas.json) (`build.preview.env`) to your staging API origin (`https://<your-render-service>.onrender.com`).
2. Run `eas build --profile preview --platform android` and install the resulting `.apk` on a physical test device.
3. Verify guest cart isolation, mandatory login before checkout, UPI/Card Test Mode Checkout + webhook verification, and self-service `Delete Account` in **Account**.
