import React, { useState } from "react";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export default function ProfileModal({ user, busy, error, onClose, onSave }) {
  const [name, setName] = useState(user.name);
  const [city, setCity] = useState(user.city);
  const [address, setAddress] = useState(user.address_line);
  const [diet, setDiet] = useState(user.diet);
  const [allergens, setAllergens] = useState(user.allergens ?? []);
  const [budget, setBudget] = useState(user.budget_inr ?? "");

  function toggleAllergen(item) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="modal-header">
          <div>
            <h2>Safety &amp; Delivery Profile</h2>
            <p className="muted-sm">
              Enforced server-side across the Commerce API, MCP server, and Genie AI.
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose}>
            ×
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSave({
              name,
              city,
              address_line: address,
              diet,
              allergens,
              budget_inr: budget === "" ? null : Number(budget),
            });
          }}
        >
          <div className="modal-body">
            <label className="field-label">
              Name
              <input value={name} onChange={(e) => setName(e.target.value)} required />
            </label>
            <div className="two-col">
              <label className="field-label">
                City
                <select value={city} onChange={(e) => setCity(e.target.value)}>
                  {CITIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field-label">
                Dietary preference
                <select value={diet} onChange={(e) => setDiet(e.target.value)}>
                  {DIETS.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field-label">
              Verified delivery address
              <input
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                required
                placeholder="Your street address"
              />
            </label>
            <label className="field-label">
              Budget limit in ₹ (leave blank for no limit)
              <input
                type="number"
                min="0"
                value={budget}
                onChange={(e) => setBudget(e.target.value)}
                placeholder="No limit"
              />
            </label>
            <div className="field-label">
              Allergen restrictions
              <div className="chip-row">
                {ALLERGENS.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`chip ${allergens.includes(item) ? "active" : ""}`}
                    onClick={() => toggleAllergen(item)}
                  >
                    {item.replace("_", " ")}
                  </button>
                ))}
              </div>
            </div>
            {error && <div className="alert alert-err">{error}</div>}
          </div>

          <div className="modal-footer">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn-primary" disabled={busy}>
              {busy ? "Saving…" : "Save preferences"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
