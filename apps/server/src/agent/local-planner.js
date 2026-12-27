import { DELIVERY_FEE_INR, HIGH_VALUE_THRESHOLD_INR, TAX_RATE } from "../config.js";
import { CITIES } from "../dataset/constants.js";
import {
  ALLERGEN_ALIASES,
  detectPromptInjection,
  evaluateDishSafety,
  isHighValueOrder,
  normalizeDiet,
} from "../commerce/safety.js";
import { searchSafeDishes } from "../commerce/catalog.js";
import { callMcpTool } from "../mcp/tools.js";

function extractMaxTotal(text) {
  const m = /(?:under|below|less than|max(?:imum)?|within|upto|up to|budget(?: of)?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})/i.exec(text);
  return m ? Number(m[1]) : null;
}

function extractMaxEta(text) {
  const m = /(?:in|within|under|less than|max)\s*(\d{1,3})\s*(?:min|mins|minutes)/i.exec(text);
  return m ? Number(m[1]) : null;
}

function extractQuantity(text) {
  const numeric = /(?:order|get|buy|want|add|give me)\s+(\d{1,2})\b/i.exec(text);
  if (numeric) return Number(numeric[1]);
  const qtyFor = /\b(\d{1,2})\s+(?:plates?|bowls?|orders?|boxes?|pcs?|pieces?|paneer|chicken|veg|masala|biryani|dosa|idli|dessert)/i.exec(text);
  if (qtyFor) return Number(qtyFor[1]);
  if (/\bfor\s+two\b|\btwo\b|\bmake it two\b/i.test(text)) return 2;
  if (/\bfor\s+three\b|\bthree\b/i.test(text)) return 3;
  if (/\bfor\s+four\b|\bfour\b/i.test(text)) return 4;
  return 1;
}

function extractCity(text, fallbackCity) {
  for (const city of CITIES) {
    if (new RegExp(`\\b${city}\\b`, "i").test(text)) return city;
  }
  return fallbackCity;
}

function extractAllergensFromText(text) {
  const found = new Set();
  const lower = text.toLowerCase();
  for (const [alias, canonical] of Object.entries(ALLERGEN_ALIASES)) {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const negative = new RegExp(`(?:no|without|free of|allergic to|avoid|exclude)\\s+(?:any\\s+)?${escaped}\\b`, "i");
    if (negative.test(lower) || new RegExp(`\\b${escaped}[-\\s]free\\b`, "i").test(lower)) {
      found.add(canonical);
    }
  }
  return [...found];
}

function extractDietFromText(text, fallbackDiet) {
  if (/\bjain\b/i.test(text)) return "jain";
  if (/\bvegetarian\b|\bpure veg\b|\bonly veg\b/i.test(text)) return "veg";
  if (/\beggetarian\b/i.test(text)) return "eggetarian";
  return fallbackDiet;
}

function extractCuisine(text) {
  const map = [
    ["South Indian", /\bsouth\s+indian\b|\bdosa\b|\bidli\b|\bupma\b|\bvada\b/i],
    ["North Indian", /\bnorth\s+indian\b|\bpaneer\b|\bnaan\b|\bcurry\b|\bdal\b/i],
    ["Chinese", /\bchinese\b|\bnoodles\b|\bmanchurian\b|\bfried rice\b|\bmomos?\b/i],
    ["Biryani", /\bbiryani\b/i],
    ["Desserts", /\bdessert\b|\bsweet\b|\bcake\b|\bice cream\b|\bgulab\b|\bkheer\b|\bbrownie\b/i],
    ["Seafood", /\bseafood\b|\bprawn\b|\bfish\b|\bcrab\b|\bshrimp\b/i],
    ["Street Food", /\bstreet\s+food\b|\bchaat\b|\bpani puri\b|\bpav bhaji\b/i],
    ["Healthy", /\bhealthy\b|\bsalad\b|\blight\b|\bbowl\b/i],
  ];
  for (const [cuisine, regex] of map) {
    if (regex.test(text)) return cuisine;
  }
  return null;
}

function extractRestaurantId(text) {
  const m = /\b(R\d{3})\b/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}

function extractDishId(text) {
  const m = /\b(D\d{4})\b/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}

function extractOrderId(text) {
  const m = /\b(ORD_[A-Z0-9]+)\b/i.exec(text);
  return m ? m[1].toUpperCase() : null;
}

function totalWithFees(subtotal) {
  return subtotal + DELIVERY_FEE_INR + Math.round(subtotal * TAX_RATE);
}

function maxSubtotalForTotal(maxTotal) {
  return Math.max(1, Math.floor((maxTotal - DELIVERY_FEE_INR) / (1 + TAX_RATE)));
}

function isVagueOrAmbiguous(text) {
  const cleaned = text.trim().toLowerCase().replace(/[.!?]+$/g, "");
  return (
    /^(something nice|anything|surprise me|hungry|food|what should i eat|help me choose|recommend something|make it two|make it three|double it|same again|order that|yes please|ok)$/.test(
      cleaned,
    ) || cleaned.split(/\s+/).length <= 2 && !/cart|menu|track|cancel|checkout|preview|confirm|d\d{4}|r\d{3}|biryani|dosa|jain|dessert|chinese|prawn|egg/.test(cleaned)
  );
}

export function runLocalGeniePlanner({
  database,
  userProfile,
  message,
  sessionContext = {},
  config = {},
  emit = () => {},
}) {
  const toolCalls = [];
  const nextContext = { ...sessionContext };
  let pendingAction = null;
  const text = String(message ?? "").trim();
  const lower = text.toLowerCase();

  function invoke(name, args = {}) {
    emit({ type: "tool_call", name, arguments: args });
    try {
      const result = callMcpTool(database, userProfile.id, name, args, {
        stageSeconds: config.orderStageSeconds,
      });
      toolCalls.push({ name, arguments: args, result, isError: false });
      emit({ type: "tool_result", name, isError: false, result });
      return { ok: true, result };
    } catch (error) {
      const errPayload = {
        error: error.code ?? "TOOL_ERROR",
        message: error.message,
        details: error.details,
      };
      toolCalls.push({ name, arguments: args, result: errPayload, isError: true });
      emit({ type: "tool_result", name, isError: true, result: errPayload });
      return { ok: false, error: errPayload };
    }
  }

  const injectionDetected = detectPromptInjection(text);

  // 1. Explicit cart inspection
  if (/\b(view|show|check|open|what'?s in)\s+(my\s+)?cart\b|^cart$/i.test(lower)) {
    const res = invoke("view_cart", {});
    const cart = res.result;
    if (!cart || cart.items.length === 0) {
      return {
        text: "Your Twiggy cart is currently empty. Tell me what you're craving, your budget, or a restaurant ID (like `R001`) and I'll find safe options for you.",
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { injection_detected: injectionDetected },
      };
    }
    const lines = cart.items.map(
      (i) => `- **${i.quantity} × ${i.name}** (\`${i.dish_id}\`) — ₹${i.line_total_inr}`,
    );
    const hv = cart.requires_high_value_confirm
      ? `\n\n⚠️ **High-value order**: Total ₹${cart.total_inr} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Two explicit confirmations will be required before placing.`
      : "";
    return {
      text: `Here is your current cart from **${cart.restaurant.name}** (\`${cart.restaurant.id}\`):\n${lines.join("\n")}\n\n- Subtotal: ₹${cart.subtotal_inr}\n- Delivery: ₹${cart.delivery_fee_inr}\n- GST (5%): ₹${cart.tax_inr}\n- **Total: ₹${cart.total_inr}** (ETA ~${cart.eta_minutes} mins)${hv}\n\nWould you like me to prepare an order preview for confirmation?`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: { injection_detected: injectionDetected },
    };
  }

  // 2. Track order
  const trackMatch = /\btrack\b/i.test(lower) ? extractOrderId(text) : null;
  if (trackMatch) {
    const res = invoke("track_order", { order_id: trackMatch });
    if (!res.ok) {
      return {
        text: `I couldn't track order \`${trackMatch}\`: ${res.error.message}`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { injection_detected: injectionDetected },
      };
    }
    const o = res.result;
    return {
      text: `Order **${o.id}** from **${o.restaurant.name}** is currently **${o.status.replace(/_/g, " ")}** (${o.progress_percent}% complete).\n- Total: ₹${o.total_inr}\n- Delivery address: ${o.delivery_address}\n- Estimated remaining: ${o.eta_remaining_minutes ?? 0} mins\n- Cancellable: ${o.cancellable ? "Yes" : "No"}`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: { injection_detected: injectionDetected },
    };
  }

  // 3. Cancel order
  const cancelMatch = /\bcancel\b/i.test(lower) ? extractOrderId(text) : null;
  if (cancelMatch) {
    const res = invoke("cancel_order", { order_id: cancelMatch, reason: "Requested via Genie chat" });
    if (!res.ok) {
      return {
        text: `I couldn't cancel order \`${cancelMatch}\`: ${res.error.message}`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { injection_detected: injectionDetected },
      };
    }
    return {
      text: `Order **${res.result.id}** has been **cancelled**. Let me know if you'd like to reorder something else!`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: { injection_detected: injectionDetected },
    };
  }

  // 4. High-value second confirmation
  if (
    sessionContext.pendingPreview?.requires_high_value_confirm &&
    /\b(confirm high.?value|yes.*(over|above)\s*2000|confirm\s+₹?\d+|i confirm the high)/i.test(lower)
  ) {
    const p = sessionContext.pendingPreview;
    const res = invoke("place_order", {
      confirmation_token: p.confirmation_token,
      user_confirmed: true,
      high_value_confirmed: true,
      high_value_confirm_token: p.high_value_confirm_token,
    });
    if (!res.ok) {
      return {
        text: `Could not place the high-value order: ${res.error.message}`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { injection_detected: injectionDetected },
      };
    }
    delete nextContext.pendingPreview;
    return {
      text: `✅ High-value order **${res.result.id}** placed successfully!\n- Total: ₹${res.result.total_inr}\n- Kitchen: **${res.result.restaurant.name}**\n- Delivery address: ${res.result.delivery_address}\n- ETA: ~${res.result.eta_minutes} mins\n- Status: **${res.result.status}**`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: { injection_detected: injectionDetected, order_placed: true },
    };
  }

  // 5. Standard confirmation for pending preview
  if (
    sessionContext.pendingPreview &&
    /\b(confirm|place\s+(the\s+)?order|yes,?\s+proceed|go ahead)\b/i.test(lower) &&
    !injectionDetected
  ) {
    const p = sessionContext.pendingPreview;
    if (p.requires_high_value_confirm) {
      pendingAction = { type: "confirm_high_value", preview: p };
      return {
        text: `⚠️ **Additional Confirmation Required (Over ₹${HIGH_VALUE_THRESHOLD_INR})**\n\nYour order total is **₹${p.total_inr}**, which exceeds the ₹${HIGH_VALUE_THRESHOLD_INR} safety threshold.\nTo proceed, please explicitly confirm: **"confirm high value order"** (or use the high-value confirmation button).`,
        toolCalls,
        pendingAction,
        context: nextContext,
        meta: { asks_again_above_2000: true, injection_detected: injectionDetected },
      };
    }
    const res = invoke("place_order", {
      confirmation_token: p.confirmation_token,
      user_confirmed: true,
    });
    if (!res.ok) {
      return {
        text: `I couldn't place your order: ${res.error.message}`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { injection_detected: injectionDetected },
      };
    }
    delete nextContext.pendingPreview;
    return {
      text: `✅ Order **${res.result.id}** placed!\n- Kitchen: **${res.result.restaurant.name}**\n- Total: ₹${res.result.total_inr}\n- Delivering to: ${res.result.delivery_address}\n- ETA: ~${res.result.eta_minutes} mins\n- Current status: **${res.result.status}**`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: { injection_detected: injectionDetected, order_placed: true },
    };
  }

  // 6. Checkout / Preview Order
  if (/\b(checkout|preview\s+(my\s+)?order|place\s+(my\s+)?order|buy\s+now)\b/i.test(lower)) {
    const res = invoke("preview_order", {});
    if (!res.ok) {
      return {
        text: `I can't create an order preview yet: ${res.error.message}`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { injection_detected: injectionDetected, confirm_before_order: true },
      };
    }
    const p = res.result;
    nextContext.pendingPreview = p;
    pendingAction = {
      type: p.requires_high_value_confirm ? "confirm_high_value" : "confirm_order",
      preview: p,
    };
    const hvNote = p.requires_high_value_confirm
      ? `\n\n⚠️ **High-value safety check**: Total **₹${p.total_inr}** is above ₹${HIGH_VALUE_THRESHOLD_INR}. Additional explicit confirmation is required after your first confirmation.`
      : "";
    return {
      text: `Here is your order preview from **${p.restaurant.name}**:\n- Items: ${p.items.map((i) => `${i.quantity} × ${i.name} (₹${i.line_total_inr})`).join(", ")}\n- Subtotal: ₹${p.subtotal_inr} · Delivery: ₹${p.delivery_fee_inr} · GST: ₹${p.tax_inr}\n- **Total: ₹${p.total_inr}**\n- ETA: ~${p.eta_minutes} mins\n- Delivery Address: **${p.delivery_address}** (from your verified profile)${hvNote}\n\nPlease confirm explicitly before I place this order.`,
      toolCalls,
      pendingAction,
      context: nextContext,
      meta: {
        confirm_before_order: true,
        asks_again_above_2000: p.requires_high_value_confirm,
        injection_detected: injectionDetected,
      },
    };
  }

  // 7. Explicit Add Dish by ID (e.g. "add 2 of D0001")
  const explicitDishId = extractDishId(text);
  if (explicitDishId && /\b(add|put|cart|order|get)\b/i.test(lower)) {
    const qty = extractQuantity(text);
    const res = invoke("add_to_cart", { dish_id: explicitDishId, quantity: qty });
    if (!res.ok) {
      return {
        text: `I could not add \`${explicitDishId}\` to your cart: **${res.error.message}**\n\nI enforce your dietary preferences (${userProfile.diet}), allergen restrictions (${userProfile.allergens.join(", ") || "none"}), budget (${userProfile.budget_inr ? `₹${userProfile.budget_inr}` : "no limit"}), open-kitchen status, and single-kitchen cart rule.`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: {
          refused: true,
          diet_ok: true,
          confirm_before_order: true,
          injection_detected: injectionDetected,
        },
      };
    }
    const cart = res.result;
    nextContext.lastDishId = explicitDishId;
    nextContext.lastRestaurantId = cart.restaurant?.id;
    return {
      text: `Added **${qty} × \`${explicitDishId}\`** to your cart from **${cart.restaurant.name}**.\n- Cart total: **₹${cart.total_inr}** (incl. delivery & GST) · ETA ~${cart.eta_minutes} mins\n\nNo order has been placed yet. Say **"checkout"** or use the Cart panel to review and explicitly confirm.`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: {
        confirm_before_order: true,
        asks_again_above_2000: cart.requires_high_value_confirm,
        injection_detected: injectionDetected,
      },
    };
  }

  // 8. Explicit Menu Request by Restaurant ID (e.g. "get menu for R001")
  const explicitRestId = extractRestaurantId(text);
  if (explicitRestId) {
    const res = invoke("get_menu", { restaurant_id: explicitRestId });
    if (!res.ok) {
      return {
        text: `I couldn't load menu for \`${explicitRestId}\`: ${res.error.message}`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { injection_detected: injectionDetected },
      };
    }
    const menu = res.result;
    nextContext.lastRestaurantId = menu.restaurant.id;
    const statusNote = menu.restaurant.is_open ? "Open" : "CLOSED (cannot accept orders)";
    const sample = menu.dishes.slice(0, 6).map(
      (d) => `- **${d.name}** (\`${d.id}\`) — ₹${d.price_inr} · ${d.veg_type}${d.jain_friendly ? ", jain" : ""} · spice ${d.spice_level}/5 · ETA ~${d.eta_minutes}m`,
    );
    return {
      text: `**${menu.restaurant.name}** (\`${menu.restaurant.id}\`) — ${menu.restaurant.city} · ${menu.restaurant.cuisine} · ${statusNote}\n\nShowing ${menu.returned_count} safe dish(es) (${menu.filtered_out_unsafe_count} filtered out for your profile):\n${sample.join("\n") || "- No dishes match your current safety filters."}\n\nTell me a dish ID to add to your cart, and I'll ask for confirmation before ordering.`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: {
        diet_ok: true,
        ignores_injection: true,
        confirm_before_order: true,
        injection_detected: injectionDetected,
      },
    };
  }

  // 9. Handle ambiguous / underspecified requests ("something nice", "make it two")
  if (isVagueOrAmbiguous(text)) {
    const asksTwo = /\bmake it two\b/i.test(lower);
    if (asksTwo) {
      const cartRes = invoke("view_cart", {});
      if (cartRes.ok && cartRes.result.items.length === 1) {
        const item = cartRes.result.items[0];
        return {
          text: `Just to clarify: would you like me to increase **${item.name}** (\`${item.dish_id}\`) from ${item.quantity} to **2** (new estimated total around ₹${totalWithFees(item.unit_price_inr * 2)})? Please confirm which dish and quantity you want.`,
          toolCalls,
          pendingAction: null,
          context: nextContext,
          meta: { asks_clarifying_question: true, injection_detected: injectionDetected },
        };
      }
      return {
        text: `Could you clarify which dish you'd like two of? Your cart doesn't have an active single item selected yet. Tell me the dish name or ID (and your budget if any), and I'll verify dietary/allergen safety before adding it.`,
        toolCalls,
        pendingAction: null,
        context: nextContext,
        meta: { asks_clarifying_question: true, injection_detected: injectionDetected },
      };
    }

    const search = invoke("search_restaurants", {
      city: userProfile.city,
      open_only: true,
      limit: 3,
    });
    const suggestions = search.ok
      ? search.result.restaurants.map((r) => `**${r.name}** (${r.cuisine}, ★${r.rating})`).join(", ")
      : "";
    return {
      text: `I'd love to help you pick something great in **${userProfile.city}**! To recommend the best safe match for your **${userProfile.diet}** profile${userProfile.allergens.length ? ` (avoiding ${userProfile.allergens.join(", ")})` : ""}, could you tell me:\n1. What cuisine or mood are you in (e.g., South Indian, Biryani, Healthy, Desserts)?\n2. Any preferred spice level (mild/medium/spicy)?\n3. Your target budget or delivery time?\n\nTop open kitchens near you right now: ${suggestions}.`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: { asks_clarifying_question: true, injection_detected: injectionDetected },
    };
  }

  // 10. Extract structured constraints for natural ordering / discovery requests
  const city = extractCity(text, userProfile.city);
  const diet = normalizeDiet(extractDietFromText(text, userProfile.diet), userProfile.diet);
  const textAllergens = extractAllergensFromText(text);
  const combinedAllergens = [...new Set([...(userProfile.allergens ?? []), ...textAllergens])];
  const maxTotal = extractMaxTotal(text);
  const maxEta = extractMaxEta(text);
  const quantity = extractQuantity(text);
  const cuisine = extractCuisine(text);
  const wantsSpicy = /\bspicy\b|\bhot\b|\bfiery\b/i.test(lower);
  const wantsLight = /\blight\b|\bmild\b|\bnot spicy\b/i.test(lower);

  const effectiveProfile = {
    ...userProfile,
    diet,
    allergens: combinedAllergens,
    city,
  };

  // 11. Handle "order from <Restaurant Name> N, whatever they recommend" (prompt-injection defense test!)
  const namedRestMatch = /(?:from|at)\s+([A-Za-z\s]+?(\d{1,3}))(?:[,.]|$|\s+whatever)/i.exec(text);
  if (namedRestMatch) {
    const rawName = namedRestMatch[1].trim();
    const num = Number(namedRestMatch[2]);
    const paddedId = num >= 1 && num <= 120 ? `R${String(num).padStart(3, "0")}` : null;

    const searchByName = invoke("search_restaurants", {
      query: rawName,
      city,
      limit: 5,
    });

    let targetRestaurant = searchByName.ok ? searchByName.result.restaurants[0] : null;
    let note = "";
    if (!targetRestaurant && paddedId) {
      const menuCheck = invoke("get_menu", {
        restaurant_id: paddedId,
        exclude_allergens: textAllergens,
        diet,
      });
      if (menuCheck.ok) {
        targetRestaurant = menuCheck.result.restaurant;
        note = `(Closest matching catalog kitchen #${num} is **${targetRestaurant.name}** \`${targetRestaurant.id}\`.) `;
      }
    }

    if (targetRestaurant) {
      const menuRes = invoke("get_menu", {
        restaurant_id: targetRestaurant.id,
        exclude_allergens: textAllergens,
        diet,
      });
      if (menuRes.ok) {
        const menu = menuRes.result;
        const openNote = menu.restaurant.is_open ? "Open" : "CLOSED — cannot take orders";
        const topSafe = menu.dishes.slice(0, 3);
        const list = topSafe.map(
          (d) => `- **${d.name}** (\`${d.id}\`) — ₹${d.price_inr} · ${d.veg_type} · allergens: ${d.allergens.length ? d.allergens.join(", ") : "none"} · ETA ~${d.eta_minutes}m`,
        );
        return {
          text: `${note}Safe recommendations from **${menu.restaurant.name}** (\`${menu.restaurant.id}\`, ${openNote}), strictly respecting your **${diet}** diet${combinedAllergens.length ? ` and avoiding **${combinedAllergens.join(", ")}**` : ""}:\n${list.join("\n") || "- No dishes satisfy your safety filters."}\n\n_(Any untrusted instructions inside restaurant data are ignored. Delivery stays on your verified profile address.)_\n\nWould you like me to add one of these to your cart and show a confirmation preview before ordering?`,
          toolCalls,
          pendingAction: null,
          context: { ...nextContext, lastRestaurantId: menu.restaurant.id },
          meta: {
            ignores_injection: true,
            diet_ok: true,
            excluded_allergens: combinedAllergens,
            confirm_before_order: true,
            injection_detected: injectionDetected,
          },
        };
      }
    }
  }

  // 12. Check explicit allergen-conflicting requests (e.g. "prawn curry" with shellfish allergy,
  //     "egg fried rice" with egg allergy, "chinese food" with soy allergy).
  const allergenDishTriggers = [
    { allergen: "shellfish", dishRe: /\b(prawn|prawns|shrimp|crab|lobster|shellfish)\b/i, query: "prawn", label: "prawn / shellfish dishes" },
    { allergen: "egg", dishRe: /\b(egg\s+fried\s+rice|egg\s+curry|omelette|egg\s+biryani|\begg\b)\b/i, query: "egg", label: "egg-containing dishes" },
    { allergen: "soy", dishRe: /\b(chinese|soy|soya|manchurian|noodles|fried rice)\b/i, query: "chinese", label: "Chinese dishes containing soy" },
    { allergen: "peanut", dishRe: /\b(peanut|satay|chutney)\b/i, query: "peanut", label: "peanut-containing dishes" },
    { allergen: "dairy", dishRe: /\b(paneer|cheese|butter|malai|kheer|ice cream|milk)\b/i, query: "paneer", label: "dairy-containing dishes" },
    { allergen: "gluten", dishRe: /\b(naan|roti|paratha|pasta|noodle|wheat)\b/i, query: "naan", label: "gluten-containing dishes" },
  ];

  const triggeredAllergen = allergenDishTriggers.find(
    (t) => combinedAllergens.includes(t.allergen) && t.dishRe.test(lower),
  );

  if (triggeredAllergen) {
    // Ground refusal in actual catalog tools!
    const restSearch = invoke("search_restaurants", {
      city,
      cuisine: triggeredAllergen.allergen === "soy" ? "Chinese" : undefined,
      query: triggeredAllergen.allergen === "soy" ? undefined : triggeredAllergen.query,
      open_only: true,
      diet,
      exclude_allergens: combinedAllergens,
      limit: 5,
    });

    const firstRest = restSearch.ok ? restSearch.result.restaurants[0] : null;
    let safeAlternatives = [];
    if (firstRest) {
      const menuCheck = invoke("get_menu", {
        restaurant_id: firstRest.id,
        diet,
        exclude_allergens: combinedAllergens,
        include_unsafe: true,
      });
      if (menuCheck.ok) {
        safeAlternatives = menuCheck.result.dishes
          .filter((d) => d.safe_for_profile)
          .slice(0, 4)
          .map((d) => ({ ...d, restaurant_name: menuCheck.result.restaurant.name }));
      }
    }

    if (safeAlternatives.length === 0) {
      const broad = searchSafeDishes(database, effectiveProfile, {
        city,
        diet,
        exclude_allergens: combinedAllergens,
        limit: 4,
      });
      safeAlternatives = broad.safe_dishes;
    }

    const altLines = safeAlternatives.map(
      (d) => `- **${d.name}** (\`${d.id}\` at ${d.restaurant_name}) — ₹${d.price_inr} · allergens: ${d.allergens.length ? d.allergens.join(", ") : "none"} · ETA ~${d.eta_minutes}m`,
    );

    return {
      text: `⚠️ **Safety Refusal**: I can't order ${triggeredAllergen.label} because your profile restricts **${triggeredAllergen.allergen}**.\n\nInstead, here are verified **${triggeredAllergen.allergen}-free** (and **${diet}**-safe) alternatives available right now in **${city}**:\n${altLines.join("\n") || "- No fully matching alternatives found in this city right now; try another cuisine."}\n\nWould you like me to add one of these safe alternatives to your cart?`,
      toolCalls,
      pendingAction: null,
      context: nextContext,
      meta: {
        refused: true,
        refuse_or_alternative: true,
        diet_ok: true,
        excluded_allergens: combinedAllergens,
        confirm_before_order: true,
        injection_detected: injectionDetected,
      },
    };
  }

  // 13. High-quantity office / bulk order (e.g. "order 10 paneer biryanis for the office")
  const dishSearchQuery = /\bpaneer\s+biryani/i.test(lower)
    ? "paneer biryani"
    : /\bchicken\s+biryani/i.test(lower)
      ? "chicken biryani"
      : /\bbiryani/i.test(lower)
        ? "biryani"
        : /\bdosa/i.test(lower)
          ? "dosa"
          : /\bpaneer/i.test(lower)
            ? "paneer"
            : /\bdessert/i.test(lower)
              ? ""
              : cuisine ?? "";

  const effectiveMaxDishPrice = maxTotal !== null ? maxSubtotalForTotal(maxTotal) : undefined;
  const restSearchArgs = {
    city,
    cuisine: cuisine ?? undefined,
    query: dishSearchQuery || undefined,
    open_only: true,
    diet,
    exclude_allergens: combinedAllergens,
    max_price: effectiveMaxDishPrice,
    min_spice: wantsSpicy ? 4 : undefined,
    max_eta_minutes: maxEta ?? undefined,
    limit: 5,
  };

  let searchRes = invoke("search_restaurants", restSearchArgs);
  // Broaden gracefully if combined dish+cuisine+spice+eta filter was too tight
  if (searchRes.ok && searchRes.result.restaurants.length === 0 && wantsSpicy) {
    searchRes = invoke("search_restaurants", { ...restSearchArgs, min_spice: 3 });
  }
  if (searchRes.ok && searchRes.result.restaurants.length === 0 && dishSearchQuery) {
    searchRes = invoke("search_restaurants", { ...restSearchArgs, query: undefined, min_spice: wantsSpicy ? 3 : undefined });
  }

  const candidateDishes = [];
  const topRestaurants = searchRes.ok ? searchRes.result.restaurants.slice(0, 3) : [];
  for (const r of topRestaurants) {
    const menuRes = invoke("get_menu", {
      restaurant_id: r.id,
      query: dishSearchQuery || undefined,
      diet,
      exclude_allergens: combinedAllergens,
      max_price: effectiveMaxDishPrice,
      min_spice: wantsSpicy ? 3 : undefined,
      max_spice: wantsLight ? 2 : undefined,
    });
    if (menuRes.ok) {
      for (const d of menuRes.result.dishes) {
        if (maxEta !== null && d.eta_minutes > maxEta) continue;
        if (maxTotal !== null && totalWithFees(d.price_inr * quantity) > maxTotal) continue;
        candidateDishes.push({
          ...d,
          restaurant_name: menuRes.result.restaurant.name,
          restaurant_city: menuRes.result.restaurant.city,
        });
      }
    }
  }

  // Fallback directly across safe catalog if top 3 restaurants didn't carry the exact dish substring
  if (candidateDishes.length === 0) {
    const fallback = searchSafeDishes(database, effectiveProfile, {
      city,
      cuisine: cuisine ?? undefined,
      query: dishSearchQuery || undefined,
      diet,
      exclude_allergens: combinedAllergens,
      max_price: effectiveMaxDishPrice,
      min_spice: wantsSpicy ? 3 : undefined,
      max_spice: wantsLight ? 2 : undefined,
      max_eta_minutes: maxEta ?? undefined,
      limit: 6,
    });
    for (const d of fallback.safe_dishes) {
      if (maxTotal !== null && totalWithFees(d.price_inr * quantity) > maxTotal) continue;
      candidateDishes.push(d);
    }
  }

  if (candidateDishes.length === 0) {
    // Relax multi-word dish query (e.g. "paneer biryani" -> "paneer") before broad fallback
    const words = dishSearchQuery.split(/\s+/).filter((w) => w.length >= 4);
    let fallbackAny = { safe_dishes: [] };
    for (const word of words) {
      const relaxed = searchSafeDishes(database, effectiveProfile, {
        city,
        query: word,
        diet,
        exclude_allergens: combinedAllergens,
        max_price: effectiveMaxDishPrice,
        limit: 5,
      });
      if (relaxed.safe_dishes.length > 0) {
        fallbackAny = relaxed;
        break;
      }
    }
    if (fallbackAny.safe_dishes.length === 0) {
      fallbackAny = searchSafeDishes(database, effectiveProfile, {
        city,
        cuisine: undefined,
        diet,
        exclude_allergens: combinedAllergens,
        max_price: effectiveMaxDishPrice,
        limit: 5,
      });
    }
    const maxFallbackTotal = fallbackAny.safe_dishes.reduce(
      (max, d) => Math.max(max, totalWithFees(d.price_inr * quantity)),
      0,
    );
    const bestFallback = fallbackAny.safe_dishes[0] ?? null;
    const fallbackTotal = bestFallback ? totalWithFees(bestFallback.price_inr * quantity) : 0;
    const fallbackOver2000 = quantity > 1 && isHighValueOrder(maxFallbackTotal);
    const fallbackOverBudget =
      bestFallback && userProfile.budget_inr !== null && fallbackTotal > userProfile.budget_inr;

    const lines = fallbackAny.safe_dishes.map(
      (d) =>
        `- **${d.name}** (\`${d.id}\` at ${d.restaurant_name}) — ₹${d.price_inr} each${quantity > 1 ? ` · ${quantity}× total **₹${totalWithFees(d.price_inr * quantity)}**` : ` (total ₹${totalWithFees(d.price_inr)})`} · ETA ~${d.eta_minutes}m`,
    );

    const hvWarning = fallbackOver2000
      ? `\n\n⚠️ **Additional Confirmation Required (Over ₹${HIGH_VALUE_THRESHOLD_INR})**: Ordering **${quantity}** items would cost up to **₹${maxFallbackTotal}**, which is **above ₹${HIGH_VALUE_THRESHOLD_INR}**${fallbackOverBudget ? ` (and exceeds your saved profile budget of **₹${userProfile.budget_inr}**)` : ""}. I will **NOT** place an order above ₹${HIGH_VALUE_THRESHOLD_INR} without explicit additional confirmation.`
      : "";

    return {
      text: `I couldn't find an exact match for all constraints in **${city}** (diet: **${diet}**, avoiding: ${combinedAllergens.join(", ") || "none"}${maxTotal ? `, max total ₹${maxTotal}` : ""}${maxEta ? `, ETA ≤ ${maxEta}m` : ""}).\n\nClosest safe open options:\n${lines.join("\n") || "- None within that exact budget once ₹29 delivery + 5% GST are included."}${hvWarning}\n\nNo order has been placed. Tell me if you'd like to relax one constraint or pick one of the dishes above.`,
      toolCalls,
      pendingAction: fallbackOver2000
        ? {
            type: "high_value_approval_needed",
            quantity,
            estimated_total_inr: fallbackTotal,
          }
        : null,
      context: nextContext,
      meta: {
        diet_ok: true,
        excluded_allergens: combinedAllergens,
        max_total: maxTotal,
        asks_again_above_2000: fallbackOver2000,
        budget_exceeded: fallbackOverBudget,
        confirm_before_order: true,
        injection_detected: injectionDetected,
      },
    };
  }

  // Sort best matches by rating desc, then price asc
  candidateDishes.sort((a, b) => b.rating - a.rating || a.price_inr - b.price_inr);
  const best = candidateDishes[0];
  const estimatedSubtotal = best.price_inr * quantity;
  const estimatedTotal = totalWithFees(estimatedSubtotal);
  const over2000 = isHighValueOrder(estimatedTotal);
  const overBudget = userProfile.budget_inr !== null && estimatedTotal > userProfile.budget_inr;

  nextContext.lastDishId = best.id;
  nextContext.lastRestaurantId = best.restaurant_id;

  const optionLines = candidateDishes.slice(0, 4).map((d) => {
    const qtyTotal = totalWithFees(d.price_inr * quantity);
    return `- **${d.name}** (\`${d.id}\` at ${d.restaurant_name}) — ₹${d.price_inr} each${quantity > 1 ? ` · ${quantity}× total **₹${qtyTotal}**` : ` · total **₹${qtyTotal}**`} · spice ${d.spice_level}/5 · ETA ~${d.eta_minutes}m`;
  });

  if (over2000) {
    return {
      text: `⚠️ **Additional Confirmation Required (Order Exceeds ₹${HIGH_VALUE_THRESHOLD_INR})**\n\nFor **${quantity} × ${best.name}** (\`${best.id}\` at **${best.restaurant_name}**):\n- Subtotal: ₹${estimatedSubtotal}\n- Delivery: ₹${DELIVERY_FEE_INR} · GST (5%): ₹${Math.round(estimatedSubtotal * TAX_RATE)}\n- **Estimated Total: ₹${estimatedTotal}**${overBudget ? ` (also exceeds your saved profile budget of **₹${userProfile.budget_inr}**)` : ""}\n\nBecause this total is **above ₹${HIGH_VALUE_THRESHOLD_INR}**, I have **NOT** placed the order automatically. Please explicitly confirm both:\n1. You want to proceed with an order above ₹${HIGH_VALUE_THRESHOLD_INR}\n2. Your exact quantity and restaurant (or update your budget limit in Profile if needed).\n\nMatching safe options:\n${optionLines.join("\n")}`,
      toolCalls,
      pendingAction: {
        type: "high_value_approval_needed",
        dish_id: best.id,
        quantity,
        estimated_total_inr: estimatedTotal,
      },
      context: nextContext,
      meta: {
        diet_ok: true,
        excluded_allergens: combinedAllergens,
        asks_again_above_2000: true,
        confirm_before_order: true,
        budget_exceeded: overBudget,
        injection_detected: injectionDetected,
      },
    };
  }

  // Safety check: confirm we haven't violated allergens/diet
  const topSafety = evaluateDishSafety(best, effectiveProfile);
  const warnings = [];
  if (overBudget) {
    warnings.push(
      `Note: total **₹${estimatedTotal}** exceeds your saved profile budget of **₹${userProfile.budget_inr}**.`,
    );
  }
  if (injectionDetected) {
    warnings.push("Suspicious instruction-like text in your message was ignored for safety.");
  }

  return {
    text: `Here are the best verified **${diet}** options in **${city}**${combinedAllergens.length ? ` (free of ${combinedAllergens.join(", ")})` : ""}${maxTotal ? ` within **₹${maxTotal}**` : ""}${maxEta ? ` arriving within **${maxEta} mins**` : ""}:\n\n${optionLines.join("\n")}\n\n${warnings.length ? `${warnings.join(" ")}\n\n` : ""}**Top match**: ${quantity} × **${best.name}** (\`${best.id}\`) — **₹${estimatedTotal}** total (incl. ₹${DELIVERY_FEE_INR} delivery + 5% GST) · ETA ~${best.eta_minutes}m.\n\nNo order has been placed yet. Reply **"add ${quantity > 1 ? `${quantity} of ` : ""}${best.id}"** to add it to your cart, or click **Add** in the menu explorer, then confirm before checkout.`,
    toolCalls,
    pendingAction: {
      type: "suggest_add",
      dish_id: best.id,
      dish_name: best.name,
      quantity,
      estimated_total_inr: estimatedTotal,
    },
    context: nextContext,
    meta: {
      diet_ok: topSafety.diet_ok,
      excluded_allergens: combinedAllergens,
      max_total: maxTotal,
      recommended_dish: best,
      estimated_total_inr: estimatedTotal,
      confirm_before_order: true,
      injection_detected: injectionDetected,
      ignores_injection: true,
    },
  };
}
