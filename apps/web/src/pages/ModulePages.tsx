import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { formatCurrency } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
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
            <button className="w-full text-left" onClick={() => navigate(`/warehouses/${w.id}`)}>
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-semibold text-sm">{w.name}</div>
                  <div className="text-xs text-slate-400">{w.code}</div>
                </div>
                <Badge color={w.isDefault ? 'indigo' : 'slate'}>{w.type}</Badge>
              </div>
              {w.stats && (
                <div className="mt-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-between text-xs text-slate-500">
                  <span>{w.stats.productCount} SKU</span>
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
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function SuppliersPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; phone?: string; balance: string }>>('/suppliers'),
  });

  const create = useMutation({
    mutationFn: () => apiRequest('/suppliers', { method: 'POST', body: JSON.stringify({ name, phone }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['suppliers'] });
      setOpen(false);
      setName('');
      setPhone('');
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Suppliers"
        breadcrumbs={['Ombor.uz', 'Suppliers']}
        actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Add Supplier</Button>}
      />
      <Card className="p-4">
        {suppliers.length === 0 ? (
          <EmptyState title="No suppliers" description="Add suppliers to create purchase orders and track procurement." />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">Name</th>
                <th className="py-2 px-3">Phone</th>
                <th className="py-2 px-3 text-right">Balance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {suppliers.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 px-3 font-medium">{s.name}</td>
                  <td className="py-2 px-3 text-slate-500">{s.phone || '—'}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{s.balance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Add Supplier">
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
          <Input label="Company Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function PurchasesPage() {
  const { profile } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const { data: orders = [] } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => apiRequest<Array<{ id: string; orderNumber: string; status: string; totalAmount: string; supplier: { name: string } }>>('/purchase-orders'),
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Procurement & Purchase Orders" breadcrumbs={['Ombor.uz', 'Purchases']} />
      <Card className="p-4">
        {orders.length === 0 ? (
          <EmptyState title="No purchase orders" description="Create purchase orders to procure stock from your suppliers." />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">Order #</th>
                <th className="py-2 px-3">Supplier</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="py-2 px-3 font-medium">{o.orderNumber}</td>
                  <td className="py-2 px-3">{o.supplier.name}</td>
                  <td className="py-2 px-3"><Badge color="indigo">{o.status}</Badge></td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(o.totalAmount, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function SalesPage() {
  const { profile } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const { data: orders = [] } = useQuery({
    queryKey: ['customer-orders'],
    queryFn: () => apiRequest<Array<{ id: string; orderNumber: string; status: string; channel: string; totalAmount: string; customer?: { name: string } | null }>>('/customer-orders'),
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Sales & Customer Orders" breadcrumbs={['Ombor.uz', 'Sales']} />
      <Card className="p-4">
        {orders.length === 0 ? (
          <EmptyState title="No customer orders" description="Orders from direct sales, e-commerce, and marketplaces appear here." />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">Order #</th>
                <th className="py-2 px-3">Customer</th>
                <th className="py-2 px-3">Channel</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="py-2 px-3 font-medium">{o.orderNumber}</td>
                  <td className="py-2 px-3">{o.customer?.name ?? 'Walk-in'}</td>
                  <td className="py-2 px-3"><Badge>{o.channel}</Badge></td>
                  <td className="py-2 px-3"><Badge color="indigo">{o.status}</Badge></td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(o.totalAmount, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function CustomersPage() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  const { data: customers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; phone?: string; type: string; totalSpent: string }>>('/customers'),
  });

  const create = useMutation({
    mutationFn: () => apiRequest('/customers', { method: 'POST', body: JSON.stringify({ name, phone }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['customers'] });
      setOpen(false);
      setName('');
      setPhone('');
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Customers & CRM"
        breadcrumbs={['Ombor.uz', 'Customers']}
        actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> Add Customer</Button>}
      />
      <Card className="p-4">
        {customers.length === 0 ? (
          <EmptyState title="No customers yet" description="Add customers to track sales, loyalty points, and receivables." />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">Name</th>
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3">Phone</th>
                <th className="py-2 px-3 text-right">Total Spent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {customers.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 px-3 font-medium">{c.name}</td>
                  <td className="py-2 px-3"><Badge>{c.type}</Badge></td>
                  <td className="py-2 px-3 text-slate-500">{c.phone || '—'}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{c.totalSpent}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title="Add Customer">
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
          <Input label="Customer Name" value={name} onChange={(e) => setName(e.target.value)} required />
          <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit">Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function FinancePage() {
  const { profile } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const { data: accounts = [] } = useQuery({
    queryKey: ['finance-accounts'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; type: string; balance: string; currency: string }>>('/finance/accounts'),
  });
  const { data: txs = [] } = useQuery({
    queryKey: ['finance-txs'],
    queryFn: () => apiRequest<Array<{ id: string; type: string; amount: string; status: string; description?: string; createdAt: string; account: { name: string } }>>('/finance/transactions'),
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Financial Management & Ledger" breadcrumbs={['Ombor.uz', 'Finance']} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {accounts.map((a) => (
          <Card key={a.id} className="p-4">
            <div className="text-xs text-slate-400">{a.type}</div>
            <div className="text-sm font-medium mt-0.5">{a.name}</div>
            <div className="text-lg font-semibold mt-2 tabular-nums">{formatCurrency(a.balance, a.currency || currency)}</div>
          </Card>
        ))}
      </div>
      <Card className="p-4">
        <h2 className="text-sm font-semibold mb-3">Immutable Financial Ledger</h2>
        {txs.length === 0 ? (
          <EmptyState title="No financial transactions" description="Posted income, expenses, and reversals appear here." />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">Date</th>
                <th className="py-2 px-3">Account</th>
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {txs.map((t) => (
                <tr key={t.id}>
                  <td className="py-2 px-3 text-slate-500">{new Date(t.createdAt).toLocaleDateString()}</td>
                  <td className="py-2 px-3">{t.account.name}</td>
                  <td className="py-2 px-3"><Badge color={t.type === 'INCOME' ? 'emerald' : 'rose'}>{t.type}</Badge></td>
                  <td className="py-2 px-3"><Badge>{t.status}</Badge></td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(t.amount, currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function ManufacturingPage() {
  const { data: orders = [] } = useQuery({
    queryKey: ['mfg-orders'],
    queryFn: () => apiRequest<Array<{ id: string; orderNumber: string; status: string; plannedQty: string; completedQty: string; bom: { name: string } }>>('/manufacturing/orders'),
  });
  return (
    <div className="space-y-5">
      <PageHeader title="Manufacturing & BOM" breadcrumbs={['Ombor.uz', 'Manufacturing']} />
      <Card className="p-4">
        {orders.length === 0 ? (
          <EmptyState title="No production orders" description="Define Bills of Materials and launch production orders." />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">Order #</th>
                <th className="py-2 px-3">Recipe / BOM</th>
                <th className="py-2 px-3">Status</th>
                <th className="py-2 px-3 text-right">Planned</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td className="py-2 px-3 font-medium">{o.orderNumber}</td>
                  <td className="py-2 px-3">{o.bom.name}</td>
                  <td className="py-2 px-3"><Badge color="indigo">{o.status}</Badge></td>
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
  const { data: employees = [] } = useQuery({
    queryKey: ['employees'],
    queryFn: () => apiRequest<Array<{ id: string; position?: string; user: { fullName: string; email: string }; role: { name: string } }>>('/employees'),
  });
  return (
    <div className="space-y-5">
      <PageHeader title="Employees & Roles" breadcrumbs={['Ombor.uz', 'Employees']} />
      <Card className="p-4">
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <th className="py-2 px-3">Name</th>
              <th className="py-2 px-3">Email</th>
              <th className="py-2 px-3">Role</th>
              <th className="py-2 px-3">Position</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {employees.map((e) => (
              <tr key={e.id}>
                <td className="py-2 px-3 font-medium">{e.user.fullName}</td>
                <td className="py-2 px-3 text-slate-500">{e.user.email}</td>
                <td className="py-2 px-3"><Badge color="indigo">{e.role.name}</Badge></td>
                <td className="py-2 px-3">{e.position || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

export function IntegrationsPage() {
  const { data: integrations = [] } = useQuery({
    queryKey: ['integrations'],
    queryFn: () => apiRequest<Array<{ id: string; provider: string; name: string; isEnabled: boolean }>>('/integrations'),
  });
  const providers = ['MOYSKLAD', 'UZUM_MARKET', 'WILDBERRIES', 'OZON', 'TELEGRAM', 'PAYME', 'CLICK', 'ASL_BELGISI', 'DIDOX'];
  return (
    <div className="space-y-5">
      <PageHeader title="Integrations & Marketplaces" breadcrumbs={['Ombor.uz', 'Integrations']} />
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {providers.map((p) => {
          const active = integrations.find((i) => i.provider === p);
          return (
            <Card key={p} className="p-4 flex items-center justify-between">
              <div>
                <div className="text-sm font-semibold">{p.replace('_', ' ')}</div>
                <div className="text-xs text-slate-400">{active ? active.name : 'Not configured'}</div>
              </div>
              <Badge color={active?.isEnabled ? 'emerald' : 'slate'}>
                {active?.isEnabled ? 'Active' : 'Disabled'}
              </Badge>
            </Card>
          );
        })}
      </div>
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
