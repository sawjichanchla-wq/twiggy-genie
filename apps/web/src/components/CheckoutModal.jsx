import React, { useState } from "react";

export default function CheckoutModal({ preview, busy, error, onCancel, onConfirm }) {
  const [checkedPrimary, setCheckedPrimary] = useState(false);
  const [checkedHighValue, setCheckedHighValue] = useState(false);
  const [typedConfirm, setTypedConfirm] = useState("");

  if (!preview) return null;

  const needsHV = Boolean(preview.requires_high_value_confirm);
  const hvReady = !needsHV || (checkedHighValue && typedConfirm.trim().toUpperCase() === "CONFIRM");
  const canSubmit = checkedPrimary && hvReady && !busy;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="checkout-title">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2 id="checkout-title">Explicit Order Confirmation</h2>
            <p className="muted-sm">
              Nothing is charged or placed until you explicitly confirm below.
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={onCancel} aria-label="Close">
            ×
          </button>
        </div>

        <div className="modal-body">
          <div className="checkout-summary">
            <div className="summary-row">
              <span className="muted-sm">Kitchen</span>
              <strong>
                {preview.restaurant.name} ({preview.restaurant.id})
              </strong>
            </div>
            <div className="summary-row">
              <span className="muted-sm">Delivery address</span>
              <strong>{preview.delivery_address}</strong>
            </div>
            <div className="summary-row">
              <span className="muted-sm">Estimated ETA</span>
              <strong>~{preview.eta_minutes} mins</strong>
            </div>
            <div className="summary-row">
              <span className="muted-sm">Safety verification</span>
              <span className="pill pill-ok">Diet, allergens &amp; budget verified</span>
            </div>
          </div>

          <ul className="checkout-items">
            {preview.items.map((item) => (
              <li key={item.dish_id}>
                <span>
                  {item.quantity} × {item.name} <code className="muted-sm">({item.dish_id})</code>
                </span>
                <span>₹{item.line_total_inr}</span>
              </li>
            ))}
          </ul>

          <div className="cart-bill">
            <div className="bill-row">
              <span>Subtotal</span>
              <span>₹{preview.subtotal_inr}</span>
            </div>
            <div className="bill-row">
              <span>Delivery</span>
              <span>₹{preview.delivery_fee_inr}</span>
            </div>
            <div className="bill-row">
              <span>GST (5%)</span>
              <span>₹{preview.tax_inr}</span>
            </div>
            <div className="bill-row bill-total">
              <span>Total payable</span>
              <span>₹{preview.total_inr}</span>
            </div>
          </div>

          <label className="confirm-check">
            <input
              type="checkbox"
              checked={checkedPrimary}
              onChange={(e) => setCheckedPrimary(e.target.checked)}
            />
            <span>
              I have reviewed the items, delivery address, ETA, and total of{" "}
              <strong>₹{preview.total_inr}</strong> and explicitly authorize placing this order.
            </span>
          </label>

          {needsHV && (
            <div className="hv-box">
              <div className="hv-title">
                ⚠️ Additional Confirmation Required (Order &gt; ₹{preview.high_value_threshold_inr})
              </div>
              <p className="muted-sm">
                This order exceeds ₹{preview.high_value_threshold_inr}. Complete this second
                safeguard before Twiggy will accept the order.
              </p>
              <label className="confirm-check">
                <input
                  type="checkbox"
                  checked={checkedHighValue}
                  onChange={(e) => setCheckedHighValue(e.target.checked)}
                />
                <span>
                  I explicitly re-confirm this high-value order of{" "}
                  <strong>₹{preview.total_inr}</strong>.
                </span>
              </label>
              <label className="field-label">
                Type <code>CONFIRM</code> to unlock high-value checkout:
                <input
                  type="text"
                  value={typedConfirm}
                  onChange={(e) => setTypedConfirm(e.target.value)}
                  placeholder="CONFIRM"
                  autoComplete="off"
                />
              </label>
            </div>
          )}

          {error && <div className="alert alert-err">{error}</div>}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!canSubmit}
            onClick={() =>
              onConfirm({
                confirmation_token: preview.confirmation_token,
                user_confirmed: true,
                high_value_confirmed: needsHV ? checkedHighValue : false,
                high_value_confirm_token: needsHV ? preview.high_value_confirm_token : undefined,
              })
            }
          >
            {busy ? "Placing order…" : `Place Order · ₹${preview.total_inr}`}
          </button>
        </div>
      </div>
    </div>
  );
}
