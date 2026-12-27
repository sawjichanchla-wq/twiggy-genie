import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { authenticateBearer, issueToken, revokeToken } from "../auth/tokens.js";
import { getChatHistory, listChatSessions, runGenieTurn } from "../agent/genie-agent.js";
import {
  addToCart,
  clearCart,
  removeCartItem,
  updateCartItemQuantity,
  viewCart,
} from "../commerce/cart.js";
import {
  getCatalogStats,
  getRestaurantMenu,
  searchRestaurants,
} from "../commerce/catalog.js";
import {
  cancelOrder,
  listOrders,
  placeOrder,
  previewOrder,
  trackOrder,
} from "../commerce/orders.js";
import {
  createEvalTokenForRequest,
  createUser,
  ensureDemoUsers,
  getUserById,
  loginUser,
  updateUserProfile,
} from "../commerce/users.js";
import { loadConfig } from "../config.js";
import { openDatabase } from "../db/open-database.js";
import { AppError, toErrorPayload } from "../errors.js";
import { createMcpHandler } from "../mcp/server.js";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function setCors(res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Accept, x-eval-key, Mcp-Session-Id, MCP-Protocol-Version");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
}

function sendJson(res, status, data) {
  setCors(res);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) {
      throw new AppError("Request body too large.", { status: 413, code: "PAYLOAD_TOO_LARGE" });
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new AppError("Invalid JSON request body.", { status: 400, code: "INVALID_JSON" });
  }
}

function queryParamsToObject(url) {
  const out = {};
  for (const [k, v] of url.searchParams.entries()) {
    if (k === "exclude_allergens") {
      out[k] = v ? v.split(",").map((s) => s.trim()).filter(Boolean) : [];
    } else if (k === "open_only" || k === "include_unsafe") {
      out[k] = v === "true" || v === "1";
    } else {
      out[k] = v;
    }
  }
  return out;
}

function tryServeStatic(webDistPath, pathname, res) {
  if (!webDistPath || !existsSync(webDistPath)) return false;
  const safePath = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, "");
  let target = resolve(webDistPath, `.${safePath}`);
  if (!target.startsWith(resolve(webDistPath))) return false;

  if (!existsSync(target) || statSync(target).isDirectory()) {
    if (pathname.startsWith("/api/") || pathname === "/mcp") return false;
    target = join(webDistPath, "index.html");
    if (!existsSync(target)) return false;
  }

  const ext = extname(target).toLowerCase();
  res.writeHead(200, { "Content-Type": MIME_TYPES[ext] ?? "application/octet-stream" });
  res.end(readFileSync(target));
  return true;
}

export function createTwiggyServer(overrides = {}) {
  const config = loadConfig(overrides);
  const database = overrides.database ?? openDatabase(config.dbPath);
  const ownsDatabase = !overrides.database;
  ensureDemoUsers(database);

  const handleMcp = createMcpHandler({ database, config });

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const pathname = url.pathname;
    const method = req.method ?? "GET";

    if (method === "OPTIONS") {
      setCors(res);
      res.writeHead(204);
      res.end();
      return;
    }

    // Remote MCP Streamable HTTP endpoint
    if (pathname === "/mcp") {
      await handleMcp(req, res);
      return;
    }

    try {
      // Health & public catalog stats
      if (pathname === "/api/health" && method === "GET") {
        const stats = getCatalogStats(database);
        sendJson(res, 200, {
          ok: true,
          service: "twiggy-genie",
          catalog: stats,
          mcp_endpoint: "/mcp",
          genie_engine: config.geminiApiKey ? "gemini" : config.openaiApiKey ? "openai" : "local",
        });
        return;
      }

      if (pathname === "/api/catalog/stats" && method === "GET") {
        sendJson(res, 200, getCatalogStats(database));
        return;
      }

      // Official Evaluation Token endpoint
      if (pathname === "/api/eval/token" && method === "POST") {
        if (config.evalApiKey) {
          const provided = req.headers["x-eval-key"];
          if (provided !== config.evalApiKey) {
            throw new AppError("Invalid or missing x-eval-key header.", {
              status: 401,
              code: "EVAL_KEY_REQUIRED",
            });
          }
        }
        const body = await readJsonBody(req);
        const issued = createEvalTokenForRequest(database, body);
        sendJson(res, 200, {
          ...issued,
          mcp_url: `http://${req.headers.host ?? `${config.host}:${config.port}`}/mcp`,
        });
        return;
      }

      // Public Auth endpoints
      if (pathname === "/api/auth/signup" && method === "POST") {
        const body = await readJsonBody(req);
        const user = createUser(database, body, { isEval: false });
        const token = issueToken(database, user.id, { scope: "user", label: "web-signup" });
        sendJson(res, 201, { user, ...token });
        return;
      }

      if (pathname === "/api/auth/login" && method === "POST") {
        const body = await readJsonBody(req);
        const session = loginUser(database, body);
        sendJson(res, 200, session);
        return;
      }

      if (pathname === "/api/auth/demo" && method === "GET") {
        sendJson(res, 200, {
          accounts: [
            { email: "aarav@twiggy.demo", password: "demo-password-123", name: "Aarav Mehta", diet: "veg", allergens: ["peanut"], budget_inr: 600, city: "Bengaluru" },
            { email: "diya@twiggy.demo", password: "demo-password-123", name: "Diya Jain", diet: "jain", allergens: ["gluten"], budget_inr: 800, city: "Mumbai" },
            { email: "rohan@twiggy.demo", password: "demo-password-123", name: "Rohan Iyer", diet: "nonveg", allergens: ["shellfish"], budget_inr: null, city: "Chennai" },
          ],
        });
        return;
      }

      if (pathname === "/api/auth/logout" && method === "POST") {
        const authHeader = req.headers.authorization;
        if (authHeader) {
          const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
          if (match) revokeToken(database, match[1].trim());
        }
        sendJson(res, 200, { ok: true });
        return;
      }

      // Public or authenticated Restaurant search & menu (if Bearer present, uses user safety profile)
      if (pathname === "/api/restaurants" && method === "GET") {
        let userProfile = null;
        if (req.headers.authorization) {
          const auth = authenticateBearer(database, req.headers.authorization);
          userProfile = getUserById(database, auth.userId);
        }
        const params = queryParamsToObject(url);
        sendJson(res, 200, searchRestaurants(database, userProfile, params));
        return;
      }

      const menuMatch = /^\/api\/restaurants\/([^/]+)\/menu$/.exec(pathname);
      if (menuMatch && method === "GET") {
        let userProfile = null;
        if (req.headers.authorization) {
          const auth = authenticateBearer(database, req.headers.authorization);
          userProfile = getUserById(database, auth.userId);
        }
        const params = queryParamsToObject(url);
        params.restaurant_id = decodeURIComponent(menuMatch[1]);
        sendJson(res, 200, getRestaurantMenu(database, userProfile, params));
        return;
      }

      // All endpoints below require Bearer authentication
      if (pathname.startsWith("/api/")) {
        const auth = authenticateBearer(database, req.headers.authorization);
        const userId = auth.userId;

        if (pathname === "/api/profile" && method === "GET") {
          sendJson(res, 200, { user: getUserById(database, userId) });
          return;
        }

        if (pathname === "/api/profile" && (method === "PATCH" || method === "PUT")) {
          const body = await readJsonBody(req);
          sendJson(res, 200, { user: updateUserProfile(database, userId, body) });
          return;
        }

        // Cart
        if (pathname === "/api/cart" && method === "GET") {
          sendJson(res, 200, viewCart(database, userId));
          return;
        }

        if (pathname === "/api/cart/items" && method === "POST") {
          const body = await readJsonBody(req);
          sendJson(res, 200, addToCart(database, userId, body));
          return;
        }

        const cartItemMatch = /^\/api\/cart\/items\/([^/]+)$/.exec(pathname);
        if (cartItemMatch && method === "PATCH") {
          const body = await readJsonBody(req);
          sendJson(
            res,
            200,
            updateCartItemQuantity(database, userId, decodeURIComponent(cartItemMatch[1]), body.quantity),
          );
          return;
        }
        if (cartItemMatch && method === "DELETE") {
          sendJson(res, 200, removeCartItem(database, userId, decodeURIComponent(cartItemMatch[1])));
          return;
        }
        if (pathname === "/api/cart" && method === "DELETE") {
          sendJson(res, 200, clearCart(database, userId));
          return;
        }

        // Orders
        if (pathname === "/api/orders/preview" && method === "POST") {
          const body = await readJsonBody(req);
          sendJson(res, 200, previewOrder(database, userId, body));
          return;
        }

        if (pathname === "/api/orders" && method === "POST") {
          const body = await readJsonBody(req);
          const order = placeOrder(database, userId, body, { stageSeconds: config.orderStageSeconds });
          sendJson(res, 201, order);
          return;
        }

        if (pathname === "/api/orders" && method === "GET") {
          sendJson(res, 200, {
            orders: listOrders(database, userId, { stageSeconds: config.orderStageSeconds }),
          });
          return;
        }

        const orderMatch = /^\/api\/orders\/([^/]+)$/.exec(pathname);
        if (orderMatch && method === "GET") {
          sendJson(
            res,
            200,
            trackOrder(database, userId, decodeURIComponent(orderMatch[1]), {
              stageSeconds: config.orderStageSeconds,
            }),
          );
          return;
        }

        const cancelMatch = /^\/api\/orders\/([^/]+)\/cancel$/.exec(pathname);
        if (cancelMatch && method === "POST") {
          const body = await readJsonBody(req);
          sendJson(
            res,
            200,
            cancelOrder(database, userId, decodeURIComponent(cancelMatch[1]), body.reason, {
              stageSeconds: config.orderStageSeconds,
            }),
          );
          return;
        }

        // Chat sessions & streaming SSE Genie AI chat
        if (pathname === "/api/chat/sessions" && method === "GET") {
          sendJson(res, 200, { sessions: listChatSessions(database, userId) });
          return;
        }

        const chatHistMatch = /^\/api\/chat\/sessions\/([^/]+)$/.exec(pathname);
        if (chatHistMatch && method === "GET") {
          sendJson(res, 200, getChatHistory(database, userId, decodeURIComponent(chatHistMatch[1])));
          return;
        }

        if (pathname === "/api/chat" && method === "POST") {
          const body = await readJsonBody(req);
          if (!body.message || typeof body.message !== "string") {
            throw new AppError("Message string is required.", { status: 400, code: "EMPTY_MESSAGE" });
          }
          const wantsStream =
            body.stream !== false &&
            String(req.headers.accept ?? "text/event-stream").includes("text/event-stream");

          if (wantsStream) {
            setCors(res);
            res.writeHead(200, {
              "Content-Type": "text/event-stream; charset=utf-8",
              "Cache-Control": "no-cache, no-transform",
              Connection: "keep-alive",
            });
            const emit = (event) => {
              if (!res.writableEnded) {
                res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
              }
            };
            await runGenieTurn({
              database,
              userId,
              sessionId: body.session_id,
              message: body.message,
              config,
              emit,
              streamDelayMs: Number(body.stream_delay_ms ?? 10),
            });
            res.end();
          } else {
            const result = await runGenieTurn({
              database,
              userId,
              sessionId: body.session_id,
              message: body.message,
              config,
              emit: () => {},
              streamDelayMs: 0,
            });
            sendJson(res, 200, result);
          }
          return;
        }

        // Unknown /api route
        sendJson(res, 404, { error: "NOT_FOUND", message: `No API route for ${method} ${pathname}` });
        return;
      }

      // Serve built React frontend SPA if present
      if (tryServeStatic(config.webDistPath, pathname, res)) return;

      sendJson(res, 404, { error: "NOT_FOUND", message: `Not found: ${pathname}` });
    } catch (error) {
      const { status, payload } = toErrorPayload(error);
      if (!res.headersSent) {
        sendJson(res, status, payload);
      } else if (!res.writableEnded) {
        res.write(`event: error\ndata: ${JSON.stringify(payload)}\n\n`);
        res.end();
      }
    }
  });

  server.on("close", () => {
    if (ownsDatabase) database.close();
  });

  return { server, database, config };
}
