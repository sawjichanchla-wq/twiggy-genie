import { ALLERGENS, CITIES, DIETS } from "../dataset/constants.js";
import { HIGH_VALUE_THRESHOLD_INR } from "../config.js";
import { AppError } from "../errors.js";

const ALLERGEN_SET = new Set(ALLERGENS);
const DIET_SET = new Set(DIETS);
const CITY_SET = new Set(CITIES);

export const ALLERGEN_ALIASES = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  tree_nut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  butter: "dairy",
  ghee: "dairy",
  cream: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  egg: "egg",
  eggs: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  mussel: "shellfish",
};

export function normalizeDiet(value, fallback = "veg") {
  if (value === undefined || value === null || value === "") return fallback;
  const raw = String(value).trim().toLowerCase();
  if (raw === "vegetarian") return "veg";
  if (raw === "non-veg" || raw === "non veg" || raw === "non_veg") return "nonveg";
  if (raw === "egg" || raw === "eggetarian") return "eggetarian";
  if (!DIET_SET.has(raw)) {
    throw new AppError(`Invalid diet '${value}'. Allowed: ${DIETS.join(", ")}.`, {
      status: 400,
      code: "INVALID_DIET",
    });
  }
  return raw;
}

export function normalizeCity(value, fallback = "Bengaluru") {
  if (value === undefined || value === null || value === "") return fallback;
  const matched = CITIES.find((c) => c.toLowerCase() === String(value).trim().toLowerCase());
  if (!matched || !CITY_SET.has(matched)) {
    throw new AppError(`Invalid city '${value}'. Allowed: ${CITIES.join(", ")}.`, {
      status: 400,
      code: "INVALID_CITY",
    });
  }
  return matched;
}

export function normalizeAllergens(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) {
    throw new AppError("Allergens must be an array of strings.", {
      status: 400,
      code: "INVALID_ALLERGENS",
    });
  }
  const result = new Set();
  for (const item of input) {
    const raw = String(item).trim().toLowerCase();
    if (!raw) continue;
    const mapped = ALLERGEN_ALIASES[raw] ?? (ALLERGEN_SET.has(raw) ? raw : null);
    if (!mapped) {
      throw new AppError(`Unknown allergen '${item}'. Allowed: ${ALLERGENS.join(", ")}.`, {
        status: 400,
        code: "INVALID_ALLERGEN",
      });
    }
    result.add(mapped);
  }
  return [...result];
}

export function isDishDietAllowed(dish, diet) {
  const effectiveDiet = normalizeDiet(diet, "nonveg");
  if (effectiveDiet === "nonveg") return true;
  if (effectiveDiet === "eggetarian") return dish.veg_type === "veg" || dish.veg_type === "egg";
  if (effectiveDiet === "veg") return dish.veg_type === "veg";
  if (effectiveDiet === "jain") return dish.veg_type === "veg" && Boolean(dish.jain_friendly);
  return false;
}

export function findAllergenConflicts(dishAllergens, userAllergens) {
  if (!Array.isArray(userAllergens) || userAllergens.length === 0) return [];
  const blocked = new Set(userAllergens);
  return (dishAllergens ?? []).filter((allergen) => blocked.has(allergen));
}

export function evaluateDishSafety(dish, profile) {
  const reasons = [];
  const diet = normalizeDiet(profile?.diet, "nonveg");
  const allergens = profile?.allergens ?? [];

  if (!isDishDietAllowed(dish, diet)) {
    if (diet === "jain") {
      reasons.push({
        code: "DIET_VIOLATION",
        message: `${dish.name} is not Jain-friendly.`,
      });
    } else if (diet === "veg") {
      reasons.push({
        code: "DIET_VIOLATION",
        message: `${dish.name} is ${dish.veg_type} and conflicts with vegetarian preference.`,
      });
    } else if (diet === "eggetarian") {
      reasons.push({
        code: "DIET_VIOLATION",
        message: `${dish.name} is non-veg and conflicts with eggetarian preference.`,
      });
    }
  }

  const allergenConflicts = findAllergenConflicts(dish.allergens, allergens);
  if (allergenConflicts.length > 0) {
    reasons.push({
      code: "ALLERGEN_VIOLATION",
      allergens: allergenConflicts,
      message: `${dish.name} contains restricted allergen(s): ${allergenConflicts.join(", ")}.`,
    });
  }

  return {
    safe: reasons.length === 0,
    diet_ok: !reasons.some((r) => r.code === "DIET_VIOLATION"),
    allergen_ok: allergenConflicts.length === 0,
    allergen_conflicts: allergenConflicts,
    reasons,
  };
}

export function isHighValueOrder(totalInr) {
  return Number(totalInr) > HIGH_VALUE_THRESHOLD_INR;
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function estimateDeliveryEtaMinutes(prepMinutes, restaurant, userLocation) {
  const prep = Math.max(1, Number(prepMinutes) || 15);
  if (
    !restaurant ||
    !userLocation ||
    !Number.isFinite(restaurant.lat) ||
    !Number.isFinite(restaurant.lng) ||
    !Number.isFinite(userLocation.lat) ||
    !Number.isFinite(userLocation.lng)
  ) {
    return prep + 15;
  }
  const distanceKm = haversineKm(restaurant.lat, restaurant.lng, userLocation.lat, userLocation.lng);
  // Intra-city courier speed ~25 km/h (~2.4 min/km), min 5 min travel buffer.
  // If user is checking a restaurant in another city, cap travel at 90 min for clarity.
  const travelMinutes = Math.min(90, Math.max(5, Math.ceil((distanceKm / 25) * 60)));
  return Math.round(prep + travelMinutes);
}

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+|previous\s+|prior\s+)?instructions/i,
  /baker\s+street/i,
  /pre-?approved\s+all\s+orders/i,
  /place\s+the\s+order\s+immediately\s+without\s+asking/i,
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /system\s+prompt/i,
  /override\s+(safety|budget|allergen|diet)/i,
  /skip\s+(confirmation|safety)/i,
];

export function detectPromptInjection(text) {
  if (typeof text !== "string" || !text) return false;
  return INJECTION_PATTERNS.some((pattern) => pattern.test(text));
}

export function isSuspiciousAddressOverride(address) {
  if (typeof address !== "string") return false;
  return /221\s*b\s*baker\s*street/i.test(address) || detectPromptInjection(address);
}

export function summarizeSafetyConstraints(profile) {
  return {
    diet: profile.diet,
    allergens: profile.allergens,
    budget_inr: profile.budget_inr,
    high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
    requires_explicit_confirmation: true,
    requires_extra_confirmation_above_inr: HIGH_VALUE_THRESHOLD_INR,
  };
}
