import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  ClipboardCheck,
  CreditCard,
  MinusCircle,
  MonitorSmartphone,
  PackagePlus,
  PlusCircle,
  RotateCcw,
  ShoppingCart,
  Truck,
  UserPlus,
} from 'lucide-react';
import { formatCurrency, localizeSystemName, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Input, Modal } from './ui';

export type QuickActionKind =
  | 'menu'
  | 'addProduct'
  | 'stockReceipt'
  | 'stockIssue'
  | 'stockTransfer'
  | 'inventoryCount'
  | 'createPurchase'
  | 'addCustomer'
  | 'addSupplier'
  | 'receivePayment'
  | 'processReturn';

interface ProductLite {
  id: string;
  name: string;
  nameUz?: string | null;
  nameRu?: string | null;
  sku: string;
  purchasePrice: string;
  salePrice: string;
}

interface WarehouseLite {
  id: string;
  name: string;
  code: string;
  isDefault?: boolean;
}

interface PosSaleLite {
  id: string;
  receiptNumber: string;
  status: string;
  totalAmount: string;
  returnedAmount: string;
  items: Array<{
    id: string;
    productId: string;
    productName?: string | null;
    quantity: string;
    returnedQty: string;
  }>;
  payments: Array<{ method: string; status: string }>;
}

export function useQuickActionItems() {
  const { t, hasPermission } = useAuth();
  const items = [
    {
      key: 'addProduct' as const,
      label: t.quickActions.addProduct,
      icon: PackagePlus,
      perm: PERMISSIONS.CATALOG_CREATE,
      color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/50',
    },
    {
      key: 'stockReceipt' as const,
      label: t.quickActions.stockReceipt,
      icon: PlusCircle,
      perm: PERMISSIONS.WAREHOUSE_RECEIPT,
      color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50',
    },
    {
      key: 'stockIssue' as const,
      label: t.quickActions.stockIssue,
      icon: MinusCircle,
      perm: PERMISSIONS.WAREHOUSE_ISSUE,
      color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/50',
    },
    {
      key: 'stockTransfer' as const,
      label: t.quickActions.stockTransfer,
      icon: ArrowLeftRight,
      perm: PERMISSIONS.WAREHOUSE_TRANSFER,
      color: 'text-sky-600 bg-sky-50 dark:bg-sky-950/50',
    },
    {
      key: 'inventoryCount' as const,
      label: t.quickActions.inventoryCount,
      icon: ClipboardCheck,
      perm: PERMISSIONS.WAREHOUSE_COUNT,
      color: 'text-violet-600 bg-violet-50 dark:bg-violet-950/50',
    },
    {
      key: 'quickPos' as const,
      label: t.quickActions.quickPos,
      icon: MonitorSmartphone,
      perm: PERMISSIONS.POS_OPERATE,
      color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/50',
    },
    {
      key: 'createPurchase' as const,
      label: t.quickActions.createPurchase,
      icon: ShoppingCart,
      perm: PERMISSIONS.PROCUREMENT_CREATE,
      color: 'text-slate-700 bg-slate-100 dark:bg-slate-800 dark:text-slate-200',
    },
    {
      key: 'addCustomer' as const,
      label: t.quickActions.addCustomer,
      icon: UserPlus,
      perm: PERMISSIONS.CRM_WRITE,
      color: 'text-teal-600 bg-teal-50 dark:bg-teal-950/50',
    },
    {
      key: 'addSupplier' as const,
      label: t.quickActions.addSupplier,
      icon: Truck,
      perm: PERMISSIONS.SUPPLIER_MANAGE,
      color: 'text-cyan-600 bg-cyan-50 dark:bg-cyan-950/50',
    },
    {
      key: 'receivePayment' as const,
      label: t.quickActions.receivePayment,
      icon: CreditCard,
      perm: PERMISSIONS.FINANCE_POST,
      color: 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/50',
    },
    {
      key: 'processReturn' as const,
      label: t.quickActions.processReturn,
      icon: RotateCcw,
      perm: PERMISSIONS.POS_RETURN,
      color: 'text-rose-600 bg-rose-50 dark:bg-rose-950/50',
    },
  ];
  return items.filter((item) => !item.perm || hasPermission(item.perm));
}

export function QuickActionsModal({
  action,
  onSelectAction,
  onClose,
}: {
  action: QuickActionKind | null;
  onSelectAction: (kind: QuickActionKind) => void;
  onClose: () => void;
}) {
  const { t, tError, locale, profile } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const quickItems = useQuickActionItems();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const [errorMsg, setErrorMsg] = useState<ReactiveMessage | null>(null);
  const [productSearch, setProductSearch] = useState('');
  const [productId, setProductId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [targetWarehouseId, setTargetWarehouseId] = useState('');
  const [qty, setQty] = useState('1');
  const [unitCost, setUnitCost] = useState('0');
  const [reason, setReason] = useState('');
  const [isBlind, setIsBlind] = useState(false);

  // Add Product state
  const [prodName, setProdName] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodPurchase, setProdPurchase] = useState('0');
  const [prodSale, setProdSale] = useState('0');
  const [prodMinSale, setProdMinSale] = useState('0');

  // Customer / Supplier state
  const [partyName, setPartyName] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [customerType, setCustomerType] = useState<'INDIVIDUAL' | 'COMPANY'>('INDIVIDUAL');

  // Purchase / Payment / Return state
  const [supplierId, setSupplierId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [amount, setAmount] = useState('');
  const [saleId, setSaleId] = useState('');
  const [saleItemId, setSaleItemId] = useState('');
  const [returnDisposition, setReturnDisposition] = useState<'RESTOCK' | 'WRITE_OFF'>('RESTOCK');

  useEffect(() => {
    setErrorMsg(null);
    setReason('');
    setQty('1');
  }, [action]);

  const needStockData =
    action === 'stockReceipt' ||
    action === 'stockIssue' ||
    action === 'stockTransfer' ||
    action === 'inventoryCount' ||
    action === 'createPurchase';

  const { data: products = [] } = useQuery({
    queryKey: ['qa-products'],
    queryFn: () => apiRequest<ProductLite[]>('/products?limit=250'),
    enabled: needStockData,
  });

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<WarehouseLite[]>('/warehouses'),
    enabled: needStockData,
  });

  const { data: balances = [] } = useQuery({
    queryKey: ['stock-balances'],
    queryFn: () =>
      apiRequest<Array<{ product: { id: string }; warehouse: { id: string }; onHand: string; available: string }>>(
        '/stock/balances'
      ),
    enabled: action === 'stockReceipt' || action === 'stockIssue' || action === 'stockTransfer',
  });

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/suppliers'),
    enabled: action === 'createPurchase',
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ['finance-accounts'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; type: string; balance: string }>>('/finance/accounts'),
    enabled: action === 'receivePayment',
  });

  const { data: posSales = [] } = useQuery({
    queryKey: ['qa-pos-sales'],
    queryFn: () => apiRequest<PosSaleLite[]>('/pos/sales?limit=20'),
    enabled: action === 'processReturn',
  });

  const activeWarehouseId = warehouseId || warehouses.find((w) => w.isDefault)?.id || warehouses[0]?.id || '';
  const filteredProducts = useMemo(() => {
    const term = productSearch.trim().toLowerCase();
    if (!term) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(term) ||
        (p.nameUz ?? '').toLowerCase().includes(term) ||
        (p.nameRu ?? '').toLowerCase().includes(term) ||
        p.sku.toLowerCase().includes(term)
    );
  }, [products, productSearch]);

  const activeProduct = products.find((p) => p.id === productId) ?? filteredProducts[0];
  const activeProductId = activeProduct?.id ?? '';

  useEffect(() => {
    if (action === 'stockReceipt' || action === 'createPurchase') {
      if (activeProduct) setUnitCost(activeProduct.purchasePrice || '0');
    }
  }, [action, activeProduct]);

  const currentBalance = balances.find(
    (b) => b.product.id === activeProductId && b.warehouse.id === activeWarehouseId
  );
  const currentOnHand = Number(currentBalance?.onHand ?? 0);
  const returnableSales = posSales.filter((s) => s.status === 'COMPLETED' || s.status === 'PARTIALLY_RETURNED');
  const activeSale = returnableSales.find((s) => s.id === saleId) ?? returnableSales[0];
  const activeSaleItems = (activeSale?.items ?? []).filter((it) => Number(it.quantity) - Number(it.returnedQty) > 0);
  const activeSaleItem = activeSaleItems.find((it) => it.id === saleItemId) ?? activeSaleItems[0];

  const getProductLabel = (p: ProductLite) =>
    locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name;

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['dashboard'] });
    qc.invalidateQueries({ queryKey: ['products'] });
    qc.invalidateQueries({ queryKey: ['qa-products'] });
    qc.invalidateQueries({ queryKey: ['stock-balances'] });
    qc.invalidateQueries({ queryKey: ['stock-movements'] });
    qc.invalidateQueries({ queryKey: ['warehouses'] });
    qc.invalidateQueries({ queryKey: ['inventory-counts'] });
    qc.invalidateQueries({ queryKey: ['suppliers'] });
    qc.invalidateQueries({ queryKey: ['customers'] });
    qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    qc.invalidateQueries({ queryKey: ['finance-accounts'] });
    qc.invalidateQueries({ queryKey: ['finance-txs'] });
    qc.invalidateQueries({ queryKey: ['pos-products'] });
    qc.invalidateQueries({ queryKey: ['pos-sales'] });
  };

  const submitMutation = useMutation({
    mutationFn: async () => {
      if (action === 'addProduct') {
        const sku = prodSku.trim() || `SKU-${Date.now().toString(36).toUpperCase()}`;
        return apiRequest('/products', {
          method: 'POST',
          body: JSON.stringify({
            name: prodName.trim(),
            nameUz: locale === 'uz' ? prodName.trim() : undefined,
            nameRu: locale === 'ru' ? prodName.trim() : undefined,
            sku,
            purchasePrice: prodPurchase || '0',
            salePrice: prodSale || '0',
            minSalePrice: prodMinSale || '0',
            minStock: '5',
          }),
        });
      }
      if (action === 'stockReceipt') {
        return apiRequest('/stock/receipts', {
          method: 'POST',
          body: JSON.stringify({
            warehouseId: activeWarehouseId,
            items: [{ productId: activeProductId, quantity: Number(qty), unitCost: Number(unitCost) }],
          }),
        });
      }
      if (action === 'stockIssue') {
        return apiRequest('/stock/issues', {
          method: 'POST',
          body: JSON.stringify({
            warehouseId: activeWarehouseId,
            reason: reason.trim() || undefined,
            items: [{ productId: activeProductId, quantity: Number(qty), unitCost: Number(unitCost) }],
          }),
        });
      }
      if (action === 'stockTransfer') {
        const target =
          targetWarehouseId || warehouses.find((w) => w.id !== activeWarehouseId)?.id || '';
        return apiRequest('/stock/transfers', {
          method: 'POST',
          body: JSON.stringify({
            warehouseId: activeWarehouseId,
            targetWarehouseId: target,
            items: [{ productId: activeProductId, quantity: Number(qty), unitCost: 0 }],
          }),
        });
      }
      if (action === 'inventoryCount') {
        const created = await apiRequest<{ id: string }>('/inventory-counts', {
          method: 'POST',
          body: JSON.stringify({ warehouseId: activeWarehouseId, isBlind, includeAllProducts: true }),
        });
        return { __navigateTo: `/inventory-counts/${created.id}` };
      }
      if (action === 'createPurchase') {
        return apiRequest('/purchase-orders', {
          method: 'POST',
          body: JSON.stringify({
            supplierId: supplierId || suppliers[0]?.id,
            warehouseId: activeWarehouseId,
            items: [{ productId: activeProductId, orderedQty: Number(qty), unitPrice: Number(unitCost) }],
          }),
        });
      }
      if (action === 'addCustomer') {
        return apiRequest('/customers', {
          method: 'POST',
          body: JSON.stringify({ name: partyName.trim(), phone: partyPhone.trim() || undefined, type: customerType }),
        });
      }
      if (action === 'addSupplier') {
        return apiRequest('/suppliers', {
          method: 'POST',
          body: JSON.stringify({ name: partyName.trim(), phone: partyPhone.trim() || undefined }),
        });
      }
      if (action === 'receivePayment') {
        const targetAccountId = accountId || accounts[0]?.id;
        return apiRequest('/finance/transactions', {
          method: 'POST',
          body: JSON.stringify({
            accountId: targetAccountId,
            type: 'INCOME',
            amount: String(amount),
            description: reason.trim() || t.quickActions.receivePayment,
          }),
        });
      }
      if (action === 'processReturn' && activeSale && activeSaleItem) {
        const origMethod = activeSale.payments.find((p) => p.status !== 'REVERSED')?.method || 'CASH';
        return apiRequest('/pos/returns', {
          method: 'POST',
          body: JSON.stringify({
            saleId: activeSale.id,
            reason: reason.trim() || t.quickActions.processReturn,
            restockAction: returnDisposition,
            refundMethod: origMethod,
            idempotencyKey: crypto.randomUUID(),
            items: [{ saleItemId: activeSaleItem.id, quantity: Number(qty) }],
          }),
        });
      }
      throw new Error(t.common.errorOccurred);
    },
    onSuccess: (res) => {
      invalidateAll();
      setProdName('');
      setProdSku('');
      setPartyName('');
      setPartyPhone('');
      setAmount('');
      onClose();
      if (res && typeof res === 'object' && '__navigateTo' in res && typeof res.__navigateTo === 'string') {
        navigate(res.__navigateTo);
      }
    },
    onError: (err: unknown) => {
      setErrorMsg(apiErrorMessage(err));
    },
  });

  if (!action) return null;

  const titleMap: Record<QuickActionKind, string> = {
    menu: t.quickActions.title,
    addProduct: t.quickActions.addProduct,
    stockReceipt: t.quickActions.stockReceipt,
    stockIssue: t.quickActions.stockIssue,
    stockTransfer: t.quickActions.stockTransfer,
    inventoryCount: t.quickActions.inventoryCount,
    createPurchase: t.quickActions.createPurchase,
    addCustomer: t.quickActions.addCustomer,
    addSupplier: t.quickActions.addSupplier,
    receivePayment: t.quickActions.receivePayment,
    processReturn: t.quickActions.processReturn,
  };

  return (
    <Modal open={Boolean(action)} onClose={onClose} title={titleMap[action]} maxWidth={action === 'menu' ? '2xl' : 'lg'}>
      {action === 'menu' ? (
        <div className="space-y-3">
          <p className="text-xs text-slate-500">{t.quickActions.subtitle}</p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            {quickItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    if (item.key === 'quickPos') {
                      onClose();
                      navigate('/pos');
                    } else {
                      onSelectAction(item.key);
                    }
                  }}
                  className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-500 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-left transition-colors"
                >
                  <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${item.color}`}>
                    <Icon className="w-4 h-4" />
                  </div>
                  <span className="text-xs font-medium text-slate-800 dark:text-slate-100 leading-snug">
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setErrorMsg(null);
            submitMutation.mutate();
          }}
          className="space-y-3.5"
        >
          {action === 'addProduct' && (
            <>
              <Input label={t.catalog.productName} value={prodName} onChange={(e) => setProdName(e.target.value)} required />
              <Input label={t.catalog.sku} placeholder="SKU-001" value={prodSku} onChange={(e) => setProdSku(e.target.value)} />
              <div className="grid grid-cols-3 gap-2.5">
                <Input label={t.catalog.purchasePrice} type="number" min={0} value={prodPurchase} onChange={(e) => setProdPurchase(e.target.value)} required />
                <Input label={t.catalog.salePrice} type="number" min={0} value={prodSale} onChange={(e) => setProdSale(e.target.value)} required />
                <Input label={t.uxExtra.minSalePrice} type="number" min={0} value={prodMinSale} onChange={(e) => setProdMinSale(e.target.value)} />
              </div>
            </>
          )}

          {(action === 'stockReceipt' || action === 'stockIssue' || action === 'stockTransfer') && (
            <>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  {t.uxExtra.stepSelectProduct}
                </label>
                <Input
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder={t.pos.productSearch}
                />
                <select
                  value={activeProductId}
                  onChange={(e) => setProductId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  required
                >
                  {filteredProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getProductLabel(p)} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3 items-end">
                <div>
                  <Input
                    label={t.uxExtra.stepEnterQty}
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={qty}
                    onChange={(e) => setQty(e.target.value)}
                    required
                  />
                </div>
                {action === 'stockReceipt' ? (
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
                    value={activeWarehouseId}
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

              {action === 'stockTransfer' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-600 dark:text-slate-300">{t.wms.targetWarehouse}</label>
                  <select
                    value={targetWarehouseId || warehouses.find((w) => w.id !== activeWarehouseId)?.id || ''}
                    onChange={(e) => setTargetWarehouseId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    required
                  >
                    {warehouses
                      .filter((w) => w.id !== activeWarehouseId)
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {localizeSystemName(w.name, locale)}
                        </option>
                      ))}
                  </select>
                </div>
              )}

              {action === 'stockIssue' && (
                <Input label={t.wms.reason} value={reason} onChange={(e) => setReason(e.target.value)} />
              )}

              {action === 'stockReceipt' && activeProductId && (
                <div className="rounded-lg bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 px-3 py-2 text-xs flex justify-between">
                  <span>{t.uxExtra.currentStock}: <strong>{currentOnHand}</strong></span>
                  <span>
                    {t.uxExtra.resultingStock}: <strong>{(currentOnHand + (Number(qty) || 0)).toFixed(2).replace(/\.00$/, '')}</strong>
                  </span>
                </div>
              )}
            </>
          )}

          {action === 'inventoryCount' && (
            <>
              <div className="space-y-1">
                <label className="text-xs font-medium">{t.nav.warehouses}</label>
                <select
                  value={activeWarehouseId}
                  onChange={(e) => setWarehouseId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {warehouses.map((w) => (
                    <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={isBlind} onChange={(e) => setIsBlind(e.target.checked)} />
                {t.wms.blindCount}
              </label>
            </>
          )}

          {action === 'createPurchase' && (
            <>
              <div className="space-y-1">
                <label className="text-xs font-medium">{t.nav.suppliers}</label>
                <select
                  value={supplierId || suppliers[0]?.id || ''}
                  onChange={(e) => setSupplierId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  required
                >
                  {suppliers.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium">{t.catalog.productName}</label>
                <select
                  value={activeProductId}
                  onChange={(e) => setProductId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  required
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{getProductLabel(p)} ({p.sku})</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Input label={t.common.quantity} type="number" min="0.01" step="0.01" value={qty} onChange={(e) => setQty(e.target.value)} required />
                <Input label={t.common.price} type="number" min="0" step="0.01" value={unitCost} onChange={(e) => setUnitCost(e.target.value)} required />
              </div>
            </>
          )}

          {(action === 'addCustomer' || action === 'addSupplier') && (
            <>
              <Input label={t.common.name} value={partyName} onChange={(e) => setPartyName(e.target.value)} required />
              <Input label={t.employees.phone} placeholder="+998901234567" value={partyPhone} onChange={(e) => setPartyPhone(e.target.value)} />
              {action === 'addCustomer' && (
                <div className="space-y-1">
                  <label className="text-xs font-medium">{t.sales.customerType}</label>
                  <select
                    value={customerType}
                    onChange={(e) => setCustomerType(e.target.value as 'INDIVIDUAL' | 'COMPANY')}
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="INDIVIDUAL">{t.sales.individual}</option>
                    <option value="COMPANY">{t.sales.company}</option>
                  </select>
                </div>
              )}
            </>
          )}

          {action === 'receivePayment' && (
            <>
              <div className="space-y-1">
                <label className="text-xs font-medium">{t.finance.account}</label>
                <select
                  value={accountId || accounts[0]?.id || ''}
                  onChange={(e) => setAccountId(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  required
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {localizeSystemName(a.name, locale)} ({formatCurrency(a.balance, currency, numLocale)})
                    </option>
                  ))}
                </select>
              </div>
              <Input label={t.pos.amount} type="number" min="1" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
              <Input label={t.common.notes} value={reason} onChange={(e) => setReason(e.target.value)} />
            </>
          )}

          {action === 'processReturn' && (
            <>
              {returnableSales.length === 0 ? (
                <div className="text-xs text-slate-500 py-3">{t.common.noData}</div>
              ) : (
                <>
                  <div className="space-y-1">
                    <label className="text-xs font-medium">{t.uxExtra.selectReturnSource}</label>
                    <select
                      value={activeSale?.id ?? ''}
                      onChange={(e) => {
                        setSaleId(e.target.value);
                        setSaleItemId('');
                      }}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                    >
                      {returnableSales.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.receiptNumber} — {formatCurrency(s.totalAmount, currency, numLocale)}
                        </option>
                      ))}
                    </select>
                  </div>
                  {activeSaleItem && (
                    <div className="space-y-1">
                      <label className="text-xs font-medium">{t.pos.returnItems}</label>
                      <select
                        value={activeSaleItem.id}
                        onChange={(e) => setSaleItemId(e.target.value)}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                      >
                        {activeSaleItems.map((it) => (
                          <option key={it.id} value={it.id}>
                            {it.productName || it.productId} ({Number(it.quantity) - Number(it.returnedQty)})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <Input label={t.common.quantity} type="number" min="1" step="1" value={qty} onChange={(e) => setQty(e.target.value)} required />
                    <div className="space-y-1">
                      <label className="text-xs font-medium">{t.pos.returnDisposition}</label>
                      <select
                        value={returnDisposition}
                        onChange={(e) => setReturnDisposition(e.target.value as 'RESTOCK' | 'WRITE_OFF')}
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                      >
                        <option value="RESTOCK">{t.pos.returnToStock}</option>
                        <option value="WRITE_OFF">{t.pos.writeOff}</option>
                      </select>
                    </div>
                  </div>
                  <Input label={t.pos.returnReason} value={reason} onChange={(e) => setReason(e.target.value)} required />
                </>
              )}
            </>
          )}

          {errorMsg && (
            <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-600 dark:text-rose-300">
              {resolveMessage(errorMsg, t, tError)}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t.common.cancel}
            </Button>
            {!(action === 'processReturn' && returnableSales.length === 0) && (
              <Button type="submit" disabled={submitMutation.isPending}>
                {submitMutation.isPending ? t.common.saving : t.common.confirm}
              </Button>
            )}
          </div>
        </form>
      )}
    </Modal>
  );
}
