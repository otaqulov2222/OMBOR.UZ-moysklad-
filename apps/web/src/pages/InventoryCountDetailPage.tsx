import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Barcode,
  CheckCircle2,
  Download,
  EyeOff,
  Minus,
  Plus,
  Save,
  Search,
  Send,
  X,
  XCircle,
} from 'lucide-react';
import { d, localizeStatus, localizeSystemName, localizeUnitShortName, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, dictMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

interface CountProduct {
  id: string;
  name: string;
  nameUz?: string | null;
  nameRu?: string | null;
  sku: string;
  barcode?: string | null;
  unit?: { id: string; name: string; shortName: string } | null;
}

interface CountItemRow {
  id: string;
  productId: string;
  systemQty: string | null;
  countedQty: string | null;
  varianceQty: string | null;
  notes: string | null;
  product: CountProduct | null;
}

interface CountDetail {
  id: string;
  countNumber: string;
  status: string;
  isBlind: boolean;
  isBlindMasked: boolean;
  notes?: string | null;
  createdAt: string;
  approvedAt?: string | null;
  warehouse: { id: string; name: string; code?: string };
  items: CountItemRow[];
  summary: {
    totalItems: number;
    countedItems: number;
    uncountedItems: number;
    varianceItems: number | null;
    surplusItems: number | null;
    shortageItems: number | null;
    netVariance: string | null;
  };
}

interface DraftValue {
  countedQty: string;
  notes: string;
}

type LineFilter = 'all' | 'uncounted' | 'variance' | 'counted';

export function InventoryCountDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { t, tError, locale, hasPermission } = useAuth();
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const draftStorageKey = id ? `ombor_ic_draft_${id}` : '';

  const [drafts, setDrafts] = useState<Record<string, DraftValue>>({});
  const [dirty, setDirty] = useState(false);
  const [restoredDraft, setRestoredDraft] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<LineFilter>('all');
  const [addItemOpen, setAddItemOpen] = useState(false);
  const [addProductId, setAddProductId] = useState('');
  const [approveModalOpen, setApproveModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; message: ReactiveMessage } | null>(null);

  const qtyRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const searchRef = useRef<HTMLInputElement>(null);

  const { data: count, isLoading, error } = useQuery({
    queryKey: ['inventory-count', id],
    queryFn: () => apiRequest<CountDetail>(`/inventory-counts/${id}`),
    enabled: Boolean(id),
  });

  const { data: catalogProducts = [] } = useQuery({
    queryKey: ['ic-catalog-products'],
    queryFn: () => apiRequest<CountProduct[]>('/products?limit=500'),
    enabled: addItemOpen,
  });

  // Sync server items into editable draft state, checking localStorage backup once per load
  useEffect(() => {
    if (!count || !draftStorageKey) return;
    const base: Record<string, DraftValue> = {};
    for (const item of count.items) {
      base[item.id] = {
        countedQty: item.countedQty !== null ? String(Number(item.countedQty)) : '',
        notes: item.notes ?? '',
      };
    }

    try {
      const savedRaw = localStorage.getItem(draftStorageKey);
      if (savedRaw && count.status !== 'APPROVED' && count.status !== 'CANCELLED') {
        const parsed = JSON.parse(savedRaw) as Record<string, DraftValue>;
        let hasLocalDiff = false;
        for (const [k, v] of Object.entries(parsed)) {
          if (base[k] && (base[k].countedQty !== v.countedQty || base[k].notes !== v.notes)) {
            base[k] = v;
            hasLocalDiff = true;
          }
        }
        if (hasLocalDiff) {
          setDirty(true);
          setRestoredDraft(true);
        }
      }
    } catch {
      // Ignore malformed local backup
    }
    setDrafts(base);
  }, [count, draftStorageKey]);

  // Persist unsaved edits locally to protect against accidental page refresh
  useEffect(() => {
    if (!draftStorageKey || !dirty || !count) return;
    if (count.status === 'APPROVED' || count.status === 'CANCELLED') return;
    try {
      localStorage.setItem(draftStorageKey, JSON.stringify(drafts));
    } catch {
      // Ignore quota errors
    }
  }, [drafts, dirty, draftStorageKey, count]);

  const isLocked = count?.status === 'APPROVED' || count?.status === 'CANCELLED';
  const canCount = hasPermission(PERMISSIONS.WAREHOUSE_COUNT) && !isLocked;
  const canApprove = hasPermission(PERMISSIONS.WAREHOUSE_COUNT_APPROVE) && !isLocked;

  const getProductLabel = (p: CountProduct | null) =>
    p ? (locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name) : '—';

  const updateDraft = (itemId: string, patch: Partial<DraftValue>) => {
    setDrafts((prev) => ({
      ...prev,
      [itemId]: { countedQty: prev[itemId]?.countedQty ?? '', notes: prev[itemId]?.notes ?? '', ...patch },
    }));
    setDirty(true);
    setFeedback(null);
  };

  const stepQty = (itemId: string, delta: number) => {
    const curStr = drafts[itemId]?.countedQty ?? '';
    const cur = curStr === '' ? 0 : Number(curStr);
    const next = Math.max(0, Number.isFinite(cur) ? cur + delta : 0);
    updateDraft(itemId, { countedQty: String(next) });
  };

  const buildPayloadLines = () => {
    if (!count) return [];
    return count.items.map((item) => {
      const dr = drafts[item.id] ?? { countedQty: '', notes: '' };
      const trimmed = dr.countedQty.trim();
      return {
        itemId: item.id,
        countedQty: trimmed === '' ? null : trimmed,
        notes: dr.notes.trim() || null,
      };
    });
  };

  const invalidateCounts = () => {
    qc.invalidateQueries({ queryKey: ['inventory-count', id] });
    qc.invalidateQueries({ queryKey: ['inventory-counts'] });
    qc.invalidateQueries({ queryKey: ['stock-balances'] });
    qc.invalidateQueries({ queryKey: ['stock-movements'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const saveMutation = useMutation({
    mutationFn: (submitForApproval: boolean) =>
      apiRequest<CountDetail>(`/inventory-counts/${id}/lines`, {
        method: 'PATCH',
        body: JSON.stringify({
          lines: buildPayloadLines(),
          submitForApproval,
        }),
      }),
    onSuccess: (_data, submitForApproval) => {
      if (draftStorageKey) localStorage.removeItem(draftStorageKey);
      setDirty(false);
      setRestoredDraft(false);
      setFeedback({
        type: 'ok',
        message: dictMessage((tr) => (submitForApproval ? tr.common.successSaved : tr.wms.countAllSaved)),
      });
      invalidateCounts();
    },
    onError: (err: unknown) => {
      setFeedback({ type: 'err', message: apiErrorMessage(err) });
    },
  });

  const approveMutation = useMutation({
    mutationFn: async () => {
      if (dirty) {
        await apiRequest(`/inventory-counts/${id}/lines`, {
          method: 'PATCH',
          body: JSON.stringify({ lines: buildPayloadLines(), submitForApproval: true }),
        });
      }
      return apiRequest<CountDetail>(`/inventory-counts/${id}/approve`, { method: 'POST' });
    },
    onSuccess: () => {
      if (draftStorageKey) localStorage.removeItem(draftStorageKey);
      setDirty(false);
      setRestoredDraft(false);
      setApproveModalOpen(false);
      setFeedback({ type: 'ok', message: dictMessage((tr) => tr.common.successSaved) });
      invalidateCounts();
    },
    onError: (err: unknown) => {
      setApproveModalOpen(false);
      setFeedback({ type: 'err', message: apiErrorMessage(err) });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => apiRequest<CountDetail>(`/inventory-counts/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      if (draftStorageKey) localStorage.removeItem(draftStorageKey);
      setDirty(false);
      setCancelModalOpen(false);
      setFeedback({ type: 'ok', message: dictMessage((tr) => tr.common.successSaved) });
      invalidateCounts();
    },
    onError: (err: unknown) => {
      setCancelModalOpen(false);
      setFeedback({ type: 'err', message: apiErrorMessage(err) });
    },
  });

  const addItemMutation = useMutation({
    mutationFn: () =>
      apiRequest<CountDetail>(`/inventory-counts/${id}/items`, {
        method: 'POST',
        body: JSON.stringify({ productId: addProductId }),
      }),
    onSuccess: () => {
      setAddItemOpen(false);
      setAddProductId('');
      invalidateCounts();
    },
    onError: (err: unknown) => {
      setFeedback({ type: 'err', message: apiErrorMessage(err) });
    },
  });

  // Live computed metrics combining server systemQty + live draft countedQty
  const liveStats = useMemo(() => {
    if (!count) {
      return {
        total: 0,
        counted: 0,
        uncounted: 0,
        matched: 0,
        surplus: 0,
        shortage: 0,
        netVariance: '0',
        varianceLines: [] as Array<{ item: CountItemRow; counted: string; variance: string }>,
      };
    }

    let counted = 0;
    let matched = 0;
    let surplus = 0;
    let shortage = 0;
    let netVar = d(0);
    const varianceLines: Array<{ item: CountItemRow; counted: string; variance: string }> = [];

    for (const item of count.items) {
      const dr = drafts[item.id];
      const rawCount = dr ? dr.countedQty.trim() : item.countedQty ?? '';
      if (rawCount === '' || rawCount === null) continue;
      const num = Number(rawCount);
      if (!Number.isFinite(num) || num < 0) continue;

      counted++;
      if (!count.isBlindMasked && item.systemQty !== null) {
        const v = d(rawCount).minus(d(item.systemQty));
        if (v.isZero()) {
          matched++;
        } else {
          if (v.isPositive()) surplus++;
          else shortage++;
          netVar = netVar.plus(v);
          varianceLines.push({ item, counted: rawCount, variance: v.toFixed(2).replace(/\.00$/, '') });
        }
      }
    }

    return {
      total: count.items.length,
      counted,
      uncounted: count.items.length - counted,
      matched,
      surplus,
      shortage,
      netVariance: netVar.toFixed(2).replace(/\.00$/, ''),
      varianceLines,
    };
  }, [count, drafts]);

  const filteredItems = useMemo(() => {
    if (!count) return [];
    const term = search.trim().toLowerCase();
    return count.items.filter((item) => {
      const dr = drafts[item.id];
      const rawCount = (dr ? dr.countedQty : item.countedQty ?? '').trim();
      const isCounted = rawCount !== '';
      const hasVariance =
        isCounted &&
        !count.isBlindMasked &&
        item.systemQty !== null &&
        !d(rawCount).minus(d(item.systemQty)).isZero();

      if (filter === 'uncounted' && isCounted) return false;
      if (filter === 'counted' && !isCounted) return false;
      if (filter === 'variance' && !hasVariance) return false;

      if (!term) return true;
      const p = item.product;
      return (
        getProductLabel(p).toLowerCase().includes(term) ||
        (p?.sku ?? '').toLowerCase().includes(term) ||
        (p?.barcode ?? '').toLowerCase().includes(term)
      );
    });
  }, [count, drafts, filter, search, locale]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const term = search.trim().toLowerCase();
    if (!term || !count) return;
    const exact = count.items.find(
      (i) => i.product?.barcode?.toLowerCase() === term || i.product?.sku.toLowerCase() === term
    );
    const target = exact ?? (filteredItems.length === 1 ? filteredItems[0] : null);
    if (target && qtyRefs.current[target.id]) {
      qtyRefs.current[target.id]?.focus();
      qtyRefs.current[target.id]?.select();
    }
  };

  const handleExportCsv = () => {
    if (!count) return;
    const headers = [
      t.catalog.productName,
      t.catalog.sku,
      t.wms.systemQty,
      t.wms.countedQty,
      t.wms.variance,
      t.common.notes,
    ];

    const rows = count.items.map((item) => {
      const dr = drafts[item.id];
      const countedStr = (dr ? dr.countedQty : item.countedQty ?? '').trim();
      const varianceStr =
        countedStr !== '' && !count.isBlindMasked && item.systemQty !== null
          ? d(countedStr).minus(d(item.systemQty)).toFixed(2)
          : '';
      return [
        getProductLabel(item.product),
        item.product?.sku ?? '',
        count.isBlindMasked ? '***' : item.systemQty ?? '',
        countedStr,
        varianceStr,
        dr?.notes ?? item.notes ?? '',
      ]
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(',');
    });

    const csv = '\uFEFF' + [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${count.countNumber}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderVarianceCell = (item: CountItemRow) => {
    if (count?.isBlindMasked) {
      return <span className="text-slate-400">***</span>;
    }
    const rawCount = (drafts[item.id]?.countedQty ?? '').trim();
    if (rawCount === '' || item.systemQty === null) {
      return <span className="text-slate-400">—</span>;
    }
    const num = Number(rawCount);
    if (!Number.isFinite(num) || num < 0) {
      return <span className="text-rose-500">!</span>;
    }
    const v = d(rawCount).minus(d(item.systemQty));
    if (v.isZero()) {
      return <Badge color="slate">0</Badge>;
    }
    if (v.isPositive()) {
      return <Badge color="emerald">+{v.toFixed(2).replace(/\.00$/, '')}</Badge>;
    }
    return <Badge color="rose">{v.toFixed(2).replace(/\.00$/, '')}</Badge>;
  };

  const renderRowStatus = (item: CountItemRow) => {
    const rawCount = (drafts[item.id]?.countedQty ?? '').trim();
    if (rawCount === '') {
      return <Badge color="amber">{t.wms.countUncounted}</Badge>;
    }
    if (count?.isBlindMasked || item.systemQty === null) {
      return <Badge color="indigo">{t.wms.countCounted}</Badge>;
    }
    const v = d(rawCount).minus(d(item.systemQty));
    if (v.isZero()) return <Badge color="emerald">{t.wms.countMatched}</Badge>;
    if (v.isPositive()) return <Badge color="indigo">{t.wms.countSurplus}</Badge>;
    return <Badge color="rose">{t.wms.countShortage}</Badge>;
  };

  if (isLoading) {
    return <div className="p-6 text-xs text-slate-500">{t.common.loading}</div>;
  }

  if (error || !count) {
    return (
      <div className="space-y-4">
        <Button variant="secondary" size="sm" onClick={() => navigate('/inventory-counts')}>
          <ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}
        </Button>
        <Card className="p-6 text-xs text-rose-600">
          {resolveMessage(apiErrorMessage(error), t, tError)}
        </Card>
      </div>
    );
  }

  const progressPct = liveStats.total > 0 ? Math.round((liveStats.counted / liveStats.total) * 100) : 0;
  const availableExtraProducts = catalogProducts.filter(
    (p) => !count.items.some((i) => i.productId === p.id)
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${count.countNumber} — ${localizeSystemName(count.warehouse.name, locale)}`}
        breadcrumbs={[t.common.appName, t.nav.inventoryCounts, count.countNumber]}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button size="sm" variant="secondary" onClick={() => navigate('/inventory-counts')}>
              <ArrowLeft className="w-3.5 h-3.5" /> {t.common.back}
            </Button>
            <Button size="sm" variant="secondary" onClick={handleExportCsv}>
              <Download className="w-3.5 h-3.5" /> {t.common.exportCsv}
            </Button>
            {canCount && (
              <>
                <Button size="sm" variant="ghost" onClick={() => setCancelModalOpen(true)}>
                  <XCircle className="w-3.5 h-3.5 text-rose-500" /> {t.common.cancel}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(false)}
                >
                  <Save className="w-3.5 h-3.5" /> {t.wms.countSaveDraft}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={saveMutation.isPending}
                  onClick={() => saveMutation.mutate(true)}
                >
                  <Send className="w-3.5 h-3.5" /> {t.wms.countSubmitApproval}
                </Button>
              </>
            )}
            {canApprove && (
              <Button
                size="sm"
                disabled={approveMutation.isPending || liveStats.counted === 0}
                onClick={() => setApproveModalOpen(true)}
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> {t.wms.confirmPost}
              </Button>
            )}
          </div>
        }
      />

      {/* Status & Feedback Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge color={count.status === 'APPROVED' ? 'emerald' : count.status === 'CANCELLED' ? 'rose' : 'indigo'}>
            {localizeStatus(count.status, locale)}
          </Badge>
          <Badge color={count.isBlind ? 'amber' : 'slate'}>
            {count.isBlind ? t.wms.countModeBlind : t.wms.countModeNormal}
          </Badge>
          {dirty ? (
            <span className="text-amber-600 dark:text-amber-400 font-medium">
              • {restoredDraft ? t.wms.countDraftRestored : t.wms.countUnsavedChanges}
            </span>
          ) : (
            <span className="text-slate-400">• {t.wms.countAllSaved}</span>
          )}
        </div>
        <span className="text-slate-400">{new Date(count.createdAt).toLocaleString(numLocale)}</span>
      </div>

      {count.isBlindMasked && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <EyeOff className="w-4 h-4 shrink-0" />
          <span>{t.wms.countBlindHidden}</span>
        </div>
      )}

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs flex justify-between items-center ${
            feedback.type === 'ok'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-300'
          }`}
        >
          <span>{resolveMessage(feedback.message, t, tError)}</span>
          <button type="button" onClick={() => setFeedback(null)} className="underline">
            {t.common.close}
          </button>
        </div>
      )}

      {/* Progress & Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <Card className="p-3.5 col-span-2 sm:col-span-1">
          <div className="text-[11px] text-slate-400">{t.wms.countProgress}</div>
          <div className="text-base font-semibold mt-0.5 tabular-nums">
            {liveStats.counted} / {liveStats.total} ({progressPct}%)
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-slate-800 mt-2 overflow-hidden">
            <div className="h-full bg-indigo-600 transition-all" style={{ width: `${progressPct}%` }} />
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-400">{t.wms.countUncounted}</div>
          <div className="text-base font-semibold mt-0.5 tabular-nums text-amber-600">{liveStats.uncounted}</div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-400">{t.wms.countMatched}</div>
          <div className="text-base font-semibold mt-0.5 tabular-nums text-emerald-600">
            {count.isBlindMasked ? '***' : liveStats.matched}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-400">
            {t.wms.countSurplus} / {t.wms.countShortage}
          </div>
          <div className="text-base font-semibold mt-0.5 tabular-nums">
            {count.isBlindMasked ? (
              '***'
            ) : (
              <>
                <span className="text-indigo-600">+{liveStats.surplus}</span> /{' '}
                <span className="text-rose-600">-{liveStats.shortage}</span>
              </>
            )}
          </div>
        </Card>
        <Card className="p-3.5">
          <div className="text-[11px] text-slate-400">{t.wms.countNetVariance}</div>
          <div className="text-base font-semibold mt-0.5 tabular-nums">
            {count.isBlindMasked ? '***' : Number(liveStats.netVariance) > 0 ? `+${liveStats.netVariance}` : liveStats.netVariance}
          </div>
        </Card>
      </div>

      {/* Search, Scan, Filter & Add Product */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              ref={searchRef}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={t.wms.countScanHint}
              className="w-full pl-9 pr-8 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 focus:outline-none focus:border-indigo-500"
            />
            <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-2.5" />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {(
              [
                ['all', t.wms.countAllItems],
                ['uncounted', t.wms.countUncounted],
                ['variance', t.wms.countOnlyVariance],
                ['counted', t.wms.countCounted],
              ] as Array<[LineFilter, string]>
            ).map(([k, label]) => (
              <Button
                key={k}
                size="sm"
                variant={filter === k ? 'primary' : 'secondary'}
                onClick={() => setFilter(k)}
              >
                {label}
              </Button>
            ))}
            {canCount && (
              <Button size="sm" variant="secondary" onClick={() => setAddItemOpen(true)}>
                <Plus className="w-3.5 h-3.5" /> {t.wms.countAddItem}
              </Button>
            )}
          </div>
        </div>

        {count.items.length === 0 ? (
          <EmptyState
            title={t.common.noData}
            description={t.wms.countEmptyWarehouse}
            action={
              canCount ? (
                <Button size="sm" onClick={() => setAddItemOpen(true)}>
                  <Plus className="w-3.5 h-3.5" /> {t.wms.countAddItem}
                </Button>
              ) : undefined
            }
          />
        ) : filteredItems.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.wms.countScanHint} />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">{t.catalog.productName}</th>
                    <th className="py-2 px-3 text-right">{t.wms.systemQty}</th>
                    <th className="py-2 px-3">{t.wms.countedQty}</th>
                    <th className="py-2 px-3 text-right">{t.wms.variance}</th>
                    <th className="py-2 px-3">{t.common.status}</th>
                    <th className="py-2 px-3">{t.common.notes}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredItems.map((item, idx) => {
                    const dr = drafts[item.id] ?? { countedQty: '', notes: '' };
                    const unitLabel = item.product?.unit
                      ? localizeUnitShortName(item.product.unit.shortName, locale)
                      : '';
                    return (
                      <tr key={item.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30">
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {getProductLabel(item.product)}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {item.product?.sku}
                            {item.product?.barcode ? ` • ${item.product.barcode}` : ''}
                            {unitLabel ? ` • ${unitLabel}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums font-medium">
                          {count.isBlindMasked
                            ? '***'
                            : `${Number(item.systemQty ?? 0)} ${unitLabel}`.trim()}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="inline-flex items-center gap-1">
                            {canCount && (
                              <button
                                type="button"
                                onClick={() => stepQty(item.id, -1)}
                                className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                            )}
                            <input
                              ref={(el) => {
                                qtyRefs.current[item.id] = el;
                              }}
                              type="number"
                              min="0"
                              step="0.01"
                              disabled={!canCount}
                              value={dr.countedQty}
                              placeholder="—"
                              onChange={(e) => updateDraft(item.id, { countedQty: e.target.value })}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  const nextItem = filteredItems[idx + 1];
                                  if (nextItem && qtyRefs.current[nextItem.id]) {
                                    qtyRefs.current[nextItem.id]?.focus();
                                    qtyRefs.current[nextItem.id]?.select();
                                  }
                                }
                              }}
                              className="w-24 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-semibold tabular-nums focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                            />
                            {canCount && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => stepQty(item.id, 1)}
                                  className="p-1.5 rounded border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  <Plus className="w-3 h-3" />
                                </button>
                                {dr.countedQty !== '' && (
                                  <button
                                    type="button"
                                    onClick={() => updateDraft(item.id, { countedQty: '' })}
                                    className="p-1 text-slate-400 hover:text-rose-500"
                                    title={t.common.delete}
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right tabular-nums">{renderVarianceCell(item)}</td>
                        <td className="py-2.5 px-3">{renderRowStatus(item)}</td>
                        <td className="py-2.5 px-3">
                          <input
                            type="text"
                            disabled={!canCount}
                            value={dr.notes}
                            placeholder={t.common.notes}
                            onChange={(e) => updateDraft(item.id, { notes: e.target.value })}
                            className="w-full min-w-[120px] rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-xs focus:border-indigo-500 focus:outline-none disabled:opacity-60"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Responsive Card List */}
            <div className="md:hidden space-y-2.5">
              {filteredItems.map((item) => {
                const dr = drafts[item.id] ?? { countedQty: '', notes: '' };
                const unitLabel = item.product?.unit
                  ? localizeUnitShortName(item.product.unit.shortName, locale)
                  : '';
                return (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{getProductLabel(item.product)}</div>
                        <div className="text-[11px] text-slate-400">{item.product?.sku}</div>
                      </div>
                      {renderRowStatus(item)}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>
                        {t.wms.systemQty}:{' '}
                        <strong>{count.isBlindMasked ? '***' : `${Number(item.systemQty ?? 0)} ${unitLabel}`}</strong>
                      </span>
                      <span>
                        {t.wms.variance}: {renderVarianceCell(item)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {canCount && (
                        <button
                          type="button"
                          onClick={() => stepQty(item.id, -1)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <input
                        type="number"
                        min="0"
                        step="0.01"
                        disabled={!canCount}
                        value={dr.countedQty}
                        placeholder={t.wms.countedQty}
                        onChange={(e) => updateDraft(item.id, { countedQty: e.target.value })}
                        className="flex-1 text-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-sm font-semibold tabular-nums"
                      />
                      {canCount && (
                        <button
                          type="button"
                          onClick={() => stepQty(item.id, 1)}
                          className="p-2 rounded-lg border border-slate-200 dark:border-slate-700"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      disabled={!canCount}
                      value={dr.notes}
                      placeholder={t.common.notes}
                      onChange={(e) => updateDraft(item.id, { notes: e.target.value })}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent px-2.5 py-1.5 text-xs"
                    />
                  </div>
                );
              })}
            </div>
          </>
        )}
      </Card>

      {/* Add Unlisted Product Modal */}
      <Modal open={addItemOpen} onClose={() => setAddItemOpen(false)} title={t.wms.countAddItem}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (addProductId || availableExtraProducts[0]?.id) {
              addItemMutation.mutate();
            }
          }}
          className="space-y-3"
        >
          {availableExtraProducts.length === 0 ? (
            <p className="text-xs text-slate-500">{t.common.noData}</p>
          ) : (
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.catalog.productName}</label>
              <select
                value={addProductId || availableExtraProducts[0]?.id || ''}
                onChange={(e) => setAddProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                required
              >
                {availableExtraProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {getProductLabel(p)} ({p.sku})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setAddItemOpen(false)}>
              {t.common.cancel}
            </Button>
            {availableExtraProducts.length > 0 && (
              <Button
                type="submit"
                disabled={addItemMutation.isPending}
                onClick={() => {
                  if (!addProductId && availableExtraProducts[0]) {
                    setAddProductId(availableExtraProducts[0].id);
                  }
                }}
              >
                {t.common.create}
              </Button>
            )}
          </div>
        </form>
      </Modal>

      {/* Final Review & Approval Confirmation Modal */}
      <Modal open={approveModalOpen} onClose={() => setApproveModalOpen(false)} title={t.wms.countApproveConfirmTitle}>
        <div className="space-y-3 text-xs">
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 flex items-start gap-2 text-amber-800 dark:text-amber-200">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              <p className="font-medium">{t.wms.countApproveConfirmDesc}</p>
              {liveStats.uncounted > 0 && (
                <p className="mt-1">
                  {t.wms.countUncounted}: <strong>{liveStats.uncounted}</strong> ({t.wms.countUncountedWarn})
                </p>
              )}
            </div>
          </div>

          {liveStats.varianceLines.length === 0 ? (
            <p className="text-slate-500 py-2">{t.wms.countNoVariances}</p>
          ) : (
            <div className="max-h-56 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-100 dark:divide-slate-800">
              {liveStats.varianceLines.map(({ item, counted, variance }) => (
                <div key={item.id} className="p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-medium">{getProductLabel(item.product)}</div>
                    <div className="text-[11px] text-slate-400">
                      {Number(item.systemQty ?? 0)} → {counted}
                    </div>
                  </div>
                  <Badge color={Number(variance) > 0 ? 'emerald' : 'rose'}>
                    {Number(variance) > 0 ? `+${variance}` : variance}
                  </Badge>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setApproveModalOpen(false)}>
              {t.common.cancel}
            </Button>
            <Button type="button" disabled={approveMutation.isPending} onClick={() => approveMutation.mutate()}>
              <CheckCircle2 className="w-3.5 h-3.5" /> {t.wms.confirmPost}
            </Button>
          </div>
        </div>
      </Modal>

      {/* Cancel Confirmation Modal */}
      <Modal open={cancelModalOpen} onClose={() => setCancelModalOpen(false)} title={t.wms.countCancel}>
        <div className="space-y-4 text-xs">
          <p className="text-slate-600 dark:text-slate-300">{t.wms.countCancelConfirm}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setCancelModalOpen(false)}>
              {t.common.back}
            </Button>
            <Button type="button" variant="danger" disabled={cancelMutation.isPending} onClick={() => cancelMutation.mutate()}>
              {t.common.confirm}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
