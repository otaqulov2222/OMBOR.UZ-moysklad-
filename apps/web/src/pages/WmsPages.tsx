import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, CheckCircle2 } from 'lucide-react';
import { formatCurrency } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function WarehouseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'overview' | 'zones' | 'locations' | 'stock' | 'movements' | 'counts'>('overview');
  const [zoneName, setZoneName] = useState('');
  const [zoneCode, setZoneCode] = useState('');
  const [locCode, setLocCode] = useState('');

  const { data: wh } = useQuery({
    queryKey: ['warehouse', id],
    queryFn: () =>
      apiRequest<{
        id: string;
        name: string;
        code: string;
        type: string;
        address?: string;
        zones: Array<{ id: string; name: string; code: string; type: string }>;
        locations: Array<{ id: string; code: string; zone: string; isActive: boolean }>;
        stockBalances: Array<{ id: string; onHand: string; reserved: string; product: { name: string; sku: string } }>;
        stockMovements: Array<{ id: string; movementType: string; quantityDelta: string; createdAt: string; product: { name: string } }>;
        inventoryCounts: Array<{ id: string; countNumber: string; status: string; createdAt: string }>;
      }>(`/warehouses/${id}`),
    enabled: Boolean(id),
  });

  const addZone = useMutation({
    mutationFn: () =>
      apiRequest(`/warehouses/${id}/zones`, { method: 'POST', body: JSON.stringify({ name: zoneName, code: zoneCode }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['warehouse', id] }); setZoneName(''); setZoneCode(''); },
  });

  const addLocation = useMutation({
    mutationFn: () =>
      apiRequest(`/warehouses/${id}/locations`, { method: 'POST', body: JSON.stringify({ code: locCode, zone: wh?.zones[0]?.code || 'MAIN' }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['warehouse', id] }); setLocCode(''); },
  });

  if (!wh) return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${wh.name} (${wh.code})`}
        breadcrumbs={[t.common.appName, t.nav.warehouses, wh.code]}
        actions={
          <Button variant="secondary" size="sm" onClick={() => navigate('/warehouses')}>
            <ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}
          </Button>
        }
      />
      <div className="flex flex-wrap gap-1.5">
        {(['overview', 'zones', 'locations', 'stock', 'movements', 'counts'] as const).map((k) => (
          <Button key={k} size="sm" variant={tab === k ? 'primary' : 'secondary'} onClick={() => setTab(k)}>
            {k === 'overview' ? t.common.details : k === 'zones' ? t.wms.zones : k === 'locations' ? t.wms.locations : k === 'stock' ? t.catalog.stock : k === 'movements' ? t.catalog.movements : t.nav.inventoryCounts}
          </Button>
        ))}
      </div>
      <Card className="p-5 text-xs">
        {tab === 'overview' && (
          <div className="grid grid-cols-2 gap-4">
            <div><span className="text-slate-400">{t.wms.warehouseType}:</span> <strong>{wh.type}</strong></div>
            <div><span className="text-slate-400">{t.wms.address}:</span> <strong>{wh.address || '—'}</strong></div>
          </div>
        )}
        {tab === 'zones' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <input value={zoneName} onChange={(e) => setZoneName(e.target.value)} placeholder={t.common.name} className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5" />
              <input value={zoneCode} onChange={(e) => setZoneCode(e.target.value)} placeholder={t.common.code} className="w-28 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5" />
              <Button size="sm" onClick={() => addZone.mutate()} disabled={!zoneName || !zoneCode}>{t.wms.newZone}</Button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {wh.zones.map((z) => (
                <div key={z.id} className="py-2 flex justify-between">
                  <span>{z.name} ({z.code})</span>
                  <Badge>{z.type}</Badge>
                </div>
              ))}
            </div>
          </div>
        )}
        {tab === 'locations' && (
          <div className="space-y-4">
            <div className="flex gap-2">
              <input value={locCode} onChange={(e) => setLocCode(e.target.value)} placeholder="A-01-01" className="rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5" />
              <Button size="sm" onClick={() => addLocation.mutate()} disabled={!locCode}>{t.wms.newLocation}</Button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {wh.locations.map((l) => (
                <div key={l.id} className="py-2 flex justify-between">
                  <span className="font-mono">{l.code}</span>
                  <Badge color={l.isActive ? 'emerald' : 'slate'}>{l.zone}</Badge>
                </div>
              ))}
            </div>
          </div>
        )}
        {tab === 'stock' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {wh.stockBalances.map((b) => (
              <div key={b.id} className="py-2 flex justify-between">
                <span>{b.product.name} ({b.product.sku})</span>
                <span>{b.onHand} ({t.catalog.reserved}: {b.reserved})</span>
              </div>
            ))}
          </div>
        )}
        {tab === 'movements' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {wh.stockMovements.map((m) => (
              <div key={m.id} className="py-2 flex justify-between">
                <span>{m.product.name} — <Badge>{m.movementType}</Badge></span>
                <span className="font-semibold">{m.quantityDelta}</span>
              </div>
            ))}
          </div>
        )}
        {tab === 'counts' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {wh.inventoryCounts.map((c) => (
              <div key={c.id} className="py-2 flex justify-between">
                <span>{c.countNumber}</span>
                <Badge>{c.status}</Badge>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export function InventoryCountsPage() {
  const { t } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState('');
  const [isBlind, setIsBlind] = useState(false);

  const { data: counts = [] } = useQuery({
    queryKey: ['inventory-counts'],
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          countNumber: string;
          status: string;
          isBlind: boolean;
          warehouse: { name: string };
          items: Array<{ id: string; productId: string; systemQty: string; countedQty: string | null }>;
        }>
      >('/inventory-counts'),
  });

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/warehouses'),
  });

  const create = useMutation({
    mutationFn: () =>
      apiRequest('/inventory-counts', {
        method: 'POST',
        body: JSON.stringify({ warehouseId: warehouseId || warehouses[0]?.id, isBlind }),
      }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['inventory-counts'] }); setOpen(false); },
  });

  const approve = useMutation({
    mutationFn: (id: string) => apiRequest(`/inventory-counts/${id}/approve`, { method: 'POST' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['inventory-counts'] });
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.wms.countsTitle}
        breadcrumbs={[t.common.appName, t.nav.inventoryCounts]}
        actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> {t.wms.newCount}</Button>}
      />
      <Card className="p-4">
        {counts.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.wms.countsTitle} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">#</th>
                <th className="py-2 px-3">{t.nav.warehouses}</th>
                <th className="py-2 px-3">{t.common.status}</th>
                <th className="py-2 px-3 text-right">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody>
              {counts.map((c) => (
                <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2 px-3 font-medium">{c.countNumber}</td>
                  <td className="py-2 px-3">{c.warehouse.name}</td>
                  <td className="py-2 px-3"><Badge color={c.status === 'APPROVED' ? 'emerald' : 'indigo'}>{c.status}</Badge></td>
                  <td className="py-2 px-3 text-right">
                    {c.status !== 'APPROVED' && (
                      <Button size="sm" variant="secondary" onClick={() => approve.mutate(c.id)}>
                        <CheckCircle2 className="w-3.5 h-3.5" /> {t.common.approve}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={t.wms.newCount}>
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.warehouses}</label>
            <select value={warehouseId || warehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={isBlind} onChange={(e) => setIsBlind(e.target.checked)} />
            {t.wms.blindCount}
          </label>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function BatchesPage() {
  const { t } = useAuth();
  const { data: batches = [] } = useQuery({
    queryKey: ['stock-batches'],
    queryFn: () => apiRequest<Array<{ id: string; batchNumber: string; qtyRemaining: string; expiryDate?: string; product: { name: string; sku: string }; warehouse: { name: string } }>>('/stock/batches'),
  });
  return (
    <div className="space-y-5">
      <PageHeader title={t.wms.batchesTitle} breadcrumbs={[t.common.appName, t.nav.batches]} />
      <Card className="p-4">
        {batches.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.wms.batchesTitle} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.wms.batchNumber}</th>
                <th className="py-2 px-3">{t.catalog.productName}</th>
                <th className="py-2 px-3">{t.nav.warehouses}</th>
                <th className="py-2 px-3">{t.wms.expiryDate}</th>
                <th className="py-2 px-3 text-right">{t.common.quantity}</th>
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2 px-3 font-mono">{b.batchNumber}</td>
                  <td className="py-2 px-3">{b.product.name}</td>
                  <td className="py-2 px-3">{b.warehouse.name}</td>
                  <td className="py-2 px-3">{b.expiryDate ? new Date(b.expiryDate).toLocaleDateString() : '—'}</td>
                  <td className="py-2 px-3 text-right">{b.qtyRemaining}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function InventoryReportsPage() {
  const { profile, t, locale } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const { data } = useQuery({
    queryKey: ['stock-reports'],
    queryFn: () =>
      apiRequest<{
        totalValuation: string;
        lowStockCount: number;
        outOfStockCount: number;
        reservedCount: number;
        expiredCount: number;
        expiringSoonCount: number;
      }>('/stock/reports'),
  });

  return (
    <div className="space-y-5">
      <PageHeader title={t.wms.reportsTitle} breadcrumbs={[t.common.appName, t.nav.inventoryReports]} />
      {data && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Card className="p-4">
            <div className="text-xs text-slate-400">{t.wms.valuationReport}</div>
            <div className="text-xl font-semibold mt-1">{formatCurrency(data.totalValuation, currency, numLocale)}</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-slate-400">{t.wms.lowStockReport} / {t.wms.outOfStockReport}</div>
            <div className="text-xl font-semibold mt-1">{data.lowStockCount} / {data.outOfStockCount}</div>
          </Card>
          <Card className="p-4">
            <div className="text-xs text-slate-400">{t.wms.expiringReport}</div>
            <div className="text-xl font-semibold mt-1">{data.expiringSoonCount} / {data.expiredCount}</div>
          </Card>
        </div>
      )}
    </div>
  );
}
