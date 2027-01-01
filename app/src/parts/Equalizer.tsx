import { useEffect, useMemo, useRef, useState } from "react";
import type { Band, Kind, Preset } from "../api";
import EqGraph from "../EqGraph";
import { DB_RANGE, F_MAX, F_MIN, clamp, combine, formatDb, formatHz, parseValue, peakDb } from "../eqmath";
import { EQ_OFF, overText } from "../findings";
import { overNow, volumeBelow } from "../micsetup";
import type { Over } from "../micsetup";
import type { GraphView } from "../store";
import { eqIsWhy, holdLevels } from "../headroom";
import type { LevelsNow } from "../headroom";
import { paintLoop } from "../paint";
import { CompressorStrip, DemoRow, NOISE_REMOVAL, SliderStrip, formatMicVolume, formatStrength, showOpened } from "./effects";
import { InfoTip } from "./InfoTip";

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
    // A hidden window (EarMixer lives in the tray) gets no animation frames, and the engine can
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
  /** The bar of favourite presets, above the graph. */
  presets: React.ReactNode;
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
      {p.presets}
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
          caption={p.noiseRemoval.at48k ? undefined : "Needs EarMixer Chat at 48 kHz in Windows"}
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
