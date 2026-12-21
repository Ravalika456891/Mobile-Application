# QuickMart — Backup and Disaster Recovery Plan

> **Status**: Preparation Complete — Azure cloud resources (App Service, PostgreSQL Flexible Server, Blob Storage) are **not yet provisioned** and await owner approval. **Razorpay** and **Firebase** remain on hold.

---

## 1. Existing Backup Audit & Current Protection Status

| Asset | Current Location | Existing Protection | Gap / Action Needed |
| --- | --- | --- | --- |
| **Source Code & Migrations** | GitHub (`main` at `b8ddd5a`, `https://github.com/Ravalika456891/Mobile-Application.git`) | **Protected** — full version history, `package-lock.json`, `prisma/migrations/` | Add release tags (`v1.0.0`, etc.) and branch protection on `main` |
| **Customer Web Frontend** | Vercel (`https://quickmart-neon.vercel.app`) | **Protected** — immutable per-deployment builds (`vercel rollback` / promote) | Disable `vercel_authentication` before public launch |
| **PostgreSQL 16 Database** | Local daemon (`127.0.0.1:5432`, `quickmart_prod`) | Schema & `BackupRecord` model + `GET /api/v1/admin/backups/policy` exist | **No automated cloud backup yet** — requires Azure PostgreSQL Flexible Server PITR once provisioned |
| **Media & Documents** | `QuickMart/assets/` (35 bundled static files in Git) | **Protected** in Git | Azure Blob Storage (`soft delete` + `versioning`) pending provisioning |
| **Secrets & Keystores** | Local `.env`, `backend-api/.env`, Android signing keystore | **Excluded from Git** via `.gitignore` | Store encrypted copies in password manager / **Azure Key Vault** |

---

## 2. Backup Architecture & Target Objectives (RPO / RTO)

| Layer | Mechanism (Provider-Native, No Paid Vaults) | Schedule | Retention | RPO | RTO |
| --- | --- | --- | --- | --- | --- |
| **Source Code** | GitHub Git history + release tags | Every push / PR | Indefinite | `0` (committed) | `< 15 min` |
| **Web Frontend** | Vercel deployment snapshots | Every deploy | Vercel plan retention | `0` | `< 5 min` |
| **PostgreSQL 16** | Azure PostgreSQL Flexible Server **automated PITR** + pre-migration `pg_dump -Fc` | Continuous WAL + daily snapshot | `7–14 days` (local pre-migration: `30 days`) | `5–15 min` (PITR) | `15–45 min` |
| **Blob Storage** *(planned)* | Blob soft delete (`7 days`), Container soft delete (`7 days`), versioning | Automatic on overwrite/delete | `7–30 days` (Cool lifecycle for `db-backups`) | `< 1 min` | `< 15 min` |

---

## 3. PostgreSQL Manual Pre-Migration Backup & Restore

Run **before** any approved schema migration:

```powershell
# 1. Create custom-format compressed snapshot (store outside Git!)
pg_dump -Fc -h <HOST> -p 5432 -U <USER> -d quickmart_prod -f quickmart_pre_migrate_YYYYMMDD.dump

# 2. Verify archive readability (non-destructive)
pg_restore --list quickmart_pre_migrate_YYYYMMDD.dump | Select-Object -First 20

# 3. Restore ONLY into an isolated staging/test database (NEVER overwrite prod without approval)
pg_restore --no-owner --no-acl -d "<STAGING_DATABASE_URL>" quickmart_pre_migrate_YYYYMMDD.dump
```

---

## 4. Disaster Recovery Runbooks (8 Scenarios)

1. **Accidental Product Deletion**: Restore deleted product/variant rows selectively from the latest PITR snapshot restored to an **isolated staging DB** — do not overwrite live orders.
2. **Database Corruption**: Put backend in maintenance mode → restore latest healthy PITR point to a new server instance → verify row counts & `/api/v1/health/ready` → cut over `DATABASE_URL`.
3. **Failed Database Migration**: Halt deploy → inspect `_prisma_migrations` → restore pre-migration `pg_dump` snapshot to staging to confirm state → roll back app container to previous tag.
4. **Incorrect Application Deployment**:
   - **Vercel**: Promote previous known-good deployment in Vercel Dashboard.
   - **Backend (Azure)**: Swap/re-deploy previous pinned Docker image/Git tag and probe `GET /api/v1/health/ready`.
5. **Accidental Image Deletion (Blob Storage, once active)**: Recover soft-deleted blob or promote previous blob version inside the Azure Storage container.
6. **Backend Server Failure**: Restart App Service instance / inspect `stderr` logs; verify PostgreSQL reachability; check `GET /api/v1/health/live` & `/ready`.
7. **Lost Development Computer**: Clone `https://github.com/Ravalika456891/Mobile-Application.git` → run `npm ci` in root, `backend-api/`, `admin-dashboard/` → restore `.env` values from Azure Key Vault / password manager (never from Git).
8. **Compromised Credentials**: Immediately rotate `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` (invalidates all active sessions), `DATABASE_URL` password, `SMTP_PASS` (Gmail App Password), and review `AuditLog` for unauthorized activity.

---

## 5. Secure Credential Recovery Inventory (No Values Stored Here)
Keep encrypted offline / in **Azure Key Vault**:
- `DATABASE_URL` (production PostgreSQL TLS string)
- `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (64+ char random strings)
- `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` / `ADMIN_EMAIL`
- Android release signing keystore (`*.jks` / `*.keystore`) + key passwords (losing this blocks Play Store updates!)
- Razorpay keys *(kept on hold until merchant onboarding)*

---

## 6. Estimated Incremental Backup Costs (No Paid Vaults / No Cross-Region Replication)
- **GitHub & Vercel**: `\$0` incremental (existing accounts).
- **Azure PostgreSQL PITR (7-day backup included up to provisioned storage)**: `\$0` incremental within base `32 GiB` quota.
- **Azure Blob Storage `db-backups` (Cool tier)**: `< \$1/month` for compressed dumps.
- **Paid Azure Backup Vault / Geo-Redundant Replication**: **Disabled** (requires explicit owner approval).

---

## 7. Restore Validation Checklist & Roles
- **Responsible Roles**: `super_admin` (final production cutover approval), `technical_admin` / backend owner (backup & restore execution), `store_manager` (post-restore catalog/order sanity check).
- **Validation Checklist**:
  - [ ] `GET /api/v1/health/ready` returns `200` with `database: "connected"`
  - [ ] Core row counts match pre-backup snapshot (`users`, `categories`, `products`, `inventory`, `orders`)
  - [ ] `npx prisma migrate status` reports schema up to date
  - [ ] Zero negative inventory (`stockAvailable >= 0`) & zero orphan order/cart items
  - [ ] Customer login, product search, cart, and admin RBAC (`403` cross-portal) verified
  - [ ] Escalation logged in `AuditLog` / `SystemEvent`
