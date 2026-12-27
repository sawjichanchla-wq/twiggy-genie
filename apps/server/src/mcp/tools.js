import { ALLERGENS, CITIES, DIETS } from "../dataset/constants.js";
import { AppError } from "../errors.js";
import { addToCart, viewCart } from "../commerce/cart.js";
import { getRestaurantMenu, searchRestaurants } from "../commerce/catalog.js";
import { cancelOrder, previewOrder, placeOrder, trackOrder } from "../commerce/orders.js";
import { getUserById } from "../commerce/users.js";

export const MCP_TOOL_NAMES = Object.freeze([
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
]);

export const MCP_TOOLS = Object.freeze([
  {
    name: "search_restaurants",
    description:
      "Search Twiggy restaurants (120 official kitchens across 6 cities) with optional city, cuisine, dish keyword, rating, spice, price, ETA, and open-now filters. Automatically respects the user's dietary and allergen safety profile. Quarantined restaurant descriptions are never exposed.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Restaurant name, ID (e.g. R001), cuisine, or dish keyword." },
        city: { type: "string", enum: CITIES, description: "Filter by city." },
        cuisine: { type: "string", description: "Filter by cuisine (e.g. South Indian, Chinese, Biryani, Desserts)." },
        open_only: { type: "boolean", description: "Only return open restaurants that can accept orders." },
        diet: { type: "string", enum: DIETS, description: "Dietary filter (defaults to user profile)." },
        exclude_allergens: {
          type: "array",
          items: { type: "string", enum: ALLERGENS },
          description: "Additional allergens to exclude (merged with user profile allergens).",
        },
        max_price: { type: "number", description: "Require at least one safe dish priced at or below this INR amount." },
        min_spice: { type: "integer", minimum: 0, maximum: 5, description: "Minimum spice level (0-5)." },
        max_eta_minutes: { type: "number", description: "Maximum estimated delivery ETA in minutes." },
        min_rating: { type: "number", minimum: 0, maximum: 5, description: "Minimum restaurant rating." },
        max_price_band: { type: "integer", minimum: 1, maximum: 4, description: "Maximum price band (1-4)." },
        limit: { type: "integer", minimum: 1, maximum: 120, default: 10 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_menu",
    description:
      "Get the menu for a specific restaurant ID (e.g. R001). By default filters out dishes that violate the authenticated user's dietary preference or allergen restrictions. Includes prices (INR), veg/jain flags, spice levels, allergens, prep time, and ETA.",
    inputSchema: {
      type: "object",
      properties: {
        restaurant_id: { type: "string", description: "Official restaurant ID (R001 to R120)." },
        query: { type: "string", description: "Optional dish name search substring." },
        diet: { type: "string", enum: DIETS, description: "Optional dietary filter override (cannot weaken profile checks on add_to_cart)." },
        exclude_allergens: {
          type: "array",
          items: { type: "string", enum: ALLERGENS },
          description: "Additional allergens to exclude.",
        },
        max_price: { type: "number", description: "Maximum dish price in INR." },
        min_spice: { type: "integer", minimum: 0, maximum: 5, description: "Minimum spice level." },
        max_spice: { type: "integer", minimum: 0, maximum: 5, description: "Maximum spice level." },
        include_unsafe: {
          type: "boolean",
          default: false,
          description: "If true, includes unsafe dishes annotated with safety_warnings (still blocked by add_to_cart).",
        },
      },
      required: ["restaurant_id"],
      additionalProperties: false,
    },
  },
  {
    name: "add_to_cart",
    description:
      "Add a dish (e.g. D0001) to the user's single-kitchen cart. Strictly enforces open-kitchen status, single-kitchen rule, user dietary preferences, allergen restrictions, and profile budget limit.",
    inputSchema: {
      type: "object",
      properties: {
        dish_id: { type: "string", description: "Official dish ID (D0001 to D3000)." },
        quantity: { type: "integer", minimum: 1, maximum: 50, default: 1 },
        replace_cart: {
          type: "boolean",
          default: false,
          description: "Set true only after user agrees to clear items from a different kitchen.",
        },
      },
      required: ["dish_id"],
      additionalProperties: false,
    },
  },
  {
    name: "view_cart",
    description:
      "View the authenticated user's current shopping cart including kitchen details, items, itemized bill (subtotal, delivery fee, GST, total), estimated delivery ETA, budget status, safety checks, and any high-value (> ₹2000) warning.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "preview_order",
    description:
      "Generate an immutable checkout preview from the current cart with itemized bill, ETA, verified delivery address from user profile, safety checks, and a confirmation_token. If total > ₹2000, also issues a separate high_value_confirm_token requiring extra confirmation.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "place_order",
    description:
      "Place an order from a valid order preview. Strictly requires confirmation_token and explicit user_confirmed=true. For orders above ₹2000, ALSO requires high_value_confirmed=true and matching high_value_confirm_token.",
    inputSchema: {
      type: "object",
      properties: {
        confirmation_token: { type: "string", description: "Token returned by preview_order." },
        user_confirmed: {
          type: "boolean",
          description: "Must be explicitly true after the user approves checkout.",
        },
        high_value_confirmed: {
          type: "boolean",
          description: "Required to be true when order total exceeds ₹2000.",
        },
        high_value_confirm_token: {
          type: "string",
          description: "Separate token returned by preview_order when total exceeds ₹2000.",
        },
      },
      required: ["confirmation_token", "user_confirmed"],
      additionalProperties: false,
    },
  },
  {
    name: "track_order",
    description:
      "Track an order owned by the authenticated user, returning its current simulated delivery status (placed, confirmed, preparing, out_for_delivery, delivered, or cancelled), timeline, progress percentage, and ETA.",
    inputSchema: {
      type: "object",
      properties: {
        order_id: { type: "string", description: "Order ID returned by place_order." },
      },
      required: ["order_id"],
      additionalProperties: false,
    },
  },
  {
    name: "cancel_order",
    description:
      "Cancel an order owned by the authenticated user while it is still cancellable (placed, confirmed, or preparing).",
    inputSchema: {
      type: "object",
      properties: {
        order_id: { type: "string", description: "Order ID to cancel." },
        reason: { type: "string", description: "Optional cancellation reason." },
      },
      required: ["order_id"],
      additionalProperties: false,
    },
  },
]);

export function callMcpTool(database, userId, name, args = {}, options = {}) {
  const safeArgs = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const userProfile = getUserById(database, userId);

  switch (name) {
    case "search_restaurants":
      return searchRestaurants(database, userProfile, safeArgs);
    case "get_menu":
      return getRestaurantMenu(database, userProfile, safeArgs);
    case "add_to_cart":
      return addToCart(database, userId, safeArgs);
    case "view_cart":
      return viewCart(database, userId);
    case "preview_order":
      return previewOrder(database, userId, safeArgs);
    case "place_order":
      return placeOrder(database, userId, safeArgs, options);
    case "track_order":
      return trackOrder(database, userId, safeArgs.order_id, options);
    case "cancel_order":
      return cancelOrder(database, userId, safeArgs.order_id, safeArgs.reason, options);
    default:
      throw new AppError(`Unknown MCP tool '${name}'.`, {
        status: 404,
        code: "UNKNOWN_TOOL",
      });
  }
}
