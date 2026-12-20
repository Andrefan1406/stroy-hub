import React from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';

import HomePage from './HomePage';
import RequestPage from './RequestPage';
import ElectricansRequestPage from './ElectricansRequestPage';
import GeoRequestPage from './GeoRequestPage';
import PeopleReportPage from './PeopleReportPage';
import ReportsDashboardPage from './ReportsDashboardPage';
import PeopleDashboardPage from './PeopleDashboardPage';
import EquipmentReportPage from './EquipmentReportPage';
import PeopleReportCharts from './PeopleReportCharts';
import ConcreteProductionReport from './ConcreteProductionReport';
import ConcreteDailyReportPage from './ConcreteDailyReportPage';
import ConcreteRequestPage from './ConcreteRequestPage';
import ConcreteChatPage from './pages/ConcreteChatPage';
import BLBRequestPage from './BLBRequestPage';
import ZnbRequestPage from './ZnbRequestPage';
import LabTestRequestPaje from "./LabTestRequestPaje";
import DefectActPage from "./pages/DefectActPage";
import GrafikiPage from "./pages/GrafikiPage";
import RemarksPage from "./remarks/RemarksPage";

import SmartRequestPage from './SmartRequestPage';
import LoginPage from './LoginPage';
import PrivateRoute from './components/PrivateRoute';
import AdminRoute from './components/AdminRoute';
import PermissionRoute from './components/PermissionRoute';
import AccessRolesAdminPage from "./pages/AccessRolesAdminPage";
import FinancingRoute from './components/FinancingRoute';
import PeopleGapsGuard from './components/PeopleGapsGuard';
import GprReportGuard from './components/GprReportGuard';
import PlanradarGuard from './components/PlanradarGuard';
import ManualBlockGuard from './components/ManualBlockGuard';
import PageTracker from './components/PageTracker';
import AccountBar from './components/AccountBar';
import AdminStatistics from "./pages/AdminStatistics";
import PeopleGapsAdminPage from "./pages/PeopleGapsAdminPage";
import GprReportGapsAdminPage from "./pages/GprReportGapsAdminPage";
import PeopleGapsUsersAdminPage from "./pages/PeopleGapsUsersAdminPage";
import BlockedUsersAdminPage from "./pages/BlockedUsersAdminPage";
import AdminDashboardPage from "./pages/AdminDashboardPage";
import RascenkiReindexAdminPage from "./pages/RascenkiReindexAdminPage";
import LzkDraftPage from "./pages/LzkDraftPage";
import LzkUsageAdminPage from "./pages/LzkUsageAdminPage";
import ConcreteDashboardPage from "./pages/ConcreteDashboardPage";
import RideAccessGate from "./components/RideAccessGate";
import RideRoleRoute from "./components/RideRoleRoute";
import DriverDashboardPage from "./pages/rides/DriverDashboardPage";
import EmployeeRidesPage from "./pages/rides/EmployeeRidesPage";
import DispatcherRidesPage from "./pages/rides/DispatcherRidesPage";
import RidesAdminPage from "./pages/rides/RidesAdminPage";
import TelegramMiniApp, { TelegramMiniAppRoute } from "./pages/rides/TelegramMiniApp";
import FinancingPlanDashboardPage from "./pages/FinancingPlanDashboardPage";
import FinancingResyncAdminPage from "./pages/FinancingResyncAdminPage";
import PlanradarExportAdminPage from "./pages/PlanradarExportAdminPage";
import PlanradarPeopleAdminPage from "./pages/PlanradarPeopleAdminPage";
import DrillingRequestPage from "./pages/drilling/DrillingRequestPage";
import DrillingRequestsPage from "./pages/drilling/DrillingRequestsPage";
import DrillingRequestDetailPage from "./pages/drilling/DrillingRequestDetailPage";
import AccountPage from "./pages/AccountPage";
import MyRequestsPage from "./pages/MyRequestsPage";
import ConcreteAnalyticsPage from "./pages/ConcreteAnalyticsPage";
import NotFoundPage from "./pages/NotFoundPage";
import DrillingRegistryPage from "./pages/drilling/DrillingRegistryPage";
import DrillingGuidePage from "./pages/drilling/DrillingGuidePage";
import RestrictedUserGate from "./components/RestrictedUserGate";
import { PLANRADAR_REPORT_EMAILS } from "./restrictedAccess";


const Protected = ({ children }) => (
  <PrivateRoute>
    {children}
  </PrivateRoute>
);

const App = () => {
  return (
    <Router>
      <PageTracker />
      <AccountBar />
      <RestrictedUserGate>
      <RideAccessGate>
      <Routes>

        {/* Авторизация */}
        <Route path="/login" element={<LoginPage />} />

        {/* Telegram Mini App системы поездок — вход через Telegram, без
            Firebase-логина (см. pages/rides/TelegramMiniApp.jsx). Роль
            проверяет сервер по сессии Telegram. */}
        <Route path="/tg" element={<TelegramMiniApp />} />
        <Route path="/tg/employee" element={<TelegramMiniAppRoute><EmployeeRidesPage /></TelegramMiniAppRoute>} />
        <Route path="/tg/dispatcher" element={<TelegramMiniAppRoute><DispatcherRidesPage /></TelegramMiniAppRoute>} />

        {/* Система служебного транспорта (заявки на поездки) */}
        <Route path="/driver" element={<Protected><RideRoleRoute roles={["driver"]}><DriverDashboardPage /></RideRoleRoute></Protected>}/>
        <Route
          path="/employee"
          element={
            <Protected>
              <RideRoleRoute roles={["employee", "dispatcher"]}>
                <EmployeeRidesPage />
              </RideRoleRoute>
            </Protected>
          }
        />
        <Route
          path="/dispatcher"
          element={
            <Protected>
              <RideRoleRoute roles={["dispatcher"]}>
                <DispatcherRidesPage />
              </RideRoleRoute>
            </Protected>
          }
        />
        <Route
          path="/rides-admin"
          element={
            <Protected>
              <RideRoleRoute roles={["dispatcher"]}>
                <RidesAdminPage />
              </RideRoleRoute>
            </Protected>
          }
        />

        {/* Главная */}
        <Route path="/" element={<Protected><HomePage /></Protected>} />

        {/* Заявки */}
        <Route
          path="/request"
          element={
            <Protected>
              <ManualBlockGuard>
                <GprReportGuard>
                  <PlanradarGuard>
                    <PeopleGapsGuard>
                      <RequestPage />
                    </PeopleGapsGuard>
                  </PlanradarGuard>
                </GprReportGuard>
              </ManualBlockGuard>
            </Protected>
          }
        />

        <Route
          path="/electricans-request"
          element={
            <Protected>
              <ElectricansRequestPage />
            </Protected>
          }
        />

        <Route
          path="/geo-request"
          element={
            <Protected>
              <GeoRequestPage />
            </Protected>
          }
        />

        <Route
          path="/concrete-request"
          element={
            <Protected>
              <ManualBlockGuard>
                <GprReportGuard>
                  <PlanradarGuard>
                    <PeopleGapsGuard>
                      <ConcreteRequestPage />
                    </PeopleGapsGuard>
                  </PlanradarGuard>
                </GprReportGuard>
              </ManualBlockGuard>
            </Protected>
          }
        />

        <Route
          path="/blbrequest"
          element={
            <Protected>
              <BLBRequestPage />
            </Protected>
          }
        />

        <Route
          path="/znbrequest"
          element={
            <Protected>
              <ZnbRequestPage />
            </Protected>
          }
        />

        <Route
          path="/lab-request"
          element={
            <Protected>
              <LabTestRequestPaje />
            </Protected>
          }
        />

        {/* Отчёты */}
        <Route
          path="/people-report"
          element={
            <Protected>
              <PeopleReportPage />
            </Protected>
          }
        />

        <Route
          path="/reports-dashboard"
          element={
            <Protected>
              <ReportsDashboardPage />
            </Protected>
          }
        />

        <Route
          path="/people-dashboard"
          element={
            <Protected>
              <PeopleDashboardPage />
            </Protected>
          }
        />

        <Route
          path="/equipment-report"
          element={
            <Protected>
              <EquipmentReportPage />
            </Protected>
          }
        />

        <Route path="/people-charts" element={<Protected><PeopleReportCharts /></Protected>}/>

        <Route
          path="/concrete-report"
          element={
            <Protected>
              <ConcreteProductionReport />
            </Protected>
          }
        />

        <Route
          path="/concrete-daily-report"
          element={
            <Protected>
              <ConcreteDailyReportPage />
            </Protected>
          }
        />

        <Route
          path="/ai-assistant"
          element={
            <Protected>
              <ConcreteChatPage />
            </Protected>
          }
        />

        <Route
          path="/concrete-dashboard"
          element={
            <Protected>
              <ConcreteDashboardPage />
            </Protected>
          }
        />

        <Route
          path="/financing-plan"
          element={
            <FinancingRoute>
              <FinancingPlanDashboardPage />
            </FinancingRoute>
          }
        />

        {/* Прочее */}
        <Route
          path="/remarks"
          element={
            <Protected>
              <RemarksPage />
            </Protected>
          }
        />
        <Route
          path="/def-act"
          element={
            <Protected>
              <DefectActPage />
            </Protected>
          }
        />
        <Route
          path="/grafiki"
          element={
            <Protected>
              <GrafikiPage />
            </Protected>
          }
        />
        <Route
          path="/admin"
          element={
            <Protected>
              <AdminRoute>
                <AdminDashboardPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/statistics"
          element={
            <Protected>
              <AdminStatistics />
            </Protected>
          }
        />
        <Route
          path="/admin/people-gaps"
          element={
            <Protected>
              <AdminRoute>
                <PeopleGapsAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/gpr-report-gaps"
          element={
            <Protected>
              <AdminRoute>
                <GprReportGapsAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/users"
          element={
            <Protected>
              <AdminRoute>
                <PeopleGapsUsersAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/blocked-users"
          element={
            <Protected>
              <AdminRoute>
                <BlockedUsersAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/rascenki"
          element={
            <Protected>
              <AdminRoute>
                <RascenkiReindexAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/lzk-usage"
          element={
            <Protected>
              <AdminRoute>
                <LzkUsageAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/financing-resync"
          element={
            <Protected>
              <AdminRoute>
                <FinancingResyncAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/lzk-draft"
          element={
            <Protected>
              <LzkDraftPage />
            </Protected>
          }
        />
        <Route path="/drilling-request" element={<Protected><DrillingRequestPage /></Protected>} />
        <Route path="/drilling-request/:id/edit" element={<Protected><DrillingRequestPage /></Protected>} />
        <Route path="/account" element={<Protected><AccountPage /></Protected>} />
        <Route path="/my-requests" element={<Protected><MyRequestsPage /></Protected>} />
        <Route path="/drilling-request/guide" element={<Protected><DrillingGuidePage /></Protected>} />
        <Route path="/drilling-registry" element={<Protected><DrillingRegistryPage /></Protected>} />
        <Route path="/drilling-requests" element={<Protected><DrillingRequestsPage /></Protected>} />
        <Route path="/drilling-requests/:id" element={<Protected><DrillingRequestDetailPage /></Protected>} />
        <Route
          path="/admin/planradar-export"
          element={
            <Protected>
              <AdminRoute extraEmails={PLANRADAR_REPORT_EMAILS}>
                <PlanradarExportAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/concrete-analytics"
          element={
            <Protected>
              <PermissionRoute permission="concrete_analytics">
                <ConcreteAnalyticsPage />
              </PermissionRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/access-roles"
          element={
            <Protected>
              <AdminRoute>
                <AccessRolesAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/admin/planradar-people"
          element={
            <Protected>
              <AdminRoute>
                <PlanradarPeopleAdminPage />
              </AdminRoute>
            </Protected>
          }
        />
        <Route
          path="/smart-request"
          element={
            <Protected>
              <SmartRequestPage />
            </Protected>
          }
        />
        {/* Неверный адрес — сообщение с возвратом, а не пустой экран */}
        <Route path="*" element={<Protected><NotFoundPage /></Protected>} />
      </Routes>
      </RideAccessGate>
      </RestrictedUserGate>
    </Router>
  );
};

export default App;