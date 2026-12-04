import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  Eye,
  GitCompareArrows,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
} from 'lucide-react';
import { formatCurrency, localizeStatus, localizeSystemName, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { ManufacturingNavBar } from '../components/ManufacturingNavBar';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';
import { ManufacturingReportsTab } from './ManufacturingReportsTab';

export type ManufacturingTabKey =
  | 'dashboard'
  | 'boms'
  | 'orders'
  | 'planning'
  | 'mrp'
  | 'work-centers'
  | 'quality'
  | 'traceability'
  | 'reports'
  | 'settings';

interface ProductOpt {
  id: string;
  name: string;
  sku: string;
}

interface WarehouseOpt {
  id: string;
  name: string;
}

interface WorkCenterRow {
  id: string;
  code?: string | null;
  name: string;
  hourlyRate: string;
  machineHourlyRate: string;
  dailyCapacityHours: string;
  isActive: boolean;
}

interface BomRow {
  id: string;
  code?: string | null;
  name: string;
  version: number;
  status: string;
  outputQty: string;
  overheadCost: string;
  productId: string;
  product: { id: string; name: string; sku: string };
  items: Array<{ id: string; materialId: string; quantity: string; scrapPct: string }>;
  routingSteps: Array<{ id: string; sequence: number; name: string }>;
}

interface OrderRow {
  id: string;
  orderNumber: string;
  status: string;
  priority: string;
  plannedQty: string;
  completedQty: string;
  scrapQty: string;
  materialCost: string;
  laborCost: string;
  machineCost: string;
  overheadCost: string;
  totalCost: string;
  unitCost: string;
  warehouseId: string;
  createdAt: string;
  bom: { id: string; name: string; product: { id: string; name: string; sku: string } };
  workCenter?: { id: string; name: string } | null;
  materialLines?: Array<{
    id: string;
    materialId: string;
    plannedQty: string;
    reservedQty: string;
    issuedQty: string;
    returnedQty: string;
    unitCost: string;
  }>;
  outputs?: Array<{
    id: string;
    outputQty: string;
    acceptedQty: string;
    scrapQty: string;
    batchNumber?: string | null;
    qualityStatus: string;
    unitCost: string;
  }>;
  operations?: Array<{
    id: string;
    sequence: number;
    name: string;
    status: string;
    plannedDurationMin: string;
    actualDurationMin: string;
  }>;
}

export function ManufacturingHubPage({ initialTab = 'dashboard' }: { initialTab?: ManufacturingTabKey }) {
  const { profile, t, tError, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const canBomManage = hasPermission(PERMISSIONS.MANUFACTURING_BOM_MANAGE);
  const canCreateOrder = hasPermission(PERMISSIONS.MANUFACTURING_ORDERS_CREATE);
  const canApprove = hasPermission(PERMISSIONS.MANUFACTURING_ORDERS_APPROVE);
  const canExecute = hasPermission(PERMISSIONS.MANUFACTURING_ORDERS_EXECUTE);
  const canIssue = hasPermission(PERMISSIONS.MANUFACTURING_MATERIALS_ISSUE);
  const canReturnMat = hasPermission(PERMISSIONS.MANUFACTURING_MATERIALS_RETURN);
  const canCancel = hasPermission(PERMISSIONS.MANUFACTURING_ORDERS_CANCEL);
  const canQc = hasPermission(PERMISSIONS.MANUFACTURING_QUALITY_MANAGE);
  const canSettings = hasPermission(PERMISSIONS.MANUFACTURING_SETTINGS_MANAGE);
  const canPrCreate = hasPermission(PERMISSIONS.PROCUREMENT_CREATE);

  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);
  const [bomModal, setBomModal] = useState(false);
  const [orderModal, setOrderModal] = useState(false);
  const [wcModal, setWcModal] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [reverseModalId, setReverseModalId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  // BOM form state
  const [bomProductId, setBomProductId] = useState('');
  const [bomName, setBomName] = useState('');
  const [bomOutQty, setBomOutQty] = useState('1');
  const [bomOverhead, setBomOverhead] = useState('0');
  const [bomComponents, setBomComponents] = useState<Array<{ materialId: string; quantity: string; scrapPct: string }>>([
    { materialId: '', quantity: '1', scrapPct: '0' },
  ]);
  const [bomSteps, setBomSteps] = useState<Array<{ name: string; workCenterId: string }>>([]);
  const [compareIds, setCompareIds] = useState<{ baseId: string; targetId: string } | null>(null);

  // Order form state
  const [orderBomId, setOrderBomId] = useState('');
  const [orderWhId, setOrderWhId] = useState('');
  const [orderWcId, setOrderWcId] = useState('');
  const [orderQty, setOrderQty] = useState('10');
  const [orderPriority, setOrderPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');

  // WorkCenter form state
  const [wcName, setWcName] = useState('');
  const [wcCode, setWcCode] = useState('');
  const [wcHourly, setWcHourly] = useState('0');
  const [wcMachine, setWcMachine] = useState('0');
  const [wcCap, setWcCap] = useState('8');

  // Order Detail action inputs
  const [issueMatId, setIssueMatId] = useState('');
  const [issueQty, setIssueQty] = useState('');
  const [issueBatch, setIssueBatch] = useState('');
  const [outQtyInput, setOutQtyInput] = useState('');
  const [scrapQtyInput, setScrapQtyInput] = useState('0');
  const [outBatchInput, setOutBatchInput] = useState('');
  const [outQcDecision, setOutQcDecision] = useState<'PENDING_QC' | 'PASSED' | 'FAILED'>('PASSED');
  const [outLabor, setOutLabor] = useState('0');
  const [outOverhead, setOutOverhead] = useState('0');

  // Traceability & Settings
  const [traceQuery, setTraceQuery] = useState('');
  const [traceResult, setTraceResult] = useState<{
    forwardTrace: Array<{ id: string; batchNumber?: string | null; outputQty: string; productionOrder: { orderNumber: string; bom: { product: { name: string } }; materialMovements: Array<{ id: string; batchNumber?: string | null; quantity: string }> } }>;
    reverseTrace: Array<{ id: string; batchNumber?: string | null; quantity: string; productionOrder: { orderNumber: string; bom: { product: { name: string } }; outputs: Array<{ id: string; batchNumber?: string | null; acceptedQty: string }> } }>;
  } | null>(null);
  const [qcStatusInput, setQcStatusInput] = useState<'PASSED' | 'FAILED' | 'REWORK'>('PASSED');
  const [qcDefectInput, setQcDefectInput] = useState('');
  const [reqQcSetting, setReqQcSetting] = useState<boolean | null>(null);
  const [autoResSetting, setAutoResSetting] = useState<boolean | null>(null);

  // Core queries
  const { data: productsData } = useQuery({
    queryKey: ['mfg-products-opt'],
    queryFn: () => apiRequest<{ items?: ProductOpt[] } | ProductOpt[]>('/products?limit=200'),
  });
  const products: ProductOpt[] = Array.isArray(productsData)
    ? productsData
    : (productsData?.items ?? []);

  const { data: warehouses = [] } = useQuery({
    queryKey: ['mfg-warehouses-opt'],
    queryFn: () => apiRequest<WarehouseOpt[]>('/warehouses'),
  });

  const { data: dash } = useQuery({
    queryKey: ['mfg-dashboard'],
    enabled: initialTab === 'dashboard',
    queryFn: () =>
      apiRequest<{
        totalOrders: number;
        draftOrders: number;
        plannedOrders: number;
        inProgressOrders: number;
        completedOrders: number;
        overdueOrders: number;
        materialShortagesCount: number;
        finishedGoodsQty: string;
        totalProductionCost: string;
        planVsActualVariance: string;
        scrapWastePercent: string;
        workCenterUtilizationPercent: string;
      }>('/manufacturing/dashboard'),
  });

  const { data: boms = [] } = useQuery({
    queryKey: ['mfg-boms'],
    enabled: initialTab === 'boms' || initialTab === 'orders' || initialTab === 'planning' || orderModal,
    queryFn: () => apiRequest<BomRow[]>('/manufacturing/boms'),
  });

  const { data: orders = [] } = useQuery({
    queryKey: ['mfg-orders'],
    enabled: initialTab === 'orders' || initialTab === 'planning' || initialTab === 'dashboard' || initialTab === 'quality',
    queryFn: () => apiRequest<OrderRow[]>('/manufacturing/orders'),
  });

  const { data: orderDetail } = useQuery({
    queryKey: ['mfg-order-detail', selectedOrderId],
    enabled: Boolean(selectedOrderId),
    queryFn: () => apiRequest<OrderRow>(`/manufacturing/orders/${selectedOrderId}`),
  });

  const { data: workCenters = [] } = useQuery({
    queryKey: ['mfg-wcs'],
    enabled: initialTab === 'work-centers' || bomModal || orderModal,
    queryFn: () => apiRequest<WorkCenterRow[]>('/manufacturing/work-centers'),
  });

  const { data: mrpRuns = [] } = useQuery({
    queryKey: ['mfg-mrp-runs'],
    enabled: initialTab === 'mrp',
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          runNumber: string;
          createdAt: string;
          lines: Array<{
            id: string;
            materialId: string;
            grossRequirement: string;
            availableStock: string;
            confirmedIncoming: string;
            netRequirement: string;
            suggestionType: string;
            suggestedQty: string;
            linkedPurchaseRequestId?: string | null;
          }>;
        }>
      >('/manufacturing/mrp/runs'),
  });

  const { data: qcRows = [] } = useQuery({
    queryKey: ['mfg-qc'],
    enabled: initialTab === 'quality',
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          productId: string;
          batchNumber?: string | null;
          inspectionType: string;
          status: string;
          inspectedQty: string;
          passedQty: string;
          failedQty: string;
          defectCategory?: string | null;
          inspectedAt: string;
          productionOrder?: { orderNumber: string } | null;
        }>
      >('/manufacturing/quality'),
  });

  const { data: mfgSettings } = useQuery({
    queryKey: ['mfg-settings'],
    enabled: initialTab === 'settings',
    queryFn: () =>
      apiRequest<{
        requireQcBeforeReceipt: boolean;
        autoReserveOnApprove: boolean;
        defaultOverheadPercent: string;
      }>('/manufacturing/settings'),
  });

  const { data: bomDiff } = useQuery({
    queryKey: ['mfg-bom-diff', compareIds],
    enabled: Boolean(compareIds),
    queryFn: () =>
      apiRequest<{
        baseBom: { code: string; version: number };
        targetBom: { code: string; version: number };
        itemDiffs: Array<{ materialName: string; baseQty: string; targetQty: string; deltaQty: string; change: string }>;
      }>(`/manufacturing/boms/compare?baseId=${compareIds!.baseId}&targetId=${compareIds!.targetId}`),
  });

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['mfg-dashboard'] });
    qc.invalidateQueries({ queryKey: ['mfg-boms'] });
    qc.invalidateQueries({ queryKey: ['mfg-orders'] });
    qc.invalidateQueries({ queryKey: ['mfg-order-detail'] });
    qc.invalidateQueries({ queryKey: ['mfg-wcs'] });
    qc.invalidateQueries({ queryKey: ['mfg-mrp-runs'] });
    qc.invalidateQueries({ queryKey: ['mfg-qc'] });
    qc.invalidateQueries({ queryKey: ['mfg-settings'] });
    qc.invalidateQueries({ queryKey: ['inventory'] });
  };

  const onErr = (err: unknown) => setErrMsg(apiErrorMessage(err));

  // Mutations
  const createBomMut = useMutation({
    mutationFn: () =>
      apiRequest('/manufacturing/boms', {
        method: 'POST',
        body: JSON.stringify({
          productId: bomProductId || products[0]?.id,
          name: bomName.trim(),
          outputQty: bomOutQty || '1',
          overheadCost: bomOverhead || '0',
          items: bomComponents.map((c) => ({
            materialId: c.materialId || products[1]?.id || products[0]?.id,
            quantity: c.quantity || '1',
            scrapPct: c.scrapPct || '0',
          })),
          routingSteps: bomSteps.length
            ? bomSteps.map((s, idx) => ({
                sequence: idx + 1,
                name: s.name.trim(),
                workCenterId: s.workCenterId || undefined,
              }))
            : undefined,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setBomModal(false);
      setBomName('');
      setBomComponents([{ materialId: '', quantity: '1', scrapPct: '0' }]);
      setBomSteps([]);
      setErrMsg(null);
    },
    onError: onErr,
  });

  const bomActionMut = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'clone' | 'approve' | 'archive' }) =>
      apiRequest(`/manufacturing/boms/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const createOrderMut = useMutation({
    mutationFn: () =>
      apiRequest('/manufacturing/orders', {
        method: 'POST',
        body: JSON.stringify({
          bomId: orderBomId || boms[0]?.id,
          warehouseId: orderWhId || warehouses[0]?.id,
          workCenterId: orderWcId || undefined,
          plannedQty: orderQty,
          priority: orderPriority,
          status: 'PLANNED',
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setOrderModal(false);
      setOrderQty('10');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const orderActionMut = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) =>
      apiRequest(`/manufacturing/orders/${id}/${action}`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const issueMut = useMutation({
    mutationFn: ({ orderId, kind }: { orderId: string; kind: 'issue' | 'return' }) =>
      apiRequest(`/manufacturing/orders/${orderId}/${kind}`, {
        method: 'POST',
        body: JSON.stringify({
          materialId: issueMatId || orderDetail?.materialLines?.[0]?.materialId,
          quantity: issueQty,
          batchNumber: issueBatch.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setIssueQty('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const outputMut = useMutation({
    mutationFn: (orderId: string) =>
      apiRequest(`/manufacturing/orders/${orderId}/output`, {
        method: 'POST',
        body: JSON.stringify({
          outputQty: outQtyInput,
          scrapQty: scrapQtyInput || '0',
          batchNumber: outBatchInput.trim() || undefined,
          qcDecision: outQcDecision,
          laborCost: outLabor || '0',
          overheadCost: outOverhead || '0',
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setOutQtyInput('');
      setScrapQtyInput('0');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const reverseMut = useMutation({
    mutationFn: () =>
      apiRequest(`/manufacturing/orders/${reverseModalId}/reverse`, {
        method: 'POST',
        body: JSON.stringify({ reason: reverseReason.trim() }),
      }),
    onSuccess: () => {
      invalidateAll();
      setReverseModalId(null);
      setReverseReason('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const wcMut = useMutation({
    mutationFn: () =>
      apiRequest('/manufacturing/work-centers', {
        method: 'POST',
        body: JSON.stringify({
          name: wcName.trim(),
          code: wcCode.trim() || undefined,
          hourlyRate: wcHourly || '0',
          machineHourlyRate: wcMachine || '0',
          dailyCapacityHours: wcCap || '8',
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setWcModal(false);
      setWcName('');
      setWcCode('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const runMrpMut = useMutation({
    mutationFn: () => apiRequest('/manufacturing/mrp/run', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const createPrMut = useMutation({
    mutationFn: (mrpRunId: string) =>
      apiRequest(`/manufacturing/mrp/runs/${mrpRunId}/create-pr`, {
        method: 'POST',
        body: JSON.stringify({ warehouseId: warehouses[0]?.id }),
      }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const inspectOutMut = useMutation({
    mutationFn: (out: { id: string; productId: string; outputQty: string; batchNumber?: string | null; productionOrderId: string }) =>
      apiRequest('/manufacturing/quality/inspect', {
        method: 'POST',
        body: JSON.stringify({
          productionOrderId: out.productionOrderId,
          productionOutputId: out.id,
          productId: out.productId,
          batchNumber: out.batchNumber,
          inspectionType: 'FINISHED_GOODS',
          status: qcStatusInput,
          inspectedQty: out.outputQty,
          defectCategory: qcDefectInput.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setQcDefectInput('');
      setErrMsg(null);
    },
    onError: onErr,
  });

  const saveSettingsMut = useMutation({
    mutationFn: () =>
      apiRequest('/manufacturing/settings', {
        method: 'PUT',
        body: JSON.stringify({
          requireQcBeforeReceipt: reqQcSetting ?? mfgSettings?.requireQcBeforeReceipt ?? true,
          autoReserveOnApprove: autoResSetting ?? mfgSettings?.autoReserveOnApprove ?? false,
        }),
      }),
    onSuccess: () => {
      invalidateAll();
      setErrMsg(null);
    },
    onError: onErr,
  });

  const runTrace = async () => {
    if (!traceQuery.trim()) return;
    try {
      const r = await apiRequest<NonNullable<typeof traceResult>>(
        `/manufacturing/traceability?batch=${encodeURIComponent(traceQuery.trim())}`
      );
      setTraceResult(r);
      setErrMsg(null);
    } catch (err) {
      onErr(err);
    }
  };

  const prodName = (id: string) => products.find((p) => p.id === id)?.name ?? id.slice(0, 8);
  const resolvedErr = resolveMessage(errMsg, t, tError);

  const pendingQcOutputs = orders.flatMap((o) =>
    (o.outputs ?? [])
      .filter((out) => out.qualityStatus === 'PENDING_QC')
      .map((out) => ({ ...out, productId: o.bom.product.id, productName: o.bom.product.name, productionOrderId: o.id, orderNumber: o.orderNumber }))
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.manufacturing.title}
        breadcrumbs={[t.common.appName, t.nav.manufacturing]}
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {canBomManage && (
              <Button size="sm" variant="secondary" onClick={() => { setErrMsg(null); setBomModal(true); }}>
                <Plus className="w-4 h-4" /> {t.manufacturing.newBom}
              </Button>
            )}
            {canCreateOrder && boms.length > 0 && (
              <Button size="sm" onClick={() => { setErrMsg(null); setOrderModal(true); }}>
                <Plus className="w-4 h-4" /> {t.manufacturing.newOrder}
              </Button>
            )}
          </div>
        }
      />

      <ManufacturingNavBar />

      {resolvedErr && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/50 px-4 py-2.5 text-xs text-rose-700 dark:text-rose-300">
          {resolvedErr}
        </div>
      )}

      {/* TAB 1: DASHBOARD */}
      {initialTab === 'dashboard' && dash && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {[
              { label: t.manufacturing.totalOrdersKpi, val: String(dash.totalOrders) },
              { label: t.manufacturing.draftOrdersKpi, val: String(dash.draftOrders) },
              { label: t.manufacturing.plannedOrdersKpi, val: String(dash.plannedOrders) },
              { label: t.manufacturing.inProgressKpi, val: String(dash.inProgressOrders) },
              { label: t.manufacturing.completedKpi, val: String(dash.completedOrders) },
              { label: t.manufacturing.overdueKpi, val: String(dash.overdueOrders) },
              { label: t.manufacturing.shortagesKpi, val: String(dash.materialShortagesCount) },
              { label: t.manufacturing.finishedGoodsKpi, val: dash.finishedGoodsQty },
              { label: t.manufacturing.totalCostKpi, val: formatCurrency(dash.totalProductionCost, currency, numLocale) },
              { label: t.manufacturing.varianceKpi, val: dash.planVsActualVariance },
              { label: t.manufacturing.scrapPctKpi, val: `${dash.scrapWastePercent}%` },
              { label: t.manufacturing.wcUtilKpi, val: `${dash.workCenterUtilizationPercent}%` },
            ].map((k) => (
              <Card key={k.label} className="p-3.5">
                <div className="text-[11px] text-slate-500">{k.label}</div>
                <div className="text-lg font-semibold mt-1 tabular-nums">{k.val}</div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: BOM & VERSIONS */}
      {initialTab === 'boms' && (
        <div className="space-y-4">
          {bomDiff && (
            <Card className="p-4 space-y-2 border-indigo-200 dark:border-indigo-800">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold">
                  {t.manufacturing.compareBoms}: v{bomDiff.baseBom.version} → v{bomDiff.targetBom.version}
                </h3>
                <Button size="sm" variant="ghost" onClick={() => setCompareIds(null)}>✕</Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {bomDiff.itemDiffs.map((dRow, i) => (
                      <tr key={i}>
                        <td className="py-1.5 pr-3">{dRow.materialName}</td>
                        <td className="py-1.5 pr-3">{dRow.baseQty} → {dRow.targetQty}</td>
                        <td className="py-1.5"><Badge color={dRow.change === 'UNCHANGED' ? 'slate' : 'amber'}>{dRow.change}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}

          <Card className="p-4 overflow-x-auto">
            {boms.length === 0 ? (
              <EmptyState title={t.manufacturing.emptyTitle} description={t.manufacturing.emptyDesc} />
            ) : (
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">{t.manufacturing.bomName}</th>
                    <th className="py-2 px-3">{t.manufacturing.finishedProduct}</th>
                    <th className="py-2 px-3">{t.common.status}</th>
                    <th className="py-2 px-3 text-right">{t.manufacturing.outputQty}</th>
                    <th className="py-2 px-3">{t.common.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {boms.map((b) => {
                    const prevSame = boms.find((x) => x.productId === b.productId && x.id !== b.id);
                    return (
                      <tr key={b.id}>
                        <td className="py-2 px-3 font-medium">
                          {b.code || 'BOM'} (v{b.version}) — {b.name}
                        </td>
                        <td className="py-2 px-3">{b.product.name}</td>
                        <td className="py-2 px-3">
                          <Badge color={b.status === 'APPROVED' ? 'emerald' : b.status === 'ARCHIVED' ? 'slate' : 'amber'}>
                            {localizeStatus(b.status, locale)}
                          </Badge>
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums">{b.outputQty}</td>
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-1 flex-wrap">
                            {canBomManage && (
                              <Button size="sm" variant="secondary" onClick={() => bomActionMut.mutate({ id: b.id, action: 'clone' })}>
                                <Copy className="w-3 h-3" /> {t.manufacturing.cloneBom}
                              </Button>
                            )}
                            {canBomManage && b.status === 'DRAFT' && (
                              <Button size="sm" variant="secondary" onClick={() => bomActionMut.mutate({ id: b.id, action: 'approve' })}>
                                <Check className="w-3 h-3" /> {t.manufacturing.approveBom}
                              </Button>
                            )}
                            {canBomManage && b.status !== 'ARCHIVED' && (
                              <Button size="sm" variant="ghost" onClick={() => bomActionMut.mutate({ id: b.id, action: 'archive' })}>
                                {t.manufacturing.archiveBom}
                              </Button>
                            )}
                            {prevSame && (
                              <Button size="sm" variant="ghost" onClick={() => setCompareIds({ baseId: prevSame.id, targetId: b.id })}>
                                <GitCompareArrows className="w-3 h-3" /> {t.manufacturing.compareBoms}
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: PRODUCTION ORDERS */}
      {initialTab === 'orders' && (
        <Card className="p-4 overflow-x-auto">
          {orders.length === 0 ? (
            <EmptyState title={t.manufacturing.emptyTitle} description={t.manufacturing.emptyDesc} />
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.manufacturing.orderNumber}</th>
                  <th className="py-2 px-3">{t.manufacturing.finishedProduct}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.manufacturing.plannedQty}</th>
                  <th className="py-2 px-3 text-right">{t.manufacturing.completedQty}</th>
                  <th className="py-2 px-3 text-right">{t.manufacturing.totalCost}</th>
                  <th className="py-2 px-3">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {orders.map((o) => (
                  <tr key={o.id}>
                    <td className="py-2 px-3 font-mono font-medium">{o.orderNumber}</td>
                    <td className="py-2 px-3">{o.bom.product.name} ({o.bom.name})</td>
                    <td className="py-2 px-3">
                      <Badge color={o.status === 'COMPLETED' ? 'emerald' : o.status === 'CANCELLED' ? 'rose' : 'indigo'}>
                        {localizeStatus(o.status, locale)}
                      </Badge>
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">{o.plannedQty}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{o.completedQty}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(o.totalCost, currency, numLocale)}</td>
                    <td className="py-2 px-3">
                      <div className="flex items-center gap-1 flex-wrap">
                        <Button size="sm" variant="secondary" onClick={() => setSelectedOrderId(o.id)}>
                          <Eye className="w-3 h-3" /> {t.common.details}
                        </Button>
                        {['DRAFT', 'PLANNED'].includes(o.status) && canApprove && (
                          <Button size="sm" variant="secondary" onClick={() => orderActionMut.mutate({ id: o.id, action: 'approve' })}>
                            <Check className="w-3 h-3" /> {t.manufacturing.approveOrder}
                          </Button>
                        )}
                        {['PLANNED', 'APPROVED'].includes(o.status) && canExecute && (
                          <Button size="sm" onClick={() => orderActionMut.mutate({ id: o.id, action: 'start' })}>
                            <Play className="w-3 h-3" /> {t.manufacturing.startOrder}
                          </Button>
                        )}
                        {['IN_PROGRESS', 'PARTIALLY_COMPLETED'].includes(o.status) && canExecute && (
                          <Button size="sm" variant="secondary" onClick={() => orderActionMut.mutate({ id: o.id, action: 'complete' })}>
                            {t.manufacturing.completeOrder}
                          </Button>
                        )}
                        {o.status !== 'CANCELLED' && canCancel && Number(o.completedQty) > 0 && (
                          <Button size="sm" variant="ghost" onClick={() => setReverseModalId(o.id)}>
                            <RotateCcw className="w-3 h-3" /> {t.manufacturing.reverseOrder}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* TAB 4: PLANNING KANBAN */}
      {initialTab === 'planning' && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
          {(['PLANNED', 'APPROVED', 'IN_PROGRESS', 'COMPLETED'] as const).map((col) => {
            const list = orders.filter((o) =>
              col === 'PLANNED'
                ? ['DRAFT', 'PLANNED'].includes(o.status)
                : col === 'IN_PROGRESS'
                  ? ['IN_PROGRESS', 'PARTIALLY_COMPLETED', 'ON_HOLD'].includes(o.status)
                  : o.status === col
            );
            return (
              <Card key={col} className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>{localizeStatus(col, locale)}</span>
                  <Badge color="indigo">{list.length}</Badge>
                </div>
                {list.map((o) => (
                  <div
                    key={o.id}
                    onClick={() => setSelectedOrderId(o.id)}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-indigo-400 cursor-pointer space-y-1 text-xs"
                  >
                    <div className="flex items-center justify-between font-mono font-semibold">
                      <span>{o.orderNumber}</span>
                      <Badge color="slate">{localizeStatus(o.priority, locale)}</Badge>
                    </div>
                    <div>{o.bom.product.name}</div>
                    <div className="text-slate-500">{o.completedQty} / {o.plannedQty}</div>
                  </div>
                ))}
              </Card>
            );
          })}
        </div>
      )}

      {/* TAB 5: MRP */}
      {initialTab === 'mrp' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            {canCreateOrder && (
              <Button size="sm" onClick={() => runMrpMut.mutate()} disabled={runMrpMut.isPending}>
                <Play className="w-4 h-4" /> {t.manufacturing.runMrpBtn}
              </Button>
            )}
          </div>
          {mrpRuns.map((run) => (
            <Card key={run.id} className="p-4 space-y-3 overflow-x-auto">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="text-xs font-mono font-semibold">
                  {run.runNumber} • {new Date(run.createdAt).toLocaleString(numLocale)}
                </div>
                {canPrCreate && run.lines.some((l) => l.suggestionType === 'PURCHASE' && !l.linkedPurchaseRequestId) && (
                  <Button size="sm" variant="secondary" onClick={() => createPrMut.mutate(run.id)}>
                    <ShoppingCart className="w-3.5 h-3.5" /> {t.manufacturing.createPrBtn}
                  </Button>
                )}
              </div>
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">{t.manufacturing.rawMaterial}</th>
                    <th className="py-2 px-3 text-right">{t.manufacturing.grossReq}</th>
                    <th className="py-2 px-3 text-right">{t.manufacturing.availableStock}</th>
                    <th className="py-2 px-3 text-right">{t.manufacturing.incomingStock}</th>
                    <th className="py-2 px-3 text-right">{t.manufacturing.netReq}</th>
                    <th className="py-2 px-3">{t.manufacturing.suggestion}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {run.lines.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-3">{prodName(l.materialId)}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{l.grossRequirement}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{l.availableStock}</td>
                      <td className="py-2 px-3 text-right tabular-nums">{l.confirmedIncoming}</td>
                      <td className="py-2 px-3 text-right tabular-nums font-semibold">{l.netRequirement}</td>
                      <td className="py-2 px-3">
                        <Badge color={l.suggestionType === 'OK' ? 'emerald' : 'amber'}>
                          {localizeStatus(l.suggestionType, locale)} ({l.suggestedQty})
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}
        </div>
      )}

      {/* TAB 6: WORK CENTERS */}
      {initialTab === 'work-centers' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            {canBomManage && (
              <Button size="sm" onClick={() => setWcModal(true)}>
                <Plus className="w-4 h-4" /> {t.manufacturing.newWorkCenter}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {workCenters.map((wc) => (
              <Card key={wc.id} className="p-4 space-y-1.5">
                <div className="text-xs font-mono text-slate-400">{wc.code || 'WC'}</div>
                <div className="text-sm font-semibold">{wc.name}</div>
                <div className="text-xs text-slate-500">
                  {t.manufacturing.hourlyRate}: {formatCurrency(wc.hourlyRate, currency, numLocale)}
                </div>
                <div className="text-xs text-slate-500">
                  {t.manufacturing.machineRate}: {formatCurrency(wc.machineHourlyRate, currency, numLocale)}
                </div>
                <div className="text-xs text-slate-500">
                  {t.manufacturing.dailyCapacity}: {wc.dailyCapacityHours}
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB 7: QUALITY CONTROL */}
      {initialTab === 'quality' && (
        <div className="space-y-4">
          {pendingQcOutputs.length > 0 && canQc && (
            <Card className="p-4 space-y-3">
              <h2 className="text-sm font-semibold">{localizeStatus('PENDING_QC', locale)}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-2">
                <select
                  value={qcStatusInput}
                  onChange={(e) => setQcStatusInput(e.target.value as 'PASSED' | 'FAILED' | 'REWORK')}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="PASSED">{localizeStatus('PASSED', locale)}</option>
                  <option value="FAILED">{localizeStatus('FAILED', locale)}</option>
                  <option value="REWORK">{localizeStatus('REWORK', locale)}</option>
                </select>
                <Input label={t.manufacturing.defectCategory} value={qcDefectInput} onChange={(e) => setQcDefectInput(e.target.value)} />
              </div>
              {pendingQcOutputs.map((po) => (
                <div key={po.id} className="flex items-center justify-between text-xs border-b border-slate-100 dark:border-slate-800 pb-2">
                  <span>{po.orderNumber} — {po.productName} ({po.batchNumber}) • {po.outputQty}</span>
                  <Button size="sm" onClick={() => inspectOutMut.mutate(po)}>{t.manufacturing.inspectBtn}</Button>
                </div>
              ))}
            </Card>
          )}
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.manufacturing.finishedProduct}</th>
                  <th className="py-2 px-3">{t.manufacturing.batchNumber}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.manufacturing.passedQty}</th>
                  <th className="py-2 px-3 text-right">{t.manufacturing.failedQty}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {qcRows.map((q) => (
                  <tr key={q.id}>
                    <td className="py-2 px-3">{prodName(q.productId)}</td>
                    <td className="py-2 px-3 font-mono">{q.batchNumber || '—'}</td>
                    <td className="py-2 px-3"><Badge color={q.status === 'PASSED' ? 'emerald' : 'rose'}>{localizeStatus(q.status, locale)}</Badge></td>
                    <td className="py-2 px-3 text-right tabular-nums">{q.passedQty}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{q.failedQty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* TAB 8: TRACEABILITY */}
      {initialTab === 'traceability' && (
        <div className="space-y-4">
          <Card className="p-4 flex gap-2 items-center">
            <input
              value={traceQuery}
              onChange={(e) => setTraceQuery(e.target.value)}
              placeholder={t.manufacturing.tracePlaceholder}
              className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
            <Button size="sm" onClick={runTrace}>
              <Search className="w-4 h-4" /> {t.manufacturing.traceSearchBtn}
            </Button>
          </Card>
          {traceResult && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-2 text-xs">
                <h3 className="font-semibold">{t.manufacturing.forwardTrace}</h3>
                {traceResult.forwardTrace.map((f) => (
                  <div key={f.id} className="border-b border-slate-100 dark:border-slate-800 pb-2">
                    <div className="font-mono font-semibold">{f.batchNumber} ({f.outputQty})</div>
                    <div>{f.productionOrder.orderNumber} — {f.productionOrder.bom.product.name}</div>
                  </div>
                ))}
              </Card>
              <Card className="p-4 space-y-2 text-xs">
                <h3 className="font-semibold">{t.manufacturing.reverseTrace}</h3>
                {traceResult.reverseTrace.map((r) => (
                  <div key={r.id} className="border-b border-slate-100 dark:border-slate-800 pb-2">
                    <div className="font-mono font-semibold">{r.batchNumber} ({r.quantity})</div>
                    <div>{r.productionOrder.orderNumber} — {r.productionOrder.bom.product.name}</div>
                  </div>
                ))}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* TAB 9: 16 REPORTS */}
      {initialTab === 'reports' && <ManufacturingReportsTab />}

      {/* TAB 10: SETTINGS */}
      {initialTab === 'settings' && mfgSettings && (
        <Card className="p-4 space-y-4 max-w-xl">
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={reqQcSetting ?? mfgSettings.requireQcBeforeReceipt}
              onChange={(e) => setReqQcSetting(e.target.checked)}
            />
            <span>{t.manufacturing.requireQcBeforeReceipt}</span>
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={autoResSetting ?? mfgSettings.autoReserveOnApprove}
              onChange={(e) => setAutoResSetting(e.target.checked)}
            />
            <span>{t.manufacturing.autoReserveOnApprove}</span>
          </label>
          {canSettings && (
            <Button size="sm" onClick={() => saveSettingsMut.mutate()}>{t.manufacturing.saveSettings}</Button>
          )}
        </Card>
      )}

      {/* MODAL: CREATE BOM */}
      <Modal open={bomModal} onClose={() => setBomModal(false)} title={t.manufacturing.newBom} maxWidth="2xl">
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">{t.manufacturing.finishedProduct}</label>
              <select
                value={bomProductId || products[0]?.id || ''}
                onChange={(e) => setBomProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                ))}
              </select>
            </div>
            <Input label={t.manufacturing.bomName} value={bomName} onChange={(e) => setBomName(e.target.value)} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input label={t.manufacturing.outputQty} type="number" step="0.01" value={bomOutQty} onChange={(e) => setBomOutQty(e.target.value)} />
            <Input label={t.manufacturing.overheadCost} type="number" step="0.01" value={bomOverhead} onChange={(e) => setBomOverhead(e.target.value)} />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{t.manufacturing.rawMaterial}</span>
              <Button size="sm" variant="secondary" onClick={() => setBomComponents((p) => [...p, { materialId: '', quantity: '1', scrapPct: '0' }])}>
                <Plus className="w-3 h-3" /> {t.manufacturing.addComponent}
              </Button>
            </div>
            {bomComponents.map((c, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={c.materialId || products[1]?.id || products[0]?.id || ''}
                  onChange={(e) => setBomComponents((p) => p.map((r, i) => (i === idx ? { ...r, materialId: e.target.value } : r)))}
                  className="col-span-6 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                >
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}</option>
                  ))}
                </select>
                <input
                  type="number"
                  step="0.01"
                  value={c.quantity}
                  onChange={(e) => setBomComponents((p) => p.map((r, i) => (i === idx ? { ...r, quantity: e.target.value } : r)))}
                  className="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                />
                <input
                  type="number"
                  step="0.01"
                  value={c.scrapPct}
                  onChange={(e) => setBomComponents((p) => p.map((r, i) => (i === idx ? { ...r, scrapPct: e.target.value } : r)))}
                  className="col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                />
                {bomComponents.length > 1 && (
                  <button type="button" onClick={() => setBomComponents((p) => p.filter((_, i) => i !== idx))} className="col-span-1 text-slate-400 hover:text-rose-500">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold">{t.manufacturing.routingSteps}</span>
              <Button size="sm" variant="secondary" onClick={() => setBomSteps((p) => [...p, { name: '', workCenterId: '' }])}>
                <Plus className="w-3 h-3" /> {t.manufacturing.addRoutingStep}
              </Button>
            </div>
            {bomSteps.map((s, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  value={s.name}
                  onChange={(e) => setBomSteps((p) => p.map((r, i) => (i === idx ? { ...r, name: e.target.value } : r)))}
                  className="col-span-7 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                />
                <select
                  value={s.workCenterId}
                  onChange={(e) => setBomSteps((p) => p.map((r, i) => (i === idx ? { ...r, workCenterId: e.target.value } : r)))}
                  className="col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                >
                  <option value="">—</option>
                  {workCenters.map((wc) => (
                    <option key={wc.id} value={wc.id}>{wc.name}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setBomModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!bomName.trim() || createBomMut.isPending} onClick={() => createBomMut.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      {/* MODAL: CREATE PRODUCTION ORDER */}
      <Modal open={orderModal} onClose={() => setOrderModal(false)} title={t.manufacturing.newOrder}>
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium mb-1">{t.manufacturing.bomName}</label>
            <select
              value={orderBomId || boms[0]?.id || ''}
              onChange={(e) => setOrderBomId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {boms.filter((b) => b.status !== 'ARCHIVED').map((b) => (
                <option key={b.id} value={b.id}>{b.name} — {b.product.name} (v{b.version})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">{t.nav.warehouses}</label>
            <select
              value={orderWhId || warehouses[0]?.id || ''}
              onChange={(e) => setOrderWhId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>
              ))}
            </select>
          </div>
          {workCenters.length > 0 && (
            <div>
              <label className="block text-xs font-medium mb-1">{t.manufacturing.workCenter}</label>
              <select
                value={orderWcId}
                onChange={(e) => setOrderWcId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">—</option>
                {workCenters.map((wc) => (
                  <option key={wc.id} value={wc.id}>{wc.name}</option>
                ))}
              </select>
            </div>
          )}
          <Input label={t.manufacturing.plannedQty} type="number" step="0.01" value={orderQty} onChange={(e) => setOrderQty(e.target.value)} />
          <select
            value={orderPriority}
            onChange={(e) => setOrderPriority(e.target.value as typeof orderPriority)}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          >
            {(['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const).map((pr) => (
              <option key={pr} value={pr}>{localizeStatus(pr, locale)}</option>
            ))}
          </select>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOrderModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!orderQty || createOrderMut.isPending} onClick={() => createOrderMut.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      {/* MODAL: WORK CENTER */}
      <Modal open={wcModal} onClose={() => setWcModal(false)} title={t.manufacturing.newWorkCenter}>
        <div className="space-y-3">
          <Input label={t.common.name} value={wcName} onChange={(e) => setWcName(e.target.value)} />
          <Input label={t.finance.coaCode} value={wcCode} onChange={(e) => setWcCode(e.target.value)} />
          <Input label={t.manufacturing.hourlyRate} type="number" value={wcHourly} onChange={(e) => setWcHourly(e.target.value)} />
          <Input label={t.manufacturing.machineRate} type="number" value={wcMachine} onChange={(e) => setWcMachine(e.target.value)} />
          <Input label={t.manufacturing.dailyCapacity} type="number" value={wcCap} onChange={(e) => setWcCap(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setWcModal(false)}>{t.common.cancel}</Button>
            <Button disabled={!wcName.trim() || wcMut.isPending} onClick={() => wcMut.mutate()}>{t.common.save}</Button>
          </div>
        </div>
      </Modal>

      {/* MODAL: ORDER EXECUTION DETAIL */}
      <Modal
        open={Boolean(selectedOrderId && orderDetail)}
        onClose={() => setSelectedOrderId(null)}
        title={orderDetail ? `${orderDetail.orderNumber} — ${orderDetail.bom.product.name}` : ''}
        maxWidth="2xl"
      >
        {orderDetail && (
          <div className="space-y-4 text-xs">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Badge color="indigo">{localizeStatus(orderDetail.status, locale)}</Badge>
                <span>{orderDetail.completedQty} / {orderDetail.plannedQty}</span>
                <span>• {formatCurrency(orderDetail.totalCost, currency, numLocale)}</span>
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {canIssue && !['COMPLETED', 'CANCELLED'].includes(orderDetail.status) && (
                  <Button size="sm" variant="secondary" onClick={() => orderActionMut.mutate({ id: orderDetail.id, action: 'reserve' })}>
                    {t.manufacturing.reserveMaterials}
                  </Button>
                )}
                {canExecute && ['IN_PROGRESS', 'PARTIALLY_COMPLETED'].includes(orderDetail.status) && (
                  <Button size="sm" variant="secondary" onClick={() => orderActionMut.mutate({ id: orderDetail.id, action: 'hold' })}>
                    <Pause className="w-3 h-3" /> {t.manufacturing.holdOrder}
                  </Button>
                )}
                {canExecute && orderDetail.status === 'ON_HOLD' && (
                  <Button size="sm" variant="secondary" onClick={() => orderActionMut.mutate({ id: orderDetail.id, action: 'resume' })}>
                    <Play className="w-3 h-3" /> {t.manufacturing.resumeOrder}
                  </Button>
                )}
              </div>
            </div>

            {/* Materials Table & Issue/Return */}
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-1.5 pr-2">{t.manufacturing.rawMaterial}</th>
                    <th className="py-1.5 pr-2 text-right">{t.manufacturing.plannedQty}</th>
                    <th className="py-1.5 pr-2 text-right">{t.manufacturing.issueMaterial}</th>
                    <th className="py-1.5 text-right">{t.manufacturing.returnMaterial}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {(orderDetail.materialLines ?? []).map((ml) => (
                    <tr key={ml.id}>
                      <td className="py-1.5 pr-2">{prodName(ml.materialId)}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{ml.plannedQty}</td>
                      <td className="py-1.5 pr-2 text-right tabular-nums">{ml.issuedQty}</td>
                      <td className="py-1.5 text-right tabular-nums">{ml.returnedQty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {['APPROVED', 'IN_PROGRESS', 'PARTIALLY_COMPLETED'].includes(orderDetail.status) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="space-y-2">
                  <div className="font-semibold">{t.manufacturing.issueMaterial}</div>
                  <select
                    value={issueMatId || orderDetail.materialLines?.[0]?.materialId || ''}
                    onChange={(e) => setIssueMatId(e.target.value)}
                    className="w-full rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                  >
                    {(orderDetail.materialLines ?? []).map((ml) => (
                      <option key={ml.id} value={ml.materialId}>{prodName(ml.materialId)}</option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      step="0.01"
                      placeholder={t.manufacturing.plannedQty}
                      value={issueQty}
                      onChange={(e) => setIssueQty(e.target.value)}
                      className="w-1/2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                    />
                    <input
                      placeholder={t.manufacturing.batchNumber}
                      value={issueBatch}
                      onChange={(e) => setIssueBatch(e.target.value)}
                      className="w-1/2 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                    />
                  </div>
                  <div className="flex gap-2">
                    {canIssue && (
                      <Button size="sm" disabled={!issueQty} onClick={() => issueMut.mutate({ orderId: orderDetail.id, kind: 'issue' })}>
                        {t.manufacturing.issueMaterial}
                      </Button>
                    )}
                    {canReturnMat && (
                      <Button size="sm" variant="secondary" disabled={!issueQty} onClick={() => issueMut.mutate({ orderId: orderDetail.id, kind: 'return' })}>
                        {t.manufacturing.returnMaterial}
                      </Button>
                    )}
                  </div>
                </div>

                {canExecute && (
                  <div className="space-y-2">
                    <div className="font-semibold">{t.manufacturing.recordOutput}</div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        step="0.01"
                        placeholder={t.manufacturing.outputQty}
                        value={outQtyInput}
                        onChange={(e) => setOutQtyInput(e.target.value)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                      />
                      <input
                        type="number"
                        step="0.01"
                        placeholder={t.manufacturing.scrapQty}
                        value={scrapQtyInput}
                        onChange={(e) => setScrapQtyInput(e.target.value)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        placeholder={t.manufacturing.batchNumber}
                        value={outBatchInput}
                        onChange={(e) => setOutBatchInput(e.target.value)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                      />
                      <select
                        value={outQcDecision}
                        onChange={(e) => setOutQcDecision(e.target.value as typeof outQcDecision)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                      >
                        <option value="PASSED">{localizeStatus('PASSED', locale)}</option>
                        <option value="PENDING_QC">{localizeStatus('PENDING_QC', locale)}</option>
                        <option value="FAILED">{localizeStatus('FAILED', locale)}</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="number"
                        placeholder={t.manufacturing.laborCost}
                        value={outLabor}
                        onChange={(e) => setOutLabor(e.target.value)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                      />
                      <input
                        type="number"
                        placeholder={t.manufacturing.overheadCost}
                        value={outOverhead}
                        onChange={(e) => setOutOverhead(e.target.value)}
                        className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 text-xs"
                      />
                    </div>
                    <Button size="sm" disabled={!outQtyInput} onClick={() => outputMut.mutate(orderDetail.id)}>
                      {t.manufacturing.recordOutput}
                    </Button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal open={Boolean(reverseModalId)} onClose={() => setReverseModalId(null)} title={t.manufacturing.reverseOrder}>
        <div className="space-y-3">
          <Input label={t.manufacturing.reverseReason} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReverseModalId(null)}>{t.common.cancel}</Button>
            <Button variant="danger" disabled={reverseReason.trim().length < 2} onClick={() => reverseMut.mutate()}>
              {t.manufacturing.reverseOrder}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
