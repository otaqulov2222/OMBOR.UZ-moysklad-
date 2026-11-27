-- AlterTable
ALTER TABLE "PosCashMovement" ADD COLUMN     "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "PosOfflineQueue" ADD COLUMN     "deviceId" TEXT;

-- AlterTable
ALTER TABLE "PosReturn" ADD COLUMN     "idempotencyKey" TEXT;

-- AlterTable
ALTER TABLE "PosSale" ADD COLUMN     "deviceId" TEXT,
ADD COLUMN     "hasPriceVariance" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "priceVarianceNotes" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "PosCashMovement_organizationId_idempotencyKey_key" ON "PosCashMovement"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "PosReturn_organizationId_idempotencyKey_key" ON "PosReturn"("organizationId", "idempotencyKey");

-- Enforce at most one OPEN shift per register at PostgreSQL level
CREATE UNIQUE INDEX "PosShift_one_open_per_register_idx" ON "PosShift"("registerId") WHERE "status" = 'OPEN';
