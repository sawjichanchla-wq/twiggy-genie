import { createHash, randomBytes, randomUUID } from "node:crypto";
import { EVAL_TOKEN_TTL_MS, TOKEN_TTL_MS } from "../config.js";
import { AppError } from "../errors.js";

export function hashToken(rawToken) {
  return createHash("sha256").update(String(rawToken)).digest("hex");
}

export function issueToken(database, userId, { scope = "user", label = "", ttlMs = undefined } = {}) {
  const prefix = scope === "eval" ? "tge_" : "tgu_";
  const rawToken = `${prefix}${randomBytes(24).toString("base64url")}`;
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const effectiveTtl = ttlMs ?? (scope === "eval" ? EVAL_TOKEN_TTL_MS : TOKEN_TTL_MS);
  const expiresAt = new Date(now.getTime() + effectiveTtl).toISOString();

  database
    .prepare(
      `INSERT INTO auth_tokens (token_hash, user_id, scope, label, created_at, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(tokenHash, userId, scope, label, now.toISOString(), expiresAt);

  return { token: rawToken, expires_at: expiresAt, scope };
}

export function revokeToken(database, rawToken) {
  if (!rawToken) return false;
  const result = database
    .prepare("DELETE FROM auth_tokens WHERE token_hash = ?")
    .run(hashToken(rawToken));
  return result.changes > 0;
}

export function authenticateBearer(database, authorizationHeader) {
  if (!authorizationHeader || typeof authorizationHeader !== "string") {
    throw new AppError("Missing Authorization header. Use Bearer <token>.", {
      status: 401,
      code: "UNAUTHORIZED",
    });
  }
  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match) {
    throw new AppError("Invalid Authorization header format. Expected Bearer <token>.", {
      status: 401,
      code: "UNAUTHORIZED",
    });
  }
  const rawToken = match[1].trim();
  if (!rawToken) {
    throw new AppError("Empty bearer token.", { status: 401, code: "UNAUTHORIZED" });
  }
  const row = database
    .prepare(
      `SELECT t.user_id, t.scope, t.expires_at, t.token_hash
       FROM auth_tokens t
       WHERE t.token_hash = ?`,
    )
    .get(hashToken(rawToken));

  if (!row) {
    throw new AppError("Invalid or revoked bearer token.", { status: 401, code: "UNAUTHORIZED" });
  }
  if (Date.parse(row.expires_at) <= Date.now()) {
    database.prepare("DELETE FROM auth_tokens WHERE token_hash = ?").run(row.token_hash);
    throw new AppError("Bearer token has expired.", { status: 401, code: "TOKEN_EXPIRED" });
  }
  return { userId: row.user_id, scope: row.scope, expiresAt: row.expires_at, rawToken };
}

export function newId(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
}
