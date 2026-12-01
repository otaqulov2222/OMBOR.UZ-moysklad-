import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Printer, Plus } from 'lucide-react';
import { formatCurrency, localizeStatus, localizeSystemName } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, Input, PageHeader } from '../components/ui';

interface ProductDetail {
  id: string;
  name: string;
  nameUz?: string;
  nameRu?: string;
  sku: string;
  barcode?: string;
  type: string;
  purchasePrice: string;
  salePrice: string;
  wholesalePrice: string;
  retailPrice: string;
  minStock: string;
  variants: Array<{ id: string; name: string; sku: string; barcode?: string; salePrice: string }>;
  barcodes: Array<{ id: string; barcode: string; format: string; isPrimary: boolean }>;
  priceHistory: Array<{ id: string; field: string; oldPrice: string; newPrice: string; createdAt: string }>;
  stockBalances: Array<{ id: string; onHand: string; reserved: string; warehouse: { name: string; code: string } }>;
  stockMovements: Array<{ id: string; movementType: string; quantityDelta: string; createdAt: string; warehouse: { name: string } }>;
}

export function ProductDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { profile, t, locale } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [tab, setTab] = useState<'general' | 'variants' | 'prices' | 'barcodes' | 'stock' | 'movements' | 'documents' | 'history'>('general');
  const [varName, setVarName] = useState('');
  const [varSku, setVarSku] = useState('');
  const [varPrice, setVarPrice] = useState('0');
  const [newBarcode, setNewBarcode] = useState('');

  const { data: product, isLoading } = useQuery({
    queryKey: ['product', id],
    queryFn: () => apiRequest<ProductDetail>(`/products/${id}`),
    enabled: Boolean(id),
  });

  const addVariant = useMutation({
    mutationFn: () =>
      apiRequest(`/products/${id}/variants`, {
        method: 'POST',
        body: JSON.stringify({ name: varName, sku: varSku, salePrice: varPrice }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product', id] });
      setVarName('');
      setVarSku('');
    },
  });

  const genBarcode = useMutation({
    mutationFn: () => apiRequest<{ barcode: string }>('/barcodes/generate', { method: 'POST' }),
    onSuccess: (d) => setNewBarcode(d.barcode),
  });

  const addBarcode = useMutation({
    mutationFn: () =>
      apiRequest(`/products/${id}/barcodes`, {
        method: 'POST',
        body: JSON.stringify({ barcode: newBarcode, format: 'EAN13' }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['product', id] });
      setNewBarcode('');
    },
  });

  if (isLoading || !product) {
    return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;
  }

  const tabs: Array<{ key: typeof tab; label: string }> = [
    { key: 'general', label: t.common.details },
    { key: 'variants', label: t.catalog.variants },
    { key: 'prices', label: t.catalog.prices },
    { key: 'barcodes', label: t.catalog.barcodes },
    { key: 'stock', label: t.catalog.stock },
    { key: 'movements', label: t.catalog.movements },
    { key: 'documents', label: t.catalog.documents },
    { key: 'history', label: t.catalog.history },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        title={locale === 'ru' ? product.nameRu || product.name : product.nameUz || product.name}
        breadcrumbs={[t.common.appName, t.nav.products, product.sku]}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => navigate('/products')}>
              <ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5" /> {t.catalog.printLabel}
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap gap-1.5">
        {tabs.map((tb) => (
          <Button key={tb.key} size="sm" variant={tab === tb.key ? 'primary' : 'secondary'} onClick={() => setTab(tb.key)}>
            {tb.label}
          </Button>
        ))}
      </div>

      <Card className="p-5">
        {tab === 'general' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div><span className="text-slate-400">{t.common.nameUz}:</span> <strong>{product.nameUz || product.name}</strong></div>
            <div><span className="text-slate-400">{t.common.nameRu}:</span> <strong>{product.nameRu || product.name}</strong></div>
            <div><span className="text-slate-400">{t.catalog.sku}:</span> <strong>{product.sku}</strong></div>
            <div><span className="text-slate-400">{t.catalog.barcode}:</span> <strong>{product.barcode || '—'}</strong></div>
            <div><span className="text-slate-400">{t.catalog.productType}:</span> <Badge color="indigo">{localizeStatus(product.type, locale)}</Badge></div>
            <div><span className="text-slate-400">{t.catalog.minStock}:</span> <strong>{product.minStock}</strong></div>
          </div>
        )}

        {tab === 'variants' && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
              <Input label={t.common.name} value={varName} onChange={(e) => setVarName(e.target.value)} />
              <Input label={t.catalog.sku} value={varSku} onChange={(e) => setVarSku(e.target.value)} />
              <Input label={t.catalog.salePrice} type="number" value={varPrice} onChange={(e) => setVarPrice(e.target.value)} />
              <Button onClick={() => addVariant.mutate()} disabled={!varName || !varSku}>
                <Plus className="w-4 h-4" /> {t.catalog.addVariant}
              </Button>
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2">{t.common.name}</th>
                  <th className="py-2">{t.catalog.sku}</th>
                  <th className="py-2 text-right">{t.catalog.salePrice}</th>
                </tr>
              </thead>
              <tbody>
                {product.variants.map((v) => (
                  <tr key={v.id} className="border-b border-slate-100 dark:border-slate-800">
                    <td className="py-2 font-medium">{v.name}</td>
                    <td className="py-2">{v.sku}</td>
                    <td className="py-2 text-right">{formatCurrency(v.salePrice, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {tab === 'prices' && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div><div className="text-slate-400">{t.catalog.purchasePrice}</div><div className="text-base font-semibold">{formatCurrency(product.purchasePrice, currency, numLocale)}</div></div>
              <div><div className="text-slate-400">{t.catalog.salePrice}</div><div className="text-base font-semibold">{formatCurrency(product.salePrice, currency, numLocale)}</div></div>
              <div><div className="text-slate-400">{t.uxExtra.minSalePrice}</div><div className="text-base font-semibold">{formatCurrency((product as { minSalePrice?: string }).minSalePrice ?? '0', currency, numLocale)}</div></div>
              <div><div className="text-slate-400">{t.catalog.wholesalePrice}</div><div className="text-base font-semibold">{formatCurrency(product.wholesalePrice, currency, numLocale)}</div></div>
            </div>
            <h3 className="font-semibold pt-2">{t.catalog.history}</h3>
            {product.priceHistory.map((h) => (
              <div key={h.id} className="flex justify-between py-1 border-b border-slate-100 dark:border-slate-800">
                <span>{h.field}: {h.oldPrice} → {h.newPrice}</span>
                <span className="text-slate-400">{new Date(h.createdAt).toLocaleString(numLocale)}</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'barcodes' && (
          <div className="space-y-4">
            <div className="flex gap-2 items-end">
              <Input label={t.catalog.barcode} value={newBarcode} onChange={(e) => setNewBarcode(e.target.value)} />
              <Button variant="secondary" onClick={() => genBarcode.mutate()}>{t.catalog.generateBarcode}</Button>
              <Button onClick={() => addBarcode.mutate()} disabled={!newBarcode}>{t.catalog.addBarcode}</Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {product.barcodes.map((b) => (
                <div key={b.id} className="p-3 border border-slate-200 dark:border-slate-800 rounded-lg flex justify-between items-center text-xs">
                  <div>
                    <div className="font-mono font-semibold">{b.barcode}</div>
                    <div className="text-slate-400">{b.format}</div>
                  </div>
                  <Badge color="indigo">{product.sku}</Badge>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'stock' && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2">{t.nav.warehouses}</th>
                <th className="py-2 text-right">{t.catalog.onHand}</th>
                <th className="py-2 text-right">{t.catalog.reserved}</th>
              </tr>
            </thead>
            <tbody>
              {product.stockBalances.map((b) => (
                <tr key={b.id} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2 font-medium">{localizeSystemName(b.warehouse.name, locale)}</td>
                  <td className="py-2 text-right">{b.onHand}</td>
                  <td className="py-2 text-right">{b.reserved}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {(tab === 'movements' || tab === 'history') && (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2">{t.common.date}</th>
                <th className="py-2">{t.common.status}</th>
                <th className="py-2">{t.nav.warehouses}</th>
                <th className="py-2 text-right">{t.common.quantity}</th>
              </tr>
            </thead>
            <tbody>
              {product.stockMovements.map((m) => (
                <tr key={m.id} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2 text-slate-400">{new Date(m.createdAt).toLocaleString(numLocale)}</td>
                  <td className="py-2"><Badge>{localizeStatus(m.movementType, locale)}</Badge></td>
                  <td className="py-2">{localizeSystemName(m.warehouse.name, locale)}</td>
                  <td className="py-2 text-right font-semibold">{m.quantityDelta}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {tab === 'documents' && (
          <div className="text-xs text-slate-500">{t.common.noData}</div>
        )}
      </Card>
    </div>
  );
}
