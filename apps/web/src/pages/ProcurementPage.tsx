import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, ArrowLeft, CheckCircle2, PackageCheck, Printer } from 'lucide-react';
import { formatCurrency, localizeStatus, localizeSystemName } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function ProcurementPage({ initialTab = 'orders' }: { initialTab?: 'orders' | 'requests' | 'invoices' | 'returns' | 'payments' | 'reports' }) {
  const { t, locale, profile } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [tab, setTab] = useState(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  const [poModal, setPoModal] = useState(false);
  const [prModal, setPrModal] = useState(false);
  const [invModal, setInvModal] = useState(false);
  const [payModal, setPayModal] = useState(false);
  const [retModal, setRetModal] = useState(false);

  const [supplierId, setSupplierId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [qty, setQty] = useState('1');
  const [price, setPrice] = useState('10000');
  const [invNumber, setInvNumber] = useState('');
  const [retReason, setRetReason] = useState('');

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers-all'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; nameUz?: string | null; nameRu?: string | null }>>('/suppliers'),
  });
  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses-all'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/warehouses'),
  });
  const { data: products = [] } = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; nameUz?: string | null; nameRu?: string | null; sku: string }>>('/products?limit=100'),
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['finance-accounts'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; balance: string }>>('/finance/accounts'),
  });
  const getSupplierLabel = (s: { name: string; nameUz?: string | null; nameRu?: string | null }) =>
    locale === 'ru' ? s.nameRu || s.name : s.nameUz || s.name;
  const getProductLabel = (p: { name: string; nameUz?: string | null; nameRu?: string | null }) =>
    locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name;

  const { data: orders = [] } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => apiRequest<Array<{ id: string; orderNumber: string; status: string; totalAmount: string; supplier: { name: string } }>>('/purchase-orders'),
  });
  const { data: requests = [] } = useQuery({
    queryKey: ['purchase-requests'],
    queryFn: () => apiRequest<Array<{ id: string; requestNumber: string; status: string; priority: string }>>('/purchase-requests'),
  });
  const { data: invoices = [] } = useQuery({
    queryKey: ['supplier-invoices'],
    queryFn: () => apiRequest<Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string; paidAmount: string; supplier: { name: string } }>>('/supplier-invoices'),
  });
  const { data: returns = [] } = useQuery({
    queryKey: ['purchase-returns'],
    queryFn: () => apiRequest<Array<{ id: string; returnNumber: string; status: string; totalAmount: string; reason: string; supplier: { name: string } }>>('/purchase-returns'),
  });
  const { data: payments = [] } = useQuery({
    queryKey: ['supplier-payments'],
    queryFn: () => apiRequest<Array<{ id: string; paymentNumber: string; amount: string; status: string; supplier: { name: string } }>>('/supplier-payments'),
  });
  const { data: report } = useQuery({
    queryKey: ['procurement-reports'],
    queryFn: () =>
      apiRequest<{
        totalPurchases: string;
        openOrdersCount: number;
        overdueInvoicesCount: number;
        totalPayable: string;
      }>('/procurement/reports'),
  });

  const createPo = useMutation({
    mutationFn: () =>
      apiRequest('/purchase-orders', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: supplierId || suppliers[0]?.id,
          warehouseId: warehouseId || warehouses[0]?.id,
          items: [{ productId: productId || products[0]?.id, quantity: Number(qty), unitPrice: Number(price) }],
        }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['purchase-orders'] }); setPoModal(false); },
  });

  const createPr = useMutation({
    mutationFn: () =>
      apiRequest('/purchase-requests', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouses[0]?.id,
          items: [{ productId: productId || products[0]?.id, quantity: Number(qty) }],
        }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['purchase-requests'] }); setPrModal(false); },
  });

  const approvePr = useMutation({
    mutationFn: (id: string) => apiRequest(`/purchase-requests/${id}/approve`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['purchase-requests'] }),
  });

  const createInv = useMutation({
    mutationFn: () =>
      apiRequest('/supplier-invoices', {
        method: 'POST',
        body: JSON.stringify({
          invoiceNumber: invNumber,
          supplierId: supplierId || suppliers[0]?.id,
          totalAmount: Number(price),
        }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['supplier-invoices'] }); setInvModal(false); setInvNumber(''); },
  });

  const approveInv = useMutation({
    mutationFn: (id: string) => apiRequest(`/supplier-invoices/${id}/approve`, { method: 'POST' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['supplier-invoices'] }); qc.invalidateQueries({ queryKey: ['procurement-reports'] }); },
  });

  const createPay = useMutation({
    mutationFn: () =>
      apiRequest('/supplier-payments', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: supplierId || suppliers[0]?.id,
          accountId: accountId || accounts[0]?.id,
          amount: Number(price),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['supplier-payments'] });
      qc.invalidateQueries({ queryKey: ['procurement-reports'] });
      setPayModal(false);
    },
  });

  const createRet = useMutation({
    mutationFn: () =>
      apiRequest('/purchase-returns', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: supplierId || suppliers[0]?.id,
          warehouseId: warehouseId || warehouses[0]?.id,
          reason: retReason || 'Defective',
          items: [{ productId: productId || products[0]?.id, quantity: Number(qty), unitPrice: Number(price) }],
        }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['purchase-returns'] }); setRetModal(false); },
  });

  const completeRet = useMutation({
    mutationFn: (id: string) => apiRequest(`/purchase-returns/${id}/complete`, { method: 'POST' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['purchase-returns'] }); qc.invalidateQueries({ queryKey: ['stock-balances'] }); },
  });

  const tabs: Array<{ key: typeof tab; label: string }> = [
    { key: 'orders', label: t.procurement.orders },
    { key: 'requests', label: t.procurement.requests },
    { key: 'invoices', label: t.procurement.invoices },
    { key: 'returns', label: t.procurement.returns },
    { key: 'payments', label: t.procurement.payments },
    { key: 'reports', label: t.procurement.reports },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.procurement.title}
        breadcrumbs={[t.common.appName, t.nav.purchases]}
        actions={
          <div className="flex gap-2">
            {tab === 'orders' && <Button onClick={() => setPoModal(true)}><Plus className="w-4 h-4" /> {t.procurement.newOrder}</Button>}
            {tab === 'requests' && <Button onClick={() => setPrModal(true)}><Plus className="w-4 h-4" /> {t.procurement.newRequest}</Button>}
            {tab === 'invoices' && <Button onClick={() => setInvModal(true)}><Plus className="w-4 h-4" /> {t.procurement.newInvoice}</Button>}
            {tab === 'payments' && <Button onClick={() => setPayModal(true)}><Plus className="w-4 h-4" /> {t.procurement.newPayment}</Button>}
            {tab === 'returns' && <Button onClick={() => setRetModal(true)}><Plus className="w-4 h-4" /> {t.procurement.newReturn}</Button>}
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
          orders.length === 0 ? <EmptyState title={t.common.noData} description={t.procurement.orders} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.suppliers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={o.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium text-indigo-600">
                      <button onClick={() => navigate(`/purchases/orders/${o.id}`)} className="hover:underline">{o.orderNumber}</button>
                    </td>
                    <td className="py-2 px-3">{o.supplier.name}</td>
                    <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(o.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(o.totalAmount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'requests' && (
          requests.length === 0 ? <EmptyState title={t.common.noData} description={t.procurement.requests} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.procurement.priority}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody>
                {requests.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{r.requestNumber}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(r.priority, locale)}</Badge></td>
                    <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(r.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right">
                      {['DRAFT', 'SUBMITTED'].includes(r.status) && (
                        <Button size="sm" variant="secondary" onClick={() => approvePr.mutate(r.id)}>
                          <CheckCircle2 className="w-3.5 h-3.5" /> {t.common.approve}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'invoices' && (
          invoices.length === 0 ? <EmptyState title={t.common.noData} description={t.procurement.invoices} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.suppliers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{i.invoiceNumber}</td>
                    <td className="py-2 px-3">{i.supplier.name}</td>
                    <td className="py-2 px-3"><Badge color={i.status === 'PAID' ? 'emerald' : 'indigo'}>{localizeStatus(i.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(i.totalAmount, currency, numLocale)}</td>
                    <td className="py-2 px-3 text-right">
                      {i.status === 'DRAFT' && (
                        <Button size="sm" variant="secondary" onClick={() => approveInv.mutate(i.id)}>{t.common.approve}</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'returns' && (
          returns.length === 0 ? <EmptyState title={t.common.noData} description={t.procurement.returns} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.suppliers}</th>
                  <th className="py-2 px-3">{t.wms.reason}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody>
                {returns.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{r.returnNumber}</td>
                    <td className="py-2 px-3">{r.supplier.name}</td>
                    <td className="py-2 px-3">{r.reason}</td>
                    <td className="py-2 px-3"><Badge>{localizeStatus(r.status, locale)}</Badge></td>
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

        {tab === 'payments' && (
          payments.length === 0 ? <EmptyState title={t.common.noData} description={t.procurement.payments} /> : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.suppliers}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.common.total}</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 px-3 font-medium">{p.paymentNumber}</td>
                    <td className="py-2 px-3">{p.supplier.name}</td>
                    <td className="py-2 px-3"><Badge color="emerald">{localizeStatus(p.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(p.amount, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}

        {tab === 'reports' && report && (
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <Card className="p-4"><div className="text-xs text-slate-400">{t.procurement.totalPurchases}</div><div className="text-lg font-semibold mt-1">{formatCurrency(report.totalPurchases, currency, numLocale)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t.procurement.openOrders}</div><div className="text-lg font-semibold mt-1">{report.openOrdersCount}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t.procurement.overdueInvoices}</div><div className="text-lg font-semibold mt-1">{report.overdueInvoicesCount}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-400">{t.procurement.totalPayable}</div><div className="text-lg font-semibold mt-1">{formatCurrency(report.totalPayable, currency, numLocale)}</div></Card>
          </div>
        )}
      </Card>

      {/* Modals */}
      <Modal open={poModal} onClose={() => setPoModal(false)} title={t.procurement.newOrder}>
        <form onSubmit={(e) => { e.preventDefault(); createPo.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.suppliers}</label>
            <select value={supplierId || suppliers[0]?.id || ''} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {suppliers.map((s) => <option key={s.id} value={s.id}>{getSupplierLabel(s)}</option>)}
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
            <Input label={t.catalog.purchasePrice} type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setPoModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.create}</Button></div>
        </form>
      </Modal>

      <Modal open={prModal} onClose={() => setPrModal(false)} title={t.procurement.newRequest}>
        <form onSubmit={(e) => { e.preventDefault(); createPr.mutate(); }} className="space-y-3">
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
          <Input label={t.common.quantity} type="number" value={qty} onChange={(e) => setQty(e.target.value)} required />
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setPrModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.create}</Button></div>
        </form>
      </Modal>

      <Modal open={invModal} onClose={() => setInvModal(false)} title={t.procurement.newInvoice}>
        <form onSubmit={(e) => { e.preventDefault(); createInv.mutate(); }} className="space-y-3">
          <Input label={t.common.code} value={invNumber} onChange={(e) => setInvNumber(e.target.value)} required />
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.suppliers}</label>
            <select value={supplierId || suppliers[0]?.id || ''} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {suppliers.map((s) => <option key={s.id} value={s.id}>{getSupplierLabel(s)}</option>)}
            </select>
          </div>
          <Input label={t.common.total} type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setInvModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.create}</Button></div>
        </form>
      </Modal>

      <Modal open={payModal} onClose={() => setPayModal(false)} title={t.procurement.newPayment}>
        <form onSubmit={(e) => { e.preventDefault(); createPay.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.suppliers}</label>
            <select value={supplierId || suppliers[0]?.id || ''} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {suppliers.map((s) => <option key={s.id} value={s.id}>{getSupplierLabel(s)}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.finance}</label>
            <select value={accountId || accounts[0]?.id || ''} onChange={(e) => setAccountId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {accounts.map((a) => <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)} ({a.balance})</option>)}
            </select>
          </div>
          <Input label={t.common.total} type="number" value={price} onChange={(e) => setPrice(e.target.value)} required />
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setPayModal(false)}>{t.common.cancel}</Button><Button type="submit">{t.common.confirm}</Button></div>
        </form>
      </Modal>

      <Modal open={retModal} onClose={() => setRetModal(false)} title={t.procurement.newReturn}>
        <form onSubmit={(e) => { e.preventDefault(); createRet.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.suppliers}</label>
            <select value={supplierId || suppliers[0]?.id || ''} onChange={(e) => setSupplierId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {suppliers.map((s) => <option key={s.id} value={s.id}>{getSupplierLabel(s)}</option>)}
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

export function PurchaseOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t, locale, profile } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [tab, setTab] = useState<'overview' | 'products' | 'receipts' | 'invoices' | 'payments' | 'supplier' | 'documents' | 'comments' | 'history'>('overview');
  const [receiveQty, setReceiveQty] = useState('1');

  const { data: po } = useQuery({
    queryKey: ['purchase-order', id],
    queryFn: () =>
      apiRequest<{
        id: string;
        orderNumber: string;
        status: string;
        totalAmount: string;
        supplier: { id: string; name: string };
        items: Array<{ id: string; productId: string; orderedQty: string; receivedQty: string; unitPrice: string; lineTotal: string }>;
        invoices: Array<{ id: string; invoiceNumber: string; status: string; totalAmount: string }>;
        comments: Array<{ id: string; comment: string; createdAt: string }>;
      }>(`/purchase-orders/${id}`),
    enabled: Boolean(id),
  });

  const approvePo = useMutation({
    mutationFn: () => apiRequest(`/purchase-orders/${id}/approve`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['purchase-order', id] }),
  });

  const receivePo = useMutation({
    mutationFn: () => {
      const firstLine = po?.items[0];
      if (!firstLine) return Promise.resolve();
      return apiRequest(`/purchase-orders/${id}/receive`, {
        method: 'POST',
        body: JSON.stringify({ items: [{ itemId: firstLine.id, receiveQty: Number(receiveQty) }] }),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['purchase-order', id] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
    },
  });

  if (!po) return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;

  const tabs: Array<{ key: typeof tab; label: string }> = [
    { key: 'overview', label: t.common.details },
    { key: 'products', label: t.nav.products },
    { key: 'receipts', label: t.procurement.receiveGoods },
    { key: 'invoices', label: t.procurement.invoices },
    { key: 'payments', label: t.procurement.payments },
    { key: 'supplier', label: t.nav.suppliers },
    { key: 'documents', label: t.nav.documents },
    { key: 'comments', label: t.common.notes },
    { key: 'history', label: t.catalog.history },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${po.orderNumber} (${localizeStatus(po.status, locale)})`}
        breadcrumbs={[t.common.appName, t.nav.purchases, po.orderNumber]}
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" size="sm" onClick={() => navigate('/purchases')}><ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}</Button>
            <Button variant="secondary" size="sm" onClick={() => window.print()}><Printer className="w-3.5 h-3.5" /> {t.common.print}</Button>
            {['DRAFT', 'PENDING_APPROVAL'].includes(po.status) && (
              <Button size="sm" onClick={() => approvePo.mutate()}><CheckCircle2 className="w-3.5 h-3.5" /> {t.common.approve}</Button>
            )}
          </div>
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((tb) => (
          <Button key={tb.key} size="sm" variant={tab === tb.key ? 'primary' : 'secondary'} onClick={() => setTab(tb.key)}>{tb.label}</Button>
        ))}
      </div>

      <Card className="p-5 text-xs">
        {tab === 'overview' && (
          <div className="grid grid-cols-2 gap-4">
            <div><span className="text-slate-400">{t.nav.suppliers}:</span> <strong>{po.supplier.name}</strong></div>
            <div><span className="text-slate-400">{t.common.total}:</span> <strong>{formatCurrency(po.totalAmount, currency, numLocale)}</strong></div>
          </div>
        )}
        {tab === 'products' && (
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2">{t.procurement.orderedQty}</th>
                <th className="py-2">{t.procurement.receivedQty}</th>
                <th className="py-2 text-right">{t.common.total}</th>
              </tr>
            </thead>
            <tbody>
              {po.items.map((i) => (
                <tr key={i.id} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2">{i.orderedQty}</td>
                  <td className="py-2">{i.receivedQty}</td>
                  <td className="py-2 text-right">{formatCurrency(i.lineTotal, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {tab === 'receipts' && (
          <div className="space-y-3">
            {['APPROVED', 'SENT_TO_SUPPLIER', 'PARTIALLY_RECEIVED'].includes(po.status) ? (
              <div className="flex gap-2 items-end max-w-sm">
                <Input label={t.procurement.receiveGoods} type="number" value={receiveQty} onChange={(e) => setReceiveQty(e.target.value)} />
                <Button onClick={() => receivePo.mutate()}><PackageCheck className="w-4 h-4" /> {t.common.receive}</Button>
              </div>
            ) : (
              <div className="text-slate-500">{localizeStatus(po.status, locale)}</div>
            )}
          </div>
        )}
        {tab === 'invoices' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {po.invoices.map((inv) => (
              <div key={inv.id} className="py-2 flex justify-between">
                <span>{inv.invoiceNumber}</span>
                <Badge>{localizeStatus(inv.status, locale)}</Badge>
              </div>
            ))}
          </div>
        )}
        {!['overview', 'products', 'receipts', 'invoices'].includes(tab) && (
          <div className="text-slate-500">{po.supplier.name} — {localizeStatus(po.status, locale)}</div>
        )}
      </Card>
    </div>
  );
}
