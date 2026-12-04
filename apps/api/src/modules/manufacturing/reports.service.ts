import { d } from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { prisma } from '../../lib/prisma.js';
import { buildMfgBranchWhere, isOrgWideMfgAdmin } from './bom.service.js';

export interface MfgFilter {
  from?: string;
  to?: string;
  branchId?: string;
  warehouseId?: string;
  productId?: string;
  status?: string;
  orderId?: string;
}

function buildOrderWhere(auth: AuthContext, filter: MfgFilter) {
  const orgId = auth.organizationId;
  const branchWhere = filter.branchId
    ? auth.branchId && !isOrgWideMfgAdmin(auth) && filter.branchId !== auth.branchId
      ? { branchId: '00000000-0000-0000-0000-000000000000' }
      : { branchId: filter.branchId }
    : buildMfgBranchWhere(auth);

  return {
    organizationId: orgId,
    AND: [branchWhere],
    ...(filter.warehouseId ? { warehouseId: filter.warehouseId } : {}),
    ...(filter.status ? { status: filter.status } : {}),
    ...(filter.orderId ? { id: filter.orderId } : {}),
    ...(filter.productId ? { bom: { productId: filter.productId } } : {}),
    ...(filter.from || filter.to
      ? {
          createdAt: {
            ...(filter.from ? { gte: new Date(filter.from) } : {}),
            ...(filter.to ? { lte: new Date(filter.to) } : {}),
          },
        }
      : {}),
  };
}

export async function getManufacturingDashboard(auth: AuthContext, filter: MfgFilter) {
  const orgId = auth.organizationId;
  const orderWhere = buildOrderWhere(auth, filter);
  const now = new Date();

  const [orders, workCenters, latestMrp] = await Promise.all([
    prisma.productionOrder.findMany({
      where: orderWhere,
      include: {
        bom: { include: { product: { select: { id: true, name: true, sku: true } } } },
        workCenter: { select: { id: true, name: true, dailyCapacityHours: true } },
      },
    }),
    prisma.workCenter.findMany({
      where: { organizationId: orgId, isActive: true, AND: [buildMfgBranchWhere(auth)] },
    }),
    prisma.mrpRun.findFirst({
      where: { organizationId: orgId, AND: [buildMfgBranchWhere(auth)] },
      orderBy: { createdAt: 'desc' },
      include: { lines: true },
    }),
  ]);

  let totalPlanned = d(0);
  let totalCompleted = d(0);
  let totalScrap = d(0);
  let totalCost = d(0);
  let overdueCount = 0;

  const byStatus: Record<string, number> = {
    DRAFT: 0,
    PLANNED: 0,
    APPROVED: 0,
    IN_PROGRESS: 0,
    ON_HOLD: 0,
    PARTIALLY_COMPLETED: 0,
    COMPLETED: 0,
    CANCELLED: 0,
  };

  for (const o of orders) {
    byStatus[o.status] = (byStatus[o.status] ?? 0) + 1;
    totalPlanned = totalPlanned.plus(o.plannedQty.toString());
    totalCompleted = totalCompleted.plus(o.completedQty.toString());
    totalScrap = totalScrap.plus(o.scrapQty.toString());
    totalCost = totalCost.plus(o.totalCost.toString());
    if (
      o.plannedEndAt &&
      o.plannedEndAt < now &&
      !['COMPLETED', 'CANCELLED'].includes(o.status)
    ) {
      overdueCount += 1;
    }
  }

  const totalOutPlusScrap = totalCompleted.plus(totalScrap);
  const scrapPercent = totalOutPlusScrap.greaterThan(0)
    ? totalScrap.div(totalOutPlusScrap).times(100)
    : d(0);
  const planVariance = totalCompleted.minus(totalPlanned);

  const activeWcIds = new Set(
    orders.filter((o) => ['IN_PROGRESS', 'PARTIALLY_COMPLETED'].includes(o.status) && o.workCenterId).map((o) => o.workCenterId!)
  );
  const wcUtilizationPct = workCenters.length > 0
    ? d(activeWcIds.size).div(workCenters.length).times(100)
    : d(0);

  const shortageCount = latestMrp
    ? latestMrp.lines.filter((l) => d(l.netRequirement.toString()).greaterThan(0)).length
    : 0;

  return {
    totalOrders: orders.length,
    draftOrders: byStatus.DRAFT,
    plannedOrders: byStatus.PLANNED + byStatus.APPROVED,
    inProgressOrders: byStatus.IN_PROGRESS + byStatus.PARTIALLY_COMPLETED,
    completedOrders: byStatus.COMPLETED,
    overdueOrders: overdueCount,
    materialShortagesCount: shortageCount,
    finishedGoodsQty: totalCompleted.toFixed(2),
    totalProductionCost: totalCost.toFixed(2),
    planVsActualVariance: planVariance.toFixed(2),
    scrapWastePercent: scrapPercent.toFixed(2),
    workCenterUtilizationPercent: wcUtilizationPct.toFixed(2),
    workCentersCount: workCenters.length,
  };
}

export async function getAllManufacturingReports(auth: AuthContext, filter: MfgFilter) {
  const orgId = auth.organizationId;
  const orderWhere = buildOrderWhere(auth, filter);

  const [orders, matMovs, latestMrp, boms, workCenters, empLogs, qcRows, outputs] = await Promise.all([
    prisma.productionOrder.findMany({
      where: orderWhere,
      include: {
        bom: { include: { product: { select: { id: true, name: true, sku: true } }, items: true } },
        workCenter: { select: { id: true, name: true, dailyCapacityHours: true } },
        materialLines: true,
        costAllocations: true,
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.productionMaterialMovement.findMany({
      where: { organizationId: orgId, productionOrder: orderWhere },
      orderBy: { createdAt: 'desc' },
      take: 300,
    }),
    prisma.mrpRun.findFirst({
      where: { organizationId: orgId },
      orderBy: { createdAt: 'desc' },
      include: { lines: true },
    }),
    prisma.billOfMaterials.findMany({
      where: { organizationId: orgId, isActive: true },
      include: { product: { select: { name: true, sku: true } }, items: true },
    }),
    prisma.workCenter.findMany({ where: { organizationId: orgId } }),
    prisma.productionEmployeeLog.findMany({
      where: { organizationId: orgId, productionOrder: orderWhere },
      take: 300,
    }),
    prisma.qualityInspection.findMany({
      where: {
        organizationId: orgId,
        ...(filter.productId ? { productId: filter.productId } : {}),
        ...(filter.orderId ? { productionOrderId: filter.orderId } : {}),
      },
      orderBy: { inspectedAt: 'desc' },
      take: 200,
    }),
    prisma.productionOutput.findMany({
      where: { organizationId: orgId, productionOrder: orderWhere },
      orderBy: { createdAt: 'desc' },
      take: 200,
    }),
  ]);

  const prodIds = [
    ...new Set([
      ...matMovs.map((m) => m.materialId),
      ...boms.flatMap((b) => b.items.map((i) => i.materialId)),
      ...(latestMrp?.lines.map((l) => l.materialId) ?? []),
      ...qcRows.map((q) => q.productId),
      ...outputs.map((o) => o.productId),
    ]),
  ];
  const [products, employees] = await Promise.all([
    prisma.product.findMany({
      where: { organizationId: orgId, id: { in: prodIds } },
      select: { id: true, name: true, sku: true, purchasePrice: true },
    }),
    prisma.employee.findMany({
      where: { organizationId: orgId },
      include: { user: { select: { fullName: true } } },
    }),
  ]);
  const prodMap = new Map(products.map((p) => [p.id, p]));
  const empMap = new Map(employees.map((e) => [e.id, e.user.fullName]));

  // 1. Production Summary & 2. Order Report & 3. Plan vs Actual
  const orderReports = orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    productName: o.bom.product.name,
    bomName: o.bom.name,
    status: o.status,
    plannedQty: o.plannedQty.toString(),
    completedQty: o.completedQty.toString(),
    scrapQty: o.scrapQty.toString(),
    varianceQty: d(o.completedQty.toString()).minus(o.plannedQty.toString()).toFixed(2),
    materialCost: o.materialCost.toString(),
    laborCost: o.laborCost.toString(),
    machineCost: o.machineCost.toString(),
    overheadCost: o.overheadCost.toString(),
    totalCost: o.totalCost.toString(),
    unitCost: o.unitCost.toString(),
  }));

  // 4. Material Consumption & Variance
  const consumptionMap = new Map<string, { materialId: string; name: string; planned: ReturnType<typeof d>; actual: ReturnType<typeof d>; cost: ReturnType<typeof d> }>();
  for (const o of orders) {
    for (const ml of o.materialLines) {
      if (!consumptionMap.has(ml.materialId)) {
        const p = prodMap.get(ml.materialId);
        consumptionMap.set(ml.materialId, { materialId: ml.materialId, name: p?.name ?? ml.materialId, planned: d(0), actual: d(0), cost: d(0) });
      }
      const rec = consumptionMap.get(ml.materialId)!;
      rec.planned = rec.planned.plus(ml.plannedQty.toString());
      rec.actual = rec.actual.plus(ml.consumedQty.toString());
      rec.cost = rec.cost.plus(ml.totalCost.toString());
    }
  }

  // 6. BOM Cost Analysis
  const bomCostAnalysis = boms.map((b) => {
    let matCost = d(0);
    for (const it of b.items) {
      const p = prodMap.get(it.materialId);
      const scrapMult = d(1).plus(d(it.scrapPct.toString()).div(100));
      matCost = matCost.plus(d(it.quantity.toString()).times(scrapMult).times(p?.purchasePrice.toString() ?? '0'));
    }
    const stdTotal = matCost.plus(b.standardLaborCost.toString()).plus(b.standardMachineCost.toString()).plus(b.overheadCost.toString());
    const stdUnit = d(b.outputQty.toString()).greaterThan(0) ? stdTotal.div(b.outputQty.toString()) : d(0);
    return {
      bomId: b.id,
      code: b.code,
      name: b.name,
      version: b.version,
      productName: b.product.name,
      materialCost: matCost.toFixed(2),
      overheadCost: b.overheadCost.toString(),
      standardTotalCost: stdTotal.toFixed(2),
      standardUnitCost: stdUnit.toFixed(2),
    };
  });

  // 9. Work Center Utilization
  const wcUtilization = workCenters.map((wc) => {
    const wcOrders = orders.filter((o) => o.workCenterId === wc.id);
    return {
      workCenterId: wc.id,
      name: wc.name,
      ordersCount: wcOrders.length,
      activeCount: wcOrders.filter((o) => ['IN_PROGRESS', 'PARTIALLY_COMPLETED'].includes(o.status)).length,
      completedQty: wcOrders.reduce((s, o) => s.plus(o.completedQty.toString()), d(0)).toFixed(2),
      dailyCapacityHours: wc.dailyCapacityHours.toString(),
    };
  });

  // 10. Employee Productivity
  const empMapStats = new Map<string, { employeeId: string; name: string; hours: ReturnType<typeof d>; output: ReturnType<typeof d>; laborCost: ReturnType<typeof d> }>();
  for (const el of empLogs) {
    if (!empMapStats.has(el.employeeId)) {
      empMapStats.set(el.employeeId, {
        employeeId: el.employeeId,
        name: empMap.get(el.employeeId) ?? el.employeeId,
        hours: d(0),
        output: d(0),
        laborCost: d(0),
      });
    }
    const e = empMapStats.get(el.employeeId)!;
    e.hours = e.hours.plus(el.workedHours.toString());
    e.output = e.output.plus(el.outputQty.toString());
    e.laborCost = e.laborCost.plus(el.laborCost.toString());
  }

  // 13. WIP Valuation (active orders with accumulated cost not yet fully received)
  const wipValuation = orders
    .filter((o) => ['IN_PROGRESS', 'PARTIALLY_COMPLETED', 'ON_HOLD'].includes(o.status))
    .map((o) => {
      const issuedCost = d(o.totalCost.toString());
      const receivedFgVal = d(o.completedQty.toString()).times(o.unitCost.toString());
      const remainingWip = issuedCost.minus(receivedFgVal);
      return {
        orderId: o.id,
        orderNumber: o.orderNumber,
        productName: o.bom.product.name,
        totalAccumulatedCost: issuedCost.toFixed(2),
        wipBalance: (remainingWip.greaterThan(0) ? remainingWip : d(0)).toFixed(2),
      };
    });

  return {
    productionSummary: {
      ordersCount: orders.length,
      completedQty: orders.reduce((s, o) => s.plus(o.completedQty.toString()), d(0)).toFixed(2),
      totalCost: orders.reduce((s, o) => s.plus(o.totalCost.toString()), d(0)).toFixed(2),
      scrapQty: orders.reduce((s, o) => s.plus(o.scrapQty.toString()), d(0)).toFixed(2),
    },
    orderReports,
    planVsActual: orderReports.map((r) => ({
      orderNumber: r.orderNumber,
      productName: r.productName,
      plannedQty: r.plannedQty,
      actualQty: r.completedQty,
      varianceQty: r.varianceQty,
    })),
    materialConsumption: [...consumptionMap.values()].map((c) => ({
      materialId: c.materialId,
      name: c.name,
      plannedQty: c.planned.toFixed(4),
      actualQty: c.actual.toFixed(4),
      varianceQty: c.actual.minus(c.planned).toFixed(4),
      totalCost: c.cost.toFixed(2),
    })),
    materialShortages: (latestMrp?.lines ?? []).map((l) => ({
      materialId: l.materialId,
      materialName: prodMap.get(l.materialId)?.name ?? l.materialId,
      grossRequirement: l.grossRequirement.toString(),
      availableStock: l.availableStock.toString(),
      netRequirement: l.netRequirement.toString(),
      suggestionType: l.suggestionType,
      suggestedQty: l.suggestedQty.toString(),
    })),
    bomCostAnalysis,
    productionCostReport: orderReports.map((r) => ({
      orderNumber: r.orderNumber,
      productName: r.productName,
      materialCost: r.materialCost,
      laborCost: r.laborCost,
      machineCost: r.machineCost,
      overheadCost: r.overheadCost,
      totalCost: r.totalCost,
      unitCost: r.unitCost,
    })),
    unitCostAnalysis: orderReports.map((r) => ({
      orderNumber: r.orderNumber,
      productName: r.productName,
      completedQty: r.completedQty,
      unitCost: r.unitCost,
    })),
    workCenterUtilization: wcUtilization,
    employeeProductivity: [...empMapStats.values()].map((e) => ({
      employeeId: e.employeeId,
      name: e.name,
      workedHours: e.hours.toFixed(2),
      outputQty: e.output.toFixed(2),
      laborCost: e.laborCost.toFixed(2),
    })),
    scrapAndWaste: outputs
      .filter((o) => d(o.scrapQty.toString()).greaterThan(0) || d(o.rejectedQty.toString()).greaterThan(0))
      .map((o) => ({
        batchNumber: o.batchNumber,
        productName: prodMap.get(o.productId)?.name ?? o.productId,
        scrapQty: o.scrapQty.toString(),
        rejectedQty: o.rejectedQty.toString(),
        qualityStatus: o.qualityStatus,
        createdAt: o.createdAt,
      })),
    qualityControl: qcRows.map((q) => ({
      id: q.id,
      productName: prodMap.get(q.productId)?.name ?? q.productId,
      batchNumber: q.batchNumber,
      inspectionType: q.inspectionType,
      status: q.status,
      inspectedQty: q.inspectedQty.toString(),
      passedQty: q.passedQty.toString(),
      failedQty: q.failedQty.toString(),
      defectCategory: q.defectCategory,
      inspectedAt: q.inspectedAt,
    })),
    wipValuation,
    finishedGoods: outputs.map((o) => ({
      id: o.id,
      batchNumber: o.batchNumber,
      serialNumber: o.serialNumber,
      productName: prodMap.get(o.productId)?.name ?? o.productId,
      outputQty: o.outputQty.toString(),
      acceptedQty: o.acceptedQty.toString(),
      qualityStatus: o.qualityStatus,
      unitCost: o.unitCost.toString(),
      createdAt: o.createdAt,
    })),
    productionVariance: orderReports.map((r) => ({
      orderNumber: r.orderNumber,
      productName: r.productName,
      plannedQty: r.plannedQty,
      actualQty: r.completedQty,
      varianceQty: r.varianceQty,
      totalCost: r.totalCost,
    })),
    batchTraceability: outputs.map((o) => ({
      outputId: o.id,
      batchNumber: o.batchNumber,
      productName: prodMap.get(o.productId)?.name ?? o.productId,
      acceptedQty: o.acceptedQty.toString(),
      qualityStatus: o.qualityStatus,
      createdAt: o.createdAt,
    })),
  };
}

export async function traceManufacturingBatch(organizationId: string, query: string) {
  const q = query.trim();
  const [fgOutputs, rawMovs] = await Promise.all([
    prisma.productionOutput.findMany({
      where: { organizationId, batchNumber: { contains: q, mode: 'insensitive' } },
      include: {
        productionOrder: {
          include: {
            bom: { include: { product: { select: { name: true, sku: true } } } },
            materialMovements: true,
          },
        },
      },
      take: 30,
    }),
    prisma.productionMaterialMovement.findMany({
      where: { organizationId, batchNumber: { contains: q, mode: 'insensitive' } },
      include: {
        productionOrder: {
          include: {
            bom: { include: { product: { select: { name: true, sku: true } } } },
            outputs: true,
          },
        },
      },
      take: 30,
    }),
  ]);

  return {
    query: q,
    forwardTrace: fgOutputs,
    reverseTrace: rawMovs,
  };
}
