# Rupa by ENCIF — Multi-Platform Social Studio

Rupa is ENCIF's multi-platform social media workspace for creating one campaign brief, adapting it into channel-native drafts across **11 networks** (LinkedIn, Instagram, Facebook, TikTok, YouTube, X, Threads, Pinterest, Bluesky, Snapchat, and optional Google Business Profile), enforcing **ENCIF Final Approval**, and managing both **auto-publishing** and **manual handoffs** from a single calendar.

## Core Architecture
- **Extensible Platform Adapter Registry (`src/adapters/`)**: Add new social networks without rebuilding the composer, calendar, approval flow, or publishing queue.
- **Create Once, Adapt by Channel (`src/components/MultiChannelComposer.tsx`)**: One brief + Approved Content Bank or uploaded media adapts into distinct LinkedIn, Instagram, Facebook, TikTok, YouTube, and catalog channel versions with per-channel validation and automatic production flags (missing video, 9:16 crop, licensed audio).
- **Unified Calendar & Independent Queue (`src/components/CalendarAndQueue.tsx`, `src/engine/publishingQueue.ts`)**: Multi-account support per platform, campaign-wide or individual ENCIF approval, fault-isolated per-account execution, and idempotency keys preventing duplicate posts on retry.
- **Original Rupa Requirements (`src/components/ContentBankAndTiers.tsx`)**: Client workspaces, Approved Content Bank, **£400 Core** and **£550 Multi-Channel Studio** service configurations, and mandatory ENCIF final sign-off before publishing.
- **Cross-Platform Reporting & Unified Inbox (`src/components/AnalyticsAndInbox.tsx`)**: Reach, engagement, clicks, and tracked enquiries with explicit metric source labels, plus API-scoped comment and inbox management.

## Local Development
```bash
npm install
npm run dev
```

## Production Build
```bash
npm run build
```

## Coolify Deployment (Web App + Background Worker + PostgreSQL)
1. Create a new **Docker Compose** resource in Coolify pointing to this repository and set the Compose file path to `docker-compose.coolify.yml`.
2. Configure the environment variables listed in `.env.example` inside Coolify's Environment tab.
3. Attach your domain to the `web` service (port `8080`, healthcheck `/healthz`).
4. The `postgres` service automatically initializes the Prisma migration schema (`prisma/migrations/20261214233000_init_rupa_multiplatform/migration.sql`), and `worker` runs the independent background publishing queue (`Dockerfile.worker`, healthcheck `:8090/healthz`).
