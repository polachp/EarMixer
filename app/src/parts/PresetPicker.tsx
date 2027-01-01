import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Preset } from "../api";
import { formatPreset } from "../eqmath";
import { baseName, isMeantFor } from "../store";
import type { NamedPreset } from "../store";
import { usePopover } from "./common";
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

/** The unsaved changes to the preset that is loaded, in the toolbar. */
export function Unsaved(p: { /** Null, as onRevert: there is no preset to compare with. */ count: number | null; /** A preset of the user's own: Save writes into it. Else it makes a new one and opens the library at its name. */ own: boolean; onRevert: (() => void) | null; onSave(): void }) {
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

/** What can be done with one preset in the library, behind one button. */
function RowMenu(p: { name: string; actions: [what: string, run: () => void][] }) {
  const [open, setOpen] = useState(false);
  const { box, trigger, done } = usePopover(open, () => setOpen(false));
  useEffect(() => void (open && box.current?.scrollIntoView({ block: "nearest" })), [open, box]);
  return (
    <span onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <button ref={trigger} className="icon-button preset-more" aria-label={`More for ${p.name}`} aria-expanded={open} title="More" onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8h.01M8 8h.01M12.5 8h.01" /></svg>
      </button>
      {open && (
        <div ref={box} className="graph-menu row-menu" role="group" aria-label={p.name}>
          {p.actions.map(([what, run]) => (
            <button key={what} aria-label={`${what} ${p.name}`} onClick={() => (done(), run())}>
              {what}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/**
 * A channel's presets or the mic's. On its page a bar of the favourites over the graph, in a Mixer strip a button with a
 * menu of them; "All presets" in both opens the library: pick, star, duplicate, rename and delete one, make a new one of
 * the current sound, import, copy. A popover rather than a page, so choosing a sound never takes you away from the curve it changes.
 */
export function PresetPicker(p: {
  /** The channel it belongs to, or "mic". */
  channelKey: string;
  label: string;
  /** In a Mixer strip. */
  strip: boolean;
  /** The names with a star. */
  favourites: string[];
  onFavourite(name: string, on: boolean): void;
  /** A preset's name as this channel shows it (`nameIn`). */
  shown(name: string): string;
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
  const { channel, shown } = p;
  // A strip's button opens the favourites first. A name is only ever typed in the library.
  const [all, setAll] = useState(false);
  useEffect(() => setAll(false), [p.open]);
  const inLibrary = !p.strip || all || p.naming !== null;
  const presets: NamedPreset[] = [...p.builtin, ...p.library];
  const base = baseName(p.current);
  const firstPick = presets.find((n) => n.name === base)?.name ?? "Flat";
  const [pair, setPair] = useState<[string, string]>([firstPick, presets.find((n) => n.name !== firstPick)?.name ?? firstPick]);
  useEffect(() => setPair([firstPick, presets.find((n) => n.name !== firstPick)?.name ?? firstPick]), [p.open, p.library, p.builtin.length]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // The toolbar's Save and "Choose a preset" open it too, with its button out of sight on the Mic page.
  useLayoutEffect(() => void (p.open && trigger.current!.scrollIntoView({ block: "nearest" })), [p.open]);
  // What it hangs from scrolls and clips, so it is placed on the window instead. After every render: a new favourite can move the button.
  useLayoutEffect(() => {
    if (!p.open) return;
    const place = () => {
      const from = trigger.current!.getBoundingClientRect();
      const style = box.current!.style;
      const [above, below] = [from.top - 18, window.innerHeight - from.bottom - 18];
      const up = below < 300 && above > below;
      style.left = `${Math.max(12, Math.min(from.left, window.innerWidth - box.current!.offsetWidth - 12))}px`;
      style.top = up ? "auto" : `${from.bottom + 6}px`;
      style.bottom = up ? `${window.innerHeight - from.top + 6}px` : "auto";
      style.maxHeight = `${up ? above : below}px`;
    };
    const scrolled = (e: Event) => box.current!.contains(e.target as Node) || place();
    place();
    window.addEventListener("resize", place);
    document.addEventListener("scroll", scrolled, true);
    return () => {
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", scrolled, true);
    };
  });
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
  }, [p.open, inLibrary]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const editedOwn = p.current !== base && p.library.some((n) => n.name === base);
  /** What is loaded is a preset as it was saved, so a rule can name it. */
  const saved = p.current === base && presets.some((n) => n.name === base);
  const meant = p.builtin.filter((n) => n.name !== "Flat" && isMeantFor(p.channelKey, n.name));
  const own = [...meant, ...p.builtin.filter((n) => n.name === "Flat")];
  const others = p.builtin.filter((n) => !own.includes(n));
  const otherGroups = ["Game", "Media", "Chat"].map((title) => ({ title, list: others.filter((n) => n.name.startsWith(`${title} `)) })).filter((g) => g.list.length > 0);
  // What is loaded is always among them, whatever it is.
  const loaded = [...presets, ...p.loose].find((n) => n.name === base) ?? { name: base, preset: p.sound };
  const picks = [...own, ...p.library, ...others].filter((n) => n.name === base || p.favourites.includes(n.name));
  if (!picks.includes(loaded)) picks.push(loaded);
  const addable = (channel?.apps.open ?? []).filter((name) => !channel!.apps.rules.some(([ruled, preset]) => ruled === name && preset === base));
  const dot = (name: string) => p.unsaved.includes(name) && <i className="unsaved-dot" aria-hidden="true" />;
  const rowButton = (named: NamedPreset) => {
    const { name } = named;
    const current = base === name;
    return (
      <button
        className={`preset-row${current ? " is-current" : ""}`}
        data-name={name}
        aria-current={current || undefined}
        onClick={() => {
          p.onLoad(named);
          close();
        }}
      >
        <span className="row-title">{dot(name)}{shown(name)}</span>
        <span className="row-detail">{p.unsaved.includes(name) ? "unsaved" : named.about}</span>
      </button>
    );
  };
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
    const starred = p.favourites.includes(name);
    const actions: [string, () => void][] = [];
    if (kind !== "loose") actions.push(["Duplicate", () => p.onDuplicate(named)]);
    if (kind === "own") actions.push(["Rename", () => p.onNaming(name)]);
    if (name !== "Flat") actions.push(["Delete", () => p.onDelete(name)]);
    return (
      <li key={name} className={`preset-item is-${kind}`}>
        {rowButton(named)}
        {!(kind === "loose" && current) && (
          <span className="preset-actions">
            {kind !== "loose" && (
              <button className="icon-button preset-star" aria-label={`Favourite ${shown(name)}`} aria-pressed={starred} title={starred ? "Remove from favourites" : "Add to favourites"} onClick={() => p.onFavourite(name, !starred)}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.4l-3.6 1.9.7-4-2.9-2.8 4-.6z" /></svg>
              </button>
            )}
            <RowMenu name={shown(name)} actions={actions} />
          </span>
        )}
      </li>
    );
  };

  return (
    <div className={p.strip ? "picker-anchor" : "preset-bar"} role={p.strip ? undefined : "group"} aria-label={p.strip ? undefined : `Favourite presets for ${p.label}`}>
      {!p.strip &&
        picks.map((named) => (
          <button key={named.name} className="button preset-pick" aria-pressed={named === loaded} data-name={named.name} onClick={() => named !== loaded && p.onLoad(named)}>
            {dot(named.name)}
            <span>{shown(named.name)}</span>
            {p.unsaved.includes(named.name) && <span className="visually-hidden">, unsaved</span>}
          </button>
        ))}
      <button ref={trigger} className="button preset-trigger" aria-label={p.strip ? `Preset for ${p.label}: ${shown(p.current)}` : undefined} aria-haspopup="dialog" aria-expanded={p.open} onClick={() => p.onOpen(!p.open)}>
        <span className="preset-trigger-name">{p.strip ? shown(p.current) : "All presets"}</span>
        <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
      </button>
      {p.open && (
        // Tabbing out closes it: left open it would cover the page the keyboard is now on.
        <div ref={box} className="popover preset-popover" role="dialog" aria-label={`Presets for ${p.label}`} onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && e.relatedTarget !== trigger.current && close(false)}>
          {!inLibrary ? (
          <>
            <ul className="preset-list">{picks.map((named) => <li key={named.name} className="preset-item">{rowButton(named)}</li>)}</ul>
            <div className="preset-foot">
              <button className="preset-row preset-new preset-all" onClick={() => setAll(true)}>
                All presets
              </button>
            </div>
          </>
          ) : (
          <>
          <h3 className="cap">{channel ? p.label : "Built in"}</h3>
          <ul className="preset-list">{own.map((named) => row(named, "builtin"))}</ul>
          <h3 className="cap">Yours</h3>
          {p.library.length + p.loose.length > 0 ? <ul className="preset-list">{p.library.map((named) => row(named, "own"))}{p.loose.map((named) => row(named, "loose"))}</ul> : <p className="hint">Nothing saved yet.</p>}
          {p.lost && (
            <p className="preset-lost" role="status">
              <span title={p.lost.text}>{p.lost.text}</span>
              <button key={p.lost.text} className="link" autoFocus onClick={() => (p.onLost(true), trigger.current?.focus())}>
                Undo
              </button>
            </p>
          )}
          {otherGroups.length > 0 && (
            <details className="fold" open={others.some((n) => n.name === base)}>
              <summary>Presets of other channels</summary>
              {otherGroups.map((g) => (
                <div key={g.title}>
                  <h3 className="cap">{g.title}</h3>
                  <ul className="preset-list">{g.list.map((named) => row(named, "builtin"))}</ul>
                </div>
              ))}
            </details>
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
          <details className="fold preset-rules">
            <summary>Load by app or device</summary>
          <h3 className="cap">
            <InfoTip text="When an app opens">Closing the app brings back the sound {p.label} had before.</InfoTip>
          </h3>
          {channel.apps.rules.length > 0 && (
            <ul className="app-rules">
              {channel.apps.rules.map(([app, preset]) => (
                <li key={app}>
                  <span className="row-title" title={app}>{app}</span>
                  <span className="row-detail" title={shown(preset)}>loads {shown(preset)}</span>
                  <button type="button" className="icon-button is-danger" onClick={() => channel.onAppRule(app, null)} aria-label={`Stop loading ${shown(preset)} for ${app}`} title="Stop loading it">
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
              <select aria-label={`App that loads ${shown(base)}`} value={addable.includes(app) ? app : ""} onChange={(e) => setApp(e.target.value)}>
                <option value="" disabled>
                  Choose an app
                </option>
                {addable.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
              <button className="button" disabled={!addable.includes(app)}>
                Load {shown(base)}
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
                      Load {shown(base)} whenever {channel.device.name} plays
                    </span>
                    <input type="checkbox" role="switch" className="switch" checked={on} disabled={!saved && !on} onChange={(e) => channel.onRule(e.target.checked ? base : null)} />
                  </label>
                  {channel.device.rule && !on ? (
                    <p className="hint">
                      {channel.device.name} loads {shown(channel.device.rule)} now. Switching this on replaces it, or{" "}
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
          </details>
          <details className="fold">
            <summary>Compare two presets blind</summary>
          <form
            className="compare-form"
            onSubmit={(e) => {
              e.preventDefault();
              const [a, b] = pair.map((n) => presets.find((x) => x.name === n));
              if (a && b && a !== b) channel.onCompare(a, b);
            }}
          >
            {[0, 1].map((i) => (
              <select key={i} aria-label={i ? "Second preset" : "First preset"} value={pair[i]} onChange={(e) => setPair(i ? [pair[0], e.target.value] : [e.target.value, pair[1]])}>
                {presets.map((n) => (
                  <option key={n.name} value={n.name}>{shown(n.name)}</option>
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
          {(p.onRestore || p.oldCopies > 0) && (
            <div className="preset-tidy">
              {p.onRestore && (
                <button className="link link-quiet" onClick={() => (p.onRestore!(), setTimeout(() => box.current?.querySelector<HTMLElement>(".preset-row")?.focus()))}>
                  Restore built-in presets
                </button>
              )}
              {p.oldCopies > 0 && (
                <button className="link link-quiet" onClick={p.onTidy} title="Earlier versions added them by themselves. Their names end in “(unsaved)” or “(before ...)”.">
                  Remove {p.oldCopies} old {p.oldCopies === 1 ? "copy" : "copies"}
                </button>
              )}
            </div>
          )}
          {error && <p className="notice" role="status" ref={errorNote}>{error}</p>}
          </>
          )}
        </div>
      )}
    </div>
  );
}
