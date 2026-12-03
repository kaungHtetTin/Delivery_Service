import { io } from "socket.io-client";

const realtimeEvents = [
  "order:created",
  "order:updated",
  "order:assigned",
  "order:status-updated",
  "order.deleted",
  "payment:updated",
  "payment.deleted",
  "cash-collection:updated",
  "rider:location-updated",
  "notification:created",
];

export function createRealtimeConnection({ auth, orders = [], riders = [], onEvent, onRefresh, onStatusChange, socketToken = "", getSocketToken, socketUrl = import.meta.env?.VITE_SOCKET_URL || "http://127.0.0.1:3000" }) {
  const enabled = import.meta.env?.VITE_SOCKET_ENABLED !== "false";
  const socketAuth = buildSocketAuth(auth, orders, riders);

  if (!enabled || !socketAuth) {
    console.info("[realtime] skipped", {
      enabled,
      reason: socketAuth ? "disabled" : "missing_auth",
    });
    onStatusChange?.("disconnected");
    return () => {};
  }

  let refreshTimer = null;
  let authRetryTimer = null;
  let authRetryDelay = 1000;
  let refreshing = false;
  let refreshPending = false;
  let active = true;
  const updateStatus = (status) => {
    if (active) {
      onStatusChange?.(status);
    }
  };
  const refresh = async () => {
    refreshTimer = null;
    if (!active) return;
    if (refreshing) { refreshPending = true; return; }
    refreshing = true;
    try { await onRefresh?.(); }
    catch (error) { console.warn("[realtime] refresh_failed", { message: error.message }); }
    finally {
      refreshing = false;
      if (active && refreshPending) { refreshPending = false; scheduleRefresh(); }
    }
  };
  const scheduleRefresh = () => {
    if (!active) return;
    if (refreshing) { refreshPending = true; return; }
    // Keep the first timer so a busy event stream cannot postpone refresh forever.
    if (refreshTimer !== null) return;
    refreshTimer = globalThis.setTimeout(refresh, 350);
  };

  console.info("[realtime] connecting", {
    socketUrl,
    role: socketAuth.role,
    userId: socketAuth.userId,
    riderId: socketAuth.riderId,
    orderCount: socketAuth.orderIds.length,
    signed: Boolean(socketToken),
  });

  updateStatus("connecting");

  let initialToken = socketToken;
  const socket = io(socketUrl, {
    auth: getSocketToken ? (done) => {
      if (initialToken) { const token = initialToken; initialToken = ""; done({ token }); return; }
      Promise.resolve().then(getSocketToken).then((credentials) => {
        if (active) done({ token: credentials.token });
      }).catch((error) => {
        if (!active) return;
        console.warn("[realtime] token_refresh_failed", { message: error.message });
        updateStatus("disconnected");
        done({ token: "" });
      });
    } : socketToken ? { token: socketToken } : socketAuth,
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    randomizationFactor: 0.5,
  });

  socket.io.on("reconnect_attempt", (attempt) => {
    console.info("[realtime] reconnect_attempt", { attempt });
    updateStatus("connecting");
  });

  socket.io.on("reconnect_error", (error) => {
    console.warn("[realtime] reconnect_error", { message: error.message });
    updateStatus("disconnected");
  });

  socket.on("connect", () => {
    globalThis.clearTimeout(authRetryTimer);
    authRetryTimer = null;
    authRetryDelay = 1000;
    console.info("[realtime] connected", {
      socketId: socket.id,
      transport: socket.io.engine.transport.name,
    });
    updateStatus("connected");
    scheduleRefresh();
    socketAuth.orderIds.forEach((orderId) => {
      socket.emit("order:watch", orderId, (response) => {
        if (response?.ok === false) {
          console.warn("[realtime] order_watch_failed", {
            orderId,
            message: response.message,
          });
        }
      });
    });
  });

  socket.on("connect_error", (error) => {
    console.warn("[realtime] connect_error", {
      message: error.message,
      description: error.description,
      context: error.context,
    });
    updateStatus("disconnected");
    // Socket.IO retries transport failures itself, but rejected handshakes need
    // a new connect attempt (and a fresh signed token).
    if (active && !socket.active && authRetryTimer === null) {
      authRetryTimer = globalThis.setTimeout(() => {
        authRetryTimer = null;
        if (active) socket.connect();
      }, authRetryDelay);
      authRetryDelay = Math.min(authRetryDelay * 2, 10000);
    }
  });

  socket.on("disconnect", (reason) => {
    console.info("[realtime] disconnected", { reason });
    updateStatus("disconnected");
  });

  socket.on("socket:ready", (payload) => {
    console.info("[realtime] ready", payload);
  });

  realtimeEvents.forEach((eventName) => {
    socket.on(eventName, (payload) => {
      console.info("[realtime] event", { eventName, payload });
      onEvent?.(eventName, payload);
      scheduleRefresh();
    });
  });

  return () => {
    active = false;
    globalThis.clearTimeout(refreshTimer);
    globalThis.clearTimeout(authRetryTimer);
    realtimeEvents.forEach((eventName) => socket.off(eventName));
    socket.disconnect();
  };
}

function buildSocketAuth(auth, orders, riders) {
  const user = auth?.user;

  if (!user?.role) {
    return null;
  }

  const role = socketRole(user.role);

  if (!role) {
    return null;
  }

  const rider = riders.find((item) => String(item.userId || "") === String(user.id || ""));

  return {
    role,
    userId: user.id ? String(user.id) : "",
    riderId: rider?._apiId ? String(rider._apiId) : "",
    orderIds: orders
      .map((order) => order._apiId)
      .filter(Boolean)
      .map(String),
  };
}

function socketRole(role) {
  if (role === "client" || role === "rider") {
    return role;
  }

  if (role === "office_staff") return "office_staff";

  if (role === "office_admin" || role === "super_admin" || role === "manager") {
    return "office";
  }

  return null;
}
