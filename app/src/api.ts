import type { ExtraChannel } from "./devices";
import { versionOf } from "./updates";
import type { QuickState } from "./tray";
import type { WidgetPlace } from "./store";
import { curve } from "./micsetup";
// Everything the UI needs from outside the webview goes through these interfaces. The Tauri
// implementations are built in main.tsx; a browser preview (plain `npm run dev`) gets the mocks.

export type Kind = "peak" | "lowShelf" | "highShelf";
export interface Band { kind: Kind; fc: number; gainDb: number; q: number }
export interface Preset { preampDb: number; bands: Band[] }
/** `spatial`: spatial sound (Atmos, DTS, Sonic) is switched on for it in Windows. */
export interface Device { id: string; name: string; channels: number; sampleRate: number; spatial?: boolean }
/** The virtual device apps play into, and the real outputs in order of preference, each with its own EQ. */
export interface Plan {
  /** One per virtual device apps play into, each with its own volume (0 to 1, linear) and EQ. Mixed together.
   *  `noiseRemoval`: RNNoise strength 0 to 1 before the compressor; the engine applies it on "chat" at 48 kHz only. */
  channels: { id: string; from: string; volume: number; preset: Preset; compressor: Compressor; noiseRemoval: number }[];
  outputs: { id: string; preset: Preset }[];
}
export type Status = { state: "stopped" } | { state: "running"; output: string } | { state: "reconnecting"; error: string };
/** `refused`: outputs that should be playing and don't work, by id: they don't open, or stop right away. */
export interface Snapshot { status: Status; bypass: boolean; refused: Record<string, { name: string; error: string }> }

/** A polled value comes back from the backend as a fresh object every call, so React would
 *  re-render for a value that never changed. Use with the updating form of a setter:
 *  `setStatus(unchanged(s.status))` keeps the old object when the new one says the same. */
export const unchanged =
  <T,>(next: T) =>
  (old: T): T =>
    JSON.stringify(old) === JSON.stringify(next) ? old : next;

export interface EngineApi {
  listOutputs(): Promise<Device[]>;
  snapshot(): Promise<Snapshot>;
  /** `null` stops audio. The engine plays on the first output that is switched on and moves by itself. */
  setPlan(plan: Plan | null): Promise<void>;
  /** Live EQ edit for the output that is playing. */
  setBypass(bypass: boolean): Promise<void>;
  /** Presets play without their headroom cut; a limiter keeps the peaks in. */
  setLoud(loud: boolean): Promise<void>;
  /** Turns the analyser tap on or off. It only costs anything while it's on. */
  setAnalysing(on: boolean): Promise<void>;
  /** dBFS per log-spaced band from 20 Hz to 20 kHz of what is playing, or null while the analyser is off. */
  spectrum(bands: number): Promise<number[] | null>;
  /** The same for one channel, before its own EQ or after it. Null while the analyser is off or the channel isn't playing through EarMixer. */
  channelSpectrum(channel: string, afterEq: boolean, bands: number): Promise<number[] | null>;
  /** Plays the ear test's signal in place of everything else; null puts the audio back. Levels are RMS dBFS. */
  setProbe(tone: { hz: number; db: number; referenceDb: number } | null): Promise<void>;
  /**
   * Plays a demo sound (`demos.ts`) over and over in place of `channel`'s live sound, through all its effects, instead of any demo before it.
   * "mic": through the mic's effects on `output`, and never into the virtual microphone.
   */
  playDemo(channel: string, samples: Float32Array, output: string): Promise<void>;
  /** The live sound is back everywhere. */
  stopDemo(): Promise<void>;
  /** The most a channel's compressor turned it down by since the last call, in dB. */
  channelReduction(channel: string): Promise<number>;
  /**
   * Peak levels since the last call, linear: 1 is full scale. Per channel key as it enters the mix, "<key>:before-eq" the same without its EQ,
   * "mixed" their sum, "unlimited" that after the correction and before the limiter (so it can be over 1), "out" what leaves.
   */
  levels(): Promise<Record<string, number>>;
  /** `skipped`: the type codes ("HP", "NO") of the filters in the text that couldn't be used. */
  parsePreset(text: string): Promise<{ preset: Preset; skipped: string[] }>;
}

export interface WindowApi {
  minimize(): void;
  toggleMaximize(): void;
  close(): void;
  /** Ends the app; `close` only hides it. */
  quit(): void;
  /** Called when the window goes to the tray (closed, not minimized). Resolves to the unsubscribe. */
  onHidden(callback: () => void): Promise<() => void>;
}

/** How setup.ps1 starts the line that says why VB-CABLE wasn't installed. */
export const CABLE_FAILED = "VB-CABLE failed: ";

export interface SetupApi {
  /**
   * Installs the virtual audio device, and VB-CABLE too with `cable`, both under one Windows prompt. What is there already is left alone.
   * Rejects with a readable reason. VB-CABLE going wrong doesn't reject: it is a line that starts with `CABLE_FAILED`.
   */
  installDevice(cable: boolean): Promise<string[]>;
  restartWindows(): Promise<void>;
  /** Names the device's endpoint "EarMixer". No prompt. */
  nameDevice(): Promise<string[]>;
  /** Installs the virtual device for that channel. Windows asks for permission. */
  addChannelDevice(channel: ExtraChannel): Promise<string[]>;
  openSoundSettings(): Promise<void>;
  /** Id of the output Windows plays to by default. */
  defaultOutput(): Promise<string | null>;
  /** Makes the virtual device the Windows default; quitting gives back the output it had. Rejects when Windows refuses. */
  makeDefault(): Promise<void>;
}

export interface About { version: string; commit: string; dev: boolean }

export interface InfoApi {
  /** One Windows notification, under the app's name. */
  notify(title: string, text: string): Promise<void>;
  about(): Promise<About>;
  /** The newest released version, like "0.4.0", asked from GitHub. */
  latestVersion(): Promise<string>;
  /** The newest release in the browser. */
  openRelease(): Promise<void>;
  /** Saves a text file to Downloads. Resolves to the name it got: a taken one gets " (1)". */
  saveExport(name: string, text: string): Promise<string>;
  openDownloads(): Promise<void>;
  /** Seconds since the keyboard or mouse was last touched. */
  idleSeconds(): Promise<number>;
}

/** What a headset says about itself beyond audio. Fields it can't report stay null. */
export interface HeadsetState {
  model: string | null;
  /** The app is talking to it. A model without this was off when its receiver stopped answering (a USB error, sleep). */
  connected: boolean;
  online: boolean | null;
  /** 0 to 1. */
  battery: number | null;
  /** On the charger, or just off it: there is no percent then. */
  charging: boolean | null;
  micMuted: boolean | null;
  /** The headset's own volume knob, 0 to 1. Null until it has been turned. */
  volume: number | null;
  /** Game and chat side of a ChatMix dial, each 0 to 1: both full in the middle. */
  dial: [number, number] | null;
  /** Counts what the device said by itself that we can't read: someone is doing something at it that we don't follow. */
  activity: number;
}

/** What a headset model can do. The Settings page builds that headset's section from this. */
export interface HeadsetFeatures {
  model: string;
  dial: boolean;
  /** `names`: what the values are called, from `min` up. Empty: a plain level. */
  settings: { key: string; label: string; min: number; max: number; names: string[] }[];
  /** Width and height of a 1-bit display we may draw on. */
  display: [number, number] | null;
  /** The battery level comes in this many equal steps. Null: in percent. */
  batterySteps: number | null;
}

export interface HeadsetApi {
  state(): Promise<HeadsetState>;
  /** Null: no headset we know is plugged in. */
  features(): Promise<HeadsetFeatures | null>;
  set(key: string, value: number): Promise<void>;
  /** One bit per pixel, row by row, most significant bit first. */
  draw(bits: Uint8Array): Promise<void>;
  /** Gives the display back to the headset's own UI. */
  releaseDisplay(): Promise<void>;
  /** Have the dial report its position to us instead of the hardware using it by itself. */
  setDial(enabled: boolean): Promise<void>;
  subscribe(onChange: (state: HeadsetState) => void): Promise<() => void>;
}

/** What a headset without a table did during a step of the check. `at`: seconds since the step began. */
export type CheckEvent = { at: number } & ({ kind: "message"; from: string; bytes: number[]; times: number } | { kind: "listed"; listed: boolean } | { kind: "mic"; silent: boolean });
/** A message of the headset's receiver, or how one starts. */
export interface LearnedSign { from: string; bytes: number[] }
/** What the check learned to read from one headset (learned.rs). Each part stands on its own: null was not learned, and nothing is shown for it. */
export interface LearnedRule {
  outputName: string;
  power: { off: LearnedSign; on: LearnedSign } | null;
  charging: { kind: LearnedSign; at: number; value: number } | null;
  battery: { kind: LearnedSign; at: number; min: number; max: number } | null;
}
/** What a learned headset says. Each is null when it wasn't learned, and until the headset has said it: it is only listened to. `battery`: 0 to 1. */
export interface LearnedHeadset { name: string; online: boolean | null; charging: boolean | null; battery: number | null }

export interface CheckFindings {
  recording: {
    receiver: { from: string; usagePage: number; usage: number }[];
    mic: boolean;
    /** The battery levels the receiver declares that it can send. */
    levels: NonNullable<LearnedRule["battery"]>[];
    steps: { id: string; pressed: number | null; events: CheckEvent[]; overflow: boolean }[];
  };
  rule: LearnedRule | null;
  /** Windows stops listing it while it is off, which needs no rule. */
  windowsFollows: boolean;
  micFollows: boolean;
}

/** The guided check of a headset we can't read, and the headsets it taught us to follow. It only ever listens. */
export interface CheckApi {
  /** Part of the output's name of every headset with a plugin, plugged in or not. Those are left to their plugin. */
  plugins(): Promise<string[]>;
  /** `output` and `mic` are device ids, `name` what both their names contain. */
  start(output: string, name: string, mic: string | null): Promise<void>;
  /** The next step (`CHECK_STEPS`). The same one again starts it over. */
  step(id: string): Promise<void>;
  /** The user says they did it. */
  pressed(): Promise<void>;
  /** What the step has seen so far. */
  live(): Promise<CheckEvent[]>;
  finish(): Promise<CheckFindings>;
  stop(): Promise<void>;
  /** An empty GitHub issue in the browser. Passes nothing along. */
  openIssue(): Promise<void>;
  /** The rules to follow from now on. Resolves to what those headsets say. */
  setLearned(rules: LearnedRule[]): Promise<LearnedHeadset[]>;
  subscribe(onChange: (learned: LearnedHeadset[]) => void): Promise<() => void>;
}

/** The way in for an AI agent: a local MCP endpoint whose messages are answered by the UI (`agent.ts`). */
export interface AgentApi {
  /** Opens or closes the endpoint. Resolves to its URL while open. Rejects when the port is taken. */
  setEnabled(enabled: boolean, token: string): Promise<string | null>;
  /** `answer` gets every JSON-RPC message and resolves to the response, or null for a notification. */
  subscribe(answer: (message: string) => Promise<string | null>): Promise<() => void>;
}

export type HotkeyAction = "previous-sound" | "next-sound" | "bypass" | "mic";

export interface HotkeyApi {
  /** Replaces the global shortcuts; none switches them off. Resolves to the keys another program already owns. */
  set(keys: [action: HotkeyAction, keys: string][]): Promise<string[]>;
  /** Calls `onAction` when a shortcut is pressed, in any app. Resolves to the unsubscribe function. */
  subscribe(onAction: (action: HotkeyAction) => void): Promise<() => void>;
}

/** The quick controls' windows. The UI owns what they show: see `tray.ts`. */
export interface TrayApi {
  /** Calls `onPick` with the id of what was clicked. "hello": the quick controls opened and want the state. */
  subscribe(onPick: (id: string) => void): Promise<() => void>;
  /** What the flyout and the desktop widget show. */
  setQuick(state: QuickState): Promise<void>;
  /** Puts the widget on the desktop, at the latest of `places` whose monitor is there, or takes it away. */
  setWidget(on: boolean, places: WidgetPlace[]): Promise<void>;
  /** The user dragged the widget somewhere. */
  onWidgetMoved(callback: (place: WidgetPlace) => void): Promise<() => void>;
}

/** What the quick controls' own window needs (Quick.tsx). */
export interface QuickApi {
  subscribe(onState: (state: QuickState) => void): Promise<() => void>;
  /** An id for `trayPick`. */
  pick(id: string): void;
  openApp(): void;
  /** Closes the flyout. The widget stays. */
  close(): void;
  /** The size of the content, for the window to take. */
  fit(width: number, height: number): void;
}

/** An app with an audio session. `device` is where it is pinned; null means it follows the Windows default. */
/** Raw pixels of an app icon: `width * height * 4` RGBA bytes. */
export interface Icon { width: number; height: number; rgba: number[] }

/** `device` is where the app is pinned, `playing` where it has a running stream: an app with its own output setting ignores the pin. */
export interface AudioApp { pid: number; name: string; path: string; device: string | null; playing: string[]; /** Where the Windows volume mixer has it muted. */ muted: string[] }

/** Which app plays into which device: the per-app output setting of the Windows volume mixer. */
export interface AppsApi {
  list(): Promise<AudioApp[]>;
  /** Pins an app to a device; `null` lets it follow the default again. Windows remembers it per app. */
  assign(pid: number, device: string | null): Promise<void>;
  /** The icon Windows shows for that executable, or null. */
  icon(path: string): Promise<Icon | null>;
  /** The apps that record right now; `playing` is what they record from. */
  recording(): Promise<AudioApp[]>;
  /** How many programs with sound open now Windows doesn't let us read. They are missing in the two lists. */
  unreadable(): Promise<number>;
  /** Unmutes one process in the Windows volume mixer. */
  unmute(pid: number): Promise<void>;
}

/** What Windows does with the sound outside EarMixer. Troubleshoot reads it, and changes one thing when its button is clicked. The Output in the Mixer is the volume and mute of the Game device. */
export interface SoundApi {
  /** Playback devices switched off in Windows; `listOutputs` leaves them out. */
  disabled(): Promise<{ id: string; name: string }[]>;
  /** Id of the output Windows gives calls. */
  callsOutput(): Promise<string | null>;
  callsToUs(): Promise<void>;
  volume(device: string): Promise<{ muted: boolean; level: number }>;
  setMuted(device: string, muted: boolean): Promise<void>;
  /** Where the slider in Windows stands, 0 to 1. */
  setLevel(device: string, level: number): Promise<void>;
  /** Turns it down by a linear gain from where it stands, and mutes it if asked. */
  lower(device: string, gain: number, mute: boolean): Promise<void>;
  /** `onChange` whenever that device's volume or mute changes, whoever changed it. One device at a time. */
  followVolume(device: string, onChange: () => void): Promise<() => void>;
  /** That device's page in Windows' Settings. */
  openDevice(device: string): Promise<void>;
  /** The page a game's setting is advised on (`gameadvice.ts`), in the browser. */
  openAdvice(source: string): Promise<void>;
}

export async function tauriSound(): Promise<SoundApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  // One after the other, or two steps of a drag could change places.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T,>(command: string, args: Record<string, unknown>): Promise<T> => {
    const done = last.then(() => invoke<T>(command, args));
    last = done.catch(() => {});
    return done;
  };
  return {
    disabled: () => invoke("disabled_outputs"),
    callsOutput: () => invoke("calls_output"),
    callsToUs: () => invoke("calls_to_us"),
    volume: (device) => inTurn("device_volume", { device }),
    setMuted: (device, muted) => inTurn("mute_device", { device, muted }),
    setLevel: (device, level) => inTurn("set_device_level", { device, level }),
    lower: (device, gain, mute) => inTurn("lower_device", { device, gain, mute }),
    followVolume: async (device, onChange) => {
      const stop = await listen("device-volume", onChange);
      await invoke("follow_volume", { device }).catch(() => {}); // it is also read now and then
      return stop;
    },
    openDevice: (device) => invoke("open_device_settings", { device }),
    openAdvice: (source) => invoke("open_advice", { source }),
  };
}

export interface StartupApi {
  startsWithWindows(): Promise<boolean>;
  /** Rejects with a readable message when it can't be changed (e.g. a development build). */
  setStartsWithWindows(enabled: boolean): Promise<void>;
}

export type LogLevel = "info" | "warn" | "error";
export interface LogEntry { level: LogLevel; message: string }

export interface LogApi {
  /** Calls `onEntry` for every engine log line from now on. Resolves to the unsubscribe function. */
  subscribe(onEntry: (entry: LogEntry) => void): Promise<() => void>;
  openFolder(): Promise<void>;
}

export interface AutoEqEntry { name: string; source: string; path: string }

/** The AutoEq headphone database on GitHub. Fetched on demand, nothing is bundled. */
export interface AutoEqApi {
  index(): Promise<AutoEqEntry[]>;
  fetchPreset(entry: AutoEqEntry): Promise<string>;
}

/** Shifts the voice up or down, -100 to +100 cents (hundredths of a semitone). */
export interface MicPitch { on: boolean; cents: number }
/** Evens a sound out, on the mic and on each channel: above `thresholdDb` it is turned down by `ratio`, then everything is lifted by `makeupDb`. Ranges are held in effects.rs. */
export interface Compressor { on: boolean; thresholdDb: number; ratio: number; attackMs: number; releaseMs: number; makeupDb: number }
export interface MicSnapshot { running: boolean; error: string | null }

/** The microphone path: a real mic, background noise removed, played into VB-CABLE, which apps see as a microphone. */
export interface MicApi {
  listMics(): Promise<Device[]>;
  /** `from` a microphone, `into` the cable's input, `monitor` an output to hear yourself on. `null` stops. A path that dies is reopened by itself. */
  setMic(route: { from: string; into: string; monitor: string | null } | null): Promise<void>;
  /** How much background noise is removed: 0 none, 1 all RNNoise can. */
  setStrength(strength: number): Promise<void>;
  /** The mic's volume, -12 to +12 dB. */
  setVolume(db: number): Promise<void>;
  setPitch(pitch: MicPitch): Promise<void>;
  setCompressor(compressor: Compressor): Promise<void>;
  setEq(preset: Preset): Promise<void>;
  /** The analyser behind `spectrum` only runs while on. */
  setAnalysing(on: boolean): Promise<void>;
  /** dBFS per log-spaced band (20 Hz to 20 kHz) of the voice as it leaves, or of the demo voice. Null while the analyser is off. */
  spectrum(bands: number, demo?: boolean): Promise<number[] | null>;
  snapshot(): Promise<MicSnapshot>;
  /** Peak of the cleaned-up voice since the last call, linear: 1 is full scale. Read before the limiter, so it can be over 1. */
  level(): Promise<number>;
  /** Peak of the voice at the compressor's input (above 80 Hz, before the EQ and the volume) since the last call, linear, whether or not the compressor is on. */
  inputLevel(): Promise<number>;
  /** The most the compressor turned the voice (or the demo voice) down by since the last call, in dB. */
  reduction(demo?: boolean): Promise<number>;
  openCableSite(): Promise<void>;
}

const AUTOEQ = "https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results";

export function githubAutoEq(): AutoEqApi {
  let cached: Promise<AutoEqEntry[]> | undefined;
  return {
    index: () =>
      (cached ??= fetch(`${AUTOEQ}/INDEX.md`)
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`AutoEq index: HTTP ${r.status}`))))
        .then(parseAutoEqIndex)
        .catch((e) => {
          cached = undefined; // let the next search retry
          throw e;
        })),
    fetchPreset: async (entry) => {
      const file = `${entry.path}/${encodeURIComponent(entry.name)}%20ParametricEQ.txt`;
      const r = await fetch(`${AUTOEQ}/${file}`);
      if (!r.ok) throw new Error(`AutoEq preset: HTTP ${r.status}`);
      return r.text();
    },
  };
}

/** Lines look like `- [Name](./oratory1990/over-ear/Name) by oratory1990 on GRAS 43AG-7`. */
export function parseAutoEqIndex(markdown: string): AutoEqEntry[] {
  const entries: AutoEqEntry[] = [];
  for (const m of markdown.matchAll(/^- \[(.+?)\]\(\.\/(.+?)\)\s+by\s+(.+)$/gm)) {
    entries.push({ name: m[1], path: m[2], source: m[3].trim() });
  }
  return entries;
}

export async function tauriEngine(): Promise<EngineApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  // One after the other: a Stop must not overtake the Play before it, or the demo would go on for good.
  let demo: Promise<unknown> = Promise.resolve();
  const inTurn = (call: () => Promise<void>) => {
    const done = demo.then(call);
    demo = done.catch(() => {});
    return done;
  };
  return {
    listOutputs: () => invoke("list_outputs"),
    snapshot: () => invoke("snapshot"),
    setPlan: (plan) => invoke("set_plan", { plan }),
    setBypass: (bypass) => invoke("set_bypass", { bypass }),
    setLoud: (loud) => invoke("set_loud", { loud }),
    setAnalysing: (on) => invoke("set_analysing", { on }),
    spectrum: (bands) => invoke("spectrum", { bands }),
    channelSpectrum: (channel, afterEq, bands) => invoke("channel_spectrum", { channel, afterEq, bands }),
    channelReduction: (channel) => invoke("channel_reduction", { channel }),
    setProbe: (tone) => invoke("set_probe", { tone }),
    playDemo: (channel, samples, output) => inTurn(() => invoke("play_demo", new Uint8Array(samples.buffer), { headers: { channel, output } })),
    stopDemo: () => inTurn(() => invoke("stop_demo")),
    levels: () => invoke("levels"),
    parsePreset: (text) => invoke("parse_preset", { text }),
  };
}

export async function tauriSetup(): Promise<SetupApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  return {
    installDevice: (cable) => invoke("install_device", { cable }),
    restartWindows: () => invoke("restart_windows"),
    nameDevice: () => invoke("name_device"),
    addChannelDevice: (channel) => invoke("add_channel_device", { channel }),
    openSoundSettings: () => invoke("open_sound_settings"),
    defaultOutput: () => invoke("default_output"),
    makeDefault: () => invoke("make_default"),
  };
}

async function githubLatest(): Promise<string> {
  const r = await fetch("https://api.github.com/repos/polachp/EarMixer/releases/latest", { cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`GitHub: HTTP ${r.status}`);
  return versionOf((await r.json()).tag_name);
}

export async function tauriInfo(): Promise<InfoApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  return { notify: (title, text) => invoke("notify", { title, text }), about: () => invoke("about"), latestVersion: githubLatest, openRelease: () => invoke("open_release"), saveExport: (name, text) => invoke("save_export", { name, text }), openDownloads: () => invoke("open_downloads"), idleSeconds: () => invoke("idle_seconds") };
}

export async function tauriHotkeys(): Promise<HotkeyApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  return {
    set: (keys) => invoke("set_hotkeys", { keys }),
    subscribe: (onAction) => listen<HotkeyAction>("hotkey", (e) => onAction(e.payload)),
  };
}

export async function tauriHeadset(): Promise<HeadsetApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  return {
    state: () => invoke("headset_state"),
    features: () => invoke("headset_features"),
    set: (key, value) => invoke("headset_set", { key, value }),
    draw: (bits) => invoke("display_draw", { bits: Array.from(bits) }),
    releaseDisplay: () => invoke("display_release"),
    setDial: (enabled) => invoke("set_dial", { enabled }),
    subscribe: (onChange) => listen<HeadsetState>("headset", (e) => onChange(e.payload)),
  };
}

export async function tauriCheck(): Promise<CheckApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  return {
    plugins: () => invoke("check_plugins"),
    start: (output, name, mic) => invoke("check_start", { output, name, mic }),
    step: (id) => invoke("check_step", { id }),
    pressed: () => invoke("check_pressed"),
    live: () => invoke("check_live"),
    finish: () => invoke("check_finish"),
    stop: () => invoke("check_stop"),
    openIssue: () => invoke("open_new_issue"),
    setLearned: (rules) => invoke("set_learned", { rules }),
    subscribe: (onChange) => listen<LearnedHeadset[]>("learned", (e) => onChange(e.payload)),
  };
}

export async function tauriAgent(): Promise<AgentApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  return {
    setEnabled: (enabled, token) => invoke("set_agent", { enabled, token }),
    subscribe: (answer) =>
      listen<{ id: number; message: string }>("agent-request", (e) =>
        answer(e.payload.message).then(
          (message) => invoke("agent_reply", { id: e.payload.id, message }),
          () => {}, // no reply: the endpoint answers 503 by itself
        ),
      ),
  };
}

export async function tauriApps(): Promise<AppsApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  return { list: () => invoke("audio_apps"), assign: (pid, device) => invoke("assign_app", { pid, device }), icon: (path) => invoke("app_icon", { path }), recording: () => invoke("recording_apps"), unreadable: () => invoke("unreadable_apps"), unmute: (pid) => invoke("unmute_app", { pid }) };
}

export async function tauriStartup(): Promise<StartupApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  return {
    startsWithWindows: () => invoke("starts_with_windows"),
    setStartsWithWindows: (enabled) => invoke("set_starts_with_windows", { enabled }),
  };
}

export async function tauriLog(): Promise<LogApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { attachLogger } = await import("@tauri-apps/plugin-log");
  // Plugin levels are numeric: 1 trace, 2 debug, 3 info, 4 warn, 5 error.
  const level = (n: number): LogLevel => (n >= 5 ? "error" : n === 4 ? "warn" : "info");
  return {
    // Lines arrive as "[date][time][target][LEVEL] message"; the Log page has its own time column.
    subscribe: (onEntry) => attachLogger((r) => onEntry({ level: level(r.level), message: r.message.replace(/^(\[[^\]]*\])+\s*/, "") })),
    openFolder: () => invoke("open_log_folder"),
  };
}

export async function tauriWindow(): Promise<WindowApi> {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const w = getCurrentWindow();
  const { listen } = await import("@tauri-apps/api/event");
  const { invoke } = await import("@tauri-apps/api/core");
  return { minimize: () => void w.minimize(), toggleMaximize: () => void w.toggleMaximize(), close: () => void w.close(), quit: () => void invoke("quit"), onHidden: (callback) => listen("window-hidden", () => callback()) };
}

// Browser preview state. `?fresh` previews a PC where nothing is set up yet, `?away` a headset that is switched off, `?stuck` one that Windows lists and won't open, `?micfail` a mic that won't open, `?nodefault` a Windows that won't change its default output.
const g535 = () => location.search.includes("g535"); // asked each time: a journey plugs it in later
/** `?g535=sample`: the same headset without a brand and no Arctis beside it, for the README pictures. */
const sample = () => location.search.includes("g535=sample");
const g535Model = () => (sample() ? "Wireless Headset" : "Logitech G535");
const g535Name = () => (sample() ? "Wireless Headset" : "Logitech G535 Gaming Headset");
const preview = { installed: !/fresh|switchedoff/.test(location.search), isDefault: !location.search.includes("fresh"), media: location.search.includes("media"), chat: location.search.includes("chat"), chat44: location.search.includes("chat44"), away: location.search.includes("away"), micfail: location.search.includes("micfail") };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const mockSetup = (): SetupApi => ({
  // The cable never shows up here: on a real PC that takes a restart. `?cablefail`: its setup goes wrong.
  installDevice: async (cable) => {
    await wait(1400);
    preview.installed = true;
    return ["driver installed", ...(cable ? [location.search.includes("cablefail") ? `${CABLE_FAILED}its setup ended (code 1) without adding the device.` : "VB-CABLE: installed (setup ended with code 0)"] : []), "endpoint: 'Speakers' -> 'EarMixer'"];
  },
  restartWindows: async () => void (document.body.dataset.restart = "yes"), // for the journeys
  nameDevice: async () => ["endpoint: 'Speakers' -> 'EarMixer'"],
  addChannelDevice: async (channel) => {
    await wait(1400);
    preview[channel] = true;
    return ["driver installed", `endpoint: 'Speakers' -> 'EarMixer ${channel === "chat" ? "Chat" : "Media"}'`];
  },
  openSoundSettings: async () => void wait(2500).then(() => (preview.isDefault = true)), // "the user" picks it
  defaultOutput: async () => location.search.includes("unread") ? null : (preview.installed && preview.isDefault ? "wasapi:fx" : "wasapi:rtk"),
  makeDefault: async () => {
    if (location.search.includes("nodefault")) throw "Windows refused";
    preview.isDefault = true;
  },
});

/** What the preview's Windows is asked to do, for the journeys. */
const asked = (what: string) => void ((window as any).asked = [...((window as any).asked ?? []), what]);
/** `?trouble`: the first output muted, calls elsewhere, Spotify sent past us, chrome muted, Discord on another mic. `?unread`: Windows answers none of it. `?switchedoff`: our device is disabled. */
export const mockSound = (): SoundApi => {
  const trouble = location.search.includes("trouble");
  const volumes: Record<string, { muted: boolean; level: number }> = { "wasapi:fx": { muted: false, level: 1 }, "wasapi:hdmi": { muted: trouble, level: 0.8 } };
  const of = (device: string) => (volumes[device] ??= { muted: false, level: 0.8 });
  const followers = new Set<() => void>();
  const change = (device: string, to: Partial<{ muted: boolean; level: number }>) => {
    Object.assign(of(device), to);
    followers.forEach((heard) => heard());
  };
  // For the journeys: `windowsVolume({ level: 0.3 })` is the volume keys, `windowsVolume()` says where they stand.
  (window as any).windowsVolume = (to?: Partial<{ muted: boolean; level: number }>) => (to && change("wasapi:fx", to), of("wasapi:fx"));
  let calls = trouble ? "wasapi:rtk" : "wasapi:fx";
  const answer = <T,>(value: T): Promise<T> => (location.search.includes("unread") ? Promise.reject("Access is denied.") : Promise.resolve(value));
  return {
    disabled: () => answer(location.search.includes("switchedoff") ? [{ id: "wasapi:fx", name: "EarMixer (FxSound Audio Enhancer)" }] : []),
    callsOutput: () => (location.search.includes("unread") ? Promise.resolve(null) : Promise.resolve(calls)),
    callsToUs: async () => (asked("calls"), void (calls = "wasapi:fx")),
    volume: (device) => answer({ ...of(device) }),
    setMuted: async (device, muted) => (asked(`${muted ? "mute" : "unmute"} ${device}`), change(device, { muted })),
    setLevel: async (device, level) => (asked(`level ${device} ${level}`), change(device, { level })),
    lower: async (device, gain, mute) => (asked(`lower ${device} ${gain}`), change(device, { level: of(device).level * Math.sqrt(gain), ...(mute && { muted: true }) })),
    followVolume: async (_, onChange) => (followers.add(onChange), () => void followers.delete(onChange)),
    openDevice: async (device) => asked(`open ${device}`),
    openAdvice: async (source) => asked(`advice ${source}`),
  };
};

/** Browser preview: a fake engine with the devices of a typical setup. */
export function mockEngine(): EngineApi {
  let state: Snapshot = { status: { state: "stopped" }, bypass: false, refused: {} };
  let outputs: string[] = [];
  const stuck = location.search.includes("stuck");
  // As the engine does: the first output that is on, and a headset that says it is off isn't.
  const follow = () => {
    const on = outputs.find((id) => !((preview.away || stuck) && id === (g535() ? "wasapi:g535" : "wasapi:arctis")));
    if (stuck && outputs[0] === "wasapi:arctis") {
      const [name, error] = ["Headphones (Arctis Nova Pro Wireless)", "The device did not answer. (0x887C003A)"];
      return (state = { ...state, status: on ? { state: "running", output: on } : { state: "reconnecting", error: `${name}: ${error}` }, refused: { "wasapi:arctis": { name, error } } });
    }
    state = { ...state, status: on ? { state: "running", output: on } : outputs.length ? { state: "reconnecting", error: "none of your outputs is switched on" } : { state: "stopped" }, refused: {} };
    return state;
  };
  const kinds: Record<string, Kind> = { PK: "peak", LSC: "lowShelf", LS: "lowShelf", HSC: "highShelf", HS: "highShelf" };
  return {
    listOutputs: async () => [
      ...(preview.installed ? [{ id: "wasapi:fx", name: "EarMixer (FxSound Audio Enhancer)", channels: 2, sampleRate: 48000, spatial: true }] : []),
      ...(preview.installed && preview.media ? [{ id: "wasapi:fx2", name: "EarMixer Media (2- FxSound Audio Enhancer)", channels: 2, sampleRate: 48000 }] : []),
      ...(preview.installed && preview.chat ? [{ id: "wasapi:fx3", name: "EarMixer Chat (3- FxSound Audio Enhancer)", channels: 2, sampleRate: preview.chat44 ? 44100 : 48000 }] : []),
      ...(g535()
        ? [
            { id: "wasapi:g535", name: `Headset Earphone (${g535Name()})`, channels: 2, sampleRate: 48000 },
            { id: "wasapi:spdif", name: "Realtek Digital Output (Realtek(R) Audio)", channels: 2, sampleRate: 48000 },
          ]
        : []),
      { id: "wasapi:hdmi", name: "Odyssey G65B (NVIDIA High Definition Audio)", channels: 2, sampleRate: 48000, spatial: !location.search.includes("once") },
      { id: "wasapi:rtk", name: "Speakers (Realtek(R) Audio)", channels: 2, sampleRate: 48000 },
      ...(sample() ? [] : [{ id: "wasapi:arctis", name: "Headphones (Arctis Nova Pro Wireless)", channels: 2, sampleRate: 48000 }]),
      ...(location.search.includes("x200") ? [{ id: "wasapi:x200", name: "Headset Earphone (Wireless Headset X200)", channels: 2, sampleRate: 48000 }] : []),
      ...(/many|eight/.test(location.search)
        ? [
            { id: "wasapi:scarlett", name: "Speakers (Focusrite USB Audio)", channels: 2, sampleRate: 48000 },
            { id: "wasapi:airpods", name: "Headphones (AirPods Pro)", channels: 2, sampleRate: 48000 },
            { id: "wasapi:bar", name: "Soundbar (Samsung HW-Q60)", channels: 2, sampleRate: 48000 },
          ]
        : []),
      ...(location.search.includes("eight")
        ? [
            { id: "wasapi:sony", name: "Headphones (WH-1000XM5)", channels: 2, sampleRate: 48000 },
            { id: "wasapi:flip", name: "Speakers (JBL Flip 6)", channels: 2, sampleRate: 48000 },
          ]
        : []),
      ...(location.search.includes("nocable") ? [] : [{ id: "wasapi:cable", name: "EarMixer Mic Feed - do not pick (VB-Audio Virtual Cable)", channels: 2, sampleRate: 48000 }]),
    ],
    snapshot: async () => follow(),
    setPlan: async (plan) => {
      (window as any).plan = plan; // what the engine would get, for the journeys
      ((window as any).plans ??= []).push(plan); // and all of them since the page loaded
      outputs = plan?.outputs.map((o) => o.id) ?? [];
      follow();
    },
    setBypass: async (bypass) => void (state = { ...state, bypass }),
    setLoud: async () => {},
    setAnalysing: async (on) => void ((window as any).analysing = on), // for the journeys
    // Something that moves like a game, a voice and the two together.
    // `window.mockMix = { unlimited: 1.8, … }` sets any of them.
    levels: async (): Promise<Record<string, number>> => {
      if (state.status.state !== "running") return {};
      const t = performance.now() / 1000;
      const main = 0.35 + 0.25 * Math.abs(Math.sin(t * 5.3)) * Math.abs(Math.sin(t * 0.9));
      const media = Math.sin(t * 0.6) > 0 ? 0.12 + 0.2 * Math.abs(Math.sin(t * 9)) : 0.002;
      const mixed = main + media;
      const { muted, level } = (window as any).windowsVolume();
      return { main, media, chat: 0, "main:before-eq": main, "media:before-eq": media, "chat:before-eq": 0, mixed, unlimited: mixed, out: Math.min(1, mixed) * (muted ? 0 : level ** 2), ...(window as any).mockMix };
    },
    spectrum: async (bands) => (state.status.state === "running" ? music(bands) : null),
    channelReduction: async () => (state.status.state === "running" ? 6 * Math.abs(Math.sin(performance.now() / 700)) : 0),
    setProbe: async () => {},
    // What plays, for the journeys. `length` in seconds.
    playDemo: async (channel, samples, output) => void ((window as any).demo = { channel, output, length: samples.length / 96000, peak: samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0) }),
    stopDemo: async () => void ((window as any).demo = null),
    channelSpectrum: async (channel, afterEq, bands) => {
      if (state.status.state !== "running" || !["main", "media", "chat"].includes(channel)) return null;
      if ((window as any).silent) return new Array(bands).fill(-120); // the game went quiet, for the journeys
      return music(bands).map((db) => db + (afterEq ? 3 : 0));
    },
    parsePreset: async (text) => {
      const preset: Preset = { preampDb: 0, bands: [] };
      const skipped: string[] = [];
      for (const line of text.split("\n")) {
        const pre = line.match(/^Preamp:\s*(-?[\d.]+)/i);
        if (pre) preset.preampDb = Number(pre[1]);
        const f = line.match(/^Filter.*?ON\s+(\w+)\s+Fc\s+([\d.]+)\s+Hz\s+Gain\s+(-?[\d.]+)\s+dB(?:\s+Q\s+([\d.]+))?/i);
        if (f && kinds[f[1]]) preset.bands.push({ kind: kinds[f[1]], fc: Number(f[2]), gainDb: Number(f[3]), q: Number(f[4] ?? 0.707) });
        else {
          const code = line.match(/^Filter.*?\bON\s+(\w+)/i)?.[1];
          if (code && !/^none$/i.test(code)) skipped.push(code);
        }
      }
      return { preset, skipped };
    },
  };
}

/** Levels that move like music: a pink-ish slope, a bass pulse, a wandering presence bump. */
function music(bands: number): number[] {
  const t = performance.now() / 1000;
  return Array.from({ length: bands }, (_, i) => {
    const octave = (i / bands) * 10;
    const bass = 14 * Math.exp(-((octave - 1.6) ** 2)) * (0.6 + 0.4 * Math.sin(t * 7));
    const presence = 9 * Math.exp(-((octave - 6.5 - Math.sin(t * 0.7)) ** 2) / 1.5);
    return -34 - octave * 3.2 + bass + presence + 4 * Math.sin(i * 1.7 + t * 9);
  });
}

export function mockStartup(): StartupApi {
  let on = false;
  return { startsWithWindows: async () => on, setStartsWithWindows: async (enabled) => void (on = enabled) };
}

/** `window.latestVersion` is what GitHub answers; null: it doesn't. */
async function mockLatest(): Promise<string> {
  const w = window as any;
  w.versionChecks = (w.versionChecks ?? 0) + 1;
  await new Promise((r) => setTimeout(r, 300));
  if (w.latestVersion === null) throw new Error("offline");
  return versionOf(w.latestVersion ?? "v0.0.0");
}

/** `window.exportError` makes it fail with that text. */
const mockSaveExport = async (name: string, text: string) => {
  if ((window as any).exportError) throw (window as any).exportError;
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return name;
};

export const mockInfo = (): InfoApi => ({ notify: async (_title, text) => void ((window as any).notified = [...((window as any).notified ?? []), text]), about: async () => ({ version: "0.0.0", commit: "preview", dev: true }), latestVersion: mockLatest, openRelease: async () => void ((window as any).releaseOpened = true), saveExport: mockSaveExport, openDownloads: async () => void (document.body.dataset.downloads = "open"), idleSeconds: async () => (window as any).idleSeconds ?? 0 });

/**
 * A Nova Pro at 75 %, with `?g535` a G535, with `?noplugin` neither; `&battery=18`, `&charging` and `&away` say how it is.
 * `window.headset({ online: true })` changes that later, `window.dial(game, chat)` turns the Nova's dial.
 */
export const mockHeadset = (): HeadsetApi => {
  const noPlugin = location.search.includes("noplugin");
  const charging = location.search.includes("charging");
  let state: HeadsetState = {
    model: noPlugin ? null : g535() ? g535Model() : "Arctis Nova Pro Wireless",
    connected: !noPlugin,
    online: !preview.away,
    battery: charging ? null : Number(location.search.match(/battery=(\d+)/)?.[1] ?? 75) / 100,
    charging: g535() ? charging : null,
    micMuted: g535() ? null : false,
    volume: null,
    dial: null,
    activity: 0,
  };
  const listeners = new Set<{ onChange(state: HeadsetState): void }>(); // wrapped: React subscribes the same function twice in dev
  (window as any).headset = (change: Partial<HeadsetState>) => {
    state = { ...state, ...change };
    preview.away = state.online === false;
    listeners.forEach((l) => l.onChange(state));
  };
  (window as any).volume = (volume: number) => listeners.forEach((l) => l.onChange((state = { ...state, volume })));
  (window as any).touch = () => listeners.forEach((l) => l.onChange((state = { ...state, activity: state.activity + 1 }))); // a button on the device
  (window as any).dial = (game: number, chat: number) => {
    state = { ...state, dial: [game, chat] };
    listeners.forEach((l) => l.onChange(state));
  };
  return {
    state: async () => state,
    features: async () => noPlugin ? null : g535() ? { model: g535Model(), dial: false, settings: [], display: null, batterySteps: null } : ({
      model: "Arctis Nova Pro Wireless",
      dial: true,
      settings: [
        { key: "sidetone", label: "Sidetone (hear your own voice)", min: 0, max: 3, names: ["Off", "Low", "Medium", "High"] },
        { key: "anc", label: "Noise cancelling", min: 0, max: 2, names: ["Off", "Transparent", "On"] },
      ],
      display: [128, 64],
      batterySteps: 8,
    }),
    set: async (key, value) => void ((window as any).headsetWrites = [...((window as any).headsetWrites ?? []), [key, value]]),
    draw: async (bits) => void ((window as any).lastFrame = bits),
    releaseDisplay: async () => void ((window as any).lastFrame = null),
    setDial: async () => {},
    subscribe: async (onChange) => {
      const listener = { onChange };
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

/**
 * Browser preview of the headset check, on the X200 that `?x200` adds. `?x200=quiet`: it says nothing.
 * `?x200=windows`: Windows drops it from the list while it is off. `?x200=power`, `=charging`: only that.
 * `window.heard({ online, charging, battery })` is a learned one saying so.
 */
export const mockCheck = (): CheckApi => {
  const like = new URLSearchParams(location.search).get("x200");
  const from = "vid_1234&pid_5678&mi_03&col01";
  const level = { kind: { from, bytes: [0xab] }, at: 2, min: 0, max: 100 };
  let steps: CheckFindings["recording"]["steps"] = [];
  let began = 0;
  let learned: LearnedHeadset[] = [];
  const listeners = new Set<{ onChange(learned: LearnedHeadset[]): void }>();
  (window as any).heard = (said: Partial<LearnedHeadset>) => {
    learned = learned.map((l) => ({ ...l, ...said }));
    listeners.forEach((l) => l.onChange(learned));
  };
  const message = (at: number, ...bytes: number[]): CheckEvent => ({ at, kind: "message", from, bytes: [...bytes, ...Array(16 - bytes.length).fill(0)], times: 1 });
  const script = (id: string): CheckEvent[] => {
    const off = id.startsWith("off");
    if (id === "normal" || like === "quiet") return [];
    if (/^(in|out)/.test(id)) return !like || like === "charging" ? [message(1.4, 0xab, id.startsWith("in") ? 0x01 : 0x00, 0x40)] : [];
    if (like === "charging") return [];
    if (like === "windows") return [{ at: 1.2, kind: "listed", listed: !off }];
    return [off ? message(1.1, 0xaa, 0x01) : message(1.6, 0xaa, 0x01, 0x01, 0x4f), { at: 2.3, kind: "mic", silent: off }];
  };
  return {
    plugins: async () => ["Arctis Nova Pro", g535Model()],
    start: async (_output, name, mic) => {
      (window as any).checked = { name, mic }; // what the backend would get, for the journeys
      steps = [];
    },
    step: async (id) => {
      steps = [...steps.filter((s) => s.id !== id), { id, pressed: null, events: script(id), overflow: false }];
      began = performance.now();
    },
    pressed: async () => void (steps[steps.length - 1].pressed = (performance.now() - began) / 1000),
    live: async () => (steps[steps.length - 1]?.events ?? []).filter((e) => e.at <= (performance.now() - began) / 1000),
    finish: async () => ({
      recording: { receiver: like === "windows" ? [] : [{ from, usagePage: 0xff00, usage: 1 }], mic: true, levels: like ? [] : [level], steps },
      rule:
        like === "quiet" || like === "windows"
          ? null
          : {
              outputName: "Wireless Headset X200",
              power: like === "charging" ? null : { off: { from, bytes: [0xaa, 0x01, ...Array(14).fill(0)] }, on: { from, bytes: [0xaa, 0x01] } },
              charging: like === "power" || !steps.some((s) => s.id === "out2") ? null : { kind: { from, bytes: [0xab] }, at: 1, value: 1 },
              battery: like ? null : level,
            },
      windowsFollows: like === "windows",
      micFollows: !like || like === "power",
    }),
    stop: async () => {},
    openIssue: async () => void ((window as any).issueOpened = true),
    setLearned: async (rules) => (learned = rules.map((r) => learned.find((l) => l.name === r.outputName) ?? { name: r.outputName, online: null, charging: null, battery: null })),
    subscribe: async (onChange) => {
      const listener = { onChange };
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
};

/** No endpoint in the browser preview; `window.agent(message)` talks to the same handler instead. */
export const mockAgent = (): AgentApi => ({
  setEnabled: async (enabled) => (enabled ? "http://127.0.0.1:47630/mcp" : null),
  subscribe: async (answer) => {
    (window as any).agent = answer;
    return () => void ((window as any).agent === answer && delete (window as any).agent); // a later subscriber stays
  },
});

/** `window.hotkeys` holds what is registered; `window.hotkey("mic")` presses one. `?taken`: another program owns Ctrl+Shift+F11. */
export const mockHotkeys = (): HotkeyApi => ({
  set: async (keys) => ((window as any).hotkeys = keys.map(String), keys.map(([, k]) => k).filter((k) => location.search.includes("taken") && k === "Ctrl+Shift+F11")),
  subscribe: async (onAction) => {
    (window as any).hotkey = onAction;
    return () => {};
  },
});

export async function tauriTray(): Promise<TrayApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { emit, listen } = await import("@tauri-apps/api/event");
  return {
    subscribe: (onPick) => listen<string>("tray", (e) => onPick(e.payload)),
    setQuick: (state) => emit("quick", state),
    setWidget: (on, places) => invoke("set_widget", { on, places }),
    onWidgetMoved: (callback) => {
      let settled = 0; // a drag reports every step; only where it ends matters
      return listen<WidgetPlace>("widget-moved", (e) => {
        clearTimeout(settled);
        settled = window.setTimeout(() => callback(e.payload), 300);
      });
    },
  };
}

export async function tauriQuick(): Promise<QuickApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { emit, listen } = await import("@tauri-apps/api/event");
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  return {
    subscribe: async (onState) => {
      const stop = await listen<QuickState>("quick", (e) => onState(e.payload));
      void emit("tray", "hello");
      return stop;
    },
    pick: (id) => void emit("tray", id),
    openApp: () => void invoke("open_app"),
    close: () => void getCurrentWindow().close(),
    fit: (width, height) => void invoke("fit_quick", { width, height }),
  };
}

/** One message between the preview's windows: the state one way, a pick the other. */
type QuickMessage = { state: QuickState } | { pick: string };
const listenChannel = (onMessage: (message: QuickMessage) => void) => {
  const channel = new BroadcastChannel("quick");
  channel.onmessage = (e) => onMessage(e.data);
  return () => channel.close();
};
const sendChannel = (message: QuickMessage) => {
  const channel = new BroadcastChannel("quick");
  channel.postMessage(message);
  channel.close();
};

/** `window.widget` is what the shell was told; `window.moveWidget(place)` drags it. */
export const mockTray = (): TrayApi => ({
  subscribe: async (onPick) => listenChannel((m) => "pick" in m && onPick(m.pick)),
  setQuick: async (state) => sendChannel({ state }),
  setWidget: async (on, places) => void ((window as any).widget = { on, places }),
  onWidgetMoved: async (callback) => {
    (window as any).moveWidget = callback;
    return () => {};
  },
});

/** `/?flyout` and `/?widget` in the preview: the real app runs in a frame out of sight and answers. */
export function mockQuick(): QuickApi {
  const app = document.createElement("iframe");
  app.src = `/${location.search.replace(/flyout|widget/, "")}`;
  app.title = "EarMixer";
  app.style.cssText = "position:fixed;left:-2000px;width:1040px;height:700px";
  document.body.append(app);
  return {
    subscribe: async (onState) => {
      const stop = listenChannel((m) => "state" in m && onState(m.state));
      sendChannel({ pick: "hello" });
      return stop;
    },
    pick: (pick) => sendChannel({ pick }),
    openApp: () => void (document.body.dataset.quick = "app"),
    close: () => void (document.body.dataset.quick = "closed"),
    fit: (width, height) => void (document.body.dataset.fit = `${width}x${height}`),
  };
}

export function mockApps(): AppsApi {
  const trouble = location.search.includes("trouble");
  const apps: AudioApp[] = [
    { pid: 101, name: "Discord", path: "", device: null, playing: [], muted: [] },
    { pid: 102, name: "Discord", path: "", device: null, playing: [], muted: [] },
    { pid: 201, name: "chrome", path: "", device: null, playing: [], muted: trouble ? ["wasapi:fx"] : [] },
    { pid: 301, name: "Spotify", path: "", device: trouble ? "wasapi:rtk" : null, playing: [], muted: [] },
    { pid: 401, name: "VALORANT-Win64-Shipping", path: "", device: null, playing: [], muted: [] },
    ...(location.search.includes("apps") ? ["Steam", "Battle.net", "Epic Games", "Xbox", "OBS Studio", "VLC", "Firefox", "Teams"].map((name, i) => ({ pid: 501 + i, name, path: "", device: null, playing: [], muted: [] })) : []),
  ];
  // `apps.close("Spotify")` and `apps.open("Spotify")` in the preview's console. `apps.fail(true)`: Windows doesn't answer.
  const closed = new Set<string>();
  let failing = false;
  (window as any).apps = { open: (name: string) => closed.delete(name), close: (name: string) => closed.add(name), fail: (on: boolean) => (failing = on) };
  return { list: async () => failing || location.search.includes("unread") ? Promise.reject("The audio service is not running.") : apps.filter((a) => !closed.has(a.name)).map((a) => ({ ...a })), assign: async (pid, device) => void (apps.find((a) => a.pid === pid)!.device = device), icon: async () => null,
    recording: async () => (failing || location.search.includes("unread") ? Promise.reject("Access is denied.") : trouble ? [{ pid: 101, name: "Discord", path: "", device: null, playing: ["mic:rtk"], muted: [] }] : []),
    unreadable: async () => (location.search.includes("unread") ? 1 : 0),
    unmute: async (pid) => (asked(`unmute app ${pid}`), void (apps.find((a) => a.pid === pid)!.muted = [])) };
}

export const mockLog = (): LogApi => ({
  subscribe: async (onEntry) => {
    onEntry({ level: "info", message: "[preview] opening FxSound Audio Enhancer (2 ch) -> Arctis Nova Pro Wireless (2 ch) at 48000 Hz" });
    onEntry({ level: "info", message: "[preview] engine Running" });
    onEntry({ level: "warn", message: "[preview] capture glitch: A buffer underrun or overrun occurred." });
    onEntry({ level: "error", message: "[preview] capture stream died: device invalidated" });
    return () => {};
  },
  openFolder: async () => {},
});

export const mockWindow = (): WindowApi => ({ minimize() {}, toggleMaximize() {}, close() {}, quit: () => void (document.body.dataset.quit = "yes"), onHidden: async (callback) => (window.addEventListener("mock-hidden", callback), () => window.removeEventListener("mock-hidden", callback)) });

export async function tauriMic(): Promise<MicApi> {
  const { invoke } = await import("@tauri-apps/api/core");
  return {
    listMics: () => invoke("list_mics"),
    setMic: (route) => invoke("set_mic", { from: route?.from ?? null, into: route?.into ?? null, monitor: route?.monitor ?? null }),
    setStrength: (strength) => invoke("set_mic_strength", { strength }),
    setVolume: (db) => invoke("set_mic_volume", { db }),
    setPitch: (pitch) => invoke("set_mic_pitch", { pitch }),
    setCompressor: (compressor) => invoke("set_mic_compressor", { compressor }),
    setEq: (preset) => invoke("set_mic_eq", { preset }),
    setAnalysing: (on) => invoke("set_mic_analysing", { on }),
    spectrum: (bands, demo = false) => invoke("mic_spectrum", { bands, demo }),
    snapshot: () => invoke("mic_snapshot"),
    level: () => invoke("mic_level"),
    inputLevel: () => invoke("mic_input_level"),
    reduction: (demo = false) => invoke("mic_reduction", { demo }),
    openCableSite: () => invoke("open_cable_site"),
  };
}

/**
 * Browser preview: the mics of this PC and a voice that moves. `?nocable` previews a PC without VB-CABLE.
 * `window.mockVoice(db)` holds the voice at the compressor's input near `db` dBFS (null: moving again),
 * and the output follows the compressor and volume set, so the voice setup can be walked through.
 */
export function mockMic(): MicApi {
  let running = false;
  let voiceDb: number | null = null;
  let compressor: Compressor | null = null;
  let volumeDb = 0;
  (window as unknown as { mockVoice(db: number | null): void }).mockVoice = (db) => void (voiceDb = db);
  const moving = () => 0.03 + 0.6 * Math.abs(Math.sin(performance.now() / 300)) * Math.abs(Math.sin(performance.now() / 1700));
  // A dip of 3 dB about 14 % of the time: the meter moves, and the setup's 80th and 90th percentiles land on voiceDb exactly.
  const held = () => voiceDb! - (Math.sin(performance.now() / 90) > 0.9 ? 3 : 0);
  const out = (db: number) => 10 ** (((compressor?.on ? curve(db, compressor.thresholdDb, compressor.ratio) + compressor.makeupDb : db) + volumeDb) / 20);
  return {
    listMics: async () => [
      { id: "mic:cable", name: "EarMixer Mic (VB-Audio Virtual Cable)", channels: 2, sampleRate: 48000 },
      ...(g535() ? [{ id: "mic:g535", name: `Headset Microphone (${g535Name()})`, channels: 1, sampleRate: 48000 }] : []),
      ...(sample() ? [] : [{ id: "mic:arctis", name: "Microphone (7- Arctis Nova Pro Wireless)", channels: 1, sampleRate: 48000 }]),
      ...(location.search.includes("x200") ? [{ id: "mic:x200", name: "Headset Microphone (Wireless Headset X200)", channels: 1, sampleRate: 48000 }] : []),
      { id: "mic:rtk", name: "Microphone Array (Realtek(R) Audio)", channels: 2, sampleRate: 48000 },
      ...(location.search.includes("eight") ? ["Brio 505", "Shure MV7", "Focusrite USB Audio", "AirPods Pro", "WH-1000XM5", "HD Pro Webcam C920"].map((name) => ({ id: `mic:${name}`, name: `Microphone (${name})`, channels: 1, sampleRate: 48000 })) : []),
      ...(g535() ? [{ id: "mic:brio", name: "Microphone (Brio 505)", channels: 1, sampleRate: 48000 }] : []),
    ],
    setMic: async (route) => void (running = route !== null),
    setStrength: async () => {},
    setVolume: async (db) => void (volumeDb = db),
    setPitch: async () => {},
    setCompressor: async (c) => void (compressor = c),
    setEq: async () => {},
    setAnalysing: async () => {},
    // A voice: energy from 100 Hz to 4 kHz, a room below and hiss above.
    spectrum: async (bands, demo) => (running || demo ? Array.from({ length: bands }, (_, i) => -70 + 30 * Math.exp(-(((i / bands) * 10 - 4) ** 2) / 4) + 6 * Math.sin(i * 1.3 + performance.now() / 150)) : null),
    snapshot: async () => (preview.micfail && running ? { running: false, error: "the microphone isn't plugged in (0x88890004)" } : { running, error: null }),
    level: async () => (!running ? 0 : voiceDb === null ? moving() : out(held())),
    inputLevel: async () => (!running ? 0 : voiceDb === null ? moving() : 10 ** (held() / 20)),
    reduction: async (demo) => (running || demo ? 8 * Math.abs(Math.sin(performance.now() / 500)) : 0),
    openCableSite: async () => void window.open("https://vb-audio.com/Cable/", "_blank"),
  };
}
