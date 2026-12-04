import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { formatCurrency, localizeRoleName, localizeStatus, localizeSystemName, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { CrmNavBar } from '../components/CrmNavBar';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function WarehousesPage() {
  const { t, profile, locale } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          name: string;
          code: string;
          type: string;
          isDefault: boolean;
          stats?: { productCount: number; totalOnHand: string; valuation: string };
        }>
      >('/warehouses'),
  });

  const create = useMutation({
    mutationFn: () => apiRequest('/warehouses', { method: 'POST', body: JSON.stringify({ name, code }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['warehouses'] });
      setOpen(false);
      setName('');
      setCode('');
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.wms.warehousesTitle}
        breadcrumbs={[t.common.appName, t.nav.warehouses]}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="w-4 h-4" /> {t.wms.newWarehouse}
          </Button>
        }
      />
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {warehouses.map((w) => (
          <Card key={w.id} className="p-4 cursor-pointer hover:border-indigo-500 transition-colors">
            <button type="button" className="w-full text-left" onClick={() => navigate(`/warehouses/${w.id}`)}>
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-semibold text-sm">{localizeSystemName(w.name, locale)}</div>
                  <div className="text-xs text-slate-400">{w.code}</div>
                </div>
                <Badge color={w.isDefault ? 'indigo' : 'slate'}>{localizeStatus(w.type, locale)}</Badge>
              </div>
              {w.stats && (
                <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-between text-xs text-slate-500">
                  <span>{w.stats.productCount} {t.catalog.sku}</span>
                  <span className="font-medium text-slate-900 dark:text-white">
                    {formatCurrency(w.stats.valuation, currency, numLocale)}
                  </span>
                </div>
              )}
            </button>
          </Card>
        ))}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={t.wms.newWarehouse}>
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
          <Input label={t.common.name} value={name} onChange={(e) => setName(e.target.value)} required />
          <Input label={t.common.code} placeholder="WH-02" value={code} onChange={(e) => setCode(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={create.isPending}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function FinancePage() {
  const { profile, t, tError, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const canPost = hasPermission(PERMISSIONS.FINANCE_POST);

  const [txModal, setTxModal] = useState<'INCOME' | 'EXPENSE' | null>(null);
  const [transferModal, setTransferModal] = useState(false);
  const [accountModal, setAccountModal] = useState(false);

  const [accountId, setAccountId] = useState('');
  const [toAccountId, setToAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [accName, setAccName] = useState('');
  const [accType, setAccType] = useState<'CASH' | 'BANK' | 'PAYMENT_SYSTEM'>('BANK');
  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  const { data: accounts = [] } = useQuery({
    queryKey: ['finance-accounts'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; type: string; balance: string; currency: string }>>('/finance/accounts'),
  });
  const { data: txs = [] } = useQuery({
    queryKey: ['finance-txs'],
    queryFn: () =>
      apiRequest<Array<{ id: string; type: string; amount: string; status: string; description?: string; createdAt: string; account: { name: string } }>>(
        '/finance/transactions'
      ),
  });

  const invalidateFinance = () => {
    qc.invalidateQueries({ queryKey: ['finance-accounts'] });
    qc.invalidateQueries({ queryKey: ['finance-txs'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const txMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/transactions', {
        method: 'POST',
        body: JSON.stringify({
          accountId: accountId || accounts[0]?.id,
          type: txModal,
          amount,
          description: description.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      invalidateFinance();
      setTxModal(null);
      setAmount('');
      setDescription('');
      setErrMsg(null);
    },
    onError: (err: unknown) => {
      setErrMsg(apiErrorMessage(err));
    },
  });

  const transferMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/transfers', {
        method: 'POST',
        body: JSON.stringify({
          fromAccountId: accountId || accounts[0]?.id,
          toAccountId: toAccountId || accounts.find((a) => a.id !== (accountId || accounts[0]?.id))?.id,
          amount,
          description: description.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      invalidateFinance();
      setTransferModal(false);
      setAmount('');
      setDescription('');
      setErrMsg(null);
    },
    onError: (err: unknown) => {
      setErrMsg(apiErrorMessage(err));
    },
  });

  const accountMutation = useMutation({
    mutationFn: () =>
      apiRequest('/finance/accounts', {
        method: 'POST',
        body: JSON.stringify({ name: accName.trim(), type: accType, currency }),
      }),
    onSuccess: () => {
      invalidateFinance();
      setAccountModal(false);
      setAccName('');
      setErrMsg(null);
    },
  });

  const activeFromId = accountId || accounts[0]?.id || '';

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.finance.title}
        breadcrumbs={[t.common.appName, t.nav.finance]}
        actions={
          canPost ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => { setErrMsg(null); setAccountModal(true); }}>
                <Plus className="w-4 h-4" /> {t.finance.newAccount}
              </Button>
              {accounts.length > 1 && (
                <Button size="sm" variant="secondary" onClick={() => { setErrMsg(null); setTransferModal(true); }}>
                  <ArrowLeftRight className="w-4 h-4" /> {t.finance.newTransfer}
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => { setErrMsg(null); setTxModal('EXPENSE'); }}>
                {t.finance.newExpense}
              </Button>
              <Button size="sm" onClick={() => { setErrMsg(null); setTxModal('INCOME'); }}>
                <Plus className="w-4 h-4" /> {t.finance.newIncome}
              </Button>
            </>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {accounts.map((a) => (
          <Card key={a.id} className="p-4">
            <div className="text-xs text-slate-400">{localizeStatus(a.type, locale)}</div>
            <div className="text-sm font-medium mt-0.5">{localizeSystemName(a.name, locale)}</div>
            <div className="text-lg font-semibold mt-2 tabular-nums">
              {formatCurrency(a.balance, a.currency || currency, numLocale)}
            </div>
          </Card>
        ))}
      </div>

      <Card className="p-4">
        <h2 className="text-sm font-semibold mb-3">{t.finance.ledgerTitle}</h2>
        {txs.length === 0 ? (
          <EmptyState title={t.finance.emptyTitle} description={t.finance.emptyDesc} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.common.date}</th>
                  <th className="py-2 px-3">{t.finance.account}</th>
                  <th className="py-2 px-3">{t.finance.type}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3">{t.common.notes}</th>
                  <th className="py-2 px-3 text-right">{t.pos.amount}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {txs.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2 px-3 text-slate-500">{new Date(tx.createdAt).toLocaleString(numLocale)}</td>
                    <td className="py-2 px-3">{localizeSystemName(tx.account.name, locale)}</td>
                    <td className="py-2 px-3">
                      <Badge color={tx.type === 'INCOME' || tx.type === 'TRANSFER_IN' ? 'emerald' : 'rose'}>
                        {localizeStatus(tx.type, locale)}
                      </Badge>
                    </td>
                    <td className="py-2 px-3">
                      <Badge>{localizeStatus(tx.status, locale)}</Badge>
                    </td>
                    <td className="py-2 px-3 text-slate-500 max-w-xs truncate">{tx.description || '—'}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-medium">
                      {formatCurrency(tx.amount, currency, numLocale)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(txModal)}
        onClose={() => setTxModal(null)}
        title={txModal === 'INCOME' ? t.finance.newIncome : t.finance.newExpense}
      >
        <form onSubmit={(e) => { e.preventDefault(); txMutation.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.finance.account}</label>
            <select
              value={activeFromId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
              ))}
            </select>
          </div>
          <Input label={t.pos.amount} type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          <Input label={t.common.notes} value={description} onChange={(e) => setDescription(e.target.value)} />
          {errMsg && <p className="text-xs text-rose-500">{resolveMessage(errMsg, t, tError)}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTxModal(null)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={txMutation.isPending}>{t.common.save}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={transferModal} onClose={() => setTransferModal(false)} title={t.finance.newTransfer}>
        <form onSubmit={(e) => { e.preventDefault(); transferMutation.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.finance.fromAccount}</label>
            <select
              value={activeFromId}
              onChange={(e) => setAccountId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.finance.toAccount}</label>
            <select
              value={toAccountId || accounts.find((a) => a.id !== activeFromId)?.id || ''}
              onChange={(e) => setToAccountId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              required
            >
              {accounts.filter((a) => a.id !== activeFromId).map((a) => (
                <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
              ))}
            </select>
          </div>
          <Input label={t.pos.amount} type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
          <Input label={t.common.notes} value={description} onChange={(e) => setDescription(e.target.value)} />
          {errMsg && <p className="text-xs text-rose-500">{resolveMessage(errMsg, t, tError)}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTransferModal(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={transferMutation.isPending}>{t.common.confirm}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={accountModal} onClose={() => setAccountModal(false)} title={t.finance.newAccount}>
        <form onSubmit={(e) => { e.preventDefault(); accountMutation.mutate(); }} className="space-y-3">
          <Input label={t.finance.accountName} value={accName} onChange={(e) => setAccName(e.target.value)} required />
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.finance.accountType}</label>
            <select
              value={accType}
              onChange={(e) => setAccType(e.target.value as 'CASH' | 'BANK' | 'PAYMENT_SYSTEM')}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="CASH">{localizeStatus('CASH', locale)}</option>
              <option value="BANK">{localizeStatus('BANK', locale)}</option>
              <option value="PAYMENT_SYSTEM">{localizeStatus('PAYMENT_SYSTEM', locale)}</option>
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAccountModal(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={accountMutation.isPending}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ManufacturingPage() {
  const { t, locale } = useAuth();
  const { data: orders = [] } = useQuery({
    queryKey: ['mfg-orders'],
    queryFn: () =>
      apiRequest<Array<{ id: string; orderNumber: string; status: string; plannedQty: string; completedQty: string; bom: { name: string } }>>(
        '/manufacturing/orders'
      ),
  });
  return (
    <div className="space-y-5">
      <PageHeader title={t.manufacturing.title} breadcrumbs={[t.common.appName, t.nav.manufacturing]} />
      <Card className="p-4">
        {orders.length === 0 ? (
          <EmptyState title={t.manufacturing.emptyTitle} description={t.manufacturing.emptyDesc} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.manufacturing.orderNumber}</th>
                <th className="py-2 px-3">{t.manufacturing.bomName}</th>
                <th className="py-2 px-3">{t.common.status}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.plannedQty}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="py-2 px-3 font-medium">{o.orderNumber}</td>
                  <td className="py-2 px-3">{o.bom.name}</td>
                  <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(o.status, locale)}</Badge></td>
                  <td className="py-2 px-3 text-right">{o.plannedQty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function EmployeesPage() {
  const { t, tError, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.IAM_MANAGE);
  const [open, setOpen] = useState(false);
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [position, setPosition] = useState('');
  const [roleId, setRoleId] = useState('');
  const [branchId, setBranchId] = useState('');
  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  const { data: employees = [] } = useQuery({
    queryKey: ['employees'],
    queryFn: () =>
      apiRequest<Array<{ id: string; position?: string; user: { fullName: string; email: string }; role: { name: string }; branch?: { name: string } | null }>>(
        '/employees'
      ),
  });

  const { data: roles = [] } = useQuery({
    queryKey: ['roles'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/roles'),
    enabled: canManage,
  });

  const { data: branches = [] } = useQuery({
    queryKey: ['branches'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/branches'),
    enabled: canManage,
  });

  const createEmp = useMutation({
    mutationFn: () =>
      apiRequest('/employees', {
        method: 'POST',
        body: JSON.stringify({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          phone: phone.trim() || undefined,
          position: position.trim() || undefined,
          roleId: roleId || roles[0]?.id,
          branchId: branchId || undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['employees'] });
      setOpen(false);
      setFullName('');
      setEmail('');
      setPassword('');
      setPhone('');
      setPosition('');
      setErrMsg(null);
    },
    onError: (err: unknown) => {
      setErrMsg(apiErrorMessage(err));
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.employees.title}
        breadcrumbs={[t.common.appName, t.nav.employees]}
        actions={
          canManage ? (
            <Button size="sm" onClick={() => { setErrMsg(null); setOpen(true); }}>
              <Plus className="w-4 h-4" /> {t.employees.newEmployee}
            </Button>
          ) : undefined
        }
      />
      <Card className="p-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.employees.fullName}</th>
                <th className="py-2 px-3">{t.employees.email}</th>
                <th className="py-2 px-3">{t.employees.role}</th>
                <th className="py-2 px-3">{t.employees.branch}</th>
                <th className="py-2 px-3">{t.employees.position}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {employees.map((e) => (
                <tr key={e.id}>
                  <td className="py-2 px-3 font-medium">{e.user.fullName}</td>
                  <td className="py-2 px-3 text-slate-500">{e.user.email}</td>
                  <td className="py-2 px-3">
                    <Badge color="indigo">{localizeRoleName(e.role.name, locale)}</Badge>
                  </td>
                  <td className="py-2 px-3">{e.branch ? localizeSystemName(e.branch.name, locale) : t.employees.allBranches}</td>
                  <td className="py-2 px-3">{e.position ? localizeRoleName(e.position, locale) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title={t.employees.newEmployee}>
        <form onSubmit={(e) => { e.preventDefault(); createEmp.mutate(); }} className="space-y-3">
          <Input label={t.employees.fullName} value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          <Input label={t.employees.email} type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <Input label={t.employees.password} type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.employees.role}</label>
              <select
                value={roleId || roles[0]?.id || ''}
                onChange={(e) => setRoleId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                required
              >
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>{localizeRoleName(r.name, locale)}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.employees.branch}</label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">{t.employees.allBranches}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{localizeSystemName(b.name, locale)}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.employees.phone} value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input label={t.employees.position} value={position} onChange={(e) => setPosition(e.target.value)} />
          </div>
          {errMsg && <p className="text-xs text-rose-500">{resolveMessage(errMsg, t, tError)}</p>}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={createEmp.isPending}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function IntegrationsPage() {
  const { t } = useAuth();
  const { data: integrations = [] } = useQuery({
    queryKey: ['integrations'],
    queryFn: () => apiRequest<Array<{ id: string; provider: string; name: string; isEnabled: boolean }>>('/integrations'),
  });
  const providers = ['MOYSKLAD', 'UZUM_MARKET', 'WILDBERRIES', 'OZON', 'TELEGRAM', 'PAYME', 'CLICK', 'ASL_BELGISI', 'DIDOX'];
  return (
    <div className="space-y-5">
      <PageHeader title={t.integrations.title} breadcrumbs={[t.common.appName, t.nav.integrations]} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {providers.map((p) => {
          const active = integrations.find((i) => i.provider === p);
          return (
            <Card key={p} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold">{p.replace(/_/g, ' ')}</div>
                <div className="text-xs text-slate-400">{active ? active.name : t.integrations.notConfigured}</div>
              </div>
              <Badge color={active?.isEnabled ? 'emerald' : 'slate'}>
                {active?.isEnabled ? t.integrations.active : t.integrations.disabled}
              </Badge>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

export function TasksPage() {
  const { t, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const canWrite = hasPermission(PERMISSIONS.CRM_WRITE);
  const canDelete = hasPermission(PERMISSIONS.CRM_DELETE);

  const [tab, setTab] = useState<'tasks' | 'interactions'>('tasks');
  const [statusFilter, setStatusFilter] = useState('');
  const [overdueOnly, setOverdueOnly] = useState(false);

  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [type, setType] = useState<'TASK' | 'CALL' | 'MEETING' | 'REMINDER' | 'FOLLOW_UP'>('TASK');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');
  const [dueDate, setDueDate] = useState('');
  const [customerId, setCustomerId] = useState('');

  const [intOpen, setIntOpen] = useState(false);
  const [intCustomerId, setIntCustomerId] = useState('');
  const [intChannel, setIntChannel] = useState<'CALL' | 'MEETING' | 'NOTE' | 'EMAIL' | 'SMS' | 'TELEGRAM'>('CALL');
  const [intSummary, setIntSummary] = useState('');

  const { data: tasks = [] } = useQuery({
    queryKey: ['tasks', statusFilter, overdueOnly],
    queryFn: () => {
      const p = new URLSearchParams();
      if (statusFilter) p.set('status', statusFilter);
      if (overdueOnly) p.set('overdue', 'true');
      return apiRequest<
        Array<{ id: string; title: string; type: string; status: string; priority: string; dueDate?: string; customerId?: string; createdAt: string }>
      >(`/tasks?${p.toString()}`);
    },
  });

  const { data: interactions = [] } = useQuery({
    queryKey: ['crm-interactions'],
    queryFn: () =>
      apiRequest<
        Array<{ id: string; channel: string; direction: string; summary: string; occurredAt: string; customer?: { id: string; name: string } | null }>
      >('/crm/interactions'),
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/customers'),
  });

  const createTask = useMutation({
    mutationFn: () =>
      apiRequest('/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: title.trim(),
          type,
          priority,
          dueDate: dueDate ? new Date(dueDate).toISOString() : undefined,
          customerId: customerId || undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['tasks'] });
      setOpen(false);
      setTitle('');
      setDueDate('');
      setCustomerId('');
    },
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) =>
      apiRequest(`/tasks/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });

  const deleteTask = useMutation({
    mutationFn: (id: string) => apiRequest(`/tasks/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['tasks'] }),
  });

  const createInteraction = useMutation({
    mutationFn: () =>
      apiRequest('/crm/interactions', {
        method: 'POST',
        body: JSON.stringify({
          customerId: intCustomerId || undefined,
          channel: intChannel,
          summary: intSummary.trim(),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-interactions'] });
      setIntOpen(false);
      setIntSummary('');
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.tasks.title}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.nav.tasks]}
        actions={
          canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => setIntOpen(true)}>
                <Plus className="w-4 h-4" /> {t.crm.logInteraction}
              </Button>
              <Button size="sm" onClick={() => setOpen(true)}>
                <Plus className="w-4 h-4" /> {t.tasks.newTask}
              </Button>
            </div>
          ) : undefined
        }
      />
      <CrmNavBar />

      <div className="flex flex-wrap gap-2 items-center justify-between">
        <div className="flex gap-2">
          <Button size="sm" variant={tab === 'tasks' ? 'primary' : 'secondary'} onClick={() => setTab('tasks')}>
            {t.crm.tasksTab} ({tasks.length})
          </Button>
          <Button size="sm" variant={tab === 'interactions' ? 'primary' : 'secondary'} onClick={() => setTab('interactions')}>
            {t.crm.interactionsTab} ({interactions.length})
          </Button>
        </div>
        {tab === 'tasks' && (
          <div className="flex flex-wrap gap-2 items-center">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
            >
              <option value="">{t.crm.allStatuses}</option>
              {(['TODO', 'IN_PROGRESS', 'DONE'] as const).map((s) => (
                <option key={s} value={s}>{localizeStatus(s, locale)}</option>
              ))}
            </select>
            <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer">
              <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
              <span>{t.crm.overdueOnly}</span>
            </label>
          </div>
        )}
      </div>

      {tab === 'tasks' ? (
        <Card className="p-4 overflow-x-auto">
          {tasks.length === 0 ? (
            <EmptyState
              title={t.common.noData}
              description={t.tasks.emptyDesc}
              action={canWrite ? <Button onClick={() => setOpen(true)}>{t.tasks.newTask}</Button> : undefined}
            />
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.tasks.taskTitle}</th>
                  <th className="py-2 px-3">{t.finance.type}</th>
                  <th className="py-2 px-3">{t.tasks.priority}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3">{t.tasks.dueDate}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {tasks.map((tk) => (
                  <tr key={tk.id}>
                    <td className="py-2 px-3 font-medium">{tk.title}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(tk.type || 'TASK', locale)}</Badge></td>
                    <td className="py-2 px-3"><Badge color={tk.priority === 'URGENT' || tk.priority === 'HIGH' ? 'rose' : 'slate'}>{localizeStatus(tk.priority, locale)}</Badge></td>
                    <td className="py-2 px-3"><Badge color={tk.status === 'DONE' ? 'emerald' : 'indigo'}>{localizeStatus(tk.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-slate-500">{tk.dueDate ? new Date(tk.dueDate).toLocaleDateString(numLocale) : new Date(tk.createdAt).toLocaleDateString(numLocale)}</td>
                    <td className="py-2 px-3 text-right">
                      <div className="inline-flex gap-1">
                        {canWrite && tk.status !== 'DONE' && (
                          <Button size="sm" variant="secondary" onClick={() => updateStatus.mutate({ id: tk.id, status: 'DONE' })}>
                            {localizeStatus('DONE', locale)}
                          </Button>
                        )}
                        {canDelete && (
                          <Button size="sm" variant="ghost" onClick={() => deleteTask.mutate(tk.id)}>
                            ×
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
      ) : (
        <Card className="p-4 space-y-2 text-xs">
          <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-700 dark:text-amber-300">
            {t.crm.providerNotConfiguredNotice}
          </div>
          {interactions.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.interactionsTab} />
          ) : (
            interactions.map((i) => (
              <div key={i.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between gap-2">
                <div>
                  <Badge color="indigo">{localizeStatus(i.channel, locale)}</Badge>{' '}
                  {i.customer && <span className="font-semibold text-indigo-600">{i.customer.name} — </span>}
                  <span>{i.summary}</span>
                </div>
                <span className="text-slate-400 whitespace-nowrap">{new Date(i.occurredAt).toLocaleString(numLocale)}</span>
              </div>
            ))
          )}
        </Card>
      )}

      <Modal open={open} onClose={() => setOpen(false)} title={t.tasks.newTask}>
        <form onSubmit={(e) => { e.preventDefault(); createTask.mutate(); }} className="space-y-3">
          <Input label={t.tasks.taskTitle} value={title} onChange={(e) => setTitle(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.finance.type}</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as typeof type)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {(['TASK', 'CALL', 'MEETING', 'REMINDER', 'FOLLOW_UP'] as const).map((tp) => (
                  <option key={tp} value={tp}>{localizeStatus(tp, locale)}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.tasks.priority}</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT')}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {(['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const).map((p) => (
                  <option key={p} value={p}>{localizeStatus(p, locale)}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.tasks.dueDate} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.crm.customersTab}</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">{t.pos.walkInCustomer}</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={createTask.isPending}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={intOpen} onClose={() => setIntOpen(false)} title={t.crm.logInteraction}>
        <form onSubmit={(e) => { e.preventDefault(); createInteraction.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.crm.customersTab}</label>
            <select
              value={intCustomerId}
              onChange={(e) => setIntCustomerId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="">{t.pos.walkInCustomer}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <select
            value={intChannel}
            onChange={(e) => setIntChannel(e.target.value as typeof intChannel)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            {(['CALL', 'MEETING', 'NOTE', 'EMAIL', 'SMS', 'TELEGRAM'] as const).map((ch) => (
              <option key={ch} value={ch}>{localizeStatus(ch, locale)}</option>
            ))}
          </select>
          <Input label={t.crm.summary} value={intSummary} onChange={(e) => setIntSummary(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setIntOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function DocumentsPage() {
  const { t, locale, profile } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const { data: salesOrders = [] } = useQuery({
    queryKey: ['customer-orders'],
    queryFn: () => apiRequest<Array<{ id: string; orderNumber: string; status: string; totalAmount: string; createdAt: string }>>('/customer-orders'),
  });
  const { data: purchaseOrders = [] } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => apiRequest<Array<{ id: string; orderNumber: string; status: string; totalAmount: string; createdAt: string }>>('/purchase-orders'),
  });
  const { data: posSales = [] } = useQuery({
    queryKey: ['doc-pos-sales'],
    queryFn: () => apiRequest<Array<{ id: string; receiptNumber: string; status: string; totalAmount: string; createdAt: string }>>('/pos/sales?limit=25'),
  });

  const rows = [
    ...salesOrders.map((o) => ({ id: o.id, num: o.orderNumber, type: t.sales.orders, status: o.status, total: o.totalAmount, date: o.createdAt, to: `/sales/orders/${o.id}` })),
    ...purchaseOrders.map((p) => ({ id: p.id, num: p.orderNumber, type: t.procurement.orders, status: p.status, total: p.totalAmount, date: p.createdAt, to: `/purchases/orders/${p.id}` })),
    ...posSales.map((s) => ({ id: s.id, num: s.receiptNumber, type: t.nav.pos, status: s.status, total: s.totalAmount, date: s.createdAt, to: '/pos' })),
  ].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return (
    <div className="space-y-5">
      <PageHeader title={t.documents.title} breadcrumbs={[t.common.appName, t.nav.documents]} />
      <Card className="p-4">
        <p className="text-xs text-slate-400 mb-3">{t.documents.subtitle}</p>
        {rows.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.documents.subtitle} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.documents.docNumber}</th>
                <th className="py-2 px-3">{t.documents.docType}</th>
                <th className="py-2 px-3">{t.common.status}</th>
                <th className="py-2 px-3">{t.common.date}</th>
                <th className="py-2 px-3 text-right">{t.common.total}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {rows.map((r) => (
                <tr key={`${r.type}-${r.id}`} onClick={() => navigate(r.to)} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2 px-3 font-medium">{r.num}</td>
                  <td className="py-2 px-3">{r.type}</td>
                  <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(r.status, locale)}</Badge></td>
                  <td className="py-2 px-3 text-slate-500">{new Date(r.date).toLocaleDateString(numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.total, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function OrgSettingsPage() {
  const { t, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const canManage = hasPermission(PERMISSIONS.ORG_MANAGE);
  const [branchModal, setBranchModal] = useState(false);
  const [branchName, setBranchName] = useState('');
  const [branchCode, setBranchCode] = useState('');

  const { data: org } = useQuery({
    queryKey: ['organization'],
    queryFn: () =>
      apiRequest<{
        id: string;
        name: string;
        defaultCurrency: string;
        allowNegativeStock: boolean;
        branches: Array<{ id: string; name: string; code: string }>;
      }>('/organization'),
  });

  const toggleNegativeStock = useMutation({
    mutationFn: (nextVal: boolean) =>
      apiRequest('/organization', { method: 'PATCH', body: JSON.stringify({ allowNegativeStock: nextVal }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['organization'] }),
  });

  const createBranch = useMutation({
    mutationFn: () =>
      apiRequest('/branches', { method: 'POST', body: JSON.stringify({ name: branchName.trim(), code: branchCode.trim() }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['organization'] });
      qc.invalidateQueries({ queryKey: ['branches'] });
      setBranchModal(false);
      setBranchName('');
      setBranchCode('');
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.settings.title}
        breadcrumbs={[t.common.appName, t.nav.settings]}
        actions={
          canManage ? (
            <Button size="sm" onClick={() => setBranchModal(true)}>
              <Plus className="w-4 h-4" /> {t.settings.newBranch}
            </Button>
          ) : undefined
        }
      />
      {org && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <Card className="p-5 space-y-3 text-xs">
            <h2 className="text-sm font-semibold">{t.settings.orgTab}</h2>
            <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-400">{t.auth.orgName}</span>
              <span className="font-medium">{org.name}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-400">{t.common.currency}</span>
              <Badge color="indigo">{org.defaultCurrency}</Badge>
            </div>
            <label className="flex items-center justify-between py-1 cursor-pointer">
              <span className="text-slate-600 dark:text-slate-300">{t.settings.allowNegativeStock}</span>
              <input
                type="checkbox"
                checked={org.allowNegativeStock}
                disabled={!canManage || toggleNegativeStock.isPending}
                onChange={(e) => toggleNegativeStock.mutate(e.target.checked)}
              />
            </label>
          </Card>

          <Card className="p-5 space-y-3 text-xs">
            <h2 className="text-sm font-semibold">{t.settings.branchesTab} ({org.branches.length})</h2>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {org.branches.map((b) => (
                <div key={b.id} className="py-2 flex justify-between">
                  <span className="font-medium">{localizeSystemName(b.name, locale)}</span>
                  <span className="text-slate-400">{b.code}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      <Modal open={branchModal} onClose={() => setBranchModal(false)} title={t.settings.newBranch}>
        <form onSubmit={(e) => { e.preventDefault(); createBranch.mutate(); }} className="space-y-3">
          <Input label={t.common.name} value={branchName} onChange={(e) => setBranchName(e.target.value)} required />
          <Input label={t.common.code} placeholder="BR-02" value={branchCode} onChange={(e) => setBranchCode(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setBranchModal(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={createBranch.isPending}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function GenericModulePage({ title, description }: { title: string; description: string }) {
  return (
    <div className="space-y-5">
      <PageHeader title={title} breadcrumbs={['Ombor.uz', title]} />
      <Card className="p-6">
        <EmptyState title={title} description={description} />
      </Card>
    </div>
  );
}
