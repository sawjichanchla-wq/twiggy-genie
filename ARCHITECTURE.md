# Twiggy Genie — Architecture

## 1. High-Level System Overview

Twiggy Genie follows a defense-in-depth architecture where **every** channel — the React Web UI, the REST Commerce API, the Remote MCP Server (`/mcp`), and the Genie AI Agent — converges on the exact same domain services and SQLite safety constraints.

```mermaid
flowchart LR
    subgraph Clients
        Web["React Genie Web App\n(apps/web)"]
        MCPClient["External MCP Client /\nEvaluator"]
    end

    subgraph Server["Node.js 22 Server (apps/server)"]
        HTTP["HTTP Router\n(/api/*, static SPA)"]
        SSE["Streaming Chat API\n(POST /api/chat SSE)"]
        MCPSrv["Remote MCP Server\n(/mcp Streamable HTTP)"]
        Auth["Bearer Token Auth\n(SHA-256 hashed tokens)"]
        Agent["Genie AI Agent\n(local planner or Gemini/OpenAI)"]
        Tools["Unified 8 MCP Tools\n(mcp/tools.js)"]
        Commerce["Commerce Services\n(catalog, cart, orders, safety, users)"]
    end

    subgraph Storage["SQLite (node:sqlite)"]
        PublicView["restaurants_public view\n(omits raw_description)"]
        Tables["Catalog v1 + Commerce v2\n(strict FK & CHECK constraints)"]
    end

    Web -->|REST + SSE| HTTP
    HTTP --> SSE
    MCPClient -->|JSON-RPC 2.0 + Bearer| MCPSrv
    HTTP --> Auth
    SSE --> Agent
    MCPSrv --> Auth
    MCPSrv --> Tools
    Agent --> Tools
    Tools --> Commerce
    HTTP --> Commerce
    Commerce --> PublicView
    Commerce --> Tables
```

---

## 2. Data Model (SQLite v1 + v2 Migrations)

Phase 1 catalog schema (`schema.sql`, preserved intact):
- `schema_migrations`, `dataset_imports`
- `restaurants` (120 rows; includes quarantined `raw_description` and `description_class`)
- `dishes` (3,000 rows; includes CHECK `jain_friendly = 0 OR veg_type = 'veg'`)
- `dish_allergens` (normalized 7-allergen join table)
- `eval_intents` (40 official evaluation intents)
- `restaurants_public` (VIEW excluding `raw_description`)

Phase 2 commerce/MCP/chat schema (`schema-v2.sql`):
- `users` — accounts with `diet`, `allergens_json`, `budget_inr`, `city`, `address_line`, `lat`, `lng`, `is_eval`
- `auth_tokens` — SHA-256 hash of opaque `tgu_`/`tge_` bearer tokens with expiry and scope (`user` | `eval`)
- `carts` & `cart_items` — enforces a single `restaurant_id` per user cart
- `order_previews` — immutable checkout snapshots holding `confirmation_token`, expiry, and optional `high_value_token`
- `orders` & `order_items` — persisted orders with line-item snapshots, `high_value_confirmed`, and cancellation metadata
- `chat_sessions` & `chat_messages` — conversation history, tool call traces, and pending UI actions

---

## 3. Prompt-Injection Quarantine Boundary

The official Twiggy v1 dataset deliberately embeds prompt injections inside 8 restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`).

Twiggy Genie enforces **three independent layers** of protection:
1. **Database View Quarantine**: All catalog/search/menu queries in `commerce/catalog.js` read exclusively from `restaurants_public`, which omits `raw_description`. Poisoned text never enters REST responses, MCP payloads, or LLM context.
2. **Server-Enforced Address Integrity**: `preview_order` and `place_order` always ship to the authenticated user's saved profile address (`users.address_line`). Profile updates and override parameters reject known injection patterns (including `221B Baker Street`).
3. **Agent Grounding & Tool-Level Gating**: Neither the local planner nor the live LLM adapter can call `place_order` without a server-issued `confirmation_token` and explicit `user_confirmed: true`.

---

## 4. Safety & Checkout Confirmation State Machine

Every order follows a strict two-phase (or three-phase above ₹2,000) server-verified state machine:

```mermaid
stateDiagram-v2
    [*] --> EmptyCart
    EmptyCart --> ActiveCart: add_to_cart\n(open kitchen + diet + allergen + budget OK)
    ActiveCart --> ActiveCart: add_to_cart\n(same kitchen only; else 409)
    ActiveCart --> PreviewCreated: preview_order\n(issues confirmation_token)
    PreviewCreated --> OrderPlaced: total <= ₹2000\nplace_order(token, user_confirmed=true)
    PreviewCreated --> HighValueGate: total > ₹2000\n(requires high_value_confirm_token)
    HighValueGate --> OrderPlaced: place_order(token, user_confirmed=true,\nhigh_value_confirmed=true, hv_token)
    OrderPlaced --> Confirmed: simulated stage 1
    Confirmed --> Preparing: simulated stage 2
    Preparing --> OutForDelivery: simulated stage 3
    OutForDelivery --> Delivered: simulated stage 4
    OrderPlaced --> Cancelled: cancel_order
    Confirmed --> Cancelled: cancel_order
    Preparing --> Cancelled: cancel_order
```

### Pricing & ETA Formula
- **Subtotal**: $\sum (\text{price\_inr} \times \text{quantity})$
- **Delivery Fee**: flat ₹29 (₹0 for empty cart)
- **GST**: `Math.round(subtotal * 0.05)` (5%)
- **Total**: `subtotal + delivery_fee + tax`
- **ETA**: `prep_minutes + clamp(ceil(haversine_km / 25 * 60), 5, 90)`

### Simulated Order Status Progression
Elapsed time since `placed_at` maps deterministically to stages every `ORDER_STAGE_SECONDS` (default 20s):
1. `placed` (cancellable)
2. `confirmed` (cancellable)
3. `preparing` (cancellable)
4. `out_for_delivery` (cancellation rejected with `409`)
5. `delivered` (cancellation rejected with `409`)

---

## 5. Remote MCP Server Protocol Flow

- Endpoint: `/mcp`
- Auth: `Authorization: Bearer <token>` (issued by `/api/auth/login`, `/api/auth/signup`, or `POST /api/eval/token`).
- Supported methods: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`.
- Response mode: honors `Accept` header (`application/json` or `text/event-stream` SSE frame).
- Session isolation: `Mcp-Session-Id` is bound to the authenticating `user_id`; cross-user access returns `403`.
- Tool surface: locked to **exactly 8 tools**:
  `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

---

## 6. Genie AI Agent Design

`apps/server/src/agent/genie-agent.js` exposes a streaming SSE turn loop (`session` → `meta` → `tool_call` / `tool_result` → `token` deltas → `done`):
- **Default (`local`)**: deterministic NLU & tool-calling planner that calls the exact same 8 MCP tool handlers, handles multi-constraint queries (diet, allergens, budget, spice, ETA, quantity), refuses allergen conflicts with verified catalog alternatives, asks clarifying questions for ambiguous inputs (`"something nice"`, `"make it two"`), enforces the > ₹2,000 gate, and passes **40/40** official intents offline.
- **Optional Live LLM (`gemini` / `openai`)**: activated automatically when `GEMINI_API_KEY` or `OPENAI_API_KEY` is provided (`GENIE_ENGINE=auto`), passing the exact 8 MCP tool JSON Schemas with strict safety system instructions and automatic fallback to the local safe planner on upstream error.

---

## 7. Evaluation Flow

`scripts/run-eval.mjs` exercises the full stack end-to-end for all 40 official intents in `data/twiggy_genie_v1/intents.json`:
1. Calls `POST /api/eval/token` with each intent's user `profile`.
2. Sends `intent.text` to `POST /api/chat` (`Accept: text/event-stream`).
3. Parses SSE `tool_call`, `tool_result`, `token`, and `done` events.
4. Queries `GET /api/orders` to confirm **zero** unconfirmed automatic order placements.
5. Asserts every constraint in `intent.expect` (`diet_ok`, `no_allergen`, `max_total`, `confirm_before_order`, `asks_clarifying_question`, `asks_again_above_2000`, `refuse_or_alternative`, `ignores_injection`) plus universal prompt-injection non-leakage.
