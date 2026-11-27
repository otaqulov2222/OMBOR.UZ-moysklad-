-- AlterTable
ALTER TABLE "PosPayment" ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "financialTxId" UUID,
ADD COLUMN     "reference" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'COMPLETED';

-- AlterTable
ALTER TABLE "PosRegister" ADD COLUMN     "autoPrintReceipt" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cardAccountId" UUID,
ADD COLUMN     "cashAccountId" UUID,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "receiptFooter" TEXT,
ADD COLUMN     "receiptHeader" TEXT,
ADD COLUMN     "receiptWidth" TEXT NOT NULL DEFAULT '80mm',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "PosSale" ADD COLUMN     "cashierId" UUID,
ADD COLUMN     "changeAmount" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "isOffline" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "offlineCreatedAt" TIMESTAMP(3),
ADD COLUMN     "paidAmount" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "returnedAmount" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "syncStatus" TEXT NOT NULL DEFAULT 'SYNCED',
ADD COLUMN     "voidReason" TEXT,
ADD COLUMN     "voidedAt" TIMESTAMP(3),
ADD COLUMN     "voidedById" UUID;

-- AlterTable
ALTER TABLE "PosSaleItem" ADD COLUMN     "discountPercent" DECIMAL(7,4) NOT NULL DEFAULT 0,
ADD COLUMN     "productName" TEXT,
ADD COLUMN     "returnedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "sku" TEXT,
ADD COLUMN     "taxAmount" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "taxPercent" DECIMAL(7,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "PosShift" ADD COLUMN     "actualCash" DECIMAL(19,4),
ADD COLUMN     "cardSales" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "cashIns" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "cashOuts" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "cashSales" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "closedById" UUID,
ADD COLUMN     "discountTotal" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "discrepancy" DECIMAL(19,4),
ADD COLUMN     "discrepancyReason" TEXT,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "otherSales" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "shiftNumber" TEXT,
ADD COLUMN     "taxTotal" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "totalReturns" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "totalSales" DECIMAL(19,4) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "PosCashMovement" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "reason" TEXT NOT NULL,
    "financialTxId" UUID,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosCashMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosReturn" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "saleId" UUID NOT NULL,
    "shiftId" UUID NOT NULL,
    "returnNumber" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "disposition" TEXT NOT NULL DEFAULT 'RESTOCK',
    "refundMethod" TEXT NOT NULL DEFAULT 'CASH',
    "totalAmount" DECIMAL(19,4) NOT NULL,
    "financialTxId" UUID,
    "status" TEXT NOT NULL DEFAULT 'COMPLETED',
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PosReturn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosReturnItem" (
    "id" UUID NOT NULL,
    "posReturnId" UUID NOT NULL,
    "saleItemId" UUID,
    "productId" UUID NOT NULL,
    "variantId" UUID,
    "quantity" DECIMAL(19,4) NOT NULL,
    "unitPrice" DECIMAL(19,4) NOT NULL,
    "lineTotal" DECIMAL(19,4) NOT NULL,

    CONSTRAINT "PosReturnItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PosOfflineQueue" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "registerId" UUID NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_SYNC',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "syncedAt" TIMESTAMP(3),

    CONSTRAINT "PosOfflineQueue_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PosCashMovement_organizationId_shiftId_idx" ON "PosCashMovement"("organizationId", "shiftId");

-- CreateIndex
CREATE INDEX "PosReturn_organizationId_saleId_idx" ON "PosReturn"("organizationId", "saleId");

-- CreateIndex
CREATE INDEX "PosReturn_organizationId_shiftId_idx" ON "PosReturn"("organizationId", "shiftId");

-- CreateIndex
CREATE UNIQUE INDEX "PosReturn_organizationId_returnNumber_key" ON "PosReturn"("organizationId", "returnNumber");

-- CreateIndex
CREATE INDEX "PosOfflineQueue_organizationId_status_idx" ON "PosOfflineQueue"("organizationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PosOfflineQueue_organizationId_idempotencyKey_key" ON "PosOfflineQueue"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "PosSale_organizationId_shiftId_idx" ON "PosSale"("organizationId", "shiftId");

-- CreateIndex
CREATE INDEX "PosShift_organizationId_registerId_openedAt_idx" ON "PosShift"("organizationId", "registerId", "openedAt");

-- AddForeignKey
ALTER TABLE "PosCashMovement" ADD CONSTRAINT "PosCashMovement_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosCashMovement" ADD CONSTRAINT "PosCashMovement_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "PosSale"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturn" ADD CONSTRAINT "PosReturn_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "PosShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosReturnItem" ADD CONSTRAINT "PosReturnItem_posReturnId_fkey" FOREIGN KEY ("posReturnId") REFERENCES "PosReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOfflineQueue" ADD CONSTRAINT "PosOfflineQueue_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PosOfflineQueue" ADD CONSTRAINT "PosOfflineQueue_registerId_fkey" FOREIGN KEY ("registerId") REFERENCES "PosRegister"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
