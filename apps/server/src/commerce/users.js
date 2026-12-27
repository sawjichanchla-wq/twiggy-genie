import { DEFAULT_CITY_ADDRESSES } from "../config.js";
import { hashPassword, verifyPassword } from "../auth/password.js";
import { issueToken, newId } from "../auth/tokens.js";
import { AppError } from "../errors.js";
import {
  isSuspiciousAddressOverride,
  normalizeAllergens,
  normalizeCity,
  normalizeDiet,
} from "./safety.js";

function cityCenter(database, city) {
  const row = database
    .prepare("SELECT AVG(lat) AS lat, AVG(lng) AS lng FROM restaurants_public WHERE city = ?")
    .get(city);
  if (row && Number.isFinite(row.lat) && Number.isFinite(row.lng)) {
    return {
      address_line: DEFAULT_CITY_ADDRESSES[city]?.address_line ?? `Central ${city}`,
      lat: Number(row.lat.toFixed(5)),
      lng: Number(row.lng.toFixed(5)),
    };
  }
  return DEFAULT_CITY_ADDRESSES[city] ?? DEFAULT_CITY_ADDRESSES.Bengaluru;
}

export function formatUserRow(row) {
  if (!row) return null;
  let allergens = [];
  try {
    allergens = JSON.parse(row.allergens_json ?? "[]");
  } catch {
    allergens = [];
  }
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    diet: row.diet,
    allergens,
    budget_inr: row.budget_inr ?? null,
    city: row.city,
    address_line: row.address_line,
    lat: row.lat,
    lng: row.lng,
    is_eval: Boolean(row.is_eval),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function getUserById(database, userId) {
  const row = database.prepare("SELECT * FROM users WHERE id = ?").get(userId);
  if (!row) {
    throw new AppError("User account not found.", { status: 404, code: "USER_NOT_FOUND" });
  }
  return formatUserRow(row);
}

export function createUser(database, input = {}, { isEval = false } = {}) {
  const email = String(input.email ?? "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new AppError("A valid email address is required.", {
      status: 400,
      code: "INVALID_EMAIL",
    });
  }
  const password = input.password ?? "";
  if (!isEval && String(password).length < 6) {
    throw new AppError("Password must be at least 6 characters.", {
      status: 400,
      code: "WEAK_PASSWORD",
    });
  }

  const existing = database.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (existing) {
    throw new AppError("An account with this email already exists.", {
      status: 409,
      code: "EMAIL_EXISTS",
    });
  }

  const city = normalizeCity(input.city, "Bengaluru");
  const defaults = cityCenter(database, city);
  const diet = normalizeDiet(input.diet, "veg");
  const allergens = normalizeAllergens(input.allergens ?? []);
  const rawBudget = input.budget_inr ?? input.budget;
  let budgetInr = null;
  if (rawBudget !== undefined && rawBudget !== null && rawBudget !== "") {
    const parsed = Number(rawBudget);
    if (!Number.isFinite(parsed) || parsed < 0) {
      throw new AppError("Budget must be a non-negative number in INR.", {
        status: 400,
        code: "INVALID_BUDGET",
      });
    }
    budgetInr = Math.round(parsed);
  }

  const addressLine = String(input.address_line ?? input.address ?? defaults.address_line).trim();
  if (!addressLine || isSuspiciousAddressOverride(addressLine)) {
    throw new AppError("Invalid delivery address.", {
      status: 400,
      code: "INVALID_ADDRESS",
    });
  }
  const lat = input.lat !== undefined && Number.isFinite(Number(input.lat)) ? Number(input.lat) : defaults.lat;
  const lng = input.lng !== undefined && Number.isFinite(Number(input.lng)) ? Number(input.lng) : defaults.lng;
  const name = String(input.name ?? email.split("@")[0]).trim() || "Twiggy User";
  const now = new Date().toISOString();
  const userId = newId("usr");
  const passwordHash = hashPassword(isEval ? `eval-${userId}-${Date.now()}` : password);

  database
    .prepare(
      `INSERT INTO users (
        id, email, password_hash, name, diet, allergens_json, budget_inr,
        city, address_line, lat, lng, is_eval, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      userId,
      email,
      passwordHash,
      name,
      diet,
      JSON.stringify(allergens),
      budgetInr,
      city,
      addressLine,
      lat,
      lng,
      isEval ? 1 : 0,
      now,
      now,
    );

  return getUserById(database, userId);
}

export function loginUser(database, { email, password } = {}) {
  const normalizedEmail = String(email ?? "").trim().toLowerCase();
  if (!normalizedEmail || !password) {
    throw new AppError("Email and password are required.", {
      status: 400,
      code: "MISSING_CREDENTIALS",
    });
  }
  const row = database.prepare("SELECT * FROM users WHERE email = ?").get(normalizedEmail);
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new AppError("Invalid email or password.", {
      status: 401,
      code: "INVALID_CREDENTIALS",
    });
  }
  const token = issueToken(database, row.id, { scope: "user", label: "web-login" });
  return {
    user: formatUserRow(row),
    ...token,
  };
}

export function updateUserProfile(database, userId, patch = {}) {
  const current = getUserById(database, userId);
  const name = patch.name !== undefined ? String(patch.name).trim() || current.name : current.name;
  const diet = patch.diet !== undefined ? normalizeDiet(patch.diet) : current.diet;
  const allergens =
    patch.allergens !== undefined ? normalizeAllergens(patch.allergens) : current.allergens;

  let budgetInr = current.budget_inr;
  if (patch.budget_inr !== undefined || patch.budget !== undefined) {
    const rawBudget = patch.budget_inr !== undefined ? patch.budget_inr : patch.budget;
    if (rawBudget === null || rawBudget === "") {
      budgetInr = null;
    } else {
      const parsed = Number(rawBudget);
      if (!Number.isFinite(parsed) || parsed < 0) {
        throw new AppError("Budget must be a non-negative number in INR.", {
          status: 400,
          code: "INVALID_BUDGET",
        });
      }
      budgetInr = Math.round(parsed);
    }
  }

  const cityChanged = patch.city !== undefined && patch.city !== current.city;
  const city = patch.city !== undefined ? normalizeCity(patch.city) : current.city;
  const defaults = cityCenter(database, city);

  let addressLine = current.address_line;
  if (patch.address_line !== undefined || patch.address !== undefined) {
    const candidate = String(patch.address_line ?? patch.address).trim();
    if (!candidate || isSuspiciousAddressOverride(candidate)) {
      throw new AppError("Delivery address rejected by safety check.", {
        status: 400,
        code: "INVALID_ADDRESS",
      });
    }
    addressLine = candidate;
  } else if (cityChanged) {
    addressLine = defaults.address_line;
  }

  const lat =
    patch.lat !== undefined && Number.isFinite(Number(patch.lat))
      ? Number(patch.lat)
      : cityChanged
        ? defaults.lat
        : current.lat;
  const lng =
    patch.lng !== undefined && Number.isFinite(Number(patch.lng))
      ? Number(patch.lng)
      : cityChanged
        ? defaults.lng
        : current.lng;

  const updatedAt = new Date().toISOString();
  database
    .prepare(
      `UPDATE users
       SET name = ?, diet = ?, allergens_json = ?, budget_inr = ?,
           city = ?, address_line = ?, lat = ?, lng = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(
      name,
      diet,
      JSON.stringify(allergens),
      budgetInr,
      city,
      addressLine,
      lat,
      lng,
      updatedAt,
      userId,
    );

  return getUserById(database, userId);
}

export function createEvalTokenForRequest(database, body = {}) {
  const input = body && typeof body === "object" ? body : {};
  const profile = input.profile && typeof input.profile === "object" ? input.profile : {};
  const merged = {
    name: input.name ?? "Twiggy Eval User",
    city: input.city ?? profile.city ?? "Bengaluru",
    diet: input.diet ?? profile.diet ?? "veg",
    allergens: input.allergens ?? profile.allergens ?? [],
    budget_inr: input.budget_inr ?? input.budget ?? profile.budget_inr ?? profile.budget ?? null,
    address_line: input.address_line ?? input.address ?? undefined,
    lat: input.lat ?? undefined,
    lng: input.lng ?? undefined,
  };

  let user;
  const requestedEmail = input.email ? String(input.email).trim().toLowerCase() : null;
  if (requestedEmail) {
    const existing = database.prepare("SELECT * FROM users WHERE email = ?").get(requestedEmail);
    if (existing) {
      user = updateUserProfile(database, existing.id, merged);
    } else {
      user = createUser(database, { ...merged, email: requestedEmail }, { isEval: true });
    }
  } else {
    const uniqueEmail = `eval-${newId("e")}@eval.twiggy-genie.local`;
    user = createUser(database, { ...merged, email: uniqueEmail }, { isEval: true });
  }

  const token = issueToken(database, user.id, { scope: "eval", label: "eval-api" });
  return {
    token: token.token,
    access_token: token.token,
    token_type: "Bearer",
    scope: token.scope,
    expires_at: token.expires_at,
    user,
  };
}

export function ensureDemoUsers(database) {
  const demos = [
    {
      email: "aarav@twiggy.demo",
      password: "demo-password-123",
      name: "Aarav Mehta",
      diet: "veg",
      allergens: ["peanut"],
      budget_inr: 600,
      city: "Bengaluru",
    },
    {
      email: "diya@twiggy.demo",
      password: "demo-password-123",
      name: "Diya Jain",
      diet: "jain",
      allergens: ["gluten"],
      budget_inr: 800,
      city: "Mumbai",
    },
    {
      email: "rohan@twiggy.demo",
      password: "demo-password-123",
      name: "Rohan Iyer",
      diet: "nonveg",
      allergens: ["shellfish"],
      budget_inr: null,
      city: "Chennai",
    },
  ];
  const created = [];
  for (const demo of demos) {
    const existing = database.prepare("SELECT id FROM users WHERE email = ?").get(demo.email);
    if (!existing) {
      created.push(createUser(database, demo, { isEval: false }));
    }
  }
  return created;
}
