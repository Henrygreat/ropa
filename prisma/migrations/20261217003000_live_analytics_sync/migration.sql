-- Live Analytics Sync: nullable confirmed-vs-unavailable metrics, unique per-variant upsert,
-- workspace sync state, permission/reconnect tracking, and separate TrackedEnquiry records.

ALTER TABLE "ClientWorkspace"
  ADD COLUMN "analyticsSyncStatus" TEXT NOT NULL DEFAULT 'AWAITING_FIRST_SYNC',
  ADD COLUMN "lastAnalyticsSyncAt" TIMESTAMP(3),
  ADD COLUMN "lastAnalyticsAttemptAt" TIMESTAMP(3),
  ADD COLUMN "lastAnalyticsSyncError" TEXT;

-- Deduplicate any legacy multiple snapshots per variant before adding UNIQUE constraint
DELETE FROM "PostMetricSnapshot" a
USING "PostMetricSnapshot" b
WHERE a."variantId" = b."variantId"
  AND (
    a."syncedAt" < b."syncedAt"
    OR (a."syncedAt" = b."syncedAt" AND a."id" < b."id")
  );

ALTER TABLE "PostMetricSnapshot"
  ALTER COLUMN "reach" DROP NOT NULL,
  ALTER COLUMN "reach" DROP DEFAULT,
  ALTER COLUMN "engagement" DROP NOT NULL,
  ALTER COLUMN "engagement" DROP DEFAULT,
  ALTER COLUMN "clicks" DROP NOT NULL,
  ALTER COLUMN "clicks" DROP DEFAULT,
  ALTER COLUMN "trackedEnquiries" DROP NOT NULL,
  ALTER COLUMN "trackedEnquiries" DROP DEFAULT,
  ALTER COLUMN "enquirySource" DROP NOT NULL,
  ALTER COLUMN "syncedAt" DROP NOT NULL,
  ALTER COLUMN "syncedAt" DROP DEFAULT,
  ADD COLUMN "externalPostId" TEXT,
  ADD COLUMN "postType" TEXT,
  ADD COLUMN "views" INTEGER,
  ADD COLUMN "likes" INTEGER,
  ADD COLUMN "commentsCount" INTEGER,
  ADD COLUMN "shares" INTEGER,
  ADD COLUMN "saves" INTEGER,
  ADD COLUMN "availableMetrics" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "syncStatus" TEXT NOT NULL DEFAULT 'AWAITING_FIRST_SYNC',
  ADD COLUMN "lastAttemptedAt" TIMESTAMP(3),
  ADD COLUMN "lastErrorCode" TEXT,
  ADD COLUMN "lastErrorMessage" TEXT,
  ADD COLUMN "missingPermissions" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "needsReconnect" BOOLEAN NOT NULL DEFAULT false;

CREATE UNIQUE INDEX "PostMetricSnapshot_variantId_key" ON "PostMetricSnapshot"("variantId");

CREATE TABLE "TrackedEnquiry" (
  "id" TEXT NOT NULL,
  "workspaceId" TEXT NOT NULL,
  "variantId" TEXT,
  "campaignId" TEXT,
  "source" TEXT NOT NULL,
  "contactName" TEXT,
  "summary" TEXT NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TrackedEnquiry_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "TrackedEnquiry_workspaceId_occurredAt_idx" ON "TrackedEnquiry"("workspaceId", "occurredAt");
CREATE INDEX "TrackedEnquiry_variantId_idx" ON "TrackedEnquiry"("variantId");

ALTER TABLE "TrackedEnquiry"
  ADD CONSTRAINT "TrackedEnquiry_workspaceId_fkey"
  FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "TrackedEnquiry"
  ADD CONSTRAINT "TrackedEnquiry_variantId_fkey"
  FOREIGN KEY ("variantId") REFERENCES "ChannelVariant"("id") ON DELETE SET NULL ON UPDATE CASCADE;
