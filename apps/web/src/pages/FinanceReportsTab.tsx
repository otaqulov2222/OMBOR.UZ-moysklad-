import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { formatCurrency, localizeStatus, localizeSystemName } from '@ombor/shared';
import { apiRequest, getAccessToken } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card } from '../components/ui';

type ReportKey =
  | 'pnl'
  | 'balance_sheet'
  | 'cash_flow'
  | 'trial_balance'
  | 'general_ledger'
  | 'account_ledger'
  | 'cash_flow_category'
  | 'receivables'
  | 'payables'
  | 'customer_debt'
  | 'supplier_debt'
  | 'branch_profitability'
  | 'daily'
  | 'monthly'
  | 'tax';

export function FinanceReportsTab() {
  const { profile, t, locale } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const [report, setReport] = useState<ReportKey>('pnl');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [coaId, setCoaId] = useState('');

  const qs = new URLSearchParams();
  if (from) qs.set('from', from);
  if (to) qs.set('to', `${to}T23:59:59.999Z`);
  if (coaId && report === 'account_ledger') qs.set('accountingAccountId', coaId);
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';

  const { data: coaList = [] } = useQuery({
    queryKey: ['finance-coa'],
    queryFn: () =>
      apiRequest<Array<{ id: string; code: string; name: string; nameUz?: string; nameRu?: string; type: string }>>(
        '/finance/coa'
      ),
  });

  const { data: pnl } = useQuery({
    queryKey: ['fin-rpt-pnl', queryStr],
    enabled: report === 'pnl',
    queryFn: () =>
      apiRequest<{
        totalRevenue: string;
        cogs: string;
        grossProfit: string;
        operatingExpenses: string;
        netProfit: string;
        revenueRows: Array<{ code: string; name: string; nameUz?: string; nameRu?: string; balance: string }>;
        expenseRows: Array<{ code: string; name: string; nameUz?: string; nameRu?: string; balance: string }>;
      }>(`/finance/reports/pnl${queryStr}`),
  });

  const { data: bs } = useQuery({
    queryKey: ['fin-rpt-bs', queryStr],
    enabled: report === 'balance_sheet',
    queryFn: () =>
      apiRequest<{
        totalAssets: string;
        totalLiabilities: string;
        totalEquity: string;
        liabilitiesPlusEquity: string;
        netIncome: string;
        isBalanced: boolean;
        assets: Array<{ code: string; name: string; nameUz?: string; nameRu?: string; balance: string }>;
        liabilities: Array<{ code: string; name: string; nameUz?: string; nameRu?: string; balance: string }>;
        equity: Array<{ code: string; name: string; nameUz?: string; nameRu?: string; balance: string }>;
      }>(`/finance/reports/balance-sheet${queryStr}`),
  });

  const { data: cf } = useQuery({
    queryKey: ['fin-rpt-cf', queryStr],
    enabled: report === 'cash_flow' || report === 'cash_flow_category',
    queryFn: () =>
      apiRequest<{
        operatingInflow: string;
        operatingOutflow: string;
        netOperatingCashFlow: string;
        byCategory: Array<{ category: string; type: string; total: string }>;
      }>(`/finance/reports/cash-flow${queryStr}`),
  });

  const { data: tb } = useQuery({
    queryKey: ['fin-rpt-tb', queryStr],
    enabled: report === 'trial_balance',
    queryFn: () =>
      apiRequest<{
        rows: Array<{
          accountId: string;
          code: string;
          name: string;
          nameUz?: string;
          nameRu?: string;
          type: string;
          debit: string;
          credit: string;
          balance: string;
        }>;
        totalDebit: string;
        totalCredit: string;
        isBalanced: boolean;
      }>(`/finance/reports/trial-balance${queryStr}`),
  });

  const { data: ledger = [] } = useQuery({
    queryKey: ['fin-rpt-gl', report, queryStr],
    enabled: report === 'general_ledger' || report === 'account_ledger',
    queryFn: () =>
      apiRequest<
        Array<{
          lineId: string;
          entryNumber: string;
          entryDate: string;
          accountCode: string;
          accountName: string;
          description: string;
          debit: string;
          credit: string;
          runningBalance: string;
        }>
      >(`/finance/reports/ledger${queryStr}`),
  });

  const { data: ar } = useQuery({
    queryKey: ['fin-rpt-ar'],
    enabled: report === 'receivables' || report === 'customer_debt',
    queryFn: () =>
      apiRequest<{
        aging: Record<string, string>;
        totalOutstanding: string;
        invoices: Array<{
          invoiceId: string;
          invoiceNumber: string;
          customerName: string;
          totalAmount: string;
          paidAmount: string;
          outstanding: string;
          dueDate: string | null;
          bucket: string;
        }>;
        customerDebts: Array<{
          customerId: string;
          name: string;
          totalDebt: string;
          overdueDebt: string;
          invoiceCount: number;
        }>;
      }>('/finance/receivables'),
  });

  const { data: ap } = useQuery({
    queryKey: ['fin-rpt-ap'],
    enabled: report === 'payables' || report === 'supplier_debt',
    queryFn: () =>
      apiRequest<{
        aging: Record<string, string>;
        totalOutstanding: string;
        invoices: Array<{
          invoiceId: string;
          invoiceNumber: string;
          supplierName: string;
          totalAmount: string;
          paidAmount: string;
          outstanding: string;
          dueDate: string | null;
          bucket: string;
        }>;
        supplierDebts: Array<{
          supplierId: string;
          name: string;
          totalDebt: string;
          overdueDebt: string;
          invoiceCount: number;
        }>;
      }>('/finance/payables'),
  });

  const { data: ext } = useQuery({
    queryKey: ['fin-rpt-ext', queryStr],
    enabled:
      report === 'branch_profitability' ||
      report === 'daily' ||
      report === 'monthly' ||
      report === 'tax',
    queryFn: () =>
      apiRequest<{
        branchProfitability: Array<{
          branchId: string;
          name: string;
          revenue: string;
          cogs: string;
          expenses: string;
          netProfit: string;
        }>;
        dailyReport: Array<{ period: string; revenue: string; expense: string; net: string }>;
        monthlyReport: Array<{ period: string; revenue: string; expense: string; net: string }>;
        taxSummary: {
          outputVat: string;
          inputVat: string;
          netVatPayable: string;
          config: {
            vatEnabled: boolean;
            defaultVatPercent: string;
            taxRegime?: string | null;
            tin?: string | null;
          };
        };
      }>(`/finance/reports/extended${queryStr}`),
  });

  const locAccName = (row: { name: string; nameUz?: string; nameRu?: string }) =>
    locale === 'ru' ? row.nameRu || row.name : row.nameUz || row.name;

  const handleExport = async (kind: 'trial_balance' | 'general_ledger' | 'receivables' | 'payables') => {
    const token = getAccessToken();
    const res = await fetch(`/api/v1/finance/reports/export?report=${kind}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ombor-${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const reportOptions: Array<{ key: ReportKey; label: string }> = [
    { key: 'pnl', label: t.finance.reportPnl },
    { key: 'balance_sheet', label: t.finance.reportBalanceSheet },
    { key: 'cash_flow', label: t.finance.reportCashFlow },
    { key: 'trial_balance', label: t.finance.reportTrialBalance },
    { key: 'general_ledger', label: t.finance.reportGeneralLedger },
    { key: 'account_ledger', label: t.finance.reportAccountLedger },
    { key: 'cash_flow_category', label: t.finance.reportCashFlowCategory },
    { key: 'receivables', label: t.finance.reportReceivables },
    { key: 'payables', label: t.finance.reportPayables },
    { key: 'customer_debt', label: t.finance.reportCustomerDebt },
    { key: 'supplier_debt', label: t.finance.reportSupplierDebt },
    { key: 'branch_profitability', label: t.finance.reportBranchProfit },
    { key: 'daily', label: t.finance.reportDaily },
    { key: 'monthly', label: t.finance.reportMonthly },
    { key: 'tax', label: t.finance.reportTax },
  ];

  const exportType: 'trial_balance' | 'general_ledger' | 'receivables' | 'payables' =
    report === 'general_ledger' || report === 'account_ledger'
      ? 'general_ledger'
      : report === 'receivables' || report === 'customer_debt'
        ? 'receivables'
        : report === 'payables' || report === 'supplier_debt'
          ? 'payables'
          : 'trial_balance';

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-col md:flex-row md:items-end gap-3 flex-wrap">
          <div className="min-w-[240px] flex-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              {t.finance.selectReport}
            </label>
            <select
              value={report}
              onChange={(e) => setReport(e.target.value as ReportKey)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {reportOptions.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          {report === 'account_ledger' && (
            <div className="min-w-[200px]">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                {t.finance.coaName}
              </label>
              <select
                value={coaId}
                onChange={(e) => setCoaId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">{t.common.all}</option>
                {coaList.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} — {locAccName(a)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              {t.finance.startDate}
            </label>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              {t.finance.endDate}
            </label>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>

          <Button size="sm" variant="secondary" onClick={() => handleExport(exportType)}>
            <Download className="w-4 h-4" /> {t.finance.exportCsv}
          </Button>
        </div>
      </Card>

      {report === 'pnl' && pnl && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4">
              <div className="text-xs text-slate-500">{t.finance.totalInflow}</div>
              <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(pnl.totalRevenue, currency, numLocale)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-500">{t.finance.cogs}</div>
              <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(pnl.cogs, currency, numLocale)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-500">{t.finance.grossProfit}</div>
              <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(pnl.grossProfit, currency, numLocale)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-500">{t.finance.netProfit}</div>
              <div className="text-lg font-semibold mt-1 tabular-nums text-emerald-600 dark:text-emerald-400">
                {formatCurrency(pnl.netProfit, currency, numLocale)}
              </div>
            </Card>
          </div>
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.finance.coaCode}</th>
                  <th className="py-2 px-3">{t.finance.coaName}</th>
                  <th className="py-2 px-3 text-right">{t.pos.amount}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {[...pnl.revenueRows, ...pnl.expenseRows].map((r) => (
                  <tr key={r.code}>
                    <td className="py-2 px-3 font-mono">{r.code}</td>
                    <td className="py-2 px-3">{locAccName(r)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.balance, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {report === 'balance_sheet' && bs && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Card className="p-4">
              <div className="text-xs text-slate-500">{t.finance.totalAssets}</div>
              <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(bs.totalAssets, currency, numLocale)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-500">{t.finance.totalLiabilities}</div>
              <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(bs.totalLiabilities, currency, numLocale)}</div>
            </Card>
            <Card className="p-4">
              <div className="text-xs text-slate-500">{t.finance.totalEquity}</div>
              <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(bs.totalEquity, currency, numLocale)}</div>
              <div className="mt-1">
                <Badge color={bs.isBalanced ? 'emerald' : 'rose'}>
                  {bs.isBalanced ? t.finance.balancedOk : t.finance.unbalancedWarn}
                </Badge>
              </div>
            </Card>
          </div>
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {[...bs.assets, ...bs.liabilities, ...bs.equity].map((r) => (
                  <tr key={r.code}>
                    <td className="py-2 px-3 font-mono">{r.code}</td>
                    <td className="py-2 px-3">{locAccName(r)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.balance, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {(report === 'cash_flow' || report === 'cash_flow_category') && cf && (
        <Card className="p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <div className="text-xs text-slate-500">{t.finance.totalInflow}</div>
              <div className="text-base font-semibold tabular-nums">{formatCurrency(cf.operatingInflow, currency, numLocale)}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">{t.finance.totalOutflow}</div>
              <div className="text-base font-semibold tabular-nums">{formatCurrency(cf.operatingOutflow, currency, numLocale)}</div>
            </div>
            <div>
              <div className="text-xs text-slate-500">{t.finance.netCashFlow}</div>
              <div className="text-base font-semibold tabular-nums">{formatCurrency(cf.netOperatingCashFlow ?? '0', currency, numLocale)}</div>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.finance.categoryName}</th>
                  <th className="py-2 px-3">{t.finance.type}</th>
                  <th className="py-2 px-3 text-right">{t.pos.amount}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {cf.byCategory.map((c, idx) => (
                  <tr key={`${c.category}-${idx}`}>
                    <td className="py-2 px-3">{c.category}</td>
                    <td className="py-2 px-3"><Badge color={c.type === 'INCOME' ? 'emerald' : 'rose'}>{localizeStatus(c.type, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(c.total, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {report === 'trial_balance' && tb && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <Badge color={tb.isBalanced ? 'emerald' : 'rose'}>
              {tb.isBalanced ? t.finance.balancedOk : t.finance.unbalancedWarn}
            </Badge>
            <div className="text-xs tabular-nums font-medium">
              {t.finance.totalDebit}: {formatCurrency(tb.totalDebit, currency, numLocale)} | {t.finance.totalCredit}:{' '}
              {formatCurrency(tb.totalCredit, currency, numLocale)}
            </div>
          </div>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.finance.coaCode}</th>
                <th className="py-2 px-3">{t.finance.coaName}</th>
                <th className="py-2 px-3">{t.finance.type}</th>
                <th className="py-2 px-3 text-right">{t.finance.debitLabel}</th>
                <th className="py-2 px-3 text-right">{t.finance.creditLabel}</th>
                <th className="py-2 px-3 text-right">{t.pos.amount}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {tb.rows.map((r) => (
                <tr key={r.accountId}>
                  <td className="py-2 px-3 font-mono">{r.code}</td>
                  <td className="py-2 px-3">{locAccName(r)}</td>
                  <td className="py-2 px-3">{localizeStatus(r.type, locale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.debit, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.credit, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums font-medium">{formatCurrency(r.balance, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {(report === 'general_ledger' || report === 'account_ledger') && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.common.date}</th>
                <th className="py-2 px-3">{t.finance.coaCode}</th>
                <th className="py-2 px-3">{t.finance.coaName}</th>
                <th className="py-2 px-3">{t.common.notes}</th>
                <th className="py-2 px-3 text-right">{t.finance.debitLabel}</th>
                <th className="py-2 px-3 text-right">{t.finance.creditLabel}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {ledger.map((l) => (
                <tr key={l.lineId}>
                  <td className="py-2 px-3 whitespace-nowrap">{new Date(l.entryDate).toLocaleDateString(numLocale)}</td>
                  <td className="py-2 px-3 font-mono">{l.accountCode}</td>
                  <td className="py-2 px-3">{l.accountName}</td>
                  <td className="py-2 px-3">{l.description}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(l.debit, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(l.credit, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {(report === 'receivables' || report === 'customer_debt') && ar && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex items-center gap-2 flex-wrap">
            {Object.entries(ar.aging).map(([k, v]) => (
              <Badge key={k} color="indigo">
                {localizeStatus(k, locale)}: {formatCurrency(v, currency, numLocale)}
              </Badge>
            ))}
          </div>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.common.name}</th>
                <th className="py-2 px-3 text-right">{t.finance.outstanding}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {report === 'customer_debt'
                ? ar.customerDebts.map((c) => (
                    <tr key={c.customerId}>
                      <td className="py-2 px-3">{c.name}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(c.totalDebt, currency, numLocale)}</td>
                    </tr>
                  ))
                : ar.invoices.map((i) => (
                    <tr key={i.invoiceId}>
                      <td className="py-2 px-3">
                        {i.invoiceNumber} — {localizeSystemName(i.customerName, locale)} ({localizeStatus(i.bucket, locale)})
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.outstanding, currency, numLocale)}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </Card>
      )}

      {(report === 'payables' || report === 'supplier_debt') && ap && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex items-center gap-2 flex-wrap">
            {Object.entries(ap.aging).map(([k, v]) => (
              <Badge key={k} color="amber">
                {localizeStatus(k, locale)}: {formatCurrency(v, currency, numLocale)}
              </Badge>
            ))}
          </div>
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {report === 'supplier_debt'
                ? ap.supplierDebts.map((s) => (
                    <tr key={s.supplierId}>
                      <td className="py-2 px-3">{s.name}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(s.totalDebt, currency, numLocale)}</td>
                    </tr>
                  ))
                : ap.invoices.map((i) => (
                    <tr key={i.invoiceId}>
                      <td className="py-2 px-3">
                        {i.invoiceNumber} — {i.supplierName} ({localizeStatus(i.bucket, locale)})
                      </td>
                      <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.outstanding, currency, numLocale)}</td>
                    </tr>
                  ))}
            </tbody>
          </table>
        </Card>
      )}

      {report === 'branch_profitability' && ext && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.employees.branch}</th>
                <th className="py-2 px-3 text-right">{t.finance.totalInflow}</th>
                <th className="py-2 px-3 text-right">{t.finance.cogs}</th>
                <th className="py-2 px-3 text-right">{t.finance.operatingExpenses}</th>
                <th className="py-2 px-3 text-right">{t.finance.netProfit}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {ext.branchProfitability.map((b) => (
                <tr key={b.branchId}>
                  <td className="py-2 px-3 font-medium">{localizeSystemName(b.name, locale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(b.revenue, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(b.cogs, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(b.expenses, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold">{formatCurrency(b.netProfit, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {(report === 'daily' || report === 'monthly') && ext && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.common.date}</th>
                <th className="py-2 px-3 text-right">{t.finance.totalInflow}</th>
                <th className="py-2 px-3 text-right">{t.finance.totalOutflow}</th>
                <th className="py-2 px-3 text-right">{t.finance.netProfit}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(report === 'daily' ? ext.dailyReport : ext.monthlyReport).map((r) => (
                <tr key={r.period}>
                  <td className="py-2 px-3 font-mono">{r.period}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.revenue, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.expense, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold">{formatCurrency(r.net, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {report === 'tax' && ext && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="p-4">
            <div className="text-xs text-slate-500">{t.finance.outputVat}</div>
            <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(ext.taxSummary.outputVat, currency, numLocale)}</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-slate-500">{t.finance.inputVat}</div>
            <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(ext.taxSummary.inputVat, currency, numLocale)}</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-slate-500">{t.finance.netVatPayable}</div>
            <div className="text-lg font-semibold mt-1 tabular-nums">{formatCurrency(ext.taxSummary.netVatPayable, currency, numLocale)}</div>
          </Card>
        </div>
      )}
    </div>
  );
}
