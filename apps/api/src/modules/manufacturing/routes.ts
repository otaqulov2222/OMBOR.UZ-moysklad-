import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { d, PERMISSIONS, type PermissionCode } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { ConflictError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { postJournalByCodes } from '../finance/accounting.service.js';
import {
  assertMfgBranchScope,
  buildMfgBranchWhere,
  cloneBomNewVersion,
  compareBomVersions,
  createBomVersioned,
} from './bom.service.js';
import { createPurchaseRequestFromMrp, executeMrpRun } from './mrp.service.js';
import {
  createProductionOrder,
  inspectQualityAndReleaseOutput,
  issueProductionMaterial,
  lockProductionOrderForUpdate,
  recordOutputWithQualityAndReceipt,
  reserveProductionMaterials,
  returnProductionMaterial,
  reverseProductionOrderExecution,
  transitionProductionOrder,
} from './execution.service.js';
import {
  getAllManufacturingReports,
  getManufacturingDashboard,
  traceManufacturingBatch,
} from './reports.service.js';

const posNum = z
  .union([z.number().positive().finite(), z.string().regex(/^\d+(\.\d{1,4})?$/, 'Invalid decimal')])
  .refine((v) => d(v).greaterThan(0), 'Quantity must be positive');

const nonNegNum = z.union([
  z.number().min(0).finite(),
  z.string().regex(/^\d+(\.\d{1,4})?$/, 'Invalid non-negative decimal'),
]);

export async function manufacturingRoutes(app: FastifyInstance) {
  // ============================================================================
  // DASHBOARD & SETTINGS
  // ============================================================================
  app.get(
    '/manufacturing/dashboard',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_DASHBOARD)] },
    async (request) => {
      const q = z
        .object({
          from: z.string().optional(),
          to: z.string().optional(),
          branchId: z.string().uuid().optional(),
          warehouseId: z.string().uuid().optional(),
          productId: z.string().uuid().optional(),
          status: z.string().optional(),
        })
        .parse(request.query);
      const data = await getManufacturingDashboard(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/manufacturing/settings',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] },
    async (request) => {
      const cfg = await prisma.manufacturingSettings.findUnique({
        where: { organizationId: request.auth.organizationId },
      });
      return {
        success: true,
        data: cfg ?? {
          requireQcBeforeReceipt: true,
          autoReserveOnApprove: false,
          defaultOverheadPercent: '0',
        },
      };
    }
  );

  app.put(
    '/manufacturing/settings',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_SETTINGS_MANAGE)] },
    async (request) => {
      const body = z
        .object({
          defaultProductionWarehouseId: z.string().uuid().optional().nullable(),
          defaultRawWarehouseId: z.string().uuid().optional().nullable(),
          defaultTargetWarehouseId: z.string().uuid().optional().nullable(),
          requireQcBeforeReceipt: z.boolean().optional(),
          autoReserveOnApprove: z.boolean().optional(),
          defaultOverheadPercent: nonNegNum.optional(),
        })
        .strict()
        .parse(request.body);
      const orgId = request.auth.organizationId;
      const up = await prisma.manufacturingSettings.upsert({
        where: { organizationId: orgId },
        create: {
          organizationId: orgId,
          defaultProductionWarehouseId: body.defaultProductionWarehouseId ?? null,
          defaultRawWarehouseId: body.defaultRawWarehouseId ?? null,
          defaultTargetWarehouseId: body.defaultTargetWarehouseId ?? null,
          requireQcBeforeReceipt: body.requireQcBeforeReceipt ?? true,
          autoReserveOnApprove: body.autoReserveOnApprove ?? false,
          defaultOverheadPercent: d(body.defaultOverheadPercent ?? 0).toFixed(4),
        },
        update: {
          ...(body.defaultProductionWarehouseId !== undefined ? { defaultProductionWarehouseId: body.defaultProductionWarehouseId } : {}),
          ...(body.defaultRawWarehouseId !== undefined ? { defaultRawWarehouseId: body.defaultRawWarehouseId } : {}),
          ...(body.defaultTargetWarehouseId !== undefined ? { defaultTargetWarehouseId: body.defaultTargetWarehouseId } : {}),
          ...(body.requireQcBeforeReceipt !== undefined ? { requireQcBeforeReceipt: body.requireQcBeforeReceipt } : {}),
          ...(body.autoReserveOnApprove !== undefined ? { autoReserveOnApprove: body.autoReserveOnApprove } : {}),
          ...(body.defaultOverheadPercent !== undefined ? { defaultOverheadPercent: d(body.defaultOverheadPercent).toFixed(4) } : {}),
        },
      });
      return { success: true, data: up };
    }
  );

  // ============================================================================
  // WORK CENTERS
  // ============================================================================
  app.get(
    '/manufacturing/work-centers',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] },
    async (request) => {
      const rows = await prisma.workCenter.findMany({
        where: { organizationId: request.auth.organizationId, AND: [buildMfgBranchWhere(request.auth)] },
        include: { branch: { select: { id: true, name: true } } },
        orderBy: { name: 'asc' },
      });
      return { success: true, data: rows };
    }
  );

  app.post(
    '/manufacturing/work-centers',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          name: z.string().min(2).max(150),
          code: z.string().max(32).optional(),
          branchId: z.string().uuid().optional().nullable(),
          warehouseId: z.string().uuid().optional().nullable(),
          locationNote: z.string().max(250).optional(),
          hourlyRate: nonNegNum.default(0),
          machineHourlyRate: nonNegNum.default(0),
          dailyCapacityHours: posNum.default(8),
          responsibleEmployeeId: z.string().uuid().optional().nullable(),
        })
        .strict()
        .parse(request.body);

      const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
      assertMfgBranchScope(request.auth, effectiveBranchId);

      const wc = await prisma.workCenter.create({
        data: {
          organizationId: request.auth.organizationId,
          branchId: effectiveBranchId,
          warehouseId: body.warehouseId ?? null,
          code: body.code?.trim() || null,
          name: body.name.trim(),
          locationNote: body.locationNote?.trim() || null,
          hourlyRate: d(body.hourlyRate).toFixed(4),
          machineHourlyRate: d(body.machineHourlyRate).toFixed(4),
          dailyCapacityHours: d(body.dailyCapacityHours).toFixed(2),
          responsibleEmployeeId: body.responsibleEmployeeId ?? null,
        },
      });
      return reply.status(201).send({ success: true, data: wc });
    }
  );

  app.patch(
    '/manufacturing/work-centers/:id',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_MANAGE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          name: z.string().min(2).max(150).optional(),
          hourlyRate: nonNegNum.optional(),
          machineHourlyRate: nonNegNum.optional(),
          dailyCapacityHours: posNum.optional(),
          isActive: z.boolean().optional(),
        })
        .strict()
        .parse(request.body);
      const existing = await prisma.workCenter.findFirst({
        where: { id, organizationId: request.auth.organizationId },
      });
      if (!existing) throw new NotFoundError('WorkCenter');
      assertMfgBranchScope(request.auth, existing.branchId);
      const up = await prisma.workCenter.update({
        where: { id },
        data: {
          ...(body.name ? { name: body.name.trim() } : {}),
          ...(body.hourlyRate !== undefined ? { hourlyRate: d(body.hourlyRate).toFixed(4) } : {}),
          ...(body.machineHourlyRate !== undefined ? { machineHourlyRate: d(body.machineHourlyRate).toFixed(4) } : {}),
          ...(body.dailyCapacityHours !== undefined ? { dailyCapacityHours: d(body.dailyCapacityHours).toFixed(2) } : {}),
          ...(body.isActive !== undefined ? { isActive: body.isActive } : {}),
        },
      });
      return { success: true, data: up };
    }
  );

  // ============================================================================
  // BILL OF MATERIALS (BOM, VERSIONS, CLONE, COMPARE, ROUTING)
  // ============================================================================
  app.get(
    '/manufacturing/boms',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_READ)] },
    async (request) => {
      const boms = await prisma.billOfMaterials.findMany({
        where: { organizationId: request.auth.organizationId },
        include: {
          product: { select: { id: true, name: true, sku: true } },
          items: { orderBy: { sequence: 'asc' } },
          routingSteps: { orderBy: { sequence: 'asc' }, include: { workCenter: { select: { id: true, name: true } } } },
        },
        orderBy: [{ createdAt: 'desc' }, { version: 'desc' }],
      });
      return { success: true, data: boms };
    }
  );

  app.get(
    '/manufacturing/boms/compare',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_READ)] },
    async (request) => {
      const q = z.object({ baseId: z.string().uuid(), targetId: z.string().uuid() }).parse(request.query);
      const diff = await compareBomVersions(request.auth.organizationId, q.baseId, q.targetId);
      return { success: true, data: diff };
    }
  );

  app.post(
    '/manufacturing/boms',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          productId: z.string().uuid(),
          variantId: z.string().uuid().optional().nullable(),
          code: z.string().max(40).optional(),
          name: z.string().min(1).max(180),
          outputQty: posNum.default(1),
          overheadCost: nonNegNum.default(0),
          standardLaborCost: nonNegNum.default(0),
          standardMachineCost: nonNegNum.default(0),
          effectiveDate: z.string().optional().nullable(),
          status: z.enum(['DRAFT', 'APPROVED']).default('APPROVED'),
          notes: z.string().max(500).optional(),
          items: z
            .array(
              z.object({
                materialId: z.string().uuid(),
                unitId: z.string().uuid().optional().nullable(),
                substituteMaterialId: z.string().uuid().optional().nullable(),
                subBomId: z.string().uuid().optional().nullable(),
                quantity: posNum,
                scrapPct: nonNegNum.default(0),
                notes: z.string().max(250).optional(),
              })
            )
            .min(1),
          routingSteps: z
            .array(
              z.object({
                sequence: z.number().int().positive(),
                name: z.string().min(1).max(150),
                workCenterId: z.string().uuid().optional().nullable(),
                setupTimeMin: nonNegNum.default(0),
                runTimeMinPerUnit: nonNegNum.default(0),
                laborHoursPerUnit: nonNegNum.default(0),
                equipmentNote: z.string().max(200).optional(),
                expectedOutputPct: nonNegNum.default(100),
              })
            )
            .optional(),
        })
        .strict()
        .parse(request.body);

      const bom = await createBomVersioned(request.auth, body);
      return reply.status(201).send({ success: true, data: bom });
    }
  );

  app.post(
    '/manufacturing/boms/:id/clone',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_MANAGE)] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const cloned = await cloneBomNewVersion(request.auth, id);
      return reply.status(201).send({ success: true, data: cloned });
    }
  );

  app.post(
    '/manufacturing/boms/:id/approve',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_MANAGE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const bom = await prisma.billOfMaterials.findFirst({
        where: { id, organizationId: request.auth.organizationId },
      });
      if (!bom) throw new NotFoundError('BillOfMaterials');
      const up = await prisma.billOfMaterials.update({
        where: { id },
        data: { status: 'APPROVED', isActive: true, approvedAt: new Date(), approvedById: request.auth.userId },
      });
      return { success: true, data: up };
    }
  );

  app.post(
    '/manufacturing/boms/:id/archive',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_BOM_MANAGE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const bom = await prisma.billOfMaterials.findFirst({
        where: { id, organizationId: request.auth.organizationId },
      });
      if (!bom) throw new NotFoundError('BillOfMaterials');
      const up = await prisma.billOfMaterials.update({
        where: { id },
        data: { status: 'ARCHIVED', isActive: false },
      });
      return { success: true, data: up };
    }
  );

  // ============================================================================
  // PRODUCTION ORDERS (LIFECYCLE, MATERIALS, OPERATIONS, OUTPUTS, REVERSAL)
  // ============================================================================
  app.get(
    '/manufacturing/orders',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] },
    async (request) => {
      const orders = await prisma.productionOrder.findMany({
        where: { organizationId: request.auth.organizationId, AND: [buildMfgBranchWhere(request.auth)] },
        include: {
          bom: { include: { product: { select: { id: true, name: true, sku: true } } } },
          workCenter: { select: { id: true, name: true } },
          materialLines: true,
          operations: { orderBy: { sequence: 'asc' } },
          outputs: true,
        },
        orderBy: { createdAt: 'desc' },
        take: 150,
      });
      return { success: true, data: orders };
    }
  );

  app.get(
    '/manufacturing/orders/:id',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const order = await prisma.productionOrder.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: {
          bom: { include: { product: { select: { id: true, name: true, sku: true } }, items: true, routingSteps: true } },
          workCenter: true,
          materialLines: true,
          materialMovements: { orderBy: { createdAt: 'desc' } },
          operations: { orderBy: { sequence: 'asc' }, include: { workCenter: true } },
          outputs: { orderBy: { createdAt: 'desc' } },
          inspections: { orderBy: { inspectedAt: 'desc' } },
          costAllocations: { orderBy: { createdAt: 'desc' } },
          employeeLogs: { orderBy: { loggedAt: 'desc' } },
        },
      });
      if (!order) throw new NotFoundError('ProductionOrder');
      assertMfgBranchScope(request.auth, order.branchId);
      return { success: true, data: order };
    }
  );

  app.post(
    '/manufacturing/orders',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_ORDERS_CREATE)] },
    async (request, reply) => {
      const body = z
        .object({
          bomId: z.string().uuid(),
          warehouseId: z.string().uuid(),
          rawMaterialWarehouseId: z.string().uuid().optional().nullable(),
          targetWarehouseId: z.string().uuid().optional().nullable(),
          workCenterId: z.string().uuid().optional().nullable(),
          branchId: z.string().uuid().optional().nullable(),
          plannedQty: posNum,
          priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'URGENT']).default('MEDIUM'),
          status: z.enum(['DRAFT', 'PLANNED']).default('PLANNED'),
          plannedStartAt: z.string().optional().nullable(),
          plannedEndAt: z.string().optional().nullable(),
          responsibleEmployeeId: z.string().uuid().optional().nullable(),
          notes: z.string().max(500).optional(),
        })
        .strict()
        .parse(request.body);

      const order = await prisma.$transaction((tx) => createProductionOrder(tx, request.auth, body));
      return reply.status(201).send({ success: true, data: order });
    }
  );

  const registerTransition = (
    path: string,
    action: 'PLAN' | 'APPROVE' | 'START' | 'HOLD' | 'RESUME' | 'CANCEL',
    perm: PermissionCode
  ) => {
    app.post(path, { preHandler: [authenticate, requirePermission(perm)] }, async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const data = await prisma.$transaction((tx) => transitionProductionOrder(tx, request.auth, id, action));
      return { success: true, data };
    });
  };

  registerTransition('/manufacturing/orders/:id/plan', 'PLAN', PERMISSIONS.MANUFACTURING_ORDERS_CREATE);
  registerTransition('/manufacturing/orders/:id/approve', 'APPROVE', PERMISSIONS.MANUFACTURING_ORDERS_APPROVE);
  registerTransition('/manufacturing/orders/:id/start', 'START', PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE);
  registerTransition('/manufacturing/orders/:id/hold', 'HOLD', PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE);
  registerTransition('/manufacturing/orders/:id/resume', 'RESUME', PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE);
  registerTransition('/manufacturing/orders/:id/cancel', 'CANCEL', PERMISSIONS.MANUFACTURING_ORDERS_CANCEL);

  app.post(
    '/manufacturing/orders/:id/reserve',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_MATERIALS_ISSUE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const res = await prisma.$transaction((tx) => reserveProductionMaterials(tx, request.auth, id));
      return { success: true, data: res };
    }
  );

  app.post(
    '/manufacturing/orders/:id/issue',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_MATERIALS_ISSUE)] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          materialId: z.string().uuid(),
          quantity: posNum,
          movementKind: z.enum(['ISSUE', 'ADDITIONAL_ISSUE', 'SUBSTITUTE']).default('ISSUE'),
          batchNumber: z.string().max(64).optional(),
          reason: z.string().max(300).optional(),
          idempotencyKey: z.string().max(120).optional(),
        })
        .strict()
        .parse(request.body);
      const res = await prisma.$transaction((tx) => issueProductionMaterial(tx, request.auth, id, body));
      return reply.status(201).send({ success: true, data: res });
    }
  );

  app.post(
    '/manufacturing/orders/:id/return',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_MATERIALS_RETURN)] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          materialId: z.string().uuid(),
          quantity: posNum,
          batchNumber: z.string().max(64).optional(),
          reason: z.string().max(300).optional(),
          idempotencyKey: z.string().max(120).optional(),
        })
        .strict()
        .parse(request.body);
      const res = await prisma.$transaction((tx) => returnProductionMaterial(tx, request.auth, id, body));
      return reply.status(201).send({ success: true, data: res });
    }
  );

  app.post(
    '/manufacturing/orders/:id/output',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE)] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          outputQty: nonNegNum,
          scrapQty: nonNegNum.default(0),
          batchNumber: z.string().max(64).optional(),
          serialNumber: z.string().max(64).optional(),
          expiryDate: z.string().optional(),
          qcDecision: z.enum(['PENDING_QC', 'PASSED', 'FAILED', 'REWORK']).optional(),
          defectCategory: z.string().max(100).optional(),
          laborCost: nonNegNum.default(0),
          machineCost: nonNegNum.default(0),
          overheadCost: nonNegNum.default(0),
          additionalCost: nonNegNum.default(0),
          notes: z.string().max(500).optional(),
          idempotencyKey: z.string().max(120).optional(),
        })
        .strict()
        .parse(request.body);
      const res = await prisma.$transaction((tx) => recordOutputWithQualityAndReceipt(tx, request.auth, id, body));
      return reply.status(201).send({ success: true, data: res });
    }
  );

  // Legacy-compatible single-step complete endpoint (auto-approves/issues/passes QC in simple mode)
  app.post(
    '/manufacturing/orders/:id/complete',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const data = await prisma.$transaction(async (tx) => {
        const ord = await lockProductionOrderForUpdate(tx, request.auth.organizationId, id);
        if (!ord) throw new NotFoundError('ProductionOrder');
        assertMfgBranchScope(request.auth, ord.branchId);
        if (ord.status === 'COMPLETED' || ord.status === 'CANCELLED') {
          throw new UnprocessableError('ORDER_ALREADY_COMPLETED', `Order already ${ord.status}`);
        }
        if (['DRAFT', 'PLANNED'].includes(ord.status)) {
          await tx.productionOrder.update({ where: { id: ord.id }, data: { status: 'APPROVED' } });
        }
        const rem = d(ord.plannedQty.toString()).minus(ord.completedQty.toString());
        await recordOutputWithQualityAndReceipt(tx, request.auth, id, {
          outputQty: rem.greaterThan(0) ? rem.toFixed(4) : ord.plannedQty.toString(),
          qcDecision: 'PASSED',
          overheadCost: ord.bom.overheadCost.toString(),
          idempotencyKey: `complete:${ord.id}`,
        });
        return tx.productionOrder.findUniqueOrThrow({ where: { id: ord.id } });
      });
      return { success: true, data };
    }
  );

  app.post(
    '/manufacturing/orders/:id/reverse',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_ORDERS_CANCEL)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z.object({ reason: z.string().min(2).max(300) }).parse(request.body);
      const data = await prisma.$transaction((tx) =>
        reverseProductionOrderExecution(tx, request.auth, id, body.reason)
      );
      return { success: true, data };
    }
  );

  // ============================================================================
  // OPERATIONS & LABOR TRACKING
  // ============================================================================
  app.patch(
    '/manufacturing/operations/:id',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'ON_HOLD']),
          actualDurationMin: nonNegNum.optional(),
          actualHours: nonNegNum.optional(),
          completedQty: nonNegNum.optional(),
          assignedEmployeeId: z.string().uuid().optional().nullable(),
          notes: z.string().max(300).optional(),
        })
        .strict()
        .parse(request.body);

      const op = await prisma.productionOrderOperation.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { productionOrder: true },
      });
      if (!op) throw new NotFoundError('ProductionOrderOperation');
      assertMfgBranchScope(request.auth, op.productionOrder.branchId);

      const up = await prisma.productionOrderOperation.update({
        where: { id },
        data: {
          status: body.status,
          ...(body.status === 'IN_PROGRESS' && !op.startedAt ? { startedAt: new Date() } : {}),
          ...(body.status === 'COMPLETED' ? { completedAt: new Date() } : {}),
          ...(body.actualDurationMin !== undefined ? { actualDurationMin: d(body.actualDurationMin).toFixed(2) } : {}),
          ...(body.actualHours !== undefined ? { actualHours: d(body.actualHours).toFixed(4) } : {}),
          ...(body.completedQty !== undefined ? { completedQty: d(body.completedQty).toFixed(4) } : {}),
          ...(body.assignedEmployeeId !== undefined ? { assignedEmployeeId: body.assignedEmployeeId } : {}),
          ...(body.notes !== undefined ? { notes: body.notes } : {}),
        },
      });
      return { success: true, data: up };
    }
  );

  app.post(
    '/manufacturing/orders/:id/employee-logs',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE)] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          employeeId: z.string().uuid(),
          operationId: z.string().uuid().optional().nullable(),
          shiftName: z.string().max(64).optional(),
          workedHours: posNum,
          hourlyRate: nonNegNum,
          outputQty: nonNegNum.default(0),
        })
        .strict()
        .parse(request.body);

      const rec = await prisma.$transaction(async (tx) => {
        const order = await lockProductionOrderForUpdate(tx, request.auth.organizationId, id);
        if (!order) throw new NotFoundError('ProductionOrder');
        assertMfgBranchScope(request.auth, order.branchId);

        const emp = await tx.employee.findFirst({
          where: { id: body.employeeId, organizationId: request.auth.organizationId },
          select: { id: true },
        });
        if (!emp) throw new NotFoundError('Employee');

        const hrs = d(body.workedHours);
        const rate = d(body.hourlyRate);
        const cost = hrs.times(rate);

        const log = await tx.productionEmployeeLog.create({
          data: {
            organizationId: request.auth.organizationId,
            productionOrderId: order.id,
            operationId: body.operationId ?? null,
            employeeId: body.employeeId,
            shiftName: body.shiftName ?? null,
            workedHours: hrs.toFixed(4),
            hourlyRate: rate.toFixed(4),
            laborCost: cost.toFixed(4),
            outputQty: d(body.outputQty).toFixed(4),
            createdById: request.auth.userId,
          },
        });

        if (cost.greaterThan(0)) {
          const je = await postJournalByCodes(tx, {
            organizationId: request.auth.organizationId,
            branchId: order.branchId,
            description: `Direct labor logged for ${order.orderNumber}`,
            referenceType: 'PRODUCTION_COST_ALLOCATION',
            referenceId: order.id,
            idempotencyKey: `je:labor:${log.id}`,
            createdById: request.auth.userId,
            lines: [
              { code: '1320', debit: cost.toFixed(4) },
              { code: '5120', credit: cost.toFixed(4) },
            ],
          });
          await tx.productionCostAllocation.create({
            data: {
              organizationId: request.auth.organizationId,
              productionOrderId: order.id,
              costType: 'LABOR',
              description: `Labor log (${hrs.toFixed(2)}h)`,
              amount: cost.toFixed(4),
              journalEntryId: je.id,
              idempotencyKey: `pca:labor:${log.id}`,
              createdById: request.auth.userId,
            },
          });
          await tx.productionOrder.update({
            where: { id: order.id },
            data: {
              laborCost: { increment: cost.toFixed(4) },
              totalCost: { increment: cost.toFixed(4) },
            },
          });
        }
        return log;
      });
      return reply.status(201).send({ success: true, data: rec });
    }
  );

  // ============================================================================
  // MRP (MATERIAL REQUIREMENTS PLANNING)
  // ============================================================================
  app.get(
    '/manufacturing/mrp/runs',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] },
    async (request) => {
      const runs = await prisma.mrpRun.findMany({
        where: { organizationId: request.auth.organizationId, AND: [buildMfgBranchWhere(request.auth)] },
        include: { lines: true },
        orderBy: { createdAt: 'desc' },
        take: 25,
      });
      return { success: true, data: runs };
    }
  );

  app.post(
    '/manufacturing/mrp/run',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_ORDERS_CREATE)] },
    async (request, reply) => {
      const body = z
        .object({
          warehouseId: z.string().uuid().optional().nullable(),
          branchId: z.string().uuid().optional().nullable(),
          notes: z.string().max(300).optional(),
        })
        .strict()
        .parse(request.body ?? {});
      const run = await prisma.$transaction((tx) => executeMrpRun(tx, request.auth, body));
      return reply.status(201).send({ success: true, data: run });
    }
  );

  app.post(
    '/manufacturing/mrp/runs/:id/create-pr',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.PROCUREMENT_CREATE)] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z.object({ warehouseId: z.string().uuid() }).parse(request.body);
      const pr = await prisma.$transaction((tx) =>
        createPurchaseRequestFromMrp(tx, request.auth, id, body.warehouseId)
      );
      return reply.status(201).send({ success: true, data: pr });
    }
  );

  // ============================================================================
  // QUALITY CONTROL & TRACEABILITY
  // ============================================================================
  app.get(
    '/manufacturing/quality',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] },
    async (request) => {
      const rows = await prisma.qualityInspection.findMany({
        where: { organizationId: request.auth.organizationId, AND: [buildMfgBranchWhere(request.auth)] },
        include: { productionOrder: { select: { orderNumber: true } } },
        orderBy: { inspectedAt: 'desc' },
        take: 100,
      });
      return { success: true, data: rows };
    }
  );

  app.post(
    '/manufacturing/quality/inspect',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_QUALITY_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          productionOrderId: z.string().uuid().optional().nullable(),
          productionOutputId: z.string().uuid().optional().nullable(),
          warehouseId: z.string().uuid().optional().nullable(),
          productId: z.string().uuid(),
          batchNumber: z.string().max(64).optional().nullable(),
          inspectionType: z.enum(['INCOMING', 'IN_PROCESS', 'FINISHED_GOODS']).default('FINISHED_GOODS'),
          status: z.enum(['PASSED', 'FAILED', 'REWORK']),
          inspectedQty: posNum,
          passedQty: nonNegNum.optional(),
          failedQty: nonNegNum.optional(),
          defectCategory: z.string().max(120).optional(),
          checklist: z.array(z.object({ item: z.string(), passed: z.boolean(), note: z.string().optional() })).optional(),
          notes: z.string().max(500).optional(),
          attachmentUrl: z.string().max(500).optional(),
        })
        .strict()
        .parse(request.body);
      const qc = await prisma.$transaction((tx) => inspectQualityAndReleaseOutput(tx, request.auth, body));
      return reply.status(201).send({ success: true, data: qc });
    }
  );

  app.get(
    '/manufacturing/traceability',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_READ)] },
    async (request) => {
      const q = z.object({ batch: z.string().min(1).max(100) }).parse(request.query);
      const data = await traceManufacturingBatch(request.auth.organizationId, q.batch);
      return { success: true, data };
    }
  );

  // ============================================================================
  // REPORTS (16 REPORTS + CSV EXPORT)
  // ============================================================================
  app.get(
    '/manufacturing/reports',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_REPORTS_READ)] },
    async (request) => {
      const q = z
        .object({
          from: z.string().optional(),
          to: z.string().optional(),
          branchId: z.string().uuid().optional(),
          warehouseId: z.string().uuid().optional(),
          productId: z.string().uuid().optional(),
          status: z.string().optional(),
          orderId: z.string().uuid().optional(),
        })
        .parse(request.query);
      const data = await getAllManufacturingReports(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/manufacturing/reports/export',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.MANUFACTURING_REPORTS_READ)] },
    async (request, reply) => {
      const q = z
        .object({
          report: z.enum(['orders', 'consumption', 'shortages', 'costing', 'quality']).default('orders'),
          from: z.string().optional(),
          to: z.string().optional(),
        })
        .parse(request.query);

      const data = await getAllManufacturingReports(request.auth, q);
      const esc = (v: unknown) => {
        const s = String(v ?? '');
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines: string[] = [];
      if (q.report === 'orders') {
        lines.push('OrderNumber,Product,Status,PlannedQty,CompletedQty,ScrapQty,Variance,TotalCost,UnitCost');
        for (const r of data.orderReports) {
          lines.push([r.orderNumber, r.productName, r.status, r.plannedQty, r.completedQty, r.scrapQty, r.varianceQty, r.totalCost, r.unitCost].map(esc).join(','));
        }
      } else if (q.report === 'consumption') {
        lines.push('Material,PlannedQty,ActualQty,Variance,TotalCost');
        for (const r of data.materialConsumption) {
          lines.push([r.name, r.plannedQty, r.actualQty, r.varianceQty, r.totalCost].map(esc).join(','));
        }
      } else if (q.report === 'shortages') {
        lines.push('Material,GrossReq,Available,NetReq,Suggestion,SuggestedQty');
        for (const r of data.materialShortages) {
          lines.push([r.materialName, r.grossRequirement, r.availableStock, r.netRequirement, r.suggestionType, r.suggestedQty].map(esc).join(','));
        }
      } else if (q.report === 'costing') {
        lines.push('OrderNumber,Product,MaterialCost,LaborCost,MachineCost,OverheadCost,TotalCost,UnitCost');
        for (const r of data.productionCostReport) {
          lines.push([r.orderNumber, r.productName, r.materialCost, r.laborCost, r.machineCost, r.overheadCost, r.totalCost, r.unitCost].map(esc).join(','));
        }
      } else {
        lines.push('Product,Batch,Type,Status,InspectedQty,PassedQty,FailedQty,Defect');
        for (const r of data.qualityControl) {
          lines.push([r.productName, r.batchNumber, r.inspectionType, r.status, r.inspectedQty, r.passedQty, r.failedQty, r.defectCategory].map(esc).join(','));
        }
      }

      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="ombor-mfg-${q.report}.csv"`)
        .send('\uFEFF' + lines.join('\r\n'));
    }
  );
}
