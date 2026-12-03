import { RiderExpenseLedger } from "../components/RiderExpenseLedger";
import { RiderCollectionDialog } from "../components/RiderCollectionDialog";
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Icon } from "../icons";
import { formatSettingValue, settingValueForInput } from "../api";
import { activeStatuses, currentMonthDateRange, formatDeliveryFeeLabel, money, useStoredState } from "../utils";
import { AddressBlock, CreatorSourceBadge, DayNightToggle, formatOrderCreator, Logo, NotificationList, SocketStatusBadge, StatusBadge } from "../components/shared";
import { SearchableRecordPicker } from "../components/SearchableRecordPicker";
import { LocaleSwitcher, useI18n } from "../i18n";
import { AdminReports } from "./admin/AdminReports";
import { canSplitOrder, SplitOrderDialog } from "../components/SplitOrderDialog";

function todayDateInputValue() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

const trackedRiderStatuses = new Set(["available", "online", "busy", "on_break"]);

function locationFreshness(rider) {
  if (!rider.currentLocation?.recordedAt) {
    return "no_gps";
  }

  if (rider.currentLocation.freshness) {
    return rider.currentLocation.freshness;
  }

  const ageSeconds = (Date.now() - new Date(rider.currentLocation.recordedAt).getTime()) / 1000;

  if (ageSeconds <= 30) {
    return "fresh";
  }

  return ageSeconds <= 120 ? "warning" : "stale";
}

function locationAgeLabel(value, t) {
  if (!value) {
    return t("office.gps.noUpdate");
  }

  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000));

  if (seconds < 60) {
    return t("office.time.secondsAgo", { count: seconds });
  }

  const minutes = Math.round(seconds / 60);

  if (minutes < 60) {
    return t("office.time.minutesAgo", { count: minutes });
  }

  return t("office.time.hoursAgo", { count: Math.round(minutes / 60) });
}

function localizedDeliveryFeeLabel(order, t) {
  return order.status === "completed" || Number(order.fee) > 0
    ? formatDeliveryFeeLabel(order)
    : t("office.order.feePending");
}

function buildLocalGpsAlerts(riders, orders, t) {
  const activeOrderCountByRider = orders.reduce((counts, order) => {
    if (order.riderApiId) {
      counts[String(order.riderApiId)] = (counts[String(order.riderApiId)] || 0) + 1;
    }

    return counts;
  }, {});

  return riders
    .filter((rider) => trackedRiderStatuses.has(rider.status))
    .flatMap((rider) => {
      const freshness = locationFreshness(rider);
      const activeOrderCount = activeOrderCountByRider[String(rider._apiId)] || 0;
      const alerts = [];

      if (freshness === "no_gps") {
        alerts.push({
          severity: activeOrderCount > 0 ? "danger" : "warning",
          title: activeOrderCount > 0 ? t("office.gps.activeNoGps") : t("office.gps.onlineNoGps"),
          message: activeOrderCount > 0
            ? t("office.gps.activeNoGpsDetail", { name: rider.name })
            : t("office.gps.onlineNoGpsDetail", { name: rider.name }),
        });
      }

      if (freshness === "stale") {
        alerts.push({
          severity: activeOrderCount > 0 ? "danger" : "warning",
          title: activeOrderCount > 0 ? t("office.gps.activeStale") : t("office.gps.riderStale"),
          message: t("office.gps.lastUpdated", { name: rider.name, age: locationAgeLabel(rider.currentLocation?.recordedAt, t) }),
        });
      }

      if (Number(rider.currentLocation?.accuracy || 0) > 100) {
        alerts.push({
          severity: "warning",
          title: t("office.gps.weakAccuracy"),
          message: t("office.gps.weakAccuracyDetail", { name: rider.name, meters: Math.round(Number(rider.currentLocation.accuracy)) }),
        });
      }

      return alerts;
    })
    .slice(0, 8);
}

export function AdminPortal({
  splitOrder,
  appName = "Top 1 Delivery",
  appIconUrl = "",
  orders,
  commissionRules = [],
  riders,
  assignRider,
  collectRiderFees,
  customers = [],
  financeCategories = [],
  financeSummary,
  financeTransactions = [],
  disablePushAlerts,
  enablePushAlerts,
  markNotificationRead,
  mapTileUrl,
  notifications = [],
  onRefresh,
  onRefreshFinance,
  removeCommissionRule,
  removeFinanceCategory,
  removeFinanceTransaction,
  removeOrder,
  removeRider,
  removeSetting,
  removeUser,
  reportData,
  pushStatus,
  saveFinanceCategory,
  saveCommissionRule,
  saveFinanceTransaction,
  saveOrder,
  saveProfile,
  saveRider,
  saveSetting,
  uploadSettingImage,
  saveUser,
  selectedOrderId,
  setSelectedOrderId,
  socketStatus = "disconnected",
  systemHealth,
  settings = [],
  shops = [],
  onLogout,
  onThemeChange,
  theme = "light",
  user,
  users = [],
}) {
  const { locale, t } = useI18n();
  const canManageUsers = user?.role === "super_admin";
  const canFinance = user?.role !== "office_staff";
  const canOpenPage = (value) => (!["users", "settings"].includes(value) || canManageUsers) && (canFinance || !["finance", "expenses", "reports", "collections", "cash", "payments", "riders", "rider-detail"].includes(value));
  const today = useMemo(() => todayDateInputValue(), []);
  const [page, setPage] = useStoredState("flowdrop.admin.page", "dashboard");
  const [selectedRiderId, setSelectedRiderId] = useState(null);
  const [assignmentOrder, setAssignmentOrder] = useState(null);
  const [orderEditor, setOrderEditor] = useState(null);
  const [splitTarget, setSplitTarget] = useState(null);
  const [riderEditor, setRiderEditor] = useState(null);
  const [settlementRider, setSettlementRider] = useState(null);
  const [commissionRuleEditor, setCommissionRuleEditor] = useState(null);
  const [financeCategoryEditor, setFinanceCategoryEditor] = useState(null);
  const [financeTransactionEditor, setFinanceTransactionEditor] = useState(null);
  const [userEditor, setUserEditor] = useState(null);
  const [userSearch, setUserSearch] = useState("");
  const [userRole, setUserRole] = useState("office");
  const [settingEditor, setSettingEditor] = useState(null);
  const [orderFilters, setOrderFilters] = useState({
    search: "",
    status: "all",
    riderId: "all",
    dateFrom: today,
    dateTo: today,
  });
  const [riderFilters, setRiderFilters] = useState({
    search: "",
    status: "all",
  });
  const [collectionFilters, setCollectionFilters] = useState({
    search: "",
    holding: "positive",
  });
  const activePage = !canOpenPage(page) ? "dashboard" : ["cash", "payments"].includes(page) ? "collections" : page;
  const selectedOrder = orders.find((order) => order.id === selectedOrderId);
  const filteredOrders = useMemo(
    () => orders.filter((order) => {
      const searchText = `${order.id} ${order.creatorName || order.client} ${order.creatorPhone || order.clientPhone} ${order.creatorEmail || ""} ${order.receiver} ${order.receiverPhone} ${order.pickup} ${order.destination}`.toLowerCase();

      return (
        (!orderFilters.search || searchText.includes(orderFilters.search.toLowerCase())) &&
        (orderFilters.status === "all" || order.status === orderFilters.status) &&
        (orderFilters.riderId === "all" || order.riderId === orderFilters.riderId) &&
        (!orderFilters.dateFrom || order.createdDate >= orderFilters.dateFrom) &&
        (!orderFilters.dateTo || order.createdDate <= orderFilters.dateTo)
      );
    }),
    [orderFilters, orders],
  );
  const filteredRiders = useMemo(
    () => riders.filter((rider) => {
      const searchText = `${rider.id} ${rider.name} ${rider.phone} ${rider.area}`.toLowerCase();

      return (
        (!riderFilters.search || searchText.includes(riderFilters.search.toLowerCase())) &&
        (riderFilters.status === "all" || rider.status === riderFilters.status)
      );
    }),
    [riderFilters, riders],
  );
  const collectionRiders = useMemo(
    () => riders
      .filter((rider) => {
        const searchText = `${rider.id} ${rider.name} ${rider.phone} ${rider.area}`.toLowerCase();

        return (
          (!collectionFilters.search || searchText.includes(collectionFilters.search.toLowerCase())) &&
          (collectionFilters.holding === "all" || Number(rider.cashHeld || 0) > 0)
        );
      })
      .sort((a, b) => Number(b.cashHeld || 0) - Number(a.cashHeld || 0)),
    [collectionFilters, riders],
  );
  const ordersPagination = usePagination(
    filteredOrders,
    `orders:${orderFilters.search}|${orderFilters.status}|${orderFilters.riderId}|${orderFilters.dateFrom}|${orderFilters.dateTo}`,
  );
  const ridersPagination = usePagination(
    filteredRiders,
    `riders:${riderFilters.search}|${riderFilters.status}`,
  );
  const collectionsPagination = usePagination(
    collectionRiders,
    `collections:${collectionFilters.search}|${collectionFilters.holding}`,
  );
  const filteredUsers = users.filter((item) =>
    (userRole === "all" || (userRole === "office" ? ["super_admin", "manager", "office_staff", "office_admin"].includes(item.role) : item.role === userRole)) &&
    `${item.name} ${item.email} ${item.phone}`.toLowerCase().includes(userSearch.trim().toLowerCase()));
  const usersPagination = usePagination(filteredUsers, `users:${userSearch}:${userRole}`);
  const totalCashHeld = riders.reduce((total, rider) => total + Number(rider.cashHeld || 0), 0);
  const currentOperationOrders = orders.filter((order) => !["completed", "failed", "cancelled"].includes(order.status));
  const dashboardPendingOrders = currentOperationOrders.filter((order) => !order.riderId);
  const dashboardOrders = dashboardPendingOrders.slice(0, 10);
  const hasMoreDashboardOrders = dashboardPendingOrders.length > dashboardOrders.length;
  const incompleteOrderCount = currentOperationOrders.length;
  const unreadCount = notifications.filter((notification) => !notification.readAt).length;
  const gpsAlerts = reportData?.gps_alerts?.length
    ? reportData.gps_alerts
    : buildLocalGpsAlerts(riders, currentOperationOrders, t);
  const stats = [
    [t("office.dashboard.newRequests"), orders.filter((order) => order.status === "pending").length, "box", t("office.dashboard.waitingReview")],
    [t("office.dashboard.activeDeliveries"), orders.filter((order) => activeStatuses.has(order.status)).length, "navigation", t("office.dashboard.liveOperations")],
    [t("office.dashboard.availableRiders"), riders.filter((rider) => rider.status === "available").length, "bike", t("office.dashboard.totalRiders", { count: riders.length })],
    ...(canFinance ? [[t("office.dashboard.cashHeld"), money(totalCashHeld), "wallet", t("office.dashboard.feesWithRiders")]] : []),
  ];
  const navGroups = [
    {
      label: t("office.nav.operations"),
      items: [
        ["dashboard", "grid", t("office.nav.dashboard")],
        ["orders", "box", t("office.nav.orders")],
        ["notifications", "bell", t("office.nav.alerts"), unreadCount],
        ["collections", "wallet", t("office.nav.collections")],
        ["expenses", "wallet", t("expense.title")],
        ["tracking", "mapPin", t("office.nav.tracking")],
      ],
    },
    {
      label: t("office.nav.masterData"),
      items: [
        ["riders", "bike", t("office.nav.riders")],
        ["users", "lock", t("office.nav.users")],
      ],
    },
    {
      label: t("office.nav.insights"),
      items: [
        ["finance", "wallet", t("office.nav.finance")],
        ["reports", "chart", t("office.nav.reports")],
        ["settings", "settings", t("office.nav.settings")],
      ],
    },
    {
      label: t("office.nav.account"),
      items: [
        ["profile", "user", t("office.nav.profile")],
      ],
    },
  ];
  const visibleNavGroups = navGroups.map((group) => ({ ...group, items: group.items.filter(([value]) => canOpenPage(value)) })).filter((group) => group.items.length);
  const pageLabel = activePage === "rider-detail"
    ? t("office.nav.riderDetail")
    : navGroups.flatMap((group) => group.items).find(([value]) => value === activePage)?.[2];

  return (
    <div className="admin-app">
      <aside className="admin-sidebar glass">
        <Logo appIconUrl={appIconUrl} appName={appName} />
        <nav>
          {visibleNavGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <p>{group.label}</p>
              {group.items.map(([value, icon, label, badgeCount = 0]) => (
                <button className={activePage === value ? "active" : ""} key={value} onClick={() => setPage(value)} type="button">
                  <Icon name={icon} size={17} /> {label}
                  {badgeCount > 0 && <small>{badgeCount > 99 ? "99+" : badgeCount}</small>}
                </button>
              ))}
            </div>
          ))}
        </nav>
      </aside>
      <main className="admin-main">
        <header className="admin-topbar glass">
          <div className="global-search">
            <Icon name="search" size={17} />
            <input
              onChange={(event) => {
                setOrderFilters((current) => ({ ...current, search: event.target.value }));
                setPage("orders");
              }}
              placeholder={t("office.search.globalPlaceholder")}
              value={orderFilters.search}
            />
          </div>
          <div className="topbar-actions">
            <button className="btn primary" onClick={() => setOrderEditor({})} type="button"><Icon name="plus" size={16} /> {t("office.action.newDelivery")}</button>
            <SocketStatusBadge status={socketStatus} />
            <button aria-label={t("action.refresh")} className="icon-btn" onClick={onRefresh} title={t("action.refresh")} type="button"><Icon name="refresh" /></button>
            <LocaleSwitcher toggle />
            <DayNightToggle onChange={onThemeChange} theme={theme} />
            <button aria-label={t("office.alerts.unread", { count: unreadCount })} className="icon-btn notification-btn" onClick={() => setPage("notifications")} type="button">
              <Icon name="bell" />
              {unreadCount > 0 && <span>{unreadCount > 99 ? "99+" : unreadCount}</span>}
            </button>
            <AdminProfileMenu canManageUsers={canManageUsers} onLogout={onLogout} onProfile={() => setPage("profile")} onSettings={() => setPage("settings")} onUsers={() => setPage("users")} user={user} />
          </div>
        </header>
        <div className="admin-content">
          <div className="admin-page-heading">
            <div><p className="eyebrow">{new Intl.DateTimeFormat(locale === "my" ? "my-MM" : "en-US", { weekday: "long", day: "2-digit", month: "long" }).format(new Date()).toUpperCase()}</p><h1>{activePage === "dashboard" || activePage === "customers" ? t("office.dashboard.operationsOverview") : pageLabel}</h1></div>
          </div>
          {(activePage === "dashboard" || activePage === "customers") && (
            <>
              <section className="metrics-grid">
                {stats.map(([label, value, icon, note]) => (
                  <article className="metric-card glass" key={label}><span><Icon name={icon} size={17} /></span><small>{label}</small><strong>{value}</strong><p>{note}</p></article>
                ))}
              </section>
              <section className="admin-grid">
                <div className="panel wide glass">
                  <PanelHeading title={t("office.dashboard.liveQueue")} eyebrow={t("office.nav.operations")} action={hasMoreDashboardOrders ? t("office.action.more") : undefined} onAction={() => setPage("orders")} />
                  <OrderTable onDelete={removeOrder} onEdit={(order) => setOrderEditor(order)} orders={dashboardOrders} riders={riders} selectOrder={setSelectedOrderId} />
                </div>
                <div className="panel glass">
                  <PanelHeading title={t("office.dashboard.riderAvailability")} eyebrow={t("office.eyebrow.teamStatus")} action={t("office.action.viewRiders")} onAction={() => setPage("riders")} />
                  <RiderSummary riders={riders} />
                </div>
                <div className="panel map-panel glass">
                  <PanelHeading title={t("office.dashboard.liveRiderMap")} eyebrow={t("office.eyebrow.location")} action={t("office.action.openTracking")} onAction={() => setPage("tracking")} />
                  <AdminMap mapTileUrl={mapTileUrl} onSelectOrder={setSelectedOrderId} orders={currentOperationOrders} riders={riders} />
                </div>
                <div className="panel glass">
                  <PanelHeading title={t("office.dashboard.attentionNeeded")} eyebrow={t("office.nav.alerts")} />
                  <OperationalAlerts alerts={gpsAlerts} onOpenTracking={() => setPage("tracking")} />
                </div>
                {canManageUsers && <div className="panel glass">
                  <PanelHeading title={t("office.dashboard.serverHealth")} eyebrow={t("office.eyebrow.readiness")} />
                  <ServerHealthPanel health={systemHealth} liveSocketStatus={socketStatus} onRefresh={onRefresh} />
                </div>}
              </section>
            </>
          )}
          {activePage === "orders" && (
            <section className="reports-layout">
              <div className="panel glass">
                <PanelHeading title={t("office.dashboard.currentAddresses")} eyebrow={t("office.eyebrow.activePickupShipping")} />
                <CurrentAddressBoard orders={currentOperationOrders} riders={riders} selectOrder={setSelectedOrderId} />
              </div>
              <div className="panel glass">
                <PanelHeading title={t("office.orders.allOrders")} eyebrow={t("office.eyebrow.orderManagement")} action={t("office.action.export")} onAction={() => exportOrdersCsv(filteredOrders, t)} />
                <OrderFilters filters={orderFilters} onChange={setOrderFilters} riders={riders} today={today} />
                <OrderTable onDelete={removeOrder} onEdit={(order) => setOrderEditor(order)} orders={ordersPagination.items} riders={riders} selectOrder={setSelectedOrderId} />
                <TablePagination label={t("office.nav.orders")} pagination={ordersPagination} />
              </div>
            </section>
          )}
          {activePage === "notifications" && (
            <NotificationList
              notifications={notifications}
              onDisablePush={disablePushAlerts}
              onEnablePush={enablePushAlerts}
              onRead={markNotificationRead}
              pushStatus={pushStatus}
              title={t("office.nav.alerts")}
            />
          )}
          {activePage === "riders" && <RidersAdmin filters={riderFilters} onDelete={removeRider} onEdit={(rider) => setRiderEditor(rider)} onFilterChange={setRiderFilters} onNew={() => setRiderEditor({})} onView={(rider) => { setSelectedRiderId(rider.id); setPage("rider-detail"); }} pagination={ridersPagination} riders={ridersPagination.items} />}
          {activePage === "rider-detail" && (
            <RiderDetailPage
              onBack={() => setPage("riders")}
              onCollect={setSettlementRider}
              onEdit={(rider) => setRiderEditor(rider)}
              onOpenOrder={setSelectedOrderId}
              orders={currentOperationOrders}
              rider={riders.find((item) => item.id === selectedRiderId) || riders[0]}
              mapTileUrl={mapTileUrl}
            />
          )}
          {activePage === "collections" && <RiderCollectionsAdmin filters={collectionFilters} onCollect={setSettlementRider} onFilterChange={setCollectionFilters} pagination={collectionsPagination} riders={collectionsPagination.items} totalCashHeld={totalCashHeld} />}
          {activePage === "finance" && (
            <FinanceAdmin
              categories={financeCategories}
              customers={customers}
              onCollect={setSettlementRider}
              commissionRules={commissionRules}
              onDeleteCategory={removeFinanceCategory}
              onDeleteCommissionRule={removeCommissionRule}
              onDeleteTransaction={removeFinanceTransaction}
              onEditCategory={setFinanceCategoryEditor}
              onEditCommissionRule={setCommissionRuleEditor}
              onEditTransaction={setFinanceTransactionEditor}
              onNewCategory={() => setFinanceCategoryEditor({ type: "expense", isActive: true })}
              onNewCommissionRule={() => setCommissionRuleEditor({ type: "percentage", isActive: true, fixedAmount: 0, percentage: 0 })}
              onNewTransaction={() => setFinanceTransactionEditor({ type: "expense", paymentMethod: "cash", transactionDate: today })}
              onRefresh={onRefreshFinance}
              orders={orders}
              riders={riders}
              summary={financeSummary}
              transactions={financeTransactions}
              users={users}
            />
          )}
          {activePage === "users" && <UsersAdmin onDelete={removeUser} onEdit={(user) => setUserEditor(user)} onNew={() => setUserEditor({})} pagination={usersPagination} users={usersPagination.items} search={userSearch} setSearch={setUserSearch} role={userRole} setRole={setUserRole} />}
          {activePage === "settings" && <SettingsAdmin onDelete={removeSetting} onEdit={(setting) => setSettingEditor(setting)} onNew={() => setSettingEditor({})} onSaveSetting={saveSetting} onUploadAsset={uploadSettingImage} settings={settings} />}
          {activePage === "tracking" && <section className="panel full-map glass"><PanelHeading title={t("office.tracking.title")} eyebrow={t("office.eyebrow.realtimeMap")} /><AdminMap large mapTileUrl={mapTileUrl} onSelectOrder={setSelectedOrderId} orders={currentOperationOrders} riders={riders} /></section>}
          {activePage === "expenses" && <div className="panel glass"><RiderExpenseLedger office riders={riders} /></div>}
          {activePage === "reports" && <AdminReports orders={orders} reportData={reportData} riders={riders} />}
          {activePage === "profile" && <AdminProfilePage onSave={saveProfile} user={user} />}
          {!["dashboard", "orders", "notifications", "riders", "rider-detail", "collections", "finance", "expenses", "customers", "users", "settings", "tracking", "reports", "profile"].includes(activePage) && <AdminPlaceholder page={activePage} />}
        </div>
      </main>
      {selectedOrder && (
        <OrderDrawer
          onSplit={() => setSplitTarget(selectedOrder)}
          close={() => setSelectedOrderId(null)}
          onAssign={() => setAssignmentOrder(selectedOrder)}
          onDelete={() => {
            removeOrder(selectedOrder.id);
            setSelectedOrderId(null);
          }}
          onEdit={() => setOrderEditor(selectedOrder)}
          order={selectedOrder}
          riders={riders}
        />
      )}
      {assignmentOrder && (
        <AssignmentModal
          close={() => setAssignmentOrder(null)}
          onAssign={(riderId) => {
            assignRider(assignmentOrder.id, riderId);
            setAssignmentOrder(null);
          }}
          order={assignmentOrder}
          riders={riders}
        />
      )}
      {splitTarget && <SplitOrderDialog order={splitTarget} onSplit={splitOrder} close={() => setSplitTarget(null)} />}
      {orderEditor && (
        <OrderEditorModal
          close={() => setOrderEditor(null)}
          onSave={(order) => saveOrder(order).then(() => setOrderEditor(null))}
          order={orderEditor}
          riders={riders}
        />
      )}
      {riderEditor && (
        <RiderEditorModal
          close={() => setRiderEditor(null)}
          onSave={(rider) => saveRider(rider).then(() => setRiderEditor(null))}
          rider={riderEditor}
        />
      )}
      {settlementRider && (
        <RiderSettlementModal
          close={() => setSettlementRider(null)}
          onSave={(settlement) => collectRiderFees(settlementRider, settlement).then(() => setSettlementRider(null))}
          rider={settlementRider}
        />
      )}
      {financeCategoryEditor && (
        <FinanceCategoryModal
          category={financeCategoryEditor}
          close={() => setFinanceCategoryEditor(null)}
          onSave={(category) => saveFinanceCategory(category).then(() => setFinanceCategoryEditor(null))}
        />
      )}
      {commissionRuleEditor && (
        <CommissionRuleModal
          close={() => setCommissionRuleEditor(null)}
          onSave={(rule) => saveCommissionRule(rule).then(() => setCommissionRuleEditor(null))}
          riders={riders}
          rule={commissionRuleEditor}
        />
      )}
      {financeTransactionEditor && (
        <FinanceTransactionModal
          categories={financeCategories}
          close={() => setFinanceTransactionEditor(null)}
          customers={customers}
          onSave={(transaction) => saveFinanceTransaction(transaction).then(() => setFinanceTransactionEditor(null))}
          orders={orders}
          riders={riders}
          transaction={financeTransactionEditor}
          users={users}
        />
      )}
      {userEditor && <UserEditorModal close={() => setUserEditor(null)} onSave={(user) => saveUser(user).then(() => setUserEditor(null))} user={userEditor} />}
      {settingEditor && (
        <SettingEditorModal
          close={() => setSettingEditor(null)}
          onSave={(setting) => saveSetting(setting).then(() => setSettingEditor(null))}
          setting={settingEditor}
        />
      )}
    </div>
  );
}

function PanelHeading({ eyebrow, title, action, onAction }) {
  return (
    <div className="panel-heading">
      <div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2></div>
      {action && <button className="text-btn" onClick={onAction} type="button">{action}</button>}
    </div>
  );
}

function OperationalAlerts({ alerts, onOpenTracking }) {
  const { t } = useI18n();

  if (!alerts.length) {
    return (
      <div className="alert-list">
        <button className="alert-row" onClick={onOpenTracking} type="button">
          <span className="alert-icon info"><Icon name="location" size={15} /></span>
          <p><strong>{t("office.gps.operationsNormal")}</strong><small>{t("office.gps.noStaleAlerts")}</small></p>
        </button>
      </div>
    );
  }

  return (
    <div className="alert-list">
      {alerts.slice(0, 6).map((alert, index) => {
        const severity = alert.severity === "danger" ? "danger" : alert.severity === "warning" ? "warning" : "info";

        return (
          <button className="alert-row" key={`${alert.type || alert.title}-${alert.rider_id || index}`} onClick={onOpenTracking} type="button">
            <span className={`alert-icon ${severity}`}><Icon name={severity === "info" ? "bike" : "location"} size={15} /></span>
            <p><strong>{alert.title}</strong><small>{alert.message || alert.detail || t("office.gps.reviewStatus")}</small></p>
          </button>
        );
      })}
    </div>
  );
}

function ServerHealthPanel({ health, liveSocketStatus, onRefresh }) {
  const { t } = useI18n();

  if (!health) {
    return (
      <div className="server-health-panel">
        <p className="muted table-empty">{t("office.health.refreshHelp")}</p>
        <button className="btn secondary" onClick={onRefresh} type="button"><Icon name="refresh" size={16} /> {t("action.refresh")}</button>
      </div>
    );
  }

  const socket = health.socket || {};
  const firebase = health.firebase || {};
  const socketStatus = healthStatus(socket.status, t);
  const firebaseStatus = healthStatus(firebase.status, t);
  const firebaseAdmin = firebase.admin?.checks || {};
  const firebaseWeb = firebase.web?.checks || {};
  const roles = firebase.subscriptions?.by_role || {};

  return (
    <div className="server-health-panel">
      <div className="health-overview">
        <HealthSummaryCard icon="navigation" label={t("office.health.socketServer")} note={socket.live?.message || socket.url || t("office.health.noSocketUrl")} status={socketStatus} value={socket.ready ? t("office.health.ready") : socketStatus.label} />
        <HealthSummaryCard icon="bell" label={t("office.health.firebasePush")} note={t("office.health.savedDevices", { count: firebase.subscriptions?.total || 0 })} status={firebaseStatus} value={firebase.ready ? t("office.health.ready") : firebaseStatus.label} />
      </div>
      <div className="health-detail-list">
        <HealthCheckRow label={t("office.health.liveSocket")} ok={liveSocketStatus === "connected"} value={liveSocketStatus === "connected" ? t("office.health.browserConnected") : t("office.health.browserDisconnected")} />
        <HealthCheckRow label={t("office.health.endpoint")} ok={socket.live?.ok} value={socket.live?.checked ? `${socket.live?.status || t("office.health.noStatus")}${socket.live?.latency_ms !== null ? ` · ${socket.live.latency_ms}ms` : ""}` : t("office.health.notChecked")} />
        <HealthCheckRow label={t("office.health.publishConfig")} ok={socket.checks?.enabled && socket.checks?.has_url && socket.checks?.has_internal_key} value={socket.url || t("office.health.missingUrl")} />
        <HealthCheckRow label={t("office.health.authSecret")} ok={socket.checks?.has_auth_secret} value={socket.checks?.has_auth_secret ? t("office.health.configured") : t("office.health.missing")} />
        <HealthCheckRow label={t("office.health.firebaseAdmin")} ok={firebase.admin?.ready} value={healthCheckText(firebaseAdmin, ["push_enabled", "has_project_id", "has_client_email", "has_private_key"], t)} />
        <HealthCheckRow label={t("office.health.firebaseWeb")} ok={firebase.web?.ready} value={healthCheckText(firebaseWeb, ["has_api_key", "has_project_id", "has_sender_id", "has_app_id", "has_vapid_key"], t)} />
        <HealthCheckRow label={t("office.health.serviceWorker")} ok={firebase.web?.service_worker?.has_public_config} value={firebase.web?.service_worker?.url || "/firebase-messaging-sw.js"} />
        <HealthCheckRow label={t("office.health.pushDevices")} ok={(firebase.subscriptions?.total || 0) > 0} value={t("office.health.devicesByRole", { clients: roles.client || 0, riders: roles.rider || 0, office: (roles.office_admin || 0) + (roles.super_admin || 0) })} />
        <HealthCheckRow label={t("office.health.laravelCache")} ok={!health.laravel?.config_cached} value={health.laravel?.config_cached ? t("office.health.cached") : t("office.health.notCached")} warnWhenOk={false} />
      </div>
    </div>
  );
}

function HealthSummaryCard({ icon, label, value, note, status }) {
  return (
    <div className={`health-summary-card ${status.className}`}>
      <span><Icon name={icon} size={16} /></span>
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        <p>{note}</p>
      </div>
    </div>
  );
}

function HealthCheckRow({ label, ok, value, warnWhenOk = true }) {
  const { t } = useI18n();
  const good = Boolean(ok);
  const family = good ? (warnWhenOk ? "success" : "info") : "warning";

  return (
    <div className="health-check-row">
      <div>
        <strong>{label}</strong>
        <small>{value || t("office.health.noValue")}</small>
      </div>
      <span className={`status status-${family}`}><span className="status-dot" />{good ? t("office.health.ok") : t("office.health.check")}</span>
    </div>
  );
}

function healthStatus(status, t) {
  if (status === "ok") {
    return { className: "ok", label: t("office.health.ready") };
  }

  if (status === "disabled") {
    return { className: "disabled", label: t("office.health.disabled") };
  }

  return { className: "warning", label: t("office.health.check") };
}

function healthCheckText(checks, keys, t) {
  const missing = keys.filter((key) => !checks[key]);

  if (!missing.length) {
    return t("office.health.allValuesPresent");
  }

  return t("office.health.missingValues", { values: missing.map((key) => key.replaceAll("_", " ")).join(", ") });
}

function escapeMarkerText(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function riderMarkerHtml(rider) {
  return `<span>${escapeMarkerText(rider.initials)}</span>`;
}

function RiderAvatar({ className = "", rider }) {
  return rider?.profilePhotoUrl
    ? (
      <span className={`avatar rider-photo-avatar ${className}`}>
        <img alt="" src={rider.profilePhotoUrl} />
      </span>
    )
    : <span className={`avatar ${className}`}>{rider?.initials || "R"}</span>;
}

function userInitials(user) {
  return (user?.name || user?.email || "Office")
    .split(/[ @.]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function ProfileAvatar({ className = "", previewUrl = "", user }) {
  const photoUrl = previewUrl || user?.profile_photo_url;

  return photoUrl
    ? <img alt="" className={`profile-avatar ${className}`} src={photoUrl} />
    : <span className={`profile-avatar ${className}`}>{userInitials(user)}</span>;
}

function AdminProfileMenu({ canManageUsers, onLogout, onProfile, onSettings, onUsers, user }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const displayName = user?.name || t("office.profile.officeUser");
  const role = user?.role ? t(`role.${user.role}`) : t("role.office_admin");

  return (
    <div className="profile-menu">
      <button className="profile-trigger" onClick={() => setOpen((current) => !current)} type="button">
        <ProfileAvatar user={user} />
        <div><strong>{displayName}</strong><small>{role}</small></div>
      </button>
      {open && (
        <div className="profile-dropdown glass">
          <div className="profile-dropdown-head">
            <ProfileAvatar user={user} />
            <div><strong>{displayName}</strong><small>{user?.email || t("office.profile.noEmail")}</small></div>
          </div>
          <button onClick={() => { onProfile?.(); setOpen(false); }} type="button"><Icon name="user" size={15} /> {t("office.nav.profile")}</button>
          {canManageUsers && <button onClick={() => { onUsers?.(); setOpen(false); }} type="button"><Icon name="lock" size={15} /> {t("office.profile.userAccounts")}</button>}
          {canManageUsers && <button onClick={() => { onSettings?.(); setOpen(false); }} type="button"><Icon name="settings" size={15} /> {t("office.nav.settings")}</button>}
          <button className="danger" onClick={onLogout} type="button"><Icon name="close" size={15} /> {t("action.signOut")}</button>
        </div>
      )}
    </div>
  );
}

function exportOrdersCsv(orders, t) {
  const columns = [
    [t("office.field.order"), (order) => order.id],
    [t("office.field.createdAt"), (order) => order.createdAt],
    [t("office.field.createdBy"), (order) => formatOrderCreator(order, t).title],
    [t("office.field.creatorType"), (order) => formatOrderCreator(order, t).badge],
    [t("office.field.requesterPhone"), (order) => order.clientPhone],
    [t("office.field.receiver"), (order) => order.receiver],
    [t("office.field.receiverPhone"), (order) => order.receiverPhone],
    [t("office.field.pickup"), (order) => order.pickup],
    [t("office.field.deliveryAddress"), (order) => order.destination],
    [t("office.field.status"), (order) => order.status],
    [t("office.field.feeStatus"), (order) => order.paymentStatus],
    [t("common.rider"), (order) => order.riderId || t("office.common.unassigned")],
    [t("office.field.deliveryFee"), (order) => order.fee],
    [t("office.field.productCod"), (order) => (order.codEnabled ? t("common.on") : t("common.off"))],
    [t("office.field.codAmount"), (order) => order.cod || 0],
  ];
  const escapeCell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const rows = [
    columns.map(([header]) => escapeCell(header)).join(","),
    ...orders.map((order) => columns.map(([, value]) => escapeCell(value(order))).join(",")),
  ];
  const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `top-1-delivery-orders-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function financeApiFilters(filters) {
  return {
    type: filters.type,
    category_id: filters.categoryId,
    date_from: filters.dateFrom,
    date_to: filters.dateTo,
  };
}

function defaultFinanceFilters() {
  const range = currentMonthDateRange();

  return {
    type: "all",
    categoryId: "all",
    dateFrom: range.date_from,
    dateTo: range.date_to,
  };
}

function usePagination(items, resetKey, initialPageSize = 10) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(initialPageSize);

  useEffect(() => {
    setPage(1);
  }, [resetKey, pageSize]);

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(page, totalPages);

  useEffect(() => {
    if (page !== currentPage) {
      setPage(currentPage);
    }
  }, [currentPage, page]);

  const start = (currentPage - 1) * pageSize;

  return {
    from: total === 0 ? 0 : start + 1,
    items: items.slice(start, start + pageSize),
    page: currentPage,
    pageSize,
    setPage,
    setPageSize: (value) => setPageSize(Number(value)),
    to: Math.min(start + pageSize, total),
    total,
    totalPages,
  };
}

function TablePagination({ label, pagination }) {
  const { t } = useI18n();
  const pageNumbers = Array.from({ length: pagination.totalPages }, (_, index) => index + 1)
    .filter((page) => (
      page === 1 ||
      page === pagination.totalPages ||
      Math.abs(page - pagination.page) <= 1
    ));

  return (
    <div className="table-pagination">
      <span>{t("office.pagination.summary", { from: pagination.from, to: pagination.to, total: pagination.total, label })}</span>
      <div>
        <select aria-label={t("office.pagination.rowsFor", { label })} onChange={(event) => pagination.setPageSize(event.target.value)} value={pagination.pageSize}>
          {[10, 25, 50].map((size) => <option key={size} value={size}>{t("office.pagination.perPage", { count: size })}</option>)}
        </select>
        <button disabled={pagination.page <= 1} onClick={() => pagination.setPage(pagination.page - 1)} type="button"><Icon name="chevronLeft" size={15} /></button>
        {pageNumbers.map((page, index) => {
          const previous = pageNumbers[index - 1];

          return (
            <span className="page-number-wrap" key={page}>
              {previous && page - previous > 1 && <i>...</i>}
              <button className={page === pagination.page ? "active" : ""} onClick={() => pagination.setPage(page)} type="button">{page}</button>
            </span>
          );
        })}
        <button disabled={pagination.page >= pagination.totalPages} onClick={() => pagination.setPage(pagination.page + 1)} type="button"><Icon name="chevronRight" size={15} /></button>
      </div>
    </div>
  );
}

function OrderFilters({ filters, onChange, riders, today }) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const statuses = ["pending", "rider_assigned", "rider_accepted", "picked_up", "delivered", "completed", "failed", "cancelled"];
  const update = (key, value) => onChange({ ...filters, [key]: value });

  return (
    <div className="order-filter-box">
      <div className="order-filter-main">
        <div className="search-box"><Icon name="search" size={16} /><input onChange={(event) => update("search", event.target.value)} onFocus={() => setExpanded(false)} placeholder={t("office.orders.searchPlaceholder")} value={filters.search} /></div>
        <button className={`btn secondary ${expanded ? "active" : ""}`} onClick={() => setExpanded((current) => !current)} type="button">
          <Icon name="filter" size={15} /> {t("office.action.filters")}
        </button>
      </div>
      {expanded && (
        <div className="filter-toolbar order-filters">
          <select onChange={(event) => update("status", event.target.value)} value={filters.status}>
            <option value="all">{t("office.filter.allStatuses")}</option>
            {statuses.map((status) => <option key={status} value={status}>{t(`status.${status}`)}</option>)}
          </select>
          <select onChange={(event) => update("riderId", event.target.value)} value={filters.riderId}>
            <option value="all">{t("office.filter.allRiders")}</option>
            {riders.map((rider) => <option key={rider.id} value={rider.id}>{rider.name}</option>)}
          </select>
          <input aria-label={t("office.filter.dateFrom")} onChange={(event) => update("dateFrom", event.target.value)} type="date" value={filters.dateFrom} />
          <input aria-label={t("office.filter.dateTo")} onChange={(event) => update("dateTo", event.target.value)} type="date" value={filters.dateTo} />
          <button className="btn secondary" onClick={() => onChange({ ...filters, dateFrom: today, dateTo: today })} type="button">{t("office.filter.today")}</button>
        </div>
      )}
    </div>
  );
}

function OrderTable({ onDelete, onEdit, orders, riders, selectOrder }) {
  const { t } = useI18n();

  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>{t("office.field.order")}</th><th>{t("office.field.createdBy")}</th><th>{t("office.field.receiver")}</th><th>{t("office.field.route")}</th><th>{t("common.rider")}</th><th>{t("office.field.feeStatus")}</th><th>{t("office.field.status")}</th><th>{t("office.field.updated")}</th><th /></tr></thead>
        <tbody>
          {orders.map((order) => {
            const rider = riders.find((item) => item.id === order.riderId);
            const creator = formatOrderCreator(order, t);
            return (
              <tr key={order.id} onClick={() => selectOrder(order.id)}>
                <td>
                  <strong>{order.id}</strong>
                  {order.important && <span className="important-order-badge">{t("office.common.important")}</span>}
                  <small>{order.createdAt}</small>
                </td>
                <td>
                  <div className="creator-cell">
                    <CreatorSourceBadge compact type={creator.badge} />
                    <span>
                      <strong>{creator.title}</strong>
                      <small>{creator.meta}</small>
                    </span>
                  </div>
                </td>
                <td><strong>{order.receiver}</strong><small>{order.receiverPhone}</small></td>
                <td><strong>{order.pickup.split(",")[0]} -&gt; {order.destination.split(",")[0]}</strong><small>{localizedDeliveryFeeLabel(order, t)}</small></td>
                <td>{rider ? <span className="rider-cell"><RiderAvatar rider={rider} />{rider.name}</span> : <span className="muted">{t("office.common.unassigned")}</span>}</td>
                <td><StatusBadge status={order.paymentStatus} /></td>
                <td><StatusBadge status={order.status} /></td>
                <td><small>{order.updatedAt}</small></td>
                <td>
                  <div className="inline-actions">
                    <button
                      className="icon-btn small"
                      onClick={(event) => {
                        event.stopPropagation();
                        onEdit?.(order);
                      }}
                      title={t("office.action.editOrder")}
                      type="button"
                    >
                      <Icon name="settings" size={15} />
                    </button>
                    <button
                      className="icon-btn small danger"
                      onClick={(event) => {
                        event.stopPropagation();
                        if (window.confirm(t("office.confirm.deleteOrder", { id: order.id }))) {
                          onDelete?.(order.id);
                        }
                      }}
                      title={t("office.action.deleteOrder")}
                      type="button"
                    >
                      <Icon name="close" size={15} />
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {orders.length === 0 && <p className="muted table-empty">{t("office.orders.noMatches")}</p>}
    </div>
  );
}

function CurrentAddressBoard({ orders, riders = [], pendingOnly = false, selectOrder }) {
  const { t } = useI18n();
  const [view, setView] = useState("pending");
  const [search, setSearch] = useState("");
  const [riderId, setRiderId] = useState("all");
  const [status, setStatus] = useState("all");
  const query = search.trim().toLocaleLowerCase();
  const currentOrders = pendingOnly || view === "pending"
    ? orders.filter((order) => !order.riderId)
    : orders;
  const visibleOrders = currentOrders.filter((order) =>
    (riderId === "all" || (riderId === "unassigned" ? !order.riderId : String(order.riderId) === riderId)) &&
    (status === "all" || order.status === status) &&
    (!query || [
    order.id, order.client, order.clientPhone, order.creatorAccountName,
    order.creatorAccountPhone, order.creatorAccountEmail, order.pickupContact,
    order.pickupPhone, order.pickup, order.receiver, order.receiverPhone, order.destination,
  ].some((value) => String(value ?? "").toLocaleLowerCase().includes(query))));

  return (
    <div className="current-operation-board">
      <div className="current-operation-toolbar">
        <div className="search-box current-operation-search">
          <Icon name="search" size={15} />
          <input
            aria-label={t("office.orders.addressSearchPlaceholder")}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t("office.orders.addressSearchPlaceholder")}
            type="search"
            value={search}
          />
        </div>
        <select
          aria-label={t("common.rider")}
          className="current-operation-filter"
          onChange={(event) => {
            setRiderId(event.target.value);
            if (event.target.value !== "all" && event.target.value !== "unassigned") setView("all");
          }}
          value={riderId}
        >
          <option value="all">{t("office.filter.allRiders")}</option>
          <option value="unassigned">{t("office.common.unassigned")}</option>
          {riders.map((rider) => <option key={rider.id} value={rider.id}>{rider.name}</option>)}
        </select>
        <select
          aria-label={t("office.field.status")}
          className="current-operation-filter"
          onChange={(event) => setStatus(event.target.value)}
          value={status}
        >
          <option value="all">{t("office.filter.allStatuses")}</option>
          {["pending", ...activeStatuses].map((value) => <option key={value} value={value}>{t(`status.${value}`)}</option>)}
        </select>
        {!pendingOnly && <div className="segmented current-operation-toggle" role="group" aria-label={t("office.orders.currentView")}>
          <button aria-pressed={view === "pending"} className={view === "pending" ? "active" : ""} onClick={() => { setView("pending"); setRiderId("all"); }} type="button">
            {t("status.pending")}
          </button>
          <button aria-pressed={view === "all"} className={view === "all" ? "active" : ""} onClick={() => setView("all")} type="button">
            {t("office.action.showAll")}
          </button>
        </div>}
      </div>
      <div className="table-wrap">
        <table>
        <thead>
          <tr>
            <th>{t("office.field.order")}</th>
            <th>{t("office.field.createdBy")}</th>
            <th>{t("office.field.pickupAddress")}</th>
            <th>{t("office.field.shippingAddress")}</th>
            <th>{t("office.field.status")}</th>
          </tr>
        </thead>
        <tbody>
          {visibleOrders.map((order) => {
            const creator = formatOrderCreator(order, t);
            return (
            <tr key={order.id} onClick={() => selectOrder(order.id)}>
              <td><strong>{order.id}</strong><small>{order.createdAt}</small></td>
              <td>
                <div className="creator-cell">
                  <CreatorSourceBadge compact type={creator.badge} />
                  <span>
                    <strong>{creator.title}</strong>
                    <small>{creator.meta}</small>
                  </span>
                </div>
              </td>
              <td><strong>{order.pickupContact}</strong><small>{order.pickup}</small></td>
              <td><strong>{order.receiver}</strong><small>{order.destination}</small></td>
              <td><StatusBadge status={order.status} /></td>
            </tr>
            );
          })}
          {visibleOrders.length === 0 && (
            <tr>
              <td colSpan="5"><span className="muted">{t(query || riderId !== "all" || status !== "all" ? "office.orders.noMatches" : pendingOnly || view === "pending" ? "office.orders.noPendingOrders" : "office.orders.noActiveAddresses")}</span></td>
            </tr>
          )}
        </tbody>
        </table>
      </div>
    </div>
  );
}

function RiderSummary({ riders }) {
  return <div className="rider-summary">{riders.slice(0, 4).map((rider) => <div key={rider.id}><RiderAvatar rider={rider} /><p><strong>{rider.name}</strong><small>{rider.area} - {rider.lastSeen}</small></p><StatusBadge status={rider.status} /></div>)}</div>;
}

function RidersAdmin({ filters, onDelete, onEdit, onFilterChange, onNew, onView, pagination, riders }) {
  const { t } = useI18n();
  const update = (key, value) => onFilterChange({ ...filters, [key]: value });

  return (
    <section className="panel glass">
      <div className="panel-heading">
        <div><p className="eyebrow">{t("office.eyebrow.teamManagement")}</p><h2>{t("office.nav.riders")}</h2></div>
        <button className="btn primary" onClick={onNew} type="button"><Icon name="plus" size={16} /> {t("office.action.addRider")}</button>
      </div>
      <div className="filter-toolbar compact">
        <div className="search-box"><Icon name="search" size={16} /><input onChange={(event) => update("search", event.target.value)} placeholder={t("office.riders.searchPlaceholder")} value={filters.search} /></div>
        <select onChange={(event) => update("status", event.target.value)} value={filters.status}>
          <option value="all">{t("office.filter.allAvailability")}</option>
          {["available", "busy", "online", "offline", "on_break"].map((status) => <option key={status} value={status}>{t(`status.${status}`)}</option>)}
        </select>
      </div>
      <div className="table-wrap"><table><thead><tr><th>{t("common.rider")}</th><th>{t("office.field.status")}</th><th>{t("office.field.activeOrders")}</th><th>{t("office.field.currentArea")}</th><th>{t("office.field.lastGpsUpdate")}</th><th /></tr></thead><tbody>
        {riders.map((rider) => (
          <tr key={rider.id}>
            <td><span className="rider-cell"><RiderAvatar rider={rider} /><span><strong>{rider.name}</strong><small>{rider.phone}</small></span></span></td>
            <td><StatusBadge status={rider.status} /></td>
            <td>{rider.activeOrders}</td>
            <td>{rider.area}</td>
            <td>{rider.lastSeen}</td>
            <td>
              <div className="inline-actions">
                <button className="icon-btn small" onClick={() => onView(rider)} title={t("office.action.viewRiderDetail")} type="button"><Icon name="mapPin" size={15} /></button>
                <button className="icon-btn small" onClick={() => onEdit(rider)} title={t("office.action.editRider")} type="button"><Icon name="settings" size={15} /></button>
                <button
                  className="icon-btn small danger"
                  onClick={() => window.confirm(t("office.confirm.deleteNamed", { name: rider.name })) && onDelete(rider.id)}
                  title={t("office.action.deleteRider")}
                  type="button"
                >
                  <Icon name="close" size={15} />
                </button>
              </div>
            </td>
          </tr>
        ))}
      </tbody></table></div>
      <TablePagination label={t("office.nav.riders")} pagination={pagination} />
    </section>
  );
}

function RiderDetailPage({ mapTileUrl, onBack, onCollect, onEdit, onOpenOrder, orders, rider }) {
  const { t } = useI18n();

  if (!rider) {
    return (
      <section className="panel placeholder admin-placeholder glass">
        <span><Icon name="bike" size={23} /></span>
        <h2>{t("office.riderDetail.noSelection")}</h2>
        <button className="btn secondary" onClick={onBack} type="button">{t("office.action.backToRiders")}</button>
      </section>
    );
  }

  const assignedOrders = orders.filter((order) => (
    order.riderId === rider.id || String(order.riderApiId || "") === String(rider._apiId || "")
  ));
  const location = rider.currentLocation;
  const freshness = locationFreshness(rider);

  return (
    <section className="rider-detail-page">
      <div className="panel glass">
        <div className="panel-heading">
          <div>
            <p className="eyebrow">{t("office.eyebrow.riderDetail")}</p>
            <h2>{rider.name}</h2>
          </div>
          <div className="row-actions">
            <button className="btn secondary" onClick={onBack} type="button"><Icon name="chevronLeft" size={15} /> {t("action.back")}</button>
            <button className="btn secondary" onClick={() => onEdit(rider)} type="button"><Icon name="settings" size={15} /> {t("action.edit")}</button>
            <button className="btn primary" disabled={Number(rider.cashHeld || 0) <= 0} onClick={() => onCollect(rider)} type="button"><Icon name="wallet" size={15} /> {t("office.action.collect")}</button>
          </div>
        </div>
        <div className="rider-detail-hero">
          <RiderAvatar className="large" rider={rider} />
          <div>
            <strong>{rider.name}</strong>
            <small>{rider.phone || t("office.common.noPhone")} · {rider.vehicle || t("office.riderDetail.vehicleUnavailable")}</small>
          </div>
          <StatusBadge status={rider.status} />
        </div>
      </div>

      <section className="metrics-grid">
        <article className="metric-card glass"><span><Icon name="box" size={17} /></span><small>{t("office.field.activeOrders")}</small><strong>{assignedOrders.length}</strong><p>{t("office.riderDetail.currentOrders")}</p></article>
        <article className="metric-card glass"><span><Icon name="wallet" size={17} /></span><small>{t("office.dashboard.cashHeld")}</small><strong>{money(rider.cashHeld)}</strong><p>{t("office.riderDetail.pendingSettlement")}</p></article>
        <article className="metric-card glass"><span><Icon name="location" size={17} /></span><small>{t("office.riderDetail.gpsStatus")}</small><strong>{t(`office.gps.freshness.${freshness}`)}</strong><p>{locationAgeLabel(location?.recordedAt, t)}</p></article>
        <article className="metric-card glass"><span><Icon name="navigation" size={17} /></span><small>{t("office.field.area")}</small><strong>{rider.area}</strong><p>{location?.speed ? t("office.riderDetail.speed", { speed: Math.round(location.speed) }) : t("office.riderDetail.latestArea")}</p></article>
      </section>

      <section className="rider-detail-grid">
        <div className="panel glass rider-detail-map-panel">
          <PanelHeading title={t("office.riderDetail.currentPosition")} eyebrow={t("office.eyebrow.liveMap")} />
          <RiderDetailMap mapTileUrl={mapTileUrl} rider={rider} />
        </div>
        <div className="panel glass">
          <PanelHeading title={t("office.riderDetail.liveInformation")} eyebrow={t("office.eyebrow.gpsOperations")} />
          <div className="detail-list">
            <div className="detail-row"><span>{t("office.field.lastGpsUpdate")}</span><strong>{locationAgeLabel(location?.recordedAt, t)}</strong></div>
            <div className="detail-row"><span>{t("office.field.recordedAt")}</span><strong>{location?.recordedAtLabel || t("office.gps.noUpdate")}</strong></div>
            <div className="detail-row"><span>{t("office.field.accuracy")}</span><strong>{location?.accuracy ? `${Math.round(location.accuracy)}m` : t("office.common.unknown")}</strong></div>
            <div className="detail-row"><span>{t("office.field.battery")}</span><strong>{location?.batteryPercent ?? t("office.common.unknown")}</strong></div>
            <div className="detail-row"><span>{t("office.field.coordinates")}</span><strong>{location ? `${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)}` : t("office.common.unavailable")}</strong></div>
            <div className="detail-row"><span>{t("office.field.email")}</span><strong>{rider.email || t("office.profile.noEmail")}</strong></div>
          </div>
        </div>
      </section>

      <div className="panel glass">
        <PanelHeading title={t("office.riderDetail.currentOrders")} eyebrow={t("office.eyebrow.assignedWork")} />
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("office.field.order")}</th><th>{t("office.field.pickup")}</th><th>{t("office.field.receiver")}</th><th>{t("office.field.status")}</th><th>{t("office.field.fee")}</th></tr></thead>
            <tbody>
              {assignedOrders.map((order) => (
                <tr key={order.id} onClick={() => onOpenOrder(order.id)}>
                  <td><strong>{order.id}</strong><small>{order.createdAt}</small></td>
                  <td><strong>{order.pickupContact}</strong><small>{order.pickup}</small></td>
                  <td><strong>{order.receiver}</strong><small>{order.destination}</small></td>
                  <td><StatusBadge status={order.status} /></td>
                  <td>{localizedDeliveryFeeLabel(order, t)}</td>
                </tr>
              ))}
              {assignedOrders.length === 0 && (
                <tr><td colSpan="5"><span className="muted">{t("office.riderDetail.noOrders")}</span></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function RiderDetailMap({ mapTileUrl, rider }) {
  const { t } = useI18n();
  const mapNodeRef = useRef(null);
  const mapRef = useRef(null);
  const markerLayerRef = useRef(null);
  const location = rider.currentLocation;
  const hasLocation = Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude);

  useEffect(() => {
    if (!mapNodeRef.current || mapRef.current) {
      return undefined;
    }

    const map = L.map(mapNodeRef.current, {
      attributionControl: true,
      zoomControl: true,
    }).setView([16.8409, 96.1735], 12);

    L.tileLayer(mapTileUrl, {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    markerLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    window.setTimeout(() => map.invalidateSize(), 0);
    const resizeObserver = new ResizeObserver(() => map.invalidateSize());
    resizeObserver.observe(mapNodeRef.current);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      markerLayerRef.current = null;
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const markerLayer = markerLayerRef.current;

    if (!map || !markerLayer) {
      return;
    }

    markerLayer.clearLayers();

    if (hasLocation) {
      const freshness = locationFreshness(rider);
      const point = [location.latitude, location.longitude];
      const marker = L.marker(point, {
        icon: L.divIcon({
          className: `rider-map-marker ${freshness} selected`,
          html: riderMarkerHtml(rider),
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      });

      marker.bindTooltip(`${rider.name} - ${locationAgeLabel(location.recordedAt, t)}`, {
        direction: "top",
        offset: [0, -14],
        opacity: 0.94,
      });
      marker.addTo(markerLayer);
      map.setView(point, 16);
    }

    window.setTimeout(() => map.invalidateSize(), 0);
  }, [hasLocation, location?.latitude, location?.longitude, location?.recordedAt, rider, t]);

  return (
    <div className="rider-detail-map">
      <div className="admin-map-canvas" ref={mapNodeRef} />
      {!hasLocation && <p className="map-empty">{t("office.gps.noCurrentLocation")}</p>}
      <div className="map-legend">
        <span><i className="fresh" /> {t("office.gps.freshness.fresh")}</span>
        <span><i className="warning" /> {t("office.gps.warningRange")}</span>
        <span><i className="stale" /> {t("office.gps.freshness.stale")}</span>
      </div>
    </div>
  );
}

function RiderCollectionsAdmin({ filters, onCollect, onFilterChange, pagination, riders, totalCashHeld }) {
  const { t } = useI18n();
  const update = (key, value) => onFilterChange({ ...filters, [key]: value });

  return (
    <section className="panel glass">
      <div className="panel-heading">
        <div><p className="eyebrow">{t("office.eyebrow.operationsProcess")}</p><h2>{t("office.collections.title")}</h2></div>
        <strong>{t("office.collections.heldAmount", { amount: money(totalCashHeld) })}</strong>
      </div>
      <div className="filter-toolbar compact">
        <div className="search-box"><Icon name="search" size={16} /><input onChange={(event) => update("search", event.target.value)} placeholder={t("office.riders.searchPlaceholder")} value={filters.search} /></div>
        <select onChange={(event) => update("holding", event.target.value)} value={filters.holding}>
          <option value="positive">{t("office.collections.holdingFees")}</option>
          <option value="all">{t("office.filter.allRiders")}</option>
        </select>
      </div>
      <div className="table-wrap"><table><thead><tr><th>{t("common.rider")}</th><th>{t("office.field.status")}</th><th>{t("office.field.currentArea")}</th><th>{t("office.field.activeOrders")}</th><th>{t("office.collections.feesHeld")}</th><th /></tr></thead><tbody>
        {riders.map((rider) => (
          <tr key={rider.id}>
            <td><span className="rider-cell"><RiderAvatar rider={rider} /><span><strong>{rider.name}</strong><small>{rider.phone}</small></span></span></td>
            <td><StatusBadge status={rider.status} /></td>
            <td>{rider.area}</td>
            <td>{rider.activeOrders}</td>
            <td><strong>{money(rider.cashHeld)}</strong></td>
            <td>
              <button className="btn secondary" disabled={Number(rider.cashHeld || 0) <= 0} onClick={() => onCollect(rider)} type="button">
                <Icon name="wallet" size={15} /> {t("office.action.collect")}
              </button>
            </td>
          </tr>
        ))}
        {riders.length === 0 && (
          <tr>
            <td colSpan="6"><span className="muted">{t("office.collections.noMatches")}</span></td>
          </tr>
        )}
      </tbody></table></div>
      <TablePagination label={t("office.nav.riders")} pagination={pagination} />
    </section>
  );
}

function FinanceAdmin({ categories, commissionRules, customers, onCollect, onDeleteCategory, onDeleteCommissionRule, onDeleteTransaction, onEditCategory, onEditCommissionRule, onEditTransaction, onNewCategory, onNewCommissionRule, onNewTransaction, onRefresh, orders, riders, summary, transactions, users }) {
  const { t } = useI18n();
  const [tab, setTab] = useState("overview");
  const [filters, setFilters] = useState(defaultFinanceFilters);
  const filteredTransactions = useMemo(
    () => transactions.filter((transaction) => (
      (filters.type === "all" || transaction.type === filters.type) &&
      (filters.categoryId === "all" || String(transaction.categoryId) === String(filters.categoryId)) &&
      (!filters.dateFrom || transaction.transactionDate >= filters.dateFrom) &&
      (!filters.dateTo || transaction.transactionDate <= filters.dateTo)
    )),
    [filters, transactions],
  );
  const pagination = usePagination(
    filteredTransactions,
    `finance:${filters.type}|${filters.categoryId}|${filters.dateFrom}|${filters.dateTo}`,
  );
  const financeTrendRows = useMemo(() => buildFinanceTrendRows(filteredTransactions), [filteredTransactions]);
  const totalIncome = summary?.totals?.income ?? transactions.filter((item) => item.type === "income").reduce((total, item) => total + Number(item.amount || 0), 0);
  const totalExpense = summary?.totals?.expense ?? transactions.filter((item) => item.type === "expense").reduce((total, item) => total + Number(item.amount || 0), 0);
  const totalCashHeld = riders.reduce((total, rider) => total + Number(rider.cashHeld || 0), 0);
  const update = (key, value) => setFilters((current) => ({ ...current, [key]: value }));
  const resetFilters = () => {
    const nextFilters = defaultFinanceFilters();
    setFilters(nextFilters);
    onRefresh?.(financeApiFilters(nextFilters));
  };
  const refreshWithFilters = () => onRefresh?.(financeApiFilters(filters));

  return (
    <section className="reports-layout finance-page">
      <div className="finance-tabs">
        {[
          ["overview", t("office.finance.overview")],
          ["transactions", t("office.finance.transactions")],
          ["categories", t("office.finance.categories")],
          ["commissions", t("office.finance.commissions")],
        ].map(([value, label]) => (
          <button className={tab === value ? "active" : ""} key={value} onClick={() => setTab(value)} type="button">{label}</button>
        ))}
      </div>
      <div className="panel glass finance-filter-panel">
        <PanelHeading title={t("office.finance.filters")} eyebrow={t("office.eyebrow.reportFilters")} />
        <div className="filter-toolbar finance-report-filters">
          <select onChange={(event) => update("type", event.target.value)} value={filters.type}>
            <option value="all">{t("office.filter.allTypes")}</option>
            <option value="income">{t("status.income")}</option>
            <option value="expense">{t("status.expense")}</option>
          </select>
          <select onChange={(event) => update("categoryId", event.target.value)} value={filters.categoryId}>
            <option value="all">{t("office.filter.allCategories")}</option>
            {categories.map((category) => <option key={category.id} value={category._apiId}>{category.name}</option>)}
          </select>
          <input aria-label={t("office.finance.dateFrom")} onChange={(event) => update("dateFrom", event.target.value)} type="date" value={filters.dateFrom} />
          <input aria-label={t("office.finance.dateTo")} onChange={(event) => update("dateTo", event.target.value)} type="date" value={filters.dateTo} />
          <button className="btn primary" onClick={refreshWithFilters} type="button"><Icon name="filter" size={15} /> {t("office.action.apply")}</button>
          <button className="btn secondary" onClick={resetFilters} type="button">{t("office.action.reset")}</button>
        </div>
      </div>

      {tab === "overview" && (
        <>
          <section className="metrics-grid">
            <article className="metric-card glass"><span><Icon name="wallet" size={17} /></span><small>{t("office.finance.totalIncome")}</small><strong>{money(totalIncome)}</strong><p>{t("office.finance.incomeRecognition")}</p></article>
            <article className="metric-card glass"><span><Icon name="card" size={17} /></span><small>{t("office.finance.totalExpenses")}</small><strong>{money(totalExpense)}</strong><p>{t("office.finance.expenseRecords")}</p></article>
            <article className="metric-card glass"><span><Icon name="chart" size={17} /></span><small>{t("office.finance.netResult")}</small><strong>{money(totalIncome - totalExpense)}</strong><p>{t("office.finance.incomeMinusExpenses")}</p></article>
            <article className="metric-card glass"><span><Icon name="bike" size={17} /></span><small>{t("office.finance.riderCashHeld")}</small><strong>{money(totalCashHeld)}</strong><p>{t("office.finance.notCompanyIncome")}</p></article>
          </section>
          <section className="finance-overview-grid">
            <FinanceTrendChart rows={financeTrendRows} />
            <div className="panel glass">
              <PanelHeading title={t("office.finance.riderCashPending")} eyebrow={t("office.eyebrow.settlements")} />
              <FinanceRiderCashList onCollect={onCollect} riders={riders} />
            </div>
          </section>
        </>
      )}

      {tab === "transactions" && (
        <div className="panel glass">
          <div className="panel-heading">
            <div><p className="eyebrow">{t("office.finance.transactions")}</p><h2>{t("office.finance.incomeExpenses")}</h2></div>
            <div className="row-actions">
              <button className="btn primary" onClick={onNewTransaction} type="button"><Icon name="plus" size={15} /> {t("office.action.addTransaction")}</button>
            </div>
          </div>
          <FinanceTransactionTable onDelete={onDeleteTransaction} onEdit={onEditTransaction} transactions={pagination.items} />
          <TablePagination label={t("office.finance.transactions")} pagination={pagination} />
        </div>
      )}

      {tab === "categories" && (
        <div className="panel glass">
          <PanelHeading title={t("office.finance.categories")} eyebrow={t("office.eyebrow.categorySetup")} action={t("office.action.addCategory")} onAction={onNewCategory} />
          <FinanceCategoryTable categories={categories} onDelete={onDeleteCategory} onEdit={onEditCategory} />
        </div>
      )}

      {tab === "commissions" && (
        <div className="panel glass">
          <PanelHeading title={t("office.finance.commissionRules")} eyebrow={t("office.eyebrow.riderCommission")} action={t("office.action.addRule")} onAction={onNewCommissionRule} />
          <CommissionRuleTable onDelete={onDeleteCommissionRule} onEdit={onEditCommissionRule} rules={commissionRules} />
        </div>
      )}

    </section>
  );
}

function buildFinanceTrendRows(transactions) {
  const grouped = new Map();

  transactions.forEach((transaction) => {
    const date = transaction.transactionDate || "No date";
    const current = grouped.get(date) || {
      date,
      income: 0,
      expense: 0,
      net: 0,
    };
    const amount = Number(transaction.amount || 0);

    if (transaction.type === "income") {
      current.income += amount;
    } else if (transaction.type === "expense") {
      current.expense += amount;
    }

    current.net = current.income - current.expense;
    grouped.set(date, current);
  });

  return Array.from(grouped.values())
    .sort((left, right) => String(left.date).localeCompare(String(right.date)));
}

function FinanceTrendChart({ rows }) {
  const { locale, t } = useI18n();
  const width = 760;
  const height = 260;
  const padding = { top: 20, right: 22, bottom: 34, left: 54 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const values = rows.flatMap((row) => [row.income, row.expense, row.net]);
  const maxValue = Math.max(0, ...values);
  const minValue = Math.min(0, ...values);
  const range = maxValue - minValue || 1;
  const xFor = (index) => padding.left + (rows.length <= 1 ? plotWidth / 2 : (index / (rows.length - 1)) * plotWidth);
  const yFor = (value) => padding.top + ((maxValue - value) / range) * plotHeight;
  const pathFor = (key) => rows
    .map((row, index) => `${index === 0 ? "M" : "L"} ${xFor(index).toFixed(2)} ${yFor(row[key]).toFixed(2)}`)
    .join(" ");
  const zeroY = yFor(0);
  const firstLabel = rows[0]?.date ? shortDateLabel(rows[0].date, locale, t) : "";
  const lastLabel = rows.at(-1)?.date ? shortDateLabel(rows.at(-1).date, locale, t) : "";
  const series = [
    ["income", t("status.income"), "#087f74"],
    ["expense", t("status.expense"), "#c53f3f"],
    ["net", t("office.finance.net"), "#2874bc"],
  ];

  return (
    <div className="panel glass finance-chart-panel">
      <PanelHeading title={t("office.finance.trend")} eyebrow={t("office.eyebrow.overviewReport")} />
      {rows.length === 0 ? (
        <p className="muted">{t("office.finance.noRangeData")}</p>
      ) : (
        <>
          <div className="finance-chart-legend">
            {series.map(([key, label, color]) => (
              <span key={key}><i style={{ background: color }} />{label}</span>
            ))}
          </div>
          <div className="finance-line-chart">
            <svg aria-label={t("office.finance.chartLabel")} preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`}>
              <line className="chart-grid-line" x1={padding.left} x2={width - padding.right} y1={padding.top} y2={padding.top} />
              <line className="chart-grid-line" x1={padding.left} x2={width - padding.right} y1={zeroY} y2={zeroY} />
              <line className="chart-grid-line" x1={padding.left} x2={width - padding.right} y1={height - padding.bottom} y2={height - padding.bottom} />
              <text className="chart-axis-label" x={padding.left - 10} y={padding.top + 4} textAnchor="end">{compactMoney(maxValue)}</text>
              <text className="chart-axis-label" x={padding.left - 10} y={zeroY + 4} textAnchor="end">{compactMoney(0)}</text>
              <text className="chart-axis-label" x={padding.left - 10} y={height - padding.bottom + 4} textAnchor="end">{compactMoney(minValue)}</text>
              <text className="chart-axis-label" x={padding.left} y={height - 9}>{firstLabel}</text>
              <text className="chart-axis-label" x={width - padding.right} y={height - 9} textAnchor="end">{lastLabel}</text>
              {series.map(([key, , color]) => (
                <path className="finance-chart-line" d={pathFor(key)} key={key} stroke={color} />
              ))}
              {rows.map((row, index) => (
                <g key={row.date}>
                  {series.map(([key, , color]) => (
                    <circle className="finance-chart-point" cx={xFor(index)} cy={yFor(row[key])} fill={color} key={key} r="3.4" />
                  ))}
                </g>
              ))}
            </svg>
          </div>
        </>
      )}
    </div>
  );
}

function shortDateLabel(value, locale, t) {
  if (!value || value === "No date") {
    return value ? t("office.common.noDate") : "";
  }

  const date = new Date(`${value}T00:00:00`);

  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleDateString(locale === "my" ? "my-MM" : "en-US", { month: "short", day: "numeric" });
}

function compactMoney(value) {
  const amount = Number(value || 0);

  if (Math.abs(amount) >= 1000) {
    return `${Math.round(amount / 1000)}k`;
  }

  return String(Math.round(amount));
}

function FinanceTransactionTable({ onDelete, onEdit, transactions }) {
  const { t } = useI18n();

  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>{t("office.field.date")}</th><th>{t("office.field.type")}</th><th>{t("office.field.category")}</th><th>{t("office.field.reference")}</th><th>{t("office.field.method")}</th><th>{t("office.field.amount")}</th><th /></tr></thead>
        <tbody>
          {transactions.map((transaction) => (
            <tr key={transaction.id}>
              <td><strong>{transaction.transactionDate || t("office.common.noDate")}</strong><small>{transaction.createdAt}</small></td>
              <td><StatusBadge status={transaction.type} /></td>
              <td><strong>{transaction.categoryName || t("office.common.uncategorized")}</strong><small>{transaction.description || t("office.common.noDescription")}</small></td>
              <td><strong>{transaction.riderName || transaction.orderCode || transaction.customerName || transaction.clientName || t("office.common.manual")}</strong><small>{transaction.orderCode || transaction.referenceType || ""}</small></td>
              <td>{t(`office.paymentMethod.${transaction.paymentMethod}`)}</td>
              <td><strong>{money(transaction.amount)}</strong></td>
              <td><CrudActions label={transaction.id} onDelete={() => onDelete(transaction.id)} onEdit={() => onEdit(transaction)} /></td>
            </tr>
          ))}
          {transactions.length === 0 && (
            <tr><td colSpan="7"><span className="muted">{t("office.finance.noTransactions")}</span></td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function FinanceCategoryTable({ categories, onDelete, onEdit }) {
  const { t } = useI18n();

  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>{t("office.field.name")}</th><th>{t("office.field.type")}</th><th>{t("office.field.status")}</th><th>{t("office.field.description")}</th><th /></tr></thead>
        <tbody>
          {categories.map((category) => (
            <tr key={category.id}>
              <td><strong>{category.name}</strong></td>
              <td><StatusBadge status={category.type} /></td>
              <td><StatusBadge status={category.isActive ? "active" : "inactive"} /></td>
              <td>{category.description || <span className="muted">{t("office.common.noDescription")}</span>}</td>
              <td><CrudActions label={category.name} onDelete={() => onDelete(category.id)} onEdit={() => onEdit(category)} /></td>
            </tr>
          ))}
          {categories.length === 0 && (
            <tr><td colSpan="5"><span className="muted">{t("office.finance.noCategories")}</span></td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function CommissionRuleTable({ onDelete, onEdit, rules }) {
  const { t } = useI18n();

  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>{t("office.field.name")}</th><th>{t("office.field.scope")}</th><th>{t("office.field.type")}</th><th>{t("office.field.fixed")}</th><th>{t("office.field.percent")}</th><th>{t("office.field.status")}</th><th /></tr></thead>
        <tbody>
          {rules.map((rule) => (
            <tr key={rule.id}>
              <td><strong>{rule.name}</strong></td>
              <td>{rule.riderName || t("office.filter.allRiders")}</td>
              <td><StatusBadge status={rule.type} /></td>
              <td>{money(rule.fixedAmount)}</td>
              <td>{Number(rule.percentage || 0)}%</td>
              <td><StatusBadge status={rule.isActive ? "active" : "inactive"} /></td>
              <td><CrudActions label={rule.name} onDelete={() => onDelete(rule.id)} onEdit={() => onEdit(rule)} /></td>
            </tr>
          ))}
          {rules.length === 0 && (
            <tr><td colSpan="7"><span className="muted">{t("office.finance.noRules")}</span></td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function FinanceRiderCashList({ onCollect, riders }) {
  const { t } = useI18n();
  const holdingRiders = riders
    .filter((rider) => Number(rider.cashHeld || 0) > 0)
    .sort((a, b) => Number(b.cashHeld || 0) - Number(a.cashHeld || 0))
    .slice(0, 8);

  if (!holdingRiders.length) {
    return <p className="muted">{t("office.finance.noRiderCash")}</p>;
  }

  return (
    <div className="alert-list">
      {holdingRiders.map((rider) => (
        <button className="alert-row" key={rider.id} onClick={() => onCollect(rider)} type="button">
          <span className="alert-icon info"><Icon name="wallet" size={15} /></span>
          <p><strong>{rider.name}</strong><small>{t("office.finance.pendingSettlementAmount", { amount: money(rider.cashHeld) })}</small></p>
        </button>
      ))}
    </div>
  );
}

function UsersAdmin({ onDelete, onEdit, onNew, pagination, users, search, setSearch, role, setRole }) {
  const { t } = useI18n();

  return (
    <section className="panel glass">
      <div className="panel-heading">
        <div><p className="eyebrow">{t("office.eyebrow.accessControl")}</p><h2>{t("office.nav.users")}</h2></div>
        <button className="btn primary" onClick={onNew} type="button"><Icon name="plus" size={16} /> {t("office.action.addUser")}</button>
      </div>
      <p className="muted">{t("office.users.accessHelp")}</p>
      <div className="filter-toolbar compact">
        <div className="search-box"><Icon name="search" size={15} /><input aria-label={t("office.users.search")} placeholder={t("office.users.search")} onChange={(event) => setSearch(event.target.value)} value={search} type="search" /></div>
        <select aria-label={t("office.field.role")} onChange={(event) => setRole(event.target.value)} value={role}>
          <option value="office">{t("office.users.officeAccounts")}</option>
          <option value="all">{t("office.users.allAccounts")}</option>
          {["super_admin", "manager", "office_staff", "office_admin", "client", "rider"].map((value) => <option key={value} value={value}>{t(`role.${value}`)}</option>)}
        </select>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>{t("office.field.user")}</th><th>{t("office.field.phone")}</th><th>{t("office.field.role")}</th><th>{t("office.field.created")}</th><th /></tr></thead>
          <tbody>
            {users.map((user) => (
              <tr key={user.id}>
                <td><strong>{user.name}</strong><small>{user.email}</small></td>
                <td>{user.phone}</td>
                <td><span className="status-badge info">{t(`role.${user.role}`)}</span></td>
                <td>{user.createdAt}</td>
                <td><CrudActions label={user.name} onDelete={() => onDelete(user.id)} onEdit={() => onEdit(user)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!users.length && <p className="muted table-empty">{t("office.users.noMatches")}</p>}
      <TablePagination label={t("office.nav.users")} pagination={pagination} />
    </section>
  );
}

function CustomersShopsAdmin({ customers, onDeleteCustomer, onDeleteShop, onEditCustomer, onEditShop, onNewCustomer, onNewShop, shops }) {
  const { t } = useI18n();

  return (
    <section className="management-grid">
      <div className="panel glass">
        <div className="panel-heading">
          <div><p className="eyebrow">{t("office.eyebrow.clientData")}</p><h2>{t("office.customers.clients")}</h2></div>
          <button className="btn primary" onClick={onNewCustomer} type="button"><Icon name="plus" size={16} /> {t("office.action.addClient")}</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("common.client")}</th><th>{t("office.field.type")}</th><th>{t("office.field.address")}</th><th>{t("office.nav.orders")}</th><th /></tr></thead>
            <tbody>
              {customers.map((customer) => (
                <tr key={customer.id}>
                  <td><strong>{customer.name}</strong><small>{customer.phone}</small></td>
                  <td><StatusBadge status={customer.type} /></td>
                  <td>{customer.address || <span className="muted">{t("office.customers.noSavedAddress")}</span>}</td>
                  <td>{customer.ordersCount}</td>
                  <td><CrudActions label={customer.name} onDelete={() => onDeleteCustomer(customer.id)} onEdit={() => onEditCustomer(customer)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="panel glass">
        <div className="panel-heading">
          <div><p className="eyebrow">{t("office.eyebrow.pickupData")}</p><h2>{t("office.customers.pickupAddresses")}</h2></div>
          <button className="btn primary" onClick={onNewShop} type="button"><Icon name="plus" size={16} /> {t("action.addPickup")}</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("office.field.pickupName")}</th><th>{t("office.field.ownerClient")}</th><th>{t("office.field.status")}</th><th>{t("office.nav.orders")}</th><th /></tr></thead>
            <tbody>
              {shops.map((shop) => (
                <tr key={shop.id}>
                  <td><strong>{shop.name}</strong><small>{shop.phone}</small></td>
                  <td>{shop.customerName || <span className="muted">{t("office.customers.noOwner")}</span>}</td>
                  <td>{shop.isDefault ? <StatusBadge status="default" /> : <StatusBadge status={shop.status} />}</td>
                  <td>{shop.ordersCount}</td>
                  <td><CrudActions label={shop.name} onDelete={() => onDeleteShop(shop.id)} onEdit={() => onEditShop(shop)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function SettingsAdmin({ onDelete, onEdit, onNew, onSaveSetting, onUploadAsset, settings }) {
  const { t } = useI18n();
  const [filters, setFilters] = useState({ search: "", group: "all" });
  const groups = useMemo(
    () => [...new Set(settings.map((setting) => setting.group || "general"))].sort(),
    [settings],
  );
  const filteredSettings = useMemo(
    () => settings.filter((setting) => {
      const searchText = `${setting.key} ${setting.group} ${formatSettingValue(setting.value)} ${setting.description || ""}`.toLowerCase();

      return (
        (!filters.search || searchText.includes(filters.search.toLowerCase())) &&
        (filters.group === "all" || setting.group === filters.group)
      );
    }),
    [filters, settings],
  );
  const update = (key, value) => setFilters((current) => ({ ...current, [key]: value }));

  return (
    <section className="reports-layout">
      <SettingBrandIdentity onSave={onSaveSetting} onUpload={onUploadAsset} settings={settings} />
      <div className="panel glass">
        <div className="panel-heading">
          <div><p className="eyebrow">{t("office.eyebrow.systemConfiguration")}</p><h2>{t("office.nav.settings")}</h2></div>
          <button className="btn primary" onClick={onNew} type="button"><Icon name="plus" size={16} /> {t("office.action.addSetting")}</button>
        </div>
        <div className="filter-toolbar compact">
          <div className="search-box"><Icon name="search" size={16} /><input onChange={(event) => update("search", event.target.value)} placeholder={t("office.settings.searchPlaceholder")} value={filters.search} /></div>
          <select onChange={(event) => update("group", event.target.value)} value={filters.group}>
            <option value="all">{t("office.filter.allGroups")}</option>
            {groups.map((group) => <option key={group} value={group}>{group}</option>)}
          </select>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("office.field.key")}</th><th>{t("office.field.value")}</th><th>{t("office.field.group")}</th><th>{t("office.field.description")}</th><th /></tr></thead>
            <tbody>
              {filteredSettings.map((setting) => (
                <tr key={setting._apiId || setting.key}>
                  <td><strong>{setting.key}</strong></td>
                  <td>{formatSettingValue(setting.value)}</td>
                  <td>{setting.group}</td>
                  <td>{setting.description || <span className="muted">{t("office.common.noDescription")}</span>}</td>
                  <td><CrudActions label={setting.key} onDelete={() => onDelete(setting.id)} onEdit={() => onEdit(setting)} /></td>
                </tr>
              ))}
              {filteredSettings.length === 0 && (
                <tr>
                  <td colSpan="5">
                    <span className="muted">
                      {settings.length === 0
                        ? t("office.settings.noneYet")
                        : t("office.settings.noMatches")}
                    </span>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function SettingBrandIdentity({ onSave, onUpload, settings }) {
  const { t } = useI18n();
  const [saving, setSaving] = useState("");
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const settingFor = (key) => settings.find((setting) => setting.key === key);
  const valueFor = (key) => settingFor(key)?.value || "";
  const brandColor = settingFor("brand_color")?.value || "#087f74";
  const saveValue = async (key, value) => {
    const existing = settingFor(key);
    const descriptions = {
      brand_color: t("office.settings.defaultBrandDescription"),
    };

    setSaving(key);
    setError("");

    try {
      await onSave?.({
        _apiId: existing?._apiId,
        id: existing?.id || key,
        key,
        value,
        group: "branding",
        description: existing?.description || descriptions[key],
      });
    } catch (saveError) {
      setError(
        saveError?.payload?.message ||
        Object.values(saveError?.payload?.errors || {})?.[0]?.[0] ||
        saveError?.message ||
        t("office.settings.saveBrandError"),
      );
    } finally {
      setSaving("");
    }
  };
  const upload = async (key, file) => {
    if (!file) {
      return;
    }

    setUploading(key);
    setError("");

    try {
      await onUpload?.(key, file);
    } catch (uploadError) {
      setError(
        uploadError?.payload?.message ||
        Object.values(uploadError?.payload?.errors || {})?.[0]?.[0] ||
        uploadError?.message ||
        t("office.settings.uploadImageError"),
      );
    } finally {
      setUploading("");
    }
  };

  return (
    <div className="panel glass setting-brand-panel">
      <PanelHeading title={t("office.settings.brandIdentity")} eyebrow={t("office.eyebrow.officeBranding")} />
      <div className="setting-brand-grid">
        <div className="setting-brand-color glass" style={{ "--brand-preview-color": brandColor }}>
          <div className="brand-color-label">
            <span>{t("office.settings.themeColor")}</span>
            <small>{t("office.settings.mobileApps")}</small>
          </div>
          <label className="brand-color-picker-shell">
            <input aria-label={t("office.settings.themeColorPicker")} disabled={saving === "brand_color"} onChange={(event) => saveValue("brand_color", event.target.value)} type="color" value={brandColor} />
            <span className="brand-color-preview" />
            <span className="brand-color-copy">
              <strong>{brandColor}</strong>
              <small>{saving === "brand_color" ? t("common.saving") : t("office.settings.clickToChange")}</small>
            </span>
          </label>
        </div>
        <div className="setting-assets-grid">
          {[
            ["app_icon", t("office.settings.applicationIcon"), t("office.settings.appHeaderHelp")],
            ["favicon", t("office.settings.favicon"), t("office.settings.browserTabHelp")],
          ].map(([key, label, note]) => {
            const value = valueFor(key);

            return (
              <label className="setting-asset-upload glass" key={key}>
                <span className="setting-asset-preview">
                  {value ? <img alt="" src={value} /> : <Icon name={key === "favicon" ? "navigation" : "upload"} size={18} />}
                </span>
                <span>
                  <strong>{label}</strong>
                  <small>{uploading === key ? t("office.settings.uploading") : note}</small>
                </span>
                <input accept=".ico,.jpg,.jpeg,.png,.svg,.webp,image/*" disabled={Boolean(uploading)} onChange={(event) => upload(key, event.target.files?.[0] || null)} type="file" />
              </label>
            );
          })}
        </div>
      </div>
      {saving && <p className="profile-success">{t("office.settings.savingNamed", { name: saving.replaceAll("_", " ") })}</p>}
      {error && <p className="auth-error">{error}</p>}
    </div>
  );
}

function CrudActions({ label, onDelete, onEdit }) {
  const { t } = useI18n();

  return (
    <div className="inline-actions">
      <button className="icon-btn small" onClick={onEdit} title={t("action.edit")} type="button"><Icon name="settings" size={15} /></button>
      <button className="icon-btn small danger" onClick={() => window.confirm(t("office.confirm.deleteNamed", { name: label })) && onDelete()} title={t("action.delete")} type="button"><Icon name="close" size={15} /></button>
    </div>
  );
}

function MapResponsivePanel({ children, className, drawer, open, onClose, title }) {
  const { t } = useI18n();
  const dialogRef = useRef(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!drawer || !dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [drawer, open]);

  if (!drawer) return <div className={className}>{children}</div>;

  return (
    <dialog
      aria-label={title}
      className="tracking-drawer"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
        }
      }}
      onClose={onClose}
      ref={dialogRef}
    >
      <div className="tracking-drawer-heading">
        <h3>{title}</h3>
        <button aria-label={t("common.close")} className="icon-btn small" onClick={onClose} type="button"><Icon name="close" size={16} /></button>
      </div>
      <div className={className}>{children}</div>
    </dialog>
  );
}

function AdminMap({ large = false, mapTileUrl, onSelectOrder, orders = [], riders }) {
  const { t } = useI18n();
  const containerRef = useRef(null);
  const mapNodeRef = useRef(null);
  const mapRef = useRef(null);
  const markerLayerRef = useRef(null);
  const [filters, setFilters] = useState({
    search: "",
    status: "working",
    assignment: "all",
  });
  const [selectedRiderId, setSelectedRiderId] = useState("");
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 1100);
  const [drawer, setDrawer] = useState("");

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setNarrow(entry.contentRect.width < 900);
    });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const observer = new ResizeObserver(() => mapRef.current?.invalidateSize());
    if (mapNodeRef.current) observer.observe(mapNodeRef.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!narrow) setDrawer("");
  }, [narrow]);

  const activeOrderCount = (rider) => orders.filter((order) => (
    order.riderId === rider.id || String(order.riderApiId || "") === String(rider._apiId || "")
  )).length;

  const visibleRiders = useMemo(() => riders
    .filter((rider) => {
      const searchText = `${rider.id} ${rider.name} ${rider.phone} ${rider.area}`.toLowerCase();
      const matchesSearch = !filters.search || searchText.includes(filters.search.toLowerCase());
      const matchesStatus = filters.status === "all"
        || (filters.status === "working" ? trackedRiderStatuses.has(rider.status) : rider.status === filters.status);
      const assignedCount = activeOrderCount(rider);
      const matchesAssignment = filters.assignment === "all"
        || (filters.assignment === "assigned" ? assignedCount > 0 : assignedCount === 0);

      return matchesSearch && matchesStatus && matchesAssignment;
    }),
    [filters, orders, riders],
  );
  const locatedRiders = visibleRiders.filter((rider) => (
    Number.isFinite(rider.currentLocation?.latitude) && Number.isFinite(rider.currentLocation?.longitude)
  ));
  const selectedRider = visibleRiders.find((rider) => rider.id === selectedRiderId)
    || locatedRiders[0]
    || visibleRiders[0]
    || null;
  const selectedOrders = selectedRider
    ? orders.filter((order) => order.riderId === selectedRider.id || String(order.riderApiId || "") === String(selectedRider._apiId || ""))
    : [];
  const freshCount = locatedRiders.filter((rider) => locationFreshness(rider) === "fresh").length;
  const warningCount = locatedRiders.filter((rider) => locationFreshness(rider) === "warning").length;
  const staleCount = locatedRiders.filter((rider) => locationFreshness(rider) === "stale").length;

  useEffect(() => {
    if (!mapNodeRef.current || mapRef.current) {
      return undefined;
    }

    const map = L.map(mapNodeRef.current, {
      attributionControl: true,
      zoomControl: true,
    }).setView([16.8409, 96.1735], 12);

    L.tileLayer(mapTileUrl, {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    markerLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    window.setTimeout(() => map.invalidateSize(), 0);

    return () => {
      map.remove();
      markerLayerRef.current = null;
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const markerLayer = markerLayerRef.current;

    if (!map || !markerLayer) {
      return;
    }

    markerLayer.clearLayers();

    locatedRiders.forEach((rider) => {
      const freshness = locationFreshness(rider);
      const marker = L.marker([rider.currentLocation.latitude, rider.currentLocation.longitude], {
        icon: L.divIcon({
          className: `rider-map-marker ${freshness} ${selectedRider?.id === rider.id ? "selected" : ""}`,
          html: riderMarkerHtml(rider),
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        }),
      });

      marker.bindTooltip(`${rider.name} - ${locationAgeLabel(rider.currentLocation.recordedAt, t)}`, {
        direction: "top",
        offset: [0, -14],
        opacity: 0.94,
      });
      marker.on("click", () => {
        setSelectedRiderId(rider.id);
        if (large && narrow) setDrawer("details");
      });
      marker.addTo(markerLayer);
    });

    if (locatedRiders.length > 0) {
      const bounds = L.latLngBounds(locatedRiders.map((rider) => [rider.currentLocation.latitude, rider.currentLocation.longitude]));
      map.fitBounds(bounds, {
        maxZoom: locatedRiders.length === 1 ? 15 : 14,
        padding: [34, 34],
      });
    }

    window.setTimeout(() => map.invalidateSize(), 0);
  }, [locatedRiders, selectedRider?.id, t, large, narrow]);

  useEffect(() => {
    if (selectedRiderId && !visibleRiders.some((rider) => rider.id === selectedRiderId)) {
      setSelectedRiderId("");
    }
  }, [selectedRiderId, visibleRiders]);

  const updateFilter = (key, value) => setFilters((current) => ({ ...current, [key]: value }));

  return (
    <div className={`admin-map ${large ? "large" : ""} ${large && narrow ? "map-narrow" : ""}`} ref={containerRef}>
      {large && narrow && (
        <div className="tracking-map-actions">
          <button aria-haspopup="dialog" aria-expanded={drawer === "filters"} className="btn secondary" onClick={() => setDrawer("filters")} type="button"><Icon name="filter" size={14} /> {t("office.action.filters")}</button>
          <button aria-haspopup="dialog" aria-expanded={drawer === "details"} className="btn secondary" onClick={() => setDrawer("details")} type="button"><Icon name="navigation" size={14} /> {t("office.map.riderDetails")} <small>{visibleRiders.length}</small></button>
        </div>
      )}
      {large && (
        <MapResponsivePanel className="map-toolbar" drawer={narrow} open={drawer === "filters"} onClose={() => setDrawer("")} title={t("office.action.filters")}>
          <div className="search-box"><Icon name="search" size={16} /><input aria-label={t("office.riders.searchPlaceholder")} onChange={(event) => updateFilter("search", event.target.value)} placeholder={t("office.riders.searchPlaceholder")} value={filters.search} /></div>
          <select aria-label={t("office.field.status")} onChange={(event) => updateFilter("status", event.target.value)} value={filters.status}>
            <option value="working">{t("office.filter.workingRiders")}</option>
            <option value="all">{t("office.filter.allRiders")}</option>
            {["available", "online", "busy", "on_break", "offline", "suspended"].map((status) => <option key={status} value={status}>{t(`status.${status}`)}</option>)}
          </select>
          <select aria-label={t("office.eyebrow.riderAssignment")} onChange={(event) => updateFilter("assignment", event.target.value)} value={filters.assignment}>
            <option value="all">{t("office.filter.allAssignments")}</option>
            <option value="assigned">{t("office.filter.hasAssignment")}</option>
            <option value="unassigned">{t("office.filter.noAssignment")}</option>
          </select>
        </MapResponsivePanel>
      )}
      <div className="admin-map-canvas-wrap">
        <div className="admin-map-canvas" ref={mapNodeRef} />
        {locatedRiders.length === 0 && <p className="map-empty">{t("office.gps.noMapMatches")}</p>}
        <div className="map-legend">
          <span><i className="fresh" /> {t("office.gps.freshness.fresh")}</span>
          <span><i className="warning" /> {t("office.gps.warningRange")}</span>
          <span><i className="stale" /> {t("office.gps.freshness.stale")}</span>
        </div>
      </div>
      <MapResponsivePanel className={`map-detail-panel ${large ? "" : "compact"}`} drawer={large && narrow} open={drawer === "details"} onClose={() => setDrawer("")} title={t("office.map.riderDetails")}>
        <div className="map-stat-grid">
          <div><small>{t("office.map.visible")}</small><strong>{visibleRiders.length}</strong></div>
          <div><small>{t("office.map.located")}</small><strong>{locatedRiders.length}</strong></div>
          <div><small>{t("office.map.stale")}</small><strong>{staleCount}</strong></div>
        </div>
        <div className="map-freshness-bar" aria-hidden="true">
          <span className="fresh" style={{ flexGrow: freshCount || 0.2 }} />
          <span className="warning" style={{ flexGrow: warningCount || 0.2 }} />
          <span className="stale" style={{ flexGrow: staleCount || 0.2 }} />
        </div>
        {selectedRider ? (
          <div className="map-rider-detail">
            <div className="map-rider-profile">
              <RiderAvatar className="large" rider={selectedRider} />
              <div><p className="eyebrow">{t("office.map.selectedRider")}</p><h3>{selectedRider.name}</h3><small>{selectedRider.phone || selectedRider.id}</small></div>
              <StatusBadge status={selectedRider.status} />
            </div>
            <div className="detail-row"><span>{t("office.field.lastUpdate")}</span><strong>{locationAgeLabel(selectedRider.currentLocation?.recordedAt, t)}</strong></div>
            <div className="detail-row"><span>{t("office.field.accuracy")}</span><strong>{selectedRider.currentLocation?.accuracy ? `${Math.round(selectedRider.currentLocation.accuracy)}m` : t("office.common.unknown")}</strong></div>
            <div className="detail-row"><span>{t("office.field.activeOrders")}</span><strong>{selectedOrders.length}</strong></div>
            <div className="detail-row"><span>{t("office.field.battery")}</span><strong>{selectedRider.currentLocation?.batteryPercent ?? t("office.common.unknown")}</strong></div>
            {selectedRider.currentLocation && (
              <div className="detail-row"><span>{t("office.field.position")}</span><strong>{selectedRider.currentLocation.latitude.toFixed(5)}, {selectedRider.currentLocation.longitude.toFixed(5)}</strong></div>
            )}
            {large && (
              <div className="map-order-list">
                {selectedOrders.map((order) => (
                  <button key={order.id} onClick={() => { setDrawer(""); onSelectOrder?.(order.id); }} type="button">
                    <span><strong>{order.id}</strong><small>{t("office.map.route", { pickup: order.pickup, destination: order.destination })}</small></span>
                    <StatusBadge status={order.status} />
                  </button>
                ))}
                {selectedOrders.length === 0 && <p className="muted">{t("office.map.noActiveAssignment")}</p>}
              </div>
            )}
          </div>
        ) : (
          <p className="map-empty-detail">{t("office.riderDetail.noSelection")}</p>
        )}
      </MapResponsivePanel>
    </div>
  );
}

function OrderDrawer({ order, riders, close, onAssign, onDelete, onEdit, onSplit }) {
  const { t } = useI18n();
  const rider = riders.find((item) => item.id === order.riderId);
  const creator = formatOrderCreator(order, t);
  return (
    <aside className="drawer glass">
      <div className="drawer-header"><div><p className="eyebrow">{t("office.eyebrow.orderDetail")}</p><h2>{order.id}</h2></div><button aria-label={t("common.close")} className="icon-btn" onClick={close} type="button"><Icon name="close" /></button></div>
      <div className="order-detail-badges">
        {order.splitFromCode && <small>{t("split.from")} {order.splitFromCode}</small>}
        {canSplitOrder(order) && <button className="btn secondary" onClick={onSplit} type="button">{t("split.title")}</button>}
        <StatusBadge status={order.status} />
        {order.important && <span className="important-order-badge">{t("office.common.important")}</span>}
      </div>
      <AddressBlock from={order.pickup} to={order.destination} />
      <section>
        <p className="eyebrow">{t("office.eyebrow.orderCreator")}</p>
        <div className="detail-row">
          <span>{t("office.field.source")}</span>
          <strong><CreatorSourceBadge type={creator.badge} /></strong>
        </div>
        <div className="detail-row"><span>{t("office.nav.account")}</span><strong>{creator.isClient ? creator.accountName : t("office.common.officeEntry")}</strong></div>
        <div className="detail-row"><span>{t("office.field.contact")}</span><strong>{creator.meta}</strong></div>
        {creator.isClient && creator.requesterName !== creator.accountName && (
          <div className="detail-row"><span>{t("office.field.requesterOnForm")}</span><strong>{creator.requesterName}</strong></div>
        )}
      </section>
      <section>
        <p className="eyebrow">{t("office.eyebrow.contacts")}</p>
        {order.client && <div className="detail-row"><span>{t("office.field.requester")}</span><strong>{order.client}</strong></div>}
        {order.clientPhone && <div className="detail-row"><span>{t("office.field.requesterPhone")}</span><strong>{order.clientPhone}</strong></div>}
        <div className="detail-row"><span>{t("office.field.pickup")}</span><strong>{order.pickupContact}</strong></div>
        <div className="detail-row"><span>{t("office.field.pickupPhone")}</span><strong>{order.pickupPhone}</strong></div>
        <div className="detail-row"><span>{t("office.field.receiver")}</span><strong>{order.receiver}</strong></div>
        <div className="detail-row"><span>{t("office.field.receiverPhone")}</span><strong>{order.receiverPhone}</strong></div>
      </section>
      <section>
        <p className="eyebrow">{t("office.eyebrow.packagePayment")}</p>
        <div className="detail-row"><span>{t("office.field.product")}</span><strong>{order.product}</strong></div>
        <div className="detail-row"><span>{t("office.field.deliveryFee")}</span><strong>{localizedDeliveryFeeLabel(order, t)}</strong></div>
        <div className="detail-row"><span>{t("office.field.feePayment")}</span><strong>{t(`office.paymentMethod.${String(order.paymentMethod || "cash").toLowerCase()}`)}</strong></div>
        <div className="detail-row"><span>{t("office.field.feeStatus")}</span><strong><StatusBadge status={order.paymentStatus} /></strong></div>
        <div className="detail-row">
          <span>{t("office.field.productCod")}</span>
          <strong>{order.codEnabled ? (Number(order.cod) > 0 ? t("office.order.codOnAmount", { amount: money(order.cod) }) : t("common.on")) : t("common.off")}</strong>
        </div>
      </section>
      <section><p className="eyebrow">{t("office.eyebrow.riderAssignment")}</p>{rider ? <div className="assigned-rider"><span className="avatar">{rider.initials}</span><div><strong>{rider.name}</strong><small>{rider.phone} - {rider.vehicle}</small></div></div> : <p className="muted">{t("office.order.noRiderAssigned")}</p>}</section>
      <div className="drawer-actions">
        <button className="btn secondary" onClick={onEdit} type="button">{t("action.edit")}</button>
        <button className="btn danger" onClick={() => window.confirm(t("office.confirm.deleteOrder", { id: order.id })) && onDelete()} type="button">{t("action.delete")}</button>
        <button className="btn primary grow" onClick={onAssign} type="button"><Icon name="bike" size={16} /> {rider ? t("office.action.changeRider") : t("office.action.assignRider")}</button>
      </div>
    </aside>
  );
}

function AssignmentModal({ order, riders, close, onAssign }) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState("");
  const assignableStatuses = new Set(["available", "online", "busy"]);
  const normalizedSearch = search.trim().toLowerCase();
  const filteredRiders = normalizedSearch
    ? riders.filter((rider) => [
        rider.name,
        rider.phone,
        rider.area,
        rider.status,
        rider.id,
      ].some((value) => String(value || "").toLowerCase().includes(normalizedSearch)))
    : riders;

  return (
    <div className="modal-backdrop">
      <section className="assignment-modal glass">
        <div className="drawer-header"><div><p className="eyebrow">{t("office.eyebrow.manualAssignment")}</p><h2>{t("office.action.assignRider")}</h2><small>{t("office.assignment.pickupFrom", { id: order.id, pickup: order.pickup.split(",")[0] })}</small></div><button aria-label={t("common.close")} className="icon-btn" onClick={close} type="button"><Icon name="close" /></button></div>
        <label className="search-box assignment-search">
          <Icon name="search" size={16} />
          <input onChange={(event) => setSearch(event.target.value)} placeholder={t("office.riders.searchPlaceholder")} value={search} />
        </label>
        <div className="assignment-list">
          {filteredRiders.length === 0 && <p className="muted assignment-empty">{t("office.assignment.noMatches")}</p>}
          {filteredRiders.map((rider) => (
            <button className={selected === rider.id ? "selected" : ""} disabled={!assignableStatuses.has(rider.status)} key={rider.id} onClick={() => setSelected(rider.id)} type="button">
              <RiderAvatar rider={rider} /><span><strong>{rider.name}</strong><small>{t("office.assignment.riderSummary", { area: rider.area, count: rider.activeOrders, availability: assignableStatuses.has(rider.status) ? rider.lastSeen : t("office.assignment.notAssignable") })}</small></span><StatusBadge status={rider.status} />
            </button>
          ))}
        </div>
        <div className="drawer-actions"><button className="btn secondary" onClick={close} type="button">{t("action.cancel")}</button><button className="btn primary grow" disabled={!selected} onClick={() => onAssign(selected)} type="button">{t("office.assignment.confirm")} <Icon name="check" size={16} /></button></div>
      </section>
    </div>
  );
}

function OrderEditorModal({ close, onSave, order, riders }) {
  const { t } = useI18n();
  const creator = formatOrderCreator(order, t);
  const isClientCreated = Boolean(order._apiId && creator.isClient);
  const isNewOrder = !order._apiId;
  const [form, setForm] = useState({
    _apiId: order._apiId,
    id: order.id,
    customerId: order.customerId || "",
    shopId: order.shopId || "",
    client: order.client || "",
    clientPhone: order.clientPhone || "",
    pickupContact: order.pickupContact || "",
    pickupPhone: order.pickupPhone || "",
    pickup: order.pickup || "",
    receiver: order.receiver || "",
    receiverPhone: order.receiverPhone || "",
    destination: order.destination || "",
    product: order.product || "",
    category: order.category || "Package",
    quantity: order.quantity || 1,
    fragile: Boolean(order.fragile),
    important: Boolean(order.important),
    paymentMethod: order.paymentMethod || "Cash",
    fee: order.fee ?? "",
    codEnabled: Boolean(order.codEnabled),
    cod: order.cod ?? "",
    status: order.status || "pending",
    paymentStatus: order.paymentStatus || "unpaid",
    note: order.note || "",
    internalNote: order.internalNote || "",
    riderId: order.riderId || "",
  });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const hasPickupContact = Boolean(form.pickupContact.trim());
  const hasPickupAddress = Boolean(form.pickup.trim());
  const selectedRider = riders.find((rider) => rider.id === form.riderId);
  const searchAssignableRiders = useMemo(() => async (query) => {
    const normalizedQuery = query.toLowerCase();
    return riders
      .filter((rider) => ["available", "online", "busy"].includes(rider.status))
      .filter((rider) => [rider.name, rider.phone, rider.area, rider.id]
        .some((value) => String(value || "").toLowerCase().includes(normalizedQuery)))
      .slice(0, 12);
  }, [riders]);

  return (
    <div className="modal-backdrop">
      <form
        className="operation-modal glass"
        onSubmit={async (event) => {
          event.preventDefault();
          setSubmitting(true);
          await onSave(form);
          setSubmitting(false);
        }}
      >
        <div className="drawer-header">
          <div><p className="eyebrow">{isNewOrder ? t("office.eyebrow.newOrder") : t("office.eyebrow.editOrder")}</p><h2>{form._apiId ? form.id : t("office.order.create")}</h2></div>
          <button aria-label={t("common.close")} className="icon-btn" onClick={close} type="button"><Icon name="close" /></button>
        </div>
        <div className="crud-grid">
          {!isClientCreated && (
            <div className="order-creator-inline span-2">
              <CreatorSourceBadge type="office" />
              <small>{isNewOrder ? t("office.order.newOfficeEntryHelp") : t("office.common.enteredByOffice")}</small>
            </div>
          )}
          {isClientCreated && (
            <section className="order-creator-panel span-2 glass">
              <div className="creator-summary">
                <CreatorSourceBadge type="client" />
                <div>
                  <strong>{creator.accountName}</strong>
                  <small>{creator.meta}</small>
                </div>
              </div>
            </section>
          )}
          {!isNewOrder && (
            <>
              <CrudField label={t("office.field.requesterName")} onChange={(value) => update("client", value)} optional value={form.client} />
              <CrudField label={t("office.field.requesterPhone")} onChange={(value) => update("clientPhone", value)} optional value={form.clientPhone} />
            </>
          )}
          <p className="field-pair-hint span-2">{t("office.order.pickupRequirement")}</p>
          <CrudField label={t("office.field.pickupContact")} onChange={(value) => update("pickupContact", value)} optional={hasPickupAddress} required={!hasPickupAddress} value={form.pickupContact} />
          <CrudField label={t("office.field.pickupPhone")} onChange={(value) => update("pickupPhone", value)} required value={form.pickupPhone} />
          <CrudField className="span-2" label={t("office.field.pickupAddress")} onChange={(value) => update("pickup", value)} optional={hasPickupContact} required={!hasPickupContact} value={form.pickup} />
          <CrudField label={t("office.field.destinationName")} onChange={(value) => update("receiver", value)} optional value={form.receiver} />
          <CrudField label={t("office.field.destinationPhone")} onChange={(value) => update("receiverPhone", value)} optional value={form.receiverPhone} />
          <CrudField className="span-2" label={t("office.field.destinationAddress")} onChange={(value) => update("destination", value)} optional value={form.destination} />
          <CrudField label={t("office.field.productName")} onChange={(value) => update("product", value)} optional value={form.product} />
          <CrudField label={t("office.field.category")} onChange={(value) => update("category", value)} optional value={form.category} />
          <CrudField inputMode="numeric" label={t("office.field.quantity")} onChange={(value) => update("quantity", value)} optional value={form.quantity} />
          <CrudSelect label={t("office.field.feePayment")} onChange={(value) => update("paymentMethod", value)} options={[["Cash", t("office.paymentMethod.cash")], ["Banking", t("office.paymentMethod.banking")]]} value={form.paymentMethod} />
          <CrudField inputMode="numeric" label={t("office.field.deliveryFee")} onChange={(value) => update("fee", value)} optional placeholder={t("office.order.riderSetsFee")} value={form.fee} />
          {form.codEnabled && (
            <CrudField inputMode="numeric" label={t("office.field.codAmountMmk")} onChange={(value) => update("cod", value)} optional value={form.cod} />
          )}
          <CrudSelect label={t("office.field.orderStatus")} onChange={(value) => update("status", value)} options={["pending", "rider_assigned", "rider_accepted", "picked_up", "delivered", "completed", "failed", "cancelled"].map((status) => [status, t(`status.${status}`)])} value={form.status} />
          <CrudSelect label={t("office.field.feeStatus")} onChange={(value) => update("paymentStatus", value)} options={["unpaid", "paid"].map((status) => [status, t(`status.${status}`)])} value={form.paymentStatus} />
          {isNewOrder && (
            <div className="span-2 order-rider-picker">
              <SearchableRecordPicker
                emptyHint={t("office.order.riderSearchHint")}
                getOptionMeta={(rider) => t("office.assignment.riderSummary", { area: rider.area, count: rider.activeOrders, availability: rider.lastSeen })}
                getOptionTitle={(rider) => rider.name}
                hint={t("office.order.riderOptionalHelp")}
                label={`${t("common.rider")} (${t("office.common.optional")})`}
                minQueryLength={1}
                onClear={() => update("riderId", "")}
                onSelect={(rider) => update("riderId", rider.id)}
                placeholder={t("office.riders.searchPlaceholder")}
                searchRecords={searchAssignableRiders}
                selectedMeta={selectedRider ? t("office.assignment.riderSummary", { area: selectedRider.area, count: selectedRider.activeOrders, availability: selectedRider.lastSeen }) : ""}
                selectedTitle={selectedRider?.name || ""}
                value={form.riderId}
              />
            </div>
          )}
          <div className="order-toggle-grid span-2">
            <label className="switch-row glass">
              <span><strong>{t("office.order.important")}</strong><small>{t("office.order.importantHelp")}</small></span>
              <input checked={form.important} onChange={(event) => update("important", event.target.checked)} type="checkbox" />
              <i />
            </label>
            <label className="switch-row glass">
              <span><strong>{t("office.order.fragile")}</strong><small>{t("office.order.fragileHelp")}</small></span>
              <input checked={form.fragile} onChange={(event) => update("fragile", event.target.checked)} type="checkbox" />
              <i />
            </label>
            <label className="switch-row glass">
              <span><strong>{t("office.field.productCod")}</strong><small>{t("office.order.productCodHelp")}</small></span>
              <input checked={form.codEnabled} onChange={(event) => update("codEnabled", event.target.checked)} type="checkbox" />
              <i />
            </label>
          </div>
          <CrudField className="span-2" label={t("office.field.clientNote")} onChange={(value) => update("note", value)} optional value={form.note} />
          <CrudField className="span-2" label={t("office.field.internalNote")} onChange={(value) => update("internalNote", value)} optional value={form.internalNote} />
        </div>
        <div className="modal-actions">
          <button className="btn secondary" onClick={close} type="button">{t("action.cancel")}</button>
          <button className="btn primary" disabled={submitting} type="submit">{submitting ? t("common.saving") : t("office.action.saveOrder")}</button>
        </div>
      </form>
    </div>
  );
}

function validateRiderEditorForm(form, t) {
  const errors = {};
  const values = {
    id: String(form.id || "").trim(),
    name: String(form.name || "").trim(),
    phone: String(form.phone || "").trim(),
    email: String(form.email || "").trim(),
    password: String(form.password || ""),
    vehicle: String(form.vehicle || "").trim(),
    area: String(form.area || "").trim(),
  };

  if (!values.id) errors.id = t("office.riderForm.codeRequired");
  else if (values.id.length > 50) errors.id = t("office.riderForm.codeMax");
  if (!values.name) errors.name = t("office.riderForm.nameRequired");
  else if (values.name.length > 255) errors.name = t("office.riderForm.nameMax");
  if (!values.phone) errors.phone = t("office.riderForm.phoneRequired");
  else if (values.phone.length > 30) errors.phone = t("office.riderForm.phoneMax");
  if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) errors.email = t("office.riderForm.emailInvalid");
  else if (values.email.length > 255) errors.email = t("office.riderForm.emailMax");
  if (values.password && values.password.length < 8) errors.password = t("office.riderForm.passwordMin");
  if (values.vehicle.length > 100) errors.vehicle = t("office.riderForm.vehicleMax");
  if (values.area.length > 255) errors.area = t("office.riderForm.areaMax");

  return errors;
}

function riderResponseErrors(error) {
  const aliases = {
    code: "id",
    current_area: "area",
    vehicle_type: "vehicle",
  };
  const fieldErrors = {};
  const unmappedErrors = [];

  Object.entries(error?.payload?.errors || {}).forEach(([field, messages]) => {
    const message = (Array.isArray(messages) ? messages : [messages]).filter(Boolean).join(" ");
    const formField = aliases[field] || field;

    if (["id", "name", "phone", "email", "password", "status", "vehicle", "area"].includes(formField)) {
      fieldErrors[formField] = message;
    } else if (message) {
      unmappedErrors.push(message);
    }
  });

  return { fieldErrors, unmappedErrors };
}

function RiderEditorModal({ close, onSave, rider }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    _apiId: rider._apiId,
    id: rider.id || `R-${String(Date.now()).slice(-4)}`,
    name: rider.name || "",
    phone: rider.phone || "",
    email: rider.email || "",
    status: rider.status || "available",
    vehicle: rider.vehicle || "Motorbike",
    area: rider.area || "",
    password: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [requestError, setRequestError] = useState(null);
  const update = (key, value) => {
    setFieldErrors((current) => {
      if (!current[key]) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });
    setRequestError(null);
    setForm((current) => ({ ...current, [key]: value }));
  };

  return (
    <div className="modal-backdrop">
      <form
        className="operation-modal compact glass"
        onSubmit={async (event) => {
          event.preventDefault();
          const validationErrors = validateRiderEditorForm(form, t);

          if (Object.keys(validationErrors).length) {
            setFieldErrors(validationErrors);
            setRequestError({ kind: "validation", message: t("office.riderForm.validationSummary"), status: null });
            return;
          }

          setSubmitting(true);
          setFieldErrors({});
          setRequestError(null);

          try {
            await onSave({
              ...form,
              id: form.id.trim(),
              name: form.name.trim(),
              phone: form.phone.trim(),
              email: form.email.trim(),
              vehicle: form.vehicle.trim(),
              area: form.area.trim(),
            });
          } catch (saveError) {
            const responseErrors = riderResponseErrors(saveError);
            const responseMessage = [
              saveError?.payload?.message,
              ...responseErrors.unmappedErrors,
            ].filter(Boolean).join(" ") || saveError?.message || t("office.riderForm.saveError");

            setFieldErrors(responseErrors.fieldErrors);
            setRequestError({
              kind: saveError?.response ? "response" : "request",
              message: responseMessage,
              status: saveError?.response?.status || null,
            });
          } finally {
            setSubmitting(false);
          }
        }}
        noValidate
      >
        <div className="drawer-header">
          <div><p className="eyebrow">{t("office.eyebrow.riderCrud")}</p><h2>{form._apiId ? t("office.action.editNamed", { name: form.name }) : t("office.action.addRider")}</h2></div>
          <button aria-label={t("common.close")} className="icon-btn" onClick={close} type="button"><Icon name="close" /></button>
        </div>
        <div className="crud-grid">
          {requestError && (
            <div className="auth-error rider-form-error span-2" role="alert">
              <strong>{requestError.kind === "validation" ? t("office.riderForm.validationError") : requestError.kind === "response" ? t("office.riderForm.responseError") : t("office.riderForm.requestError")}</strong>
              <span>{requestError.message}</span>
              {requestError.status && <small>{t("office.riderForm.responseStatus", { status: requestError.status })}</small>}
            </div>
          )}
          <CrudField error={fieldErrors.id} label={t("office.field.riderCode")} name="id" onChange={(value) => update("id", value)} required value={form.id} />
          <CrudField error={fieldErrors.name} label={t("office.field.name")} name="name" onChange={(value) => update("name", value)} required value={form.name} />
          <CrudField error={fieldErrors.phone} label={t("office.field.phone")} name="phone" onChange={(value) => update("phone", value)} required value={form.phone} />
          <CrudField error={fieldErrors.email} label={t("office.field.email")} name="email" onChange={(value) => update("email", value)} type="email" value={form.email} />
          <CrudField className="span-2" error={fieldErrors.password} label={form._apiId ? t("office.field.newPassword") : t("office.field.password")} name="password" onChange={(value) => update("password", value)} type="password" value={form.password} />
          <CrudSelect error={fieldErrors.status} label={t("office.field.status")} name="status" onChange={(value) => update("status", value)} options={["available", "online", "busy", "offline", "on_break", "suspended"].map((status) => [status, t(`status.${status}`)])} value={form.status} />
          <CrudField error={fieldErrors.vehicle} label={t("office.field.vehicle")} name="vehicle" onChange={(value) => update("vehicle", value)} value={form.vehicle} />
          <CrudField error={fieldErrors.area} label={t("office.field.currentArea")} name="area" onChange={(value) => update("area", value)} value={form.area} />
        </div>
        <div className="modal-actions">
          <button className="btn secondary" onClick={close} type="button">{t("action.cancel")}</button>
          <button className="btn primary" disabled={submitting} type="submit">{submitting ? t("common.saving") : t("office.action.saveRider")}</button>
        </div>
      </form>
    </div>
  );
}

function RiderSettlementModal({ close, onSave, rider }) {
  return <RiderCollectionDialog close={close} onSave={onSave} rider={rider} />;
}

function FinanceCategoryModal({ category, close, onSave }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    _apiId: category._apiId,
    id: category.id,
    name: category.name || "",
    type: category.type || "expense",
    description: category.description || "",
    isActive: category.isActive ?? true,
  });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <CrudModal close={close} eyebrow={t("office.eyebrow.financeCategory")} onSave={onSave} setSubmitting={setSubmitting} submitting={submitting} title={form._apiId ? t("office.action.editNamed", { name: form.name }) : t("office.action.addCategory")} value={form}>
      <CrudField label={t("office.field.name")} onChange={(value) => update("name", value)} required value={form.name} />
      <CrudSelect label={t("office.field.type")} onChange={(value) => update("type", value)} options={["income", "expense"].map((type) => [type, t(`status.${type}`)])} value={form.type} />
      <CrudSelect label={t("office.field.status")} onChange={(value) => update("isActive", value === "active")} options={["active", "inactive"].map((status) => [status, t(`status.${status}`)])} value={form.isActive ? "active" : "inactive"} />
      <CrudField className="span-2" label={t("office.field.description")} onChange={(value) => update("description", value)} value={form.description} />
    </CrudModal>
  );
}

function CommissionRuleModal({ close, onSave, riders, rule }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    _apiId: rule._apiId,
    id: rule.id,
    riderId: rule.riderId || "",
    name: rule.name || "",
    type: rule.type || "percentage",
    fixedAmount: rule.fixedAmount || 0,
    percentage: rule.percentage || 0,
    isActive: rule.isActive ?? true,
  });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <CrudModal close={close} eyebrow={t("office.eyebrow.commissionRule")} onSave={onSave} setSubmitting={setSubmitting} submitting={submitting} title={form._apiId ? t("office.action.editNamed", { name: form.name }) : t("office.action.addCommissionRule")} value={form}>
      <CrudField label={t("office.field.name")} onChange={(value) => update("name", value)} required value={form.name} />
      <CrudSelect label={t("office.field.riderScope")} onChange={(value) => update("riderId", value)} options={[["", t("office.filter.allRiders")], ...riders.map((rider) => [rider._apiId, rider.name])]} value={form.riderId} />
      <CrudSelect label={t("office.field.type")} onChange={(value) => update("type", value)} options={[["none", t("office.commission.none")], ["fixed", t("office.commission.fixed")], ["percentage", t("office.commission.percentage")], ["fixed_plus_percentage", t("office.commission.fixedPlusPercentage")]]} value={form.type} />
      <CrudSelect label={t("office.field.status")} onChange={(value) => update("isActive", value === "active")} options={["active", "inactive"].map((status) => [status, t(`status.${status}`)])} value={form.isActive ? "active" : "inactive"} />
      <CrudField inputMode="numeric" label={t("office.field.fixedAmount")} onChange={(value) => update("fixedAmount", value)} value={form.fixedAmount} />
      <CrudField inputMode="numeric" label={t("office.field.percentage")} onChange={(value) => update("percentage", value)} value={form.percentage} />
    </CrudModal>
  );
}

function FinanceTransactionModal({ categories, close, customers, onSave, orders, riders, transaction, users }) {
  const { t } = useI18n();
  const today = todayDateInputValue();
  const [form, setForm] = useState({
    _apiId: transaction._apiId,
    id: transaction.id,
    type: transaction.type || "expense",
    categoryId: transaction.categoryId || "",
    amount: transaction.amount || "",
    paymentMethod: transaction.paymentMethod || "cash",
    transactionDate: transaction.transactionDate || today,
    description: transaction.description || "",
    riderId: transaction.riderId || "",
    orderApiId: transaction.orderApiId || "",
    customerId: transaction.customerId || "",
    clientUserId: transaction.clientUserId || "",
  });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));
  const categoryOptions = categories
    .filter((category) => category.type === form.type && category.isActive)
    .map((category) => [category._apiId, category.name]);
  const clientUsers = users.filter((user) => user.role === "client");

  return (
    <CrudModal close={close} eyebrow={t("office.eyebrow.financeTransaction")} onSave={onSave} setSubmitting={setSubmitting} submitting={submitting} title={form._apiId ? t("office.action.editNamed", { name: form.id }) : t("office.action.addTransaction")} value={form}>
      <CrudSelect label={t("office.field.type")} onChange={(value) => update("type", value)} options={["income", "expense"].map((type) => [type, t(`status.${type}`)])} value={form.type} />
      <CrudSelect label={t("office.field.category")} onChange={(value) => update("categoryId", value)} options={[["", t("office.common.uncategorized")], ...categoryOptions]} value={form.categoryId} />
      <CrudField inputMode="numeric" label={t("office.field.amount")} onChange={(value) => update("amount", value)} required value={form.amount} />
      <CrudSelect label={t("office.field.paymentMethod")} onChange={(value) => update("paymentMethod", value)} options={["cash", "mobile_banking", "bank_transfer", "other"].map((method) => [method, t(`office.paymentMethod.${method}`)])} value={form.paymentMethod} />
      <CrudField label={t("office.field.transactionDate")} onChange={(value) => update("transactionDate", value)} required type="date" value={form.transactionDate} />
      <CrudSelect label={t("common.rider")} onChange={(value) => update("riderId", value)} options={[["", t("office.common.noRider")], ...riders.map((rider) => [rider._apiId, rider.name])]} value={form.riderId} />
      <CrudSelect label={t("office.field.order")} onChange={(value) => update("orderApiId", value)} options={[["", t("office.common.noOrder")], ...orders.slice(0, 100).map((order) => [order._apiId, order.id])]} value={form.orderApiId} />
      <CrudSelect label={t("common.client")} onChange={(value) => update("clientUserId", value)} options={[["", t("office.common.noClient")], ...clientUsers.map((user) => [user._apiId, user.name])]} value={form.clientUserId} />
      <CrudSelect label={t("office.field.customer")} onChange={(value) => update("customerId", value)} options={[["", t("office.common.noCustomer")], ...customers.map((customer) => [customer._apiId, customer.name])]} value={form.customerId} />
      <CrudField className="span-2" label={t("office.field.description")} onChange={(value) => update("description", value)} value={form.description} />
    </CrudModal>
  );
}

function UserEditorModal({ close, onSave, user }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    _apiId: user._apiId,
    id: user.id,
    name: user.name || "",
    email: user.email || "",
    phone: user.phone || "",
    role: user.role || "office_staff",
    password: "",
  });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <CrudModal close={close} eyebrow={t("office.eyebrow.userCrud")} onSave={onSave} setSubmitting={setSubmitting} submitting={submitting} title={form._apiId ? t("office.action.editNamed", { name: form.name }) : t("office.action.addUser")} value={form}>
      <CrudField label={t("office.field.name")} onChange={(value) => update("name", value)} required value={form.name} />
      <CrudField label={t("office.field.email")} onChange={(value) => update("email", value)} required value={form.email} />
      <CrudField label={t("office.field.phone")} onChange={(value) => update("phone", value)} required value={form.phone} />
      <CrudSelect label={t("office.field.role")} onChange={(value) => update("role", value)} options={["office_staff", "manager", "super_admin", "office_admin", "client", "rider"].map((role) => [role, t(`role.${role}`)])} value={form.role} />
      <CrudField className="span-2" label={form._apiId ? t("office.field.newPassword") : t("office.field.password")} onChange={(value) => update("password", value)} required={!form._apiId} type="password" value={form.password} />
    </CrudModal>
  );
}

function AdminProfilePage({ onSave, user }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: user?.name || "",
    email: user?.email || "",
    phone: user?.phone || "",
    currentPassword: "",
    password: "",
    passwordConfirmation: "",
    photoFile: null,
  });
  const [photoPreview, setPhotoPreview] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setForm((current) => ({
      ...current,
      name: user?.name || "",
      email: user?.email || "",
      phone: user?.phone || "",
    }));
  }, [user?.email, user?.name, user?.phone]);

  const update = (key, value) => {
    setSaved(false);
    setError("");
    setForm((current) => ({ ...current, [key]: value }));
  };

  useEffect(() => {
    if (!form.photoFile) {
      setPhotoPreview("");
      return undefined;
    }

    const previewUrl = URL.createObjectURL(form.photoFile);
    setPhotoPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [form.photoFile]);

  return (
    <section className="panel glass profile-page">
      <PanelHeading eyebrow={t("office.nav.account")} title={t("office.profile.title")} />
      <form
        className="profile-form"
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setSaved(false);
          setError("");

          if (form.password && form.password !== form.passwordConfirmation) {
            setError(t("office.profile.passwordMismatch"));
            setSaving(false);
            return;
          }

          try {
            await onSave(form);
            setForm((current) => ({
              ...current,
              currentPassword: "",
              password: "",
              passwordConfirmation: "",
              photoFile: null,
            }));
            setSaved(true);
          } catch (profileError) {
            setError(
              profileError?.payload?.message ||
              Object.values(profileError?.payload?.errors || {})?.[0]?.[0] ||
              profileError?.message ||
              t("office.profile.saveError"),
            );
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className="profile-summary glass">
          <ProfileAvatar className="large" previewUrl={photoPreview} user={user} />
          <div><strong>{user?.name || t("office.profile.officeUser")}</strong><small>{user?.role ? t(`role.${user.role}`) : t("role.office_admin")}</small></div>
        </div>
        <label className="photo-upload glass">
          <ProfileAvatar previewUrl={photoPreview} user={user} />
          <span><strong>{t("office.profile.photo")}</strong><small>{t("office.profile.photoHelp")}</small></span>
          <input
            accept="image/*"
            onChange={(event) => update("photoFile", event.target.files?.[0] || null)}
            type="file"
          />
        </label>
        <div className="crud-grid">
          <CrudField label={t("office.field.fullName")} onChange={(value) => update("name", value)} required value={form.name} />
          <CrudField label={t("office.field.email")} onChange={(value) => update("email", value)} required type="email" value={form.email} />
          <CrudField inputMode="tel" label={t("office.field.phone")} onChange={(value) => update("phone", value)} required value={form.phone} />
          <CrudField label={t("office.field.currentPassword")} onChange={(value) => update("currentPassword", value)} type="password" value={form.currentPassword} />
          <CrudField label={t("office.field.newPassword")} onChange={(value) => update("password", value)} type="password" value={form.password} />
          <CrudField label={t("office.field.confirmNewPassword")} onChange={(value) => update("passwordConfirmation", value)} type="password" value={form.passwordConfirmation} />
          {error && <p className="auth-error span-2">{error}</p>}
          {saved && <p className="profile-success span-2">{t("office.profile.saved")}</p>}
        </div>
        <div className="profile-actions">
          <button className="btn primary" disabled={saving} type="submit">{saving ? t("common.saving") : t("action.saveProfile")}</button>
        </div>
      </form>
    </section>
  );
}

function CustomerEditorModal({ close, customer, onSave, users }) {
  const { t } = useI18n();
  const clientUsers = users.filter((user) => user.role === "client");
  const [form, setForm] = useState({
    _apiId: customer._apiId,
    id: customer.id,
    userId: customer.userId || "",
    name: customer.name || "",
    phone: customer.phone || "",
    email: customer.email || "",
    type: customer.type || "individual",
    address: customer.address || "",
    note: customer.note || "",
  });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <CrudModal close={close} eyebrow={t("office.eyebrow.clientCrud")} onSave={onSave} setSubmitting={setSubmitting} submitting={submitting} title={form._apiId ? t("office.action.editNamed", { name: form.name }) : t("office.action.addClient")} value={form}>
      <CrudSelect label={t("office.field.linkedClientUser")} onChange={(value) => update("userId", value)} options={[["", t("office.common.noLinkedUser")], ...clientUsers.map((user) => [user._apiId, user.name])]} value={form.userId} />
      <CrudSelect label={t("office.field.type")} onChange={(value) => update("type", value)} options={["individual", "business"].map((type) => [type, t(`status.${type}`)])} value={form.type} />
      <CrudField label={t("office.field.name")} onChange={(value) => update("name", value)} required value={form.name} />
      <CrudField label={t("office.field.phone")} onChange={(value) => update("phone", value)} required value={form.phone} />
      <CrudField label={t("office.field.email")} onChange={(value) => update("email", value)} value={form.email} />
      <CrudField label={t("office.field.address")} onChange={(value) => update("address", value)} value={form.address} />
      <CrudField className="span-2" label={t("office.field.note")} onChange={(value) => update("note", value)} value={form.note} />
    </CrudModal>
  );
}

function ShopEditorModal({ close, customers, onSave, shop }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    _apiId: shop._apiId,
    id: shop.id,
    customerId: shop.customerId || "",
    name: shop.name || "",
    contactName: shop.contactName || "",
    phone: shop.phone || "",
    email: shop.email || "",
    address: shop.address || "",
    status: shop.status || "active",
    isDefault: shop.isDefault ?? false,
    note: shop.note || "",
  });
  const [submitting, setSubmitting] = useState(false);
  const update = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  return (
    <CrudModal close={close} eyebrow={t("office.eyebrow.pickupCrud")} onSave={onSave} setSubmitting={setSubmitting} submitting={submitting} title={form._apiId ? t("office.action.editNamed", { name: form.name }) : t("office.action.addPickupAddress")} value={form}>
      <CrudSelect label={t("office.field.ownerClient")} onChange={(value) => update("customerId", value)} options={[["", t("office.customers.noOwner")], ...customers.map((customer) => [customer._apiId, customer.name])]} value={form.customerId} />
      <CrudSelect label={t("office.field.status")} onChange={(value) => update("status", value)} options={["active", "inactive", "suspended"].map((status) => [status, t(`status.${status}`)])} value={form.status} />
      <CrudField label={t("office.field.pickupName")} onChange={(value) => update("name", value)} required value={form.name} />
      <CrudField label={t("office.field.contactName")} onChange={(value) => update("contactName", value)} value={form.contactName} />
      <CrudField label={t("office.field.phone")} onChange={(value) => update("phone", value)} required value={form.phone} />
      <CrudField label={t("office.field.email")} onChange={(value) => update("email", value)} value={form.email} />
      <CrudField className="span-2" label={t("office.field.address")} onChange={(value) => update("address", value)} required value={form.address} />
      <label className="switch-row glass">
        <span><strong>{t("office.customers.defaultPickup")}</strong><small>{t("office.customers.defaultPickupHelp")}</small></span>
        <input checked={form.isDefault} onChange={(event) => update("isDefault", event.target.checked)} type="checkbox" />
        <i />
      </label>
      <CrudField className="span-2" label={t("office.field.note")} onChange={(value) => update("note", value)} value={form.note} />
    </CrudModal>
  );
}

function SettingEditorModal({ close, onSave, setting }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    _apiId: setting._apiId,
    id: setting.id,
    key: setting.key || "",
    value: settingValueForInput(setting.value),
    group: setting.group || "general",
    description: setting.description || "",
  });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const update = (key, value) => {
    setError("");
    setForm((current) => ({ ...current, [key]: value }));
  };

  const handleSave = async (value) => {
    setError("");

    try {
      await onSave(value);
    } catch (saveError) {
      setError(
        saveError?.payload?.message ||
        Object.values(saveError?.payload?.errors || {})?.[0]?.[0] ||
        saveError?.message ||
        t("office.settings.saveError"),
      );
      throw saveError;
    }
  };

  return (
    <CrudModal close={close} error={error} eyebrow={t("office.eyebrow.settingCrud")} onSave={handleSave} setSubmitting={setSubmitting} submitting={submitting} title={form._apiId ? t("office.action.editNamed", { name: form.key }) : t("office.action.addSetting")} value={form}>
      <CrudField disabled={Boolean(form._apiId)} label={t("office.field.key")} onChange={(value) => update("key", value)} required value={form.key} />
      {form.key === "brand_color" ? (
        <label className="form-field">
          <span>{t("office.field.value")}</span>
          <div className="color-row">
            <input aria-label={t("office.settings.brandColor")} onChange={(event) => update("value", event.target.value)} type="color" value={form.value || "#087f74"} />
            <input onChange={(event) => update("value", event.target.value)} required value={form.value} />
          </div>
        </label>
      ) : (
        <CrudField className="span-2" label={t("office.field.value")} onChange={(value) => update("value", value)} required value={form.value} />
      )}
      <CrudSelect label={t("office.field.group")} onChange={(value) => update("group", value)} options={["general", "branding", "contact", "notifications", "operations"].map((group) => [group, t(`office.settingGroup.${group}`)])} value={form.group} />
      <CrudField className="span-2" label={t("office.field.description")} onChange={(value) => update("description", value)} value={form.description} />
      {["brand_color", "app_name"].includes(form.key) && (
        <p className="muted span-2">{t("office.settings.liveHelp")}</p>
      )}
    </CrudModal>
  );
}

function CrudModal({ children, close, error = "", eyebrow, onSave, setSubmitting, submitting, title, value }) {
  const { t } = useI18n();

  return (
    <div className="modal-backdrop">
      <form
        className="operation-modal compact glass"
        onSubmit={async (event) => {
          event.preventDefault();
          setSubmitting(true);

          try {
            await onSave(value);
          } catch {
            // Parent or caller handles error display and keeps the modal open.
          } finally {
            setSubmitting(false);
          }
        }}
      >
        <div className="drawer-header">
          <div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2></div>
          <button aria-label={t("common.close")} className="icon-btn" onClick={close} type="button"><Icon name="close" /></button>
        </div>
        <div className="crud-grid">
          {children}
          {error && <p className="auth-error span-2">{error}</p>}
        </div>
        <div className="modal-actions">
          <button className="btn secondary" onClick={close} type="button">{t("action.cancel")}</button>
          <button className="btn primary" disabled={submitting} type="submit">{submitting ? t("common.saving") : t("office.action.save")}</button>
        </div>
      </form>
    </div>
  );
}

function CrudField({ className = "", disabled = false, error = "", inputMode, label, name, onChange, optional = false, placeholder = "", required = false, type = "text", value }) {
  const { t } = useI18n();
  const errorId = error && name ? `${name}-error` : undefined;

  return (
    <label className={`form-field ${error ? "has-error" : ""} ${className}`}>
      <span className="form-field-label">{label}{optional && <small>{t("office.common.optional")}</small>}</span>
      <input aria-describedby={errorId} aria-invalid={Boolean(error)} disabled={disabled} inputMode={inputMode} name={name} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} required={required} type={type} value={value} />
      {error && <small className="form-field-error" id={errorId}>{error}</small>}
    </label>
  );
}

function CrudSelect({ error = "", label, name, onChange, options, value }) {
  const errorId = error && name ? `${name}-error` : undefined;

  return (
    <label className={`form-field ${error ? "has-error" : ""}`}>
      <span>{label}</span>
      <select aria-describedby={errorId} aria-invalid={Boolean(error)} name={name} onChange={(event) => onChange(event.target.value)} value={value}>
        {options.map((option) => {
          const optionValue = Array.isArray(option) ? option[0] : option;
          const optionLabel = Array.isArray(option) ? option[1] : option.replaceAll("_", " ");

          return <option key={optionValue} value={optionValue}>{optionLabel}</option>;
        })}
      </select>
      {error && <small className="form-field-error" id={errorId}>{error}</small>}
    </label>
  );
}

function AdminPlaceholder({ page }) {
  const { t } = useI18n();

  return <section className="panel placeholder admin-placeholder glass"><span><Icon name="settings" size={23} /></span><h2>{t("office.placeholder.title", { page: page.replace(/\b\w/g, (letter) => letter.toUpperCase()) })}</h2><p>{t("office.placeholder.help")}</p></section>;
}
