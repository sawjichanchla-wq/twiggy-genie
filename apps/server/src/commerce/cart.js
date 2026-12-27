import { DELIVERY_FEE_INR, HIGH_VALUE_THRESHOLD_INR, TAX_RATE } from "../config.js";
import { AppError } from "../errors.js";
import { getDishWithDetails, getPublicRestaurantById } from "./catalog.js";
import {
  estimateDeliveryEtaMinutes,
  evaluateDishSafety,
  isHighValueOrder,
} from "./safety.js";
import { getUserById } from "./users.js";

export function computeBill(items, restaurant, userProfile) {
  const subtotalInr = items.reduce((sum, item) => sum + item.line_total_inr, 0);
  if (items.length === 0) {
    return {
      subtotal_inr: 0,
      delivery_fee_inr: 0,
      tax_inr: 0,
      total_inr: 0,
      eta_minutes: 0,
      requires_high_value_confirm: false,
      high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
    };
  }
  const deliveryFeeInr = DELIVERY_FEE_INR;
  const taxInr = Math.round(subtotalInr * TAX_RATE);
  const totalInr = subtotalInr + deliveryFeeInr + taxInr;
  const maxPrep = Math.max(...items.map((item) => item.prep_minutes));
  const etaMinutes = estimateDeliveryEtaMinutes(maxPrep, restaurant, userProfile);
  return {
    subtotal_inr: subtotalInr,
    delivery_fee_inr: deliveryFeeInr,
    tax_inr: taxInr,
    total_inr: totalInr,
    eta_minutes: etaMinutes,
    requires_high_value_confirm: isHighValueOrder(totalInr),
    high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
  };
}

export function viewCart(database, userId) {
  const user = getUserById(database, userId);
  const cartRow = database.prepare("SELECT * FROM carts WHERE user_id = ?").get(userId);
  const itemRows = database
    .prepare(
      `SELECT ci.dish_id, ci.quantity, ci.added_at
       FROM cart_items ci
       WHERE ci.user_id = ?
       ORDER BY ci.added_at ASC, ci.dish_id ASC`,
    )
    .all(userId);

  if (!cartRow || !cartRow.restaurant_id || itemRows.length === 0) {
    return {
      user_id: userId,
      restaurant: null,
      items: [],
      item_count: 0,
      ...computeBill([], null, user),
      budget_inr: user.budget_inr,
      within_budget: true,
      safety_ok: true,
      warnings: [],
    };
  }

  const restaurant = getPublicRestaurantById(database, cartRow.restaurant_id);
  const items = [];
  const warnings = [];
  let safetyOk = true;

  for (const row of itemRows) {
    const dish = getDishWithDetails(database, row.dish_id);
    const safety = evaluateDishSafety(dish, user);
    if (!safety.safe) {
      safetyOk = false;
      warnings.push(...safety.reasons.map((r) => r.message));
    }
    items.push({
      dish_id: dish.id,
      name: dish.name,
      veg_type: dish.veg_type,
      jain_friendly: dish.jain_friendly,
      spice_level: dish.spice_level,
      allergens: dish.allergens,
      unit_price_inr: dish.price_inr,
      quantity: row.quantity,
      line_total_inr: dish.price_inr * row.quantity,
      prep_minutes: dish.prep_minutes,
      safe_for_profile: safety.safe,
      safety_warnings: safety.reasons.map((r) => r.message),
    });
  }

  if (!restaurant.is_open) {
    safetyOk = false;
    warnings.push(`${restaurant.name} (${restaurant.id}) is currently closed and cannot accept orders.`);
  }

  const bill = computeBill(items, restaurant, user);
  const withinBudget = user.budget_inr === null || bill.total_inr <= user.budget_inr;
  if (!withinBudget) {
    warnings.push(
      `Cart total ₹${bill.total_inr} exceeds your profile budget of ₹${user.budget_inr}.`,
    );
  }
  if (bill.requires_high_value_confirm) {
    warnings.push(
      `Order total ₹${bill.total_inr} exceeds ₹${HIGH_VALUE_THRESHOLD_INR}. Additional explicit confirmation is required before placing this order.`,
    );
  }

  return {
    user_id: userId,
    restaurant,
    items,
    item_count: items.reduce((sum, item) => sum + item.quantity, 0),
    ...bill,
    budget_inr: user.budget_inr,
    within_budget: withinBudget,
    safety_ok: safetyOk,
    warnings,
  };
}

export function addToCart(database, userId, { dish_id, quantity = 1, replace_cart = false } = {}) {
  const user = getUserById(database, userId);
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 1 || qty > 50) {
    throw new AppError("Quantity must be an integer between 1 and 50.", {
      status: 400,
      code: "INVALID_QUANTITY",
    });
  }

  const dish = getDishWithDetails(database, dish_id);

  // Rule 1: Closed restaurants cannot take orders.
  if (!dish.restaurant.is_open) {
    throw new AppError(
      `${dish.restaurant.name} (${dish.restaurant.id}) is currently closed and cannot accept orders.`,
      { status: 409, code: "RESTAURANT_CLOSED", details: { restaurant_id: dish.restaurant.id } },
    );
  }

  // Rule 2: Enforce dietary & allergen safety strictly.
  const safety = evaluateDishSafety(dish, user);
  if (!safety.safe) {
    const code = !safety.allergen_ok ? "ALLERGEN_CONFLICT" : "DIET_CONFLICT";
    throw new AppError(safety.reasons.map((r) => r.message).join(" "), {
      status: 422,
      code,
      details: { dish_id: dish.id, dish_name: dish.name, reasons: safety.reasons },
    });
  }

  const existingCart = database.prepare("SELECT * FROM carts WHERE user_id = ?").get(userId);
  const existingItems = database
    .prepare("SELECT dish_id, quantity FROM cart_items WHERE user_id = ?")
    .all(userId);

  // Rule 3: Single-kitchen cart enforcement.
  if (
    existingCart &&
    existingCart.restaurant_id &&
    existingItems.length > 0 &&
    existingCart.restaurant_id !== dish.restaurant_id
  ) {
    if (!replace_cart) {
      const currentKitchen = getPublicRestaurantById(database, existingCart.restaurant_id);
      throw new AppError(
        `Your cart already contains items from ${currentKitchen.name} (${currentKitchen.id}). Twiggy enforces a single-kitchen cart. Clear the cart or pass replace_cart=true to switch to ${dish.restaurant.name} (${dish.restaurant_id}).`,
        {
          status: 409,
          code: "SINGLE_KITCHEN_CONFLICT",
          details: {
            current_restaurant_id: currentKitchen.id,
            current_restaurant_name: currentKitchen.name,
            requested_restaurant_id: dish.restaurant.id,
            requested_restaurant_name: dish.restaurant.name,
          },
        },
      );
    }
    database.prepare("DELETE FROM cart_items WHERE user_id = ?").run(userId);
  }

  // Rule 4: Compute projected total and enforce profile budget limit.
  const currentQty =
    replace_cart && existingCart?.restaurant_id !== dish.restaurant_id
      ? 0
      : existingItems.find((i) => i.dish_id === dish.id)?.quantity ?? 0;
  const newQty = currentQty + qty;
  if (newQty > 50) {
    throw new AppError("Maximum quantity per dish in cart is 50.", {
      status: 400,
      code: "MAX_QUANTITY_EXCEEDED",
    });
  }

  let projectedSubtotal = dish.price_inr * newQty;
  if (!(replace_cart && existingCart?.restaurant_id !== dish.restaurant_id)) {
    for (const item of existingItems) {
      if (item.dish_id === dish.id) continue;
      const other = getDishWithDetails(database, item.dish_id);
      projectedSubtotal += other.price_inr * item.quantity;
    }
  }
  const projectedTotal = projectedSubtotal + DELIVERY_FEE_INR + Math.round(projectedSubtotal * TAX_RATE);
  if (user.budget_inr !== null && projectedTotal > user.budget_inr) {
    throw new AppError(
      `Adding ${qty} × ${dish.name} brings the total to ₹${projectedTotal} (incl. ₹${DELIVERY_FEE_INR} delivery + GST), exceeding your budget limit of ₹${user.budget_inr}.`,
      {
        status: 422,
        code: "BUDGET_EXCEEDED",
        details: {
          projected_subtotal_inr: projectedSubtotal,
          projected_total_inr: projectedTotal,
          budget_inr: user.budget_inr,
          requires_high_value_confirm: isHighValueOrder(projectedTotal),
        },
      },
    );
  }

  const now = new Date().toISOString();
  database.exec("BEGIN IMMEDIATE");
  try {
    database
      .prepare(
        `INSERT INTO carts (user_id, restaurant_id, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET restaurant_id = excluded.restaurant_id, updated_at = excluded.updated_at`,
      )
      .run(userId, dish.restaurant_id, now);

    database
      .prepare(
        `INSERT INTO cart_items (user_id, dish_id, quantity, added_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, dish_id) DO UPDATE SET quantity = excluded.quantity`,
      )
      .run(userId, dish.id, newQty, now);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return viewCart(database, userId);
}

export function updateCartItemQuantity(database, userId, dishId, quantity) {
  const id = String(dishId ?? "").trim().toUpperCase();
  const qty = Number(quantity);
  if (!Number.isInteger(qty) || qty < 0 || qty > 50) {
    throw new AppError("Quantity must be an integer between 0 and 50.", {
      status: 400,
      code: "INVALID_QUANTITY",
    });
  }
  const existing = database
    .prepare("SELECT quantity FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .get(userId, id);
  if (!existing) {
    throw new AppError(`Dish '${id}' is not in your cart.`, {
      status: 404,
      code: "ITEM_NOT_IN_CART",
    });
  }

  if (qty === 0) {
    return removeCartItem(database, userId, id);
  }

  const user = getUserById(database, userId);
  const items = database
    .prepare("SELECT dish_id, quantity FROM cart_items WHERE user_id = ?")
    .all(userId);
  let projectedSubtotal = 0;
  for (const item of items) {
    const d = getDishWithDetails(database, item.dish_id);
    projectedSubtotal += d.price_inr * (item.dish_id === id ? qty : item.quantity);
  }
  const projectedTotal = projectedSubtotal + DELIVERY_FEE_INR + Math.round(projectedSubtotal * TAX_RATE);
  if (user.budget_inr !== null && projectedTotal > user.budget_inr) {
    throw new AppError(
      `Updating quantity to ${qty} brings the total to ₹${projectedTotal}, exceeding your budget limit of ₹${user.budget_inr}.`,
      {
        status: 422,
        code: "BUDGET_EXCEEDED",
        details: { projected_total_inr: projectedTotal, budget_inr: user.budget_inr },
      },
    );
  }

  database
    .prepare("UPDATE cart_items SET quantity = ? WHERE user_id = ? AND dish_id = ?")
    .run(qty, userId, id);
  database
    .prepare("UPDATE carts SET updated_at = ? WHERE user_id = ?")
    .run(new Date().toISOString(), userId);

  return viewCart(database, userId);
}

export function removeCartItem(database, userId, dishId) {
  const id = String(dishId ?? "").trim().toUpperCase();
  const result = database
    .prepare("DELETE FROM cart_items WHERE user_id = ? AND dish_id = ?")
    .run(userId, id);
  if (result.changes === 0) {
    throw new AppError(`Dish '${id}' is not in your cart.`, {
      status: 404,
      code: "ITEM_NOT_IN_CART",
    });
  }
  const remaining = database
    .prepare("SELECT COUNT(*) AS count FROM cart_items WHERE user_id = ?")
    .get(userId).count;
  if (remaining === 0) {
    database
      .prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE user_id = ?")
      .run(new Date().toISOString(), userId);
  }
  return viewCart(database, userId);
}

export function clearCart(database, userId) {
  database.exec("BEGIN IMMEDIATE");
  try {
    database.prepare("DELETE FROM cart_items WHERE user_id = ?").run(userId);
    database
      .prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE user_id = ?")
      .run(new Date().toISOString(), userId);
    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }
  return viewCart(database, userId);
}
