// Tiny API client for the Twiggy Genie backend (same origin in production, Vite proxy in dev).
const TOKEN_KEY = "twiggy_genie_token";
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || "";
  } catch {
    return "";
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore storage errors */
  }
}

export function clearToken() {
  setToken("");
}

export class ApiError extends Error {
  constructor(message, status, payload) {
    super(message);
    this.status = status;
    this.payload = payload;
  }
}

export async function api(path, { method = "GET", body, token, signal } = {}) {
  const headers = { Accept: "application/json" };
  const authToken = token === undefined ? getToken() : token;
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal,
  });
  let payload = null;
  const text = await res.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = text;
    }
  }
  if (!res.ok) {
    const detail =
      (payload && (payload.detail || payload.message || payload.error)) ||
      (typeof payload === "string" ? payload : "") ||
      `Request failed (${res.status})`;
    throw new ApiError(typeof detail === "string" ? detail : JSON.stringify(detail), res.status, payload);
  }
  return payload;
}

// ---- auth ----
export const authGuest = (profile) => api("/api/auth/guest", { method: "POST", body: profile ? { profile } : {}, token: "" });
export const authLogin = (email, password) => api("/api/auth/login", { method: "POST", body: { email, password }, token: "" });
export const authRegister = (payload) => api("/api/auth/register", { method: "POST", body: payload, token: "" });
export const fetchMe = () => api("/api/auth/me");
export const patchMe = (payload) => api("/api/auth/me", { method: "PATCH", body: payload });
export const fetchMeta = () => api("/api/meta", { token: "" });
export const fetchHealth = () => api("/api/health", { token: "" });

// ---- cart / orders ----
export const fetchCart = () => api("/api/cart");
export const clearCartApi = () => api("/api/cart", { method: "DELETE" });
export const fetchOrders = () => api("/api/orders");
export const fetchOrder = (orderId) => api(`/api/orders/${encodeURIComponent(orderId)}`);
export const cancelOrderApi = (orderId, reason) =>
  api(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: "POST", body: reason ? { reason } : {} });
export const fetchLatency = () => api("/api/metrics/latency?limit=20");

// ---- SSE chat ----
// Calls onEvent(eventName, data) for every server-sent event.
export async function streamChat({ message, sessionId, source = "user", signal, onEvent }) {
  const body = sessionId ? { message, session_id: sessionId } : { message };
  if (source === "action") body.source = "action";
  const res = await fetch(`${API_BASE}/api/chat`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      Authorization: `Bearer ${getToken()}`,
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    let detail = `Chat request failed (${res.status})`;
    try {
      const text = await res.text();
      const parsed = JSON.parse(text);
      detail = parsed.detail || detail;
    } catch {
      /* ignore */
    }
    const error = new Error(typeof detail === "string" ? detail : JSON.stringify(detail));
    error.status = res.status;
    throw error;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const emitBlock = (block) => {
    let event = "message";
    const dataLines = [];
    for (const rawLine of block.split("\n")) {
      const line = rawLine.replace(/\r$/, "");
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    const raw = dataLines.join("\n");
    let data = raw;
    try {
      data = JSON.parse(raw);
    } catch {
      /* keep raw string */
    }
    onEvent(event, data);
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let idx = buffer.indexOf("\n\n");
    while (idx !== -1) {
      const block = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      if (block.trim()) emitBlock(block);
      idx = buffer.indexOf("\n\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) emitBlock(buffer);
}
