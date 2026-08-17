import { activeStatuses, money } from "../../utils";
import { StatusBadge } from "../../components/shared";
import { useI18n } from "../../i18n";

const badgeStatuses = new Set([
  "active",
  "cancelled",
  "completed",
  "failed",
  "paid",
  "pending_approval",
  "refunded",
  "rejected",
  "unpaid",
]);
const trackedRiderStatuses = new Set(["available", "online", "busy", "on_break"]);

function reportLocationFreshness(rider) {
  const location = rider.currentLocation || rider.latest_location;

  if (!location?.recordedAt && !location?.recorded_at) {
    return "no_gps";
  }

  if (location.freshness) {
    return location.freshness;
  }

  const recordedAt = location.recordedAt || location.recorded_at;
  const ageSeconds = (Date.now() - new Date(recordedAt).getTime()) / 1000;

  if (ageSeconds <= 30) {
    return "fresh";
  }

  return ageSeconds <= 120 ? "warning" : "stale";
}

export function AdminReports({ orders, reportData, riders }) {
  const { t } = useI18n();
  const localSummary = buildLocalSummary(orders, riders);
  const ordersSummary = {
    total: reportData?.orders?.total ?? localSummary.orders.total,
    active: reportData?.orders?.active ?? localSummary.orders.active,
    completed: reportData?.orders?.completed ?? localSummary.orders.completed,
    failed: reportData?.orders?.failed ?? localSummary.orders.failed,
    cancelled: reportData?.orders?.cancelled ?? localSummary.orders.cancelled,
  };
  const paymentSummary = {
    unpaid: reportData?.payments?.unpaid ?? localSummary.payments.unpaid,
    pendingApproval: reportData?.payments?.pending_approval ?? localSummary.payments.pendingApproval,
    paid: reportData?.payments?.paid ?? localSummary.payments.paid,
    rejected: reportData?.payments?.rejected ?? localSummary.payments.rejected,
    refunded: reportData?.payments?.refunded ?? localSummary.payments.refunded,
    approvedAmount: reportData?.payments?.approved_amount ?? localSummary.payments.approvedAmount,
  };
  const cashSummary = {
    riderCollected: reportData?.delivery_fees?.rider_collected ?? localSummary.cash.riderCollected,
    records: reportData?.delivery_fees?.records ?? localSummary.cash.records,
    cashHeld: reportData?.riders?.reduce((total, rider) => total + Number(rider.cash_held || 0), 0) ?? localSummary.cash.cashHeld,
  };
  const gpsSummary = {
    activeRiders: reportData?.gps?.active_riders ?? localSummary.gps.activeRiders,
    freshRiders: reportData?.gps?.fresh_riders ?? localSummary.gps.freshRiders,
    warningRiders: reportData?.gps?.warning_riders ?? localSummary.gps.warningRiders,
    staleRiders: reportData?.gps?.stale_riders ?? localSummary.gps.staleRiders,
    noGpsRiders: reportData?.gps?.no_gps_riders ?? localSummary.gps.noGpsRiders,
    poorAccuracyRiders: reportData?.gps?.poor_accuracy_riders ?? localSummary.gps.poorAccuracyRiders,
    updatesLastMinute: reportData?.gps?.updates_last_minute ?? localSummary.gps.updatesLastMinute,
    averageAccuracy: reportData?.gps?.average_accuracy ?? localSummary.gps.averageAccuracy,
  };
  const riderRows = reportData?.riders || riders.map((rider) => ({
    code: rider.id,
    name: rider.name,
    status: rider.status,
    current_area: rider.area,
    cash_held: rider.cashHeld,
    active_orders_count: rider.activeOrders,
    completed_orders_count: 0,
  }));

  return (
    <section className="reports-layout">
      <div className="report-metrics">
        <ReportMetric label={t("office.reports.totalOrders")} value={ordersSummary.total} note={t("office.reports.allRequests")} />
        <ReportMetric label={t("office.field.activeOrders")} value={ordersSummary.active} note={t("office.reports.stillOperating")} />
        <ReportMetric label={t("office.reports.completedOrders")} value={ordersSummary.completed} note={t("office.reports.finishedDeliveries")} />
        <ReportMetric label={t("office.reports.paidPayments")} value={paymentSummary.paid} note={money(paymentSummary.approvedAmount)} />
        <ReportMetric label={t("office.reports.riderCollectedFees")} value={money(cashSummary.riderCollected)} note={t("office.reports.completedFeeRecords", { count: cashSummary.records })} />
        <ReportMetric label={t("office.finance.riderCashHeld")} value={money(cashSummary.cashHeld)} note={t("office.reports.currentBalance")} />
        <ReportMetric label={t("office.reports.gpsActiveRiders")} value={gpsSummary.activeRiders} note={t("office.reports.freshPositions", { count: gpsSummary.freshRiders })} />
        <ReportMetric label={t("office.reports.staleOrNoGps")} value={gpsSummary.staleRiders + gpsSummary.noGpsRiders} note={t("office.reports.weakAccuracyCount", { count: gpsSummary.poorAccuracyRiders })} />
        <ReportMetric label={t("office.reports.gpsUpdatesMinute")} value={gpsSummary.updatesLastMinute} note={gpsSummary.averageAccuracy ? t("office.reports.averageAccuracy", { meters: gpsSummary.averageAccuracy }) : t("office.reports.noRecentAccuracy")} />
      </div>

      <div className="report-panels">
        <ReportStatusPanel
          eyebrow={t("office.eyebrow.orderStatus")}
          rows={[
            [t("status.active"), ordersSummary.active, "active"],
            [t("status.completed"), ordersSummary.completed, "completed"],
            [t("status.failed"), ordersSummary.failed, "failed"],
            [t("status.cancelled"), ordersSummary.cancelled, "cancelled"],
          ]}
          title={t("office.reports.deliveryOutcome")}
        />
        <ReportStatusPanel
          eyebrow={t("office.eyebrow.paymentStatus")}
          rows={[
            [t("status.unpaid"), paymentSummary.unpaid, "unpaid"],
            [t("status.pending_approval"), paymentSummary.pendingApproval, "pending_approval"],
            [t("status.paid"), paymentSummary.paid, "paid"],
            [t("status.rejected"), paymentSummary.rejected, "rejected"],
            [t("status.refunded"), paymentSummary.refunded, "refunded"],
          ]}
          title={t("office.reports.deliveryFeePayments")}
        />
        <ReportStatusPanel
          eyebrow={t("office.eyebrow.riderCash")}
          rows={[
            [t("office.reports.feeRecords"), cashSummary.records, t("office.reports.deliveryFees")],
            [t("office.reports.collectedByRiders"), money(cashSummary.riderCollected), t("office.reports.completedOrders")],
            [t("office.reports.heldByRiders"), money(cashSummary.cashHeld), t("office.reports.currentBalance")],
          ]}
          title={t("office.reports.riderCollectedFees")}
        />
        <ReportStatusPanel
          eyebrow={t("office.eyebrow.gpsHealth")}
          rows={[
            [t("office.gps.freshness.fresh"), gpsSummary.freshRiders, t("office.nav.riders")],
            [t("office.gps.freshness.warning"), gpsSummary.warningRiders, t("office.gps.warningRange")],
            [t("office.gps.freshness.stale"), gpsSummary.staleRiders, t("office.reports.overTwoMinutes")],
            [t("office.gps.freshness.no_gps"), gpsSummary.noGpsRiders, t("office.reports.onlineRiders")],
            [t("office.gps.weakAccuracy"), gpsSummary.poorAccuracyRiders, t("office.reports.over100Meters")],
          ]}
          title={t("office.reports.trackingOperations")}
        />
      </div>

      <div className="panel glass">
        <div className="panel-heading">
          <div><p className="eyebrow">{t("office.eyebrow.riderActivity")}</p><h2>{t("office.reports.workloadCash")}</h2></div>
        </div>
        <div className="table-wrap">
          <table>
            <thead><tr><th>{t("common.rider")}</th><th>{t("office.field.status")}</th><th>{t("office.field.area")}</th><th>{t("status.active")}</th><th>{t("status.completed")}</th><th>{t("office.collections.feesHeld")}</th></tr></thead>
            <tbody>
              {riderRows.map((rider) => (
                <tr key={rider.code}>
                  <td><strong>{rider.name}</strong><small>{rider.code}</small></td>
                  <td><StatusBadge status={rider.status} /></td>
                  <td>{rider.current_area || t("office.reports.areaUnavailable")}</td>
                  <td>{rider.active_orders_count || 0}</td>
                  <td>{rider.completed_orders_count || 0}</td>
                  <td><strong>{money(rider.cash_held)}</strong></td>
                </tr>
              ))}
              {riderRows.length === 0 && (
                <tr><td colSpan="6"><span className="muted">{t("office.reports.noRiderActivity")}</span></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

function buildLocalSummary(orders, riders) {
  const trackedRiders = riders.filter((rider) => trackedRiderStatuses.has(rider.status));
  const locationsWithAccuracy = trackedRiders
    .map((rider) => rider.currentLocation)
    .filter((location) => location?.accuracy !== null && location?.accuracy !== undefined);

  return {
    orders: {
      total: orders.length,
      active: orders.filter((order) => activeStatuses.has(order.status)).length,
      completed: orders.filter((order) => order.status === "completed").length,
      failed: orders.filter((order) => order.status === "failed").length,
      cancelled: orders.filter((order) => order.status === "cancelled").length,
    },
    payments: {
      unpaid: orders.filter((order) => order.paymentStatus === "unpaid").length,
      pendingApproval: orders.filter((order) => order.paymentStatus === "pending_approval").length,
      paid: orders.filter((order) => order.paymentStatus === "paid").length,
      rejected: orders.filter((order) => order.paymentStatus === "rejected").length,
      refunded: orders.filter((order) => order.paymentStatus === "refunded").length,
      approvedAmount: orders
        .filter((order) => order.paymentStatus === "paid")
        .reduce((total, order) => total + Number(order.fee || 0), 0),
    },
    cash: {
      riderCollected: orders
        .filter((order) => order.paymentStatus === "paid")
        .reduce((total, order) => total + Number(order.fee || 0), 0),
      records: orders.filter((order) => order.paymentStatus === "paid").length,
      cashHeld: riders.reduce((total, rider) => total + Number(rider.cashHeld || 0), 0),
    },
    gps: {
      activeRiders: trackedRiders.length,
      freshRiders: trackedRiders.filter((rider) => reportLocationFreshness(rider) === "fresh").length,
      warningRiders: trackedRiders.filter((rider) => reportLocationFreshness(rider) === "warning").length,
      staleRiders: trackedRiders.filter((rider) => reportLocationFreshness(rider) === "stale").length,
      noGpsRiders: trackedRiders.filter((rider) => reportLocationFreshness(rider) === "no_gps").length,
      poorAccuracyRiders: trackedRiders.filter((rider) => Number(rider.currentLocation?.accuracy || 0) > 100).length,
      updatesLastMinute: 0,
      averageAccuracy: locationsWithAccuracy.length
        ? Math.round((locationsWithAccuracy.reduce((total, location) => total + Number(location.accuracy || 0), 0) / locationsWithAccuracy.length) * 10) / 10
        : null,
    },
  };
}

function ReportStatusPanel({ eyebrow, rows, title }) {
  return (
    <div className="panel glass report-status-panel">
      <div className="panel-heading">
        <div><p className="eyebrow">{eyebrow}</p><h2>{title}</h2></div>
      </div>
      <div className="report-status-list">
        {rows.map(([label, value, status]) => (
          <div key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
            {badgeStatuses.has(status) ? <StatusBadge status={status} /> : <small>{status}</small>}
          </div>
        ))}
      </div>
    </div>
  );
}

function ReportMetric({ label, note, value }) {
  return (
    <article className="metric-card glass">
      <small>{label}</small>
      <strong>{value}</strong>
      <p>{note}</p>
    </article>
  );
}
