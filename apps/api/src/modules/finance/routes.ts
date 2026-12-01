import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { PERMISSIONS, d } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';

export async function financeRoutes(app: FastifyInstance) {
  app.get('/finance/accounts', { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] }, async (request) => {
    const accounts = await prisma.financialAccount.findMany({
      where: { organizationId: request.auth.organizationId, isActive: true },
      orderBy: { name: 'asc' },
    });
    return { success: true, data: accounts };
  });

  app.post('/finance/accounts', { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] }, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(2),
        type: z.enum(['CASH', 'BANK', 'PAYMENT_SYSTEM', 'INTERNAL']),
        currency: z.string().default('UZS'),
        accountNumber: z.string().optional(),
      })
      .parse(request.body);
    const acc = await prisma.financialAccount.create({
      data: { organizationId: request.auth.organizationId, ...body },
    });
    return reply.status(201).send({ success: true, data: acc });
  });

  app.get('/finance/transactions', { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] }, async (request) => {
    const txs = await prisma.financialTransaction.findMany({
      where: { organizationId: request.auth.organizationId },
      include: {
        account: { select: { id: true, name: true, currency: true } },
        category: { select: { id: true, name: true, type: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return { success: true, data: txs };
  });

  app.post('/finance/transactions', { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] }, async (request, reply) => {
    const body = z
      .object({
        accountId: z.string().uuid(),
        type: z.enum(['INCOME', 'EXPENSE']),
        amount: z.union([z.number().positive(), z.string()]),
        currency: z.string().default('UZS'),
        exchangeRate: z.union([z.number().positive(), z.string()]).default(1),
        categoryId: z.string().uuid().optional().nullable(),
        description: z.string().optional(),
        referenceType: z.string().optional(),
        referenceId: z.string().optional(),
        idempotencyKey: z.string().default(() => crypto.randomUUID()),
      })
      .parse(request.body);

    const txRecord = await prisma.$transaction(async (tx) => {
      const existing = await tx.financialTransaction.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: request.auth.organizationId,
            idempotencyKey: body.idempotencyKey,
          },
        },
      });
      if (existing) return existing;

      await tx.$queryRaw`
        SELECT id FROM "FinancialAccount"
        WHERE id = ${body.accountId}::uuid AND "organizationId" = ${request.auth.organizationId}::uuid
        FOR UPDATE
      `;
      const account = await tx.financialAccount.findFirst({
        where: { id: body.accountId, organizationId: request.auth.organizationId },
      });
      if (!account) throw new NotFoundError('FinancialAccount');

      const amt = d(body.amount);
      if (!amt.isFinite() || amt.lte(0)) {
        throw new UnprocessableError('INVALID_AMOUNT', 'Transaction amount must be greater than zero');
      }
      const baseAmount = amt.times(d(body.exchangeRate));

      await tx.financialAccount.update({
        where: { id: account.id },
        data: {
          balance: body.type === 'INCOME' ? { increment: amt.toFixed(4) } : { decrement: amt.toFixed(4) },
        },
      });

      return tx.financialTransaction.create({
        data: {
          organizationId: request.auth.organizationId,
          accountId: account.id,
          categoryId: body.categoryId ?? null,
          type: body.type,
          amount: amt.toFixed(4),
          currency: body.currency,
          exchangeRate: String(body.exchangeRate),
          baseAmount: baseAmount.toFixed(4),
          description: body.description,
          referenceType: body.referenceType,
          referenceId: body.referenceId,
          idempotencyKey: body.idempotencyKey,
          createdById: request.auth.userId,
        },
      });
    });

    return reply.status(201).send({ success: true, data: txRecord });
  });

  // Financial Reversal (Immutable ledger — never silently overwrite)
  app.post('/finance/transactions/:id/reverse', { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REVERSE)] }, async (request) => {
    const { id } = z.object({ id: z.string().uuid() }).parse(request.params);

    const reversal = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "FinancialTransaction"
        WHERE id = ${id}::uuid AND "organizationId" = ${request.auth.organizationId}::uuid
        FOR UPDATE
      `;
      const orig = await tx.financialTransaction.findFirst({
        where: { id, organizationId: request.auth.organizationId },
      });
      if (!orig) throw new NotFoundError('FinancialTransaction');
      if (orig.status === 'REVERSED') {
        throw new UnprocessableError('ALREADY_REVERSED', 'Transaction is already reversed');
      }
      if (orig.referenceType === 'REVERSAL') {
        throw new UnprocessableError('CANNOT_REVERSE_REVERSAL', 'Reversal entries cannot be reversed again');
      }

      await tx.$queryRaw`
        SELECT id FROM "FinancialAccount"
        WHERE id = ${orig.accountId}::uuid AND "organizationId" = ${request.auth.organizationId}::uuid
        FOR UPDATE
      `;
      const account = await tx.financialAccount.findUniqueOrThrow({ where: { id: orig.accountId } });
      const origAmt = d(orig.amount.toString());

      await tx.financialAccount.update({
        where: { id: account.id },
        data: {
          balance: orig.type === 'INCOME' ? { decrement: origAmt.toFixed(4) } : { increment: origAmt.toFixed(4) },
        },
      });

      const rev = await tx.financialTransaction.create({
        data: {
          organizationId: request.auth.organizationId,
          accountId: orig.accountId,
          type: orig.type === 'INCOME' ? 'EXPENSE' : 'INCOME',
          amount: orig.amount,
          currency: orig.currency,
          exchangeRate: orig.exchangeRate,
          baseAmount: orig.baseAmount,
          description: `Reversal of ${orig.id}: ${orig.description ?? ''}`,
          referenceType: 'REVERSAL',
          referenceId: orig.id,
          idempotencyKey: `rev:${orig.id}`,
          createdById: request.auth.userId,
        },
      });

      await tx.financialTransaction.update({
        where: { id: orig.id },
        data: { status: 'REVERSED', reversedById: rev.id },
      });

      await recordAudit(
        {
          organizationId: request.auth.organizationId,
          userId: request.auth.userId,
          entityType: 'FinancialTransaction',
          entityId: orig.id,
          action: 'REVERSE',
          afterJson: { reversalId: rev.id },
        },
        tx
      );

      return rev;
    });

    return { success: true, data: reversal };
  });

  // Atomic Account-to-Account Transfer
  app.post('/finance/transfers', { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] }, async (request, reply) => {
    const body = z
      .object({
        fromAccountId: z.string().uuid(),
        toAccountId: z.string().uuid(),
        amount: z.union([z.number().positive(), z.string()]),
        description: z.string().optional(),
        idempotencyKey: z.string().default(() => crypto.randomUUID()),
      })
      .parse(request.body);

    const result = await prisma.$transaction(async (tx) => {
      const fromAcc = await tx.financialAccount.findFirst({
        where: { id: body.fromAccountId, organizationId: request.auth.organizationId },
      });
      const toAcc = await tx.financialAccount.findFirst({
        where: { id: body.toAccountId, organizationId: request.auth.organizationId },
      });
      if (!fromAcc || !toAcc) throw new NotFoundError('FinancialAccount');
      if (fromAcc.id === toAcc.id) {
        throw new UnprocessableError('SAME_ACCOUNT', 'Source and destination accounts must differ');
      }

      const amt = d(body.amount);
      if (!amt.isFinite() || amt.lte(0)) {
        throw new UnprocessableError('INVALID_AMOUNT', 'Transfer amount must be greater than zero');
      }
      const [firstAccId, secondAccId] = [fromAcc.id, toAcc.id].sort();
      await tx.$queryRaw`
        SELECT id FROM "FinancialAccount"
        WHERE id IN (${firstAccId}::uuid, ${secondAccId}::uuid) AND "organizationId" = ${request.auth.organizationId}::uuid
        ORDER BY id
        FOR UPDATE
      `;
      await tx.financialAccount.update({
        where: { id: fromAcc.id },
        data: { balance: { decrement: amt.toFixed(4) } },
      });
      await tx.financialAccount.update({
        where: { id: toAcc.id },
        data: { balance: { increment: amt.toFixed(4) } },
      });

      const outTx = await tx.financialTransaction.create({
        data: {
          organizationId: request.auth.organizationId,
          accountId: fromAcc.id,
          type: 'TRANSFER_OUT',
          amount: amt.toFixed(4),
          currency: fromAcc.currency,
          baseAmount: amt.toFixed(4),
          description: body.description ?? `Transfer to ${toAcc.name}`,
          referenceType: 'INTERNAL_TRANSFER',
          idempotencyKey: `${body.idempotencyKey}:out`,
          createdById: request.auth.userId,
        },
      });

      const inTx = await tx.financialTransaction.create({
        data: {
          organizationId: request.auth.organizationId,
          accountId: toAcc.id,
          type: 'TRANSFER_IN',
          amount: amt.toFixed(4),
          currency: toAcc.currency,
          baseAmount: amt.toFixed(4),
          description: body.description ?? `Transfer from ${fromAcc.name}`,
          referenceType: 'INTERNAL_TRANSFER',
          referenceId: outTx.id,
          idempotencyKey: `${body.idempotencyKey}:in`,
          createdById: request.auth.userId,
        },
      });

      return { outTx, inTx };
    });

    return reply.status(201).send({ success: true, data: result });
  });
}
