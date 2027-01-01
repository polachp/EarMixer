import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { LearnedHeadset, AutoEqApi, AutoEqEntry, Device, SetupApi, Snapshot, Status } from "../api";
import { deviceOnline, isCableInput, isOurName, isVirtualDevice, shortName } from "../devices";
import { NOT_INSTALLED } from "../findings";
import type { Finding } from "../findings";
import { fitLabels } from "../deviceicons";
import type { Correction, NamedPreset, SavedOutput } from "../store";
import { channelColor, focusNext, usePopover } from "../parts/common";
import { DeviceOrder, FollowOrder } from "../parts/DeviceOrder";
import { InfoTip, SwitchRow } from "../parts/InfoTip";

/** The AutoEq search: measured corrections for a headphone model, one of which the output can carry. */
function CorrectionPicker(p: { autoEq: AutoEqApi; current: Correction | null; /** The headset's own name, to start from. */ model: string; onPick(entry: AutoEqEntry): Promise<void> }) {
  const [query, setQuery] = useState(p.model);
  const [index, setIndex] = useState<AutoEqEntry[]>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState<string>();
  useEffect(() => {
    if (query.trim().length < 2 || index) return;
    p.autoEq.index().then(setIndex, (e) => setError(String(e.message ?? e)));
  }, [query, index, p.autoEq]);
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const results = useMemo(
    () => (index && query.trim().length >= 2 ? index.filter((e) => words.every((w) => e.name.toLowerCase().includes(w))).slice(0, 40) : []),
    [index, query],
  );
  return (
    <div className="picker">
      <input className="text text-search" type="search" autoFocus placeholder="Search by model, e.g. AirPods Pro" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search headphones" />
      <p className="hint">Pick the model you wear, not one you like the sound of. If the headset has its own EQ, switch it off or the two stack.</p>
      {error && <p className="notice">{error}</p>}
      {query.trim().length >= 2 && !index && !error && <p className="hint">Loading the headphone list…</p>}
      {index && query.trim().length >= 2 && results.length === 0 && <p className="hint">No model matches “{query}”. Try fewer words.</p>}
      {results.length > 0 && (
        <ul className="group">
          {results.map((entry) => (
            <li key={entry.path} className={`row${p.current?.path === entry.path ? " is-current" : ""}`}>
              <svg className="check" viewBox="0 0 12 12" aria-hidden="true"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg>
              <span className="row-title">{entry.name}</span>
              <span className="row-detail">{entry.source}</span>
              {p.current?.path === entry.path && loading !== entry.path ? (
                <span className="row-state">In use</span>
              ) : (
                <button
                  className="link"
                  disabled={loading === entry.path}
                  onClick={() => {
                    setLoading(entry.path);
                    setError(undefined);
                    p.onPick(entry)
                      .catch((e) => setError(`Couldn't download that correction (${e.message ?? e}). Check your connection and try again.`))
                      .finally(() => setLoading(undefined));
                  }}
                >
                  {loading === entry.path ? "Loading…" : "Use"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The presets an output loads when it starts playing, as small labels in their channel's colour, "+N" for
 * those that don't fit. A click lists them, each with Remove.
 */
function PresetLabels(p: { device: string; presets: Record<string, string>; onRemove(channel: string): void }) {
  const [open, setOpen] = useState(false);
  const { box, trigger } = usePopover(open, () => setOpen(false));
  const line = useRef<HTMLDivElement>(null);
  const loads = Object.entries(p.presets).map(([key, name]) => ({ key, name, channel: key === "main" ? "Game" : key[0].toUpperCase() + key.slice(1) }));
  const [fit, setFit] = useState(loads.length);
  useLayoutEffect(() => {
    // The labels past the fit are only hidden, so every width can be read at any time.
    const measure = () => setFit(fitLabels([...trigger.current!.querySelectorAll<HTMLElement>(".preset-label")].map((e) => e.offsetWidth), line.current!.clientWidth));
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(line.current!);
    return () => resized.disconnect();
  }, [p.presets, trigger]);
  const all = loads.map((l) => `${l.name} on ${l.channel}`).join(", ");
  const swatch = (key: string) => <i className="swatch" style={{ background: channelColor(key) }} aria-hidden="true" />;
  return (
    <div ref={line} className="preset-labels">
      <button ref={trigger} aria-expanded={open} aria-label={`${p.device} loads ${all}`} title={`Loads ${all}`} onClick={() => setOpen(!open)}>
        {loads.map((l, i) => (
          <span key={l.key} className={`preset-label${i >= fit ? " is-cut" : ""}`}>
            {swatch(l.key)}
            <span>{l.name}</span>
          </span>
        ))}
        {loads.length > fit && <span>+{loads.length - fit}</span>}
      </button>
      {open && (
        // Not part of the row's drag, like the icon grid.
        <div ref={box} className="preset-loads" role="group" aria-label={`Presets ${p.device} loads`} draggable onDragStart={(e) => (e.preventDefault(), e.stopPropagation())}>
          <span className="cap">When this device starts playing</span>
          <ul>
            {loads.map((l) => (
              <li key={l.key}>
                {swatch(l.key)}
                <span className="row-title" title={l.name}>
                  {l.channel} loads {l.name}
                </span>
                <button
                  className="link"
                  aria-label={`Remove ${l.name} on ${l.channel}`}
                  onClick={(e) => {
                    focusNext(e.currentTarget.closest(loads.length > 1 ? ".preset-loads" : ".row"), ".page button:not(.tip-text)");
                    p.onRemove(l.key);
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function Devices(p: {
  devices: Device[];
  detected: Device | undefined;
  source: string | null;
  outputs: SavedOutput[];
  activeId: string | undefined;
  running: boolean;
  autoSwitch: boolean;
  /** The output picked by hand to play on now, ahead of the order. */
  chosen: string | null;
  onChoose(id: string | null): void;
  headsets: LearnedHeadset[];
  /** The headset's model name while it says it is switched off: its output stays listed by Windows, but nothing plays there. */
  headsetAway: string | null;
  status: Status;
  /** What is wrong as far as the app sees it by itself (findings.ts). */
  seen: Finding[];
  /** The Windows default output. Undefined: not asked yet. */
  defaultId: string | null | undefined;
  /** "Find out why": opens Troubleshoot with a check. */
  onWhy(): void;
  /** Outputs that should be playing and don't work, by id. */
  refused: Snapshot["refused"];
  onAutoSwitch(enabled: boolean): void;
  onSource(id: string): void;
  onOutputs(outputs: SavedOutput[]): void;
  onRunning(running: boolean): void;
  onSetup(): void;
  setup: SetupApi;
  autoEq: AutoEqApi;
  onCorrection(outputId: string, correction: NamedPreset | null): void;
  onLoadAutoEq(outputId: string, entry: AutoEqEntry): Promise<void>;
  /** Open the correction picker for this output on arrival (the Mixer's output strip sends people here). */
  openCorrection?: string;
  /** Stop loading a preset into this channel when the output starts playing. */
  onRule(outputId: string, channel: string): void;
  onEarTest(): void;
  /** The headsets in the list that EarShotMixer can't read. */
  unread: { id: string; name: string; hardware: string }[];
  onCheck(headset: { id: string; name: string; hardware: string }): void;
  onHideCheck(headset: { hardware: string }): void;
}) {
  const virtual = p.detected?.id ?? p.source;
  // The output the picker was opened for. It shows only while that output is the one in use.
  const [pickingFor, setPickingFor] = useState<string | null>(p.openCorrection ?? null);
  const problem = (id: string) => p.seen.find((k) => k.id === id);
  const missing = p.seen.find((k) => k.id === "device" || k.id.startsWith("disabled:"));
  const twice = problem("spatial-twice");
  const elsewhere = problem("default");
  const why = (
    <button className="link" onClick={p.onWhy}>
      Find out why
    </button>
  );
  const extras = p.devices.filter((d) => isVirtualDevice(d) && d.id !== virtual && isOurName(d.name)).map((d) => d.name.replace(/ \(.*\)$/, ""));
  const chosen = new Set(p.outputs.map((o) => o.id));
  const nameOf = (o: SavedOutput) => p.devices.find((d) => d.id === o.id)?.name ?? o.name;
  const online = (o: SavedOutput) => deviceOnline(o, p.devices, p.headsetAway);
  const available = p.devices.filter((d) => d.id !== virtual && !chosen.has(d.id) && !isVirtualDevice(d) && !isCableInput(d));
  // With switching off only the first output (or the one picked by hand) ever plays.
  const pinned = p.chosen && chosen.has(p.chosen) ? p.chosen : null;
  const first = pinned ?? p.outputs[0]?.id;
  const shownName = (id: string) => shortName(nameOf(p.outputs.find((o) => o.id === id)!), p.devices);
  // The correction belongs to what you listen on: the output playing, else the one that would.
  const corrected = p.outputs.find((o) => o.id === (p.activeId ?? first));
  const picking = !!corrected && pickingFor === corrected.id;

  return (
    <div className="page">
      <h2>
        {p.detected ? (
          <InfoTip text="Your Windows output">
            Everything plays into this device and EarShotMixer passes it on to what you listen on. If you use spatial sound, turn it on for this device.
            Quit in Settings gives Windows back the output it had before.
            {extras.length > 0 && ` ${extras.join(" and ")} ${extras.length === 1 ? "is a channel" : "are channels"} for the Mixer, not a default to pick.`}
          </InfoTip>
        ) : (
          "Your Windows output"
        )}
      </h2>
      {p.detected ? (
        <ul className="group">
          <li className="row">
            <span className="row-title">{p.detected.name.replace(/ \(.*\)$/, "")}</span>
            {p.defaultId === undefined ? null : p.defaultId === p.detected.id ? (
              <span className="badge">Default</span>
            ) : !elsewhere ? (
              // Stopped, Windows plays straight to the user's own output. Start takes the default back only if
              // EarShotMixer had it before, so this doesn't promise it: on a new PC it is setup's second step.
              <span className="row-detail">Not in use while audio is stopped</span>
            ) : (
              <>
                <span className="row-detail">{elsewhere.kind === "unknown" ? "Couldn't check whether it is your default" : "Not your default yet"}</span>
                {why}
                <button className="link" onClick={p.setup.openSoundSettings}>
                  Open Sound settings
                </button>
              </>
            )}
          </li>
        </ul>
      ) : (
        <>
          <p className="notice">
            {!missing || missing.kind === "fix" && missing.id === "device" ? NOT_INSTALLED : `${missing.title}.`}
            {missing && missing.button?.label !== "Set it up" ? (
              why
            ) : (
              <button className="link" onClick={p.onSetup}>
                Set it up
              </button>
            )}
          </p>
          <p className="hint hint-below">Already use another virtual cable? Pick it here.</p>
          <ul className="group" role="radiogroup" aria-label="Virtual device">
            {p.devices.map((d) => (
              <li key={d.id}>
                <label className="row row-choice">
                  <input type="radio" name="source" checked={p.source === d.id} disabled={chosen.has(d.id)} onChange={() => p.onSource(d.id)} />
                  <span className="row-title">{d.name}</span>
                </label>
              </li>
            ))}
          </ul>
        </>
      )}

      <h2>
        {p.outputs.length > 0 && p.autoSwitch && !pinned ? (
          <InfoTip text="You listen on">In your order of preference: audio plays on the highest one that is online and moves when that changes.</InfoTip>
        ) : (
          "You listen on"
        )}
      </h2>
      {p.outputs.length > 0 && (
        <DeviceOrder
          items={p.outputs}
          kind="output"
          nameOf={nameOf}
          devices={p.devices}
          headsets={p.headsets}
          stateOf={(o) => (o.id === p.activeId ? "active" : online(o) ? "online" : "offline")}
          onItems={p.onOutputs}
          chosen={p.chosen}
          selected={p.running ? (p.activeId ?? first) : null}
          unused={(o) => !p.autoSwitch && o.id !== first}
          use="Play here"
          useTitle="Play on this one now, whatever the order says"
          canUse={p.running || !!virtual}
          onUse={(o) => {
            if (p.outputs.length > 1) p.onChoose(o.id); // with one output there is no order to overrule
            if (!p.running) p.onRunning(true);
          }}
          detail={(o, name) =>
            p.refused[o.id] ? (
              <>
                <span className="device-problem" title={p.refused[o.id].error}>Doesn't work now. Replug it, or switch it off and on.</span>
                {why}
              </>
            ) : (
              o.presets && Object.keys(o.presets).length > 0 && <PresetLabels device={name} presets={o.presets} onRemove={(key) => p.onRule(o.id, key)} />
            )
          }
        />
      )}
      {(p.outputs.length === 0 || !p.autoSwitch || pinned) && (
        <p className="hint hint-below">
          {p.outputs.length === 0
            ? "Add the headphones and speakers you use."
            : p.autoSwitch
              ? `You picked ${shownName(pinned!)} by hand.`
              : `Only ${shownName(first!)} plays. It never switches by itself.`}
          {pinned && <> <FollowOrder onClick={() => p.onChoose(null)} /></>}
        </p>
      )}
      {p.unread.map((h) => (
        <p key={h.id} className="hint">
          EarShotMixer doesn't know whether {h.name} says when it is switched off. If it doesn't, sound stays on it until you pick another device.{" "}
          <button className="link" onClick={() => p.onCheck(h)}>
            Detect its features
          </button>{" "}
          <button className="link" onClick={() => p.onHideCheck(h)} aria-label={`Hide this for ${h.name}`}>
            Hide
          </button>
        </p>
      ))}
      {!p.running ? (
        <div className="actions actions-tight">
          <button className="button button-primary" disabled={!virtual || p.outputs.length === 0} onClick={() => p.onRunning(true)}>
            Start
          </button>
        </div>
      ) : (
        p.status.state === "reconnecting" && <p className="hint">{p.status.error} {why}</p>
      )}
      {twice && (
        <p className="notice">
          {twice.text}
          {why}
          <button className="link" onClick={p.setup.openSoundSettings}>
            Open Sound settings
          </button>
        </p>
      )}
      {p.outputs.length > 1 && (
        <ul className="group group-below">
          <SwitchRow title="Switch outputs and microphones automatically" on={p.autoSwitch} onSwitch={p.onAutoSwitch}>
            Also when a supported headset is switched off, and back when it is on again.
          </SwitchRow>
        </ul>
      )}
      {available.length > 0 && (
        <ul className="group group-below">
          {available.map((d) => (
            <li key={d.id} className="row">
              <span className="row-title" title={d.name}>{shortName(d.name, p.devices)}</span>
              <button className="link" onClick={(e) => (focusNext(e.currentTarget.closest("ul"), ".page .button-primary"), p.onOutputs([...p.outputs, { id: d.id, name: d.name }]))}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}

      {corrected && (
        <>
          <h2>
            <InfoTip text="Headphone correction">
              Every headphone model has its own bumps. A correction, measured by the AutoEq project, cancels them so games sound the way they
              were mixed. Only the output it is set on plays it. Your sound presets sit on top. The ear test makes a preset instead: loading it replaces the one a channel has.
            </InfoTip>
          </h2>
          <ul className="group">
            <li className="row">
              <span className="row-title" title={nameOf(corrected)}>{shownName(corrected.id)}</span>
              <span className="row-detail">{corrected.correction ? [corrected.correction.name, corrected.correction.source].filter(Boolean).join(", measured by ") : "None"}</span>
              {corrected.correction && (
                <button className="link link-danger" onClick={() => p.onCorrection(corrected.id, null)}>
                  Remove
                </button>
              )}
              <button className="link" onClick={() => setPickingFor(picking ? null : corrected.id)}>
                {picking ? "Done" : corrected.correction ? "Change" : "Find yours"}
              </button>
            </li>
            <li className="row">
              <span className="row-title">Ear test</span>
              <span className="row-detail">{corrected.earTest ? `Last run ${corrected.earTest.date}` : "Not run yet"}</span>
              {corrected.id === p.activeId ? (
                <button className="link" onClick={p.onEarTest}>
                  {corrected.earTest ? "Open" : "Start"}
                </button>
              ) : (
                <span className="row-detail">Start audio to run it</span>
              )}
            </li>
          </ul>
          {picking && <CorrectionPicker key={corrected.id} autoEq={p.autoEq} model={/^head(phones|set)/i.test(nameOf(corrected)) ? shortName(nameOf(corrected)) : ""} current={corrected.correction ?? null} onPick={(entry) => p.onLoadAutoEq(corrected.id, entry)} />}
        </>
      )}

    </div>
  );
}
