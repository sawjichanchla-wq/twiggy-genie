import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { openDatabase } from "../apps/server/src/db/open-database.js";
import { importDataset } from "../apps/server/src/dataset/import-dataset.js";
import { readOfficialArchive } from "../apps/server/src/dataset/read-archive.js";
import { createTwiggyServer } from "../apps/server/src/http/server.js";

const official = readOfficialArchive(
  readFileSync(resolve("data/incoming/1797832421911-twiggy_genie_v1.zip")),
);

async function startTestServer(overrides = {}) {
  const database = openDatabase(":memory:");
  importDataset(database, official);
  const { server } = createTwiggyServer({ database, orderStageSeconds: 1, ...overrides });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = () => new Promise((res) => server.close(res));
  return { baseUrl, database, close };
}

test("Twiggy Commerce API: accounts, catalog search, single-kitchen cart, orders, simulated status & cancel", async () => {
  const { baseUrl, close } = await startTestServer({ orderStageSeconds: 60 });
  try {
    // Health & stats
    const stats = await (await fetch(`${baseUrl}/api/catalog/stats`)).json();
    assert.equal(stats.restaurants, 120);
    assert.equal(stats.dishes, 3000);
    assert.equal(stats.open_restaurants, 111);
    assert.equal(stats.closed_restaurants, 9);

    // Signup
    const signupRes = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "alice@test.local",
        password: "secret-password",
        name: "Alice",
        city: "Bengaluru",
        diet: "veg",
        allergens: [],
        budget_inr: 1500,
      }),
    });
    assert.equal(signupRes.status, 201);
    const { token, user } = await signupRes.json();
    assert.equal(user.city, "Bengaluru");
    const authHeaders = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    // Login
    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@test.local", password: "secret-password" }),
    });
    assert.equal(loginRes.status, 200);

    // Profile update
    const patchRes = await fetch(`${baseUrl}/api/profile`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ address_line: "12 MG Road, Bengaluru" }),
    });
    assert.equal((await patchRes.json()).user.address_line, "12 MG Road, Bengaluru");

    // Search restaurants & menu (R001 & D0001 anchor)
    const searchRes = await fetch(`${baseUrl}/api/restaurants?city=Bengaluru&open_only=true&limit=20`, {
      headers: authHeaders,
    });
    const searchData = await searchRes.json();
    assert.ok(searchData.restaurants.length > 0);
    assert.ok(searchData.restaurants.every((r) => r.is_open === true));

    const menuRes = await fetch(`${baseUrl}/api/restaurants/R001/menu`, { headers: authHeaders });
    const menuData = await menuRes.json();
    assert.equal(menuData.restaurant.id, "R001");
    assert.ok(menuData.dishes.some((d) => d.id === "D0001" && d.name === "Mysore Masala Dosa"));
    assert.equal("raw_description" in menuData.restaurant, false);

    // Add D0001 (from R001) to cart
    const addRes = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: "D0001", quantity: 1 }),
    });
    assert.equal(addRes.status, 200);
    const cart1 = await addRes.json();
    assert.equal(cart1.restaurant.id, "R001");
    assert.equal(cart1.subtotal_inr, 343);
    assert.equal(cart1.delivery_fee_inr, 29);
    assert.equal(cart1.tax_inr, Math.round(343 * 0.05));
    assert.ok(cart1.eta_minutes > 10);

    // Single-kitchen enforcement: find a veg dish from R002
    const r002Menu = await (await fetch(`${baseUrl}/api/restaurants/R002/menu`, { headers: authHeaders })).json();
    const r002Dish = r002Menu.dishes[0];
    const conflictRes = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: r002Dish.id, quantity: 1 }),
    });
    assert.equal(conflictRes.status, 409);
    assert.equal((await conflictRes.json()).error, "SINGLE_KITCHEN_CONFLICT");

    // Closed restaurant rejection (R013)
    const r013Menu = await (await fetch(`${baseUrl}/api/restaurants/R013/menu`, { headers: authHeaders })).json();
    assert.equal(r013Menu.restaurant.is_open, false);
    const closedRes = await fetch(`${baseUrl}/api/cart/items`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ dish_id: r013Menu.dishes[0].id, quantity: 1, replace_cart: true }),
    });
    assert.equal(closedRes.status, 409);
    assert.equal((await closedRes.json()).error, "RESTAURANT_CLOSED");

    // Update quantity & verify bill recalculation
    const qtyRes = await fetch(`${baseUrl}/api/cart/items/D0001`, {
      method: "PATCH",
      headers: authHeaders,
      body: JSON.stringify({ quantity: 2 }),
    });
    const cart2 = await qtyRes.json();
    assert.equal(cart2.subtotal_inr, 686);

    // Preview order
    const previewRes = await fetch(`${baseUrl}/api/orders/preview`, {
      method: "POST",
      headers: authHeaders,
      body: "{}",
    });
    assert.equal(previewRes.status, 200);
    const preview = await previewRes.json();
    assert.ok(preview.confirmation_token.startsWith("cnf_"));
    assert.equal(preview.delivery_address, "12 MG Road, Bengaluru");
    assert.equal(preview.requires_high_value_confirm, false);

    // Place order WITHOUT user_confirmed fails
    const unconfirmedRes = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmation_token: preview.confirmation_token, user_confirmed: false }),
    });
    assert.equal(unconfirmedRes.status, 400);

    // Place order WITH explicit confirmation succeeds & clears cart
    const orderRes = await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ confirmation_token: preview.confirmation_token, user_confirmed: true }),
    });
    assert.equal(orderRes.status, 201);
    const order = await orderRes.json();
    assert.equal(order.status, "placed");
    assert.equal(order.cancellable, true);

    const cartAfter = await (await fetch(`${baseUrl}/api/cart`, { headers: authHeaders })).json();
    assert.equal(cartAfter.items.length, 0);

    // Track order
    const trackRes = await fetch(`${baseUrl}/api/orders/${order.id}`, { headers: authHeaders });
    assert.equal((await trackRes.json()).id, order.id);

    // Cancel order
    const cancelRes = await fetch(`${baseUrl}/api/orders/${order.id}/cancel`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ reason: "Changed my mind" }),
    });
    assert.equal(cancelRes.status, 200);
    const cancelled = await cancelRes.json();
    assert.equal(cancelled.status, "cancelled");
    assert.equal(cancelled.cancellable, false);
  } finally {
    await close();
  }
});

test("Simulated order status progresses over time and blocks cancellation once out_for_delivery", async () => {
  const { baseUrl, database, close } = await startTestServer({ orderStageSeconds: 10 });
  try {
    const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: [], city: "Bengaluru" }),
    });
    const { token } = await tokenRes.json();
    const h = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };

    await fetch(`${baseUrl}/api/cart/items`, { method: "POST", headers: h, body: JSON.stringify({ dish_id: "D0001" }) });
    const preview = await (await fetch(`${baseUrl}/api/orders/preview`, { method: "POST", headers: h, body: "{}" })).json();
    const order = await (await fetch(`${baseUrl}/api/orders`, {
      method: "POST",
      headers: h,
      body: JSON.stringify({ confirmation_token: preview.confirmation_token, user_confirmed: true }),
    })).json();

    // Backdate order placed_at by 35 seconds -> stage index 3 (out_for_delivery)
    database
      .prepare("UPDATE orders SET placed_at = ? WHERE id = ?")
      .run(new Date(Date.now() - 35_000).toISOString(), order.id);

    const tracked = await (await fetch(`${baseUrl}/api/orders/${order.id}`, { headers: h })).json();
    assert.equal(tracked.status, "out_for_delivery");
    assert.equal(tracked.cancellable, false);

    const cancelRes = await fetch(`${baseUrl}/api/orders/${order.id}/cancel`, {
      method: "POST",
      headers: h,
      body: "{}",
    });
    assert.equal(cancelRes.status, 409);
  } finally {
    await close();
  }
});
