import { NavLink } from 'react-router-dom';
import { Award, BarChart3, CheckSquare, Kanban, Sparkles, UserPlus, Users } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function CrmNavBar() {
  const { t } = useAuth();
  const tabs = [
    { to: '/customers', label: t.crm.customersTab, icon: Users, end: false },
    { to: '/crm', label: t.crm.dashboardTab, icon: BarChart3, end: true },
    { to: '/crm/leads', label: t.crm.leadsTab, icon: UserPlus, end: false },
    { to: '/crm/pipeline', label: t.crm.pipelineTab, icon: Kanban, end: false },
    { to: '/tasks', label: t.crm.activitiesTab, icon: CheckSquare, end: false },
    { to: '/crm/rfm', label: t.crm.rfmTab, icon: Sparkles, end: false },
    { to: '/crm/loyalty', label: t.crm.loyaltyTab, icon: Award, end: false },
  ];

  return (
    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 border-b border-slate-200 dark:border-slate-800">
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
            <Icon className="w-3.5 h-3.5" />
            <span>{tab.label}</span>
          </NavLink>
        );
      })}
    </div>
  );
}
