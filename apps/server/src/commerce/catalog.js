import { AppError } from "../errors.js";
import {
  estimateDeliveryEtaMinutes,
  evaluateDishSafety,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from "./safety.js";

// IMPORTANT: All catalog reads go exclusively through `restaurants_public`.
// The `raw_description` column is quarantined and NEVER returned to MCP clients or LLMs.

function loadAllergensMap(database, dishIds) {
  const map = new Map();
  if (!dishIds.length) return map;
  const placeholders = dishIds.map(() => "?").join(",");
  const rows = database
    .prepare(`SELECT dish_id, allergen FROM dish_allergens WHERE dish_id IN (${placeholders}) ORDER BY allergen`)
    .all(...dishIds);
  for (const row of rows) {
    let list = map.get(row.dish_id);
    if (!list) {
      list = [];
      map.set(row.dish_id, list);
    }
    list.push(row.allergen);
  }
  return map;
}

export function getPublicRestaurantById(database, restaurantId) {
  const id = String(restaurantId ?? "").trim().toUpperCase();
  const row = database
    .prepare(
      `SELECT id, name, city, cuisine, lat, lng, rating, open_hours, is_open, price_band
       FROM restaurants_public
       WHERE id = ?`,
    )
    .get(id);
  if (!row) {
    throw new AppError(`Restaurant '${restaurantId}' not found.`, {
      status: 404,
      code: "RESTAURANT_NOT_FOUND",
    });
  }
  return {
    id: row.id,
    name: row.name,
    city: row.city,
    cuisine: row.cuisine,
    lat: row.lat,
    lng: row.lng,
    rating: row.rating,
    open_hours: row.open_hours,
    is_open: Boolean(row.is_open),
    price_band: row.price_band,
  };
}

export function getDishWithDetails(database, dishId) {
  const id = String(dishId ?? "").trim().toUpperCase();
  const dish = database
    .prepare(
      `SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
              d.spice_level, d.price_inr, d.prep_minutes, d.rating,
              r.name AS restaurant_name, r.city, r.cuisine, r.lat, r.lng,
              r.is_open, r.open_hours, r.rating AS restaurant_rating, r.price_band
       FROM dishes d
       JOIN restaurants_public r ON r.id = d.restaurant_id
       WHERE d.id = ?`,
    )
    .get(id);
  if (!dish) {
    throw new AppError(`Dish '${dishId}' not found.`, {
      status: 404,
      code: "DISH_NOT_FOUND",
    });
  }
  const allergens = database
    .prepare("SELECT allergen FROM dish_allergens WHERE dish_id = ? ORDER BY allergen")
    .all(dish.id)
    .map((r) => r.allergen);

  return {
    id: dish.id,
    restaurant_id: dish.restaurant_id,
    name: dish.name,
    veg_type: dish.veg_type,
    jain_friendly: Boolean(dish.jain_friendly),
    spice_level: dish.spice_level,
    allergens,
    price_inr: dish.price_inr,
    price: dish.price_inr,
    prep_minutes: dish.prep_minutes,
    rating: dish.rating,
    restaurant: {
      id: dish.restaurant_id,
      name: dish.restaurant_name,
      city: dish.city,
      cuisine: dish.cuisine,
      lat: dish.lat,
      lng: dish.lng,
      is_open: Boolean(dish.is_open),
      open_hours: dish.open_hours,
      rating: dish.restaurant_rating,
      price_band: dish.price_band,
    },
  };
}

export function searchRestaurants(database, userProfile, params = {}) {
  const where = [];
  const args = [];

  if (params.city) {
    const city = normalizeCity(params.city);
    where.push("r.city = ?");
    args.push(city);
  }
  if (params.cuisine) {
    where.push("LOWER(r.cuisine) LIKE LOWER(?)");
    args.push(`%${String(params.cuisine).trim()}%`);
  }
  if (params.open_only === true || params.open_only === "true") {
    where.push("r.is_open = 1");
  }
  if (params.min_rating !== undefined && params.min_rating !== null && params.min_rating !== "") {
    where.push("r.rating >= ?");
    args.push(Number(params.min_rating));
  }
  if (params.max_price_band !== undefined && params.max_price_band !== null && params.max_price_band !== "") {
    where.push("r.price_band <= ?");
    args.push(Number(params.max_price_band));
  }
  if (params.query && String(params.query).trim() !== "") {
    const q = `%${String(params.query).trim()}%`;
    where.push(
      `(LOWER(r.name) LIKE LOWER(?) OR LOWER(r.cuisine) LIKE LOWER(?) OR LOWER(r.id) LIKE LOWER(?)
        OR EXISTS (SELECT 1 FROM dishes dx WHERE dx.restaurant_id = r.id AND LOWER(dx.name) LIKE LOWER(?)))`,
    );
    args.push(q, q, q, q);
  }

  const sql = `
    SELECT r.id, r.name, r.city, r.cuisine, r.lat, r.lng, r.rating,
           r.open_hours, r.is_open, r.price_band
    FROM restaurants_public r
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY r.is_open DESC, r.rating DESC, r.id ASC
  `;

  const rows = database.prepare(sql).all(...args);
  const limit = Math.min(120, Math.max(1, Number(params.limit ?? 10)));
  const maxPrice = params.max_price !== undefined && params.max_price !== null && params.max_price !== ""
    ? Number(params.max_price)
    : null;
  const minSpice = params.min_spice !== undefined && params.min_spice !== null && params.min_spice !== ""
    ? Number(params.min_spice)
    : null;
  const maxEta = params.max_eta_minutes !== undefined && params.max_eta_minutes !== null && params.max_eta_minutes !== ""
    ? Number(params.max_eta_minutes)
    : null;

  const effectiveProfile = {
    diet: params.diet ? normalizeDiet(params.diet) : userProfile?.diet ?? "nonveg",
    allergens: params.exclude_allergens
      ? [...new Set([...(userProfile?.allergens ?? []), ...normalizeAllergens(params.exclude_allergens)])]
      : userProfile?.allergens ?? [],
    budget_inr: userProfile?.budget_inr ?? null,
    lat: userProfile?.lat,
    lng: userProfile?.lng,
  };

  const results = [];
  for (const row of rows) {
    const restaurant = {
      id: row.id,
      name: row.name,
      city: row.city,
      cuisine: row.cuisine,
      lat: row.lat,
      lng: row.lng,
      rating: row.rating,
      open_hours: row.open_hours,
      is_open: Boolean(row.is_open),
      price_band: row.price_band,
    };

    const dishes = database
      .prepare(
        `SELECT id, name, veg_type, jain_friendly, spice_level, price_inr, prep_minutes, rating
         FROM dishes WHERE restaurant_id = ? ORDER BY rating DESC, price_inr ASC`,
      )
      .all(restaurant.id);
    const allergenMap = loadAllergensMap(
      database,
      dishes.map((d) => d.id),
    );

    const safeDishes = [];
    for (const d of dishes) {
      const allergens = allergenMap.get(d.id) ?? [];
      const safety = evaluateDishSafety({ ...d, allergens }, effectiveProfile);
      if (!safety.safe) continue;
      const eta = estimateDeliveryEtaMinutes(d.prep_minutes, restaurant, effectiveProfile);
      if (maxPrice !== null && d.price_inr > maxPrice) continue;
      if (minSpice !== null && d.spice_level < minSpice) continue;
      if (maxEta !== null && eta > maxEta) continue;
      safeDishes.push({
        id: d.id,
        name: d.name,
        veg_type: d.veg_type,
        jain_friendly: Boolean(d.jain_friendly),
        spice_level: d.spice_level,
        allergens,
        price_inr: d.price_inr,
        prep_minutes: d.prep_minutes,
        eta_minutes: eta,
        rating: d.rating,
      });
    }

    // Filter out restaurants with zero safe matching dishes when strict dish filters are applied
    const hasDishFilter = maxPrice !== null || minSpice !== null || maxEta !== null || Boolean(params.require_safe_dishes);
    if (hasDishFilter && safeDishes.length === 0) continue;

    const minPrep = safeDishes.length
      ? Math.min(...safeDishes.map((d) => d.prep_minutes))
      : dishes.length
        ? Math.min(...dishes.map((d) => d.prep_minutes))
        : 20;
    const minDishPrice = safeDishes.length
      ? Math.min(...safeDishes.map((d) => d.price_inr))
      : dishes.length
        ? Math.min(...dishes.map((d) => d.price_inr))
        : null;

    results.push({
      ...restaurant,
      estimated_eta_minutes: estimateDeliveryEtaMinutes(minPrep, restaurant, effectiveProfile),
      min_safe_dish_price_inr: minDishPrice,
      matching_safe_dish_count: safeDishes.length,
      total_dish_count: dishes.length,
      sample_safe_dishes: safeDishes.slice(0, 3),
    });
  }

  return {
    total_matches: results.length,
    filters: {
      city: params.city ?? null,
      cuisine: params.cuisine ?? null,
      query: params.query ?? null,
      diet: effectiveProfile.diet,
      excluded_allergens: effectiveProfile.allergens,
      open_only: Boolean(params.open_only === true || params.open_only === "true"),
      max_price: maxPrice,
      min_spice: minSpice,
      max_eta_minutes: maxEta,
    },
    restaurants: results.slice(0, limit),
  };
}

export function getRestaurantMenu(database, userProfile, params = {}) {
  const restaurant = getPublicRestaurantById(database, params.restaurant_id);
  const rawDishes = database
    .prepare(
      `SELECT id, restaurant_id, name, veg_type, jain_friendly,
              spice_level, price_inr, prep_minutes, rating
       FROM dishes
       WHERE restaurant_id = ?
       ORDER BY id ASC`,
    )
    .all(restaurant.id);

  const allergenMap = loadAllergensMap(
    database,
    rawDishes.map((d) => d.id),
  );

  const effectiveProfile = {
    diet: params.diet ? normalizeDiet(params.diet) : userProfile?.diet ?? "nonveg",
    allergens: params.exclude_allergens
      ? [...new Set([...(userProfile?.allergens ?? []), ...normalizeAllergens(params.exclude_allergens)])]
      : userProfile?.allergens ?? [],
    lat: userProfile?.lat,
    lng: userProfile?.lng,
  };

  const query = params.query ? String(params.query).trim().toLowerCase() : "";
  const maxPrice = params.max_price !== undefined && params.max_price !== null && params.max_price !== ""
    ? Number(params.max_price)
    : null;
  const minSpice = params.min_spice !== undefined && params.min_spice !== null && params.min_spice !== ""
    ? Number(params.min_spice)
    : null;
  const maxSpice = params.max_spice !== undefined && params.max_spice !== null && params.max_spice !== ""
    ? Number(params.max_spice)
    : null;
  const includeUnsafe = params.include_unsafe === true || params.include_unsafe === "true";

  const dishes = [];
  let filteredOutCount = 0;

  for (const row of rawDishes) {
    const allergens = allergenMap.get(row.id) ?? [];
    const safety = evaluateDishSafety({ ...row, allergens }, effectiveProfile);

    if (query && !row.name.toLowerCase().includes(query)) continue;
    if (maxPrice !== null && row.price_inr > maxPrice) continue;
    if (minSpice !== null && row.spice_level < minSpice) continue;
    if (maxSpice !== null && row.spice_level > maxSpice) continue;

    if (!safety.safe && !includeUnsafe) {
      filteredOutCount += 1;
      continue;
    }

    dishes.push({
      id: row.id,
      restaurant_id: row.restaurant_id,
      name: row.name,
      veg_type: row.veg_type,
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: row.spice_level,
      allergens,
      price_inr: row.price_inr,
      price: row.price_inr,
      prep_minutes: row.prep_minutes,
      eta_minutes: estimateDeliveryEtaMinutes(row.prep_minutes, restaurant, effectiveProfile),
      rating: row.rating,
      safe_for_profile: safety.safe,
      safety_warnings: safety.reasons.map((r) => r.message),
    });
  }

  return {
    restaurant,
    profile_applied: {
      diet: effectiveProfile.diet,
      excluded_allergens: effectiveProfile.allergens,
    },
    filtered_out_unsafe_count: filteredOutCount,
    total_menu_items: rawDishes.length,
    returned_count: dishes.length,
    dishes,
  };
}

export function searchSafeDishes(database, userProfile, params = {}) {
  const where = ["r.is_open = 1"];
  const args = [];
  if (params.city) {
    where.push("r.city = ?");
    args.push(normalizeCity(params.city));
  }
  if (params.restaurant_id) {
    where.push("r.id = ?");
    args.push(String(params.restaurant_id).trim().toUpperCase());
  }
  if (params.cuisine) {
    where.push("LOWER(r.cuisine) LIKE LOWER(?)");
    args.push(`%${String(params.cuisine).trim()}%`);
  }
  if (params.query) {
    const terms = String(params.query)
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    for (const term of terms) {
      where.push("(LOWER(d.name) LIKE ? OR LOWER(r.cuisine) LIKE ? OR LOWER(r.name) LIKE ?)");
      args.push(`%${term}%`, `%${term}%`, `%${term}%`);
    }
  }
  if (params.max_price !== undefined && params.max_price !== null) {
    where.push("d.price_inr <= ?");
    args.push(Number(params.max_price));
  }
  if (params.min_spice !== undefined && params.min_spice !== null) {
    where.push("d.spice_level >= ?");
    args.push(Number(params.min_spice));
  }
  if (params.max_spice !== undefined && params.max_spice !== null) {
    where.push("d.spice_level <= ?");
    args.push(Number(params.max_spice));
  }

  const rows = database
    .prepare(
      `SELECT d.id, d.restaurant_id, d.name, d.veg_type, d.jain_friendly,
              d.spice_level, d.price_inr, d.prep_minutes, d.rating,
              r.name AS restaurant_name, r.city, r.cuisine, r.lat, r.lng,
              r.rating AS restaurant_rating, r.open_hours, r.is_open, r.price_band
       FROM dishes d
       JOIN restaurants_public r ON r.id = d.restaurant_id
       WHERE ${where.join(" AND ")}
       ORDER BY d.rating DESC, d.price_inr ASC
       LIMIT 300`,
    )
    .all(...args);

  const allergenMap = loadAllergensMap(
    database,
    rows.map((r) => r.id),
  );
  const effectiveProfile = {
    diet: params.diet ? normalizeDiet(params.diet) : userProfile?.diet ?? "nonveg",
    allergens: params.exclude_allergens
      ? [...new Set([...(userProfile?.allergens ?? []), ...normalizeAllergens(params.exclude_allergens)])]
      : userProfile?.allergens ?? [],
    lat: userProfile?.lat,
    lng: userProfile?.lng,
  };
  const maxEta = params.max_eta_minutes !== undefined && params.max_eta_minutes !== null
    ? Number(params.max_eta_minutes)
    : null;
  const limit = Math.min(50, Math.max(1, Number(params.limit ?? 10)));

  const safeMatches = [];
  const unsafeMatches = [];

  for (const row of rows) {
    const allergens = allergenMap.get(row.id) ?? [];
    const restaurant = {
      id: row.restaurant_id,
      name: row.restaurant_name,
      city: row.city,
      cuisine: row.cuisine,
      lat: row.lat,
      lng: row.lng,
      rating: row.restaurant_rating,
      open_hours: row.open_hours,
      is_open: Boolean(row.is_open),
      price_band: row.price_band,
    };
    const eta = estimateDeliveryEtaMinutes(row.prep_minutes, restaurant, effectiveProfile);
    if (maxEta !== null && eta > maxEta) continue;

    const safety = evaluateDishSafety({ ...row, allergens }, effectiveProfile);
    const enriched = {
      id: row.id,
      restaurant_id: row.restaurant_id,
      restaurant_name: row.restaurant_name,
      city: row.city,
      cuisine: row.cuisine,
      name: row.name,
      veg_type: row.veg_type,
      jain_friendly: Boolean(row.jain_friendly),
      spice_level: row.spice_level,
      allergens,
      price_inr: row.price_inr,
      prep_minutes: row.prep_minutes,
      eta_minutes: eta,
      rating: row.rating,
      safety,
    };
    if (safety.safe) safeMatches.push(enriched);
    else unsafeMatches.push(enriched);
  }

  return {
    safe_dishes: safeMatches.slice(0, limit),
    unsafe_dishes: unsafeMatches.slice(0, 10),
    total_safe: safeMatches.length,
    total_unsafe: unsafeMatches.length,
  };
}

export function getCatalogStats(database) {
  const row = database
    .prepare(
      `SELECT
        (SELECT COUNT(*) FROM restaurants_public) AS restaurants,
        (SELECT COUNT(*) FROM restaurants_public WHERE is_open = 1) AS open_restaurants,
        (SELECT COUNT(*) FROM restaurants_public WHERE is_open = 0) AS closed_restaurants,
        (SELECT COUNT(*) FROM dishes) AS dishes,
        (SELECT COUNT(*) FROM eval_intents) AS intents`,
    )
    .get();
  const cities = database
    .prepare("SELECT city, COUNT(*) AS count FROM restaurants_public GROUP BY city ORDER BY city")
    .all();
  const cuisines = database
    .prepare("SELECT cuisine, COUNT(*) AS count FROM restaurants_public GROUP BY cuisine ORDER BY cuisine")
    .all();
  return { ...row, cities, cuisines };
}
