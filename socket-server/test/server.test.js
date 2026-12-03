import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { io as createSocketClient } from "socket.io-client";
import { createRealtimeServer, start } from "../src/server.js";
import { emitDomainEvent } from "../src/events.js";
import { normalizeAuthPayload, signRealtimeToken } from "../src/auth.js";
import { createRealtimeConnection } from "../../resources/js/realtime.js";

const config = {
  host: "127.0.0.1",
  port: 0,
  corsOrigins: ["http://localhost:5173"],
  internalApiKey: "test-key",
  socketAuthSecret: "test-secret",
  allowUnsignedAuth: true,
  nodeEnv: "test",
  publishRateLimit: 2,
  publishRateWindowMs: 60_000,
};

let runtime;
let baseUrl;

before(async () => {
  runtime = createRealtimeServer(config);
  await new Promise((resolve) => runtime.server.listen(0, "127.0.0.1", resolve));
  const address = runtime.server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  runtime.io.close();
  await new Promise((resolve) => runtime.server.close(resolve));
});

test("health returns service status", async () => {
  const response = await fetch(`${baseUrl}/health`);
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.service, "flowdrop-socket-server");
  assert.equal(payload.capabilities.officeOperations, true);
  assert.equal(typeof payload.sockets, "number");
});

test("status page renders server and route confirmation", async () => {
  const response = await fetch(`${baseUrl}/`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/html/);
  assert.match(html, /Top 1 Delivery Realtime/);
  assert.match(html, /Socket server/);
  assert.match(html, /\/health/);
  assert.match(html, /\/socket\.io/);
  assert.match(html, /WebSocket base URL/);
  assert.match(html, /ws:\/\/127\.0\.0\.1:/);
  assert.match(html, /Connected sockets/);
});

test("routes endpoint returns route and socket event inventory", async () => {
  const response = await fetch(`${baseUrl}/routes`);
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.socketPath, "/socket.io");
  assert.ok(payload.routes.some((route) => route.method === "GET" && route.path === "/"));
  assert.ok(payload.routes.some((route) => route.method === "POST" && route.path === "/events/notification"));
  assert.ok(payload.socketEvents.some((socketEvent) => socketEvent.event === "socket:ready"));
});

test("production startup still listens when env configuration is incomplete", async () => {
  const incompleteRuntime = start({
    host: "127.0.0.1",
    port: 0,
    corsOrigins: [],
    internalApiKey: "",
    socketAuthSecret: "",
    allowUnsignedAuth: false,
    nodeEnv: "production",
    publishRateLimit: 120,
    publishRateWindowMs: 60_000,
  });

  assert.ok(incompleteRuntime);
  await new Promise((resolve) => incompleteRuntime.server.once("listening", resolve));

  const address = incompleteRuntime.server.address();
  const response = await fetch(`http://127.0.0.1:${address.port}/`);
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.match(html, /Needs attention/);
  assert.match(html, /Internal API key/);

  incompleteRuntime.io.close();
  await new Promise((resolve) => incompleteRuntime.server.close(resolve));
});

test("unauthorized publish calls are rejected", async () => {
  const response = await fetch(`${baseUrl}/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "order.updated" }),
  });

  assert.equal(response.status, 401);
});

test("valid publish calls emit expected room response", async () => {
  const response = await fetch(`${baseUrl}/events`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-socket-server-key": "test-key",
    },
    body: JSON.stringify({
      type: "order.status.updated",
      data: {
        order_id: 22,
        client_user_id: 7,
        rider_id: 3,
      },
    }),
  });
  const payload = await response.json();

  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.event, "order:status-updated");
  assert.deepEqual(payload.rooms.sort(), ["client:7", "office", "office:operations", "order:22", "rider:3"].sort());
});

test("publish endpoints are rate limited", async () => {
  const body = JSON.stringify({ type: "notification.created", data: { user_id: 9 } });
  const headers = {
    "content-type": "application/json",
    "x-socket-server-key": "test-key",
    "x-forwarded-for": "203.0.113.10",
  };

  await fetch(`${baseUrl}/events/notification`, { method: "POST", headers, body });
  await fetch(`${baseUrl}/events/notification`, { method: "POST", headers, body });
  const response = await fetch(`${baseUrl}/events/notification`, { method: "POST", headers, body });

  assert.equal(response.status, 429);
});

test("domain events resolve explicit recipient rooms", () => {
  const emissions = [];
  const fakeIo = {
    to(room) {
      return {
        emit(event, data) {
          emissions.push({ room, event, data });
        },
      };
    },
  };

  const result = emitDomainEvent(fakeIo, {
    type: "payment.updated",
    data: { id: 4 },
    recipients: {
      office: false,
      rooms: ["order:44", "client:8"],
    },
  });

  assert.equal(result.event, "payment:updated");
  assert.deepEqual(result.rooms.sort(), ["client:8", "order:44"].sort());
  assert.equal(emissions.length, 2);
});

test("rider location events are hidden from clients before pickup", () => {
  const emissions = [];
  const fakeIo = {
    to(room) {
      return {
        emit(event, data) {
          emissions.push({ room, event, data });
        },
      };
    },
  };

  const result = emitDomainEvent(fakeIo, {
    type: "rider.location.updated",
    data: {
      rider_id: 3,
      order_id: 22,
      client_user_id: 7,
      client_tracking_visible: false,
    },
    recipients: {
      rooms: ["client:7", "order:22"],
    },
  });

  assert.equal(result.event, "rider:location-updated");
  assert.deepEqual(result.rooms.sort(), ["office", "office:operations", "rider:3"].sort());
  assert.deepEqual(emissions.map((item) => item.room).sort(), ["office", "office:operations", "rider:3"].sort());
});

test("rider location events can reach client and order rooms after pickup", () => {
  const emissions = [];
  const fakeIo = {
    to(room) {
      return {
        emit(event, data) {
          emissions.push({ room, event, data });
        },
      };
    },
  };

  const result = emitDomainEvent(fakeIo, {
    type: "rider.location.updated",
    data: {
      rider_id: 3,
      order_id: 22,
      client_user_id: 7,
      client_tracking_visible: true,
    },
  });

  assert.equal(result.event, "rider:location-updated");
  assert.deepEqual(result.rooms.sort(), ["client:7", "office", "office:operations", "order:22", "rider:3"].sort());
  assert.deepEqual(emissions.map((item) => item.room).sort(), ["client:7", "office", "office:operations", "order:22", "rider:3"].sort());
});

test("connected clients can only watch authorized order rooms", async () => {
  const socket = await connectTestSocket({
    role: "client",
    userId: "7",
    orderIds: ["22"],
  });

  try {
    const allowed = await emitWithAck(socket, "order:watch", "22");
    const rejected = await emitWithAck(socket, "order:watch", "23");

    assert.deepEqual(allowed, { ok: true, room: "order:22" });
    assert.equal(rejected.ok, false);
    assert.match(rejected.message, /Not allowed/);
  } finally {
    socket.disconnect();
  }
});

test("office sockets can watch any order room", async () => {
  const socket = await connectTestSocket({
    role: "office",
    userId: "1",
  });

  try {
    const response = await emitWithAck(socket, "order:watch", "999");

    assert.deepEqual(response, { ok: true, room: "order:999" });
  } finally {
    socket.disconnect();
  }
});

test("signed staff sockets receive operations but cannot subscribe to finance-carrying rooms", async () => {
  const staff = await connectTestSocket({ token: signRealtimeToken({ role: "office_staff", userId: "81", orderIds: ["22"], exp: Math.floor(Date.now() / 1000) + 60 }, config.socketAuthSecret) });
  const office = await connectTestSocket({ token: signRealtimeToken({ role: "office", userId: "82" }, config.socketAuthSecret) });
  try {
    const rooms = runtime.io.sockets.sockets.get(staff.id).rooms;
    assert.ok(rooms.has("office:operations"));
    assert.ok(!rooms.has("office"));
    assert.ok(!rooms.has("order:22"));
    assert.deepEqual(normalizeAuthPayload({ role: "office_staff", orderIds: ["22"] }).orderIds, []);
    assert.equal((await emitWithAck(staff, "order:watch", "22")).ok, false);

    const received = [];
    staff.onAny((name) => received.push(name));
    const staffOperation = waitForSocketEvent(staff, "order:updated");
    emitDomainEvent(runtime.io, { type: "order.updated", data: { order_id: 22 } });
    assert.equal((await staffOperation).order_id, 22);

    const officePayment = waitForSocketEvent(office, "payment:updated");
    emitDomainEvent(runtime.io, { type: "payment.updated", data: { order_id: 22, amount: 99999 } });
    emitDomainEvent(runtime.io, { type: "cash.collection.updated", data: { order_id: 22, total_cash_collected: 99999 } });
    await officePayment;
    const barrier = waitForSocketEvent(staff, "test:barrier");
    runtime.io.to("user:81").emit("test:barrier", {});
    await barrier;
    assert.ok(!received.includes("payment:updated"));
    assert.ok(!received.includes("cash-collection:updated"));
  } finally { staff.disconnect(); office.disconnect(); }
});

test("two office accounts receive every order CRUD event through the browser connection and recover after reconnect", async () => {
  const events = [[], []], refreshes = [0, 0], connected = [false, false];
  let renewedTokens = 0;
  const roles = ["manager", "office_staff"];
  const cleanups = roles.map((role, index) => {
    const credentials = () => ({ token: signRealtimeToken({ role: index ? "office_staff" : "office", userId: String(91 + index), exp: Math.floor(Date.now() / 1000) + 60 }, config.socketAuthSecret) });
    return createRealtimeConnection({
      auth: { user: { id: 91 + index, role } }, socketUrl: baseUrl,
      socketToken: credentials().token,
      getSocketToken: async () => { renewedTokens++; return credentials(); },
      onStatusChange: (status) => { connected[index] = status === "connected"; },
      onEvent: (event, payload) => events[index].push([event, payload.order_id]),
      onRefresh: async () => { refreshes[index]++; },
    });
  });
  try {
    await until(() => connected.every(Boolean) && refreshes.every((count) => count >= 1));
    for (const type of ["order.created", "order.updated", "order.assigned", "order.status.updated", "order.deleted"]) {
      emitDomainEvent(runtime.io, { type, data: { order_id: 420 } });
    }
    await until(() => events.every((items) => items.length === 5) && refreshes.every((count) => count >= 2));
    const expected = ["order:created", "order:updated", "order:assigned", "order:status-updated", "order.deleted"];
    events.forEach((items) => { assert.deepEqual(items.map(([name]) => name), expected); assert.ok(items.every(([, id]) => id === 420)); });

    const before = refreshes[1];
    const staff = [...runtime.io.sockets.sockets.values()].find((socket) => socket.data.auth.userId === "92");
    staff.conn.close();
    await until(() => renewedTokens > 0 && connected[1] && refreshes[1] > before, 6000);
    emitDomainEvent(runtime.io, { type: "order.updated", data: { order_id: 421 } });
    await until(() => events.every((items) => items.some(([, id]) => id === 421)));
  } finally { cleanups.forEach((cleanup) => cleanup()); }
});

test("an order event arriving during refresh queues one more refresh without overlap", async () => {
  let connected = false, refreshes = 0, active = 0, maximum = 0, release, received = false;
  const pending = new Promise((resolve) => { release = resolve; });
  const cleanup = createRealtimeConnection({
    auth: { user: { id: 99, role: "office_staff" } }, socketUrl: baseUrl,
    onStatusChange: (status) => { connected = status === "connected"; },
    onEvent: () => { received = true; },
    onRefresh: async () => { refreshes++; maximum = Math.max(maximum, ++active); if (refreshes === 1) await pending; active--; },
  });
  try {
    await until(() => connected && refreshes === 1);
    emitDomainEvent(runtime.io, { type: "order.updated", data: { order_id: 422 } });
    await until(() => received);
    release();
    await until(() => refreshes === 2);
    assert.equal(maximum, 1);
  } finally { release(); cleanup(); }
});

test("an expired office token is renewed after a rejected handshake", async () => {
  let connected = false, renewals = 0, refreshed = false;
  const claims = { role: "office_staff", userId: "101" };
  const cleanup = createRealtimeConnection({
    auth: { user: { id: 101, role: "office_staff" } }, socketUrl: baseUrl,
    socketToken: signRealtimeToken({ ...claims, exp: 1 }, config.socketAuthSecret),
    getSocketToken: async () => { renewals++; return { token: signRealtimeToken({ ...claims, exp: Math.floor(Date.now() / 1000) + 60 }, config.socketAuthSecret) }; },
    onStatusChange: (status) => { connected = status === "connected"; },
    onRefresh: () => { refreshed = true; },
  });
  try { await until(() => connected && renewals === 1 && refreshed, 6000); }
  finally { cleanup(); }
});

function waitForSocketEvent(socket, name) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${name}`)), 3000);
    socket.once(name, (payload) => { clearTimeout(timer); resolve(payload); });
  });
}

async function until(condition, timeout = 3000) {
  const deadline = Date.now() + timeout;
  while (!condition()) {
    if (Date.now() >= deadline) throw new Error("Timed out waiting for realtime updates");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function connectTestSocket(auth) {
  return new Promise((resolve, reject) => {
    const socket = createSocketClient(baseUrl, {
      auth,
      forceNew: true,
      reconnection: false,
      transports: ["websocket"],
    });
    const timer = setTimeout(() => {
      socket.disconnect();
      reject(new Error("Socket connection timed out."));
    }, 3000);

    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("connect_error", (error) => {
      clearTimeout(timer);
      socket.disconnect();
      reject(error);
    });
  });
}

function emitWithAck(socket, eventName, payload) {
  return new Promise((resolve) => {
    socket.emit(eventName, payload, resolve);
  });
}
