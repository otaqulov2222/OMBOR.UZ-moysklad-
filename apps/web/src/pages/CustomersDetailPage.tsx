import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, ArrowLeft } from 'lucide-react';
import { formatCurrency, localizeStatus } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function CustomersListPage() {
  const { t, locale, profile } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [type, setType] = useState<'INDIVIDUAL' | 'COMPANY'>('INDIVIDUAL');
  const [inn, setInn] = useState('');

  const { data: customers = [], isLoading } = useQuery({
    queryKey: ['customers', search],
    queryFn: () =>
      apiRequest<Array<{ id: string; name: string; type: string; phone?: string; debtBalance: string; totalSpent: string }>>(
        `/customers?search=${encodeURIComponent(search)}`
      ),
  });

  const create = useMutation({
    mutationFn: () => apiRequest('/customers', { method: 'POST', body: JSON.stringify({ name, phone, type, inn }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      setOpen(false);
      setName('');
      setPhone('');
      setInn('');
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.sales.customersTitle}
        breadcrumbs={[t.common.appName, t.nav.customers]}
        actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> {t.sales.newCustomer}</Button>}
      />

      <Card className="p-4">
        <div className="relative max-w-sm mb-4">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.common.search}
            className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
          />
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">{t.common.loading}</div>
        ) : customers.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.sales.customersTitle} action={<Button onClick={() => setOpen(true)}>{t.sales.newCustomer}</Button>} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.common.name}</th>
                <th className="py-2 px-3">{t.sales.customerType}</th>
                <th className="py-2 px-3">{t.wms.contactPhone}</th>
                <th className="py-2 px-3 text-right">{t.sales.debtBalance}</th>
                <th className="py-2 px-3 text-right">{t.sales.totalSpent}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {customers.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2 px-3 font-medium text-indigo-600">
                    <button onClick={() => navigate(`/customers/${c.id}`)} className="hover:underline">{c.name}</button>
                  </td>
                  <td className="py-2 px-3"><Badge>{localizeStatus(c.type, locale)}</Badge></td>
                  <td className="py-2 px-3 text-slate-500">{c.phone || '—'}</td>
                  <td className="py-2 px-3 text-right tabular-nums text-amber-600 font-medium">{formatCurrency(c.debtBalance, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(c.totalSpent, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title={t.sales.newCustomer}>
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
          <Input label={t.common.name} value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.sales.customerType}</label>
              <select value={type} onChange={(e) => setType(e.target.value as typeof type)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
                <option value="INDIVIDUAL">{t.sales.individual}</option>
                <option value="COMPANY">{t.sales.company}</option>
              </select>
            </div>
            <Input label={t.procurement.inn} value={inn} onChange={(e) => setInn(e.target.value)} />
          </div>
          <Input label={t.wms.contactPhone} value={phone} onChange={(e) => setPhone(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t, locale, profile } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const [tab, setTab] = useState<'overview' | 'orders' | 'invoices' | 'payments' | 'returns'>('overview');

  const { data: customer } = useQuery({
    queryKey: ['customer', id],
    queryFn: () =>
      apiRequest<{
        id: string;
        name: string;
        type: string;
        phone?: string;
        inn?: string;
        debtBalance: string;
        totalSpent: string;
        orders: Array<{ id: string; orderNumber: string; status: string; totalAmount: string }>;
        invoices: Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string }>;
        payments: Array<{ id: string; paymentNumber: string; method: string; amount: string }>;
        returns: Array<{ id: string; returnNumber: string; status: string; totalAmount: string }>;
      }>(`/customers/${id}`),
    enabled: Boolean(id),
  });

  if (!customer) return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        title={customer.name}
        breadcrumbs={[t.common.appName, t.nav.customers, customer.name]}
        actions={<Button variant="secondary" size="sm" onClick={() => navigate('/customers')}><ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}</Button>}
      />
      <div className="flex flex-wrap gap-1.5">
        {(['overview', 'orders', 'invoices', 'payments', 'returns'] as const).map((k) => (
          <Button key={k} size="sm" variant={tab === k ? 'primary' : 'secondary'} onClick={() => setTab(k)}>
            {k === 'overview' ? t.common.details : k === 'orders' ? t.sales.orders : k === 'invoices' ? t.sales.invoices : k === 'payments' ? t.sales.payments : t.sales.returns}
          </Button>
        ))}
      </div>
      <Card className="p-5 text-xs">
        {tab === 'overview' && (
          <div className="grid grid-cols-2 gap-4">
            <div><span className="text-slate-400">{t.sales.debtBalance}:</span> <strong>{formatCurrency(customer.debtBalance, currency, numLocale)}</strong></div>
            <div><span className="text-slate-400">{t.sales.totalSpent}:</span> <strong>{formatCurrency(customer.totalSpent, currency, numLocale)}</strong></div>
            <div><span className="text-slate-400">{t.wms.contactPhone}:</span> <strong>{customer.phone || '—'}</strong></div>
            <div><span className="text-slate-400">{t.procurement.inn}:</span> <strong>{customer.inn || '—'}</strong></div>
          </div>
        )}
        {tab === 'orders' && customer.orders.map((o) => <div key={o.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between"><span>{o.orderNumber}</span><Badge>{localizeStatus(o.status, locale)}</Badge></div>)}
        {tab === 'invoices' && customer.invoices.map((i) => <div key={i.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between"><span>{i.invoiceNumber}</span><Badge>{localizeStatus(i.status, locale)}</Badge></div>)}
        {tab === 'payments' && customer.payments.map((p) => <div key={p.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between"><span>{p.paymentNumber} ({localizeStatus(p.method, locale)})</span><span>{formatCurrency(p.amount, currency, numLocale)}</span></div>)}
        {tab === 'returns' && customer.returns.map((r) => <div key={r.id} className="py-2 border-b border-slate-100 dark:border-slate-800 flex justify-between"><span>{r.returnNumber}</span><Badge>{localizeStatus(r.status, locale)}</Badge></div>)}
      </Card>
    </div>
  );
}
