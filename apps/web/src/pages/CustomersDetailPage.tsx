import React, { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  ArrowLeft,
  Award,
  Check,
  Download,
  Edit3,
  GitMerge,
  MessageSquarePlus,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatCurrency, localizeStatus, PERMISSIONS } from '@ombor/shared';
import { apiRequest, getAccessToken } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { CrmNavBar } from '../components/CrmNavBar';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

interface CustomerRow {
  id: string;
  name: string;
  legalName?: string | null;
  type: 'INDIVIDUAL' | 'COMPANY';
  phone?: string | null;
  phoneE164?: string | null;
  email?: string | null;
  inn?: string | null;
  address?: string | null;
  groupName?: string | null;
  tags?: string[];
  rfmSegment?: string | null;
  rfmScore?: string | null;
  loyaltyPoints: string;
  debtBalance: string;
  totalSpent: string;
  ordersCount: number;
  creditLimit?: string | null;
  paymentTerms?: string | null;
  telegramHandle?: string | null;
  notes?: string | null;
  isArchived: boolean;
}

export function CustomersListPage() {
  const { t, tError, locale, profile, hasPermission } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const canWrite = hasPermission(PERMISSIONS.CRM_WRITE);
  const canDelete = hasPermission(PERMISSIONS.CRM_DELETE);
  const canExport = hasPermission(PERMISSIONS.CRM_EXPORT);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [rfmFilter, setRfmFilter] = useState('');
  const [debtFilter, setDebtFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [legalName, setLegalName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [type, setType] = useState<'INDIVIDUAL' | 'COMPANY'>('INDIVIDUAL');
  const [inn, setInn] = useState('');
  const [address, setAddress] = useState('');
  const [groupName, setGroupName] = useState('');
  const [tagsText, setTagsText] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [telegramHandle, setTelegramHandle] = useState('');
  const [notes, setNotes] = useState('');
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [dupErr, setDupErr] = useState(false);
  const [formErr, setFormErr] = useState<ReactiveMessage | null>(null);

  const [mergeOpen, setMergeOpen] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [mergeErr, setMergeErr] = useState<ReactiveMessage | null>(null);

  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importResult, setImportResult] = useState<{ createdCount: number; skippedDuplicates: number } | null>(null);

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ['customers', search, typeFilter, rfmFilter, debtFilter, showArchived],
    queryFn: () => {
      const p = new URLSearchParams();
      if (search.trim()) p.set('search', search.trim());
      if (typeFilter) p.set('type', typeFilter);
      if (rfmFilter) p.set('rfmSegment', rfmFilter);
      if (debtFilter) p.set('hasDebt', debtFilter);
      p.set('archived', showArchived ? 'true' : 'false');
      return apiRequest<CustomerRow[]>(`/customers?${p.toString()}`);
    },
  });

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setLegalName('');
    setPhone('');
    setEmail('');
    setType('INDIVIDUAL');
    setInn('');
    setAddress('');
    setGroupName('');
    setTagsText('');
    setCreditLimit('');
    setTelegramHandle('');
    setNotes('');
    setAllowDuplicate(false);
    setDupErr(false);
    setFormErr(null);
  };

  const openEdit = (c: CustomerRow) => {
    setEditingId(c.id);
    setName(c.name);
    setLegalName(c.legalName || '');
    setPhone(c.phone || '');
    setEmail(c.email || '');
    setType(c.type);
    setInn(c.inn || '');
    setAddress(c.address || '');
    setGroupName(c.groupName || '');
    setTagsText((c.tags ?? []).join(', '));
    setCreditLimit(c.creditLimit ? String(Number(c.creditLimit)) : '');
    setTelegramHandle(c.telegramHandle || '');
    setNotes(c.notes || '');
    setAllowDuplicate(false);
    setDupErr(false);
    setFormErr(null);
    setFormOpen(true);
  };

  const saveCustomer = useMutation({
    mutationFn: (overrideDup?: boolean) => {
      const payload = {
        type,
        name: name.trim(),
        legalName: legalName.trim() || undefined,
        phone: phone.trim() || undefined,
        email: email.trim() || undefined,
        inn: inn.trim() || undefined,
        address: address.trim() || undefined,
        groupName: groupName.trim() || undefined,
        tags: tagsText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        creditLimit: creditLimit ? Number(creditLimit) : undefined,
        telegramHandle: telegramHandle.trim() || undefined,
        notes: notes.trim() || undefined,
        allowDuplicate: overrideDup ?? allowDuplicate,
      };
      if (editingId) {
        return apiRequest(`/customers/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      }
      return apiRequest('/customers', { method: 'POST', body: JSON.stringify(payload) });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['pos-customers'] });
      setFormOpen(false);
      resetForm();
    },
    onError: (err: unknown) => {
      const msg = apiErrorMessage(err);
      setFormErr(msg);
      const code = (err as { code?: string })?.code;
      setDupErr(code === 'DUPLICATE_CUSTOMER');
    },
  });

  const archiveMutation = useMutation({
    mutationFn: ({ id, isArchived }: { id: string; isArchived: boolean }) =>
      apiRequest(`/customers/${id}/archive`, { method: 'POST', body: JSON.stringify({ isArchived }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['pos-customers'] });
    },
  });

  const mergeMutation = useMutation({
    mutationFn: () =>
      apiRequest('/customers/merge', {
        method: 'POST',
        body: JSON.stringify({ sourceId, targetId }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['pos-customers'] });
      setMergeOpen(false);
      setMergeErr(null);
    },
    onError: (err) => setMergeErr(apiErrorMessage(err)),
  });

  const importMutation = useMutation({
    mutationFn: () => {
      const lines = importText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const rows = lines.map((line) => {
        const parts = line.split(/[;,]/).map((p) => p.trim());
        const rowType = parts[2]?.toUpperCase() === 'COMPANY' ? 'COMPANY' : 'INDIVIDUAL';
        return {
          name: parts[0] || '',
          phone: parts[1] || undefined,
          type: rowType as 'INDIVIDUAL' | 'COMPANY',
          inn: parts[3] || undefined,
        };
      });
      return apiRequest<{ createdCount: number; skippedDuplicates: number }>('/customers/import', {
        method: 'POST',
        body: JSON.stringify({ rows, skipDuplicates: true }),
      });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      setImportResult(res);
    },
  });

  const handleExport = async () => {
    const token = getAccessToken();
    const res = await fetch('/api/v1/customers/export', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'customers.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.sales.customersTitle}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.nav.customers]}
        actions={
          <div className="flex flex-wrap gap-2">
            {canExport && (
              <Button size="sm" variant="secondary" onClick={handleExport}>
                <Download className="w-4 h-4" /> {t.crm.exportCsv}
              </Button>
            )}
            {canWrite && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setImportResult(null);
                  setImportOpen(true);
                }}
              >
                <Upload className="w-4 h-4" /> {t.crm.importCsv}
              </Button>
            )}
            {canDelete && customers.length >= 2 && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSourceId(customers[1]?.id || '');
                  setTargetId(customers[0]?.id || '');
                  setMergeErr(null);
                  setMergeOpen(true);
                }}
              >
                <GitMerge className="w-4 h-4" /> {t.crm.mergeCustomers}
              </Button>
            )}
            {canWrite && (
              <Button
                size="sm"
                onClick={() => {
                  resetForm();
                  setFormOpen(true);
                }}
              >
                <Plus className="w-4 h-4" /> {t.sales.newCustomer}
              </Button>
            )}
          </div>
        }
      />
      <CrmNavBar />

      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap gap-2.5 items-center">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.common.search}
              className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">{t.sales.customerType}</option>
            <option value="INDIVIDUAL">{t.sales.individual}</option>
            <option value="COMPANY">{t.sales.company}</option>
          </select>
          <select
            value={rfmFilter}
            onChange={(e) => setRfmFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">{t.crm.allSegments}</option>
            {[
              'CHAMPIONS',
              'LOYAL_CUSTOMERS',
              'POTENTIAL_LOYALISTS',
              'NEW_CUSTOMERS',
              'PROMISING',
              'NEED_ATTENTION',
              'AT_RISK',
              'CANNOT_LOSE_THEM',
              'HIBERNATING',
              'LOST',
            ].map((seg) => (
              <option key={seg} value={seg}>
                {localizeStatus(seg, locale)}
              </option>
            ))}
          </select>
          <select
            value={debtFilter}
            onChange={(e) => setDebtFilter(e.target.value)}
            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">{t.crm.allStatuses}</option>
            <option value="true">{t.crm.withDebtOnly}</option>
          </select>
          <label className="inline-flex items-center gap-1.5 text-xs cursor-pointer ml-auto">
            <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
            <span>{t.crm.showArchived}</span>
          </label>
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">{t.common.loading}</div>
        ) : customers.length === 0 ? (
          <EmptyState
            title={t.common.noData}
            description={t.sales.customersTitle}
            action={
              canWrite ? (
                <Button onClick={() => setFormOpen(true)}>{t.sales.newCustomer}</Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.common.name}</th>
                  <th className="py-2 px-3">{t.sales.customerType}</th>
                  <th className="py-2 px-3">{t.wms.contactPhone}</th>
                  <th className="py-2 px-3">{t.crm.segment}</th>
                  <th className="py-2 px-3 text-right">{t.crm.bonusBalance}</th>
                  <th className="py-2 px-3 text-right">{t.sales.debtBalance}</th>
                  <th className="py-2 px-3 text-right">{t.sales.totalSpent}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 font-medium">
                      <button onClick={() => navigate(`/customers/${c.id}`)} className="text-indigo-600 hover:underline text-left">
                        {c.name}
                      </button>
                      {c.groupName && <span className="ml-1.5 text-[10px] text-slate-400">({c.groupName})</span>}
                    </td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(c.type, locale)}</Badge></td>
                    <td className="py-2 px-3 text-slate-500">{c.phoneE164 || c.phone || '—'}</td>
                    <td className="py-2 px-3">
                      {c.rfmSegment ? (
                        <Badge color={c.rfmSegment === 'CHAMPIONS' ? 'emerald' : 'indigo'}>
                          {localizeStatus(c.rfmSegment, locale)}
                        </Badge>
                      ) : '—'}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-emerald-600 font-medium">
                      {Number(c.loyaltyPoints).toLocaleString(numLocale)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums text-amber-600 font-medium">
                      {formatCurrency(c.debtBalance, currency, numLocale)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(c.totalSpent, currency, numLocale)}</td>
                    <td className="py-2 px-3 text-right">
                      <div className="inline-flex gap-1">
                        {canWrite && (
                          <Button size="sm" variant="ghost" onClick={() => openEdit(c)}>
                            <Edit3 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {canDelete && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => archiveMutation.mutate({ id: c.id, isArchived: !c.isArchived })}
                            title={c.isArchived ? t.crm.restoreCustomer : t.crm.archiveCustomer}
                          >
                            {c.isArchived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5 text-rose-500" />}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={formOpen} onClose={() => setFormOpen(false)} title={editingId ? t.common.edit : t.sales.newCustomer}>
        <form onSubmit={(e) => { e.preventDefault(); saveCustomer.mutate(undefined); }} className="space-y-3">
          {formErr && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 space-y-2">
              <div>{resolveMessage(formErr, t, tError)}</div>
              {dupErr && (
                <Button type="button" size="sm" variant="secondary" onClick={() => saveCustomer.mutate(true)}>
                  {t.crm.allowDuplicate}
                </Button>
              )}
            </div>
          )}
          <Input label={t.common.name} value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.sales.customerType}</label>
              <select
                value={type}
                onChange={(e) => setType(e.target.value as typeof type)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="INDIVIDUAL">{t.sales.individual}</option>
                <option value="COMPANY">{t.sales.company}</option>
              </select>
            </div>
            <Input label={t.procurement.inn} value={inn} onChange={(e) => setInn(e.target.value)} />
          </div>
          {type === 'COMPANY' && (
            <Input label={t.crm.legalName} value={legalName} onChange={(e) => setLegalName(e.target.value)} />
          )}
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.wms.contactPhone} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+998901234567" />
            <Input label={t.crm.email} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.crm.group} value={groupName} onChange={(e) => setGroupName(e.target.value)} />
            <Input label={t.crm.creditLimit} type="number" min="0" value={creditLimit} onChange={(e) => setCreditLimit(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.crm.telegram} value={telegramHandle} onChange={(e) => setTelegramHandle(e.target.value)} />
            <Input label={t.crm.tags} value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
          </div>
          <Input label={t.crm.address} value={address} onChange={(e) => setAddress(e.target.value)} />
          <Input label={t.common.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setFormOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={saveCustomer.isPending}>{t.common.save}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={mergeOpen} onClose={() => setMergeOpen(false)} title={t.crm.mergeCustomers}>
        <form onSubmit={(e) => { e.preventDefault(); mergeMutation.mutate(); }} className="space-y-3">
          {mergeErr && (
            <div className="p-2 rounded bg-rose-50 text-xs text-rose-700">{resolveMessage(mergeErr, t, tError)}</div>
          )}
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.crm.sourceCustomer}</label>
            <select
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.phoneE164 || c.phone || '—'})</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.crm.targetCustomer}</label>
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.phoneE164 || c.phone || '—'})</option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setMergeOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={mergeMutation.isPending}>{t.crm.mergeConfirm}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={t.crm.importCsv}>
        <form onSubmit={(e) => { e.preventDefault(); importMutation.mutate(); }} className="space-y-3">
          <div className="text-xs text-slate-500">{t.crm.importHint}</div>
          <textarea
            rows={5}
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            placeholder="Ali Valiyev, +998901112233, INDIVIDUAL&#10;Mega Savdo MCHJ, 998712001122, COMPANY, 301234567"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
            required
          />
          {importResult && (
            <div className="p-2 rounded bg-emerald-50 text-xs text-emerald-700">
              {importResult.createdCount} / {importResult.skippedDuplicates}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setImportOpen(false)}>{t.common.close}</Button>
            <Button type="submit" disabled={importMutation.isPending}>{t.crm.importCsv}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

type Tab360Key =
  | 'overview'
  | 'salesHistory'
  | 'orders'
  | 'payments'
  | 'debt'
  | 'returns'
  | 'loyalty'
  | 'interactions'
  | 'tasks'
  | 'meetings'
  | 'documents'
  | 'notes';

export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { t, tError, locale, profile, hasPermission } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const canWrite = hasPermission(PERMISSIONS.CRM_WRITE);
  const canLoyalty = hasPermission(PERMISSIONS.CRM_LOYALTY_MANAGE);

  const [tab, setTab] = useState<Tab360Key>('overview');
  const [contactOpen, setContactOpen] = useState(false);
  const [cName, setCName] = useState('');
  const [cPos, setCPos] = useState('');
  const [cPhone, setCPhone] = useState('');

  const [addrOpen, setAddrOpen] = useState(false);
  const [aLabel, setALabel] = useState<'DELIVERY' | 'LEGAL' | 'BILLING' | 'OFFICE'>('DELIVERY');
  const [aLine, setALine] = useState('');

  const [docOpen, setDocOpen] = useState(false);
  const [dTitle, setDTitle] = useState('');
  const [dFile, setDFile] = useState('');

  const [intOpen, setIntOpen] = useState(false);
  const [intChannel, setIntChannel] = useState<'CALL' | 'MEETING' | 'NOTE' | 'EMAIL' | 'SMS' | 'TELEGRAM'>('CALL');
  const [intDir, setIntDir] = useState<'OUTBOUND' | 'INBOUND' | 'INTERNAL'>('OUTBOUND');
  const [intSummary, setIntSummary] = useState('');

  const [taskOpen, setTaskOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskPriority, setTaskPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');

  const [adjOpen, setAdjOpen] = useState(false);
  const [adjDelta, setAdjDelta] = useState('');
  const [adjNotes, setAdjNotes] = useState('');
  const [notesDraft, setNotesDraft] = useState('');
  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  const { data: profile360 } = useQuery({
    queryKey: ['customer-360', id],
    queryFn: async () => {
      const res = await apiRequest<{
        customer: CustomerRow & {
          contacts: Array<{ id: string; name: string; position?: string; phone?: string; isPrimary: boolean }>;
          addresses: Array<{ id: string; label: string; address: string; isDefault: boolean }>;
          documents: Array<{ id: string; title: string; fileName: string; createdAt: string }>;
          orders: Array<{ id: string; orderNumber: string; status: string; totalAmount: string; createdAt: string }>;
          invoices: Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string; paidAmount: string; createdAt: string }>;
          payments: Array<{ id: string; paymentNumber: string; method: string; amount: string; createdAt: string }>;
          returns: Array<{ id: string; returnNumber: string; status: string; totalAmount: string; createdAt: string }>;
          posSales: Array<{ id: string; receiptNumber: string; status: string; totalAmount: string; returnedAmount: string; createdAt: string }>;
          interactions: Array<{ id: string; channel: string; direction: string; summary: string; occurredAt: string }>;
          loyaltyTransactions: Array<{ id: string; type: string; points: string; balanceAfter: string; sourceDocumentNumber?: string; notes?: string; createdAt: string }>;
        };
        tasks: Array<{ id: string; title: string; type: string; status: string; priority: string; dueDate?: string; createdAt: string }>;
        metrics: {
          totalPurchases: string;
          netRevenue: string;
          averageCheck: string;
          purchaseCount: number;
          lastPurchaseAt?: string | null;
          returnsTotal: string;
          debtBalance: string;
          creditLimit?: string | null;
          creditUtilizationPercent: string;
          loyaltyPoints: string;
          rfmSegment?: string | null;
          rfmScore?: string | null;
        };
        timeline: Array<{ id: string; kind: string; title: string; status: string; amount?: string; date: string; meta?: string }>;
      }>(`/customers/${id}/360`);
      setNotesDraft(res.customer.notes || '');
      return res;
    },
    enabled: Boolean(id),
  });

  const invalidate360 = () => {
    qc.invalidateQueries({ queryKey: ['customer-360', id] });
    qc.invalidateQueries({ queryKey: ['customers'] });
  };

  const addContact = useMutation({
    mutationFn: () =>
      apiRequest(`/customers/${id}/contacts`, {
        method: 'POST',
        body: JSON.stringify({ name: cName.trim(), position: cPos.trim() || undefined, phone: cPhone.trim() || undefined }),
      }),
    onSuccess: () => {
      invalidate360();
      setContactOpen(false);
      setCName('');
      setCPos('');
      setCPhone('');
    },
  });

  const deleteContact = useMutation({
    mutationFn: (contactId: string) => apiRequest(`/customers/${id}/contacts/${contactId}`, { method: 'DELETE' }),
    onSuccess: invalidate360,
  });

  const addAddress = useMutation({
    mutationFn: () =>
      apiRequest(`/customers/${id}/addresses`, {
        method: 'POST',
        body: JSON.stringify({ label: aLabel, address: aLine.trim() }),
      }),
    onSuccess: () => {
      invalidate360();
      setAddrOpen(false);
      setALine('');
    },
  });

  const addDocument = useMutation({
    mutationFn: () =>
      apiRequest(`/customers/${id}/documents`, {
        method: 'POST',
        body: JSON.stringify({ title: dTitle.trim(), fileName: dFile.trim() }),
      }),
    onSuccess: () => {
      invalidate360();
      setDocOpen(false);
      setDTitle('');
      setDFile('');
    },
  });

  const logInteraction = useMutation({
    mutationFn: () =>
      apiRequest('/crm/interactions', {
        method: 'POST',
        body: JSON.stringify({
          customerId: id,
          channel: intChannel,
          direction: intDir,
          summary: intSummary.trim(),
        }),
      }),
    onSuccess: () => {
      invalidate360();
      setIntOpen(false);
      setIntSummary('');
    },
  });

  const addTask = useMutation({
    mutationFn: () =>
      apiRequest('/tasks', {
        method: 'POST',
        body: JSON.stringify({ customerId: id, title: taskTitle.trim(), priority: taskPriority }),
      }),
    onSuccess: () => {
      invalidate360();
      qc.invalidateQueries({ queryKey: ['tasks'] });
      setTaskOpen(false);
      setTaskTitle('');
    },
  });

  const markTaskDone = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/tasks/${taskId}`, { method: 'PATCH', body: JSON.stringify({ status: 'DONE' }) }),
    onSuccess: invalidate360,
  });

  const adjustPoints = useMutation({
    mutationFn: () =>
      apiRequest(`/crm/customers/${id}/loyalty/adjust`, {
        method: 'POST',
        body: JSON.stringify({ pointsDelta: Number(adjDelta), notes: adjNotes.trim() }),
      }),
    onSuccess: () => {
      invalidate360();
      setAdjOpen(false);
      setAdjDelta('');
      setAdjNotes('');
      setErrMsg(null);
    },
    onError: (err) => setErrMsg(apiErrorMessage(err)),
  });

  const saveNotes = useMutation({
    mutationFn: () =>
      apiRequest(`/customers/${id}`, { method: 'PATCH', body: JSON.stringify({ notes: notesDraft }) }),
    onSuccess: invalidate360,
  });

  if (!profile360) return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;
  const { customer, metrics, timeline, tasks } = profile360;

  const tabs: Array<{ key: Tab360Key; label: string }> = [
    { key: 'overview', label: t.crm.overviewTab },
    { key: 'salesHistory', label: t.crm.salesHistoryTab },
    { key: 'orders', label: t.crm.ordersTab },
    { key: 'payments', label: t.crm.paymentsTab },
    { key: 'debt', label: t.crm.debtTab },
    { key: 'returns', label: t.crm.returnsTab },
    { key: 'loyalty', label: t.crm.loyaltyHistoryTab },
    { key: 'interactions', label: t.crm.interactionsTab },
    { key: 'tasks', label: t.crm.tasksTab },
    { key: 'meetings', label: t.crm.meetingsTab },
    { key: 'documents', label: t.crm.documentsTab },
    { key: 'notes', label: t.crm.notesTab },
  ];

  const meetingsList = customer.interactions.filter((i) => i.channel === 'MEETING');

  return (
    <div className="space-y-5">
      <PageHeader
        title={customer.name}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.nav.customers, customer.name]}
        actions={
          <div className="flex flex-wrap gap-2">
            {canWrite && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setIntOpen(true)}>
                  <MessageSquarePlus className="w-4 h-4" /> {t.crm.logInteraction}
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setTaskOpen(true)}>
                  <Plus className="w-4 h-4" /> {t.tasks.newTask}
                </Button>
              </>
            )}
            {canLoyalty && (
              <Button size="sm" variant="secondary" onClick={() => setAdjOpen(true)}>
                <Award className="w-4 h-4" /> {t.crm.adjustPoints}
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => navigate('/customers')}>
              <ArrowLeft className="w-4 h-4" /> {t.common.back}
            </Button>
          </div>
        }
      />
      <CrmNavBar />

      {errMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-xs text-rose-700">
          {resolveMessage(errMsg, t, tError)}
        </div>
      )}

      {/* 360 KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-500">{t.crm.totalPurchases}</div>
          <div className="text-base font-bold tabular-nums">{formatCurrency(metrics.totalPurchases, currency, numLocale)}</div>
          <div className="text-[11px] text-slate-400">{t.crm.purchaseCount}: {metrics.purchaseCount}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-500">{t.crm.netRevenue}</div>
          <div className="text-base font-bold tabular-nums text-indigo-600">{formatCurrency(metrics.netRevenue, currency, numLocale)}</div>
          <div className="text-[11px] text-slate-400">{t.crm.averageCheck}: {formatCurrency(metrics.averageCheck, currency, numLocale)}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-500">{t.crm.debtBalance}</div>
          <div className="text-base font-bold tabular-nums text-amber-600">{formatCurrency(metrics.debtBalance, currency, numLocale)}</div>
          <div className="text-[11px] text-rose-500">{t.crm.returnsTotal}: {formatCurrency(metrics.returnsTotal, currency, numLocale)}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-500">{t.crm.bonusBalance}</div>
          <div className="text-base font-bold tabular-nums text-emerald-600">{Number(metrics.loyaltyPoints).toLocaleString(numLocale)}</div>
          <div className="text-[11px] text-slate-400">
            {t.crm.lastPurchaseDate}: {metrics.lastPurchaseAt ? new Date(metrics.lastPurchaseAt).toLocaleDateString(numLocale) : '—'}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-500">{t.crm.segment}</div>
          <div className="pt-1">
            <Badge color={metrics.rfmSegment === 'CHAMPIONS' ? 'emerald' : 'indigo'}>
              {localizeStatus(metrics.rfmSegment || 'UNASSIGNED', locale)}
            </Badge>
            {metrics.rfmScore && <span className="ml-2 text-xs font-mono text-slate-500">{metrics.rfmScore}</span>}
          </div>
        </Card>
      </div>

      {/* 12 Tabs Bar */}
      <div className="flex gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800">
        {tabs.map((tb) => (
          <button
            key={tb.key}
            onClick={() => setTab(tb.key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap transition-colors ${
              tab === tb.key
                ? 'bg-indigo-600 text-white'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {tb.label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-2.5 text-xs">
            <h3 className="text-sm font-semibold">{t.crm.overviewTab}</h3>
            <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-400">{t.sales.customerType}</span>
              <Badge>{localizeStatus(customer.type, locale)}</Badge>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-400">{t.crm.phoneE164}</span>
              <span>{customer.phoneE164 || customer.phone || '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-400">{t.crm.email}</span>
              <span>{customer.email || '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-400">{t.procurement.inn}</span>
              <span>{customer.inn || '—'}</span>
            </div>
            <div className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
              <span className="text-slate-400">{t.crm.address}</span>
              <span>{customer.address || '—'}</span>
            </div>
            <div className="flex justify-between py-1">
              <span className="text-slate-400">{t.crm.group}</span>
              <span>{customer.groupName || '—'}</span>
            </div>
          </Card>

          <Card className="p-4 space-y-3 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-semibold">{t.crm.contacts}</h3>
              {canWrite && (
                <Button size="sm" variant="secondary" onClick={() => setContactOpen(true)}>
                  <Plus className="w-3.5 h-3.5" /> {t.crm.addContact}
                </Button>
              )}
            </div>
            {customer.contacts.length === 0 ? (
              <div className="text-slate-400">{t.common.noData}</div>
            ) : (
              customer.contacts.map((ct) => (
                <div key={ct.id} className="flex justify-between items-center py-1.5 border-b border-slate-100 dark:border-slate-800">
                  <div>
                    <div className="font-medium">{ct.name} {ct.position ? `(${ct.position})` : ''}</div>
                    <div className="text-slate-400">{ct.phone || '—'}</div>
                  </div>
                  {canWrite && (
                    <Button size="sm" variant="ghost" onClick={() => deleteContact.mutate(ct.id)}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                    </Button>
                  )}
                </div>
              ))
            )}
            <div className="flex justify-between items-center pt-2">
              <h3 className="text-sm font-semibold">{t.crm.addresses}</h3>
              {canWrite && (
                <Button size="sm" variant="secondary" onClick={() => setAddrOpen(true)}>
                  <Plus className="w-3.5 h-3.5" /> {t.crm.addAddress}
                </Button>
              )}
            </div>
            {customer.addresses.map((ad) => (
              <div key={ad.id} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <Badge>{localizeStatus(ad.label, locale)}</Badge>
                <span>{ad.address}</span>
              </div>
            ))}
          </Card>

          <Card className="p-4 lg:col-span-2 space-y-2 text-xs">
            <h3 className="text-sm font-semibold">{t.crm.timelineTab}</h3>
            {timeline.length === 0 ? (
              <div className="text-slate-400 py-3">{t.common.noData}</div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {timeline.slice(0, 20).map((ev) => (
                  <div key={`${ev.kind}-${ev.id}`} className="py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <Badge color="indigo">{localizeStatus(ev.kind.replace('INTERACTION_', ''), locale)}</Badge>
                      <span className="font-medium">{ev.title}</span>
                      <Badge>{localizeStatus(ev.status, locale)}</Badge>
                    </div>
                    <div className="flex items-center gap-3 tabular-nums text-slate-500">
                      {ev.amount && <span className="font-semibold text-slate-800 dark:text-slate-200">{ev.amount}</span>}
                      <span>{new Date(ev.date).toLocaleString(numLocale)}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'salesHistory' && (
        <Card className="p-4 text-xs overflow-x-auto">
          {customer.posSales.length === 0 && customer.invoices.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.salesHistoryTab} />
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.documents.docNumber}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3">{t.common.date}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {customer.posSales.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 px-3 font-medium">{s.receiptNumber}</td>
                    <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(s.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-slate-500">{new Date(s.createdAt).toLocaleString(numLocale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(s.totalAmount, currency, numLocale)}</td>
                  </tr>
                ))}
                {customer.invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="py-2 px-3 font-medium">{i.invoiceNumber}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(i.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-slate-500">{new Date(i.createdAt).toLocaleString(numLocale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.totalAmount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'orders' && (
        <Card className="p-4 text-xs overflow-x-auto">
          {customer.orders.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.ordersTab} />
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.documents.docNumber}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {customer.orders.map((o) => (
                  <tr key={o.id} className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40" onClick={() => navigate(`/sales/orders/${o.id}`)}>
                    <td className="py-2 px-3 font-medium text-indigo-600">{o.orderNumber}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(o.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(o.totalAmount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'payments' && (
        <Card className="p-4 text-xs overflow-x-auto">
          {customer.payments.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.paymentsTab} />
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.documents.docNumber}</th>
                  <th className="py-2 px-3">{t.finance.type}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {customer.payments.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2 px-3 font-medium">{p.paymentNumber}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(p.method, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(p.amount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'debt' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap gap-6">
            <div>
              <div className="text-slate-400">{t.crm.debtBalance}</div>
              <div className="text-lg font-bold text-amber-600 tabular-nums">{formatCurrency(metrics.debtBalance, currency, numLocale)}</div>
            </div>
            <div>
              <div className="text-slate-400">{t.crm.creditLimit}</div>
              <div className="text-lg font-bold tabular-nums">{metrics.creditLimit ? formatCurrency(metrics.creditLimit, currency, numLocale) : '—'}</div>
            </div>
          </div>
          {customer.invoices.map((i) => (
            <div key={i.id} className="flex justify-between py-2 border-b border-slate-100 dark:border-slate-800">
              <span>{i.invoiceNumber} — <Badge>{localizeStatus(i.status, locale)}</Badge></span>
              <span className="tabular-nums">{formatCurrency(i.paidAmount, currency, numLocale)} / {formatCurrency(i.totalAmount, currency, numLocale)}</span>
            </div>
          ))}
        </Card>
      )}

      {tab === 'returns' && (
        <Card className="p-4 text-xs overflow-x-auto">
          {customer.returns.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.returnsTab} />
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.documents.docNumber}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {customer.returns.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 px-3 font-medium">{r.returnNumber}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(r.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.totalAmount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'loyalty' && (
        <Card className="p-4 text-xs overflow-x-auto">
          {customer.loyaltyTransactions.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.loyaltyHistoryTab} />
          ) : (
            <table className="w-full text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.finance.type}</th>
                  <th className="py-2 px-3">{t.documents.docNumber}</th>
                  <th className="py-2 px-3 text-right">{t.crm.pointsDelta}</th>
                  <th className="py-2 px-3 text-right">{t.crm.bonusBalance}</th>
                  <th className="py-2 px-3">{t.common.date}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {customer.loyaltyTransactions.map((lx) => (
                  <tr key={lx.id}>
                    <td className="py-2 px-3"><Badge color={Number(lx.points) >= 0 ? 'emerald' : 'rose'}>{localizeStatus(lx.type, locale)}</Badge></td>
                    <td className="py-2 px-3">{lx.sourceDocumentNumber || lx.notes || '—'}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-semibold">{Number(lx.points).toLocaleString(numLocale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{Number(lx.balanceAfter).toLocaleString(numLocale)}</td>
                    <td className="py-2 px-3 text-slate-500">{new Date(lx.createdAt).toLocaleString(numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {tab === 'interactions' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="p-2 rounded bg-amber-50 dark:bg-amber-950/30 text-[11px] text-amber-700 dark:text-amber-300">
            {t.crm.providerNotConfiguredNotice}
          </div>
          {customer.interactions.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.interactionsTab} />
          ) : (
            customer.interactions.map((i) => (
              <div key={i.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between gap-2">
                <div>
                  <Badge color="indigo">{localizeStatus(i.channel, locale)}</Badge>{' '}
                  <Badge>{localizeStatus(i.direction, locale)}</Badge>
                  <div className="mt-1 font-medium">{i.summary}</div>
                </div>
                <span className="text-slate-400 whitespace-nowrap">{new Date(i.occurredAt).toLocaleString(numLocale)}</span>
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'tasks' && (
        <Card className="p-4 space-y-2 text-xs">
          {tasks.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.tasksTab} />
          ) : (
            tasks.map((tk) => (
              <div key={tk.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between items-center">
                <div>
                  <span className="font-medium">{tk.title}</span>{' '}
                  <Badge>{localizeStatus(tk.priority, locale)}</Badge>{' '}
                  <Badge color={tk.status === 'DONE' ? 'emerald' : 'indigo'}>{localizeStatus(tk.status, locale)}</Badge>
                </div>
                {canWrite && tk.status !== 'DONE' && (
                  <Button size="sm" variant="secondary" onClick={() => markTaskDone.mutate(tk.id)}>
                    <Check className="w-3.5 h-3.5" /> {localizeStatus('DONE', locale)}
                  </Button>
                )}
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'meetings' && (
        <Card className="p-4 space-y-2 text-xs">
          {meetingsList.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.meetingsTab} />
          ) : (
            meetingsList.map((m) => (
              <div key={m.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between">
                <span className="font-medium">{m.summary}</span>
                <span className="text-slate-400">{new Date(m.occurredAt).toLocaleString(numLocale)}</span>
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'documents' && (
        <Card className="p-4 space-y-3 text-xs">
          {canWrite && (
            <div className="flex justify-end">
              <Button size="sm" variant="secondary" onClick={() => setDocOpen(true)}>
                <Plus className="w-3.5 h-3.5" /> {t.crm.addDocument}
              </Button>
            </div>
          )}
          {customer.documents.length === 0 ? (
            <EmptyState title={t.common.noData} description={t.crm.documentsTab} />
          ) : (
            customer.documents.map((dc) => (
              <div key={dc.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between">
                <span className="font-medium">{dc.title} ({dc.fileName})</span>
                <span className="text-slate-400">{new Date(dc.createdAt).toLocaleDateString(numLocale)}</span>
              </div>
            ))
          )}
        </Card>
      )}

      {tab === 'notes' && (
        <Card className="p-4 space-y-3 text-xs">
          <textarea
            rows={4}
            value={notesDraft}
            onChange={(e) => setNotesDraft(e.target.value)}
            disabled={!canWrite}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm"
          />
          {canWrite && (
            <div className="flex justify-end">
              <Button size="sm" onClick={() => saveNotes.mutate()} disabled={saveNotes.isPending}>
                {t.common.save}
              </Button>
            </div>
          )}
        </Card>
      )}

      <Modal open={contactOpen} onClose={() => setContactOpen(false)} title={t.crm.addContact}>
        <form onSubmit={(e) => { e.preventDefault(); addContact.mutate(); }} className="space-y-3">
          <Input label={t.common.name} value={cName} onChange={(e) => setCName(e.target.value)} required />
          <Input label={t.employees.position} value={cPos} onChange={(e) => setCPos(e.target.value)} />
          <Input label={t.wms.contactPhone} value={cPhone} onChange={(e) => setCPhone(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setContactOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={addrOpen} onClose={() => setAddrOpen(false)} title={t.crm.addAddress}>
        <form onSubmit={(e) => { e.preventDefault(); addAddress.mutate(); }} className="space-y-3">
          <select
            value={aLabel}
            onChange={(e) => setALabel(e.target.value as typeof aLabel)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            {(['DELIVERY', 'LEGAL', 'BILLING', 'OFFICE'] as const).map((lb) => (
              <option key={lb} value={lb}>{localizeStatus(lb, locale)}</option>
            ))}
          </select>
          <Input label={t.crm.address} value={aLine} onChange={(e) => setALine(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAddrOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={docOpen} onClose={() => setDocOpen(false)} title={t.crm.addDocument}>
        <form onSubmit={(e) => { e.preventDefault(); addDocument.mutate(); }} className="space-y-3">
          <Input label={t.common.name} value={dTitle} onChange={(e) => setDTitle(e.target.value)} required />
          <Input label={t.documents.docNumber} value={dFile} onChange={(e) => setDFile(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDocOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={intOpen} onClose={() => setIntOpen(false)} title={t.crm.logInteraction}>
        <form onSubmit={(e) => { e.preventDefault(); logInteraction.mutate(); }} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <select
              value={intChannel}
              onChange={(e) => setIntChannel(e.target.value as typeof intChannel)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {(['CALL', 'MEETING', 'NOTE', 'EMAIL', 'SMS', 'TELEGRAM'] as const).map((ch) => (
                <option key={ch} value={ch}>{localizeStatus(ch, locale)}</option>
              ))}
            </select>
            <select
              value={intDir}
              onChange={(e) => setIntDir(e.target.value as typeof intDir)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {(['OUTBOUND', 'INBOUND', 'INTERNAL'] as const).map((dr) => (
                <option key={dr} value={dr}>{localizeStatus(dr, locale)}</option>
              ))}
            </select>
          </div>
          <Input label={t.crm.summary} value={intSummary} onChange={(e) => setIntSummary(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setIntOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={taskOpen} onClose={() => setTaskOpen(false)} title={t.tasks.newTask}>
        <form onSubmit={(e) => { e.preventDefault(); addTask.mutate(); }} className="space-y-3">
          <Input label={t.tasks.taskTitle} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} required />
          <select
            value={taskPriority}
            onChange={(e) => setTaskPriority(e.target.value as typeof taskPriority)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            {(['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const).map((pr) => (
              <option key={pr} value={pr}>{localizeStatus(pr, locale)}</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setTaskOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title={t.crm.adjustPoints}>
        <form onSubmit={(e) => { e.preventDefault(); adjustPoints.mutate(); }} className="space-y-3">
          <Input label={t.crm.pointsDelta} type="number" step="0.01" value={adjDelta} onChange={(e) => setAdjDelta(e.target.value)} required />
          <Input label={t.crm.adjustmentReason} value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setAdjOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
