import React from "react";

export default function OrdersPanel({ orders, busy, onRefresh, onCancel }) {
  return (
    <section className="orders-panel">
      <div className="panel-header">
        <div>
          <h2>Orders &amp; Live Tracking</h2>
          <p className="muted-sm">Simulated delivery stages progress automatically in real time.</p>
        </div>
        <button type="button" className="btn-secondary sm" onClick={onRefresh} disabled={busy}>
          Refresh status
        </button>
      </div>

      {orders.length === 0 ? (
        <div className="cart-empty pad-lg">
          <div className="cart-empty-icon">📦</div>
          <p>No orders placed yet.</p>
          <p className="muted-sm">Confirm a cart checkout to track your live order timeline here.</p>
        </div>
      ) : (
        <div className="orders-list">
          {orders.map((order) => (
            <article key={order.id} className="order-card">
              <div className="order-head">
                <div>
                  <h3>
                    {order.restaurant.name}{" "}
                    <code className="muted-sm">{order.id}</code>
                  </h3>
                  <p className="muted-sm">
                    {order.delivery_address} · Placed{" "}
                    {new Date(order.placed_at).toLocaleTimeString()}
                  </p>
                </div>
                <div className="order-head-right">
                  <span
                    className={`pill ${
                      order.status === "cancelled"
                        ? "pill-err"
                        : order.status === "delivered"
                          ? "pill-ok"
                          : "pill-accent"
                    }`}
                  >
                    {order.status.replace(/_/g, " ")}
                  </span>
                  <strong>₹{order.total_inr}</strong>
                </div>
              </div>

              <div className="order-items-line muted-sm">
                {order.items.map((i) => `${i.quantity} × ${i.name}`).join(" · ")}
              </div>

              <div className="timeline">
                {order.timeline.map((step) => (
                  <div
                    key={step.stage}
                    className={`tl-step ${step.completed ? "done" : ""} ${
                      step.active ? "active" : ""
                    }`}
                  >
                    <div className="tl-dot" />
                    <div className="tl-label">{step.label}</div>
                  </div>
                ))}
              </div>

              <div className="order-foot">
                <span className="muted-sm">
                  {order.status === "cancelled"
                    ? `Cancelled: ${order.cancel_reason ?? "User cancelled"}`
                    : order.status === "delivered"
                      ? "Delivered successfully"
                      : `ETA remaining: ~${order.eta_remaining_minutes ?? 0} mins`}
                  {order.high_value_confirmed ? " · High-value verified" : ""}
                </span>
                {order.cancellable && (
                  <button
                    type="button"
                    className="btn-link danger"
                    disabled={busy}
                    onClick={() => onCancel(order.id)}
                  >
                    Cancel order
                  </button>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
