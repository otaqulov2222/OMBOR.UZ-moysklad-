import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from './context/AuthContext';
import { AppLayout } from './components/AppLayout';
import { LoginPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProductsPage } from './pages/ProductsPage';
import { ProductDetailPage } from './pages/ProductDetailPage';
import { CategoriesPage, PriceListsPage, CatalogSettingsPage } from './pages/CatalogPages';
import { WarehouseDetailPage, InventoryCountsPage, BatchesPage, InventoryReportsPage } from './pages/WmsPages';
import { InventoryCountDetailPage } from './pages/InventoryCountDetailPage';
import { InventoryPage } from './pages/InventoryPage';
import { PosPage } from './pages/PosPage';
import { PosSettingsPage } from './pages/PosSettingsPage';
import { SuppliersListPage, SupplierDetailPage } from './pages/SuppliersPage';
import { ProcurementPage, PurchaseOrderDetailPage } from './pages/ProcurementPage';
import { SalesHubPage, CustomerOrderDetailPage } from './pages/SalesHubPage';
import { CustomersListPage, CustomerDetailPage } from './pages/CustomersDetailPage';
import {
  CrmDashboardPage,
  CrmLeadsPage,
  CrmLoyaltyPage,
  CrmPipelinePage,
  CrmRfmPage,
} from './pages/CrmPages';
import {
  DocumentsPage,
  EmployeesPage,
  GenericModulePage,
  IntegrationsPage,
  OrgSettingsPage,
  TasksPage,
  WarehousesPage,
} from './pages/ModulePages';
import { FinanceHubPage } from './pages/FinanceHubPage';
import { ManufacturingHubPage } from './pages/ManufacturingHubPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 15_000 },
  },
});

function ProtectedRoutes() {
  const { profile, loading, t } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-500">
        {t.common.loading}
      </div>
    );
  }

  if (!profile) {
    return <LoginPage />;
  }

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/products" element={<ProductsPage />} />
        <Route path="/products/:id" element={<ProductDetailPage />} />
        <Route path="/categories" element={<CategoriesPage />} />
        <Route path="/price-lists" element={<PriceListsPage />} />
        <Route path="/catalog-settings" element={<CatalogSettingsPage />} />
        <Route path="/warehouses" element={<WarehousesPage />} />
        <Route path="/warehouses/:id" element={<WarehouseDetailPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route path="/inventory-counts" element={<InventoryCountsPage />} />
        <Route path="/inventory-counts/:id" element={<InventoryCountDetailPage />} />
        <Route path="/batches" element={<BatchesPage />} />
        <Route path="/inventory-reports" element={<InventoryReportsPage />} />
        <Route path="/purchases" element={<ProcurementPage initialTab="orders" />} />
        <Route path="/purchases/requests" element={<ProcurementPage initialTab="requests" />} />
        <Route path="/purchases/orders/:id" element={<PurchaseOrderDetailPage />} />
        <Route path="/purchases/invoices" element={<ProcurementPage initialTab="invoices" />} />
        <Route path="/purchases/returns" element={<ProcurementPage initialTab="returns" />} />
        <Route path="/purchases/payments" element={<ProcurementPage initialTab="payments" />} />
        <Route path="/purchases/reports" element={<ProcurementPage initialTab="reports" />} />
        <Route path="/sales" element={<SalesHubPage initialTab="orders" />} />
        <Route path="/sales/quotations" element={<SalesHubPage initialTab="quotations" />} />
        <Route path="/sales/orders/:id" element={<CustomerOrderDetailPage />} />
        <Route path="/sales/shipments" element={<SalesHubPage initialTab="shipments" />} />
        <Route path="/sales/invoices" element={<SalesHubPage initialTab="invoices" />} />
        <Route path="/sales/payments" element={<SalesHubPage initialTab="payments" />} />
        <Route path="/sales/returns" element={<SalesHubPage initialTab="returns" />} />
        <Route path="/sales/reports" element={<SalesHubPage initialTab="reports" />} />
        <Route path="/pos" element={<PosPage />} />
        <Route path="/pos/settings" element={<PosSettingsPage />} />
        <Route path="/customers" element={<CustomersListPage />} />
        <Route path="/customers/:id" element={<CustomerDetailPage />} />
        <Route path="/crm" element={<CrmDashboardPage />} />
        <Route path="/crm/leads" element={<CrmLeadsPage />} />
        <Route path="/crm/pipeline" element={<CrmPipelinePage />} />
        <Route path="/crm/rfm" element={<CrmRfmPage />} />
        <Route path="/crm/loyalty" element={<CrmLoyaltyPage />} />
        <Route path="/suppliers" element={<SuppliersListPage />} />
        <Route path="/suppliers/:id" element={<SupplierDetailPage />} />
        <Route path="/finance" element={<FinanceHubPage initialTab="dashboard" />} />
        <Route path="/finance/cash" element={<FinanceHubPage initialTab="cash" />} />
        <Route path="/finance/bank" element={<FinanceHubPage initialTab="bank" />} />
        <Route path="/finance/transactions" element={<FinanceHubPage initialTab="transactions" />} />
        <Route path="/finance/receivables" element={<FinanceHubPage initialTab="receivables" />} />
        <Route path="/finance/payables" element={<FinanceHubPage initialTab="receivables" />} />
        <Route path="/finance/coa" element={<FinanceHubPage initialTab="coa" />} />
        <Route path="/finance/journals" element={<FinanceHubPage initialTab="journals" />} />
        <Route path="/finance/reports" element={<FinanceHubPage initialTab="reports" />} />
        <Route path="/finance/currencies" element={<FinanceHubPage initialTab="currencies" />} />
        <Route path="/finance/periods" element={<FinanceHubPage initialTab="periods" />} />
        <Route path="/finance/settings" element={<FinanceHubPage initialTab="settings" />} />
        <Route path="/manufacturing" element={<ManufacturingHubPage initialTab="dashboard" />} />
        <Route path="/manufacturing/boms" element={<ManufacturingHubPage initialTab="boms" />} />
        <Route path="/manufacturing/orders" element={<ManufacturingHubPage initialTab="orders" />} />
        <Route path="/manufacturing/planning" element={<ManufacturingHubPage initialTab="planning" />} />
        <Route path="/manufacturing/mrp" element={<ManufacturingHubPage initialTab="mrp" />} />
        <Route path="/manufacturing/work-centers" element={<ManufacturingHubPage initialTab="work-centers" />} />
        <Route path="/manufacturing/quality" element={<ManufacturingHubPage initialTab="quality" />} />
        <Route path="/manufacturing/traceability" element={<ManufacturingHubPage initialTab="traceability" />} />
        <Route path="/manufacturing/reports" element={<ManufacturingHubPage initialTab="reports" />} />
        <Route path="/manufacturing/settings" element={<ManufacturingHubPage initialTab="settings" />} />
        <Route path="/ecommerce" element={<GenericModulePage title={t.nav.ecommerce} description={t.nav.ecommerce} />} />
        <Route path="/marketplace" element={<IntegrationsPage />} />
        <Route path="/documents" element={<DocumentsPage />} />
        <Route path="/analytics" element={<DashboardPage />} />
        <Route path="/tasks" element={<TasksPage />} />
        <Route path="/employees" element={<EmployeesPage />} />
        <Route path="/integrations" element={<IntegrationsPage />} />
        <Route path="/settings" element={<OrgSettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter>
          <ProtectedRoutes />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
