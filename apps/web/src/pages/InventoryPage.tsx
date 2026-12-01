import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, MinusCircle, PlusCircle, Search } from 'lucide-react';
import { localizeStatus, localizeSystemName, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, dictMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

interface StockBalanceRow {
  id: string;
  onHand: string;
  reserved: string;
  available: string;
  warehouse: { id: string; name: string; code: string };
  product: { id: string; name: string; nameUz?: string; nameRu?: string; sku: string; minStock: string };
}

interface StockMovementRow {
  id: string;
  movementType: string;
  quantityDelta: string;
  unitCost: string;
  referenceType: string;
  createdAt: string;
  warehouse: { name: string };
  product: { name: string; nameUz?: string; nameRu?: string; sku: string };
}

interface ProductOption {
  id: string;
  name: string;
  nameUz?: string | null;
  nameRu?: string | null;
  sku: string;
  purchasePrice: string;
}

export function InventoryPage() {
  const { t, tError, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const [tab, setTab] = useState<'balances' | 'movements'>('balances');
  const [searchFilter, setSearchFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');

  const [activeModal, setActiveModal] = useState<'receipt' | 'issue' | 'transfer' | null>(null);
  const [productQuery, setProductQuery] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [targetWarehouseId, setTargetWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<ReactiveMessage | null>(null);
  const [bannerMsg, setBannerMsg] = useState<ReactiveMessage | null>(null);

  const { data: balances = [] } = useQuery({
    queryKey: ['stock-balances'],
    queryFn: () => apiRequest<StockBalanceRow[]>('/stock/balances'),
  });

  const { data: movements = [] } = useQuery({
    queryKey: ['stock-movements'],
    queryFn: () => apiRequest<StockMovementRow[]>('/stock/movements'),
  });

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; isDefault?: boolean }>>('/warehouses'),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<ProductOption[]>('/products?limit=250'),
  });

  // Handle deep links like /inventory?action=receipt&productId=...&warehouseId=...
  useEffect(() => {
    const action = searchParams.get('action');
    const pId = searchParams.get('productId');
    const wId = searchParams.get('warehouseId');
    if (action === 'receipt' || action === 'issue' || action === 'transfer') {
      if (pId) setProductId(pId);
      if (wId) setWarehouseId(wId);
      setFormError(null);
      setActiveModal(action);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const effectiveWarehouseId = warehouseId || warehouses.find((w) => w.isDefault)?.id || warehouses[0]?.id || '';
  const filteredModalProducts = useMemo(() => {
    const term = productQuery.trim().toLowerCase();
    if (!term) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(term) ||
        (p.nameUz ?? '').toLowerCase().includes(term) ||
        (p.nameRu ?? '').toLowerCase().includes(term) ||
        p.sku.toLowerCase().includes(term)
    );
  }, [products, productQuery]);

  const selectedProduct = products.find((p) => p.id === productId) ?? filteredModalProducts[0];
  const effectiveProductId = selectedProduct?.id ?? '';

  useEffect(() => {
    if (activeModal === 'receipt' && selectedProduct) {
      setUnitCost(selectedProduct.purchasePrice || '0');
    }
  }, [activeModal, selectedProduct]);

  const currentStockRow = balances.find(
    (b) => b.product.id === effectiveProductId && b.warehouse.id === effectiveWarehouseId
  );
  const currentOnHand = Number(currentStockRow?.onHand ?? 0);

  const getProductLabel = (p: { name: string; nameUz?: string | null; nameRu?: string | null }) =>
    locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name;

  const invalidateStock = () => {
    qc.invalidateQueries({ queryKey: ['stock-balances'] });
    qc.invalidateQueries({ queryKey: ['stock-movements'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['pos-products'] });
    qc.invalidateQueries({ queryKey: ['products'] });
  };

  const stockMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveWarehouseId || !effectiveProductId) {
        throw new Error(t.common.noData);
      }
      if (activeModal === 'receipt') {
        return apiRequest('/stock/receipts', {
          method: 'POST',
          body: JSON.stringify({
            warehouseId: effectiveWarehouseId,
            items: [{ productId: effectiveProductId, quantity: Number(quantity), unitCost: Number(unitCost) }],
          }),
        });
      }
      if (activeModal === 'issue') {
        return apiRequest('/stock/issues', {
          method: 'POST',
          body: JSON.stringify({
            warehouseId: effectiveWarehouseId,
            reason: reason.trim() || undefined,
            items: [{ productId: effectiveProductId, quantity: Number(quantity), unitCost: Number(unitCost) }],
          }),
        });
      }
      const target =
        targetWarehouseId || warehouses.find((w) => w.id !== effectiveWarehouseId)?.id || '';
      return apiRequest('/stock/transfers', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: effectiveWarehouseId,
          targetWarehouseId: target,
          items: [{ productId: effectiveProductId, quantity: Number(quantity), unitCost: 0 }],
        }),
      });
    },
    onSuccess: () => {
      invalidateStock();
      setBannerMsg(
        dictMessage((tr) => (activeModal === 'receipt' ? tr.uxExtra.stockReceiptDone : tr.common.successSaved))
      );
      setActiveModal(null);
      setReason('');
      setQuantity('1');
      setFormError(null);
    },
    onError: (err: unknown) => {
      setFormError(apiErrorMessage(err));
    },
  });

  const filteredBalances = balances.filter((b) => {
    if (warehouseFilter && b.warehouse.id !== warehouseFilter) return false;
    if (!searchFilter.trim()) return true;
    const term = searchFilter.toLowerCase();
    return (
      getProductLabel(b.product).toLowerCase().includes(term) ||
      b.product.sku.toLowerCase().includes(term)
    );
  });

  const filteredMovements = movements.filter((m) => {
    if (!searchFilter.trim()) return true;
    const term = searchFilter.toLowerCase();
    return (
      getProductLabel(m.product).toLowerCase().includes(term) ||
      m.product.sku.toLowerCase().includes(term)
    );
  });

  const canReceipt = hasPermission(PERMISSIONS.WAREHOUSE_RECEIPT);
  const canIssue = hasPermission(PERMISSIONS.WAREHOUSE_ISSUE);
  const canTransfer = hasPermission(PERMISSIONS.WAREHOUSE_TRANSFER) && warehouses.length > 1;

  const modalTitle =
    activeModal === 'receipt'
      ? t.wms.goodsReceipt
      : activeModal === 'issue'
      ? t.wms.goodsIssue
      : t.wms.stockTransfer;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.wms.inventoryTitle}
        breadcrumbs={[t.common.appName, t.nav.inventory]}
        actions={
          <>
            {canIssue && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setFormError(null);
                  setActiveModal('issue');
                }}
              >
                <MinusCircle className="w-4 h-4" />
                {t.wms.goodsIssue}
              </Button>
            )}
            {canTransfer && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setFormError(null);
                  setActiveModal('transfer');
                }}
              >
                <ArrowLeftRight className="w-4 h-4" />
                {t.wms.stockTransfer}
              </Button>
            )}
            {canReceipt && (
              <Button
                size="sm"
                onClick={() => {
                  setFormError(null);
                  setActiveModal('receipt');
                }}
              >
                <PlusCircle className="w-4 h-4" />
                {t.wms.goodsReceipt}
              </Button>
            )}
          </>
        }
      />

      {bannerMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300 flex justify-between items-center">
          <span>{resolveMessage(bannerMsg, t, tError)}</span>
          <button type="button" onClick={() => setBannerMsg(null)} className="underline">
            {t.common.close}
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button variant={tab === 'balances' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('balances')}>
            {t.wms.balancesTab} ({filteredBalances.length})
          </Button>
          <Button variant={tab === 'movements' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('movements')}>
            {t.wms.ledgerTab} ({filteredMovements.length})
          </Button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder={t.common.search}
              className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 focus:outline-none focus:border-indigo-500"
            />
          </div>
          {warehouses.length > 1 && tab === 'balances' && (
            <select
              value={warehouseFilter}
              onChange={(e) => setWarehouseFilter(e.target.value)}
              className="text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5"
            >
              <option value="">{t.common.all}</option>
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>
                  {localizeSystemName(w.name, locale)}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <Card className="p-4">
        {tab === 'balances' ? (
          filteredBalances.length === 0 ? (
            <EmptyState
              title={t.common.noData}
              description={t.wms.inventoryTitle}
              action={
                canReceipt ? (
                  <Button
                    onClick={() => {
                      setFormError(null);
                      setActiveModal('receipt');
                    }}
                  >
                    {t.wms.goodsReceipt}
                  </Button>
                ) : undefined
              }
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">{t.catalog.productName}</th>
                    <th className="py-2 px-3">{t.nav.warehouses}</th>
                    <th className="py-2 px-3 text-right">{t.catalog.onHand}</th>
                    <th className="py-2 px-3 text-right">{t.catalog.reserved}</th>
                    <th className="py-2 px-3 text-right">{t.catalog.available}</th>
                    {canReceipt && <th className="py-2 px-3 text-right">{t.common.actions}</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredBalances.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 px-3 font-medium">
                        {getProductLabel(b.product)}{' '}
                        <span className="text-slate-400">({b.product.sku})</span>
                      </td>
                      <td className="py-2 px-3">{localizeSystemName(b.warehouse.name, locale)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{b.onHand}</td>
                      <td className="py-2 px-3 text-right tabular-nums text-amber-600">{b.reserved}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold">{b.available}</td>
                      {canReceipt && (
                        <td className="py-2 px-3 text-right">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setProductId(b.product.id);
                              setWarehouseId(b.warehouse.id);
                              setFormError(null);
                              setActiveModal('receipt');
                            }}
                          >
                            +{t.wms.goodsReceipt}
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredMovements.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.wms.ledgerTab} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.common.date}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3">{t.catalog.productName}</th>
                  <th className="py-2 px-3">{t.nav.warehouses}</th>
                  <th className="py-2 px-3 text-right">{t.common.quantity}</th>
                  <th className="py-2 px-3">{t.common.notes}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredMovements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 px-3 text-slate-500">
                      {new Date(m.createdAt).toLocaleString(numLocale)}
                    </td>
                    <td className="py-2 px-3">
                      <Badge color={Number(m.quantityDelta) >= 0 ? 'emerald' : 'rose'}>
                        {localizeStatus(m.movementType, locale)}
                      </Badge>
                    </td>
                    <td className="py-2 px-3 font-medium">{getProductLabel(m.product)}</td>
                    <td className="py-2 px-3">{localizeSystemName(m.warehouse.name, locale)}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-semibold">{m.quantityDelta}</td>
                    <td className="py-2 px-3 text-slate-400">{localizeStatus(m.referenceType, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Unified 4-Step Stock Operation Modal */}
      <Modal open={Boolean(activeModal)} onClose={() => setActiveModal(null)} title={modalTitle}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFormError(null);
            stockMutation.mutate();
          }}
          className="space-y-3.5"
        >
          {/* Step 1: Product */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {t.uxExtra.stepSelectProduct}
            </label>
            <Input
              value={productQuery}
              onChange={(e) => setProductQuery(e.target.value)}
              placeholder={t.pos.productSearch}
            />
            <select
              value={effectiveProductId}
              onChange={(e) => setProductId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              required
            >
              {filteredModalProducts.map((p) => (
                <option key={p.id} value={p.id}>
                  {getProductLabel(p)} ({p.sku})
                </option>
              ))}
            </select>
          </div>

          {/* Step 2: Quantity (+ quick pills & unit cost on receipt) */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-3 items-end">
              <Input
                label={t.uxExtra.stepEnterQty}
                type="number"
                min="0.01"
                step="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                required
              />
              {activeModal === 'receipt' ? (
                <Input
                  label={t.wms.unitCost}
                  type="number"
                  min="0"
                  step="0.01"
                  value={unitCost}
                  onChange={(e) => setUnitCost(e.target.value)}
                  required
                />
              ) : (
                <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2 text-xs">
                  <span className="text-slate-400">{t.uxExtra.currentStock}: </span>
                  <strong className="tabular-nums">{currentOnHand}</strong>
                </div>
              )}
            </div>
            <div className="flex gap-1.5">
              {[1, 5, 10, 50].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setQuantity(String(preset))}
                  className="px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  +{preset}
                </button>
              ))}
            </div>
          </div>

          {/* Step 3: Warehouse (Auto-selected when 1 warehouse) */}
          <div className="space-y-1">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
              {warehouses.length <= 1 ? t.uxExtra.stepWarehouseAuto : t.uxExtra.stepSelectWarehouse}
            </label>
            {warehouses.length <= 1 ? (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/40 px-3 py-2 text-xs">
                <span className="font-medium">{localizeSystemName(warehouses[0]?.name, locale)}</span>
                <Badge color="indigo">{t.uxExtra.autoSelected}</Badge>
              </div>
            ) : (
              <select
                value={effectiveWarehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {localizeSystemName(w.name, locale)}
                  </option>
                ))}
              </select>
            )}
          </div>

          {activeModal === 'transfer' && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">{t.wms.targetWarehouse}</label>
              <select
                value={targetWarehouseId || warehouses.find((w) => w.id !== effectiveWarehouseId)?.id || ''}
                onChange={(e) => setTargetWarehouseId(e.target.value)}
                required
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {warehouses
                  .filter((w) => w.id !== effectiveWarehouseId)
                  .map((w) => (
                    <option key={w.id} value={w.id}>
                      {localizeSystemName(w.name, locale)}
                    </option>
                  ))}
              </select>
            </div>
          )}

          {activeModal === 'issue' && (
            <Input label={t.wms.reason} value={reason} onChange={(e) => setReason(e.target.value)} />
          )}

          {/* Step 4 preview */}
          {activeModal === 'receipt' && effectiveProductId && (
            <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 px-3 py-2 text-xs flex justify-between">
              <span>
                {t.uxExtra.currentStock}: <strong>{currentOnHand}</strong>
              </span>
              <span>
                {t.uxExtra.resultingStock}:{' '}
                <strong>{(currentOnHand + (Number(quantity) || 0)).toFixed(2).replace(/\.00$/, '')}</strong>
              </span>
            </div>
          )}

          {formError && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-600 dark:text-rose-300">
              {resolveMessage(formError, t, tError)}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setActiveModal(null)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={stockMutation.isPending || !effectiveProductId}>
              {stockMutation.isPending ? t.common.saving : t.wms.confirmPost}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
