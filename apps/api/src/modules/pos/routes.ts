import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { PERMISSIONS, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import { applyStockMovement } from '../warehouse/service.js';
import {
  assertSufficientDrawerCash,
  buildShiftReport,
  processPosSale,
  resolveFinancialAccount,
} from './service.js';

const saleItemSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().optional().nullable(),
  quantity: z.union([z.number().positive(), z.string()]),
  unitPrice: z.union([z.number().min(0), z.string()]),
  discount: z.union([z.number().min(0), z.string()]).default(0),
  discountPercent: z.union([z.number().min(0).max(100), z.string()]).default(0),
  taxPercent: z.union([z.number().min(0).max(100), z.string()]).default(0),
});

const paymentSchema = z.object({
  method: z.enum(['CASH', 'CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'LOYALTY', 'BANK']),
  amount: z.union([z.number().positive(), z.string()]),
  reference: z.string().optional(),
});

const saleCreateSchema = z.object({
  registerId: z.string().uuid(),
  shiftId: z.string().uuid(),
  customerId: z.string().uuid().optional().nullable(),
  idempotencyKey: z.string().min(8).default(() => crypto.randomUUID()),
  notes: z.string().optional(),
  orderDiscountPercent: z.union([z.number().min(0).max(100), z.string()]).default(0),
  isOffline: z.boolean().default(false),
  offlineCreatedAt: z.string().optional(),
  items: z.array(saleItemSchema).min(1),
  payments: z.array(paymentSchema).min(1),
});

export async function posRoutes(app: FastifyInstance) {
  // ============================================================================
  // REGISTERS
  // ============================================================================
  app.get('/pos/registers', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const query = z.object({ includeInactive: z.enum(['true', 'false']).default('false') }).parse(request.query);
    const registers = await prisma.posRegister.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.includeInactive === 'true' ? {} : { isActive: true }),
      },
      include: {
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        shifts: {
          where: { status: 'OPEN' },
          take: 1,
          orderBy: { openedAt: 'desc' },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    return { success: true, data: registers };
  });

  app.post('/pos/registers', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_SETTINGS)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(2),
        code: z.string().optional(),
        branchId: z.string().uuid(),
        warehouseId: z.string().uuid(),
        cashAccountId: z.string().uuid().optional().nullable(),
        cardAccountId: z.string().uuid().optional().nullable(),
        receiptHeader: z.string().optional(),
        receiptFooter: z.string().optional(),
        receiptWidth: z.enum(['58mm', '80mm']).default('80mm'),
        autoPrintReceipt: z.boolean().default(false),
      })
      .parse(request.body);

    const [branch, warehouse] = await Promise.all([
      prisma.branch.findFirst({ where: { id: body.branchId, organizationId: request.auth.organizationId } }),
      prisma.warehouse.findFirst({ where: { id: body.warehouseId, organizationId: request.auth.organizationId } }),
    ]);
    if (!branch) throw new NotFoundError('Branch');
    if (!warehouse) throw new NotFoundError('Warehouse');

    const register = await prisma.posRegister.create({
      data: { organizationId: request.auth.organizationId, ...body },
      include: {
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        shifts: { where: { status: 'OPEN' }, take: 1 },
      },
    });
    return reply.status(201).send({ success: true, data: register });
  });

  app.patch('/pos/registers/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_SETTINGS)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        name: z.string().min(2).optional(),
        code: z.string().optional().nullable(),
        warehouseId: z.string().uuid().optional(),
        cashAccountId: z.string().uuid().optional().nullable(),
        cardAccountId: z.string().uuid().optional().nullable(),
        receiptHeader: z.string().optional().nullable(),
        receiptFooter: z.string().optional().nullable(),
        receiptWidth: z.enum(['58mm', '80mm']).optional(),
        autoPrintReceipt: z.boolean().optional(),
        isActive: z.boolean().optional(),
      })
      .parse(request.body);

    const existing = await prisma.posRegister.findFirst({
      where: { id, organizationId: request.auth.organizationId },
    });
    if (!existing) throw new NotFoundError('PosRegister');

    if (body.warehouseId) {
      const wh = await prisma.warehouse.findFirst({
        where: { id: body.warehouseId, organizationId: request.auth.organizationId },
      });
      if (!wh) throw new NotFoundError('Warehouse');
    }

    const updated = await prisma.posRegister.update({
      where: { id },
      data: body,
      include: {
        branch: { select: { id: true, name: true } },
        warehouse: { select: { id: true, name: true } },
        shifts: { where: { status: 'OPEN' }, take: 1 },
      },
    });
    return { success: true, data: updated };
  });

  // ============================================================================
  // PRODUCT & BARCODE LOOKUP FOR POS TERMINAL
  // ============================================================================
  app.get('/pos/lookup', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const query = z
      .object({
        q: z.string().optional(),
        categoryId: z.string().uuid().optional(),
        warehouseId: z.string().uuid().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(40),
      })
      .parse(request.query);

    const search = query.q?.trim();
    const products = await prisma.product.findMany({
      where: {
        organizationId: request.auth.organizationId,
        isArchived: false,
        ...(query.categoryId ? { categoryId: query.categoryId } : {}),
        ...(search
          ? {
              OR: [
                { barcode: { equals: search, mode: 'insensitive' } },
                { sku: { contains: search, mode: 'insensitive' } },
                { name: { contains: search, mode: 'insensitive' } },
                { nameUz: { contains: search, mode: 'insensitive' } },
                { nameRu: { contains: search, mode: 'insensitive' } },
                { barcodes: { some: { barcode: { equals: search, mode: 'insensitive' } } } },
              ],
            }
          : {}),
      },
      include: {
        category: { select: { id: true, name: true, nameUz: true, nameRu: true } },
        unit: { select: { id: true, name: true, shortName: true } },
        taxRate: { select: { id: true, name: true, ratePercent: true } },
        barcodes: { select: { barcode: true, format: true, isPrimary: true } },
        stockBalances: query.warehouseId
          ? { where: { warehouseId: query.warehouseId }, select: { onHand: true, reserved: true } }
          : { select: { warehouseId: true, onHand: true, reserved: true } },
      },
      orderBy: { name: 'asc' },
      take: query.limit,
    });

    const enriched = products.map((p) => {
      const onHand = p.stockBalances.reduce((acc, b) => acc.plus(b.onHand.toString()), d(0));
      const reserved = p.stockBalances.reduce((acc, b) => acc.plus(b.reserved.toString()), d(0));
      const available = onHand.minus(reserved);
      return {
        id: p.id,
        name: p.name,
        nameUz: p.nameUz,
        nameRu: p.nameRu,
        sku: p.sku,
        barcode: p.barcode,
        barcodes: p.barcodes,
        salePrice: p.salePrice.toString(),
        minSalePrice: p.minSalePrice.toString(),
        trackInventory: p.trackInventory,
        category: p.category,
        unit: p.unit,
        taxPercent: p.taxRate?.ratePercent.toString() ?? '0',
        onHand: onHand.toFixed(2),
        available: available.toFixed(2),
      };
    });

    return { success: true, data: enriched };
  });

  // ============================================================================
  // SHIFTS, CASH IN/OUT, X-REPORT, Z-REPORT
  // ============================================================================
  app.get('/pos/shifts', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const query = z
      .object({
        registerId: z.string().uuid().optional(),
        status: z.enum(['OPEN', 'CLOSED']).optional(),
        limit: z.coerce.number().int().min(1).max(100).default(30),
      })
      .parse(request.query);

    const shifts = await prisma.posShift.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.registerId ? { registerId: query.registerId } : {}),
        ...(query.status ? { status: query.status } : {}),
      },
      include: {
        register: { select: { id: true, name: true, code: true } },
        _count: { select: { sales: true, cashMovements: true, returns: true } },
      },
      orderBy: { openedAt: 'desc' },
      take: query.limit,
    });
    return { success: true, data: shifts };
  });

  app.get('/pos/shifts/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const report = await prisma.$transaction((tx) => buildShiftReport(tx, request.auth.organizationId, id));
    return { success: true, data: report };
  });

  app.post('/pos/shifts/open', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_SHIFT_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        registerId: z.string().uuid(),
        openingCash: z.union([z.number().min(0), z.string()]).default(0),
        notes: z.string().optional(),
      })
      .parse(request.body);

    const register = await prisma.posRegister.findFirst({
      where: { id: body.registerId, organizationId: request.auth.organizationId, isActive: true },
    });
    if (!register) throw new NotFoundError('PosRegister');

    const openShift = await prisma.posShift.findFirst({
      where: { registerId: body.registerId, organizationId: request.auth.organizationId, status: 'OPEN' },
    });
    if (openShift) {
      throw new ConflictError('SHIFT_ALREADY_OPEN', 'This register already has an open shift');
    }

    const shift = await prisma.$transaction(async (tx) => {
      const shiftNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'POS_SHIFT', 'SHF');
      const created = await tx.posShift.create({
        data: {
          organizationId: request.auth.organizationId,
          registerId: body.registerId,
          cashierId: request.auth.userId,
          shiftNumber,
          openingCash: d(body.openingCash).toFixed(4),
          notes: body.notes,
        },
      });
      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosShift',
          entityId: created.id,
          action: 'OPEN',
          afterJson: { shiftNumber, openingCash: created.openingCash.toString(), registerId: register.id },
        },
        tx
      );
      return created;
    });
    return reply.status(201).send({ success: true, data: shift });
  });

  app.post('/pos/shifts/:id/cash-in', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_CASH_IO)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        amount: z.union([z.number().positive(), z.string()]),
        reason: z.string().min(2),
      })
      .parse(request.body);

    const amt = d(body.amount);
    if (amt.lessThanOrEqualTo(0)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'Amount must be positive');
    }

    const movement = await prisma.$transaction(async (tx) => {
      const shift = await tx.posShift.findFirst({
        where: { id, organizationId: request.auth.organizationId, status: 'OPEN' },
        include: { register: true },
      });
      if (!shift) throw new NotFoundError('Open PosShift');

      const account = await resolveFinancialAccount(tx, request.auth.organizationId, shift.register, 'CASH');
      let finTxId: string | null = null;
      if (account) {
        await tx.financialAccount.update({
          where: { id: account.id },
          data: { balance: d(account.balance.toString()).plus(amt).toFixed(4) },
        });
        const finTx = await tx.financialTransaction.create({
          data: {
            organizationId: request.auth.organizationId,
            accountId: account.id,
            type: 'INCOME',
            amount: amt.toFixed(4),
            currency: account.currency,
            baseAmount: amt.toFixed(4),
            referenceType: 'POS_CASH_IN',
            referenceId: shift.id,
            description: `POS Cash-In (${shift.shiftNumber ?? shift.id}): ${body.reason}`,
            idempotencyKey: `pos-cash-in:${shift.id}:${crypto.randomUUID()}`,
            createdById: request.auth.userId,
          },
        });
        finTxId = finTx.id;
      }

      const cm = await tx.posCashMovement.create({
        data: {
          organizationId: request.auth.organizationId,
          shiftId: shift.id,
          type: 'CASH_IN',
          amount: amt.toFixed(4),
          reason: body.reason,
          financialTxId: finTxId,
          createdById: request.auth.userId,
        },
      });

      await tx.posShift.update({
        where: { id: shift.id },
        data: { cashIns: d(shift.cashIns.toString()).plus(amt).toFixed(4) },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosShift',
          entityId: shift.id,
          action: 'CASH_IN',
          afterJson: { amount: amt.toFixed(4), reason: body.reason },
        },
        tx
      );
      return cm;
    });

    return reply.status(201).send({ success: true, data: movement });
  });

  app.post('/pos/shifts/:id/cash-out', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_CASH_IO)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        amount: z.union([z.number().positive(), z.string()]),
        reason: z.string().min(2),
        type: z.enum(['CASH_OUT', 'COLLECTION']).default('CASH_OUT'),
      })
      .parse(request.body);

    const amt = d(body.amount);
    if (amt.lessThanOrEqualTo(0)) {
      throw new UnprocessableError('VALIDATION_ERROR', 'Amount must be positive');
    }

    const movement = await prisma.$transaction(async (tx) => {
      const shift = await tx.posShift.findFirst({
        where: { id, organizationId: request.auth.organizationId, status: 'OPEN' },
        include: { register: true },
      });
      if (!shift) throw new NotFoundError('Open PosShift');

      const report = await buildShiftReport(tx, request.auth.organizationId, shift.id);
      assertSufficientDrawerCash(report.expectedCash, amt.toFixed(4));

      const account = await resolveFinancialAccount(tx, request.auth.organizationId, shift.register, 'CASH');
      let finTxId: string | null = null;
      if (account) {
        await tx.financialAccount.update({
          where: { id: account.id },
          data: { balance: d(account.balance.toString()).minus(amt).toFixed(4) },
        });
        const finTx = await tx.financialTransaction.create({
          data: {
            organizationId: request.auth.organizationId,
            accountId: account.id,
            type: 'EXPENSE',
            amount: amt.toFixed(4),
            currency: account.currency,
            baseAmount: amt.toFixed(4),
            referenceType: 'POS_CASH_OUT',
            referenceId: shift.id,
            description: `POS ${body.type} (${shift.shiftNumber ?? shift.id}): ${body.reason}`,
            idempotencyKey: `pos-cash-out:${shift.id}:${crypto.randomUUID()}`,
            createdById: request.auth.userId,
          },
        });
        finTxId = finTx.id;
      }

      const cm = await tx.posCashMovement.create({
        data: {
          organizationId: request.auth.organizationId,
          shiftId: shift.id,
          type: body.type,
          amount: amt.toFixed(4),
          reason: body.reason,
          financialTxId: finTxId,
          createdById: request.auth.userId,
        },
      });

      await tx.posShift.update({
        where: { id: shift.id },
        data: { cashOuts: d(shift.cashOuts.toString()).plus(amt).toFixed(4) },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosShift',
          entityId: shift.id,
          action: body.type,
          afterJson: { amount: amt.toFixed(4), reason: body.reason },
        },
        tx
      );
      return cm;
    });

    return reply.status(201).send({ success: true, data: movement });
  });

  app.get('/pos/shifts/:id/x-report', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_X_REPORT)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const report = await prisma.$transaction((tx) => buildShiftReport(tx, request.auth.organizationId, id));
    return { success: true, data: { reportType: 'X_REPORT', generatedAt: new Date().toISOString(), ...report } };
  });

  app.get('/pos/shifts/:id/z-report', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_Z_REPORT)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const report = await prisma.$transaction((tx) => buildShiftReport(tx, request.auth.organizationId, id));
    if (report.status !== 'CLOSED') {
      throw new UnprocessableError('INVALID_TRANSITION', 'Z-Report is only finalized after shift is closed');
    }
    return { success: true, data: { reportType: 'Z_REPORT', generatedAt: report.closedAt, ...report } };
  });

  app.post('/pos/shifts/:id/close', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_SHIFT_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        closingCash: z.union([z.number().min(0), z.string()]),
        discrepancyReason: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(request.body);

    const zReport = await prisma.$transaction(async (tx) => {
      const shift = await tx.posShift.findFirst({
        where: { id, organizationId: request.auth.organizationId, status: 'OPEN' },
      });
      if (!shift) throw new NotFoundError('Open PosShift');

      const summary = await buildShiftReport(tx, request.auth.organizationId, shift.id);
      const actualCash = d(body.closingCash);
      const expectedCash = d(summary.expectedCash);
      const discrepancy = actualCash.minus(expectedCash);

      const cardCombined = d(summary.paymentBreakdown.CARD)
        .plus(summary.paymentBreakdown.QR)
        .plus(summary.paymentBreakdown.PAYME)
        .plus(summary.paymentBreakdown.CLICK)
        .plus(summary.paymentBreakdown.UZUM)
        .plus(summary.paymentBreakdown.BANK);

      await tx.posShift.update({
        where: { id: shift.id },
        data: {
          status: 'CLOSED',
          closingCash: actualCash.toFixed(4),
          actualCash: actualCash.toFixed(4),
          expectedCash: expectedCash.toFixed(4),
          discrepancy: discrepancy.toFixed(4),
          discrepancyReason: body.discrepancyReason,
          notes: body.notes ?? shift.notes,
          cashSales: summary.paymentBreakdown.CASH,
          cardSales: cardCombined.toFixed(4),
          otherSales: summary.paymentBreakdown.LOYALTY,
          totalSales: summary.grossSales,
          totalReturns: summary.totalReturns,
          cashIns: summary.cashIns,
          cashOuts: summary.cashOuts,
          discountTotal: summary.discountTotal,
          taxTotal: summary.taxTotal,
          closedById: request.auth.userId,
          closedAt: new Date(),
        },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosShift',
          entityId: shift.id,
          action: 'CLOSE',
          afterJson: {
            expectedCash: expectedCash.toFixed(4),
            actualCash: actualCash.toFixed(4),
            discrepancy: discrepancy.toFixed(4),
          },
        },
        tx
      );

      const finalReport = await buildShiftReport(tx, request.auth.organizationId, shift.id);
      return { reportType: 'Z_REPORT', generatedAt: finalReport.closedAt, ...finalReport };
    });

    return { success: true, data: zReport };
  });

  // ============================================================================
  // SALES, CHECKOUT, RECEIPTS, VOIDS, RETURNS & OFFLINE SYNC
  // ============================================================================
  app.get('/pos/sales', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const query = z
      .object({
        shiftId: z.string().uuid().optional(),
        registerId: z.string().uuid().optional(),
        status: z.string().optional(),
        search: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(100).default(50),
      })
      .parse(request.query);

    const sales = await prisma.posSale.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.shiftId ? { shiftId: query.shiftId } : {}),
        ...(query.registerId ? { registerId: query.registerId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? { receiptNumber: { contains: query.search, mode: 'insensitive' } }
          : {}),
      },
      include: {
        items: true,
        payments: true,
        customer: { select: { id: true, name: true, phone: true } },
        returns: { include: { items: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: query.limit,
    });
    return { success: true, data: sales };
  });

  app.get('/pos/sales/:id/receipt', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const sale = await prisma.posSale.findFirst({
      where: { id, organizationId: request.auth.organizationId },
      include: {
        items: true,
        payments: true,
        customer: { select: { id: true, name: true, phone: true } },
        register: {
          include: {
            branch: { select: { id: true, name: true, address: true, phone: true } },
          },
        },
        shift: { select: { id: true, shiftNumber: true, cashierId: true } },
        returns: { include: { items: true } },
      },
    });
    if (!sale) throw new NotFoundError('PosSale');

    const [org, cashier] = await Promise.all([
      prisma.organization.findUnique({
        where: { id: request.auth.organizationId },
        select: { name: true, defaultCurrency: true, legalEntities: { take: 1 } },
      }),
      sale.cashierId
        ? prisma.user.findUnique({ where: { id: sale.cashierId }, select: { fullName: true } })
        : Promise.resolve(null),
    ]);

    return {
      success: true,
      data: {
        organization: org,
        cashierName: cashier?.fullName ?? null,
        sale,
      },
    };
  });

  app.post('/pos/sales', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request, reply) => {
    const body = saleCreateSchema.parse(request.body);

    const hasDiscount =
      d(body.orderDiscountPercent).greaterThan(0) ||
      body.items.some((i) => d(i.discount).greaterThan(0) || d(i.discountPercent).greaterThan(0));

    if (hasDiscount && !request.auth.permissions.includes(PERMISSIONS.POS_DISCOUNT)) {
      throw new ForbiddenError('Missing required permission: pos:discount');
    }

    const sale = await prisma.$transaction((tx) =>
      processPosSale(tx, request.auth.organizationId, request.auth.userId, body)
    );
    return reply.status(201).send({ success: true, data: sale });
  });

  app.post('/pos/sales/:id/void', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_VOID)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ reason: z.string().min(2) }).parse(request.body);

    const voided = await prisma.$transaction(async (tx) => {
      const sale = await tx.posSale.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        include: { items: true, payments: true, register: true, shift: true },
      });
      if (!sale) throw new NotFoundError('PosSale');
      if (sale.status === 'VOIDED') {
        throw new UnprocessableError('SALE_ALREADY_VOIDED', 'Sale is already voided');
      }
      if (sale.status === 'RETURNED' || sale.status === 'PARTIALLY_RETURNED') {
        throw new UnprocessableError('SALE_ALREADY_RETURNED', 'Cannot void a sale with returns');
      }

      // Restore stock
      for (let i = 0; i < sale.items.length; i++) {
        const item = sale.items[i];
        const prod = await tx.product.findUnique({
          where: { id: item.productId },
          select: { purchasePrice: true, trackInventory: true },
        });
        if (!prod?.trackInventory) continue;
        await applyStockMovement(tx, {
          organizationId: request.auth.organizationId,
          warehouseId: sale.register.warehouseId,
          productId: item.productId,
          variantId: item.variantId,
          movementType: 'RETURN_IN',
          quantityDelta: item.quantity.toString(),
          unitCost: prod.purchasePrice.toString(),
          referenceType: 'POS_VOID',
          referenceId: sale.id,
          idempotencyKey: `pos-void:${sale.id}:${i}`,
          notes: `Void ${sale.receiptNumber}: ${body.reason}`,
          createdById: request.auth.userId,
        });
      }

      // Reverse financial transactions
      let remainingChange = d(sale.changeAmount.toString());
      let voidCash = d(0);
      let voidCard = d(0);
      let voidOther = d(0);

      for (let i = 0; i < sale.payments.length; i++) {
        const p = sale.payments[i];
        let netAmt = d(p.amount.toString());
        if (p.method === 'CASH' && remainingChange.greaterThan(0)) {
          const deduct = remainingChange.greaterThan(netAmt) ? netAmt : remainingChange;
          netAmt = netAmt.minus(deduct);
          remainingChange = remainingChange.minus(deduct);
        }

        if (netAmt.greaterThan(0) && p.method !== 'LOYALTY') {
          const account = await resolveFinancialAccount(tx, request.auth.organizationId, sale.register, p.method);
          if (account) {
            await tx.financialAccount.update({
              where: { id: account.id },
              data: { balance: d(account.balance.toString()).minus(netAmt).toFixed(4) },
            });
            await tx.financialTransaction.create({
              data: {
                organizationId: request.auth.organizationId,
                accountId: account.id,
                type: 'REFUND',
                amount: netAmt.toFixed(4),
                currency: account.currency,
                baseAmount: netAmt.toFixed(4),
                referenceType: 'POS_VOID',
                referenceId: sale.id,
                description: `Void POS Sale ${sale.receiptNumber}: ${body.reason}`,
                idempotencyKey: `pos-void-fin:${sale.id}:${i}`,
                createdById: request.auth.userId,
              },
            });
          }
        }

        await tx.posPayment.update({ where: { id: p.id }, data: { status: 'REVERSED' } });
        if (p.method === 'CASH') voidCash = voidCash.plus(netAmt);
        else if (['CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'BANK'].includes(p.method)) voidCard = voidCard.plus(netAmt);
        else voidOther = voidOther.plus(netAmt);
      }

      if (sale.customerId) {
        await tx.customer.update({
          where: { id: sale.customerId },
          data: {
            totalSpent: { decrement: sale.totalAmount },
          },
        });
      }

      await tx.posShift.update({
        where: { id: sale.shiftId },
        data: {
          cashSales: d(sale.shift.cashSales.toString()).minus(voidCash).toFixed(4),
          cardSales: d(sale.shift.cardSales.toString()).minus(voidCard).toFixed(4),
          otherSales: d(sale.shift.otherSales.toString()).minus(voidOther).toFixed(4),
          totalSales: d(sale.shift.totalSales.toString()).minus(sale.totalAmount.toString()).toFixed(4),
        },
      });

      const updated = await tx.posSale.update({
        where: { id: sale.id },
        data: {
          status: 'VOIDED',
          voidedAt: new Date(),
          voidedById: request.auth.userId,
          voidReason: body.reason,
        },
        include: { items: true, payments: true },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosSale',
          entityId: sale.id,
          action: 'VOID',
          afterJson: { receiptNumber: sale.receiptNumber, reason: body.reason },
        },
        tx
      );

      return updated;
    });

    return { success: true, data: voided };
  });

  app.get('/pos/returns', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const returns = await prisma.posReturn.findMany({
      where: { organizationId: request.auth.organizationId },
      include: {
        sale: { select: { id: true, receiptNumber: true, totalAmount: true } },
        items: true,
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return { success: true, data: returns };
  });

  app.post('/pos/returns', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_RETURN)] }, async (request, reply) => {
    const body = z
      .object({
        saleId: z.string().uuid(),
        shiftId: z.string().uuid().optional(),
        reason: z.string().min(2),
        disposition: z.enum(['RESTOCK', 'WRITE_OFF']).default('RESTOCK'),
        refundMethod: z.enum(['CASH', 'CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'BANK']).default('CASH'),
        items: z
          .array(
            z.object({
              productId: z.string().uuid(),
              quantity: z.union([z.number().positive(), z.string()]),
            })
          )
          .min(1),
      })
      .parse(request.body);

    const ret = await prisma.$transaction(async (tx) => {
      const sale = await tx.posSale.findFirst({
        where: { id: body.saleId, organizationId: request.auth.organizationId },
        include: { items: true, register: true },
      });
      if (!sale) throw new NotFoundError('PosSale');
      if (sale.status === 'VOIDED') {
        throw new UnprocessableError('SALE_ALREADY_VOIDED', 'Cannot return a voided sale');
      }

      // Resolve shift: use provided open shift, or register's current open shift, or sale's shift
      let targetShift = body.shiftId
        ? await tx.posShift.findFirst({ where: { id: body.shiftId, organizationId: request.auth.organizationId, status: 'OPEN' } })
        : await tx.posShift.findFirst({
            where: { registerId: sale.registerId, organizationId: request.auth.organizationId, status: 'OPEN' },
            orderBy: { openedAt: 'desc' },
          });
      if (!targetShift) {
        targetShift = await tx.posShift.findUnique({ where: { id: sale.shiftId } });
      }
      if (!targetShift) throw new NotFoundError('PosShift');

      let totalRefund = d(0);
      const returnItemsToCreate: Array<{
        saleItemId: string;
        productId: string;
        variantId: string | null;
        quantity: string;
        unitPrice: string;
        lineTotal: string;
      }> = [];

      for (const reqItem of body.items) {
        const saleItem = sale.items.find((i) => i.productId === reqItem.productId);
        if (!saleItem) {
          throw new UnprocessableError('OVER_RETURN_QTY', 'Product is not part of this sale');
        }
        const qtyToReturn = d(reqItem.quantity);
        const maxReturnable = d(saleItem.quantity.toString()).minus(d(saleItem.returnedQty.toString()));
        if (qtyToReturn.greaterThan(maxReturnable)) {
          throw new UnprocessableError(
            'OVER_RETURN_QTY',
            `Cannot return ${qtyToReturn.toFixed(2)}; only ${maxReturnable.toFixed(2)} remaining`
          );
        }

        // Prorate net lineTotal proportionally to quantity sold
        const effectiveUnitTotal = d(saleItem.lineTotal.toString()).div(d(saleItem.quantity.toString()));
        const refundLineTotal = effectiveUnitTotal.times(qtyToReturn);
        totalRefund = totalRefund.plus(refundLineTotal);

        returnItemsToCreate.push({
          saleItemId: saleItem.id,
          productId: saleItem.productId,
          variantId: saleItem.variantId,
          quantity: qtyToReturn.toFixed(4),
          unitPrice: effectiveUnitTotal.toFixed(4),
          lineTotal: refundLineTotal.toFixed(4),
        });

        await tx.posSaleItem.update({
          where: { id: saleItem.id },
          data: { returnedQty: d(saleItem.returnedQty.toString()).plus(qtyToReturn).toFixed(4) },
        });
      }

      const returnNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'POS_RETURN', 'PRET');

      // Financial refund
      let finTxId: string | null = null;
      const account = await resolveFinancialAccount(tx, request.auth.organizationId, sale.register, body.refundMethod);
      if (account && totalRefund.greaterThan(0)) {
        await tx.financialAccount.update({
          where: { id: account.id },
          data: { balance: d(account.balance.toString()).minus(totalRefund).toFixed(4) },
        });
        const finTx = await tx.financialTransaction.create({
          data: {
            organizationId: request.auth.organizationId,
            accountId: account.id,
            type: 'REFUND',
            amount: totalRefund.toFixed(4),
            currency: account.currency,
            baseAmount: totalRefund.toFixed(4),
            referenceType: 'POS_RETURN',
            description: `POS Return ${returnNumber} (for ${sale.receiptNumber})`,
            idempotencyKey: `pos-ret-fin:${returnNumber}`,
            createdById: request.auth.userId,
          },
        });
        finTxId = finTx.id;
      }

      const createdReturn = await tx.posReturn.create({
        data: {
          organizationId: request.auth.organizationId,
          saleId: sale.id,
          shiftId: targetShift.id,
          returnNumber,
          reason: body.reason,
          disposition: body.disposition,
          refundMethod: body.refundMethod,
          totalAmount: totalRefund.toFixed(4),
          financialTxId: finTxId,
          createdById: request.auth.userId,
          items: { create: returnItemsToCreate },
        },
        include: { items: true },
      });

      // Stock ledger update
      for (let i = 0; i < returnItemsToCreate.length; i++) {
        const ri = returnItemsToCreate[i];
        const prod = await tx.product.findUnique({
          where: { id: ri.productId },
          select: { purchasePrice: true, trackInventory: true },
        });
        if (!prod?.trackInventory) continue;
        if (body.disposition === 'RESTOCK') {
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: sale.register.warehouseId,
            productId: ri.productId,
            variantId: ri.variantId,
            movementType: 'RETURN_IN',
            quantityDelta: ri.quantity,
            unitCost: prod.purchasePrice.toString(),
            referenceType: 'POS_RETURN',
            referenceId: createdReturn.id,
            idempotencyKey: `pos-ret:${createdReturn.id}:${i}`,
            notes: `POS Return ${returnNumber}`,
            createdById: request.auth.userId,
          });
        } else {
          // Record return then write-off so physical damage is audited in StockMovement without inflating sellable stock
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: sale.register.warehouseId,
            productId: ri.productId,
            variantId: ri.variantId,
            movementType: 'RETURN_IN',
            quantityDelta: ri.quantity,
            unitCost: prod.purchasePrice.toString(),
            referenceType: 'POS_RETURN',
            referenceId: createdReturn.id,
            idempotencyKey: `pos-ret-in:${createdReturn.id}:${i}`,
            notes: `POS Return (Damaged) ${returnNumber}`,
            createdById: request.auth.userId,
          });
          await applyStockMovement(tx, {
            organizationId: request.auth.organizationId,
            warehouseId: sale.register.warehouseId,
            productId: ri.productId,
            variantId: ri.variantId,
            movementType: 'WRITE_OFF',
            quantityDelta: `-${ri.quantity}`,
            unitCost: prod.purchasePrice.toString(),
            referenceType: 'POS_RETURN',
            referenceId: createdReturn.id,
            idempotencyKey: `pos-ret-wo:${createdReturn.id}:${i}`,
            notes: `POS Return Write-off ${returnNumber}: ${body.reason}`,
            createdById: request.auth.userId,
          });
        }
      }

      // Check whether sale is now fully or partially returned
      const updatedItems = await tx.posSaleItem.findMany({ where: { posSaleId: sale.id } });
      const allReturned = updatedItems.every((it) => d(it.returnedQty.toString()).greaterThanOrEqualTo(d(it.quantity.toString())));
      const newReturnedAmount = d(sale.returnedAmount.toString()).plus(totalRefund);

      await tx.posSale.update({
        where: { id: sale.id },
        data: {
          returnedAmount: newReturnedAmount.toFixed(4),
          status: allReturned ? 'RETURNED' : 'PARTIALLY_RETURNED',
        },
      });

      await tx.posShift.update({
        where: { id: targetShift.id },
        data: {
          totalReturns: d(targetShift.totalReturns.toString()).plus(totalRefund).toFixed(4),
        },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosReturn',
          entityId: createdReturn.id,
          action: 'CREATE',
          afterJson: { returnNumber, totalAmount: totalRefund.toFixed(4), disposition: body.disposition },
        },
        tx
      );

      return createdReturn;
    });

    return reply.status(201).send({ success: true, data: ret });
  });

  // ============================================================================
  // OFFLINE BATCH SYNC (IDEMPOTENT)
  // ============================================================================
  app.post('/pos/offline/sync', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request) => {
    const body = z
      .object({
        sales: z.array(saleCreateSchema).min(1).max(100),
      })
      .parse(request.body);

    const results: Array<{
      idempotencyKey: string;
      status: 'SYNCED' | 'FAILED';
      saleId?: string;
      receiptNumber?: string;
      error?: string;
    }> = [];

    for (const saleInput of body.sales) {
      try {
        const syncedSale = await prisma.$transaction(async (tx) => {
          const sale = await processPosSale(tx, request.auth.organizationId, request.auth.userId, {
            ...saleInput,
            isOffline: true,
          });
          await tx.posOfflineQueue.upsert({
            where: {
              organizationId_idempotencyKey: {
                organizationId: request.auth.organizationId,
                idempotencyKey: saleInput.idempotencyKey,
              },
            },
            create: {
              organizationId: request.auth.organizationId,
              registerId: saleInput.registerId,
              idempotencyKey: saleInput.idempotencyKey,
              payload: saleInput as unknown as object,
              status: 'SYNCED',
              syncedAt: new Date(),
            },
            update: {
              status: 'SYNCED',
              syncedAt: new Date(),
              lastError: null,
            },
          });
          return sale;
        });
        results.push({
          idempotencyKey: saleInput.idempotencyKey,
          status: 'SYNCED',
          saleId: syncedSale.id,
          receiptNumber: syncedSale.receiptNumber,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Sync failed';
        try {
          await prisma.posOfflineQueue.upsert({
            where: {
              organizationId_idempotencyKey: {
                organizationId: request.auth.organizationId,
                idempotencyKey: saleInput.idempotencyKey,
              },
            },
            create: {
              organizationId: request.auth.organizationId,
              registerId: saleInput.registerId,
              idempotencyKey: saleInput.idempotencyKey,
              payload: saleInput as unknown as object,
              status: 'SYNC_FAILED',
              retryCount: 1,
              lastError: msg,
            },
            update: {
              status: 'SYNC_FAILED',
              retryCount: { increment: 1 },
              lastError: msg,
            },
          });
        } catch {
          // Ignore queue log failure if registerId was invalid
        }
        results.push({
          idempotencyKey: saleInput.idempotencyKey,
          status: 'FAILED',
          error: msg,
        });
      }
    }

    const syncedCount = results.filter((r) => r.status === 'SYNCED').length;
    const failedCount = results.filter((r) => r.status === 'FAILED').length;
    return {
      success: true,
      data: { syncedCount, failedCount, results },
    };
  });
}
