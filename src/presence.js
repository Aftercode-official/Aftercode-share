import { apiRequest } from "./api.js";

// Global presence store: a single SSE stream + heartbeat for the whole app.
// Every component subscribes to the same online set, so status updates are
// instant and consistent site-wide (works for guests too).

const listeners = new Set();
let online = new Set();
let recent = [];
let users = {};
let started = false;
let es = null;
let currentUserId = null;

function snapshot() {
  return { online, recent, users };
}

function emit() {
  const data = snapshot();
  listeners.forEach((cb) => {
    try { cb(data); } catch { /* ignore listener errors */ }
  });
}

function applyData(data) {
  if (!data) return;
  online = new Set(Array.isArray(data.online) ? data.online : []);
  recent = Array.isArray(data.recent) ? data.recent : [];
  users = data.users && typeof data.users === "object" ? data.users : {};
  emit();
}

async function refresh() {
  try {
    applyData(await apiRequest("/api/chat/presence"));
  } catch {
    /* ignore transient refresh errors */
  }
}

function ping() {
  if (!currentUserId) return;
  apiRequest("/api/chat/presence", { method: "POST", authenticated: true }).catch(() => {});
}

export function startPresence(userId) {
  currentUserId = userId || null;
  if (started) {
    ping();
    return;
  }
  started = true;

  const rawBase = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/$/, "");
  const apiBase = rawBase && !rawBase.endsWith("/api") ? `${rawBase}/api` : rawBase;

  ping();
  refresh();

  if (typeof EventSource !== "undefined" && apiBase) {
    es = new EventSource(`${apiBase}/chat/presence/stream`);
    es.onmessage = (event) => {
      try { applyData(JSON.parse(event.data)); } catch { /* ignore malformed */ }
    };
  }

  // Always refresh on a timer so the set stays accurate even if SSE is flaky.
  window.setInterval(() => {
    ping();
    refresh();
  }, 8000);
}

export function subscribePresence(cb) {
  listeners.add(cb);
  cb(snapshot());
  return () => listeners.delete(cb);
}

export function getPresence() {
  return snapshot();
}