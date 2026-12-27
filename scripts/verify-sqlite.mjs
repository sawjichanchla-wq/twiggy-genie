import { verifySqlite } from "../apps/server/src/db/verify-sqlite.js";

const result = verifySqlite();
console.log(`Node ${result.node}`);
console.log(`SQLite ${result.sqliteVersion}`);
console.log(`node:sqlite exports: ${result.exports.join(", ")}`);
for (const check of result.checks) {
  console.log(`${check.ok ? "pass" : "fail"}  ${check.name}`);
}
if (!result.ok) {
  console.error("SQLite is not usable on this Node runtime. Schema import was not started.");
  process.exit(1);
}
console.log("SQLite checks passed on this Node runtime.");
