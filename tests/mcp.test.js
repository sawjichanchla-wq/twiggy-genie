import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { openDatabase } from "../apps/server/src/db/open-database.js";
import { importDataset } from "../apps/server/src/dataset/import-dataset.js";
import { readOfficialArchive } from "../apps/server/src/dataset/read-archive.js";
import { createTwiggyServer } from "../apps/server/src/http/server.js";

const REQUIRED_EXACT_TOOLS = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
];

const official = readOfficialArchive(
  readFileSync(resolve("data/incoming/1797832421911-twiggy_genie_v1.zip")),
);

async function mcpPost(url, body, headers = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify(body),
  });
  return { res, text: await res.text() };
}

test("Remote MCP Server: Streamable HTTP auth, exact 8 tools, and full end-to-end tool workflow", async () => {
  const database = openDatabase(":memory:");
  importDataset(database, official);
  const { server } = createTwiggyServer({ database, orderStageSeconds: 60 });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const mcpUrl = `${baseUrl}/mcp`;

  try {
    // 1. Unauthenticated request rejected with 401
    const unauth = await mcpPost(mcpUrl, { jsonrpc: "2.0", id: 1, method: "tools/list" });
    assert.equal(unauth.res.status, 401);
    assert.match(unauth.res.headers.get("www-authenticate") ?? "", /Bearer/i);

    // 2. Get authenticated token via POST /api/eval/token
    const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }),
    });
    const { token } = await tokenRes.json();
    const authHeader = { Authorization: `Bearer ${token}` };

    // 3. MCP initialize handshake
    const init = await mcpPost(
      mcpUrl,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test-client", version: "1.0.0" },
        },
      },
      authHeader,
    );
    assert.equal(init.res.status, 200);
    const sessionId = init.res.headers.get("mcp-session-id");
    assert.ok(sessionId);
    const initJson = JSON.parse(init.text);
    assert.equal(initJson.result.serverInfo.name, "twiggy-genie-mcp");

    const sessionHeaders = { ...authHeader, "Mcp-Session-Id": sessionId };

    // 4. notifications/initialized returns 202
    const notif = await mcpPost(
      mcpUrl,
      { jsonrpc: "2.0", method: "notifications/initialized" },
      sessionHeaders,
    );
    assert.equal(notif.res.status, 202);

    // 5. tools/list returns EXACTLY the 8 required tools
    const list = await mcpPost(
      mcpUrl,
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
      sessionHeaders,
    );
    assert.equal(list.res.status, 200);
    const listJson = JSON.parse(list.text);
    const toolNames = listJson.result.tools.map((t) => t.name);
    assert.deepEqual(toolNames, REQUIRED_EXACT_TOOLS);

    // 6. SSE-only Accept header returns text/event-stream frame
    const ssePing = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        ...sessionHeaders,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 3, method: "ping" }),
    });
    assert.match(ssePing.headers.get("content-type") ?? "", /text\/event-stream/);
    assert.match(await ssePing.text(), /event: message\ndata:/);

    // 7. Call all 8 tools end-to-end
    const callTool = async (id, name, args) => {
      const r = await mcpPost(
        mcpUrl,
        { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } },
        sessionHeaders,
      );
      assert.equal(r.res.status, 200);
      return JSON.parse(r.text).result;
    };

    const search = await callTool(10, "search_restaurants", { city: "Bengaluru", open_only: true, limit: 5 });
    assert.equal(search.isError, false);
    assert.ok(search.structuredContent.restaurants.length > 0);

    const menu = await callTool(11, "get_menu", { restaurant_id: "R001" });
    assert.equal(menu.isError, false);
    assert.ok(menu.structuredContent.dishes.some((d) => d.id === "D0001"));

    const add = await callTool(12, "add_to_cart", { dish_id: "D0001", quantity: 1 });
    assert.equal(add.isError, false);
    assert.equal(add.structuredContent.subtotal_inr, 343);

    const cart = await callTool(13, "view_cart", {});
    assert.equal(cart.isError, false);
    assert.equal(cart.structuredContent.item_count, 1);

    const preview = await callTool(14, "preview_order", {});
    assert.equal(preview.isError, false);
    const confirmationToken = preview.structuredContent.confirmation_token;

    const place = await callTool(15, "place_order", {
      confirmation_token: confirmationToken,
      user_confirmed: true,
    });
    assert.equal(place.isError, false);
    const orderId = place.structuredContent.id;
    assert.ok(orderId.startsWith("ORD_"));

    const track = await callTool(16, "track_order", { order_id: orderId });
    assert.equal(track.isError, false);
    assert.equal(track.structuredContent.status, "placed");

    const cancel = await callTool(17, "cancel_order", { order_id: orderId, reason: "MCP test cancel" });
    assert.equal(cancel.isError, false);
    assert.equal(cancel.structuredContent.status, "cancelled");

    // 8. Cross-user session isolation rejected with 403
    const otherToken = (await (await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })).json()).token;
    const cross = await mcpPost(
      mcpUrl,
      { jsonrpc: "2.0", id: 99, method: "tools/list" },
      { Authorization: `Bearer ${otherToken}`, "Mcp-Session-Id": sessionId },
    );
    assert.equal(cross.res.status, 403);

    // 9. DELETE /mcp terminates session
    const del = await fetch(mcpUrl, { method: "DELETE", headers: sessionHeaders });
    assert.equal(del.status, 204);
  } finally {
    await new Promise((res) => server.close(res));
  }
});
