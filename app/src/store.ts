import type { Compressor, LearnedRule, MicPitch, Preset } from "./api";
import type { AgentUse } from "./agent.ts";
import { BUILTIN, MERGED, MIC_BUILTIN, OLD_FOOTSTEPS, RENAMED } from "./builtin.ts";
import { homeOf, isBroadcast, sameDevice } from "./devices.ts";
import type { EarPoint } from "./eartest.ts";
import type { DeviceIcon } from "./deviceicons.ts";
import type { BatteryAlerts } from "./headset.ts";
import type { HotkeyKeys } from "./hotkeys.ts";
import { DEFAULT_SCREEN } from "./screen.ts";
import type { ScreenSettings } from "./screen.ts";

export interface NamedPreset {
  name: string;
  preset: Preset;
  /** The channel's compressor, switched with the EQ. Missing (some built-in ones, imported, the mic's, saved before issue #138): loading it leaves the compressor alone. */
  compressor?: Compressor;
  /** What a built-in one does, in a few words. */
  about?: string;
}

/** One of the user's real outputs. The only EQ that belongs to it is the one that fixes the device itself. */
export interface SavedOutput {
  id: string;
  name: string;
  /** Headphone correction (AutoEq). */
  correction?: Correction | null;
  /** Optional rules: a preset name per channel key, loaded whenever this output starts playing. */
  presets?: Record<string, string>;
  /** The last ear test on this output: when, with which correction on, and what it found. */
  earTest?: { date: string; correction: string | null; points: EarPoint[] };
  /** Picked in Devices; missing (or unknown) means a guess from the name. */
  icon?: DeviceIcon;
}

/** Several people measured the same model: `source` and `path` say which measurement this is. Missing before 2026-12-22. `picked`: chosen for its output since issue #181, so it stays there whatever the output is. */
export type Correction = NamedPreset & { source?: string; path?: string; picked?: true };

/** The microphone path: which mic, whether it runs, and whether its background noise is removed. */
export interface SavedMic {
  /** The mics to use, most preferred first. Names as last listed, so a re-detected headset (new id, "8-" for "7-") is found again. */
  list: { id: string; name: string; icon?: DeviceIcon }[];
  /** One pinned by hand, ahead of the order, until it is unpinned. */
  chosen: string | null;
  on: boolean;
  /** Whether background noise is removed; off keeps the strength. */
  denoise: boolean;
  /** How much background noise is removed, 0 to 1. */
  strength: number;
  /** The mic's volume in dB, -12 to +12. Windows' slider on the virtual mic is held at 100 %. */
  volumeDb: number;
  pitch: MicPitch;
  compressor: Compressor;
  /** The threshold and ratio the voice setup set when Keep was pressed last, so the slider can say "Your voice". Missing before issue #22. */
  voice?: { thresholdDb: number; ratio: number };
  /** The EQ's preset, as a channel's `presetName`. Presets hold the EQ only: loading one leaves everything above alone. */
  presetName: string;
  eq: Preset;
  /** As a channel's. */
  agent?: true;
  /** The mic's own presets, apart from the channels': what suits headphones doesn't suit a voice. Their preamp is 0. */
  library: NamedPreset[];
  /** The names of the mic's built-in presets that were deleted. */
  deleted: string[];
  /** As a channel's. */
  drafts?: Sound[];
}

/** A fader and its Mute. Volume is the slider position, 0 to 1. */
export interface Fader {
  volume: number;
  muted: boolean;
}

/** A channel: its mixer settings and its sound, the curve the editor edits. */
export interface SavedChannel extends Fader {
  presetName: string;
  preset: Preset;
  /** Missing: never touched, so off. A preset that carries one replaces it, any other leaves it alone. */
  compressor?: Compressor;
  /** The compressor from before it was changed over a preset that carries none, for Revert. Missing: not changed since the preset loaded. */
  compressorWas?: Compressor;
  /** Chat only: how much RNNoise takes out of the others' voices, 0 to 1. Belongs to the channel: no preset changes it. Read it with chatNoise. */
  noiseRemoval?: number;
  /** Chat only: whether it does; off keeps the strength. Missing: settings from before issue #92, where strength 0 or none was off. */
  denoise?: boolean;
  /** An agent set this curve and nobody has saved it. */
  agent?: true;
  /** The unsaved changes to other presets, "X (edited)" each: they wait here until X is loaded on this channel again. */
  drafts?: Sound[];
}

/** Where the desktop widget was left on one monitor: from the monitor's corner, in pixels at 100 % scaling. */
export interface WidgetPlace { monitor: string; x: number; y: number }

/** The lines of the EQ graph, as its legend hides them. */
export type GraphLine = "eq" | "correction" | "average" | "max";
/** How the EQ graph shows things, the same on every channel and the mic. */
export interface GraphView {
  /** The live spectrum is on. */
  live: boolean;
  /** What its average covers. */
  seconds: number;
  hidden: GraphLine[];
}

/** The places with this one as the latest, one per monitor. */
export const keepPlace = (places: WidgetPlace[], place: WidgetPlace) => [...places.filter((p) => p.monitor !== place.monitor), place];

export const FLAT: Preset = { preampDb: 0, bands: [] };
/** Off, but set to something you can hear when it is switched on. */
export const DEFAULT_PITCH: MicPitch = { on: false, cents: -50 };
/** The pitch's range in cents, for the slider, the agent and saved settings; effects.rs holds the same numbers. */
export const PITCH_LIMITS = [-100, 100] as const;
/** "Soften loud sounds" at 50 % (micsetup.ts) and Boost +5 dB; effects.rs holds the same numbers. */
export const DEFAULT_COMPRESSOR: Compressor = { on: false, thresholdDb: -24, ratio: 2.5, attackMs: 5, releaseMs: 120, makeupDb: 5 };
/** The defaults until issue #22. */
const OLD_DEFAULT_COMPRESSOR: Compressor = { on: false, thresholdDb: -24, ratio: 4, attackMs: 5, releaseMs: 120, makeupDb: 6 };
/** The compressor's ranges, the same for the mic and every channel: the sliders, the agent and the voice setup take them from here; effects.rs holds the same numbers. */
export const COMPRESSOR_LIMITS: Record<Exclude<keyof Compressor, "on">, readonly [number, number]> = {
  thresholdDb: [-40, 0],
  ratio: [1, 10],
  attackMs: [0.1, 100],
  releaseMs: [10, 1000],
  makeupDb: [0, 10],
};

/** A compressor with every number inside COMPRESSOR_LIMITS. */
export const clampCompressor = (c: Compressor): Compressor =>
  ({ ...c, ...Object.fromEntries(Object.entries(COMPRESSOR_LIMITS).map(([key, [lo, hi]]) => [key, Math.min(hi, Math.max(lo, c[key as keyof typeof COMPRESSOR_LIMITS]))])) });

/**
 * A saved compressor as it loads. Clamped, for settings saved while the ranges were wider (issue #6). And one that is
 * off with exactly the old defaults gets the new ones (issue #22), so nobody sees "Custom" without having set anything;
 * one that is on keeps its numbers and sounds as it did.
 */
const loadCompressor = (c: Compressor): Compressor =>
  (Object.keys(OLD_DEFAULT_COMPRESSOR) as (keyof Compressor)[]).every((key) => c[key] === OLD_DEFAULT_COMPRESSOR[key]) ? DEFAULT_COMPRESSOR : clampCompressor(c);

/** loadCompressor on the mic's compressor and each channel's that has one. */
export function loadCompressors<T extends { mic: { compressor: Compressor }; channels: Record<string, { compressor?: Compressor }> }>(saved: T): T {
  const channels = Object.fromEntries(Object.entries(saved.channels).map(([key, c]) => [key, c.compressor ? { ...c, compressor: loadCompressor(c.compressor) } : c]));
  return { ...saved, mic: { ...saved.mic, compressor: loadCompressor(saved.mic.compressor) }, channels };
}
/** Chat's noise removal as its page shows it: the switch, and the strength it has or would have. */
export const chatNoise = (c: SavedChannel | undefined) => ({ on: c?.denoise ?? !!c?.noiseRemoval, strength: c?.noiseRemoval || 1 });
/** Chat with the strength an agent set: 0 is the switch off, and the slider keeps its place, as on the mic. */
export const withChatNoise = (c: SavedChannel, strength: number): SavedChannel => ({ ...c, denoise: strength > 0, noiseRemoval: strength || c.noiseRemoval });
/** The noise removal a channel's plan carries: Chat's strength while it is on, else 0; every other channel none. */
export const plannedNoiseRemoval = (key: string, c: SavedChannel | undefined) => (key === "chat" && chatNoise(c).on ? chatNoise(c).strength : 0);

export const DEFAULT_CHANNEL: SavedChannel = { volume: 1, muted: false, presetName: "Flat", preset: FLAT };

export interface Saved {
  /** Only set when the virtual device couldn't be found by name and the user picked one. */
  source: string | null;
  /** Most preferred first. */
  outputs: SavedOutput[];
  /** Outputs taken off the list that had something set up, so adding one again brings it back. */
  removed: SavedOutput[];
  running: boolean;
  /** Move between outputs and between mics by itself. Off: only the first of each is ever used. */
  autoSwitch: boolean;
  /** An output the user picked to play on now, ahead of the order, until they hand it back. */
  chosen: string | null;
  /** Global keyboard shortcuts for bypass and switching the sound preset. */
  hotkeys: boolean;
  /** The keys picked for a shortcut in Settings; missing is its default, empty is none (hotkeys.ts). */
  hotkeyKeys: HotkeyKeys;
  /** The desktop widget, and where it was left, the latest last. */
  widget: { on: boolean; places: WidgetPlace[] };
  /** Mixer settings by channel key ("main", "chat", ...). */
  channels: Record<string, SavedChannel>;
  /** Game and Media against Chat, -1 to 1: towards +1 Game and Media get quieter, towards -1 Chat (devices.ts). */
  balance: number;
  /** The Output's own volume, from before issue #202, until it has gone into the Windows volume. Missing when there was nothing to turn down. */
  outputFader?: Fader;
  bypass: boolean;
  /** Play presets at full level, without their headroom cut; the limiter keeps the peaks in. */
  loud: boolean;
  graph: GraphView;
  library: NamedPreset[];
  /** The names of the channels' built-in presets that were deleted. Names, so one that a later version adds shows up. They stay reserved (`reservedName`). */
  deleted: string[];
  /** The presets with a star, by channel key and "mic": the buttons above the graph. Read with the presets there are: a deleted built-in one keeps its star for when it is restored. */
  favourites: Record<string, string[]>;
  /** Which channel an app belongs on, by app name. Apps on the main channel aren't listed: that is where everything plays anyway. */
  assignments: Record<string, string>;
  /** A preset per app name, loaded into the app's channel while the app is open. */
  appPresets: Record<string, string>;
  /** The apps whose preset is loaded right now, per channel, and what to go back to when they close. */
  held: Record<string, Hold[]>;
  /** The headset's ChatMix dial sets the balance. */
  dial: boolean;
  /** Show the balance on the headset's display while the dial turns. */
  display: boolean;
  /** What the headset's display shows the rest of the time, and how it is kept from burning in. */
  screen: ScreenSettings;
  /** The user's choices for a headset's settings, by "model:key". Headsets don't report them, so they are sent again whenever the headset appears. */
  headsetSettings: Record<string, number>;
  /** How headsets without a table say they were switched off and on, from the guided check. */
  learned: LearnedRule[];
  /** The headsets whose offer of a check was hidden, by `hardwareName`. Taking one off the list of outputs forgets it. */
  checkHidden: string[];
  /** The battery levels Windows notifies at, by the headset's name. */
  batteryAlerts: BatteryAlerts;
  /** The headsets whose low battery was said and that haven't been charged since, with the lowest level said (`lowBattery`). */
  lowTold: Record<string, number>;
  /** Let an AI agent in through the local MCP endpoint. The token is made the first time this is switched on. */
  agent: boolean;
  agentToken: string;
  /** The agent whose setup Settings copies, by its id in `AGENTS`. */
  agentChosen: string;
  /** Kept over a restart, or "Nobody has used it yet" would be untrue after one. */
  agentUsed: AgentUse;
  mic: SavedMic;
  /** Looking for a new version: by itself once a day (only when switched on), when GitHub last answered (ms, 0 is never) and the version it named. */
  updates: { auto: boolean; checked: number; latest: string | null };
  /** Settings that couldn't be read, until the user dismisses the notice about them. */
  unreadable: Unreadable | null;
}

/** Where the unreadable settings are. Not copied: they are still in their own place, and nothing is saved over them. */
export interface Unreadable { key: string; copied: boolean }

export interface SettingsStore {
  load(): Saved;
  /** False: nothing was saved, because it would be over unreadable settings that couldn't be copied. */
  save(saved: Saved): boolean;
  /** At once too, unless the last save is a moment ago: a drag is saved four times a second, its last step always. */
  saveSoon(saved: Saved): void;
  /** Saves what is held back. */
  flush(): void;
  /** The unreadable settings as they were stored. */
  text(unreadable: Unreadable): string;
}

const EMPTY: Saved = { source: null, outputs: [], removed: [], running: false, autoSwitch: true, chosen: null, hotkeys: true, hotkeyKeys: {}, widget: { on: false, places: [] }, channels: {}, balance: 0, bypass: false, loud: false, graph: { live: true, seconds: 3, hidden: [] }, library: [], deleted: [], favourites: {}, assignments: {}, appPresets: {}, held: {}, dial: true, display: true, screen: DEFAULT_SCREEN, headsetSettings: {}, learned: [], checkHidden: [], batteryAlerts: {}, lowTold: {}, agent: false, agentToken: "", agentChosen: "claude-code", agentUsed: { at: 0, client: "" }, mic: { list: [], chosen: null, on: false, denoise: true, strength: 1, volumeDb: 0, pitch: DEFAULT_PITCH, compressor: DEFAULT_COMPRESSOR, presetName: "Flat", eq: FLAT, library: [], deleted: [] }, updates: { auto: false, checked: 0, latest: null }, unreadable: null };

/** 0.1.x stored a single route with one global preset. */
function fromRoute(raw: Record<string, any>): Record<string, any> {
  if (raw.outputs || !raw.route) return raw;
  return { bypass: raw.bypass, library: raw.library, running: true, outputs: [{ id: raw.route.to, name: "", presetName: raw.presetName ?? "Flat", preset: raw.preset }] };
}

/**
 * Until 0.2.0 the sound preset sat on the output, and a channel could name a second one that ran
 * in series with it: two curves and two preamps, 10 dB quieter than anyone meant. The sound now
 * belongs to the channel alone. A channel that had picked its own keeps it; otherwise the main
 * channel inherits what the first output was playing.
 */
export function migrate(stored: Record<string, any>): Partial<Saved> {
  const raw = fromRoute(stored);
  const old: Record<string, any>[] = raw.outputs ?? [];
  if (!old.some((o) => "preset" in o) && !Object.values<Record<string, any>>(raw.channels ?? {}).some((c) => !c.preset)) return raw;
  const named = [...BUILTIN, ...(raw.library ?? [])] as NamedPreset[];
  const channels: Record<string, SavedChannel> = {};
  for (const [key, c] of Object.entries<Record<string, any>>({ main: {}, ...raw.channels })) {
    const picked = findNamed(named, c.presetName);
    const sound =
      c.preset ? { presetName: c.presetName ?? "Flat", preset: c.preset }
      : picked ? { presetName: picked.name, preset: picked.preset }
      : key === "main" && old[0]?.preset ? { presetName: old[0].presetName ?? "Flat", preset: old[0].preset }
      : DEFAULT_CHANNEL;
    channels[key] = { volume: c.volume ?? 1, muted: c.muted ?? false, presetName: sound.presetName, preset: sound.preset };
  }
  return { ...raw, channels, outputs: old.map((o) => ({ id: o.id, name: o.name, correction: o.correction })) };
}

export const micSound = (mic: SavedMic): Sound => ({ presetName: mic.presetName, preset: mic.eq, agent: mic.agent });
export const withMicSound = (mic: SavedMic, { presetName, preset, agent }: Sound): SavedMic => ({ ...mic, presetName, eq: preset, agent });

/** What a channel's preset is called once its curve is `next`: a hand-made change shows, from Flat too. */
export const editedName = (was: string, next: Preset) => (!next.bands.length && !next.preampDb ? "Flat" : was.endsWith(" (edited)") ? was : `${was} (edited)`);

/** Before 2026-12-19 a curve drawn on Flat was still called Flat, so nothing knew there was something to lose. */
export const nameCustomFlat = (channels: Record<string, SavedChannel>) =>
  Object.fromEntries(Object.entries(channels).map(([key, c]) => [key, c.presetName === "Flat" ? { ...c, presetName: editedName("Flat", c.preset) } : c]));

/** Names a preset of one's own can't have: a lookup by name finds the built-in first (a deleted one can come back), and "(edited)" means unsaved. */
export const reservedName = (name: string, builtin = BUILTIN) => / \(edited\)$/.test(name) || ["Flat", ...builtin.map((n) => n.name)].some((n) => n.toLowerCase() === name.toLowerCase());

/** The preset with this name. A name that a built-in one had in an earlier version finds the one it is now. */
export const findNamed = (presets: NamedPreset[], name: string): NamedPreset | null =>
  presets.find((n) => n.name === name) ?? presets.find((n) => n.name === (RENAMED.get(name) ?? MERGED.get(name))) ?? null;

/** The first word of the built-in presets meant for each channel. */
const MEANT_FOR: Record<string, string> = { main: "Game", media: "Media", chat: "Chat" };
/** Whether a built-in preset is meant for this channel. The mic has a list of its own, so all of it is. */
export const isMeantFor = (key: string, name: string) => key === "mic" || name.startsWith(`${MEANT_FOR[key]} `);
/** A preset's name as its own channel shows it: a built-in one without the channel's name, unless a preset of the user's is called that. */
export function nameIn(key: string, name: string, library: NamedPreset[]): string {
  if (key === "mic" || !isMeantFor(key, name) || !BUILTIN.some((n) => n.name === baseName(name))) return name;
  const short = name.slice(MEANT_FOR[key].length + 1);
  return library.some((n) => n.name === baseName(short)) ? name : short;
}

/** Settings from before issue #197 get the stars to begin with: the channel's built-in presets, Flat, and a preset of one's own that is loaded there or that a rule loads there. */
export function startFavourites(saved: Saved): Saved {
  const own = (library: NamedPreset[], used: (string | undefined)[]) => library.map((n) => n.name).filter((name) => used.some((u) => u && baseName(u) === name));
  const channel = (key: string) => [
    ...BUILTIN.map((n) => n.name).filter((name) => isMeantFor(key, name)),
    "Flat",
    ...own(saved.library, [
      saved.channels[key]?.presetName,
      ...(saved.held[key] ?? []).map((h) => h.before.presetName),
      ...[...saved.outputs, ...saved.removed].map((o) => o.presets?.[key]),
      ...Object.entries(saved.appPresets).filter(([app]) => (saved.assignments[app] ?? "main") === key).map(([, name]) => name),
    ]),
  ];
  const mic = [...MIC_BUILTIN.map((n) => n.name), "Flat", ...own(saved.mic.library, [saved.mic.presetName])];
  return { ...saved, favourites: { main: channel("main"), media: channel("media"), chat: channel("chat"), mic, ...saved.favourites } };
}

/** `name`, or "name 2", "name 3" when it is taken. */
export function freeName(library: NamedPreset[], name: string, builtin = BUILTIN): string {
  let free = name;
  for (let i = 2; reservedName(free, builtin) || library.some((n) => n.name.toLowerCase() === free.toLowerCase()); i++) free = `${name.replace(/ \(edited\)$/, "")} ${i}`;
  return free;
}

/** What a preset loads over: a channel's sound, or the mic's EQ (without a compressor: the mic's belongs to no preset). */
export type Sound = Pick<SavedChannel, "presetName" | "preset" | "agent" | "compressor" | "compressorWas">;
/** A channel's sound to keep: with its compressor, also when nobody has touched that. */
export const channelSound = ({ presetName, preset, agent, compressor = DEFAULT_COMPRESSOR, compressorWas }: SavedChannel): Sound => ({ presetName, preset, agent, compressor, compressorWas });
/** The channel with this sound in it. A sound without a compressor leaves the channel's. */
export const withSound = (channel: SavedChannel, { presetName, preset, agent, compressor, compressorWas }: Sound): SavedChannel => ({ ...channel, presetName, preset, agent, compressorWas, ...(compressor && { compressor }) });
/** The channel with its compressor changed by hand or by an agent. One of the user's own presets, or a built-in one that carries a compressor, is then edited, as after a change to its curve. */
export const withCompressor = (channel: SavedChannel, compressor: Compressor, library: NamedPreset[], builtin = BUILTIN): SavedChannel => {
  const presets = [...builtin.filter((n) => n.compressor), ...library];
  const own = presets.find((n) => n.name === baseName(channel.presetName));
  return settled({ ...channel, compressor, ...(own && { presetName: `${own.name} (edited)` }), ...(own && !own.compressor && { compressorWas: channel.compressorWas ?? channel.compressor ?? DEFAULT_COMPRESSOR }) }, presets);
};

/** What Revert goes back to: the preset an "(edited)" sound came from, as it was saved. Null: not edited, or there is no such preset (an agent's curve, a deleted one). */
export const savedSound = (sound: Sound, presets: NamedPreset[]): Sound | null => {
  const named = sound.presetName.endsWith(" (edited)") && presets.find((n) => n.name === baseName(sound.presetName));
  return named ? { presetName: named.name, preset: named.preset, compressor: named.compressor ?? sound.compressorWas ?? sound.compressor } : null;
};

/** How many things differ between two sounds: each band, the preamp and the compressor count as one. */
export function countChanges(a: Sound, b: Sound): number {
  const same = <T extends object>(x: T, y: T) => (Object.keys(x) as (keyof T)[]).every((key) => x[key] === y[key]);
  const left = [...b.preset.bands];
  for (const band of a.preset.bands) {
    const at = left.findIndex((other) => same(band, other));
    if (at >= 0) left.splice(at, 1);
  }
  const alike = b.preset.bands.length - left.length;
  return Math.max(a.preset.bands.length, b.preset.bands.length) - alike + Number(a.preset.preampDb !== b.preset.preampDb) + Number(!!a.compressor && !!b.compressor && !same(a.compressor, b.compressor));
}

/** The sound after a change by hand: one that is back to what its preset holds is no longer "(edited)". */
export function settled<S extends Sound>(sound: S, presets: NamedPreset[]): S {
  const saved = savedSound(sound, presets);
  return saved && !countChanges(sound, saved) ? { ...sound, presetName: saved.presetName, compressorWas: undefined } : sound;
}
/** A sound to go back to. */
export type UndoStep = { sound: Sound; drafts: Sound[]; at: number; load: boolean };
const GESTURE_MS = 700;

/**
 * The undo steps with the sound from before a change added. Edits that follow each other within a moment (a drag, a
 * held arrow key) are one step, back to where it began. Loading a preset is always a step of its own.
 */
export function pushUndo(steps: UndoStep[], sound: UndoStep["sound"], now: number, load = false, drafts: Sound[] = []): UndoStep[] {
  const last = steps[steps.length - 1];
  if (last && !load && !last.load && now - last.at < GESTURE_MS) return [...steps.slice(0, -1), { ...last, at: now }];
  return [...steps.slice(-99), { sound: { presetName: sound.presetName, preset: sound.preset, agent: sound.agent, compressor: sound.compressor, compressorWas: sound.compressorWas }, drafts, at: now, load }];
}

/**
 * The list of outputs after the user changed it. What a removed one had set up is kept, and comes back with it, also
 * under a new id. One that Windows still lists (`listed`: the ids) is not back under another: that is a second device of the same name.
 */
export function changeOutputs(old: SavedOutput[], next: SavedOutput[], removed: SavedOutput[], listed: string[] = []): { outputs: SavedOutput[]; removed: SavedOutput[] } {
  const gone = old.filter((o) => !next.some((n) => n.id === o.id) && (o.correction || o.earTest || o.icon || Object.keys(o.presets ?? {}).length > 0));
  const isBack = (r: SavedOutput, now: SavedOutput) => r.id === now.id || (!listed.includes(r.id) && sameDevice(r.name, now.name));
  let kept = [...removed.filter((r) => !gone.some((g) => isBack(r, g))), ...gone];
  const outputs = next.map((n) => {
    const before = old.some((o) => o.id === n.id) ? undefined : (kept.find((r) => r.id === n.id) ?? kept.find((r) => isBack(r, n)));
    if (!before) return n;
    kept = kept.filter((r) => r !== before);
    return { ...before, id: n.id, name: n.name };
  });
  return { outputs, removed: kept };
}

/** The outputs without the rules that load a preset which is being deleted. */
export const dropRules = (outputs: SavedOutput[], name: string): SavedOutput[] =>
  outputs.map((o) => (Object.values(o.presets ?? {}).includes(name) ? { ...o, presets: Object.fromEntries(Object.entries(o.presets!).filter(([, n]) => n !== name)) } : o));

/** One set of rules (an output's or the apps') with those that loaded a deleted preset back, unless something else took their place. */
export const restoreRules = (now: Record<string, string> = {}, before: Record<string, string> = {}, name: string): Record<string, string> => ({ ...Object.fromEntries(Object.entries(before).filter(([, n]) => n === name)), ...now });

/** Until 2026-12-19 a preset could be saved as "Footsteps" and then never be found behind the built-in one. */
export const ownNames = (library: NamedPreset[]) => library.map((n) => (reservedName(n.name) ? { ...n, name: freeName(library, n.name) } : n));

export const baseName = (presetName: string) => presetName.replace(/ \(edited\)$/, "");
type Find = (name: string) => NamedPreset | null;
/** What loading a preset puts into a channel. */
const soundFor = (name: string | undefined, find: Find): Sound | null => {
  const named = name === "Flat" ? { preset: FLAT, compressor: undefined } : name === undefined ? null : find(name);
  return named && { presetName: name!, preset: named.preset, compressor: named.compressor };
};

/** Whether a sound holds something no preset does: changes to its preset, or an agent's curve. */
export const isUnsaved = (s: Sound) => s.presetName.endsWith(" (edited)") || (!!s.agent && s.preset.bands.length > 0);

/** A sound from earlier, "(edited)" or not by how it compares with its preset as that is saved now. */
export function relabel(sound: Sound, find: Find): Sound {
  const name = baseName(sound.presetName);
  const saved = sound.agent ? null : soundFor(name, find);
  if (saved) return settled({ ...sound, presetName: `${name} (edited)` }, [{ ...saved, name }]);
  return sound.agent ? sound : { ...sound, presetName: `${name} (edited)` }; // its preset was deleted: nothing else holds it now
}

/** The drafts with what is unsaved in this sound added. It never replaces another draft: that takes "X 2". */
function keepDraft(drafts: Sound[], sound: Sound, find: Find): Sound[] {
  const base = baseName(sound.presetName);
  const heard = (s: Sound) => JSON.stringify([s.preset, s.compressor]);
  // Over a preset without a compressor the channel's own plays: it stays with the channel.
  const saved = soundFor(base, find);
  const { compressor, compressorWas, ...eq } = sound;
  const draft: Sound = !saved || saved.compressor || compressorWas ? { ...eq, compressor, compressorWas } : eq;
  if (!isUnsaved(sound) || drafts.some((d) => baseName(d.presetName) === base && heard(d) === heard(draft))) return drafts;
  let name = base;
  for (let i = 2; drafts.some((d) => baseName(d.presetName) === name) || (name !== base && find(name)); i++) name = `${base} ${i}`;
  return [...drafts, { ...draft, presetName: `${name} (edited)` }];
}

/**
 * Loads a preset over a channel's sound or the mic's EQ. Unsaved changes stay with their preset, as in HeadShift: those
 * of the one that leaves join the drafts, those of the one that loads come back with it. `exact`: as given, a draft of
 * it goes on waiting. Returns `now` itself when that preset is on already, with its changes.
 * An agent's own curve is not kept when the agent replaces it: it tunes in many small steps.
 */
export function loadOver(now: Sound, drafts: Sound[], next: Sound, find: Find, exact = false): { sound: Sound; drafts: Sound[] } {
  const name = baseName(next.presetName);
  const waiting = exact ? undefined : drafts.find((d) => baseName(d.presetName) === name);
  if (!exact && !waiting && isUnsaved(now) && baseName(now.presetName) === name) return { sound: now, drafts };
  const rest = drafts.filter((d) => d !== waiting);
  const retuned = next.agent && now.agent && !now.presetName.endsWith(" (edited)");
  return { sound: waiting ? relabel(waiting, find) : next, drafts: retuned ? rest : keepDraft(rest, now, find) };
}
const withLoaded = (channel: SavedChannel, next: Sound, find: Find): SavedChannel => {
  const { sound, drafts } = loadOver(channelSound(channel), channel.drafts ?? [], next, find);
  return { ...withSound(channel, sound), drafts };
};

/** A channel's sound and drafts once the preset `name` is deleted: its changes go too, and where it was loaded `next` takes over, with the changes that wait for that one. */
export function leavePreset(now: Sound, drafts: Sound[], name: string, next: NamedPreset, find: Find): { sound: Sound; drafts: Sound[] } {
  const rest = drafts.filter((d) => baseName(d.presetName) !== name);
  if (baseName(now.presetName) !== name) return { sound: now, drafts: rest };
  return loadOver({ ...now, presetName: name, agent: undefined }, rest, { presetName: next.name, preset: next.preset, compressor: next.compressor }, find);
}
/** The same for the sounds that open apps go back to. */
export const leaveHeld = (held: Record<string, Hold[]>, name: string, next: NamedPreset): Record<string, Hold[]> =>
  Object.fromEntries(Object.entries(held).map(([key, stack]) => [key, stack.map((h) => (baseName(h.before.presetName) !== name ? h : { ...h, compressor: h.compressor || !!next.compressor, before: { presetName: next.name, preset: next.preset, compressor: next.compressor ?? h.before.compressor } }))]));

/** A copy of an unsaved curve that versions before issue #146 put among the presets by themselves. */
export const isOldCopy = (name: string) => / \((unsaved|before (agent|switching output|app opened|app closed))( \d+)?\)$/.test(name);

/**
 * The channels after an output with rules starts playing. Null: nothing changes. A channel already on the rule's preset, edited or not,
 * is left alone, and a rule naming a preset that is gone is skipped. While an app's preset is on a channel
 * it stays, and the output's becomes the sound to go back to.
 */
export function followOutput(channels: Record<string, SavedChannel>, rules: Record<string, string> | undefined, find: Find, held: Record<string, Hold[]> = {}): { channels: Record<string, SavedChannel>; held: Record<string, Hold[]> } | null {
  const next = { ...channels };
  const holds = { ...held };
  let changed = false;
  for (const [key, name] of Object.entries(rules ?? {})) {
    const channel = channels[key] ?? DEFAULT_CHANNEL;
    const stack = held[key] ?? [];
    const under = stack.length > 0 && baseName(channel.presetName) === stack[stack.length - 1].preset;
    const sound = under ? withSound(channel, stack[0].before) : channel;
    const loads = soundFor(name, find);
    if (!loads || baseName(sound.presetName) === name) continue;
    if (under) holds[key] = [{ ...stack[0], compressor: stack[0].compressor || !!loads.compressor, before: { ...loads, compressor: loads.compressor ?? stack[0].before.compressor } }, ...stack.slice(1)];
    else next[key] = withLoaded(channel, loads, find);
    changed = true;
  }
  return changed ? { channels: next, held: holds } : null;
}

/** An open app whose preset was loaded into a channel, and the sound that was there before it. */
export interface Hold {
  app: string;
  preset: string;
  before: Sound;
  /** A preset replaced the compressor too, so it goes back with the rest. A preset saved with one since counts as well. */
  compressor?: boolean;
}

/**
 * The channels after apps with a preset of their own opened or closed. Opening one loads its preset, closing it
 * brings back the sound from before, unless something else was picked meanwhile. With several open on a channel
 * the one opened last wins. `held` lists them per channel in that order, and is saved: a game that closes while
 * EarMixer is off still gives its channel back. Null: nothing changes.
 */
export function followApps(
  channels: Record<string, SavedChannel>,
  held: Record<string, Hold[]>,
  open: string[],
  rules: Record<string, string>,
  channelOf: (app: string) => string,
  find: Find,
): { channels: Record<string, SavedChannel>; held: Record<string, Hold[]> } | null {
  const next = { ...channels };
  const holds: Record<string, Hold[]> = {};
  let changed = false;
  for (const key of new Set([...Object.keys(held), ...open.map(channelOf)])) {
    let channel = channels[key] ?? DEFAULT_CHANNEL;
    const load = (sound: Sound) => void (channel = withLoaded(channel, sound, find));
    const replaced = (hold: Hold) => hold.compressor || !!soundFor(hold.preset, find)?.compressor;
    const here = open.filter((app) => channelOf(app) === key);
    const stack = [...(held[key] ?? [])];
    for (let i = stack.length - 1; i >= 0; i--) {
      const hold = stack[i];
      const above = stack[i + 1];
      const now = above ? above.before : channel;
      const inEffect = baseName(now.presetName) === hold.preset;
      const sound = soundFor(rules[hold.app], find);
      const isOpen = here.includes(hold.app);
      if (isOpen && sound && rules[hold.app] === hold.preset) continue;
      changed = true;
      if (isOpen && sound) {
        // Its rule names another preset now.
        if (above && inEffect) stack[i + 1] = { ...above, compressor: above.compressor || !!sound.compressor, before: { ...sound, compressor: sound.compressor ?? above.before.compressor } };
        else if (!above && baseName(channel.presetName) !== sound.presetName) load(sound);
        stack[i] = { ...hold, preset: sound.presetName, compressor: replaced(hold) || !!sound.compressor };
        continue;
      }
      // Closed, or moved to another channel. An app that only lost its rule leaves the sound as it is.
      if (!isOpen && inEffect && baseName(hold.before.presetName) !== hold.preset) {
        const compressor = replaced(hold) ? hold.before.compressor : undefined;
        if (above) stack[i + 1] = { ...above, compressor: above.compressor || !!compressor, before: { ...hold.before, compressor: compressor ?? above.before.compressor } };
        else load({ ...hold.before, compressor });
      }
      stack.splice(i, 1);
    }
    for (const app of here) {
      const sound = soundFor(rules[app], find);
      if (!sound || stack.some((h) => h.app === app)) continue;
      changed = true;
      stack.push({ app, preset: rules[app], before: channelSound(channel), compressor: !!sound.compressor });
      if (baseName(channel.presetName) !== rules[app]) load(sound);
    }
    if (stack.length) holds[key] = stack;
    if (channel !== (channels[key] ?? DEFAULT_CHANNEL)) next[key] = channel;
  }
  return changed ? { channels: next, held: holds } : null;
}

/**
 * Which apps count as open, with how often each was missed: listed now, or missing from the last look only.
 * A game drops its audio for a moment when the device changes, and that isn't closing it.
 */
export function openNow(seen: Record<string, number>, listed: string[]): Record<string, number> {
  const missed = Object.entries(seen).flatMap(([app, times]) => (times < 1 && !listed.includes(app) ? [[app, times + 1] as const] : []));
  return Object.fromEntries([...missed, ...listed.map((app) => [app, 0] as const)]);
}

/** Mic settings from older versions. 0.3.x had a switch for the noise, and until 2026-12-19 there was one mic, not a list. */
export function migrateMic(raw: Record<string, any>): Partial<SavedMic> {
  // `monitor` ("Hear yourself") was saved until issue #11; "Test mic" now always starts off.
  // `effect` and `effectApps` are from the voice effects, which are gone.
  // `autoSwitch` was a switch of the mic's own until issue #102: off, the mic stayed on a headset that is off while the output moved.
  const { suppress, device, deviceName, monitor: _, effect: _effect, effectApps: _apps, autoSwitch: _auto, ...mic } = raw;
  if (suppress !== undefined) mic.strength = suppress ? 1 : 0;
  if (!mic.list && isBroadcast(deviceName) && mic.strength === 0) mic.strength = 1; // set by us for that mic, not by the person
  // Until issue #71 the noise removal had no switch, 0 was off; and the mic EQ had a preamp, the same gain as the mic volume beside it.
  if (mic.denoise === undefined && mic.strength === 0) Object.assign(mic, { denoise: false, strength: 1 });
  if (mic.eq?.preampDb) {
    mic.volumeDb = Math.round(Math.min(12, Math.max(-12, (mic.volumeDb ?? 0) + mic.eq.preampDb)) * 10) / 10;
    mic.eq = { ...mic.eq, preampDb: 0 };
  }
  // Until issue #94 the pitch went from -300 to +300.
  if (mic.pitch) mic.pitch = { ...mic.pitch, cents: Math.min(PITCH_LIMITS[1], Math.max(PITCH_LIMITS[0], mic.pitch.cents)) };
  // Until issue #93 the mic had no presets: a curve from then is unsaved, so it stays when a preset loads.
  if (mic.eq && (mic.presetName ?? "Flat") === "Flat") mic.presetName = editedName("Flat", mic.eq);
  if (mic.list) return mic;
  return { ...mic, list: device ? [{ id: device, name: deviceName ?? "" }] : [] };
}

/**
 * Until issue #4 the balance set Game against Media or Chat, as `balanceWith` said. Now it is always Chat:
 * a balance that was meant for Media would quietly turn Chat down, so it goes back to the middle. Runs on
 * every load, since `migrate` returns early for settings of the current shape.
 */
export function dropBalanceWith<T extends Record<string, any>>(raw: T): Omit<T, "balanceWith"> {
  const { balanceWith, ...rest } = raw;
  return balanceWith === "media" ? { ...rest, balance: 0 } : rest;
}

/** Built in until issue #18: they were tuned for one headset, and the app is meant to suit any. */
const RETIRED = ["PSense Game", "PSense Media"];

/**
 * Settings that use a retired preset, as when a preset of one's own is deleted: a channel keeps its curve
 * as an unsaved "(edited)" one, and the rules that load it go. A preset of one's own with the same name is
 * left alone, rules and all. Runs on every load; a second run changes nothing.
 */
export function dropRetired<T extends Record<string, any>>(raw: T): T {
  const gone = RETIRED.filter((name) => !(raw.library ?? []).some((n: NamedPreset) => n.name === name));
  if (!gone.length) return raw;
  const unsave = <S extends { presetName: string }>(s: S): S => (gone.includes(s.presetName) ? { ...s, presetName: `${s.presetName} (edited)` } : s);
  const drop = (outputs: SavedOutput[] | undefined) => outputs && gone.reduce(dropRules, outputs);
  const out: Record<string, any> = { ...raw };
  if (raw.channels) out.channels = Object.fromEntries(Object.entries(raw.channels as Record<string, SavedChannel>).map(([key, c]) => [key, unsave(c)]));
  // `preset` stays: it is compared with the channel's name without "(edited)".
  if (raw.held) out.held = Object.fromEntries(Object.entries(raw.held as Record<string, Hold[]>).map(([key, stack]) => [key, stack.map((h) => ({ ...h, before: unsave(h.before) }))]));
  if (raw.outputs) out.outputs = drop(raw.outputs);
  if (raw.removed) out.removed = drop(raw.removed);
  if (raw.appPresets) out.appPresets = Object.fromEntries(Object.entries(raw.appPresets as Record<string, string>).filter(([, name]) => !gone.includes(name)));
  return out as T;
}

/** Whether two values hold the same, whatever the order of their fields. */
const same = (a: any, b: any): boolean =>
  a === b || (!!a && !!b && typeof a === "object" && typeof b === "object" && Object.keys({ ...a, ...b }).every((key) => same(a[key], b[key])));

type PresetLinks = Pick<Saved, "channels" | "held" | "outputs" | "removed" | "appPresets"> & Partial<Pick<Saved, "favourites">>;
/** Everything that names a channel preset, with the names as `nameNow` has them: what is loaded, what waits, what open apps go back to, the rules and the stars (not the mic's: its presets are others). */
export function followNames(links: PresetLinks, nameNow: (name: string) => string, sound = <S extends Sound>(s: S): S => ({ ...s, presetName: nameNow(s.presetName) })): PresetLinks {
  const rename = (rules: Record<string, string>) => Object.fromEntries(Object.entries(rules).map(([key, name]) => [key, nameNow(name)]));
  const outputs = (list: SavedOutput[]) => list.map((o) => (o.presets ? { ...o, presets: rename(o.presets) } : o));
  return {
    channels: Object.fromEntries(Object.entries(links.channels).map(([key, c]) => [key, { ...sound(c), ...(c.drafts && { drafts: c.drafts.map((d) => sound(d)) }) }])),
    held: Object.fromEntries(Object.entries(links.held).map(([key, stack]) => [key, stack.map((h) => ({ ...h, preset: nameNow(h.preset), before: sound(h.before) }))])),
    outputs: outputs(links.outputs),
    removed: outputs(links.removed),
    appPresets: rename(links.appPresets),
    ...(links.favourites && { favourites: Object.fromEntries(Object.entries(links.favourites).map(([key, names]) => [key, key === "mic" ? names : names.map(nameNow)])) }),
  };
}
/** For `followNames`: one preset renamed, "(edited)" kept. */
export const renamed = (from: string, to: string) => (name: string) => (baseName(name) === from ? to + name.slice(from.length) : name);

/**
 * Settings from before a preset with that name, or with that curve, was built in (issue #137). A preset of one's own that
 * is the same as the built-in one becomes it. One that differs gets a free name, and the channels and rules that
 * used it follow it there, so nothing changes in what they play. A channel on the old Footsteps gets the new one;
 * a compressor that was on with it is kept, with the old curve, as a preset. A second run changes nothing.
 */
export function meetBuiltins<T extends Pick<Saved, "library" | "channels" | "held" | "outputs" | "removed" | "appPresets">>(saved: T): T {
  const builtin = (name: string) => BUILTIN.find((b) => b.name.toLowerCase() === name.toLowerCase());
  const isTwin = (n: NamedPreset) => { const b = builtin(n.name); return !!b && same(n.preset, b.preset) && same(n.compressor, b.compressor); };
  const kept = saved.library.filter((n) => !isTwin(n));
  let library = ownNames(kept);
  const names = new Map(saved.library.flatMap((n) => {
    const b = builtin(n.name);
    return b ? [[n.name, isTwin(n) ? b.name : library[kept.indexOf(n)].name] as const] : [];
  }));
  const nameNow = (name: string) => {
    const base = baseName(name);
    return names.has(base) ? names.get(base)! + name.slice(base.length) : name;
  };
  const footsteps = builtin("Game Footsteps")!;
  const isOld = (s: Sound) => s.presetName === "Footsteps" && !saved.library.some((n) => n.name === "Footsteps") && same(s.preset, OLD_FOOTSTEPS);
  const sound = <S extends Sound>(s: S): S => {
    if (!isOld(s)) return { ...s, presetName: nameNow(s.presetName) };
    if (s.compressor?.on && !library.some((n) => same([n.preset, n.compressor], [s.preset, s.compressor]))) library = [...library, { name: freeName(library, "Footsteps (before update)"), preset: s.preset, compressor: s.compressor }];
    return { ...s, presetName: footsteps.name, preset: footsteps.preset, compressor: footsteps.compressor, compressorWas: undefined };
  };
  // Going back to the new Footsteps brings its compressor along, as `followOutput` does.
  const held = Object.fromEntries(Object.entries(saved.held).map(([key, stack]) => [key, stack.map((h) => ({ ...h, ...(isOld(h.before) && { compressor: true }) }))]));
  const links = followNames({ ...saved, held }, nameNow, sound); // adds to `library`
  return { ...saved, ...links, library };
}

/**
 * Settings from before some built-in game presets were merged (issue #170): what names one that is gone names the one
 * that stands for it. Unedited, it plays that one's curve; an edited sound keeps its own. When the one that stands for
 * it was deleted, that stays deleted: the curve stays as an unsaved one and the rules go, as after any deletion.
 * Before that, the ones that only got a new name (issue #183) take it, deleted or not.
 * A preset of one's own that has such a name now is left alone. Runs after `meetBuiltins`; a second run changes nothing.
 */
export function mergeBuiltins<T extends PresetLinks & Pick<Saved, "library" | "deleted">>(stored: T): T {
  const newName = (name: string) => {
    const base = baseName(name);
    return stored.library.some((n) => n.name === base) ? name : (RENAMED.get(base) ?? base) + name.slice(base.length);
  };
  const names = followNames(stored, newName, (s) => (s.agent ? s : { ...s, presetName: newName(s.presetName) }));
  const saved: T = { ...stored, ...names, deleted: stored.deleted.map((name) => RENAMED.get(name) ?? name) };
  const apex = "Game Apex, Siege, ARC Raiders";
  const deleted = saved.deleted.filter((name) => !MERGED.has(name));
  if ([...MERGED].every(([from, to]) => to !== apex || saved.deleted.includes(from))) deleted.push(apex);
  const heir = (name: string) => (saved.library.some((n) => n.name === baseName(name)) ? undefined : BUILTIN.find((b) => b.name === MERGED.get(baseName(name))));
  const isGone = (to: NamedPreset) => deleted.includes(to.name);
  const nameNow = (name: string) => {
    const to = heir(name);
    return to && !isGone(to) ? to.name + name.slice(baseName(name).length) : name;
  };
  const sound = <S extends Sound>(s: S): S => {
    const to = s.agent ? undefined : heir(s.presetName); // an agent names its curves as it likes
    if (!to) return s;
    const edited = s.presetName.endsWith(" (edited)");
    if (isGone(to)) return edited ? s : { ...s, presetName: `${s.presetName} (edited)` };
    return edited ? settled({ ...s, presetName: `${to.name} (edited)` }, [to]) : { ...s, presetName: to.name, preset: to.preset, compressor: to.compressor, compressorWas: undefined };
  };
  const find = (name: string) => [...BUILTIN.filter((b) => !isGone(b)), ...saved.library].find((n) => n.name === name) ?? null;
  // Changes to two presets that are one now both stay: the second gets a number.
  const channel = (c: SavedChannel): SavedChannel => {
    const now = sound(c);
    const old = c.drafts ?? [];
    const moved = old.map(sound).filter((d) => !old.includes(d));
    if (now === c && !moved.length) return c;
    const waiting = [...old.filter((d) => sound(d) === d), ...moved].reduce((kept, d) => keepDraft(kept, d, find), isUnsaved(now) ? [now as Sound] : []);
    return { ...now, drafts: waiting.filter((d) => d !== now) };
  };
  const lost = [...MERGED.keys()].filter((name) => nameNow(name) === name && heir(name));
  const kept = (outputs: SavedOutput[]) => lost.reduce(dropRules, outputs);
  const links = followNames({ channels: {}, held: saved.held, outputs: kept(saved.outputs), removed: kept(saved.removed), appPresets: Object.fromEntries(Object.entries(saved.appPresets).filter(([, name]) => !lost.includes(name))), favourites: saved.favourites }, nameNow, sound);
  return { ...saved, ...links, channels: Object.fromEntries(Object.entries(saved.channels).map(([key, c]) => [key, channel(c)])), deleted };
}

/**
 * Settings from before issue #181, where the correction of a headset in the list could sit on another output, such as
 * the speakers: it goes to the headset, unless that has one already. One whose headset isn't in the list, and one that
 * was `picked` for its output, stays. A second run changes nothing.
 */
export function correctionsHome<T extends Pick<Saved, "outputs" | "removed">>(saved: T): T {
  const all = [...saved.outputs, ...saved.removed];
  const moves = all.flatMap((from) => {
    const home = from.correction && !from.correction.picked && homeOf(from.correction.name, from.name, all);
    return home ? [{ from, home }] : [];
  });
  if (!moves.length) return saved;
  const put = (o: SavedOutput): SavedOutput => ({ ...o, correction: (moves.some((m) => m.from === o) ? null : o.correction) ?? moves.find((m) => m.home === o)?.from.correction });
  return { ...saved, outputs: saved.outputs.map(put), removed: saved.removed.map(put) };
}

/** Copies unreadable settings to a key of their own. An earlier copy is never replaced, and loading twice makes one copy. */
function setAside(key: string): Unreadable {
  try {
    const raw = localStorage.getItem(key)!;
    let copy = `${key}.unreadable`;
    for (let i = 2; ![null, raw].includes(localStorage.getItem(copy)); i++) copy = `${key}.unreadable.${i}`;
    localStorage.setItem(copy, raw);
    return { key: copy, copied: true };
  } catch {
    return { key, copied: false }; // storage is full
  }
}

/** Stored settings of any version, as they are now. */
function current(stored: Record<string, any>): Saved {
  const raw = dropRetired(dropBalanceWith(migrate(stored)));
  const mic = { ...EMPTY.mic, ...migrateMic(raw.mic ?? {}) };
  // Before issue #82 there was only the 20 % level, and a list of names.
  if (Array.isArray(raw.lowTold)) raw.lowTold = Object.fromEntries(raw.lowTold.map((name) => [name, 20]));
  if (raw.outputFader?.volume === 1 && raw.outputFader.muted === false) delete raw.outputFader;
  return startFavourites(correctionsHome(mergeBuiltins(meetBuiltins(loadCompressors({ ...EMPTY, ...raw, mic, channels: nameCustomFlat(raw.channels ?? {}), library: raw.library ?? [] })))));
}

/** What belongs to this PC and is neither exported nor replaced by an import: a cable picked by hand, whether audio runs, the agent's way in, whose token is a secret, which agent it is set up for and who used it last, whether it may look for new versions online, and where unreadable settings were put. */
const PER_PC = ["source", "running", "agent", "agentToken", "agentChosen", "agentUsed", "updates", "unreadable"] as const;

/** All settings as the text of a file (issue #60). */
export function exportSettings(saved: Saved): string {
  const settings: Partial<Saved> = { ...saved };
  for (const key of PER_PC) delete settings[key];
  return JSON.stringify({ app: "EarMixer", settings }, null, 2);
}

/** Whether a value has the fields and types of the example. An array's one item is the example for each of its items; null stands for a text or null. */
const isLike = (value: any, example: any): boolean =>
  example === null ? value === null || typeof value === "string"
  : Array.isArray(example) ? Array.isArray(value) && value.every((v) => !example.length || isLike(v, example[0]))
  : typeof example === "object" ? !!value && typeof value === "object" && !Array.isArray(value) && Object.entries(example).every(([key, e]) => isLike(value[key], e))
  : typeof value === typeof example;

/** The settings in an exported file. Throws when it is something else, or damaged: what gets past here is loaded at every start. */
export function importSettings(text: string): Saved {
  const file = JSON.parse(text);
  // "EarShotMixer": a file from before issue #195.
  if (!["EarMixer", "EarShotMixer"].includes(file?.app) || !isLike(file.settings, {})) throw new Error("not a settings file");
  const next = current(file.settings);
  const preset = { preampDb: 0, bands: [{ kind: "", fc: 0, gainDb: 0, q: 0 }] };
  const named = { name: "", preset };
  const device = { id: "", name: "" };
  const all = (values: object, example: unknown) => isLike(Object.values(values).filter((v) => v != null), [example]);
  const devices = [...next.outputs, ...next.removed];
  const fine =
    isLike(next, { ...EMPTY, outputs: [device], removed: [device], library: [named], deleted: [""], screen: {}, mic: { ...EMPTY.mic, list: [device], eq: preset, library: [named], deleted: [""] } }) &&
    all([next.outputFader], { volume: 1, muted: false }) &&
    all(devices.map((d) => d.correction), named) &&
    all(devices.map((d) => d.presets), {}) &&
    all(devices.map((d) => d.earTest), { date: "", points: [{}] }) &&
    all(next.channels, { ...DEFAULT_CHANNEL, preset }) &&
    all([...Object.values(next.channels), next.mic].map((c) => c.drafts), [{ presetName: "", preset }]) &&
    all(next.held, [{ app: "", preset: "", before: { presetName: "", preset } }]) &&
    all([...Object.values(next.channels), ...next.library, ...Object.values(next.held).flat().map((h) => h.before), ...Object.values(next.channels).flatMap((c) => c.drafts ?? [])].flatMap((s) => [s.compressor, (s as Sound).compressorWas]), DEFAULT_COMPRESSOR) &&
    all(next.batteryAlerts, [0]) &&
    all(next.lowTold, 0) &&
    all(next.favourites, [""]) &&
    all(next.assignments, "") &&
    all(next.appPresets, "");
  if (!fine) throw new Error("damaged settings");
  return next;
}

/** Imported settings with what belongs to this PC left as it is. Devices get this PC's ids by name (`adoptRenamed`). */
export const onThisPc = (next: Saved, now: Saved): Saved => ({ ...next, ...Object.fromEntries(PER_PC.map((key) => [key, now[key]])) });

/** What settings hold, for the question before an import. */
export function settingsSummary(s: Saved): string {
  const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  const rules = new Set([...Object.keys(s.assignments), ...Object.keys(s.appPresets)]).size;
  const corrections = [...s.outputs, ...s.removed].filter((o) => o.correction).length;
  return `${count(s.library.length + s.mic.library.length, "preset")}, ${count(corrections, "headphone correction")}, ${count(rules, "app rule")}, ${count(s.outputs.length, "output")} and ${count(s.mic.list.length, "mic")}.`;
}

/** Passes values on at most every `ms`: the first at once, the last one always. `send` hears whether it was held back. */
export function spaced<T>(ms: number, send: (value: T, late: boolean) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  let held: { value: T } | null = null;
  const pass = (value: T, late: boolean) => {
    clearTimeout(timer);
    held = null;
    last = performance.now();
    send(value, late);
  };
  const flush = () => void (held && pass(held.value, true));
  return {
    soon(value: T) {
      const left = last + ms - performance.now();
      // A hidden page's timers run up to a second late, and the app can have quit by then.
      if (left <= 0 || globalThis.document?.hidden) return pass(value, false);
      if (!held) timer = setTimeout(flush, left);
      held = { value };
    },
    /** At once, in place of anything held back. */
    now: (value: T) => pass(value, false),
    /** What is held back goes now. */
    flush,
  };
}

const SAVE_MS = 250;

export function localSettings(key = "freeseries"): SettingsStore {
  let readOnly = false;
  let written: string;
  const saves = spaced<Saved>(SAVE_MS, (saved, late) => {
    if (readOnly || (late && localStorage.getItem(key) !== written)) return; // replaced or cleared since: that stands
    localStorage.setItem(key, (written = JSON.stringify(saved)));
  });
  return {
    load() {
      try {
        const stored = JSON.parse(localStorage.getItem(key) ?? "{}");
        if (typeof stored !== "object" || Array.isArray(stored)) throw new Error("not settings");
        return current(stored);
      } catch {
        // Unreadable settings start fresh rather than block the app, but the first save must not be the end of them.
        const unreadable = setAside(key);
        readOnly = !unreadable.copied;
        return startFavourites({ ...EMPTY, unreadable });
      }
    },
    save: (saved) => {
      saves.now(saved);
      return !readOnly;
    },
    saveSoon: saves.soon,
    flush: saves.flush,
    text: (unreadable) => localStorage.getItem(unreadable.key) ?? "",
  };
}
