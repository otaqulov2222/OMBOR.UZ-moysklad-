import { NavLink } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  CheckCircle2,
  ClipboardList,
  Cog,
  GitCompareArrows,
  Kanban,
  LayoutDashboard,
  Layers,
  Settings,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function ManufacturingNavBar() {
  const { t } = useAuth();
  const tabs = [
    { to: '/manufacturing', label: t.manufacturing.dashboardTab, icon: LayoutDashboard, end: true },
    { to: '/manufacturing/boms', label: t.manufacturing.bomsTab, icon: Layers, end: false },
    { to: '/manufacturing/orders', label: t.manufacturing.ordersTab, icon: ClipboardList, end: false },
    { to: '/manufacturing/planning', label: t.manufacturing.planningTab, icon: Kanban, end: false },
    { to: '/manufacturing/mrp', label: t.manufacturing.mrpTab, icon: Boxes, end: false },
    { to: '/manufacturing/work-centers', label: t.manufacturing.workCentersTab, icon: Cog, end: false },
    { to: '/manufacturing/quality', label: t.manufacturing.qualityTab, icon: CheckCircle2, end: false },
    { to: '/manufacturing/traceability', label: t.manufacturing.traceabilityTab, icon: GitCompareArrows, end: false },
    { to: '/manufacturing/reports', label: t.manufacturing.reportsTab, icon: BarChart3, end: false },
    { to: '/manufacturing/settings', label: t.manufacturing.settingsTab, icon: Settings, end: false },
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
