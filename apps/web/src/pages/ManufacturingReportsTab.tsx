import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Download } from 'lucide-react';
import { formatCurrency, localizeStatus } from '@ombor/shared';
import { apiRequest, getAccessToken } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card } from '../components/ui';

type MfgReportKey =
  | 'summary'
  | 'orders'
  | 'plan_vs_actual'
  | 'consumption'
  | 'shortages'
  | 'bom_cost'
  | 'production_cost'
  | 'unit_cost'
  | 'work_centers'
  | 'employees'
  | 'scrap'
  | 'quality'
  | 'wip'
  | 'finished_goods'
  | 'variance'
  | 'traceability';

interface MfgReportBundle {
  productionSummary: { ordersCount: number; completedQty: string; totalCost: string; scrapQty: string };
  orderReports: Array<{
    id: string;
    orderNumber: string;
    productName: string;
    status: string;
    plannedQty: string;
    completedQty: string;
    scrapQty: string;
    varianceQty: string;
    totalCost: string;
    unitCost: string;
  }>;
  planVsActual: Array<{ orderNumber: string; productName: string; plannedQty: string; actualQty: string; varianceQty: string }>;
  materialConsumption: Array<{ materialId: string; name: string; plannedQty: string; actualQty: string; varianceQty: string; totalCost: string }>;
  materialShortages: Array<{ materialId: string; materialName: string; grossRequirement: string; availableStock: string; netRequirement: string; suggestionType: string; suggestedQty: string }>;
  bomCostAnalysis: Array<{ bomId: string; code?: string | null; name: string; version: number; productName: string; materialCost: string; overheadCost: string; standardTotalCost: string; standardUnitCost: string }>;
  productionCostReport: Array<{ orderNumber: string; productName: string; materialCost: string; laborCost: string; machineCost: string; overheadCost: string; totalCost: string; unitCost: string }>;
  unitCostAnalysis: Array<{ orderNumber: string; productName: string; completedQty: string; unitCost: string }>;
  workCenterUtilization: Array<{ workCenterId: string; name: string; ordersCount: number; activeCount: number; completedQty: string; dailyCapacityHours: string }>;
  employeeProductivity: Array<{ employeeId: string; name: string; workedHours: string; outputQty: string; laborCost: string }>;
  scrapAndWaste: Array<{ batchNumber?: string | null; productName: string; scrapQty: string; rejectedQty: string; qualityStatus: string }>;
  qualityControl: Array<{ id: string; productName: string; batchNumber?: string | null; inspectionType: string; status: string; inspectedQty: string; passedQty: string; failedQty: string; defectCategory?: string | null }>;
  wipValuation: Array<{ orderId: string; orderNumber: string; productName: string; totalAccumulatedCost: string; wipBalance: string }>;
  finishedGoods: Array<{ id: string; batchNumber?: string | null; serialNumber?: string | null; productName: string; outputQty: string; acceptedQty: string; qualityStatus: string; unitCost: string }>;
  productionVariance: Array<{ orderNumber: string; productName: string; plannedQty: string; actualQty: string; varianceQty: string; totalCost: string }>;
  batchTraceability: Array<{ outputId: string; batchNumber?: string | null; productName: string; acceptedQty: string; qualityStatus: string }>;
}

export function ManufacturingReportsTab() {
  const { profile, t, locale } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const [report, setReport] = useState<MfgReportKey>('summary');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const qs = new URLSearchParams();
  if (from) qs.set('from', from);
  if (to) qs.set('to', `${to}T23:59:59.999Z`);
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';

  const { data } = useQuery({
    queryKey: ['mfg-reports', queryStr],
    queryFn: () => apiRequest<MfgReportBundle>(`/manufacturing/reports${queryStr}`),
  });

  const handleExport = async (kind: 'orders' | 'consumption' | 'shortages' | 'costing' | 'quality') => {
    const token = getAccessToken();
    const res = await fetch(`/api/v1/manufacturing/reports/export?report=${kind}${from ? `&from=${from}` : ''}${to ? `&to=${to}` : ''}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ombor-mfg-${kind}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const options: Array<{ key: MfgReportKey; label: string }> = [
    { key: 'summary', label: t.manufacturing.repSummary },
    { key: 'orders', label: t.manufacturing.repOrders },
    { key: 'plan_vs_actual', label: t.manufacturing.repPlanVsActual },
    { key: 'consumption', label: t.manufacturing.repMaterialConsumption },
    { key: 'shortages', label: t.manufacturing.repMaterialShortage },
    { key: 'bom_cost', label: t.manufacturing.repBomCost },
    { key: 'production_cost', label: t.manufacturing.repProductionCost },
    { key: 'unit_cost', label: t.manufacturing.repUnitCost },
    { key: 'work_centers', label: t.manufacturing.repWorkCenterUtil },
    { key: 'employees', label: t.manufacturing.repEmployeeProd },
    { key: 'scrap', label: t.manufacturing.repScrapWaste },
    { key: 'quality', label: t.manufacturing.repQualityControl },
    { key: 'wip', label: t.manufacturing.repWipValuation },
    { key: 'finished_goods', label: t.manufacturing.repFinishedGoods },
    { key: 'variance', label: t.manufacturing.repVariance },
    { key: 'traceability', label: t.manufacturing.repTraceability },
  ];

  const exportKind: 'orders' | 'consumption' | 'shortages' | 'costing' | 'quality' =
    report === 'consumption'
      ? 'consumption'
      : report === 'shortages'
        ? 'shortages'
        : report === 'production_cost' || report === 'unit_cost' || report === 'bom_cost'
          ? 'costing'
          : report === 'quality' || report === 'scrap'
            ? 'quality'
            : 'orders';

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-col md:flex-row md:items-end gap-3 flex-wrap">
          <div className="min-w-[240px] flex-1">
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
              {t.manufacturing.selectReport}
            </label>
            <select
              value={report}
              onChange={(e) => setReport(e.target.value as MfgReportKey)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {options.map((o) => (
                <option key={o.key} value={o.key}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{t.finance.startDate}</label>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{t.finance.endDate}</label>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <Button size="sm" variant="secondary" onClick={() => handleExport(exportKind)}>
            <Download className="w-4 h-4" /> {t.manufacturing.exportCsv}
          </Button>
        </div>
      </Card>

      {data && report === 'summary' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <Card className="p-4"><div className="text-xs text-slate-500">{t.manufacturing.totalOrdersKpi}</div><div className="text-xl font-semibold mt-1">{data.productionSummary.ordersCount}</div></Card>
          <Card className="p-4"><div className="text-xs text-slate-500">{t.manufacturing.completedQty}</div><div className="text-xl font-semibold mt-1">{data.productionSummary.completedQty}</div></Card>
          <Card className="p-4"><div className="text-xs text-slate-500">{t.manufacturing.totalCost}</div><div className="text-xl font-semibold mt-1">{formatCurrency(data.productionSummary.totalCost, currency, numLocale)}</div></Card>
          <Card className="p-4"><div className="text-xs text-slate-500">{t.manufacturing.scrapQty}</div><div className="text-xl font-semibold mt-1">{data.productionSummary.scrapQty}</div></Card>
        </div>
      )}

      {data && (report === 'orders' || report === 'plan_vs_actual' || report === 'variance') && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.manufacturing.orderNumber}</th>
                <th className="py-2 px-3">{t.manufacturing.finishedProduct}</th>
                <th className="py-2 px-3">{t.common.status}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.plannedQty}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.completedQty}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.varianceKpi}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.totalCost}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.orderReports.map((r) => (
                <tr key={r.id}>
                  <td className="py-2 px-3 font-mono">{r.orderNumber}</td>
                  <td className="py-2 px-3">{r.productName}</td>
                  <td className="py-2 px-3"><Badge color="indigo">{localizeStatus(r.status, locale)}</Badge></td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.plannedQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.completedQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.varianceQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.totalCost, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && report === 'consumption' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.manufacturing.rawMaterial}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.plannedQty}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.completedQty}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.varianceKpi}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.totalCost}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.materialConsumption.map((r) => (
                <tr key={r.materialId}>
                  <td className="py-2 px-3">{r.name}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.plannedQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.actualQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.varianceQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.totalCost, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && report === 'shortages' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.manufacturing.rawMaterial}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.grossReq}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.availableStock}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.netReq}</th>
                <th className="py-2 px-3">{t.manufacturing.suggestion}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.materialShortages.map((r) => (
                <tr key={r.materialId}>
                  <td className="py-2 px-3">{r.materialName}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.grossRequirement}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.availableStock}</td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold">{r.netRequirement}</td>
                  <td className="py-2 px-3"><Badge color={r.suggestionType === 'OK' ? 'emerald' : 'amber'}>{localizeStatus(r.suggestionType, locale)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && report === 'bom_cost' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.bomCostAnalysis.map((r) => (
                <tr key={r.bomId}>
                  <td className="py-2 px-3 font-mono">{r.code} (v{r.version})</td>
                  <td className="py-2 px-3">{r.name} — {r.productName}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.standardTotalCost, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.standardUnitCost, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && (report === 'production_cost' || report === 'unit_cost') && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.manufacturing.orderNumber}</th>
                <th className="py-2 px-3">{t.manufacturing.finishedProduct}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.materialCost}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.laborCost}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.overheadCost}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.totalCost}</th>
                <th className="py-2 px-3 text-right">{t.manufacturing.unitCost}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.productionCostReport.map((r) => (
                <tr key={r.orderNumber}>
                  <td className="py-2 px-3 font-mono">{r.orderNumber}</td>
                  <td className="py-2 px-3">{r.productName}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.materialCost, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.laborCost, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.overheadCost, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold">{formatCurrency(r.totalCost, currency, numLocale)}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.unitCost, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && report === 'work_centers' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.workCenterUtilization.map((r) => (
                <tr key={r.workCenterId}>
                  <td className="py-2 px-3 font-medium">{r.name}</td>
                  <td className="py-2 px-3">{r.activeCount} / {r.ordersCount}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.completedQty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && report === 'employees' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.employeeProductivity.map((r) => (
                <tr key={r.employeeId}>
                  <td className="py-2 px-3">{r.name}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.workedHours}h</td>
                  <td className="py-2 px-3 text-right tabular-nums">{r.outputQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(r.laborCost, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && (report === 'scrap' || report === 'quality') && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.qualityControl.map((q) => (
                <tr key={q.id}>
                  <td className="py-2 px-3">{q.productName} ({q.batchNumber || '—'})</td>
                  <td className="py-2 px-3"><Badge color={q.status === 'PASSED' ? 'emerald' : 'rose'}>{localizeStatus(q.status, locale)}</Badge></td>
                  <td className="py-2 px-3 text-right tabular-nums">{q.passedQty} / {q.inspectedQty}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && report === 'wip' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.wipValuation.map((w) => (
                <tr key={w.orderId}>
                  <td className="py-2 px-3 font-mono">{w.orderNumber}</td>
                  <td className="py-2 px-3">{w.productName}</td>
                  <td className="py-2 px-3 text-right tabular-nums font-semibold">{formatCurrency(w.wipBalance, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {data && (report === 'finished_goods' || report === 'traceability') && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs text-left">
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {data.finishedGoods.map((fg) => (
                <tr key={fg.id}>
                  <td className="py-2 px-3 font-mono">{fg.batchNumber || '—'}</td>
                  <td className="py-2 px-3">{fg.productName}</td>
                  <td className="py-2 px-3"><Badge color={fg.qualityStatus === 'PASSED' ? 'emerald' : 'amber'}>{localizeStatus(fg.qualityStatus, locale)}</Badge></td>
                  <td className="py-2 px-3 text-right tabular-nums">{fg.acceptedQty} / {fg.outputQty}</td>
                  <td className="py-2 px-3 text-right tabular-nums">{formatCurrency(fg.unitCost, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
