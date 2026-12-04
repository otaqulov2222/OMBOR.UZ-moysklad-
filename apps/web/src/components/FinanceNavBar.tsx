import { NavLink } from 'react-router-dom';
import {
  ArrowLeftRight,
  Banknote,
  BarChart3,
  BookOpen,
  CalendarClock,
  Coins,
  FileSpreadsheet,
  Landmark,
  LayoutDashboard,
  Scale,
  Settings,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function FinanceNavBar() {
  const { t } = useAuth();
  const tabs = [
    { to: '/finance', label: t.finance.dashboardTab, icon: LayoutDashboard, end: true },
    { to: '/finance/cash', label: t.finance.cashTab, icon: Banknote, end: false },
    { to: '/finance/bank', label: t.finance.bankTab, icon: Landmark, end: false },
    { to: '/finance/transactions', label: t.finance.transactionsTab, icon: ArrowLeftRight, end: false },
    { to: '/finance/receivables', label: t.finance.arApTab, icon: Scale, end: false },
    { to: '/finance/coa', label: t.finance.coaTab, icon: BookOpen, end: false },
    { to: '/finance/journals', label: t.finance.journalsTab, icon: FileSpreadsheet, end: false },
    { to: '/finance/reports', label: t.finance.reportsTab, icon: BarChart3, end: false },
    { to: '/finance/currencies', label: t.finance.currenciesTab, icon: Coins, end: false },
    { to: '/finance/periods', label: t.finance.periodsTab, icon: CalendarClock, end: false },
    { to: '/finance/settings', label: t.finance.settingsTab, icon: Settings, end: false },
  ];

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1.5 border-b border-slate-200 dark:border-slate-800">
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                isActive
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`
            }
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{tab.label}</span>
          </NavLink>
        );
      })}
    </div>
  );
}
