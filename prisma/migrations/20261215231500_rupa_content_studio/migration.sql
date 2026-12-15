-- Forward migration: Rupa Content Studio (Monthly Content Planner, Professional Writer,
-- Layered Graphics Studio specs, and Batch Production Jobs).

CREATE TYPE "ContentPlanStatus" AS ENUM ('DRAFT', 'APPROVED', 'IN_PRODUCTION', 'COMPLETED');
CREATE TYPE "PlanEntryStatus" AS ENUM (
  'PROPOSED',
  'APPROVED',
  'GENERATING',
  'READY_FOR_REVIEW',
  'SENT_TO_CALENDAR',
  'FAILED',
  'REMOVED'
);
CREATE TYPE "ProductionJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL_FAILURE', 'FAILED');
CREATE TYPE "ProductionItemType" AS ENUM ('COPY', 'GRAPHIC', 'BOTH');

ALTER TABLE "ClientWorkspace"
  ADD COLUMN "spellingLocale" TEXT NOT NULL DEFAULT 'en-GB',
  ADD COLUMN "logoAssetId" TEXT,
  ADD COLUMN "brandPrimaryColor" TEXT NOT NULL DEFAULT '#EE4216',
  ADD COLUMN "brandSecondaryColor" TEXT NOT NULL DEFAULT '#F5C518',
  ADD COLUMN "confirmedEvents" JSONB NOT NULL DEFAULT '[]';

CREATE TABLE "MonthlyContentPlan" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "monthKey" TEXT NOT NULL,
    "daysInMonth" INTEGER NOT NULL,
    "postsPerDay" INTEGER NOT NULL DEFAULT 2,
    "plannedPostCount" INTEGER NOT NULL,
    "timezone" TEXT NOT NULL DEFAULT 'Europe/London',
    "campaignGoals" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "briefSummary" TEXT,
    "destinationAccountIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "channelOverrides" JSONB NOT NULL DEFAULT '{}',
    "status" "ContentPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthlyContentPlan_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MonthlyPlanEntry" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "dayNumber" INTEGER NOT NULL,
    "weekNumber" INTEGER NOT NULL,
    "slotIndex" INTEGER NOT NULL,
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "accountId" TEXT NOT NULL,
    "platformId" "PlatformId" NOT NULL,
    "formatId" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "theme" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "messageBrief" TEXT NOT NULL,
    "callToAction" TEXT NOT NULL,
    "requiredMediaKind" TEXT NOT NULL,
    "missingFacts" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "missingAssets" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "status" "PlanEntryStatus" NOT NULL DEFAULT 'PROPOSED',
    "approvedByUserId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "copyStatus" TEXT NOT NULL DEFAULT 'pending',
    "graphicStatus" TEXT NOT NULL DEFAULT 'pending',
    "copyError" TEXT,
    "graphicError" TEXT,
    "generatedHook" TEXT,
    "generatedCaption" TEXT,
    "generatedCta" TEXT,
    "generatedHashtags" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "factSources" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "copyUserEdited" BOOLEAN NOT NULL DEFAULT false,
    "graphicSpec" JSONB,
    "renderedAssetId" TEXT,
    "linkedVariantId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MonthlyPlanEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "StudioProductionJob" (
    "id" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "scopeLabel" TEXT NOT NULL,
    "entryIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "itemType" "ProductionItemType" NOT NULL DEFAULT 'BOTH',
    "status" "ProductionJobStatus" NOT NULL DEFAULT 'QUEUED',
    "totalItems" INTEGER NOT NULL DEFAULT 0,
    "completedItems" INTEGER NOT NULL DEFAULT 0,
    "failedItems" INTEGER NOT NULL DEFAULT 0,
    "estimatedTokens" INTEGER NOT NULL DEFAULT 0,
    "estimatedCostUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "providerLabel" TEXT NOT NULL DEFAULT 'local-deterministic',
    "errorSummary" TEXT,
    "createdByUserId" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StudioProductionJob_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "MonthlyContentPlan_workspaceId_monthKey_idx" ON "MonthlyContentPlan"("workspaceId", "monthKey");
CREATE INDEX "MonthlyPlanEntry_planId_dayNumber_slotIndex_idx" ON "MonthlyPlanEntry"("planId", "dayNumber", "slotIndex");
CREATE INDEX "MonthlyPlanEntry_workspaceId_status_idx" ON "MonthlyPlanEntry"("workspaceId", "status");
CREATE INDEX "StudioProductionJob_planId_createdAt_idx" ON "StudioProductionJob"("planId", "createdAt");
CREATE INDEX "StudioProductionJob_workspaceId_status_idx" ON "StudioProductionJob"("workspaceId", "status");

ALTER TABLE "MonthlyContentPlan" ADD CONSTRAINT "MonthlyContentPlan_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MonthlyPlanEntry" ADD CONSTRAINT "MonthlyPlanEntry_planId_fkey" FOREIGN KEY ("planId") REFERENCES "MonthlyContentPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MonthlyPlanEntry" ADD CONSTRAINT "MonthlyPlanEntry_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudioProductionJob" ADD CONSTRAINT "StudioProductionJob_planId_fkey" FOREIGN KEY ("planId") REFERENCES "MonthlyContentPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StudioProductionJob" ADD CONSTRAINT "StudioProductionJob_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
