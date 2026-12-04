import { Prisma } from '@prisma/client';
import {
  d,
  DEFAULT_CHART_OF_ACCOUNTS,
  validateBalancedJournalLines,
  type JournalLineInput,
} from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { nextDocumentNumber } from '../../lib/docSequence.js';
import { ConflictError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';

export async function ensureDefaultChartOfAccounts(
  tx: Prisma.TransactionClient,
  organizationId: string
) {
  const existing = await tx.accountingAccount.findMany({
    where: { organizationId },
    orderBy: { code: 'asc' },
  });
  const existingCodes = new Map(existing.map((a) => [a.code, a.id]));
  if (existingCodes.size >= DEFAULT_CHART_OF_ACCOUNTS.length) {
    return existing;
  }

  for (const def of DEFAULT_CHART_OF_ACCOUNTS) {
    if (existingCodes.has(def.code)) continue;
    const parentId = def.parentCode ? existingCodes.get(def.parentCode) ?? null : null;
    const created = await tx.accountingAccount.create({
      data: {
        organizationId,
        parentId,
        code: def.code,
        name: def.name,
        nameUz: def.nameUz,
        nameRu: def.nameRu,
        type: def.type,
        isSystem: true,
        isActive: true,
      },
    });
    existingCodes.set(def.code, created.id);
  }

  return tx.accountingAccount.findMany({
    where: { organizationId },
    orderBy: { code: 'asc' },
  });
}

export async function resolveAccountingAccountByCode(
  tx: Prisma.TransactionClient,
  organizationId: string,
  code: string
) {
  await ensureDefaultChartOfAccounts(tx, organizationId);
  const acc = await tx.accountingAccount.findUnique({
    where: { organizationId_code: { organizationId, code } },
  });
  if (!acc) throw new NotFoundError(`AccountingAccount(${code})`);
  return acc;
}

export async function resolveCashOrBankCoaCode(
  tx: Prisma.TransactionClient,
  organizationId: string,
  accountId?: string | null
): Promise<string> {
  if (!accountId) return '1010';
  const finAcc = await tx.financialAccount.findFirst({
    where: { id: accountId, organizationId },
    select: { type: true },
  });
  if (!finAcc) return '1010';
  if (finAcc.type === 'BANK') return '1020';
  if (finAcc.type === 'PAYMENT_SYSTEM') return '1030';
  return '1010';
}

export async function assertOpenAccountingPeriod(
  tx: Prisma.TransactionClient,
  organizationId: string,
  date: Date
) {
  const closed = await tx.accountingPeriod.findFirst({
    where: {
      organizationId,
      startDate: { lte: date },
      endDate: { gte: date },
      status: { in: ['CLOSED', 'LOCKED'] },
    },
  });
  if (closed) {
    throw new ConflictError(
      'ACCOUNTING_PERIOD_CLOSED',
      `Accounting period ${closed.code} is ${closed.status}; postings for ${date.toISOString().slice(0, 10)} are locked`
    );
  }
  const openPeriod = await tx.accountingPeriod.findFirst({
    where: {
      organizationId,
      startDate: { lte: date },
      endDate: { gte: date },
      status: 'OPEN',
    },
  });
  return openPeriod;
}

export async function lockJournalEntryForUpdate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  entryId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "JournalEntry"
    WHERE id = ${entryId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.journalEntry.findUnique({
    where: { id: entryId },
    include: { lines: { orderBy: { lineOrder: 'asc' }, include: { account: true } } },
  });
}

export async function createJournalEntryRecord(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId?: string | null;
    entryDate?: Date;
    description: string;
    currency?: string;
    exchangeRate?: string | number;
    referenceType?: string | null;
    referenceId?: string | null;
    status?: 'DRAFT' | 'POSTED';
    idempotencyKey: string;
    createdById?: string | null;
    lines: JournalLineInput[];
    bypassPeriodCheck?: boolean;
  }
) {
  const existing = await tx.journalEntry.findUnique({
    where: {
      organizationId_idempotencyKey: {
        organizationId: params.organizationId,
        idempotencyKey: params.idempotencyKey,
      },
    },
    include: { lines: { orderBy: { lineOrder: 'asc' }, include: { account: true } } },
  });
  if (existing) return existing;

  const check = validateBalancedJournalLines(params.lines);
  if (!check.valid) {
    throw new UnprocessableError('UNBALANCED_JOURNAL_ENTRY', check.error ?? 'Journal entry is not balanced');
  }

  const accountIds = [...new Set(params.lines.map((l) => l.accountId))];
  const validAccounts = await tx.accountingAccount.findMany({
    where: { organizationId: params.organizationId, id: { in: accountIds }, isActive: true },
    select: { id: true },
  });
  if (validAccounts.length !== accountIds.length) {
    throw new NotFoundError('AccountingAccount');
  }

  const entryDate = params.entryDate ?? new Date();
  const status = params.status ?? 'POSTED';
  let periodId: string | null = null;
  if (status === 'POSTED' && !params.bypassPeriodCheck) {
    const openPeriod = await assertOpenAccountingPeriod(tx, params.organizationId, entryDate);
    periodId = openPeriod?.id ?? null;
  }

  const rate = d(params.exchangeRate ?? 1);
  if (rate.lessThanOrEqualTo(0)) {
    throw new UnprocessableError('INVALID_EXCHANGE_RATE', 'Exchange rate must be positive');
  }

  const entryNumber = await nextDocumentNumber(tx, params.organizationId, 'JOURNAL_ENTRY', 'JE');

  const created = await tx.journalEntry.create({
    data: {
      organizationId: params.organizationId,
      branchId: params.branchId ?? null,
      periodId,
      entryNumber,
      entryDate,
      description: params.description,
      currency: params.currency ?? 'UZS',
      exchangeRate: rate.toFixed(6),
      referenceType: params.referenceType ?? null,
      referenceId: params.referenceId ?? null,
      status,
      totalDebit: check.totalDebit,
      totalCredit: check.totalCredit,
      idempotencyKey: params.idempotencyKey,
      createdById: params.createdById ?? null,
      postedById: status === 'POSTED' ? params.createdById ?? null : null,
      postedAt: status === 'POSTED' ? new Date() : null,
      lines: {
        create: params.lines.map((l, idx) => {
          const dr = d(l.debit ?? 0);
          const cr = d(l.credit ?? 0);
          return {
            organizationId: params.organizationId,
            accountId: l.accountId,
            branchId: params.branchId ?? null,
            debit: dr.toFixed(4),
            credit: cr.toFixed(4),
            currency: params.currency ?? 'UZS',
            exchangeRate: rate.toFixed(6),
            baseDebit: dr.times(rate).toFixed(4),
            baseCredit: cr.times(rate).toFixed(4),
            description: l.description ?? params.description,
            lineOrder: idx,
          };
        }),
      },
    },
    include: { lines: { orderBy: { lineOrder: 'asc' }, include: { account: true } } },
  });

  await recordAudit(
    {
      organizationId: params.organizationId,
      userId: params.createdById ?? undefined,
      entityType: 'JournalEntry',
      entityId: created.id,
      action: status === 'POSTED' ? 'POST' : 'CREATE_DRAFT',
      afterJson: {
        entryNumber: created.entryNumber,
        status: created.status,
        totalDebit: created.totalDebit.toString(),
        totalCredit: created.totalCredit.toString(),
        referenceType: created.referenceType,
        referenceId: created.referenceId,
      },
    },
    tx
  );

  return created;
}

export async function postJournalByCodes(
  tx: Prisma.TransactionClient,
  params: {
    organizationId: string;
    branchId?: string | null;
    entryDate?: Date;
    description: string;
    currency?: string;
    exchangeRate?: string | number;
    referenceType: string;
    referenceId: string;
    idempotencyKey: string;
    createdById?: string | null;
    lines: Array<{ code: string; debit?: string; credit?: string; description?: string }>;
  }
) {
  await ensureDefaultChartOfAccounts(tx, params.organizationId);
  const codes = [...new Set(params.lines.map((l) => l.code))];
  const accounts = await tx.accountingAccount.findMany({
    where: { organizationId: params.organizationId, code: { in: codes } },
    select: { id: true, code: true },
  });
  const byCode = new Map(accounts.map((a) => [a.code, a.id]));

  const resolvedLines: JournalLineInput[] = params.lines.map((l) => {
    const accountId = byCode.get(l.code);
    if (!accountId) throw new NotFoundError(`AccountingAccount(${l.code})`);
    return {
      accountId,
      debit: l.debit ?? '0',
      credit: l.credit ?? '0',
      description: l.description,
    };
  });

  return createJournalEntryRecord(tx, {
    organizationId: params.organizationId,
    branchId: params.branchId,
    entryDate: params.entryDate,
    description: params.description,
    currency: params.currency,
    exchangeRate: params.exchangeRate,
    referenceType: params.referenceType,
    referenceId: params.referenceId,
    status: 'POSTED',
    idempotencyKey: params.idempotencyKey,
    createdById: params.createdById,
    lines: resolvedLines,
  });
}

export async function postDraftJournalEntry(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  entryId: string
) {
  const entry = await lockJournalEntryForUpdate(tx, auth.organizationId, entryId);
  if (!entry) throw new NotFoundError('JournalEntry');
  if (entry.status !== 'DRAFT') {
    throw new UnprocessableError('INVALID_TRANSITION', `Only DRAFT journal entries can be posted (current: ${entry.status})`);
  }
  const openPeriod = await assertOpenAccountingPeriod(tx, auth.organizationId, entry.entryDate);
  const check = validateBalancedJournalLines(
    entry.lines.map((l) => ({ accountId: l.accountId, debit: l.debit.toString(), credit: l.credit.toString() }))
  );
  if (!check.valid) {
    throw new UnprocessableError('UNBALANCED_JOURNAL_ENTRY', check.error ?? 'Unbalanced journal entry');
  }

  const updated = await tx.journalEntry.update({
    where: { id: entry.id },
    data: {
      status: 'POSTED',
      periodId: openPeriod?.id ?? entry.periodId,
      postedById: auth.userId,
      postedAt: new Date(),
    },
    include: { lines: { orderBy: { lineOrder: 'asc' }, include: { account: true } } },
  });

  await recordAudit(
    {
      organizationId: auth.organizationId,
      userId: auth.userId,
      entityType: 'JournalEntry',
      entityId: entry.id,
      action: 'POST',
      beforeJson: { status: 'DRAFT' },
      afterJson: { status: 'POSTED', totalDebit: check.totalDebit },
    },
    tx
  );
  return updated;
}

export async function reversePostedJournalEntry(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  entryId: string,
  reason: string
) {
  const orig = await lockJournalEntryForUpdate(tx, auth.organizationId, entryId);
  if (!orig) throw new NotFoundError('JournalEntry');
  if (orig.status === 'REVERSED') {
    throw new UnprocessableError('ALREADY_REVERSED', 'Journal entry is already reversed');
  }
  if (orig.status !== 'POSTED') {
    throw new UnprocessableError('INVALID_TRANSITION', 'Only POSTED journal entries can be reversed');
  }
  if (orig.reversalOfId) {
    throw new UnprocessableError('CANNOT_REVERSE_REVERSAL', 'Reversal journal entries cannot be reversed again');
  }

  const revEntry = await createJournalEntryRecord(tx, {
    organizationId: auth.organizationId,
    branchId: orig.branchId,
    entryDate: new Date(),
    description: `Reversal of ${orig.entryNumber}: ${reason}`,
    currency: orig.currency,
    exchangeRate: orig.exchangeRate.toString(),
    referenceType: 'JOURNAL_REVERSAL',
    referenceId: orig.id,
    status: 'POSTED',
    idempotencyKey: `je-rev:${orig.id}`,
    createdById: auth.userId,
    lines: orig.lines.map((l) => ({
      accountId: l.accountId,
      debit: l.credit.toString(),
      credit: l.debit.toString(),
      description: `Reversal: ${l.description ?? orig.description}`,
    })),
  });

  await tx.journalEntry.update({
    where: { id: revEntry.id },
    data: { reversalOfId: orig.id },
  });
  await tx.journalEntry.update({
    where: { id: orig.id },
    data: { status: 'REVERSED', reversedById: revEntry.id },
  });

  await recordAudit(
    {
      organizationId: auth.organizationId,
      userId: auth.userId,
      entityType: 'JournalEntry',
      entityId: orig.id,
      action: 'REVERSE',
      beforeJson: { status: 'POSTED' },
      afterJson: { status: 'REVERSED', reversedById: revEntry.id, reason },
    },
    tx
  );

  return revEntry;
}

export async function lookupExchangeRate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  fromCurrency: string,
  toCurrency: string,
  asOfDate: Date = new Date()
) {
  if (fromCurrency.toUpperCase() === toCurrency.toUpperCase()) {
    return '1.000000';
  }
  const direct = await tx.exchangeRate.findFirst({
    where: {
      organizationId,
      fromCurrency: fromCurrency.toUpperCase(),
      toCurrency: toCurrency.toUpperCase(),
      effectiveAt: { lte: asOfDate },
    },
    orderBy: { effectiveAt: 'desc' },
  });
  if (direct) return d(direct.rate.toString()).toFixed(6);

  const inverse = await tx.exchangeRate.findFirst({
    where: {
      organizationId,
      fromCurrency: toCurrency.toUpperCase(),
      toCurrency: fromCurrency.toUpperCase(),
      effectiveAt: { lte: asOfDate },
    },
    orderBy: { effectiveAt: 'desc' },
  });
  if (inverse && d(inverse.rate.toString()).greaterThan(0)) {
    return d(1).div(inverse.rate.toString()).toFixed(6);
  }
  return '1.000000';
}
