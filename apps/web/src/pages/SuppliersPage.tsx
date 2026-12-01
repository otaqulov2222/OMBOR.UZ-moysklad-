import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, ArrowLeft, Archive, RotateCcw } from 'lucide-react';
import { formatCurrency, localizeStatus } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

interface Supplier {
  id: string;
  name: string;
  nameUz?: string;
  nameRu?: string;
  legalName?: string;
  inn?: string;
  phone?: string;
  email?: string;
  paymentTerms?: string;
  balance?: string;
  rating: number;
  isArchived: boolean;
}

export function SuppliersListPage() {
  const { t, locale, profile } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    nameUz: '',
    nameRu: '',
    legalName: '',
    inn: '',
    phone: '',
    email: '',
    paymentTerms: '',
    creditLimit: '',
  });

  const { data: suppliers = [], isLoading } = useQuery({
    queryKey: ['suppliers', search, archived],
    queryFn: () =>
      apiRequest<Supplier[]>(
        `/suppliers?search=${encodeURIComponent(search)}&archived=${archived ? 'true' : 'false'}`
      ),
  });

  const create = useMutation({
    mutationFn: () =>
      apiRequest('/suppliers', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          name: form.nameUz || form.nameRu,
          creditLimit: form.creditLimit ? Number(form.creditLimit) : null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      setOpen(false);
      setForm({ nameUz: '', nameRu: '', legalName: '', inn: '', phone: '', email: '', paymentTerms: '', creditLimit: '' });
    },
  });

  const toggleArchive = useMutation({
    mutationFn: (id: string) => apiRequest(`/suppliers/${id}/archive`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['suppliers'] }),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.procurement.suppliersTitle}
        breadcrumbs={[t.common.appName, t.nav.suppliers]}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="w-4 h-4" /> {t.procurement.newSupplier}
          </Button>
        }
      />

      <Card className="p-4">
        <div className="flex items-center gap-3 mb-4">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.common.search}
              className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
            />
          </div>
          <Button size="sm" variant={archived ? 'primary' : 'secondary'} onClick={() => setArchived((a) => !a)}>
            {archived ? t.common.archived : t.common.active}
          </Button>
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">{t.common.loading}</div>
        ) : suppliers.length === 0 ? (
          <EmptyState
            title={t.common.noData}
            description={t.procurement.suppliersTitle}
            action={<Button onClick={() => setOpen(true)}>{t.procurement.newSupplier}</Button>}
          />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.common.name}</th>
                <th className="py-2 px-3">{t.procurement.inn}</th>
                <th className="py-2 px-3">{t.wms.contactPhone}</th>
                <th className="py-2 px-3">{t.procurement.paymentTerms}</th>
                <th className="py-2 px-3 text-right">{t.procurement.balances}</th>
                <th className="py-2 px-3 text-right">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {suppliers.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2 px-3 font-medium text-indigo-600 dark:text-indigo-400">
                    <button onClick={() => navigate(`/suppliers/${s.id}`)} className="hover:underline text-left">
                      {locale === 'ru' ? s.nameRu || s.name : s.nameUz || s.name}
                    </button>
                  </td>
                  <td className="py-2 px-3 text-slate-500">{s.inn || '—'}</td>
                  <td className="py-2 px-3 text-slate-500">{s.phone || '—'}</td>
                  <td className="py-2 px-3 text-slate-500">{s.paymentTerms || '—'}</td>
                  <td className="py-2 px-3 text-right tabular-nums font-medium">
                    {s.balance !== undefined ? formatCurrency(s.balance, currency, numLocale) : '—'}
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      onClick={() => toggleArchive.mutate(s.id)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      title={s.isArchived ? t.common.restore : t.common.archive}
                    >
                      {s.isArchived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title={t.procurement.newSupplier}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.common.nameUz} value={form.nameUz} onChange={(e) => setForm({ ...form, nameUz: e.target.value })} required />
            <Input label={t.common.nameRu} value={form.nameRu} onChange={(e) => setForm({ ...form, nameRu: e.target.value })} required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.procurement.legalName} value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} />
            <Input label={t.procurement.inn} value={form.inn} onChange={(e) => setForm({ ...form, inn: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.wms.contactPhone} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            <Input label={t.auth.email} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.procurement.paymentTerms} value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} />
            <Input label={t.procurement.creditLimit} type="number" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={create.isPending}>{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SupplierDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t, locale, profile } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [tab, setTab] = useState<'overview' | 'purchases' | 'products' | 'payments' | 'balances' | 'contracts' | 'documents' | 'contacts' | 'activity' | 'history'>('overview');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contractNum, setContractNum] = useState('');
  const [contractTitle, setContractTitle] = useState('');

  const { data: supplier } = useQuery({
    queryKey: ['supplier', id],
    queryFn: () =>
      apiRequest<{
        id: string;
        name: string;
        nameUz?: string;
        nameRu?: string;
        legalName?: string;
        inn?: string;
        phone?: string;
        email?: string;
        balance: string;
        paymentTerms?: string;
        contacts: Array<{ id: string; name: string; phone?: string }>;
        contracts: Array<{ id: string; contractNumber: string; title: string; status: string }>;
        priceLists: Array<{ id: string; productId: string; purchasePrice: string; minQty: string }>;
        purchaseOrders: Array<{ id: string; orderNumber: string; status: string; totalAmount: string }>;
        invoices: Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string; paidAmount: string }>;
        payments: Array<{ id: string; paymentNumber: string; amount: string; createdAt: string }>;
        returns: Array<{ id: string; returnNumber: string; status: string; totalAmount: string }>;
      }>(`/suppliers/${id}`),
    enabled: Boolean(id),
  });

  const addContact = useMutation({
    mutationFn: () =>
      apiRequest(`/suppliers/${id}/contacts`, {
        method: 'POST',
        body: JSON.stringify({ name: contactName, phone: contactPhone }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['supplier', id] }); setContactName(''); setContactPhone(''); },
  });

  const addContract = useMutation({
    mutationFn: () =>
      apiRequest(`/suppliers/${id}/contracts`, {
        method: 'POST',
        body: JSON.stringify({ contractNumber: contractNum, title: contractTitle, startDate: new Date().toISOString() }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['supplier', id] }); setContractNum(''); setContractTitle(''); },
  });

  if (!supplier) return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;

  const tabs: Array<{ key: typeof tab; label: string }> = [
    { key: 'overview', label: t.common.details },
    { key: 'purchases', label: t.procurement.orders },
    { key: 'products', label: t.procurement.priceLists },
    { key: 'payments', label: t.procurement.payments },
    { key: 'balances', label: t.procurement.balances },
    { key: 'contracts', label: t.procurement.contracts },
    { key: 'documents', label: t.procurement.invoices },
    { key: 'contacts', label: t.procurement.contacts },
    { key: 'activity', label: t.procurement.activity },
    { key: 'history', label: t.catalog.history },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={locale === 'ru' ? supplier.nameRu || supplier.name : supplier.nameUz || supplier.name}
        breadcrumbs={[t.common.appName, t.nav.suppliers, supplier.name]}
        actions={
          <Button variant="secondary" size="sm" onClick={() => navigate('/suppliers')}>
            <ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}
          </Button>
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((tb) => (
          <Button key={tb.key} size="sm" variant={tab === tb.key ? 'primary' : 'secondary'} onClick={() => setTab(tb.key)}>
            {tb.label}
          </Button>
        ))}
      </div>

      <Card className="p-5 text-xs">
        {tab === 'overview' && (
          <div className="grid grid-cols-2 gap-4">
            <div><span className="text-slate-400">{t.procurement.legalName}:</span> <strong>{supplier.legalName || '—'}</strong></div>
            <div><span className="text-slate-400">{t.procurement.inn}:</span> <strong>{supplier.inn || '—'}</strong></div>
            <div><span className="text-slate-400">{t.wms.contactPhone}:</span> <strong>{supplier.phone || '—'}</strong></div>
            <div><span className="text-slate-400">{t.procurement.balances}:</span> <strong>{formatCurrency(supplier.balance, currency, numLocale)}</strong></div>
          </div>
        )}
        {tab === 'purchases' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {supplier.purchaseOrders.map((po) => (
              <div key={po.id} className="py-2 flex justify-between">
                <button className="text-indigo-600 hover:underline font-medium" onClick={() => navigate(`/purchases/orders/${po.id}`)}>{po.orderNumber}</button>
                <div className="flex gap-2 items-center">
                  <span>{formatCurrency(po.totalAmount, currency, numLocale)}</span>
                  <Badge>{localizeStatus(po.status, locale)}</Badge>
                </div>
              </div>
            ))}
          </div>
        )}
        {tab === 'payments' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {supplier.payments.map((p) => (
              <div key={p.id} className="py-2 flex justify-between">
                <span className="font-medium">{p.paymentNumber}</span>
                <span>{formatCurrency(p.amount, currency, numLocale)}</span>
              </div>
            ))}
          </div>
        )}
        {tab === 'balances' && (
          <div className="text-sm font-semibold">{t.procurement.totalPayable}: {formatCurrency(supplier.balance, currency, numLocale)}</div>
        )}
        {tab === 'contracts' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <input value={contractNum} onChange={(e) => setContractNum(e.target.value)} placeholder={t.common.code} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5" />
              <input value={contractTitle} onChange={(e) => setContractTitle(e.target.value)} placeholder={t.common.name} className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5" />
              <Button size="sm" onClick={() => addContract.mutate()} disabled={!contractNum || !contractTitle}>{t.procurement.newContract}</Button>
            </div>
            {supplier.contracts.map((c) => (
              <div key={c.id} className="py-2 flex justify-between border-b border-slate-100 dark:border-slate-800">
                <span>{c.contractNumber} — {c.title}</span>
                <Badge color="emerald">{localizeStatus(c.status, locale)}</Badge>
              </div>
            ))}
          </div>
        )}
        {tab === 'contacts' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder={t.common.name} className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5" />
              <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder={t.wms.contactPhone} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5" />
              <Button size="sm" onClick={() => addContact.mutate()} disabled={!contactName}>{t.common.create}</Button>
            </div>
            {supplier.contacts.map((c) => (
              <div key={c.id} className="py-2 flex justify-between border-b border-slate-100 dark:border-slate-800">
                <span className="font-medium">{c.name}</span>
                <span className="text-slate-400">{c.phone || '—'}</span>
              </div>
            ))}
          </div>
        )}
        {tab === 'documents' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {supplier.invoices.map((inv) => (
              <div key={inv.id} className="py-2 flex justify-between">
                <span className="font-medium">{inv.invoiceNumber}</span>
                <div className="flex gap-2"><Badge>{localizeStatus(inv.status, locale)}</Badge><span>{formatCurrency(inv.totalAmount, currency, numLocale)}</span></div>
              </div>
            ))}
          </div>
        )}
        {(tab === 'products' || tab === 'activity' || tab === 'history') && (
          <div className="text-slate-500">
            {tab === 'products'
              ? `${t.procurement.priceLists}: ${supplier.priceLists.length}`
              : `${t.procurement.returns}: ${supplier.returns.length}`}
          </div>
        )}
      </Card>
    </div>
  );
}
