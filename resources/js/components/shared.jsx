import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "../icons";
import { statusLabels } from "../data";
import { LocaleSwitcher, useI18n } from "../i18n";

const defaultInfinitePageSize = 10;

export function useInfiniteList(items = [], { pageSize = defaultInfinitePageSize, resetKey = "" } = {}) {
  const [visibleCount, setVisibleCount] = useState(pageSize);
  const total = items.length;

  useEffect(() => {
    setVisibleCount(pageSize);
  }, [pageSize, resetKey]);

  const visibleItems = useMemo(
    () => items.slice(0, Math.min(visibleCount, total)),
    [items, total, visibleCount],
  );
  const hasMore = visibleItems.length < total;
  const loadMore = () => {
    setVisibleCount((current) => Math.min(current + pageSize, total));
  };

  return {
    hasMore,
    loadMore,
    showing: visibleItems.length,
    total,
    visibleItems,
  };
}

export function InfiniteListFooter({ hasMore, label = "Load more", onLoadMore, showing = 0, total = 0 }) {
  const { t } = useI18n();
  const markerRef = useRef(null);

  useEffect(() => {
    if (!hasMore || !markerRef.current || typeof IntersectionObserver === "undefined") {
      return undefined;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          onLoadMore?.();
        }
      },
      { rootMargin: "180px 0px" },
    );

    observer.observe(markerRef.current);

    return () => observer.disconnect();
  }, [hasMore, onLoadMore, showing, total]);

  if (!hasMore) {
    return null;
  }

  return (
    <div className="infinite-list-footer" ref={markerRef}>
      <button className="btn secondary full" onClick={onLoadMore} type="button">
        {label}
      </button>
      <small>{t("list.showing", { showing, total })}</small>
    </div>
  );
}

export function StatusBadge({ status }) {
  const { t } = useI18n();
  const family = ["completed", "delivered", "paid", "available"].includes(status)
    ? "success"
    : ["failed", "cancelled", "rejected"].includes(status)
      ? "danger"
      : ["pending", "pending_approval", "unpaid"].includes(status)
        ? "warning"
        : ["offline"].includes(status)
          ? "neutral"
          : "info";
  const statusKey = `status.${status}`;
  const translatedStatus = t(statusKey);
  const label = translatedStatus !== statusKey
    ? translatedStatus
    : statusLabels[status] || status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());

  return (
    <span className={`status status-${family}`}>
      <span className="status-dot" />
      {label}
    </span>
  );
}

export function ImportantOrderBadge({ important }) {
  const { t } = useI18n();

  if (!important) {
    return null;
  }

  return <span aria-label={t("common.important")} className="important-order-badge">{t("common.important")}</span>;
}

export function SocketStatusBadge({ status = "disconnected" }) {
  const { t } = useI18n();
  const connected = status === "connected";
  const label = connected ? t("common.socketOnline") : t("common.socketOffline");

  return (
    <span
      aria-label={label}
      className={`socket-status-badge ${connected ? "connected" : "disconnected"}`}
      title={label}
    >
      <span />
      {t("common.socket")}
    </span>
  );
}

export function Logo({ appIconUrl = "/top-1-delivery-logo.png", appName = "Top 1 Delivery", compact = false }) {
  const { t } = useI18n();

  return (
    <div className="logo">
      <span className="logo-mark">
        {appIconUrl
          ? <img alt="" src={appIconUrl} />
          : <Icon name="navigation" size={17} />}
      </span>
      {!compact && (
        <span>
          <strong>{appName}</strong>
          <small>{t("common.delivery")}</small>
        </span>
      )}
    </div>
  );
}

export function DayNightToggle({ onChange, theme = "light" }) {
  const { t } = useI18n();
  const nextTheme = theme === "dark" ? "light" : "dark";
  const label = t("theme.switchTo", { theme: nextTheme });

  return (
    <button
      aria-label={label}
      className="icon-btn"
      onClick={() => onChange?.(nextTheme)}
      title={label}
      type="button"
    >
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}

function countBadgeLabel(count) {
  return count > 99 ? "99+" : String(count);
}

export function MobileTopbar({ appIconUrl = "", appName, compactActions = false, onNotifications, onRefresh, onThemeChange, profileMenu = null, socketStatus = "disconnected", theme = "light", title, unreadCount = 0 }) {
  const { t } = useI18n();

  return (
    <header className="mobile-topbar glass">
      <Logo appIconUrl={appIconUrl} appName={appName} />
      {title && <span className="topbar-title">{title}</span>}
      <div className="topbar-actions">
        {!compactActions && (
          <>
            <SocketStatusBadge status={socketStatus} />
            <LocaleSwitcher compact />
            {onRefresh && (
              <button aria-label={t("action.refresh")} className="icon-btn" onClick={onRefresh} title={t("action.refresh")} type="button">
                <Icon name="refresh" />
              </button>
            )}
            <DayNightToggle onChange={onThemeChange} theme={theme} />
          </>
        )}
        {onNotifications && (
          <button aria-label={t("common.notifications")} className="icon-btn notification-btn" onClick={onNotifications} type="button">
            <Icon name="bell" />
            {unreadCount > 0 && <span>{countBadgeLabel(unreadCount)}</span>}
          </button>
        )}
        {profileMenu}
      </div>
    </header>
  );
}

export function MobileNav({ active, onNavigate, items }) {
  return (
    <nav className="mobile-nav glass">
      {items.map(([value, icon, label, prominent, badgeCount = 0]) => (
        <button
          className={`${active === value ? "active" : ""} ${prominent ? "prominent" : ""}`}
          key={value}
          onClick={() => onNavigate(value)}
          type="button"
        >
          <span className="nav-icon">
            <Icon name={icon} size={prominent ? 21 : 18} />
            {badgeCount > 0 && <span className="nav-badge">{countBadgeLabel(badgeCount)}</span>}
          </span>
          <small>{label}</small>
        </button>
      ))}
    </nav>
  );
}

export function AddressBlock({ from, to }) {
  const { t } = useI18n();

  return (
    <div className="route">
      <span className="route-line" />
      <div>
        <span className="route-marker pickup" />
        <small>{t("route.pickup")}</small>
        <strong>{from}</strong>
      </div>
      <div>
        <span className="route-marker destination" />
        <small>{t("route.deliverTo")}</small>
        <strong>{to}</strong>
      </div>
    </div>
  );
}

export function MobilePlaceholder({ icon, message, title }) {
  const { t } = useI18n();

  return (
    <section className="placeholder">
      <span><Icon name={icon} size={23} /></span>
      <h2>{title}</h2>
      <p>{message || t("common.nothingToShow")}</p>
    </section>
  );
}

function pushStatusContent(pushStatus, t) {
  if (!pushStatus) {
    return null;
  }

  const detail = pushStatus.messageKey ? t(pushStatus.messageKey) : pushStatus.message;
  const labels = {
    default: [t("push.disabled"), detail],
    disabled: [t("push.disabled"), detail],
    enabled: [t("push.enabled"), detail || t("push.enabledFallback")],
    working: [t("push.title"), detail],
    unconfigured: [t("push.notConfigured"), detail],
    blocked: [t("push.blocked"), detail || t("push.blockedFallback")],
    unsupported: [t("push.unavailable"), detail],
    error: [t("push.unavailable"), detail],
  };

  return labels[pushStatus.state] || null;
}

function socketHealthContent(socketStatus, t) {
  return socketStatus === "connected"
    ? {
        detail: t("health.realtimeConnected"),
        health: "available",
        label: t("common.online"),
      }
    : {
        detail: t("health.realtimeOffline"),
        health: "offline",
        label: t("common.offline"),
      };
}

function pushHealthContent(pushStatus, t) {
  const state = pushStatus?.state || "default";
  const healthy = state === "enabled";
  const warning = ["default", "disabled", "working"].includes(state);
  const label =
    state === "enabled" ? t("health.enabled") :
      state === "blocked" ? t("push.blocked") :
        state === "working" ? t("health.checking") :
          state === "unconfigured" ? t("push.configNeeded") :
            state === "unsupported" ? t("push.unsupported") :
              state === "error" ? t("push.error") :
                t("push.disabled");

  return {
    detail: (pushStatus?.messageKey ? t(pushStatus.messageKey) : pushStatus?.message) || (healthy ? t("push.enabledFallback") : t("health.pushDisabledDetail")),
    health: healthy ? "available" : warning ? "pending" : "failed",
    label,
  };
}

export function AccountHealthPanel({ pushStatus, socketStatus = "disconnected" }) {
  const { t } = useI18n();
  const socket = socketHealthContent(socketStatus, t);
  const push = pushHealthContent(pushStatus, t);

  return (
    <section className="account-health-panel glass">
      <div className="section-heading">
        <div><span className="eyebrow">{t("health.heading")}</span><h2>{t("health.connectionStatus")}</h2></div>
      </div>
      <div className="compact-list">
        <div className="compact-row">
          <span className="row-icon"><Icon name="refresh" size={16} /></span>
          <span className="row-content"><strong>{t("health.socketServer")}</strong><small>{socket.detail}</small></span>
          <StatusBadge status={socket.health} />
        </div>
        <div className="compact-row">
          <span className="row-icon"><Icon name="bell" size={16} /></span>
          <span className="row-content"><strong>{t("health.pushNotification")}</strong><small>{push.detail}</small></span>
          <StatusBadge status={push.health} />
        </div>
      </div>
    </section>
  );
}

export function NotificationList({ notifications = [], onDisablePush, onEnablePush, onRead, pushStatus, title = "Notifications" }) {
  const { t } = useI18n();
  const pushContent = pushStatusContent(pushStatus, t);
  const pagedNotifications = useInfiniteList(notifications, {
    pageSize: 12,
    resetKey: notifications.map((notification) => notification.id).join("|"),
  });
  const canEnablePush = ["default", "disabled", "error"].includes(pushStatus?.state);
  const canDisablePush = pushStatus?.state === "enabled";
  const pushPanel = pushContent && (
    <div className="push-alert-panel glass">
      <span><Icon name="bell" size={17} /></span>
      <div>
        <strong>{pushContent[0]}</strong>
        {pushContent[1] && <small>{pushContent[1]}</small>}
      </div>
      {canEnablePush && (
        <button className="btn secondary" onClick={onEnablePush} type="button">
          {t("action.enable")}
        </button>
      )}
      {canDisablePush && (
        <button className="btn secondary" onClick={onDisablePush} type="button">
          {t("action.disable")}
        </button>
      )}
    </div>
  );

  if (!notifications.length) {
    return (
      <section className="page-section">
        <p className="eyebrow">{t("common.alerts")}</p>
        <h1>{title}</h1>
        {pushPanel}
        <div className="placeholder compact-placeholder glass">
          <span><Icon name="bell" size={23} /></span>
          <h2>{t("notification.noAlertsTitle")}</h2>
          <p>{t("notification.noAlertsBody")}</p>
        </div>
      </section>
    );
  }

  return (
    <section className="page-section">
      <p className="eyebrow">{t("common.alerts")}</p>
      <h1>{title}</h1>
      {pushPanel}
      <div className="compact-list glass">
        {pagedNotifications.visibleItems.map((notification) => (
          <button
            className={`compact-row notification-row ${notification.readAt ? "" : "unread"}`}
            key={notification.id}
            onClick={() => !notification.readAt && onRead?.(notification.id)}
            type="button"
          >
            <span className="row-icon"><Icon name="bell" size={16} /></span>
            <span className="row-content">
              <strong>{notification.title}</strong>
              <small>{notification.body}</small>
              <small>{notification.orderCode} - {notification.createdAt}</small>
            </span>
          </button>
        ))}
      </div>
      <InfiniteListFooter
        hasMore={pagedNotifications.hasMore}
        label={t("action.loadMoreAlerts")}
        onLoadMore={pagedNotifications.loadMore}
        showing={pagedNotifications.showing}
        total={pagedNotifications.total}
      />
    </section>
  );
}

export function CreatorSourceBadge({ compact = false, type = "office" }) {
  const { t } = useI18n();
  const isClient = type === "client";
  const label = isClient ? t("common.client") : t("common.office");

  return (
    <span
      className={`creator-source-badge ${compact ? "compact" : ""} ${isClient ? "client" : "office"}`}
      title={label}
    >
      <Icon name={isClient ? "user" : "settings"} size={12} />
      {!compact && label}
      {compact && <span>{isClient ? t("office.creator.clientShort") : t("office.creator.officeShort")}</span>}
    </span>
  );
}

export function formatOrderCreator(order, t = (key) => key) {
  const isClient = order.creatorType === "client";

  return {
    isClient,
    badge: isClient ? "client" : "office",
    title: isClient ? order.creatorAccountName || order.client : order.client || t("office.common.officeEntry"),
    meta: isClient
      ? [order.creatorAccountPhone || order.clientPhone, order.creatorAccountEmail].filter(Boolean).join(" · ")
      : t("office.common.enteredByOffice"),
    accountName: order.creatorAccountName || "",
    requesterName: order.client,
    requesterPhone: order.clientPhone,
  };
}
