import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LearnedHeadset, Device, Compressor, MicPitch, MicSnapshot } from "../api";
import { formatDb } from "../eqmath";
import { METER_FLOOR_DB, deviceOnline, isBroadcast, isCable, shortName } from "../devices";
import { DEFAULT_PITCH, PITCH_LIMITS } from "../store";
import { CLIP_DB, STEPS, correct, outOfOrder, quietLevel, overNow, toDb, tune, voiceLevel } from "../micsetup";
import type { Levels, Over, Tuned } from "../micsetup";
import type { GraphView, SavedMic } from "../store";
import { Equalizer } from "../parts/Equalizer";
import { CableCredit, CableRestart, channelColor, focusNext } from "../parts/common";
import { DeviceOrder, FollowOrder } from "../parts/DeviceOrder";
import { CompressorStrip, DemoRow, NOISE_REMOVAL, SOFTEN_TITLE, SliderStrip, formatMicVolume, formatStrength } from "../parts/effects";
import { InfoTip, SwitchRow } from "../parts/InfoTip";

/** The mic's two sliders with a middle say the direction in words, not with a sign. */
const formatCents = (v: number) => (v === 0 ? "Normal" : `${Math.abs(v)} ${v > 0 ? "higher" : "lower"}`);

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
        {result.clipped && <p className="notice">Your raised voice nearly clipped before EarMixer got it. Turn the microphone down in Windows (Sound settings, your microphone, Input volume), then run this again.</p>}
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
      {take === "quiet" && !listening && <p className="hint">So EarMixer hears your room on its own: fans, hum, whatever is always there.</p>}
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
  presets: React.ReactNode;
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
          EarMixer cleans up your microphone and hands the result to Discord, Teams and your games as a microphone of its own. That needs a virtual audio cable, VB-CABLE. EarMixer brings it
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
            Talk normally: the loudest parts should reach “Good”. In Discord, Teams and your games, pick <strong>EarMixer Mic</strong> as the microphone. “EarMixer Mic Feed” is the cable's other end, not a microphone.
          </>
        ) : p.inUse ? (
          "While this is off, apps that use EarMixer Mic hear silence. Switch it on at the top, or pick your real microphone in the app."
        ) : (
          "Add the microphone you talk into first."
        )}
      </p>

      <Equalizer volume={{ db: p.mic.volumeDb, over: over?.db ?? 0, onChange: (volumeDb) => p.onMic({ ...p.mic, volumeDb }) }} preset={p.mic.eq} correction={undefined} bypass={false} accent={channelColor("mic")} demo={{ ...p.demo, blocked: settingUp ? "Finish Tune to my voice first" : p.demo.blocked }} morphKey={`mic|${p.mic.presetName.replace(/ \(edited\)$/, "")}`} onBrowsePresets={p.onBrowsePresets} presets={p.presets} spectrum={p.spectrum} source="Voice" graph={p.graph} onGraph={p.onGraph} onAnalysing={p.onAnalysing} onPreset={(eq) => p.onMic({ ...p.mic, eq })} />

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
