import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, Archive, Download, Upload, RotateCcw } from 'lucide-react';
import { formatCurrency } from '@ombor/shared';
import { ApiClientError, apiRequest, getAccessToken } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

interface Product {
  id: string;
  name: string;
  nameUz?: string;
  nameRu?: string;
  sku: string;
  barcode?: string;
  type: string;
  purchasePrice?: string;
  salePrice: string;
  minStock: string;
  isArchived: boolean;
  category?: { id: string; name: string; nameUz?: string; nameRu?: string } | null;
  brand?: { id: string; name: string } | null;
  unit?: { id: string; shortName: string } | null;
  stockBalances?: Array<{ onHand: string; reserved: string }>;
}

export function ProductsPage() {
  const { profile, t, locale, tError } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importFileBase64, setImportFileBase64] = useState('');
  const [importPreview, setImportPreview] = useState<Array<{ rowNumber: number; sku: string; name: string; status: string; errors: string[] }> | null>(null);

  const [form, setForm] = useState({
    name: '',
    nameUz: '',
    nameRu: '',
    sku: '',
    barcode: '',
    type: 'SIMPLE',
    categoryId: '',
    purchasePrice: '0',
    salePrice: '0',
    minSalePrice: '0',
    wholesalePrice: '0',
    minStock: '5',
    trackBatch: false,
    trackSerial: false,
    trackExpiry: false,
  });

  const { data: products = [], isLoading } = useQuery({
    queryKey: ['products', search, showArchived],
    queryFn: () =>
      apiRequest<Product[]>(
        `/products?search=${encodeURIComponent(search)}&archived=${showArchived ? 'true' : 'false'}`
      ),
  });

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; nameUz?: string; nameRu?: string }>>('/categories'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/products', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          name: form.nameUz || form.name || form.nameRu,
          categoryId: form.categoryId || null,
          barcode: form.barcode || null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] });
      setModalOpen(false);
      setForm({
        name: '',
        nameUz: '',
        nameRu: '',
        sku: '',
        barcode: '',
        type: 'SIMPLE',
        categoryId: '',
        purchasePrice: '0',
        salePrice: '0',
        minSalePrice: '0',
        wholesalePrice: '0',
        minStock: '5',
        trackBatch: false,
        trackSerial: false,
        trackExpiry: false,
      });
    },
  });

  const bulkMutation = useMutation({
    mutationFn: (action: 'ARCHIVE' | 'RESTORE') =>
      apiRequest('/products/bulk', {
        method: 'POST',
        body: JSON.stringify({ ids: selectedIds, action }),
      }),
    onSuccess: () => {
      setSelectedIds([]);
      qc.invalidateQueries({ queryKey: ['products'] });
    },
  });

  const archiveMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/products/${id}/archive`, { method: 'POST' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['products'] }),
  });

  const handleExport = async (format: 'csv' | 'xlsx') => {
    const token = getAccessToken();
    const res = await fetch(`/api/v1/products/export?format=${format}&locale=${locale}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `products.${format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const b64 = String(reader.result).split(',')[1] ?? '';
      setImportFileBase64(b64);
      const preview = await apiRequest<typeof importPreview>('/products/import/preview', {
        method: 'POST',
        body: JSON.stringify({ fileBase64: b64 }),
      });
      setImportPreview(preview);
    };
    reader.readAsDataURL(file);
  };

  const confirmImportMutation = useMutation({
    mutationFn: () =>
      apiRequest('/products/import/confirm', {
        method: 'POST',
        body: JSON.stringify({ fileBase64: importFileBase64 }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['products'] });
      setImportOpen(false);
      setImportPreview(null);
      setImportFileBase64('');
    },
  });

  const displayProductName = (p: Product) =>
    locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name;

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.catalog.title}
        breadcrumbs={[t.common.appName, t.nav.products]}
        actions={
          <>
            <Button variant="secondary" size="sm" onClick={() => handleExport('csv')}>
              <Download className="w-3.5 h-3.5" />
              {t.common.exportCsv}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleExport('xlsx')}>
              <Download className="w-3.5 h-3.5" />
              {t.common.exportXlsx}
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setImportOpen(true)}>
              <Upload className="w-3.5 h-3.5" />
              {t.common.import}
            </Button>
            <Button onClick={() => setModalOpen(true)}>
              <Plus className="w-4 h-4" />
              {t.catalog.newProduct}
            </Button>
          </>
        }
      />

      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex items-center gap-3 flex-1 min-w-[240px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.common.search}
                className="w-full pl-9 pr-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <Button
              size="sm"
              variant={showArchived ? 'primary' : 'secondary'}
              onClick={() => setShowArchived((s) => !s)}
            >
              {showArchived ? t.common.archived : t.common.active}
            </Button>
          </div>

          {selectedIds.length > 0 && (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => bulkMutation.mutate(showArchived ? 'RESTORE' : 'ARCHIVE')}
              >
                {showArchived ? t.catalog.bulkRestore : t.catalog.bulkArchive} ({selectedIds.length})
              </Button>
            </div>
          )}
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">{t.common.loading}</div>
        ) : products.length === 0 ? (
          <EmptyState
            title={t.common.noData}
            description={t.catalog.title}
            action={<Button onClick={() => setModalOpen(true)}>{t.catalog.newProduct}</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2.5 px-2 w-8">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === products.length && products.length > 0}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? products.map((p) => p.id) : [])
                      }
                    />
                  </th>
                  <th className="py-2.5 px-3 font-medium">{t.catalog.productName}</th>
                  <th className="py-2.5 px-3 font-medium">{t.catalog.sku} / {t.catalog.barcode}</th>
                  <th className="py-2.5 px-3 font-medium">{t.catalog.category}</th>
                  <th className="py-2.5 px-3 font-medium">{t.catalog.productType}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{t.catalog.purchasePrice}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{t.catalog.salePrice}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{t.catalog.onHand}</th>
                  <th className="py-2.5 px-3 font-medium text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {products.map((p) => {
                  const totalStock = (p.stockBalances ?? []).reduce(
                    (acc, b) => acc + Number(b.onHand),
                    0
                  );
                  return (
                    <tr key={p.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(p.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, p.id] : prev.filter((id) => id !== p.id)
                            )
                          }
                        />
                      </td>
                      <td className="py-2.5 px-3 font-medium text-indigo-600 dark:text-indigo-400">
                        <button onClick={() => navigate(`/products/${p.id}`)} className="hover:underline text-left">
                          {displayProductName(p)}
                        </button>
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">
                        <div>{p.sku}</div>
                        {p.barcode && <div className="text-[10px] text-slate-400">{p.barcode}</div>}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">
                        {p.category ? (locale === 'ru' ? p.category.nameRu || p.category.name : p.category.nameUz || p.category.name) : '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <Badge color="indigo">{p.type}</Badge>
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {p.purchasePrice ? formatCurrency(p.purchasePrice, currency, numLocale) : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-medium tabular-nums">
                        {formatCurrency(p.salePrice, currency, numLocale)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums">{totalStock}</td>
                      <td className="py-2.5 px-3 text-right">
                        <button
                          onClick={() => archiveMutation.mutate(p.id)}
                          className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          title={p.isArchived ? t.common.restore : t.common.archive}
                        >
                          {p.isArchived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={t.catalog.newProduct}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="space-y-3"
        >
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t.common.nameUz}
              value={form.nameUz}
              onChange={(e) => setForm({ ...form, nameUz: e.target.value, name: e.target.value })}
              required
            />
            <Input
              label={t.common.nameRu}
              value={form.nameRu}
              onChange={(e) => setForm({ ...form, nameRu: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input
              label={t.catalog.sku}
              value={form.sku}
              onChange={(e) => setForm({ ...form, sku: e.target.value })}
              required
            />
            <Input
              label={t.catalog.barcode}
              value={form.barcode}
              onChange={(e) => setForm({ ...form, barcode: e.target.value })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">{t.catalog.productType}</label>
              <select
                value={form.type}
                onChange={(e) => setForm({ ...form, type: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="SIMPLE">SIMPLE</option>
                <option value="VARIANT_PARENT">VARIANT_PARENT</option>
                <option value="BUNDLE">BUNDLE</option>
                <option value="SERVICE">SERVICE</option>
                <option value="MATERIAL">MATERIAL</option>
                <option value="FINISHED_GOOD">FINISHED_GOOD</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-300">{t.catalog.category}</label>
              <select
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">—</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {locale === 'ru' ? c.nameRu || c.name : c.nameUz || c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Input
              label={t.catalog.purchasePrice}
              type="number"
              step="0.01"
              value={form.purchasePrice}
              onChange={(e) => setForm({ ...form, purchasePrice: e.target.value })}
            />
            <Input
              label={t.catalog.salePrice}
              type="number"
              step="0.01"
              value={form.salePrice}
              onChange={(e) => setForm({ ...form, salePrice: e.target.value })}
            />
            <Input
              label={t.uxExtra.minSalePrice}
              type="number"
              step="0.01"
              value={form.minSalePrice}
              onChange={(e) => setForm({ ...form, minSalePrice: e.target.value })}
            />
            <Input
              label={t.catalog.minStock}
              type="number"
              value={form.minStock}
              onChange={(e) => setForm({ ...form, minStock: e.target.value })}
            />
          </div>
          <div className="flex gap-4 text-xs pt-1">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.trackBatch} onChange={(e) => setForm({ ...form, trackBatch: e.target.checked })} />
              {t.catalog.trackBatch}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.trackSerial} onChange={(e) => setForm({ ...form, trackSerial: e.target.checked })} />
              {t.catalog.trackSerial}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.trackExpiry} onChange={(e) => setForm({ ...form, trackExpiry: e.target.checked })} />
              {t.catalog.trackExpiry}
            </label>
          </div>
          {createMutation.error && (
            <p className="text-xs text-rose-500">
              {createMutation.error instanceof ApiClientError
                ? tError(createMutation.error.code, createMutation.error.message)
                : t.common.errorOccurred}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? t.common.saving : t.common.save}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={importOpen} onClose={() => setImportOpen(false)} title={t.catalog.importProducts}>
        <div className="space-y-3 text-xs">
          <input type="file" accept=".csv,.xlsx" onChange={handleFileChange} className="block w-full" />
          {importPreview && (
            <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950">
                    <th className="p-2">#</th>
                    <th className="p-2">{t.catalog.sku}</th>
                    <th className="p-2">{t.common.name}</th>
                    <th className="p-2">{t.common.status}</th>
                  </tr>
                </thead>
                <tbody>
                  {importPreview.map((r) => (
                    <tr key={r.rowNumber} className="border-b border-slate-100 dark:border-slate-800">
                      <td className="p-2">{r.rowNumber}</td>
                      <td className="p-2">{r.sku}</td>
                      <td className="p-2">{r.name}</td>
                      <td className="p-2">
                        <Badge color={r.status === 'VALID' ? 'emerald' : 'rose'}>{r.status}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setImportOpen(false)}>{t.common.cancel}</Button>
            <Button disabled={!importPreview || confirmImportMutation.isPending} onClick={() => confirmImportMutation.mutate()}>
              {t.common.confirm}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
