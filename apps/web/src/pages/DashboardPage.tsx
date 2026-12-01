import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { formatCurrency, localizeStatus } from '@ombor/shared';
import { apiRequest } from '../lib/api';
import { apiErrorMessage, resolveMessage } from '../lib/localizedMessage';
import { useAuth } from '../context/AuthContext';
import { Badge, Button, Card, PageHeader } from '../components/ui';
import {
  QuickActionsModal,
  useQuickActionItems,
  type QuickActionKind,
} from '../components/QuickActionsModal';

interface DashboardData {
  kpis: {
    totalRevenue: string;
    cogs: string;
    grossProfit: string;
    netProfit: string;
    totalExpenses: string;
    cashBalance: string;
    bankBalance: string;
    accountsReceivable: string;
    stockValuation: string;
    pendingOrders: number;
    completedOrders: number;
    posSalesCount: number;
    lowStockCount: number;
    outOfStockCount: number;
  };
  lowStockProducts: Array<{ id: string; name: string; sku: string; onHand: string; minStock: string }>;
  recentOrders: Array<{
    id: string;
    orderNumber: string;
    status: string;
    totalAmount: string;
    customer?: { name: string } | null;
  }>;
}

export function DashboardPage() {
  const { profile, t, tError, locale } = useAuth();
  const navigate = useNavigate();
  const currency = profile?.organization.defaultCurrency ?? 'UZS';
  const numLocale = locale === 'ru' ? 'ru-RU' : 'uz-UZ';
  const quickItems = useQuickActionItems();
  const [quickAction, setQuickAction] = useState<QuickActionKind | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => apiRequest<DashboardData>('/analytics/dashboard'),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader title={t.dashboard.title} breadcrumbs={[t.common.appName, t.nav.dashboard]} />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Card key={i} className="p-4 h-24 animate-pulse bg-slate-100 dark:bg-slate-800/40">
              <div />
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div>
        <PageHeader title={t.dashboard.title} breadcrumbs={[t.common.appName, t.nav.dashboard]} />
        <Card className="p-6 text-sm text-rose-600">
          {resolveMessage(apiErrorMessage(error), t, tError)}
        </Card>
      </div>
    );
  }

  const k = data.kpis;
  const kpiCards = [
    { label: t.dashboard.totalRevenue, value: formatCurrency(k.totalRevenue, currency, numLocale), sub: `${t.nav.pos}: ${k.posSalesCount}` },
    { label: t.dashboard.grossProfit, value: formatCurrency(k.grossProfit, currency, numLocale), sub: `${t.uxExtra.cogsShort}: ${formatCurrency(k.cogs, currency, numLocale)}` },
    { label: t.dashboard.netProfit, value: formatCurrency(k.netProfit, currency, numLocale), sub: `${formatCurrency(k.totalExpenses, currency, numLocale)}` },
    { label: t.dashboard.stockValuation, value: formatCurrency(k.stockValuation, currency, numLocale), sub: `${k.lowStockCount} / ${k.outOfStockCount}` },
    { label: t.dashboard.cashBalance, value: formatCurrency(k.cashBalance, currency, numLocale), sub: t.nav.finance },
    { label: t.dashboard.bankBalance, value: formatCurrency(k.bankBalance, currency, numLocale), sub: t.nav.finance },
    { label: t.dashboard.accountsReceivable, value: formatCurrency(k.accountsReceivable, currency, numLocale), sub: t.nav.sales },
    { label: t.dashboard.orders, value: `${k.pendingOrders} / ${k.completedOrders}`, sub: t.nav.sales },
  ];

  return (
    <div className="space-y-6">
      <PageHeader title={t.dashboard.title} breadcrumbs={[t.common.appName, t.nav.dashboard]} />

      {/* Quick Actions Grid */}
      <Card className="p-4">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">{t.quickActions.title}</h2>
            <p className="text-xs text-slate-400">{t.quickActions.subtitle}</p>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-2">
          {quickItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  if (item.key === 'quickPos') {
                    navigate('/pos');
                  } else {
                    setQuickAction(item.key);
                  }
                }}
                className="flex items-center gap-2 p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-500 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left transition-colors"
              >
                <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${item.color}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200 leading-tight line-clamp-2">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </Card>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((c) => (
          <Card key={c.label} className="p-4">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">{c.label}</div>
            <div className="text-xl font-semibold text-slate-900 dark:text-white mt-1 tabular-nums">{c.value}</div>
            <div className="text-[11px] text-slate-400 mt-1">{c.sub}</div>
          </Card>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-5">
          <h2 className="text-sm font-semibold mb-3">{t.dashboard.lowStockAlerts}</h2>
          {data.lowStockProducts.length === 0 ? (
            <p className="text-xs text-slate-500">{t.dashboard.allStockHealthy}</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.lowStockProducts.map((p, idx) => (
                <div key={`${p.id}-${idx}`} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium truncate">{p.name}</div>
                    <div className="text-slate-400">{p.sku}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge color="amber">
                      {p.onHand} / {t.uxExtra.minShort} {p.minStock}
                    </Badge>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => navigate(`/inventory?action=receipt&productId=${p.id}`)}
                    >
                      {t.uxExtra.quickRestock}
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold mb-3">{t.dashboard.recentOrders}</h2>
          {data.recentOrders.length === 0 ? (
            <p className="text-xs text-slate-500">{t.dashboard.noOrdersYet}</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {data.recentOrders.map((o) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => navigate(`/sales/orders/${o.id}`)}
                  className="w-full py-2 flex items-center justify-between hover:bg-slate-50 dark:hover:bg-slate-800/40 rounded px-1 text-left"
                >
                  <div>
                    <div className="font-medium">{o.orderNumber}</div>
                    <div className="text-slate-400">{o.customer?.name ?? t.pos.walkInCustomer}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-medium tabular-nums">{formatCurrency(o.totalAmount, currency, numLocale)}</span>
                    <Badge color="indigo">{localizeStatus(o.status, locale)}</Badge>
                  </div>
                </button>
              ))}
            </div>
          )}
        </Card>
      </div>

      <QuickActionsModal
        action={quickAction}
        onSelectAction={(kind) => setQuickAction(kind)}
        onClose={() => setQuickAction(null)}
      />
    </div>
  );
}
