import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, PlusCircle, MinusCircle } from 'lucide-react';
import { apiRequest } from '../lib/api';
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
  product: { name: string; sku: string };
}

export function InventoryPage() {
  const { t, locale } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'balances' | 'movements'>('balances');
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);

  const [warehouseId, setWarehouseId] = useState('');
  const [targetWarehouseId, setTargetWarehouseId] = useState('');
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [reason, setReason] = useState('');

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
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/warehouses'),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['products-all'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; sku: string }>>('/products?limit=100'),
  });

  const receiptMutation = useMutation({
    mutationFn: () =>
      apiRequest('/stock/receipts', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouses[0]?.id,
          items: [{ productId: productId || products[0]?.id, quantity: Number(quantity), unitCost: Number(unitCost) }],
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['stock-movements'] });
      setReceiptOpen(false);
    },
  });

  const issueMutation = useMutation({
    mutationFn: () =>
      apiRequest('/stock/issues', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouses[0]?.id,
          reason,
          items: [{ productId: productId || products[0]?.id, quantity: Number(quantity), unitCost: Number(unitCost) }],
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['stock-movements'] });
      setIssueOpen(false);
    },
  });

  const transferMutation = useMutation({
    mutationFn: () =>
      apiRequest('/stock/transfers', {
        method: 'POST',
        body: JSON.stringify({
          warehouseId: warehouseId || warehouses[0]?.id,
          targetWarehouseId,
          items: [{ productId: productId || products[0]?.id, quantity: Number(quantity), unitCost: 0 }],
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stock-balances'] });
      qc.invalidateQueries({ queryKey: ['stock-movements'] });
      setTransferOpen(false);
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.wms.inventoryTitle}
        breadcrumbs={[t.common.appName, t.nav.inventory]}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => setIssueOpen(true)}>
              <MinusCircle className="w-4 h-4" />
              {t.wms.goodsIssue}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setTransferOpen(true)}>
              <ArrowLeftRight className="w-4 h-4" />
              {t.wms.stockTransfer}
            </Button>
            <Button size="sm" onClick={() => setReceiptOpen(true)}>
              <PlusCircle className="w-4 h-4" />
              {t.wms.goodsReceipt}
            </Button>
          </>
        }
      />

      <div className="flex gap-2">
        <Button variant={tab === 'balances' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('balances')}>
          {t.wms.balancesTab} ({balances.length})
        </Button>
        <Button variant={tab === 'movements' ? 'primary' : 'secondary'} size="sm" onClick={() => setTab('movements')}>
          {t.wms.ledgerTab} ({movements.length})
        </Button>
      </div>

      <Card className="p-4">
        {tab === 'balances' ? (
          balances.length === 0 ? (
            <EmptyState
              title={t.common.noData}
              description={t.wms.inventoryTitle}
              action={<Button onClick={() => setReceiptOpen(true)}>{t.wms.goodsReceipt}</Button>}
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
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {balances.map((b) => (
                    <tr key={b.id}>
                      <td className="py-2 px-3 font-medium">
                        {locale === 'ru' ? b.product.nameRu || b.product.name : b.product.nameUz || b.product.name}{' '}
                        <span className="text-slate-400">({b.product.sku})</span>
                      </td>
                      <td className="py-2 px-3">{b.warehouse.name}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{b.onHand}</td>
                      <td className="py-2 px-3 text-right tabular-nums text-amber-600">{b.reserved}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold">{b.available}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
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
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 px-3 text-slate-500">{new Date(m.createdAt).toLocaleString()}</td>
                    <td className="py-2 px-3">
                      <Badge color={Number(m.quantityDelta) >= 0 ? 'emerald' : 'rose'}>{m.movementType}</Badge>
                    </td>
                    <td className="py-2 px-3 font-medium">{m.product.name}</td>
                    <td className="py-2 px-3">{m.warehouse.name}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-semibold">{m.quantityDelta}</td>
                    <td className="py-2 px-3 text-slate-400">{m.referenceType}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={receiptOpen} onClose={() => setReceiptOpen(false)} title={t.wms.goodsReceipt}>
        <form onSubmit={(e) => { e.preventDefault(); receiptMutation.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.warehouses}</label>
            <select value={warehouseId || warehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.catalog.productName}</label>
            <select value={productId || products[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.common.quantity} type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
            <Input label={t.wms.unitCost} type="number" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} required />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setReceiptOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={receiptMutation.isPending}>{t.wms.confirmPost}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={issueOpen} onClose={() => setIssueOpen(false)} title={t.wms.goodsIssue}>
        <form onSubmit={(e) => { e.preventDefault(); issueMutation.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.nav.warehouses}</label>
            <select value={warehouseId || warehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.catalog.productName}</label>
            <select value={productId || products[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {products.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>)}
            </select>
          </div>
          <Input label={t.common.quantity} type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          <Input label={t.wms.reason} value={reason} onChange={(e) => setReason(e.target.value)} />
          {issueMutation.error && (
            <p className="text-xs text-rose-500">{issueMutation.error instanceof Error ? issueMutation.error.message : t.common.errorOccurred}</p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setIssueOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={issueMutation.isPending}>{t.wms.confirmPost}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={transferOpen} onClose={() => setTransferOpen(false)} title={t.wms.stockTransfer}>
        <form onSubmit={(e) => { e.preventDefault(); transferMutation.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.wms.sourceWarehouse}</label>
            <select value={warehouseId || warehouses[0]?.id || ''} onChange={(e) => setWarehouseId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.wms.targetWarehouse}</label>
            <select value={targetWarehouseId} onChange={(e) => setTargetWarehouseId(e.target.value)} required className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              <option value="">—</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.catalog.productName}</label>
            <select value={productId || products[0]?.id || ''} onChange={(e) => setProductId(e.target.value)} className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm">
              {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <Input label={t.common.quantity} type="number" step="0.01" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
          {transferMutation.error && (
            <p className="text-xs text-rose-500">{transferMutation.error instanceof Error ? transferMutation.error.message : t.common.errorOccurred}</p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setTransferOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={transferMutation.isPending}>{t.wms.confirmPost}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
