import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard,
  Package,
  FolderTree,
  Warehouse,
  Boxes,
  ClipboardCheck,
  ShoppingCart,
  Receipt,
  MonitorSmartphone,
  Users,
  Truck,
  Landmark,
  Factory,
  FileText,
  CheckSquare,
  UserCog,
  Plug,
  Settings,
  Search,
  Plus,
  Bell,
  Sun,
  Moon,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Building2,
  Menu,
  X,
} from 'lucide-react';
import { localizeStatus } from '@ombor/shared';
import { useAuth } from '../context/AuthContext';
import { apiRequest } from '../lib/api';
import { Badge, Button, Modal } from './ui';
import { QuickActionsModal, type QuickActionKind } from './QuickActionsModal';

export function AppLayout() {
  const { profile, darkMode, toggleDarkMode, locale, setLocale, t, logout } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [quickAction, setQuickAction] = useState<QuickActionKind | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<{
    products: Array<{ id: string; name: string; sku: string }>;
    customers: Array<{ id: string; name: string; phone?: string }>;
    orders: Array<{ id: string; orderNumber: string; status: string }>;
  } | null>(null);

  const { data: notifications = [] } = useQuery({
    queryKey: ['notifications'],
    queryFn: () =>
      apiRequest<Array<{ id: string; title: string; message?: string; isRead: boolean; createdAt: string }>>(
        '/notifications'
      ),
  });
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const markNotifRead = async (id: string) => {
    try {
      await apiRequest(`/notifications/${id}/read`, { method: 'POST' });
      qc.invalidateQueries({ queryKey: ['notifications'] });
    } catch {
      // Ignore transient error
    }
  };

  const navGroups = [
    {
      label: t.nav.core,
      items: [
        { to: '/', label: t.nav.dashboard, icon: LayoutDashboard },
        { to: '/pos', label: t.nav.pos, icon: MonitorSmartphone },
        { to: '/products', label: t.nav.products, icon: Package },
        { to: '/categories', label: t.nav.categories, icon: FolderTree },
        { to: '/warehouses', label: t.nav.warehouses, icon: Warehouse },
        { to: '/inventory', label: t.nav.inventory, icon: Boxes },
        { to: '/inventory-counts', label: t.nav.inventoryCounts, icon: ClipboardCheck },
      ],
    },
    {
      label: t.nav.commercial,
      items: [
        { to: '/sales', label: t.nav.sales, icon: Receipt },
        { to: '/purchases', label: t.nav.purchases, icon: ShoppingCart },
        { to: '/customers', label: t.nav.customers, icon: Users },
        { to: '/suppliers', label: t.nav.suppliers, icon: Truck },
      ],
    },
    {
      label: t.nav.operations,
      items: [
        { to: '/finance', label: t.nav.finance, icon: Landmark },
        { to: '/manufacturing', label: t.nav.manufacturing, icon: Factory },
        { to: '/documents', label: t.nav.documents, icon: FileText },
      ],
    },
    {
      label: t.nav.workspace,
      items: [
        { to: '/tasks', label: t.nav.tasks, icon: CheckSquare },
        { to: '/employees', label: t.nav.employees, icon: UserCog },
        { to: '/pos/settings', label: t.pos.settings, icon: Settings },
        { to: '/integrations', label: t.nav.integrations, icon: Plug },
        { to: '/settings', label: t.nav.settings, icon: Settings },
      ],
    },
  ];

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  useEffect(() => {
    if (!query.trim()) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<typeof searchResults>(`/search?q=${encodeURIComponent(query)}`);
        setSearchResults(res);
      } catch {
        // Ignore transient search errors
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [query]);

  return (
    <div className="h-screen overflow-hidden flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-950/50 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}
      <aside
        className={`${
          collapsed ? 'w-16' : 'w-60'
        } fixed inset-y-0 left-0 z-50 lg:static h-full shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col transition-all duration-150 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 shrink-0 flex items-center justify-between px-3.5 border-b border-slate-200 dark:border-slate-800">
          {!collapsed && (
            <div className="flex items-center gap-2 font-semibold text-sm tracking-tight">
              <div className="w-7 h-7 rounded-lg bg-indigo-600 text-white flex items-center justify-center text-xs font-bold">
                O
              </div>
              <span>{t.common.appName}</span>
            </div>
          )}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              className="hidden lg:inline-flex p-1.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1.5 rounded-md text-slate-400 hover:text-slate-700"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2 space-y-4">
          {navGroups.map((group) => (
            <div key={group.label}>
              {!collapsed && (
                <div className="px-2.5 mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {group.label}
                </div>
              )}
              <div className="space-y-0.5">
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setMobileMenuOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          isActive
                            ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-100'
                        }`
                      }
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </aside>

      <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
        <header className="h-14 shrink-0 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 flex-1 max-w-md">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
            >
              <Menu className="w-4 h-4" />
            </button>
            <button
              onClick={() => setSearchOpen(true)}
              className="w-full flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-400 hover:border-slate-300"
            >
              <span className="flex items-center gap-2 truncate">
                <Search className="w-3.5 h-3.5 shrink-0" />
                {t.nav.searchPlaceholder}
              </span>
              <kbd className="hidden sm:inline px-1.5 py-0.5 text-[10px] rounded bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                Ctrl+K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center rounded-lg border border-slate-200 dark:border-slate-700 p-0.5 bg-slate-50 dark:bg-slate-950 text-xs">
              <button
                type="button"
                onClick={() => setLocale('uz')}
                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                  locale === 'uz'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                O'zb
              </button>
              <button
                type="button"
                onClick={() => setLocale('ru')}
                className={`px-2 py-1 rounded-md font-medium transition-colors ${
                  locale === 'ru'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800'
                }`}
              >
                Рус
              </button>
            </div>

            <div className="hidden md:flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-xs text-slate-600 dark:text-slate-300">
              <Building2 className="w-3.5 h-3.5 text-indigo-500" />
              <span className="font-medium">{profile?.organization.name}</span>
              <span className="text-slate-400">({profile?.organization.defaultCurrency})</span>
            </div>

            <button
              type="button"
              onClick={() => setQuickAction('menu')}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-700"
            >
              <Plus className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t.quickActions.launcher}</span>
            </button>

            <button
              type="button"
              onClick={toggleDarkMode}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="relative p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title={t.settings.notificationsTab}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />
              )}
            </button>

            <div className="h-5 w-px bg-slate-200 dark:bg-slate-800 mx-1" />

            <div className="flex items-center gap-2">
              <div className="hidden sm:block text-right">
                <div className="text-xs font-medium leading-tight">{profile?.user.fullName}</div>
                <div className="text-[10px] text-slate-400">{localizeStatus(profile?.role.name, locale)}</div>
              </div>
              <button
                type="button"
                onClick={logout}
                className="p-2 rounded-lg text-slate-500 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                title={t.auth.signOut}
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1 p-5 overflow-y-auto">
          <Outlet />
        </main>
      </div>

      <QuickActionsModal
        action={quickAction}
        onSelectAction={(kind) => setQuickAction(kind)}
        onClose={() => setQuickAction(null)}
      />

      <Modal open={notifOpen} onClose={() => setNotifOpen(false)} title={t.settings.notificationsTab}>
        {notifications.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">{t.settings.noNotifications}</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {notifications.map((n) => (
              <div key={n.id} className="py-2.5 flex items-start justify-between gap-2">
                <div>
                  <div className="font-medium flex items-center gap-1.5">
                    {n.title}
                    {!n.isRead && <Badge color="indigo">!</Badge>}
                  </div>
                  {n.message && <div className="text-slate-500 mt-0.5">{n.message}</div>}
                </div>
                {!n.isRead && (
                  <Button size="sm" variant="secondary" onClick={() => markNotifRead(n.id)}>
                    {t.settings.markRead}
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </Modal>

      <Modal open={searchOpen} onClose={() => setSearchOpen(false)} title={t.nav.commandCenter}>
        <div className="space-y-3">
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.nav.searchPlaceholder}
            className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
          />
          {searchResults && (
            <div className="space-y-3 text-xs">
              {searchResults.products.length > 0 && (
                <div>
                  <div className="font-semibold text-slate-400 uppercase mb-1">{t.nav.products}</div>
                  {searchResults.products.map((p) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        setSearchOpen(false);
                        navigate(`/products/${p.id}`);
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex justify-between"
                    >
                      <span>{p.name}</span>
                      <span className="text-slate-400">{p.sku}</span>
                    </button>
                  ))}
                </div>
              )}
              {searchResults.customers.length > 0 && (
                <div>
                  <div className="font-semibold text-slate-400 uppercase mb-1">{t.nav.customers}</div>
                  {searchResults.customers.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => {
                        setSearchOpen(false);
                        navigate('/customers');
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex justify-between"
                    >
                      <span>{c.name}</span>
                      <span className="text-slate-400">{c.phone}</span>
                    </button>
                  ))}
                </div>
              )}
              {searchResults.orders.length > 0 && (
                <div>
                  <div className="font-semibold text-slate-400 uppercase mb-1">{t.dashboard.orders}</div>
                  {searchResults.orders.map((o) => (
                    <button
                      key={o.id}
                      onClick={() => {
                        setSearchOpen(false);
                        navigate('/sales');
                      }}
                      className="w-full text-left px-2.5 py-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 flex justify-between"
                    >
                      <span>{o.orderNumber}</span>
                      <span className="text-slate-400">{o.status}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}
