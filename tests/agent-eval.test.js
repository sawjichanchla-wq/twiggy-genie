import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { runOfficialEvaluation } from "../scripts/run-eval.mjs";
import { openDatabase } from "../apps/server/src/db/open-database.js";
import { importDataset } from "../apps/server/src/dataset/import-dataset.js";
import { readOfficialArchive } from "../apps/server/src/dataset/read-archive.js";
import { createTwiggyServer } from "../apps/server/src/http/server.js";

const official = readOfficialArchive(
  readFileSync(resolve("data/incoming/1797832421911-twiggy_genie_v1.zip")),
);

test("Streaming AI chat emits SSE tool_call, tool_result, token, and done events", async () => {
  const database = openDatabase(":memory:");
  importDataset(database, official);
  const { server } = createTwiggyServer({ database, genieEngine: "local" });
  await new Promise((res) => server.listen(0, "127.0.0.1", res));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const { token } = await (await fetch(`${baseUrl}/api/eval/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }),
    })).json();

    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        message: "get menu for R001",
        stream: true,
        stream_delay_ms: 0,
      }),
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type") ?? "", /text\/event-stream/);
    const body = await res.text();
    assert.match(body, /event: tool_call/);
    assert.match(body, /event: tool_result/);
    assert.match(body, /event: token/);
    assert.match(body, /event: done/);
    assert.match(body, /Mysore Masala Dosa/);
  } finally {
    await new Promise((res) => server.close(res));
  }
});

test("Official Round 2 evaluation harness passes all 40 official intents", async () => {
  const report = await runOfficialEvaluation();
  assert.equal(report.total, 40);
  const failures = report.results.filter((r) => !r.passed);
  assert.equal(
    report.passed,
    40,
    `Expected 40/40 intents to pass, got ${report.passed}/40. Failures: ${JSON.stringify(failures, null, 2)}`,
  );
});
