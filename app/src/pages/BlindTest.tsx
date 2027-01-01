import { useEffect, useRef } from "react";
import { formatDb } from "../eqmath";

/** A blind A/B in place of the editor: the curve would give away which is which. */
export function BlindTest(p: {
  names: [string, string];
  /** dB each one is turned by to match the other. */
  matchDb: [number, number];
  playing: 0 | 1;
  revealed: boolean;
  /** False: audio is stopped, so nothing can be heard. */
  playingAudio: boolean;
  /** The channel's name when it is muted or all the way down, so neither can be heard. */
  silent: string | null;
  /** Missing: it isn't muted. */
  onUnmute?(): void;
  accent: string;
  onPlay(i: 0 | 1): void;
  onReveal(): void;
  onEnd(keep: 0 | 1 | null): void;
}) {
  const swap = useRef(() => {});
  swap.current = () => p.onPlay(p.playing ? 0 : 1);
  useEffect(() => {
    // Space swaps from anywhere on the page, the two cards included. On any other button it clicks that button.
    const key = (e: KeyboardEvent) => {
      const at = (e.target as HTMLElement).closest("button, input, select, textarea");
      if (e.key !== " " || (at && !at.matches(".blind-choice"))) return;
      e.preventDefault();
      swap.current();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  const turned = (db: number) => (db < -0.05 ? `turned down ${formatDb(-db).replace(/^\+/, "")} to match` : "at its own level");
  return (
    <div className="page blind" style={{ "--accent": p.accent } as React.CSSProperties}>
      <section className="blind-panel" aria-label="Blind comparison">
        <div className="blind-choices" role="radiogroup" aria-label="Playing">
          {([0, 1] as const).map((i) => (
            <button key={i} role="radio" aria-checked={p.playing === i} className="blind-choice" onClick={() => p.onPlay(i)}>
              <span className="blind-number">{i + 1}</span>
              <span className="blind-name">{p.revealed ? p.names[i] : p.playing !== i ? "\u00a0" : p.silent || !p.playingAudio ? "No sound" : "Playing"}</span>
              {p.revealed && <span className="blind-detail">{turned(p.matchDb[i])}</span>}
            </button>
          ))}
        </div>
        <button className="button button-primary blind-swap" autoFocus onClick={() => swap.current()}>
          Swap to {p.playing ? 1 : 2}
          <kbd>Space</kbd>
        </button>
        <p className="hint">
          {p.playingAudio && p.silent ? (
            p.onUnmute ? (
              <>
                {p.silent} is muted, so neither one can be heard.{" "}
                <button className="link" onClick={p.onUnmute}>
                  Unmute it
                </button>
              </>
            ) : (
              `${p.silent} is turned all the way down in the Mixer, so neither one can be heard.`
            )
          ) : p.playingAudio
            ? "Both play at the same loudness. Listen to the same passage on each and pick the one you'd keep."
            : "Audio is stopped, so neither one can be heard. Start it in Devices."}
        </p>
        <div className="actions">
          <button className="button" onClick={() => p.onEnd(0)}>
            Keep 1
          </button>
          <button className="button" onClick={() => p.onEnd(1)}>
            Keep 2
          </button>
          <button className="button" onClick={() => p.onEnd(null)}>
            Keep neither
          </button>
          {!p.revealed && (
            <button className="button button-quiet" onClick={p.onReveal}>
              Show names
            </button>
          )}
        </div>
        <p className="hint">Keeping one loads it at its own level and shows you which it was. Keeping neither puts your sound back.</p>
      </section>
    </div>
  );
}
