import { Prisma } from '@prisma/client';
import { d, hasBomCycle, PERMISSIONS } from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { prisma } from '../../lib/prisma.js';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';

export function isOrgWideMfgAdmin(auth: AuthContext): boolean {
  return (
    auth.permissions.includes(PERMISSIONS.ORG_MANAGE) ||
    auth.permissions.includes(PERMISSIONS.MANUFACTURING_SETTINGS_MANAGE)
  );
}

export function assertMfgBranchScope(auth: AuthContext, branchId?: string | null) {
  if (auth.branchId && !isOrgWideMfgAdmin(auth)) {
    if (branchId && branchId !== auth.branchId) {
      throw new ForbiddenError('Access denied for manufacturing resource in another branch');
    }
  }
}

export function buildMfgBranchWhere(auth: AuthContext) {
  if (auth.branchId && !isOrgWideMfgAdmin(auth)) {
    return { OR: [{ branchId: auth.branchId }, { branchId: null }] };
  }
  return {};
}

async function buildOrganizationBomGraph(organizationId: string, excludeBomId?: string) {
  const boms = await prisma.billOfMaterials.findMany({
    where: {
      organizationId,
      isActive: true,
      ...(excludeBomId ? { id: { not: excludeBomId } } : {}),
    },
    include: { items: { select: { materialId: true } } },
  });
  const graph = new Map<string, string[]>();
  for (const b of boms) {
    const existing = graph.get(b.productId) ?? [];
    for (const it of b.items) existing.push(it.materialId);
    graph.set(b.productId, existing);
  }
  return graph;
}

export interface BomCreateInput {
  productId: string;
  variantId?: string | null;
  code?: string;
  name: string;
  outputQty: string | number;
  overheadCost?: string | number;
  standardLaborCost?: string | number;
  standardMachineCost?: string | number;
  effectiveDate?: string | null;
  status?: 'DRAFT' | 'APPROVED';
  notes?: string;
  items: Array<{
    materialId: string;
    unitId?: string | null;
    substituteMaterialId?: string | null;
    subBomId?: string | null;
    quantity: string | number;
    scrapPct?: string | number;
    notes?: string;
  }>;
  routingSteps?: Array<{
    sequence: number;
    name: string;
    workCenterId?: string | null;
    setupTimeMin?: string | number;
    runTimeMinPerUnit?: string | number;
    laborHoursPerUnit?: string | number;
    equipmentNote?: string;
    expectedOutputPct?: string | number;
  }>;
}

export async function createBomVersioned(auth: AuthContext, input: BomCreateInput) {
  const orgId = auth.organizationId;

  const product = await prisma.product.findFirst({
    where: { id: input.productId, organizationId: orgId },
    select: { id: true },
  });
  if (!product) throw new NotFoundError('Product');

  const matIds = [...new Set(input.items.map((i) => i.materialId))];
  const validMats = await prisma.product.findMany({
    where: { organizationId: orgId, id: { in: matIds } },
    select: { id: true },
  });
  if (validMats.length !== matIds.length) {
    throw new NotFoundError('MaterialProduct');
  }

  const graph = await buildOrganizationBomGraph(orgId);
  if (
    hasBomCycle({
      finishedProductId: input.productId,
      directMaterialIds: matIds,
      bomGraph: graph,
    })
  ) {
    throw new UnprocessableError(
      'BOM_CYCLE_DETECTED',
      'Circular dependency detected in BOM hierarchy'
    );
  }

  return prisma.$transaction(async (tx) => {
    const latest = await tx.billOfMaterials.findFirst({
      where: { organizationId: orgId, productId: input.productId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? 0) + 1;
    const status = input.status ?? 'APPROVED';

    const created = await tx.billOfMaterials.create({
      data: {
        organizationId: orgId,
        productId: input.productId,
        variantId: input.variantId ?? null,
        code: input.code?.trim() || `BOM-${nextVersion}`,
        name: input.name.trim(),
        version: nextVersion,
        outputQty: d(input.outputQty).toFixed(4),
        overheadCost: d(input.overheadCost ?? 0).toFixed(4),
        standardLaborCost: d(input.standardLaborCost ?? 0).toFixed(4),
        standardMachineCost: d(input.standardMachineCost ?? 0).toFixed(4),
        effectiveDate: input.effectiveDate ? new Date(input.effectiveDate) : null,
        status,
        approvedAt: status === 'APPROVED' ? new Date() : null,
        approvedById: status === 'APPROVED' ? auth.userId : null,
        isActive: true,
        notes: input.notes?.trim() || null,
        items: {
          create: input.items.map((i, idx) => ({
            materialId: i.materialId,
            unitId: i.unitId ?? null,
            substituteMaterialId: i.substituteMaterialId ?? null,
            subBomId: i.subBomId ?? null,
            sequence: idx + 1,
            quantity: d(i.quantity).toFixed(4),
            scrapPct: d(i.scrapPct ?? 0).toFixed(4),
            notes: i.notes?.trim() || null,
          })),
        },
        routingSteps: input.routingSteps?.length
          ? {
              create: input.routingSteps.map((r) => ({
                sequence: r.sequence,
                name: r.name.trim(),
                workCenterId: r.workCenterId ?? null,
                setupTimeMin: d(r.setupTimeMin ?? 0).toFixed(2),
                runTimeMinPerUnit: d(r.runTimeMinPerUnit ?? 0).toFixed(2),
                laborHoursPerUnit: d(r.laborHoursPerUnit ?? 0).toFixed(4),
                equipmentNote: r.equipmentNote?.trim() || null,
                expectedOutputPct: d(r.expectedOutputPct ?? 100).toFixed(4),
              })),
            }
          : undefined,
      },
      include: {
        product: { select: { id: true, name: true, sku: true } },
        items: true,
        routingSteps: { orderBy: { sequence: 'asc' }, include: { workCenter: true } },
      },
    });

    await recordAudit(
      {
        organizationId: orgId,
        userId: auth.userId,
        entityType: 'BillOfMaterials',
        entityId: created.id,
        action: 'CREATE',
        afterJson: { code: created.code, version: created.version, status: created.status },
      },
      tx
    );

    return created;
  });
}

export async function cloneBomNewVersion(auth: AuthContext, sourceBomId: string) {
  const orgId = auth.organizationId;
  const source = await prisma.billOfMaterials.findFirst({
    where: { id: sourceBomId, organizationId: orgId },
    include: { items: true, routingSteps: { orderBy: { sequence: 'asc' } } },
  });
  if (!source) throw new NotFoundError('BillOfMaterials');

  return prisma.$transaction(async (tx) => {
    const latest = await tx.billOfMaterials.findFirst({
      where: { organizationId: orgId, productId: source.productId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? source.version) + 1;

    const cloned = await tx.billOfMaterials.create({
      data: {
        organizationId: orgId,
        productId: source.productId,
        variantId: source.variantId,
        code: `${source.code ?? 'BOM'}-V${nextVersion}`,
        name: `${source.name} v${nextVersion}`,
        version: nextVersion,
        parentBomId: source.id,
        outputQty: source.outputQty,
        overheadCost: source.overheadCost,
        standardLaborCost: source.standardLaborCost,
        standardMachineCost: source.standardMachineCost,
        status: 'DRAFT',
        isActive: true,
        notes: source.notes,
        items: {
          create: source.items.map((it) => ({
            materialId: it.materialId,
            unitId: it.unitId,
            substituteMaterialId: it.substituteMaterialId,
            subBomId: it.subBomId,
            sequence: it.sequence,
            quantity: it.quantity,
            scrapPct: it.scrapPct,
            notes: it.notes,
          })),
        },
        routingSteps: source.routingSteps.length
          ? {
              create: source.routingSteps.map((rs) => ({
                workCenterId: rs.workCenterId,
                sequence: rs.sequence,
                name: rs.name,
                setupTimeMin: rs.setupTimeMin,
                runTimeMinPerUnit: rs.runTimeMinPerUnit,
                laborHoursPerUnit: rs.laborHoursPerUnit,
                equipmentNote: rs.equipmentNote,
                expectedOutputPct: rs.expectedOutputPct,
              })),
            }
          : undefined,
      },
      include: {
        product: { select: { id: true, name: true, sku: true } },
        items: true,
        routingSteps: { orderBy: { sequence: 'asc' }, include: { workCenter: true } },
      },
    });

    await recordAudit(
      {
        organizationId: orgId,
        userId: auth.userId,
        entityType: 'BillOfMaterials',
        entityId: cloned.id,
        action: 'CLONE',
        afterJson: { sourceBomId: source.id, version: cloned.version },
      },
      tx
    );

    return cloned;
  });
}

export async function compareBomVersions(orgId: string, baseBomId: string, targetBomId: string) {
  const [baseBom, targetBom] = await Promise.all([
    prisma.billOfMaterials.findFirst({
      where: { id: baseBomId, organizationId: orgId },
      include: { items: true, routingSteps: true },
    }),
    prisma.billOfMaterials.findFirst({
      where: { id: targetBomId, organizationId: orgId },
      include: { items: true, routingSteps: true },
    }),
  ]);
  if (!baseBom || !targetBom) throw new NotFoundError('BillOfMaterials');

  const matIds = [
    ...new Set([
      ...baseBom.items.map((i) => i.materialId),
      ...targetBom.items.map((i) => i.materialId),
    ]),
  ];
  const products = await prisma.product.findMany({
    where: { organizationId: orgId, id: { in: matIds } },
    select: { id: true, name: true, sku: true },
  });
  const prodMap = new Map(products.map((p) => [p.id, p]));

  const baseMap = new Map(baseBom.items.map((i) => [i.materialId, i]));
  const targetMap = new Map(targetBom.items.map((i) => [i.materialId, i]));

  const itemDiffs = matIds.map((mId) => {
    const b = baseMap.get(mId);
    const t = targetMap.get(mId);
    const prod = prodMap.get(mId);
    const bQty = d(b?.quantity.toString() ?? '0');
    const tQty = d(t?.quantity.toString() ?? '0');
    const change = !b ? 'ADDED' : !t ? 'REMOVED' : bQty.equals(tQty) ? 'UNCHANGED' : 'MODIFIED';
    return {
      materialId: mId,
      materialName: prod?.name ?? mId,
      sku: prod?.sku ?? '',
      baseQty: bQty.toFixed(4),
      targetQty: tQty.toFixed(4),
      deltaQty: tQty.minus(bQty).toFixed(4),
      change,
    };
  });

  return {
    baseBom: { id: baseBom.id, code: baseBom.code, version: baseBom.version, name: baseBom.name },
    targetBom: { id: targetBom.id, code: targetBom.code, version: targetBom.version, name: targetBom.name },
    itemDiffs,
    overheadDelta: d(targetBom.overheadCost.toString()).minus(baseBom.overheadCost.toString()).toFixed(4),
    routingCountDelta: targetBom.routingSteps.length - baseBom.routingSteps.length,
  };
}
