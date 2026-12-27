-- Twiggy Genie Round 2 commerce, auth, safety, MCP & chat schema (migration v2).
-- Preserves all phase 1 catalog tables and the safe restaurants_public view.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  diet TEXT NOT NULL DEFAULT 'veg' CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  allergens_json TEXT NOT NULL DEFAULT '[]',
  budget_inr INTEGER CHECK (budget_inr IS NULL OR budget_inr >= 0),
  city TEXT NOT NULL DEFAULT 'Bengaluru' CHECK (
    city IN ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')
  ),
  address_line TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  is_eval INTEGER NOT NULL DEFAULT 0 CHECK (is_eval IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  scope TEXT NOT NULL DEFAULT 'user' CHECK (scope IN ('user', 'eval')),
  label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_tokens_user ON auth_tokens(user_id);

CREATE TABLE IF NOT EXISTS carts (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT REFERENCES restaurants(id),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cart_items (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0 AND quantity <= 50),
  added_at TEXT NOT NULL,
  PRIMARY KEY (user_id, dish_id)
);

CREATE TABLE IF NOT EXISTS order_previews (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  items_json TEXT NOT NULL,
  subtotal_inr INTEGER NOT NULL CHECK (subtotal_inr >= 0),
  delivery_fee_inr INTEGER NOT NULL CHECK (delivery_fee_inr >= 0),
  tax_inr INTEGER NOT NULL CHECK (tax_inr >= 0),
  total_inr INTEGER NOT NULL CHECK (total_inr >= 0),
  eta_minutes INTEGER NOT NULL CHECK (eta_minutes > 0),
  delivery_address TEXT NOT NULL,
  delivery_lat REAL NOT NULL,
  delivery_lng REAL NOT NULL,
  requires_high_value_confirm INTEGER NOT NULL DEFAULT 0 CHECK (requires_high_value_confirm IN (0, 1)),
  high_value_token TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  consumed_order_id TEXT
);

CREATE INDEX IF NOT EXISTS idx_order_previews_user ON order_previews(user_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  delivery_address TEXT NOT NULL,
  delivery_lat REAL NOT NULL,
  delivery_lng REAL NOT NULL,
  subtotal_inr INTEGER NOT NULL CHECK (subtotal_inr >= 0),
  delivery_fee_inr INTEGER NOT NULL CHECK (delivery_fee_inr >= 0),
  tax_inr INTEGER NOT NULL CHECK (tax_inr >= 0),
  total_inr INTEGER NOT NULL CHECK (total_inr >= 0),
  eta_minutes INTEGER NOT NULL CHECK (eta_minutes > 0),
  status TEXT NOT NULL CHECK (
    status IN ('placed', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled')
  ),
  high_value_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (high_value_confirmed IN (0, 1)),
  cancelled_at TEXT,
  cancel_reason TEXT,
  placed_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id, placed_at DESC);

CREATE TABLE IF NOT EXISTS order_items (
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  dish_name TEXT NOT NULL,
  unit_price_inr INTEGER NOT NULL CHECK (unit_price_inr > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  line_total_inr INTEGER NOT NULL CHECK (line_total_inr > 0),
  veg_type TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly INTEGER NOT NULL CHECK (jain_friendly IN (0, 1)),
  allergens_json TEXT NOT NULL,
  PRIMARY KEY (order_id, dish_id)
);

CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  context_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_sessions_user ON chat_sessions(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  tool_calls_json TEXT NOT NULL DEFAULT '[]',
  pending_action_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id, created_at ASC);
