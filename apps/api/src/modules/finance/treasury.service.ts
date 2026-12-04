import { Prisma } from '@prisma/client';
import { d, PERMISSIONS } from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../../lib/errors.js';
import { recordAudit } from '../../lib/audit.js';
import {
  assertOpenAccountingPeriod,
  postJournalByCodes,
  resolveCashOrBankCoaCode,
} from './accounting.service.js';

export function isOrgWideFinanceAdmin(auth: AuthContext): boolean {
  return (
    auth.permissions.includes(PERMISSIONS.ORG_MANAGE) ||
    auth.permissions.includes(PERMISSIONS.FINANCE_SETTINGS_MANAGE) ||
    auth.permissions.includes(PERMISSIONS.FINANCE_PERIOD_CLOSE)
  );
}

export function assertFinanceBranchScope(auth: AuthContext, branchId?: string | null) {
  if (auth.branchId && !isOrgWideFinanceAdmin(auth)) {
    if (branchId && branchId !== auth.branchId) {
      throw new ForbiddenError('Access denied for financial resource in another branch');
    }
  }
}

export function buildFinanceBranchWhere(auth: AuthContext) {
  if (auth.branchId && !isOrgWideFinanceAdmin(auth)) {
    return { OR: [{ branchId: auth.branchId }, { branchId: null }] };
  }
  return {};
}

export async function lockFinancialAccount(
  tx: Prisma.TransactionClient,
  organizationId: string,
  accountId: string
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "FinancialAccount"
    WHERE id = ${accountId}::uuid AND "organizationId" = ${organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) return null;
  return tx.financialAccount.findUnique({ where: { id: accountId } });
}

async function applyBankFeePosting(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  params: {
    organizationId: string;
    branchId: string | null;
    accountId: string;
    accountName: string;
    cashBankCode: string;
    fee: ReturnType<typeof d>;
    currency: string;
    exchangeRate: string;
    occurredAt: Date;
    sourceTxId: string;
    description?: string | null;
    idempotencyKey: string;
  }
) {
  if (!params.fee.greaterThan(0)) return;
  const feeStr = params.fee.toFixed(4);
  const rate = d(params.exchangeRate);

  await tx.financialAccount.update({
    where: { id: params.accountId },
    data: { balance: { decrement: feeStr } },
  });
  const feeJournal = await postJournalByCodes(tx, {
    organizationId: params.organizationId,
    branchId: params.branchId,
    entryDate: params.occurredAt,
    description: `Bank commission for ${params.sourceTxId}`,
    currency: params.currency,
    exchangeRate: params.exchangeRate,
    referenceType: 'BANK_FEE',
    referenceId: params.sourceTxId,
    idempotencyKey: `je-fee:${params.idempotencyKey}`,
    createdById: auth.userId,
    lines: [
      { code: '5210', debit: feeStr, description: 'Bank commission' },
      { code: params.cashBankCode, credit: feeStr, description: params.accountName },
    ],
  });
  await tx.financialTransaction.create({
    data: {
      organizationId: params.organizationId,
      branchId: params.branchId,
      accountId: params.accountId,
      type: 'EXPENSE',
      paymentMethod: 'BANK_TRANSFER',
      amount: feeStr,
      currency: params.currency,
      exchangeRate: params.exchangeRate,
      baseAmount: params.fee.times(rate).toFixed(4),
      occurredAt: params.occurredAt,
      referenceType: 'BANK_FEE',
      referenceId: params.sourceTxId,
      description: `Bank fee for ${params.description ?? params.sourceTxId}`,
      journalEntryId: feeJournal.id,
      idempotencyKey: `fin-fee:${params.idempotencyKey}`,
      createdById: auth.userId,
    },
  });
}

export async function postFinancialTransactionAtomic(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  input: {
    accountId: string;
    type: 'INCOME' | 'EXPENSE';
    paymentMethod?: 'CASH' | 'CARD' | 'BANK_TRANSFER' | 'ONLINE' | 'OTHER';
    amount: string | number;
    bankFee?: string | number;
    currency?: string;
    exchangeRate?: string | number;
    categoryId?: string | null;
    branchId?: string | null;
    occurredAt?: Date;
    description?: string;
    documentUrl?: string;
    referenceType?: string;
    referenceId?: string;
    requireApproval?: boolean;
    idempotencyKey: string;
  }
) {
  const orgId = auth.organizationId;
  const existing = await tx.financialTransaction.findUnique({
    where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey: input.idempotencyKey } },
  });
  if (existing) return existing;

  const account = await lockFinancialAccount(tx, orgId, input.accountId);
  if (!account) throw new NotFoundError('FinancialAccount');
  if (!account.isActive) throw new UnprocessableError('ACCOUNT_INACTIVE', 'Financial account is inactive');

  const effectiveBranchId = input.branchId ?? account.branchId ?? auth.branchId ?? null;
  assertFinanceBranchScope(auth, effectiveBranchId);

  const occurredAt = input.occurredAt ?? new Date();
  await assertOpenAccountingPeriod(tx, orgId, occurredAt);

  if (account.type === 'CASH' && account.cashBoxStatus === 'CLOSED' && !input.requireApproval) {
    throw new ConflictError('CASH_BOX_CLOSED', 'This cash box is currently closed');
  }

  const amt = d(input.amount);
  if (!amt.isFinite() || amt.lte(0)) {
    throw new UnprocessableError('INVALID_AMOUNT', 'Transaction amount must be greater than zero');
  }
  const fee = d(input.bankFee ?? 0);
  if (fee.isNegative()) {
    throw new UnprocessableError('INVALID_AMOUNT', 'Bank fee cannot be negative');
  }

  const rate = d(input.exchangeRate ?? 1);
  if (rate.lessThanOrEqualTo(0)) {
    throw new UnprocessableError('INVALID_EXCHANGE_RATE', 'Exchange rate must be positive');
  }
  const baseAmount = amt.times(rate);
  const currency = input.currency || account.currency || 'UZS';

  let categoryAccountingCode: string | null = null;
  if (input.categoryId) {
    const cat = await tx.financialCategory.findFirst({
      where: { id: input.categoryId, organizationId: orgId },
    });
    if (!cat) throw new NotFoundError('FinancialCategory');
    categoryAccountingCode = cat.accountingAccountCode;
  }

  if (input.requireApproval) {
    const pending = await tx.financialTransaction.create({
      data: {
        organizationId: orgId,
        branchId: effectiveBranchId,
        accountId: account.id,
        categoryId: input.categoryId ?? null,
        type: input.type,
        paymentMethod: input.paymentMethod ?? (account.type === 'BANK' ? 'BANK_TRANSFER' : 'CASH'),
        amount: amt.toFixed(4),
        bankFee: fee.toFixed(4),
        currency,
        exchangeRate: rate.toFixed(6),
        baseAmount: baseAmount.toFixed(4),
        occurredAt,
        description: input.description,
        documentUrl: input.documentUrl,
        referenceType: input.referenceType,
        referenceId: input.referenceId,
        status: 'PENDING_APPROVAL',
        idempotencyKey: input.idempotencyKey,
        createdById: auth.userId,
      },
    });
    await recordAudit(
      {
        organizationId: orgId,
        userId: auth.userId,
        entityType: 'FinancialTransaction',
        entityId: pending.id,
        action: 'SUBMIT_APPROVAL',
        afterJson: { amount: amt.toFixed(4), type: input.type },
      },
      tx
    );
    return pending;
  }

  await tx.financialAccount.update({
    where: { id: account.id },
    data: {
      balance: input.type === 'INCOME' ? { increment: amt.toFixed(4) } : { decrement: amt.toFixed(4) },
    },
  });

  const cashBankCode = await resolveCashOrBankCoaCode(tx, orgId, account.id);
  const counterCode =
    categoryAccountingCode ?? (input.type === 'INCOME' ? '4020' : '5110');

  const journal = await postJournalByCodes(tx, {
    organizationId: orgId,
    branchId: effectiveBranchId,
    entryDate: occurredAt,
    description: input.description || `${input.type} (${account.name})`,
    currency,
    exchangeRate: rate.toFixed(6),
    referenceType: input.referenceType ?? 'FINANCIAL_TX',
    referenceId: input.referenceId ?? account.id,
    idempotencyKey: `je-fin:${input.idempotencyKey}`,
    createdById: auth.userId,
    lines:
      input.type === 'INCOME'
        ? [
            { code: cashBankCode, debit: amt.toFixed(4), description: account.name },
            { code: counterCode, credit: amt.toFixed(4), description: input.description },
          ]
        : [
            { code: counterCode, debit: amt.toFixed(4), description: input.description },
            { code: cashBankCode, credit: amt.toFixed(4), description: account.name },
          ],
  });

  const created = await tx.financialTransaction.create({
    data: {
      organizationId: orgId,
      branchId: effectiveBranchId,
      accountId: account.id,
      categoryId: input.categoryId ?? null,
      type: input.type,
      paymentMethod: input.paymentMethod ?? (account.type === 'BANK' ? 'BANK_TRANSFER' : 'CASH'),
      amount: amt.toFixed(4),
      bankFee: fee.toFixed(4),
      currency,
      exchangeRate: rate.toFixed(6),
      baseAmount: baseAmount.toFixed(4),
      occurredAt,
      description: input.description,
      documentUrl: input.documentUrl,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      status: 'POSTED',
      approvedById: auth.userId,
      approvedAt: new Date(),
      journalEntryId: journal.id,
      idempotencyKey: input.idempotencyKey,
      createdById: auth.userId,
    },
  });

  await applyBankFeePosting(tx, auth, {
    organizationId: orgId,
    branchId: effectiveBranchId,
    accountId: account.id,
    accountName: account.name,
    cashBankCode,
    fee,
    currency,
    exchangeRate: rate.toFixed(6),
    occurredAt,
    sourceTxId: created.id,
    description: input.description,
    idempotencyKey: input.idempotencyKey,
  });

  return created;
}

export async function approvePendingFinancialTransaction(
  tx: Prisma.TransactionClient,
  auth: AuthContext,
  txId: string,
  decision: 'APPROVE' | 'REJECT'
) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "FinancialTransaction"
    WHERE id = ${txId}::uuid AND "organizationId" = ${auth.organizationId}::uuid
    FOR UPDATE
  `;
  if (rows.length === 0) throw new NotFoundError('FinancialTransaction');

  const ftx = await tx.financialTransaction.findUniqueOrThrow({
    where: { id: txId },
    include: { account: true, category: true },
  });
  assertFinanceBranchScope(auth, ftx.branchId);

  if (ftx.status !== 'PENDING_APPROVAL') {
    throw new UnprocessableError('INVALID_TRANSITION', `Transaction is already ${ftx.status}`);
  }

  if (decision === 'REJECT') {
    const rejected = await tx.financialTransaction.update({
      where: { id: ftx.id },
      data: { status: 'REJECTED', approvedById: auth.userId, approvedAt: new Date() },
    });
    await recordAudit({
      organizationId: auth.organizationId,
      userId: auth.userId,
      entityType: 'FinancialTransaction',
      entityId: ftx.id,
      action: 'REJECT',
    }, tx);
    return rejected;
  }

  await assertOpenAccountingPeriod(tx, auth.organizationId, ftx.occurredAt);
  await lockFinancialAccount(tx, auth.organizationId, ftx.accountId);
  const amt = d(ftx.amount.toString());

  await tx.financialAccount.update({
    where: { id: ftx.accountId },
    data: {
      balance: ftx.type === 'INCOME' ? { increment: amt.toFixed(4) } : { decrement: amt.toFixed(4) },
    },
  });

  const cashBankCode = await resolveCashOrBankCoaCode(tx, auth.organizationId, ftx.accountId);
  const counterCode =
    ftx.category?.accountingAccountCode ?? (ftx.type === 'INCOME' ? '4020' : '5110');

  const journal = await postJournalByCodes(tx, {
    organizationId: auth.organizationId,
    branchId: ftx.branchId,
    entryDate: ftx.occurredAt,
    description: ftx.description || `${ftx.type} approved (${ftx.account.name})`,
    currency: ftx.currency,
    exchangeRate: ftx.exchangeRate.toString(),
    referenceType: 'FINANCIAL_TX',
    referenceId: ftx.id,
    idempotencyKey: `je-fin-app:${ftx.id}`,
    createdById: auth.userId,
    lines:
      ftx.type === 'INCOME'
        ? [
            { code: cashBankCode, debit: amt.toFixed(4) },
            { code: counterCode, credit: amt.toFixed(4) },
          ]
        : [
            { code: counterCode, debit: amt.toFixed(4) },
            { code: cashBankCode, credit: amt.toFixed(4) },
          ],
  });

  const posted = await tx.financialTransaction.update({
    where: { id: ftx.id },
    data: {
      status: 'POSTED',
      approvedById: auth.userId,
      approvedAt: new Date(),
      journalEntryId: journal.id,
    },
  });

  await applyBankFeePosting(tx, auth, {
    organizationId: auth.organizationId,
    branchId: ftx.branchId,
    accountId: ftx.accountId,
    accountName: ftx.account.name,
    cashBankCode,
    fee: d(ftx.bankFee.toString()),
    currency: ftx.currency,
    exchangeRate: ftx.exchangeRate.toString(),
    occurredAt: ftx.occurredAt,
    sourceTxId: ftx.id,
    description: ftx.description,
    idempotencyKey: `app:${ftx.id}`,
  });

  await recordAudit({
    organizationId: auth.organizationId,
    userId: auth.userId,
    entityType: 'FinancialTransaction',
    entityId: ftx.id,
    action: 'APPROVE',
    afterJson: { journalEntryId: journal.id },
  }, tx);

  return posted;
}
