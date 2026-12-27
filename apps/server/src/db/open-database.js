import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const dbDir = dirname(fileURLToPath(import.meta.url));
const schemaV1Path = join(dbDir, "schema.sql");
const schemaV2Path = join(dbDir, "schema-v2.sql");

export function openDatabase(path) {
  const database = new DatabaseSync(path);
  database.exec("PRAGMA foreign_keys = ON");
  database.exec("PRAGMA journal_mode = DELETE");

  database.exec(readFileSync(schemaV1Path, "utf8"));
  const existingV1 = database.prepare("SELECT version FROM schema_migrations WHERE version = 1").get();
  if (!existingV1) {
    database
      .prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)")
      .run(new Date().toISOString());
  }

  database.exec(readFileSync(schemaV2Path, "utf8"));
  const existingV2 = database.prepare("SELECT version FROM schema_migrations WHERE version = 2").get();
  if (!existingV2) {
    database
      .prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)")
      .run(new Date().toISOString());
  }

  return database;
}
