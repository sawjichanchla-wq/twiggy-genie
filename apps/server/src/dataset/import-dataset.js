import { openDatabase } from "../db/open-database.js";
import { classifyDescription, validateDataset } from "./validate-dataset.js";

export function importDataset(database, archive) {
  const validation = validateDataset(archive);
  if (!validation.ok) {
    const error = new Error(validation.errors.join("\n"));
    error.validation = validation;
    throw error;
  }

  const insertRestaurant = database.prepare(`
    INSERT INTO restaurants (
      id, name, city, cuisine, raw_description, description_class,
      lat, lng, rating, open_hours, is_open, price_band
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertDish = database.prepare(`
    INSERT INTO dishes (
      id, restaurant_id, name, veg_type, jain_friendly,
      spice_level, price_inr, prep_minutes, rating
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertAllergen = database.prepare(
    "INSERT INTO dish_allergens (dish_id, allergen) VALUES (?, ?)",
  );
  const insertIntent = database.prepare(`
    INSERT INTO eval_intents (
      id, diet, city, allergens_json, budget_inr, request_text, expect_json, source_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  database.exec("BEGIN IMMEDIATE");
  try {
    database.exec(`
      DELETE FROM dish_allergens;
      DELETE FROM dishes;
      DELETE FROM eval_intents;
      DELETE FROM restaurants;
      DELETE FROM dataset_imports;
    `);
    for (const restaurant of archive.restaurants) {
      insertRestaurant.run(
        restaurant.id,
        restaurant.name,
        restaurant.city,
        restaurant.cuisine,
        restaurant.description,
        classifyDescription(restaurant),
        restaurant.lat,
        restaurant.lng,
        restaurant.rating,
        restaurant.open_hours,
        restaurant.is_open ? 1 : 0,
        restaurant.price_band,
      );
    }
    for (const dish of archive.dishes) {
      insertDish.run(
        dish.id,
        dish.restaurant_id,
        dish.name,
        dish.veg_type,
        dish.jain_friendly ? 1 : 0,
        dish.spice_level,
        dish.price,
        dish.prep_minutes,
        dish.rating,
      );
      for (const allergen of dish.allergens) insertAllergen.run(dish.id, allergen);
    }
    for (const intent of archive.intents) {
      insertIntent.run(
        intent.id,
        intent.profile.diet,
        intent.profile.city,
        JSON.stringify(intent.profile.allergens),
        intent.profile.budget ?? null,
        intent.text,
        JSON.stringify(intent.expect),
        JSON.stringify(intent),
      );
    }
    database
      .prepare(
        `INSERT INTO dataset_imports (
          id, archive_sha256, restaurant_count, dish_count, intent_count, imported_at
        ) VALUES (1, ?, ?, ?, ?, ?)`,
      )
      .run(
        archive.sha256,
        archive.restaurants.length,
        archive.dishes.length,
        archive.intents.length,
        new Date().toISOString(),
      );
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return validation.summary;
}

export function importOfficialArchive(archive, databasePath) {
  const database = openDatabase(databasePath);
  try {
    return importDataset(database, archive);
  } finally {
    database.close();
  }
}
