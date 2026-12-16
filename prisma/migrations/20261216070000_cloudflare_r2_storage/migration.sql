-- CreateEnum
CREATE TYPE "StorageBackend" AS ENUM ('LOCAL', 'R2');

-- CreateEnum
CREATE TYPE "AssetStorageStatus" AS ENUM ('AVAILABLE', 'MISSING_REPLACEMENT_REQUIRED');

-- AlterTable
ALTER TABLE "ContentAsset"
ADD COLUMN "storageBackend" "StorageBackend" NOT NULL DEFAULT 'LOCAL',
ADD COLUMN "storageStatus" "AssetStorageStatus" NOT NULL DEFAULT 'AVAILABLE';

-- CreateIndex
CREATE INDEX "ContentAsset_storageBackend_storageStatus_idx" ON "ContentAsset"("storageBackend", "storageStatus");
