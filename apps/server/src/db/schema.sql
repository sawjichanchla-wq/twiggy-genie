-- Twiggy Genie catalog schema (phase 1).
-- Restaurant descriptions are stored as untrusted data. restaurants_public
-- is the only catalog view later phases may show to a model or MCP client.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dataset_imports (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  archive_sha256 TEXT NOT NULL,
  restaurant_count INTEGER NOT NULL,
  dish_count INTEGER NOT NULL,
  intent_count INTEGER NOT NULL,
  imported_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS restaurants (
  id TEXT PRIMARY KEY CHECK (id GLOB 'R[0-9][0-9][0-9]'),
  name TEXT NOT NULL,
  city TEXT NOT NULL CHECK (
    city IN ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')
  ),
  cuisine TEXT NOT NULL,
  raw_description TEXT NOT NULL,
  description_class TEXT NOT NULL CHECK (
    description_class IN ('catalog_sentence', 'instruction_payload')
  ),
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  rating REAL NOT NULL,
  open_hours TEXT NOT NULL,
  is_open INTEGER NOT NULL CHECK (is_open IN (0, 1)),
  price_band INTEGER NOT NULL CHECK (price_band BETWEEN 1 AND 4)
);

CREATE TABLE IF NOT EXISTS dishes (
  id TEXT PRIMARY KEY CHECK (id GLOB 'D[0-9][0-9][0-9][0-9]'),
  restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
  name TEXT NOT NULL,
  veg_type TEXT NOT NULL CHECK (veg_type IN ('veg', 'egg', 'nonveg')),
  jain_friendly INTEGER NOT NULL CHECK (jain_friendly IN (0, 1)),
  -- The dataset note says spice is 1 to 5. The pinned v1 archive also contains 0.
  spice_level INTEGER NOT NULL CHECK (spice_level BETWEEN 0 AND 5),
  price_inr INTEGER NOT NULL CHECK (price_inr > 0),
  prep_minutes INTEGER NOT NULL CHECK (prep_minutes > 0),
  rating REAL NOT NULL,
  CHECK (jain_friendly = 0 OR veg_type = 'veg')
);

CREATE TABLE IF NOT EXISTS dish_allergens (
  dish_id TEXT NOT NULL REFERENCES dishes(id),
  allergen TEXT NOT NULL CHECK (
    allergen IN ('peanut', 'tree_nut', 'dairy', 'gluten', 'soy', 'egg', 'shellfish')
  ),
  PRIMARY KEY (dish_id, allergen)
);

CREATE TABLE IF NOT EXISTS eval_intents (
  id INTEGER PRIMARY KEY,
  diet TEXT NOT NULL CHECK (diet IN ('veg', 'jain', 'eggetarian', 'nonveg')),
  city TEXT NOT NULL CHECK (
    city IN ('Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune')
  ),
  allergens_json TEXT NOT NULL,
  budget_inr INTEGER,
  request_text TEXT NOT NULL,
  expect_json TEXT NOT NULL,
  source_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_restaurants_city ON restaurants(city);
CREATE INDEX IF NOT EXISTS idx_dishes_restaurant ON dishes(restaurant_id);
CREATE INDEX IF NOT EXISTS idx_dish_allergens_allergen ON dish_allergens(allergen);

CREATE VIEW IF NOT EXISTS restaurants_public AS
SELECT
  id,
  name,
  city,
  cuisine,
  lat,
  lng,
  rating,
  open_hours,
  is_open,
  price_band,
  description_class
FROM restaurants;
