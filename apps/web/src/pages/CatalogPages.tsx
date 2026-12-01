import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { localizeSystemName, localizeUnitShortName } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function CategoriesPage() {
  const { t, locale, tError } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [nameUz, setNameUz] = useState('');
  const [nameRu, setNameRu] = useState('');
  const [parentId, setParentId] = useState('');
  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          name: string;
          nameUz?: string;
          nameRu?: string;
          parent?: { name: string } | null;
          _count: { products: number };
        }>
      >('/categories'),
  });

  const create = useMutation({
    mutationFn: () =>
      apiRequest('/categories', {
        method: 'POST',
        body: JSON.stringify({
          name: nameUz || nameRu,
          nameUz,
          nameRu,
          parentId: parentId || null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['categories'] });
      setOpen(false);
      setNameUz('');
      setNameRu('');
      setParentId('');
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => apiRequest(`/categories/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setErrMsg(null);
      qc.invalidateQueries({ queryKey: ['categories'] });
    },
    onError: (err) => {
      setErrMsg(apiErrorMessage(err));
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.categories}
        breadcrumbs={[t.common.appName, t.nav.categories]}
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="w-4 h-4" /> {t.common.create}
          </Button>
        }
      />

      {errMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 text-xs text-rose-600">{resolveMessage(errMsg, t, tError)}</div>
      )}

      <Card className="p-4">
        {categories.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.nav.categories} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.common.name}</th>
                <th className="py-2 px-3">{t.catalog.parentCategory}</th>
                <th className="py-2 px-3 text-right">{t.catalog.productCount}</th>
                <th className="py-2 px-3 text-right">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {categories.map((c) => (
                <tr key={c.id}>
                  <td className="py-2 px-3 font-medium">
                    {locale === 'ru' ? c.nameRu || c.name : c.nameUz || c.name}
                  </td>
                  <td className="py-2 px-3 text-slate-400">{c.parent?.name || t.catalog.noParent}</td>
                  <td className="py-2 px-3 text-right">
                    <Badge>{c._count.products}</Badge>
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      onClick={() => remove.mutate(c.id)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      title={t.common.delete}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={open} onClose={() => setOpen(false)} title={t.nav.categories}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
          className="space-y-3"
        >
          <Input label={t.common.nameUz} value={nameUz} onChange={(e) => setNameUz(e.target.value)} required />
          <Input label={t.common.nameRu} value={nameRu} onChange={(e) => setNameRu(e.target.value)} required />
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.catalog.parentCategory}</label>
            <select
              value={parentId}
              onChange={(e) => setParentId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="">{t.catalog.noParent}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {locale === 'ru' ? c.nameRu || c.name : c.nameUz || c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function PriceListsPage() {
  const { t } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('UZS');

  const { data: lists = [] } = useQuery({
    queryKey: ['price-lists'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; currency: string; _count: { prices: number } }>>('/price-lists'),
  });

  const create = useMutation({
    mutationFn: () => apiRequest('/price-lists', { method: 'POST', body: JSON.stringify({ name, currency }) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['price-lists'] });
      setOpen(false);
      setName('');
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.nav.priceLists}
        breadcrumbs={[t.common.appName, t.nav.priceLists]}
        actions={<Button onClick={() => setOpen(true)}><Plus className="w-4 h-4" /> {t.common.create}</Button>}
      />
      <Card className="p-4">
        {lists.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.nav.priceLists} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.common.name}</th>
                <th className="py-2 px-3">{t.common.currency}</th>
                <th className="py-2 px-3 text-right">{t.catalog.productCount}</th>
              </tr>
            </thead>
            <tbody>
              {lists.map((l) => (
                <tr key={l.id} className="border-b border-slate-100 dark:border-slate-800">
                  <td className="py-2 px-3 font-medium">{l.name}</td>
                  <td className="py-2 px-3"><Badge>{l.currency}</Badge></td>
                  <td className="py-2 px-3 text-right">{l._count.prices}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Modal open={open} onClose={() => setOpen(false)} title={t.catalog.priceList}>
        <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-3">
          <Input label={t.common.name} value={name} onChange={(e) => setName(e.target.value)} required />
          <Input label={t.common.currency} value={currency} onChange={(e) => setCurrency(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function CatalogSettingsPage() {
  const { t, locale } = useAuth();
  const qc = useQueryClient();
  const [brandName, setBrandName] = useState('');
  const [unitName, setUnitName] = useState('');
  const [unitShort, setUnitShort] = useState('');

  const { data: brands = [] } = useQuery({
    queryKey: ['brands'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/brands'),
  });
  const { data: units = [] } = useQuery({
    queryKey: ['units'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; shortName: string; conversionFactor: string }>>('/units'),
  });

  const addBrand = useMutation({
    mutationFn: () => apiRequest('/brands', { method: 'POST', body: JSON.stringify({ name: brandName }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['brands'] }); setBrandName(''); },
  });

  const addUnit = useMutation({
    mutationFn: () => apiRequest('/units', { method: 'POST', body: JSON.stringify({ name: unitName, shortName: unitShort }) }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['units'] }); setUnitName(''); setUnitShort(''); },
  });

  return (
    <div className="space-y-5">
      <PageHeader title={`${t.nav.brands} & ${t.nav.units}`} breadcrumbs={[t.common.appName, t.nav.brands]} />
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-semibold">{t.nav.brands}</h2>
          <div className="flex gap-2">
            <input value={brandName} onChange={(e) => setBrandName(e.target.value)} placeholder={t.common.name} className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5 text-xs" />
            <Button size="sm" onClick={() => addBrand.mutate()} disabled={!brandName}>{t.common.create}</Button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {brands.map((b) => <div key={b.id} className="py-2">{b.name}</div>)}
          </div>
        </Card>
        <Card className="p-4 space-y-3">
          <h2 className="text-sm font-semibold">{t.nav.units}</h2>
          <div className="flex gap-2">
            <input value={unitName} onChange={(e) => setUnitName(e.target.value)} placeholder={t.common.name} className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5 text-xs" />
            <input value={unitShort} onChange={(e) => setUnitShort(e.target.value)} placeholder={t.common.code} className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-1.5 text-xs" />
            <Button size="sm" onClick={() => addUnit.mutate()} disabled={!unitName || !unitShort}>{t.common.create}</Button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {units.map((u) => (
              <div key={u.id} className="py-2 flex justify-between">
                <span>{localizeSystemName(u.name, locale)} ({localizeUnitShortName(u.shortName, locale)})</span>
                <span className="text-slate-400">x{u.conversionFactor}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
