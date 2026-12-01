import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText, MonitorSmartphone, Plus, RotateCcw, Settings } from 'lucide-react';
import { formatCurrency, localizeSystemName } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

interface Register {
  id: string;
  name: string;
  code?: string | null;
  branchId: string;
  warehouseId: string;
  cashAccountId?: string | null;
  cardAccountId?: string | null;
  receiptHeader?: string | null;
  receiptFooter?: string | null;
  receiptWidth: string;
  autoPrintReceipt: boolean;
  isActive: boolean;
  branch: { id: string; name: string };
  warehouse: { id: string; name: string };
}

interface Branch {
  id: string;
  name: string;
}

interface Warehouse {
  id: string;
  name: string;
}

interface FinancialAccount {
  id: string;
  name: string;
  type: string;
}

interface ShiftItem {
  id: string;
  shiftNumber?: string | null;
  status: string;
  openingCash: string;
  closingCash?: string | null;
  expectedCash?: string | null;
  discrepancy?: string | null;
  totalSales: string;
  totalReturns: string;
  openedAt: string;
  closedAt?: string | null;
  register: { id: string; name: string };
  _count: { sales: number; cashMovements: number; returns: number };
}

interface ShiftReport {
  shiftNumber?: string | null;
  status: string;
  openedAt: string;
  closedAt?: string | null;
  openingCash: string;
  expectedCash: string;
  actualCash?: string | null;
  discrepancy?: string | null;
  grossSales: string;
  totalReturns: string;
  netSales: string;
  discountTotal: string;
  taxTotal: string;
  cashIns: string;
  cashOuts: string;
  transactionCount: number;
  averageTransaction: string;
  paymentBreakdown: Record<string, string>;
  register: { name: string };
  cashier?: { fullName: string } | null;
}

interface PosReturnRow {
  id: string;
  returnNumber: string;
  reason: string;
  disposition: string;
  refundMethod: string;
  totalAmount: string;
  createdAt: string;
  sale: { id: string; receiptNumber: string; totalAmount: string };
}

export function PosSettingsPage() {
  const { profile, t, locale } = useAuth();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const qc = useQueryClient();

  const [tab, setTab] = useState<'registers' | 'shifts' | 'returns'>('registers');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Register | null>(null);
  const [selectedShiftId, setSelectedShiftId] = useState<string | null>(null);

  const [form, setForm] = useState({
    name: '',
    code: '',
    branchId: '',
    warehouseId: '',
    cashAccountId: '',
    cardAccountId: '',
    receiptWidth: '80mm',
    receiptHeader: '',
    receiptFooter: '',
    autoPrintReceipt: false,
  });

  const { data: registers = [] } = useQuery({
    queryKey: ['pos-registers-all'],
    queryFn: () => apiRequest<Register[]>('/pos/registers?includeInactive=true'),
  });

  const { data: branches = [] } = useQuery({
    queryKey: ['org-branches'],
    queryFn: () => apiRequest<Branch[]>('/branches'),
  });

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => apiRequest<Warehouse[]>('/warehouses'),
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ['finance-accounts'],
    queryFn: () => apiRequest<FinancialAccount[]>('/finance/accounts'),
  });

  const { data: shifts = [] } = useQuery({
    queryKey: ['pos-shifts'],
    queryFn: () => apiRequest<ShiftItem[]>('/pos/shifts?limit=50'),
  });

  const { data: returns = [] } = useQuery({
    queryKey: ['pos-returns'],
    queryFn: () => apiRequest<PosReturnRow[]>('/pos/returns'),
  });

  const { data: shiftReport } = useQuery({
    queryKey: ['pos-shift-report', selectedShiftId],
    queryFn: () => apiRequest<ShiftReport>(`/pos/shifts/${selectedShiftId}`),
    enabled: Boolean(selectedShiftId),
  });

  const openCreate = () => {
    setEditing(null);
    setForm({
      name: '',
      code: '',
      branchId: branches[0]?.id ?? '',
      warehouseId: warehouses[0]?.id ?? '',
      cashAccountId: accounts.find((a) => a.type === 'CASH')?.id ?? '',
      cardAccountId: accounts.find((a) => a.type !== 'CASH')?.id ?? '',
      receiptWidth: '80mm',
      receiptHeader: profile?.organization.name ?? '',
      receiptFooter: '',
      autoPrintReceipt: false,
    });
    setModalOpen(true);
  };

  const openEdit = (reg: Register) => {
    setEditing(reg);
    setForm({
      name: reg.name,
      code: reg.code ?? '',
      branchId: reg.branchId,
      warehouseId: reg.warehouseId,
      cashAccountId: reg.cashAccountId ?? '',
      cardAccountId: reg.cardAccountId ?? '',
      receiptWidth: reg.receiptWidth,
      receiptHeader: reg.receiptHeader ?? '',
      receiptFooter: reg.receiptFooter ?? '',
      autoPrintReceipt: reg.autoPrintReceipt,
    });
    setModalOpen(true);
  };

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        name: form.name,
        code: form.code || undefined,
        ...(editing ? {} : { branchId: form.branchId }),
        warehouseId: form.warehouseId,
        cashAccountId: form.cashAccountId || null,
        cardAccountId: form.cardAccountId || null,
        receiptWidth: form.receiptWidth,
        receiptHeader: form.receiptHeader || undefined,
        receiptFooter: form.receiptFooter || undefined,
        autoPrintReceipt: form.autoPrintReceipt,
      };
      if (editing) {
        return apiRequest(`/pos/registers/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
      }
      return apiRequest('/pos/registers', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setModalOpen(false);
      qc.invalidateQueries({ queryKey: ['pos-registers-all'] });
      qc.invalidateQueries({ queryKey: ['pos-registers'] });
    },
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={t.pos.settings}
        breadcrumbs={[t.common.appName, t.pos.terminal, t.pos.settings]}
        actions={
          tab === 'registers' ? (
            <Button onClick={openCreate}>
              <Plus className="w-4 h-4" />
              {t.pos.newRegister}
            </Button>
          ) : undefined
        }
      />

      <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <Button size="sm" variant={tab === 'registers' ? 'primary' : 'ghost'} onClick={() => setTab('registers')}>
          <MonitorSmartphone className="w-4 h-4" />
          {t.pos.registers}
        </Button>
        <Button size="sm" variant={tab === 'shifts' ? 'primary' : 'ghost'} onClick={() => setTab('shifts')}>
          <FileText className="w-4 h-4" />
          {t.pos.shiftHistory}
        </Button>
        <Button size="sm" variant={tab === 'returns' ? 'primary' : 'ghost'} onClick={() => setTab('returns')}>
          <RotateCcw className="w-4 h-4" />
          {t.pos.returnSale}
        </Button>
      </div>

      {tab === 'registers' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {registers.length === 0 ? (
            <div className="col-span-full">
              <EmptyState title={t.common.noData} description={t.pos.registers} />
            </div>
          ) : (
            registers.map((r) => (
              <Card key={r.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-semibold text-sm">{localizeSystemName(r.name, locale)}</div>
                    <div className="text-xs text-slate-400">{r.code || '-'}</div>
                  </div>
                  <Badge color={r.isActive ? 'emerald' : 'slate'}>
                    {r.isActive ? t.common.active : t.common.archived}
                  </Badge>
                </div>
                <div className="text-xs text-slate-500 space-y-1">
                  <div>
                    {t.wms.warehousesTitle}: <span className="font-medium text-slate-700 dark:text-slate-200">{localizeSystemName(r.warehouse.name, locale)}</span>
                  </div>
                  <div>
                    {t.pos.receiptSettings}: <span className="font-medium text-slate-700 dark:text-slate-200">{r.receiptWidth}</span>
                  </div>
                </div>
                <div className="flex justify-end">
                  <Button size="sm" variant="secondary" onClick={() => openEdit(r)}>
                    <Settings className="w-3.5 h-3.5" />
                    {t.common.edit}
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {tab === 'shifts' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4">#</th>
                <th className="py-3 px-4">{t.pos.registerName}</th>
                <th className="py-3 px-4">{t.common.status}</th>
                <th className="py-3 px-4 text-right">{t.pos.openingCash}</th>
                <th className="py-3 px-4 text-right">{t.pos.totalSales}</th>
                <th className="py-3 px-4 text-right">{t.pos.discrepancy}</th>
                <th className="py-3 px-4">{t.common.date}</th>
                <th className="py-3 px-4 text-right">{t.common.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {shifts.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 font-medium">{s.shiftNumber || s.id.slice(0, 8)}</td>
                  <td className="py-2.5 px-4">{localizeSystemName(s.register.name, locale)}</td>
                  <td className="py-2.5 px-4">
                    <Badge color={s.status === 'OPEN' ? 'emerald' : 'slate'}>
                      {s.status === 'OPEN' ? t.pos.shiftOpen : t.pos.shiftClosed}
                    </Badge>
                  </td>
                  <td className="py-2.5 px-4 text-right tabular-nums">{formatCurrency(s.openingCash, currency, numLocale)}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums font-medium">{formatCurrency(s.totalSales, currency, numLocale)}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums">
                    {s.discrepancy !== null && s.discrepancy !== undefined ? (
                      <span className={Number(s.discrepancy) === 0 ? 'text-emerald-600' : 'text-rose-600'}>
                        {formatCurrency(s.discrepancy, currency, numLocale)}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-slate-400">{new Date(s.openedAt).toLocaleString(numLocale)}</td>
                  <td className="py-2.5 px-4 text-right">
                    <Button size="sm" variant="secondary" onClick={() => setSelectedShiftId(s.id)}>
                      {s.status === 'OPEN' ? t.pos.xReport : t.pos.zReport}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'returns' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4">#</th>
                <th className="py-3 px-4">{t.pos.receiptNumber}</th>
                <th className="py-3 px-4">{t.pos.returnDisposition}</th>
                <th className="py-3 px-4">{t.pos.returnReason}</th>
                <th className="py-3 px-4 text-right">{t.pos.amount}</th>
                <th className="py-3 px-4">{t.common.date}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {returns.map((ret) => (
                <tr key={ret.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <td className="py-2.5 px-4 font-medium">{ret.returnNumber}</td>
                  <td className="py-2.5 px-4">{ret.sale.receiptNumber}</td>
                  <td className="py-2.5 px-4">
                    <Badge color={ret.disposition === 'RESTOCK' ? 'emerald' : 'amber'}>
                      {ret.disposition === 'RESTOCK' ? t.pos.returnToStock : t.pos.writeOff}
                    </Badge>
                  </td>
                  <td className="py-2.5 px-4">{ret.reason}</td>
                  <td className="py-2.5 px-4 text-right tabular-nums font-medium">{formatCurrency(ret.totalAmount, currency, numLocale)}</td>
                  <td className="py-2.5 px-4 text-slate-400">{new Date(ret.createdAt).toLocaleString(numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editing ? t.common.edit : t.pos.newRegister}>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
        >
          <Input
            label={t.pos.registerName}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            required
          />
          <Input
            label={t.common.code}
            value={form.code}
            onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
          />
          {!editing && (
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{t.employees.branch}</label>
              <select
                value={form.branchId}
                onChange={(e) => setForm((f) => ({ ...f, branchId: e.target.value }))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                required
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>{localizeSystemName(b.name, locale)}</option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{t.wms.warehousesTitle}</label>
            <select
              value={form.warehouseId}
              onChange={(e) => setForm((f) => ({ ...f, warehouseId: e.target.value }))}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              required
            >
              {warehouses.map((w) => (
                <option key={w.id} value={w.id}>{localizeSystemName(w.name, locale)}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{t.pos.cash}</label>
              <select
                value={form.cashAccountId}
                onChange={(e) => setForm((f) => ({ ...f, cashAccountId: e.target.value }))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">-</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{t.pos.card}</label>
              <select
                value={form.cardAccountId}
                onChange={(e) => setForm((f) => ({ ...f, cardAccountId: e.target.value }))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="">-</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>{localizeSystemName(a.name, locale)}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">{t.pos.receiptSettings}</label>
              <select
                value={form.receiptWidth}
                onChange={(e) => setForm((f) => ({ ...f, receiptWidth: e.target.value }))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="80mm">80mm</option>
                <option value="58mm">58mm</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs pt-5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.autoPrintReceipt}
                onChange={(e) => setForm((f) => ({ ...f, autoPrintReceipt: e.target.checked }))}
              />
              {t.pos.printReceipt}
            </label>
          </div>
          <Input
            label={t.pos.receiptHeader}
            value={form.receiptHeader}
            onChange={(e) => setForm((f) => ({ ...f, receiptHeader: e.target.value }))}
          />
          <Input
            label={t.pos.receiptFooter}
            value={form.receiptFooter}
            onChange={(e) => setForm((f) => ({ ...f, receiptFooter: e.target.value }))}
          />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? t.common.saving : t.common.save}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(selectedShiftId)}
        onClose={() => setSelectedShiftId(null)}
        title={shiftReport?.status === 'OPEN' ? t.pos.xReport : t.pos.zReport}
      >
        {shiftReport ? (
          <div className="space-y-3 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-400">{shiftReport.shiftNumber || '-'}</span>
              <span className="font-semibold">{localizeSystemName(shiftReport.register.name, locale)}</span>
            </div>
            <div className="border-t border-b border-slate-200 dark:border-slate-800 py-2 space-y-1.5">
              <div className="flex justify-between"><span>{t.pos.openingCash}</span><span className="tabular-nums">{formatCurrency(shiftReport.openingCash, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalCashSales}</span><span className="tabular-nums">{formatCurrency(shiftReport.paymentBreakdown.CASH ?? 0, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalCardSales}</span><span className="tabular-nums">{formatCurrency(Number(shiftReport.paymentBreakdown.CARD ?? 0) + Number(shiftReport.paymentBreakdown.PAYME ?? 0) + Number(shiftReport.paymentBreakdown.CLICK ?? 0) + Number(shiftReport.paymentBreakdown.UZUM ?? 0) + Number(shiftReport.paymentBreakdown.QR ?? 0), currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalCashIns}</span><span className="tabular-nums">{formatCurrency(shiftReport.cashIns, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalCashOuts}</span><span className="tabular-nums">{formatCurrency(shiftReport.cashOuts, currency, numLocale)}</span></div>
              <div className="flex justify-between"><span>{t.pos.totalReturns}</span><span className="tabular-nums text-rose-600">{formatCurrency(shiftReport.totalReturns, currency, numLocale)}</span></div>
              <div className="flex justify-between font-semibold pt-1 border-t border-slate-100 dark:border-slate-800">
                <span>{t.pos.expectedCash}</span>
                <span className="tabular-nums">{formatCurrency(shiftReport.expectedCash, currency, numLocale)}</span>
              </div>
              {shiftReport.actualCash !== null && shiftReport.actualCash !== undefined && (
                <>
                  <div className="flex justify-between"><span>{t.pos.closingCash}</span><span className="tabular-nums">{formatCurrency(shiftReport.actualCash, currency, numLocale)}</span></div>
                  <div className="flex justify-between font-semibold"><span>{t.pos.discrepancy}</span><span className="tabular-nums">{formatCurrency(shiftReport.discrepancy ?? 0, currency, numLocale)}</span></div>
                </>
              )}
            </div>
            <div className="flex justify-between text-slate-500">
              <span>{t.pos.transactionCount}: {shiftReport.transactionCount}</span>
              <span>{t.pos.averageTransaction}: {formatCurrency(shiftReport.averageTransaction, currency, numLocale)}</span>
            </div>
            <div className="flex justify-end">
              <Button size="sm" variant="secondary" onClick={() => window.print()}>{t.common.print}</Button>
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-400">{t.common.loading}</p>
        )}
      </Modal>
    </div>
  );
}
