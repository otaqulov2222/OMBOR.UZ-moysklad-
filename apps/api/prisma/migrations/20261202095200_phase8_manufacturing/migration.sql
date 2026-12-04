-- AlterTable
ALTER TABLE "BillOfMaterials" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" UUID,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "effectiveDate" TIMESTAMP(3),
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "parentBomId" UUID,
ADD COLUMN     "standardLaborCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "standardMachineCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'APPROVED',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "variantId" UUID,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "BomItem" ADD COLUMN     "notes" TEXT,
ADD COLUMN     "sequence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "subBomId" UUID,
ADD COLUMN     "substituteMaterialId" UUID,
ADD COLUMN     "unitId" UUID;

-- AlterTable
ALTER TABLE "ProductionOrder" ADD COLUMN     "actualEndAt" TIMESTAMP(3),
ADD COLUMN     "actualStartAt" TIMESTAMP(3),
ADD COLUMN     "additionalCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedById" UUID,
ADD COLUMN     "bomSnapshotJson" JSONB,
ADD COLUMN     "branchId" UUID,
ADD COLUMN     "createdById" UUID,
ADD COLUMN     "laborCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "machineCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "materialCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "notes" TEXT,
ADD COLUMN     "overheadCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "plannedEndAt" TIMESTAMP(3),
ADD COLUMN     "plannedStartAt" TIMESTAMP(3),
ADD COLUMN     "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
ADD COLUMN     "rawMaterialWarehouseId" UUID,
ADD COLUMN     "responsibleEmployeeId" UUID,
ADD COLUMN     "scrapQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "targetWarehouseId" UUID,
ADD COLUMN     "totalCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "variantId" UUID,
ALTER COLUMN "status" SET DEFAULT 'DRAFT';

-- AlterTable
ALTER TABLE "WorkCenter" ADD COLUMN     "branchId" UUID,
ADD COLUMN     "code" TEXT,
ADD COLUMN     "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "dailyCapacityHours" DECIMAL(7,2) NOT NULL DEFAULT 8,
ADD COLUMN     "locationNote" TEXT,
ADD COLUMN     "machineHourlyRate" DECIMAL(19,4) NOT NULL DEFAULT 0,
ADD COLUMN     "responsibleEmployeeId" UUID,
ADD COLUMN     "scheduleJson" JSONB,
ADD COLUMN     "warehouseId" UUID;

-- CreateTable
CREATE TABLE "BomRoutingStep" (
    "id" UUID NOT NULL,
    "bomId" UUID NOT NULL,
    "workCenterId" UUID,
    "sequence" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "setupTimeMin" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "runTimeMinPerUnit" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "laborHoursPerUnit" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "equipmentNote" TEXT,
    "expectedOutputPct" DECIMAL(7,4) NOT NULL DEFAULT 100,

    CONSTRAINT "BomRoutingStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionOrderOperation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "productionOrderId" UUID NOT NULL,
    "workCenterId" UUID,
    "sequence" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "assignedEmployeeId" UUID,
    "plannedDurationMin" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "actualDurationMin" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "actualHours" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "completedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "notes" TEXT,

    CONSTRAINT "ProductionOrderOperation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionMaterialLine" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "productionOrderId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "substituteMaterialId" UUID,
    "unitId" UUID,
    "plannedQty" DECIMAL(19,4) NOT NULL,
    "reservedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "issuedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "returnedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "consumedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "scrapQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "unitCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "totalCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "batchNumber" TEXT,

    CONSTRAINT "ProductionMaterialLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionMaterialMovement" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "productionOrderId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "movementKind" TEXT NOT NULL,
    "quantity" DECIMAL(19,4) NOT NULL,
    "unitCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "totalCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "batchNumber" TEXT,
    "reason" TEXT,
    "stockMovementId" UUID,
    "journalEntryId" UUID,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductionMaterialMovement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionOutput" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "productionOrderId" UUID NOT NULL,
    "warehouseId" UUID NOT NULL,
    "productId" UUID NOT NULL,
    "variantId" UUID,
    "outputQty" DECIMAL(19,4) NOT NULL,
    "acceptedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "rejectedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "scrapQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "batchNumber" TEXT,
    "serialNumber" TEXT,
    "expiryDate" TIMESTAMP(3),
    "qualityStatus" TEXT NOT NULL DEFAULT 'PENDING_QC',
    "unitCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "totalCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "stockMovementId" UUID,
    "journalEntryId" UUID,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductionOutput_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QualityInspection" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "branchId" UUID,
    "productionOrderId" UUID,
    "productionOutputId" UUID,
    "warehouseId" UUID,
    "productId" UUID NOT NULL,
    "batchNumber" TEXT,
    "inspectionType" TEXT NOT NULL DEFAULT 'FINISHED_GOODS',
    "checklistJson" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'PASSED',
    "defectCategory" TEXT,
    "inspectedQty" DECIMAL(19,4) NOT NULL,
    "passedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "failedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "inspectorId" UUID,
    "notes" TEXT,
    "attachmentUrl" TEXT,
    "inspectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QualityInspection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionCostAllocation" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "productionOrderId" UUID NOT NULL,
    "costType" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(19,4) NOT NULL,
    "journalEntryId" UUID,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductionCostAllocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionEmployeeLog" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "productionOrderId" UUID NOT NULL,
    "operationId" UUID,
    "employeeId" UUID NOT NULL,
    "shiftName" TEXT,
    "workedHours" DECIMAL(10,4) NOT NULL DEFAULT 0,
    "hourlyRate" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "laborCost" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "outputQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "loggedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" UUID,

    CONSTRAINT "ProductionEmployeeLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MrpRun" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "runNumber" TEXT NOT NULL,
    "branchId" UUID,
    "warehouseId" UUID,
    "notes" TEXT,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MrpRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MrpLine" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "mrpRunId" UUID NOT NULL,
    "materialId" UUID NOT NULL,
    "grossRequirement" DECIMAL(19,4) NOT NULL,
    "availableStock" DECIMAL(19,4) NOT NULL,
    "reservedStock" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "confirmedIncoming" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "safetyStock" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "minOrderQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "netRequirement" DECIMAL(19,4) NOT NULL,
    "suggestionType" TEXT NOT NULL,
    "suggestedQty" DECIMAL(19,4) NOT NULL DEFAULT 0,
    "linkedPurchaseRequestId" UUID,

    CONSTRAINT "MrpLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ManufacturingSettings" (
    "id" UUID NOT NULL,
    "organizationId" UUID NOT NULL,
    "defaultProductionWarehouseId" UUID,
    "defaultRawWarehouseId" UUID,
    "defaultTargetWarehouseId" UUID,
    "requireQcBeforeReceipt" BOOLEAN NOT NULL DEFAULT true,
    "autoReserveOnApprove" BOOLEAN NOT NULL DEFAULT false,
    "defaultOverheadPercent" DECIMAL(7,4) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ManufacturingSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BomRoutingStep_bomId_sequence_idx" ON "BomRoutingStep"("bomId", "sequence");

-- CreateIndex
CREATE INDEX "ProductionOrderOperation_organizationId_productionOrderId_idx" ON "ProductionOrderOperation"("organizationId", "productionOrderId");

-- CreateIndex
CREATE INDEX "ProductionMaterialLine_organizationId_productionOrderId_idx" ON "ProductionMaterialLine"("organizationId", "productionOrderId");

-- CreateIndex
CREATE INDEX "ProductionMaterialLine_organizationId_materialId_idx" ON "ProductionMaterialLine"("organizationId", "materialId");

-- CreateIndex
CREATE INDEX "ProductionMaterialMovement_organizationId_productionOrderId_idx" ON "ProductionMaterialMovement"("organizationId", "productionOrderId");

-- CreateIndex
CREATE INDEX "ProductionMaterialMovement_organizationId_batchNumber_idx" ON "ProductionMaterialMovement"("organizationId", "batchNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionMaterialMovement_organizationId_idempotencyKey_key" ON "ProductionMaterialMovement"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ProductionOutput_organizationId_productionOrderId_idx" ON "ProductionOutput"("organizationId", "productionOrderId");

-- CreateIndex
CREATE INDEX "ProductionOutput_organizationId_batchNumber_idx" ON "ProductionOutput"("organizationId", "batchNumber");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionOutput_organizationId_idempotencyKey_key" ON "ProductionOutput"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "QualityInspection_organizationId_productionOrderId_idx" ON "QualityInspection"("organizationId", "productionOrderId");

-- CreateIndex
CREATE INDEX "QualityInspection_organizationId_status_idx" ON "QualityInspection"("organizationId", "status");

-- CreateIndex
CREATE INDEX "ProductionCostAllocation_organizationId_productionOrderId_idx" ON "ProductionCostAllocation"("organizationId", "productionOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionCostAllocation_organizationId_idempotencyKey_key" ON "ProductionCostAllocation"("organizationId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "ProductionEmployeeLog_organizationId_productionOrderId_idx" ON "ProductionEmployeeLog"("organizationId", "productionOrderId");

-- CreateIndex
CREATE INDEX "ProductionEmployeeLog_organizationId_employeeId_idx" ON "ProductionEmployeeLog"("organizationId", "employeeId");

-- CreateIndex
CREATE INDEX "MrpRun_organizationId_createdAt_idx" ON "MrpRun"("organizationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MrpRun_organizationId_runNumber_key" ON "MrpRun"("organizationId", "runNumber");

-- CreateIndex
CREATE INDEX "MrpLine_organizationId_mrpRunId_idx" ON "MrpLine"("organizationId", "mrpRunId");

-- CreateIndex
CREATE UNIQUE INDEX "ManufacturingSettings_organizationId_key" ON "ManufacturingSettings"("organizationId");

-- CreateIndex
CREATE INDEX "BillOfMaterials_organizationId_status_idx" ON "BillOfMaterials"("organizationId", "status");

-- CreateIndex
CREATE INDEX "ProductionOrder_organizationId_branchId_idx" ON "ProductionOrder"("organizationId", "branchId");

-- CreateIndex
CREATE INDEX "WorkCenter_organizationId_branchId_idx" ON "WorkCenter"("organizationId", "branchId");

-- AddForeignKey
ALTER TABLE "WorkCenter" ADD CONSTRAINT "WorkCenter_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomRoutingStep" ADD CONSTRAINT "BomRoutingStep_bomId_fkey" FOREIGN KEY ("bomId") REFERENCES "BillOfMaterials"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BomRoutingStep" ADD CONSTRAINT "BomRoutingStep_workCenterId_fkey" FOREIGN KEY ("workCenterId") REFERENCES "WorkCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionOrder" ADD CONSTRAINT "ProductionOrder_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "Branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionOrderOperation" ADD CONSTRAINT "ProductionOrderOperation_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionOrderOperation" ADD CONSTRAINT "ProductionOrderOperation_workCenterId_fkey" FOREIGN KEY ("workCenterId") REFERENCES "WorkCenter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionMaterialLine" ADD CONSTRAINT "ProductionMaterialLine_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionMaterialMovement" ADD CONSTRAINT "ProductionMaterialMovement_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionOutput" ADD CONSTRAINT "ProductionOutput_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityInspection" ADD CONSTRAINT "QualityInspection_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityInspection" ADD CONSTRAINT "QualityInspection_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QualityInspection" ADD CONSTRAINT "QualityInspection_productionOutputId_fkey" FOREIGN KEY ("productionOutputId") REFERENCES "ProductionOutput"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionCostAllocation" ADD CONSTRAINT "ProductionCostAllocation_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductionEmployeeLog" ADD CONSTRAINT "ProductionEmployeeLog_productionOrderId_fkey" FOREIGN KEY ("productionOrderId") REFERENCES "ProductionOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MrpRun" ADD CONSTRAINT "MrpRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MrpLine" ADD CONSTRAINT "MrpLine_mrpRunId_fkey" FOREIGN KEY ("mrpRunId") REFERENCES "MrpRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ManufacturingSettings" ADD CONSTRAINT "ManufacturingSettings_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
