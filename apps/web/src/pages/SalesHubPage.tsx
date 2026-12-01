import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ArrowLeft, CheckCircle2, Truck, Lock, Printer } from 'lucide-react';
import { formatCurrency, localizeStatus, localizeSystemName } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function SalesHubPage({
  initialTab = 'orders',
}: {
  initialTab?: 'orders' | 'quotations' | 'shipments' | 'invoices' | 'payments' | 'returns' | 'reports';
}) {
  const { t, locale, profile } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const [quoteModal, setQuoteModal] = useState(false);
  const [orderModal, setOrderModal] = useState(false);
  const [invModal, setInvModal] = useState(false);
  const [payModal, setPayModal] = useState(false);
  const [retModal, setRetModal] = useState(false);

  const [customerId, setCustomerId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [orderId, setOrderId] = useState('');
  const [qty, setQty] = useState('1');
  const [price, setPrice] = useState('15000');
  const [retReason, setRetReason] = useState('');
  const [payMethod, setPayMethod] = useState<'CASH' | 'BANK' | 'CARD' | 'QR'>('CASH');

  const { data: customers = [] } = useQuery({
    queryKey: ['customers-all'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/customers'),
  });
  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses-all'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/warehouses'),
  });
  const { data: products = [] } = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; nameUz?: string | null; nameRu?: string | null; sku: string; salePrice: string }>>('/products?limit=100'),
  });
  const getProductLabel = (p: { name: string; nameUz?: string | null; nameRu?: string | null }) =>
    locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name;
  const { data: accounts = [] } = useQuery({
    queryKey: ['finance-accounts'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; balance: string }>>('/finance/accounts'),
  });

  const { data: quotes = [] } = useQuery({
    queryKey: ['quotations'],
    queryFn: () => apiRequest<Array<{ id: string; quoteNumber: string; status: string; totalAmount: string; customer?: { name: string } | null }>>('/quotations'),
  });
  const { data: orders = [] } = useQuery({
    queryKey: ['customer-orders'],
    queryFn: () => apiRequest<Array<{ id: string; orderNumber: string; status: string; channel: string; totalAmount: string; customer?: { name: string } | null }>>('/customer-orders'),
  });
  const { data: shipments = [] } = useQuery({
    queryKey: ['shipments'],
    queryFn: () => apiRequest<Array<{ id: string; shipmentNumber: string; status: string; customerOrder: { orderNumber: string }; customer?: { name: string } | null }>>('/shipments'),
  });
  const { data: invoices = [] } = useQuery({
    queryKey: ['sales-invoices'],
    queryFn: () => apiRequest<Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string; paidAmount: string; customer?: { name: string } | null }>>('/sales-invoices'),
  });
  const { data: payments = [] } = useQuery({
    queryKey: ['customer-payments'],
    queryFn: () => apiRequest<Array<{ id: string; paymentNumber: string; method: string; amount: string; status: string; customer: { name: string } }>>('/customer-payments'),
  });
  const { data: returns = [] } = useQuery({
    queryKey: ['customer-returns'],
    queryFn: () => apiRequest<Array<{ id: string; returnNumber: string; status: string; disposition: string; totalAmount: string; customer?: { name: string } | null }>>('/customer-returns'),
  });
  const { data: report } = useQuery({
    queryKey: ['sales-reports'],
    queryFn: () =>
      apiRequest<{
        totalRevenue: string;
        ordersCount: number;
        averageOrderValue: string;
        outstandingReceivables: string;
        returnsTotal: string;
      }>('/sales/reports'),
  });

  const createQuote = useMutation({
    mutationFn: () =>
      apiRequest('/quotations', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customerId || customers[0]?.id || null,
          warehouseId: warehouseId || warehouses[0]?.id,
          items: [{ productId: productId || products[0]?.id, quantity: Number(qty), unitPrice: Number(price) }],
        }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['quotations'] }); setQuoteModal(false); },
  });

  const acceptQuote = useMutation({
    mutationFn: (id: string) => apiRequest(`/quotations/${id}/accept`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['quotations'] }),
  });

  const convertQuote = useMutation({
    mutationFn: (id: string) => apiRequest(`/quotations/${id}/convert-to-order`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['quotations'] });
      qc.invalidateQueries({ queryKey: ['customer-orders'] });
    },
  });

  const createOrder = useMutation({
    mutationFn: () =>
      apiRequest('/customer-orders', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customerId || customers[0]?.id || null,
          warehouseId: warehouseId || warehouses[0]?.id,
          items: [{ productId: productId || products[0]?.id, quantity: Number(qty), unitPrice: Number(price) }],
        }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['customer-orders'] }); setOrderModal(false); },
  });

  const createInv = useMutation({
    mutationFn: () =>
      apiRequest('/sales-invoices', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customerId || customers[0]?.id || null,
          customerOrderId: orderId || null,
          totalAmount: Number(price),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sales-invoices'] });
      qc.invalidateQueries({ queryKey: ['sales-reports'] });
      setInvModal(false);
    },
  });

  const createPay = useMutation({
    mutationFn: () =>
      apiRequest('/customer-payments', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customerId || customers[0]?.id,
          accountId: accountId || accounts[0]?.id,
          method: payMethod,
          amount: Number(price),
          allocations: invoiceId ? [{ salesInvoiceId: invoiceId, allocatedAmount: Number(price) }] : [],
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer-payments'] });
      qc.invalidateQueries({ queryKey: ['sales-invoices'] });
      qc.invalidateQueries({ queryKey: ['sales-reports'] });
      qc.invalidateQueries({ queryKey: ['customers-all'] });
      setPayModal(false);
    },
  });

  const createRet = useMutation({
    mutationFn: () =>
      apiRequest('/customer-returns', {
        method: 'POST',
        body: JSON.stringify({
          customerId: customerId || customers[0]?.id || null,
          warehouseId: warehouseId || warehouses[0]?.id,
          reason: retReason || 'Return',
          items: [{ productId: productId || products[0]?.id, quantity: Number(qty), unitPrice: Number(price) }],
        }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['customer-returns'] }); setRetModal(false); },
  });

  const completeRet = useMutation({
    mutationFn: (id: string) => apiRequest(`/customer-returns/${id}/complete`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer-returns'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['sales-reports'] });
    },
  });

  const tabs: Array<{ key: typeof tab; label: string }> = [
    { key: 'orders', label: t.sales.orders },
    { key: 'quotations', label: t.sales.quotations },
    { key: 'shipments', label: t.sales.shipments },
    { key: 'invoices', label: t.sales.invoices },
    { key: 'payments', label: t.sales.payments },
    { key: 'returns', label: t.sales.returns },
    { key: 'reports', label: t.sales.reports },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.sales.title}
        breadcrumbs={[t.common.appName, t.nav.sales]}
        actions={
          <div className="flex gap-2">
            {tab === 'quotations' && <Button onClick={() => setQuoteModal(true)}><Plus className="w-4 h-4" /> {t.sales.newQuotation}</Button>}
            {tab === 'orders' && <Button onClick={() => setOrderModal(true)}><Plus className="w-4 h-4" /> {t.sales.newOrder}</Button>}
            {tab === 'invoices' && <Button onClick={() => setInvModal(true)}><Plus className="w-4 h-4" /> {t.sales.newInvoice}</Button>}
            {tab === 'payments' && <Button onClick={() => setPayModal(true)}><Plus className="w-4 h-4" /> {t.sales.newPayment}</Button>}
            {tab === 'returns' && <Button onClick={() => setRetModal(true)}><Plus className="w-4 h-4" /> {t.sales.newReturn}</Button>}
          </div>
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((tb) => (
          <Button key={tb.key} size="sm" variant={tab === tb.key ? 'primary' : 'secondary'} onClick={() => setTab(tb.key)}>
            {tb.label}
          </Button>
        ))}
      </div>

      <Card className="p-4">
        {tab === 'orders' && (
          orders.length === 0 ? <EmptyState title={t.common.noData} description={t.sales.orders} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.customers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium text-indigo-600">
                      <button onClick={() => navigate(`/sales/orders/${o.id}`)} className="hover:underline">{o.orderNumber}</button>
                    </td>
                    <td className="py-2 px-3">{o.customer?.name ?? '—'}</td>
                    <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(o.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(o.totalAmount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'quotations' && (
          quotes.length === 0 ? <EmptyState title={t.common.noData} description={t.sales.quotations} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.customers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{q.quoteNumber}</td>
                    <td className="py-2 px-3">{q.customer?.name ?? '—'}</td>
                    <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(q.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(q.totalAmount, currency, numLocale)}</td>
                    <td className="py-2 px-3 text-right space-x-2">
                      {q.status === 'DRAFT' && <Button size="sm" variant="secondary" onClick={() => acceptQuote.mutate(q.id)}>{t.sales.accept}</Button>}
                      {q.status === 'ACCEPTED' && <Button size="sm" onClick={() => convertQuote.mutate(q.id)}>{t.sales.convertToOrder}</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'shipments' && (
          shipments.length === 0 ? <EmptyState title={t.common.noData} description={t.sales.shipments} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.sales.orders}</th>
                  <th className="py-2 px-3">{t.nav.customers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                </tr>
              </thead>
              <tbody>
                {shipments.map((s) => (
                  <tr key={s.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{s.shipmentNumber}</td>
                    <td className="py-2 px-3">{s.customerOrder.orderNumber}</td>
                    <td className="py-2 px-3">{s.customer?.name ?? '—'}</td>
                    <td className="py-2 px-3"><Badge color="emerald">{localizeStatus(s.status, locale)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'invoices' && (
          invoices.length === 0 ? <EmptyState title={t.common.noData} description={t.sales.invoices} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.customers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.procurement.paidAmount}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{i.invoiceNumber}</td>
                    <td className="py-2 px-3">{i.customer?.name ?? '—'}</td>
                    <td className="py-2 px-3"><Badge color={i.status === 'PAID' ? 'emerald' : 'indigo'}>{localizeStatus(i.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.paidAmount, currency, numLocale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.totalAmount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'payments' && (
          payments.length === 0 ? <EmptyState title={t.common.noData} description={t.sales.payments} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.customers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{p.paymentNumber}</td>
                    <td className="py-2 px-3">{p.customer.name}</td>
                    <td className="py-2 px-3"><Badge color="emerald">{localizeStatus(p.method, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(p.amount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'returns' && (
          returns.length === 0 ? <EmptyState title={t.common.noData} description={t.sales.returns} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.customers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody>
                {returns.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{r.returnNumber}</td>
                    <td className="py-2 px-3">{r.customer?.name ?? '—'}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(r.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.totalAmount, currency, numLocale)}</td>
                    <td className="py-2 px-3 text-right">
                      {r.status !== 'COMPLETED' && (
                        <Button size="sm" variant="secondary" onClick={() => completeRet.mutate(r.id)}>{t.procurement.complete}</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'reports' && report && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <Card className="p-4"><div className="text-xs text-slate-400">{t.dashboard.totalRevenue}</div><div className="text-lg font-semibold mt-1">{formatCurrency(report.totalRevenue, currency, numLocale)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t.dashboard.orders}</div><div className="text-lg font-semibold mt-1">{report.ordersCount}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t.sales.averageOrderValue}</div><div className="text-lg font-semibold mt-1">{formatCurrency(report.averageOrderValue, currency, numLocale)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t.sales.outstandingReceivables}</div><div className="text-lg font-semibold mt-1">{formatCurrency(report.outstandingReceivables, currency, numLocale)}</div></Card>
          </div>
        )}
      </Card>

      {/* Modals */}
      <Modal open={quoteModal} onClose={() => setQuoteModal(false)} title={t.sales.newQuotation}>
        <form onSubmit={(e) => { e.preventDefault(); createQuote.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.customers}</label>
            <select value={customerId || customers[0]?.id || ''} onChange={(e) => setCustomerId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.warehouses}</label>
            <select value={warehouseId || warehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.catalog.productName}</label>
            <select value={productId || products[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {products.map((p) => <option key={p.id} value={p.id}>{getProductLabel(p)} ({p.sku})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.common.quantity} type="number" value={qty} onChange={(e) => setQty(e.target.value)} required />
            <Input label={t.catalog.salePrice} type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setQuoteModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.create}</Button></div>
        </form>
      </Modal>

      <Modal open={orderModal} onClose={() => setOrderModal(false)} title={t.sales.newOrder}>
        <form onSubmit={(e) => { e.preventDefault(); createOrder.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.customers}</label>
            <select value={customerId || customers[0]?.id || ''} onChange={(e) => setCustomerId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.warehouses}</label>
            <select value={warehouseId || warehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.catalog.productName}</label>
            <select value={productId || products[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {products.map((p) => <option key={p.id} value={p.id}>{getProductLabel(p)} ({p.sku})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.common.quantity} type="number" value={qty} onChange={(e) => setQty(e.target.value)} required />
            <Input label={t.catalog.salePrice} type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOrderModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.create}</Button></div>
        </form>
      </Modal>

      <Modal open={invModal} onClose={() => setInvModal(false)} title={t.sales.newInvoice}>
        <form onSubmit={(e) => { e.preventDefault(); createInv.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.customers}</label>
            <select value={customerId || customers[0]?.id || ''} onChange={(e) => setCustomerId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.sales.orders}</label>
            <select value={orderId} onChange={(e) => setOrderId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              <option value="">—</option>
              {orders.map((o) => <option key={o.id} value={o.id}>{o.orderNumber} ({o.totalAmount})</option>)}
            </select>
          </div>
          <Input label={t.common.total} type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setInvModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.create}</Button></div>
        </form>
      </Modal>

      <Modal open={payModal} onClose={() => setPayModal(false)} title={t.sales.newPayment}>
        <form onSubmit={(e) => { e.preventDefault(); createPay.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.customers}</label>
            <select value={customerId || customers[0]?.id || ''} onChange={(e) => setCustomerId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.finance}</label>
            <select value={accountId || accounts[0]?.id || ''} onChange={(e) => setAccountId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {accounts.map((a) => <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)} ({a.balance})</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.sales.invoices}</label>
            <select value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              <option value="">—</option>
              {invoices.filter((i) => i.status !== 'PAID').map((i) => <option key={i.id} value={i.id}>{i.invoiceNumber} ({i.totalAmount})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              <option value="CASH">{localizeStatus('CASH', locale)}</option>
              <option value="BANK">{localizeStatus('BANK', locale)}</option>
              <option value="CARD">{localizeStatus('CARD', locale)}</option>
              <option value="QR">QR</option>
            </select>
            <Input type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setPayModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.confirm}</Button></div>
        </form>
      </Modal>

      <Modal open={retModal} onClose={() => setRetModal(false)} title={t.sales.newReturn}>
        <form onSubmit={(e) => { e.preventDefault(); createRet.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.customers}</label>
            <select value={customerId || customers[0]?.id || ''} onChange={(e) => setCustomerId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.warehouses}</label>
            <select value={warehouseId || warehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.catalog.productName}</label>
            <select value={productId || products[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {products.map((p) => <option key={p.id} value={p.id}>{getProductLabel(p)}</option>)}
            </select>
          </div>
          <Input label={t.wms.reason} value={retReason} onChange={(e) => setRetReason(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.common.quantity} type="number" value={qty} onChange={(e) => setQty(e.target.value)} required />
            <Input label={t.common.price} type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setRetModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.create}</Button></div>
        </form>
      </Modal>
    </div>
  );
}

export function CustomerOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t, locale, profile } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();
  const [shipQty, setShipQty] = useState('1');

  const { data: order } = useQuery({
    queryKey: ['customer-order', id],
    queryFn: () =>
      apiRequest<{
        id: string;
        orderNumber: string;
        status: string;
        totalAmount: string;
        customer?: { id: string; name: string } | null;
        items: Array<{ id: string; productId: string; orderedQty: string; shippedQty: string; lineTotal: string }>;
        shipments: Array<{ id: string; shipmentNumber: string; status: string }>;
        invoices: Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string }>;
      }>(`/customer-orders/${id}`),
    enabled: Boolean(id),
  });

  const reserve = useMutation({
    mutationFn: () => apiRequest(`/customer-orders/${id}/reserve`, { method: 'POST' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['customer-order', id] }); qc.invalidateQueries({ queryKey: ['stock-balances'] }); },
  });

  const shipPartial = useMutation({
    mutationFn: () => {
      const firstLine = order?.items[0];
      if (!firstLine) return Promise.resolve();
      return apiRequest('/shipments', {
        method: 'POST',
        body: JSON.stringify({
          customerOrderId: id,
          items: [{ orderItemId: firstLine.id, quantity: Number(shipQty) }],
        }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customer-order', id] });
      qc.invalidateQueries({ queryKey: ['shipments'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
    },
  });

  if (!order) return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${order.orderNumber} (${localizeStatus(order.status, locale)})`}
        breadcrumbs={[t.common.appName, t.nav.sales, order.orderNumber]}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => navigate('/sales')}><ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}</Button>
            <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="w-3.5 h-3.5" /> {t.common.print}</Button>
            {['DRAFT', 'CONFIRMED'].includes(order.status) && (
              <Button size="sm" onClick={() => reserve.mutate()}><Lock className="w-3.5 h-3.5" /> {t.sales.reserveStock}</Button>
            )}
          </div>
        }
      />

      <Card className="p-5 space-y-4 text-xs">
        <div className="grid grid-cols-2 gap-4">
          <div><span className="text-slate-400">{t.nav.customers}:</span> <strong>{order.customer?.name ?? '—'}</strong></div>
          <div><span className="text-slate-400">{t.common.total}:</span> <strong>{formatCurrency(order.totalAmount, currency, numLocale)}</strong></div>
        </div>

        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <th className="py-2">{t.procurement.orderedQty}</th>
              <th className="py-2">{t.sales.shipments}</th>
              <th className="py-2 text-right">{t.common.total}</th>
            </tr>
          </thead>
          <tbody>
            {order.items.map((i) => (
              <tr key={i.id} className="border-b border-slate-100 dark:border-slate-800">
                <td className="py-2">{i.orderedQty}</td>
                <td className="py-2">{i.shippedQty}</td>
                <td className="py-2 text-right">{formatCurrency(i.lineTotal, currency, numLocale)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        {['DRAFT', 'CONFIRMED', 'RESERVED', 'PARTIALLY_SHIPPED'].includes(order.status) && (
          <div className="flex gap-2 items-end max-w-sm pt-2">
            <Input label={t.sales.shipQty} type="number" value={shipQty} onChange={(e) => setShipQty(e.target.value)} />
            <Button onClick={() => shipPartial.mutate()}><Truck className="w-4 h-4" /> {t.sales.newShipment}</Button>
          </div>
        )}
      </Card>
    </div>
  );
}
