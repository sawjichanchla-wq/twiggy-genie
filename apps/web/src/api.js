const STORAGE_TOKEN_KEY = "twiggy_genie_token";

export function getSavedToken() {
  return localStorage.getItem(STORAGE_TOKEN_KEY) ?? "";
}

export function setSavedToken(token) {
  if (token) localStorage.setItem(STORAGE_TOKEN_KEY, token);
  else localStorage.removeItem(STORAGE_TOKEN_KEY);
}

async function request(path, { method = "GET", body, token = getSavedToken() } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const contentType = res.headers.get("content-type") ?? "";
  const data = contentType.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    const err = new Error(data?.message || `Request failed (${res.status})`);
    err.code = data?.error;
    err.status = res.status;
    err.details = data?.details;
    throw err;
  }
  return data;
}

export const api = {
  health: () => request("/api/health", { token: "" }),
  demoAccounts: () => request("/api/auth/demo", { token: "" }),
  signup: (payload) => request("/api/auth/signup", { method: "POST", body: payload, token: "" }),
  login: (payload) => request("/api/auth/login", { method: "POST", body: payload, token: "" }),
  logout: () => request("/api/auth/logout", { method: "POST" }),
  getProfile: () => request("/api/profile"),
  updateProfile: (patch) => request("/api/profile", { method: "PATCH", body: patch }),
  searchRestaurants: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    return request(`/api/restaurants?${qs.toString()}`);
  },
  getMenu: (restaurantId, params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    return request(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu?${qs.toString()}`);
  },
  getCart: () => request("/api/cart"),
  addToCart: (dishId, quantity = 1, replaceCart = false) =>
    request("/api/cart/items", {
      method: "POST",
      body: { dish_id: dishId, quantity, replace_cart: replaceCart },
    }),
  updateCartItem: (dishId, quantity) =>
    request(`/api/cart/items/${encodeURIComponent(dishId)}`, {
      method: "PATCH",
      body: { quantity },
    }),
  removeCartItem: (dishId) =>
    request(`/api/cart/items/${encodeURIComponent(dishId)}`, { method: "DELETE" }),
  clearCart: () => request("/api/cart", { method: "DELETE" }),
  previewOrder: () => request("/api/orders/preview", { method: "POST", body: {} }),
  placeOrder: (payload) => request("/api/orders", { method: "POST", body: payload }),
  listOrders: () => request("/api/orders"),
  trackOrder: (orderId) => request(`/api/orders/${encodeURIComponent(orderId)}`),
  cancelOrder: (orderId, reason) =>
    request(`/api/orders/${encodeURIComponent(orderId)}/cancel`, {
      method: "POST",
      body: { reason },
    }),
  listChatSessions: () => request("/api/chat/sessions"),
  getChatSession: (sessionId) => request(`/api/chat/sessions/${encodeURIComponent(sessionId)}`),
};

export async function streamChat({ message, sessionId, onEvent }) {
  const token = getSavedToken();
  const res = await fetch("/api/chat", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      message,
      session_id: sessionId || undefined,
      stream: true,
      stream_delay_ms: 8,
    }),
  });

  if (!res.ok) {
    let errText = `Chat request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.message) errText = data.message;
    } catch {
      // ignore parse failure
    }
    throw new Error(errText);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split("\n\n");
    buffer = frames.pop() ?? "";

    for (const frame of frames) {
      const lines = frame.split("\n");
      let eventType = "message";
      let dataStr = "";
      for (const line of lines) {
        if (line.startsWith("event:")) eventType = line.slice(6).trim();
        else if (line.startsWith("data:")) dataStr += line.slice(5).trim();
      }
      if (!dataStr) continue;
      try {
        const parsed = JSON.parse(dataStr);
        onEvent(eventType, parsed);
      } catch {
        // ignore malformed chunk
      }
    }
  }
}
