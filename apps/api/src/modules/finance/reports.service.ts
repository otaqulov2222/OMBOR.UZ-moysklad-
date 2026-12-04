import { Prisma } from '@prisma/client';
import { computeAgingBucket, d, type AgingBucket } from '@ombor/shared';
import type { AuthContext } from '../../plugins/auth.js';
import { prisma } from '../../lib/prisma.js';
import { ensureDefaultChartOfAccounts } from './accounting.service.js';
import { buildFinanceBranchWhere, isOrgWideFinanceAdmin } from './treasury.service.js';

export interface ReportFilter {
  from?: string;
  to?: string;
  branchId?: string;
  accountId?: string;
  currency?: string;
}

function buildEntryDateFilter(filter: ReportFilter) {
  if (!filter.from && !filter.to) return {};
  return {
    entryDate: {
      ...(filter.from ? { gte: new Date(filter.from) } : {}),
      ...(filter.to ? { lte: new Date(filter.to) } : {}),
    },
  };
}

function buildTxDateFilter(filter: ReportFilter) {
  if (!filter.from && !filter.to) return {};
  return {
    occurredAt: {
      ...(filter.from ? { gte: new Date(filter.from) } : {}),
      ...(filter.to ? { lte: new Date(filter.to) } : {}),
    },
  };
}

function effectiveBranchFilter(auth: AuthContext, branchId?: string) {
  if (branchId) {
    if (auth.branchId && !isOrgWideFinanceAdmin(auth) && branchId !== auth.branchId) {
      return { branchId: '00000000-0000-0000-0000-000000000000' };
    }
    return { branchId };
  }
  return buildFinanceBranchWhere(auth);
}

export async function getFinanceDashboardData(auth: AuthContext, filter: ReportFilter) {
  const orgId = auth.organizationId;
  const branchWhere = effectiveBranchFilter(auth, filter.branchId);
  const txDateWhere = buildTxDateFilter(filter);

  const [accounts, finTxs, salesInvs, supplierInvs, topExpRows, branches, jeCount] = await Promise.all([
    prisma.financialAccount.findMany({
      where: { organizationId: orgId, isActive: true, AND: [branchWhere] },
      include: { branch: { select: { id: true, name: true } } },
    }),
    prisma.financialTransaction.findMany({
      where: {
        organizationId: orgId,
        status: 'POSTED',
        AND: [branchWhere, txDateWhere],
        ...(filter.currency ? { currency: filter.currency } : {}),
      },
      include: { category: { select: { id: true, name: true, type: true } } },
      orderBy: { occurredAt: 'desc' },
    }),
    prisma.salesInvoice.findMany({
      where: { organizationId: orgId, status: { not: 'VOIDED' } },
      select: { totalAmount: true, paidAmount: true, dueDate: true },
    }),
    prisma.supplierInvoice.findMany({
      where: { organizationId: orgId, status: { not: 'CANCELLED' } },
      select: { totalAmount: true, paidAmount: true, dueDate: true },
    }),
    prisma.financialCategory.findMany({
      where: { organizationId: orgId, type: 'EXPENSE' },
      select: { id: true, name: true },
    }),
    prisma.branch.findMany({ where: { organizationId: orgId }, select: { id: true, name: true } }),
    prisma.journalEntry.count({ where: { organizationId: orgId, status: 'POSTED' } }),
  ]);

  let totalCash = d(0);
  let totalBank = d(0);
  let totalOther = d(0);
  for (const acc of accounts) {
    const bal = d(acc.balance.toString());
    if (acc.type === 'CASH') totalCash = totalCash.plus(bal);
    else if (acc.type === 'BANK') totalBank = totalBank.plus(bal);
    else totalOther = totalOther.plus(bal);
  }
  const totalTreasury = totalCash.plus(totalBank).plus(totalOther);

  let totalInflow = d(0);
  let totalOutflow = d(0);
  const expByCat = new Map<string, { categoryId: string; name: string; amount: ReturnType<typeof d> }>();
  for (const c of topExpRows) {
    expByCat.set(c.id, { categoryId: c.id, name: c.name, amount: d(0) });
  }
  const byDay = new Map<string, { date: string; inflow: ReturnType<typeof d>; outflow: ReturnType<typeof d> }>();
  const byBranch = new Map<string, { branchId: string; name: string; inflow: ReturnType<typeof d>; outflow: ReturnType<typeof d> }>();
  for (const b of branches) {
    byBranch.set(b.id, { branchId: b.id, name: b.name, inflow: d(0), outflow: d(0) });
  }

  for (const tx of finTxs) {
    if (tx.referenceType === 'REVERSAL' || tx.type === 'TRANSFER_IN' || tx.type === 'TRANSFER_OUT') {
      continue;
    }
    const amt = d(tx.baseAmount.toString());
    const dayKey = tx.occurredAt.toISOString().slice(0, 10);
    if (!byDay.has(dayKey)) byDay.set(dayKey, { date: dayKey, inflow: d(0), outflow: d(0) });
    const dayRec = byDay.get(dayKey)!;
    const brRec = tx.branchId ? byBranch.get(tx.branchId) : null;

    if (tx.type === 'INCOME') {
      totalInflow = totalInflow.plus(amt);
      dayRec.inflow = dayRec.inflow.plus(amt);
      if (brRec) brRec.inflow = brRec.inflow.plus(amt);
    } else if (tx.type === 'EXPENSE' || tx.type === 'REFUND') {
      totalOutflow = totalOutflow.plus(amt);
      dayRec.outflow = dayRec.outflow.plus(amt);
      if (brRec) brRec.outflow = brRec.outflow.plus(amt);
      if (tx.type === 'EXPENSE' && tx.categoryId && expByCat.has(tx.categoryId)) {
        const rec = expByCat.get(tx.categoryId)!;
        rec.amount = rec.amount.plus(amt);
      }
    }
  }

  let totalReceivable = d(0);
  for (const inv of salesInvs) {
    const out = d(inv.totalAmount.toString()).minus(inv.paidAmount.toString());
    if (out.greaterThan(0)) totalReceivable = totalReceivable.plus(out);
  }
  let totalPayable = d(0);
  for (const inv of supplierInvs) {
    const out = d(inv.totalAmount.toString()).minus(inv.paidAmount.toString());
    if (out.greaterThan(0)) totalPayable = totalPayable.plus(out);
  }

  const pnl = await getProfitAndLossReport(auth, filter);

  return {
    summary: {
      totalTreasury: totalTreasury.toFixed(2),
      totalCash: totalCash.toFixed(2),
      totalBank: totalBank.toFixed(2),
      totalOther: totalOther.toFixed(2),
      totalReceivable: totalReceivable.toFixed(2),
      totalPayable: totalPayable.toFixed(2),
      totalRevenue: pnl.totalRevenue,
      totalExpense: pnl.totalExpenses,
      netProfit: pnl.netProfit,
      operatingCashFlow: totalInflow.minus(totalOutflow).toFixed(2),
      totalInflow: totalInflow.toFixed(2),
      totalOutflow: totalOutflow.toFixed(2),
      postedJournalsCount: jeCount,
    },
    cashDynamics: [...byDay.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-30)
      .map((r) => ({ date: r.date, inflow: r.inflow.toFixed(2), outflow: r.outflow.toFixed(2) })),
    topExpenseCategories: [...expByCat.values()]
      .filter((c) => c.amount.greaterThan(0))
      .sort((a, b) => Number(b.amount.minus(a.amount)))
      .slice(0, 6)
      .map((c) => ({ categoryId: c.categoryId, name: c.name, amount: c.amount.toFixed(2) })),
    branchPerformance: [...byBranch.values()].map((b) => ({
      branchId: b.branchId,
      name: b.name,
      inflow: b.inflow.toFixed(2),
      outflow: b.outflow.toFixed(2),
      net: b.inflow.minus(b.outflow).toFixed(2),
    })),
    accounts,
  };
}

// Report 4: Trial Balance (Verifies Total Debit === Total Credit)
export async function getTrialBalanceReport(auth: AuthContext, filter: ReportFilter) {
  const orgId = auth.organizationId;
  await prisma.$transaction((tx) => ensureDefaultChartOfAccounts(tx, orgId));

  const accounts = await prisma.accountingAccount.findMany({
    where: { organizationId: orgId },
    orderBy: { code: 'asc' },
  });

  const dateWhere = buildEntryDateFilter(filter);
  const branchWhere = effectiveBranchFilter(auth, filter.branchId);

  const lines = await prisma.journalLine.findMany({
    where: {
      organizationId: orgId,
      journalEntry: {
        status: 'POSTED',
        AND: [dateWhere, branchWhere],
      },
      ...(filter.currency ? { currency: filter.currency } : {}),
    },
    select: { accountId: true, baseDebit: true, baseCredit: true },
  });

  const sums = new Map<string, { debit: ReturnType<typeof d>; credit: ReturnType<typeof d> }>();
  for (const l of lines) {
    if (!sums.has(l.accountId)) sums.set(l.accountId, { debit: d(0), credit: d(0) });
    const s = sums.get(l.accountId)!;
    s.debit = s.debit.plus(l.baseDebit.toString());
    s.credit = s.credit.plus(l.baseCredit.toString());
  }

  let grandDebit = d(0);
  let grandCredit = d(0);
  const rows = accounts.map((acc) => {
    const s = sums.get(acc.id) ?? { debit: d(0), credit: d(0) };
    grandDebit = grandDebit.plus(s.debit);
    grandCredit = grandCredit.plus(s.credit);
    const net =
      acc.type === 'ASSET' || acc.type === 'EXPENSE'
        ? s.debit.minus(s.credit)
        : s.credit.minus(s.debit);
    return {
      accountId: acc.id,
      code: acc.code,
      name: acc.name,
      nameUz: acc.nameUz,
      nameRu: acc.nameRu,
      type: acc.type,
      debit: s.debit.toFixed(4),
      credit: s.credit.toFixed(4),
      balance: net.toFixed(4),
    };
  });

  return {
    rows,
    totalDebit: grandDebit.toFixed(4),
    totalCredit: grandCredit.toFixed(4),
    isBalanced: grandDebit.equals(grandCredit),
  };
}

// Report 1: Profit & Loss (from General Ledger REVENUE & EXPENSE accounts)
export async function getProfitAndLossReport(auth: AuthContext, filter: ReportFilter) {
  const tb = await getTrialBalanceReport(auth, filter);
  const revenueRows = tb.rows.filter((r) => r.type === 'REVENUE');
  const expenseRows = tb.rows.filter((r) => r.type === 'EXPENSE');

  let totalRevenue = d(0);
  for (const r of revenueRows) totalRevenue = totalRevenue.plus(r.balance);
  let cogs = d(0);
  let operatingExpenses = d(0);
  for (const r of expenseRows) {
    if (r.code === '5010') cogs = cogs.plus(r.balance);
    else operatingExpenses = operatingExpenses.plus(r.balance);
  }
  const grossProfit = totalRevenue.minus(cogs);
  const totalExpenses = cogs.plus(operatingExpenses);
  const netProfit = totalRevenue.minus(totalExpenses);

  return {
    revenueRows,
    expenseRows,
    totalRevenue: totalRevenue.toFixed(2),
    cogs: cogs.toFixed(2),
    grossProfit: grossProfit.toFixed(2),
    operatingExpenses: operatingExpenses.toFixed(2),
    totalExpenses: totalExpenses.toFixed(2),
    netProfit: netProfit.toFixed(2),
  };
}

// Report 2: Balance Sheet (Assets = Liabilities + Equity + Net Income)
export async function getBalanceSheetReport(auth: AuthContext, filter: ReportFilter) {
  const tb = await getTrialBalanceReport(auth, filter);
  const pnl = await getProfitAndLossReport(auth, filter);

  const assets = tb.rows.filter((r) => r.type === 'ASSET');
  const liabilities = tb.rows.filter((r) => r.type === 'LIABILITY');
  const equity = tb.rows.filter((r) => r.type === 'EQUITY');

  let totalAssets = d(0);
  for (const r of assets) totalAssets = totalAssets.plus(r.balance);
  let totalLiabilities = d(0);
  for (const r of liabilities) totalLiabilities = totalLiabilities.plus(r.balance);
  let baseEquity = d(0);
  for (const r of equity) baseEquity = baseEquity.plus(r.balance);

  const netIncome = d(pnl.netProfit);
  const totalEquity = baseEquity.plus(netIncome);
  const liabilitiesPlusEquity = totalLiabilities.plus(totalEquity);

  return {
    assets,
    liabilities,
    equity,
    netIncome: netIncome.toFixed(2),
    totalAssets: totalAssets.toFixed(2),
    totalLiabilities: totalLiabilities.toFixed(2),
    totalEquity: totalEquity.toFixed(2),
    liabilitiesPlusEquity: liabilitiesPlusEquity.toFixed(2),
    isBalanced: totalAssets.minus(liabilitiesPlusEquity).abs().lessThanOrEqualTo('0.02'),
  };
}

// Report 3: Cash Flow Statement & Report 7: Cash Flow by Category
export async function getCashFlowReports(auth: AuthContext, filter: ReportFilter) {
  const orgId = auth.organizationId;
  const branchWhere = effectiveBranchFilter(auth, filter.branchId);
  const dateWhere = buildTxDateFilter(filter);

  const txs = await prisma.financialTransaction.findMany({
    where: {
      organizationId: orgId,
      status: 'POSTED',
      AND: [branchWhere, dateWhere],
      ...(filter.accountId ? { accountId: filter.accountId } : {}),
      ...(filter.currency ? { currency: filter.currency } : {}),
    },
    include: {
      account: { select: { id: true, name: true, type: true } },
      category: { select: { id: true, name: true, type: true } },
    },
    orderBy: { occurredAt: 'desc' },
  });

  let operatingInflow = d(0);
  let operatingOutflow = d(0);
  let internalTransfersOut = d(0);
  let internalTransfersIn = d(0);
  const byCategory = new Map<string, { category: string; type: string; total: ReturnType<typeof d> }>();

  for (const tx of txs) {
    if (tx.referenceType === 'REVERSAL') continue;
    const amt = d(tx.baseAmount.toString());
    if (tx.type === 'INCOME') operatingInflow = operatingInflow.plus(amt);
    else if (tx.type === 'EXPENSE' || tx.type === 'REFUND') operatingOutflow = operatingOutflow.plus(amt);
    else if (tx.type === 'TRANSFER_OUT') internalTransfersOut = internalTransfersOut.plus(amt);
    else if (tx.type === 'TRANSFER_IN') internalTransfersIn = internalTransfersIn.plus(amt);

    const catKey = tx.category?.name ?? tx.referenceType ?? tx.type;
    if (!byCategory.has(catKey)) byCategory.set(catKey, { category: catKey, type: tx.type, total: d(0) });
    byCategory.get(catKey)!.total = byCategory.get(catKey)!.total.plus(amt);
  }

  return {
    operatingInflow: operatingInflow.toFixed(2),
    operatingOutflow: operatingOutflow.toFixed(2),
    netOperatingCashFlow: operatingInflow.minus(operatingOutflow).toFixed(2),
    internalTransfersIn: internalTransfersIn.toFixed(2),
    internalTransfersOut: internalTransfersOut.toFixed(2),
    byCategory: [...byCategory.values()].map((c) => ({
      category: c.category,
      type: c.type,
      total: c.total.toFixed(2),
    })),
  };
}

// Report 5: General Ledger & Report 6: Account Ledger
export async function getLedgerReports(
  auth: AuthContext,
  filter: ReportFilter & { accountingAccountId?: string }
) {
  const orgId = auth.organizationId;
  const dateWhere = buildEntryDateFilter(filter);
  const branchWhere = effectiveBranchFilter(auth, filter.branchId);

  const lines = await prisma.journalLine.findMany({
    where: {
      organizationId: orgId,
      ...(filter.accountingAccountId ? { accountId: filter.accountingAccountId } : {}),
      journalEntry: {
        status: 'POSTED',
        AND: [dateWhere, branchWhere],
      },
    },
    include: {
      account: { select: { id: true, code: true, name: true, nameUz: true, nameRu: true, type: true } },
      journalEntry: { select: { id: true, entryNumber: true, entryDate: true, description: true, referenceType: true, referenceId: true } },
    },
    orderBy: [{ journalEntry: { entryDate: 'asc' } }, { lineOrder: 'asc' }],
    take: 500,
  });

  let running = d(0);
  return lines.map((l) => {
    const dr = d(l.baseDebit.toString());
    const cr = d(l.baseCredit.toString());
    const netChange =
      l.account.type === 'ASSET' || l.account.type === 'EXPENSE' ? dr.minus(cr) : cr.minus(dr);
    running = running.plus(netChange);
    return {
      lineId: l.id,
      entryId: l.journalEntry.id,
      entryNumber: l.journalEntry.entryNumber,
      entryDate: l.journalEntry.entryDate,
      referenceType: l.journalEntry.referenceType,
      accountCode: l.account.code,
      accountName: l.account.name,
      description: l.description || l.journalEntry.description,
      debit: dr.toFixed(2),
      credit: cr.toFixed(2),
      runningBalance: running.toFixed(2),
    };
  });
}

// Reports 8 & 10: Receivables Aging & Customer Debt Summary
export async function getReceivablesAgingReport(auth: AuthContext) {
  const orgId = auth.organizationId;
  const now = new Date();
  const invoices = await prisma.salesInvoice.findMany({
    where: { organizationId: orgId, status: { not: 'VOIDED' } },
    include: { customer: { select: { id: true, name: true, phone: true, creditLimit: true } } },
    orderBy: { dueDate: 'asc' },
  });

  const buckets: Record<AgingBucket, ReturnType<typeof d>> = {
    CURRENT: d(0),
    DAYS_0_30: d(0),
    DAYS_31_60: d(0),
    DAYS_61_90: d(0),
    DAYS_90_PLUS: d(0),
  };

  const byCustomer = new Map<
    string,
    { customerId: string; name: string; phone?: string | null; totalDebt: ReturnType<typeof d>; overdue: ReturnType<typeof d>; invoiceCount: number }
  >();
  const rows: Array<{
    invoiceId: string;
    invoiceNumber: string;
    customerId: string | null;
    customerName: string;
    totalAmount: string;
    paidAmount: string;
    outstanding: string;
    dueDate: Date | null;
    bucket: AgingBucket;
    isOverdue: boolean;
  }> = [];

  for (const inv of invoices) {
    const out = d(inv.totalAmount.toString()).minus(inv.paidAmount.toString());
    if (out.lessThanOrEqualTo(0)) continue;

    const bucket = computeAgingBucket(inv.dueDate, now);
    buckets[bucket] = buckets[bucket].plus(out);
    const isOverdue = bucket !== 'CURRENT';

    rows.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      customerId: inv.customerId,
      customerName: inv.customer?.name ?? 'Walk-in',
      totalAmount: inv.totalAmount.toString(),
      paidAmount: inv.paidAmount.toString(),
      outstanding: out.toFixed(2),
      dueDate: inv.dueDate,
      bucket,
      isOverdue,
    });

    if (inv.customerId && inv.customer) {
      if (!byCustomer.has(inv.customerId)) {
        byCustomer.set(inv.customerId, {
          customerId: inv.customerId,
          name: inv.customer.name,
          phone: inv.customer.phone,
          totalDebt: d(0),
          overdue: d(0),
          invoiceCount: 0,
        });
      }
      const cRec = byCustomer.get(inv.customerId)!;
      cRec.totalDebt = cRec.totalDebt.plus(out);
      if (isOverdue) cRec.overdue = cRec.overdue.plus(out);
      cRec.invoiceCount += 1;
    }
  }

  return {
    aging: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.toFixed(2)])),
    totalOutstanding: Object.values(buckets).reduce((s, v) => s.plus(v), d(0)).toFixed(2),
    invoices: rows,
    customerDebts: [...byCustomer.values()].map((c) => ({
      customerId: c.customerId,
      name: c.name,
      phone: c.phone,
      totalDebt: c.totalDebt.toFixed(2),
      overdueDebt: c.overdue.toFixed(2),
      invoiceCount: c.invoiceCount,
    })),
  };
}

// Reports 9 & 11: Payables Aging & Supplier Debt Summary
export async function getPayablesAgingReport(auth: AuthContext) {
  const orgId = auth.organizationId;
  const now = new Date();
  const invoices = await prisma.supplierInvoice.findMany({
    where: { organizationId: orgId, status: { not: 'CANCELLED' } },
    include: { supplier: { select: { id: true, name: true, phone: true } } },
    orderBy: { dueDate: 'asc' },
  });

  const buckets: Record<AgingBucket, ReturnType<typeof d>> = {
    CURRENT: d(0),
    DAYS_0_30: d(0),
    DAYS_31_60: d(0),
    DAYS_61_90: d(0),
    DAYS_90_PLUS: d(0),
  };

  const bySupplier = new Map<
    string,
    { supplierId: string; name: string; phone?: string | null; totalDebt: ReturnType<typeof d>; overdue: ReturnType<typeof d>; invoiceCount: number }
  >();
  const rows: Array<{
    invoiceId: string;
    invoiceNumber: string;
    supplierId: string;
    supplierName: string;
    totalAmount: string;
    paidAmount: string;
    outstanding: string;
    dueDate: Date | null;
    bucket: AgingBucket;
    isOverdue: boolean;
  }> = [];

  for (const inv of invoices) {
    const out = d(inv.totalAmount.toString()).minus(inv.paidAmount.toString());
    if (out.lessThanOrEqualTo(0)) continue;

    const bucket = computeAgingBucket(inv.dueDate, now);
    buckets[bucket] = buckets[bucket].plus(out);
    const isOverdue = bucket !== 'CURRENT';

    rows.push({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      supplierId: inv.supplierId,
      supplierName: inv.supplier.name,
      totalAmount: inv.totalAmount.toString(),
      paidAmount: inv.paidAmount.toString(),
      outstanding: out.toFixed(2),
      dueDate: inv.dueDate,
      bucket,
      isOverdue,
    });

    if (!bySupplier.has(inv.supplierId)) {
      bySupplier.set(inv.supplierId, {
        supplierId: inv.supplierId,
        name: inv.supplier.name,
        phone: inv.supplier.phone,
        totalDebt: d(0),
        overdue: d(0),
        invoiceCount: 0,
      });
    }
    const sRec = bySupplier.get(inv.supplierId)!;
    sRec.totalDebt = sRec.totalDebt.plus(out);
    if (isOverdue) sRec.overdue = sRec.overdue.plus(out);
    sRec.invoiceCount += 1;
  }

  return {
    aging: Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, v.toFixed(2)])),
    totalOutstanding: Object.values(buckets).reduce((s, v) => s.plus(v), d(0)).toFixed(2),
    invoices: rows,
    supplierDebts: [...bySupplier.values()].map((s) => ({
      supplierId: s.supplierId,
      name: s.name,
      phone: s.phone,
      totalDebt: s.totalDebt.toFixed(2),
      overdueDebt: s.overdue.toFixed(2),
      invoiceCount: s.invoiceCount,
    })),
  };
}

// Report 12: Branch Profitability, Reports 13 & 14: Daily / Monthly, Report 15: Tax Summary
export async function getExtendedReports(auth: AuthContext, filter: ReportFilter) {
  const orgId = auth.organizationId;
  const dateWhere = buildEntryDateFilter(filter);
  const branches = await prisma.branch.findMany({
    where: { organizationId: orgId, ...(auth.branchId && !isOrgWideFinanceAdmin(auth) ? { id: auth.branchId } : {}) },
    select: { id: true, name: true, code: true },
  });

  const postedLines = await prisma.journalLine.findMany({
    where: {
      organizationId: orgId,
      journalEntry: { status: 'POSTED', AND: [dateWhere] },
    },
    include: {
      account: { select: { code: true, type: true } },
      journalEntry: { select: { entryDate: true, branchId: true } },
    },
  });

  const branchMap = new Map<string, { branchId: string; name: string; revenue: ReturnType<typeof d>; cogs: ReturnType<typeof d>; expense: ReturnType<typeof d> }>();
  for (const b of branches) {
    branchMap.set(b.id, { branchId: b.id, name: b.name, revenue: d(0), cogs: d(0), expense: d(0) });
  }

  const dailyMap = new Map<string, { period: string; revenue: ReturnType<typeof d>; expense: ReturnType<typeof d> }>();
  const monthlyMap = new Map<string, { period: string; revenue: ReturnType<typeof d>; expense: ReturnType<typeof d> }>();
  let outputVat = d(0);
  let inputVat = d(0);

  for (const l of postedLines) {
    const dr = d(l.baseDebit.toString());
    const cr = d(l.baseCredit.toString());
    const dayKey = l.journalEntry.entryDate.toISOString().slice(0, 10);
    const monthKey = dayKey.slice(0, 7);

    if (!dailyMap.has(dayKey)) dailyMap.set(dayKey, { period: dayKey, revenue: d(0), expense: d(0) });
    if (!monthlyMap.has(monthKey)) monthlyMap.set(monthKey, { period: monthKey, revenue: d(0), expense: d(0) });

    const bId = l.branchId ?? l.journalEntry.branchId;
    const br = bId ? branchMap.get(bId) : null;

    if (l.account.type === 'REVENUE') {
      const val = cr.minus(dr);
      dailyMap.get(dayKey)!.revenue = dailyMap.get(dayKey)!.revenue.plus(val);
      monthlyMap.get(monthKey)!.revenue = monthlyMap.get(monthKey)!.revenue.plus(val);
      if (br) br.revenue = br.revenue.plus(val);
    } else if (l.account.type === 'EXPENSE') {
      const val = dr.minus(cr);
      dailyMap.get(dayKey)!.expense = dailyMap.get(dayKey)!.expense.plus(val);
      monthlyMap.get(monthKey)!.expense = monthlyMap.get(monthKey)!.expense.plus(val);
      if (br) {
        if (l.account.code === '5010') br.cogs = br.cogs.plus(val);
        else br.expense = br.expense.plus(val);
      }
    } else if (l.account.code === '2210') {
      outputVat = outputVat.plus(cr.minus(dr));
    } else if (l.account.code === '1410') {
      inputVat = inputVat.plus(dr.minus(cr));
    }
  }

  const [taxConfig, taxRates, taxHistory] = await Promise.all([
    prisma.financeTaxConfig.findUnique({ where: { organizationId: orgId } }),
    prisma.taxRate.findMany({ where: { organizationId: orgId } }),
    prisma.taxRateHistory.findMany({ where: { organizationId: orgId }, orderBy: { effectiveFrom: 'desc' }, take: 50 }),
  ]);

  return {
    branchProfitability: [...branchMap.values()].map((b) => {
      const net = b.revenue.minus(b.cogs).minus(b.expense);
      return {
        branchId: b.branchId,
        name: b.name,
        revenue: b.revenue.toFixed(2),
        cogs: b.cogs.toFixed(2),
        expenses: b.expense.toFixed(2),
        netProfit: net.toFixed(2),
      };
    }),
    dailyReport: [...dailyMap.values()]
      .sort((a, b) => b.period.localeCompare(a.period))
      .map((r) => ({ period: r.period, revenue: r.revenue.toFixed(2), expense: r.expense.toFixed(2), net: r.revenue.minus(r.expense).toFixed(2) })),
    monthlyReport: [...monthlyMap.values()]
      .sort((a, b) => b.period.localeCompare(a.period))
      .map((r) => ({ period: r.period, revenue: r.revenue.toFixed(2), expense: r.expense.toFixed(2), net: r.revenue.minus(r.expense).toFixed(2) })),
    taxSummary: {
      outputVat: outputVat.toFixed(2),
      inputVat: inputVat.toFixed(2),
      netVatPayable: outputVat.minus(inputVat).toFixed(2),
      config: taxConfig ?? {
        vatEnabled: true,
        defaultVatPercent: '12.0000',
        didoxProviderStatus: 'NOT_CONFIGURED',
        eimzoStatus: 'NOT_CONFIGURED',
        fxProviderStatus: 'NOT_CONFIGURED',
        paymentGatewayStatus: 'NOT_CONFIGURED',
        bankApiStatus: 'NOT_CONFIGURED',
      },
      taxRates,
      taxHistory,
    },
  };
}
