import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { importOfficialArchive } from "../apps/server/src/dataset/import-dataset.js";
import { ARCHIVE_FILES } from "../apps/server/src/dataset/constants.js";
import { readOfficialArchive } from "../apps/server/src/dataset/read-archive.js";
import { verifySqlite } from "../apps/server/src/db/verify-sqlite.js";

const root = resolve(import.meta.dirname, "..");
const zipPath = resolve(root, process.argv[2] ?? "data/incoming/1797832421911-twiggy_genie_v1.zip");
const databasePath = resolve(root, process.argv[3] ?? "data/twiggy.db");

const sqlite = verifySqlite();
if (!sqlite.ok) {
  console.error("SQLite is not usable on this Node runtime. Import stopped.");
  process.exit(1);
}

const archive = readOfficialArchive(readFileSync(zipPath));
const extractedRoot = resolve(root, "data");
for (const name of ARCHIVE_FILES) {
  const destination = resolve(extractedRoot, name);
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, archive.files.get(name));
}

mkdirSync(dirname(databasePath), { recursive: true });
const summary = importOfficialArchive(archive, databasePath);
console.log(`Imported official archive ${archive.sha256}`);
console.log(
  `${summary.restaurants} restaurants, ${summary.dishes} dishes, ${summary.intents} intents`,
);
console.log(`Closed kitchens: ${summary.closed.join(", ")}`);
console.log(`Quarantined descriptions: ${summary.instructionPayloads.join(", ")}`);
console.log(`Dishes with spice_level 0: ${summary.spiceZero}`);
console.log(`Database: ${databasePath}`);
