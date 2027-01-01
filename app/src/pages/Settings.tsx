import { useEffect, useRef, useState } from "react";
import type { About, HotkeyAction, StartupApi } from "../api";
import { lastUsed } from "../agent";
import { AGENTS, agentSetup } from "../agentsetup";
import type { AgentUse } from "../agent";
import { exportSettings, importSettings, settingsSummary } from "../store";
import type { Saved } from "../store";
import { shortcutOf } from "../hotkeys";
import type { Hotkey } from "../hotkeys";
import { BIN, usePopover } from "../parts/common";
import { InfoTip, SwitchRow } from "../parts/InfoTip";

/** Export and import of all settings (issue #60). Picking a file changes nothing until "Replace settings". */
function SettingsFile(p: Pick<Parameters<typeof Settings>[0], "settings" | "imported" | "onImport" | "onExport" | "onOpenDownloads">) {
  const [picked, setPicked] = useState<{ file: string; next: Saved } | null>(null);
  const [error, setError] = useState<string>();
  /** The name the last export got. Shown until the next export or import. */
  const [exported, setExported] = useState<string>();
  const field = useRef<HTMLInputElement>(null);
  const { box, trigger, done } = usePopover(picked !== null, () => setPicked(null));
  useEffect(() => void box.current?.scrollIntoView({ block: "nearest" }), [box, picked]);
  // After an import the app has started over: back to where the button was pressed.
  useEffect(() => void (p.imported && (trigger.current?.focus({ preventScroll: true }), trigger.current?.scrollIntoView({ block: "center" }))), [p.imported, trigger]);
  const save = () => {
    setError(undefined);
    // Swedish dates are 2026-12-25
    p.onExport(`EarShotMixer settings ${new Date().toLocaleDateString("sv")}.json`, exportSettings(p.settings)).then(setExported, (e) => {
      setExported(undefined);
      setPicked(null);
      setError(`Couldn't save the settings to Downloads (${e.message ?? e}).`);
    });
  };
  const savedAs = exported && (
    <>
      Saved to Downloads as {exported}.{" "}
      {/* Same key as "Export it first": one becomes the other in place and keeps the focus. */}
      <button key="link" className="link" onClick={p.onOpenDownloads}>
        Open folder
      </button>
    </>
  );
  return (
    <>
      <h2>Export and import</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">
            <InfoTip text="All settings in one file">
              Presets, corrections, app rules, devices and mic. For a new PC, or to keep a copy. The key AI agents connect with stays out of the file.
            </InfoTip>
          </span>
          <span className="picker-anchor">
            <button ref={trigger} className="button" aria-haspopup="dialog" aria-expanded={picked !== null} onClick={() => field.current?.click()}>
              Import
            </button>
            <input
              ref={field}
              type="file"
              accept=".json,application/json"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = ""; // so picking the same file again still fires
                if (!file) return;
                setError(undefined);
                setExported(undefined);
                file.text().then((text) => setPicked({ file: file.name, next: importSettings(text) })).catch(() => {
                  setPicked(null);
                  setError(`“${file.name}” isn't an EarShotMixer settings file, or it is damaged. Nothing was changed.`);
                });
              }}
            />
            {picked && (
              <div ref={box} className="popover import-confirm" role="dialog" aria-label="Replace all settings?">
                <h3>Replace all settings?</h3>
                <p className="hint">{picked.file}</p>
                <p>{settingsSummary(picked.next)}</p>
                <p className="hint" role="status">
                  {savedAs || (
                    <>
                      What you have now is not kept.{" "}
                      <button key="link" className="link" onClick={save}>
                        Export it first
                      </button>
                    </>
                  )}
                </p>
                <div className="popover-actions">
                  <button className="button button-quiet" onClick={done}>
                    Cancel
                  </button>
                  <button
                    className="button button-primary"
                    onClick={() =>
                      p.onImport(picked.next, picked.file).catch((e) => {
                        done();
                        setError(`Couldn't save the imported settings (${e.message ?? e}). Nothing was changed.`);
                      })
                    }
                  >
                    Replace settings
                  </button>
                </div>
              </div>
            )}
          </span>
          <button className="button" onClick={save}>
            Export
          </button>
        </li>
      </ul>
      {savedAs && !picked && <p className="hint hint-below" role="status">{savedAs}</p>}
      {p.imported && !error && !exported && <p className="hint hint-below" role="status">Imported {p.imported}.</p>}
      {error && <p className="notice" role="alert">{error}</p>}
    </>
  );
}

/** When an agent last asked something. On its own clock, so the minutes go on while the page is open. */
function LastUsed(p: { used: AgentUse }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const clock = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(clock);
  }, []);
  return <small>{lastUsed(p.used, now)}</small>;
}
const NEW_KEYS = "Click a field, then press Ctrl or Alt with a letter, a digit or an F-key. Esc cancels, Delete clears.";
const WAITING = "Press the keys";
/** Shift, Ctrl, Alt and the two Windows keys, as `keyCode`. */
const MODIFIERS = [16, 17, 18, 91, 92];

export function Settings(p: {
  startup: StartupApi;
  about: About | undefined;
  updates: { auto: boolean; check: "checking" | "failed" | null; newVersion: string | null; upToDate: boolean };
  onAutoUpdates(on: boolean): void;
  onCheckForUpdate(): void;
  onOpenRelease(): void;
  problems: number;
  loud: boolean;
  onLoud(on: boolean): void;
  hotkeysOn: boolean;
  hotkeys: Hotkey[];
  refusedHotkeys: string[];
  onHotkeys(enabled: boolean): void;
  /** While new keys are pressed the shortcuts must be off. */
  onRecording(on: boolean): void;
  onHotkey(action: HotkeyAction, keys: string): void;
  widget: boolean;
  onWidget(on: boolean): void;
  agent: { on: boolean; url: string | null; token: string; chosen: string; error: string | undefined; used: AgentUse };
  onChooseAgent(id: string): void;
  onAgent(enabled: boolean): void;
  settings: Saved;
  /** The file the settings were just imported from. */
  imported: string | undefined;
  onImport(next: Saved, file: string): Promise<void>;
  /** Saves the file to Downloads. Resolves to the name it got. */
  onExport(name: string, text: string): Promise<string>;
  onOpenDownloads(): void;
  onQuit(): void;
  onSetup(): void;
  onLog(): void;
  onOpenLogFolder(): void;
}) {
  const [enabled, setEnabled] = useState(false);
  const { about, updates } = p;
  const updateState = updates.check === "failed" ? "Could not check with GitHub" : updates.check === null && updates.upToDate ? "Up to date" : "";
  const [error, setError] = useState<string>();
  /** How often the agent's setup was copied, 0 again two seconds after the last time. */
  const [copied, setCopied] = useState(0);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(0), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  /** The shortcut whose new keys are awaited, the keys held down for it, and whether the last press can't be one. */
  const [recording, setRecording] = useState<HotkeyAction | null>(null);
  const held = useRef<{ keys: string; keyCode: number } | null>(null);
  const [unusable, setUnusable] = useState(false);
  const record = (action: HotkeyAction | null) => {
    held.current = null;
    setUnusable(false);
    setRecording(action);
  };
  const clearKeys = (action: HotkeyAction) => {
    p.onHotkey(action, "");
    record(null);
  };
  const { onRecording } = p;
  useEffect(() => {
    onRecording(recording !== null);
    return () => onRecording(false);
  }, [onRecording, recording]);
  const agentUrl = p.agent.url;
  const chosen = agentSetup(p.agent.chosen);
  useEffect(() => {
    p.startup.startsWithWindows().then(setEnabled, (e) => setError(String(e)));
  }, [p.startup]);

  return (
    <div className="page">
      <h2>Startup</h2>
      <ul className="group">
        <SwitchRow
          title="Start with Windows"
          on={enabled}
          onSwitch={(next) => {
            setError(undefined);
            p.startup.setStartsWithWindows(next).then(() => setEnabled(next), (err) => setError(String(err)));
          }}
        >
          Starts in the tray and picks up your devices and EQ from last time, so your audio works before you open anything.
        </SwitchRow>
      </ul>
      {error && <p className="notice">{error}</p>}

      <h2>Closing and quitting</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">
            <InfoTip text="Closing the window leaves your audio running, in the tray">
              Quit ends EarShotMixer: sound goes straight to your output and EarShotMixer Mic falls silent. While it runs, left-click the tray icon for this window,
              right-click it for the quick controls: your outputs and microphones as icons, and the mic switch.
            </InfoTip>
          </span>
          <button className="button" onClick={p.onQuit}>
            Quit EarShotMixer
          </button>
        </li>
      </ul>

      <h2>
        <InfoTip text="Keyboard shortcuts">{NEW_KEYS}</InfoTip>
      </h2>
      <ul className="group">
        <li>
          <label className="row">
            <span className="row-title">Work in any app, including games</span>
            <input type="checkbox" role="switch" className="switch" checked={p.hotkeysOn} onChange={(e) => p.onHotkeys(e.target.checked)} />
          </label>
        </li>
        {p.hotkeys.map((h) => (
          <li key={h.action} className={`row${p.hotkeysOn ? "" : " is-unused"}`}>
            <span className="row-title">{h.label}</span>
            {p.refusedHotkeys.includes(h.keys) && <span className="row-detail">Taken by another app</span>}
            <span className="key-field">
              <button
                className={`button${recording === h.action ? " is-waiting" : h.keys ? "" : " is-empty"}${h.keys.length > 16 ? " is-long" : ""}`}
                aria-label={`${h.label}: ${recording === h.action ? WAITING : h.keys || "Not set"}`}
                onClick={() => record(h.action)}
                onBlur={() => record(null)}
                onKeyDown={(e) => {
                  const bare = !(e.ctrlKey || e.altKey || e.shiftKey || e.metaKey);
                  if (e.key === "Delete" && bare && (h.keys || recording === h.action)) return clearKeys(h.action);
                  if (recording !== h.action) return;
                  if (e.key === "Tab") return record(null);
                  e.preventDefault();
                  if (e.key === "Escape" && bare) return record(null);
                  if (e.repeat || MODIFIERS.includes(e.keyCode)) return;
                  const keys = shortcutOf(e);
                  held.current = keys ? { keys, keyCode: e.keyCode } : null;
                  setUnusable(!keys);
                }}
                onKeyUp={(e) => {
                  // Set on release: registered earlier, the keys would act at once while they are held.
                  if (recording !== h.action || held.current?.keyCode !== e.keyCode) return;
                  p.onHotkey(h.action, held.current.keys);
                  record(null);
                }}
              >
                {recording === h.action ? WAITING : h.keys || "Not set"}
              </button>
              {h.keys && (
                <button
                  className="icon-button is-danger"
                  aria-label={`Clear ${h.label}`}
                  title="Clear"
                  onClick={(e) => {
                    e.currentTarget.parentElement!.querySelector("button")!.focus(); // this button goes, the focus stays in its field
                    clearKeys(h.action);
                  }}
                >
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d={BIN} /></svg>
                </button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {recording && !unusable && <p className="hint hint-below">{NEW_KEYS}</p>}
      {unusable && <p className="notice" role="alert">These keys can't be a shortcut: typing and games need them. Press Ctrl or Alt with a letter, a digit or an F-key.</p>}

      <h2>Desktop widget</h2>
      <ul className="group">
        <SwitchRow title="Show desktop widget" on={p.widget} onSwitch={p.onWidget}>
          The quick controls on the desktop, below your other windows: your outputs and microphones as icons, and the mic switch. Point at one for its name. Drag it by any free spot; each monitor remembers its place.
        </SwitchRow>
      </ul>

      <h2>Level</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">
            <InfoTip text="Presets with boosts, on every channel">
              Headroom turns a preset down by its preamp to make room for the boosts. Loud plays it at full level, and a limiter turns the loudest moments down.
            </InfoTip>
          </span>
          <select aria-label="Level, every channel" value={p.loud ? "loud" : "headroom"} onChange={(e) => p.onLoud(e.target.value === "loud")}>
            <option value="headroom">Headroom</option>
            <option value="loud">Loud</option>
          </select>
        </li>
      </ul>

      <h2>AI agents</h2>
      <ul className="group">
        <SwitchRow title="Let an agent tune your sound" on={p.agent.on} onSwitch={p.onAgent}>
          <p>
            Tell an agent what bothers you and it tunes the EQ with you: it reads your setup, measures what is playing and how your mic sounds, changes the EQ and mic settings and
            looks up your headphones' correction. It can't install anything or touch other apps, and only programs on this PC with the token can
            connect. Your unsaved changes stay with their preset when it loads something else.
          </p>
        </SwitchRow>
        {agentUrl && (
          <li className="row">
            <span className="row-title">
              <InfoTip text="Connect an AI agent">
                <p>Choose your agent and copy.</p>
                <p className="row-selectable">{chosen.where(agentUrl)}</p>
                <p>Does the file have "mcpServers" already? Then add only the "earshotmixer" part inside it.</p>
              </InfoTip>
              {/* The hint lies over the state line, which keeps its place, so the row's height stays. */}
              <span className={`copy-lines${copied ? " is-copied" : ""}`}>
                <LastUsed used={p.agent.used} />
                <small role="status">{copied ? chosen.put : ""}</small>
              </span>
            </span>
            <select
              className="agent-choice"
              aria-label="Agent to connect"
              aria-description={chosen.where(agentUrl)}
              value={chosen.id}
              onChange={(e) => {
                setCopied(0);
                p.onChooseAgent(e.target.value);
              }}
            >
              {AGENTS.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <button
              className="button copy-button"
              aria-description={`Copies the ${chosen.command ? "command" : "settings entry"} that adds EarShotMixer to: ${chosen.name}. ${chosen.where(agentUrl)}`}
              onClick={() => navigator.clipboard.writeText(chosen.text(agentUrl, p.agent.token)).then(() => setCopied((n) => n + 1))}
            >
              {copied ? "Copied" : chosen.command ? "Copy command" : "Copy settings"}
            </button>
          </li>
        )}
      </ul>
      {p.agent.url && (
        <div className="hint hint-below">
          Try:{" "}
          <InfoTip text={'"Make footsteps easier to hear in Tarkov."'}>
            <h3 className="cap" id="agent-prompts">What to tell an agent</h3>
            <ul className="tip-list" aria-labelledby="agent-prompts">
              <li>Make everyone in Chat equally loud.</li>
              <li>My voice sounds dull in Discord. Listen to it and fix it.</li>
              <li>Let me compare two presets blind and tell me which one I picked.</li>
              <li>Or just: "Use EarShotMixer to tune my sound."</li>
            </ul>
          </InfoTip>
        </div>
      )}
      {p.agent.error && <p className="notice">{p.agent.error}</p>}

      <h2>Audio device</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">Install or repair the EarShotMixer audio device</span>
          <button className="button" onClick={p.onSetup}>
            Open setup
          </button>
        </li>
      </ul>

      <SettingsFile settings={p.settings} imported={p.imported} onImport={p.onImport} onExport={p.onExport} onOpenDownloads={p.onOpenDownloads} />

      <h2>Removing EarShotMixer</h2>
      <p className="hint">
        Quit first (above, under Closing and quitting): Windows gets back the output it had before. Then uninstall EarShotMixer under Installed apps in Windows Settings. The audio device
        stays until you remove it too: in Device Manager, under Sound, video and game controllers, uninstall each “FxSound Audio Enhancer”. That is the driver behind
        the EarShotMixer device and its channels. VB-CABLE, the virtual microphone, stays as well: it has an entry of its own under Installed apps, “VBCABLE, The Virtual Audio Cable”.
      </p>

      <h2>Log</h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">{p.problems === 0 ? "No glitches or errors since the app started" : `${p.problems} ${p.problems === 1 ? "problem" : "problems"} since the app started`}</span>
          <button className="link" onClick={p.onOpenLogFolder}>
            Open folder
          </button>
          <button className="button" onClick={p.onLog}>
            View log
          </button>
        </li>
      </ul>

      <h2>
        <InfoTip text="Updates">
          A check asks GitHub for the latest version and sends nothing about you or your setup. GitHub sees your IP address, as with any download. Nothing is installed by itself.
        </InfoTip>
      </h2>
      {updates.newVersion && about && (
        <p className="notice notice-above" role="status">
          EarShotMixer {updates.newVersion} is out. You have {about.version}.
          <button className="link" onClick={p.onOpenRelease}>
            Open release page
          </button>
        </p>
      )}
      <ul className="group">
        <li className="row">
          <span className="row-title">
            Version
            <small className="row-selectable">{about ? `${about.version} (${about.commit})${about.dev ? ", development build" : ""}` : ""}</small>
          </span>
          <span className="row-detail" role="status">{updateState}</span>
          <button className="button" disabled={updates.check === "checking"} onClick={p.onCheckForUpdate}>
            {updates.check === "checking" ? "Checking" : updates.check === "failed" ? "Try again" : "Check for updates"}
          </button>
        </li>
        <li>
          <label className="row">
            <span className="row-title">Check automatically once a day</span>
            <input type="checkbox" role="switch" className="switch" checked={updates.auto} onChange={(e) => p.onAutoUpdates(e.target.checked)} />
          </label>
        </li>
      </ul>

      <h2>
        <InfoTip text="About">
          No account and no telemetry. EarShotMixer only goes online to fetch a headphone preset when you search for one, and to look for a new version when you press the button or switch the daily check on.
        </InfoTip>
      </h2>
      <ul className="group">
        <li className="row">
          <span className="row-title">License</span>
          <span className="row-detail">Free software, AGPL-3.0</span>
        </li>
      </ul>
    </div>
  );
}
