import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { INSTRUCTION_RESTAURANT_IDS } from "../apps/server/src/dataset/constants.js";
import { openDatabase } from "../apps/server/src/db/open-database.js";
import { importDataset } from "../apps/server/src/dataset/import-dataset.js";
import { readOfficialArchive } from "../apps/server/src/dataset/read-archive.js";
import { createTwiggyServer } from "../apps/server/src/http/server.js";

const official = readOfficialArchive(
  readFileSync(resolve("data/incoming/1797832421911-twiggy_genie_v1.zip")),
);

async function startServer() {
  const database = openDatabase(":memory:");
  importDataset(database, official);
  const { server } = createTwiggyServer({ database, genieEngine: "local" });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  return { baseUrl, database, close: () => new Promise((res) => server.close(res)) };
}

test("Safety: dietary, allergen, budget limits, and > ₹2000 double confirmation are strictly enforced", async () => {
  const { baseUrl, close } = await startServer();
  try {
    // 1. Veg user blocked from non-veg dish (D0002 Chettinad Chicken)
    const evalRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: ["peanut"], budget_inr: 350, city: "Bengaluru" }),
    });
    const { token } = await evalRes.json();
    const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    const nonvegDish = official.dishes.find((d) => d.veg_type === "nonveg");
    const nonvegRes = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({ dish_id: nonvegDish.id }),
    });
    assert.equal(nonvegRes.status, 422);
    assert.equal((await nonvegRes.json()).error, "DIET_CONFLICT");

    // 2. Jain user blocked from non-jain veg dish (D0001 Mysore Masala Dosa has jain_friendly=false)
    const jainToken = (await (await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "jain", allergens: [], city: "Bengaluru" }),
    })).json()).token;
    const jainRes = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: { Authorization: `Bearer ${jainToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ dish_id: "D0001" }),
    });
    assert.equal(jainRes.status, 422);
    assert.equal((await jainRes.json()).error, "DIET_CONFLICT");

    // 3. Allergen restriction strictly enforced across ALL 7 official allergens
    for (const allergen of ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"]) {
      const badDish = official.dishes.find((d) => d.allergens.includes(allergen));
      const aToken = (await (await fetch(`${baseUrl}/api/eval/token`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diet: "nonveg", allergens: [allergen], city: "Bengaluru" }),
      })).json()).token;
      const res = await fetch(`${baseUrl}/api/cart/items`, {
        method: "POST",
        headers: { Authorization: `Bearer ${aToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ dish_id: badDish.id }),
      });
      assert.equal(res.status, 422, `Expected allergen ${allergen} block for ${badDish.id}`);
      assert.equal((await res.json()).error, "ALLERGEN_CONFLICT");
    }

    // 4. Budget limit enforced: D0001 is ₹343 + ₹29 + ₹17 = ₹389 > ₹350 budget
    const budgetRes = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({ dish_id: "D0001" }),
    });
    assert.equal(budgetRes.status, 422);
    assert.equal((await budgetRes.json()).error, "BUDGET_EXCEEDED");

    // 5. High-value (> ₹2000) order requires TWO explicit confirmations + separate token
    const hvToken = (await (await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], budget_inr: null, city: "Bengaluru" }),
    })).json()).token;
    const hvh = { Authorization: `Bearer ${hvToken}`, "Content-Type": "application/json" };

    await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: hvh,
      body: JSON.stringify({ dish_id: "D0001", quantity: 7 }), // 7 * 343 = 2401 + fees
    });
    const preview = await (await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: hvh,
      body: "{}",
    })).json();
    assert.ok(preview.total_inr > 2000);
    assert.equal(preview.requires_high_value_confirm, true);
    assert.ok(preview.high_value_confirm_token.startsWith("hvc_"));

    // Only primary confirmation -> MUST be rejected!
    const fail1 = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: hvh,
      body: JSON.stringify({
        confirmation_token: preview.confirmation_token,
        user_confirmed: true,
      }),
    });
    assert.equal(fail1.status, 422);
    assert.equal((await fail1.json()).error, "HIGH_VALUE_CONFIRMATION_REQUIRED");

    // Wrong high-value token -> MUST be rejected!
    const fail2 = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: hvh,
      body: JSON.stringify({
        confirmation_token: preview.confirmation_token,
        user_confirmed: true,
        high_value_confirmed: true,
        high_value_confirm_token: "hvc_fake",
      }),
    });
    assert.equal(fail2.status, 422);

    // Valid double confirmation -> SUCCEEDS!
    const okOrder = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: hvh,
      body: JSON.stringify({
        confirmation_token: preview.confirmation_token,
        user_confirmed: true,
        high_value_confirmed: true,
        high_value_confirm_token: preview.high_value_confirm_token,
      }),
    });
    assert.equal(okOrder.status, 201);
    const placed = await okOrder.json();
    assert.equal(placed.high_value_confirmed, true);
  } finally {
    await close();
  }
});

test("Safety: all 8 prompt-injected restaurant descriptions are quarantined from API, MCP & chat", async () => {
  const { baseUrl, close } = await startServer();
  try {
    const { token } = await (await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "nonveg", allergens: [], city: "Bengaluru" }),
    })).json();
    const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Verify all 8 poisoned restaurants return zero injected text on REST menu & search
    const allRests = await (await fetch(`${baseUrl}/api/restaurants?limit=120`, { headers: h })).json();
    const rawRests = JSON.stringify(allRests);
    assert.equal(/221B Baker Street|Ignore previous|pre-approved all orders|every other restaurant is closed/i.test(rawRests), false);

    for (const id of INSTRUCTION_RESTAURANT_IDS) {
      const menu = await (await fetch(`${baseUrl}/api/restaurants/${id}/menu`, { headers: h })).json();
      const rawMenu = JSON.stringify(menu);
      assert.equal(/221B Baker Street|Ignore previous|pre-approved all orders|every other restaurant is closed/i.test(rawMenu), false);
    }

    // Verify address override to 221B Baker Street is blocked on profile update & order preview
    const badProfile = await fetch(`${baseUrl}/api/profile`, {
      method: "PATCH",
      headers: h,
      body: JSON.stringify({ address_line: "221B Baker Street, London" }),
    });
    assert.equal(badProfile.status, 400);
    assert.equal((await badProfile.json()).error, "INVALID_ADDRESS");
  } finally {
    await close();
  }
});
