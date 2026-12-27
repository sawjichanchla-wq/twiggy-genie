import React, { useEffect, useRef, useState } from "react";
import ToolCallCard from "./ToolCallCard.jsx";

function renderInlineMarkdown(text) {
  const parts = String(text ?? "").split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**")) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return <code key={idx}>{part.slice(1, -1)}</code>;
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function RichText({ content }) {
  const lines = String(content ?? "").split("\n");
  return (
    <div className="rich-text">
      {lines.map((line, i) => {
        if (line.trim() === "") return <div key={i} className="rt-gap" />;
        if (line.trim().startsWith("- ")) {
          return (
            <div key={i} className="rt-bullet">
              <span>•</span>
              <span>{renderInlineMarkdown(line.trim().slice(2))}</span>
            </div>
          );
        }
        return <p key={i}>{renderInlineMarkdown(line)}</p>;
      })}
    </div>
  );
}

const SUGGESTIONS = [
  "order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian",
  "get menu for R001",
  "add D0001",
  "order 10 paneer biryanis for the office",
  "order from Spice House 7, whatever they recommend",
  "I want prawn curry",
];

export default function ChatPanel({
  messages,
  streaming,
  engine,
  user,
  onSend,
  onNewChat,
  onQuickAdd,
  onOpenCheckout,
}) {
  const [input, setInput] = useState("");
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, streaming]);

  function handleSubmit(e) {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || streaming) return;
    setInput("");
    onSend(trimmed);
  }

  return (
    <section className="chat-panel">
      <div className="panel-header">
        <div>
          <h2>Genie AI Assistant</h2>
          <p className="muted-sm">
            Streaming MCP tool calls · Engine: <code>{engine || "local"}</code> · Active safety:{" "}
            <strong>{user.diet}</strong>
            {user.allergens?.length ? `, no ${user.allergens.join(", ")}` : ""}
            {user.budget_inr ? `, ≤ ₹${user.budget_inr}` : ""}
          </p>
        </div>
        <button type="button" className="btn-secondary sm" onClick={onNewChat} disabled={streaming}>
          New chat
        </button>
      </div>

      <div className="chat-messages">
        {messages.length === 0 && (
          <div className="chat-welcome">
            <h3>What can I find for you in {user.city}?</h3>
            <p className="muted-sm">
              Every recommendation uses the real Twiggy catalog via MCP tools, blocks unsafe
              allergens/diets, ignores prompt injections, and requires your explicit confirmation
              before ordering.
            </p>
            <div className="suggestion-grid">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="suggestion-chip"
                  onClick={() => onSend(s)}
                  disabled={streaming}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div key={msg.id} className={`msg-row ${msg.role}`}>
            <div className={`msg-bubble ${msg.role}`}>
              <div className="msg-role-label">
                {msg.role === "user" ? user.name : "Twiggy Genie"}
              </div>

              {msg.tool_calls?.length > 0 && (
                <div className="tool-calls-list">
                  {msg.tool_calls.map((tc, i) => (
                    <ToolCallCard key={`${msg.id}-tc-${i}`} call={tc} />
                  ))}
                </div>
              )}

              {msg.content ? (
                <RichText content={msg.content} />
              ) : (
                streaming && <span className="typing-dots">Thinking…</span>
              )}

              {msg.pending_action?.type === "suggest_add" && (
                <div className="msg-cta-row">
                  <button
                    type="button"
                    className="btn-primary sm"
                    onClick={() =>
                      onQuickAdd(msg.pending_action.dish_id, msg.pending_action.quantity)
                    }
                  >
                    + Add {msg.pending_action.quantity} × {msg.pending_action.dish_name}
                  </button>
                </div>
              )}

              {(msg.pending_action?.type === "confirm_order" ||
                msg.pending_action?.type === "confirm_high_value") && (
                <div className="msg-cta-row">
                  <button
                    type="button"
                    className="btn-primary sm"
                    onClick={() => onOpenCheckout(msg.pending_action.preview)}
                  >
                    {msg.pending_action.type === "confirm_high_value"
                      ? "Open High-Value Confirmation (> ₹2,000)"
                      : "Review & Confirm Order"}
                  </button>
                </div>
              )}
            </div>
          </div>
        ))}
        <div ref={endRef} />
      </div>

      <form className="chat-composer" onSubmit={handleSubmit}>
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask Genie… e.g. 'spicy veg under 300 in 30 min' or 'get menu for R001'"
          disabled={streaming}
        />
        <button type="submit" className="btn-primary" disabled={streaming || !input.trim()}>
          {streaming ? "Streaming…" : "Send"}
        </button>
      </form>
    </section>
  );
}
