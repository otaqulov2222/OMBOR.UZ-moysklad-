import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Plus, CheckCircle2, ClipboardCheck, Eye, Search } from 'lucide-react';
import { formatCurrency, localizeStatus, localizeSystemName, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function WarehouseDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { t, locale } = useAuth();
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
        stockBalances: Array<{ id: string; onHand: string; reserved: string; product: { name: string; nameUz?: string | null; nameRu?: string | null; sku: string } }>;
        stockMovements: Array<{ id: string; movementType: string; quantityDelta: string; createdAt: string; product: { name: string; nameUz?: string | null; nameRu?: string | null } }>;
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
        title={`${localizeSystemName(wh.name, locale)} (${wh.code})`}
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
            <div><span className="text-slate-400">{t.wms.warehouseType}:</span> <strong>{localizeStatus(wh.type, locale)}</strong></div>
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
                  <span>{localizeSystemName(z.name, locale)} ({z.code})</span>
                  <Badge>{localizeStatus(z.type, locale)}</Badge>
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
                  <Badge color={l.isActive ? 'emerald' : 'slate'}>{localizeStatus(l.zone, locale)}</Badge>
                </div>
              ))}
            </div>
          </div>
        )}
        {tab === 'stock' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {wh.stockBalances.map((b) => (
              <div key={b.id} className="py-2 flex justify-between">
                <span>{(locale === 'ru' ? b.product.nameRu || b.product.name : b.product.nameUz || b.product.name)} ({b.product.sku})</span>
                <span>{b.onHand} ({t.catalog.reserved}: {b.reserved})</span>
              </div>
            ))}
          </div>
        )}
        {tab === 'movements' && (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {wh.stockMovements.map((m) => (
              <div key={m.id} className="py-2 flex justify-between">
                <span>{(locale === 'ru' ? m.product.nameRu || m.product.name : m.product.nameUz || m.product.name)} — <Badge>{localizeStatus(m.movementType, locale)}</Badge></span>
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
                <Badge>{localizeStatus(c.status, locale)}</Badge>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

export function InventoryCountsPage() {
  const { t, tError, locale, hasPermission } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const [open, setOpen] = useState(false);
  const [warehouseId, setWarehouseId] = useState('');
  const [isBlind, setIsBlind] = useState(false);
  const [includeAllProducts, setIncludeAllProducts] = useState(true);
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  const canCreate = hasPermission(PERMISSIONS.WAREHOUSE_COUNT);

  const { data: counts = [], isLoading } = useQuery({
    queryKey: ['inventory-counts', warehouseFilter, statusFilter, search],
    queryFn: () => {
      const p = new URLSearchParams();
      if (warehouseFilter) p.set('warehouseId', warehouseFilter);
      if (statusFilter) p.set('status', statusFilter);
      if (search.trim()) p.set('search', search.trim());
      return apiRequest<
        Array<{
          id: string;
          countNumber: string;
          status: string;
          isBlind: boolean;
          notes?: string | null;
          createdAt: string;
          warehouse: { id: string; name: string };
          summary: {
            totalItems: number;
            countedItems: number;
            varianceItems: number | null;
          };
        }>
      >(`/inventory-counts?${p.toString()}`);
    },
  });

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; isDefault?: boolean }>>('/warehouses'),
  });

  const defaultWhId = warehouseId || warehouses.find((w) => w.isDefault)?.id || warehouses[0]?.id || '';

  const create = useMutation({
    mutationFn: () =>
      apiRequest<{ id: string }>('/inventory-counts', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: defaultWhId,
          isBlind,
          includeAllProducts,
          notes: notes.trim() || undefined,
        }),
      }),
    onSuccess: (created) => {
      qc.invalidateQueries({ queryKey: ['inventory-counts'] });
      setOpen(false);
      setNotes('');
      setErrMsg(null);
      navigate(`/inventory-counts/${created.id}`);
    },
    onError: (err: unknown) => {
      setErrMsg(apiErrorMessage(err));
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.wms.countsTitle}
        breadcrumbs={[t.common.appName, t.nav.inventoryCounts]}
        actions={
          canCreate ? (
            <Button onClick={() => { setErrMsg(null); setOpen(true); }}>
              <Plus className="w-4 h-4" /> {t.wms.newCount}
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.common.search}
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
          >
            <option value="">{t.common.all}</option>
            {(['IN_PROGRESS', 'PENDING_APPROVAL', 'APPROVED', 'CANCELLED'] as const).map((st) => (
              <option key={st} value={st}>{localizeStatus(st, locale)}</option>
            ))}
          </select>
          {warehouses.length > 1 && (
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            >
              <option value="">{t.nav.warehouses}: {t.common.all}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>
              ))}
            </select>
          )}
        </div>
      </div>

      <Card className="p-4">
        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-400">{t.common.loading}</div>
        ) : counts.length === 0 ? (
          <EmptyState
            title={t.common.noData}
            description={t.wms.countsTitle}
            action={
              canCreate ? (
                <Button onClick={() => setOpen(true)}>
                  <Plus className="w-4 h-4" /> {t.wms.newCount}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">#</th>
                  <th className="py-2 px-3">{t.nav.warehouses}</th>
                  <th className="py-2 px-3">{t.wms.countProgress}</th>
                  <th className="py-2 px-3">{t.wms.variance}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3">{t.common.date}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {counts.map((c) => {
                  const total = c.summary?.totalItems ?? 0;
                  const counted = c.summary?.countedItems ?? 0;
                  const pct = total > 0 ? Math.round((counted / total) * 100) : 0;
                  const closed = c.status === 'APPROVED' || c.status === 'CANCELLED';
                  return (
                    <tr
                      key={c.id}
                      onClick={() => navigate(`/inventory-counts/${c.id}`)}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-2.5 px-3 font-medium">
                        <div>{c.countNumber}</div>
                        {c.isBlind && (
                          <span className="text-[10px] text-amber-600">{t.wms.countModeBlind}</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3">{localizeSystemName(c.warehouse.name, locale)}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums">{counted}/{total}</span>
                          <div className="w-16 h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div className="h-full bg-indigo-600" style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3">
                        {c.summary?.varianceItems === null ? (
                          <span className="text-slate-400">***</span>
                        ) : c.summary?.varianceItems > 0 ? (
                          <Badge color="amber">{c.summary.varianceItems}</Badge>
                        ) : (
                          <Badge color="slate">0</Badge>
                        )}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge color={c.status === 'APPROVED' ? 'emerald' : c.status === 'CANCELLED' ? 'rose' : 'indigo'}>
                          {localizeStatus(c.status, locale)}
                        </Badge>
                      </td>
                      <td className="py-2.5 px-3 text-slate-400">
                        {new Date(c.createdAt).toLocaleDateString(numLocale)}
                      </td>
                      <td className="py-2.5 px-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <Button
                          size="sm"
                          variant={closed ? 'secondary' : 'primary'}
                          onClick={() => navigate(`/inventory-counts/${c.id}`)}
                        >
                          {closed ? (
                            <>
                              <Eye className="w-3.5 h-3.5" /> {t.wms.countView}
                            </>
                          ) : (
                            <>
                              <ClipboardCheck className="w-3.5 h-3.5" /> {t.wms.countContinue}
                            </>
                          )}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title={t.wms.newCount}>
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.warehouses}</label>
            {warehouses.length <= 1 ? (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 px-3 py-2 text-xs">
                <span className="font-medium">{localizeSystemName(warehouses[0]?.name, locale)}</span>
                <Badge color="indigo">{t.uxExtra.autoSelected}</Badge>
              </div>
            ) : (
              <select
                value={defaultWhId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>
                ))}
              </select>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={includeAllProducts} onChange={(e) => setIncludeAllProducts(e.target.checked)} />
            {t.wms.countIncludeAll}
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={isBlind} onChange={(e) => setIsBlind(e.target.checked)} />
            {t.wms.blindCount}
          </label>
          <Input label={t.common.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />
          {errMsg && <p className="text-xs text-rose-500">{resolveMessage(errMsg, t, tError)}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={create.isPending || !defaultWhId}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function BatchesPage() {
  const { t, locale } = useAuth();
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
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
                  <td className="py-2 px-3">{localizeSystemName(b.warehouse.name, locale)}</td>
                  <td className="py-2 px-3">{b.expiryDate ? new Date(b.expiryDate).toLocaleDateString(numLocale) : '—'}</td>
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
