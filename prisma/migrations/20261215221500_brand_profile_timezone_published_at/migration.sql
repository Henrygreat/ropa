-- Forward migration: Add workspace brand profile & timezone fields, plus actual publishedAt timestamp on ChannelVariant.

ALTER TABLE "ClientWorkspace"
  ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'Europe/London',
  ADD COLUMN "brandTone" TEXT,
  ADD COLUMN "brandAudience" TEXT,
  ADD COLUMN "brandLocation" TEXT,
  ADD COLUMN "approvedFacts" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "examplePosts" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "ChannelVariant"
  ADD COLUMN "publishedAt" TIMESTAMP(3);
