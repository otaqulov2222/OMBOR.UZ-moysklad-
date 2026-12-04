import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { computeBomRequirements, computeProductionCostSummary, d } from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { ConflictError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { applyStockMovement, reserveStock } from '../warehouse/service.js';
import { postJournalByCodes, reversePostedJournalEntry } from '../finance/accounting.service.js';
import { assertMfgBranchScope } from './bom.service.js';

/**
 * Computes exact WIP->FG transfer amount directly from posted GL 1320 WIP lines in the transaction
 * so account 1320 clears to 0.0000 on MO completion and never over-absorbs after partial outputs or scrap.
 */
async function computeFgWipRelease(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    orderId: string;
    totalOrderCost: string;
    plannedQty: string;
    newAcceptedTotal: string;
  }
) {
  const wipRows = await tx.$queryRaw<Array<{ net_wip: string | null }>>`
    SELECT COALESCE(SUM(jl."baseDebit" - jl."baseCredit"), 0)::text AS net_wip
    FROM "JournalLine" jl
    JOIN "JournalEntry" je ON je.id = jl."journalEntryId"
    JOIN "AccountingAccount" ca ON ca.id = jl."accountId"
    WHERE je."organizationId" = ${params.organizationId}::uuid
      AND je."referenceId" = ${params.orderId}
      AND je.status = 'POSTED'
      AND ca.code = '1320'
  `;
  const remainingWip = d(wipRows[0]?.net_wip ?? '0');
  if (remainingWip.lessThanOrEqualTo(0)) return d(0);
  const planned = d(params.plannedQty);
  const accepted = d(params.newAcceptedTotal);
  if (planned.lessThanOrEqualTo(0) || accepted.greaterThanOrEqualTo(planned)) {
    return remainingWip;
  }
  const alreadyCleared = d(params.totalOrderCost).minus(remainingWip);
  const target = d(params.totalOrderCost).times(accepted).div(planned);
  const delta = target.minus(alreadyCleared);
  if (delta.lessThanOrEqualTo(0)) return d(0);
  return delta.greaterThan(remainingWip) ? remainingWip : delta;
}

export async function lockProductionOrderForUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  orderId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "ProductionOrder"
    WHERE id = ${orderId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.productionOrder.findUniqueOrThrow({
    where: { id: orderId },
    include: {
      bom: { include: { product: true, items: true, routingSteps: true } },
      workCenter: true,
      operations: { orderBy: { sequence: 'asc' } },
      materialLines: true,
      outputs: true,
    },
  });
}

export async function createProductionOrder(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  input: {
    bomId: string;
    warehouseId: string;
    rawMaterialWarehouseId?: string | null;
    targetWarehouseId?: string | null;
    workCenterId?: string | null;
    branchId?: string | null;
    plannedQty: string | number;
    priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    status?: 'DRAFT' | 'PLANNED';
    plannedStartAt?: string | null;
    plannedEndAt?: string | null;
    responsibleEmployeeId?: string | null;
    notes?: string;
  }
) {
  const orgId = auth.organizationId;
  const bom = await tx.billOfMaterials.findFirst({
    where: { id: input.bomId, organizationId: orgId },
    include: { items: true, routingSteps: { orderBy: { sequence: 'asc' } }, product: true },
  });
  if (!bom) throw new NotFoundError('BillOfMaterials');
  if (!bom.isActive || bom.status === 'ARCHIVED') {
    throw new UnprocessableError('BOM_NOT_ACTIVE', 'Cannot create Production Order from archived or inactive BOM');
  }

  const wh = await tx.warehouse.findFirst({
    where: { id: input.warehouseId, organizationId: orgId },
    select: { id: true, branchId: true },
  });
  if (!wh) throw new NotFoundError('Warehouse');

  const effectiveBranchId = input.branchId ?? wh.branchId ?? auth.branchId ?? null;
  assertMfgBranchScope(auth, effectiveBranchId);

  const reqs = computeBomRequirements({
    bomOutputQty: bom.outputQty.toString(),
    plannedQty: input.plannedQty,
    items: bom.items.map((i) => ({
      materialId: i.materialId,
      quantity: i.quantity.toString(),
      scrapPct: i.scrapPct.toString(),
    })),
  });

  const orderNumber = await nextDocumentNumber(tx, orgId, 'PRODUCTION_ORDER', 'MO');
  const plannedQtyDec = d(input.plannedQty);

  const matProducts = await tx.product.findMany({
    where: { organizationId: orgId, id: { in: bom.items.map((i) => i.materialId) } },
    select: { id: true, purchasePrice: true },
  });
  const costMap = new Map(matProducts.map((p) => [p.id, d(p.purchasePrice.toString())]));

  const snapshot = {
    bomId: bom.id,
    code: bom.code,
    version: bom.version,
    name: bom.name,
    outputQty: bom.outputQty.toString(),
    overheadCost: bom.overheadCost.toString(),
    standardLaborCost: bom.standardLaborCost.toString(),
    standardMachineCost: bom.standardMachineCost.toString(),
    items: bom.items.map((i) => ({
      materialId: i.materialId,
      substituteMaterialId: i.substituteMaterialId,
      quantity: i.quantity.toString(),
      scrapPct: i.scrapPct.toString(),
    })),
  };

  const created = await tx.productionOrder.create({
    data: {
      organizationId: orgId,
      branchId: effectiveBranchId,
      orderNumber,
      bomId: bom.id,
      workCenterId: input.workCenterId ?? null,
      warehouseId: input.warehouseId,
      rawMaterialWarehouseId: input.rawMaterialWarehouseId ?? input.warehouseId,
      targetWarehouseId: input.targetWarehouseId ?? input.warehouseId,
      variantId: bom.variantId,
      plannedQty: plannedQtyDec.toFixed(4),
      priority: input.priority ?? 'MEDIUM',
      status: input.status ?? 'DRAFT',
      plannedStartAt: input.plannedStartAt ? new Date(input.plannedStartAt) : null,
      plannedEndAt: input.plannedEndAt ? new Date(input.plannedEndAt) : null,
      responsibleEmployeeId: input.responsibleEmployeeId ?? null,
      bomSnapshotJson: snapshot,
      notes: input.notes?.trim() || null,
      createdById: auth.userId,
      materialLines: {
        create: bom.items.map((item, idx) => {
          const req = d(reqs[idx].totalRequiredQty);
          const uCost = costMap.get(item.materialId) ?? d(0);
          return {
            organizationId: orgId,
            materialId: item.materialId,
            substituteMaterialId: item.substituteMaterialId,
            unitId: item.unitId,
            plannedQty: req.toFixed(4),
            unitCost: uCost.toFixed(4),
            totalCost: req.times(uCost).toFixed(4),
          };
        }),
      },
      operations: bom.routingSteps.length
        ? {
            create: bom.routingSteps.map((rs) => ({
              organizationId: orgId,
              workCenterId: rs.workCenterId ?? input.workCenterId ?? null,
              sequence: rs.sequence,
              name: rs.name,
              plannedDurationMin: d(rs.setupTimeMin.toString())
                .plus(d(rs.runTimeMinPerUnit.toString()).times(plannedQtyDec))
                .toFixed(2),
            })),
          }
        : undefined,
    },
    include: {
      bom: { include: { product: true } },
      materialLines: true,
      operations: { orderBy: { sequence: 'asc' } },
    },
  });

  await recordAudit(
    {
      organizationId: orgId,
      userId: auth.userId,
      entityType: 'ProductionOrder',
      entityId: created.id,
      action: 'CREATE',
      afterJson: { orderNumber, status: created.status, plannedQty: plannedQtyDec.toFixed(4) },
    },
    tx
  );

  return created;
}

export async function transitionProductionOrder(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  orderId: string,
  action: 'PLAN' | 'APPROVE' | 'START' | 'HOLD' | 'RESUME' | 'CANCEL'
) {
  const order = await lockProductionOrderForUpdate(tx, auth.organizationId, orderId);
  if (!order) throw new NotFoundError('ProductionOrder');
  assertMfgBranchScope(auth, order.branchId);

  if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
    throw new UnprocessableError('ORDER_ALREADY_COMPLETED', `Cannot change status from ${order.status}`);
  }

  let nextStatus = order.status;
  const extraData: Prisma.ProductionOrderUpdateInput = {};

  if (action === 'PLAN') {
    if (order.status !== 'DRAFT') throw new UnprocessableError('INVALID_TRANSITION', `Cannot plan order in ${order.status}`);
    nextStatus = 'PLANNED';
  } else if (action === 'APPROVE') {
    if (!['DRAFT', 'PLANNED'].includes(order.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot approve order in ${order.status}`);
    }
    nextStatus = 'APPROVED';
    extraData.approvedById = auth.userId;
    extraData.approvedAt = new Date();
  } else if (action === 'START') {
    if (!['PLANNED', 'APPROVED'].includes(order.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Order must be PLANNED or APPROVED to start (current: ${order.status})`);
    }
    nextStatus = 'IN_PROGRESS';
    if (!order.actualStartAt) extraData.actualStartAt = new Date();
  } else if (action === 'HOLD') {
    if (!['IN_PROGRESS', 'PARTIALLY_COMPLETED'].includes(order.status)) {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot hold order in ${order.status}`);
    }
    nextStatus = 'ON_HOLD';
  } else if (action === 'RESUME') {
    if (order.status !== 'ON_HOLD') {
      throw new UnprocessableError('INVALID_TRANSITION', `Cannot resume order in ${order.status}`);
    }
    nextStatus = d(order.completedQty.toString()).greaterThan(0) ? 'PARTIALLY_COMPLETED' : 'IN_PROGRESS';
  } else if (action === 'CANCEL') {
    if (d(order.completedQty.toString()).greaterThan(0)) {
      throw new UnprocessableError('INVALID_TRANSITION', 'Use reversal endpoint for orders with partial/full finished output');
    }
    nextStatus = 'CANCELLED';
    // Release active raw material reservations
    const activeRes = await tx.stockReservation.findMany({
      where: {
        organizationId: auth.organizationId,
        referenceType: 'PRODUCTION_ORDER',
        referenceId: order.id,
        status: 'ACTIVE',
      },
    });
    for (const r of activeRes) {
      await tx.stockBalance.updateMany({
        where: { organizationId: auth.organizationId, warehouseId: r.warehouseId, productId: r.productId },
        data: { reserved: { decrement: r.quantity } },
      });
      await tx.stockReservation.update({
        where: { id: r.id },
        data: { status: 'RELEASED' },
      });
    }
  }

  const updated = await tx.productionOrder.update({
    where: { id: order.id },
    data: { status: nextStatus, ...extraData },
  });

  await recordAudit(
    {
      organizationId: auth.organizationId,
      userId: auth.userId,
      entityType: 'ProductionOrder',
      entityId: order.id,
      action,
      beforeJson: { status: order.status },
      afterJson: { status: nextStatus },
    },
    tx
  );

  return updated;
}

export async function reserveProductionMaterials(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  orderId: string
) {
  const order = await lockProductionOrderForUpdate(tx, auth.organizationId, orderId);
  if (!order) throw new NotFoundError('ProductionOrder');
  assertMfgBranchScope(auth, order.branchId);
  if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
    throw new UnprocessableError('ORDER_ALREADY_COMPLETED', `Order is ${order.status}`);
  }

  const rawWh = order.rawMaterialWarehouseId ?? order.warehouseId;
  const sortedLines = [...order.materialLines].sort((a, b) => a.materialId.localeCompare(b.materialId));
  const reservations = [];

  for (const line of sortedLines) {
    const qtyToReserve = d(line.plannedQty.toString()).minus(line.reservedQty.toString()).minus(line.issuedQty.toString());
    if (qtyToReserve.lessThanOrEqualTo(0)) continue;

    const r = await reserveStock(tx, {
      organizationId: auth.organizationId,
      warehouseId: rawWh,
      productId: line.materialId,
      referenceType: 'PRODUCTION_ORDER',
      referenceId: order.id,
      quantity: qtyToReserve.toFixed(4),
    });
    if (r) {
      await tx.productionMaterialLine.update({
        where: { id: line.id },
        data: { reservedQty: { increment: qtyToReserve.toFixed(4) } },
      });
      reservations.push(r);
    }
  }
  return reservations;
}

export async function issueProductionMaterial(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  orderId: string,
  input: {
    materialId: string;
    quantity: string | number;
    movementKind?: 'ISSUE' | 'ADDITIONAL_ISSUE' | 'SUBSTITUTE';
    batchNumber?: string;
    reason?: string;
    idempotencyKey?: string;
  }
) {
  const orgId = auth.organizationId;
  const idemKey = input.idempotencyKey || `mo-iss:${orderId}:${crypto.randomUUID()}`;

  const existing = await tx.productionMaterialMovement.findUnique({
    where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey: idemKey } },
  });
  if (existing) return existing;

  const order = await lockProductionOrderForUpdate(tx, orgId, orderId);
  if (!order) throw new NotFoundError('ProductionOrder');
  assertMfgBranchScope(auth, order.branchId);
  if (!['APPROVED', 'IN_PROGRESS', 'PARTIALLY_COMPLETED', 'ON_HOLD'].includes(order.status)) {
    throw new UnprocessableError('INVALID_TRANSITION', `Order must be APPROVED or IN_PROGRESS to issue materials (current: ${order.status})`);
  }

  const qty = d(input.quantity);
  if (qty.lessThanOrEqualTo(0)) {
    throw new UnprocessableError('INVALID_AMOUNT', 'Quantity must be positive');
  }

  const rawWh = order.rawMaterialWarehouseId ?? order.warehouseId;
  const prod = await tx.product.findFirst({
    where: { id: input.materialId, organizationId: orgId },
    select: { id: true, name: true, purchasePrice: true },
  });
  if (!prod) throw new NotFoundError('Product');

  // Release any active StockReservation matching this material & order prior to applyStockMovement
  const res = await tx.stockReservation.findFirst({
    where: {
      organizationId: orgId,
      referenceType: 'PRODUCTION_ORDER',
      referenceId: order.id,
      warehouseId: rawWh,
      productId: input.materialId,
      status: 'ACTIVE',
    },
  });
  if (res) {
    const resQty = d(res.quantity.toString());
    const releaseQty = qty.greaterThan(resQty) ? resQty : qty;
    await tx.stockBalance.updateMany({
      where: { organizationId: orgId, warehouseId: rawWh, productId: input.materialId },
      data: { reserved: { decrement: releaseQty.toFixed(4) } },
    });
    const leftRes = resQty.minus(releaseQty);
    await tx.stockReservation.update({
      where: { id: res.id },
      data: { quantity: leftRes.toFixed(4), status: leftRes.lessThanOrEqualTo(0) ? 'FULFILLED' : 'ACTIVE' },
    });
  }

  const unitCost = d(prod.purchasePrice.toString());
  const totalCost = qty.times(unitCost);

  const stockMov = await applyStockMovement(tx, {
    organizationId: orgId,
    warehouseId: rawWh,
    productId: input.materialId,
    movementType: 'PRODUCTION_OUT',
    quantityDelta: `-${qty.toFixed(4)}`,
    unitCost: unitCost.toFixed(4),
    referenceType: 'PRODUCTION_ORDER',
    referenceId: order.id,
    idempotencyKey: `sm:${idemKey}`,
    batchNumber: input.batchNumber,
    notes: `${input.movementKind ?? 'ISSUE'} for ${order.orderNumber}`,
    createdById: auth.userId,
  });

  // Update matching ProductionMaterialLine or append if extra/substitute
  const line = order.materialLines.find(
    (l) => l.materialId === input.materialId || l.substituteMaterialId === input.materialId
  );
  if (line) {
    const resDec = d(line.reservedQty.toString());
    const decRes = qty.greaterThan(resDec) ? resDec : qty;
    await tx.productionMaterialLine.update({
      where: { id: line.id },
      data: {
        issuedQty: { increment: qty.toFixed(4) },
        consumedQty: { increment: qty.toFixed(4) },
        reservedQty: { decrement: decRes.toFixed(4) },
        unitCost: unitCost.toFixed(4),
        totalCost: { increment: totalCost.toFixed(4) },
        batchNumber: input.batchNumber ?? line.batchNumber,
      },
    });
  } else {
    await tx.productionMaterialLine.create({
      data: {
        organizationId: orgId,
        productionOrderId: order.id,
        materialId: input.materialId,
        plannedQty: '0',
        issuedQty: qty.toFixed(4),
        consumedQty: qty.toFixed(4),
        unitCost: unitCost.toFixed(4),
        totalCost: totalCost.toFixed(4),
        batchNumber: input.batchNumber ?? null,
      },
    });
  }

  let jeId: string | null = null;
  if (totalCost.greaterThan(0)) {
    const je = await postJournalByCodes(tx, {
      organizationId: orgId,
      branchId: order.branchId,
      description: `Material issue ${prod.name} for ${order.orderNumber}`,
      referenceType: 'PRODUCTION_MATERIAL_ISSUE',
      referenceId: order.id,
      idempotencyKey: `je:${idemKey}`,
      createdById: auth.userId,
      lines: [
        { code: '1320', debit: totalCost.toFixed(4), description: `WIP ${order.orderNumber}` },
        { code: '1310', credit: totalCost.toFixed(4), description: `Raw material ${prod.name}` },
      ],
    });
    jeId = je.id;
  }

  const movRec = await tx.productionMaterialMovement.create({
    data: {
      organizationId: orgId,
      productionOrderId: order.id,
      warehouseId: rawWh,
      materialId: input.materialId,
      movementKind: input.movementKind ?? 'ISSUE',
      quantity: qty.toFixed(4),
      unitCost: unitCost.toFixed(4),
      totalCost: totalCost.toFixed(4),
      batchNumber: input.batchNumber ?? null,
      reason: input.reason ?? null,
      stockMovementId: stockMov?.id ?? null,
      journalEntryId: jeId,
      idempotencyKey: idemKey,
      createdById: auth.userId,
    },
  });

  // Update cumulative order costs and auto-advance to IN_PROGRESS if APPROVED
  const newMatCost = d(order.materialCost.toString()).plus(totalCost);
  const nextTotalCost = newMatCost
    .plus(order.laborCost.toString())
    .plus(order.machineCost.toString())
    .plus(order.overheadCost.toString())
    .plus(order.additionalCost.toString());

  await tx.productionOrder.update({
    where: { id: order.id },
    data: {
      status: order.status === 'APPROVED' ? 'IN_PROGRESS' : order.status,
      actualStartAt: order.actualStartAt ?? new Date(),
      materialCost: newMatCost.toFixed(4),
      totalCost: nextTotalCost.toFixed(4),
    },
  });

  return movRec;
}

export async function returnProductionMaterial(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  orderId: string,
  input: {
    materialId: string;
    quantity: string | number;
    batchNumber?: string;
    reason?: string;
    idempotencyKey?: string;
  }
) {
  const orgId = auth.organizationId;
  const idemKey = input.idempotencyKey || `mo-ret:${orderId}:${crypto.randomUUID()}`;
  const existing = await tx.productionMaterialMovement.findUnique({
    where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey: idemKey } },
  });
  if (existing) return existing;

  const order = await lockProductionOrderForUpdate(tx, orgId, orderId);
  if (!order) throw new NotFoundError('ProductionOrder');
  assertMfgBranchScope(auth, order.branchId);
  if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
    throw new UnprocessableError('ORDER_ALREADY_COMPLETED', `Cannot return materials for order in ${order.status}`);
  }

  const qty = d(input.quantity);
  if (qty.lessThanOrEqualTo(0)) throw new UnprocessableError('INVALID_AMOUNT', 'Return quantity must be positive');

  const line = order.materialLines.find((l) => l.materialId === input.materialId);
  const netIssued = line ? d(line.issuedQty.toString()).minus(line.returnedQty.toString()) : d(0);
  if (!line || qty.greaterThan(netIssued)) {
    throw new UnprocessableError(
      'INSUFFICIENT_WIP_ISSUED',
      `Cannot return ${qty.toFixed(4)}; net issued is ${netIssued.toFixed(4)}`
    );
  }

  const rawWh = order.rawMaterialWarehouseId ?? order.warehouseId;
  const uCost = d(line.unitCost.toString());
  const totalCost = qty.times(uCost);

  const stockMov = await applyStockMovement(tx, {
    organizationId: orgId,
    warehouseId: rawWh,
    productId: input.materialId,
    movementType: 'RETURN_IN',
    quantityDelta: qty.toFixed(4),
    unitCost: uCost.toFixed(4),
    referenceType: 'PRODUCTION_RETURN',
    referenceId: order.id,
    idempotencyKey: `sm:${idemKey}`,
    batchNumber: input.batchNumber ?? line.batchNumber ?? undefined,
    notes: `Material return from ${order.orderNumber}`,
    createdById: auth.userId,
  });

  await tx.productionMaterialLine.update({
    where: { id: line.id },
    data: {
      returnedQty: { increment: qty.toFixed(4) },
      consumedQty: { decrement: qty.toFixed(4) },
      totalCost: { decrement: totalCost.toFixed(4) },
    },
  });

  let jeId: string | null = null;
  if (totalCost.greaterThan(0)) {
    const je = await postJournalByCodes(tx, {
      organizationId: orgId,
      branchId: order.branchId,
      description: `Material return from ${order.orderNumber}`,
      referenceType: 'PRODUCTION_MATERIAL_RETURN',
      referenceId: order.id,
      idempotencyKey: `je:${idemKey}`,
      createdById: auth.userId,
      lines: [
        { code: '1310', debit: totalCost.toFixed(4), description: `Returned material` },
        { code: '1320', credit: totalCost.toFixed(4), description: `WIP reduction ${order.orderNumber}` },
      ],
    });
    jeId = je.id;
  }

  const movRec = await tx.productionMaterialMovement.create({
    data: {
      organizationId: orgId,
      productionOrderId: order.id,
      warehouseId: rawWh,
      materialId: input.materialId,
      movementKind: 'RETURN',
      quantity: qty.toFixed(4),
      unitCost: uCost.toFixed(4),
      totalCost: totalCost.toFixed(4),
      batchNumber: input.batchNumber ?? line.batchNumber,
      reason: input.reason ?? 'Unused material returned to warehouse',
      stockMovementId: stockMov?.id ?? null,
      journalEntryId: jeId,
      idempotencyKey: idemKey,
      createdById: auth.userId,
    },
  });

  const newMatCost = d(order.materialCost.toString()).minus(totalCost);
  const clampedMat = newMatCost.isNegative() ? d(0) : newMatCost;
  const nextTotal = clampedMat
    .plus(order.laborCost.toString())
    .plus(order.machineCost.toString())
    .plus(order.overheadCost.toString())
    .plus(order.additionalCost.toString());

  await tx.productionOrder.update({
    where: { id: order.id },
    data: {
      materialCost: clampedMat.toFixed(4),
      totalCost: nextTotal.toFixed(4),
    },
  });

  return movRec;
}

export async function recordOutputWithQualityAndReceipt(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  orderId: string,
  input: {
    outputQty: string | number;
    scrapQty?: string | number;
    batchNumber?: string;
    serialNumber?: string;
    expiryDate?: string;
    qcDecision?: 'PENDING_QC' | 'PASSED' | 'FAILED' | 'REWORK';
    defectCategory?: string;
    laborCost?: string | number;
    machineCost?: string | number;
    overheadCost?: string | number;
    additionalCost?: string | number;
    notes?: string;
    idempotencyKey?: string;
  }
) {
  const orgId = auth.organizationId;
  const idemKey = input.idempotencyKey || `mo-out:${orderId}:${crypto.randomUUID()}`;
  const existing = await tx.productionOutput.findUnique({
    where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey: idemKey } },
  });
  if (existing) return existing;

  const order = await lockProductionOrderForUpdate(tx, orgId, orderId);
  if (!order) throw new NotFoundError('ProductionOrder');
  assertMfgBranchScope(auth, order.branchId);
  if (!['APPROVED', 'IN_PROGRESS', 'PARTIALLY_COMPLETED'].includes(order.status)) {
    throw new UnprocessableError('INVALID_TRANSITION', `Cannot record output for order in ${order.status}`);
  }

  const outQty = d(input.outputQty);
  const scrapQty = d(input.scrapQty ?? 0);
  if (outQty.isNegative() || scrapQty.isNegative() || outQty.plus(scrapQty).isZero()) {
    throw new UnprocessableError('INVALID_AMOUNT', 'Output or scrap quantity must be positive');
  }

  const settings = await tx.manufacturingSettings.findUnique({ where: { organizationId: orgId } });
  const requireQc = settings?.requireQcBeforeReceipt ?? true;
  const qcStatus = input.qcDecision ?? (requireQc ? 'PENDING_QC' : 'PASSED');

  // Auto-issue BOM proportional materials if order had no prior manual issues (supports simple workshop flow seamlessly!)
  const totalIssuedAcrossLines = order.materialLines.reduce(
    (s, l) => s.plus(d(l.issuedQty.toString()).minus(l.returnedQty.toString())),
    d(0)
  );
  let dynamicMatCost = d(order.materialCost.toString());
  const rawWh = order.rawMaterialWarehouseId ?? order.warehouseId;

  if (totalIssuedAcrossLines.isZero() && order.materialLines.length > 0) {
    const fraction = outQty.plus(scrapQty).div(d(order.plannedQty.toString()));
    const sorted = [...order.materialLines].sort((a, b) => a.materialId.localeCompare(b.materialId));
    for (let i = 0; i < sorted.length; i++) {
      const ml = sorted[i];
      const consumeQty = d(ml.plannedQty.toString()).times(fraction);
      if (consumeQty.lessThanOrEqualTo(0)) continue;
      const prod = await tx.product.findUnique({ where: { id: ml.materialId }, select: { purchasePrice: true } });
      const uCost = d(prod?.purchasePrice.toString() ?? '0');
      const lineCost = consumeQty.times(uCost);
      dynamicMatCost = dynamicMatCost.plus(lineCost);

      await applyStockMovement(tx, {
        organizationId: orgId,
        warehouseId: rawWh,
        productId: ml.materialId,
        movementType: 'PRODUCTION_OUT',
        quantityDelta: `-${consumeQty.toFixed(4)}`,
        unitCost: uCost.toFixed(4),
        referenceType: 'PRODUCTION_ORDER',
        referenceId: order.id,
        idempotencyKey: `auto-iss:${idemKey}:${i}`,
        createdById: auth.userId,
      });

      await tx.productionMaterialLine.update({
        where: { id: ml.id },
        data: {
          issuedQty: { increment: consumeQty.toFixed(4) },
          consumedQty: { increment: consumeQty.toFixed(4) },
          unitCost: uCost.toFixed(4),
          totalCost: { increment: lineCost.toFixed(4) },
        },
      });
    }
    if (dynamicMatCost.greaterThan(order.materialCost.toString())) {
      const deltaMat = dynamicMatCost.minus(order.materialCost.toString());
      await postJournalByCodes(tx, {
        organizationId: orgId,
        branchId: order.branchId,
        description: `Auto material issue for ${order.orderNumber}`,
        referenceType: 'PRODUCTION_MATERIAL_ISSUE',
        referenceId: order.id,
        idempotencyKey: `je:auto-iss:${idemKey}`,
        createdById: auth.userId,
        lines: [
          { code: '1320', debit: deltaMat.toFixed(4) },
          { code: '1310', credit: deltaMat.toFixed(4) },
        ],
      });
    }
  }

  // Add incremental labor, machine, overhead & additional costs
  const addLabor = d(input.laborCost ?? 0);
  const addMachine = d(input.machineCost ?? 0);
  const addOverhead = d(input.overheadCost ?? 0);
  const addOther = d(input.additionalCost ?? 0);

  const newLabor = d(order.laborCost.toString()).plus(addLabor);
  const newMachine = d(order.machineCost.toString()).plus(addMachine);
  const newOverhead = d(order.overheadCost.toString()).plus(addOverhead);
  const newAdditional = d(order.additionalCost.toString()).plus(addOther);

  const conversionAdd = addLabor.plus(addMachine).plus(addOverhead).plus(addOther);
  if (conversionAdd.greaterThan(0)) {
    const convJe = await postJournalByCodes(tx, {
      organizationId: orgId,
      branchId: order.branchId,
      description: `Conversion & overhead absorption ${order.orderNumber}`,
      referenceType: 'PRODUCTION_COST_ALLOCATION',
      referenceId: order.id,
      idempotencyKey: `je:conv:${idemKey}`,
      createdById: auth.userId,
      lines: [
        { code: '1320', debit: conversionAdd.toFixed(4), description: `WIP conversion ${order.orderNumber}` },
        { code: '5120', credit: conversionAdd.toFixed(4), description: `Labor/Machine/Overhead absorbed` },
      ],
    });
    for (const [cType, amt] of [
      ['LABOR', addLabor],
      ['MACHINE', addMachine],
      ['OVERHEAD', addOverhead],
      ['ADDITIONAL', addOther],
    ] as const) {
      if (amt.greaterThan(0)) {
        await tx.productionCostAllocation.create({
          data: {
            organizationId: orgId,
            productionOrderId: order.id,
            costType: cType,
            description: `${cType} allocation on output ${order.orderNumber}`,
            amount: amt.toFixed(4),
            journalEntryId: convJe.id,
            idempotencyKey: `pca:${idemKey}:${cType}`,
            createdById: auth.userId,
          },
        });
      }
    }
  }

  const totalOrderAccumCost = dynamicMatCost.plus(newLabor).plus(newMachine).plus(newOverhead).plus(newAdditional);
  const targetWh = order.targetWarehouseId ?? order.warehouseId;
  const acceptedQty = qcStatus === 'PASSED' ? outQty : d(0);
  const rejectedQty = qcStatus === 'FAILED' || qcStatus === 'REWORK' ? outQty : d(0);

  const plannedNum = d(order.plannedQty.toString());
  const prevAccepted = d(order.completedQty.toString());
  const totalAcceptedAll = prevAccepted.plus(acceptedQty);

  const summary = computeProductionCostSummary({
    materialCost: dynamicMatCost.toFixed(4),
    laborCost: newLabor.toFixed(4),
    machineCost: newMachine.toFixed(4),
    overheadCost: newOverhead.toFixed(4),
    additionalCost: newAdditional.toFixed(4),
    acceptedQty: totalAcceptedAll.greaterThan(0) ? totalAcceptedAll.toFixed(4) : plannedNum.toFixed(4),
  });

  const batchUnitCost = d(summary.unitCost);
  const batchNo = input.batchNumber?.trim() || `${order.orderNumber}-B${order.outputs.length + 1}`;

  // Record scrap journal BEFORE FG receipt so FG receipt never over-absorbs already written-off scrap WIP
  if (scrapQty.greaterThan(0)) {
    const scrapEstCost = scrapQty.times(batchUnitCost.greaterThan(0) ? batchUnitCost : d(order.bom.product.purchasePrice.toString() ?? '0'));
    if (scrapEstCost.greaterThan(0)) {
      await postJournalByCodes(tx, {
        organizationId: orgId,
        branchId: order.branchId,
        description: `Scrap write-off on ${order.orderNumber}`,
        referenceType: 'PRODUCTION_SCRAP',
        referenceId: order.id,
        idempotencyKey: `je:scrap:${idemKey}`,
        createdById: auth.userId,
        lines: [
          { code: '5410', debit: scrapEstCost.toFixed(4), description: `Scrap loss ${order.orderNumber}` },
          { code: '1320', credit: scrapEstCost.toFixed(4), description: `WIP scrap ${order.orderNumber}` },
        ],
      });
    }
  }

  const batchTotalCost =
    qcStatus === 'PASSED' && acceptedQty.greaterThan(0)
      ? await computeFgWipRelease(tx, {
          organizationId: orgId,
          orderId: order.id,
          totalOrderCost: summary.totalCost,
          plannedQty: plannedNum.toFixed(4),
          newAcceptedTotal: totalAcceptedAll.toFixed(4),
        })
      : d(0);

  let fgStockMovId: string | null = null;
  let fgJeId: string | null = null;

  // Receive finished goods into target warehouse ONLY if QC PASSED!
  if (qcStatus === 'PASSED' && acceptedQty.greaterThan(0)) {
    const sm = await applyStockMovement(tx, {
      organizationId: orgId,
      warehouseId: targetWh,
      productId: order.bom.productId,
      variantId: order.variantId,
      movementType: 'PRODUCTION_IN',
      quantityDelta: acceptedQty.toFixed(4),
      unitCost: batchUnitCost.toFixed(4),
      referenceType: 'PRODUCTION_ORDER',
      referenceId: order.id,
      idempotencyKey: `sm:fg:${idemKey}`,
      batchNumber: batchNo,
      serialNumber: input.serialNumber,
      expiresAt: input.expiryDate ? new Date(input.expiryDate) : undefined,
      notes: `Finished output ${order.orderNumber}`,
      createdById: auth.userId,
    });
    fgStockMovId = sm?.id ?? null;

    await tx.stockBatch.upsert({
      where: {
        organizationId_warehouseId_productId_batchNumber: {
          organizationId: orgId,
          warehouseId: targetWh,
          productId: order.bom.productId,
          batchNumber: batchNo,
        },
      },
      create: {
        organizationId: orgId,
        warehouseId: targetWh,
        productId: order.bom.productId,
        variantId: order.variantId,
        batchNumber: batchNo,
        manufactureDate: new Date(),
        expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
        qtyReceived: acceptedQty.toFixed(4),
        qtyRemaining: acceptedQty.toFixed(4),
      },
      update: {
        qtyReceived: { increment: acceptedQty.toFixed(4) },
        qtyRemaining: { increment: acceptedQty.toFixed(4) },
      },
    });

    if (input.serialNumber) {
      await tx.serialNumber.create({
        data: {
          organizationId: orgId,
          warehouseId: targetWh,
          productId: order.bom.productId,
          variantId: order.variantId,
          serialNumber: input.serialNumber,
          batchNumber: batchNo,
          status: 'IN_STOCK',
        },
      });
    }

    if (batchTotalCost.greaterThan(0)) {
      const je = await postJournalByCodes(tx, {
        organizationId: orgId,
        branchId: order.branchId,
        description: `Finished goods receipt ${order.orderNumber} (${batchNo})`,
        referenceType: 'PRODUCTION_FG_RECEIPT',
        referenceId: order.id,
        idempotencyKey: `je:fg:${idemKey}`,
        createdById: auth.userId,
        lines: [
          { code: '1310', debit: batchTotalCost.toFixed(4), description: `FG ${order.bom.product.name}` },
          { code: '1320', credit: batchTotalCost.toFixed(4), description: `Clear WIP ${order.orderNumber}` },
        ],
      });
      fgJeId = je.id;
    }
  }

  const outputRec = await tx.productionOutput.create({
    data: {
      organizationId: orgId,
      productionOrderId: order.id,
      warehouseId: targetWh,
      productId: order.bom.productId,
      variantId: order.variantId,
      outputQty: outQty.toFixed(4),
      acceptedQty: acceptedQty.toFixed(4),
      rejectedQty: rejectedQty.toFixed(4),
      scrapQty: scrapQty.toFixed(4),
      batchNumber: batchNo,
      serialNumber: input.serialNumber ?? null,
      expiryDate: input.expiryDate ? new Date(input.expiryDate) : null,
      qualityStatus: qcStatus,
      unitCost: batchUnitCost.toFixed(4),
      totalCost: batchTotalCost.toFixed(4),
      stockMovementId: fgStockMovId,
      journalEntryId: fgJeId,
      idempotencyKey: idemKey,
      createdById: auth.userId,
    },
  });

  if (qcStatus !== 'PENDING_QC') {
    await tx.qualityInspection.create({
      data: {
        organizationId: orgId,
        branchId: order.branchId,
        productionOrderId: order.id,
        productionOutputId: outputRec.id,
        warehouseId: targetWh,
        productId: order.bom.productId,
        batchNumber: batchNo,
        inspectionType: 'FINISHED_GOODS',
        status: qcStatus,
        defectCategory: input.defectCategory ?? null,
        inspectedQty: outQty.toFixed(4),
        passedQty: acceptedQty.toFixed(4),
        failedQty: rejectedQty.toFixed(4),
        inspectorId: auth.userId,
        notes: input.notes ?? null,
      },
    });
  }

  const nextScrap = d(order.scrapQty.toString()).plus(scrapQty);
  const isCompleted = totalAcceptedAll.greaterThanOrEqualTo(plannedNum);
  const nextStatus = isCompleted
    ? 'COMPLETED'
    : totalAcceptedAll.greaterThan(0)
      ? 'PARTIALLY_COMPLETED'
      : 'IN_PROGRESS';

  await tx.productionOrder.update({
    where: { id: order.id },
    data: {
      completedQty: totalAcceptedAll.toFixed(4),
      scrapQty: nextScrap.toFixed(4),
      materialCost: dynamicMatCost.toFixed(4),
      laborCost: newLabor.toFixed(4),
      machineCost: newMachine.toFixed(4),
      overheadCost: newOverhead.toFixed(4),
      additionalCost: newAdditional.toFixed(4),
      totalCost: totalOrderAccumCost.toFixed(4),
      unitCost: batchUnitCost.toFixed(4),
      status: nextStatus,
      actualStartAt: order.actualStartAt ?? new Date(),
      actualEndAt: isCompleted ? new Date() : order.actualEndAt,
    },
  });

  await recordAudit(
    {
      organizationId: orgId,
      userId: auth.userId,
      entityType: 'ProductionOutput',
      entityId: outputRec.id,
      action: qcStatus === 'PASSED' ? 'RECEIVE_FINISHED_GOODS' : 'RECORD_OUTPUT_QC',
      afterJson: { orderNumber: order.orderNumber, batchNo, acceptedQty: acceptedQty.toFixed(4), qcStatus },
    },
    tx
  );

  return outputRec;
}

export async function inspectQualityAndReleaseOutput(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  input: {
    productionOrderId?: string | null;
    productionOutputId?: string | null;
    warehouseId?: string | null;
    productId: string;
    batchNumber?: string | null;
    inspectionType: 'INCOMING' | 'IN_PROCESS' | 'FINISHED_GOODS';
    status: 'PASSED' | 'FAILED' | 'REWORK';
    inspectedQty: string | number;
    passedQty?: string | number;
    failedQty?: string | number;
    defectCategory?: string;
    checklist?: Array<{ item: string; passed: boolean; note?: string }>;
    notes?: string;
    attachmentUrl?: string;
  }
) {
  const orgId = auth.organizationId;
  const inspQty = d(input.inspectedQty);
  const passQty = input.status === 'PASSED' ? d(input.passedQty ?? inspQty) : d(input.passedQty ?? 0);
  const failQty = input.status === 'PASSED' ? d(input.failedQty ?? 0) : d(input.failedQty ?? inspQty.minus(passQty));

  if (input.productionOutputId) {
    const out = await tx.productionOutput.findFirst({
      where: { id: input.productionOutputId, organizationId: orgId },
      include: { productionOrder: { include: { bom: { include: { product: true } }, outputs: true } } },
    });
    if (!out) throw new NotFoundError('ProductionOutput');
    if (out.qualityStatus === 'PASSED' && out.stockMovementId) {
      throw new ConflictError('INVALID_TRANSITION', 'Output already passed QC and received to warehouse');
    }

    const ord = out.productionOrder;
    assertMfgBranchScope(auth, ord.branchId);

    let stockMovId = out.stockMovementId;
    let jeId = out.journalEntryId;

    if (input.status === 'PASSED' && passQty.greaterThan(0)) {
      const newAccepted = d(ord.completedQty.toString()).plus(passQty);
      const unitCost = newAccepted.greaterThan(0)
        ? d(ord.totalCost.toString()).div(newAccepted)
        : d(0);
      const totalCost = await computeFgWipRelease(tx, {
        organizationId: orgId,
        orderId: ord.id,
        totalOrderCost: ord.totalCost.toString(),
        plannedQty: ord.plannedQty.toString(),
        newAcceptedTotal: newAccepted.toFixed(4),
      });

      const sm = await applyStockMovement(tx, {
        organizationId: orgId,
        warehouseId: out.warehouseId,
        productId: out.productId,
        variantId: out.variantId,
        movementType: 'PRODUCTION_IN',
        quantityDelta: passQty.toFixed(4),
        unitCost: unitCost.toFixed(4),
        referenceType: 'PRODUCTION_ORDER',
        referenceId: ord.id,
        idempotencyKey: `sm:qc-pass:${out.id}`,
        batchNumber: out.batchNumber ?? undefined,
        notes: `QC Passed receipt ${ord.orderNumber}`,
        createdById: auth.userId,
      });
      stockMovId = sm?.id ?? null;

      if (out.batchNumber) {
        await tx.stockBatch.upsert({
          where: {
            organizationId_warehouseId_productId_batchNumber: {
              organizationId: orgId,
              warehouseId: out.warehouseId,
              productId: out.productId,
              batchNumber: out.batchNumber,
            },
          },
          create: {
            organizationId: orgId,
            warehouseId: out.warehouseId,
            productId: out.productId,
            variantId: out.variantId,
            batchNumber: out.batchNumber,
            manufactureDate: new Date(),
            expiryDate: out.expiryDate,
            qtyReceived: passQty.toFixed(4),
            qtyRemaining: passQty.toFixed(4),
          },
          update: {
            qtyReceived: { increment: passQty.toFixed(4) },
            qtyRemaining: { increment: passQty.toFixed(4) },
          },
        });
      }

      if (totalCost.greaterThan(0)) {
        const je = await postJournalByCodes(tx, {
          organizationId: orgId,
          branchId: ord.branchId,
          description: `QC Passed FG receipt ${ord.orderNumber}`,
          referenceType: 'PRODUCTION_FG_RECEIPT',
          referenceId: ord.id,
          idempotencyKey: `je:qc-pass:${out.id}`,
          createdById: auth.userId,
          lines: [
            { code: '1310', debit: totalCost.toFixed(4) },
            { code: '1320', credit: totalCost.toFixed(4) },
          ],
        });
        jeId = je.id;
      }

      const done = newAccepted.greaterThanOrEqualTo(d(ord.plannedQty.toString()));
      await tx.productionOrder.update({
        where: { id: ord.id },
        data: {
          completedQty: newAccepted.toFixed(4),
          unitCost: unitCost.toFixed(4),
          status: done ? 'COMPLETED' : 'PARTIALLY_COMPLETED',
          actualEndAt: done ? new Date() : ord.actualEndAt,
        },
      });

      await tx.productionOutput.update({
        where: { id: out.id },
        data: {
          qualityStatus: 'PASSED',
          acceptedQty: passQty.toFixed(4),
          rejectedQty: failQty.toFixed(4),
          unitCost: unitCost.toFixed(4),
          totalCost: totalCost.toFixed(4),
          stockMovementId: stockMovId,
          journalEntryId: jeId,
        },
      });
    } else {
      // FAILED or REWORK -> NEVER receive into sellable warehouse!
      await tx.productionOutput.update({
        where: { id: out.id },
        data: {
          qualityStatus: input.status,
          acceptedQty: '0',
          rejectedQty: failQty.toFixed(4),
        },
      });
    }
  }

  return tx.qualityInspection.create({
    data: {
      organizationId: orgId,
      branchId: auth.branchId ?? null,
      productionOrderId: input.productionOrderId ?? null,
      productionOutputId: input.productionOutputId ?? null,
      warehouseId: input.warehouseId ?? null,
      productId: input.productId,
      batchNumber: input.batchNumber ?? null,
      inspectionType: input.inspectionType,
      checklistJson: input.checklist ?? [],
      status: input.status,
      defectCategory: input.defectCategory ?? null,
      inspectedQty: inspQty.toFixed(4),
      passedQty: passQty.toFixed(4),
      failedQty: failQty.toFixed(4),
      inspectorId: auth.userId,
      notes: input.notes ?? null,
      attachmentUrl: input.attachmentUrl ?? null,
    },
  });
}

export async function reverseProductionOrderExecution(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  orderId: string,
  reason: string
) {
  const orgId = auth.organizationId;
  const order = await lockProductionOrderForUpdate(tx, orgId, orderId);
  if (!order) throw new NotFoundError('ProductionOrder');
  assertMfgBranchScope(auth, order.branchId);
  if (order.status === 'CANCELLED') {
    throw new ConflictError('ALREADY_REVERSED', 'Production order is already cancelled/reversed');
  }

  // Reverse FG receipt stock movements & restock net issued raw materials
  for (const out of order.outputs) {
    if (out.stockMovementId && d(out.acceptedQty.toString()).greaterThan(0)) {
      await applyStockMovement(tx, {
        organizationId: orgId,
        warehouseId: out.warehouseId,
        productId: out.productId,
        variantId: out.variantId,
        movementType: 'ADJUSTMENT',
        quantityDelta: `-${out.acceptedQty.toString()}`,
        unitCost: out.unitCost.toString(),
        referenceType: 'PRODUCTION_REVERSAL',
        referenceId: order.id,
        idempotencyKey: `sm:mo-rev-fg:${out.id}`,
        batchNumber: out.batchNumber ?? undefined,
        notes: `Reversal of ${order.orderNumber}: ${reason}`,
        createdById: auth.userId,
      });
    }
  }

  // Restore exact net issued raw/substitute materials from StockMovement ledger (accurate even for substitutes!)
  const matMovements = await tx.stockMovement.findMany({
    where: {
      organizationId: orgId,
      referenceType: 'PRODUCTION_ORDER',
      referenceId: order.id,
      movementType: { in: ['PRODUCTION_OUT', 'RETURN_IN'] },
    },
  });
  const netIssuedByWhProd = new Map<string, { warehouseId: string; productId: string; netOut: ReturnType<typeof d>; unitCost: ReturnType<typeof d> }>();
  for (const sm of matMovements) {
    const key = `${sm.warehouseId}:${sm.productId}`;
    const cur = netIssuedByWhProd.get(key) ?? {
      warehouseId: sm.warehouseId,
      productId: sm.productId,
      netOut: d(0),
      unitCost: d(sm.unitCost.toString()),
    };
    // PRODUCTION_OUT has negative quantityDelta, RETURN_IN has positive quantityDelta -> negate to get net consumed
    cur.netOut = cur.netOut.minus(sm.quantityDelta.toString());
    netIssuedByWhProd.set(key, cur);
  }
  let revIdx = 0;
  for (const entry of netIssuedByWhProd.values()) {
    if (entry.netOut.greaterThan(0)) {
      await applyStockMovement(tx, {
        organizationId: orgId,
        warehouseId: entry.warehouseId,
        productId: entry.productId,
        movementType: 'RETURN_IN',
        quantityDelta: entry.netOut.toFixed(4),
        unitCost: entry.unitCost.toFixed(4),
        referenceType: 'PRODUCTION_REVERSAL',
        referenceId: order.id,
        idempotencyKey: `sm:mo-rev-mat:${order.id}:${revIdx++}`,
        notes: `Material restored on reversal of ${order.orderNumber}`,
        createdById: auth.userId,
      });
    }
  }

  // Reverse all POSTED JournalEntries linked to this ProductionOrder
  const linkedJes = await tx.journalEntry.findMany({
    where: {
      organizationId: orgId,
      referenceId: order.id,
      status: 'POSTED',
      referenceType: {
        in: [
          'PRODUCTION_MATERIAL_ISSUE',
          'PRODUCTION_MATERIAL_RETURN',
          'PRODUCTION_COST_ALLOCATION',
          'PRODUCTION_FG_RECEIPT',
          'PRODUCTION_SCRAP',
        ],
      },
    },
  });
  for (const je of linkedJes) {
    await reversePostedJournalEntry(tx, auth, je.id, `Reversal of ${order.orderNumber}: ${reason}`);
  }

  const updated = await tx.productionOrder.update({
    where: { id: order.id },
    data: { status: 'CANCELLED' },
  });

  await recordAudit(
    {
      organizationId: orgId,
      userId: auth.userId,
      entityType: 'ProductionOrder',
      entityId: order.id,
      action: 'REVERSE',
      afterJson: { reason, reversedJournals: linkedJes.length },
    },
    tx
  );

  return updated;
}
