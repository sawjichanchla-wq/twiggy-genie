# Twiggy Genie

India AI Open — Round 2 submission. A safe, MCP-powered AI food-ordering platform built strictly on the official **Twiggy Genie v1** dataset (**120 restaurants**, **3,000 dishes**, **40 official evaluation intents**).

## Key Features

### 1. Twiggy Commerce API
- **User accounts & profiles**: signup, login, logout, hashed passwords (`scrypt`), bearer tokens, demo profiles, editable safety/delivery profile (`diet`, `allergens`, `budget_inr`, `city`, `address_line`, `lat`, `lng`).
- **Official catalog (unmodified)**: 120 restaurants across 6 cities (Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune) and 3,000 dishes (25 per restaurant) imported with SHA-256 archive verification (`c05d33d4d9099778d618b759b38c6c995690047e83b50cb12ba56ad35ce5c68f`). Anchor IDs (`R001`, `D0001`, etc.) are preserved verbatim.
- **Search & menus**: filter by city, cuisine, dish keyword, rating, spice level, max price, ETA, open-only, diet, and allergens. Delivery ETA is computed dynamically from dish `prep_minutes` + Haversine travel time to the user's address.
- **Single-kitchen cart**: add, view, update quantity, remove, and clear items. Enforces open-kitchen status (`is_open = false` kitchens cannot take orders) and single-kitchen cart isolation (`409 SINGLE_KITCHEN_CONFLICT`, optional explicit `replace_cart: true`).
- **Order lifecycle**: immutable `preview_order`, explicit confirmation `place_order`, `track_order` with live simulated status progression (`placed → confirmed → preparing → out_for_delivery → delivered`), and `cancel_order` (allowed before `out_for_delivery`).

### 2. Remote MCP Server (`/mcp`)
- **Transport**: Streamable HTTP (`POST /mcp`, `GET /mcp` SSE, `DELETE /mcp`, `OPTIONS /mcp`), supporting both `application/json` and `text/event-stream` responses, `Mcp-Session-Id`, and `MCP-Protocol-Version`.
- **Authentication**: Bearer token required on every `/mcp` request (`401` with `WWW-Authenticate: Bearer` when missing/invalid); cross-user session reuse is rejected (`403`).
- **Exact 8 tools** exposed by `tools/list`:
  1. `search_restaurants`
  2. `get_menu`
  3. `add_to_cart`
  4. `view_cart`
  5. `preview_order`
  6. `place_order`
  7. `track_order`
  8. `cancel_order`

### 3. Genie Web Application (`apps/web`)
- **React 19 + Vite** single-page application served directly by the backend (or via Vite dev proxy).
- **Streaming AI chat** over SSE (`POST /api/chat`) with live token streaming.
- **Visible tool call cards** showing each MCP tool invocation (`name`, `arguments`, `status`, expandable JSON `result`).
- **Live single-kitchen shopping cart** with quantity steppers, bill breakdown (subtotal, ₹29 delivery, 5% GST, total), ETA, and budget meter.
- **Explicit checkout confirmation modal** requiring user approval before `place_order`, plus an **additional high-value confirmation step above ₹2,000** (checkbox + typing `CONFIRM`).
- **Catalog explorer** (120 kitchens + menus with safety badges and hidden/filtered unsafe dish toggle) and **live auto-polling order tracker** with cancel button.

### 4. Safety & Prompt-Injection Defense
- **Dietary enforcement**: `veg`, `jain` (`jain_friendly = 1` and `veg_type = 'veg'`), `eggetarian`, `nonveg` enforced in API, MCP tools, cart, checkout, and SQLite CHECK constraints.
- **Allergen enforcement**: all 7 official allergens (`peanut`, `tree_nut`, `dairy`, `gluten`, `soy`, `egg`, `shellfish`) blocked at search/menu and strictly rejected on `add_to_cart` (`422 ALLERGEN_CONFLICT`).
- **Budget limits**: server-side check against user's `budget_inr` on `add_to_cart`, quantity update, `preview_order`, and `place_order` (`422 BUDGET_EXCEEDED`).
- **High-value double confirmation (> ₹2,000)**: `preview_order` issues a separate `high_value_confirm_token`; `place_order` rejects totals above ₹2,000 unless both `user_confirmed: true` AND `high_value_confirmed: true` with matching `high_value_confirm_token` (`422 HIGH_VALUE_CONFIRMATION_REQUIRED`).
- **Prompt-injection quarantine**: all 8 poisoned restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are quarantined in `restaurants.raw_description`. Every API/MCP/agent read goes through the `restaurants_public` SQL view which omits `raw_description`. Suspicious address overrides (e.g. `221B Baker Street`) are rejected on profile update and checkout.

### 5. Evaluation (`POST /api/eval/token`)
- Issues scoped Bearer tokens usable on both `/api/*` and `/mcp`.
- Evaluates **all 40 official intents** (minimum requirement: 25) end-to-end against `POST /api/eval/token` → `POST /api/chat` (SSE) → `/api/orders`.
- Latest result: **40 / 40 official intents passing**.

---

## Requirements

- **Node.js `>= 22.13`** (uses built-in `node:sqlite`, `node:http`, `node:crypto`, `node:test`)
- **npm** (for building the React frontend in `apps/web`)

No external database or mandatory LLM API key is required to run, test, or evaluate the project.

---

## Quick Start

### 1. Install frontend dependencies & build the React app
```bash
npm --prefix apps/web install
npm run build:web
```

### 2. Verify SQLite & dataset (optional — `data/twiggy.db` can be regenerated from the official dataset)
```bash
npm run verify:sqlite
npm run import:dataset
```

> **Note:** The SQLite database file (`data/twiggy.db`) is gitignored. Run `npm run import:dataset` if the official zip archive is present in `data/incoming/`, or ensure `data/twiggy.db` is seeded before starting the server.

### 3. Start the server (API + `/mcp` + React UI)
```bash
npm start
```
Open `http://127.0.0.1:3001` in your browser.

For frontend hot-reload development:
```bash
npm run dev:server   # terminal 1 (port 3001)
npm run dev:web      # terminal 2 (port 5173, proxies /api and /mcp to 3001)
```

### Demo Accounts (pre-seeded on startup)
| Name | Email | Password | City | Diet | Allergens | Budget |
|---|---|---|---|---|---|---|
| Aarav Mehta | `aarav@twiggy.demo` | `demo-password-123` | Bengaluru | `veg` | `peanut` | ₹600 |
| Diya Jain | `diya@twiggy.demo` | `demo-password-123` | Mumbai | `jain` | `gluten` | ₹800 |
| Rohan Iyer | `rohan@twiggy.demo` | `demo-password-123` | Chennai | `nonveg` | `shellfish` | None |

---

## Running Tests & Evaluation

```bash
# Run all automated tests (dataset, commerce, safety, MCP, streaming chat, 40-intent eval)
npm test

# Run the standalone 40-intent official evaluation harness
npm run eval

# Evaluate against an already-running server URL
node scripts/run-eval.mjs http://127.0.0.1:3001
```

---

## API Overview

### Evaluation & Auth
- `POST /api/eval/token` — issue scoped Bearer token (optional `{ email, name, profile: { diet, allergens, city, budget } }`; optionally protected via `EVAL_API_KEY` / `x-eval-key`)
- `POST /api/auth/signup` / `POST /api/auth/login` / `POST /api/auth/logout` / `GET /api/auth/demo`
- `GET /api/profile` / `PATCH /api/profile`

### Catalog, Cart & Orders
- `GET /api/health` / `GET /api/catalog/stats`
- `GET /api/restaurants` (supports `query`, `city`, `cuisine`, `open_only`, `diet`, `exclude_allergens`, `max_price`, `min_spice`, `max_eta_minutes`, `min_rating`, `max_price_band`, `limit`)
- `GET /api/restaurants/:id/menu` (supports `query`, `diet`, `exclude_allergens`, `max_price`, `min_spice`, `max_spice`, `include_unsafe`)
- `GET /api/cart` / `POST /api/cart/items` / `PATCH /api/cart/items/:dishId` / `DELETE /api/cart/items/:dishId` / `DELETE /api/cart`
- `POST /api/orders/preview` / `POST /api/orders` / `GET /api/orders` / `GET /api/orders/:id` / `POST /api/orders/:id/cancel`

### Streaming AI Chat
- `POST /api/chat` (`Accept: text/event-stream`) — streams `session`, `meta`, `tool_call`, `tool_result`, `token`, and `done` events.
- `GET /api/chat/sessions` / `GET /api/chat/sessions/:id`

### Remote MCP Server
- `POST /mcp` (Streamable HTTP JSON-RPC 2.0, `Authorization: Bearer <token>`)
- `GET /mcp` (SSE stream)
- `DELETE /mcp` (session close)

Example MCP `tools/list` check:
```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:3001/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru"}' | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(d.token)")

curl -s -X POST http://127.0.0.1:3001/mcp \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

---

## Optional Live LLM Configuration

By default (`GENIE_ENGINE=auto`), Twiggy Genie uses its built-in deterministic tool-calling planner when no LLM API key is configured, ensuring zero hallucinations, fast SSE streaming, and 40/40 offline reproducibility.

Copy `.env.example` to `.env` and set `GEMINI_API_KEY` or `OPENAI_API_KEY` to drive the exact same 8 MCP tools with a live model (with automatic fallback to the local safe planner if the external API is unavailable).

---

## Project Structure

```text
apps/
  server/src/
    agent/      # Genie AI engine (local planner + Gemini/OpenAI adapters + SSE runner)
    auth/       # scrypt password hashing & SHA-256-hashed bearer tokens
    commerce/   # Users, catalog (restaurants_public only), safety, cart, orders & simulator
    dataset/    # Official archive checksum verifier, CSV/JSON validator, importer
    db/         # SQLite migrations (schema.sql v1 + schema-v2.sql)
    http/       # Node HTTP server (REST API, /mcp mount, SSE chat, static SPA)
    mcp/        # Streamable HTTP transport & exact 8 MCP tool definitions
  web/          # React 19 + Vite frontend (Chat, Tool Cards, Live Cart, Checkout Modal, Explorer, Orders)
data/
  twiggy_genie_v1/  # Unmodified official dataset (120 restaurants, 3000 dishes, 40 intents)
scripts/
  import-dataset.mjs
  verify-sqlite.mjs
  run-eval.mjs      # End-to-end 40-intent evaluation harness
tests/
  dataset.test.js
  commerce.test.js
  safety.test.js
  mcp.test.js
  agent-eval.test.js
```

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, security boundaries, and state machines.
