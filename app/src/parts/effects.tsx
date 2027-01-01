import { useEffect, useId, useRef, useState } from "react";
import type { Compressor } from "../api";
import { clamp, formatDb } from "../eqmath";
import { COMPRESSOR_LIMITS, DEFAULT_COMPRESSOR } from "../store";
import { SOFTEN_DEFAULT, curve, soften, softenAt, softenLabel, softenPercent } from "../micsetup";
import type { Soften } from "../micsetup";
import type { DemoSound } from "../demos";
import { InfoTip } from "./InfoTip";

/** Every slider goes back on a double-click, and its tooltip says so in these words. */
export const resetTip = (to: string, detail?: string) => `${detail ? `${detail}. ` : ""}Double-click to reset (${to})`;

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
export const formatMicVolume = (db: number) => (db === 0 ? "Normal" : `${Math.abs(db)} dB ${db > 0 ? "louder" : "quieter"}`);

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
export const SOFTEN_TITLE = "Soften loud sounds";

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
export const showOpened = (e: React.SyntheticEvent<HTMLDetailsElement>) => void (e.currentTarget.open && e.currentTarget.scrollIntoView({ block: "nearest" }));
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
export function SliderStrip({ on = true, onSwitch, ...p }: Slider & { info: string; /** Why it can't be used now. */ caption?: string; disabled?: boolean; on?: boolean; onSwitch?(on: boolean): void }) {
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

/** The compressor's numbers at their defaults (on or off doesn't count): no Reset. */
const compressorAtDefaults = (c: Compressor) => COMPRESSOR_SLIDERS.every(({ key }) => c[key] === DEFAULT_COMPRESSOR[key]);
/** Reset puts the numbers back and leaves the switch alone, so the effect keeps running. */
const resetCompressor = (c: Compressor): Compressor => ({ ...DEFAULT_COMPRESSOR, on: c.on });

/** The compressor, on a channel's page and on the Mic page. */
export function CompressorStrip(p: {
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

export const NOISE_REMOVAL = "Remove background noise";
export const formatStrength = (v: number) => `${Math.round(v * 100)} %`;
