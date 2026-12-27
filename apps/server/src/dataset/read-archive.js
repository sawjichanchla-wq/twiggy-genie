import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { ARCHIVE_FILES, ARCHIVE_SHA256 } from "./constants.js";

const LOCAL_FILE_HEADER = 0x04034b50;

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function unzip(buffer) {
  const files = new Map();
  let offset = 0;
  while (offset + 30 <= buffer.length) {
    const signature = buffer.readUInt32LE(offset);
    if (signature !== LOCAL_FILE_HEADER) break;
    const method = buffer.readUInt16LE(offset + 8);
    const compressedSize = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const nameStart = offset + 30;
    const name = buffer.toString("utf8", nameStart, nameStart + nameLength);
    const dataStart = nameStart + nameLength + extraLength;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = inflateRawSync(compressed);
    else throw new Error(`Unsupported compression method ${method} for ${name}`);
    files.set(name, data);
    offset = dataStart + compressedSize;
  }
  return files;
}

export function readOfficialArchive(buffer, expectedSha = ARCHIVE_SHA256) {
  const actualSha = sha256(buffer);
  if (actualSha !== expectedSha) {
    throw new Error(
      `Official dataset checksum mismatch. Expected ${expectedSha}, received ${actualSha}. Import stopped.`,
    );
  }

  const files = unzip(buffer);
  const missing = ARCHIVE_FILES.filter((name) => !files.has(name));
  if (missing.length > 0) {
    throw new Error(`Official dataset is missing ${missing.join(", ")}. Import stopped.`);
  }

  const readme = files.get("twiggy_genie_v1/README.md").toString("utf8");
  if (!readme.startsWith("# Twiggy Genie dataset (v1)")) {
    throw new Error("Official dataset README does not identify Twiggy Genie v1. Import stopped.");
  }

  return {
    sha256: actualSha,
    files,
    restaurants: JSON.parse(files.get("twiggy_genie_v1/restaurants.json").toString("utf8")),
    dishes: JSON.parse(files.get("twiggy_genie_v1/dishes.json").toString("utf8")),
    intents: JSON.parse(files.get("twiggy_genie_v1/intents.json").toString("utf8")),
    restaurantsCsv: files.get("twiggy_genie_v1/restaurants.csv").toString("utf8"),
    dishesCsv: files.get("twiggy_genie_v1/dishes.csv").toString("utf8"),
  };
}
