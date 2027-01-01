import type { LogEntry } from "../api";

export function Log(p: { entries: (LogEntry & { time: string })[]; onOpenFolder(): void; onBack(): void }) {
  const problems = p.entries.filter((e) => e.level !== "info").length;
  return (
    <div className="page page-wide">
      <div className="actions actions-top">
        <p className="hint">
          {p.entries.length === 0
            ? "Nothing logged yet. Engine events show up here as they happen."
            : problems === 0
              ? "No glitches or errors since the app started."
              : `${problems} ${problems === 1 ? "problem" : "problems"} since the app started. The full history is in the log files.`}
        </p>
        <span className="actions-end">
          <button className="button button-quiet" onClick={p.onBack}>
            Back to Settings
          </button>
          <button className="button" onClick={p.onOpenFolder}>
            Open log folder
          </button>
        </span>
      </div>
      {p.entries.length > 0 && (
        <ol className="group log">
          {p.entries.map((e, i) => (
            <li key={i} className={`log-line is-${e.level}`}>
              <time>{e.time}</time>
              <span>{e.message}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
