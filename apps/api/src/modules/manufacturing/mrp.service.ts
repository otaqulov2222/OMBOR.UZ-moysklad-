import { Prisma } from '@prisma/client';
import { computeBomRequirements, computeNetMrpRequirement, d } from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { assertMfgBranchScope, buildMfgBranchWhere } from './bom.service.js';

export async function executeMrpRun(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  input: { warehouseId?: string | null; branchId?: string | null; notes?: string }
) {
  const orgId = auth.organizationId;
  if (input.branchId) assertMfgBranchScope(auth, input.branchId);

  const orders = await tx.productionOrder.findMany({
    where: {
      organizationId: orgId,
      status: { in: ['DRAFT', 'PLANNED', 'APPROVED', 'IN_PROGRESS', 'PARTIALLY_COMPLETED'] },
      AND: [buildMfgBranchWhere(auth)],
      ...(input.warehouseId ? { OR: [{ warehouseId: input.warehouseId }, { rawMaterialWarehouseId: input.warehouseId }] } : {}),
    },
    include: {
      bom: { include: { items: true } },
      materialLines: true,
    },
  });

  const grossByMaterial = new Map<string, ReturnType<typeof d>>();

  // Expand all active production orders recursively for subassembly BOMs (up to 4 levels safely)
  const expandBom = async (bomId: string, qtyNeeded: ReturnType<typeof d>, depth: number) => {
    if (depth > 4 || qtyNeeded.lessThanOrEqualTo(0)) return;
    const bom = await tx.billOfMaterials.findFirst({
      where: { id: bomId, organizationId: orgId },
      include: { items: true },
    });
    if (!bom) return;
    const reqs = computeBomRequirements({
      bomOutputQty: bom.outputQty.toString(),
      plannedQty: qtyNeeded.toFixed(4),
      items: bom.items.map((i) => ({
        materialId: i.materialId,
        quantity: i.quantity.toString(),
        scrapPct: i.scrapPct.toString(),
      })),
    });
    for (let idx = 0; idx < bom.items.length; idx++) {
      const item = bom.items[idx];
      const req = d(reqs[idx].totalRequiredQty);
      grossByMaterial.set(item.materialId, (grossByMaterial.get(item.materialId) ?? d(0)).plus(req));
      if (item.subBomId) {
        await expandBom(item.subBomId, req, depth + 1);
      }
    }
  };

  for (const ord of orders) {
    const remainingOut = d(ord.plannedQty.toString()).minus(ord.completedQty.toString()).minus(ord.scrapQty.toString());
    if (remainingOut.lessThanOrEqualTo(0)) continue;

    if (ord.materialLines.length > 0) {
      const completionFactor = remainingOut.div(d(ord.plannedQty.toString()));
      for (const line of ord.materialLines) {
        const netLeftToIssue = d(line.plannedQty.toString()).minus(line.issuedQty.toString()).plus(line.returnedQty.toString());
        const effectiveGross = netLeftToIssue.greaterThan(0)
          ? netLeftToIssue
          : d(line.plannedQty.toString()).times(completionFactor);
        if (effectiveGross.greaterThan(0)) {
          grossByMaterial.set(
            line.materialId,
            (grossByMaterial.get(line.materialId) ?? d(0)).plus(effectiveGross)
          );
        }
      }
    } else {
      await expandBom(ord.bomId, remainingOut, 1);
    }
  }

  const materialIds = [...grossByMaterial.keys()];
  const [products, balances, openPoItems] = await Promise.all([
    tx.product.findMany({
      where: { organizationId: orgId, id: { in: materialIds } },
      select: { id: true, name: true, sku: true, minStock: true, reorderPoint: true },
    }),
    tx.stockBalance.findMany({
      where: {
        organizationId: orgId,
        productId: { in: materialIds },
        ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
      },
    }),
    tx.purchaseOrderItem.findMany({
      where: {
        productId: { in: materialIds },
        purchaseOrder: {
          organizationId: orgId,
          status: { in: ['APPROVED', 'SENT_TO_SUPPLIER', 'PARTIALLY_RECEIVED'] },
          ...(input.warehouseId ? { warehouseId: input.warehouseId } : {}),
        },
      },
      select: { productId: true, orderedQty: true, receivedQty: true },
    }),
  ]);

  const prodMap = new Map(products.map((p) => [p.id, p]));
  const onHandMap = new Map<string, ReturnType<typeof d>>();
  const reservedMap = new Map<string, ReturnType<typeof d>>();
  for (const b of balances) {
    onHandMap.set(b.productId, (onHandMap.get(b.productId) ?? d(0)).plus(b.onHand.toString()));
    reservedMap.set(b.productId, (reservedMap.get(b.productId) ?? d(0)).plus(b.reserved.toString()));
  }

  const incomingMap = new Map<string, ReturnType<typeof d>>();
  for (const poi of openPoItems) {
    const left = d(poi.orderedQty.toString()).minus(poi.receivedQty.toString());
    if (left.greaterThan(0)) {
      incomingMap.set(poi.productId, (incomingMap.get(poi.productId) ?? d(0)).plus(left));
    }
  }

  // Check if a material itself has an active approved BOM (to classify PRODUCTION vs PURCHASE suggestion)
  const subBoms = await tx.billOfMaterials.findMany({
    where: { organizationId: orgId, productId: { in: materialIds }, isActive: true, status: 'APPROVED' },
    select: { productId: true },
  });
  const manufacturableSet = new Set(subBoms.map((b) => b.productId));

  const runNumber = await nextDocumentNumber(tx, orgId, 'MRP_RUN', 'MRP');
  const linesToCreate: Array<{
    organizationId: string;
    materialId: string;
    grossRequirement: string;
    availableStock: string;
    reservedStock: string;
    confirmedIncoming: string;
    safetyStock: string;
    minOrderQty: string;
    netRequirement: string;
    suggestionType: string;
    suggestedQty: string;
  }> = [];

  for (const matId of materialIds) {
    const gross = grossByMaterial.get(matId)!;
    const prod = prodMap.get(matId);
    const onHand = onHandMap.get(matId) ?? d(0);
    const reserved = reservedMap.get(matId) ?? d(0);
    const incoming = incomingMap.get(matId) ?? d(0);
    const safety = d(prod?.minStock?.toString() ?? '0');

    const calc = computeNetMrpRequirement({
      grossRequirement: gross.toFixed(4),
      onHandStock: onHand.toFixed(4),
      reservedStock: reserved.toFixed(4),
      confirmedIncoming: incoming.toFixed(4),
      safetyStock: safety.toFixed(4),
    });

    linesToCreate.push({
      organizationId: orgId,
      materialId: matId,
      grossRequirement: gross.toFixed(4),
      availableStock: calc.availableStock,
      reservedStock: reserved.toFixed(4),
      confirmedIncoming: incoming.toFixed(4),
      safetyStock: safety.toFixed(4),
      minOrderQty: '0.0000',
      netRequirement: calc.netRequirement,
      suggestionType: !calc.hasShortage
        ? 'OK'
        : manufacturableSet.has(matId)
          ? 'PRODUCTION'
          : 'PURCHASE',
      suggestedQty: calc.suggestedQty,
    });
  }

  const run = await tx.mrpRun.create({
    data: {
      organizationId: orgId,
      runNumber,
      branchId: input.branchId ?? auth.branchId ?? null,
      warehouseId: input.warehouseId ?? null,
      notes: input.notes?.trim() || null,
      createdById: auth.userId,
      lines: { create: linesToCreate },
    },
    include: { lines: true },
  });

  await recordAudit(
    {
      organizationId: orgId,
      userId: auth.userId,
      entityType: 'MrpRun',
      entityId: run.id,
      action: 'CREATE',
      afterJson: { runNumber, linesCount: run.lines.length },
    },
    tx
  );

  return run;
}

export async function createPurchaseRequestFromMrp(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  mrpRunId: string,
  warehouseId: string
) {
  const orgId = auth.organizationId;
  const run = await tx.mrpRun.findFirst({
    where: { id: mrpRunId, organizationId: orgId },
    include: { lines: true },
  });
  if (!run) throw new NotFoundError('MrpRun');
  assertMfgBranchScope(auth, run.branchId);

  const wh = await tx.warehouse.findFirst({
    where: { id: warehouseId, organizationId: orgId },
    select: { id: true },
  });
  if (!wh) throw new NotFoundError('Warehouse');

  const shortages = run.lines.filter(
    (l) => l.suggestionType === 'PURCHASE' && d(l.suggestedQty.toString()).greaterThan(0) && !l.linkedPurchaseRequestId
  );
  if (shortages.length === 0) {
    throw new UnprocessableError('NO_MRP_SHORTAGES', 'No unlinked purchase shortages available in this MRP run');
  }

  const requestNumber = await nextDocumentNumber(tx, orgId, 'PURCHASE_REQUEST', 'PR');
  const pr = await tx.purchaseRequest.create({
    data: {
      organizationId: orgId,
      requestNumber,
      requesterId: auth.userId,
      warehouseId,
      priority: 'HIGH',
      status: 'DRAFT',
      reason: `MRP Replenishment ${run.runNumber}`,
      notes: `Generated from MRP Run ${run.runNumber}`,
      items: {
        create: shortages.map((s) => ({
          productId: s.materialId,
          quantity: s.suggestedQty,
          notes: `MRP Net Requirement: ${s.netRequirement.toString()}`,
        })),
      },
    },
    include: { items: true },
  });

  await tx.mrpLine.updateMany({
    where: { id: { in: shortages.map((s) => s.id) } },
    data: { linkedPurchaseRequestId: pr.id },
  });

  await recordAudit(
    {
      organizationId: orgId,
      userId: auth.userId,
      entityType: 'MrpRun',
      entityId: run.id,
      action: 'CREATE_PR',
      afterJson: { purchaseRequestId: pr.id, requestNumber: pr.requestNumber, itemsCount: shortages.length },
    },
    tx
  );

  return pr;
}
