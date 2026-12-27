import React, { useCallback, useEffect, useState } from "react";
import { api, getSavedToken, setSavedToken, streamChat } from "./api.js";
import AuthScreen from "./components/AuthScreen.jsx";
import CartPanel from "./components/CartPanel.jsx";
import ChatPanel from "./components/ChatPanel.jsx";
import CheckoutModal from "./components/CheckoutModal.jsx";
import ExplorerPanel from "./components/ExplorerPanel.jsx";
import OrdersPanel from "./components/OrdersPanel.jsx";
import ProfileModal from "./components/ProfileModal.jsx";

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState("chat");
  const [engine, setEngine] = useState("local");

  const [cart, setCart] = useState(null);
  const [orders, setOrders] = useState([]);
  const [messages, setMessages] = useState([]);
  const [sessionId, setSessionId] = useState(null);
  const [streaming, setStreaming] = useState(false);

  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileError, setProfileError] = useState("");
  const [checkoutPreview, setCheckoutPreview] = useState(null);
  const [checkoutError, setCheckoutError] = useState("");

  const showToast = useCallback((kind, text) => {
    setToast({ kind, text });
    window.clearTimeout(window.__twiggyToast);
    window.__twiggyToast = window.setTimeout(() => setToast(null), 4500);
  }, []);

  const refreshData = useCallback(async () => {
    const [cartRes, ordersRes] = await Promise.all([api.getCart(), api.listOrders()]);
    setCart(cartRes);
    setOrders(ordersRes.orders ?? []);
  }, []);

  useEffect(() => {
    api.health().then((h) => setEngine(h.genie_engine ?? "local")).catch(() => {});
    const token = getSavedToken();
    if (!token) {
      setBooting(false);
      return;
    }
    api
      .getProfile()
      .then((res) => {
        setUser(res.user);
        return refreshData();
      })
      .catch(() => {
        setSavedToken("");
        setUser(null);
      })
      .finally(() => setBooting(false));
  }, [refreshData]);

  // Poll orders every 4s while user is logged in and has active orders
  useEffect(() => {
    if (!user) return;
    const hasActive = orders.some(
      (o) => o.status !== "delivered" && o.status !== "cancelled",
    );
    if (!hasActive && tab !== "orders") return;
    const id = window.setInterval(() => {
      api.listOrders().then((res) => setOrders(res.orders ?? [])).catch(() => {});
    }, 4000);
    return () => window.clearInterval(id);
  }, [user, orders, tab]);

  async function handleAuthenticated(payload) {
    setSavedToken(payload.token);
    setUser(payload.user);
    setMessages([]);
    setSessionId(null);
    setTab("chat");
    await refreshData();
    showToast("ok", `Signed in as ${payload.user.name}`);
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setSavedToken("");
    setUser(null);
    setCart(null);
    setOrders([]);
    setMessages([]);
    setSessionId(null);
  }

  async function handleSaveProfile(patch) {
    setBusy(true);
    setProfileError("");
    try {
      const res = await api.updateProfile(patch);
      setUser(res.user);
      setProfileOpen(false);
      await refreshData();
      showToast("ok", "Safety & delivery preferences updated.");
    } catch (err) {
      setProfileError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleAddDish(dishId, qty = 1) {
    setBusy(true);
    try {
      const updated = await api.addToCart(dishId, qty, false);
      setCart(updated);
      showToast("ok", `Added ${qty} × ${dishId} to cart.`);
    } catch (err) {
      if (err.code === "SINGLE_KITCHEN_CONFLICT") {
        const switchOk = window.confirm(
          `${err.message}\n\nClear your current cart and switch kitchens?`,
        );
        if (switchOk) {
          try {
            const updated = await api.addToCart(dishId, qty, true);
            setCart(updated);
            showToast("ok", `Switched kitchen and added ${dishId}.`);
          } catch (err2) {
            showToast("err", err2.message);
          }
        }
      } else {
        showToast("err", err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateQty(dishId, qty) {
    setBusy(true);
    try {
      const updated = await api.updateCartItem(dishId, qty);
      setCart(updated);
    } catch (err) {
      showToast("err", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveItem(dishId) {
    setBusy(true);
    try {
      const updated = await api.removeCartItem(dishId);
      setCart(updated);
    } catch (err) {
      showToast("err", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleClearCart() {
    setBusy(true);
    try {
      const updated = await api.clearCart();
      setCart(updated);
      showToast("ok", "Cart cleared.");
    } catch (err) {
      showToast("err", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenCheckout(existingPreview = null) {
    setCheckoutError("");
    if (existingPreview) {
      setCheckoutPreview(existingPreview);
      return;
    }
    setBusy(true);
    try {
      const preview = await api.previewOrder();
      setCheckoutPreview(preview);
    } catch (err) {
      showToast("err", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmOrder(payload) {
    setBusy(true);
    setCheckoutError("");
    try {
      const order = await api.placeOrder(payload);
      setCheckoutPreview(null);
      await refreshData();
      setTab("orders");
      showToast("ok", `Order ${order.id} placed successfully!`);
    } catch (err) {
      setCheckoutError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelOrder(orderId) {
    setBusy(true);
    try {
      await api.cancelOrder(orderId, "Cancelled from web UI");
      await refreshData();
      showToast("ok", `Order ${orderId} cancelled.`);
    } catch (err) {
      showToast("err", err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSendChat(text) {
    const userMsgId = `u_${Date.now()}`;
    const assistantMsgId = `a_${Date.now() + 1}`;
    setMessages((prev) => [
      ...prev,
      { id: userMsgId, role: "user", content: text, tool_calls: [] },
      { id: assistantMsgId, role: "assistant", content: "", tool_calls: [], pending_action: null },
    ]);
    setStreaming(true);

    try {
      await streamChat({
        message: text,
        sessionId,
        onEvent: (eventType, data) => {
          if (eventType === "session" && data.session_id) {
            setSessionId(data.session_id);
          } else if (eventType === "meta" && data.engine) {
            setEngine(data.engine);
          } else if (eventType === "tool_call") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      tool_calls: [
                        ...m.tool_calls,
                        { name: data.name, arguments: data.arguments, pending: true },
                      ],
                    }
                  : m,
              ),
            );
          } else if (eventType === "tool_result") {
            setMessages((prev) =>
              prev.map((m) => {
                if (m.id !== assistantMsgId) return m;
                const calls = [...m.tool_calls];
                const idx = calls.findIndex((c) => c.pending && c.name === data.name);
                if (idx >= 0) {
                  calls[idx] = {
                    ...calls[idx],
                    pending: false,
                    isError: data.isError,
                    result: data.result,
                  };
                }
                return { ...m, tool_calls: calls };
              }),
            );
          } else if (eventType === "token" && data.delta) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId ? { ...m, content: m.content + data.delta } : m,
              ),
            );
          } else if (eventType === "done") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: data.text ?? m.content,
                      pending_action: data.pending_action ?? null,
                    }
                  : m,
              ),
            );
          } else if (eventType === "error") {
            showToast("err", data.message || "Chat error");
          }
        },
      });
      await refreshData();
    } catch (err) {
      showToast("err", err.message);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantMsgId
            ? { ...m, content: m.content || `Error: ${err.message}` }
            : m,
        ),
      );
    } finally {
      setStreaming(false);
    }
  }

  if (booting) {
    return <div className="boot-screen">Loading Twiggy Genie…</div>;
  }

  if (!user) {
    return <AuthScreen onAuthenticated={handleAuthenticated} />;
  }

  const cartCount = cart?.item_count ?? 0;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-left">
          <div className="brand-mark">TG</div>
          <div>
            <div className="brand-title">Twiggy Genie</div>
            <div className="brand-sub">MCP · Safe Commerce</div>
          </div>
        </div>

        <nav className="topbar-nav" aria-label="Primary">
          <button
            type="button"
            className={tab === "chat" ? "active" : ""}
            onClick={() => setTab("chat")}
          >
            Genie Chat
          </button>
          <button
            type="button"
            className={tab === "explore" ? "active" : ""}
            onClick={() => setTab("explore")}
          >
            Explore 120 Kitchens
          </button>
          <button
            type="button"
            className={tab === "orders" ? "active" : ""}
            onClick={() => {
              setTab("orders");
              refreshData();
            }}
          >
            Orders ({orders.length})
          </button>
        </nav>

        <div className="topbar-right">
          <button
            type="button"
            className="profile-pill"
            onClick={() => {
              setProfileError("");
              setProfileOpen(true);
            }}
          >
            <span className={`diet-dot ${user.diet === "jain" ? "veg" : user.diet === "eggetarian" ? "egg" : user.diet}`} />
            <span>{user.name}</span>
            <span className="muted-sm">
              · {user.city} · {user.diet}
              {user.budget_inr ? ` · ≤₹${user.budget_inr}` : ""}
            </span>
          </button>
          {cartCount > 0 && tab !== "chat" && (
            <button type="button" className="btn-primary sm" onClick={() => setTab("chat")}>
              Cart ({cartCount})
            </button>
          )}
          <button type="button" className="btn-link" onClick={handleLogout}>
            Sign out
          </button>
        </div>
      </header>

      {toast && (
        <div className={`toast ${toast.kind === "err" ? "err" : "ok"}`} role="status">
          {toast.text}
        </div>
      )}

      <main className="main-content">
        {tab === "chat" && (
          <div className="workspace-grid">
            <ChatPanel
              messages={messages}
              streaming={streaming}
              engine={engine}
              user={user}
              onSend={handleSendChat}
              onNewChat={() => {
                setMessages([]);
                setSessionId(null);
              }}
              onQuickAdd={(dishId, qty) => handleAddDish(dishId, qty)}
              onOpenCheckout={(preview) => handleOpenCheckout(preview)}
            />
            <CartPanel
              cart={cart}
              busy={busy}
              onUpdateQty={handleUpdateQty}
              onRemove={handleRemoveItem}
              onClear={handleClearCart}
              onCheckout={() => handleOpenCheckout(null)}
            />
          </div>
        )}

        {tab === "explore" && (
          <div className="workspace-grid">
            <ExplorerPanel user={user} onAddDish={handleAddDish} busy={busy} />
            <CartPanel
              cart={cart}
              busy={busy}
              onUpdateQty={handleUpdateQty}
              onRemove={handleRemoveItem}
              onClear={handleClearCart}
              onCheckout={() => handleOpenCheckout(null)}
            />
          </div>
        )}

        {tab === "orders" && (
          <OrdersPanel
            orders={orders}
            busy={busy}
            onRefresh={refreshData}
            onCancel={handleCancelOrder}
          />
        )}
      </main>

      {profileOpen && (
        <ProfileModal
          user={user}
          busy={busy}
          error={profileError}
          onClose={() => setProfileOpen(false)}
          onSave={handleSaveProfile}
        />
      )}

      {checkoutPreview && (
        <CheckoutModal
          preview={checkoutPreview}
          busy={busy}
          error={checkoutError}
          onCancel={() => setCheckoutPreview(null)}
          onConfirm={handleConfirmOrder}
        />
      )}
    </div>
  );
}
