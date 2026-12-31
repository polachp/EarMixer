// What is wrong with the sound or the microphone, in one place: the Troubleshoot page, the amber dot in the sidebar and
// the warnings on the other pages all ask `findings`. Reading Windows and changing it is `SoundApi` and `AppsApi`.
import type { AudioApp, Device, Snapshot, Status } from "./api";
import { isCable, isOurName, isVirtualDevice, playsPast, seemsPast } from "./devices.ts";
import { formatDb } from "./eqmath.ts";
import { eqIsWhy, holdLevels } from "./headroom.ts";
import type { LevelsNow } from "./headroom";
import { overNow, toDb } from "./micsetup.ts";

export type Area = "reach" | "hear" | "direction" | "mic";
export const AREAS: { area: Area; title: string; looks: string }[] = [
  { area: "reach", title: "Your apps reach EarShotMixer", looks: "The device, the Windows default, apps that play past it" },
  { area: "hear", title: "You can hear it", looks: "Your output, its volume, what is muted" },
  { area: "direction", title: "Direction and level", looks: "Spatial sound twice, EQ off, too loud" },
  { area: "mic", title: "Microphone", looks: "Which one is used, by whom, and whether it is silent" },
];

/** What a button does. Everything but `open` and the Windows pages changes exactly the one thing it names. */
export type Fix =
  | { do: "open"; view: "setup" | "devices" | "mixer" | "mic" }
  | { do: "channel" | "unmuteChannel"; key: string }
  | { do: "start" | "makeDefault" | "calls" | "unmuteOutput" | "balance" | "eqOn" | "micOn" | "soundSettings" }
  | { do: "sendApp" | "unmuteApp"; pids: number[] }
  | { do: "unmuteDevice" | "raiseDevice" | "deviceSettings"; id: string };

export interface Finding {
  id: string;
  area: Area;
  /** "fix": something is wrong. "ask": it may be on purpose. "unknown": it couldn't be read, so nobody knows. */
  kind: "fix" | "ask" | "unknown";
  title: string;
  text: string;
  button?: { label: string; fix: Fix };
  /** The app sees it without being asked to check: it lights the dot in the sidebar. */
  alert?: boolean;
}

export interface DeviceVolume { muted: boolean; level: number }
/** What only a check reads. Null, here and in it: it couldn't be read. */
export interface Asked {
  /** The outputs could be listed. If not, what is known about them is old. */
  listed: boolean;
  calls: string | null;
  volumes: Record<string, DeviceVolume | null>;
  apps: AudioApp[] | null;
  recording: AudioApp[] | null;
  unreadable: number | null;
  /** The sound during the check. "quiet": nothing played, so there was nothing to measure. `channel`: whose EQ is why. */
  level: { db: number; channel: string | null } | "fine" | "quiet" | null;
  voice: "heard" | "silent" | "skipped" | null;
}

export interface Facts {
  devices: Device[];
  mics: Device[];
  /** The device apps play into. */
  virtual: string | null;
  channels: { key: string; label: string; deviceId: string; muted: boolean; volume: number; /** How far the Balance pulls it down, 0 to 1. */ pull: number }[];
  outputs: string[];
  /** The output that plays, or would. */
  output: string | null;
  /** Of an output or a microphone. */
  nameOf(id: string): string;
  status: Status;
  refused: Snapshot["refused"];
  /** The output is a headset that says it is switched off. */
  outputOff: boolean;
  /** Undefined: not asked yet. */
  defaultId: string | null | undefined;
  disabled: { id: string; name: string }[] | null | undefined;
  outputFader: { muted: boolean; volume: number };
  bypass: boolean;
  mic: { on: boolean; cable: boolean; name: string | null; off: boolean; error: string | null; /** Muted on the headset itself. */ muted: boolean };
  asked?: Asked;
}

export const EQ_OFF = "The EQ is off for every channel, headphone correction included.";
export const NOT_INSTALLED = "The EarShotMixer audio device isn't installed, so there's nothing for your apps to play into yet.";
/** What "Turn it up" does to a device that stands at 0: heard, and nobody is startled. */
export const RAISED_TO = 0.2;

const and = (names: string[]) => names.join(" and ");

/** Everything that is wrong or worth a question, what keeps the sound from being heard first. Without `asked` only what the app sees by itself. */
export function findings(f: Facts): Finding[] {
  const found: Finding[] = [];
  const add = (area: Area, kind: Finding["kind"], id: string, title: string, text: string, button?: Finding["button"], alert = false) => void found.push({ id, area, kind, title, text, button, alert });
  const { asked, status, nameOf } = f;
  const running = status.state === "running";
  const output = f.output && nameOf(f.output);
  const ours = [...new Set([...(f.virtual ? [f.virtual] : []), ...f.channels.map((c) => c.deviceId)])];
  const setUp = f.outputs.length > 0;
  const openSound = { label: "Open Sound settings", fix: { do: "soundSettings" } } as const;
  const openDevices = { label: "Open Devices", fix: { do: "open", view: "devices" } } as const;

  // The way in.
  const off = f.disabled?.filter((d) => isOurName(d.name) || (!f.virtual && isVirtualDevice(d))) ?? [];
  if (!f.virtual && off.length === 0) {
    if (f.disabled === null) add("reach", "unknown", "device", "The EarShotMixer device isn't there", "It isn't installed or it is switched off in Windows. Windows didn't say which.", openSound, setUp);
    else if (f.disabled) add("reach", "fix", "device", "The EarShotMixer device is missing", NOT_INSTALLED, { label: "Set it up", fix: { do: "open", view: "setup" } }, setUp);
  }
  for (const d of off) add("reach", f.virtual ? "ask" : "fix", `disabled:${d.id}`, `${d.name.replace(/ \(.*\)$/, "")} is switched off in Windows`, "It is installed, but Windows doesn't let apps play into it. In Sound settings open All sound devices, pick it and allow it.", openSound, !f.virtual && setUp);

  // The way out.
  if (!setUp) add("hear", "fix", "no-output", "No headphones or speakers are set up", "Add the ones you use, then start audio.", openDevices);
  else if (f.outputOff) add("hear", "fix", "headset-off", `${output} is switched off`, "Switch it on, or pick another output.", openDevices);
  else if (status.state === "stopped") add("hear", "fix", "stopped", "Audio is stopped", "EarShotMixer passes nothing on until you start it.", f.virtual ? { label: "Start", fix: { do: "start" } } : undefined, true);
  else if (status.state === "reconnecting" && Object.keys(f.refused).length === 0) add("hear", "fix", "reconnecting", "None of your outputs can play now", `EarShotMixer keeps trying. The reason: ${status.error}`, openDevices, true);
  for (const [id, r] of Object.entries(f.refused))
    add("hear", "fix", `refused:${id}`, `${nameOf(id)} doesn't work now`, `${running ? `The sound is on ${nameOf(status.output)} instead. ` : ""}Replug it, or switch it off and on. The reason: ${r.error}`, openDevices, true);

  // While audio is stopped Windows has its own output back, so where it plays says nothing.
  if (running && f.virtual) {
    if (f.defaultId === null) add("reach", "unknown", "default", "Couldn't check where Windows plays", "Windows didn't say which output is its default. It should be EarShotMixer.", openSound);
    else if (f.defaultId && f.defaultId !== f.virtual)
      add("reach", "fix", "default", `Windows plays to ${nameOf(f.defaultId)}`, "Apps follow the Windows default, so they play past EarShotMixer.",
        f.devices.some((d) => d.id === f.virtual && isVirtualDevice(d)) ? { label: "Make EarShotMixer the default", fix: { do: "makeDefault" } } : openSound, true);
  }

  if (asked && !asked.listed) add("hear", "unknown", "devices", "Couldn't read your devices", "Windows didn't list the outputs now, so what is said about them may be old.", openSound);
  if (asked) {
    for (const id of [...(f.output && !f.outputOff && f.devices.some((d) => d.id === f.output) ? [f.output] : []), ...ours]) {
      const v = asked.volumes[id];
      const name = nameOf(id);
      const lost = id === f.output ? "EarShotMixer plays into it, but Windows lets nothing out." : "What apps play into it is silent.";
      if (!v) add("hear", "unknown", `volume:${id}`, `Couldn't check the volume of ${name}`, "Windows didn't say whether it is muted. Look at it in Sound settings.", { label: "Open its Windows settings", fix: { do: "deviceSettings", id } });
      else if (v.muted) add("hear", "fix", `volume:${id}`, `${name} is muted in Windows`, lost, { label: "Unmute it", fix: { do: "unmuteDevice", id } });
      else if (v.level <= 0) add("hear", "fix", `volume:${id}`, `${name} is at 0 in Windows`, lost, { label: `Turn it up to ${RAISED_TO * 100} %`, fix: { do: "raiseDevice", id } });
    }
  }
  const openMixer = { label: "Open the Mixer", fix: { do: "open", view: "mixer" } } as const;
  if (f.outputFader.muted) add("hear", "fix", "output-muted", "The Output is muted in the Mixer", "Nothing EarShotMixer plays can be heard.", { label: "Unmute it", fix: { do: "unmuteOutput" } });
  else if (f.outputFader.volume <= 0) add("hear", "fix", "output-muted", "The Output is turned all the way down", "Nothing EarShotMixer plays can be heard.", openMixer);
  const balanced = f.channels.filter((c) => !c.muted && c.volume > 0 && c.pull >= 1).map((c) => c.label);
  if (balanced.length) add("hear", "fix", "balance", `The Balance silences ${and(balanced)}`, "It stands all the way at the other side.", { label: "Put it back in the middle", fix: { do: "balance" } });
  for (const c of f.channels) {
    if (c.muted) add("hear", "fix", `muted:${c.key}`, `${c.label} is muted in the Mixer`, "Its apps can't be heard.", { label: "Unmute it", fix: { do: "unmuteChannel", key: c.key } });
    else if (c.volume <= 0) add("hear", "fix", `muted:${c.key}`, `${c.label} is turned all the way down`, "Its apps can't be heard.", openMixer);
  }

  if (asked?.apps) {
    const listed = f.devices.map((d) => d.id);
    for (const name of new Set(asked.apps.map((a) => a.name))) {
      const own = asked.apps.filter((a) => a.name === name);
      const pinned = playsPast(name, asked.apps, ours, listed);
      const seems = !pinned && running && f.defaultId === f.virtual ? seemsPast(name, asked.apps, ours) : null;
      if (pinned) add("reach", "fix", `past:${name}`, `${name} plays past EarShotMixer`, `The Windows Volume mixer sends it to ${nameOf(pinned)}, so your EQ and volumes don't touch it.`, { label: "Send it through EarShotMixer", fix: { do: "sendApp", pids: own.filter((a) => a.device && !ours.includes(a.device)).map((a) => a.pid) } });
      else if (seems && seems !== asked.calls)
        add("reach", "ask", `past:${name}`, `${name} seems to play past EarShotMixer`, `It has sound open on ${nameOf(seems)}. If it has an output setting of its own, choose Default there. A program that records that output looks the same, and then nothing is wrong.`);
      // Where it plays now, or, with nothing playing, where it would.
      const muted = own.filter((a) => a.muted.some((id) => (a.playing.length ? a.playing : ours).includes(id)));
      if (muted.length) add("hear", "fix", `app-muted:${name}`, `${name} is muted in the Windows Volume mixer`, "EarShotMixer gets only silence from it.", { label: "Unmute it", fix: { do: "unmuteApp", pids: muted.map((a) => a.pid) } });
    }
  } else if (asked) add("reach", "unknown", "apps", "Couldn't check your apps", "Windows didn't list what plays now, so an app may play past EarShotMixer or be muted.");
  if (asked && asked.unreadable !== 0)
    add("reach", "unknown", "unreadable", asked.unreadable ? `Couldn't check ${asked.unreadable === 1 ? "one program" : `${asked.unreadable} programs`}` : "Couldn't check every program", "Windows doesn't let EarShotMixer read some programs that use sound now, a protected game for example. If one can't be heard, look at its output in the Windows Volume mixer.");
  if (asked && running && f.virtual) {
    if (asked.calls === null) add("reach", "unknown", "calls", "Couldn't check where calls play", "Windows didn't say which output it uses for calls.", openSound);
    else if (!ours.includes(asked.calls) && f.defaultId === f.virtual)
      add("reach", "ask", "calls", `Calls play to ${nameOf(asked.calls)}`, "Windows has an output of its own for calls. Apps that use it, Discord for one, play past EarShotMixer. Leave it if you want that.",
        f.devices.some((d) => d.id === f.virtual && isVirtualDevice(d)) ? { label: "Send calls through EarShotMixer", fix: { do: "calls" } } : openSound);
  }

  // Direction and level.
  const spatial = (id: string | null) => !!f.devices.find((d) => d.id === id)?.spatial;
  const twice = spatial(f.virtual) ? f.outputs.filter(spatial) : [];
  if (twice.length)
    add("direction", "fix", "spatial-twice", "Sound is made spatial twice",
      `Spatial sound is also switched on for ${and(twice.map(nameOf))}. Sound that was already made spatial on the EarShotMixer device goes through it a second time there, and comes out hollow. Set Spatial sound to Off for ${twice.length === 1 ? "it" : "them"}.`,
      twice.length === 1 ? { label: "Open its Windows settings", fix: { do: "deviceSettings", id: twice[0] } } : openSound, true);
  else if (f.virtual && f.output && !spatial(f.virtual) && spatial(f.output))
    add("direction", "fix", "spatial-output", `Spatial sound is on for ${output}, not for EarShotMixer`, `Your games play into EarShotMixer, so that is where it belongs: the EQ then comes after it. Turn it on there, and set it to Off for ${output}.`, { label: "Open EarShotMixer's Windows settings", fix: { do: "deviceSettings", id: f.virtual } });
  if (f.bypass) add("direction", "fix", "eq-off", "The EQ is off", EQ_OFF, { label: "Turn it on", fix: { do: "eqOn" } });
  if (asked && asked.level === null) add("direction", "unknown", "level", "Couldn't check the level", "The meters didn't answer, so whether it is too loud isn't known.");
  else if (typeof asked?.level === "object" && asked.level) {
    const c = f.channels.find((c) => c.key === (asked.level as { channel: string | null }).channel);
    add("direction", "fix", "level", "The sound is too loud", overText("The sound", asked.level.db, "squashed") + (c ? ` The EQ of ${c.label} is the main reason.` : " Lower a channel's volume, or Boost on its page."), c ? { label: `Open ${c.label}`, fix: { do: "channel", key: c.key } } : openMixer);
  }

  // The microphone. Not having one here can be on purpose.
  const { mic } = f;
  const openMic = { label: "Open Mic", fix: { do: "open", view: "mic" } } as const;
  if (mic.error && !mic.off) add("mic", "fix", "mic-error", "The microphone doesn't work", `EarShotMixer keeps trying. The reason: ${mic.error}`, openMic, true);
  if (!mic.cable) add("mic", "ask", "mic-cable", "The virtual microphone isn't there", "Apps can't record from EarShotMixer without VB-CABLE. Setup installs it, and Windows has to restart once.", { label: "Open Setup", fix: { do: "open", view: "setup" } });
  else if (!mic.on) add("mic", "ask", "mic-off", "The microphone is off", "While it is off, apps that use EarShotMixer Mic hear silence.", mic.name ? { label: "Switch it on", fix: { do: "micOn" } } : openMic);
  else if (mic.off) add("mic", "fix", "mic-headset-off", `${mic.name} is switched off`, "Switch the headset on, or pick another microphone.", openMic);
  else {
    if (mic.muted) add("mic", "fix", "mic-muted", "The headset's microphone is muted", "Press the mute button on the headset.");
    if (asked && !mic.error && !mic.muted && asked.voice === null) add("mic", "unknown", "mic-silent", "Couldn't listen to the microphone", "Its level couldn't be read, so whether it is silent isn't known.", openMic);
    if (!mic.error && !mic.muted && asked?.voice === "silent") add("mic", "fix", "mic-silent", `No voice came from ${mic.name}`, "If you spoke: look for a mute button on it, turn its input volume up in Windows, or pick another microphone.", openMic);
    if (asked && !asked.recording) add("mic", "unknown", "recording", "Couldn't check what apps record from", "Windows didn't list the apps that use a microphone. In each of them the input should be EarShotMixer Mic.");
    for (const { app, from } of otherMics(asked?.recording ?? [], f.mics, mic.name))
      add("mic", "ask", `records:${app}`, `${app} records from another microphone`, `It uses ${from ? nameOf(from) : "another one"}, so others hear you without noise removal and EQ. In its own settings pick EarShotMixer Mic, not “EarShotMixer Mic Feed”.`);
  }
  const rank = (k: Finding) => (k.kind === "ask" ? 5 : k.kind === "unknown" ? 6 : k.id === "device" || k.id.startsWith("disabled:") ? 0 : ["hear", "reach", "direction", "mic"].indexOf(k.area) + 1);
  return found.sort((a, b) => rank(a) - rank(b));
}

/** Something went over full scale before its limiter, by `db`. The mic's limiter bends the peaks (distorted), the output's turns the moment down (squashed). */
export const overText = (what: string, db: number, sounds: "distorted" | "squashed") => `${what} peaked ${formatDb(db)} above full scale. The limiter catches it, but loud passages will sound ${sounds}.`;

/** Apps that record, none of it from the cable. NVIDIA Broadcast is meant to read the real mic when its own is the one in use. */
function otherMics(recording: AudioApp[], mics: Device[], inUse: string | null): { app: string; from: string | undefined }[] {
  const names = [...new Set(recording.map((a) => a.name))].filter((name) => !(inUse?.includes("NVIDIA Broadcast") && /nvidia/i.test(name)));
  const cable = mics.filter(isCable).map((d) => d.id);
  return names.flatMap((app) => {
    const from = recording.filter((a) => a.name === app).flatMap((a) => a.playing);
    return from.some((id) => cable.includes(id)) ? [] : [{ app, from: from[0] }];
  });
}

/** What a part of the way says when nothing in it is wrong. `checked` false: some of it couldn't be looked at this time, so it isn't called fine. */
export function restOf(area: Area, f: Facts): { text: string; checked: boolean } {
  const { asked } = f;
  if (area === "reach") {
    if (f.status.state !== "running") return { text: "The device is there. Whether Windows plays into it can be checked while audio runs", checked: false };
    const playing = new Set(asked?.apps?.filter((a) => a.playing.length).map((a) => a.name)).size;
    return { text: `EarShotMixer is the Windows default, ${playing === 0 ? "no app plays now" : playing === 1 ? "1 app plays now" : `${playing} apps play now`}`, checked: true };
  }
  if (area === "hear") return { text: `${f.output && f.nameOf(f.output)}, ${Math.round((asked?.volumes[f.output ?? ""]?.level ?? 0) * 100)} % in Windows`, checked: true };
  if (area === "direction") {
    if (!f.virtual) return { text: "Can be checked once the EarShotMixer device is there", checked: false };
    const spatial = f.devices.find((d) => d.id === f.virtual)?.spatial ? "Spatial sound once" : "Spatial sound is off in Windows";
    return asked?.level === "quiet" ? { text: `${spatial}. Nothing played, so whether it is too loud wasn't checked`, checked: false } : { text: `${spatial}, nothing over full scale`, checked: true };
  }
  return asked?.voice === "heard" ? { text: "Live as EarShotMixer Mic, and your voice comes through", checked: true } : { text: "Live as EarShotMixer Mic. Not checked whether it is silent", checked: false };
}

/** The meters read during a check, one after the other. */
export function levelOf(samples: LevelsNow[]): Asked["level"] {
  let held: LevelsNow = {};
  let over: { db: number; channel: string | null } | null = null;
  for (const now of samples) {
    held = holdLevels(held, now);
    const db = overNow(null, now.unlimited ?? 0, 0)?.db;
    if (db === undefined || db <= (over?.db ?? 0)) continue;
    over = { db, channel: Object.keys(now).find((key) => `${key}:before-eq` in now && eqIsWhy(held, key)) ?? null };
  }
  return over ?? (samples.some((s) => (s.mixed ?? 0) > 0.0005) ? "fine" : "quiet");
}

/** Whether these peaks of the microphone, 50 ms apart, have a voice in them and not only the room: a third of a second over -45 dBFS. */
export const hasVoice = (peaks: number[]) => peaks.filter((p) => toDb(p) > -45).length >= 6;
