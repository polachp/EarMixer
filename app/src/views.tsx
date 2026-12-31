import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { About, LearnedHeadset, HeadsetFeatures, HeadsetState, AppsApi, AudioApp, AutoEqApi, AutoEqEntry, Band, Device, HotkeyAction, Kind, LogEntry, Compressor, MicPitch, MicSnapshot, Preset, SetupApi, Snapshot, StartupApi, Status } from "./api";
import { lastUsed } from "./agent";
import { AGENTS, agentSetup } from "./agentsetup";
import type { AgentUse } from "./agent";
import { CABLE_FAILED, unchanged } from "./api";
import EqGraph from "./EqGraph";
import { DB_RANGE, F_MAX, F_MIN, clamp, combine, formatDb, formatHz, formatPreset, frequencies, parseValue, peakDb, totalGainDb } from "./eqmath";
import { EXTRA_CHANNELS, METER_FLOOR_DB, VOLUME_STEP_DB, balanceLeft, balancePull, balanceWords, deviceOnline, hasBalance, pullWords, isBroadcast, isCable, isCableInput, isOurName, isVirtualDevice, playsPast, shortName, sliderDb, sliderVolume, straysInto } from "./devices";
import { EQ_OFF, NOT_INSTALLED, overText } from "./findings";
import type { Finding } from "./findings";
import { DEVICE_ICONS, fitLabels, iconOf, iconPath, railItems } from "./deviceicons";
import type { DeviceIcon, DeviceKind } from "./deviceicons";
import { ALERT_LEVELS, DEFAULT_ALERTS, alertSteps, batteryLabel, batteryOf, batteryWords, inDeviceName } from "./headset";
import type { Battery, BatteryAlerts } from "./headset";
import type { ExtraChannel } from "./devices";
import { EAR_BANDS, REFERENCE_DB, answer, earPreset, startEar } from "./eartest";
import type { EarAnswer, EarPoint } from "./eartest";
import { COMPRESSOR_LIMITS, DEFAULT_COMPRESSOR, DEFAULT_PITCH, PITCH_LIMITS, exportSettings, importSettings, settingsSummary } from "./store";
import { CLIP_DB, SOFTEN_DEFAULT, STEPS, correct, curve, outOfOrder, quietLevel, overNow, soften, softenAt, softenLabel, softenPercent, toDb, tune, voiceLevel, volumeBelow } from "./micsetup";
import type { Levels, Over, Soften, Tuned } from "./micsetup";
import type { Correction, Fader, GraphView, NamedPreset, Saved, SavedChannel, SavedMic, SavedOutput } from "./store";
import type { ScreenMode, ScreenSettings } from "./screen";
import { eqIsWhy, holdLevels } from "./headroom";
import type { LevelsNow } from "./headroom";
import type { DemoSound } from "./demos";
import { paintLoop } from "./paint";
import { shortcutOf } from "./hotkeys";
import type { Hotkey } from "./hotkeys";

const KINDS: { kind: Kind; label: string }[] = [
  { kind: "lowShelf", label: "Low shelf" },
  { kind: "peak", label: "Peak" },
  { kind: "highShelf", label: "High shelf" },
];

/** A band-table cell: reads like the graph's readout ("+4.0 dB", "2.5 kHz"), edits as a plain number. */
function NumberCell(p: { label: string; value: number; min: number; max: number; step: number; format(v: number): string; onFocus?(): void; onChange(v: number): void; title?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const before = useRef(p.value); // what Escape goes back to
  const set = (v: number) => p.onChange(Number(clamp(v, p.min, p.max).toFixed(2)));
  return (
    <input
      className="cell"
      type="text"
      inputMode="decimal"
      aria-label={p.label}
      title={p.title}
      value={draft ?? p.format(p.value)}
      onFocus={(e) => {
        before.current = p.value;
        setDraft(String(p.value));
        p.onFocus?.();
        const el = e.target;
        requestAnimationFrame(() => el.select());
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        const v = parseValue(e.target.value);
        if (v !== null) set(v);
      }}
      onBlur={() => setDraft(null)}
      onKeyDown={(e) => {
        // Both stay in the field, so the keyboard keeps its place. Enter shows what was understood.
        if (e.key === "Enter" || e.key === "Escape") {
          const el = e.currentTarget;
          if (e.key === "Escape" && p.value !== before.current) p.onChange(before.current);
          if (e.key === "Enter") before.current = p.value;
          setDraft(null);
          requestAnimationFrame(() => el.select());
        }
        if (e.key.toLowerCase() === "z" && e.ctrlKey) setDraft(null); // the undo below changes the value under it
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const next = Math.round((p.value + (e.key === "ArrowUp" ? 1 : -1) * p.step * (e.shiftKey ? 10 : 1)) / p.step) * p.step;
        set(next);
        setDraft(String(Number(clamp(next, p.min, p.max).toFixed(2))));
      }}
    />
  );
}

/** The button just used is about to disappear with its row: the keyboard goes on to the next one, or to `fallback`. */
function focusNext(list: Element | null, fallback: string) {
  requestAnimationFrame(() => ((list?.isConnected && list.querySelector<HTMLElement>("button")) || document.querySelector<HTMLElement>(fallback))?.focus());
}

const MORPH_MS = 360;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const mixLog = (a: number, b: number, t: number) => Math.exp(mix(Math.log(a), Math.log(b), t));

/** Blend between two presets. A band that exists on one side only grows from, or shrinks to, 0 dB. */
function blend(from: Preset, to: Preset, t: number): Preset {
  const count = Math.max(from.bands.length, to.bands.length);
  const bands = Array.from({ length: count }, (_, i): Band => {
    const a = from.bands[i] ?? { ...to.bands[i], gainDb: 0 };
    const b = to.bands[i] ?? { ...from.bands[i], gainDb: 0 };
    return { kind: b.kind, fc: mixLog(a.fc, b.fc, t), gainDb: mix(a.gainDb, b.gainDb, t), q: mixLog(a.q, b.q, t) };
  });
  return { preampDb: mix(from.preampDb, to.preampDb, t), bands };
}

/**
 * What the graph draws. Follows `preset` instantly while the user edits, but when `key` changes
 * (another preset or another output was loaded) the curve travels there, so the change is visible.
 */
function useMorph(preset: Preset, key: string): { shown: Preset; morphing: boolean } {
  const [shown, setShown] = useState(preset);
  const [morphing, setMorphing] = useState(false);
  // An edit doesn't go through `shown`, or it would render the editor twice. `at`: the curve drawn last.
  const state = useRef({ key, at: preset });
  if (morphing) state.current.at = shown;

  useEffect(() => {
    const still = key === state.current.key || matchMedia("(prefers-reduced-motion: reduce)").matches;
    state.current.key = key;
    const from = state.current.at;
    if (still) return void (state.current.at = preset);
    const began = performance.now();
    let frame = 0;
    setShown(from);
    setMorphing(true);
    const end = () => {
      state.current.at = preset;
      setMorphing(false);
    };
    const step = (now: number) => {
      const t = Math.min(1, (now - began) / MORPH_MS);
      if (t < 1) {
        setShown(blend(from, preset, 1 - 2 ** (-10 * t))); // exponential ease-out
        frame = requestAnimationFrame(step);
      } else end();
    };
    frame = requestAnimationFrame(step);
    // A hidden window (EarShotMixer lives in the tray) gets no animation frames, and the engine can
    // switch outputs while it's hidden. The timer makes sure the morph always ends.
    const deadline = setTimeout(() => {
      cancelAnimationFrame(frame);
      end();
    }, MORPH_MS + 80);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(deadline);
      setMorphing(false);
    };
  }, [preset, key]);

  return { shown, morphing };
}

/** The middle (on a log scale) of the widest stretch of spectrum that has no band yet. */
function emptiestFrequency(bands: Band[]): number {
  const marks = [F_MIN, ...bands.map((b) => b.fc).sort((a, b) => a - b), F_MAX];
  let best = { ratio: 0, fc: 1000 };
  for (let i = 1; i < marks.length; i++) {
    const ratio = marks[i] / marks[i - 1];
    if (ratio > best.ratio) best = { ratio, fc: Math.round(Math.sqrt(marks[i] * marks[i - 1])) };
  }
  return bands.length ? best.fc : 1000;
}

const KEYS: Record<string, EarAnswer> = { "1": "quieter", "2": "same", "3": "louder" };

/** How a band came out, in words a person can act on. */
const earWords = (p: EarPoint) =>
  p.limited ? (p.deviationDb > 0 ? "very weak: never matched" : "very strong: never matched") : Math.abs(p.deviationDb) < 1 ? "as expected" : `${formatDb(Math.abs(p.deviationDb)).replace(/^\+/, "")} ${p.deviationDb > 0 ? "weak" : "strong"}`;

/**
 * The ear test: the headset plays a 1 kHz reference band, then a band under test, every two seconds;
 * the person answers until they sound the same. Everything else is silent while it runs.
 */
export function EarTest(p: {
  device: string;
  /** False: audio isn't playing on this output, so nothing can be heard. */
  playing: boolean;
  /** The Output is muted or all the way down in the Mixer. */
  silent: boolean;
  correction: string | null;
  last: { date: string; correction: string | null; points: EarPoint[] } | null;
  onTone(tone: { hz: number; db: number; referenceDb: number } | null): void;
  onDone(points: EarPoint[]): void;
  onSave(name: string, preset: Preset): void;
  onBack(): void;
  /** The channel a saved result would go on, and what it has now. */
  channel: { label: string; preset: string } | null;
  /** Open that channel's preset menu. */
  onPresets(): void;
}) {
  const [test, setTest] = useState<ReturnType<typeof startEar> | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const running = test !== null && test.band < EAR_BANDS.length;
  const tone = running ? `${EAR_BANDS[test.band]}|${test.db}` : null;
  const onTone = useRef(p.onTone);
  onTone.current = p.onTone;
  useEffect(() => {
    if (!running) return;
    onTone.current({ hz: EAR_BANDS[test.band], db: test.db, referenceDb: REFERENCE_DB });
  }, [tone]); // eslint-disable-line react-hooks/exhaustive-deps
  // Whatever ends the test (an answer, Stop, leaving the page) gives the audio back.
  useEffect(() => void (!running && onTone.current(null)), [running]);
  useEffect(() => () => onTone.current(null), []);
  // The output stopped halfway: the rest would be answered in silence.
  useEffect(() => void (!p.playing && setTest((t) => (t && t.band < EAR_BANDS.length ? null : t))), [p.playing]);
  const reply = useRef((_: EarAnswer) => {});
  reply.current = (heard) => {
    if (!test || !running) return;
    const next = answer(test, heard);
    setTest(next);
    if (next.band >= EAR_BANDS.length) p.onDone(next.points);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => KEYS[e.key] && !(e.target as HTMLElement).closest("input, select, textarea") && reply.current(KEYS[e.key]);
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  const points = test && !running ? test.points : p.last?.points;
  const name = `Ear test, ${p.device}`;
  const fix = earPreset(points ?? []);
  const found = test ? "What it found" : `Last run, ${p.last?.date}`;
  const about =
    "The headset plays two bursts of noise: a reference, then a higher or lower band. You say whether the second was quieter, the same or louder, until they match. Eight bands, two or three minutes. It measures your headset on your ears, pads and all, against how a typical ear hears. Rough by nature: two runs differ by a few dB.";
  const start = () => {
    setSaved(null);
    setTest(startEar());
  };
  return (
    <div className="page ear">
      {running ? (
        <section className="ear-run" aria-live="polite">
          <p className="cap">
            Band {test.band + 1} of {EAR_BANDS.length} · {formatHz(EAR_BANDS[test.band])}
          </p>
          <div className="ear-progress" aria-hidden="true">
            {EAR_BANDS.map((hz, i) => (
              <i key={hz} className={i < test.band ? "is-done" : i === test.band ? "is-now" : ""} />
            ))}
          </div>
          <p className="ear-question">Was the second sound quieter, the same, or louder than the first?</p>
          <div className="ear-answers">
            {(["quieter", "same", "louder"] as const).map((heard, i) => (
              <button key={heard} className="button" onClick={() => reply.current(heard)}>
                {heard === "same" ? "About the same" : `Second was ${heard}`}
                <kbd>{i + 1}</kbd>
              </button>
            ))}
          </div>
          <p className="hint">The pair repeats every two seconds, so take your time. It plays again from the first sound after each answer.</p>
          <div className="actions">
            <button className="button" onClick={() => setTest(null)}>
              Stop
            </button>
          </div>
        </section>
      ) : (
        <>
          {points && (
            <>
              <h2>
                {fix.bands.length > 0 ? (
                  <InfoTip text={found}>Weak means you needed more of that band than a typical ear does. A preset made from this fills the dips and tames the peaks, at most 6 dB each.</InfoTip>
                ) : (
                  found
                )}
              </h2>
              {(!fix.bands.length || saved) && (
                <p className="hint">
                  {!fix.bands.length
                    ? "Nothing stands out: the headset sounds even on your ears, so there is nothing to fix."
                    : `Saved as "${saved}". It plays once you pick it on a channel${p.channel ? `, where it replaces ${p.channel.label}'s ${p.channel.preset}` : ""}.`}
                </p>
              )}
              <div className="actions actions-tight">
                {fix.bands.length > 0 &&
                  (saved && p.channel ? (
                    <button className="button button-primary" onClick={p.onPresets}>
                      Open {p.channel.label} presets
                    </button>
                  ) : (
                    <button className="button button-primary" disabled={!!saved} onClick={() => (p.onSave(name, fix), setSaved(name))}>
                      Save as a preset
                    </button>
                  ))}
                <button className="button" disabled={!p.playing || p.silent} onClick={start}>
                  Run again
                </button>
                <button className="button button-quiet" onClick={p.onBack}>
                  Back to Devices
                </button>
              </div>
              <ul className="group group-below">
                {points.map((point) => (
                  <li key={point.hz} className="row row-short">
                    <span className="row-title">{formatHz(point.hz)}</span>
                    <span className={`row-detail${Math.abs(point.deviationDb) >= 3 || point.limited ? " is-strong" : ""}`}>{earWords(point)}</span>
                  </li>
                ))}
              </ul>
              <h2>
                <InfoTip text="About the test">{about}</InfoTip>
              </h2>
            </>
          )}
          {!points && <p className="hint">{about}</p>}
          {!p.playing ? (
            <p className="notice">Audio isn't playing on {p.device}. Start it in Devices, then come back.</p>
          ) : p.silent ? (
            <p className="notice">The Output is muted or turned all the way down in the Mixer. Turn it up, then come back.</p>
          ) : (
            <p className="hint">
              Everything else goes quiet while it runs. Set the volume where you usually listen; the reference is soft, so turn it up if you can
              barely hear it. {p.correction ? `${p.correction} stays on, so this measures what is left after it.` : "No headphone correction is on."}
            </p>
          )}
          {!points && (
            <div className="actions">
              <button className="button button-primary" disabled={!p.playing || p.silent} onClick={start}>
                Start the test
              </button>
              <button className="button button-quiet" onClick={p.onBack}>
                Back to Devices
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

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

const GRAPH_HELP: [string, string][] = [
  ["Add", "Double-click empty space"],
  ["Move", "Drag"],
  ["Width", "Scroll over a point"],
  ["Type", "Right-click a point"],
  ["Remove", "Double-click a point"],
  ["Hide a line", "Click its name under the graph"],
];

export function Equalizer(p: {
  preset: Preset;
  /** The headphone correction under this sound preset, drawn for reference. Not editable here. */
  correction: Preset | undefined;
  bypass: boolean;
  /** The channel's colour. */
  accent: string;
  morphKey: string;
  spectrum: (() => Promise<number[] | null>) | null;
  /** Whose sound that is, for the graph's legend. */
  source: string;
  graph: GraphView;
  onGraph(view: GraphView): void;
  onAnalysing(on: boolean): void;
  onPreset(preset: Preset): void;
  /** The channel is muted in the Mixer, which this page would otherwise not show. */
  muted?: { label: string; unmute(): void };
  onBrowsePresets(): void;
  /** Loud plays presets without their negative preamp. Left out for the mic, which has no such switch. */
  loud?: boolean;
  onLoud?(): void;
  onEqOn?(): void;
  /** The mic's: Mic volume is the gain right before the bands, so it stands in for the preamp. `over`: how far the voice itself just went over full scale, in dB. */
  volume?: { db: number; over: number; onChange(db: number): void };
  /** The channel's own, which runs before this EQ. The mic has its controls elsewhere on its page. */
  compressor?: Parameters<typeof CompressorStrip>[0];
  /** The channel's place in the mix, for the notice about full scale. `settings`: a new object whenever something that shapes the mix changes. */
  mix?: { channel: string; playing: boolean; levels(): Promise<LevelsNow>; settings: unknown };
  demo: Parameters<typeof DemoRow>[0];
  /** Chat's noise removal; left out on every other channel. */
  noiseRemoval?: { on: boolean; strength: number; at48k: boolean; onChange(next: { on: boolean; strength: number }): void };
}) {
  const { preset, onPreset } = p;
  // The engine only taps the audio for the analyser while this page is up and somebody can see it.
  useEffect(() => {
    const follow = () => p.onAnalysing(!document.hidden);
    follow();
    document.addEventListener("visibilitychange", follow);
    return () => {
      document.removeEventListener("visibilitychange", follow);
      p.onAnalysing(false);
    };
  }, [p.onAnalysing]);
  const [selected, setSelected] = useState<number | null>(null);
  // The table waits under a closed Advanced: closed on every start, never saved, and a point picked on the graph doesn't open it.
  const [advanced, setAdvanced] = useState(false);
  const { shown, morphing } = useMorph(preset, p.morphKey);
  useEffect(() => setSelected(null), [p.morphKey]);

  const setBand = (i: number, b: Band) => onPreset({ ...preset, bands: preset.bands.map((old, j) => (j === i ? b : old)) });
  const add = (b: Band) => {
    onPreset({ ...preset, bands: [...preset.bands, b] });
    setSelected(preset.bands.length);
  };
  const remove = (i: number) => {
    onPreset({ ...preset, bands: preset.bands.filter((_, j) => j !== i) });
    setSelected(null);
  };
  // Only for the hint that the preamp makes room for the boosts: whether the mix really goes over full scale is measured.
  const peak = useMemo(() => peakDb(combine(p.correction, preset)), [preset, p.correction]);
  // Not in Loud: it counts on the limiter, and the engine skips the preamp cut the link would make.
  const over = useMixOver(p.mix, !p.loud && !p.bypass);
  const lowerPreamp = over && Math.max(-DB_RANGE, Math.round((preset.preampDb - over.db - 1) * 10) / 10); // 1 dB more, to where the limiter starts

  // With more bands than fit, the one picked on the graph comes into view. Sideways only: the page stays put.
  const columns = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const at = columns.current;
    const th = at?.querySelector<HTMLElement>("th.is-selected");
    if (!at || !th) return;
    const [left, right] = [th.offsetLeft - 14, th.offsetLeft + th.offsetWidth + 14];
    if (left < at.scrollLeft) at.scrollLeft = left;
    else if (right > at.scrollLeft + at.clientWidth) at.scrollLeft = right - at.clientWidth;
  }, [selected, advanced]);

  const col = (i: number) => (selected === i ? "is-selected" : undefined);
  const cell = (i: number, what: string, value: number, min: number, max: number, step: number, format: (v: number) => string, set: (v: number) => void) => (
    <td key={i} className={col(i)}>
      <NumberCell label={`Band ${i + 1} ${what}`} value={value} min={min} max={max} step={step} format={format} onFocus={() => setSelected(i)} onChange={set} />
    </td>
  );
  const empty = preset.bands.length === 0;

  return (
    <div className="eq" style={{ "--accent-channel": p.accent } as React.CSSProperties}>
      <div className="eq-card">
      <div className="eq-stage">
        <EqGraph
          preset={morphing ? shown : preset}
          base={p.correction}
          selected={selected}
          bypass={p.bypass}
          accent={p.accent}
          interactive={!morphing}
          spectrum={p.spectrum}
          source={p.source}
          view={p.graph}
          onView={p.onGraph}
          onSelect={setSelected}
          onChange={setBand}
          onRemove={remove}
          onAdd={add}
        />
        {preset.bands.length === 0 && !morphing && !p.graph.hidden.includes("eq") && (
          <p className="graph-empty">
            <span className="cap">Flat · double-click the graph to add a band</span>
            <button className="link" onClick={p.onBrowsePresets}>
              Choose a preset
            </button>
          </p>
        )}
      </div>

      <div className="eq-foot">
        <details
          className="fold eq-advanced"
          open={advanced}
          onToggle={(e) => {
            setAdvanced(e.currentTarget.open);
            showOpened(e);
          }}
        >
          <summary>
            Advanced
            {!advanced && preset.preampDb !== 0 && (
              <span className="eq-preamp" title="Turns everything down (or up) before the bands">
                Preamp {formatDb(preset.preampDb)}
              </span>
            )}
          </summary>
          <div className="bands">
            <div className="bands-scroll" hidden={empty} ref={columns}>
            <table>
              <thead>
                <tr>
                  <th scope="row" className="cap">Band</th>
                  {preset.bands.map((_, i) => (
                    <th key={i} scope="col" className={col(i)}>
                      <span className="band-head">
                        <button className="band-pick" onClick={() => setSelected(i)} aria-pressed={selected === i} aria-label={`Select band ${i + 1}`}>
                          {i + 1}
                        </button>
                        <button className="icon-button is-danger" onClick={() => remove(i)} aria-label={`Remove band ${i + 1}`} title="Remove band">
                          <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
                        </button>
                      </span>
                    </th>
                  ))}
                  <th className="bands-spacer" aria-hidden="true" />
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row" className="cap">Type</th>
                  {preset.bands.map((b, i) => (
                    <td key={i} className={col(i)}>
                      <select className="cell" value={b.kind} aria-label={`Band ${i + 1} type`} onFocus={() => setSelected(i)} onChange={(e) => setBand(i, { ...b, kind: e.target.value as Kind })}>
                        {KINDS.map((k) => (
                          <option key={k.kind} value={k.kind}>
                            {k.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                  <td className="bands-spacer" />
                </tr>
                <tr>
                  <th scope="row" className="cap">Freq</th>
                  {preset.bands.map((b, i) => cell(i, "frequency", b.fc, F_MIN, F_MAX, 1, formatHz, (fc) => setBand(i, { ...b, fc })))}
                  <td className="bands-spacer" />
                </tr>
                <tr>
                  <th scope="row" className="cap">Gain</th>
                  {preset.bands.map((b, i) => cell(i, "gain", b.gainDb, -DB_RANGE, DB_RANGE, 0.1, formatDb, (gainDb) => setBand(i, { ...b, gainDb })))}
                  <td className="bands-spacer" />
                </tr>
                <tr>
                  <th scope="row" className="cap" title="How narrow the band is: higher touches less around it">Q</th>
                  {preset.bands.map((b, i) => cell(i, "width (Q)", b.q, 0.1, 10, 0.01, (q) => q.toFixed(2), (q) => setBand(i, { ...b, q })))}
                  <td className="bands-spacer" />
                </tr>
              </tbody>
            </table>
            </div>
            {/* Outside the scrolling columns: these are about the whole curve and stay in reach with ten bands. */}
            <div className="bands-side">
              <div className="bands-actions">
              <button className="button" onClick={() => add({ kind: "peak", fc: emptiestFrequency(preset.bands), gainDb: 0, q: 1.41 })}>
                Add band
              </button>
              </div>
              {!p.volume && <div className="bands-preamp">
                <span className="cap" title="Turns everything down (or up) before the bands">Preamp</span>
                <NumberCell label="Preamp" title="Turns everything down (or up) before the bands" value={preset.preampDb} min={-DB_RANGE} max={DB_RANGE} step={0.1} format={formatDb} onChange={(preampDb) => onPreset({ ...preset, preampDb })} />
              </div>}
            </div>
          </div>
        </details>
        {/* Outside the fold: it stays in reach whether that is open or not. */}
        <div className="eq-foot-actions">
          <InfoTip label="How to use the graph">
            <ul className="info-rows eq-info">
              {GRAPH_HELP.map(([what, how]) => (
                <li key={what}>
                  <b>{what}</b>
                  <span>{how}</span>
                </li>
              ))}
            </ul>
          </InfoTip>
        </div>
      </div>
      </div>

      {/* Always takes its row, so the graph doesn't resize under the pointer mid-drag. */}
      <div className="eq-notice">
        {p.muted ? (
          <p className="notice">
            {p.muted.label} is muted, so nothing here can be heard.
            <button className="link" onClick={p.muted.unmute}>
              Unmute it
            </button>
          </p>
        ) : p.bypass ? (
          <p className="notice">
            {EQ_OFF}
            <button className="link" onClick={p.onEqOn}>
              Turn it on
            </button>
          </p>
        ) : over ? (
          <OverNotice what="The sound" db={over.db} sounds="squashed">
            {!over.eq ? (
              ` The EQ isn't the main reason: lower ${p.compressor?.settings.on && p.compressor.settings.makeupDb > 0 ? "Boost below or " : ""}a channel's volume in the Mixer.`
            ) : lowerPreamp! < preset.preampDb && (
              <button className="link" onClick={() => onPreset({ ...preset, preampDb: lowerPreamp! })}>
                Lower preamp to {formatDb(lowerPreamp!)}
              </button>
            )}
          </OverNotice>
        ) : p.onLoud && !p.loud && preset.preampDb <= -1 && peak <= 0.05 ? (
          <p className="hint eq-level">
            Plays {formatDb(-preset.preampDb).replace(/^\+/, "")} quieter so the boosts don't distort. Turn your volume up, or{" "}
            <button className="link" onClick={p.onLoud}>
              switch every channel to Loud
            </button>
            .
          </p>
        ) : p.volume ? (
          // Measured, not read off the curve: a voice is far below full scale, and the compressor is before the bands.
          p.volume.over > 0 && (
            <OverNotice what="Your voice" db={p.volume.over} sounds="distorted">
              {p.volume.db > -12 && (
                <button className="link" onClick={() => p.volume!.onChange(volumeBelow(p.volume!.db, p.volume!.over))}>
                  Lower Mic volume to {formatMicVolume(volumeBelow(p.volume.db, p.volume.over))}
                </button>
              )}
            </OverNotice>
          )
        ) : null}
      </div>

      <DemoRow {...p.demo} />
      {/* Chat's: RNNoise on the others' voices, before the compressor (issue #20). It runs at 48 kHz only; at another rate it reads Off and what is saved waits. */}
      {p.noiseRemoval && (
        <SliderStrip
          title={NOISE_REMOVAL}
          info="Fans, keys and hum from the others. Can also dull music and stream sound."
          caption={p.noiseRemoval.at48k ? undefined : "Needs EarShotMixer Chat at 48 kHz in Windows"}
          disabled={!p.noiseRemoval.at48k}
          on={p.noiseRemoval.at48k && p.noiseRemoval.on}
          onSwitch={(on) => p.noiseRemoval!.onChange({ on, strength: p.noiseRemoval!.strength })}
          value={p.noiseRemoval.strength}
          min={0.05} // nothing removed is the switch
          max={1}
          step={0.05}
          reset={1}
          format={formatStrength}
          onChange={(strength) => p.noiseRemoval!.onChange({ on: true, strength })}
        />
      )}
      {p.compressor && <CompressorStrip {...p.compressor} />}
    </div>
  );
}

/** Something went over full scale before its limiter, by `db`. The mic's limiter bends the peaks (distorted), the output's turns the moment down (squashed). In it: what to do about it. */
function OverNotice(p: { what: string; db: number; sounds: "distorted" | "squashed"; children: React.ReactNode }) {
  return (
    <p className="notice">
      {overText(p.what, p.db, p.sounds)}{p.children}
    </p>
  );
}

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
 * A headset's battery: the mark and the figure, amber when low, a bolt while charging, struck out when off.
 * `away`: it stands under another device, so it says whose it is.
 */
export function BatteryChip(p: { battery: Battery; device: string; away?: boolean }) {
  const b = p.battery;
  const words = batteryWords(b);
  const title = batteryLabel(p.device, b);
  return (
    <span className={`battery is-${b.kind}${b.kind === "level" && b.low ? " is-low" : ""}${p.away ? " battery-away" : ""}`} role="img" aria-label={title} title={title}>
      <svg viewBox="0 0 20 12" aria-hidden="true">
        <path d="M3 1.5h12A1.5 1.5 0 0 1 16.5 3v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5zM18.5 4.5v3" />
        {b.kind === "level" && <rect x="3.5" y="3.5" width={Math.max(1, (b.percent / 100) * 11)} height="5" rx="0.5" />}
        {b.kind === "charging" && <path className="battery-bolt" d="M9.8 2.8 6.6 6.5h4.8L8.2 9.2" />}
        {b.kind === "off" && <path d="M5.5 8.5l7-5" />}
      </svg>
      <span>{p.away ? `${p.device} is off` : words}</span>
    </span>
  );
}

/**
 * A device's icon, line art from deviceicons.ts. Under a headset's a bar as long as its battery is full, or a bolt while
 * it charges; struck out when it is off. The words are in the label of the button around it.
 */
export function DeviceIconSvg(p: { icon: DeviceIcon; battery?: Battery | null }) {
  const b = p.battery;
  const icon = (
    <svg className="device-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={b?.kind === "off" ? `${iconPath(p.icon)}M2 2l12 12` : iconPath(p.icon)} />
    </svg>
  );
  if (!b || b.kind === "off") return icon;
  return (
    <span className="device-mark">
      {icon}
      <span className={`battery-bar is-${b.kind}${b.kind === "level" && b.low ? " is-low" : ""}`} aria-hidden="true">
        {b.kind === "level" ? (
          <i style={{ width: `${b.percent}%` }} />
        ) : (
          <svg viewBox="0 0 8 9">
            <path d="M5 0 1 5.2h2.4L2.6 9 7 3.6H4.4z" />
          </svg>
        )}
      </span>
    </span>
  );
}

/**
 * A small panel hung from a button: Escape and a click outside close it and give the focus back to
 * the button, as in PresetPicker. `open` false renders nothing.
 */
function usePopover(open: boolean, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    (box.current?.querySelector<HTMLElement>("[aria-pressed=true], button:not(:disabled)") ?? box.current)?.focus();
    const shut = (refocus: boolean) => {
      close.current();
      if (refocus) trigger.current?.focus();
    };
    const outside = (e: PointerEvent) => box.current?.contains(e.target as Node) || trigger.current?.contains(e.target as Node) || shut(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), shut(true));
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
  /** Close after a pick, focus back on the button. */
  const done = () => {
    close.current();
    trigger.current?.focus();
  };
  return { box, trigger, done };
}

/** The icon button in a DeviceOrder row, and its 6 x 2 grid of icons. */
function IconPick(p: { name: string; icon: DeviceIcon; battery: Battery | null; open: boolean; onOpen(open: boolean): void; onPick(icon: DeviceIcon): void }) {
  const { box, trigger, done } = usePopover(p.open, () => p.onOpen(false));
  return (
    <span className="icon-pick">
      <button ref={trigger} className="device-button" data-icon={p.icon} aria-label={`Change the icon of ${p.name}`} aria-expanded={p.open} title="Change the icon" onClick={() => p.onOpen(!p.open)}>
        <DeviceIconSvg icon={p.icon} battery={p.battery} />
      </button>
      {p.open && (
        // Not part of the row's drag: a press in here must not start moving the row.
        <div ref={box} className="icon-grid" role="group" aria-label={`Icon for ${p.name}`} draggable onDragStart={(e) => (e.preventDefault(), e.stopPropagation())}>
          {DEVICE_ICONS.map((i) => (
            <button
              key={i.key}
              className="device-button"
              data-icon={i.key}
              aria-label={i.name}
              aria-pressed={i.key === p.icon}
              title={i.name}
              onClick={() => {
                p.onPick(i.key);
                done();
              }}
            >
              <DeviceIconSvg icon={i.key} />
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/** One device as the sidebar sees it. */
export interface RailDevice {
  id: string;
  name: string;
  fullName: string;
  icon: DeviceIcon;
  online: boolean;
  /** The headset's, on its output and its mic. */
  battery?: Battery | null;
}

/**
 * A status block at the foot of the sidebar: the state and the device name (a click opens the page),
 * and under it a row of icons that switches to another device in one click, without leaving the page.
 */
export function StatusBlock(p: {
  className?: string;
  title: string;
  onOpen(): void;
  children: React.ReactNode;
  /** The device row; none without devices. */
  devices: RailDevice[] | null;
  active: string | null | undefined;
  /** "Playing" or "In use". */
  activeWord: string;
  /** The active device is playing or recording right now: its button goes green, like the active row in Devices. */
  live: boolean;
  /** What the row switches, for the "+N" list's label. */
  what: string;
  onPick(id: string): void;
}) {
  const [more, setMore] = useState(false);
  const { box, trigger, done } = usePopover(more, () => setMore(false));
  const rail = p.devices && p.devices.length > 0 ? railItems(p.devices, p.active) : null;
  const stateWord = (d: RailDevice) => (d.battery?.kind === "off" ? "Off" : d.id === p.active ? p.activeWord : d.online ? "" : "Offline");
  const button = (d: RailDevice) => (
    <button
      key={d.id}
      className="device-button"
      data-icon={d.icon}
      aria-label={batteryLabel(d.name, d.battery)}
      aria-pressed={d.id === p.active}
      title={d.online || d.battery ? batteryLabel(d.fullName, d.battery) : `${d.fullName} (offline)`}
      disabled={!d.online}
      onClick={() => p.onPick(d.id)}
    >
      <DeviceIconSvg icon={d.icon} battery={d.battery} />
    </button>
  );
  return (
    <div className="status-block">
      <button className={`status${p.className ? ` ${p.className}` : ""}`} onClick={p.onOpen} title={p.title}>
        {p.children}
      </button>
      {rail && (
        <div className={`rail${p.live ? " is-live" : ""}`} role="group" aria-label={p.what}>
          {rail.shown.map(button)}
          {rail.more > 0 && (
            <button ref={trigger} className="device-button device-more" aria-label={`${rail.more} more`} aria-expanded={more} title={`All ${p.what.toLowerCase()}`} onClick={() => setMore(!more)}>
              +{rail.more}
            </button>
          )}
          {more && (
            <div ref={box} className="rail-list" role="group" aria-label={`All ${p.what.toLowerCase()}`}>
              {p.devices!.map((d) => (
                <button
                  key={d.id}
                  className="rail-item"
                  aria-label={[batteryLabel(d.name, d.battery), stateWord(d)].filter(Boolean).join(", ")}
                  aria-pressed={d.id === p.active}
                  disabled={!d.online}
                  onClick={() => {
                    p.onPick(d.id);
                    done();
                  }}
                >
                  <DeviceIconSvg icon={d.icon} battery={d.battery} />
                  <span className="row-title" title={d.fullName}>{d.name}</span>
                  <small>{stateWord(d)}</small>
                </button>
              ))}
              <button
                className="rail-item rail-manage"
                onClick={() => {
                  done();
                  p.onOpen();
                }}
              >
                Order and icons
              </button>
            </div>
          )}
        </div>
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

/** Under a DeviceOrder while a device is picked by hand: the way back to the order. */
function FollowOrder(p: { onClick(): void }) {
  return (
    <button className="link follow-order" onClick={() => (focusNext(document.querySelector(".page ol.group"), ".page button:not(.tip-text)"), p.onClick())} title="Stop using this one whatever the order says">
      Follow the order
    </button>
  );
}

/**
 * Devices in order of preference, for what you listen on and what you talk into: drag a row or use its
 * arrows, pin one to use it whatever the order says, pick its icon, remove it.
 */
function DeviceOrder<T extends { id: string; name: string; icon?: DeviceIcon }>(p: {
  items: T[];
  kind: DeviceKind;
  /** The full Windows name; the row shows it shortened. */
  nameOf(item: T): string;
  /** The headsets we follow: their devices show their battery. */
  headsets: LearnedHeadset[];
  /** Every device listed, so two never get the same short name. */
  devices: Device[];
  stateOf(item: T): "active" | "online" | "offline";
  onItems(items: T[]): void;
  chosen: string | null;
  /** The one in use, or that would be: a headset that is off says so there. */
  selected: string | null | undefined;
  /** Greyed: it won't be used, because switching is off. */
  unused(item: T): boolean;
  /** The button that pins another. */
  use: string;
  useTitle: string;
  canUse: boolean;
  onUse(item: T): void;
  /** The row's second line, after the headset's battery. Every row is as tall with it as without. */
  detail?(item: T, name: string): React.ReactNode;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const move = (from: number, to: number) => {
    const next = [...p.items];
    next.splice(to, 0, ...next.splice(from, 1));
    p.onItems(next);
  };
  return (
    <ol className="group" onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(null)}>
      {p.items.map((o, i) => {
        const fullName = p.nameOf(o);
        const battery = batteryOf(p.headsets, fullName);
        // Windows still lists a headset that is off, and the mic can be open on it: nothing is heard there.
        const state = battery?.kind === "off" ? "offline" : p.stateOf(o);
        const selectedOff = battery?.kind === "off" && o.id === p.selected;
        const word = { active: "Active", online: "Online", offline: "Offline" }[state];
        const name = shortName(fullName, p.devices);
        const detail = p.detail?.(o, name);
        return (
          <li
            key={o.id}
            className={`row row-device row-draggable${drag === i ? " is-dragging" : ""}${over === i && drag !== null && drag !== i ? (drag < i ? " is-over-below" : " is-over-above") : ""}${state === "active" ? " is-active" : ""}${selectedOff ? " is-selected" : ""}${p.unused(o) ? " is-unused" : ""}`}
            draggable={picking !== o.id}
            onDragStart={(e) => {
              setDrag(i);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", o.id);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setOver(i);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== null && drag !== i) move(drag, i);
            }}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
          >
            <svg className="grip" viewBox="0 0 10 16" aria-hidden="true">
              <path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" />
            </svg>
            <span className="row-order">{i + 1}</span>
            <span className={`status-dot is-${state === "active" ? "running" : state}`} role="img" aria-label={word} title={word} />
            <IconPick
              name={name}
              icon={iconOf(o, p.kind)}
              battery={battery}
              open={picking === o.id}
              onOpen={(open) => setPicking(open ? o.id : null)}
              onPick={(icon) => p.onItems(p.items.map((x) => (x.id === o.id ? { ...x, icon } : x)))}
            />
            <div className="device-text">
              <span className="row-title" title={fullName}>{name}</span>
              {(battery || detail) && (
                <div className="device-line">
                  {battery && <BatteryChip battery={battery} device={name} />}
                  {detail}
                </div>
              )}
            </div>
            {state === "active" && (
              <span className="badge badge-active">
                <DeviceIconSvg icon={p.kind === "mic" ? "deskmic" : "speaker"} />
                {word}
              </span>
            )}
            {selectedOff && <span className="badge">Headset off</span>}
            {o.id !== p.chosen && state === "online" && p.canUse && (
              <button className="link" onClick={() => (focusNext(null, ".follow-order"), p.onUse(o))} title={p.useTitle}>
                {p.use}
              </button>
            )}
            <button className="icon-button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${name} up`} title="Prefer this one more">
              <svg viewBox="0 0 12 12"><path d="M2.5 7.5 6 4l3.5 3.5" /></svg>
            </button>
            <button className="icon-button" onClick={() => move(i, i + 1)} disabled={i === p.items.length - 1} aria-label={`Move ${name} down`} title="Prefer this one less">
              <svg viewBox="0 0 12 12"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
            </button>
            <button className="icon-button is-danger" onClick={() => p.onItems(p.items.filter((x) => x.id !== o.id))} aria-label={`Remove ${name}`} title="Remove">
              <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
            </button>
          </li>
        );
      })}
    </ol>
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

const BIN = "M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.7 9h6.6l.7-9M6.7 7v4M9.3 7v4";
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

/** VB-Audio's terms: whose VB-CABLE is, where it comes from, that it is donationware, and a way to donate. */
const CableCredit = (p: { onSite(): void }) => (
  <p className="hint">
    VB-CABLE is made by <strong>VB-Audio Software</strong>, www.vb-cable.com. VB-CABLE is donationware: free to use, all participations are welcome.{" "}
    <button className="link" onClick={p.onSite}>
      Donate
    </button>
  </p>
);

/** VB-CABLE is installed, and Windows hasn't restarted since. Only the user restarts it. */
function CableRestart(p: { onRestart(): Promise<void> }) {
  const [error, setError] = useState<string>();
  return (
    <p className="notice" role="status">
      <span>{error ?? "VB-CABLE is installed. Restart Windows to finish; the microphone is ready after that."}</span>
      <button className="link" onClick={() => p.onRestart().catch((e) => setError(String(e)))}>
        Restart now
      </button>
    </p>
  );
}

export function Setup(p: {
  setup: SetupApi;
  detected: Device | undefined;
  hasCable: boolean;
  /** VB-CABLE is installed and waits for a restart of Windows. */
  cableWaits: boolean;
  onCableInstalled(): void;
  onCableSite(): void;
  hasOutputs: boolean;
  onRefresh(): void;
  onDone(): void;
}) {
  const [withCable, setWithCable] = useState(true);
  const [cableError, setCableError] = useState<string>();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string>();
  const [defaultId, setDefaultId] = useState<string | null>(null);

  // If Windows refuses the second step, the user does it in Windows' own settings: watch for it rather than ask.
  useEffect(() => {
    const check = () => p.setup.defaultOutput().then(setDefaultId, () => {});
    check();
    const poll = setInterval(check, 1500);
    return () => clearInterval(poll);
  }, [p.setup]);

  const installed = p.detected !== undefined;
  const isDefault = installed && defaultId === p.detected!.id;
  const offerCable = !p.hasCable && !p.cableWaits;
  const install = () => {
    const cable = offerCable && (installed || withCable);
    setInstalling(true);
    setError(undefined);
    setCableError(undefined);
    p.setup
      .installDevice(cable)
      .then(
        async (lines) => {
          const failed = lines.find((line) => line.startsWith(CABLE_FAILED));
          if (failed) setCableError(failed.slice(CABLE_FAILED.length));
          else if (cable) p.onCableInstalled();
          // Only VB-CABLE was missing: what Windows plays to is the user's by now.
          if (!installed) await p.setup.makeDefault().catch(() => {}); // refused: the second step says what to do
          await p.setup.defaultOutput().then(setDefaultId, () => {});
          p.onRefresh();
        },
        (e) => setError(String(e)),
      )
      .finally(() => setInstalling(false));
  };

  const step = (done: boolean, title: string, body: React.ReactNode) => (
    <li className={`step${done ? " is-done" : ""}`}>
      <span className="step-mark" aria-hidden="true">
        {done && <svg viewBox="0 0 12 12"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg>}
      </span>
      <div>
        <h3>
          {title}
          {done && <span className="visually-hidden"> (done)</span>}
        </h3>
        {body}
      </div>
    </li>
  );

  return (
    <div className="page">
      <p className="hint">
        EarShotMixer sits between your apps and your headphones. Three steps get it there; the first one is the only one that needs your
        permission.
      </p>
      <ol className="steps">
        {step(
          installed,
          "Install the EarShotMixer audio device",
          <>
            <p className="hint">
              Your apps play into this device, and EarShotMixer passes the sound on to your headphones with your EQ applied. It's a driver signed
              by Microsoft, so Windows will ask for permission once.
            </p>
            {installed && <p className="step-state">Installed as {p.detected!.name}</p>}
            {offerCable && (
              <>
                {installed ? (
                  <h4>The virtual microphone (VB-CABLE) is missing</h4>
                ) : (
                  <ul className="group">
                    <li>
                      <label className="row">
                        <span className="row-title">Also install the virtual microphone (VB-CABLE)</span>
                        <input type="checkbox" role="switch" className="switch" checked={withCable} disabled={installing} onChange={(e) => setWithCable(e.target.checked)} />
                      </label>
                    </li>
                  </ul>
                )}
                <p className="hint">
                  <strong>Important if you talk in Discord, Teams or games.</strong> They hear you through this cable. Without it these don't work: background noise removal on your mic, Pitch, the mic's
                  Loudness equalization (compressor), Mic volume, Mic EQ, Test mic and Tune to my voice. The mixer and the EQ for what you hear work without it.
                </p>
                <p className="hint">Windows has to restart once afterwards. You choose when.</p>
              </>
            )}
            {p.cableWaits && <CableRestart onRestart={p.setup.restartWindows} />}
            {(offerCable || p.cableWaits) && <CableCredit onSite={p.onCableSite} />}
            {cableError && (
              <p className="notice" role="alert">
                <span>VB-CABLE wasn't installed: {cableError} Everything except the microphone works without it.</span>
                <button className="link" onClick={p.onCableSite}>
                  Get it from VB-Audio
                </button>
              </p>
            )}
            {(!installed || offerCable) && (
              <button className={`button${installed ? "" : " button-primary"}`} onClick={install} disabled={installing}>
                {installing ? "Waiting for Windows…" : !installed ? "Install" : cableError ? "Try VB-CABLE again" : "Install VB-CABLE"}
              </button>
            )}
            {error && <p className="notice">{error}</p>}
          </>,
        )}
        {step(
          isDefault,
          "Make it your default output",
          <>
            <p className="hint">
              Happens by itself after step 1. Windows then plays everything into EarShotMixer, and sound pauses until you press Start in step 3.
              From then on EarShotMixer gives the default back when it stops and takes it again when it starts.
            </p>
            {isDefault ? (
              <p className="step-state">Windows is playing into EarShotMixer</p>
            ) : (
              installed &&
              !installing && (
                <p className="notice" role="alert">
                  <span>
                    Windows didn't change the default output. Choose EarShotMixer under Output in Sound settings; this page notices when you've
                    done it.
                  </span>
                  <button className="link" onClick={() => p.setup.openSoundSettings()}>
                    Open Sound settings
                  </button>
                </p>
              )
            )}
          </>,
        )}
        {step(
          p.hasOutputs,
          "Choose what you listen on and press Start",
          <>
            <p className="hint">
              Add your headphones in Devices, then press Start there. For surround in games, turn spatial sound on for the EarShotMixer device
              and off for your headphones, so it's only applied once. Pick any format Windows offers there.
            </p>
            <button className={`button${isDefault && !p.hasOutputs ? " button-primary" : ""}`} onClick={p.onDone} disabled={!installed}>
              Open Devices
            </button>
          </>,
        )}
      </ol>
    </div>
  );
}

const CHANNEL_COLORS: Record<string, string> = { main: "#ff6a3d", media: "#3dd6ff", chat: "#c3ff3d", mic: "#b48cff" };
export const channelColor = (key: string) => CHANNEL_COLORS[key] ?? "#f2f2f2";
const THUMB_FREQS = frequencies(56);

/** A fader's volume (0 to 1) as the gain it stands for. The engine squares the volume. */
const faderDb = (volume: number) => (volume <= 0 ? "−∞ dB" : formatDb(40 * Math.log10(volume)));

// Icons are fetched once per executable and turned into an image the browser can cache.
const iconCache = new Map<string, Promise<string | null>>();
function iconUrl(apps: AppsApi, path: string): Promise<string | null> {
  if (!iconCache.has(path)) {
    iconCache.set(
      path,
      apps.icon(path).then(
        (icon) => {
          if (!icon) return null;
          const canvas = Object.assign(document.createElement("canvas"), { width: icon.width, height: icon.height });
          canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(icon.rgba), icon.width, icon.height), 0, 0);
          return canvas.toDataURL();
        },
        () => null,
      ),
    );
  }
  return iconCache.get(path)!;
}

function AppIcon(p: { apps: AppsApi; name: string; path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    iconUrl(p.apps, p.path).then((u) => live && setUrl(u));
    return () => void (live = false);
  }, [p.apps, p.path]);
  return url ? <img className="app-icon" src={url} alt="" draggable={false} /> : <span className="app-icon app-icon-letter" aria-hidden="true">{p.name[0]?.toUpperCase()}</span>;
}

/** The channel's EQ as a small curve: enough to tell "flat" from "footsteps" at a glance. */
function EqThumb(p: { preset: Preset | undefined }) {
  const d = THUMB_FREQS.map((hz, i) => {
    const db = p.preset ? clamp(totalGainDb({ ...p.preset, preampDb: 0 }, hz), -12, 12) : 0;
    return `${i ? "L" : "M"}${((i / (THUMB_FREQS.length - 1)) * 100).toFixed(1)},${(18 - (db / 12) * 15).toFixed(1)}`;
  }).join("");
  return (
    <svg className="eq-thumb" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
      <path className="eq-thumb-zero" d="M0,18H100" />
      <path className="eq-thumb-fill" d={`${d}L100,18L0,18Z`} />
      <path className="eq-thumb-line" d={d} />
    </svg>
  );
}

type Strip = { key: string; label: string; deviceId: string; device: string } & SavedChannel;

/** Every slider goes back on a double-click, and its tooltip says so in these words. */
const resetTip = (to: string, detail?: string) => `${detail ? `${detail}. ` : ""}Double-click to reset (${to})`;

/**
 * Puts several sliders back the way they ship; a single one has only its double-click. Render it only while one of them is changed.
 * A click takes it away, so it hands the focus to the first field of the panel around it (`data-reset-scope`).
 */
export function ResetButton(p: { label: string; onReset(): void }) {
  return (
    <button
      className="link link-quiet"
      aria-label={p.label}
      title="Reset to default"
      onClick={(e) => {
        const scope = e.currentTarget.closest("[data-reset-scope]");
        p.onReset();
        scope?.querySelector<HTMLElement>("input")?.focus();
      }}
    >
      Reset
    </button>
  );
}

/** Where a value from -1 to 1 sits along a range input whose 16 px thumb travels 8 px in from each end. */
const along = (v: number) => `calc(8px + ${(v + 1) / 2} * (100% - 16px))`;
/** The Mixer's balance: Game (and Media) against Chat. Each side says under its name how much quieter it is. */
function Balance(p: { keys: string[]; balance: number; onBalance(balance: number): void }) {
  const left = balanceLeft(p.keys);
  const leftColor = left === "Game" ? channelColor("main") : "var(--ink)"; // two channels share the fill, so it has neither's colour
  const from = Math.min(0, p.balance);
  const inHue = (name: string, key: string) => <span style={{ color: channelColor(key) }}>{name}</span>;
  const side = (name: React.ReactNode, pull: number) => (
    <span className="balance-side">
      <span>{name}</span>
      <small className={pull > 0 ? "is-down" : undefined}>{pullWords(pull)}</small>
    </span>
  );
  return (
    <section className="crossfade" aria-label="Balance">
      <b>Balance</b>
      {side(<>{inHue("Game", "main")}{left !== "Game" && <> + {inHue("Media", "media")}</>}</>, p.balance)}
      <div className="balance-track">
        <span className="balance-rail" aria-hidden="true" />
        <span
          className="balance-fill"
          aria-hidden="true"
          style={{ left: along(from), width: `calc(${Math.abs(p.balance) / 2} * (100% - 16px))`, background: p.balance > 0 ? channelColor("chat") : leftColor }}
        />
        <span className="balance-mid" aria-hidden="true" />
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05} // coarse enough that the middle is easy to hit, so it needs no snapping the arrow keys would stick in
          value={p.balance}
          onChange={(e) => p.onBalance(e.target.valueAsNumber)}
          onDoubleClick={() => p.onBalance(0)}
          aria-label={`${left.replace(" + ", " and ")} against Chat balance`}
          aria-valuetext={balanceWords(p.keys, p.balance)}
          title={resetTip("Even", "Towards one side, the other gets quieter")}
        />
      </div>
      {side(inHue("Chat", "chat"), -p.balance)}
    </section>
  );
}

/** What the balance does to a channel, under its level: "6 dB quieter", "Silent", or a blank that keeps the line. */
const balanceLine = (pull: number) => (pull <= 0 ? "\u00a0" : pullWords(pull));

/** The mixing console: a strip per channel with its EQ, its apps, a fader and a live meter. */
export function Mixer(p: {
  apps: AppsApi;
  levels(): Promise<Record<string, number>>;
  channels: Strip[];
  output: { name: string; fullName: string; correction: NamedPreset | null; playing: boolean } | undefined;
  /** The battery of the output's headset, or of one that is off while something else plays. */
  battery: { device: RailDevice; battery: Battery } | null;
  /** The output's headset is on and its mic is muted. */
  micMuted: boolean;
  /** Game and Media against Chat, -1 to 1 (devices.ts). */
  balance: number;
  /** The volume of everything EarShotMixer plays. */
  outputFader: Fader;
  onOutputFader(next: Fader): void;
  /** The EQ is off everywhere. */
  bypass: boolean;
  onEqOn(): void;
  setup: SetupApi;
  onBalance(balance: number): void;
  onChannel(key: string, next: SavedChannel): void;
  /** Open that channel's page. */
  onEdit(key: string): void;
  /** That channel's preset menu, opening in place. */
  presetPicker(channel: { key: string; label: string }): React.ReactNode;
  /** The preset an app loads while it is open, by app name. */
  appPresets: Record<string, string>;
  /** Open the output's headphone correction in Devices. */
  onOutput(): void;
  onDevices(): void;
  devices: Device[];
  onWhy(): void;
  /** The user moved an app: remembered, so it can be put back after EarShotMixer was closed. */
  onAssign(app: string, key: string): void;
  onRefresh(): void;
}) {
  const [apps, setApps] = useState<AudioApp[]>([]);
  const [error, setError] = useState<string>();
  /** The apps couldn't be listed. Gone with the next look that works. */
  const [listError, setListError] = useState<string>();
  const [adding, setAdding] = useState<ExtraChannel | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // An app moved with the arrow keys is drawn anew in its other column: the focus follows it there.
  const follow = useRef<string | null>(null);
  useEffect(() => {
    if (follow.current) document.querySelector<HTMLElement>(`.app[data-app="${CSS.escape(follow.current)}"]`)?.focus();
    follow.current = null;
  }, [apps]);

  const refresh = () => p.apps.list().then((a) => (setApps(unchanged(a)), setListError(undefined)), (e) => setListError(String(e)));
  useEffect(() => {
    refresh();
    const poll = setInterval(() => document.hidden || refresh(), 3000); // apps come and go
    return () => clearInterval(poll);
  }, [p.apps]);

  // Meters move 20 times a second, so they are painted straight onto their elements, outside React.
  const meters = useRef(new Map<string, HTMLElement>());
  const playing = p.output?.playing ?? false;
  useEffect(() => {
    // Nothing is going through the engine, so there is nothing to meter: the bars fall back to
    // the empty state the stylesheet gives them rather than ask 20 times a second for silence.
    if (!playing) {
      for (const bar of meters.current.values()) {
        bar.style.removeProperty("clip-path");
        bar.classList.remove("is-hot");
      }
      return;
    }
    const shown = new Map<string, number>();
    let live = true;
    const stop = paintLoop(50, (steps) =>
      p.levels()
        .then((levels) => {
          if (!live) return;
          for (const [key, bar] of meters.current) {
            const db = Math.max(METER_FLOOR_DB, 20 * Math.log10(Math.max(levels[key] ?? 0, 1e-6)));
            const held = Math.max(db, (shown.get(key) ?? METER_FLOOR_DB) - 2.2 * steps); // rises at once, falls ~44 dB/s
            shown.set(key, held);
            bar.style.clipPath = `inset(0 ${(held / METER_FLOOR_DB) * 100}% 0 0)`; // hide the part of the scale above the level
            bar.classList.toggle("is-hot", held > -1);
          }
        }, () => {}),
    );
    return () => {
      live = false;
      stop();
    };
  }, [p.levels, playing]);
  /** The lower part of a strip: the level, a line under it and Mute, then the slider and the meter over one scale. */
  const fader = (key: string, label: string, f: Fader, onChange: (next: Fader) => void, line: string) => (
    <>
      <div className="strip-foot">
        <div className="strip-level">
          <output>{f.muted ? "Muted" : faderDb(f.volume)}</output>
          <small className="strip-balance">{line}</small>
        </div>
        <button className="mute" aria-pressed={f.muted} onClick={() => onChange({ volume: f.volume, muted: !f.muted })} aria-label={`Mute ${label}`}>
          Mute
        </button>
      </div>
      <div className="strip-fader">
        <input
          type="range"
          className="fader"
          min={METER_FLOOR_DB}
          max={0}
          step={VOLUME_STEP_DB}
          value={sliderDb(f.volume)}
          onChange={(e) => onChange({ volume: sliderVolume(e.target.valueAsNumber), muted: f.muted })}
          onDoubleClick={() => onChange({ volume: 1, muted: f.muted })}
          aria-label={`${label} volume`}
          aria-valuetext={f.volume > 0 ? faderDb(f.volume) : "Off"}
          title={resetTip(faderDb(1))}
        />
        <span className="meter" aria-hidden="true">
          <span className="meter-bar" ref={(el) => void (el ? meters.current.set(key, el) : meters.current.delete(key))} />
        </span>
        <span className="meter-scale" aria-hidden="true">
          {[-48, -36, -24, -12, 0].map((db) => (
            <span key={db} style={{ left: `${(1 - db / METER_FLOOR_DB) * 100}%` }}>
              {db === 0 ? "0" : `−${-db}`}
            </span>
          ))}
        </span>
      </div>
    </>
  );

  if (p.channels.length === 0) {
    return (
      <div className="page">
        <p className="hint">The mixer shows up once the EarShotMixer audio device is installed.</p>
      </div>
    );
  }

  // Discord, browsers and games are several processes each: the user thinks in apps, so they move together.
  const open = [...new Set(apps.map((a) => a.name))];
  // One that Windows sends to an output of its own plays in no channel, so it isn't shown in one (issue #151).
  const pastTo = (name: string) => playsPast(name, apps, p.channels.map((c) => c.deviceId), p.devices.map((d) => d.id));
  const past = open.filter(pastTo);
  const names = open.filter((name) => !past.includes(name));
  const main = p.channels[0];
  const stripOf = (name: string) => {
    const pinned = apps.find((a) => a.name === name && a.device)?.device;
    return p.channels.find((c) => c.deviceId === pinned) ?? main; // unpinned: it plays with everything else
  };
  const move = (name: string, to: Strip) => {
    setError(undefined);
    p.onAssign(name, to.key);
    // The main channel is the Windows default device: moving an app there means un-pinning it.
    Promise.all(apps.filter((a) => a.name === name).map((a) => p.apps.assign(a.pid, to === main ? null : to.deviceId)))
      .catch((e) => setError(String(e)))
      .then(refresh);
  };
  const addChannel = (channel: ExtraChannel) => {
    setAdding(channel);
    setError(undefined);
    p.setup
      .addChannelDevice(channel)
      .then(p.onRefresh, (e) => setError(String(e)))
      .finally(() => setAdding(null));
  };
  const keys = p.channels.map((c) => c.key);
  // A column keeps its place whether its channel exists yet or not.
  const slot = (key: string) => ({ main: 0, media: 1, chat: 2 })[key] ?? 3;
  const missing = EXTRA_CHANNELS.filter(({ key }) => !p.channels.some((c) => c.key === key));

  return (
    <div className={`console${p.bypass ? " is-bypassed" : ""}`}>
      {p.bypass && (
        <p className="notice">
          {EQ_OFF}
          <button className="link" onClick={p.onEqOn}>
            Turn it on
          </button>
        </p>
      )}
      {past.length > 0 && (
        <p className="hint past-apps">
          {past.map((name) => `${name} plays straight to ${shortName(p.devices.find((d) => d.id === pastTo(name))!.name, p.devices)}`).join(", ")}, not through a channel. That is set in the Windows Volume mixer.
          <button className="link" onClick={p.onWhy}>
            Change it
          </button>
        </p>
      )}
      {/* Above the strips: the app lists make room for it, and no fader moves under the pointer. */}
      {(error ?? listError) && <p className="notice">{error ?? listError}</p>}
      <div className="mix">
        <div className="mix-channels">
          <div className="strips">
            {p.channels.map((strip) => {
              const { key, label, device, deviceId: _, ...c } = strip;
              const mine = names.filter((name) => stripOf(name) === strip);
              return (
                <section
                  key={key}
                  className={`strip-col${c.muted ? " is-muted" : ""}${over === key && dragging && stripOf(dragging) !== strip ? " is-over" : ""}`}
                  style={{ "--channel": channelColor(key), order: slot(key) } as React.CSSProperties}
                  aria-label={`${label} channel`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setOver(key);
                  }}
                  onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging && stripOf(dragging) !== strip) move(dragging, strip);
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <h2 className="strip-plate">
                    <button onClick={() => p.onEdit(key)} title={`Open ${label}`}>
                      <i className="swatch" aria-hidden="true" />
                      <span>{label}</span>
                      <small>{device}</small>
                    </button>
                  </h2>
                  <div className="strip-eq">
                    <button className="eq-thumb-button" onClick={() => p.onEdit(key)} title={`Edit the ${label} EQ`} aria-label={`Edit the ${label} EQ`}>
                      <EqThumb preset={c.preset} />
                    </button>
                    {p.presetPicker(strip)}
                  </div>

                  <ul className="strip-apps">
                    {mine.map((name) => {
                      const stray = straysInto(name, apps, p.channels, strip);
                      return (
                      <li
                        key={name}
                        data-app={name}
                        className={`app${stray ? " is-stray" : ""}${p.appPresets[name] ? " has-preset" : ""}${dragging === name ? " is-dragging" : ""}`}
                        draggable
                        // The same move without a mouse: focus the app, then left or right.
                        tabIndex={0}
                        aria-label={`${name}, in ${label}. ${stray ? `but playing into ${stray.label}. ` : ""}Arrow keys move it to another channel.`}
                        onKeyDown={(e) => {
                          const to = p.channels[p.channels.indexOf(strip) + (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0)];
                          if (!to || to === strip) return;
                          follow.current = name;
                          move(name, to);
                        }}
                        onDragStart={(e) => {
                          setDragging(name);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", name);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                      >
                        <AppIcon apps={p.apps} name={name} path={apps.find((a) => a.name === name)!.path} />
                        <span className="app-name" title={name}>{name}</span>
                        {p.channels.length > 1 && (
                          <svg className="grip" viewBox="0 0 10 16" aria-hidden="true">
                            <path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" />
                          </svg>
                        )}
                        {p.appPresets[name] && <small className="app-preset" title={`${label} loads ${p.appPresets[name]} while ${name} is open`}>Loads {p.appPresets[name]}</small>}
                        {stray && (
                          <small className="app-stray">
                            Playing into {stray.label}. Set the output to Default in the app's own settings, then it follows the Mixer.
                          </small>
                        )}
                      </li>
                      );
                    })}
                    {mine.length === 0 && <li className="strip-apps-empty">{p.channels.length > 1 ? "Drop apps here" : "Apps playing sound show up here"}</li>}
                  </ul>

                  {/* Always there, so the foot doesn't jump while the balance moves. */}
                  {fader(key, label, c, (next) => p.onChannel(key, { ...c, ...next }), balanceLine(c.muted ? 0 : balancePull(keys, p.balance, key)))}
                </section>
              );
            })}

            {missing.map(({ key, label }) => (
              <section key={key} className="strip-col strip-add" style={{ order: slot(key) }} aria-label={`Add a ${label} channel`}>
                <h2 className="strip-plate">
                  <i className="swatch swatch-empty" style={{ "--channel": channelColor(key) } as React.CSSProperties} aria-hidden="true" />
                  {label}
                  <small>Not set up</small>
                </h2>
                <p className="hint">
                  {key === "media" ? "Music and video get their own volume and EQ." : "Discord gets its own volume and EQ."} Windows asks for permission once. Then drag {key === "media" ? "your music app" : "Discord"} here.
                </p>
                <button className="button" onClick={() => addChannel(key)} disabled={adding !== null}>
                  {adding === key ? "Waiting for Windows…" : `Add ${label} channel`}
                </button>
              </section>
            ))}
          </div>
          {hasBalance(keys) && <Balance keys={keys} balance={p.balance} onBalance={p.onBalance} />}
        </div>

        {p.output && (
          <section className={`strip-col strip-out${p.outputFader.muted ? " is-muted" : ""}`} aria-label="Output">
            <h2 className="strip-plate">
              <button onClick={p.onDevices} title="Open Devices">
                <span>{p.output.playing ? "Output" : "Stopped"}</span>
                <small title={p.output.fullName}>{p.output.name}</small>
              </button>
              {(p.battery || p.micMuted) && (
                <small>
                  {p.battery && <BatteryChip battery={p.battery.battery} device={p.battery.device.name} away={p.battery.battery.kind === "off" && p.battery.device.name !== p.output.name} />}
                  {p.battery && p.micMuted && ", "}
                  {p.micMuted && "mic muted"}
                </small>
              )}
            </h2>
            <div className="strip-eq">
              <button className="eq-thumb-button" onClick={p.onOutput} title="The headphone correction for this output. Change it in Devices." aria-label="Headphone correction">
                <EqThumb preset={p.output.correction?.preset} />
              </button>
              <span className="strip-correction">{p.output.correction ? p.output.correction.name : "No correction"}</span>
            </div>
            {/* Apps go into a channel, the channels go into the Output: the same place in the strip. */}
            <ul className="strip-in" aria-label="Channels in the Output">
              {p.channels.map((c) => (
                <li key={c.key} className={c.muted ? "is-off" : undefined} style={{ "--channel": channelColor(c.key) } as React.CSSProperties}>
                  <i className={`swatch${c.muted ? " swatch-empty" : ""}`} aria-hidden="true" />
                  <span>{c.label}</span>
                  <small>{c.muted ? "Muted" : faderDb(c.volume * (1 - balancePull(keys, p.balance, c.key)))}</small>
                </li>
              ))}
            </ul>
            {fader("out", "Output", p.outputFader, p.onOutputFader, "All channels")}
          </section>
        )}
      </div>
    </div>
  );
}

const SCREEN_MODES: { mode: ScreenMode; label: string; detail: string }[] = [
  { mode: "stock", label: "The headset's own screen", detail: "EarShotMixer only draws on it while you turn the dial." },
  { mode: "ours", label: "EarShotMixer screen", detail: "The time, the battery and the sound you have on." },
  { mode: "off", label: "Dark", detail: "Nothing, until you turn a knob." },
];

/** The row with the battery levels Windows notifies at, for one headset. */
function AlertsRow(p: { name: string; /** What there is to know about this headset's levels. */ info?: string; alerts: BatteryAlerts; onAlerts(next: BatteryAlerts): void }) {
  const picked = p.alerts[p.name] ?? DEFAULT_ALERTS;
  return (
    <li className="row">
      <span className="row-title">{p.info ? <InfoTip text="Windows notification at">{p.info}</InfoTip> : "Windows notification at"}</span>
      <span className="alert-levels" role="group" aria-label={`${shortName(p.name)}: Windows notification at`}>
        {ALERT_LEVELS.map(({ percent }) => (
          <label key={percent}>
            <input type="checkbox" className="checkbox" checked={picked.includes(percent)} onChange={(e) => p.onAlerts({ ...p.alerts, [p.name]: e.target.checked ? [...picked, percent] : picked.filter((l) => l !== percent) })} />
            {percent} %
          </label>
        ))}
      </span>
    </li>
  );
}

/** An output the guided check can be started for. `state`: "Has a plugin", "Learned" or nothing. */
export interface Detectable { id: string; name: string; hardware: string; icon: DeviceIcon; state: string }

/** Starts the guided check for any output: a headset EarShotMixer doesn't recognise, or one to check again. */
function DetectFeatures(p: { devices: Detectable[]; onDetect(device: Detectable): void }) {
  const [open, setOpen] = useState(false);
  const { box, trigger } = usePopover(open, () => setOpen(false));
  return (
    <>
      <h2>
        <InfoTip text="Headset not listed?">Finds out whether a headset reports its battery, charging and when it is switched off.</InfoTip>
      </h2>
      <div className="actions actions-tight detect">
        <button ref={trigger} className="button" aria-expanded={open} disabled={p.devices.length === 0} onClick={() => setOpen(!open)}>
          Detect headset features
        </button>
        {open && (
          <div ref={box} className="rail-list" role="group" aria-label="Device to check">
            {p.devices.map((d) => (
              <button key={d.id} className="rail-item" onClick={() => p.onDetect(d)}>
                <DeviceIconSvg icon={d.icon} />
                <span className="row-title">{d.name}</span>
                <small>{d.state}</small>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The explanation of the Plugins page, on its title in the toolbar (App.tsx). */
export const PluginsTitle = () => (
  <InfoTip text="Plugins">
    <p>Extras for the hardware you have plugged in. A plugin appears by itself when its device does.</p>
    <p>Each plugin is a small table describing a device, written by someone who owns it and shipped with EarShotMixer.</p>
  </InfoTip>
);

/**
 * Plugins are what EarShotMixer knows about particular hardware. One shows up here while its device
 * is plugged in, and its page is built from what that device's table says it can do.
 */
export function Plugins(p: {
  headset: HeadsetFeatures | null;
  state: HeadsetState | undefined;
  channels: { key: string; label: string }[];
  /** The channel the dial sets against Game. None: there is only one channel. */
  /** The dial sets the balance, which needs a Chat channel. */
  hasChat: boolean;
  dial: boolean;
  onDial(enabled: boolean): void;
  display: boolean;
  onDisplay(enabled: boolean): void;
  screen: ScreenSettings;
  onScreen(next: ScreenSettings): void;
  /** The user's choices, by "model:key". */
  headsetSettings: Record<string, number>;
  onHeadsetSetting(key: string, value: number): void;
  batteryAlerts: BatteryAlerts;
  onBatteryAlerts(next: BatteryAlerts): void;
  /** Headsets the guided check learned to read. */
  learned: (LearnedHeadset & { tells: string; tellsBattery: boolean })[];
  onForget(name: string): void;
  /** Every output a check can be started for. */
  detectable: Detectable[];
  onDetect(device: Detectable): void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const detect = <DetectFeatures devices={p.detectable} onDetect={p.onDetect} />;
  const learned = p.learned.length > 0 && (
    <>
      <h2>
        <InfoTip text="Learned from a check">
          EarShotMixer uses only what the check detected. It listens and never asks, so after a start it knows nothing until the headset says something: one
          that was already off counts as on.
        </InfoTip>
      </h2>
      <ul className="group">
        {p.learned.map((l) => {
          const battery = batteryOf([l], l.name);
          return (
          <Fragment key={l.name}>
          <li className="row">
            <span className="row-title" title={l.name}>
              {shortName(l.name)}
              <small>Tells: {l.tells}</small>
            </span>
            {battery && battery.kind !== "off" && <BatteryChip battery={battery} device={shortName(l.name)} />}
            {l.online !== null ? (
              <span className="row-detail">{l.online ? "Switched on" : "Switched off"}</span>
            ) : (
              l.charging === null && l.battery === null && <span className="row-detail">Not heard from yet</span>
            )}
            <button className="link link-danger" onClick={() => p.onForget(l.name)}>
              Stop using
            </button>
          </li>
          {l.tellsBattery && <AlertsRow name={l.name} alerts={p.batteryAlerts} onAlerts={p.onBatteryAlerts} />}
          </Fragment>
          );
        })}
      </ul>
    </>
  );
  if (!p.headset && learned)
    return (
      <div className="page">
        {detect}
        {learned}
      </div>
    );
  if (!p.headset) {
    return (
      <div className="page">
        <p className="hint">Nothing EarShotMixer has a plugin for is plugged in right now.</p>
        {detect}
      </div>
    );
  }
  const status = [
    p.state?.online === false ? "Headset switched off" : p.state?.online ? "Connected" : null,
    p.state?.online && p.state.charging ? "charging" : null,
    p.state?.online && p.state.battery !== null ? `battery ${Math.round(p.state.battery * 100)}%` : null,
    p.state?.online && p.state.micMuted ? "mic muted" : null,
  ].filter(Boolean).join(", ");

  if (open !== p.headset.model) {
    return (
      <div className="page">
        <ul className="group">
          <li>
            <button className="row row-link" onClick={() => setOpen(p.headset!.model)}>
              <span className="row-title">{p.headset.model}</span>
              <span className="row-detail">{status}</span>
              <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>
            </button>
          </li>
        </ul>
        {detect}
        {learned}
      </div>
    );
  }

  const controls = p.headset.dial || p.headset.settings.length > 0;
  return (
    <div className="page">
      <div className="actions actions-tight">
        <button className="link" autoFocus onClick={() => setOpen(null)}>
          All plugins
        </button>
      </div>
      <h2>
        {controls ? (
          p.headset.model
        ) : (
          <InfoTip text={p.headset.model}>The headset tells EarShotMixer its battery and when it is switched off, so the sound can move to your next device.</InfoTip>
        )}
      </h2>
      <p className="hint">{status}</p>
      {/* shortcut: every table so far has a battery, hide this for one that doesn't */}
      <h2>Low battery</h2>
      <ul className="group">
        <AlertsRow name={inDeviceName(p.headset.model)} info={p.headset.batterySteps ? alertSteps(p.headset.batterySteps).replace(/ %/g, "\u00a0%") : undefined} alerts={p.batteryAlerts} onAlerts={p.onBatteryAlerts} />
      </ul>
      {controls && (
        <>
          <h2>Controls</h2>
          <ul className="group">
            {p.headset.dial && (
              <SwitchRow title="The ChatMix dial sets the Mixer's balance" on={p.dial} onSwitch={p.onDial}>
                The slider in the Mixer makes the same balance. SteelSeries GG wants the dial for itself, so close it if the dial doesn't respond.
              </SwitchRow>
            )}
            {p.headset.dial && p.headset.display && (
              <li>
                <label className={`row${p.dial ? "" : " is-unused"}`}>
                  <span className="row-title">Show the balance on its display while the dial turns</span>
                  <input type="checkbox" role="switch" className="switch" checked={p.display} disabled={!p.dial} onChange={(e) => p.onDisplay(e.target.checked)} />
                </label>
              </li>
            )}
            {p.headset.settings.map((s) => {
              const value = p.headsetSettings[`${p.headset!.model}:${s.key}`];
              return (
                <li key={s.key}>
                  <label className="row">
                    <span className="row-title">{s.label}</span>
                    <select value={value ?? ""} onChange={(e) => p.onHeadsetSetting(s.key, Number(e.target.value))}>
                      {/* The headset doesn't say what it is set to, so until the user picks, we don't pretend to know. */}
                      {value === undefined && <option value="">As it is</option>}
                      {Array.from({ length: s.max - s.min + 1 }, (_, i) => (
                        <option key={i} value={s.min + i}>
                          {s.names[i] ?? s.min + i}
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              );
            })}
          </ul>
          {p.headset.dial && !p.hasChat && <p className="hint hint-below">The dial needs a Chat channel: add it in the Mixer.</p>}
        </>
      )}

      {p.headset.display && (
        <>
          <h2>Display</h2>
          <ul className="group" role="radiogroup" aria-label="What the display shows">
            {SCREEN_MODES.map((m) => (
              <li key={m.mode} className="row">
                <input id={`screen-${m.mode}`} type="radio" name="screen" aria-label={m.label} checked={p.screen.mode === m.mode} onChange={() => p.onScreen({ ...p.screen, mode: m.mode })} />
                <span className="row-title">
                  <InfoTip text={m.label}>{m.detail}</InfoTip>
                </span>
                {/* The rest of the row picks it, as in SwitchRow. */}
                <label htmlFor={`screen-${m.mode}`} className="row-switch" />
              </li>
            ))}
          </ul>
          <h2>
            <InfoTip text="Burn-in protection">
              An OLED keeps a ghost of whatever sits still on it for months. EarShotMixer can only protect the screen while it is the one drawing:
              with the headset's own screen selected, that is up to the headset. The dial and the volume knob show up on the EarShotMixer screen;
              anything else you do on the headset gives it its own screen back for ten seconds, so its menu stays usable.
            </InfoTip>
          </h2>
          <ul className="group">
            <li>
              <label className={`row${p.screen.mode === "ours" ? "" : " is-unused"}`}>
                <span className="row-title">Move the EarShotMixer screen by a pixel every minute</span>
                <input type="checkbox" role="switch" className="switch" checked={p.screen.shift} onChange={(e) => p.onScreen({ ...p.screen, shift: e.target.checked })} />
              </label>
            </li>
            <li>
              <label className={`row${p.screen.mode === "ours" ? "" : " is-unused"}`}>
                <span className="row-title">Go dark when you are away from the PC</span>
                <select value={p.screen.idleMinutes} onChange={(e) => p.onScreen({ ...p.screen, idleMinutes: Number(e.target.value) })}>
                  {[1, 2, 5, 10, 30].map((m) => (
                    <option key={m} value={m}>{`After ${m} min`}</option>
                  ))}
                  <option value={0}>Never</option>
                </select>
              </label>
            </li>
          </ul>
        </>
      )}
    </div>
  );
}

/** The mic's two sliders with a middle say the direction in words, not with a sign. */
const formatCents = (v: number) => (v === 0 ? "Normal" : `${Math.abs(v)} ${v > 0 ? "higher" : "lower"}`);
const formatMicVolume = (db: number) => (db === 0 ? "Normal" : `${Math.abs(db)} dB ${db > 0 ? "louder" : "quieter"}`);

type CompressorNumber = Exclude<keyof Compressor, "on">;
/** `text`: what the value reads, when it isn't `format(value)`. */
type Slider = { title: string; detail?: string; value: number; text?: string; min: number; max: number; step?: number; log?: boolean; negate?: boolean; reset: number; format(v: number): string; onChange(v: number): void };
/**
 * The compressor's own numbers, the same on the Mic page and on a channel's. In the app it is "Loudness
 * equalization (compressor)": in front are "Soften loud sounds" (threshold and ratio together, see micsetup.ts)
 * and Boost; the others sit in a closed "Advanced". The names say what a slider does (issue #8), the saved keys
 * stay. `detail` is the tooltip.
 */
const COMPRESSOR_SLIDERS: (Omit<Slider, "value" | "reset" | "onChange"> & { key: CompressorNumber })[] = [
  // The threshold without its minus: further right, quieter sounds are turned down too.
  { key: "thresholdDb", title: "Sensitivity", detail: "Higher also turns down quieter sounds", min: -COMPRESSOR_LIMITS.thresholdDb[1], max: -COMPRESSOR_LIMITS.thresholdDb[0], step: 1, negate: true, format: (v) => `${v} dB` },
  { key: "ratio", title: "Ratio", detail: "How firmly loud parts are turned down", min: COMPRESSOR_LIMITS.ratio[0], max: COMPRESSOR_LIMITS.ratio[1], log: true, format: (v) => `${v}:1` },
  { key: "attackMs", title: "Reaction (Attack)", detail: "How fast it turns down", min: COMPRESSOR_LIMITS.attackMs[0], max: COMPRESSOR_LIMITS.attackMs[1], log: true, format: (v) => `${v} ms` },
  { key: "releaseMs", title: "Recovery (Release)", detail: "How fast it lets go", min: COMPRESSOR_LIMITS.releaseMs[0], max: COMPRESSOR_LIMITS.releaseMs[1], log: true, format: (v) => `${v} ms` },
  { key: "makeupDb", title: "Boost", detail: "Makes everything louder", min: COMPRESSOR_LIMITS.makeupDb[0], max: COMPRESSOR_LIMITS.makeupDb[1], step: 0.5, format: formatDb },
];
const LOUDNESS = "Loudness equalization (compressor)";
const SOFTEN_TITLE = "Soften loud sounds";

/** The sliders for a compressor: "Soften loud sounds" and Boost in front, the four others for Advanced. `voice`: the mic's pair from the voice setup. */
function compressorSliders(c: Compressor, onChange: (c: Compressor) => void, voice?: Soften): { main: Slider[]; advanced: Slider[] } {
  const number = ({ key, ...s }: (typeof COMPRESSOR_SLIDERS)[number]): Slider => ({ ...s, value: c[key], reset: DEFAULT_COMPRESSOR[key], onChange: (v) => onChange({ ...c, [key]: v }) });
  // Moving it sets only the threshold and ratio; Boost, Reaction and Recovery stay.
  const softenSlider: Slider = {
    title: SOFTEN_TITLE,
    detail: "Makes loud sounds quieter",
    value: Math.round(softenAt(c).a * 100),
    text: softenLabel(c, voice),
    min: 0,
    max: 100,
    step: 5,
    reset: SOFTEN_DEFAULT * 100,
    format: (v) => softenPercent(v / 100),
    onChange: (v) => onChange({ ...c, ...soften(v / 100) }),
  };
  const [boost, ...advanced] = [COMPRESSOR_SLIDERS[4], ...COMPRESSOR_SLIDERS.slice(0, 4)].map(number);
  return { main: [softenSlider, boost], advanced };
}
/** An Advanced that opens past the window's edge comes into view, so its sliders aren't below the fold. */
const showOpened = (e: React.SyntheticEvent<HTMLDetailsElement>) => void (e.currentTarget.open && e.currentTarget.scrollIntoView({ block: "nearest" }));
/** "Advanced (changed)" when the threshold and ratio are no step of "Soften loud sounds", or Reaction or Recovery isn't at its default, so a hidden setting doesn't surprise. */
const advancedTitle = (c: Compressor) => `Advanced${!softenAt(c).exact || c.attackMs !== DEFAULT_COMPRESSOR.attackMs || c.releaseMs !== DEFAULT_COMPRESSOR.releaseMs ? " (changed)" : ""}`;
/** Whole dB with its sign: "+5 dB", "−6 dB", "0 dB". */
const formatWholeDb = (db: number) => `${db > 0 ? "+" : db < 0 ? "−" : ""}${Math.abs(db)} dB`;
/** What a compressor is doing now, from how far it turns the sound down. */
const nowDb = (reduction: number) => `Now ${formatWholeDb(-Math.round(reduction))}`;
const shown = (s: Slider) => s.text ?? s.format(s.negate ? 0 - s.value : s.value);

/** `log`: equal steps multiply the value, which is rounded to two digits. `negate`: shown and moved without the value's minus. */
function EffectSlider(p: Slider & { id?: string; /** For one without a label around it. */ name?: string; describedBy?: string; disabled?: boolean }) {
  const sign = (v: number) => (p.negate ? 0 - v : v);
  const to = (v: number) => (p.log ? Math.log(v / p.min) / Math.log(p.max / p.min) : v);
  const from = (v: number) => (p.log ? Number((p.min * (p.max / p.min) ** v).toPrecision(2)) : v);
  return (
    <input
      id={p.id}
      aria-label={p.name}
      aria-describedby={p.describedBy}
      type="range"
      className={p.min === -p.max ? "has-middle" : undefined}
      disabled={p.disabled}
      min={to(p.min)}
      max={to(p.max)}
      step={p.log ? 0.01 : p.step}
      value={to(sign(p.value))}
      aria-valuetext={shown(p)}
      onChange={(e) => p.onChange(sign(from(e.target.valueAsNumber)))}
      onDoubleClick={() => p.onChange(p.reset)}
      title={resetTip(p.format(sign(p.reset)), p.detail)}
    />
  );
}

/** A slider under its name and value; what it does is in the tooltip, over its name and over the slider. */
function SliderCell(p: Slider) {
  return (
    <label>
      <span className="cap" title={p.detail}>
        {p.title}
      </span>
      <output>{shown(p)}</output>
      <EffectSlider {...p} />
    </label>
  );
}

/** An effect with a switch, under the EQ of a channel or the mic: its head, and its sliders while it is on. */
function EffectStrip(p: {
  title: string;
  info: React.ReactNode;
  /** What it is doing, while it is on. */
  state: string | undefined;
  on: boolean;
  /** Null hides the switch and Reset: something else (the voice setup) has the settings. */
  onSwitch: ((on: boolean) => void) | null;
  resetLabel: string;
  atDefaults: boolean;
  onReset(): void;
  children?: React.ReactNode;
}) {
  const switchId = useId();
  return (
    <section className="effect" aria-label={p.title} data-reset-scope>
      {/* Reset and the title, which opens the explanation, sit outside the label, so a click on them never switches the effect. */}
      <div className="effect-head">
        <b>
          <InfoTip text={p.title}>{p.info}</InfoTip>
        </b>
        <label htmlFor={switchId} className="effect-state" title={p.state}>
          <small>{p.state}</small>
        </label>
        {p.onSwitch && p.on && !p.atDefaults && <ResetButton label={p.resetLabel} onReset={p.onReset} />}
        {p.onSwitch && <input id={switchId} type="checkbox" role="switch" className="switch" aria-label={p.title} checked={p.on} onChange={(e) => p.onSwitch!(e.target.checked)} />}
      </div>
      {p.children}
    </section>
  );
}

/** An effect that is one slider: one row, whose title opens `info`. With `onSwitch` it ends in a switch; off keeps the slider where it was. */
function SliderStrip({ on = true, onSwitch, ...p }: Slider & { info: string; /** Why it can't be used now. */ caption?: string; disabled?: boolean; on?: boolean; onSwitch?(on: boolean): void }) {
  const id = useId();
  return (
    <section className="effect-row" aria-label={p.title}>
      <b>
        <InfoTip text={p.title}>{p.info}</InfoTip>
      </b>
      <label htmlFor={id} className="effect-row-caption" title={p.caption}>
        <small id={`${id}why`}>{p.caption}</small>
      </label>
      <EffectSlider {...p} id={id} name={p.title} describedBy={p.caption && `${id}why`} disabled={p.disabled || !on} />
      <output htmlFor={id}>{on ? shown(p) : "Off"}</output>
      {onSwitch && <input type="checkbox" role="switch" className="switch" aria-label={`${p.title} on`} checked={on} disabled={p.disabled} onChange={(e) => onSwitch(e.target.checked)} />}
    </section>
  );
}

/** A sound to set the effects by, while nothing suitable plays: pick one, Play, Stop. */
export function DemoRow(p: { sounds: DemoSound[]; picked: string; playing: boolean; /** Why it can't play now. */ blocked: string | null; /** The explanation. */ info: string; /** What is going on, if anything. */ caption?: string; onPick(file: string): void; onPlay(on: boolean): void }) {
  const caption = p.blocked ?? p.caption;
  return (
    <section className="demo-row" aria-label="Demo sound">
      <b>
        <InfoTip text="Demo sound">{p.info}</InfoTip>
      </b>
      <small className="effect-row-caption" role="status" title={caption}>{caption}</small>
      <select aria-label="Demo sound" value={p.picked} onChange={(e) => p.onPick(e.target.value)}>
        {p.sounds.map((s) => <option key={s.file} value={s.file}>{s.name}</option>)}
      </select>
      <button className={`button demo-button${p.playing ? " is-on" : ""}`} disabled={!!p.blocked} onClick={() => p.onPlay(!p.playing)}>
        <svg viewBox="0 0 10 10" aria-hidden="true"><path d={p.playing ? "M1 1h8v8H1z" : "M2 .5v9L9.5 5z"} /></svg>
        {p.playing ? "Stop" : "Play"}
      </button>
    </section>
  );
}

/** The explanation that was opened to stay: opening another one from the keyboard closes it. */
let pinnedTip: ((open: false) => void) | undefined;

/**
 * An explanation on demand: `text`, a title with a dotted underline, opens a popover. A title that is explained must
 * not sit in a label, or a click would also flip its switch (SwitchRow). Where there is no title (the EQ graph),
 * `label` names a round "i" instead. It opens on hover, on a click (which keeps it open) and from the keyboard;
 * moving off it (unless clicked), Escape or a click elsewhere closes it. The pointer can go into it to select
 * its text. Its Escape is its own, so it never also cancels the voice setup or closes the preset menu. It sits in
 * the top layer, so a scrolled page or the window's edge can't cut it.
 */
export function InfoTip(p: ({ label: string; text?: undefined } | { label?: undefined; text: string }) & { children: React.ReactNode }) {
  const [open, setOpen] = useState<false | "hover" | "pinned">(false);
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const id = useId();
  const timer = useRef(0);
  const soon = (ms: number, next: () => void) => (clearTimeout(timer.current), void (timer.current = window.setTimeout(next, ms)));
  /** Leaving the title or the explanation: long enough to cross the gap between the two. */
  const leave = () => soon(200, () => setOpen((o) => (o === "hover" ? false : o)));
  useLayoutEffect(() => {
    const el = tip.current;
    if (!el) return;
    if (!open) return void (el.matches(":popover-open") && el.hidePopover());
    if (!el.matches(":popover-open")) el.showPopover();
    if (open === "pinned" && pinnedTip !== setOpen) {
      pinnedTip?.(false);
      pinnedTip = setOpen;
    }
    // Under the button, or over it when there is no room below, from where the title starts; never past the window's edge.
    const place = () => {
      const b = button.current!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const top = b.bottom + 6 + r.height <= innerHeight - 8 ? b.bottom + 6 : Math.max(8, b.top - 6 - r.height);
      el.style.top = `${top}px`;
      el.style.left = `${clamp(p.label ? b.left + b.width / 2 - r.width / 2 : b.left, 8, innerWidth - r.width - 8)}px`;
    };
    place();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // caught on the way down at window, so nothing further on hears it
      setOpen(false);
    };
    const away = (e: PointerEvent) => !button.current?.contains(e.target as Node) && !el.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={p.text ? "tip-text" : "info-button"}
        aria-label={p.label}
        aria-describedby={p.text && id}
        aria-expanded={!!open}
        aria-controls={id}
        onClick={() => setOpen((o) => (o === "pinned" ? false : "pinned"))}
        onPointerEnter={() => soon(120, () => setOpen((o) => o || "hover"))} // one only crossed on the way elsewhere stays shut
        onPointerLeave={leave}
      >
        {p.text ?? "i"}
      </button>
      {/* A press in it starts a selection, which may be dragged past its edge: that keeps it open. */}
      <div ref={tip} id={id} popover="manual" role="tooltip" className="info-tip" onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={leave} onPointerDown={() => setOpen("pinned")}>
        {p.children}
      </div>
    </>
  );
}

/** A switch in a group whose title opens an explanation. Only the title does that; the rest of the row flips the switch. */
function SwitchRow(p: { title: string; on: boolean; onSwitch(on: boolean): void; /** The explanation. */ children: React.ReactNode }) {
  return (
    <li className="row">
      <span className="row-title">
        <InfoTip text={p.title}>{p.children}</InfoTip>
      </span>
      <label className="row-switch">
        <input type="checkbox" role="switch" className="switch" aria-label={p.title} checked={p.on} onChange={(e) => p.onSwitch(e.target.checked)} />
      </label>
    </li>
  );
}

/** The explainer's content: a quiet and a loud sound before (grey) and after (white), at the settings as they are. */
function LoudnessExplainer(p: { settings: Compressor; mic?: boolean }) {
  const { settings: c } = p;
  const rows: [string, number][] = p.mic ? [["Whisper", -38], ["Shouting", -6]] : [["Footsteps", -38], ["Explosions", -6]];
  const width = (db: number) => `${clamp((db + 60) / 60, 0, 1) * 100}%`; // -60 to 0 dBFS
  return (
    <>
      <p>{p.mic ? "Quiet voice easier to hear, loud voice softer." : "Quiet sounds easier to hear, loud ones softer."} Boost then makes everything louder.</p>
      <ul className="info-rows">
        {rows.map(([name, x]) => {
          const change = c.on ? Math.round(curve(x, c.thresholdDb, c.ratio) + c.makeupDb - x) : 0;
          return (
            <li key={name}>
              <span>{name}</span>
              <span className="info-bars" aria-hidden="true">
                <i style={{ width: width(x) }} />
                <b style={{ width: width(x + change) }} />
              </span>
              <output>{formatWholeDb(change)}</output>
            </li>
          );
        })}
      </ul>
    </>
  );
}

/** How far a compressor turns the sound down, in dB, held for a moment so it can be read. */
function useReduction(read: () => Promise<number>, active: boolean) {
  const latest = useRef(read);
  latest.current = read;
  const [reduction, setReduction] = useState(0);
  useEffect(() => {
    if (!active) return void setReduction(0);
    const poll = setInterval(() => latest.current().then((v) => setReduction((held) => Math.max(v, held * 0.8)), () => {}), 100);
    return () => clearInterval(poll);
  }, [active]);
  return reduction;
}

/** How far the mix just went over full scale and whether this channel's EQ is why. Null: it didn't, or nobody asks. */
function useMixOver(mix: Parameters<typeof Equalizer>[0]["mix"], wanted: boolean) {
  const [over, setOver] = useState<(Over & { eq: boolean }) | null>(null);
  const active = wanted && !!mix?.playing;
  const { levels, channel, settings } = mix ?? {};
  useEffect(() => {
    // A new setting makes the old peak meaningless; readings from before it are still on their way for a moment.
    setOver(null);
    if (!active || !levels || !channel) return;
    const settled = performance.now() + 200;
    let held: LevelsNow = {};
    let live = true;
    const stop = paintLoop(50, () =>
      levels()
        .then((read) => {
          const at = performance.now();
          if (!live || at < settled || read.unlimited === undefined) return;
          held = holdLevels(held, read);
          const eq = eqIsWhy(held, channel);
          setOver((old) => {
            const next = overNow(old, read.unlimited, at);
            return next === old ? old : next && { ...next, eq: old?.db === next.db ? old.eq : eq };
          });
        }, () => {}),
    );
    return () => {
      live = false;
      stop();
    };
  }, [active, levels, channel, settings]);
  return over;
}

/** The compressor's numbers at their defaults (on or off doesn't count): no Reset. */
const compressorAtDefaults = (c: Compressor) => COMPRESSOR_SLIDERS.every(({ key }) => c[key] === DEFAULT_COMPRESSOR[key]);
/** Reset puts the numbers back and leaves the switch alone, so the effect keeps running. */
const resetCompressor = (c: Compressor): Compressor => ({ ...DEFAULT_COMPRESSOR, on: c.on });

/** The compressor, on a channel's page and on the Mic page. */
function CompressorStrip(p: {
  settings: Compressor;
  playing: boolean;
  reduction(): Promise<number>;
  onChange(settings: Compressor): void;
  /** The mic's: worded for a voice, with the voice setup, which takes the sliders' place while it runs. */
  mic?: { /** The microphone runs: `playing` is also true while a demo voice does. */ live: boolean; voice?: Soften; setup: React.ReactNode; onSetUp(): void };
}) {
  const { settings, mic } = p;
  const reduction = useReduction(p.reduction, p.playing && settings.on);
  const sliders = compressorSliders(settings, p.onChange, mic?.voice);
  return (
    <EffectStrip
      title={LOUDNESS}
      info={<LoudnessExplainer settings={settings} mic={!!mic} />}
      state={!settings.on ? undefined : p.playing ? nowDb(reduction) : mic ? "Works while the mic is on" : "Works while something plays"}
      on={settings.on}
      onSwitch={mic?.setup ? null : (on) => p.onChange({ ...settings, on })}
      resetLabel={`Reset ${LOUDNESS}`}
      atDefaults={compressorAtDefaults(settings)}
      onReset={() => p.onChange(resetCompressor(settings))}
    >
      {mic?.setup}
      {settings.on && !mic?.setup && (
        <>
          <div className="effect-sliders">{sliders.main.map((s) => <SliderCell key={s.title} {...s} />)}</div>
          <details className="fold effect-advanced" onToggle={showOpened}>
            <summary>{advancedTitle(settings)}</summary>
            <div className="effect-sliders effect-sliders-four">{sliders.advanced.map((s) => <SliderCell key={s.title} {...s} />)}</div>
          </details>
        </>
      )}
      {mic && !mic.setup && (
        <div className="effect-setup">
          <span>
            <InfoTip text="Set it by your voice">Soften loud sounds, boost and mic volume, from four short takes of your voice.</InfoTip>
          </span>
          {/* Works with the compressor off too: the setup switches it on. */}
          <button className="button" disabled={!mic.live} onClick={mic.onSetUp} title={mic.live ? undefined : "Switch the mic on first"}>
            Tune to my voice
          </button>
        </div>
      )}
    </EffectStrip>
  );
}

const NOISE_REMOVAL = "Remove background noise";
const formatStrength = (v: number) => `${Math.round(v * 100)} %`;

/**
 * Sets the mic's compressor from the person's own voice (micsetup.ts does the arithmetic). Each take
 * starts on a button. Nothing changes until the four takes are in; from then on, closing it any way
 * but Keep (Undo, Escape, leaving the page, the mic stopping or changing) puts back the compressor
 * and the mic volume as they were when it opened. Noise removal, pitch and EQ are left as they are.
 */
function VoiceSetup(p: {
  mic: SavedMic;
  inputLevel(): Promise<number>;
  /** The page's own poll of the outgoing level hands each reading here while set: two pollers would split the peaks. */
  outputTap: { current: ((peak: number) => void) | null };
  onMic(mic: SavedMic): void;
  onClose(): void;
}) {
  const [step, setStep] = useState(0);
  const [listening, setListening] = useState(false);
  const [left, setLeft] = useState(0);
  const [db, setDb] = useState(METER_FLOOR_DB);
  const [message, setMessage] = useState<string | null>(null);
  const [result, setResult] = useState<{ tuned: Tuned; makeupDb: number; volumeDb: number; talkOut: number; clipped: boolean } | null>(null);
  const latest = useRef(p);
  latest.current = p;
  const original = useRef({ compressor: p.mic.compressor, volumeDb: p.mic.volumeDb });
  const levels = useRef<Partial<Levels>>({});
  const tuned = useRef<Tuned | null>(null);
  const clipped = useRef(false);
  const applied = useRef(false);
  const kept = useRef(false);
  const apply = (compressor: Compressor, volumeDb: number) => {
    applied.current = true;
    latest.current.onMic({ ...latest.current.mic, compressor, volumeDb });
  };
  // However it closes: unless kept, what it applied goes back. (StrictMode's extra cleanup comes before anything is applied.)
  useEffect(
    () => () => {
      if (applied.current && !kept.current) latest.current.onMic({ ...latest.current.mic, ...original.current });
    },
    [],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && latest.current.onClose();
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  // It opens under the fold of a short window and grows at the end: keep its buttons on screen.
  const box = useRef<HTMLElement>(null);
  useLayoutEffect(() => void box.current?.scrollIntoView({ block: "nearest" }), [step, message, result]);

  const { take, say, line, seconds } = STEPS[step];
  const finish = (samples: number[]) => {
    setListening(false);
    setDb(METER_FLOOR_DB);
    const l = levels.current;
    if (take === "quiet") {
      l.quiet = quietLevel(samples);
      return setStep(1);
    }
    const notHeard = (extra: string) => setMessage(`We didn't hear you. ${extra}`);
    if (take === "check") {
      const t = tuned.current!;
      const talkOut = voiceLevel(samples, l.quiet! + t.compressor.makeupDb + t.volumeDb);
      if (talkOut === null) return notHeard("Talk the way you did a moment ago, then try again.");
      const fix = correct({ makeupDb: t.compressor.makeupDb, volumeDb: t.volumeDb, gainMaxDb: t.gainMaxDb }, talkOut);
      const makeupDb = fix?.makeupDb ?? t.compressor.makeupDb;
      const volumeDb = fix?.volumeDb ?? t.volumeDb;
      if (fix) apply({ ...t.compressor, makeupDb }, volumeDb);
      const moved = makeupDb + volumeDb - t.compressor.makeupDb - t.volumeDb;
      return setResult({ tuned: t, makeupDb, volumeDb, talkOut: talkOut + moved, clipped: clipped.current });
    }
    const level = voiceLevel(samples, l.quiet!);
    if (level === null)
      return notHeard(
        take === "whisper" && latest.current.mic.denoise
          ? "Noise removal can take a whisper for noise: turn Remove background noise down a little, then try again."
          : "Try again, a little closer to the microphone.",
      );
    l[take] = level;
    if (take === "loud") clipped.current = Math.max(...samples) > CLIP_DB;
    if (take !== "loud") return setStep(step + 1);
    const wrong = outOfOrder(l as Levels);
    if (wrong) {
      setMessage(
        wrong === "whisper"
          ? "Your whisper came out nearly as loud as your normal voice. Whisper again, as softly as you would at night."
          : "Your raised voice came out hardly louder than your normal one. Raise it again, as if calling across a room.",
      );
      return setStep(STEPS.findIndex((s) => s.take === wrong));
    }
    tuned.current = tune(l as Levels);
    apply(tuned.current.compressor, tuned.current.volumeDb);
    setStep(step + 1);
  };
  const done = useRef(finish);
  done.current = finish;

  useEffect(() => {
    if (!listening) return;
    const samples: number[] = [];
    let over = false;
    const heard = (peak: number) => {
      if (over) return;
      const level = toDb(peak);
      samples.push(level);
      setDb(Math.max(METER_FLOOR_DB, level));
    };
    const started = performance.now();
    const output = take === "check";
    if (output) latest.current.outputTap.current = heard;
    const poll = output ? undefined : setInterval(() => latest.current.inputLevel().then(heard, () => {}), 50);
    const tick = setInterval(() => {
      const gone = (performance.now() - started) / 1000;
      setLeft(Math.max(0, Math.ceil(seconds - gone)));
      if (gone >= seconds && !over) {
        over = true;
        done.current(samples);
      }
    }, 100);
    setLeft(seconds);
    return () => {
      over = true;
      clearInterval(poll);
      clearInterval(tick);
      if (output) latest.current.outputTap.current = null;
    };
  }, [listening, take, seconds]);

  if (result) {
    const t = result.tuned;
    const rows: [string, string][] = [
      [SOFTEN_TITLE, "Your voice"],
      ["Boost", formatDb(result.makeupDb)],
      ["Mic volume", formatMicVolume(result.volumeDb)],
    ];
    return (
      <section ref={box} className="voice-setup" aria-label="Tune to my voice" aria-live="polite">
        <p className="cap">Your voice, measured</p>
        <ul className="group">
          {rows.map(([title, value]) => (
            <li key={title} className="row row-short">
              <span className="row-title">{title}</span>
              <output>{value}</output>
            </li>
          ))}
        </ul>
        <p className="hint">Your normal voice now peaks around {Math.round(result.talkOut)} dBFS. A whisper comes out a little quieter, a raised voice a little louder.</p>
        {t.limited === "noise" && <p className="notice">Your room is noisy enough that lifting a whisper would lift the noise with it, so whispers stay quiet.</p>}
        {t.limited === "range" && <p className="notice">Your voice is quiet, so whispers stay quieter than they could. Turn the microphone up in Windows (Sound settings, your microphone, Input volume), then run this again.</p>}
        {result.clipped && <p className="notice">Your raised voice nearly clipped before EarShotMixer got it. Turn the microphone down in Windows (Sound settings, your microphone, Input volume), then run this again.</p>}
        <div className="actions actions-tight">
          <button
            className="button button-primary"
            onClick={() => {
              kept.current = true;
              const { thresholdDb, ratio } = latest.current.mic.compressor;
              p.onMic({ ...latest.current.mic, voice: { thresholdDb, ratio } }); // so the slider says "Your voice"
              p.onClose();
            }}
          >
            Keep
          </button>
          <button className="link link-quiet" title="Back to how it was before the setup" onClick={p.onClose}>
            Undo
          </button>
        </div>
      </section>
    );
  }
  return (
    <section ref={box} className="voice-setup" aria-label="Tune to my voice" aria-live="polite">
      <div className="voice-setup-head">
        <p className="cap">
          Step {step + 1} of {STEPS.length}
        </p>
        <div className="ear-progress" aria-hidden="true">
          {STEPS.map((s, i) => (
            <i key={s.take} className={i < step ? "is-done" : i === step ? "is-now" : ""} />
          ))}
        </div>
      </div>
      <p className="voice-setup-say">{say}</p>
      {line && <p className="voice-setup-line">“{line}”</p>}
      {take === "quiet" && !listening && <p className="hint">So EarShotMixer hears your room on its own: fans, hum, whatever is always there.</p>}
      {take === "check" && !listening && <p className="hint">The new settings are on. This checks how you come out, mic EQ and all.</p>}
      <span className="meter meter-wide" role="meter" aria-label="Level now" aria-valuemin={METER_FLOOR_DB} aria-valuemax={0} aria-valuenow={Math.round(db)}>
        <span className="meter-bar" style={{ clipPath: `inset(0 ${(db / METER_FLOOR_DB) * 100}% 0 0)` }} />
      </span>
      {message && !listening && <p className="notice">{message}</p>}
      <div className="actions actions-tight">
        {listening ? (
          <span className="voice-setup-left" role="timer">
            {left} s
          </span>
        ) : (
          <button
            className="button button-primary"
            onClick={() => {
              setMessage(null);
              setListening(true);
            }}
          >
            {message ? "Try again" : take === "quiet" ? "Start" : "Go"}
          </button>
        )}
        <button className="button button-quiet" onClick={p.onClose} title="Esc">
          Cancel
        </button>
      </div>
    </section>
  );
}

/** How loud the voice goes out. On its own, so that 20 levels a second don't render the page and its EQ. */
function MicLevel(p: { level(): Promise<number>; running: boolean; onLevel(peak: number): void; /** Set while the voice setup is measuring. */ tapped: React.RefObject<unknown> }) {
  const [peak, setPeak] = useState(0);
  useEffect(() => {
    if (!p.running) return void setPeak(0);
    let tick = 0;
    const poll = setInterval(() => {
      if (document.hidden) return;
      // Half as often without the focus, like the other meters, but not while the voice setup is measuring.
      const slow = !document.hasFocus() && !p.tapped.current;
      if (slow && tick++ % 2) return;
      p.level().then((v) => {
        p.onLevel(v);
        setPeak((held) => Math.max(v, held * (slow ? 0.64 : 0.8)));
      }, () => {});
    }, 50);
    return () => clearInterval(poll);
  }, [p.level, p.running, p.onLevel, p.tapped]);
  const db = Math.min(0, Math.max(METER_FLOOR_DB, toDb(peak))); // what leaves is never over 0: the limiter
  return (
    <>
      <span className="level-meter">
        <span className="meter meter-wide" role="meter" aria-label="Mic level" aria-valuemin={METER_FLOOR_DB} aria-valuemax={0} aria-valuenow={Math.round(db)}>
          <span className="meter-bar" style={{ clipPath: `inset(0 ${(db / METER_FLOOR_DB) * 100}% 0 0)` }} />
        </span>
        {/* Where the peaks of normal speech belong: -18 to -6 dBFS. */}
        <span className="mic-target" aria-hidden="true">
          <i>Good</i>
        </span>
      </span>
      <output>{p.running ? (db <= METER_FLOOR_DB ? "Silent" : `${Math.round(db)} dBFS`.replace("-", "−")) : "Off"}</output>
    </>
  );
}

/** Where the voice goes: a real microphone, background noise removed, into VB-CABLE, which apps see as a microphone. */
export function Mic(p: {
  mics: Device[];
  /** VB-CABLE's input, when the cable is installed. */
  cable: Device | undefined;
  mic: SavedMic;
  /** The one the mic path uses, or would: first in the list that is there. */
  inUse: string | null;
  autoSwitch: boolean;
  onAutoSwitch(enabled: boolean): void;
  headsets: LearnedHeadset[];
  /** The headset's model name while it is switched off: Windows still lists its mic. */
  headsetAway: string | null;
  /** "Find out why": opens Troubleshoot with a check. */
  onWhy(): void;
  status: MicSnapshot;
  level(): Promise<number>;
  /** The voice at the compressor's input since the last call, for the voice setup. */
  inputLevel(): Promise<number>;
  /** How far the compressor turned the voice down since the last call, in dB. */
  reduction(): Promise<number>;
  onMic(mic: SavedMic): void;
  onRefresh(): void;
  onCableSite(): void;
  /** VB-CABLE is installed and waits for a restart of Windows. */
  cableWaits: boolean;
  onRestart(): Promise<void>;
  onSetup(): void;
  graph: GraphView;
  onGraph(view: GraphView): void;
  /** The outgoing voice, for the Mic EQ's analyser. */
  spectrum: (() => Promise<number[] | null>) | null;
  onAnalysing(on: boolean): void;
  onBrowsePresets(): void;
  /** Where "Test mic" plays the voice. Null: there is no output yet. */
  listenOn: string | null;
  testing: boolean;
  onTesting(on: boolean): void;
  demo: Parameters<typeof DemoRow>[0];
}) {
  const [checked, setChecked] = useState(false);
  const mics = p.mics.filter((d) => !isCable(d)); // the cable's own output is what apps listen to, not a mic to clean
  const nameOf = (m: { id: string; name: string }) => mics.find((d) => d.id === m.id)?.name ?? m.name;
  const online = (m: { id: string; name: string }) => deviceOnline(m, mics, p.headsetAway);
  const available = mics.filter((d) => !p.mic.list.some((m) => m.id === d.id));
  const running = p.mic.on && p.status.running && !p.status.error;
  const outputTap = useRef<((peak: number) => void) | null>(null);
  const heard = useCallback((v: number) => {
    outputTap.current?.(v);
    const now = performance.now();
    if (now >= settled.current) setOver((held) => overNow(held, v, now));
  }, []);
  // A new setting or mic makes the old peak meaningless; readings from before it are still on their way for a moment.
  const [over, setOver] = useState<Over | null>(null);
  const settled = useRef(0);
  useEffect(() => {
    settled.current = performance.now() + 200;
    setOver(null);
  }, [p.mic.eq, p.mic.volumeDb, p.mic.compressor, p.mic.pitch, p.mic.denoise, p.mic.strength, p.inUse, running]);
  // The voice setup ends (and puts back what it changed) when the mic stops or another one takes over.
  const [settingUp, setSettingUp] = useState(false);
  useEffect(() => setSettingUp(false), [running, p.inUse]);
  const { pitch, compressor } = p.mic;
  const setPitch = (change: Partial<MicPitch>) => p.onMic({ ...p.mic, pitch: { ...pitch, ...change } });

  if (!p.cable) {
    return (
      <div className="page">
        <h2>Virtual microphone</h2>
        <p className="hint">
          EarShotMixer cleans up your microphone and hands the result to Discord, Teams and your games as a microphone of its own. That needs a virtual audio cable, VB-CABLE. EarShotMixer brings it
          along; Setup installs it.
        </p>
        <CableCredit onSite={p.onCableSite} />
        {p.cableWaits ? (
          <CableRestart onRestart={p.onRestart} />
        ) : (
          <>
            <div className="actions">
              <button className="button button-primary" onClick={p.onSetup}>
                Install it in Setup
              </button>
              <button className="button" onClick={() => (setChecked(true), p.onRefresh())}>
                Check again
              </button>
            </div>
            <p className="hint hint-below" role="status">{checked ? "Not there yet. After installing it, Windows has to restart before it shows up." : "Install it, restart Windows, then come back here."}</p>
          </>
        )}
      </div>
    );
  }
  const pinned = p.mic.list.find((m) => m.id === p.mic.chosen);
  /** What the list does now, under it. What describes the list is the explanation of its heading instead. */
  const order =
    p.mic.list.length === 0
      ? "Add the microphone you talk into."
      : pinned && p.autoSwitch
        ? `You picked ${shortName(nameOf(pinned), mics)} by hand.`
        : p.mic.list.length > 1 && !p.autoSwitch && `Only ${shortName(nameOf(pinned ?? p.mic.list[0]), mics)} is used. It never switches by itself.`;
  const about =
    pinned && p.autoSwitch
      ? null
      : p.mic.list.length === 1
        ? available.length > 0 && "Add a second one to fall back on when this one is off or unplugged."
        : p.mic.list.length > 1 && p.autoSwitch && "In your order of preference. When one is switched off or unplugged, the next one goes live by itself.";
  const broadcast = isBroadcast(mics.find((d) => d.id === p.inUse)?.name);
  const canTest = running && !!p.listenOn;
  const testLine = !p.mic.on ? "Switch the mic on first" : p.status.error ? "Mic failed" : !p.status.running ? "Starting" : !p.listenOn ? "Add your headphones in Devices first" : `On ${p.listenOn}`;
  return (
    <div className="page page-mic">
      <h2>{about ? <InfoTip text="You talk into">{about}</InfoTip> : "You talk into"}</h2>
      {p.mic.list.length > 0 && (
        <DeviceOrder
          items={p.mic.list}
          kind="mic"
          nameOf={(m) => nameOf(m) || "Unknown microphone"}
          devices={mics}
          headsets={p.headsets}
          stateOf={(m) => (m.id === p.inUse && running ? "active" : online(m) ? "online" : "offline")}
          onItems={(list) => p.onMic({ ...p.mic, list, chosen: list.some((m) => m.id === p.mic.chosen) ? p.mic.chosen : null, on: p.mic.on && list.length > 0 })}
          chosen={p.mic.chosen}
          selected={p.mic.on ? p.inUse : null}
          unused={(m) => !p.autoSwitch && m.id !== p.inUse}
          use="Use this"
          useTitle="Talk into this one now, whatever the order says"
          canUse={p.mic.list.length > 1}
          onUse={(m) => p.onMic({ ...p.mic, chosen: m.id })}
        />
      )}
      {(order || pinned) && (
        <p className="hint hint-below">
          {order}
          {pinned && <> <FollowOrder onClick={() => p.onMic({ ...p.mic, chosen: null })} /></>}
        </p>
      )}
      {p.mic.list.length > 1 && (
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
              <span className="row-title" title={d.name}>{shortName(d.name, mics)}</span>
              <button className="link" onClick={(e) => (focusNext(e.currentTarget.closest("ul"), '[aria-label="Mic on"]'), p.onMic({ ...p.mic, list: [...p.mic.list, { id: d.id, name: d.name }] }))}>
                Add
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Stays in view under the toolbar while the page scrolls, so the level and the test are there while tuning below. */}
      <div className="mic-test-dock">
        <section className={`mic-test${p.testing ? " is-testing" : ""}`} aria-label="Mic test">
          <button className={`button mic-test-button${p.testing ? " is-on" : " button-primary"}`} disabled={!canTest} onClick={() => p.onTesting(!p.testing)} title={p.testing ? "About 0.1 s late" : undefined}>
            {p.testing ? "Stop testing" : "Test mic"}
          </button>
          <span className="mic-test-text">
            <b>
              <InfoTip text={p.testing ? "You hear yourself" : "Hear how you sound"}>With all effects and EQ.</InfoTip>
            </b>
            <small title={testLine}>{testLine}</small>
          </span>
          <MicLevel level={p.level} running={running} onLevel={heard} tapped={outputTap} />
        </section>
      </div>

      {p.mic.on && p.status.error && (
        <p className="notice notice-below">
          {p.status.error}
          <button className="link" onClick={p.onWhy}>
            Find out why
          </button>
        </p>
      )}
      <p className="hint hint-below mic-hint">
        {running ? (
          <>
            Talk normally: the loudest parts should reach “Good”. In Discord, Teams and your games, pick <strong>EarShotMixer Mic</strong> as the microphone. “EarShotMixer Mic Feed” is the cable's other end, not a microphone.
          </>
        ) : p.inUse ? (
          "While this is off, apps that use EarShotMixer Mic hear silence. Switch it on at the top, or pick your real microphone in the app."
        ) : (
          "Add the microphone you talk into first."
        )}
      </p>

      <Equalizer volume={{ db: p.mic.volumeDb, over: over?.db ?? 0, onChange: (volumeDb) => p.onMic({ ...p.mic, volumeDb }) }} preset={p.mic.eq} correction={undefined} bypass={false} accent={channelColor("mic")} demo={{ ...p.demo, blocked: settingUp ? "Finish Tune to my voice first" : p.demo.blocked }} morphKey={`mic|${p.mic.presetName.replace(/ \(edited\)$/, "")}`} onBrowsePresets={p.onBrowsePresets} spectrum={p.spectrum} source="Voice" graph={p.graph} onGraph={p.onGraph} onAnalysing={p.onAnalysing} onPreset={(eq) => p.onMic({ ...p.mic, eq })} />

      <SliderStrip title="Mic volume" info="Use this, not Windows' slider." value={p.mic.volumeDb} min={-12} max={12} step={0.5} reset={0} format={formatMicVolume} onChange={(volumeDb) => p.onMic({ ...p.mic, volumeDb })} />
      <SliderStrip
        title={NOISE_REMOVAL}
        info="Fans, keys and room hum."
        caption={broadcast ? "NVIDIA Broadcast already does this" : undefined}
        disabled={broadcast}
        on={!broadcast && p.mic.denoise}
        onSwitch={(denoise) => p.onMic({ ...p.mic, denoise })}
        value={p.mic.strength}
        min={0.05} // nothing removed is the switch
        max={1}
        step={0.05}
        reset={1}
        format={formatStrength}
        onChange={(strength) => p.onMic({ ...p.mic, strength })}
      />
      <SliderStrip title="Pitch" info="Lower also sounds bigger. Adds about 10 ms." detail="In cents, hundredths of a semitone" on={pitch.on} onSwitch={(on) => setPitch({ on })} value={pitch.cents} min={PITCH_LIMITS[0]} max={PITCH_LIMITS[1]} step={5} reset={DEFAULT_PITCH.cents} format={formatCents} onChange={(cents) => setPitch({ cents })} />
      <CompressorStrip
        settings={compressor}
        playing={running || p.demo.playing}
        reduction={p.reduction}
        onChange={(c) => p.onMic({ ...p.mic, compressor: c })}
        mic={{
          live: running,
          voice: p.mic.voice,
          setup: settingUp && <VoiceSetup mic={p.mic} inputLevel={p.inputLevel} outputTap={outputTap} onMic={p.onMic} onClose={() => setSettingUp(false)} />,
          onSetUp: () => (p.demo.onPlay(false), setSettingUp(true)),
        }}
      />
      <CableCredit onSite={p.onCableSite} />
    </div>
  );
}
