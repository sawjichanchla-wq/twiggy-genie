import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "../../..");

export const HIGH_VALUE_THRESHOLD_INR = 2000;
export const DELIVERY_FEE_INR = 29;
export const TAX_RATE = 0.05;
export const PREVIEW_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const EVAL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const ORDER_STAGE_SECONDS = Number(process.env.ORDER_STAGE_SECONDS ?? 20);
export const ORDER_STAGES = [
  "placed",
  "confirmed",
  "preparing",
  "out_for_delivery",
  "delivered",
];
export const CANCELLABLE_STAGES = new Set(["placed", "confirmed", "preparing"]);

export const DEFAULT_CITY_ADDRESSES = {
  Bengaluru: { address_line: "100 Feet Road, Indiranagar, Bengaluru", lat: 12.9716, lng: 77.6412 },
  Mumbai: { address_line: "Linking Road, Bandra West, Mumbai", lat: 19.0596, lng: 72.8295 },
  Delhi: { address_line: "Connaught Place, New Delhi", lat: 28.6315, lng: 77.2167 },
  Hyderabad: { address_line: "Jubilee Hills Road No 36, Hyderabad", lat: 17.4326, lng: 78.4071 },
  Chennai: { address_line: "Khader Nawaz Khan Road, Nungambakkam, Chennai", lat: 13.0604, lng: 80.2496 },
  Pune: { address_line: "FC Road, Shivajinagar, Pune", lat: 18.5204, lng: 73.8567 },
};

export function loadConfig(overrides = {}) {
  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3001),
    host: overrides.host ?? process.env.HOST ?? "127.0.0.1",
    dbPath: overrides.dbPath ?? process.env.DB_PATH ?? resolve(root, "data/twiggy.db"),
    webDistPath: overrides.webDistPath ?? resolve(root, "apps/web/dist"),
    evalApiKey: overrides.evalApiKey ?? process.env.EVAL_API_KEY ?? "",
    genieEngine: overrides.genieEngine ?? process.env.GENIE_ENGINE ?? "auto",
    geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY ?? "",
    geminiModel: overrides.geminiModel ?? process.env.GEMINI_MODEL ?? "gemini-2.0-flash",
    openaiApiKey: overrides.openaiApiKey ?? process.env.OPENAI_API_KEY ?? "",
    openaiModel: overrides.openaiModel ?? process.env.OPENAI_MODEL ?? "gpt-4o-mini",
    orderStageSeconds: Number(overrides.orderStageSeconds ?? ORDER_STAGE_SECONDS),
  };
}
