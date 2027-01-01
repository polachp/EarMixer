import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Preset } from "../api";
import { formatPreset } from "../eqmath";
import type { NamedPreset } from "../store";
import { BIN } from "./common";
import { InfoTip } from "./InfoTip";

/** Undo and Redo in the toolbar, as in HeadShift, and their keys. Null: there is nothing to take back or do again. */
export function UndoRedo(p: { onUndo: (() => void) | null; onRedo: (() => void) | null }) {
  const now = useRef(p);
  now.current = p;
  useEffect(() => {
    // Anywhere on the page, except where text is typed that has an undo of its own.
    const key = (e: KeyboardEvent) => {
      const letter = e.key.toLowerCase();
      if (!e.ctrlKey || e.altKey || !(letter === "z" || (letter === "y" && !e.shiftKey)) || (e.target as HTMLElement).closest(".text")) return;
      e.preventDefault();
      (letter === "y" || e.shiftKey ? now.current.onRedo : now.current.onUndo)?.();
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  return (
    <div className="undo-redo">
      <button className="button" disabled={!p.onUndo} onClick={() => p.onUndo?.()} aria-label="Undo" title="Undo (Ctrl+Z)">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 3l-3 3 3 3M2.5 6H10a3.5 3.5 0 0 1 0 7H7" /></svg>
      </button>
      <button className="button" disabled={!p.onRedo} onClick={() => p.onRedo?.()} aria-label="Redo" title="Redo (Ctrl+Y)">
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 3l3 3-3 3M13.5 6H6a3.5 3.5 0 0 0 0 7h3" /></svg>
      </button>
    </div>
  );
}

/** The unsaved changes to a preset, left of its menu in the toolbar. */
export function Unsaved(p: { /** Null, as onRevert: there is no preset to compare with. */ count: number | null; /** A preset of the user's own: Save writes into it. Else it makes a new one and opens the menu at its name. */ own: boolean; onRevert: (() => void) | null; onSave(): void }) {
  return (
    <div className="unsaved" role="group" aria-label="Unsaved changes">
      <span className="unsaved-count">
        {p.count}
        <span className="unsaved-word">{p.count === null ? "Unsaved" : " unsaved"}</span>
      </span>
      {p.onRevert && (
        <button className="link link-quiet" onClick={p.onRevert}>
          Revert
        </button>
      )}
      <button className="button" onClick={p.onSave} title={p.own ? undefined : "Save as a new preset"}>
        Save
      </button>
    </div>
  );
}

/**
 * A channel's presets or the mic's, opened from its toolbar: pick, duplicate, rename and delete one, make a new one of the current sound, import, copy.
 * A popover rather than a page, so choosing a sound never takes you away from the curve it changes.
 */
export function PresetPicker(p: {
  /** The channel it belongs to, or the mic. */
  label: string;
  /** In a Mixer strip: a plain button there, and a menu that floats over the strips. */
  strip: boolean;
  open: boolean;
  onOpen(open: boolean): void;
  /** The preset whose name is a field right now. */
  naming: string | null;
  onNaming(name: string | null): void;
  /** With Flat, first. */
  builtin: NamedPreset[];
  /** Brings the deleted built-in presets back. Null: none is missing. */
  onRestore: (() => void) | null;
  library: NamedPreset[];
  /** The names with unsaved changes, loaded now or waiting. */
  unsaved: string[];
  /** Unsaved sounds without a preset: an agent's curve, or one whose preset was deleted. */
  loose: NamedPreset[];
  /** How many copies earlier versions made by themselves (`isOldCopy`) can go, and doing it. */
  oldCopies: number;
  onTidy(): void;
  current: string;
  sound: Preset;
  onLoad(named: NamedPreset): void;
  /** Resolves to what to tell the person about filters that were left out, or null. */
  onImport(name: string, text: string): Promise<string | null>;
  /** Saves the unsaved changes into the preset of the user's own they belong to. */
  onSave(): void;
  /** The current sound as a new preset. Like `onDuplicate`, it asks for the name next. */
  onNew(): void;
  onDuplicate(named: NamedPreset): void;
  /** Why it can't have that name, or null: it has it. */
  onRename(from: string, to: string): string | null;
  onDelete(name: string): void;
  /** The preset just deleted. `onLost(true)` brings it back, `onLost(false)` lets it go. */
  lost: { text: string } | null;
  onLost(back: boolean): void;
  /** What only a channel's presets can do. Left out for the mic. */
  channel?: {
    onDevices(): void;
    /** The output that is playing and the preset this channel loads whenever it plays. Null: audio is stopped. */
    device: { name: string; rule: string | null } | null;
    onRule(name: string | null): void;
    /** The apps on this channel: the open ones (null: audio is stopped), and app and preset of each rule. */
    apps: { open: string[] | null; rules: [app: string, preset: string][] };
    onAppRule(app: string, name: string | null): void;
    onCompare(a: NamedPreset, b: NamedPreset): void;
  };
}) {
  const { channel } = p;
  const all: NamedPreset[] = [...p.builtin, ...p.library];
  const firstPick = all.find((n) => n.name === p.current.replace(/ \(edited\)$/, ""))?.name ?? "Flat";
  const [pair, setPair] = useState<[string, string]>([firstPick, all.find((n) => n.name !== firstPick)?.name ?? firstPick]);
  useEffect(() => setPair([firstPick, all.find((n) => n.name !== firstPick)?.name ?? firstPick]), [p.open, p.library, p.builtin.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const [nameError, setNameError] = useState<string | null>(null);
  useEffect(() => setNameError(null), [p.naming]);
  useEffect(() => void box.current?.querySelector(".name-error")?.scrollIntoView({ block: "nearest" }), [nameError]);
  const [error, setError] = useState<string>();
  const errorNote = useRef<HTMLParagraphElement>(null);
  // It stands last in a menu that scrolls, below the fold otherwise.
  useEffect(() => void errorNote.current?.scrollIntoView({ block: "nearest" }), [error]);
  const [copied, setCopied] = useState(false);
  const [app, setApp] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // In the Mixer it hangs from a narrow strip that scrolls and clips, so it is placed on the window instead.
  useLayoutEffect(() => {
    if (!p.open || !p.strip) return;
    const place = () => {
      const from = trigger.current!.getBoundingClientRect();
      const style = box.current!.style;
      style.left = `${Math.max(12, Math.min(from.left, window.innerWidth - box.current!.offsetWidth - 12))}px`;
      style.top = `${from.bottom + 6}px`;
      style.maxHeight = `${window.innerHeight - from.bottom - 18}px`;
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [p.open, p.strip]);
  const close = (refocus = true) => {
    p.onOpen(false);
    p.onLost(false);
    if (refocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!p.open) return;
    setError(undefined);
    [".preset-name", ".preset-row.is-current", ".preset-row"].map((s) => box.current?.querySelector<HTMLElement>(s)).find(Boolean)?.focus();
    const outside = (e: PointerEvent) => {
      if (box.current?.contains(e.target as Node)) return;
      box.current?.querySelector<HTMLElement>(".preset-name")?.blur(); // a name typed so far counts, also when the menu goes
      if (!trigger.current?.contains(e.target as Node)) close(false);
    };
    // In an open list of a select it closes that list only.
    const key = (e: KeyboardEvent) => e.key === "Escape" && !(e.target instanceof HTMLOptionElement) && close();
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key);
    };
  }, [p.open]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Focuses a preset's row, once the list has been drawn anew. */
  const toRow = (name: string) => setTimeout(() => [...(box.current?.querySelectorAll<HTMLElement>(".preset-row") ?? [])].find((e) => e.dataset.name === name)?.focus());
  /** `refocus`: by Enter, so the keys go on in its row. */
  const rename = (from: string, typed: string, refocus = false) => {
    const to = typed.trim();
    const problem = to === from ? null : p.onRename(from, to);
    setNameError(problem);
    if (problem) return;
    p.onNaming(null);
    if (refocus) toRow(to);
  };
  const base = p.current.replace(/ \(edited\)$/, "");
  const editedOwn = p.current !== base && p.library.some((n) => n.name === base);
  const flat = p.current === "Flat";
  /** What is loaded is a preset as it was saved, so a rule can name it. */
  const saved = p.current === base && (flat || [...p.builtin, ...p.library].some((n) => n.name === base));
  // A channel's are named by the channel they are meant for, and Flat is for all. The mic's are one group.
  const groups = channel ? [{ title: "Every channel", list: p.builtin.filter((n) => n.name === "Flat") }, ...["Game", "Media", "Chat"].map((title) => ({ title, list: p.builtin.filter((n) => n.name.startsWith(`${title} `)) }))].filter((g) => g.list.length > 0) : [{ title: "Built in", list: p.builtin }];
  const addable = (channel?.apps.open ?? []).filter((name) => !channel!.apps.rules.some(([ruled, preset]) => ruled === name && preset === base));
  const dot = (name: string) => p.unsaved.includes(name) && <i className="unsaved-dot" aria-hidden="true" />;
  /** `kind`: a loose one is unsaved changes without a preset. They can only be deleted, unless they are what plays. */
  const row = (named: NamedPreset, kind: "builtin" | "own" | "loose") => {
    const { name } = named;
    const current = base === name;
    if (kind === "own" && p.naming === name)
      return (
        <li key={name} className="preset-item">
          <input
            className="text preset-name"
            aria-label={`Name of ${name}`}
            aria-invalid={!!nameError}
            maxLength={60}
            defaultValue={name}
            autoFocus
            onFocus={(e) => e.target.select()}
            onBlur={(e) => rename(name, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") rename(name, e.currentTarget.value, true);
              if (e.key !== "Escape") return;
              e.stopPropagation(); // the menu stays open
              p.onNaming(null);
              toRow(name);
            }}
          />
          {nameError && <p className="name-error" role="alert">{nameError}</p>}
        </li>
      );
    const icon = (what: string, path: string, onClick: () => void) => (
      <button className={`icon-button${what === "Delete" ? " is-danger" : ""}`} onClick={onClick} aria-label={`${what} ${name}`} title={what}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d={path} /></svg>
      </button>
    );
    return (
      <li key={name} className={`preset-item is-${kind}`}>
        <button
          className={`preset-row${current ? " is-current" : ""}`}
          data-name={name}
          aria-current={current || undefined}
          onClick={() => {
            p.onLoad(named);
            close();
          }}
        >
          <span className="row-title">{dot(name)}{name}</span>
          <span className="row-detail">{p.unsaved.includes(name) ? "unsaved" : named.about}</span>
        </button>
        {!(kind === "loose" && current) && (
          <span className="preset-actions">
            {kind !== "loose" && icon("Duplicate", "M7 5.5h5a1.5 1.5 0 0 1 1.5 1.5v5a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 12V7A1.5 1.5 0 0 1 7 5.5zM10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2", () => p.onDuplicate(named))}
            {kind === "own" && icon("Rename", "M10.8 2.8l2.4 2.4L5.5 13l-3 .5.6-3z", () => p.onNaming(name))}
            {name !== "Flat" && icon("Delete", BIN, () => p.onDelete(name))}
          </span>
        )}
      </li>
    );
  };

  return (
    <div className={`picker-anchor${p.strip ? " is-strip" : ""}`}>
      <button ref={trigger} className="button preset-trigger" aria-label={p.strip ? `Preset for ${p.label}: ${p.current}` : undefined} aria-haspopup="dialog" aria-expanded={p.open} onClick={() => p.onOpen(!p.open)}>
        {!p.strip && <span className="preset-trigger-label">Preset</span>}
        {/* On a page the unsaved bar beside it says that it is edited (Unsaved). */}
        <span className="preset-trigger-name">{p.strip ? p.current : base}</span>
        <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </button>
      {p.open && (
        // Tabbing out closes it: left open it would cover the page the keyboard is now on.
        <div ref={box} className="popover" role="dialog" aria-label={`Presets for ${p.label}`} onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== trigger.current && close(false)}>
          {groups.map((g, i) => (
            <Fragment key={g.title}>
              <h3 className="cap">
                {g.title}
                {/* At the top, for all groups. */}
                {i === 0 && p.onRestore && (
                  <button className="link link-quiet" onClick={() => (p.onRestore!(), toRow(channel ? "Game Footsteps" : "Flat"))}>
                    Restore built-in presets
                  </button>
                )}
              </h3>
              <ul className="preset-list">{g.list.map((named) => row(named, "builtin"))}</ul>
            </Fragment>
          ))}
          <h3 className="cap">
            Yours
            {p.oldCopies > 0 && (
              <button className="link link-quiet" onClick={p.onTidy} title="Earlier versions added them by themselves. Their names end in “(unsaved)” or “(before ...)”.">
                Remove {p.oldCopies} old {p.oldCopies === 1 ? "copy" : "copies"}
              </button>
            )}
          </h3>
          {p.library.length + p.loose.length > 0 ? <ul className="preset-list">{p.library.map((named) => row(named, "own"))}{p.loose.map((named) => row(named, "loose"))}</ul> : <p className="hint">Nothing saved yet.</p>}
          {p.lost && (
            <p className="preset-lost" role="status">
              <span title={p.lost.text}>{p.lost.text}</span>
              <button key={p.lost.text} className="link" autoFocus onClick={() => (p.onLost(true), trigger.current?.focus())}>
                Undo
              </button>
            </p>
          )}
          {editedOwn && (
            <button className="button" onClick={p.onSave}>
              Save changes to “{base}”
            </button>
          )}
          <div className="preset-foot">
            <button className="preset-row preset-new" onClick={p.onNew}>
              <span aria-hidden="true">+</span>New preset from {channel ? "this sound" : "this EQ"}
            </button>
          </div>
          {!channel && <p className="hint">Only the EQ. Volume, noise removal, pitch and the compressor stay as they are.</p>}
          {channel && (
          <>
          <h3 className="cap">
            <InfoTip text="When an app opens">Closing the app brings back the sound {p.label} had before.</InfoTip>
          </h3>
          {channel.apps.rules.length > 0 && (
            <ul className="app-rules">
              {channel.apps.rules.map(([app, preset]) => (
                <li key={app}>
                  <span className="row-title" title={app}>{app}</span>
                  <span className="row-detail" title={preset}>loads {preset}</span>
                  <button type="button" className="icon-button is-danger" onClick={() => channel.onAppRule(app, null)} aria-label={`Stop loading ${preset} for ${app}`} title="Stop loading it">
                    <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {addable.length > 0 && saved && (
            <form
              className="app-rule-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (addable.includes(app)) channel.onAppRule(app, base);
                setApp("");
              }}
            >
              <select aria-label={`App that loads ${base}`} value={addable.includes(app) ? app : ""} onChange={(e) => setApp(e.target.value)}>
                <option value="" disabled>
                  Choose an app
                </option>
                {addable.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <button className="button" disabled={!addable.includes(app)}>
                Load {base}
              </button>
            </form>
          )}
          {!(saved && channel.apps.open && (addable.length > 0 || channel.apps.rules.length > 0)) && (
            <p className="hint">
              {!saved
                ? "Save this sound as a preset first: an app loads a saved preset."
                : !channel.apps.open
                  ? "Start audio to pick an app."
                  : `Open the game first. Apps on ${p.label} show up here once they make sound.`}
            </p>
          )}
          <h3 className="cap">
            <InfoTip text="On this device">To give another device its own preset, press Play here on it in Devices, then come back.</InfoTip>
          </h3>
          {!channel.device ? (
            <p className="hint">Start audio to give the device it plays on a preset of its own.</p>
          ) : (
            (() => {
              const on = channel.device.rule === base;
              return (
                <>
                  <label className={`device-rule${!saved && !on ? " is-disabled" : ""}`}>
                    <span className="row-title">
                      Load {base} whenever {channel.device.name} plays
                    </span>
                    <input type="checkbox" role="switch" className="switch" checked={on} disabled={!saved && !on} onChange={(e) => channel.onRule(e.target.checked ? base : null)} />
                  </label>
                  {channel.device.rule && !on ? (
                    <p className="hint">
                      {channel.device.name} loads {channel.device.rule} now. Switching this on replaces it, or{" "}
                      <button className="link" onClick={() => channel.onRule(null)}>
                        stop loading it
                      </button>
                      .
                    </p>
                  ) : (
                    !saved && <p className="hint">{on ? "Your edit stays until another preset loads." : "Save this sound as a preset first: a device loads a saved preset."}</p>
                  )}
                </>
              );
            })()
          )}
          <details className="fold">
            <summary>Compare two presets blind</summary>
          <form
            className="compare-form"
            onSubmit={(e) => {
              e.preventDefault();
              const [a, b] = pair.map((n) => all.find((x) => x.name === n));
              if (a && b && a !== b) channel.onCompare(a, b);
            }}
          >
            {[0, 1].map((i) => (
              <select key={i} aria-label={i ? "Second preset" : "First preset"} value={pair[i]} onChange={(e) => setPair(i ? [pair[0], e.target.value] : [e.target.value, pair[1]])}>
                {all.map((n) => (
                  <option key={n.name}>{n.name}</option>
                ))}
              </select>
            ))}
            <button className="button" disabled={pair[0] === pair[1]}>
              Start
            </button>
          </form>
          {p.current.endsWith(" (edited)") && <p className="hint">Your unsaved edit isn't in these lists. Save it above to compare it.</p>}
          <p className="hint">Plays the two as 1 and 2 in a random order, at the same loudness, so the louder one can't win by being louder. Only the EQ is compared: the compressor stays as it is until you keep one.</p>
          </details>
          </>
          )}
          <details className="fold">
            <summary>Import or copy</summary>
          <div className="popover-actions">
            <label className="button">
              Import file
              <input
                type="file"
                accept=".txt,text/plain"
                className="visually-hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = ""; // so picking the same file again still fires
                  if (!file) return;
                  setError(undefined);
                  file.text().then((text) => p.onImport(file.name.replace(/(\s*ParametricEQ)?\.txt$/i, ""), text)).then((skipped) => (skipped ? setError(skipped) : close()), (err) => setError(String(err.message ?? err)));
                }}
              />
            </label>
            <button
              className="button"
              onClick={() => navigator.clipboard.writeText(formatPreset(p.sound)).then(() => (setCopied(true), setTimeout(() => setCopied(false), 2000)), (err) => setError(String(err.message ?? err)))}
            >
              {copied ? "Copied" : "Copy as text"}
            </button>
          </div>
          <p className="hint">
            Files and text in Equalizer APO format, the one Peace and AutoEq use.{channel && " It holds the EQ, not the compressor."}
            {channel && (
              <>
                {" "}
                Your headphones' own correction lives in{" "}
                <button
                  className="link"
                  onClick={() => {
                    close(false);
                    channel.onDevices();
                  }}
                >
                  Devices
                </button>
                .
              </>
            )}
          </p>
          </details>
          {error && <p className="notice" role="status" ref={errorNote}>{error}</p>}
        </div>
      )}
    </div>
  );
}
