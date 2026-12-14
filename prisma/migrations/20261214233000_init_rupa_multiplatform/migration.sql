-- CreateEnum
CREATE TYPE "ServiceTier" AS ENUM ('TIER_400', 'TIER_550');

-- CreateEnum
CREATE TYPE "PlatformId" AS ENUM (
  'LINKEDIN',
  'INSTAGRAM',
  'FACEBOOK',
  'TIKTOK',
  'YOUTUBE',
  'X',
  'THREADS',
  'PINTEREST',
  'BLUESKY',
  'SNAPCHAT',
  'GOOGLE_BUSINESS'
);

-- CreateEnum
CREATE TYPE "PublishingMode" AS ENUM ('AUTO_PUBLISH', 'MANUAL_PUBLISHING', 'CONNECTION_REQUIRED');

-- CreateEnum
CREATE TYPE "VariantStatus" AS ENUM (
  'DRAFT',
  'NEEDS_PRODUCTION',
  'PENDING_ENCIF_APPROVAL',
  'ENCIF_APPROVED',
  'SCHEDULED',
  'PUBLISHING',
  'PUBLISHED_AUTO',
  'MANUAL_HANDOFF_READY',
  'PUBLISHED_MANUAL',
  'FAILED'
);

-- CreateEnum
CREATE TYPE "MediaType" AS ENUM ('IMAGE', 'VIDEO', 'CAROUSEL', 'AUDIO', 'DOCUMENT');

-- CreateTable
CREATE TABLE "ClientWorkspace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "industry" TEXT NOT NULL,
    "website" TEXT,
    "tier" "ServiceTier" NOT NULL DEFAULT 'TIER_400',
    "monthlyPostAllowance" INTEGER NOT NULL DEFAULT 12,
    "encifApprovalMandatory" BOOLEAN NOT NULL DEFAULT true,
    "encifApprovalLead" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientWorkspace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectedAccount" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "platformId" "PlatformId" NOT NULL,
    "displayName" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "accountType" TEXT NOT NULL,
    "connected" BOOLEAN NOT NULL DEFAULT false,
    "verifiedLiveApi" BOOLEAN NOT NULL DEFAULT false,
    "publishingMode" "PublishingMode" NOT NULL DEFAULT 'CONNECTION_REQUIRED',
    "grantedScopes" TEXT[],
    "encryptedTokenRef" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConnectedAccount_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentAsset" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "mediaType" "MediaType" NOT NULL,
    "aspectRatio" TEXT NOT NULL,
    "resolution" TEXT NOT NULL,
    "durationSec" INTEGER,
    "hasLicensedAudio" BOOLEAN NOT NULL DEFAULT false,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "approvedByEncif" BOOLEAN NOT NULL DEFAULT false,
    "approvedAt" TIMESTAMP(3),
    "tags" TEXT[],
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignBrief" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "objective" TEXT NOT NULL,
    "coreIdea" TEXT NOT NULL,
    "targetAudience" TEXT NOT NULL,
    "keyTakeaways" TEXT[],
    "callToAction" TEXT NOT NULL,
    "landingUrl" TEXT,
    "utmCampaign" TEXT NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CampaignBrief_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelVariant" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platformId" "PlatformId" NOT NULL,
    "formatId" TEXT NOT NULL,
    "headline" TEXT,
    "caption" TEXT NOT NULL,
    "hashtags" TEXT[],
    "ctaText" TEXT,
    "targetUrl" TEXT,
    "assetIds" TEXT[],
    "scheduledFor" TIMESTAMP(3) NOT NULL,
    "status" "VariantStatus" NOT NULL DEFAULT 'DRAFT',
    "encifApproved" BOOLEAN NOT NULL DEFAULT false,
    "encifApprovedBy" TEXT,
    "encifApprovedAt" TIMESTAMP(3),
    "productionFlags" JSONB NOT NULL DEFAULT '[]',
    "idempotencyKey" TEXT NOT NULL,
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastAttemptAt" TIMESTAMP(3),
    "externalPostId" TEXT,
    "externalPostUrl" TEXT,
    "lastErrorCode" TEXT,
    "lastErrorDetail" TEXT,
    "manualReminderAt" TIMESTAMP(3),
    "manualNote" TEXT,
    "liveManualUrl" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelVariant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PostMetricSnapshot" (
    "id" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "reach" INTEGER NOT NULL DEFAULT 0,
    "engagement" INTEGER NOT NULL DEFAULT 0,
    "clicks" INTEGER NOT NULL DEFAULT 0,
    "trackedEnquiries" INTEGER NOT NULL DEFAULT 0,
    "metricSource" TEXT NOT NULL,
    "enquirySource" TEXT NOT NULL,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PostMetricSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboxInteraction" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "platformId" "PlatformId" NOT NULL,
    "kind" TEXT NOT NULL,
    "authorName" TEXT NOT NULL,
    "authorHandle" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "replyText" TEXT,
    "repliedAt" TIMESTAMP(3),
    "sourceLabel" TEXT NOT NULL,
    "canReplyViaApi" BOOLEAN NOT NULL DEFAULT false,
    "nativeUrl" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxInteraction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConnectedAccount_workspaceId_platformId_idx" ON "ConnectedAccount"("workspaceId", "platformId");
CREATE INDEX "ContentAsset_workspaceId_approvedByEncif_idx" ON "ContentAsset"("workspaceId", "approvedByEncif");
CREATE INDEX "CampaignBrief_workspaceId_idx" ON "CampaignBrief"("workspaceId");
CREATE UNIQUE INDEX "ChannelVariant_idempotencyKey_key" ON "ChannelVariant"("idempotencyKey");
CREATE INDEX "ChannelVariant_workspaceId_status_scheduledFor_idx" ON "ChannelVariant"("workspaceId", "status", "scheduledFor");
CREATE INDEX "ChannelVariant_campaignId_idx" ON "ChannelVariant"("campaignId");
CREATE INDEX "PostMetricSnapshot_variantId_syncedAt_idx" ON "PostMetricSnapshot"("variantId", "syncedAt");
CREATE INDEX "InboxInteraction_workspaceId_status_idx" ON "InboxInteraction"("workspaceId", "status");

-- AddForeignKey
ALTER TABLE "ConnectedAccount" ADD CONSTRAINT "ConnectedAccount_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ContentAsset" ADD CONSTRAINT "ContentAsset_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CampaignBrief" ADD CONSTRAINT "CampaignBrief_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChannelVariant" ADD CONSTRAINT "ChannelVariant_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "CampaignBrief"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChannelVariant" ADD CONSTRAINT "ChannelVariant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ChannelVariant" ADD CONSTRAINT "ChannelVariant_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ConnectedAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PostMetricSnapshot" ADD CONSTRAINT "PostMetricSnapshot_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ChannelVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InboxInteraction" ADD CONSTRAINT "InboxInteraction_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "ClientWorkspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InboxInteraction" ADD CONSTRAINT "InboxInteraction_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ConnectedAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
