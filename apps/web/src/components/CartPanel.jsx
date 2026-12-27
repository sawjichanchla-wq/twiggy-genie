import React from "react";

export default function CartPanel({
  cart,
  busy,
  onUpdateQty,
  onRemove,
  onClear,
  onCheckout,
}) {
  const hasItems = cart && cart.items && cart.items.length > 0;
  const budgetPct =
    cart?.budget_inr && cart.total_inr
      ? Math.min(100, Math.round((cart.total_inr / cart.budget_inr) * 100))
      : 0;

  return (
    <aside className="cart-panel">
      <div className="panel-header">
        <div>
          <h2>Live Cart</h2>
          <p className="muted-sm">Single-kitchen cart · Safety enforced</p>
        </div>
        {hasItems && (
          <button
            type="button"
            className="btn-link danger"
            onClick={onClear}
            disabled={busy}
          >
            Clear
          </button>
        )}
      </div>

      {!hasItems ? (
        <div className="cart-empty">
          <div className="cart-empty-icon">🧺</div>
          <p>Your cart is empty.</p>
          <p className="muted-sm">
            Ask Genie for recommendations or add dishes from the Explore tab.
          </p>
        </div>
      ) : (
        <>
          <div className="kitchen-chip">
            <div>
              <strong>{cart.restaurant.name}</strong>
              <span className="muted-sm">
                {" "}
                · {cart.restaurant.id} · {cart.restaurant.city}
              </span>
            </div>
            <span className={`pill ${cart.restaurant.is_open ? "pill-ok" : "pill-err"}`}>
              {cart.restaurant.is_open ? "Open" : "Closed"}
            </span>
          </div>

          <ul className="cart-items">
            {cart.items.map((item) => (
              <li key={item.dish_id} className="cart-item">
                <div className="cart-item-info">
                  <div className="cart-item-title">
                    <span className={`diet-dot ${item.veg_type}`} title={item.veg_type} />
                    <span>{item.name}</span>
                  </div>
                  <div className="muted-sm">
                    <code>{item.dish_id}</code> · ₹{item.unit_price_inr} each
                    {item.jain_friendly && <span className="tag-jain">Jain</span>}
                  </div>
                  {item.safety_warnings?.length > 0 && (
                    <div className="inline-err">{item.safety_warnings.join(" ")}</div>
                  )}
                </div>

                <div className="cart-item-controls">
                  <div className="qty-stepper">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateQty(item.dish_id, item.quantity - 1)}
                      aria-label="Decrease quantity"
                    >
                      −
                    </button>
                    <span>{item.quantity}</span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onUpdateQty(item.dish_id, item.quantity + 1)}
                      aria-label="Increase quantity"
                    >
                      +
                    </button>
                  </div>
                  <div className="cart-item-price">₹{item.line_total_inr}</div>
                  <button
                    type="button"
                    className="btn-icon"
                    disabled={busy}
                    onClick={() => onRemove(item.dish_id)}
                    title="Remove item"
                  >
                    ×
                  </button>
                </div>
              </li>
            ))}
          </ul>

          <div className="cart-bill">
            <div className="bill-row">
              <span>Subtotal</span>
              <span>₹{cart.subtotal_inr}</span>
            </div>
            <div className="bill-row">
              <span>Delivery fee</span>
              <span>₹{cart.delivery_fee_inr}</span>
            </div>
            <div className="bill-row">
              <span>GST (5%)</span>
              <span>₹{cart.tax_inr}</span>
            </div>
            <div className="bill-row bill-total">
              <span>Total</span>
              <span>₹{cart.total_inr}</span>
            </div>
            <div className="bill-meta">Estimated delivery: ~{cart.eta_minutes} mins</div>
          </div>

          {cart.budget_inr !== null && (
            <div className="budget-meter">
              <div className="budget-label">
                <span>Budget limit</span>
                <span className={cart.within_budget ? "text-ok" : "text-err"}>
                  ₹{cart.total_inr} / ₹{cart.budget_inr}
                </span>
              </div>
              <div className="budget-bar">
                <div
                  className={`budget-fill ${cart.within_budget ? "" : "over"}`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
            </div>
          )}

          {cart.requires_high_value_confirm && (
            <div className="alert alert-warn">
              <strong>High-value order (&gt; ₹2,000):</strong> Additional explicit confirmation is
              required before checkout completes.
            </div>
          )}

          {!cart.safety_ok && (
            <div className="alert alert-err">
              {cart.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
            </div>
          )}

          <button
            type="button"
            className="btn-primary full"
            disabled={busy || !cart.safety_ok || !cart.within_budget}
            onClick={onCheckout}
          >
            Review &amp; Confirm Order · ₹{cart.total_inr}
          </button>
        </>
      )}
    </aside>
  );
}
