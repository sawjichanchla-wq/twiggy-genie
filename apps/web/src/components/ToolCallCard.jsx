import React, { useState } from "react";

export default function ToolCallCard({ call }) {
  const [expanded, setExpanded] = useState(false);
  const statusClass = call.pending
    ? "tool-badge pending"
    : call.isError
      ? "tool-badge error"
      : "tool-badge ok";
  const statusLabel = call.pending ? "running…" : call.isError ? "blocked" : "ok";

  return (
    <div className={`tool-card ${call.isError ? "is-error" : ""}`}>
      <button
        type="button"
        className="tool-card-header"
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className="tool-icon">⚙</span>
        <code className="tool-name">{call.name}</code>
        <span className="tool-args-preview">
          {Object.keys(call.arguments ?? {}).length > 0
            ? JSON.stringify(call.arguments)
            : "{}"}
        </span>
        <span className={statusClass}>{statusLabel}</span>
        <span className="tool-caret">{expanded ? "▾" : "▸"}</span>
      </button>

      {expanded && (
        <div className="tool-card-body">
          <div className="tool-section">
            <span className="tool-label">Arguments</span>
            <pre>{JSON.stringify(call.arguments ?? {}, null, 2)}</pre>
          </div>
          {!call.pending && (
            <div className="tool-section">
              <span className="tool-label">Result</span>
              <pre>{JSON.stringify(call.result ?? null, null, 2)}</pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
