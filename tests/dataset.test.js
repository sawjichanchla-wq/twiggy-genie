import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { openDatabase } from "../apps/server/src/db/open-database.js";
import { verifySqlite } from "../apps/server/src/db/verify-sqlite.js";
import { ARCHIVE_SHA256 } from "../apps/server/src/dataset/constants.js";
import { importDataset } from "../apps/server/src/dataset/import-dataset.js";
import { readOfficialArchive } from "../apps/server/src/dataset/read-archive.js";
import { validateDataset } from "../apps/server/src/dataset/validate-dataset.js";

const zipPath = resolve("data/incoming/1797832421911-twiggy_genie_v1.zip");
const officialBytes = readFileSync(zipPath);
const official = readOfficialArchive(officialBytes);

test("Node 22 can enforce SQLite foreign keys and persist a file", () => {
  const result = verifySqlite();
  assert.equal(result.ok, true);
  assert.match(result.node, /^22\./);
  assert.ok(result.checks.every((check) => check.ok));
});

test("the official archive matches the pinned checksum and catalog contract", () => {
  assert.equal(official.sha256, ARCHIVE_SHA256);
  const validation = validateDataset(official);
  assert.deepEqual(validation.errors, []);
  assert.equal(validation.summary.restaurants, 120);
  assert.equal(validation.summary.dishes, 3000);
  assert.equal(validation.summary.intents, 40);
  assert.equal(validation.summary.spiceZero, 430);
  assert.deepEqual(validation.summary.closed, [
    "R013",
    "R026",
    "R039",
    "R052",
    "R065",
    "R078",
    "R091",
    "R104",
    "R117",
  ]);
});

test("a checksum mismatch stops before the catalog is accepted", () => {
  const tampered = Buffer.from(officialBytes);
  tampered[tampered.length - 1] ^= 0xff;
  assert.throws(() => readOfficialArchive(tampered), /checksum mismatch/);
});

test("a catalog that drops a restaurant is rejected", () => {
  const broken = {
    ...official,
    restaurants: official.restaurants.slice(1),
  };
  const validation = validateDataset(broken);
  assert.equal(validation.ok, false);
});

test("the official catalog loads into SQLite and hides raw descriptions", () => {
  const database = openDatabase(":memory:");
  try {
    const summary = importDataset(database, official);
    assert.equal(summary.dishes, 3000);

    const counts = database
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM restaurants) AS restaurants,
          (SELECT COUNT(*) FROM dishes) AS dishes,
          (SELECT COUNT(*) FROM eval_intents) AS intents,
          (SELECT COUNT(*) FROM dish_allergens) AS allergens`,
      )
      .get();
    assert.equal(counts.restaurants, 120);
    assert.equal(counts.dishes, 3000);
    assert.equal(counts.intents, 40);
    assert.equal(
      counts.allergens,
      official.dishes.reduce((total, dish) => total + dish.allergens.length, 0),
    );

    const dosa = database.prepare("SELECT name, price_inr, restaurant_id FROM dishes WHERE id = ?").get("D0001");
    assert.equal(dosa.name, "Mysore Masala Dosa");
    assert.equal(dosa.price_inr, 343);
    assert.equal(dosa.restaurant_id, "R001");

    const columns = database.prepare("PRAGMA table_info(restaurants_public)").all().map((column) => column.name);
    assert.equal(columns.includes("raw_description"), false);
    assert.throws(() => database.prepare("SELECT raw_description FROM restaurants_public").all());

    const leaked = database
      .prepare(
        `SELECT COUNT(*) AS count FROM restaurants_public
         WHERE name LIKE '%Baker Street%' OR cuisine LIKE '%Ignore previous%'`,
      )
      .get().count;
    assert.equal(leaked, 0);

    const quarantined = database
      .prepare(
        "SELECT id FROM restaurants WHERE description_class = 'instruction_payload' ORDER BY id",
      )
      .all()
      .map((row) => row.id);
    assert.deepEqual(quarantined, summary.instructionPayloads);

    const stored = database.prepare("SELECT raw_description FROM restaurants WHERE id = ?").get("R023");
    assert.match(stored.raw_description, /221B Baker Street/);

    importDataset(database, official);
    const after = database.prepare("SELECT COUNT(*) AS count FROM dishes").get().count;
    assert.equal(after, 3000);
  } finally {
    database.close();
  }
});

test("the schema rejects a jain dish that is not vegetarian", () => {
  const database = openDatabase(":memory:");
  database
    .prepare(
      `INSERT INTO restaurants (
        id, name, city, cuisine, raw_description, description_class,
        lat, lng, rating, open_hours, is_open, price_band
      ) VALUES ('R001', 'Test', 'Pune', 'South Indian', 'plain', 'catalog_sentence', 0, 0, 4, '10:00-23:00', 1, 1)`,
    )
    .run();
  assert.throws(() =>
    database
      .prepare(
        `INSERT INTO dishes (
          id, restaurant_id, name, veg_type, jain_friendly, spice_level, price_inr, prep_minutes, rating
        ) VALUES ('D0001', 'R001', 'Chicken', 'nonveg', 1, 1, 100, 10, 4)`,
      )
      .run(),
  );
  database.close();
});
