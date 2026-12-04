import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Award, Kanban, Plus, RefreshCw, Sparkles, Table as TableIcon, Trash2 } from 'lucide-react';
import { formatCurrency, localizeStatus, PERMISSIONS } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage, type ReactiveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { CrmNavBar } from '../components/CrmNavBar';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader } from '../components/ui';

export function CrmDashboardPage() {
  const { t, locale, profile, hasPermission } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';

  const { data: report, isLoading } = useQuery({
    queryKey: ['crm-reports'],
    queryFn: () =>
      apiRequest<{
        totalCustomers: number;
        activeCustomers: number;
        newCustomers30d: number;
        totalDebtBalance: string;
        totalLoyaltyBalance: string;
        totalCustomerRevenue: string;
        leadsByStatus: Array<{ status: string; count: number }>;
        openPipelineValue: string;
        weightedForecast: string;
        wonPipelineValue: string;
        overdueTasksCount: number;
        loyaltySummary: Array<{ type: string; count: number; points: string }>;
      }>('/crm/reports'),
  });

  const canWrite = hasPermission(PERMISSIONS.CRM_WRITE);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.crm.reportsTab}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.crm.dashboardTab]}
        actions={
          canWrite ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => navigate('/crm/leads')}>
                <Plus className="w-4 h-4" /> {t.crm.newLead}
              </Button>
              <Button size="sm" onClick={() => navigate('/customers')}>
                {t.crm.customersTab}
              </Button>
            </div>
          ) : undefined
        }
      />
      <CrmNavBar />

      {isLoading || !report ? (
        <Card className="p-8 text-center text-xs text-slate-500">{t.common.loading}</Card>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="p-4 space-y-1">
              <div className="text-xs text-slate-500">{t.crm.activeCustomersCount}</div>
              <div className="text-xl font-bold tabular-nums">{report.activeCustomers}</div>
              <div className="text-[11px] text-slate-400">
                {t.crm.newCustomers30d}: {report.newCustomers30d}
              </div>
            </Card>
            <Card className="p-4 space-y-1">
              <div className="text-xs text-slate-500">{t.crm.netRevenue}</div>
              <div className="text-xl font-bold tabular-nums text-indigo-600">
                {formatCurrency(report.totalCustomerRevenue, currency, numLocale)}
              </div>
              <div className="text-[11px] text-amber-600">
                {t.crm.debtBalance}: {formatCurrency(report.totalDebtBalance, currency, numLocale)}
              </div>
            </Card>
            <Card className="p-4 space-y-1">
              <div className="text-xs text-slate-500">{t.crm.weightedForecast}</div>
              <div className="text-xl font-bold tabular-nums text-emerald-600">
                {formatCurrency(report.weightedForecast, currency, numLocale)}
              </div>
              <div className="text-[11px] text-slate-400">
                {t.crm.openPipeline}: {formatCurrency(report.openPipelineValue, currency, numLocale)}
              </div>
            </Card>
            <Card className="p-4 space-y-1">
              <div className="text-xs text-slate-500">{t.crm.bonusBalance}</div>
              <div className="text-xl font-bold tabular-nums">{Number(report.totalLoyaltyBalance).toLocaleString(numLocale)}</div>
              <div className="text-[11px] text-rose-500">
                {t.crm.overdueTasksCount}: {report.overdueTasksCount}
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <h2 className="text-sm font-semibold">{t.crm.leadsTab}</h2>
              {report.leadsByStatus.length === 0 ? (
                <div className="text-xs text-slate-400 py-4">{t.common.noData}</div>
              ) : (
                <div className="space-y-2">
                  {report.leadsByStatus.map((row) => (
                    <div key={row.status} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800">
                      <Badge color="indigo">{localizeStatus(row.status, locale)}</Badge>
                      <span className="font-semibold tabular-nums">{row.count}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-4 space-y-3">
              <h2 className="text-sm font-semibold">{t.crm.loyaltyLedger}</h2>
              {report.loyaltySummary.length === 0 ? (
                <div className="text-xs text-slate-400 py-4">{t.common.noData}</div>
              ) : (
                <div className="space-y-2">
                  {report.loyaltySummary.map((row) => (
                    <div key={row.type} className="flex items-center justify-between text-xs py-1.5 border-b border-slate-100 dark:border-slate-800">
                      <Badge>{localizeStatus(row.type, locale)}</Badge>
                      <div className="flex gap-4 tabular-nums">
                        <span className="text-slate-400">{row.count}</span>
                        <span className="font-semibold">{Number(row.points).toLocaleString(numLocale)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

interface LeadItem {
  id: string;
  name: string;
  companyName?: string | null;
  phone?: string | null;
  phoneE164?: string | null;
  email?: string | null;
  source?: string | null;
  status: string;
  priority: string;
  estimatedValue?: string | null;
  nextContactAt?: string | null;
  lostReason?: string | null;
  notes?: string | null;
  convertedCustomerId?: string | null;
  convertedCustomer?: { id: string; name: string } | null;
  createdAt: string;
}

export function CrmLeadsPage() {
  const { t, tError, locale, profile, hasPermission } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const canWrite = hasPermission(PERMISSIONS.CRM_WRITE);
  const canDelete = hasPermission(PERMISSIONS.CRM_DELETE);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [source, setSource] = useState('');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT'>('MEDIUM');
  const [estimatedValue, setEstimatedValue] = useState('');
  const [notes, setNotes] = useState('');
  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  const [convertTarget, setConvertTarget] = useState<LeadItem | null>(null);
  const [dealTitle, setDealTitle] = useState('');
  const [dealValue, setDealValue] = useState('');
  const [createOpp, setCreateOpp] = useState(true);

  const [lostTarget, setLostTarget] = useState<LeadItem | null>(null);
  const [lostReason, setLostReason] = useState('');

  const { data: leads = [], isLoading } = useQuery({
    queryKey: ['crm-leads', search, statusFilter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (search.trim()) p.set('search', search.trim());
      if (statusFilter) p.set('status', statusFilter);
      return apiRequest<LeadItem[]>(`/crm/leads?${p.toString()}`);
    },
  });

  const createLead = useMutation({
    mutationFn: () =>
      apiRequest('/crm/leads', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          companyName: companyName.trim() || undefined,
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          source: source.trim() || undefined,
          priority,
          estimatedValue: estimatedValue ? Number(estimatedValue) : undefined,
          notes: notes.trim() || undefined,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-leads'] });
      qc.invalidateQueries({ queryKey: ['crm-reports'] });
      setCreateOpen(false);
      setName('');
      setCompanyName('');
      setPhone('');
      setEmail('');
      setSource('');
      setEstimatedValue('');
      setNotes('');
      setErrMsg(null);
    },
    onError: (err) => setErrMsg(apiErrorMessage(err)),
  });

  const updateLeadStatus = useMutation({
    mutationFn: (vars: { id: string; status: string; lostReason?: string }) =>
      apiRequest(`/crm/leads/${vars.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: vars.status, lostReason: vars.lostReason }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-leads'] });
      qc.invalidateQueries({ queryKey: ['crm-reports'] });
      setLostTarget(null);
      setLostReason('');
      setErrMsg(null);
    },
    onError: (err) => setErrMsg(apiErrorMessage(err)),
  });

  const convertLead = useMutation({
    mutationFn: () =>
      apiRequest<{ customer: { id: string } }>(`/crm/leads/${convertTarget?.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({
          createOpportunity: createOpp,
          opportunityTitle: dealTitle.trim() || undefined,
          expectedValue: dealValue ? Number(dealValue) : undefined,
        }),
      }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['crm-leads'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      qc.invalidateQueries({ queryKey: ['crm-opportunities'] });
      qc.invalidateQueries({ queryKey: ['crm-pipeline-summary'] });
      qc.invalidateQueries({ queryKey: ['crm-reports'] });
      setConvertTarget(null);
      setErrMsg(null);
      if (res?.customer?.id) {
        navigate(`/customers/${res.customer.id}`);
      }
    },
    onError: (err) => setErrMsg(apiErrorMessage(err)),
  });

  const deleteLead = useMutation({
    mutationFn: (id: string) => apiRequest(`/crm/leads/${id}`, { method: 'DELETE' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['crm-leads'] }),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.crm.leadsTab}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.crm.leadsTab]}
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-4 h-4" /> {t.crm.newLead}
            </Button>
          ) : undefined
        }
      />
      <CrmNavBar />

      {errMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {resolveMessage(errMsg, t, tError)}
        </div>
      )}

      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap gap-3">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.common.search}
            className="w-full sm:w-64 px-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950"
          >
            <option value="">{t.crm.allStatuses}</option>
            {(['NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'LOST'] as const).map((st) => (
              <option key={st} value={st}>
                {localizeStatus(st, locale)}
              </option>
            ))}
          </select>
        </div>

        {isLoading ? (
          <div className="py-8 text-center text-xs text-slate-500">{t.common.loading}</div>
        ) : leads.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.crm.leadsTab} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.common.name}</th>
                  <th className="py-2 px-3">{t.wms.contactPhone}</th>
                  <th className="py-2 px-3">{t.crm.leadSource}</th>
                  <th className="py-2 px-3">{t.tasks.priority}</th>
                  <th className="py-2 px-3">{t.common.status}</th>
                  <th className="py-2 px-3 text-right">{t.crm.estimatedValue}</th>
                  <th className="py-2 px-3 text-right">{t.common.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {leads.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-3">
                      <div className="font-medium">{l.name}</div>
                      {l.companyName && <div className="text-[11px] text-slate-400">{l.companyName}</div>}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{l.phoneE164 || l.phone || '—'}</td>
                    <td className="py-2.5 px-3">{l.source || '—'}</td>
                    <td className="py-2.5 px-3">
                      <Badge color={l.priority === 'URGENT' || l.priority === 'HIGH' ? 'rose' : 'slate'}>
                        {localizeStatus(l.priority, locale)}
                      </Badge>
                    </td>
                    <td className="py-2.5 px-3">
                      {canWrite && l.status !== 'CONVERTED' ? (
                        <select
                          value={l.status}
                          onChange={(e) => {
                            const nextSt = e.target.value;
                            if (nextSt === 'LOST') {
                              setLostTarget(l);
                              setLostReason('');
                            } else {
                              updateLeadStatus.mutate({ id: l.id, status: nextSt });
                            }
                          }}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
                        >
                          {(['NEW', 'CONTACTED', 'QUALIFIED', 'LOST'] as const).map((s) => (
                            <option key={s} value={s}>
                              {localizeStatus(s, locale)}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <Badge color={l.status === 'CONVERTED' ? 'emerald' : l.status === 'LOST' ? 'rose' : 'indigo'}>
                          {localizeStatus(l.status, locale)}
                        </Badge>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {l.estimatedValue ? formatCurrency(l.estimatedValue, currency, numLocale) : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        {l.status === 'CONVERTED' && l.convertedCustomerId ? (
                          <Button size="sm" variant="secondary" onClick={() => navigate(`/customers/${l.convertedCustomerId}`)}>
                            {l.convertedCustomer?.name ?? t.crm.customersTab}
                          </Button>
                        ) : (
                          canWrite && (
                            <Button
                              size="sm"
                              onClick={() => {
                                setConvertTarget(l);
                                setDealTitle(`${l.companyName || l.name} — Deal`);
                                setDealValue(l.estimatedValue ? String(Number(l.estimatedValue)) : '0');
                                setCreateOpp(true);
                              }}
                            >
                              <ArrowRight className="w-3.5 h-3.5" /> {t.crm.convertLead}
                            </Button>
                          )
                        )}
                        {canDelete && (
                          <Button size="sm" variant="ghost" onClick={() => deleteLead.mutate(l.id)}>
                            <Trash2 className="w-3.5 h-3.5 text-rose-500" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title={t.crm.newLead}>
        <form onSubmit={(e) => { e.preventDefault(); createLead.mutate(); }} className="space-y-3">
          <Input label={t.common.name} value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.crm.companyName} value={companyName} onChange={(e) => setCompanyName(e.target.value)} />
            <Input label={t.wms.contactPhone} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+998901234567" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Input label={t.crm.email} type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input label={t.crm.leadSource} value={source} onChange={(e) => setSource(e.target.value)} placeholder="Telegram / Instagram" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.tasks.priority}</label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as typeof priority)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {(['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const).map((p) => (
                  <option key={p} value={p}>{localizeStatus(p, locale)}</option>
                ))}
              </select>
            </div>
            <Input label={t.crm.estimatedValue} type="number" min="0" value={estimatedValue} onChange={(e) => setEstimatedValue(e.target.value)} />
          </div>
          <Input label={t.common.notes} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={createLead.isPending}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(convertTarget)} onClose={() => setConvertTarget(null)} title={t.crm.convertLead}>
        <form onSubmit={(e) => { e.preventDefault(); convertLead.mutate(); }} className="space-y-3">
          <div className="text-xs text-slate-600 dark:text-slate-300 font-medium">{convertTarget?.name}</div>
          <label className="flex items-center gap-2 text-xs">
            <input type="checkbox" checked={createOpp} onChange={(e) => setCreateOpp(e.target.checked)} />
            <span>{t.crm.createDealOnConvert}</span>
          </label>
          {createOpp && (
            <>
              <Input label={t.crm.dealTitle} value={dealTitle} onChange={(e) => setDealTitle(e.target.value)} required />
              <Input label={t.crm.expectedValue} type="number" min="0" value={dealValue} onChange={(e) => setDealValue(e.target.value)} />
            </>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setConvertTarget(null)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={convertLead.isPending}>{t.crm.convertLead}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(lostTarget)} onClose={() => setLostTarget(null)} title={t.crm.lostReason}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (lostTarget) updateLeadStatus.mutate({ id: lostTarget.id, status: 'LOST', lostReason });
          }}
          className="space-y-3"
        >
          <Input label={t.crm.lostReason} value={lostReason} onChange={(e) => setLostReason(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLostTarget(null)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

interface PipelineStageItem {
  id: string;
  code: string;
  name: string;
  nameUz?: string | null;
  nameRu?: string | null;
  sortOrder: number;
  probability: number;
  isWon: boolean;
  isLost: boolean;
}

interface PipelineItem {
  id: string;
  name: string;
  nameUz?: string | null;
  nameRu?: string | null;
  stages: PipelineStageItem[];
}

interface OpportunityItem {
  id: string;
  title: string;
  pipelineId?: string | null;
  stageId?: string | null;
  stage: string;
  expectedValue: string;
  probability: number;
  closeDate?: string | null;
  lostReason?: string | null;
  customer?: { id: string; name: string; phone?: string | null } | null;
  createdAt: string;
}

export function CrmPipelinePage() {
  const { t, tError, locale, profile, hasPermission } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const canWrite = hasPermission(PERMISSIONS.CRM_WRITE);
  const canManagePipeline = hasPermission(PERMISSIONS.CRM_PIPELINE_MANAGE);

  const [viewMode, setViewMode] = useState<'kanban' | 'table'>('kanban');
  const [selectedPipelineId, setSelectedPipelineId] = useState('');
  const [createDealOpen, setCreateDealOpen] = useState(false);
  const [dealTitle, setDealTitle] = useState('');
  const [dealValue, setDealValue] = useState('0');
  const [dealCustomerId, setDealCustomerId] = useState('');
  const [dealStage, setDealStage] = useState('QUALIFICATION');
  const [lostOppTarget, setLostOppTarget] = useState<OpportunityItem | null>(null);
  const [lostReason, setLostReason] = useState('');
  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);

  const { data: pipelines = [] } = useQuery({
    queryKey: ['crm-pipelines'],
    queryFn: () => apiRequest<PipelineItem[]>('/crm/pipelines'),
  });
  const activePipeline = pipelines.find((p) => p.id === selectedPipelineId) ?? pipelines[0];

  const { data: summary } = useQuery({
    queryKey: ['crm-pipeline-summary', activePipeline?.id ?? ''],
    queryFn: () =>
      apiRequest<{
        openCount: number;
        staleCount: number;
        totalOpenExpectedValue: string;
        weightedForecast: string;
        wonValue: string;
      }>(`/crm/pipeline/summary?pipelineId=${activePipeline?.id ?? ''}`),
    enabled: Boolean(activePipeline?.id),
  });

  const { data: opps = [], isLoading } = useQuery({
    queryKey: ['crm-opportunities', activePipeline?.id ?? ''],
    queryFn: () =>
      apiRequest<OpportunityItem[]>(
        `/crm/opportunities${activePipeline ? `?pipelineId=${activePipeline.id}` : ''}`
      ),
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/customers'),
  });

  const createOpp = useMutation({
    mutationFn: () =>
      apiRequest('/crm/opportunities', {
        method: 'POST',
        body: JSON.stringify({
          title: dealTitle.trim(),
          pipelineId: activePipeline?.id,
          customerId: dealCustomerId || null,
          stage: dealStage,
          expectedValue: Number(dealValue || 0),
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-opportunities'] });
      qc.invalidateQueries({ queryKey: ['crm-pipeline-summary'] });
      qc.invalidateQueries({ queryKey: ['crm-reports'] });
      setCreateDealOpen(false);
      setDealTitle('');
      setDealValue('0');
      setErrMsg(null);
    },
    onError: (err) => setErrMsg(apiErrorMessage(err)),
  });

  const moveStage = useMutation({
    mutationFn: (vars: { id: string; stage: string; lostReason?: string }) =>
      apiRequest(`/crm/opportunities/${vars.id}/stage`, {
        method: 'PATCH',
        body: JSON.stringify({ stage: vars.stage, lostReason: vars.lostReason }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-opportunities'] });
      qc.invalidateQueries({ queryKey: ['crm-pipeline-summary'] });
      qc.invalidateQueries({ queryKey: ['crm-reports'] });
      setLostOppTarget(null);
      setLostReason('');
      setErrMsg(null);
    },
    onError: (err) => setErrMsg(apiErrorMessage(err)),
  });

  const stageLabel = (st: PipelineStageItem) =>
    locale === 'ru' ? st.nameRu || localizeStatus(st.code, locale) : st.nameUz || localizeStatus(st.code, locale);

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.crm.pipelineTab}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.crm.pipelineTab]}
        actions={
          <div className="flex flex-wrap gap-2">
            {pipelines.length > 1 && (
              <select
                value={activePipeline?.id ?? ''}
                onChange={(e) => setSelectedPipelineId(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs"
              >
                {pipelines.map((p) => (
                  <option key={p.id} value={p.id}>
                    {locale === 'ru' ? p.nameRu || p.name : p.nameUz || p.name}
                  </option>
                ))}
              </select>
            )}
            <Button size="sm" variant={viewMode === 'kanban' ? 'primary' : 'secondary'} onClick={() => setViewMode('kanban')}>
              <Kanban className="w-3.5 h-3.5" /> {t.crm.kanbanView}
            </Button>
            <Button size="sm" variant={viewMode === 'table' ? 'primary' : 'secondary'} onClick={() => setViewMode('table')}>
              <TableIcon className="w-3.5 h-3.5" /> {t.crm.tableView}
            </Button>
            {canWrite && (
              <Button size="sm" onClick={() => setCreateDealOpen(true)}>
                <Plus className="w-4 h-4" /> {t.crm.newDeal}
              </Button>
            )}
          </div>
        }
      />
      <CrmNavBar />

      {errMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {resolveMessage(errMsg, t, tError)}
        </div>
      )}

      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <Card className="p-3.5">
            <div className="text-xs text-slate-500">{t.crm.openPipeline}</div>
            <div className="text-lg font-bold tabular-nums">{formatCurrency(summary.totalOpenExpectedValue, currency, numLocale)}</div>
          </Card>
          <Card className="p-3.5">
            <div className="text-xs text-slate-500">{t.crm.weightedForecast}</div>
            <div className="text-lg font-bold tabular-nums text-indigo-600">{formatCurrency(summary.weightedForecast, currency, numLocale)}</div>
          </Card>
          <Card className="p-3.5">
            <div className="text-xs text-slate-500">{t.crm.wonDeals}</div>
            <div className="text-lg font-bold tabular-nums text-emerald-600">{formatCurrency(summary.wonValue, currency, numLocale)}</div>
          </Card>
          <Card className="p-3.5">
            <div className="text-xs text-slate-500">{t.crm.staleDeals}</div>
            <div className="text-lg font-bold tabular-nums text-amber-600">{summary.staleCount} / {summary.openCount}</div>
          </Card>
        </div>
      )}

      {isLoading || !activePipeline ? (
        <Card className="p-8 text-center text-xs text-slate-500">{t.common.loading}</Card>
      ) : viewMode === 'kanban' ? (
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-3">
          {activePipeline.stages.map((st) => {
            const stageOpps = opps.filter((o) => o.stage === st.code);
            return (
              <div key={st.id} className="rounded-xl bg-slate-100/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5 min-h-[260px]">
                <div className="flex items-center justify-between gap-1 pb-1.5 border-b border-slate-200 dark:border-slate-800">
                  <span className="text-xs font-semibold">{stageLabel(st)}</span>
                  <Badge color={st.isWon ? 'emerald' : st.isLost ? 'rose' : 'indigo'}>{stageOpps.length}</Badge>
                </div>
                <div className="space-y-2">
                  {stageOpps.map((op) => (
                    <Card key={op.id} className="p-3 space-y-2">
                      <div className="text-xs font-semibold leading-snug">{op.title}</div>
                      {op.customer && (
                        <button
                          type="button"
                          onClick={() => navigate(`/customers/${op.customer!.id}`)}
                          className="text-[11px] text-indigo-600 hover:underline block"
                        >
                          {op.customer.name}
                        </button>
                      )}
                      <div className="flex items-center justify-between text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-900 dark:text-white tabular-nums">
                          {formatCurrency(op.expectedValue, currency, numLocale)}
                        </span>
                        <span>{op.probability}%</span>
                      </div>
                      {canManagePipeline && (
                        <select
                          aria-label={op.title}
                          value={op.stage}
                          onChange={(e) => {
                            const next = e.target.value;
                            if (next === 'LOST') {
                              setLostOppTarget(op);
                              setLostReason('');
                            } else {
                              moveStage.mutate({ id: op.id, stage: next });
                            }
                          }}
                          className="w-full rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-[11px]"
                        >
                          {activePipeline.stages.map((opt) => (
                            <option key={opt.id} value={opt.code}>{stageLabel(opt)}</option>
                          ))}
                        </select>
                      )}
                    </Card>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.crm.dealTitle}</th>
                <th className="py-2 px-3">{t.crm.customersTab}</th>
                <th className="py-2 px-3">{t.crm.pipelineStage}</th>
                <th className="py-2 px-3 text-right">{t.crm.probability}</th>
                <th className="py-2 px-3 text-right">{t.crm.expectedValue}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {opps.map((op) => (
                <tr key={op.id}>
                  <td className="py-2 px-3 font-medium">{op.title}</td>
                  <td className="py-2 px-3">
                    {op.customer ? (
                      <button onClick={() => navigate(`/customers/${op.customer!.id}`)} className="text-indigo-600 hover:underline">
                        {op.customer.name}
                      </button>
                    ) : '—'}
                  </td>
                  <td className="py-2 px-3"><Badge color={op.stage === 'WON' ? 'emerald' : op.stage === 'LOST' ? 'rose' : 'indigo'}>{localizeStatus(op.stage, locale)}</Badge></td>
                  <td className="py-2 px-3 text-right tabular-nums">{op.probability}%</td>
                  <td className="py-2 px-3 text-right tabular-nums font-medium">{formatCurrency(op.expectedValue, currency, numLocale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal open={createDealOpen} onClose={() => setCreateDealOpen(false)} title={t.crm.newDeal}>
        <form onSubmit={(e) => { e.preventDefault(); createOpp.mutate(); }} className="space-y-3">
          <Input label={t.crm.dealTitle} value={dealTitle} onChange={(e) => setDealTitle(e.target.value)} required />
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.crm.customersTab}</label>
            <select
              value={dealCustomerId}
              onChange={(e) => setDealCustomerId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="">{t.pos.walkInCustomer}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs font-medium">{t.crm.pipelineStage}</label>
              <select
                value={dealStage}
                onChange={(e) => setDealStage(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                {(activePipeline?.stages ?? []).map((s) => (
                  <option key={s.id} value={s.code}>{stageLabel(s)}</option>
                ))}
              </select>
            </div>
            <Input label={t.crm.expectedValue} type="number" min="0" value={dealValue} onChange={(e) => setDealValue(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateDealOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={createOpp.isPending}>{t.common.create}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(lostOppTarget)} onClose={() => setLostOppTarget(null)} title={t.crm.lostReason}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (lostOppTarget) moveStage.mutate({ id: lostOppTarget.id, stage: 'LOST', lostReason });
          }}
          className="space-y-3"
        >
          <Input label={t.crm.lostReason} value={lostReason} onChange={(e) => setLostReason(e.target.value)} required />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setLostOppTarget(null)}>{t.common.cancel}</Button>
            <Button type="submit">{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function CrmRfmPage() {
  const { t, locale, profile, hasPermission } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const canWrite = hasPermission(PERMISSIONS.CRM_WRITE);

  const { data, isLoading } = useQuery({
    queryKey: ['crm-rfm-summary'],
    queryFn: () =>
      apiRequest<{
        segments: Array<{ segment: string; count: number; totalSpent: string }>;
        customers: Array<{
          id: string;
          name: string;
          phone?: string | null;
          rfmSegment?: string | null;
          rfmScore?: string | null;
          rfmRecencyDays?: number | null;
          totalSpent: string;
          ordersCount: number;
          loyaltyPoints: string;
        }>;
        snapshots: Array<{
          id: string;
          segment: string;
          rfmCode: string;
          recencyDays: number;
          frequency: number;
          monetary: string;
          rulesVersion: string;
          calculatedAt: string;
          customer: { name: string };
        }>;
      }>('/customers/rfm-summary'),
  });

  const recalc = useMutation({
    mutationFn: () => apiRequest('/customers/recalculate-rfm', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-rfm-summary'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.crm.rfmTab}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.crm.rfmTab]}
        actions={
          canWrite ? (
            <Button size="sm" onClick={() => recalc.mutate()} disabled={recalc.isPending}>
              <RefreshCw className={`w-4 h-4 ${recalc.isPending ? 'animate-spin' : ''}`} /> {t.crm.recalculateRfm}
            </Button>
          ) : undefined
        }
      />
      <CrmNavBar />

      <div className="text-xs text-slate-500 flex items-center gap-2">
        <Sparkles className="w-4 h-4 text-indigo-500" />
        <span>{t.crm.rfmRulesDesc}</span>
      </div>

      {isLoading || !data ? (
        <Card className="p-8 text-center text-xs text-slate-500">{t.common.loading}</Card>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {data.segments.map((s) => (
              <Card key={s.segment} className="p-3 space-y-1">
                <Badge color={s.segment === 'CHAMPIONS' || s.segment === 'LOYAL_CUSTOMERS' ? 'emerald' : s.segment === 'AT_RISK' || s.segment === 'LOST' ? 'rose' : 'indigo'}>
                  {localizeStatus(s.segment, locale)}
                </Badge>
                <div className="text-lg font-bold tabular-nums">{s.count}</div>
                <div className="text-[11px] text-slate-500 tabular-nums">{formatCurrency(s.totalSpent, currency, numLocale)}</div>
              </Card>
            ))}
          </div>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2 px-3">{t.common.name}</th>
                  <th className="py-2 px-3">{t.crm.segment}</th>
                  <th className="py-2 px-3">RFM</th>
                  <th className="py-2 px-3 text-right">{t.crm.recencyDays}</th>
                  <th className="py-2 px-3 text-right">{t.crm.frequencyCount}</th>
                  <th className="py-2 px-3 text-right">{t.crm.monetaryValue}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {data.customers.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 font-medium">
                      <button onClick={() => navigate(`/customers/${c.id}`)} className="text-indigo-600 hover:underline">
                        {c.name}
                      </button>
                    </td>
                    <td className="py-2 px-3">
                      <Badge color={c.rfmSegment === 'CHAMPIONS' ? 'emerald' : c.rfmSegment === 'AT_RISK' || c.rfmSegment === 'LOST' ? 'rose' : 'indigo'}>
                        {localizeStatus(c.rfmSegment || 'UNASSIGNED', locale)}
                      </Badge>
                    </td>
                    <td className="py-2 px-3 tabular-nums font-mono">{c.rfmScore || '—'}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{c.rfmRecencyDays ?? '—'}</td>
                    <td className="py-2 px-3 text-right tabular-nums">{c.ordersCount}</td>
                    <td className="py-2 px-3 text-right tabular-nums font-medium">{formatCurrency(c.totalSpent, currency, numLocale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {data.snapshots.length > 0 && (
            <Card className="p-4 space-y-2 overflow-x-auto">
              <h3 className="text-sm font-semibold">{t.crm.rfmHistory}</h3>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">{t.common.name}</th>
                    <th className="py-2 px-3">{t.crm.segment}</th>
                    <th className="py-2 px-3">RFM</th>
                    <th className="py-2 px-3 text-right">{t.crm.monetaryValue}</th>
                    <th className="py-2 px-3">{t.common.date}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {data.snapshots.slice(0, 20).map((s) => (
                    <tr key={s.id}>
                      <td className="py-1.5 px-3 font-medium">{s.customer.name}</td>
                      <td className="py-1.5 px-3"><Badge>{localizeStatus(s.segment, locale)}</Badge></td>
                      <td className="py-1.5 px-3 font-mono">{s.rfmCode} ({s.rulesVersion})</td>
                      <td className="py-1.5 px-3 text-right tabular-nums">{formatCurrency(s.monetary, currency, numLocale)}</td>
                      <td className="py-1.5 px-3 text-slate-500">{new Date(s.calculatedAt).toLocaleString(numLocale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

export function CrmLoyaltyPage() {
  const { t, tError, locale, hasPermission } = useAuth();
  const qc = useQueryClient();
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const canManageLoyalty = hasPermission(PERMISSIONS.CRM_LOYALTY_MANAGE);

  const [errMsg, setErrMsg] = useState<ReactiveMessage | null>(null);
  const [okMsg, setOkMsg] = useState(false);

  const [programName, setProgramName] = useState('Ombor Bonus');
  const [isEnabled, setIsEnabled] = useState(false);
  const [earnPercent, setEarnPercent] = useState('5');
  const [redeemRate, setRedeemRate] = useState('1');
  const [maxRedeemPercent, setMaxRedeemPercent] = useState('50');
  const [minPurchaseAmount, setMinPurchaseAmount] = useState('0');
  const [pointsExpiryDays, setPointsExpiryDays] = useState('');

  const [adjOpen, setAdjOpen] = useState(false);
  const [adjCustomerId, setAdjCustomerId] = useState('');
  const [adjDelta, setAdjDelta] = useState('');
  const [adjNotes, setAdjNotes] = useState('');

  const { data: settings } = useQuery({
    queryKey: ['crm-loyalty-settings'],
    queryFn: async () => {
      const s = await apiRequest<{
        name: string;
        isEnabled: boolean;
        earnPercent: string;
        redeemRate: string;
        maxRedeemPercent: string;
        minPurchaseAmount: string;
        pointsExpiryDays?: number | null;
      }>('/crm/loyalty/settings');
      setProgramName(s.name);
      setIsEnabled(s.isEnabled);
      setEarnPercent(String(Number(s.earnPercent)));
      setRedeemRate(String(Number(s.redeemRate)));
      setMaxRedeemPercent(String(Number(s.maxRedeemPercent)));
      setMinPurchaseAmount(String(Number(s.minPurchaseAmount)));
      setPointsExpiryDays(s.pointsExpiryDays ? String(s.pointsExpiryDays) : '');
      return s;
    },
  });

  const { data: txs = [] } = useQuery({
    queryKey: ['crm-loyalty-transactions'],
    queryFn: () =>
      apiRequest<
        Array<{
          id: string;
          type: string;
          points: string;
          balanceAfter: string;
          referenceType: string;
          sourceDocumentNumber?: string | null;
          notes?: string | null;
          createdAt: string;
          customer: { id: string; name: string };
        }>
      >('/crm/loyalty/transactions'),
  });

  const { data: customers = [] } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; loyaltyPoints: string }>>('/customers'),
  });

  const saveSettings = useMutation({
    mutationFn: () =>
      apiRequest('/crm/loyalty/settings', {
        method: 'PUT',
        body: JSON.stringify({
          name: programName.trim(),
          isEnabled,
          earnPercent: Number(earnPercent),
          redeemRate: Number(redeemRate),
          maxRedeemPercent: Number(maxRedeemPercent),
          minPurchaseAmount: Number(minPurchaseAmount),
          pointsExpiryDays: pointsExpiryDays ? Number(pointsExpiryDays) : null,
        }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-loyalty-settings'] });
      setErrMsg(null);
      setOkMsg(true);
    },
    onError: (err) => {
      setOkMsg(false);
      setErrMsg(apiErrorMessage(err));
    },
  });

  const adjustMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/crm/customers/${adjCustomerId || customers[0]?.id}/loyalty/adjust`, {
        method: 'POST',
        body: JSON.stringify({ pointsDelta: Number(adjDelta), notes: adjNotes.trim() }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-loyalty-transactions'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
      setAdjOpen(false);
      setAdjDelta('');
      setAdjNotes('');
      setErrMsg(null);
    },
    onError: (err) => setErrMsg(apiErrorMessage(err)),
  });

  const expireMutation = useMutation({
    mutationFn: () => apiRequest('/crm/loyalty/expire', { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['crm-loyalty-transactions'] });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={t.crm.loyaltyTab}
        breadcrumbs={[t.common.appName, t.crm.hubTitle, t.crm.loyaltyTab]}
        actions={
          canManageLoyalty ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => expireMutation.mutate()} disabled={expireMutation.isPending}>
                {t.crm.expireDuePoints}
              </Button>
              <Button size="sm" onClick={() => setAdjOpen(true)}>
                <Award className="w-4 h-4" /> {t.crm.adjustPoints}
              </Button>
            </div>
          ) : undefined
        }
      />
      <CrmNavBar />

      {errMsg && (
        <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
          {resolveMessage(errMsg, t, tError)}
        </div>
      )}
      {okMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300">
          {t.quickActions.successAction}
        </div>
      )}

      {settings && (
        <Card className="p-4">
          <form onSubmit={(e) => { e.preventDefault(); saveSettings.mutate(); }} className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">{t.crm.loyaltySettings}</h2>
              <label className="inline-flex items-center gap-2 text-xs font-medium cursor-pointer">
                <input
                  type="checkbox"
                  checked={isEnabled}
                  disabled={!canManageLoyalty}
                  onChange={(e) => setIsEnabled(e.target.checked)}
                />
                <span>{t.crm.loyaltyEnabled}</span>
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
              <Input label={t.common.name} value={programName} onChange={(e) => setProgramName(e.target.value)} disabled={!canManageLoyalty} />
              <Input label={t.crm.earnPercent} type="number" min="0" max="100" step="0.01" value={earnPercent} onChange={(e) => setEarnPercent(e.target.value)} disabled={!canManageLoyalty} />
              <Input label={t.crm.redeemRate} type="number" min="0.01" step="0.01" value={redeemRate} onChange={(e) => setRedeemRate(e.target.value)} disabled={!canManageLoyalty} />
              <Input label={t.crm.maxRedeemPercent} type="number" min="0" max="100" step="0.01" value={maxRedeemPercent} onChange={(e) => setMaxRedeemPercent(e.target.value)} disabled={!canManageLoyalty} />
              <Input label={t.crm.minPurchaseAmount} type="number" min="0" value={minPurchaseAmount} onChange={(e) => setMinPurchaseAmount(e.target.value)} disabled={!canManageLoyalty} />
              <Input label={t.crm.pointsExpiryDays} type="number" min="1" value={pointsExpiryDays} onChange={(e) => setPointsExpiryDays(e.target.value)} disabled={!canManageLoyalty} />
            </div>
            {canManageLoyalty && (
              <div className="flex justify-end">
                <Button type="submit" disabled={saveSettings.isPending}>{t.common.save}</Button>
              </div>
            )}
          </form>
        </Card>
      )}

      <Card className="p-4 space-y-3 overflow-x-auto">
        <h2 className="text-sm font-semibold">{t.crm.loyaltyLedger}</h2>
        {txs.length === 0 ? (
          <EmptyState title={t.common.noData} description={t.crm.loyaltyLedger} />
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <th className="py-2 px-3">{t.crm.customersTab}</th>
                <th className="py-2 px-3">{t.finance.type}</th>
                <th className="py-2 px-3">{t.documents.docNumber}</th>
                <th className="py-2 px-3 text-right">{t.crm.pointsDelta}</th>
                <th className="py-2 px-3 text-right">{t.crm.bonusBalance}</th>
                <th className="py-2 px-3">{t.common.notes}</th>
                <th className="py-2 px-3">{t.common.date}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {txs.map((tx) => {
                const pts = Number(tx.points);
                return (
                  <tr key={tx.id}>
                    <td className="py-2 px-3 font-medium">{tx.customer.name}</td>
                    <td className="py-2 px-3">
                      <Badge color={pts >= 0 ? 'emerald' : 'rose'}>{localizeStatus(tx.type, locale)}</Badge>
                    </td>
                    <td className="py-2 px-3">{tx.sourceDocumentNumber || localizeStatus(tx.referenceType, locale)}</td>
                    <td className={`py-2 px-3 text-right tabular-nums font-semibold ${pts >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {pts > 0 ? '+' : ''}{pts.toLocaleString(numLocale)}
                    </td>
                    <td className="py-2 px-3 text-right tabular-nums">{Number(tx.balanceAfter).toLocaleString(numLocale)}</td>
                    <td className="py-2 px-3 text-slate-500">{tx.notes || '—'}</td>
                    <td className="py-2 px-3 text-slate-500">{new Date(tx.createdAt).toLocaleString(numLocale)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Card>

      <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title={t.crm.adjustPoints}>
        <form onSubmit={(e) => { e.preventDefault(); adjustMutation.mutate(); }} className="space-y-3">
          <div className="space-y-1">
            <label className="text-xs font-medium">{t.crm.customersTab}</label>
            <select
              value={adjCustomerId || customers[0]?.id || ''}
              onChange={(e) => setAdjCustomerId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({Number(c.loyaltyPoints).toLocaleString(numLocale)})</option>
              ))}
            </select>
          </div>
          <Input label={t.crm.pointsDelta} type="number" step="0.01" value={adjDelta} onChange={(e) => setAdjDelta(e.target.value)} required />
          <Input label={t.crm.adjustmentReason} value={adjNotes} onChange={(e) => setAdjNotes(e.target.value)} required />
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setAdjOpen(false)}>{t.common.cancel}</Button>
            <Button type="submit" disabled={adjustMutation.isPending}>{t.common.save}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
