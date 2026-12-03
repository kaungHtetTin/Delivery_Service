import { RiderExpenseLedger } from "../components/RiderExpenseLedger";
import { canSplitOrder, SplitOrderDialog } from "../components/SplitOrderDialog";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Icon } from "../icons";
import { deliveryFeeCashDue, useStoredState } from "../utils";
import { nextRiderActions } from "../data";
import { AccountHealthPanel, AddressBlock, DayNightToggle, ImportantOrderBadge, InfiniteListFooter, MobileNav, MobilePlaceholder, MobileTopbar, NotificationList, StatusBadge, useInfiniteList } from "../components/shared";
import { bumpQueuedLocationRetry, countQueuedRiderLocations, enqueueRiderLocation, getQueuedRiderLocations, removeQueuedLocation } from "../offlineLocationQueue";
import { closeRiderGpsStatusNotification, ensureGpsNotificationPermission, isInstalledPwa, showRiderGpsStatusNotification } from "../pwaGpsStatusNotification";
import { supportedLocales, useI18n } from "../i18n";

const historyStatuses = new Set(["completed", "failed", "cancelled"]);
const dutyActiveStatuses = new Set(["online", "available", "busy"]);
const transferableOrderStatuses = new Set([
  "rider_assigned",
  "rider_accepted",
  "going_to_pickup",
  "arrived_at_pickup",
  "picked_up",
  "going_to_delivery",
  "arrived_at_delivery",
]);
const gpsLinkedOrderStatuses = new Set([
  "picked_up",
  "going_to_delivery",
  "arrived_at_delivery",
  "delivered",
  "rider_accepted",
  "going_to_pickup",
  "arrived_at_pickup",
  "rider_assigned",
]);

const gpsErrorKeys = {
  1: "rider.gps.permissionDenied",
  2: "rider.gps.locationUnavailable",
  3: "rider.gps.timeout",
};

function localizedStatusLabel(status, t) {
  const key = `status.${status}`;
  const translated = t(key);

  return translated === key ? String(status || "").replaceAll("_", " ") : translated;
}

function localizedMoney(amount, locale, t) {
  return `${Number(amount || 0).toLocaleString(locale === "my" ? "my-MM" : "en-US")} ${t("common.currency")}`;
}

function localizedDeliveryFeeLabel(order, locale, t) {
  return order.status === "completed" || Number(order.fee) > 0
    ? localizedMoney(order.fee, locale, t)
    : t("client.deliveryFee.pending");
}

function localizedRiderAction(nextStatus, t) {
  const keys = {
    rider_accepted: "rider.workflow.confirmAccept",
    picked_up: "rider.workflow.pickUp",
    delivered: "rider.workflow.delivered",
    completed: "rider.detail.completeOrder",
  };

  return keys[nextStatus] ? t(keys[nextStatus]) : t("rider.detail.workflowComplete");
}

function distanceMeters(from, to) {
  if (!from || !to) {
    return Number.POSITIVE_INFINITY;
  }

  const earthRadius = 6371000;
  const latitudeA = from.latitude * Math.PI / 180;
  const latitudeB = to.latitude * Math.PI / 180;
  const deltaLatitude = (to.latitude - from.latitude) * Math.PI / 180;
  const deltaLongitude = (to.longitude - from.longitude) * Math.PI / 180;
  const haversine =
    Math.sin(deltaLatitude / 2) ** 2 +
    Math.cos(latitudeA) * Math.cos(latitudeB) * Math.sin(deltaLongitude / 2) ** 2;

  return earthRadius * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

async function getBatteryPercent() {
  if (!navigator.getBattery) {
    return null;
  }

  try {
    const battery = await navigator.getBattery();
    return Math.round(battery.level * 100);
  } catch {
    return null;
  }
}

function shouldDropQueuedLocation(error) {
  if (error?.response?.status !== 422) {
    return false;
  }

  const validationErrors = error?.payload?.errors || {};
  const discardableFields = ["recorded_at", "delivery_order_id", "latitude", "longitude", "source"];

  return discardableFields.some((field) => validationErrors[field]);
}

export function RiderPortal({ splitOrder, appBaseUrl = "", appIconUrl = "", appName, disablePushAlerts, enablePushAlerts, mapTileUrl, markNotificationRead, notifications = [], onGpsEvent, onLocation, onLogout, onRefresh, onStartActive, onStopActive, onThemeChange, orders, progressOrder, pushStatus, riders, saveProfile, searchTransferCandidates, socketStatus = "disconnected", theme, transferOrder, user }) {
  const { t } = useI18n();
  const [page, setPage] = useStoredState("flowdrop.rider.page", "jobs");
  const [expenseOrigin, setExpenseOrigin] = useStoredState("flowdrop.rider.expenseOrigin", "jobs");
  const openExpenses = () => {
    setExpenseOrigin(page === "account" ? "account" : "jobs");
    setPage("expenses");
  };
  const [selectedId, setSelectedId] = useStoredState("flowdrop.rider.selectedOrder", null);
  const rider = riders[0];
  const riderOrders = rider ? orders.filter((order) => order.riderId === rider.id) : [];
  const activeOrders = riderOrders.filter((order) => !historyStatuses.has(order.status));
  const historyOrders = riderOrders.filter((order) => historyStatuses.has(order.status));
  const selectedOrder = riderOrders.find((order) => order.id === selectedId);
  const incompleteOrderCount = activeOrders.length;
  const unreadCount = notifications.filter((notification) => !notification.readAt).length;
  const gpsTracking = useRiderGpsTracking({
    activeOrders,
    appBaseUrl,
    onGpsEvent,
    onLocation,
    onStartActive,
    onStopActive,
    rider,
  });
  const openAccount = () => {
    setSelectedId(null);
    setPage("account");
  };
  const openNotifications = () => {
    setSelectedId(null);
    setPage("notifications");
  };
  const profileMenu = (
    <RiderProfileMenu
      onAccount={openAccount}
      onLogout={onLogout}
      onRefresh={onRefresh}
      onThemeChange={onThemeChange}
      rider={rider}
      socketStatus={socketStatus}
      theme={theme}
      user={user}
    />
  );

  if (!rider) {
    return (
      <div className="mobile-app rider-app">
        <MobileTopbar appIconUrl={appIconUrl} appName={appName} compactActions profileMenu={profileMenu} socketStatus={socketStatus} theme={theme} unreadCount={unreadCount} />
        <main className="mobile-content">
          <MobilePlaceholder icon="bike" title={t("rider.noProfile")} />
        </main>
      </div>
    );
  }

  if (selectedOrder) {
    const isHistory = historyStatuses.has(selectedOrder.status);

    return (
      <div className="mobile-app rider-app">
        <MobileTopbar appIconUrl={appIconUrl} appName={appName} compactActions onNotifications={openNotifications} profileMenu={profileMenu} socketStatus={socketStatus} theme={theme} unreadCount={unreadCount} />
        <main className="mobile-content">
          <RiderJobDetail
            gpsTracking={gpsTracking}
            history={isHistory}
            onBack={() => setSelectedId(null)}
            onComplete={() => {
              setSelectedId(null);
              setPage("history");
            }}
            onProgress={progressOrder}
            onSplit={splitOrder}
            onTransfer={transferOrder}
            onTransferred={() => setSelectedId(null)}
            order={selectedOrder}
            searchTransferCandidates={searchTransferCandidates}
          />
        </main>
      </div>
    );
  }
  return (
    <div className="mobile-app rider-app">
      <MobileTopbar appIconUrl={appIconUrl} appName={appName} compactActions onNotifications={openNotifications} profileMenu={profileMenu} socketStatus={socketStatus} theme={theme} unreadCount={unreadCount} />
      <main className="mobile-content">
        {page === "account" && <RiderExpenseShortcut onOpen={openExpenses} />}
        {page === "expenses" && <RiderExpenseLedger onBack={() => setPage(expenseOrigin === "account" ? "account" : "jobs")} />}
        {page === "jobs" && <RiderJobs gpsTracking={gpsTracking} onExpenses={openExpenses} onOpen={setSelectedId} orders={activeOrders} rider={rider} />}
        {page === "history" && <RiderHistory onOpen={setSelectedId} orders={historyOrders} />}
        {page === "gps" && <GpsStatus activeOrders={activeOrders} gpsTracking={gpsTracking} mapTileUrl={mapTileUrl} rider={rider} />}
        {page === "notifications" && <NotificationList notifications={notifications} onDisablePush={disablePushAlerts} onEnablePush={enablePushAlerts} onRead={markNotificationRead} pushStatus={pushStatus} title={t("common.notifications")} />}
        {page === "account" && <RiderAccount onLogout={onLogout} pushStatus={pushStatus} rider={rider} saveProfile={saveProfile} socketStatus={socketStatus} user={user} />}
      </main>
      <MobileNav
        active={page === "expenses" ? expenseOrigin : page}
        items={[
          ["jobs", "box", t("rider.nav.jobs"), false, incompleteOrderCount],
          ["history", "clock", t("rider.nav.history")],
          ["gps", "location", t("rider.nav.gps")],
          ["notifications", "bell", t("rider.nav.alerts"), false, unreadCount],
          ["account", "user", t("rider.nav.account")],
        ]}
        onNavigate={setPage}
      />
    </div>
  );
}

function riderUserInitials(user, rider, fallback) {
  const name = user?.name || rider?.name || fallback;

  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function RiderProfileAvatar({ large = true, previewUrl = "", rider, user }) {
  const { t } = useI18n();
  const photoUrl = previewUrl || user?.profile_photo_url;
  const className = `profile-avatar${large ? " large" : ""}`;

  return photoUrl
    ? <img alt="" className={className} src={photoUrl} />
    : <span className={className}>{riderUserInitials(user, rider, t("common.rider"))}</span>;
}

function RiderProfileConnectionStatus({ status }) {
  const { t } = useI18n();
  const connected = status === "connected";
  const label = t(connected ? "common.online" : "common.offline");

  return (
    <span aria-label={label} className={`profile-connection-status ${connected ? "connected" : "disconnected"}`} title={label}>
      <span aria-hidden="true" className="profile-connection-dot" />
      {label}
    </span>
  );
}

function RiderProfileMenu({ onAccount, onLogout, onRefresh, onThemeChange, rider, socketStatus, theme, user }) {
  const { locale, setLocale, t } = useI18n();
  const [open, setOpen] = useState(false);
  const [languageModalOpen, setLanguageModalOpen] = useState(false);
  const menuRef = useRef(null);
  const displayName = user?.name || rider?.name || t("common.rider");
  const selectedLocale = supportedLocales.find((item) => item.code === locale) || supportedLocales[0];

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const closeOnOutsideClick = (event) => {
      if (!menuRef.current?.contains(event.target) && !event.target.closest?.(".language-modal")) {
        setOpen(false);
      }
    };
    const closeOnEscape = (event) => {
      if (event.key === "Escape") {
        if (languageModalOpen) {
          setLanguageModalOpen(false);
        } else {
          setOpen(false);
        }
      }
    };

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [languageModalOpen, open]);

  const runAction = (action) => {
    action?.();
    setLanguageModalOpen(false);
    setOpen(false);
  };

  const selectLanguage = (nextLocale) => {
    setLocale?.(nextLocale);
    setLanguageModalOpen(false);
    setOpen(false);
  };

  return (
    <div className="profile-menu rider-profile-menu" ref={menuRef}>
      <button
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={t("rider.profile.openMenu")}
        className={`profile-trigger compact${open ? " active" : ""}`}
        onClick={() => setOpen((current) => !current)}
        type="button"
      >
        <RiderProfileAvatar large={false} rider={rider} user={user} />
      </button>
      {open && (
        <div className="profile-dropdown client-profile-dropdown rider-profile-dropdown glass">
          <div className="profile-dropdown-head">
            <RiderProfileAvatar large={false} rider={rider} user={user} />
            <div className="profile-dropdown-identity">
              <strong>{displayName}</strong>
              <small>{user?.email || rider?.email || t("rider.profile.noEmail")}</small>
            </div>
            <RiderProfileConnectionStatus status={socketStatus} />
          </div>
          <div className="profile-dropdown-settings">
            <button aria-haspopup="dialog" onClick={() => setLanguageModalOpen(true)} type="button">
              <Icon name="globe" size={17} />
              <span>{t("common.language")}</span>
              <span className="profile-row-value">{selectedLocale.menuLabel}</span>
              <Icon className="profile-row-chevron" name="chevronRight" size={16} />
            </button>
            <button onClick={() => runAction(onRefresh)} type="button"><Icon name="refresh" size={17} /> <span>{t("action.refresh")}</span></button>
            <button onClick={() => runAction(onAccount)} type="button"><Icon name="user" size={17} /> <span>{t("rider.nav.account")}</span><Icon className="profile-row-chevron" name="chevronRight" size={16} /></button>
            <div className="profile-dropdown-toggle">
              <span><Icon name={theme === "dark" ? "sun" : "moon"} size={17} /> {t("rider.profile.theme")}</span>
              <DayNightToggle onChange={onThemeChange} theme={theme} />
            </div>
          </div>
          <div className="profile-dropdown-footer">
            <button className="danger" onClick={() => runAction(onLogout)} type="button"><Icon name="close" size={17} /> <span>{t("action.signOut")}</span></button>
          </div>
        </div>
      )}
      {languageModalOpen && createPortal((
        <div className="language-modal-backdrop" onMouseDown={() => setLanguageModalOpen(false)}>
          <section
            aria-labelledby="rider-language-modal-title"
            aria-modal="true"
            className="language-modal"
            onMouseDown={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="language-modal-head">
              <span className="language-modal-icon"><Icon name="globe" size={19} /></span>
              <h2 id="rider-language-modal-title">{t("common.language")}</h2>
              <button aria-label={t("common.close")} className="icon-btn" onClick={() => setLanguageModalOpen(false)} type="button"><Icon name="close" size={18} /></button>
            </div>
            <div className="language-modal-options">
              {supportedLocales.map((item) => {
                const selected = locale === item.code;

                return (
                  <button className={selected ? "active" : ""} key={item.code} onClick={() => selectLanguage(item.code)} type="button">
                    <span className="language-option-code">{item.shortLabel}</span>
                    <span className="language-option-name">{item.menuLabel}</span>
                    <span className="language-option-check">{selected && <Icon name="check" size={16} />}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      ), document.querySelector(".app-root") || document.body)}
    </div>
  );
}

function RiderAccount({ onLogout, pushStatus, rider, saveProfile, socketStatus, user }) {
  const { t } = useI18n();
  const [form, setForm] = useState({
    name: user?.name || rider?.name || "",
    email: user?.email || rider?.email || "",
    phone: user?.phone || rider?.phone || "",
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
      name: user?.name || rider?.name || "",
      email: user?.email || rider?.email || "",
      phone: user?.phone || rider?.phone || "",
    }));
  }, [rider?.email, rider?.name, rider?.phone, user?.email, user?.name, user?.phone]);

  useEffect(() => {
    if (!form.photoFile) {
      setPhotoPreview("");
      return undefined;
    }

    const previewUrl = URL.createObjectURL(form.photoFile);
    setPhotoPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [form.photoFile]);

  const update = (key, value) => {
    setSaved(false);
    setError("");
    setForm((current) => ({ ...current, [key]: value }));
  };

  const errorMessage = (profileError) =>
    profileError?.payload?.message ||
    Object.values(profileError?.payload?.errors || {})?.[0]?.[0] ||
    profileError?.message ||
    t("rider.account.saveError");

  const handleSubmit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setSaved(false);
    setError("");

    if (form.password && form.password !== form.passwordConfirmation) {
      setError(t("rider.account.passwordMismatch"));
      setSaving(false);
      return;
    }

    try {
      await saveProfile?.(form);
      setForm((current) => ({
        ...current,
        currentPassword: "",
        password: "",
        passwordConfirmation: "",
        photoFile: null,
      }));
      setSaved(true);
    } catch (profileError) {
      setError(errorMessage(profileError));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="page-section rider-account-page">
      <p className="eyebrow">{t("rider.account.account")}</p>
      <h1>{t("rider.account.title")}</h1>
      <AccountHealthPanel pushStatus={pushStatus} socketStatus={socketStatus} />
      <form className="account-panel glass rider-account-form" onSubmit={handleSubmit}>
        <div className="profile-summary glass">
          <RiderProfileAvatar previewUrl={photoPreview} rider={rider} user={user} />
          <div>
            <strong>{form.name || t("common.rider")}</strong>
            <small>{rider?.id || t("rider.account.riderAccount")} - {rider?.status ? localizedStatusLabel(rider.status, t) : t("rider.account.activeFallback")}</small>
          </div>
        </div>
        <label className="photo-upload glass">
          <RiderProfileAvatar previewUrl={photoPreview} rider={rider} user={user} />
          <span><strong>{t("rider.account.photo")}</strong><small>{t("rider.account.fileHelp")}</small></span>
          <input
            accept="image/*"
            onChange={(event) => update("photoFile", event.target.files?.[0] || null)}
            type="file"
          />
        </label>
        <RiderProfileField label={t("rider.account.fullName")} onChange={(value) => update("name", value)} required value={form.name} />
        <RiderProfileField inputMode="tel" label={t("rider.account.phoneNumber")} onChange={(value) => update("phone", value)} required value={form.phone} />
        <RiderProfileField label={t("rider.account.email")} onChange={(value) => update("email", value)} required type="email" value={form.email} />
        <div className="rider-password-group">
          <span className="eyebrow">{t("rider.account.password")}</span>
          <RiderProfileField label={t("rider.account.currentPassword")} onChange={(value) => update("currentPassword", value)} type="password" value={form.currentPassword} />
          <RiderProfileField label={t("rider.account.newPassword")} onChange={(value) => update("password", value)} type="password" value={form.password} />
          <RiderProfileField label={t("rider.account.confirmPassword")} onChange={(value) => update("passwordConfirmation", value)} type="password" value={form.passwordConfirmation} />
        </div>
        {error && <p className="auth-error">{error}</p>}
        {saved && <p className="profile-success">{t("rider.account.saved")}</p>}
        <button className="btn primary full" disabled={saving} type="submit">{saving ? t("common.saving") : t("action.saveProfile")}</button>
      </form>
      <button className="btn secondary full account-logout" onClick={onLogout} type="button">
        <Icon name="lock" size={16} /> {t("action.logout")}
      </button>
    </section>
  );
}

function RiderProfileField({ inputMode, label, onChange, required = false, type = "text", value }) {
  return (
    <label className="form-field">
      <span>{label}</span>
      <input inputMode={inputMode} onChange={(event) => onChange(event.target.value)} required={required} type={type} value={value} />
    </label>
  );
}

function useRiderGpsTracking({ activeOrders, appBaseUrl, onGpsEvent, onLocation, onStartActive, onStopActive, rider }) {
  const { locale, t } = useI18n();
  const [permission, setPermission] = useState("unknown");
  const [trackingState, setTrackingState] = useState("idle");
  const [message, setMessage] = useState("");
  const [messageKey, setMessageKey] = useState("");
  const [lastPosition, setLastPosition] = useState(rider?.currentLocation || null);
  const [lastSentAt, setLastSentAt] = useState(rider?.currentLocation?.recordedAt || "");
  const [queuedCount, setQueuedCount] = useState(0);
  const [flushing, setFlushing] = useState(false);
  const [sending, setSending] = useState(false);
  const watchIdRef = useRef(null);
  const lastSentRef = useRef(null);
  const lastForegroundRefreshRef = useRef(0);
  const riderRef = useRef(rider);
  const ordersRef = useRef(activeOrders);
  const onGpsEventRef = useRef(onGpsEvent);
  const onLocationRef = useRef(onLocation);
  const lastGpsEventRef = useRef({});
  const appBaseUrlRef = useRef(appBaseUrl);
  const dutyActive = Boolean(rider && dutyActiveStatuses.has(rider.status));

  useEffect(() => {
    riderRef.current = rider;
    ordersRef.current = activeOrders;
    appBaseUrlRef.current = appBaseUrl;
    onGpsEventRef.current = onGpsEvent;
    onLocationRef.current = onLocation;
  }, [activeOrders, appBaseUrl, onGpsEvent, onLocation, rider]);

  useEffect(() => {
    if (rider?.currentLocation) {
      setLastPosition(rider.currentLocation);
      setLastSentAt(rider.currentLocation.recordedAt || "");
      lastSentRef.current = {
        latitude: rider.currentLocation.latitude,
        longitude: rider.currentLocation.longitude,
        sentAt: rider.currentLocation.recordedAt ? new Date(rider.currentLocation.recordedAt).getTime() : Date.now(),
      };
    }
  }, [rider?.currentLocation]);

  useEffect(() => {
    if (!navigator.permissions?.query) {
      return undefined;
    }

    let cancelled = false;
    let permissionStatus = null;

    navigator.permissions.query({ name: "geolocation" })
      .then((status) => {
        if (cancelled) {
          return;
        }

        permissionStatus = status;
        setPermission(status.state);
        status.onchange = () => setPermission(status.state);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (permissionStatus) {
        permissionStatus.onchange = null;
      }
    };
  }, []);

  useEffect(() => {
    refreshQueuedCount();
  }, [rider?._apiId]);

  const stopWatcher = () => {
    if (watchIdRef.current !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  };

  const refreshQueuedCount = async () => {
    setQueuedCount(await countQueuedRiderLocations(riderRef.current));
  };

  const queueLocation = async (payload, { key = "", text = "" } = {}) => {
    await enqueueRiderLocation(riderRef.current, payload);
    await refreshQueuedCount();
    setTrackingState("warning");
    setMessage(text);
    setMessageKey(key);
    showRiderGpsStatusNotification({
      appBaseUrl: appBaseUrlRef.current,
      lastSentAt,
      locale,
      queuedCount: queuedCount + 1,
      state: "warning",
    }).catch(() => {});
  };

  const updateGpsStatusNotification = (details = {}) => {
    showRiderGpsStatusNotification({
      appBaseUrl: appBaseUrlRef.current,
      accuracy: details.accuracy ?? lastPosition?.accuracy ?? null,
      lastSentAt: details.lastSentAt || lastSentAt,
      locale,
      queuedCount: details.queuedCount ?? queuedCount,
      state: details.state || trackingState,
    }).catch(() => {});
  };

  const reportGpsEvent = async (event, details = {}) => {
    const activeRider = riderRef.current;

    if (!activeRider?._apiId || !onGpsEventRef.current) {
      return;
    }

    const now = Date.now();
    const lastReportedAt = lastGpsEventRef.current[event] || 0;

    if (now - lastReportedAt < 60000) {
      return;
    }

    lastGpsEventRef.current[event] = now;

    try {
      await onGpsEventRef.current(activeRider, {
        event,
        message: details.message || message || (messageKey ? t(messageKey) : ""),
        permission: details.permission || permission,
        trackingState: details.trackingState || trackingState,
        queuedCount: details.queuedCount ?? queuedCount,
        accuracy: details.accuracy ?? null,
        occurredAt: new Date(now).toISOString(),
      });
    } catch (error) {
      console.warn("[gps] event_report_failed", {
        event,
        message: error?.message,
      });
    }
  };

  const flushQueuedLocations = async () => {
    const activeRider = riderRef.current;

    if (!activeRider?._apiId || !onLocationRef.current || !navigator.onLine) {
      await refreshQueuedCount();
      return;
    }

    const queuedLocations = await getQueuedRiderLocations(activeRider);

    if (queuedLocations.length === 0) {
      setQueuedCount(0);
      return;
    }

    setFlushing(true);

    try {
      for (const record of queuedLocations) {
        try {
          await onLocationRef.current(activeRider, record.payload);
          await removeQueuedLocation(record.id);
        } catch (error) {
          if (shouldDropQueuedLocation(error)) {
            await removeQueuedLocation(record.id);
            continue;
          }

          await bumpQueuedLocationRetry(record);
          break;
        }
      }
    } finally {
      await refreshQueuedCount();
      setFlushing(false);
    }
  };

  const handleGpsError = (error) => {
    const nextPermission = error.code === 1 ? "denied" : permission;
    const eventByCode = {
      1: "permission_denied",
      2: "position_unavailable",
      3: "timeout",
    };
    const nextMessageKey = gpsErrorKeys[error.code] || "rider.gps.couldNotRead";
    const nextMessage = t(nextMessageKey);

    setPermission(nextPermission);
    setTrackingState("warning");
    setMessage("");
    setMessageKey(nextMessageKey);
    updateGpsStatusNotification({ state: "warning" });
    reportGpsEvent(eventByCode[error.code] || "position_unavailable", {
      message: nextMessage,
      permission: nextPermission,
      trackingState: "warning",
    });
  };

  const requestCurrentPosition = () => {
    if (!navigator.geolocation) {
      const unsupportedMessage = t("rider.gps.browserUnsupported");

      setTrackingState("warning");
      setMessage("");
      setMessageKey("rider.gps.browserUnsupported");
      reportGpsEvent("unsupported", {
        message: unsupportedMessage,
        trackingState: "warning",
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => sendPosition(position, { force: true }),
      handleGpsError,
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
    );
  };

  const startWatcher = () => {
    if (!navigator.geolocation) {
      const unsupportedMessage = t("rider.gps.browserUnsupported");

      setTrackingState("warning");
      setMessage("");
      setMessageKey("rider.gps.browserUnsupported");
      reportGpsEvent("unsupported", {
        message: unsupportedMessage,
        trackingState: "warning",
      });
      return;
    }

    if (watchIdRef.current !== null) {
      return;
    }

    setTrackingState("starting");
    setMessage("");
    setMessageKey("");
    updateGpsStatusNotification({ state: "starting" });
    requestCurrentPosition();

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => sendPosition(position),
      handleGpsError,
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );
  };

  const resumeForegroundTracking = () => {
    if (!dutyActive) {
      refreshQueuedCount();
      return;
    }

    const now = Date.now();

    if (now - lastForegroundRefreshRef.current < 3000) {
      return;
    }

    lastForegroundRefreshRef.current = now;
    flushQueuedLocations();

    if (watchIdRef.current === null) {
      startWatcher();
      return;
    }

    requestCurrentPosition();
  };

  const sendPosition = async (position, { force = false } = {}) => {
    const activeRider = riderRef.current;

    if (!activeRider?._apiId || !onLocationRef.current) {
      return;
    }

    const coords = position.coords;
    const now = Date.now();
    const nextPoint = {
      latitude: coords.latitude,
      longitude: coords.longitude,
    };
    const lastSent = lastSentRef.current;
    const distance = distanceMeters(lastSent, nextPoint);
    const moving = Number(coords.speed || 0) > 0.5 || distance >= 15;
    const minInterval = moving ? 15000 : 45000;
    const elapsed = lastSent?.sentAt ? now - lastSent.sentAt : Number.POSITIVE_INFINITY;

    if (!force && lastSent && elapsed < minInterval && distance < 15) {
      setLastPosition((current) => ({
        ...current,
        ...nextPoint,
        accuracy: coords.accuracy ?? current?.accuracy ?? null,
        speed: coords.speed ?? current?.speed ?? null,
        heading: coords.heading ?? current?.heading ?? null,
      }));
      return;
    }

    const activeDelivery = ordersRef.current.find((order) => gpsLinkedOrderStatuses.has(order.status)) || ordersRef.current[0];
    const recordedAt = new Date(position.timestamp || now).toISOString();
    const batteryPercent = await getBatteryPercent();
    const locationPayload = {
      deliveryOrderApiId: activeDelivery?._apiId || null,
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: coords.accuracy ?? null,
      speed: coords.speed ?? null,
      heading: coords.heading ?? null,
      batteryPercent,
      recordedAt,
      source: "browser",
    };

    setLastPosition({
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: coords.accuracy ?? null,
      speed: coords.speed ?? null,
      heading: coords.heading ?? null,
      batteryPercent,
      recordedAt,
      source: "browser",
    });

    if (!navigator.onLine) {
      lastSentRef.current = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        sentAt: now,
      };
      const queueMessage = t("rider.gps.networkQueued");

      await queueLocation(locationPayload, { key: "rider.gps.networkQueued" });
      reportGpsEvent("offline_queued", {
        message: queueMessage,
        queuedCount: queuedCount + 1,
        trackingState: "warning",
      });
      return;
    }

    setSending(true);

    try {
      await flushQueuedLocations();
      await onLocationRef.current(activeRider, locationPayload);
      lastSentRef.current = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        sentAt: now,
      };
      setPermission("granted");
      setTrackingState(coords.accuracy && coords.accuracy > 100 ? "warning" : "active");
      setMessage("");
      setMessageKey(coords.accuracy && coords.accuracy > 100 ? "rider.gps.weakAccuracy" : "");
      updateGpsStatusNotification({
        accuracy: coords.accuracy ?? null,
        lastSentAt: recordedAt,
        state: coords.accuracy && coords.accuracy > 100 ? "warning" : "active",
      });
      if (coords.accuracy && coords.accuracy > 100) {
        reportGpsEvent("poor_accuracy", {
          message: t("rider.gps.weakAccuracy"),
          permission: "granted",
          trackingState: "warning",
          accuracy: coords.accuracy,
        });
      }
      setLastSentAt(recordedAt);
    } catch (error) {
      lastSentRef.current = {
        latitude: coords.latitude,
        longitude: coords.longitude,
        sentAt: now,
      };
      const queueError = error?.payload?.message ||
        Object.values(error?.payload?.errors || {})?.[0]?.[0] ||
        error?.message || "";
      await queueLocation(locationPayload, queueError
        ? { text: queueError }
        : { key: "rider.gps.sendQueuedError" });
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (!dutyActive) {
      stopWatcher();
      setTrackingState("idle");
      setMessage("");
      setMessageKey("");
      closeRiderGpsStatusNotification().catch(() => {});
      return undefined;
    }

    startWatcher();

    return () => {
      stopWatcher();
      closeRiderGpsStatusNotification().catch(() => {});
    };
  }, [dutyActive, locale, permission, rider?._apiId]);

  useEffect(() => {
    const handleOnline = () => resumeForegroundTracking();
    const handleFocus = () => resumeForegroundTracking();
    const handlePageShow = () => resumeForegroundTracking();
    const handleVisible = () => {
      if (document.visibilityState === "visible") {
        resumeForegroundTracking();
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("pageshow", handlePageShow);
    document.addEventListener("visibilitychange", handleVisible);

    if (dutyActive) {
      flushQueuedLocations();
    }

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("pageshow", handlePageShow);
      document.removeEventListener("visibilitychange", handleVisible);
    };
  }, [dutyActive, locale, rider?._apiId]);

  const startDuty = async () => {
    setTrackingState("starting");
    setMessage("");
    setMessageKey("");

    try {
      await ensureGpsNotificationPermission();
      await onStartActive?.(rider);
      updateGpsStatusNotification({ state: "starting" });
      await flushQueuedLocations();
    } catch (error) {
      setTrackingState("warning");
      const startError = error?.payload?.message ||
        Object.values(error?.payload?.errors || {})?.[0]?.[0] ||
        error?.message || "";
      setMessage(startError);
      setMessageKey(startError ? "" : "rider.gps.startError");
    }
  };

  const stopDuty = async () => {
    stopWatcher();
    setTrackingState("idle");
    setMessage("");
    setMessageKey("");
    closeRiderGpsStatusNotification().catch(() => {});

    try {
      await onStopActive?.(rider);
    } catch (error) {
      setTrackingState("warning");
      const stopError = error?.payload?.message ||
        Object.values(error?.payload?.errors || {})?.[0]?.[0] ||
        error?.message || "";
      setMessage(stopError);
      setMessageKey(stopError ? "" : "rider.gps.stopError");
    }
  };

  return {
    dutyActive,
    flushing,
    lastPosition,
    lastSentAt,
    message: message || (messageKey ? t(messageKey) : ""),
    permission,
    pwaInstalled: isInstalledPwa(),
    queuedCount,
    refreshPosition: requestCurrentPosition,
    sending,
    startDuty,
    stopDuty,
    trackingState,
  };
}

function RiderExpenseShortcut({ onOpen }) {
  const { t } = useI18n();

  return (
    <button className="rider-expense-shortcut" onClick={onOpen} type="button">
      <span className="rider-expense-shortcut-icon"><Icon name="wallet" size={18} /></span>
      <span>{t("expense.shortcut")}</span>
      <Icon name="chevronRight" size={18} />
    </button>
  );
}

function RiderJobs({ gpsTracking, onExpenses, onOpen, orders, rider }) {
  const { locale, t } = useI18n();
  const gpsLabel = gpsTracking.dutyActive
    ? (gpsTracking.lastSentAt
        ? t("rider.jobs.gpsActive", { time: new Date(gpsTracking.lastSentAt).toLocaleTimeString(locale === "my" ? "my-MM" : "en-US") })
        : t("rider.jobs.gpsStarting"))
    : t("rider.jobs.gpsInactive");
  const queueLabel = gpsTracking.queuedCount > 0
    ? t("rider.jobs.queueSuffix", { count: gpsTracking.queuedCount })
    : "";
  const pagedOrders = useInfiniteList(orders, {
    pageSize: 8,
    resetKey: orders.map((order) => order.id).join("|"),
  });

  return (
    <>
      <section className="rider-hero">
        <div>
          <p className="eyebrow">{t("rider.jobs.workspace")}</p>
          <h1>{t("rider.jobs.greeting", { name: rider.name.split(" ")[0] })}</h1>
          <p><span className={`online-dot ${gpsTracking.dutyActive ? "" : "offline"}`} /> {gpsLabel}{queueLabel}</p>
        </div>
        <label className="availability">
          <small>{t(gpsTracking.dutyActive ? "rider.jobs.active" : "rider.jobs.offline")}</small>
          <input checked={gpsTracking.dutyActive} onChange={(event) => (event.target.checked ? gpsTracking.startDuty() : gpsTracking.stopDuty())} type="checkbox" />
          <i />
        </label>
      </section>
      <section className="mini-metrics">
        <div className="glass"><small>{t("rider.jobs.activeJobs")}</small><strong>{orders.length}</strong></div>
        <div className="glass"><small>{t("rider.jobs.cashHeld")}</small><strong>{localizedMoney(rider.cashHeld, locale, t)}</strong></div>
      </section>
      <RiderExpenseShortcut onOpen={onExpenses} />
      <section className="section-block">
        <div className="section-heading"><div><span className="eyebrow">{t("rider.jobs.today")}</span><h2>{t("rider.jobs.activeAssignments")}</h2></div></div>
        <div className="delivery-list">
          {orders.length === 0 && <MobilePlaceholder icon="box" title={t("rider.jobs.noActive")} />}
          {pagedOrders.visibleItems.map((order) => (
            <button className="delivery-list-card rider-job glass" key={order.id} onClick={() => onOpen(order.id)} type="button">
              <div className="card-row">
                <span className="order-code">{order.id}</span>
                <div className="order-badge-group">
                  <ImportantOrderBadge important={order.important} />
                  <StatusBadge status={order.status} />
                </div>
              </div>
              <AddressBlock from={order.pickup} to={order.destination} />
              <div className="job-meta">
                <span><Icon name="wallet" size={14} /> {t("rider.jobs.deliveryFee", { fee: localizedDeliveryFeeLabel(order, locale, t) })}</span>
                <span><Icon name="clock" size={14} /> {order.updatedAt}</span>
              </div>
              <span className="btn primary full">{t("rider.jobs.viewNext")} <Icon name="arrowRight" size={16} /></span>
            </button>
          ))}
        </div>
        <InfiniteListFooter
          hasMore={pagedOrders.hasMore}
          label={t("rider.jobs.loadMore")}
          onLoadMore={pagedOrders.loadMore}
          showing={pagedOrders.showing}
          total={pagedOrders.total}
        />
      </section>
    </>
  );
}

function RiderHistory({ onOpen, orders }) {
  const { locale, t } = useI18n();
  const [filter, setFilter] = useStoredState("flowdrop.rider.historyFilter", "all");
  const filteredOrders = filter === "all" ? orders : orders.filter((order) => order.status === filter);
  const completedCount = orders.filter((order) => order.status === "completed").length;
  const deliveryFeesTotal = filteredOrders.reduce((total, order) => total + deliveryFeeCashDue(order), 0);
  const pagedOrders = useInfiniteList(filteredOrders, {
    pageSize: 8,
    resetKey: `${filter}:${filteredOrders.map((order) => order.id).join("|")}`,
  });

  return (
    <section className="page-section">
      <p className="eyebrow">{t("rider.history.pastAssignments")}</p>
      <h1>{t("rider.history.title")}</h1>
      <section className="mini-metrics history-metrics">
        <div className="glass"><small>{t("rider.history.totalJobs")}</small><strong>{orders.length}</strong></div>
        <div className="glass"><small>{t("rider.history.completed")}</small><strong>{completedCount}</strong></div>
        <div className="glass"><small>{t("rider.history.deliveryFees")}</small><strong>{localizedMoney(deliveryFeesTotal, locale, t)}</strong></div>
      </section>
      <div className="filter-pills">
        {[
          ["all", t("rider.history.all")],
          ["completed", t("rider.history.completed")],
          ["failed", t("rider.history.failed")],
          ["cancelled", t("rider.history.cancelled")],
        ].map(([value, label]) => (
          <button className={filter === value ? "active" : ""} key={value} onClick={() => setFilter(value)} type="button">{label}</button>
        ))}
      </div>
      <div className="delivery-list">
        {filteredOrders.length === 0 && <MobilePlaceholder icon="clock" title={t("rider.history.noMatching")} />}
        {pagedOrders.visibleItems.map((order) => (
          <button className="delivery-list-card rider-job glass" key={order.id} onClick={() => onOpen(order.id)} type="button">
            <div className="card-row">
              <span className="order-code">{order.id}</span>
              <div className="order-badge-group">
                <ImportantOrderBadge important={order.important} />
                <StatusBadge status={order.status} />
              </div>
            </div>
            <AddressBlock from={order.pickup} to={order.destination} />
            <div className="job-meta">
              <span><Icon name="wallet" size={14} /> {t("rider.jobs.deliveryFee", { fee: localizedDeliveryFeeLabel(order, locale, t) })}</span>
              <span><Icon name="clock" size={14} /> {order.updatedAt}</span>
            </div>
            <span className="history-detail-link">{t("rider.history.viewDetails")} <Icon name="chevronRight" size={15} /></span>
          </button>
        ))}
      </div>
      <InfiniteListFooter
        hasMore={pagedOrders.hasMore}
        label={t("rider.history.loadMore")}
        onLoadMore={pagedOrders.loadMore}
        showing={pagedOrders.showing}
        total={pagedOrders.total}
      />
    </section>
  );
}

function RiderStopCard({ type, contact, address, phone }) {
  const { t } = useI18n();
  const dialNumber = String(phone || "").replace(/[^\d+]/g, "");
  const label = t(`rider.detail.${type}`);

  return (
    <section className={`stop-card rider-stop-card ${type} glass`}>
      <div className="rider-stop-icon"><Icon name={type === "pickup" ? "box" : "mapPin"} size={19} /></div>
      <div className="rider-stop-info">
        <p className="eyebrow">{label}</p>
        {contact && <h3>{contact}</h3>}
        {address && <p className="rider-stop-address">{address}</p>}
        <small>{phone || t("rider.detail.noPhone")}</small>
      </div>
      {dialNumber ? (
        <a aria-label={`${t("rider.detail.call")} · ${label}${contact ? ` · ${contact}` : ""}`} className="btn rider-stop-call" href={`tel:${dialNumber}`}>
          <Icon name="phone" size={15} /> {t("rider.detail.call")}
        </a>
      ) : (
        <button className="btn rider-stop-call" disabled title={t("rider.detail.noPhone")} type="button"><Icon name="phone" size={15} /> {t("rider.detail.call")}</button>
      )}
    </section>
  );
}

function RiderJobDetail({ onSplit, gpsTracking, history = false, onComplete, onTransfer, onTransferred, order, onBack, onProgress, searchTransferCandidates }) {
  const { locale, t } = useI18n();
  const [completing, setCompleting] = useState(false);
  const [feeInput, setFeeInput] = useState("");
  const [pickupOpen, setPickupOpen] = useState(false);
  const [pickupForm, setPickupForm] = useState({
    receiver: order.receiver || "",
    receiverPhone: order.receiverPhone || "",
    destination: order.destination || "",
    codEnabled: Boolean(order.codEnabled),
    cod: order.cod ?? "",
  });
  const [issueOpen, setIssueOpen] = useState(false);
  const [issueNote, setIssueNote] = useState("");
  const [actionError, setActionError] = useState("");
  const [progressing, setProgressing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [splitOpen, setSplitOpen] = useState(false);
  const action = nextRiderActions[order.status];
  const isCompleteStep = action?.[1] === "completed";
  const canReportIssue = !history && !["delivered", "completed", "failed", "cancelled"].includes(order.status);
  const canTransfer = !history && transferableOrderStatuses.has(order.status);

  const errorMessage = (error) =>
    error?.payload?.message ||
    Object.values(error?.payload?.errors || {})?.[0]?.[0] ||
    error?.message ||
    t("rider.detail.updateError");

  const handleAction = async () => {
    if (!action) {
      return;
    }

    setActionError("");

    if (isCompleteStep) {
      setCompleting(true);
      return;
    }

    if (action[1] === "picked_up") {
      setPickupOpen(true);
      return;
    }

    setProgressing(true);

    try {
      await onProgress(order.id, action[1]);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setProgressing(false);
    }
  };

  const confirmPickup = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setActionError("");

    try {
      await onProgress(order.id, "picked_up", undefined, "", {
        receiver_name: pickupForm.receiver,
        receiver_phone: pickupForm.receiverPhone,
        receiver_address: pickupForm.destination,
        product_payment_method: pickupForm.codEnabled ? "rider_collects" : "already_paid",
        cod_amount: pickupForm.codEnabled ? Number(pickupForm.cod || 0) : 0,
      });
      gpsTracking?.refreshPosition?.();
      setPickupOpen(false);
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmComplete = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setActionError("");

    try {
      await onProgress(order.id, "completed", Number(feeInput || 0));
      setCompleting(false);
      onComplete?.();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  const reportIssue = async (status) => {
    setSubmitting(true);
    setActionError("");

    try {
      await onProgress(order.id, status, undefined, issueNote);
      setIssueOpen(false);
      onComplete?.();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="page-section rider-detail">
      <button className="back-btn" onClick={onBack} type="button"><Icon name="chevronLeft" size={17} /> {t(history ? "rider.history.title" : "rider.jobs.activeAssignments")}</button>
      <div className="card-row">
        <div><p className="eyebrow">{t(history ? "rider.detail.deliveryRecord" : "rider.detail.activeAssignment")}</p><h1>{order.id}</h1></div>
        <div className="order-badge-group">
          <ImportantOrderBadge important={order.important} />
          <StatusBadge status={order.status} />
        </div>
      </div>
      {order.splitFromCode && <p className="muted">{t("split.from")} {order.splitFromCode}</p>}
      {!history && (canSplitOrder(order) || canTransfer) && <div className="rider-order-actions">
        {canSplitOrder(order) && <button className="btn secondary" onClick={() => setSplitOpen(true)} type="button"><Icon name="split" size={16} /> {t("split.title")}</button>}
        {canTransfer && <button className="btn secondary" onClick={() => setTransferOpen(true)} type="button"><Icon name="bike" size={16} /> {t("rider.detail.transferOrder")}</button>}
      </div>}
      {splitOpen && <SplitOrderDialog order={order} onSplit={onSplit} close={() => setSplitOpen(false)} />}
      <RiderStopCard type="pickup" contact={order.pickupContact} address={order.pickup} phone={order.pickupPhone} />
      <RiderStopCard type="delivery" contact={order.receiver} address={order.destination} phone={order.receiverPhone} />
      {(order.clientNote?.trim() || order.internalNote?.trim()) && (
        <section className="rider-order-notes glass">
          {order.clientNote?.trim() && <div><p className="eyebrow">{t("rider.detail.clientNote")}</p><p className="rider-order-note-text">{order.clientNote}</p></div>}
          {order.internalNote?.trim() && <div><p className="eyebrow">{t("rider.detail.internalNote")}</p><p className="rider-order-note-text">{order.internalNote}</p></div>}
        </section>
      )}
      <section className="order-summary glass">
        <div><small>{t("rider.detail.product")}</small><strong>{order.product}</strong></div>
        <div><small>{t("rider.detail.deliveryFee")}</small><strong>{localizedDeliveryFeeLabel(order, locale, t)}</strong></div>
        <div><small>{t("rider.detail.productCod")}</small><strong>{order.codEnabled ? (Number(order.cod) > 0 ? `${t("common.on")} - ${localizedMoney(order.cod, locale, t)}` : t("common.on")) : t("common.off")}</strong></div>
        {history && <div><small>{t("rider.detail.lastUpdated")}</small><strong>{order.updatedAt}</strong></div>}
        {order.codEnabled && (
          <p className="cod-warning-note">
            <Icon name="wallet" size={15} />
            {t("rider.detail.codWarning")}
          </p>
        )}
        {order.fragile && <p className="warning-note">{t("rider.detail.fragileWarning")}</p>}
      </section>
      {!history && isCompleteStep && (
        <section className="cash-note glass">
          <span><Icon name="wallet" size={18} /></span>
          <div>
            <strong>{t("rider.detail.collectFee")}</strong>
            <small>{t("rider.detail.collectFeeHelp")}</small>
          </div>
        </section>
      )}
      {actionError && <p className="auth-error request-error">{actionError}</p>}
      {!history && (
        <div className="sticky-actions glass">
          <button className="btn secondary" disabled={!canReportIssue || progressing} onClick={() => setIssueOpen(true)} type="button"><Icon name="more" size={16} /> {t("rider.detail.issue")}</button>
          <button className="btn primary grow" disabled={!action || progressing} onClick={handleAction} type="button">
            {progressing ? t("common.saving") : action ? localizedRiderAction(action[1], t) : t("rider.detail.workflowComplete")} <Icon name="arrowRight" size={16} />
          </button>
        </div>
      )}
      {pickupOpen && (
        <div className="modal-backdrop">
          <form className="operation-modal glass rider-complete-modal rider-pickup-modal" onSubmit={confirmPickup}>
            <div className="drawer-header">
              <div>
                <p className="eyebrow">{t("rider.detail.pickupEyebrow")}</p>
                <h2>{t("rider.detail.destinationAndCod")}</h2>
              </div>
              <button aria-label={t("common.close")} className="icon-btn" onClick={() => setPickupOpen(false)} type="button"><Icon name="close" /></button>
            </div>
            <p className="muted">{t("rider.detail.pickupConfirmHelp")}</p>
            {actionError && <p className="auth-error">{actionError}</p>}
            <div className="rider-pickup-fields">
              <label className="form-field">
                <span>{t("rider.detail.destinationName")}</span>
                <input
                  onChange={(event) => setPickupForm((current) => ({ ...current, receiver: event.target.value }))}
                  value={pickupForm.receiver}
                />
              </label>
              <label className="form-field">
                <span>{t("rider.detail.destinationPhone")}</span>
                <input
                  inputMode="tel"
                  onChange={(event) => setPickupForm((current) => ({ ...current, receiverPhone: event.target.value }))}
                  required
                  value={pickupForm.receiverPhone}
                />
              </label>
              <label className="form-field">
                <span>{t("rider.detail.destinationAddress")}</span>
                <input
                  onChange={(event) => setPickupForm((current) => ({ ...current, destination: event.target.value }))}
                  required
                  value={pickupForm.destination}
                />
              </label>
              <label className="switch-row glass">
                <span><strong>{t("rider.detail.productCod")}</strong><small>{t("rider.detail.codCollectHelp")}</small></span>
                <input
                  checked={pickupForm.codEnabled}
                  onChange={(event) => setPickupForm((current) => ({ ...current, codEnabled: event.target.checked }))}
                  type="checkbox"
                />
                <i />
              </label>
              {pickupForm.codEnabled && (
                <label className="form-field">
                  <span>{t("rider.detail.codAmountMmk")}</span>
                  <input
                    inputMode="numeric"
                    min="0"
                    onChange={(event) => setPickupForm((current) => ({ ...current, cod: event.target.value }))}
                    required
                    type="number"
                    value={pickupForm.cod}
                  />
                </label>
              )}
            </div>
            <div className="modal-actions">
              <button className="btn secondary" onClick={() => setPickupOpen(false)} type="button">{t("action.cancel")}</button>
              <button className="btn primary grow" disabled={submitting} type="submit">
                {submitting ? t("common.saving") : t("rider.workflow.pickUp")} <Icon name="check" size={16} />
              </button>
            </div>
          </form>
        </div>
      )}
      {transferOpen && (
        <RiderTransferModal
          close={() => setTransferOpen(false)}
          onTransfer={onTransfer}
          onTransferred={onTransferred}
          order={order}
          searchCandidates={searchTransferCandidates}
        />
      )}
      {completing && (
        <div className="modal-backdrop">
          <form className="operation-modal glass rider-complete-modal" onSubmit={confirmComplete}>
            <div className="drawer-header">
              <div>
                <p className="eyebrow">{t("rider.detail.completeDelivery")}</p>
                <h2>{t("rider.detail.finalFee")}</h2>
              </div>
              <button aria-label={t("common.close")} className="icon-btn" onClick={() => setCompleting(false)} type="button"><Icon name="close" /></button>
            </div>
            <p className="muted">{t("rider.detail.completeHelp")}</p>
            <div className={`complete-cod-summary ${order.codEnabled ? "active" : ""}`}>
              <span><Icon name="wallet" size={16} /></span>
              <div>
                <small>{t("rider.detail.productCod")}</small>
                <strong>{t(order.codEnabled ? "common.on" : "common.off")}</strong>
              </div>
              {order.codEnabled && (
                <div>
                  <small>{t("rider.detail.codAmount")}</small>
                  <strong>{localizedMoney(order.cod, locale, t)}</strong>
                </div>
              )}
            </div>
            {actionError && <p className="auth-error">{actionError}</p>}
            <label className="field-label">{t("rider.detail.deliveryFeeMmk")}</label>
            <div className="fee-amount-input">
              <Icon name="wallet" size={18} />
              <input
                autoFocus
                className="text-input"
                inputMode="numeric"
                min="0"
                onChange={(event) => setFeeInput(event.target.value)}
                placeholder="3000"
                required
                type="number"
                value={feeInput}
              />
              <span>{t("common.currency")}</span>
            </div>
            <div className="modal-actions">
              <button className="btn secondary" onClick={() => setCompleting(false)} type="button">{t("action.cancel")}</button>
              <button className="btn primary grow" disabled={submitting} type="submit">
                {submitting ? t("common.saving") : t("rider.detail.completeOrder")} <Icon name="check" size={16} />
              </button>
            </div>
          </form>
        </div>
      )}
      {issueOpen && (
        <div className="modal-backdrop">
          <form className="operation-modal glass rider-complete-modal" onSubmit={(event) => event.preventDefault()}>
            <div className="drawer-header">
              <div>
                <p className="eyebrow">{t("rider.detail.deliveryIssue")}</p>
                <h2>{t("rider.detail.reportProblem")}</h2>
              </div>
              <button aria-label={t("common.close")} className="icon-btn" onClick={() => setIssueOpen(false)} type="button"><Icon name="close" /></button>
            </div>
            <p className="muted">{t("rider.detail.issueHelp")}</p>
            {actionError && <p className="auth-error">{actionError}</p>}
            <label className="form-field">
              <span>{t("rider.detail.issueNote")}</span>
              <input onChange={(event) => setIssueNote(event.target.value)} placeholder={t("rider.detail.issuePlaceholder")} value={issueNote} />
            </label>
            <div className="modal-actions">
              <button className="btn secondary" disabled={submitting} onClick={() => setIssueOpen(false)} type="button">{t("action.cancel")}</button>
              <button className="btn danger" disabled={submitting} onClick={() => reportIssue("failed")} type="button">{t("rider.detail.markFailed")}</button>
              <button className="btn primary" disabled={submitting} onClick={() => reportIssue("cancelled")} type="button">{t("rider.detail.cancelJob")}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}

function RiderTransferModal({ close, onTransfer, onTransferred, order, searchCandidates }) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [riders, setRiders] = useState([]);
  const [selected, setSelected] = useState(null);
  const [note, setNote] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const errorMessage = (transferError) =>
    transferError?.payload?.message ||
    Object.values(transferError?.payload?.errors || {})?.[0]?.[0] ||
    transferError?.message ||
    t("rider.transfer.error");

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError("");

      try {
        const result = await searchCandidates(order.id, { page: 1, search: query });

        if (!cancelled) {
          setRiders(result.items);
          setPage(result.page);
          setTotal(result.total);
          setHasMore(result.hasMore);
        }
      } catch (searchError) {
        if (!cancelled) {
          setRiders([]);
          setHasMore(false);
          setError(errorMessage(searchError));
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }, query ? 300 : 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [order.id, query, searchCandidates]);

  const loadMore = async () => {
    setLoadingMore(true);
    setError("");

    try {
      const result = await searchCandidates(order.id, { page: page + 1, search: query });
      setRiders((current) => [
        ...current,
        ...result.items.filter((rider) => !current.some((item) => item._apiId === rider._apiId)),
      ]);
      setPage(result.page);
      setTotal(result.total);
      setHasMore(result.hasMore);
    } catch (searchError) {
      setError(errorMessage(searchError));
    } finally {
      setLoadingMore(false);
    }
  };

  const confirmTransfer = async (event) => {
    event.preventDefault();

    if (!selected) {
      return;
    }

    setSubmitting(true);
    setError("");

    try {
      await onTransfer(order.id, selected, note);
      onTransferred?.();
    } catch (transferError) {
      setError(errorMessage(transferError));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <form className="operation-modal glass rider-transfer-modal" onSubmit={confirmTransfer}>
        <div className="drawer-header">
          <div>
            <p className="eyebrow">{t("rider.transfer.title", { id: order.id })}</p>
            <h2>{t("rider.transfer.selectAnother")}</h2>
          </div>
          <button aria-label={t("common.close")} className="icon-btn" disabled={submitting} onClick={close} type="button"><Icon name="close" /></button>
        </div>
        <p className="muted transfer-explainer">{t("rider.transfer.explainer")}</p>
        <label className="search-box rider-transfer-search">
          <Icon name="search" size={16} />
          <input
            autoFocus
            onChange={(event) => {
              setQuery(event.target.value);
              setSelected(null);
            }}
            placeholder={t("rider.transfer.searchPlaceholder")}
            value={query}
          />
          {query && (
            <button aria-label={t("rider.transfer.clearSearch")} className="icon-btn small" onClick={() => setQuery("")} title={t("rider.transfer.clearSearch")} type="button">
              <Icon name="close" size={14} />
            </button>
          )}
        </label>
        <div className="rider-transfer-list" role="radiogroup" aria-label={t("rider.transfer.radiogroup")}>
          {loading && <p className="muted rider-transfer-status">{t("rider.transfer.finding")}</p>}
          {!loading && riders.length === 0 && !error && (
            <div className="rider-transfer-empty">
              <Icon name="search" size={22} />
              <strong>{t("rider.transfer.noRiders")}</strong>
              <small>{t("rider.transfer.noRidersHelp")}</small>
            </div>
          )}
          {!loading && riders.map((rider) => (
            <button
              aria-checked={selected?._apiId === rider._apiId}
              className={`rider-transfer-option ${selected?._apiId === rider._apiId ? "selected" : ""}`}
              key={rider._apiId}
              onClick={() => setSelected(rider)}
              role="radio"
              type="button"
            >
              <span className="avatar">{rider.initials}</span>
              <span className="rider-transfer-copy">
                <strong>{rider.name} <small>{rider.id}</small></strong>
                <small>{rider.area} · {t(rider.activeOrders === 1 ? "rider.transfer.activeOrder" : "rider.transfer.activeOrders", { count: rider.activeOrders })}</small>
              </span>
              <StatusBadge status={rider.status} />
              <span className="rider-transfer-check"><Icon name="check" size={14} /></span>
            </button>
          ))}
          {!loading && hasMore && (
            <button className="btn secondary full rider-transfer-more" disabled={loadingMore} onClick={loadMore} type="button">
              {loadingMore ? t("rider.transfer.loading") : t("rider.transfer.showMore", { showing: riders.length, total })}
            </button>
          )}
        </div>
        <label className="form-field rider-transfer-note">
          <span>{t("rider.transfer.handoffNote")}</span>
          <textarea
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
            placeholder={t("rider.transfer.handoffPlaceholder")}
            rows={2}
            value={note}
          />
        </label>
        {error && <p className="auth-error rider-transfer-error">{error}</p>}
        <div className="modal-actions">
          <button className="btn secondary" disabled={submitting} onClick={close} type="button">{t("action.cancel")}</button>
          <button className="btn primary grow" disabled={!selected || submitting} type="submit">
            {submitting ? t("rider.transfer.transferring") : selected ? t("rider.transfer.to", { name: selected.name }) : t("rider.transfer.select")} <Icon name="arrowRight" size={16} />
          </button>
        </div>
      </form>
    </div>
  );
}

function GpsStatus({ activeOrders, gpsTracking, mapTileUrl, rider }) {
  const { locale, t } = useI18n();
  const position = gpsTracking.lastPosition;
  const queuedLabel = gpsTracking.queuedCount > 0
    ? t(gpsTracking.queuedCount === 1 ? "rider.gps.queuedCount" : "rider.gps.queuedCountPlural", { count: gpsTracking.queuedCount })
    : t("rider.gps.queuedNone");
  const trackingStatus = gpsTracking.trackingState === "active"
    ? "available"
    : gpsTracking.trackingState === "warning"
      ? "pending_approval"
      : gpsTracking.dutyActive
        ? "online"
        : "offline";

  return (
    <section className="page-section">
      <p className="eyebrow">{t("rider.gps.trackingStatus")}</p><h1>{t("rider.gps.title")}</h1>
      <div className={`gps-visual glass ${gpsTracking.dutyActive ? "active" : ""}`}>
        <span><Icon name="location" size={28} /></span>
        <h2>{t(gpsTracking.dutyActive ? "rider.gps.activeDutyTitle" : "rider.gps.inactiveTitle")}</h2>
        <p>{t(gpsTracking.dutyActive ? "rider.gps.activeDutyHelp" : "rider.gps.inactiveHelp")}</p>
      </div>
      {gpsTracking.dutyActive && <RiderGpsMap mapTileUrl={mapTileUrl} position={position} />}
      <div className="privacy-note glass">
        <span><Icon name="lock" size={16} /></span>
        <p>
          <strong>{t(gpsTracking.dutyActive ? "rider.gps.sharingOn" : "rider.gps.sharingOff")}</strong>
          <small>{t("rider.gps.privacyHelp")}</small>
        </p>
      </div>
      {gpsTracking.message && (
        <p className="gps-warning"><Icon name="location" size={15} /> {gpsTracking.message}</p>
      )}
      <div className="action-grid gps-actions">
        <button className="btn primary" disabled={gpsTracking.dutyActive || gpsTracking.trackingState === "starting"} onClick={gpsTracking.startDuty} type="button">
          <Icon name="navigation" size={15} /> {t("rider.gps.start")}
        </button>
        <button className="btn secondary" disabled={!gpsTracking.dutyActive} onClick={gpsTracking.stopDuty} type="button">
          <Icon name="close" size={15} /> {t("rider.gps.stop")}
        </button>
      </div>
      <div className="compact-list glass">
        <div className="compact-row"><span className="row-icon"><Icon name="bike" size={16} /></span><span className="row-content"><strong>{t("rider.status.rider")}</strong><small>{localizedStatusLabel(rider.status, t)}</small></span><StatusBadge status={rider.status} /></div>
        <div className="compact-row"><span className="row-icon"><Icon name="location" size={16} /></span><span className="row-content"><strong>{t("rider.gps.locationPermission")}</strong><small>{t(gpsTracking.permission === "granted" ? "rider.gps.granted" : gpsTracking.permission === "denied" ? "rider.gps.denied" : gpsTracking.permission === "prompt" ? "rider.gps.permissionPrompt" : "rider.gps.permissionUnknown")}</small></span><StatusBadge status={trackingStatus} /></div>
        <div className="compact-row"><span className="row-icon"><Icon name="bell" size={16} /></span><span className="row-content"><strong>{t("rider.gps.notificationTitle")}</strong><small>{t(gpsTracking.pwaInstalled ? "rider.gps.notificationAvailable" : "rider.gps.notificationOpenApp")}</small></span><StatusBadge status={gpsTracking.pwaInstalled ? "available" : "pending"} /></div>
        <div className="compact-row"><span className="row-icon"><Icon name="clock" size={16} /></span><span className="row-content"><strong>{t("rider.gps.adaptiveFrequency")}</strong><small>{t("rider.gps.frequencyHelp")}</small></span>{gpsTracking.sending && <small>{t("rider.gps.sending")}</small>}</div>
        <div className="compact-row"><span className="row-icon"><Icon name="upload" size={16} /></span><span className="row-content"><strong>{t("rider.gps.offlineQueue")}</strong><small>{queuedLabel}</small></span>{gpsTracking.flushing && <small>{t("rider.gps.syncing")}</small>}</div>
        <div className="compact-row"><span className="row-icon"><Icon name="box" size={16} /></span><span className="row-content"><strong>{t("rider.gps.activeAssignments")}</strong><small>{t(activeOrders.length === 1 ? "rider.gps.assignmentCount" : "rider.gps.assignmentCountPlural", { count: activeOrders.length })}</small></span></div>
        <div className="compact-row"><span className="row-icon"><Icon name="mapPin" size={16} /></span><span className="row-content"><strong>{t("rider.gps.currentPosition")}</strong><small>{position ? `${position.latitude.toFixed(5)}, ${position.longitude.toFixed(5)}` : t("rider.gps.noPoint")}</small></span></div>
        <div className="compact-row"><span className="row-icon"><Icon name="filter" size={16} /></span><span className="row-content"><strong>{t("rider.gps.accuracy")}</strong><small>{position?.accuracy ? t("rider.gps.accuracyMeters", { count: Math.round(position.accuracy) }) : t("rider.gps.unknown")}</small></span></div>
        <div className="compact-row"><span className="row-icon"><Icon name="clock" size={16} /></span><span className="row-content"><strong>{t("rider.gps.lastSent")}</strong><small>{gpsTracking.lastSentAt ? new Date(gpsTracking.lastSentAt).toLocaleString(locale === "my" ? "my-MM" : "en-US") : t("rider.gps.notSent")}</small></span></div>
      </div>
    </section>
  );
}

function RiderGpsMap({ mapTileUrl, position }) {
  const { t } = useI18n();
  const mapNodeRef = useRef(null);
  const mapRef = useRef(null);
  const markerRef = useRef(null);
  const hasPosition = Number.isFinite(position?.latitude) && Number.isFinite(position?.longitude);

  useEffect(() => {
    if (!hasPosition || !mapNodeRef.current || mapRef.current) {
      return undefined;
    }

    const map = L.map(mapNodeRef.current, {
      attributionControl: false,
      zoomControl: false,
    }).setView([position.latitude, position.longitude], 16);

    L.tileLayer(mapTileUrl, {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      maxZoom: 19,
    }).addTo(map);

    L.control.attribution({ prefix: false }).addTo(map);
    mapRef.current = map;
    window.setTimeout(() => map.invalidateSize(), 0);

    return () => {
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
    };
  }, [hasPosition]);

  useEffect(() => {
    const map = mapRef.current;

    if (!map || !hasPosition) {
      return;
    }

    const latLng = [position.latitude, position.longitude];
    map.setView(latLng, Math.max(map.getZoom(), 16), { animate: true });

    const icon = L.divIcon({
      className: "rider-own-marker active",
      html: '<span></span>',
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });

    if (!markerRef.current) {
      markerRef.current = L.marker(latLng, { icon }).addTo(map);
    } else {
      markerRef.current.setLatLng(latLng);
      markerRef.current.setIcon(icon);
    }

    window.setTimeout(() => map.invalidateSize(), 0);
  }, [hasPosition, position?.latitude, position?.longitude]);

  if (!hasPosition) {
    return (
      <div className="rider-gps-map unavailable glass">
        <span><Icon name="mapPin" size={22} /></span>
        <strong>{t("rider.gps.mapWaitingTitle")}</strong>
        <small>{t("rider.gps.mapWaitingHelp")}</small>
      </div>
    );
  }

  return (
    <div className="rider-gps-map glass">
      <div className="rider-gps-map-canvas" ref={mapNodeRef} />
      <div className="rider-gps-map-status">
        <span><Icon name="navigation" size={15} /></span>
        <div>
          <strong>{t("rider.gps.positionTitle")}</strong>
          <small>{position.latitude.toFixed(5)}, {position.longitude.toFixed(5)}{position.accuracy ? ` - ${t("rider.gps.mapAccuracy", { count: Math.round(position.accuracy) })}` : ""}</small>
        </div>
      </div>
    </div>
  );
}
