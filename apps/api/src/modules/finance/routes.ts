import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { convertCurrencyAmount, d, PERMISSIONS } from '@ombor/shared';
import { prisma } from '../../lib/prisma.js';
import { authenticate, requirePermission } from '../../plugins/auth.js';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import {
  assertOpenAccountingPeriod,
  createJournalEntryRecord,
  ensureDefaultChartOfAccounts,
  lookupExchangeRate,
  postDraftJournalEntry,
  postJournalByCodes,
  resolveCashOrBankCoaCode,
  reversePostedJournalEntry,
} from './accounting.service.js';
import {
  approvePendingFinancialTransaction,
  assertFinanceBranchScope,
  buildFinanceBranchWhere,
  isOrgWideFinanceAdmin,
  lockFinancialAccount,
  postFinancialTransactionAtomic,
} from './treasury.service.js';
import {
  getBalanceSheetReport,
  getCashFlowReports,
  getExtendedReports,
  getFinanceDashboardData,
  getLedgerReports,
  getPayablesAgingReport,
  getProfitAndLossReport,
  getReceivablesAgingReport,
  getTrialBalanceReport,
} from './reports.service.js';

const positiveNumeric = z
  .union([z.number().positive().finite(), z.string().regex(/^\d+(\.\d{1,6})?$/, 'Invalid decimal')])
  .refine((v) => d(v).greaterThan(0), 'Amount must be greater than zero');

const nonNegativeNumeric = z.union([
  z.number().min(0).finite(),
  z.string().regex(/^\d+(\.\d{1,6})?$/, 'Invalid non-negative decimal'),
]);

export async function financeRoutes(app: FastifyInstance) {
  // ============================================================================
  // DASHBOARD & LEGACY-COMPATIBLE CASH/BANK ACCOUNTS & TRANSACTIONS
  // ============================================================================
  app.get(
    '/finance/dashboard',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_DASHBOARD)] },
    async (request) => {
      const query = z
        .object({
          from: z.string().optional(),
          to: z.string().optional(),
          branchId: z.string().uuid().optional(),
          currency: z.string().optional(),
        })
        .parse(request.query);
      const data = await getFinanceDashboardData(request.auth, query);
      return { success: true, data };
    }
  );

  app.get(
    '/finance/accounts',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const query = z
        .object({
          type: z.enum(['CASH', 'BANK', 'PAYMENT_SYSTEM', 'INTERNAL']).optional(),
          branchId: z.string().uuid().optional(),
        })
        .parse(request.query);
      const accounts = await prisma.financialAccount.findMany({
        where: {
          organizationId: request.auth.organizationId,
          isActive: true,
          AND: [buildFinanceBranchWhere(request.auth)],
          ...(query.type ? { type: query.type } : {}),
          ...(query.branchId ? { branchId: query.branchId } : {}),
        },
        include: { branch: { select: { id: true, name: true, code: true } } },
        orderBy: { name: 'asc' },
      });
      return { success: true, data: accounts };
    }
  );

  app.post(
    '/finance/accounts',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] },
    async (request, reply) => {
      const body = z
        .object({
          name: z.string().min(2).max(150),
          type: z.enum(['CASH', 'BANK', 'PAYMENT_SYSTEM', 'INTERNAL']),
          currency: z.string().min(3).max(8).default('UZS'),
          accountNumber: z.string().max(64).optional(),
          bankName: z.string().max(150).optional(),
          mfo: z.string().max(16).optional(),
          branchId: z.string().uuid().optional().nullable(),
          custodianEmployeeId: z.string().uuid().optional().nullable(),
          openingBalance: nonNegativeNumeric.default(0),
        })
        .strict()
        .parse(request.body);

      const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
      assertFinanceBranchScope(request.auth, effectiveBranchId);

      const acc = await prisma.$transaction(async (tx) => {
        if (effectiveBranchId) {
          const b = await tx.branch.findFirst({
            where: { id: effectiveBranchId, organizationId: request.auth.organizationId },
          });
          if (!b) throw new NotFoundError('Branch');
        }
        const opening = d(body.openingBalance);
        const created = await tx.financialAccount.create({
          data: {
            organizationId: request.auth.organizationId,
            branchId: effectiveBranchId,
            name: body.name.trim(),
            type: body.type,
            currency: body.currency.toUpperCase(),
            accountNumber: body.accountNumber?.trim() || null,
            bankName: body.bankName?.trim() || null,
            mfo: body.mfo?.trim() || null,
            custodianEmployeeId: body.custodianEmployeeId ?? null,
            openingBalance: opening.toFixed(4),
            balance: opening.toFixed(4),
          },
        });

        if (opening.greaterThan(0)) {
          const cashBankCode = body.type === 'BANK' ? '1020' : body.type === 'PAYMENT_SYSTEM' ? '1030' : '1010';
          const je = await postJournalByCodes(tx, {
            organizationId: request.auth.organizationId,
            branchId: effectiveBranchId,
            description: `Opening balance for ${created.name}`,
            currency: created.currency,
            referenceType: 'OPENING_BALANCE',
            referenceId: created.id,
            idempotencyKey: `je-open:${created.id}`,
            createdById: request.auth.userId,
            lines: [
              { code: cashBankCode, debit: opening.toFixed(4), description: created.name },
              { code: '3010', credit: opening.toFixed(4), description: 'Owner opening equity' },
            ],
          });
          await tx.financialTransaction.create({
            data: {
              organizationId: request.auth.organizationId,
              branchId: effectiveBranchId,
              accountId: created.id,
              type: 'INCOME',
              paymentMethod: body.type === 'BANK' ? 'BANK_TRANSFER' : 'CASH',
              amount: opening.toFixed(4),
              currency: created.currency,
              baseAmount: opening.toFixed(4),
              referenceType: 'OPENING_BALANCE',
              referenceId: created.id,
              description: `Opening balance (${created.name})`,
              journalEntryId: je.id,
              idempotencyKey: `open:${created.id}`,
              createdById: request.auth.userId,
            },
          });
        }
        return created;
      });
      return reply.status(201).send({ success: true, data: acc });
    }
  );

  app.post(
    '/finance/accounts/:id/cash-box',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_CASH_MANAGE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z.object({ status: z.enum(['OPEN', 'CLOSED']) }).parse(request.body);
      const acc = await prisma.financialAccount.findFirst({
        where: { id, organizationId: request.auth.organizationId, type: 'CASH' },
      });
      if (!acc) throw new NotFoundError('FinancialAccount');
      assertFinanceBranchScope(request.auth, acc.branchId);
      const updated = await prisma.financialAccount.update({
        where: { id: acc.id },
        data: { cashBoxStatus: body.status },
      });
      await recordAudit({
        organizationId: request.auth.organizationId,
        userId: request.auth.userId,
        entityType: 'FinancialAccount',
        entityId: acc.id,
        action: body.status === 'OPEN' ? 'OPEN_CASH_BOX' : 'CLOSE_CASH_BOX',
      });
      return { success: true, data: updated };
    }
  );

  app.post(
    '/finance/accounts/:id/cash-count',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_CASH_MANAGE)] },
    async (request, reply) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          actualBalance: nonNegativeNumeric,
          notes: z.string().max(500).optional(),
        })
        .parse(request.body);

      const countRecord = await prisma.$transaction(async (tx) => {
        const acc = await lockFinancialAccount(tx, request.auth.organizationId, id);
        if (!acc || acc.type !== 'CASH') throw new NotFoundError('CashAccount');
        assertFinanceBranchScope(request.auth, acc.branchId);

        const expected = d(acc.balance.toString());
        const actual = d(body.actualBalance);
        const discrepancy = actual.minus(expected);

        let journalEntryId: string | null = null;
        if (!discrepancy.isZero()) {
          const absDiff = discrepancy.abs().toFixed(4);
          const isOverage = discrepancy.greaterThan(0);
          const je = await postJournalByCodes(tx, {
            organizationId: request.auth.organizationId,
            branchId: acc.branchId,
            description: `Cash count adjustment (${acc.name}): ${body.notes ?? ''}`,
            currency: acc.currency,
            referenceType: 'CASH_COUNT',
            referenceId: acc.id,
            idempotencyKey: `je-cc:${crypto.randomUUID()}`,
            createdById: request.auth.userId,
            lines: isOverage
              ? [
                  { code: '1010', debit: absDiff },
                  { code: '4020', credit: absDiff },
                ]
              : [
                  { code: '5410', debit: absDiff },
                  { code: '1010', credit: absDiff },
                ],
          });
          journalEntryId = je.id;

          await tx.financialAccount.update({
            where: { id: acc.id },
            data: { balance: actual.toFixed(4), lastReconciledAt: new Date() },
          });
          await tx.financialTransaction.create({
            data: {
              organizationId: request.auth.organizationId,
              branchId: acc.branchId,
              accountId: acc.id,
              type: isOverage ? 'INCOME' : 'EXPENSE',
              paymentMethod: 'CASH',
              amount: absDiff,
              currency: acc.currency,
              baseAmount: absDiff,
              referenceType: 'CASH_COUNT',
              referenceId: acc.id,
              description: `Cash count adjustment: ${body.notes ?? discrepancy.toFixed(2)}`,
              journalEntryId,
              idempotencyKey: `fin-cc:${crypto.randomUUID()}`,
              createdById: request.auth.userId,
            },
          });
        } else {
          await tx.financialAccount.update({
            where: { id: acc.id },
            data: { lastReconciledAt: new Date() },
          });
        }

        return tx.cashCount.create({
          data: {
            organizationId: request.auth.organizationId,
            branchId: acc.branchId,
            accountId: acc.id,
            expectedBalance: expected.toFixed(4),
            actualBalance: actual.toFixed(4),
            discrepancy: discrepancy.toFixed(4),
            notes: body.notes?.trim() || null,
            journalEntryId,
            countedById: request.auth.userId,
          },
        });
      });

      return reply.status(201).send({ success: true, data: countRecord });
    }
  );

  app.get(
    '/finance/cash-counts',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const counts = await prisma.cashCount.findMany({
        where: {
          organizationId: request.auth.organizationId,
          AND: [buildFinanceBranchWhere(request.auth)],
        },
        include: { account: { select: { id: true, name: true, currency: true } } },
        orderBy: { countedAt: 'desc' },
        take: 100,
      });
      return { success: true, data: counts };
    }
  );

  // Categories
  app.get(
    '/finance/categories',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const cats = await prisma.financialCategory.findMany({
        where: { organizationId: request.auth.organizationId, isActive: true },
        orderBy: [{ type: 'asc' }, { name: 'asc' }],
      });
      return { success: true, data: cats };
    }
  );

  app.post(
    '/finance/categories',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_ACCOUNTS_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          name: z.string().min(2).max(120),
          type: z.enum(['INCOME', 'EXPENSE']),
          code: z.string().max(32).optional(),
          accountingAccountCode: z.string().max(32).optional(),
        })
        .parse(request.body);
      const created = await prisma.financialCategory.create({
        data: {
          organizationId: request.auth.organizationId,
          name: body.name.trim(),
          type: body.type,
          code: body.code?.trim() || null,
          accountingAccountCode: body.accountingAccountCode?.trim() || (body.type === 'INCOME' ? '4020' : '5110'),
        },
      });
      return reply.status(201).send({ success: true, data: created });
    }
  );

  // Transactions list, post, approve, reverse, transfer
  app.get(
    '/finance/transactions',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const query = z
        .object({
          accountId: z.string().uuid().optional(),
          type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER_IN', 'TRANSFER_OUT', 'REFUND']).optional(),
          status: z.enum(['POSTED', 'PENDING_APPROVAL', 'REJECTED', 'REVERSED']).optional(),
          from: z.string().optional(),
          to: z.string().optional(),
        })
        .parse(request.query);

      const txs = await prisma.financialTransaction.findMany({
        where: {
          organizationId: request.auth.organizationId,
          AND: [buildFinanceBranchWhere(request.auth)],
          ...(query.accountId ? { accountId: query.accountId } : {}),
          ...(query.type ? { type: query.type } : {}),
          ...(query.status ? { status: query.status } : {}),
          ...(query.from || query.to
            ? {
                occurredAt: {
                  ...(query.from ? { gte: new Date(query.from) } : {}),
                  ...(query.to ? { lte: new Date(query.to) } : {}),
                },
              }
            : {}),
        },
        include: {
          account: { select: { id: true, name: true, type: true, currency: true } },
          category: { select: { id: true, name: true, type: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
      });
      return { success: true, data: txs };
    }
  );

  app.post(
    '/finance/transactions',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] },
    async (request, reply) => {
      const body = z
        .object({
          accountId: z.string().uuid(),
          type: z.enum(['INCOME', 'EXPENSE']),
          paymentMethod: z.enum(['CASH', 'CARD', 'BANK_TRANSFER', 'ONLINE', 'OTHER']).optional(),
          amount: positiveNumeric,
          bankFee: nonNegativeNumeric.optional(),
          currency: z.string().default('UZS'),
          exchangeRate: positiveNumeric.optional(),
          categoryId: z.string().uuid().optional().nullable(),
          branchId: z.string().uuid().optional().nullable(),
          occurredAt: z.string().optional(),
          description: z.string().max(500).optional(),
          documentUrl: z.string().max(1000).optional(),
          referenceType: z.string().max(64).optional(),
          referenceId: z.string().max(64).optional(),
          requireApproval: z.boolean().optional(),
          idempotencyKey: z.string().default(() => crypto.randomUUID()),
        })
        .strict()
        .parse(request.body);

      const occurredAt = body.occurredAt ? new Date(body.occurredAt) : new Date();
      const txRecord = await prisma.$transaction(async (tx) => {
        const rate =
          body.exchangeRate ??
          (await lookupExchangeRate(tx, request.auth.organizationId, body.currency, 'UZS', occurredAt));
        return postFinancialTransactionAtomic(tx, request.auth, {
          ...body,
          exchangeRate: rate,
          occurredAt,
        });
      });
      return reply.status(201).send({ success: true, data: txRecord });
    }
  );

  app.post(
    '/finance/transactions/:id/approve',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z.object({ decision: z.enum(['APPROVE', 'REJECT']).default('APPROVE') }).parse(request.body ?? {});
      const res = await prisma.$transaction((tx) =>
        approvePendingFinancialTransaction(tx, request.auth, id, body.decision)
      );
      return { success: true, data: res };
    }
  );

  app.post(
    '/finance/transactions/:id/reverse',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REVERSE)] },
    async (request) => {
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
        assertFinanceBranchScope(request.auth, orig.branchId);
        if (orig.status === 'REVERSED') {
          throw new UnprocessableError('ALREADY_REVERSED', 'Transaction is already reversed');
        }
        if (orig.status !== 'POSTED') {
          throw new UnprocessableError('INVALID_TRANSITION', 'Only POSTED transactions can be reversed');
        }
        if (orig.referenceType === 'REVERSAL') {
          throw new UnprocessableError('CANNOT_REVERSE_REVERSAL', 'Reversal entries cannot be reversed again');
        }
        await assertOpenAccountingPeriod(tx, request.auth.organizationId, new Date());

        const account = await lockFinancialAccount(tx, request.auth.organizationId, orig.accountId);
        if (!account) throw new NotFoundError('FinancialAccount');
        const origAmt = d(orig.amount.toString());

        await tx.financialAccount.update({
          where: { id: account.id },
          data: {
            balance: orig.type === 'INCOME' ? { decrement: origAmt.toFixed(4) } : { increment: origAmt.toFixed(4) },
          },
        });

        if (orig.journalEntryId) {
          const je = await tx.journalEntry.findFirst({ where: { id: orig.journalEntryId, status: 'POSTED' } });
          if (je) {
            await reversePostedJournalEntry(tx, request.auth, je.id, `Transaction ${orig.id} reversed`);
          }
        }

        const rev = await tx.financialTransaction.create({
          data: {
            organizationId: request.auth.organizationId,
            branchId: orig.branchId,
            accountId: orig.accountId,
            type: orig.type === 'INCOME' ? 'EXPENSE' : 'INCOME',
            paymentMethod: orig.paymentMethod,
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
    }
  );

  app.post(
    '/finance/transfers',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] },
    async (request, reply) => {
      const body = z
        .object({
          fromAccountId: z.string().uuid(),
          toAccountId: z.string().uuid(),
          amount: positiveNumeric,
          bankFee: nonNegativeNumeric.optional(),
          description: z.string().max(500).optional(),
          occurredAt: z.string().optional(),
          idempotencyKey: z.string().default(() => crypto.randomUUID()),
        })
        .strict()
        .parse(request.body);

      const occurredAt = body.occurredAt ? new Date(body.occurredAt) : new Date();
      const result = await prisma.$transaction(async (tx) => {
        const existingOut = await tx.financialTransaction.findUnique({
          where: {
            organizationId_idempotencyKey: {
              organizationId: request.auth.organizationId,
              idempotencyKey: `${body.idempotencyKey}:out`,
            },
          },
        });
        if (existingOut) {
          const existingIn = await tx.financialTransaction.findUnique({
            where: {
              organizationId_idempotencyKey: {
                organizationId: request.auth.organizationId,
                idempotencyKey: `${body.idempotencyKey}:in`,
              },
            },
          });
          return { outTx: existingOut, inTx: existingIn };
        }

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
        assertFinanceBranchScope(request.auth, fromAcc.branchId);
        assertFinanceBranchScope(request.auth, toAcc.branchId);
        await assertOpenAccountingPeriod(tx, request.auth.organizationId, occurredAt);

        const amt = d(body.amount);
        const fee = d(body.bankFee ?? 0);
        const [firstAccId, secondAccId] = [fromAcc.id, toAcc.id].sort();
        await tx.$queryRaw`
          SELECT id FROM "FinancialAccount"
          WHERE id IN (${firstAccId}::uuid, ${secondAccId}::uuid) AND "organizationId" = ${request.auth.organizationId}::uuid
          ORDER BY id
          FOR UPDATE
        `;

        await tx.financialAccount.update({
          where: { id: fromAcc.id },
          data: { balance: { decrement: amt.plus(fee).toFixed(4) } },
        });
        await tx.financialAccount.update({
          where: { id: toAcc.id },
          data: { balance: { increment: amt.toFixed(4) } },
        });

        const fromCode = await resolveCashOrBankCoaCode(tx, request.auth.organizationId, fromAcc.id);
        const toCode = await resolveCashOrBankCoaCode(tx, request.auth.organizationId, toAcc.id);
        const lines: Array<{ code: string; debit?: string; credit?: string; description?: string }> = [
          { code: toCode, debit: amt.toFixed(4), description: toAcc.name },
          { code: fromCode, credit: amt.toFixed(4), description: fromAcc.name },
        ];
        if (fee.greaterThan(0)) {
          lines.push({ code: '5210', debit: fee.toFixed(4), description: 'Transfer fee' });
          lines.push({ code: fromCode, credit: fee.toFixed(4), description: fromAcc.name });
        }

        const journal = await postJournalByCodes(tx, {
          organizationId: request.auth.organizationId,
          branchId: fromAcc.branchId,
          entryDate: occurredAt,
          description: body.description ?? `Transfer ${fromAcc.name} -> ${toAcc.name}`,
          currency: fromAcc.currency,
          referenceType: 'INTERNAL_TRANSFER',
          referenceId: fromAcc.id,
          idempotencyKey: `je-trf:${body.idempotencyKey}`,
          createdById: request.auth.userId,
          lines,
        });

        const outTx = await tx.financialTransaction.create({
          data: {
            organizationId: request.auth.organizationId,
            branchId: fromAcc.branchId,
            accountId: fromAcc.id,
            type: 'TRANSFER_OUT',
            paymentMethod: fromAcc.type === 'BANK' ? 'BANK_TRANSFER' : 'CASH',
            amount: amt.toFixed(4),
            bankFee: fee.toFixed(4),
            currency: fromAcc.currency,
            baseAmount: amt.toFixed(4),
            occurredAt,
            description: body.description ?? `Transfer to ${toAcc.name}`,
            referenceType: 'INTERNAL_TRANSFER',
            journalEntryId: journal.id,
            idempotencyKey: `${body.idempotencyKey}:out`,
            createdById: request.auth.userId,
          },
        });

        const inTx = await tx.financialTransaction.create({
          data: {
            organizationId: request.auth.organizationId,
            branchId: toAcc.branchId,
            accountId: toAcc.id,
            type: 'TRANSFER_IN',
            paymentMethod: toAcc.type === 'BANK' ? 'BANK_TRANSFER' : 'CASH',
            amount: amt.toFixed(4),
            currency: toAcc.currency,
            baseAmount: amt.toFixed(4),
            occurredAt,
            description: body.description ?? `Transfer from ${fromAcc.name}`,
            referenceType: 'INTERNAL_TRANSFER',
            referenceId: outTx.id,
            journalEntryId: journal.id,
            idempotencyKey: `${body.idempotencyKey}:in`,
            createdById: request.auth.userId,
          },
        });

        if (fee.greaterThan(0)) {
          await tx.financialTransaction.create({
            data: {
              organizationId: request.auth.organizationId,
              branchId: fromAcc.branchId,
              accountId: fromAcc.id,
              type: 'EXPENSE',
              paymentMethod: 'BANK_TRANSFER',
              amount: fee.toFixed(4),
              currency: fromAcc.currency,
              baseAmount: fee.toFixed(4),
              occurredAt,
              description: `Transfer commission (${fromAcc.name})`,
              referenceType: 'BANK_FEE',
              referenceId: outTx.id,
              journalEntryId: journal.id,
              idempotencyKey: `${body.idempotencyKey}:fee`,
              createdById: request.auth.userId,
            },
          });
        }

        return { outTx, inTx };
      });

      return reply.status(201).send({ success: true, data: result });
    }
  );

  // ============================================================================
  // BANK STATEMENT IMPORT & RECONCILIATION
  // ============================================================================
  app.get(
    '/finance/bank/statements',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_BANK_MANAGE)] },
    async (request) => {
      const query = z.object({ accountId: z.string().uuid().optional() }).parse(request.query);
      const lines = await prisma.bankStatementLine.findMany({
        where: {
          organizationId: request.auth.organizationId,
          ...(query.accountId ? { accountId: query.accountId } : {}),
        },
        include: { account: { select: { id: true, name: true, currency: true, accountNumber: true, bankName: true } } },
        orderBy: [{ status: 'asc' }, { txDate: 'desc' }],
        take: 200,
      });
      return { success: true, data: lines };
    }
  );

  app.post(
    '/finance/bank/statements/import',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_BANK_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          accountId: z.string().uuid(),
          lines: z
            .array(
              z.object({
                txDate: z.string(),
                reference: z.string().max(120).optional(),
                description: z.string().min(1).max(300),
                amount: z.union([z.number().finite(), z.string().regex(/^-?\d+(\.\d{1,4})?$/)]),
              })
            )
            .min(1)
            .max(500),
        })
        .parse(request.body);

      const acc = await prisma.financialAccount.findFirst({
        where: { id: body.accountId, organizationId: request.auth.organizationId, type: 'BANK' },
      });
      if (!acc) throw new NotFoundError('BankAccount');
      assertFinanceBranchScope(request.auth, acc.branchId);

      const batchId = crypto.randomUUID();
      await prisma.bankStatementLine.createMany({
        data: body.lines.map((l) => ({
          organizationId: request.auth.organizationId,
          accountId: acc.id,
          batchId,
          txDate: new Date(l.txDate),
          reference: l.reference?.trim() || null,
          description: l.description.trim(),
          amount: d(l.amount).toFixed(4),
        })),
      });

      return reply.status(201).send({ success: true, data: { batchId, importedCount: body.lines.length } });
    }
  );

  app.post(
    '/finance/bank/statements/:lineId/reconcile',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_BANK_MANAGE)] },
    async (request) => {
      const { lineId } = z.object({ lineId: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          action: z.enum(['MATCH', 'CREATE_TX', 'IGNORE']),
          matchedTxId: z.string().uuid().optional(),
        })
        .parse(request.body);

      const updated = await prisma.$transaction(async (tx) => {
        const line = await tx.bankStatementLine.findFirst({
          where: { id: lineId, organizationId: request.auth.organizationId },
          include: { account: true },
        });
        if (!line) throw new NotFoundError('BankStatementLine');
        assertFinanceBranchScope(request.auth, line.account.branchId);

        let txId = body.matchedTxId ?? null;
        if (body.action === 'CREATE_TX' && line.status === 'UNMATCHED') {
          const amt = d(line.amount.toString());
          if (!amt.isZero()) {
            const created = await postFinancialTransactionAtomic(tx, request.auth, {
              accountId: line.accountId,
              type: amt.greaterThan(0) ? 'INCOME' : 'EXPENSE',
              paymentMethod: 'BANK_TRANSFER',
              amount: amt.abs().toFixed(4),
              currency: line.account.currency,
              occurredAt: line.txDate,
              description: `Bank statement: ${line.description}`,
              referenceType: 'BANK_STATEMENT',
              referenceId: line.id,
              idempotencyKey: `bsl:${line.id}`,
            });
            txId = created.id;
          }
        } else if (body.action === 'MATCH') {
          if (!txId) throw new UnprocessableError('VALIDATION_ERROR', 'matchedTxId is required');
          const foundTx = await tx.financialTransaction.findFirst({
            where: { id: txId, organizationId: request.auth.organizationId, accountId: line.accountId },
          });
          if (!foundTx) throw new NotFoundError('FinancialTransaction');
        }

        await tx.financialAccount.update({
          where: { id: line.accountId },
          data: { lastReconciledAt: new Date() },
        });

        return tx.bankStatementLine.update({
          where: { id: line.id },
          data: {
            status: body.action === 'IGNORE' ? 'IGNORED' : 'MATCHED',
            matchedTxId: txId,
            reconciledAt: new Date(),
            reconciledById: request.auth.userId,
          },
        });
      });

      return { success: true, data: updated };
    }
  );

  // ============================================================================
  // RECURRING EXPENSES
  // ============================================================================
  app.get(
    '/finance/recurring-expenses',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const items = await prisma.recurringExpense.findMany({
        where: { organizationId: request.auth.organizationId, AND: [buildFinanceBranchWhere(request.auth)] },
        include: { account: { select: { name: true } }, category: { select: { name: true } } },
        orderBy: { nextRunAt: 'asc' },
      });
      return { success: true, data: items };
    }
  );

  app.post(
    '/finance/recurring-expenses',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] },
    async (request, reply) => {
      const body = z
        .object({
          accountId: z.string().uuid(),
          categoryId: z.string().uuid().optional().nullable(),
          title: z.string().min(2).max(150),
          amount: positiveNumeric,
          frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY']).default('MONTHLY'),
          nextRunAt: z.string(),
        })
        .parse(request.body);

      const acc = await prisma.financialAccount.findFirst({
        where: { id: body.accountId, organizationId: request.auth.organizationId },
      });
      if (!acc) throw new NotFoundError('FinancialAccount');
      assertFinanceBranchScope(request.auth, acc.branchId);

      const created = await prisma.recurringExpense.create({
        data: {
          organizationId: request.auth.organizationId,
          branchId: acc.branchId,
          accountId: acc.id,
          categoryId: body.categoryId ?? null,
          title: body.title.trim(),
          amount: d(body.amount).toFixed(4),
          currency: acc.currency,
          frequency: body.frequency,
          nextRunAt: new Date(body.nextRunAt),
          createdById: request.auth.userId,
        },
      });
      return reply.status(201).send({ success: true, data: created });
    }
  );

  app.post(
    '/finance/recurring-expenses/:id/execute',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_POST)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const res = await prisma.$transaction(async (tx) => {
        const rec = await tx.recurringExpense.findFirst({
          where: { id, organizationId: request.auth.organizationId, isActive: true },
        });
        if (!rec) throw new NotFoundError('RecurringExpense');
        assertFinanceBranchScope(request.auth, rec.branchId);

        const now = new Date();
        const ftx = await postFinancialTransactionAtomic(tx, request.auth, {
          accountId: rec.accountId,
          categoryId: rec.categoryId,
          branchId: rec.branchId,
          type: 'EXPENSE',
          amount: rec.amount.toString(),
          currency: rec.currency,
          occurredAt: now,
          description: `Recurring: ${rec.title}`,
          referenceType: 'RECURRING_EXPENSE',
          referenceId: rec.id,
          idempotencyKey: `rec-exp:${rec.id}:${now.toISOString().slice(0, 10)}`,
        });

        const nextRun = new Date(rec.nextRunAt);
        if (rec.frequency === 'DAILY') nextRun.setDate(nextRun.getDate() + 1);
        else if (rec.frequency === 'WEEKLY') nextRun.setDate(nextRun.getDate() + 7);
        else if (rec.frequency === 'YEARLY') nextRun.setFullYear(nextRun.getFullYear() + 1);
        else nextRun.setMonth(nextRun.getMonth() + 1);

        await tx.recurringExpense.update({
          where: { id: rec.id },
          data: { lastRunAt: now, nextRunAt: nextRun },
        });
        return ftx;
      });
      return { success: true, data: res };
    }
  );

  // ============================================================================
  // CHART OF ACCOUNTS (COA) & DOUBLE-ENTRY JOURNAL ENGINE
  // ============================================================================
  app.get(
    '/finance/coa',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const accounts = await prisma.$transaction((tx) =>
        ensureDefaultChartOfAccounts(tx, request.auth.organizationId)
      );
      return { success: true, data: accounts };
    }
  );

  app.post(
    '/finance/coa',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_ACCOUNTS_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          code: z.string().min(2).max(20),
          name: z.string().min(2).max(150),
          nameUz: z.string().max(150).optional(),
          nameRu: z.string().max(150).optional(),
          type: z.enum(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE']),
          parentId: z.string().uuid().optional().nullable(),
          currency: z.string().default('UZS'),
          description: z.string().max(500).optional(),
        })
        .strict()
        .parse(request.body);

      const created = await prisma.$transaction(async (tx) => {
        await ensureDefaultChartOfAccounts(tx, request.auth.organizationId);
        if (body.parentId) {
          const p = await tx.accountingAccount.findFirst({
            where: { id: body.parentId, organizationId: request.auth.organizationId },
          });
          if (!p) throw new NotFoundError('ParentAccountingAccount');
        }
        const dup = await tx.accountingAccount.findUnique({
          where: { organizationId_code: { organizationId: request.auth.organizationId, code: body.code.trim() } },
        });
        if (dup) throw new ConflictError('ACCOUNT_CODE_EXISTS', 'Accounting account code already exists');

        return tx.accountingAccount.create({
          data: {
            organizationId: request.auth.organizationId,
            parentId: body.parentId ?? null,
            code: body.code.trim(),
            name: body.name.trim(),
            nameUz: body.nameUz?.trim() || body.name.trim(),
            nameRu: body.nameRu?.trim() || body.name.trim(),
            type: body.type,
            currency: body.currency.toUpperCase(),
            description: body.description?.trim() || null,
            isSystem: false,
          },
        });
      });

      return reply.status(201).send({ success: true, data: created });
    }
  );

  app.patch(
    '/finance/coa/:id',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_ACCOUNTS_MANAGE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({
          name: z.string().min(2).max(150).optional(),
          nameUz: z.string().max(150).optional(),
          nameRu: z.string().max(150).optional(),
          isActive: z.boolean().optional(),
          description: z.string().max(500).optional().nullable(),
        })
        .strict()
        .parse(request.body);

      const existing = await prisma.accountingAccount.findFirst({
        where: { id, organizationId: request.auth.organizationId },
      });
      if (!existing) throw new NotFoundError('AccountingAccount');
      if (existing.isSystem && body.isActive === false) {
        throw new UnprocessableError('INVALID_TRANSITION', 'System accounting accounts cannot be deactivated');
      }
      const updated = await prisma.accountingAccount.update({ where: { id }, data: body });
      return { success: true, data: updated };
    }
  );

  app.get(
    '/finance/journals',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const query = z
        .object({
          status: z.enum(['DRAFT', 'POSTED', 'REVERSED']).optional(),
          from: z.string().optional(),
          to: z.string().optional(),
        })
        .parse(request.query);

      const entries = await prisma.journalEntry.findMany({
        where: {
          organizationId: request.auth.organizationId,
          AND: [buildFinanceBranchWhere(request.auth)],
          ...(query.status ? { status: query.status } : {}),
          ...(query.from || query.to
            ? {
                entryDate: {
                  ...(query.from ? { gte: new Date(query.from) } : {}),
                  ...(query.to ? { lte: new Date(query.to) } : {}),
                },
              }
            : {}),
        },
        include: {
          lines: {
            orderBy: { lineOrder: 'asc' },
            include: { account: { select: { id: true, code: true, name: true, nameUz: true, nameRu: true, type: true } } },
          },
        },
        orderBy: [{ entryDate: 'desc' }, { createdAt: 'desc' }],
        take: 150,
      });
      return { success: true, data: entries };
    }
  );

  app.post(
    '/finance/journals',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_JOURNAL_CREATE)] },
    async (request, reply) => {
      const body = z
        .object({
          entryDate: z.string().optional(),
          description: z.string().min(2).max(500),
          currency: z.string().default('UZS'),
          exchangeRate: positiveNumeric.optional(),
          branchId: z.string().uuid().optional().nullable(),
          status: z.enum(['DRAFT', 'POSTED']).default('POSTED'),
          idempotencyKey: z.string().min(4).max(120).default(() => crypto.randomUUID()),
          lines: z
            .array(
              z.object({
                accountId: z.string().uuid(),
                debit: nonNegativeNumeric.default(0),
                credit: nonNegativeNumeric.default(0),
                description: z.string().max(300).optional(),
              })
            )
            .min(2),
        })
        .strict()
        .parse(request.body);

      if (body.status === 'POSTED' && !request.auth.permissions.includes(PERMISSIONS.FINANCE_JOURNAL_POST)) {
        throw new ForbiddenError('Missing required permission: finance:journal_post');
      }

      const effectiveBranchId = body.branchId ?? request.auth.branchId ?? null;
      assertFinanceBranchScope(request.auth, effectiveBranchId);

      const entryDate = body.entryDate ? new Date(body.entryDate) : new Date();
      const entry = await prisma.$transaction(async (tx) => {
        const rate =
          body.exchangeRate ??
          (await lookupExchangeRate(tx, request.auth.organizationId, body.currency, 'UZS', entryDate));
        return createJournalEntryRecord(tx, {
          organizationId: request.auth.organizationId,
          branchId: effectiveBranchId,
          entryDate,
          description: body.description.trim(),
          currency: body.currency.toUpperCase(),
          exchangeRate: rate,
          referenceType: 'MANUAL_JOURNAL',
          status: body.status,
          idempotencyKey: body.idempotencyKey,
          createdById: request.auth.userId,
          lines: body.lines,
        });
      });

      return reply.status(201).send({ success: true, data: entry });
    }
  );

  app.post(
    '/finance/journals/:id/post',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_JOURNAL_POST)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const posted = await prisma.$transaction((tx) => postDraftJournalEntry(tx, request.auth, id));
      return { success: true, data: posted };
    }
  );

  app.post(
    '/finance/journals/:id/reverse',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_JOURNAL_REVERSE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z.object({ reason: z.string().min(2).max(300).default('Manual reversal') }).parse(request.body ?? {});
      const rev = await prisma.$transaction((tx) => reversePostedJournalEntry(tx, request.auth, id, body.reason));
      return { success: true, data: rev };
    }
  );

  // ============================================================================
  // ACCOUNTING PERIODS (CREATE, CLOSE/LOCK, REOPEN)
  // ============================================================================
  app.get(
    '/finance/periods',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const periods = await prisma.accountingPeriod.findMany({
        where: { organizationId: request.auth.organizationId },
        orderBy: { startDate: 'desc' },
      });
      return { success: true, data: periods };
    }
  );

  app.post(
    '/finance/periods',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_ACCOUNTS_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          code: z.string().min(4).max(24),
          name: z.string().min(2).max(120),
          startDate: z.string(),
          endDate: z.string(),
        })
        .parse(request.body);
      const start = new Date(body.startDate);
      const end = new Date(body.endDate);
      if (end < start) {
        throw new UnprocessableError('VALIDATION_ERROR', 'Period endDate must be after startDate');
      }
      const created = await prisma.accountingPeriod.create({
        data: {
          organizationId: request.auth.organizationId,
          code: body.code.trim(),
          name: body.name.trim(),
          startDate: start,
          endDate: end,
          status: 'OPEN',
        },
      });
      return reply.status(201).send({ success: true, data: created });
    }
  );

  app.post(
    '/finance/periods/:id/close',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_PERIOD_CLOSE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z.object({ lock: z.boolean().default(true) }).parse(request.body ?? {});
      const closed = await prisma.$transaction(async (tx) => {
        const period = await tx.accountingPeriod.findFirst({
          where: { id, organizationId: request.auth.organizationId },
        });
        if (!period) throw new NotFoundError('AccountingPeriod');
        if (period.status === 'CLOSED' || period.status === 'LOCKED') {
          throw new UnprocessableError('INVALID_TRANSITION', `Period is already ${period.status}`);
        }
        const nextStatus = body.lock ? 'LOCKED' : 'CLOSED';
        const upd = await tx.accountingPeriod.update({
          where: { id: period.id },
          data: { status: nextStatus, closedAt: new Date(), closedById: request.auth.userId },
        });
        await recordAudit(
          {
            organizationId: request.auth.organizationId,
            userId: request.auth.userId,
            entityType: 'AccountingPeriod',
            entityId: period.id,
            action: 'CLOSE',
            afterJson: { code: period.code, status: nextStatus },
          },
          tx
        );
        return upd;
      });
      return { success: true, data: closed };
    }
  );

  app.post(
    '/finance/periods/:id/reopen',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_PERIOD_REOPEN)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z.object({ reason: z.string().min(3).max(300) }).parse(request.body);
      const reopened = await prisma.$transaction(async (tx) => {
        const period = await tx.accountingPeriod.findFirst({
          where: { id, organizationId: request.auth.organizationId },
        });
        if (!period) throw new NotFoundError('AccountingPeriod');
        if (period.status === 'OPEN') {
          throw new UnprocessableError('INVALID_TRANSITION', 'Period is already OPEN');
        }
        const upd = await tx.accountingPeriod.update({
          where: { id: period.id },
          data: {
            status: 'OPEN',
            reopenedAt: new Date(),
            reopenedById: request.auth.userId,
            reopenReason: body.reason.trim(),
          },
        });
        await recordAudit(
          {
            organizationId: request.auth.organizationId,
            userId: request.auth.userId,
            entityType: 'AccountingPeriod',
            entityId: period.id,
            action: 'REOPEN',
            beforeJson: { status: period.status },
            afterJson: { status: 'OPEN', reason: body.reason.trim() },
          },
          tx
        );
        return upd;
      });
      return { success: true, data: reopened };
    }
  );

  // ============================================================================
  // CURRENCIES, EXCHANGE RATES & TAX READINESS
  // ============================================================================
  app.get(
    '/finance/exchange-rates',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const rates = await prisma.exchangeRate.findMany({
        where: { organizationId: request.auth.organizationId },
        orderBy: { effectiveAt: 'desc' },
        take: 100,
      });
      return { success: true, data: rates };
    }
  );

  app.post(
    '/finance/exchange-rates',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_SETTINGS_MANAGE)] },
    async (request, reply) => {
      const body = z
        .object({
          fromCurrency: z.string().min(3).max(8),
          toCurrency: z.string().min(3).max(8).default('UZS'),
          rate: positiveNumeric,
          effectiveAt: z.string().optional(),
        })
        .parse(request.body);

      const created = await prisma.exchangeRate.create({
        data: {
          organizationId: request.auth.organizationId,
          fromCurrency: body.fromCurrency.toUpperCase(),
          toCurrency: body.toCurrency.toUpperCase(),
          rate: d(body.rate).toFixed(6),
          effectiveAt: body.effectiveAt ? new Date(body.effectiveAt) : new Date(),
        },
      });
      return reply.status(201).send({ success: true, data: created });
    }
  );

  app.get(
    '/finance/convert',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_READ)] },
    async (request) => {
      const q = z
        .object({
          amount: positiveNumeric,
          from: z.string().min(3).max(8),
          to: z.string().min(3).max(8).default('UZS'),
          asOf: z.string().optional(),
        })
        .parse(request.query);
      const rate = await prisma.$transaction((tx) =>
        lookupExchangeRate(tx, request.auth.organizationId, q.from, q.to, q.asOf ? new Date(q.asOf) : new Date())
      );
      return {
        success: true,
        data: {
          from: q.from.toUpperCase(),
          to: q.to.toUpperCase(),
          rate,
          convertedAmount: convertCurrencyAmount(q.amount, rate),
        },
      };
    }
  );

  app.put(
    '/finance/tax-config',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_SETTINGS_MANAGE)] },
    async (request) => {
      const body = z
        .object({
          vatEnabled: z.boolean().optional(),
          defaultVatPercent: nonNegativeNumeric.optional(),
          tin: z.string().max(32).optional().nullable(),
          taxRegime: z.enum(['GENERAL', 'SIMPLIFIED']).optional().nullable(),
        })
        .parse(request.body);

      const orgId = request.auth.organizationId;
      const updated = await prisma.$transaction(async (tx) => {
        const up = await tx.financeTaxConfig.upsert({
          where: { organizationId: orgId },
          create: {
            organizationId: orgId,
            vatEnabled: body.vatEnabled ?? true,
            defaultVatPercent: body.defaultVatPercent !== undefined ? d(body.defaultVatPercent).toFixed(4) : '12.0000',
            tin: body.tin ?? null,
            taxRegime: body.taxRegime ?? 'GENERAL',
          },
          update: {
            ...(body.vatEnabled !== undefined ? { vatEnabled: body.vatEnabled } : {}),
            ...(body.defaultVatPercent !== undefined ? { defaultVatPercent: d(body.defaultVatPercent).toFixed(4) } : {}),
            ...(body.tin !== undefined ? { tin: body.tin } : {}),
            ...(body.taxRegime !== undefined ? { taxRegime: body.taxRegime } : {}),
          },
        });
        if (body.defaultVatPercent !== undefined) {
          await tx.taxRateHistory.create({
            data: {
              organizationId: orgId,
              name: 'Default VAT Rate',
              ratePercent: d(body.defaultVatPercent).toFixed(4),
              changedById: request.auth.userId,
            },
          });
        }
        return up;
      });
      return { success: true, data: updated };
    }
  );

  // ============================================================================
  // ACCOUNTS RECEIVABLE / PAYABLE & PAYMENT REVERSALS
  // ============================================================================
  app.get(
    '/finance/receivables',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_RECEIVABLES_READ)] },
    async (request) => {
      const [report, payments] = await Promise.all([
        getReceivablesAgingReport(request.auth),
        prisma.customerPayment.findMany({
          where: { organizationId: request.auth.organizationId },
          include: {
            customer: { select: { id: true, name: true, phone: true } },
            allocations: {
              include: { salesInvoice: { select: { id: true, invoiceNumber: true } } },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);
      return { success: true, data: { ...report, payments } };
    }
  );

  app.get(
    '/finance/payables',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_PAYABLES_READ)] },
    async (request) => {
      const [report, payments] = await Promise.all([
        getPayablesAgingReport(request.auth),
        prisma.supplierPayment.findMany({
          where: { organizationId: request.auth.organizationId },
          include: {
            supplier: { select: { id: true, name: true, phone: true } },
            allocations: {
              include: { supplierInvoice: { select: { id: true, invoiceNumber: true } } },
            },
          },
          orderBy: { createdAt: 'desc' },
          take: 50,
        }),
      ]);
      return { success: true, data: { ...report, payments } };
    }
  );

  app.post(
    '/finance/customer-payments/:id/reverse',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REVERSE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({ reason: z.string().min(2).max(300).optional() })
        .parse(request.body ?? {});

      const reversed = await prisma.$transaction(async (tx) => {
        const payment = await tx.customerPayment.findFirst({
          where: { id, organizationId: request.auth.organizationId },
          include: { allocations: true },
        });
        if (!payment) throw new NotFoundError('CustomerPayment');
        if (payment.status === 'REVERSED') {
          throw new ConflictError('ALREADY_REVERSED', 'Customer payment is already reversed');
        }
        await assertOpenAccountingPeriod(tx, request.auth.organizationId, new Date());

        const account = await lockFinancialAccount(tx, request.auth.organizationId, payment.accountId);
        if (!account) throw new NotFoundError('FinancialAccount');
        assertFinanceBranchScope(request.auth, account.branchId);

        const amt = d(payment.amount.toString());
        await tx.financialAccount.update({
          where: { id: account.id },
          data: { balance: { decrement: amt.toFixed(4) } },
        });

        let reversalTxId: string | null = null;
        if (payment.financialTxId) {
          const origFin = await tx.financialTransaction.findFirst({
            where: { id: payment.financialTxId, organizationId: request.auth.organizationId },
          });
          if (origFin && origFin.status === 'POSTED') {
            const revFin = await tx.financialTransaction.create({
              data: {
                organizationId: request.auth.organizationId,
                branchId: origFin.branchId,
                accountId: origFin.accountId,
                type: 'EXPENSE',
                paymentMethod: origFin.paymentMethod,
                amount: origFin.amount,
                currency: origFin.currency,
                exchangeRate: origFin.exchangeRate,
                baseAmount: origFin.baseAmount,
                description: `Reversal of customer payment ${payment.paymentNumber}${body.reason ? `: ${body.reason}` : ''}`,
                referenceType: 'REVERSAL',
                referenceId: origFin.id,
                idempotencyKey: `rev:${origFin.id}`,
                createdById: request.auth.userId,
              },
            });
            reversalTxId = revFin.id;
            await tx.financialTransaction.update({
              where: { id: origFin.id },
              data: { status: 'REVERSED', reversedById: revFin.id },
            });
            if (origFin.journalEntryId) {
              const je = await tx.journalEntry.findFirst({ where: { id: origFin.journalEntryId, status: 'POSTED' } });
              if (je) {
                await reversePostedJournalEntry(tx, request.auth, je.id, body.reason ?? `Reversal ${payment.paymentNumber}`);
              }
            }
          }
        }

        // Also reverse linked auto journal entry by reference if origFin didn't have journalEntryId
        const payJe = await tx.journalEntry.findFirst({
          where: {
            organizationId: request.auth.organizationId,
            referenceType: 'CUSTOMER_PAYMENT',
            referenceId: payment.id,
            status: 'POSTED',
          },
        });
        if (payJe) {
          await reversePostedJournalEntry(tx, request.auth, payJe.id, body.reason ?? `Reversal ${payment.paymentNumber}`);
        }

        // Roll back allocated SalesInvoices
        for (const alloc of payment.allocations) {
          const inv = await tx.salesInvoice.findFirst({
            where: { id: alloc.salesInvoiceId, organizationId: request.auth.organizationId },
          });
          if (inv) {
            const newPaid = d(inv.paidAmount.toString()).minus(alloc.allocatedAmount.toString());
            const clampedPaid = newPaid.lessThan(0) ? d(0) : newPaid;
            const nextStatus = clampedPaid.equals(0)
              ? 'ISSUED'
              : clampedPaid.greaterThanOrEqualTo(d(inv.totalAmount.toString()))
                ? 'PAID'
                : 'PARTIALLY_PAID';
            await tx.salesInvoice.update({
              where: { id: inv.id },
              data: { paidAmount: clampedPaid.toFixed(4), status: nextStatus },
            });
          }
        }

        // Restore customer debtBalance
        await tx.customer.update({
          where: { id: payment.customerId },
          data: {
            debtBalance: { increment: amt.toFixed(4) },
          },
        });

        const updatedPayment = await tx.customerPayment.update({
          where: { id: payment.id },
          data: { status: 'REVERSED' },
        });

        await recordAudit(
          {
            organizationId: request.auth.organizationId,
            userId: request.auth.userId,
            entityType: 'CustomerPayment',
            entityId: payment.id,
            action: 'REVERSE',
            afterJson: { reason: body.reason, reversalTxId },
          },
          tx
        );

        return updatedPayment;
      });

      return { success: true, data: reversed };
    }
  );

  app.post(
    '/finance/supplier-payments/:id/reverse',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REVERSE)] },
    async (request) => {
      const { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      const body = z
        .object({ reason: z.string().min(2).max(300).optional() })
        .parse(request.body ?? {});

      const reversed = await prisma.$transaction(async (tx) => {
        const payment = await tx.supplierPayment.findFirst({
          where: { id, organizationId: request.auth.organizationId },
          include: { allocations: true },
        });
        if (!payment) throw new NotFoundError('SupplierPayment');
        if (payment.status === 'REVERSED') {
          throw new ConflictError('ALREADY_REVERSED', 'Supplier payment is already reversed');
        }
        await assertOpenAccountingPeriod(tx, request.auth.organizationId, new Date());

        const account = await lockFinancialAccount(tx, request.auth.organizationId, payment.accountId);
        if (!account) throw new NotFoundError('FinancialAccount');
        assertFinanceBranchScope(request.auth, account.branchId);

        const amt = d(payment.amount.toString());
        await tx.financialAccount.update({
          where: { id: account.id },
          data: { balance: { increment: amt.toFixed(4) } },
        });

        let reversalTxId: string | null = null;
        if (payment.financialTxId) {
          const origFin = await tx.financialTransaction.findFirst({
            where: { id: payment.financialTxId, organizationId: request.auth.organizationId },
          });
          if (origFin && origFin.status === 'POSTED') {
            const revFin = await tx.financialTransaction.create({
              data: {
                organizationId: request.auth.organizationId,
                branchId: origFin.branchId,
                accountId: origFin.accountId,
                type: 'INCOME',
                paymentMethod: origFin.paymentMethod,
                amount: origFin.amount,
                currency: origFin.currency,
                exchangeRate: origFin.exchangeRate,
                baseAmount: origFin.baseAmount,
                description: `Reversal of supplier payment ${payment.paymentNumber}${body.reason ? `: ${body.reason}` : ''}`,
                referenceType: 'REVERSAL',
                referenceId: origFin.id,
                idempotencyKey: `rev:${origFin.id}`,
                createdById: request.auth.userId,
              },
            });
            reversalTxId = revFin.id;
            await tx.financialTransaction.update({
              where: { id: origFin.id },
              data: { status: 'REVERSED', reversedById: revFin.id },
            });
            if (origFin.journalEntryId) {
              const je = await tx.journalEntry.findFirst({ where: { id: origFin.journalEntryId, status: 'POSTED' } });
              if (je) {
                await reversePostedJournalEntry(tx, request.auth, je.id, body.reason ?? `Reversal ${payment.paymentNumber}`);
              }
            }
          }
        }

        const payJe = await tx.journalEntry.findFirst({
          where: {
            organizationId: request.auth.organizationId,
            referenceType: 'SUPPLIER_PAYMENT',
            referenceId: payment.id,
            status: 'POSTED',
          },
        });
        if (payJe) {
          await reversePostedJournalEntry(tx, request.auth, payJe.id, body.reason ?? `Reversal ${payment.paymentNumber}`);
        }

        for (const alloc of payment.allocations) {
          const inv = await tx.supplierInvoice.findFirst({
            where: { id: alloc.supplierInvoiceId, organizationId: request.auth.organizationId },
          });
          if (inv) {
            const newPaid = d(inv.paidAmount.toString()).minus(alloc.allocatedAmount.toString());
            const clampedPaid = newPaid.lessThan(0) ? d(0) : newPaid;
            const nextStatus = clampedPaid.equals(0)
              ? 'APPROVED'
              : clampedPaid.greaterThanOrEqualTo(d(inv.totalAmount.toString()))
                ? 'PAID'
                : 'PARTIALLY_PAID';
            await tx.supplierInvoice.update({
              where: { id: inv.id },
              data: { paidAmount: clampedPaid.toFixed(4), status: nextStatus },
            });
          }
        }

        await tx.supplier.update({
          where: { id: payment.supplierId },
          data: {
            balance: { increment: amt.toFixed(4) },
          },
        });

        const updatedPayment = await tx.supplierPayment.update({
          where: { id: payment.id },
          data: { status: 'REVERSED' },
        });

        await recordAudit(
          {
            organizationId: request.auth.organizationId,
            userId: request.auth.userId,
            entityType: 'SupplierPayment',
            entityId: payment.id,
            action: 'REVERSE',
            afterJson: { reason: body.reason, reversalTxId },
          },
          tx
        );

        return updatedPayment;
      });

      return { success: true, data: reversed };
    }
  );

  // ============================================================================
  // FINANCIAL REPORTS (15 REPORTS + CSV EXPORT)
  // ============================================================================
  const reportFilterSchema = z.object({
    from: z.string().optional(),
    to: z.string().optional(),
    branchId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    accountingAccountId: z.string().uuid().optional(),
    currency: z.string().optional(),
  });

  app.get(
    '/finance/reports/pnl',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REPORTS_READ)] },
    async (request) => {
      const q = reportFilterSchema.parse(request.query);
      const data = await getProfitAndLossReport(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/finance/reports/balance-sheet',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REPORTS_READ)] },
    async (request) => {
      const q = reportFilterSchema.parse(request.query);
      const data = await getBalanceSheetReport(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/finance/reports/cash-flow',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REPORTS_READ)] },
    async (request) => {
      const q = reportFilterSchema.parse(request.query);
      const data = await getCashFlowReports(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/finance/reports/trial-balance',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REPORTS_READ)] },
    async (request) => {
      const q = reportFilterSchema.parse(request.query);
      const data = await getTrialBalanceReport(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/finance/reports/ledger',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REPORTS_READ)] },
    async (request) => {
      const q = reportFilterSchema.parse(request.query);
      const data = await getLedgerReports(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/finance/reports/extended',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REPORTS_READ)] },
    async (request) => {
      const q = reportFilterSchema.parse(request.query);
      const data = await getExtendedReports(request.auth, q);
      return { success: true, data };
    }
  );

  app.get(
    '/finance/reports/export',
    { preHandler: [authenticate, requirePermission(PERMISSIONS.FINANCE_REPORTS_READ)] },
    async (request, reply) => {
      const q = reportFilterSchema
        .extend({
          report: z.enum(['trial_balance', 'general_ledger', 'receivables', 'payables']).default('trial_balance'),
        })
        .parse(request.query);

      const csvEscape = (v: unknown) => {
        const s = String(v ?? '');
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };

      const lines: string[] = [];
      if (q.report === 'trial_balance') {
        const tb = await getTrialBalanceReport(request.auth, q);
        lines.push('Code,Name,Type,Debit,Credit,Balance');
        for (const r of tb.rows) {
          lines.push([r.code, r.name, r.type, r.debit, r.credit, r.balance].map(csvEscape).join(','));
        }
        lines.push(['TOTAL', '', '', tb.totalDebit, tb.totalCredit, tb.isBalanced ? 'BALANCED' : 'UNBALANCED'].map(csvEscape).join(','));
      } else if (q.report === 'general_ledger') {
        const gl = await getLedgerReports(request.auth, q);
        lines.push('EntryNumber,Date,AccountCode,AccountName,Description,Debit,Credit,RunningBalance');
        for (const r of gl) {
          lines.push(
            [
              r.entryNumber,
              new Date(r.entryDate).toISOString().slice(0, 10),
              r.accountCode,
              r.accountName,
              r.description,
              r.debit,
              r.credit,
              r.runningBalance,
            ]
              .map(csvEscape)
              .join(',')
          );
        }
      } else if (q.report === 'receivables') {
        const ar = await getReceivablesAgingReport(request.auth);
        lines.push('InvoiceNumber,Customer,TotalAmount,PaidAmount,Outstanding,DueDate,Bucket,Overdue');
        for (const r of ar.invoices) {
          lines.push(
            [
              r.invoiceNumber,
              r.customerName,
              r.totalAmount,
              r.paidAmount,
              r.outstanding,
              r.dueDate ? new Date(r.dueDate).toISOString().slice(0, 10) : '',
              r.bucket,
              r.isOverdue ? 'YES' : 'NO',
            ]
              .map(csvEscape)
              .join(',')
          );
        }
      } else {
        const ap = await getPayablesAgingReport(request.auth);
        lines.push('InvoiceNumber,Supplier,TotalAmount,PaidAmount,Outstanding,DueDate,Bucket,Overdue');
        for (const r of ap.invoices) {
          lines.push(
            [
              r.invoiceNumber,
              r.supplierName,
              r.totalAmount,
              r.paidAmount,
              r.outstanding,
              r.dueDate ? new Date(r.dueDate).toISOString().slice(0, 10) : '',
              r.bucket,
              r.isOverdue ? 'YES' : 'NO',
            ]
              .map(csvEscape)
              .join(',')
          );
        }
      }

      reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="ombor-${q.report}.csv"`)
        .send('\uFEFF' + lines.join('\r\n'));
    }
  );
}
