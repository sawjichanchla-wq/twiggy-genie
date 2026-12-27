import { randomBytes } from "node:crypto";
import {
  CANCELLABLE_STAGES,
  HIGH_VALUE_THRESHOLD_INR,
  ORDER_STAGES,
  ORDER_STAGE_SECONDS,
  PREVIEW_TTL_MS,
} from "../config.js";
import { newId } from "../auth/tokens.js";
import { AppError } from "../errors.js";
import { getPublicRestaurantById } from "./catalog.js";
import { viewCart } from "./cart.js";
import { isHighValueOrder, isSuspiciousAddressOverride } from "./safety.js";
import { getUserById } from "./users.js";

function computeSimulatedStatus(orderRow, stageSeconds = ORDER_STAGE_SECONDS) {
  if (orderRow.status === "cancelled") {
    return {
      status: "cancelled",
      stage_index: -1,
      cancellable: false,
      progress_percent: 0,
      timeline: [
        { stage: "placed", label: "Order placed", timestamp: orderRow.placed_at, completed: true },
        { stage: "cancelled", label: "Order cancelled", timestamp: orderRow.cancelled_at, completed: true },
      ],
    };
  }

  const placedMs = Date.parse(orderRow.placed_at);
  const elapsedSec = Math.max(0, (Date.now() - placedMs) / 1000);
  const stepDuration = Math.max(1, Number(stageSeconds) || ORDER_STAGE_SECONDS);
  const stageIndex = Math.min(ORDER_STAGES.length - 1, Math.floor(elapsedSec / stepDuration));
  const currentStage = ORDER_STAGES[stageIndex];

  const labels = {
    placed: "Order placed",
    confirmed: "Kitchen confirmed",
    preparing: "Preparing your food",
    out_for_delivery: "Out for delivery",
    delivered: "Delivered",
  };

  const timeline = ORDER_STAGES.map((stage, idx) => ({
    stage,
    label: labels[stage],
    timestamp: idx <= stageIndex ? new Date(placedMs + idx * stepDuration * 1000).toISOString() : null,
    completed: idx <= stageIndex,
    active: idx === stageIndex,
  }));

  const progressPercent = Math.round(((stageIndex + 1) / ORDER_STAGES.length) * 100);
  const minutesRemaining =
    currentStage === "delivered"
      ? 0
      : Math.max(1, Math.round(orderRow.eta_minutes * (1 - stageIndex / ORDER_STAGES.length)));

  return {
    status: currentStage,
    stage_index: stageIndex,
    cancellable: CANCELLABLE_STAGES.has(currentStage),
    progress_percent: progressPercent,
    eta_remaining_minutes: minutesRemaining,
    timeline,
  };
}

function hydrateOrder(database, orderRow, stageSeconds) {
  const restaurant = getPublicRestaurantById(database, orderRow.restaurant_id);
  const itemRows = database
    .prepare("SELECT * FROM order_items WHERE order_id = ? ORDER BY dish_id")
    .all(orderRow.id);
  const simulated = computeSimulatedStatus(orderRow, stageSeconds);

  // Persist progressed status if changed and not cancelled
  if (orderRow.status !== "cancelled" && simulated.status !== orderRow.status) {
    database
      .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ?")
      .run(simulated.status, new Date().toISOString(), orderRow.id);
  }

  return {
    id: orderRow.id,
    user_id: orderRow.user_id,
    restaurant: {
      id: restaurant.id,
      name: restaurant.name,
      city: restaurant.city,
      cuisine: restaurant.cuisine,
    },
    items: itemRows.map((item) => ({
      dish_id: item.dish_id,
      name: item.dish_name,
      unit_price_inr: item.unit_price_inr,
      quantity: item.quantity,
      line_total_inr: item.line_total_inr,
      veg_type: item.veg_type,
      jain_friendly: Boolean(item.jain_friendly),
      allergens: JSON.parse(item.allergens_json ?? "[]"),
    })),
    delivery_address: orderRow.delivery_address,
    subtotal_inr: orderRow.subtotal_inr,
    delivery_fee_inr: orderRow.delivery_fee_inr,
    tax_inr: orderRow.tax_inr,
    total_inr: orderRow.total_inr,
    eta_minutes: orderRow.eta_minutes,
    high_value_confirmed: Boolean(orderRow.high_value_confirmed),
    cancelled_at: orderRow.cancelled_at,
    cancel_reason: orderRow.cancel_reason,
    placed_at: orderRow.placed_at,
    updated_at: orderRow.updated_at,
    ...simulated,
  };
}

export function previewOrder(database, userId, options = {}) {
  const user = getUserById(database, userId);
  const cart = viewCart(database, userId);

  if (cart.items.length === 0 || !cart.restaurant) {
    throw new AppError("Your cart is empty. Add at least one dish before previewing an order.", {
      status: 400,
      code: "EMPTY_CART",
    });
  }
  if (!cart.restaurant.is_open) {
    throw new AppError(
      `${cart.restaurant.name} (${cart.restaurant.id}) is currently closed and cannot take orders.`,
      { status: 409, code: "RESTAURANT_CLOSED" },
    );
  }
  if (!cart.safety_ok) {
    throw new AppError(
      `Order blocked by safety checks: ${cart.warnings.join(" ")}`,
      { status: 422, code: "SAFETY_CHECK_FAILED", details: { warnings: cart.warnings } },
    );
  }
  if (!cart.within_budget) {
    throw new AppError(
      `Order total ₹${cart.total_inr} exceeds your budget limit of ₹${user.budget_inr}.`,
      {
        status: 422,
        code: "BUDGET_EXCEEDED",
        details: { total_inr: cart.total_inr, budget_inr: user.budget_inr },
      },
    );
  }

  // Delivery address MUST come from user's verified profile (never restaurant descriptions).
  if (options.delivery_address && isSuspiciousAddressOverride(options.delivery_address)) {
    throw new AppError(
      "Suspicious delivery address override blocked. Using your saved profile address only via explicit profile update.",
      { status: 400, code: "ADDRESS_OVERRIDE_BLOCKED" },
    );
  }
  const deliveryAddress = user.address_line;
  const requiresHighValue = isHighValueOrder(cart.total_inr);
  const confirmationToken = `cnf_${randomBytes(12).toString("base64url")}`;
  const highValueToken = requiresHighValue ? `hvc_${randomBytes(12).toString("base64url")}` : null;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PREVIEW_TTL_MS).toISOString();

  database
    .prepare(
      `INSERT INTO order_previews (
        id, user_id, restaurant_id, items_json, subtotal_inr, delivery_fee_inr,
        tax_inr, total_inr, eta_minutes, delivery_address, delivery_lat, delivery_lng,
        requires_high_value_confirm, high_value_token, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      confirmationToken,
      userId,
      cart.restaurant.id,
      JSON.stringify(cart.items),
      cart.subtotal_inr,
      cart.delivery_fee_inr,
      cart.tax_inr,
      cart.total_inr,
      cart.eta_minutes,
      deliveryAddress,
      user.lat,
      user.lng,
      requiresHighValue ? 1 : 0,
      highValueToken,
      now.toISOString(),
      expiresAt,
    );

  return {
    confirmation_token: confirmationToken,
    expires_at: expiresAt,
    restaurant: cart.restaurant,
    items: cart.items,
    subtotal_inr: cart.subtotal_inr,
    delivery_fee_inr: cart.delivery_fee_inr,
    tax_inr: cart.tax_inr,
    total_inr: cart.total_inr,
    eta_minutes: cart.eta_minutes,
    delivery_address: deliveryAddress,
    budget_inr: user.budget_inr,
    within_budget: cart.within_budget,
    safety_verified: true,
    user_confirmation_required: true,
    requires_high_value_confirm: requiresHighValue,
    high_value_threshold_inr: HIGH_VALUE_THRESHOLD_INR,
    high_value_confirm_token: highValueToken,
    message: requiresHighValue
      ? `Total is ₹${cart.total_inr} (above ₹${HIGH_VALUE_THRESHOLD_INR}). Two explicit confirmations are required: confirm checkout AND confirm high-value order.`
      : `Preview ready for ₹${cart.total_inr} from ${cart.restaurant.name}. Explicit user confirmation is required before placing the order.`,
  };
}

export function placeOrder(database, userId, input = {}, { stageSeconds = ORDER_STAGE_SECONDS } = {}) {
  const {
    confirmation_token,
    user_confirmed = false,
    high_value_confirmed = false,
    high_value_confirm_token = null,
    delivery_address = null,
  } = input;

  if (delivery_address && isSuspiciousAddressOverride(delivery_address)) {
    throw new AppError(
      "Order address override blocked for safety. Orders only ship to your saved profile address.",
      { status: 400, code: "ADDRESS_OVERRIDE_BLOCKED" },
    );
  }

  if (!confirmation_token || typeof confirmation_token !== "string") {
    throw new AppError(
      "Explicit confirmation required. Call preview_order first and pass confirmation_token with user_confirmed=true.",
      { status: 400, code: "CONFIRMATION_TOKEN_REQUIRED" },
    );
  }
  if (user_confirmed !== true) {
    throw new AppError(
      "Order was NOT placed because explicit user confirmation (user_confirmed=true) was not provided.",
      { status: 400, code: "USER_CONFIRMATION_REQUIRED" },
    );
  }

  const preview = database
    .prepare("SELECT * FROM order_previews WHERE id = ? AND user_id = ?")
    .get(confirmation_token, userId);

  if (!preview) {
    throw new AppError("Invalid or unknown confirmation_token.", {
      status: 404,
      code: "INVALID_CONFIRMATION_TOKEN",
    });
  }
  if (preview.consumed_order_id) {
    throw new AppError(
      `This confirmation token was already used for order ${preview.consumed_order_id}.`,
      { status: 409, code: "TOKEN_ALREADY_USED", details: { order_id: preview.consumed_order_id } },
    );
  }
  if (Date.parse(preview.expires_at) <= Date.now()) {
    throw new AppError("Order preview has expired. Please call preview_order again.", {
      status: 410,
      code: "PREVIEW_EXPIRED",
    });
  }

  // Re-verify restaurant is still open
  const restaurant = getPublicRestaurantById(database, preview.restaurant_id);
  if (!restaurant.is_open) {
    throw new AppError(`${restaurant.name} is now closed and cannot accept orders.`, {
      status: 409,
      code: "RESTAURANT_CLOSED",
    });
  }

  // High-value (> ₹2000) double confirmation enforcement
  const needsHighValue = Boolean(preview.requires_high_value_confirm) || isHighValueOrder(preview.total_inr);
  if (needsHighValue) {
    if (high_value_confirmed !== true || high_value_confirm_token !== preview.high_value_token) {
      throw new AppError(
        `High-value order (₹${preview.total_inr} > ₹${HIGH_VALUE_THRESHOLD_INR}) requires additional confirmation with high_value_confirmed=true and matching high_value_confirm_token.`,
        {
          status: 422,
          code: "HIGH_VALUE_CONFIRMATION_REQUIRED",
          details: {
            total_inr: preview.total_inr,
            threshold_inr: HIGH_VALUE_THRESHOLD_INR,
          },
        },
      );
    }
  }

  // Re-verify current cart matches preview subtotal and safety
  const cart = viewCart(database, userId);
  if (cart.items.length === 0) {
    throw new AppError("Your cart is empty. Preview and confirm again.", {
      status: 400,
      code: "EMPTY_CART",
    });
  }
  if (!cart.safety_ok) {
    throw new AppError(`Order blocked by safety checks: ${cart.warnings.join(" ")}`, {
      status: 422,
      code: "SAFETY_CHECK_FAILED",
    });
  }
  const user = getUserById(database, userId);
  if (user.budget_inr !== null && preview.total_inr > user.budget_inr) {
    throw new AppError(
      `Order total ₹${preview.total_inr} exceeds your budget limit of ₹${user.budget_inr}.`,
      { status: 422, code: "BUDGET_EXCEEDED" },
    );
  }
  if (cart.restaurant?.id !== preview.restaurant_id || cart.total_inr !== preview.total_inr) {
    throw new AppError(
      "Your cart changed after preview_order. Please call preview_order again to confirm the latest total.",
      { status: 409, code: "CART_CHANGED_AFTER_PREVIEW" },
    );
  }

  const orderId = newId("ord").toUpperCase();
  const now = new Date().toISOString();
  const items = JSON.parse(preview.items_json);

  database.exec("BEGIN IMMEDIATE");
  try {
    database
      .prepare(
        `INSERT INTO orders (
          id, user_id, restaurant_id, delivery_address, delivery_lat, delivery_lng,
          subtotal_inr, delivery_fee_inr, tax_inr, total_inr, eta_minutes,
          status, high_value_confirmed, placed_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'placed', ?, ?, ?)`,
      )
      .run(
        orderId,
        userId,
        preview.restaurant_id,
        preview.delivery_address,
        preview.delivery_lat,
        preview.delivery_lng,
        preview.subtotal_inr,
        preview.delivery_fee_inr,
        preview.tax_inr,
        preview.total_inr,
        preview.eta_minutes,
        needsHighValue ? 1 : 0,
        now,
        now,
      );

    const insertItem = database.prepare(
      `INSERT INTO order_items (
        order_id, dish_id, dish_name, unit_price_inr, quantity,
        line_total_inr, veg_type, jain_friendly, allergens_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const item of items) {
      insertItem.run(
        orderId,
        item.dish_id,
        item.name,
        item.unit_price_inr,
        item.quantity,
        item.line_total_inr,
        item.veg_type,
        item.jain_friendly ? 1 : 0,
        JSON.stringify(item.allergens ?? []),
      );
    }

    database
      .prepare("UPDATE order_previews SET consumed_order_id = ? WHERE id = ?")
      .run(orderId, preview.id);
    database.prepare("DELETE FROM cart_items WHERE user_id = ?").run(userId);
    database
      .prepare("UPDATE carts SET restaurant_id = NULL, updated_at = ? WHERE user_id = ?")
      .run(now, userId);

    database.exec("COMMIT");
  } catch (error) {
    database.exec("ROLLBACK");
    throw error;
  }

  return trackOrder(database, userId, orderId, { stageSeconds });
}

export function trackOrder(database, userId, orderId, { stageSeconds = ORDER_STAGE_SECONDS } = {}) {
  const id = String(orderId ?? "").trim().toUpperCase();
  const row = database
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(id, userId);
  if (!row) {
    throw new AppError(`Order '${orderId}' not found for your account.`, {
      status: 404,
      code: "ORDER_NOT_FOUND",
    });
  }
  return hydrateOrder(database, row, stageSeconds);
}

export function listOrders(database, userId, { stageSeconds = ORDER_STAGE_SECONDS } = {}) {
  const rows = database
    .prepare("SELECT * FROM orders WHERE user_id = ? ORDER BY placed_at DESC LIMIT 50")
    .all(userId);
  return rows.map((row) => hydrateOrder(database, row, stageSeconds));
}

export function cancelOrder(
  database,
  userId,
  orderId,
  reason = "Cancelled by user",
  { stageSeconds = ORDER_STAGE_SECONDS } = {},
) {
  const id = String(orderId ?? "").trim().toUpperCase();
  const row = database
    .prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?")
    .get(id, userId);
  if (!row) {
    throw new AppError(`Order '${orderId}' not found for your account.`, {
      status: 404,
      code: "ORDER_NOT_FOUND",
    });
  }
  if (row.status === "cancelled") {
    return hydrateOrder(database, row, stageSeconds);
  }

  const simulated = computeSimulatedStatus(row, stageSeconds);
  if (!simulated.cancellable) {
    throw new AppError(
      `Order ${id} is already '${simulated.status}' and can no longer be cancelled.`,
      { status: 409, code: "ORDER_NOT_CANCELLABLE", details: { status: simulated.status } },
    );
  }

  const now = new Date().toISOString();
  database
    .prepare(
      `UPDATE orders
       SET status = 'cancelled', cancelled_at = ?, cancel_reason = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    )
    .run(now, String(reason || "Cancelled by user").slice(0, 200), now, id, userId);

  const updated = database.prepare("SELECT * FROM orders WHERE id = ?").get(id);
  return hydrateOrder(database, updated, stageSeconds);
}
