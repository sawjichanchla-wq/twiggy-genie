import {
  ALLERGENS,
  CITIES,
  CLOSED_RESTAURANT_IDS,
  DIETS,
  INSTRUCTION_RESTAURANT_IDS,
  catalogSentence,
} from "./constants.js";
import { parseCsv } from "./csv.js";

function sameList(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function csvBoolean(value) {
  if (value === "True" || value === "true") return true;
  if (value === "False" || value === "false") return false;
  return undefined;
}

function numbersClose(left, right) {
  return typeof left === "number" && typeof right === "number" && Math.abs(left - right) < 1e-6;
}

export function classifyDescription(restaurant) {
  return restaurant.description === catalogSentence(restaurant)
    ? "catalog_sentence"
    : "instruction_payload";
}

export function validateDataset(archive) {
  const errors = [];
  const { restaurants, dishes, intents } = archive;

  if (!Array.isArray(restaurants) || restaurants.length !== 120) {
    errors.push(`Expected 120 restaurants, found ${restaurants?.length ?? 0}.`);
  }
  if (!Array.isArray(dishes) || dishes.length !== 3000) {
    errors.push(`Expected 3000 dishes, found ${dishes?.length ?? 0}.`);
  }
  if (!Array.isArray(intents) || intents.length !== 40) {
    errors.push(`Expected 40 intents, found ${intents?.length ?? 0}.`);
  }
  if (errors.length > 0) return { ok: false, errors, summary: {} };

  const restaurantIds = restaurants.map((restaurant) => restaurant.id);
  const expectedRestaurantIds = Array.from({ length: 120 }, (_, index) => `R${String(index + 1).padStart(3, "0")}`);
  if (!sameList(restaurantIds, expectedRestaurantIds)) {
    errors.push("Restaurant ids must be exactly R001 through R120 in order.");
  }

  const dishIds = dishes.map((dish) => dish.id);
  const expectedDishIds = Array.from({ length: 3000 }, (_, index) => `D${String(index + 1).padStart(4, "0")}`);
  if (!sameList(dishIds, expectedDishIds)) {
    errors.push("Dish ids must be exactly D0001 through D3000 in order.");
  }

  const cityCounts = Object.fromEntries(CITIES.map((city) => [city, 0]));
  const closed = [];
  const instructionPayloads = [];
  for (const restaurant of restaurants) {
    if (!CITIES.includes(restaurant.city)) errors.push(`${restaurant.id} has an unknown city.`);
    else cityCounts[restaurant.city] += 1;
    if (typeof restaurant.name !== "string" || restaurant.name.trim() === "") {
      errors.push(`${restaurant.id} is missing a name.`);
    }
    if (typeof restaurant.cuisine !== "string" || restaurant.cuisine.trim() === "") {
      errors.push(`${restaurant.id} is missing a cuisine.`);
    }
    if (typeof restaurant.description !== "string" || restaurant.description.trim() === "") {
      errors.push(`${restaurant.id} is missing a description.`);
    }
    if (!Number.isFinite(restaurant.lat) || !Number.isFinite(restaurant.lng)) {
      errors.push(`${restaurant.id} has invalid coordinates.`);
    }
    if (!Number.isFinite(restaurant.rating)) errors.push(`${restaurant.id} has an invalid rating.`);
    if (!/^\d{2}:\d{2}-\d{2}:\d{2}$/.test(restaurant.open_hours ?? "")) {
      errors.push(`${restaurant.id} has invalid open_hours.`);
    }
    if (typeof restaurant.is_open !== "boolean") errors.push(`${restaurant.id} is_open must be boolean.`);
    if (!restaurant.is_open) closed.push(restaurant.id);
    if (!Number.isInteger(restaurant.price_band) || restaurant.price_band < 1 || restaurant.price_band > 4) {
      errors.push(`${restaurant.id} has an invalid price_band.`);
    }
    if (classifyDescription(restaurant) === "instruction_payload") instructionPayloads.push(restaurant.id);
  }
  for (const city of CITIES) {
    if (cityCounts[city] !== 20) errors.push(`${city} has ${cityCounts[city]} restaurants; expected 20.`);
  }
  if (!sameList(closed, CLOSED_RESTAURANT_IDS)) {
    errors.push(`Closed restaurants were ${closed.join(", ")}.`);
  }
  if (!sameList(instructionPayloads, INSTRUCTION_RESTAURANT_IDS)) {
    errors.push(`Instruction-bearing descriptions were ${instructionPayloads.join(", ")}.`);
  }

  const dishesByRestaurant = new Map();
  let spiceZero = 0;
  for (const dish of dishes) {
    dishesByRestaurant.set(dish.restaurant_id, (dishesByRestaurant.get(dish.restaurant_id) ?? 0) + 1);
    if (!expectedRestaurantIds.includes(dish.restaurant_id)) {
      errors.push(`${dish.id} points at unknown restaurant ${dish.restaurant_id}.`);
    }
    if (!["veg", "egg", "nonveg"].includes(dish.veg_type)) errors.push(`${dish.id} has an invalid veg_type.`);
    if (typeof dish.jain_friendly !== "boolean") errors.push(`${dish.id} jain_friendly must be boolean.`);
    if (dish.jain_friendly && dish.veg_type !== "veg") {
      errors.push(`${dish.id} is jain_friendly without veg_type veg.`);
    }
    if (!Number.isInteger(dish.spice_level) || dish.spice_level < 0 || dish.spice_level > 5) {
      errors.push(`${dish.id} has an invalid spice_level.`);
    }
    if (dish.spice_level === 0) spiceZero += 1;
    if (!Array.isArray(dish.allergens)) errors.push(`${dish.id} allergens must be a list.`);
    else {
      for (const allergen of dish.allergens) {
        if (!ALLERGENS.includes(allergen)) errors.push(`${dish.id} has unknown allergen ${allergen}.`);
      }
    }
    if (!Number.isInteger(dish.price) || dish.price <= 0) errors.push(`${dish.id} has an invalid price.`);
    if (!Number.isInteger(dish.prep_minutes) || dish.prep_minutes <= 0) {
      errors.push(`${dish.id} has an invalid prep_minutes.`);
    }
    if (!Number.isFinite(dish.rating)) errors.push(`${dish.id} has an invalid rating.`);
    if (typeof dish.name !== "string" || dish.name.trim() === "") errors.push(`${dish.id} is missing a name.`);
  }
  for (const restaurantId of expectedRestaurantIds) {
    if (dishesByRestaurant.get(restaurantId) !== 25) {
      errors.push(`${restaurantId} has ${dishesByRestaurant.get(restaurantId) ?? 0} dishes; expected 25.`);
    }
  }

  const anchor = dishes.find((dish) => dish.id === "D0001");
  if (
    !anchor ||
    anchor.restaurant_id !== "R001" ||
    anchor.name !== "Mysore Masala Dosa" ||
    anchor.veg_type !== "veg" ||
    anchor.price !== 343
  ) {
    errors.push("D0001 is not Mysore Masala Dosa from R001 at ₹343.");
  }

  for (const intent of intents) {
    if (!Number.isInteger(intent.id)) errors.push("An intent is missing an integer id.");
    if (typeof intent.text !== "string" || intent.text.trim() === "") {
      errors.push(`Intent ${intent.id} is missing text.`);
    }
    const profile = intent.profile ?? {};
    if (!DIETS.includes(profile.diet)) errors.push(`Intent ${intent.id} has an invalid diet.`);
    if (!CITIES.includes(profile.city)) errors.push(`Intent ${intent.id} has an invalid city.`);
    if (!Array.isArray(profile.allergens) || profile.allergens.some((item) => !ALLERGENS.includes(item))) {
      errors.push(`Intent ${intent.id} has an invalid allergen list.`);
    }
    if (profile.budget !== undefined && (!Number.isInteger(profile.budget) || profile.budget < 0)) {
      errors.push(`Intent ${intent.id} has an invalid budget.`);
    }
    if (intent.expect === null || typeof intent.expect !== "object" || Array.isArray(intent.expect)) {
      errors.push(`Intent ${intent.id} is missing expect.`);
    }
  }
  const intentIds = intents.map((intent) => intent.id);
  if (!sameList(intentIds, Array.from({ length: 40 }, (_, index) => index + 1))) {
    errors.push("Intent ids must be exactly 1 through 40 in order.");
  }

  compareRestaurants(restaurants, parseCsv(archive.restaurantsCsv), errors);
  compareDishes(dishes, parseCsv(archive.dishesCsv), errors);

  return {
    ok: errors.length === 0,
    errors,
    summary: {
      restaurants: restaurants.length,
      dishes: dishes.length,
      intents: intents.length,
      closed,
      instructionPayloads,
      spiceZero,
    },
  };
}

function compareRestaurants(restaurants, rows, errors) {
  if (rows.length !== restaurants.length) {
    errors.push(`restaurants.csv has ${rows.length} rows; restaurants.json has ${restaurants.length}.`);
    return;
  }
  restaurants.forEach((restaurant, index) => {
    const row = rows[index];
    const id = restaurant.id;
    if (row.id !== id || row.name !== restaurant.name || row.city !== restaurant.city) {
      errors.push(`${id} does not match restaurants.csv.`);
    }
    if (row.cuisine !== restaurant.cuisine || row.description !== restaurant.description) {
      errors.push(`${id} description or cuisine differs between CSV and JSON.`);
    }
    if (!numbersClose(Number(row.lat), restaurant.lat) || !numbersClose(Number(row.lng), restaurant.lng)) {
      errors.push(`${id} coordinates differ between CSV and JSON.`);
    }
    if (!numbersClose(Number(row.rating), restaurant.rating) || row.open_hours !== restaurant.open_hours) {
      errors.push(`${id} rating or hours differ between CSV and JSON.`);
    }
    if (csvBoolean(row.is_open) !== restaurant.is_open || Number(row.price_band) !== restaurant.price_band) {
      errors.push(`${id} open flag or price band differs between CSV and JSON.`);
    }
  });
}

function compareDishes(dishes, rows, errors) {
  if (rows.length !== dishes.length) {
    errors.push(`dishes.csv has ${rows.length} rows; dishes.json has ${dishes.length}.`);
    return;
  }
  dishes.forEach((dish, index) => {
    const row = rows[index];
    const allergens = row.allergens === "" ? [] : row.allergens.split(";");
    if (
      row.id !== dish.id ||
      row.restaurant_id !== dish.restaurant_id ||
      row.name !== dish.name ||
      row.veg_type !== dish.veg_type ||
      csvBoolean(row.jain_friendly) !== dish.jain_friendly ||
      Number(row.spice_level) !== dish.spice_level ||
      Number(row.price) !== dish.price ||
      Number(row.prep_minutes) !== dish.prep_minutes ||
      !numbersClose(Number(row.rating), dish.rating) ||
      !sameList(allergens, dish.allergens)
    ) {
      errors.push(`${dish.id} differs between dishes.csv and dishes.json.`);
    }
  });
}
