import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Check,
  Lock,
  Play,
  Plus,
  RotateCcw,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  formatCurrency,
  localizeStatus,
  localizeSystemName,
  PERMISSIONS,
  validateBalancedJournalLines,
} from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { FinanceNavBar } from '../components/FinanceNavBar';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';
import { FinanceReportsTab } from './FinanceReportsTab';

export type FinanceTabKey =
  | 'dashboard'
  | 'cash'
  | 'bank'
  | 'transactions'
  | 'receivables'
  | 'coa'
  | 'journals'
  | 'reports'
  | 'currencies'
  | 'periods'
  | 'settings';

interface FinAccount {
  id: string;
  name: string;
  type: string;
  balance: string;
  currency: string;
  bankName?: string | null;
  accountNumber?: string | null;
  mfo?: string | null;
  cashBoxStatus: string;
  branchId?: string | null;
  branch?: { id: string; name: string } | null;
}

interface FinTx {
  id: string;
  type: string;
  paymentMethod: string;
  amount: string;
  bankFee: string;
  currency: string;
  status: string;
  referenceType?: string | null;
  description?: string | null;
  occurredAt: string;
  createdAt: string;
  account: { id: string; name: string; type: string };
  category?: { id: string; name: string } | null;
}

interface JournalEntryRow {
  id: string;
  entryNumber: string;
  entryDate: string;
  description: string;
  currency: string;
  status: string;
  totalDebit: string;
  totalCredit: string;
  referenceType?: string | null;
  lines: Array<{
    id: string;
    debit: string;
    credit: string;
    description?: string | null;
    account: { id: string; code: string; name: string; nameUz?: string; nameRu?: string };
  }>;
}

export function FinanceHubPage({ initialTab = 'dashboard' }: { initialTab?: FinanceTabKey }) {
  const { profile, t, tError, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const canPost = hasPermission(PERMISSIONS.FINANCE_POST);
  const canReverse = hasPermission(PERMISSIONS.FINANCE_REVERSE);
  const canManageAcc = hasPermission(PERMISSIONS.FINANCE_ACCOUNTS_MANAGE);
  const canCash = hasPermission(PERMISSIONS.FINANCE_CASH_MANAGE);
  const canBank = hasPermission(PERMISSIONS.FINANCE_BANK_MANAGE);
  const canJournalCreate = hasPermission(PERMISSIONS.FINANCE_JOURNAL_CREATE);
  const canJournalPost = hasPermission(PERMISSIONS.FINANCE_JOURNAL_POST);
  const canJournalReverse = hasPermission(PERMISSIONS.FINANCE_JOURNAL_REVERSE);
  const canPeriodClose = hasPermission(PERMISSIONS.FINANCE_PERIOD_CLOSE);
  const canPeriodReopen = hasPermission(PERMISSIONS.FINANCE_PERIOD_REOPEN);
  const canSettings = hasPermission(PERMISSIONS.FINANCE_SETTINGS_MANAGE);

  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  // Modals & form states
  const [txModal, setTxModal] = useState<'INCOME' | 'EXPENSE' | null>(null);
  const [transferModal, setTransferModal] = useState(false);
  const [accountModal, setAccountModal] = useState(false);
  const [categoryModal, setCategoryModal] = useState(false);
  const [recModal, setRecModal] = useState(false);
  const [coaModal, setCoaModal] = useState(false);
  const [jeModal, setJeModal] = useState(false);
  const [rateModal, setRateModal] = useState(false);
  const [periodModal, setPeriodModal] = useState(false);
  const [reopenTargetId, setReopenTargetId] = useState<string | null>(null);

  // Transaction & Account form fields
  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'CARD' | 'BANK_TRANSFER' | 'ONLINE' | 'OTHER'>('CASH');
  const [amount, setAmount] = useState('');
  const [bankFee, setBankFee] = useState('0');
  const [requireApproval, setRequireApproval] = useState(false);
  const [description, setDescription] = useState('');

  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<'CASH' | 'BANK' | 'PAYMENT_SYSTEM'>('BANK');
  const [bankNameInput, setBankNameInput] = useState('');
  const [bankAccNum, setBankAccNum] = useState('');
  const [mfoCode, setMfoCode] = useState('');

  // Cash count
  const [countAccountId, setCountAccountId] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [countNotes, setCountNotes] = useState('');

  // Bank statement CSV
  const [stmtAccountId, setStmtAccountId] = useState('');
  const [stmtBankName, setStmtBankName] = useState('');
  const [rawCsv, setRawCsv] = useState('');
  const [reconcileTxMap, setReconcileTxMap] = useState<Record<string, string>>({});

  // Category & Recurring
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState<'INCOME' | 'EXPENSE'>('EXPENSE');
  const [recTitle, setRecTitle] = useState('');
  const [recFreq, setRecFreq] = useState<'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY'>('MONTHLY');

  // COA
  const [coaCode, setCoaCode] = useState('');
  const [coaName, setCoaName] = useState('');
  const [coaType, setCoaType] = useState<'ASSET' | 'LIABILITY' | 'EQUITY' | 'REVENUE' | 'EXPENSE'>('EXPENSE');

  // Journal builder
  const [jeDesc, setJeDesc] = useState('');
  const [jeDate, setJeDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [jeLines, setJeLines] = useState<Array<{ accountId: string; debit: string; credit: string }>>([
    { accountId: '', debit: '', credit: '0' },
    { accountId: '', debit: '0', credit: '' },
  ]);

  // Currency rates & converter
  const [fromCurr, setFromCurr] = useState('USD');
  const [toCurr, setToCurr] = useState('UZS');
  const [rateVal, setRateVal] = useState('');
  const [convAmt, setConvAmt] = useState('100');
  const [convRes, setConvRes] = useState<{ convertedAmount: string; rate: string } | null>(null);

  // Accounting period & Tax
  const [periodCode, setPeriodCode] = useState('');
  const [periodName, setPeriodName] = useState('');
  const [periodStart, setPeriodStart] = useState('');
  const [periodEnd, setPeriodEnd] = useState('');
  const [reopenReason, setReopenReason] = useState('');
  const [taxTin, setTaxTin] = useState<string | null>(null);
  const [taxVatPct, setTaxVatPct] = useState<string | null>(null);
  const [taxVatOn, setTaxVatOn] = useState<boolean | null>(null);
  const [taxRegime, setTaxRegime] = useState<'GENERAL' | 'SIMPLIFIED' | null>(null);

  // Core queries
  const { data: accounts = [] } = useQuery({
    queryKey: ['finance-accounts'],
    queryFn: () => apiRequest<FinAccount[]>('/finance/accounts'),
  });

  const { data: dash } = useQuery({
    queryKey: ['finance-dashboard'],
    enabled: initialTab === 'dashboard',
    queryFn: () =>
      apiRequest<{
        summary: {
          totalTreasury: string;
          totalCash: string;
          totalBank: string;
          totalOther: string;
          totalReceivable: string;
          totalPayable: string;
          totalRevenue: string;
          totalExpense: string;
          netProfit: string;
          operatingCashFlow: string;
          totalInflow: string;
          totalOutflow: string;
        };
        cashDynamics: Array<{ date: string; inflow: string; outflow: string }>;
        topExpenseCategories: Array<{ categoryId: string; name: string; amount: string }>;
        branchPerformance: Array<{ branchId: string; name: string; inflow: string; outflow: string; net: string }>;
      }>('/finance/dashboard'),
  });

  const { data: txs = [] } = useQuery({
    queryKey: ['finance-txs'],
    enabled: initialTab === 'transactions' || initialTab === 'bank',
    queryFn: () => apiRequest<FinTx[]>('/finance/transactions'),
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['finance-categories'],
    enabled: initialTab === 'transactions',
    queryFn: () => apiRequest<Array<{ id: string; name: string; type: string; isSystem: boolean }>>('/finance/categories'),
  });

  const { data: recurring = [] } = useQuery({
    queryKey: ['finance-recurring'],
    enabled: initialTab === 'transactions',
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          title: string;
          amount: string;
          currency: string;
          frequency: string;
          nextRunAt: string;
          account: { name: string };
          category?: { name: string } | null;
        }>
      >('/finance/recurring-expenses'),
  });

  const { data: cashCounts = [] } = useQuery({
    queryKey: ['finance-cash-counts'],
    enabled: initialTab === 'cash',
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          expectedBalance: string;
          actualBalance: string;
          discrepancy: string;
          notes?: string | null;
          countedAt: string;
          account: { name: string; currency: string };
        }>
      >('/finance/cash-counts'),
  });

  const { data: bankLines = [] } = useQuery({
    queryKey: ['finance-bank-statements'],
    enabled: initialTab === 'bank',
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          txDate: string;
          description: string;
          reference?: string | null;
          amount: string;
          status: string;
          account: { id: string; name: string; bankName?: string | null; currency?: string };
        }>
      >('/finance/bank/statements'),
  });

  const { data: arData } = useQuery({
    queryKey: ['finance-ar'],
    enabled: initialTab === 'receivables',
    queryFn: () =>
      apiRequest<{
        aging: Record<string, string>;
        totalOutstanding: string;
        invoices: Array<{ invoiceId: string; invoiceNumber: string; customerName: string; outstanding: string; dueDate: string | null; bucket: string }>;
        customerDebts: Array<{ customerId: string; name: string; totalDebt: string; overdueDebt: string }>;
        payments: Array<{ id: string; paymentNumber: string; amount: string; currency: string; status: string; createdAt: string; customer: { name: string } }>;
      }>('/finance/receivables'),
  });

  const { data: apData } = useQuery({
    queryKey: ['finance-ap'],
    enabled: initialTab === 'receivables',
    queryFn: () =>
      apiRequest<{
        aging: Record<string, string>;
        totalOutstanding: string;
        invoices: Array<{ invoiceId: string; invoiceNumber: string; supplierName: string; outstanding: string; dueDate: string | null; bucket: string }>;
        supplierDebts: Array<{ supplierId: string; name: string; totalDebt: string; overdueDebt: string }>;
        payments: Array<{ id: string; paymentNumber: string; amount: string; currency: string; status: string; createdAt: string; supplier: { name: string } }>;
      }>('/finance/payables'),
  });

  const { data: coaList = [] } = useQuery({
    queryKey: ['finance-coa'],
    enabled: initialTab === 'coa' || initialTab === 'journals',
    queryFn: () =>
      apiRequest<Array<{ id: string; code: string; name: string; nameUz?: string; nameRu?: string; type: string; isSystem: boolean }>>(
        '/finance/coa'
      ),
  });

  const { data: journals = [] } = useQuery({
    queryKey: ['finance-journals'],
    enabled: initialTab === 'journals',
    queryFn: () => apiRequest<JournalEntryRow[]>('/finance/journals'),
  });

  const { data: rates = [] } = useQuery({
    queryKey: ['finance-rates'],
    enabled: initialTab === 'currencies',
    queryFn: () =>
      apiRequest<Array<{ id: string; fromCurrency: string; toCurrency: string; rate: string; effectiveAt: string }>>(
        '/finance/exchange-rates'
      ),
  });

  const { data: periods = [] } = useQuery({
    queryKey: ['finance-periods'],
    enabled: initialTab === 'periods',
    queryFn: () =>
      apiRequest<Array<{ id: string; code: string; name: string; startDate: string; endDate: string; status: string }>>(
        '/finance/periods'
      ),
  });

  const { data: extSettings } = useQuery({
    queryKey: ['finance-ext-settings'],
    enabled: initialTab === 'settings',
    queryFn: () =>
      apiRequest<{
        taxSummary: {
          outputVat: string;
          inputVat: string;
          netVatPayable: string;
          config: {
            vatEnabled: boolean;
            defaultVatPercent: string;
            tin?: string | null;
            taxRegime?: 'GENERAL' | 'SIMPLIFIED' | null;
            didoxProviderStatus?: string;
            eimzoStatus?: string;
            fxProviderStatus?: string;
            paymentGatewayStatus?: string;
            bankApiStatus?: string;
          };
        };
      }>('/finance/reports/extended'),
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['finance-accounts'] });
    qc.invalidateQueries({ queryKey: ['finance-dashboard'] });
    qc.invalidateQueries({ queryKey: ['finance-txs'] });
    qc.invalidateQueries({ queryKey: ['finance-categories'] });
    qc.invalidateQueries({ queryKey: ['finance-recurring'] });
    qc.invalidateQueries({ queryKey: ['finance-cash-counts'] });
    qc.invalidateQueries({ queryKey: ['finance-bank-statements'] });
    qc.invalidateQueries({ queryKey: ['finance-ar'] });
    qc.invalidateQueries({ queryKey: ['finance-ap'] });
    qc.invalidateQueries({ queryKey: ['finance-coa'] });
    qc.invalidateQueries({ queryKey: ['finance-journals'] });
    qc.invalidateQueries({ queryKey: ['finance-rates'] });
    qc.invalidateQueries({ queryKey: ['finance-periods'] });
    qc.invalidateQueries({ queryKey: ['finance-ext-settings'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const onErr = (err: unknown) => setErrMsg(apiErrorMessage(err));

  // Mutations
  const txMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/transactions', {
        method: 'POST',
        body: JSON.stringify({
          accountId: accountId || accounts[0]?.id,
          categoryId: categoryId || undefined,
          type: txModal,
          paymentMethod,
          amount,
          bankFee: bankFee || '0',
          requireApproval,
          description: description.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setTxModal(null);
      setAmount('');
      setBankFee('0');
      setDescription('');
      setRequireApproval(false);
      setErrMsg(null);
    },
    onError: onErr,
  });

  const transferMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromAccountId: accountId || accounts[0]?.id,
          toAccountId: toAccountId || accounts.find((a) => a.id !== (accountId || accounts[0]?.id))?.id,
          amount,
          bankFee: bankFee || '0',
          description: description.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setTransferModal(false);
      setAmount('');
      setBankFee('0');
      setDescription('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const accountMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/accounts', {
        method: 'POST',
        body: JSON.stringify({
          name: accName.trim(),
          type: accType,
          currency,
          bankName: bankNameInput.trim() || undefined,
          accountNumber: bankAccNum.trim() || undefined,
          mfo: mfoCode.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setAccountModal(false);
      setAccName('');
      setBankNameInput('');
      setBankAccNum('');
      setMfoCode('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const cashBoxMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'OPEN' | 'CLOSED' }) =>
      apiRequest(`/finance/accounts/${id}/cash-box`, { method: 'POST', body: JSON.stringify({ status }) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const cashCountMutation = useMutation({
    mutationFn: () => {
      const cashAccounts = accounts.filter((a) => a.type === 'CASH');
      const targetId = countAccountId || cashAccounts[0]?.id || accounts[0]?.id;
      return apiRequest(`/finance/accounts/${targetId}/cash-count`, {
        method: 'POST',
        body: JSON.stringify({
          actualBalance: countedCash,
          notes: countNotes.trim() || undefined,
        }),
      });
    },
    onSuccess: () => {
      invalidateAll();
      setCountedCash('');
      setCountNotes('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const importCsvMutation = useMutation({
    mutationFn: () => {
      const bankAccounts = accounts.filter((a) => a.type === 'BANK');
      const parsedLines = rawCsv
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [txDate, desc, amt, ref] = line.split(',').map((s) => s.trim());
          return {
            txDate: txDate || new Date().toISOString().slice(0, 10),
            description: desc || stmtBankName.trim() || 'Bank statement',
            amount: amt || '0',
            reference: ref || undefined,
          };
        });
      return apiRequest('/finance/bank/statements/import', {
        method: 'POST',
        body: JSON.stringify({
          accountId: stmtAccountId || bankAccounts[0]?.id || accounts[0]?.id,
          lines: parsedLines,
        }),
      });
    },
    onSuccess: () => {
      invalidateAll();
      setRawCsv('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const reconcileMutation = useMutation({
    mutationFn: ({ stmtId, matchedTxId }: { stmtId: string; matchedTxId: string }) =>
      apiRequest(`/finance/bank/statements/${stmtId}/reconcile`, {
        method: 'POST',
        body: JSON.stringify({ action: 'MATCH', matchedTxId }),
      }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const txActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'approve' | 'reverse' }) =>
      apiRequest(`/finance/transactions/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const categoryMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName.trim(), type: catType }),
      }),
    onSuccess: () => {
      invalidateAll();
      setCategoryModal(false);
      setCatName('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const recMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/recurring-expenses', {
        method: 'POST',
        body: JSON.stringify({
          accountId: accountId || accounts[0]?.id,
          categoryId: categoryId || undefined,
          title: recTitle.trim(),
          amount,
          frequency: recFreq,
          nextRunAt: new Date().toISOString(),
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setRecModal(false);
      setRecTitle('');
      setAmount('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const execRecMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/finance/recurring-expenses/${id}/execute`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const payRevMutation = useMutation({
    mutationFn: ({ kind, id }: { kind: 'customer-payments' | 'supplier-payments'; id: string }) =>
      apiRequest(`/finance/${kind}/${id}/reverse`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const coaMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/coa', {
        method: 'POST',
        body: JSON.stringify({ code: coaCode.trim(), name: coaName.trim(), type: coaType, currency }),
      }),
    onSuccess: () => {
      invalidateAll();
      setCoaModal(false);
      setCoaCode('');
      setCoaName('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const jeMutation = useMutation({
    mutationFn: (status: 'DRAFT' | 'POSTED') =>
      apiRequest('/finance/journals', {
        method: 'POST',
        body: JSON.stringify({
          entryDate: jeDate,
          description: jeDesc.trim(),
          status,
          lines: jeLines.map((l) => ({
            accountId: l.accountId,
            debit: l.debit || '0',
            credit: l.credit || '0',
          })),
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setJeModal(false);
      setJeDesc('');
      setJeLines([
        { accountId: '', debit: '', credit: '0' },
        { accountId: '', debit: '0', credit: '' },
      ]);
      setErrMsg(null);
    },
    onError: onErr,
  });

  const jeActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'post' | 'reverse' }) =>
      apiRequest(`/finance/journals/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const rateMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/exchange-rates', {
        method: 'POST',
        body: JSON.stringify({
          fromCurrency: fromCurr.trim().toUpperCase(),
          toCurrency: toCurr.trim().toUpperCase(),
          rate: rateVal,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setRateModal(false);
      setRateVal('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const periodMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/periods', {
        method: 'POST',
        body: JSON.stringify({
          code: periodCode.trim(),
          name: periodName.trim(),
          startDate: periodStart,
          endDate: periodEnd,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setPeriodModal(false);
      setPeriodCode('');
      setPeriodName('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const periodCloseMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/finance/periods/${id}/close`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const periodReopenMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/finance/periods/${reopenTargetId}/reopen`, {
        method: 'POST',
        body: JSON.stringify({ reason: reopenReason.trim() }),
      }),
    onSuccess: () => {
      invalidateAll();
      setReopenTargetId(null);
      setReopenReason('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const taxMutation = useMutation({
    mutationFn: () => {
      const cfg = extSettings?.taxSummary.config;
      return apiRequest('/finance/tax-config', {
        method: 'PUT',
        body: JSON.stringify({
          vatEnabled: taxVatOn ?? cfg?.vatEnabled ?? true,
          defaultVatPercent: taxVatPct ?? cfg?.defaultVatPercent ?? '12',
          tin: taxTin ?? cfg?.tin ?? null,
          taxRegime: taxRegime ?? cfg?.taxRegime ?? 'GENERAL',
        }),
      });
    },
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const runConvert = async () => {
    try {
      const r = await apiRequest<{ convertedAmount: string; rate: string }>(
        `/finance/convert?amount=${encodeURIComponent(convAmt)}&from=${encodeURIComponent(fromCurr)}&to=${encodeURIComponent(toCurr)}`
      );
      setConvRes(r);
    } catch (err) {
      onErr(err);
    }
  };

  const locCoaName = (row: { name: string; nameUz?: string; nameRu?: string }) =>
    locale === 'ru' ? row.nameRu || row.name : row.nameUz || row.name;

  const cashAccounts = accounts.filter((a) => a.type === 'CASH');
  const bankAccounts = accounts.filter((a) => a.type === 'BANK' || a.type === 'PAYMENT_SYSTEM');
  const resolvedErr = resolveMessage(errMsg, t, tError);

  const jeCheck = validateBalancedJournalLines(
    jeLines.map((l) => ({
      accountId: l.accountId || '0',
      debit: l.debit || '0',
      credit: l.credit || '0',
    }))
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.finance.title}
        breadcrumbs={[t.common.appName, t.nav.finance]}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {canManageAcc && (
              <Button size="sm" variant="secondary" onClick={() => { setErrMsg(null); setAccountModal(true); }}>
                <Plus className="w-4 h-4" /> {t.finance.newAccount}
              </Button>
            )}
            {canPost && accounts.length > 1 && (
              <Button size="sm" variant="secondary" onClick={() => { setErrMsg(null); setTransferModal(true); }}>
                <ArrowLeftRight className="w-4 h-4" /> {t.finance.newTransfer}
              </Button>
            )}
            {canPost && (
              <>
                <Button size="sm" variant="secondary" onClick={() => { setErrMsg(null); setTxModal('EXPENSE'); }}>
                  {t.finance.newExpense}
                </Button>
                <Button size="sm" onClick={() => { setErrMsg(null); setTxModal('INCOME'); }}>
                  <Plus className="w-4 h-4" /> {t.finance.newIncome}
                </Button>
              </>
            )}
          </div>
        }
      />

      <FinanceNavBar />

      {resolvedErr && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {resolvedErr}
        </div>
      )}

      {/* TAB 1: DASHBOARD */}
      {initialTab === 'dashboard' && (
        <div className="space-y-5">
          {dash?.summary && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              <Card className="p-4">
                <div className="text-xs text-slate-500">{t.finance.totalCashBank}</div>
                <div className="text-xl font-semibold mt-1 tabular-nums">
                  {formatCurrency(dash.summary.totalTreasury ?? '0', currency, numLocale)}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-slate-500">{t.finance.totalInflow}</div>
                <div className="text-xl font-semibold mt-1 tabular-nums text-emerald-600 dark:text-emerald-400">
                  {formatCurrency(dash.summary.totalInflow ?? '0', currency, numLocale)}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-slate-500">{t.finance.totalOutflow}</div>
                <div className="text-xl font-semibold mt-1 tabular-nums text-rose-600 dark:text-rose-400">
                  {formatCurrency(dash.summary.totalOutflow ?? '0', currency, numLocale)}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-slate-500">{t.finance.netCashFlow}</div>
                <div className="text-xl font-semibold mt-1 tabular-nums">
                  {formatCurrency(dash.summary.operatingCashFlow ?? '0', currency, numLocale)}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-slate-500">{t.finance.receivablesTotal}</div>
                <div className="text-xl font-semibold mt-1 tabular-nums text-indigo-600 dark:text-indigo-400">
                  {formatCurrency(dash.summary.totalReceivable ?? '0', currency, numLocale)}
                </div>
              </Card>
              <Card className="p-4">
                <div className="text-xs text-slate-500">{t.finance.payablesTotal}</div>
                <div className="text-xl font-semibold mt-1 tabular-nums text-amber-600 dark:text-amber-400">
                  {formatCurrency(dash.summary.totalPayable ?? '0', currency, numLocale)}
                </div>
              </Card>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {accounts.map((a) => (
              <Card key={a.id} className="p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-400">{localizeStatus(a.type, locale)}</span>
                  {a.type === 'CASH' && (
                    <Badge color={a.cashBoxStatus === 'OPEN' ? 'emerald' : 'slate'}>
                      {localizeStatus(a.cashBoxStatus === 'OPEN' ? 'OPEN' : 'CLOSED', locale)}
                    </Badge>
                  )}
                </div>
                <div className="text-sm font-medium mt-1">{localizeSystemName(a.name, locale)}</div>
                {a.bankName && <div className="text-xs text-slate-500">{a.bankName} {a.mfo ? `(${a.mfo})` : ''}</div>}
                <div className="text-lg font-semibold mt-2 tabular-nums">
                  {formatCurrency(a.balance, a.currency || currency, numLocale)}
                </div>
              </Card>
            ))}
          </div>

          {dash && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4">
                <h2 className="text-sm font-semibold mb-3">{t.finance.topExpenseCategories}</h2>
                {dash.topExpenseCategories.length === 0 ? (
                  <p className="text-xs text-slate-500">{t.finance.emptyTitle}</p>
                ) : (
                  <div className="space-y-2">
                    {dash.topExpenseCategories.map((c) => (
                      <div key={c.categoryId} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5">
                        <span>{c.name}</span>
                        <span className="font-medium tabular-nums">{formatCurrency(c.amount, currency, numLocale)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
              <Card className="p-4">
                <h2 className="text-sm font-semibold mb-3">{t.finance.branchPerformance}</h2>
                <div className="space-y-2">
                  {dash.branchPerformance.map((b) => (
                    <div key={b.branchId} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5">
                      <span>{localizeSystemName(b.name, locale)}</span>
                      <span className="font-medium tabular-nums">{formatCurrency(b.net, currency, numLocale)}</span>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: CASH MANAGEMENT */}
      {initialTab === 'cash' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {cashAccounts.map((a) => (
              <Card key={a.id} className="p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-sm font-semibold">{localizeSystemName(a.name, locale)}</div>
                    <div className="text-lg font-bold tabular-nums mt-1">
                      {formatCurrency(a.balance, a.currency || currency, numLocale)}
                    </div>
                  </div>
                  <Badge color={a.cashBoxStatus === 'OPEN' ? 'emerald' : 'rose'}>
                    {localizeStatus(a.cashBoxStatus === 'OPEN' ? 'OPEN' : 'CLOSED', locale)}
                  </Badge>
                </div>
                {canCash && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => cashBoxMutation.mutate({ id: a.id, status: a.cashBoxStatus === 'OPEN' ? 'CLOSED' : 'OPEN' })}
                  >
                    {a.cashBoxStatus === 'OPEN' ? t.finance.closeCashBox : t.finance.openCashBox}
                  </Button>
                )}
              </Card>
            ))}
          </div>

          {canCash && cashAccounts.length > 0 && (
            <Card className="p-4 space-y-3">
              <h2 className="text-sm font-semibold">{t.finance.cashCountTitle}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t.finance.account}
                  </label>
                  <select
                    value={countAccountId || cashAccounts[0]?.id || ''}
                    onChange={(e) => setCountAccountId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {cashAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {localizeSystemName(a.name, locale)} ({formatCurrency(a.balance, a.currency, numLocale)})
                      </option>
                    ))}
                  </select>
                </div>
                <Input
                  label={t.finance.countedCash}
                  type="number"
                  step="0.01"
                  value={countedCash}
                  onChange={(e) => setCountedCash(e.target.value)}
                />
                <Input label={t.common.notes} value={countNotes} onChange={(e) => setCountNotes(e.target.value)} />
              </div>
              <Button size="sm" disabled={!countedCash || cashCountMutation.isPending} onClick={() => cashCountMutation.mutate()}>
                {t.finance.saveCashCount}
              </Button>
            </Card>
          )}

          <Card className="p-4 overflow-x-auto">
            <h2 className="text-sm font-semibold mb-3">{t.finance.recentCashCounts}</h2>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.common.date}</th>
                  <th className="py-2 px-3">{t.finance.account}</th>
                  <th className="py-2 px-3 text-right">{t.finance.expectedCash}</th>
                  <th className="py-2 px-3 text-right">{t.finance.countedCash}</th>
                  <th className="py-2 px-3 text-right">{t.finance.variance}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {cashCounts.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2 px-3">{new Date(c.countedAt).toLocaleString(numLocale)}</td>
                    <td className="py-2 px-3">{localizeSystemName(c.account.name, locale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(c.expectedBalance, c.account.currency, numLocale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(c.actualBalance, c.account.currency, numLocale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-medium">{formatCurrency(c.discrepancy, c.account.currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* TAB 3: BANK & STATEMENT RECONCILIATION */}
      {initialTab === 'bank' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {bankAccounts.map((a) => (
              <Card key={a.id} className="p-4">
                <div className="text-xs text-slate-400">{localizeStatus(a.type, locale)}</div>
                <div className="text-sm font-semibold mt-0.5">{localizeSystemName(a.name, locale)}</div>
                {a.bankName && (
                  <div className="text-xs text-slate-500 mt-0.5">
                    {a.bankName} {a.accountNumber ? `• ${a.accountNumber}` : ''} {a.mfo ? `• MFO ${a.mfo}` : ''}
                  </div>
                )}
                <div className="text-lg font-bold tabular-nums mt-2">
                  {formatCurrency(a.balance, a.currency || currency, numLocale)}
                </div>
              </Card>
            ))}
          </div>

          {canBank && bankAccounts.length > 0 && (
            <Card className="p-4 space-y-3">
              <h2 className="text-sm font-semibold">{t.finance.importCsvTitle}</h2>
              <p className="text-xs text-slate-500">{t.finance.csvHelp}</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                    {t.finance.account}
                  </label>
                  <select
                    value={stmtAccountId || bankAccounts[0]?.id || ''}
                    onChange={(e) => setStmtAccountId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {bankAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {localizeSystemName(a.name, locale)}
                      </option>
                    ))}
                  </select>
                </div>
                <Input label={t.finance.bankName} value={stmtBankName} onChange={(e) => setStmtBankName(e.target.value)} />
              </div>
              <textarea
                rows={4}
                value={rawCsv}
                onChange={(e) => setRawCsv(e.target.value)}
                placeholder="2026-12-01,Client transfer,1500000,DOC-001"
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-xs font-mono"
              />
              <Button size="sm" disabled={!rawCsv.trim() || importCsvMutation.isPending} onClick={() => importCsvMutation.mutate()}>
                <Upload className="w-4 h-4" /> {t.finance.importStatementBtn}
              </Button>
            </Card>
          )}

          <Card className="p-4 overflow-x-auto">
            <h2 className="text-sm font-semibold mb-3">{t.finance.statementLines}</h2>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.common.date}</th>
                  <th className="py-2 px-3">{t.finance.bankName}</th>
                  <th className="py-2 px-3">{t.common.notes}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.pos.amount}</th>
                  <th className="py-2 px-3">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {bankLines.map((l) => {
                  const candidateTxs = txs.filter(
                    (tx) => tx.account.id === l.account.id && tx.status === 'POSTED'
                  );
                  const selectedTxId = reconcileTxMap[l.id] || candidateTxs[0]?.id || '';
                  return (
                  <tr key={l.id}>
                    <td className="py-2 px-3 whitespace-nowrap">{new Date(l.txDate).toLocaleDateString(numLocale)}</td>
                    <td className="py-2 px-3">{l.account.bankName || localizeSystemName(l.account.name, locale)}</td>
                    <td className="py-2 px-3">{l.description} {l.reference ? `(${l.reference})` : ''}</td>
                    <td className="py-2 px-3">
                      <Badge color={l.status === 'MATCHED' ? 'emerald' : l.status === 'IGNORED' ? 'slate' : 'amber'}>
                        {localizeStatus(l.status, locale)}
                      </Badge>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(l.amount, l.account.currency || currency, numLocale)}</td>
                    <td className="py-2 px-3">
                      {l.status === 'UNMATCHED' && canBank && candidateTxs.length > 0 && (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={selectedTxId}
                            onChange={(e) => setReconcileTxMap((prev) => ({ ...prev, [l.id]: e.target.value }))}
                            className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs max-w-[160px]"
                          >
                            {candidateTxs.map((tx) => (
                              <option key={tx.id} value={tx.id}>
                                {formatCurrency(tx.amount, tx.currency, numLocale)} — {tx.description || tx.type}
                              </option>
                            ))}
                          </select>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={!selectedTxId}
                            onClick={() =>
                              reconcileMutation.mutate({
                                stmtId: l.id,
                                matchedTxId: selectedTxId,
                              })
                            }
                          >
                            {t.finance.reconcileBtn}
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* TAB 4: TRANSACTIONS, CATEGORIES & RECURRING EXPENSES */}
      {initialTab === 'transactions' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{t.finance.categoriesTitle}</h2>
                {canPost && (
                  <Button size="sm" variant="secondary" onClick={() => setCategoryModal(true)}>
                    <Plus className="w-3.5 h-3.5" /> {t.finance.newCategory}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => (
                  <Badge key={c.id} color={c.type === 'INCOME' ? 'emerald' : 'amber'}>
                    {c.name} ({localizeStatus(c.type, locale)})
                  </Badge>
                ))}
              </div>
            </Card>

            <Card className="p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{t.finance.recurringTitle}</h2>
                {canPost && (
                  <Button size="sm" variant="secondary" onClick={() => setRecModal(true)}>
                    <Plus className="w-3.5 h-3.5" /> {t.finance.newRecurring}
                  </Button>
                )}
              </div>
              <div className="space-y-2">
                {recurring.map((r) => (
                  <div key={r.id} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-2 gap-2">
                    <div>
                      <div className="font-medium">{r.title}</div>
                      <div className="text-slate-500">
                        {localizeStatus(r.frequency, locale)} • {formatCurrency(r.amount, r.currency, numLocale)}
                      </div>
                    </div>
                    {canPost && (
                      <Button size="sm" variant="secondary" onClick={() => execRecMutation.mutate(r.id)}>
                        <Play className="w-3 h-3" /> {t.finance.runNow}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <h2 className="text-sm font-semibold mb-3">{t.finance.ledgerTitle}</h2>
            {txs.length === 0 ? (
              <EmptyState title={t.finance.emptyTitle} description={t.finance.emptyDesc} />
            ) : (
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">{t.common.date}</th>
                    <th className="py-2 px-3">{t.finance.account}</th>
                    <th className="py-2 px-3">{t.finance.type}</th>
                    <th className="py-2 px-3">{t.common.status}</th>
                    <th className="py-2 px-3">{t.common.notes}</th>
                    <th className="py-2 px-3 text-right">{t.pos.amount}</th>
                    <th className="py-2 px-3">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {txs.map((tx) => (
                    <tr key={tx.id}>
                      <td className="py-2 px-3 whitespace-nowrap text-slate-500">{new Date(tx.occurredAt || tx.createdAt).toLocaleString(numLocale)}</td>
                      <td className="py-2 px-3">{localizeSystemName(tx.account.name, locale)}</td>
                      <td className="py-2 px-3">
                        <Badge color={tx.type === 'INCOME' || tx.type === 'TRANSFER_IN' ? 'emerald' : 'rose'}>
                          {localizeStatus(tx.type, locale)}
                        </Badge>
                      </td>
                      <td className="py-2 px-3">
                        <Badge color={tx.status === 'POSTED' ? 'indigo' : tx.status === 'REVERSED' ? 'rose' : 'amber'}>
                          {localizeStatus(tx.status, locale)}
                        </Badge>
                      </td>
                      <td className="py-2 px-3">{tx.description || '—'}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-medium">
                        {formatCurrency(tx.amount, tx.currency || currency, numLocale)}
                      </td>
                      <td className="py-2 px-3">
                        <div className="flex items-center gap-1">
                          {tx.status === 'PENDING_APPROVAL' && canPost && (
                            <Button size="sm" variant="secondary" onClick={() => txActionMutation.mutate({ id: tx.id, action: 'approve' })}>
                              <Check className="w-3 h-3" /> {t.finance.approveBtn}
                            </Button>
                          )}
                          {tx.status === 'POSTED' && tx.referenceType !== 'REVERSAL' && canReverse && (
                            <Button size="sm" variant="ghost" onClick={() => txActionMutation.mutate({ id: tx.id, action: 'reverse' })}>
                              <RotateCcw className="w-3 h-3" /> {t.finance.reverseBtn}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* TAB 5: RECEIVABLES & PAYABLES */}
      {initialTab === 'receivables' && (
        <div className="space-y-5">
          {arData && (
            <Card className="p-4 space-y-4 overflow-x-auto">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-semibold">{t.finance.receivablesList}</h2>
                <div className="text-sm font-bold tabular-nums">{formatCurrency(arData.totalOutstanding, currency, numLocale)}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(arData.aging).map(([k, v]) => (
                  <Badge key={k} color="indigo">
                    {localizeStatus(k, locale)}: {formatCurrency(v, currency, numLocale)}
                  </Badge>
                ))}
              </div>
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">{t.documents.docNumber}</th>
                    <th className="py-2 px-3">{t.documents.counterparty}</th>
                    <th className="py-2 px-3">{t.finance.agingBucket}</th>
                    <th className="py-2 px-3 text-right">{t.finance.outstanding}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {arData.invoices.map((i) => (
                    <tr key={i.invoiceId}>
                      <td className="py-2 px-3 font-mono">{i.invoiceNumber}</td>
                      <td className="py-2 px-3">{localizeSystemName(i.customerName, locale)}</td>
                      <td className="py-2 px-3"><Badge color={i.bucket === 'CURRENT' ? 'slate' : 'rose'}>{localizeStatus(i.bucket, locale)}</Badge></td>
                      <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.outstanding, currency, numLocale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {arData.payments.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-2">{t.finance.customerPayments}</h3>
                  <div className="space-y-1.5">
                    {arData.payments.map((p) => (
                      <div key={p.id} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5">
                        <span>{p.paymentNumber} — {p.customer.name} ({formatCurrency(p.amount, p.currency, numLocale)})</span>
                        <div className="flex items-center gap-2">
                          <Badge color={p.status === 'POSTED' ? 'emerald' : 'rose'}>{localizeStatus(p.status, locale)}</Badge>
                          {p.status === 'POSTED' && canReverse && (
                            <Button size="sm" variant="ghost" onClick={() => payRevMutation.mutate({ kind: 'customer-payments', id: p.id })}>
                              <RotateCcw className="w-3 h-3" /> {t.finance.reverseBtn}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          )}

          {apData && (
            <Card className="p-4 space-y-4 overflow-x-auto">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h2 className="text-sm font-semibold">{t.finance.payablesList}</h2>
                <div className="text-sm font-bold tabular-nums">{formatCurrency(apData.totalOutstanding, currency, numLocale)}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(apData.aging).map(([k, v]) => (
                  <Badge key={k} color="amber">
                    {localizeStatus(k, locale)}: {formatCurrency(v, currency, numLocale)}
                  </Badge>
                ))}
              </div>
              <table className="w-full text-xs text-left">
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {apData.invoices.map((i) => (
                    <tr key={i.invoiceId}>
                      <td className="py-2 px-3 font-mono">{i.invoiceNumber}</td>
                      <td className="py-2 px-3">{i.supplierName}</td>
                      <td className="py-2 px-3"><Badge color={i.bucket === 'CURRENT' ? 'slate' : 'rose'}>{localizeStatus(i.bucket, locale)}</Badge></td>
                      <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.outstanding, currency, numLocale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {apData.payments.length > 0 && (
                <div>
                  <h3 className="text-xs font-semibold text-slate-500 mb-2">{t.finance.supplierPayments}</h3>
                  <div className="space-y-1.5">
                    {apData.payments.map((p) => (
                      <div key={p.id} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-1.5">
                        <span>{p.paymentNumber} — {p.supplier.name} ({formatCurrency(p.amount, p.currency, numLocale)})</span>
                        <div className="flex items-center gap-2">
                          <Badge color={p.status === 'POSTED' ? 'emerald' : 'rose'}>{localizeStatus(p.status, locale)}</Badge>
                          {p.status === 'POSTED' && canReverse && (
                            <Button size="sm" variant="ghost" onClick={() => payRevMutation.mutate({ kind: 'supplier-payments', id: p.id })}>
                              <RotateCcw className="w-3 h-3" /> {t.finance.reverseBtn}
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* TAB 6: CHART OF ACCOUNTS */}
      {initialTab === 'coa' && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t.finance.coaTab}</h2>
            {canManageAcc && (
              <Button size="sm" onClick={() => setCoaModal(true)}>
                <Plus className="w-4 h-4" /> {t.finance.newCoaAccount}
              </Button>
            )}
          </div>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.finance.coaCode}</th>
                <th className="py-2 px-3">{t.finance.coaName}</th>
                <th className="py-2 px-3">{t.finance.type}</th>
                <th className="py-2 px-3">{t.common.status}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {coaList.map((a) => (
                <tr key={a.id}>
                  <td className="py-2 px-3 font-mono font-semibold">{a.code}</td>
                  <td className="py-2 px-3">{locCoaName(a)}</td>
                  <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(a.type, locale)}</Badge></td>
                  <td className="py-2 px-3">{a.isSystem && <Badge color="slate">{t.finance.systemBadge}</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* TAB 7: JOURNAL ENTRIES */}
      {initialTab === 'journals' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            {canJournalCreate && (
              <Button size="sm" onClick={() => { setErrMsg(null); setJeModal(true); }}>
                <Plus className="w-4 h-4" /> {t.finance.newJournalEntry}
              </Button>
            )}
          </div>
          <div className="space-y-3">
            {journals.map((je) => (
              <Card key={je.id} className="p-4 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono font-semibold">{je.entryNumber}</span>
                    <Badge color={je.status === 'POSTED' ? 'emerald' : je.status === 'REVERSED' ? 'rose' : 'amber'}>
                      {localizeStatus(je.status, locale)}
                    </Badge>
                    <span className="text-xs text-slate-500">{new Date(je.entryDate).toLocaleDateString(numLocale)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium tabular-nums">
                      {formatCurrency(je.totalDebit, je.currency, numLocale)}
                    </span>
                    {je.status === 'DRAFT' && canJournalPost && (
                      <Button size="sm" variant="secondary" onClick={() => jeActionMutation.mutate({ id: je.id, action: 'post' })}>
                        <Check className="w-3 h-3" /> {t.finance.postJournal}
                      </Button>
                    )}
                    {je.status === 'POSTED' && je.referenceType !== 'REVERSAL' && canJournalReverse && (
                      <Button size="sm" variant="ghost" onClick={() => jeActionMutation.mutate({ id: je.id, action: 'reverse' })}>
                        <RotateCcw className="w-3 h-3" /> {t.finance.reverseBtn}
                      </Button>
                    )}
                  </div>
                </div>
                <div className="text-xs text-slate-600 dark:text-slate-300">{je.description}</div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-left">
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {je.lines.map((l) => (
                        <tr key={l.id}>
                          <td className="py-1 pr-2 font-mono">{l.account.code}</td>
                          <td className="py-1 pr-2">{locCoaName(l.account)}</td>
                          <td className="py-1 pr-2 text-right tabular-nums text-emerald-600 dark:text-emerald-400">
                            {Number(l.debit) > 0 ? formatCurrency(l.debit, je.currency, numLocale) : '—'}
                          </td>
                          <td className="py-1 text-right tabular-nums text-indigo-600 dark:text-indigo-400">
                            {Number(l.credit) > 0 ? formatCurrency(l.credit, je.currency, numLocale) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB 8: 15 REPORTS */}
      {initialTab === 'reports' && <FinanceReportsTab />}

      {/* TAB 9: CURRENCIES */}
      {initialTab === 'currencies' && (
        <div className="space-y-5">
          <Card className="p-4 space-y-3">
            <h2 className="text-sm font-semibold">{t.finance.converterTitle}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <Input label={t.pos.amount} type="number" value={convAmt} onChange={(e) => setConvAmt(e.target.value)} />
              <Input label={t.finance.fromCurrency} value={fromCurr} onChange={(e) => setFromCurr(e.target.value)} />
              <Input label={t.finance.toCurrency} value={toCurr} onChange={(e) => setToCurr(e.target.value)} />
              <Button size="sm" onClick={runConvert}>{t.finance.convertBtn}</Button>
            </div>
            {convRes && (
              <div className="text-sm font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                {convAmt} {fromCurr.toUpperCase()} = {formatCurrency(convRes.convertedAmount, toCurr.toUpperCase(), numLocale)} ({t.finance.rateValue}: {convRes.rate})
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-3 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{t.finance.exchangeRatesTitle}</h2>
              {canSettings && (
                <Button size="sm" onClick={() => setRateModal(true)}>
                  <Plus className="w-4 h-4" /> {t.finance.addRate}
                </Button>
              )}
            </div>
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.finance.fromCurrency}</th>
                  <th className="py-2 px-3">{t.finance.toCurrency}</th>
                  <th className="py-2 px-3 text-right">{t.finance.rateValue}</th>
                  <th className="py-2 px-3">{t.common.date}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rates.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-mono">{r.fromCurrency}</td>
                    <td className="py-2 px-3 font-mono">{r.toCurrency}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{r.rate}</td>
                    <td className="py-2 px-3">{new Date(r.effectiveAt).toLocaleString(numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* TAB 10: ACCOUNTING PERIODS */}
      {initialTab === 'periods' && (
        <Card className="p-4 space-y-4 overflow-x-auto">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold">{t.finance.periodsTitle}</h2>
            {canPeriodClose && (
              <Button size="sm" onClick={() => setPeriodModal(true)}>
                <Plus className="w-4 h-4" /> {t.finance.newPeriod}
              </Button>
            )}
          </div>
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.finance.periodCode}</th>
                <th className="py-2 px-3">{t.finance.periodName}</th>
                <th className="py-2 px-3">{t.finance.startDate}</th>
                <th className="py-2 px-3">{t.finance.endDate}</th>
                <th className="py-2 px-3">{t.common.status}</th>
                <th className="py-2 px-3">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {periods.map((p) => (
                <tr key={p.id}>
                  <td className="py-2 px-3 font-mono">{p.code}</td>
                  <td className="py-2 px-3">{p.name}</td>
                  <td className="py-2 px-3">{new Date(p.startDate).toLocaleDateString(numLocale)}</td>
                  <td className="py-2 px-3">{new Date(p.endDate).toLocaleDateString(numLocale)}</td>
                  <td className="py-2 px-3">
                    <Badge color={p.status === 'OPEN' ? 'emerald' : 'rose'}>{localizeStatus(p.status, locale)}</Badge>
                  </td>
                  <td className="py-2 px-3">
                    {p.status === 'OPEN' && canPeriodClose && (
                      <Button size="sm" variant="secondary" onClick={() => periodCloseMutation.mutate(p.id)}>
                        <Lock className="w-3 h-3" /> {t.finance.closePeriod}
                      </Button>
                    )}
                    {p.status !== 'OPEN' && canPeriodReopen && (
                      <Button size="sm" variant="ghost" onClick={() => setReopenTargetId(p.id)}>
                        <Unlock className="w-3 h-3" /> {t.finance.reopenPeriod}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* TAB 11: TAX & EXTERNAL ADAPTERS */}
      {initialTab === 'settings' && extSettings && (
        <div className="space-y-5">
          <Card className="p-4 space-y-4">
            <h2 className="text-sm font-semibold">{t.finance.taxConfigTitle}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Input
                label={t.finance.tinNumber}
                value={taxTin ?? extSettings.taxSummary.config.tin ?? ''}
                onChange={(e) => setTaxTin(e.target.value)}
              />
              <Input
                label={t.finance.defaultVatPercent}
                type="number"
                step="0.01"
                value={taxVatPct ?? extSettings.taxSummary.config.defaultVatPercent ?? '12'}
                onChange={(e) => setTaxVatPct(e.target.value)}
              />
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  {t.finance.taxRegime}
                </label>
                <select
                  value={taxRegime ?? extSettings.taxSummary.config.taxRegime ?? 'GENERAL'}
                  onChange={(e) => setTaxRegime(e.target.value as 'GENERAL' | 'SIMPLIFIED')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="GENERAL">{localizeStatus('GENERAL', locale)}</option>
                  <option value="SIMPLIFIED">{localizeStatus('SIMPLIFIED', locale)}</option>
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={taxVatOn ?? extSettings.taxSummary.config.vatEnabled}
                onChange={(e) => setTaxVatOn(e.target.checked)}
              />
              <span>{t.finance.vatEnabled}</span>
            </label>
            {canSettings && (
              <Button size="sm" onClick={() => taxMutation.mutate()} disabled={taxMutation.isPending}>
                {t.finance.saveTaxConfig}
              </Button>
            )}
          </Card>

          <Card className="p-4 space-y-3">
            <h2 className="text-sm font-semibold">{t.finance.externalProvidersTitle}</h2>
            <p className="text-xs text-slate-500">{t.finance.externalProvidersNotice}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              {[
                { name: 'Didox E-Invoice', status: extSettings.taxSummary.config.didoxProviderStatus || 'NOT_CONFIGURED' },
                { name: 'E-IMZO EDS', status: extSettings.taxSummary.config.eimzoStatus || 'NOT_CONFIGURED' },
                { name: 'Payme / Click / Uzum', status: extSettings.taxSummary.config.paymentGatewayStatus || 'NOT_CONFIGURED' },
                { name: 'Bank API Sync', status: extSettings.taxSummary.config.bankApiStatus || 'NOT_CONFIGURED' },
                { name: 'CBU Exchange Rates API', status: extSettings.taxSummary.config.fxProviderStatus || 'NOT_CONFIGURED' },
              ].map((p) => (
                <div key={p.name} className="flex items-center justify-between border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                  <span className="font-medium">{p.name}</span>
                  <Badge color="slate">{localizeStatus(p.status, locale)}</Badge>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* MODALS */}
      <Modal
        open={Boolean(txModal)}
        onClose={() => setTxModal(null)}
        title={txModal === 'INCOME' ? t.finance.newIncome : t.finance.newExpense}
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">{t.finance.account}</label>
            <select
              value={accountId || accounts[0]?.id || ''}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{t.finance.paymentMethod}</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {(['CASH', 'CARD', 'BANK_TRANSFER', 'ONLINE', 'OTHER'] as const).map((m) => (
                <option key={m} value={m}>{localizeStatus(m, locale)}</option>
              ))}
            </select>
          </div>
          {categories.length > 0 && (
            <div>
              <label className="block text-xs font-medium mb-1">{t.finance.categoryName}</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">—</option>
                {categories.filter((c) => c.type === txModal).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          )}
          <Input label={t.pos.amount} type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Input label={t.finance.bankFee} type="number" step="0.01" value={bankFee} onChange={(e) => setBankFee(e.target.value)} />
          <Input label={t.common.notes} value={description} onChange={(e) => setDescription(e.target.value)} />
          {txModal === 'EXPENSE' && (
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={requireApproval} onChange={(e) => setRequireApproval(e.target.checked)} />
              <span>{t.finance.requireApprovalLabel}</span>
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setTxModal(null)}>{t.common.cancel}</Button>
            <Button disabled={!amount || txMutation.isPending} onClick={() => txMutation.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={transferModal} onClose={() => setTransferModal(false)} title={t.finance.newTransfer}>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">{t.finance.fromAccount}</label>
            <select
              value={accountId || accounts[0]?.id || ''}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{t.finance.toAccount}</label>
            <select
              value={toAccountId || accounts.find((a) => a.id !== (accountId || accounts[0]?.id))?.id || ''}
              onChange={(e) => setToAccountId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
              ))}
            </select>
          </div>
          <Input label={t.pos.amount} type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Input label={t.finance.bankFee} type="number" step="0.01" value={bankFee} onChange={(e) => setBankFee(e.target.value)} />
          <Input label={t.common.notes} value={description} onChange={(e) => setDescription(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setTransferModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!amount || transferMutation.isPending} onClick={() => transferMutation.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={accountModal} onClose={() => setAccountModal(false)} title={t.finance.newAccount}>
        <div className="space-y-3">
          <Input label={t.finance.accountName} value={accName} onChange={(e) => setAccName(e.target.value)} />
          <div>
            <label className="block text-xs font-medium mb-1">{t.finance.accountType}</label>
            <select
              value={accType}
              onChange={(e) => setAccType(e.target.value as typeof accType)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="CASH">{localizeStatus('CASH', locale)}</option>
              <option value="BANK">{localizeStatus('BANK', locale)}</option>
              <option value="PAYMENT_SYSTEM">{localizeStatus('PAYMENT_SYSTEM', locale)}</option>
            </select>
          </div>
          {accType === 'BANK' && (
            <>
              <Input label={t.finance.bankName} value={bankNameInput} onChange={(e) => setBankNameInput(e.target.value)} />
              <Input label={t.finance.bankAccountNumber} value={bankAccNum} onChange={(e) => setBankAccNum(e.target.value)} />
              <Input label={t.finance.mfoCode} value={mfoCode} onChange={(e) => setMfoCode(e.target.value)} />
            </>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setAccountModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!accName.trim() || accountMutation.isPending} onClick={() => accountMutation.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={categoryModal} onClose={() => setCategoryModal(false)} title={t.finance.newCategory}>
        <div className="space-y-3">
          <Input label={t.finance.categoryName} value={catName} onChange={(e) => setCatName(e.target.value)} />
          <select
            value={catType}
            onChange={(e) => setCatType(e.target.value as 'INCOME' | 'EXPENSE')}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            <option value="EXPENSE">{localizeStatus('EXPENSE', locale)}</option>
            <option value="INCOME">{localizeStatus('INCOME', locale)}</option>
          </select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCategoryModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!catName.trim()} onClick={() => categoryMutation.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={recModal} onClose={() => setRecModal(false)} title={t.finance.newRecurring}>
        <div className="space-y-3">
          <Input label={t.common.name} value={recTitle} onChange={(e) => setRecTitle(e.target.value)} />
          <Input label={t.pos.amount} type="number" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <select
            value={recFreq}
            onChange={(e) => setRecFreq(e.target.value as typeof recFreq)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            {(['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'] as const).map((f) => (
              <option key={f} value={f}>{localizeStatus(f, locale)}</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRecModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!recTitle.trim() || !amount} onClick={() => recMutation.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={coaModal} onClose={() => setCoaModal(false)} title={t.finance.newCoaAccount}>
        <div className="space-y-3">
          <Input label={t.finance.coaCode} value={coaCode} onChange={(e) => setCoaCode(e.target.value)} />
          <Input label={t.finance.coaName} value={coaName} onChange={(e) => setCoaName(e.target.value)} />
          <select
            value={coaType}
            onChange={(e) => setCoaType(e.target.value as typeof coaType)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            {(['ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE'] as const).map((tp) => (
              <option key={tp} value={tp}>{localizeStatus(tp, locale)}</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setCoaModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!coaCode.trim() || !coaName.trim()} onClick={() => coaMutation.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={jeModal} onClose={() => setJeModal(false)} title={t.finance.newJournalEntry} maxWidth="2xl">
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label={t.finance.entryDate} type="date" value={jeDate} onChange={(e) => setJeDate(e.target.value)} />
            <Input label={t.common.notes} value={jeDesc} onChange={(e) => setJeDesc(e.target.value)} />
          </div>
          <div className="space-y-2">
            {jeLines.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={line.accountId}
                  onChange={(e) =>
                    setJeLines((prev) => prev.map((r, i) => (i === idx ? { ...r, accountId: e.target.value } : r)))
                  }
                  className="col-span-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                >
                  <option value="">—</option>
                  {coaList.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} — {locCoaName(a)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  placeholder={t.finance.debitLabel}
                  value={line.debit}
                  onChange={(e) =>
                    setJeLines((prev) => prev.map((r, i) => (i === idx ? { ...r, debit: e.target.value } : r)))
                  }
                  className="col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  step="0.01"
                  placeholder={t.finance.creditLabel}
                  value={line.credit}
                  onChange={(e) =>
                    setJeLines((prev) => prev.map((r, i) => (i === idx ? { ...r, credit: e.target.value } : r)))
                  }
                  className="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                />
                {jeLines.length > 2 && (
                  <button
                    type="button"
                    onClick={() => setJeLines((prev) => prev.filter((_, i) => i !== idx))}
                    className="col-span-1 text-slate-400 hover:text-rose-500"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-between flex-wrap gap-2">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setJeLines((prev) => [...prev, { accountId: '', debit: '0', credit: '0' }])}
            >
              <Plus className="w-3.5 h-3.5" /> {t.finance.addLine}
            </Button>
            <Badge color={jeCheck.valid ? 'emerald' : 'rose'}>
              {jeCheck.valid ? t.finance.balancedOk : t.finance.unbalancedWarn} ({jeCheck.totalDebit} / {jeCheck.totalCredit})
            </Badge>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setJeModal(false)}>{t.common.cancel}</Button>
            <Button variant="secondary" disabled={!jeDesc.trim() || !jeCheck.valid} onClick={() => jeMutation.mutate('DRAFT')}>
              {t.finance.saveDraft}
            </Button>
            {canJournalPost && (
              <Button disabled={!jeDesc.trim() || !jeCheck.valid} onClick={() => jeMutation.mutate('POSTED')}>
                {t.finance.postJournal}
              </Button>
            )}
          </div>
        </div>
      </Modal>

      <Modal open={rateModal} onClose={() => setRateModal(false)} title={t.finance.addRate}>
        <div className="space-y-3">
          <Input label={t.finance.fromCurrency} value={fromCurr} onChange={(e) => setFromCurr(e.target.value)} />
          <Input label={t.finance.toCurrency} value={toCurr} onChange={(e) => setToCurr(e.target.value)} />
          <Input label={t.finance.rateValue} type="number" step="0.0001" value={rateVal} onChange={(e) => setRateVal(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setRateModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!rateVal} onClick={() => rateMutation.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      <Modal open={periodModal} onClose={() => setPeriodModal(false)} title={t.finance.newPeriod}>
        <div className="space-y-3">
          <Input label={t.finance.periodCode} value={periodCode} onChange={(e) => setPeriodCode(e.target.value)} />
          <Input label={t.finance.periodName} value={periodName} onChange={(e) => setPeriodName(e.target.value)} />
          <Input label={t.finance.startDate} type="date" value={periodStart} onChange={(e) => setPeriodStart(e.target.value)} />
          <Input label={t.finance.endDate} type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setPeriodModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!periodCode.trim() || !periodStart || !periodEnd} onClick={() => periodMutation.mutate()}>
              {t.common.save}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(reopenTargetId)} onClose={() => setReopenTargetId(null)} title={t.finance.reopenPeriod}>
        <div className="space-y-3">
          <Input label={t.finance.reopenReason} value={reopenReason} onChange={(e) => setReopenReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReopenTargetId(null)}>{t.common.cancel}</Button>
            <Button disabled={reopenReason.trim().length < 2} onClick={() => periodReopenMutation.mutate()}>
              {t.finance.reopenPeriod}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
