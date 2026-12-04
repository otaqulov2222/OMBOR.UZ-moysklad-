import type { FastifyInstance } from 'fastify';
import { Prisma } from '@prisma/client';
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
  lockCustomerForUpdate,
  reversePosSaleLoyaltyOnReturn,
  reversePosSaleLoyaltyOnVoid,
} from '../crm/loyalty.service.js';
import {
  postJournalByCodes,
  resolveCashOrBankCoaCode,
  reversePostedJournalEntry,
} from '../finance/accounting.service.js';
import {
  assertBranchAccess,
  assertShiftCashierAccess,
  assertSufficientDrawerCash,
  buildShiftReport,
  isOrgWidePosAdmin,
  lockFinancialAccountForUpdate,
  lockSaleForUpdate,
  lockShiftForUpdate,
  processPosSale,
  resolveFinancialAccount,
} from './service.js';

function strictDecimal(opts: { min?: number; max?: number; gtZero?: boolean } = {}) {
  return z
    .union([z.number(), z.string()])
    .transform((v) => (typeof v === 'number' ? (Number.isFinite(v) ? String(v) : 'NaN') : v.trim()))
    .superRefine((s, ctx) => {
      if (!/^\d+(\.\d{1,6})?$/.test(s)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Must be a valid non-negative decimal value' });
        return;
      }
      const val = d(s);
      if (opts.gtZero && !val.greaterThan(0)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Value must be greater than zero' });
      }
      if (opts.min !== undefined && val.lessThan(opts.min)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Value must be at least ${opts.min}` });
      }
      if (opts.max !== undefined && val.greaterThan(opts.max)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Value must be at most ${opts.max}` });
      }
    });
}

const positiveDecimalSchema = strictDecimal({ gtZero: true });
const nonNegativeDecimalSchema = strictDecimal({ min: 0 });
const percentSchema = strictDecimal({ min: 0, max: 100 });

const saleItemSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().optional().nullable(),
  quantity: positiveDecimalSchema,
  unitPrice: nonNegativeDecimalSchema.optional(),
  discount: nonNegativeDecimalSchema.default('0'),
  discountPercent: percentSchema.default('0'),
  taxPercent: percentSchema.optional(),
});

const paymentSchema = z.object({
  method: z.enum(['CASH', 'CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'LOYALTY', 'BANK']),
  amount: positiveDecimalSchema,
  reference: z.string().max(120).optional(),
});

const saleCreateSchema = z.object({
  registerId: z.string().uuid(),
  shiftId: z.string().uuid(),
  customerId: z.string().uuid().optional().nullable(),
  idempotencyKey: z.string().min(8).max(120).default(() => crypto.randomUUID()),
  deviceId: z.string().max(120).optional(),
  notes: z.string().max(500).optional(),
  orderDiscountPercent: percentSchema.default('0'),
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
    const branchFilter =
      request.auth.branchId && !isOrgWidePosAdmin(request.auth)
        ? { branchId: request.auth.branchId }
        : {};

    const registers = await prisma.posRegister.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.includeInactive === 'true' ? {} : { isActive: true }),
        ...branchFilter,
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

    const [branch, warehouse, cashAcc, cardAcc] = await Promise.all([
      prisma.branch.findFirst({ where: { id: body.branchId, organizationId: request.auth.organizationId } }),
      prisma.warehouse.findFirst({ where: { id: body.warehouseId, organizationId: request.auth.organizationId } }),
      body.cashAccountId
        ? prisma.financialAccount.findFirst({ where: { id: body.cashAccountId, organizationId: request.auth.organizationId } })
        : Promise.resolve(true),
      body.cardAccountId
        ? prisma.financialAccount.findFirst({ where: { id: body.cardAccountId, organizationId: request.auth.organizationId } })
        : Promise.resolve(true),
    ]);
    if (!branch) throw new NotFoundError('Branch');
    if (!warehouse) throw new NotFoundError('Warehouse');
    if (!cashAcc) throw new NotFoundError('Cash FinancialAccount');
    if (!cardAcc) throw new NotFoundError('Card FinancialAccount');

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
    if (body.cashAccountId) {
      const acc = await prisma.financialAccount.findFirst({
        where: { id: body.cashAccountId, organizationId: request.auth.organizationId },
      });
      if (!acc) throw new NotFoundError('Cash FinancialAccount');
    }
    if (body.cardAccountId) {
      const acc = await prisma.financialAccount.findFirst({
        where: { id: body.cardAccountId, organizationId: request.auth.organizationId },
      });
      if (!acc) throw new NotFoundError('Card FinancialAccount');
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
        limit: z.coerce.number().int().min(1).max(500).default(100),
      })
      .parse(request.query);

    if (query.warehouseId) {
      const wh = await prisma.warehouse.findFirst({
        where: { id: query.warehouseId, organizationId: request.auth.organizationId },
      });
      if (wh && wh.branchId) {
        assertBranchAccess(request.auth, wh.branchId);
      }
    }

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

    const branchFilter =
      request.auth.branchId && !isOrgWidePosAdmin(request.auth)
        ? { register: { branchId: request.auth.branchId } }
        : {};

    const shifts = await prisma.posShift.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.registerId ? { registerId: query.registerId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...branchFilter,
      },
      include: {
        register: { select: { id: true, name: true, code: true, branchId: true } },
        _count: { select: { sales: true, cashMovements: true, returns: true } },
      },
      orderBy: { openedAt: 'desc' },
      take: query.limit,
    });
    return { success: true, data: shifts };
  });

  app.get('/pos/shifts/:id', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_X_REPORT)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const report = await prisma.$transaction((tx) => buildShiftReport(tx, request.auth.organizationId, id));
    assertBranchAccess(request.auth, report.register.branch.id);
    if (report.status === 'CLOSED' && !request.auth.permissions.includes(PERMISSIONS.POS_Z_REPORT)) {
      throw new ForbiddenError('Missing required permission: pos:z_report');
    }
    return { success: true, data: report };
  });

  app.post('/pos/shifts/open', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_SHIFT_MANAGE)] }, async (request, reply) => {
    const body = z
      .object({
        registerId: z.string().uuid(),
        openingCash: nonNegativeDecimalSchema.default('0'),
        notes: z.string().max(500).optional(),
      })
      .parse(request.body);

    const register = await prisma.posRegister.findFirst({
      where: { id: body.registerId, organizationId: request.auth.organizationId, isActive: true },
    });
    if (!register) throw new NotFoundError('PosRegister');
    assertBranchAccess(request.auth, register.branchId);

    try {
      const shift = await prisma.$transaction(async (tx) => {
        const openShift = await tx.posShift.findFirst({
          where: { registerId: body.registerId, organizationId: request.auth.organizationId, status: 'OPEN' },
        });
        if (openShift) {
          throw new ConflictError('SHIFT_ALREADY_OPEN', 'This register already has an open shift');
        }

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
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw new ConflictError('SHIFT_ALREADY_OPEN', 'This register already has an open shift');
      }
      throw err;
    }
  });

  app.post('/pos/shifts/:id/cash-in', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_CASH_IO)] }, async (request, reply) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        amount: positiveDecimalSchema,
        reason: z.string().min(2).max(300),
        idempotencyKey: z.string().min(8).max(120).default(() => crypto.randomUUID()),
      })
      .parse(request.body);

    const amt = d(body.amount);

    const movement = await prisma.$transaction(async (tx) => {
      const existing = await tx.posCashMovement.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: request.auth.organizationId,
            idempotencyKey: body.idempotencyKey,
          },
        },
      });
      if (existing) return existing;

      // Global Lock Order #1: Lock PosShift
      const shift = await lockShiftForUpdate(tx, request.auth.organizationId, id);
      if (!shift) throw new NotFoundError('PosShift');
      assertBranchAccess(request.auth, shift.register.branchId);
      assertShiftCashierAccess(request.auth, shift.cashierId);
      if (shift.status !== 'OPEN') {
        throw new UnprocessableError('SHIFT_NOT_OPEN', 'POS shift is not open');
      }

      const account = await resolveFinancialAccount(tx, request.auth.organizationId, shift.register, 'CASH');
      let finTxId: string | null = null;
      if (account) {
        const lockedAcc = await lockFinancialAccountForUpdate(tx, request.auth.organizationId, account.id);
        if (lockedAcc) {
          await tx.financialAccount.update({
            where: { id: lockedAcc.id },
            data: { balance: { increment: amt.toFixed(4) } },
          });
          const finTx = await tx.financialTransaction.create({
            data: {
              organizationId: request.auth.organizationId,
              accountId: lockedAcc.id,
              type: 'INCOME',
              amount: amt.toFixed(4),
              currency: lockedAcc.currency,
              baseAmount: amt.toFixed(4),
              referenceType: 'POS_CASH_IN',
              referenceId: shift.id,
              description: `POS Cash-In (${shift.shiftNumber ?? shift.id}): ${body.reason}`,
              idempotencyKey: `pos-cash-in:${body.idempotencyKey}`,
              createdById: request.auth.userId,
            },
          });
          finTxId = finTx.id;
        }
      }

      const cm = await tx.posCashMovement.create({
        data: {
          organizationId: request.auth.organizationId,
          shiftId: shift.id,
          type: 'CASH_IN',
          amount: amt.toFixed(4),
          reason: body.reason,
          idempotencyKey: body.idempotencyKey,
          financialTxId: finTxId,
          createdById: request.auth.userId,
        },
      });

      const cashInJe = await postJournalByCodes(tx, {
        organizationId: request.auth.organizationId,
        branchId: shift.register.branchId,
        description: `POS Cash-In (${shift.shiftNumber ?? shift.id}): ${body.reason}`,
        referenceType: 'POS_CASH_IN',
        referenceId: cm.id,
        idempotencyKey: `je:pos-cash-in:${cm.id}`,
        createdById: request.auth.userId,
        lines: [
          { code: '1010', debit: amt.toFixed(4), description: `POS Cash-In ${body.reason}` },
          { code: '4020', credit: amt.toFixed(4), description: `POS Cash-In ${body.reason}` },
        ],
      });
      if (finTxId) {
        await tx.financialTransaction.update({ where: { id: finTxId }, data: { journalEntryId: cashInJe.id } });
      }

      await tx.posShift.update({
        where: { id: shift.id },
        data: { cashIns: { increment: amt.toFixed(4) } },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosShift',
          entityId: shift.id,
          action: 'CASH_IN',
          afterJson: { amount: amt.toFixed(4), reason: body.reason, idempotencyKey: body.idempotencyKey },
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
        amount: positiveDecimalSchema,
        reason: z.string().min(2).max(300),
        type: z.enum(['CASH_OUT', 'COLLECTION']).default('CASH_OUT'),
        idempotencyKey: z.string().min(8).max(120).default(() => crypto.randomUUID()),
      })
      .parse(request.body);

    const amt = d(body.amount);

    const movement = await prisma.$transaction(async (tx) => {
      const existing = await tx.posCashMovement.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: request.auth.organizationId,
            idempotencyKey: body.idempotencyKey,
          },
        },
      });
      if (existing) return existing;

      // Global Lock Order #1: Lock PosShift BEFORE drawer balance verification
      const shift = await lockShiftForUpdate(tx, request.auth.organizationId, id);
      if (!shift) throw new NotFoundError('PosShift');
      assertBranchAccess(request.auth, shift.register.branchId);
      assertShiftCashierAccess(request.auth, shift.cashierId);
      if (shift.status !== 'OPEN') {
        throw new UnprocessableError('SHIFT_NOT_OPEN', 'POS shift is not open');
      }

      const report = await buildShiftReport(tx, request.auth.organizationId, shift.id);
      assertSufficientDrawerCash(report.expectedCash, amt.toFixed(4));

      const account = await resolveFinancialAccount(tx, request.auth.organizationId, shift.register, 'CASH');
      let finTxId: string | null = null;
      if (account) {
        const lockedAcc = await lockFinancialAccountForUpdate(tx, request.auth.organizationId, account.id);
        if (lockedAcc) {
          await tx.financialAccount.update({
            where: { id: lockedAcc.id },
            data: { balance: { decrement: amt.toFixed(4) } },
          });
          const finTx = await tx.financialTransaction.create({
            data: {
              organizationId: request.auth.organizationId,
              accountId: lockedAcc.id,
              type: 'EXPENSE',
              amount: amt.toFixed(4),
              currency: lockedAcc.currency,
              baseAmount: amt.toFixed(4),
              referenceType: 'POS_CASH_OUT',
              referenceId: shift.id,
              description: `POS ${body.type} (${shift.shiftNumber ?? shift.id}): ${body.reason}`,
              idempotencyKey: `pos-cash-out:${body.idempotencyKey}`,
              createdById: request.auth.userId,
            },
          });
          finTxId = finTx.id;
        }
      }

      const cm = await tx.posCashMovement.create({
        data: {
          organizationId: request.auth.organizationId,
          shiftId: shift.id,
          type: body.type,
          amount: amt.toFixed(4),
          reason: body.reason,
          idempotencyKey: body.idempotencyKey,
          financialTxId: finTxId,
          createdById: request.auth.userId,
        },
      });

      const debitCode = body.type === 'COLLECTION' ? '1020' : '5110';
      const cashOutJe = await postJournalByCodes(tx, {
        organizationId: request.auth.organizationId,
        branchId: shift.register.branchId,
        description: `POS ${body.type} (${shift.shiftNumber ?? shift.id}): ${body.reason}`,
        referenceType: 'POS_CASH_OUT',
        referenceId: cm.id,
        idempotencyKey: `je:pos-cash-out:${cm.id}`,
        createdById: request.auth.userId,
        lines: [
          { code: debitCode, debit: amt.toFixed(4), description: `POS ${body.type} ${body.reason}` },
          { code: '1010', credit: amt.toFixed(4), description: `POS ${body.type} ${body.reason}` },
        ],
      });
      if (finTxId) {
        await tx.financialTransaction.update({ where: { id: finTxId }, data: { journalEntryId: cashOutJe.id } });
      }

      await tx.posShift.update({
        where: { id: shift.id },
        data: { cashOuts: { increment: amt.toFixed(4) } },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosShift',
          entityId: shift.id,
          action: body.type,
          afterJson: { amount: amt.toFixed(4), reason: body.reason, idempotencyKey: body.idempotencyKey },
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
    assertBranchAccess(request.auth, report.register.branch.id);
    return { success: true, data: { reportType: 'X_REPORT', generatedAt: new Date().toISOString(), ...report } };
  });

  app.get('/pos/shifts/:id/z-report', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_Z_REPORT)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const report = await prisma.$transaction((tx) => buildShiftReport(tx, request.auth.organizationId, id));
    assertBranchAccess(request.auth, report.register.branch.id);
    if (report.status !== 'CLOSED') {
      throw new UnprocessableError('INVALID_TRANSITION', 'Z-Report is only finalized after shift is closed');
    }
    return { success: true, data: { reportType: 'Z_REPORT', generatedAt: report.closedAt, ...report } };
  });

  app.post('/pos/shifts/:id/close', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_SHIFT_MANAGE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z
      .object({
        closingCash: nonNegativeDecimalSchema,
        discrepancyReason: z.string().max(300).optional(),
        notes: z.string().max(500).optional(),
      })
      .parse(request.body);

    const zReport = await prisma.$transaction(async (tx) => {
      // Global Lock Order #1: Lock PosShift BEFORE reading summary and closing
      const shift = await lockShiftForUpdate(tx, request.auth.organizationId, id);
      if (!shift) throw new NotFoundError('PosShift');
      assertBranchAccess(request.auth, shift.register.branchId);
      assertShiftCashierAccess(request.auth, shift.cashierId);
      if (shift.status !== 'OPEN') {
        throw new UnprocessableError('INVALID_TRANSITION', 'Shift is already closed');
      }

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

    const branchFilter =
      request.auth.branchId && !isOrgWidePosAdmin(request.auth)
        ? { register: { branchId: request.auth.branchId } }
        : {};

    const sales = await prisma.posSale.findMany({
      where: {
        organizationId: request.auth.organizationId,
        ...(query.shiftId ? { shiftId: query.shiftId } : {}),
        ...(query.registerId ? { registerId: query.registerId } : {}),
        ...(query.status ? { status: query.status } : {}),
        ...(query.search
          ? { receiptNumber: { contains: query.search, mode: 'insensitive' } }
          : {}),
        ...branchFilter,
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
    assertBranchAccess(request.auth, sale.register.branchId);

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
        isFiscal: false,
        fiscalStatus: 'NOT_CONFIGURED',
        sale,
      },
    };
  });

  app.post('/pos/sales', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OPERATE)] }, async (request, reply) => {
    const body = saleCreateSchema.parse(request.body);
    const sale = await prisma.$transaction((tx) =>
      processPosSale(tx, request.auth, { ...body, isOffline: false })
    );
    return reply.status(201).send({ success: true, data: sale });
  });

  app.post('/pos/sales/:id/void', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_VOID)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
    const body = z.object({ reason: z.string().min(2).max(300) }).parse(request.body);

    const voided = await prisma.$transaction(async (tx) => {
      // Find sale shiftId lightly first to honor global lock order: PosShift -> PosSale -> StockBalance -> FinancialAccount
      const meta = await tx.posSale.findFirst({
        where: { id, organizationId: request.auth.organizationId },
        select: { id: true, shiftId: true },
      });
      if (!meta) throw new NotFoundError('PosSale');

      await lockShiftForUpdate(tx, request.auth.organizationId, meta.shiftId);
      const sale = await lockSaleForUpdate(tx, request.auth.organizationId, id);
      if (!sale) throw new NotFoundError('PosSale');
      assertBranchAccess(request.auth, sale.register.branchId);

      if (sale.status === 'VOIDED') {
        throw new UnprocessableError('SALE_ALREADY_VOIDED', 'Sale is already voided');
      }
      if (sale.status === 'RETURNED' || sale.status === 'PARTIALLY_RETURNED') {
        throw new UnprocessableError('SALE_ALREADY_RETURNED', 'Cannot void a sale with returns');
      }

      if (sale.customerId) {
        await lockCustomerForUpdate(tx, request.auth.organizationId, sale.customerId);
      }

      // Global Lock Order #3: Restore stock (sorted by productId)
      const sortedItems = [...sale.items].sort((a, b) => a.productId.localeCompare(b.productId));
      for (let i = 0; i < sortedItems.length; i++) {
        const item = sortedItems[i];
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
          idempotencyKey: `pos-void:${sale.id}:${item.id}`,
          notes: `Void ${sale.receiptNumber}: ${body.reason}`,
          createdById: request.auth.userId,
        });
      }

      // Global Lock Order #4: Reverse financial transactions (sorted by accountId)
      let remainingChange = d(sale.changeAmount.toString());
      let voidCash = d(0);
      let voidCard = d(0);
      let voidOther = d(0);

      const revPayments: Array<{
        id: string;
        method: string;
        netAmt: ReturnType<typeof d>;
        accountId: string | null;
        idx: number;
      }> = [];

      for (let i = 0; i < sale.payments.length; i++) {
        const p = sale.payments[i];
        let netAmt = d(p.amount.toString());
        if (p.method === 'CASH' && remainingChange.greaterThan(0)) {
          const deduct = remainingChange.greaterThan(netAmt) ? netAmt : remainingChange;
          netAmt = netAmt.minus(deduct);
          remainingChange = remainingChange.minus(deduct);
        }
        const acc =
          netAmt.greaterThan(0) && p.method !== 'LOYALTY'
            ? await resolveFinancialAccount(tx, request.auth.organizationId, sale.register, p.method)
            : null;
        revPayments.push({ id: p.id, method: p.method, netAmt, accountId: acc?.id ?? null, idx: i });

        if (p.method === 'CASH') voidCash = voidCash.plus(netAmt);
        else if (['CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'BANK'].includes(p.method)) voidCard = voidCard.plus(netAmt);
        else voidOther = voidOther.plus(netAmt);
      }

      const sortedRevPayments = [...revPayments].sort((a, b) =>
        (a.accountId ?? '').localeCompare(b.accountId ?? '')
      );

      for (const p of sortedRevPayments) {
        if (p.accountId && p.netAmt.greaterThan(0)) {
          const lockedAcc = await lockFinancialAccountForUpdate(tx, request.auth.organizationId, p.accountId);
          if (lockedAcc) {
            await tx.financialAccount.update({
              where: { id: lockedAcc.id },
              data: { balance: { decrement: p.netAmt.toFixed(4) } },
            });
            await tx.financialTransaction.create({
              data: {
                organizationId: request.auth.organizationId,
                accountId: lockedAcc.id,
                type: 'REFUND',
                amount: p.netAmt.toFixed(4),
                currency: lockedAcc.currency,
                baseAmount: p.netAmt.toFixed(4),
                referenceType: 'POS_VOID',
                referenceId: sale.id,
                description: `Void POS Sale ${sale.receiptNumber}: ${body.reason}`,
                idempotencyKey: `pos-void-fin:${sale.id}:${p.idx}`,
                createdById: request.auth.userId,
              },
            });
          }
        }
        await tx.posPayment.update({ where: { id: p.id }, data: { status: 'REVERSED' } });
      }

      const saleJe = await tx.journalEntry.findFirst({
        where: {
          organizationId: request.auth.organizationId,
          referenceType: 'POS_SALE',
          referenceId: sale.id,
          status: 'POSTED',
        },
      });
      if (saleJe) {
        await reversePostedJournalEntry(tx, request.auth, saleJe.id, `Void ${sale.receiptNumber}: ${body.reason}`);
      }

      if (sale.customerId) {
        await tx.customer.update({
          where: { id: sale.customerId },
          data: {
            totalSpent: { decrement: sale.totalAmount },
            ordersCount: { decrement: 1 },
          },
        });
        await reversePosSaleLoyaltyOnVoid(tx, {
          organizationId: request.auth.organizationId,
          branchId: sale.register.branchId,
          customerId: sale.customerId,
          saleId: sale.id,
          receiptNumber: sale.receiptNumber,
          userId: request.auth.userId,
        });
      }

      await tx.posShift.update({
        where: { id: sale.shiftId },
        data: {
          cashSales: { decrement: voidCash.toFixed(4) },
          cardSales: { decrement: voidCard.toFixed(4) },
          otherSales: { decrement: voidOther.toFixed(4) },
          totalSales: { decrement: sale.totalAmount.toString() },
          discountTotal: { decrement: sale.discountAmount.toString() },
          taxTotal: { decrement: sale.taxAmount.toString() },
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
    const branchFilter =
      request.auth.branchId && !isOrgWidePosAdmin(request.auth)
        ? { sale: { register: { branchId: request.auth.branchId } } }
        : {};

    const returns = await prisma.posReturn.findMany({
      where: { organizationId: request.auth.organizationId, ...branchFilter },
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
        idempotencyKey: z.string().min(8).max(120).optional(),
        reason: z.string().min(2).max(300),
        disposition: z.enum(['RESTOCK', 'WRITE_OFF']).default('RESTOCK'),
        refundMethod: z.enum(['CASH', 'CARD', 'QR', 'PAYME', 'CLICK', 'UZUM', 'LOYALTY', 'BANK']).default('CASH'),
        overrideMethod: z.boolean().default(false),
        items: z
          .array(
            z.object({
              saleItemId: z.string().uuid().optional(),
              productId: z.string().uuid(),
              quantity: positiveDecimalSchema,
            })
          )
          .min(1),
      })
      .parse(request.body);

    const ret = await prisma.$transaction(async (tx) => {
      if (body.idempotencyKey) {
        const existingRet = await tx.posReturn.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: request.auth.organizationId,
              idempotencyKey: body.idempotencyKey,
            },
          },
          include: { items: true },
        });
        if (existingRet) return existingRet;
      }

      const saleMeta = await tx.posSale.findFirst({
        where: { id: body.saleId, organizationId: request.auth.organizationId },
        select: { id: true, registerId: true, shiftId: true },
      });
      if (!saleMeta) throw new NotFoundError('PosSale');

      // Resolve shiftId cleanly & lock PosShift FIRST (Global Lock Order #1)
      let targetShiftId = body.shiftId;
      if (!targetShiftId) {
        const openSh = await tx.posShift.findFirst({
          where: { registerId: saleMeta.registerId, organizationId: request.auth.organizationId, status: 'OPEN' },
          orderBy: { openedAt: 'desc' },
          select: { id: true },
        });
        targetShiftId = openSh?.id ?? saleMeta.shiftId;
      }

      const targetShift = await lockShiftForUpdate(tx, request.auth.organizationId, targetShiftId);
      if (!targetShift) throw new NotFoundError('PosShift');

      // Global Lock Order #2: Lock PosSale AFTER PosShift
      const sale = await lockSaleForUpdate(tx, request.auth.organizationId, body.saleId);
      if (!sale) throw new NotFoundError('PosSale');
      assertBranchAccess(request.auth, sale.register.branchId);

      if (sale.status === 'VOIDED') {
        throw new UnprocessableError('SALE_ALREADY_VOIDED', 'Cannot return a voided sale');
      }

      if (sale.customerId) {
        await lockCustomerForUpdate(tx, request.auth.organizationId, sale.customerId);
      }

      // Check refund method against original payment methods unless explicitly authorized with POS_REFUND
      const originalMethods = new Set(sale.payments.filter((p) => p.status !== 'REVERSED').map((p) => p.method));
      if (!originalMethods.has(body.refundMethod)) {
        if (!body.overrideMethod || !request.auth.permissions.includes(PERMISSIONS.POS_REFUND)) {
          throw new UnprocessableError(
            'REFUND_METHOD_MISMATCH',
            `Refund method ${body.refundMethod} does not match original payment method(s): ${[...originalMethods].join(', ')}`
          );
        }
      }

      // Aggregate requested return quantities across duplicate product lines safely
      const remainingByItemId = new Map<string, ReturnType<typeof d>>();
      for (const si of sale.items) {
        remainingByItemId.set(
          si.id,
          d(si.quantity.toString()).minus(d(si.returnedQty.toString()))
        );
      }

      let totalRefund = d(0);
      const returnItemsToCreate: Array<{
        saleItemId: string;
        productId: string;
        variantId: string | null;
        quantity: string;
        unitPrice: string;
        lineTotal: string;
      }> = [];
      const itemIncrements = new Map<string, ReturnType<typeof d>>();

      for (const reqItem of body.items) {
        let qtyLeftToAllocate = d(reqItem.quantity);
        const candidates = reqItem.saleItemId
          ? sale.items.filter((si) => si.id === reqItem.saleItemId && si.productId === reqItem.productId)
          : sale.items.filter((si) => si.productId === reqItem.productId);

        if (candidates.length === 0) {
          throw new UnprocessableError('OVER_RETURN_QTY', 'Product is not part of this sale');
        }

        const totalAvailableForReq = candidates.reduce(
          (sum, si) => sum.plus(remainingByItemId.get(si.id) ?? 0),
          d(0)
        );
        if (qtyLeftToAllocate.greaterThan(totalAvailableForReq)) {
          throw new UnprocessableError(
            'OVER_RETURN_QTY',
            `Cannot return ${qtyLeftToAllocate.toFixed(2)}; only ${totalAvailableForReq.toFixed(2)} remaining`
          );
        }

        for (const si of candidates) {
          if (qtyLeftToAllocate.lessThanOrEqualTo(0)) break;
          const avail = remainingByItemId.get(si.id) ?? d(0);
          if (avail.lessThanOrEqualTo(0)) continue;

          const take = qtyLeftToAllocate.greaterThan(avail) ? avail : qtyLeftToAllocate;
          remainingByItemId.set(si.id, avail.minus(take));
          qtyLeftToAllocate = qtyLeftToAllocate.minus(take);
          itemIncrements.set(si.id, (itemIncrements.get(si.id) ?? d(0)).plus(take));

          // lineTotal already includes proportional orderDiscountPercent & tax (ADV-19)
          const effectiveUnitTotal = d(si.lineTotal.toString()).div(d(si.quantity.toString()));
          const refundLineTotal = effectiveUnitTotal.times(take);
          totalRefund = totalRefund.plus(refundLineTotal);

          returnItemsToCreate.push({
            saleItemId: si.id,
            productId: si.productId,
            variantId: si.variantId,
            quantity: take.toFixed(4),
            unitPrice: effectiveUnitTotal.toFixed(4),
            lineTotal: refundLineTotal.toFixed(4),
          });
        }
      }

      // Ironclad cap: cumulative returnedAmount cannot exceed totalAmount paid
      const maxRemainingMoney = d(sale.totalAmount.toString()).minus(d(sale.returnedAmount.toString()));
      if (totalRefund.greaterThan(maxRemainingMoney)) {
        if (totalRefund.minus(maxRemainingMoney).lessThanOrEqualTo('0.05')) {
          totalRefund = maxRemainingMoney;
        } else {
          throw new UnprocessableError(
            'OVER_RETURN_QTY',
            `Refund amount (${totalRefund.toFixed(2)}) exceeds remaining refundable paid balance (${maxRemainingMoney.toFixed(2)})`
          );
        }
      }

      for (const [siId, incQty] of itemIncrements.entries()) {
        await tx.posSaleItem.update({
          where: { id: siId },
          data: { returnedQty: { increment: incQty.toFixed(4) } },
        });
      }

      const returnNumber = await nextDocumentNumber(tx, request.auth.organizationId, 'POS_RETURN', 'PRET');

      // Global Lock Order #3: StockBalance BEFORE FinancialAccount (matches void & sale)
      const sortedReturnStock = [...returnItemsToCreate].sort((a, b) => a.productId.localeCompare(b.productId));
      const createdReturn = await tx.posReturn.create({
        data: {
          organizationId: request.auth.organizationId,
          saleId: sale.id,
          shiftId: targetShift.id,
          returnNumber,
          idempotencyKey: body.idempotencyKey ?? null,
          reason: body.reason,
          disposition: body.disposition,
          refundMethod: body.refundMethod,
          totalAmount: totalRefund.toFixed(4),
          createdById: request.auth.userId,
          items: { create: returnItemsToCreate },
        },
        include: { items: true },
      });

      let returnCogs = d(0);
      for (let i = 0; i < sortedReturnStock.length; i++) {
        const ri = sortedReturnStock[i];
        const prod = await tx.product.findUnique({
          where: { id: ri.productId },
          select: { purchasePrice: true, trackInventory: true },
        });
        if (!prod?.trackInventory) continue;
        if (body.disposition === 'RESTOCK') {
          returnCogs = returnCogs.plus(d(ri.quantity).times(d(prod.purchasePrice.toString())));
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

      // Global Lock Order #4: FinancialAccount AFTER StockBalance
      let finTxId: string | null = null;
      const account = await resolveFinancialAccount(tx, request.auth.organizationId, sale.register, body.refundMethod);
      if (account && totalRefund.greaterThan(0)) {
        const lockedAcc = await lockFinancialAccountForUpdate(tx, request.auth.organizationId, account.id);
        if (lockedAcc) {
          await tx.financialAccount.update({
            where: { id: lockedAcc.id },
            data: { balance: { decrement: totalRefund.toFixed(4) } },
          });
          const finTx = await tx.financialTransaction.create({
            data: {
              organizationId: request.auth.organizationId,
              accountId: lockedAcc.id,
              type: 'REFUND',
              amount: totalRefund.toFixed(4),
              currency: lockedAcc.currency,
              baseAmount: totalRefund.toFixed(4),
              referenceType: 'POS_RETURN',
              referenceId: createdReturn.id,
              description: `POS Return ${returnNumber} (for ${sale.receiptNumber})`,
              idempotencyKey: `pos-ret-fin:${returnNumber}`,
              createdById: request.auth.userId,
            },
          });
          finTxId = finTx.id;
          await tx.posReturn.update({
            where: { id: createdReturn.id },
            data: { financialTxId: finTxId },
          });
        }
      }

      if (totalRefund.greaterThan(0)) {
        const retJeLines: Array<{ code: string; debit?: string; credit?: string; description?: string }> = [];
        const saleTax = d(sale.taxAmount.toString());
        const saleTot = d(sale.totalAmount.toString());
        const propTax =
          saleTax.greaterThan(0) && saleTot.greaterThan(0)
            ? d(totalRefund.times(saleTax).div(saleTot).toFixed(4))
            : d(0);
        const effTax = propTax.greaterThan(0) && propTax.lessThanOrEqualTo(totalRefund) ? propTax : d(0);
        const effRev = d(totalRefund.toFixed(4)).minus(effTax);
        if (effRev.greaterThan(0)) {
          retJeLines.push({ code: '4010', debit: effRev.toFixed(4), description: `POS Return revenue ${returnNumber}` });
        }
        if (effTax.greaterThan(0)) {
          retJeLines.push({ code: '2210', debit: effTax.toFixed(4), description: `POS Return VAT ${returnNumber}` });
        }
        const creditCoa =
          body.refundMethod === 'LOYALTY'
            ? '2310'
            : account
              ? await resolveCashOrBankCoaCode(tx, request.auth.organizationId, account.id)
              : '1010';
        retJeLines.push({ code: creditCoa, credit: totalRefund.toFixed(4), description: `POS Return refund ${returnNumber}` });

        const roundedRetCogs = d(returnCogs.toFixed(4));
        if (roundedRetCogs.greaterThan(0)) {
          retJeLines.push({ code: '1310', debit: roundedRetCogs.toFixed(4), description: `POS Return restock ${returnNumber}` });
          retJeLines.push({ code: '5010', credit: roundedRetCogs.toFixed(4), description: `POS Return COGS reversal ${returnNumber}` });
        }

        const retJe = await postJournalByCodes(tx, {
          organizationId: request.auth.organizationId,
          branchId: sale.register.branchId,
          description: `POS Return ${returnNumber} (${sale.receiptNumber})`,
          referenceType: 'POS_RETURN',
          referenceId: createdReturn.id,
          idempotencyKey: `je:pos-ret:${createdReturn.id}`,
          createdById: request.auth.userId,
          lines: retJeLines,
        });
        if (finTxId) {
          await tx.financialTransaction.update({ where: { id: finTxId }, data: { journalEntryId: retJe.id } });
        }
      }

      const updatedItems = await tx.posSaleItem.findMany({ where: { posSaleId: sale.id } });
      const allReturned = updatedItems.every((it) =>
        d(it.returnedQty.toString()).greaterThanOrEqualTo(d(it.quantity.toString()))
      );

      await tx.posSale.update({
        where: { id: sale.id },
        data: {
          returnedAmount: { increment: totalRefund.toFixed(4) },
          status: allReturned ? 'RETURNED' : 'PARTIALLY_RETURNED',
        },
      });

      if (sale.customerId) {
        await tx.customer.update({
          where: { id: sale.customerId },
          data: { totalSpent: { decrement: totalRefund.toFixed(4) } },
        });
        await reversePosSaleLoyaltyOnReturn(tx, {
          organizationId: request.auth.organizationId,
          branchId: sale.register.branchId,
          customerId: sale.customerId,
          saleId: sale.id,
          returnId: createdReturn.id,
          returnNumber,
          saleTotal: sale.totalAmount.toString(),
          refundAmount: totalRefund.toFixed(4),
          isFullReturn: allReturned,
          refundMethod: body.refundMethod,
          userId: request.auth.userId,
        });
      }

      await tx.posShift.update({
        where: { id: targetShift.id },
        data: {
          totalReturns: { increment: totalRefund.toFixed(4) },
        },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'PosReturn',
          entityId: createdReturn.id,
          action: 'CREATE',
          afterJson: {
            returnNumber,
            totalAmount: totalRefund.toFixed(4),
            disposition: body.disposition,
            refundMethod: body.refundMethod,
          },
        },
        tx
      );

      return tx.posReturn.findUniqueOrThrow({
        where: { id: createdReturn.id },
        include: { items: true },
      });
    });

    return reply.status(201).send({ success: true, data: ret });
  });

  // ============================================================================
  // OFFLINE BATCH SYNC (IDEMPOTENT & CONCURRENCY-SAFE)
  // ============================================================================
  app.post('/pos/offline/sync', { preHandler: [authenticate, requirePermission(PERMISSIONS.POS_OFFLINE_SYNC)] }, async (request) => {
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
          const sale = await processPosSale(tx, request.auth, {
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
              deviceId: saleInput.deviceId ?? null,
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
        // Handle P2002 race when two concurrent workers commit the same idempotencyKey simultaneously (ADV-06)
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const committed = await prisma.posSale.findUnique({
            where: {
              organizationId_idempotencyKey: {
                organizationId: request.auth.organizationId,
                idempotencyKey: saleInput.idempotencyKey,
              },
            },
          });
          if (committed) {
            await prisma.posOfflineQueue.updateMany({
              where: {
                organizationId: request.auth.organizationId,
                idempotencyKey: saleInput.idempotencyKey,
                status: { not: 'SYNCED' },
              },
              data: { status: 'SYNCED', syncedAt: new Date(), lastError: null },
            });
            results.push({
              idempotencyKey: saleInput.idempotencyKey,
              status: 'SYNCED',
              saleId: committed.id,
              receiptNumber: committed.receiptNumber,
            });
            continue;
          }
        }

        const msg = err instanceof Error ? err.message : 'Sync failed';
        try {
          const existingCommitted = await prisma.posSale.findUnique({
            where: {
              organizationId_idempotencyKey: {
                organizationId: request.auth.organizationId,
                idempotencyKey: saleInput.idempotencyKey,
              },
            },
          });
          if (!existingCommitted) {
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
                deviceId: saleInput.deviceId ?? null,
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
          }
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
