import { newId } from "../auth/tokens.js";
import { getUserById } from "../commerce/users.js";
import { runGeminiAgent, runOpenAiAgent } from "./llm-adapter.js";
import { runLocalGeniePlanner } from "./local-planner.js";

function getOrCreateSession(database, userId, sessionId, titleHint) {
  if (sessionId) {
    const existing = database
      .prepare("SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?")
      .get(sessionId, userId);
    if (existing) return existing;
  }
  const id = sessionId || newId("chat");
  const now = new Date().toISOString();
  const title = String(titleHint || "New Genie Chat").slice(0, 60);
  database
    .prepare(
      `INSERT INTO chat_sessions (id, user_id, title, context_json, created_at, updated_at)
       VALUES (?, ?, ?, '{}', ?, ?)`,
    )
    .run(id, userId, title, now, now);
  return database.prepare("SELECT * FROM chat_sessions WHERE id = ?").get(id);
}

export function listChatSessions(database, userId) {
  return database
    .prepare("SELECT id, title, created_at, updated_at FROM chat_sessions WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20")
    .all(userId);
}

export function getChatHistory(database, userId, sessionId) {
  const session = database
    .prepare("SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?")
    .get(sessionId, userId);
  if (!session) return { session: null, messages: [] };
  const rows = database
    .prepare("SELECT * FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC")
    .all(sessionId);
  return {
    session: { id: session.id, title: session.title, created_at: session.created_at, updated_at: session.updated_at },
    messages: rows.map((r) => ({
      id: r.id,
      role: r.role,
      content: r.content,
      tool_calls: JSON.parse(r.tool_calls_json ?? "[]"),
      pending_action: r.pending_action_json ? JSON.parse(r.pending_action_json) : null,
      created_at: r.created_at,
    })),
  };
}

function chooseEngine(config) {
  const pref = String(config.genieEngine ?? "auto").toLowerCase();
  if (pref === "local") return "local";
  if (pref === "gemini" && config.geminiApiKey) return "gemini";
  if (pref === "openai" && config.openaiApiKey) return "openai";
  if (config.geminiApiKey) return "gemini";
  if (config.openaiApiKey) return "openai";
  return "local";
}

function chunkText(text) {
  const words = text.split(/(\s+)/);
  const chunks = [];
  let buf = "";
  for (const w of words) {
    buf += w;
    if (buf.length >= 28) {
      chunks.push(buf);
      buf = "";
    }
  }
  if (buf) chunks.push(buf);
  return chunks;
}

export async function runGenieTurn({
  database,
  userId,
  sessionId,
  message,
  config,
  emit = () => {},
  streamDelayMs = 0,
}) {
  const userProfile = getUserById(database, userId);
  const session = getOrCreateSession(database, userId, sessionId, message);
  const historyRows = database
    .prepare("SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC")
    .all(session.id);

  let sessionContext = {};
  try {
    sessionContext = JSON.parse(session.context_json ?? "{}");
  } catch {
    sessionContext = {};
  }

  const now = new Date().toISOString();
  database
    .prepare(
      `INSERT INTO chat_messages (id, session_id, role, content, tool_calls_json, pending_action_json, created_at)
       VALUES (?, ?, 'user', ?, '[]', NULL, ?)`,
    )
    .run(newId("msg"), session.id, String(message ?? ""), now);

  emit({ type: "session", session_id: session.id });

  const engine = chooseEngine(config);
  emit({ type: "meta", engine });

  let outcome;
  if (engine === "gemini") {
    try {
      outcome = await runGeminiAgent({
        database,
        userProfile,
        history: historyRows,
        message,
        config,
        emit,
      });
    } catch (err) {
      emit({ type: "warning", message: `Gemini unavailable, falling back to local safe planner: ${err.message}` });
      outcome = runLocalGeniePlanner({ database, userProfile, message, sessionContext, config, emit });
    }
  } else if (engine === "openai") {
    try {
      outcome = await runOpenAiAgent({
        database,
        userProfile,
        history: historyRows,
        message,
        config,
        emit,
      });
    } catch (err) {
      emit({ type: "warning", message: `OpenAI unavailable, falling back to local safe planner: ${err.message}` });
      outcome = runLocalGeniePlanner({ database, userProfile, message, sessionContext, config, emit });
    }
  } else {
    outcome = runLocalGeniePlanner({ database, userProfile, message, sessionContext, config, emit });
  }

  // Stream assistant response tokens
  for (const delta of chunkText(outcome.text)) {
    emit({ type: "token", delta });
    if (streamDelayMs > 0) {
      await new Promise((r) => setTimeout(r, streamDelayMs));
    }
  }

  const assistantMsgId = newId("msg");
  const doneAt = new Date().toISOString();
  database
    .prepare(
      `INSERT INTO chat_messages (id, session_id, role, content, tool_calls_json, pending_action_json, created_at)
       VALUES (?, ?, 'assistant', ?, ?, ?, ?)`,
    )
    .run(
      assistantMsgId,
      session.id,
      outcome.text,
      JSON.stringify(outcome.toolCalls ?? []),
      outcome.pendingAction ? JSON.stringify(outcome.pendingAction) : null,
      doneAt,
    );

  database
    .prepare("UPDATE chat_sessions SET context_json = ?, updated_at = ? WHERE id = ?")
    .run(JSON.stringify(outcome.context ?? sessionContext), doneAt, session.id);

  const payload = {
    session_id: session.id,
    message_id: assistantMsgId,
    engine,
    text: outcome.text,
    tool_calls: outcome.toolCalls ?? [],
    pending_action: outcome.pendingAction ?? null,
    meta: outcome.meta ?? {},
  };
  emit({ type: "done", ...payload });
  return payload;
}
