-- CreateEnum
CREATE TYPE "VideoProjectStatus" AS ENUM ('DRAFT', 'ROUGH_CUT_READY', 'RENDERING', 'RENDERED', 'FAILED');

-- CreateEnum
CREATE TYPE "VideoRenderJobStatus" AS ENUM ('QUEUED', 'CLAIMED', 'RENDERING', 'SUCCEEDED', 'FAILED', 'CANCELLED');

-- CreateTable
CREATE TABLE "VideoStudioProject" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "planEntryId" TEXT,
    "linkedVariantId" TEXT,
    "accountId" TEXT NOT NULL,
    "platformId" "PlatformId" NOT NULL,
    "formatId" TEXT NOT NULL DEFAULT 'ig_reel',
    "title" TEXT NOT NULL,
    "briefSummary" TEXT NOT NULL DEFAULT '',
    "targetDurationSec" INTEGER NOT NULL DEFAULT 30,
    "aspectRatio" TEXT NOT NULL DEFAULT '9:16',
    "width" INTEGER NOT NULL DEFAULT 1080,
    "height" INTEGER NOT NULL DEFAULT 1920,
    "status" "VideoProjectStatus" NOT NULL DEFAULT 'DRAFT',
    "transcript" JSONB NOT NULL DEFAULT '[]',
    "reviewChecks" JSONB NOT NULL DEFAULT '{}',
    "editDecisionList" JSONB NOT NULL DEFAULT '{}',
    "edlVersion" INTEGER NOT NULL DEFAULT 1,
    "latestRenderAssetId" TEXT,
    "latestRenderJobId" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoStudioProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VideoRenderJob" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "expectedEdlVersion" INTEGER NOT NULL,
    "status" "VideoRenderJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progressPct" INTEGER NOT NULL DEFAULT 0,
    "stageLabel" TEXT NOT NULL DEFAULT 'Queued for video render worker',
    "outputAssetId" TEXT,
    "outputDurationSec" DOUBLE PRECISION,
    "outputWidth" INTEGER,
    "outputHeight" INTEGER,
    "outputSizeBytes" INTEGER,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 3,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "VideoRenderJob_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "VideoStudioProject_planEntryId_key" ON "VideoStudioProject"("planEntryId");

-- CreateIndex
CREATE INDEX "VideoStudioProject_workspaceId_createdAt_idx" ON "VideoStudioProject"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "VideoStudioProject_workspaceId_status_idx" ON "VideoStudioProject"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "VideoRenderJob_status_createdAt_idx" ON "VideoRenderJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "VideoRenderJob_projectId_createdAt_idx" ON "VideoRenderJob"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "VideoRenderJob_workspaceId_status_idx" ON "VideoRenderJob"("workspaceId", "status");

-- AddForeignKey
ALTER TABLE "VideoStudioProject" ADD CONSTRAINT "VideoStudioProject_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoStudioProject" ADD CONSTRAINT "VideoStudioProject_planEntryId_fkey" FOREIGN KEY ("planEntryId") REFERENCES "MonthlyPlanEntry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoRenderJob" ADD CONSTRAINT "VideoRenderJob_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "VideoStudioProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "VideoRenderJob" ADD CONSTRAINT "VideoRenderJob_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
