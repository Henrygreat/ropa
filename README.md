# Rupa by ENCIF — Multi-Platform Social Studio (Production Architecture)

Rupa is ENCIF's multi-platform social media workspace with PostgreSQL persistence, invite-only role-based access control, content versioned approvals, honest 11-channel provider states, real OAuth 2.0 flows (LinkedIn, Instagram, Facebook, TikTok), and a durable PostgreSQL background publishing worker.

## Security & Access Control
- **Invite-only authentication**: No open self-registration. Sessions use HttpOnly cookies backed by SHA-256 hashed tokens in PostgreSQL and double-submit `X-CSRF-Token` validation on mutations.
- **Three server-enforced roles** (`Settings → Team & Access`):
  - **ENCIF Admin**: Full workspace, member, invitation, integration, approval, and publishing control.
  - **Account Manager**: Manage content, media, manual destinations, and schedules in assigned workspaces. Final approval and publishing are allowed only when explicitly granted per workspace by an ENCIF admin.
  - **Client Reviewer**: View assigned workspaces, upload brand material, review drafts, comment, and request changes. Final approval, queueing/publishing, integration management, and team management are blocked with HTTP `403`.
- **Token encryption**: Provider OAuth access/refresh tokens are encrypted server-side with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) and never returned to the browser or logged.

## Deployment & First-Time Admin Bootstrap

Access to Rupa is invite-only; there is no public self-registration.

### 1. Apply Migrations & Bootstrap the First ENCIF Admin
After deploying the Coolify stack and running Prisma migrations against PostgreSQL, bootstrap the initial ENCIF admin from the `web` container (or any environment with `DATABASE_URL` configured):
```bash
npx prisma migrate deploy

BOOTSTRAP_ADMIN_EMAIL="admin@encif.co.uk" \
BOOTSTRAP_ADMIN_PASSWORD="StrongPassword123!" \
BOOTSTRAP_ADMIN_NAME="ENCIF Admin" \
npm run bootstrap:admin
```
Then sign in at `APP_URL` (e.g., `https://rupa.encif.com`), create client workspaces, and issue one-time expiring invitations from **Settings → Team & Access**.

### 2. Public Legal Pages (No Sign-In Required)
- `GET /terms` — Public Terms of Service page
- `GET /privacy` — Public Privacy Policy page
Both routes are accessible while signed out and linked beneath the sign-in form.

## Migrations, Backup & Rollback Runbook (Coolify / PostgreSQL)

### 1. Pre-Deploy Backup
Before running any production migration, take a logical backup from the `postgres` container:
```bash
pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --format=custom --file="/tmp/rupa_backup_$(date +%Y%m%d_%H%M%S).dump"
```
Also back up the persistent uploaded media volume (`rupa_uploads` at `/var/lib/rupa/uploads`).

### 2. Apply Prisma Migrations
Run from the `web` container (or Coolify pre-deployment command):
```bash
npx prisma migrate deploy
```

### 3. Verify Health, Worker & Auto-Publish Readiness
- Web/API liveness (JSON): `GET /healthz` → `200 {"status":"ok","service":"rupa-web-api",...}`
- Web/API + DB + Worker readiness (JSON): `GET /api/readyz` → confirm `"database":"connected"` **and** `"worker":{"healthy":true,...}`
- Worker polling health (JSON, internal port `8090`, Compose mode): `GET http://worker:8090/healthz`
- **Important for Instagram & Facebook image Auto-Publish**:
  - `APP_URL` MUST be set to your public HTTPS origin (e.g. `https://rupa.encif.com`) on **both** `web` and `worker` so Rupa can mint short-lived HMAC-signed HTTPS media URLs (`/api/media/signed/:assetId`) that Meta Graph API fetches (PNG/WebP uploads are converted to baseline sRGB JPEG on the fly for Instagram).
  - `web` and `worker` MUST share the same `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY`, and `UPLOAD_DIR` volume (`/var/lib/rupa/uploads`).
  - In `docker-compose.yml`, `web` runs with `ENABLE_EMBEDDED_WORKER=false` and the dedicated `worker` service processes due jobs. In a single-container `Dockerfile` deployment, `ENABLE_EMBEDDED_WORKER=true` runs the same `FOR UPDATE SKIP LOCKED` worker loop inside `web`.

### 4. Rollback Procedure
If a deployment must be rolled back:
1. Scale `worker` to `0` so no jobs claim during rollback.
2. Redeploy the previous Git commit / container image in Coolify.
3. If schema changes must be reverted, restore the pre-deploy `pg_dump` archive:
   ```bash
   pg_restore --clean --if-exists -U "$POSTGRES_USER" -d "$POSTGRES_DB" /tmp/rupa_backup_<timestamp>.dump
   ```
4. Bring `web` and `worker` back up and verify `GET /api/readyz` and worker `:8090/healthz`.

## Rupa Content Studio (Planner, Writer & Graphics Studio)
- **Plan a Month**: Plan 2 or 3 posts/day across connected workspace accounts with channel overrides, per-day overrides, live post-count preview, workspace time zone scheduling, industry-specific content pillars, confirmed events, and week batch approval.
- **Professional Content Writer**: Generates traceable, brand-voiced hooks, captions, CTAs, and hashtags using `spellingLocale` (`en-GB` / `en-US`), approved facts, and strict format guardrails (single-image flyers never receive carousel/"swipe through" copy). Supports per-element regeneration (`hook`, `caption`, `cta`, `hashtags`) without overwriting approved copy.
- **Graphics Studio**: Layered HTML5 Canvas designer separating background, supplied photo (preserving people's identity/appearance with focal crop/zoom), workspace logo, typography, and accent shapes. Supports 5 curated layouts, channel-matched PNG/JPEG export sizes, and WCAG contrast / overflow / safe-area / missing-logo preflight checks.
- **Optional Text & Image Generation Env Vars**: By default Rupa runs with its zero-cost Local Brand Writer and Layered Canvas Renderer. To enable external AI copy or background artwork generation, configure `OPENAI_API_KEY` (`OPENAI_MODEL`) or `GEMINI_API_KEY` (`GEMINI_MODEL`), and optionally `IMAGE_GEN_PROVIDER`, `IMAGE_GEN_API_KEY`, `IMAGE_GEN_MODEL` (see `.env.example`).

## Verification & Local Build
```bash
npm install
npm run build
npm run test:e2e
```
