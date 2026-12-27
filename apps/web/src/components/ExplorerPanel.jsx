import React, { useEffect, useState } from "react";
import { api } from "../api.js";

const CITIES = ["", "Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const CUISINES = [
  "",
  "South Indian",
  "North Indian",
  "Biryani",
  "Chinese",
  "Street Food",
  "Healthy",
  "Desserts",
  "Seafood",
];

export default function ExplorerPanel({ user, onAddDish, busy }) {
  const [city, setCity] = useState(user.city);
  const [cuisine, setCuisine] = useState("");
  const [query, setQuery] = useState("");
  const [openOnly, setOpenOnly] = useState(false);
  const [restaurants, setRestaurants] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState("R001");
  const [menu, setMenu] = useState(null);
  const [showUnsafe, setShowUnsafe] = useState(false);
  const [menuLoading, setMenuLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .searchRestaurants({ city, cuisine, query, open_only: openOnly, limit: 40 })
      .then((res) => {
        if (cancelled) return;
        setRestaurants(res.restaurants ?? []);
        setTotal(res.total_matches ?? 0);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [city, cuisine, query, openOnly, user.diet, user.allergens]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    setMenuLoading(true);
    api
      .getMenu(selectedId, { include_unsafe: showUnsafe })
      .then((res) => {
        if (!cancelled) setMenu(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setMenuLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId, showUnsafe, user.diet, user.allergens]);

  return (
    <div className="explorer-grid">
      <section className="explorer-list">
        <div className="panel-header">
          <div>
            <h2>Restaurants</h2>
            <p className="muted-sm">{total} matching from official 120-kitchen catalog</p>
          </div>
        </div>

        <div className="filter-bar">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search kitchen, dish, or ID (R001)…"
          />
          <select value={city} onChange={(e) => setCity(e.target.value)}>
            {CITIES.map((c) => (
              <option key={c || "all"} value={c}>
                {c || "All cities"}
              </option>
            ))}
          </select>
          <select value={cuisine} onChange={(e) => setCuisine(e.target.value)}>
            {CUISINES.map((c) => (
              <option key={c || "all"} value={c}>
                {c || "All cuisines"}
              </option>
            ))}
          </select>
          <label className="inline-check">
            <input
              type="checkbox"
              checked={openOnly}
              onChange={(e) => setOpenOnly(e.target.checked)}
            />
            Open only
          </label>
        </div>

        <div className="restaurant-cards">
          {loading && <p className="muted-sm pad">Loading restaurants…</p>}
          {!loading &&
            restaurants.map((r) => (
              <button
                key={r.id}
                type="button"
                className={`rest-card ${selectedId === r.id ? "selected" : ""}`}
                onClick={() => setSelectedId(r.id)}
              >
                <div className="rest-card-top">
                  <strong>{r.name}</strong>
                  <span className={`pill ${r.is_open ? "pill-ok" : "pill-err"}`}>
                    {r.is_open ? "Open" : "Closed"}
                  </span>
                </div>
                <div className="muted-sm">
                  <code>{r.id}</code> · {r.city} · {r.cuisine}
                </div>
                <div className="rest-card-meta">
                  <span>★ {r.rating}</span>
                  <span>~{r.estimated_eta_minutes} min</span>
                  <span>{r.matching_safe_dish_count} safe dishes</span>
                </div>
              </button>
            ))}
        </div>
      </section>

      <section className="explorer-menu">
        {menuLoading || !menu ? (
          <p className="muted-sm pad">Loading menu…</p>
        ) : (
          <>
            <div className="panel-header">
              <div>
                <h2>
                  {menu.restaurant.name}{" "}
                  <code className="muted-sm">({menu.restaurant.id})</code>
                </h2>
                <p className="muted-sm">
                  {menu.restaurant.city} · {menu.restaurant.cuisine} · Hours{" "}
                  {menu.restaurant.open_hours} ·{" "}
                  {menu.restaurant.is_open ? "Open for orders" : "CLOSED — ordering disabled"}
                </p>
              </div>
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={showUnsafe}
                  onChange={(e) => setShowUnsafe(e.target.checked)}
                />
                Show filtered dishes
              </label>
            </div>

            <div className="menu-safety-strip">
              <span>
                Showing <strong>{menu.returned_count}</strong> of {menu.total_menu_items} dishes
              </span>
              {menu.filtered_out_unsafe_count > 0 && !showUnsafe && (
                <span className="pill pill-warn">
                  {menu.filtered_out_unsafe_count} hidden for safety ({user.diet}
                  {user.allergens?.length ? ` / no ${user.allergens.join(", ")}` : ""})
                </span>
              )}
            </div>

            <div className="dish-grid">
              {menu.dishes.map((dish) => (
                <div
                  key={dish.id}
                  className={`dish-card ${dish.safe_for_profile ? "" : "unsafe"}`}
                >
                  <div className="dish-card-head">
                    <div className="cart-item-title">
                      <span className={`diet-dot ${dish.veg_type}`} />
                      <strong>{dish.name}</strong>
                    </div>
                    <span className="dish-price">₹{dish.price_inr}</span>
                  </div>
                  <div className="muted-sm">
                    <code>{dish.id}</code> · {dish.veg_type}
                    {dish.jain_friendly && <span className="tag-jain">Jain</span>} · spice{" "}
                    {dish.spice_level}/5 · ~{dish.eta_minutes}m · ★ {dish.rating}
                  </div>
                  {dish.allergens.length > 0 && (
                    <div className="allergen-row">
                      {dish.allergens.map((a) => (
                        <span key={a} className="pill pill-neutral">
                          {a.replace("_", " ")}
                        </span>
                      ))}
                    </div>
                  )}
                  {!dish.safe_for_profile && (
                    <div className="inline-err">{dish.safety_warnings.join(" ")}</div>
                  )}
                  <div className="dish-card-actions">
                    <button
                      type="button"
                      className="btn-primary sm"
                      disabled={busy || !menu.restaurant.is_open || !dish.safe_for_profile}
                      onClick={() => onAddDish(dish.id, 1)}
                    >
                      {!menu.restaurant.is_open
                        ? "Kitchen closed"
                        : !dish.safe_for_profile
                          ? "Blocked by safety"
                          : "+ Add to cart"}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}
