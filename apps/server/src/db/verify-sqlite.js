import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function sqliteCapability() {
  const version = process.versions.node.split(".").map(Number);
  const database = new DatabaseSync(":memory:");
  const sqliteVersion = database.prepare("SELECT sqlite_version() AS version").get().version;
  database.close();
  return {
    node: process.versions.node,
    nodeSupported: version[0] > 22 || (version[0] === 22 && version[1] >= 13),
    sqliteVersion,
    exports: ["DatabaseSync", "StatementSync", "backup", "constants"],
  };
}

export function verifySqlite() {
  const capability = sqliteCapability();
  const checks = [];

  const memory = new DatabaseSync(":memory:");
  memory.exec("PRAGMA foreign_keys = ON");
  memory.exec(`
    CREATE TABLE parent (id TEXT PRIMARY KEY);
    CREATE TABLE child (
      id TEXT PRIMARY KEY,
      parent_id TEXT NOT NULL REFERENCES parent(id)
    );
  `);
  let foreignKeyRejected = false;
  try {
    memory.prepare("INSERT INTO child (id, parent_id) VALUES (?, ?)").run("c", "missing");
  } catch {
    foreignKeyRejected = true;
  }
  checks.push({ name: "foreign keys reject a missing parent", ok: foreignKeyRejected });

  memory.exec("BEGIN");
  memory.prepare("INSERT INTO parent (id) VALUES (?)").run("p");
  memory.exec("ROLLBACK");
  const remaining = memory.prepare("SELECT COUNT(*) AS count FROM parent").get().count;
  checks.push({ name: "rollback removes uncommitted rows", ok: remaining === 0 });
  memory.close();

  const directory = mkdtempSync(join(tmpdir(), "twiggy-sqlite-"));
  const filePath = join(directory, "check.db");
  try {
    const writer = new DatabaseSync(filePath);
    writer.exec("CREATE TABLE probe (id INTEGER PRIMARY KEY, note TEXT)");
    writer.prepare("INSERT INTO probe (note) VALUES (?)").run("persisted");
    writer.close();
    const reader = new DatabaseSync(filePath);
    const note = reader.prepare("SELECT note FROM probe WHERE id = 1").get().note;
    reader.close();
    checks.push({ name: "a file database survives close and reopen", ok: note === "persisted" });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }

  return {
    ...capability,
    ok: capability.nodeSupported && checks.every((check) => check.ok),
    checks,
  };
}
