import React, { useEffect, useState } from "react";
import { api } from "../api.js";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Chennai", "Pune"];
const DIETS = ["veg", "jain", "eggetarian", "nonveg"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export default function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState("login");
  const [demos, setDemos] = useState([]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState("veg");
  const [allergens, setAllergens] = useState([]);
  const [budget, setBudget] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.demoAccounts().then((res) => setDemos(res.accounts ?? [])).catch(() => {});
  }, []);

  function toggleAllergen(item) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item],
    );
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const payload =
        mode === "login"
          ? await api.login({ email, password })
          : await api.signup({
              email,
              password,
              name,
              city,
              diet,
              allergens,
              budget_inr: budget ? Number(budget) : null,
            });
      onAuthenticated(payload);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleDemoLogin(account) {
    setError("");
    setBusy(true);
    try {
      const payload = await api.login({ email: account.email, password: account.password });
      onAuthenticated(payload);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-page">
      <div className="auth-shell">
        <section className="auth-brand">
          <div className="brand-mark lg">TG</div>
          <h1>Twiggy Genie</h1>
          <p className="auth-tagline">
            AI-powered food ordering over <strong>120 official kitchens</strong> and{" "}
            <strong>3,000 dishes</strong>, powered by a Remote MCP server with strict dietary,
            allergen, budget, and high-value safety checks.
          </p>
          <div className="demo-grid">
            <div className="muted-sm section-label">Quick demo profiles</div>
            {demos.map((acc) => (
              <button
                key={acc.email}
                type="button"
                className="demo-card"
                disabled={busy}
                onClick={() => handleDemoLogin(acc)}
              >
                <div className="demo-name">{acc.name}</div>
                <div className="demo-meta">
                  {acc.city} · {acc.diet}
                  {acc.allergens.length ? ` · no ${acc.allergens.join(", ")}` : ""}
                  {acc.budget_inr ? ` · ₹${acc.budget_inr} cap` : " · no cap"}
                </div>
              </button>
            ))}
          </div>
        </section>

        <section className="auth-card">
          <div className="segmented">
            <button
              type="button"
              className={mode === "login" ? "active" : ""}
              onClick={() => {
                setMode("login");
                setError("");
              }}
            >
              Sign in
            </button>
            <button
              type="button"
              className={mode === "signup" ? "active" : ""}
              onClick={() => {
                setMode("signup");
                setError("");
              }}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="auth-form">
            {mode === "signup" && (
              <label className="field-label">
                Full name
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Priya Sharma"
                />
              </label>
            )}

            <label className="field-label">
              Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
              />
            </label>

            <label className="field-label">
              Password
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 6 characters"
              />
            </label>

            {mode === "signup" && (
              <>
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
                    Diet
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
                  Budget limit (₹, optional)
                  <input
                    type="number"
                    min="0"
                    value={budget}
                    onChange={(e) => setBudget(e.target.value)}
                    placeholder="e.g. 500"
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
              </>
            )}

            {error && <div className="alert alert-err">{error}</div>}

            <button type="submit" className="btn-primary full" disabled={busy}>
              {busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}
