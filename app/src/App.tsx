import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import appIcon from "../src-tauri/icons/128x128.png";
import type { About, AgentApi, CheckApi, HeadsetApi, LearnedHeadset, HeadsetFeatures, HeadsetState, AppsApi, AutoEqApi, AutoEqEntry, Compressor, Device, EngineApi, HotkeyApi, InfoApi, LogApi, LogEntry, MicApi, MicSnapshot, Plan, Preset, SetupApi, Snapshot, SoundApi, StartupApi, Status, TrayApi, WindowApi } from "./api";
import { quickRow, trayPick } from "./tray";
import type { QuickState } from "./tray";
import { hotkeysWith, pickKeys } from "./hotkeys";
import { unchanged } from "./api";
import { iconOf } from "./deviceicons";
import { adoptRenamed, balanceLeft, balancePull, deviceOnline, hasBalance as balanceExists, findVirtualDevice, hardwareName, homeOf, isBroadcast, isCable, isCableInput, isCableUnnamed, isOldName, isOurName, isVirtualDevice, lostNames, pickMic, playsPast, shortName, virtualChannels } from "./devices";
import { batteryBeside, batteryInFull, batteryOf, inDeviceName, isOff, lowBattery } from "./headset";
import { BUILTIN, MIC_BUILTIN } from "./builtin";
import { callerOf, createAgent } from "./agent";
import { shareLevels } from "./headroom";
import { HeadsetCheck } from "./HeadsetCheck";
import { Troubleshoot } from "./Troubleshoot";
import { RAISED_TO, findings } from "./findings";
import type { Asked, Facts, Fix } from "./findings";
import { useScreen } from "./screen";
import type { AgentHost } from "./agent";
import { DEFAULT_CHANNEL, DEFAULT_COMPRESSOR, FLAT, baseName, changeOutputs, channelSound, chatNoise, countChanges, dropRules, findNamed, followNames, editedName, followApps, followOutput, openNow, freeName, isOldCopy, isUnsaved, keepPlace, nameIn, leaveHeld, leavePreset, loadOver, micSound, onThisPc, plannedNoiseRemoval, pushUndo, relabel, renamed, reservedName, restoreRules, savedSound, settled, spaced, withChatNoise, withCompressor, withMicSound, withSound } from "./store";
import type { Fader, NamedPreset, Saved, SavedMic, SavedOutput, SettingsStore, Sound, UndoStep } from "./store";
import { DEMOS, demoSamples } from "./demos";
import { levelMatch, skippedText } from "./eqmath";
import { checkedToday, isNewer } from "./updates";
import { BlindTest } from "./pages/BlindTest";
import { Devices } from "./pages/Devices";
import { EarTest } from "./pages/EarTest";
import { Log } from "./pages/Log";
import { Mic } from "./pages/Mic";
import { Mixer } from "./pages/Mixer";
import { Plugins, PluginsTitle } from "./pages/Plugins";
import { Settings } from "./pages/Settings";
import { Setup } from "./pages/Setup";
import { BatteryChip } from "./parts/DeviceIcon";
import { Equalizer } from "./parts/Equalizer";
import { PresetPicker, UndoRedo, Unsaved } from "./parts/PresetPicker";
import { StatusBlock } from "./parts/StatusBlock";
import { channelColor } from "./parts/common";
import { DemoRow } from "./parts/effects";

/** Game and Media on the headset display: "GAME + MEDIA" is 96 px in its bold 13 px, beside "CHAT" (35 px) on 124 px it would overlap (measured in Chromium, 2026-12-24). */
const DISPLAY_LEFT = "Rest";

/** "channel" is the EQ page of the channel in `editingKey`: its sound, its presets, its switches. */
type View = "mixer" | "channel" | "devices" | "ear" | "check" | "mic" | "plugins" | "troubleshoot" | "settings" | "log" | "setup";

/** The pages without a channel colour get a drawing in its place, so every row in the rail starts with something to find it by. */
const NAV_ICONS = {
  mixer: "M3.5 2v5M3.5 10v4M8 2v2M8 7v7M12.5 2v7M12.5 12v2M1.75 8.5h3.5M6.25 5.5h3.5M10.75 10.5h3.5",
  devices: "M2.5 11V8a5.5 5.5 0 0 1 11 0v3M2.5 9.5h2v4h-2zM11.5 9.5h2v4h-2z",
  plugins: "M5.5 2v3.5M10.5 2v3.5M3.5 5.5h9V8a4.5 4.5 0 0 1-9 0zM8 12.5V15",
  troubleshoot: "M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5zM6.2 6.3a1.85 1.85 0 1 1 2.6 1.7c-.5.25-.8.6-.8 1.1M8 11.4v.01",
  settings: "M8 5.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4",
};

const TITLES: Partial<Record<View, string>> = { mixer: "Mixer", devices: "Devices", ear: "Ear test", mic: "Mic", plugins: "Plugins", troubleshoot: "Troubleshoot", settings: "Settings", log: "Log", setup: "Set up EarMixer" };
/** Pages reached from Settings keep it lit in the sidebar. */
const UNDER_SETTINGS = new Set<View>(["log"]);
/** How often a drag sends the engine its next step. */
const PLAN_MS = 33;
/** How long something has to be wrong before the sidebar says so: at a start the default output is ours only after a moment. */
const ALERT_AFTER_MS = 3000;

interface AppProps {
  engine: EngineApi;
  win: WindowApi;
  log: LogApi;
  startup: StartupApi;
  setup: SetupApi;
  info: InfoApi;
  hotkeys: HotkeyApi;
  apps: AppsApi;
  agent: AgentApi;
  headset: HeadsetApi;
  mic: MicApi;
  tray: TrayApi;
  check: CheckApi;
  sound: SoundApi;
  autoEq: AutoEqApi;
  settings: SettingsStore;
  /** A development build sits next to the installed app, so it must not start playing by itself. */
  autoStart: boolean;
}

/** An import replaces everything saved, so the app starts over from it, on the page the user was on. */
export default function App(p: AppProps) {
  const [last, setLast] = useState<{ run: number; file?: string }>({ run: 0 });
  return <Main key={last.run} {...p} imported={last.file} onImported={(file) => setLast({ run: last.run + 1, file })} />;
}

function Main(p: AppProps & { /** The file these settings were just imported from. */ imported?: string; onImported(file: string): void }) {
  const { engine, settings } = p;
  const [saved] = useState(() => settings.load());
  const [view, setView] = useState<View>(p.imported ? "settings" : saved.outputs.length ? "mixer" : "devices");
  const [imported, setImported] = useState(p.imported);
  useEffect(() => void (view !== "settings" && setImported(undefined)), [view]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [source, setSource] = useState<string | null>(saved.source);
  const [outputs, setOutputs] = useState<SavedOutput[]>(saved.outputs);
  const [running, setRunning] = useState(saved.running && p.autoStart);
  const [autoSwitch, setAutoSwitch] = useState(saved.autoSwitch);
  const [chosenOutput, setChosenOutput] = useState<string | null>(saved.chosen ?? null);
  // A development build must not open a second mic path next to the installed app's.
  const [mic, setMicSettings] = useState<SavedMic>({ ...saved.mic, on: saved.mic.on && p.autoStart });
  const [micStatus, setMicStatus] = useState<MicSnapshot>({ running: false, error: null });
  const [mics, setMics] = useState<Device[]>([]);
  const [hotkeysOn, setHotkeysOn] = useState(saved.hotkeys);
  const [hotkeyKeys, setHotkeyKeys] = useState(saved.hotkeyKeys);
  /** New keys are being pressed in Settings: the shortcuts are off meanwhile, or Windows would keep the presses. */
  const [recording, setRecording] = useState(false);
  /** What Windows says about the way to EarMixer. Undefined: not asked yet; null: it didn't answer. */
  const [defaultId, setDefaultId] = useState<string | null>();
  const [disabled, setDisabled] = useState<Facts["disabled"]>();
  /** Open apps that Windows sends to an output of their own, past every channel. */
  const [pastApps, setPastApps] = useState<string[]>([]);
  /** Troubleshoot was opened from a warning: it checks at once. */
  const [checkNow, setCheckNow] = useState(false);
  const [widget, setWidget] = useState(saved.widget);
  const [mixer, setMixer] = useState(saved.channels);
  const [balance, setBalance] = useState(saved.balance);
  const [editingKey, setEditingKey] = useState("main");
  /** The channel whose presets are open. */
  const [pickerOpen, setPickerOpen] = useState<string | null>(null);
  /** The preset in it whose name is a field right now. */
  const [naming, setNaming] = useState<string | null>(null);
  // A blind A/B on one channel: two presets in a random order, the louder one turned down to match.
  // The channel's own sound is untouched underneath, so ending the test without keeping one puts it back.
  const [comparison, setComparison] = useState<{ channel: string; presets: [NamedPreset, NamedPreset]; playing: 0 | 1; revealed: boolean } | null>(null);
  useEffect(() => void (view !== "channel" && view !== "mixer" && setPickerOpen(null)), [view]);
  // Leaving the channel ends its test: a way in has a way out, and nothing keeps playing a preset nobody sees.
  useEffect(() => setComparison((c) => (c && (view !== "channel" || c.channel !== editingKey) ? null : c)), [view, editingKey]);
  // Which output's correction the Devices page should open with, when another page sends people there.
  const [openCorrection, setOpenCorrection] = useState<string>();
  const [refused, setRefused] = useState<string[]>([]);
  /** The Output's volume: the one Windows has for the Game device. Null: it didn't say. */
  const [outputVolume, setOutputVolume] = useState<Fader | null>(null);
  /** The Output's own volume from before issue #202. Nothing is sent to play until it is in the Windows volume, or it would be louder. */
  const [outputFader, setOutputFader] = useState(saved.outputFader);
  const [bypass, setBypass] = useState(saved.bypass);
  const [loud, setLoud] = useState(saved.loud);
  const [graph, setGraph] = useState(saved.graph);
  const chooseLoud = (on: boolean) => {
    setLoud(on);
    engine.setLoud(on);
  };
  // A blind test always plays through the EQ: bypassed, its two presets would sound the same.
  const testing = comparison !== null;
  useEffect(() => void engine.setBypass(bypass && !testing), [engine, bypass, testing]);
  const eqOff = bypass && !testing;
  const toggleBypass = () => !testing && setBypass(!bypass);
  const [library, setLibrary] = useState(saved.library);
  const [deleted, setDeleted] = useState(saved.deleted);
  const [favourites, setFavourites] = useState(saved.favourites);
  const star = (key: string, name: string, on = true) => setFavourites((old) => ({ ...old, [key]: [...old[key].filter((n) => n !== name), ...(on ? [name] : [])] }));
  /** Takes the stars off presets of one's own that go. Returns what puts them back. */
  const unstar = (key: string, names: string[]) => {
    const stars = Object.keys(favourites).filter((k) => (k === "mic") === (key === "mic")).flatMap((k) => names.filter((n) => favourites[k].includes(n)).map((n) => [k, n] as const));
    for (const [k, name] of stars) star(k, name, false);
    return () => stars.forEach(([k, name]) => star(k, name));
  };
  const [removed, setRemoved] = useState(saved.removed);
  // Where each channel's sound (and the mic's EQ) was before the last changes. For this run of the app only.
  const [steps, setSteps] = useState<Record<string, { undo: UndoStep[]; redo: UndoStep[] }>>({});
  const remember = (key: string, load = false) => setSteps((old) => ({ ...old, [key]: { undo: pushUndo(old[key]?.undo ?? [], soundOf(key), Date.now(), load, draftsOf(key)), redo: [] } }));
  /** The last preset deleted, and how to have it back. */
  const [lost, setLost] = useState<{ text: string; restore(): void } | null>(null);
  const [assignments, setAssignments] = useState(saved.assignments);
  const [appPresets, setAppPresets] = useState(saved.appPresets);
  const [held, setHeld] = useState(saved.held);
  /** The apps with an audio session, by name. Null: audio is stopped, so nobody is looking. */
  const [openApps, setOpenApps] = useState<string[] | null>(null);
  const [dialOn, setDialOn] = useState(saved.dial);
  const [headset, setHeadset] = useState<HeadsetState>();
  const [features, setFeatures] = useState<HeadsetFeatures | null>(null);
  const [displayOn, setDisplayOn] = useState(saved.display);
  const [screen, setScreen] = useState(saved.screen);
  const [headsetSettings, setHeadsetSettings] = useState(saved.headsetSettings);
  // Headsets the guided check learned to read, and what they say.
  const [learned, setLearned] = useState(saved.learned);
  const [heard, setHeard] = useState<LearnedHeadset[]>([]);
  const [checkHidden, setCheckHidden] = useState(saved.checkHidden);
  const [batteryAlerts, setBatteryAlerts] = useState(saved.batteryAlerts);
  const [lowTold, setLowTold] = useState(saved.lowTold);
  /** The output being checked, and the page the check was opened from. */
  const [checking, setChecking] = useState<{ id: string; name: string; hardware: string; from: View } | null>(null);
  /** The headsets with a plugin, by part of their output's name. */
  const [withPlugin, setWithPlugin] = useState<string[]>([]);
  useEffect(() => void p.check.plugins().then(setWithPlugin, () => {}), [p.check]);
  const hasPlugin = (name: string) => withPlugin.some((w) => name.includes(w));
  const [agentOn, setAgentOn] = useState(saved.agent);
  const [agentToken, setAgentToken] = useState(saved.agentToken);
  const [agentChosen, setAgentChosen] = useState(saved.agentChosen);
  const [agentUsed, setAgentUsed] = useState(saved.agentUsed);
  const agentsHeard = useRef(new Set<string>());
  const [updates, setUpdates] = useState(saved.updates);
  const [updateCheck, setUpdateCheck] = useState<"checking" | "failed" | null>(null);
  const [about, setAbout] = useState<About>();
  const [agentUrl, setAgentUrl] = useState<string | null>(null);
  const [agentError, setAgentError] = useState<string>();
  const [unreadable, setUnreadable] = useState(saved.unreadable);
  /** What became of "Copy the old settings". */
  const [oldCopied, setOldCopied] = useState<"Copied" | "Couldn't copy">();
  const [status, setStatus] = useState<Status>({ state: "stopped" });
  const [refusedOutputs, setRefusedOutputs] = useState<Snapshot["refused"]>({});
  const [entries, setEntries] = useState<(LogEntry & { time: string })[]>([]);

  // Subscribed for the whole life of the app, so the Log page has history whenever it is opened.
  useEffect(() => {
    const stop = p.log.subscribe((entry) =>
      setEntries((old) => [...old.slice(-499), { ...entry, time: new Date().toLocaleTimeString([], { hour12: false }) }]),
    );
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.log]);

  useEffect(() => {
    engine.setLoud(saved.loud);
    engine.listOutputs().then((found) => {
      setDevices(found);
      // Nothing to play into yet: this PC hasn't been set up (unless the user picked their own virtual cable).
      if (findVirtualDevice(found) || saved.source || p.imported) return;
      p.sound.disabled().catch(() => []).then((off) => setView(off.some((d) => isOurName(d.name)) ? "troubleshoot" : "setup")); // switched off in Windows it is no news for Setup
    });
    const poll = setInterval(() => engine.snapshot().then((s) => (setStatus(unchanged(s.status)), setRefusedOutputs(unchanged(s.refused)))), 1000);
    return () => clearInterval(poll);
  }, [engine]);

  const now: Saved = { source, outputs, removed, running, autoSwitch, chosen: chosenOutput, hotkeys: hotkeysOn, hotkeyKeys, widget, channels: mixer, balance, outputFader, bypass, loud, graph, library, deleted, favourites, assignments, appPresets, held, dial: dialOn, display: displayOn, screen, headsetSettings, learned, checkHidden, batteryAlerts, lowTold, agent: agentOn, agentToken, agentChosen, agentUsed, mic, updates, unreadable };
  useEffect(
    () => settings.saveSoon(now),
    [source, outputs, removed, running, autoSwitch, chosenOutput, hotkeysOn, hotkeyKeys, widget, mixer, balance, outputFader, bypass, loud, graph, library, deleted, favourites, assignments, appPresets, held, dialOn, displayOn, screen, headsetSettings, learned, checkHidden, batteryAlerts, lowTold, agentOn, agentToken, agentChosen, agentUsed, mic, updates, unreadable],
  );

  const [plan] = useState(() => spaced(PLAN_MS, (next: Plan | null) => void engine.setPlan(next)));
  // Nothing stays held back once the page can be gone.
  const flush = useCallback(() => (settings.flush(), plan.flush()), [settings, plan]);
  useEffect(() => {
    window.addEventListener("pagehide", flush);
    window.addEventListener("blur", flush);
    document.addEventListener("visibilitychange", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("blur", flush);
      document.removeEventListener("visibilitychange", flush);
      flush(); // started over with imported settings: the old plan must not come after the new one
    };
  }, [flush]);

  // The mic path follows its settings; the backend keeps it open and reopens it by itself.
  // A monitor comes back from a restart under a new endpoint id; the saved entry follows it.
  useEffect(() => {
    const moved = adoptRenamed(outputs, devices);
    if (moved === outputs) return;
    setOutputs(moved);
    const was = outputs.findIndex((o) => o.id === chosenOutput);
    if (was >= 0 && moved[was].id !== chosenOutput) setChosenOutput(moved[was].id);
  }, [devices]); // eslint-disable-line react-hooks/exhaustive-deps
  const cable = devices.find(isCableInput);
  /** Setup installed VB-CABLE while the app runs: Windows has to restart before the mic can use it. */
  const [cableWaits, setCableWaits] = useState(false);
  // A cable still under VB-Audio's names gets ours: "EarMixer Mic" to pick, "EarMixer Mic Feed - do not pick" the other end.
  // Devices named while the app was EarShotMixer or FreeSeries get today's names too (issues #195, #21), and so do channels a reboot put back to "Speakers". No prompt either way.
  const unnamed = [...devices.filter((d) => (isCableInput(d) && isCableUnnamed(d)) || (isVirtualDevice(d) && isOldName(d.name))), ...lostNames(devices)].map((d) => d.name).join("|");
  useEffect(() => {
    if (!unnamed) return;
    p.setup.nameDevice().then(() => {
      engine.listOutputs().then(setDevices, () => {});
      p.mic.listMics().then(setMics, () => {});
    }, () => {});
  }, [p.setup, p.mic, engine, unnamed]);
  // "Hear yourself" plays on the output in use, or the first one when the engine is not running.
  const listening = status.state === "running" ? status.output : (outputs.find((o) => o.id === chosenOutput) ?? outputs[0])?.id;
  // The demo sound on a channel's page or the Mic page. Never saved; it stops when you leave the page, the output
  // changes or goes, a blind test starts, or the window goes to the tray.
  const [demoOn, setDemoOn] = useState<string | null>(null);
  const [demoPicks, setDemoPicks] = useState<Record<string, string>>({});
  const [demoError, setDemoError] = useState<string | null>(null);
  const demoPick = (key: string) => DEMOS[key]?.find((d) => d.file === demoPicks[key]) ?? DEMOS[key]?.[0];
  const demoFile = demoOn && demoPick(demoOn)?.file;
  const demoPage = view === "mic" ? "mic" : view === "channel" && !comparison ? editingKey : null;
  const enginePlays = status.state === "running";
  useEffect(() => (setDemoOn(null), setDemoError(null)), [demoPage, enginePlays, listening]);
  useEffect(() => {
    // Also at the start: a page that was reloaded finds no demo of the one before it.
    if (!demoOn || !demoFile || !listening) return void engine.stopDemo().catch(() => {});
    let live = true;
    demoSamples(demoFile)
      .then((samples) => (live ? engine.playDemo(demoOn, samples, listening) : undefined))
      .catch((e) => {
        if (!live) return;
        setDemoOn(null);
        setDemoError(`Couldn't play it: ${e instanceof Error ? e.message : e}`);
      });
    return () => void (live = false);
  }, [engine, demoOn, demoFile, listening]);
  // "Test mic": the voice played back on the output in use. Never saved, and it stops when you leave
  // the Mic page, switch the mic off or close the window to the tray (minimizing leaves it on).
  const [micTesting, setMicTesting] = useState(false);
  const monitor = micTesting ? listening ?? null : null;
  useEffect(() => {
    if (view !== "mic" || !mic.on) setMicTesting(false);
  }, [view, mic.on]);
  useEffect(() => {
    const off = p.win.onHidden(() => (setMicTesting(false), setDemoOn(null)));
    return () => void off.then((unsubscribe) => unsubscribe());
  }, [p.win]);
  useEffect(() => {
    const stop = p.check.subscribe(setHeard);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.check]);
  useEffect(() => void p.check.setLearned(learned).then(setHeard, () => {}), [p.check, learned]);
  // Every headset that says something about itself: the one with a table first, then the ones a check learned to read.
  const headsets = useMemo(() => [...(headset?.model ? [{ name: inDeviceName(headset.model), online: headset.online, charging: headset.charging, battery: headset.battery }] : []), ...heard], [headset, heard]);
  // Looking for a new version goes online, so only when asked to: the button, or the daily check once it is switched on.
  const checkForUpdate = useCallback(() => {
    setUpdateCheck("checking");
    p.info.latestVersion().then(
      (latest) => {
        setUpdates((old) => ({ ...old, latest, checked: Date.now() }));
        setUpdateCheck(null);
      },
      () => setUpdateCheck("failed"),
    );
  }, [p.info]);
  useEffect(() => {
    if (!updates.auto) return;
    const look = () => checkedToday(updates.checked, Date.now()) || checkForUpdate();
    look();
    const poll = setInterval(look, 3600_000); // also the retry when there was no network
    return () => clearInterval(poll);
  }, [updates.auto, updates.checked, checkForUpdate]);
  useEffect(() => void p.info.about().then(setAbout, () => {}), [p.info]);
  const newVersion = about && updates.latest && isNewer(updates.latest, about.version) ? updates.latest : null;
  const toldLow = useRef(lowTold);
  useEffect(() => {
    const { told, tell } = lowBattery(toldLow.current, headsets, batteryAlerts);
    if (JSON.stringify(told) === JSON.stringify(toldLow.current)) return;
    toldLow.current = told;
    setLowTold(told);
    for (const { headset: h, title } of tell) p.info.notify(title, `${shortName(h.name)} has ${Math.round(h.battery! * 100)} % left.`).catch(() => {});
  }, [p.info, headsets, batteryAlerts]);
  // shortcut: one headset that is off at a time, make it a list when someone has two that say so (the engine already follows each)
  const headsetAway = headsets.find((h) => h.online === false)?.name ?? null;
  // Switched on again: the sidebar says "Back on" for a moment.
  const [backOn, setBackOn] = useState<string | null>(null);
  const wasAway = useRef<string | null>(null);
  useEffect(() => {
    if (wasAway.current && !headsetAway) setBackOn(wasAway.current);
    wasAway.current = headsetAway;
    const over = setTimeout(() => setBackOn(null), 6000);
    return () => clearTimeout(over);
  }, [headsetAway]);
  const micInUse = pickMic({ ...mic, autoSwitch }, mics, headsetAway);
  const micName = mics.find((d) => d.id === micInUse)?.name ?? mic.list.find((m) => m.id === micInUse)?.name;
  const strength = isBroadcast(micName) || !mic.denoise ? 0 : mic.strength;
  useEffect(() => {
    const route = mic.on && micInUse && cable ? { from: micInUse, into: cable.id, monitor } : null;
    p.mic.setMic(route).catch((e) => setMicStatus({ running: false, error: String(e) }));
  }, [p.mic, mic.on, micInUse, cable?.id, monitor]);
  // The headset re-detected over USB comes back as a new mic ("8-" for "7-"); the old id stays
  // listed by Windows as unplugged and fails to open for ever. Follow it by name, and re-list the
  // mics whenever the path reports an error so that happens without a restart.
  useEffect(() => {
    const found = mics.filter((d) => !isCable(d));
    const list = adoptRenamed(mic.list, found).map((m) => {
      const name = found.find((d) => d.id === m.id)?.name;
      return name && name !== m.name ? { ...m, name } : m;
    });
    if (list.every((m, i) => m === mic.list[i])) return;
    const was = mic.list.findIndex((m) => m.id === mic.chosen);
    setMicSettings((m) => ({ ...m, list, chosen: was < 0 ? m.chosen : list[was].id }));
  }, [mics]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (micStatus.error) p.mic.listMics().then(setMics, () => {});
  }, [p.mic, micStatus.error]);
  useEffect(() => void p.mic.setStrength(strength).catch(() => {}), [p.mic, strength]);
  useEffect(() => void p.mic.setVolume(mic.volumeDb).catch(() => {}), [p.mic, mic.volumeDb]);
  useEffect(() => void p.mic.setPitch(mic.pitch).catch(() => {}), [p.mic, mic.pitch]);
  useEffect(() => void p.mic.setCompressor(mic.compressor).catch(() => {}), [p.mic, mic.compressor]);
  useEffect(() => void p.mic.setEq(mic.eq).catch(() => {}), [p.mic, mic.eq]);
  useEffect(() => {
    if (!mic.on) return;
    const check = () => p.mic.snapshot().then((s) => setMicStatus(unchanged(s)), () => {});
    check();
    const poll = setInterval(check, 1000);
    return () => clearInterval(poll);
  }, [p.mic, mic.on]);
  // At the start too, on or off: which mics are there decides which one is used, and the quick controls show them.
  const onMicPage = view === "mic";
  useEffect(() => void p.mic.listMics().then(setMics, () => {}), [p.mic, onMicPage, mic.on]);
  const hotkeys = hotkeysWith(hotkeyKeys);
  const hotkeysKey = JSON.stringify(hotkeysOn && !recording ? hotkeys.filter((h) => h.keys).map((h) => [h.action, h.keys]) : []);
  useEffect(() => void p.hotkeys.set(JSON.parse(hotkeysKey)).then(setRefused, () => {}), [p.hotkeys, hotkeysKey]);

  // The virtual device is found by name; `source` only matters when that fails and the user picked one.
  const virtual = findVirtualDevice(devices)?.id ?? source;
  const volumeSteps = useRef(0);
  useEffect(() => {
    if (!virtual) return setOutputVolume(null);
    let live = true;
    const read = () => {
      const step = volumeSteps.current; // an answer from before the newest step of a drag would pull the slider back
      const show = (v: Fader | null) => live && step === volumeSteps.current && setOutputVolume(unchanged(v));
      p.sound.volume(virtual).then((v) => show({ volume: v.level, muted: v.muted }), () => show(null));
    };
    const stop = p.sound.followVolume(virtual, read);
    read();
    const poll = setInterval(() => document.hidden || read(), 3000); // in case Windows doesn't say, as after its audio service restarts
    return () => {
      live = false;
      clearInterval(poll);
      void stop.then((unfollow) => unfollow());
    };
  }, [p.sound, virtual]);
  const changeOutput = (next: Fader) => {
    if (!virtual || !outputVolume) return;
    volumeSteps.current++;
    setOutputVolume(next);
    void (next.muted !== outputVolume.muted ? p.sound.setMuted(virtual, next.muted) : p.sound.setLevel(virtual, next.volume)).catch(() => {}); // refused: the next look shows it
  };
  const unmuteOutput = outputVolume?.muted ? () => changeOutput({ ...outputVolume, muted: false }) : undefined;
  const outputSilent = !!outputVolume && (outputVolume.muted || outputVolume.volume <= 0);
  const lowering = useRef(false); // once, also in StrictMode
  const [lowerTries, setLowerTries] = useState(0);
  useEffect(() => {
    if (!outputFader || !virtual || lowering.current) return;
    lowering.current = true;
    p.sound.lower(virtual, outputFader.volume ** 2, outputFader.muted).then(
      () => setOutputFader(undefined),
      () => setTimeout(() => ((lowering.current = false), setLowerTries((n) => n + 1)), 3000),
    );
  }, [p.sound, virtual, outputFader, lowerTries]);

  // Every channel owns its sound; an output only carries the correction for the device itself.
  // A plan whose devices are unchanged retunes the running session, so editing a curve is just a new plan.
  // One channel per EarMixer virtual device. A manually picked cable (no EarMixer device) is one channel too.
  const found = virtualChannels(devices);
  const channels = found.length ? found : virtual ? [{ key: "main", label: "Everything", device: devices.find((d) => d.id === virtual) ?? { id: virtual, name: "", channels: 2, sampleRate: 48000 } }] : [];
  const channelKeys = channels.map((c) => c.key);
  // Sliders are positions; gains are their square, which is closer to how loudness is heard.
  const gainOf = (key: string) => {
    const c = mixer[key] ?? DEFAULT_CHANNEL;
    // The balance only ever turns one side down; without a Chat channel a saved balance does nothing.
    return c.muted ? 0 : (c.volume * (1 - balancePull(channelKeys, balance, key))) ** 2;
  };
  /** One list of presets. `builtin`: those that weren't deleted; `shipped`: all of them, whose names stay reserved. */
  const presetsOf = (key: string) => {
    const [shipped, gone, own] = key === "mic" ? [MIC_BUILTIN, mic.deleted, mic.library] : [BUILTIN, deleted, library];
    return { shipped, builtin: shipped.filter((n) => !gone.includes(n.name)), library: own };
  };
  const shownIn = (key: string, name: string) => nameIn(key, name, presetsOf(key).library);
  const sounds = [...presetsOf("main").builtin, ...library];
  const micPresets = [...presetsOf("mic").builtin, ...mic.library];
  // What the hotkeys and the rules choose from.
  const loadable: NamedPreset[] = [{ name: "Flat", preset: FLAT }, ...sounds];
  const matchDb = comparison ? levelMatch(comparison.presets[0].preset, comparison.presets[1].preset, loud) : null;
  const plannedChannels = channels.map((c) => {
    const testing = comparison?.channel === c.key ? comparison : null;
    return {
      id: c.key,
      from: c.device.id,
      volume: gainOf(c.key) * (testing && matchDb ? 10 ** (matchDb[testing.playing] / 20) : 1),
      preset: testing ? testing.presets[testing.playing].preset : (mixer[c.key] ?? DEFAULT_CHANNEL).preset,
      compressor: mixer[c.key]?.compressor ?? DEFAULT_COMPRESSOR,
      noiseRemoval: plannedNoiseRemoval(c.key, mixer[c.key]),
    };
  });

  // With switching off the engine only ever hears about the first output, so it can't move.
  // The output picked by hand goes first; the order still stands behind it, so audio has somewhere to go when it switches off.
  const ordered = [...outputs.filter((o) => o.id === chosenOutput), ...outputs.filter((o) => o.id !== chosenOutput)];
  const planned = autoSwitch ? ordered : ordered.slice(0, 1);
  const latest = useRef({ planned, plannedChannels });
  latest.current = { planned, plannedChannels };
  const activeNow = status.state === "running" ? status.output : undefined;
  // Off the first output or the first mic, or the mic failing: Windows may have re-detected the device under a new
  // id, which only a fresh list shows. Looked for every 5 s until it is back, not only on a change
  // of error (2026-11-16 council: the first error came before the new id was listed, then none).
  const listed = devices.length > 0;
  const searching = (running && (!listed || (!!ordered[0] && activeNow !== ordered[0].id))) || (mic.on && (!!micStatus.error || (autoSwitch && micInUse !== (mic.chosen ?? mic.list[0]?.id))));
  const relist = useCallback(() => {
    engine.listOutputs().then((d) => setDevices(unchanged(d)), () => {});
    p.mic.listMics().then((m) => setMics(unchanged(m)), () => {});
  }, [engine, p.mic]);
  // The desktop widget shows which devices are offline all day, so with it on they are looked at now and then too.
  const lookEvery = searching ? 5000 : widget.on ? 30000 : null;
  useEffect(() => {
    if (!lookEvery) return;
    const look = setInterval(relist, lookEvery);
    return () => clearInterval(look);
  }, [lookEvery, relist]);
  // The pages that list the devices follow what is plugged in and out while they are open; in the tray nobody looks at them.
  const listing = view === "devices" || view === "mic" || view === "plugins";
  useEffect(() => {
    if (!listing) return;
    relist();
    const look = setInterval(() => document.hidden || relist(), 5000);
    return () => clearInterval(look);
  }, [listing, relist]);
  // At a start the shell plays what played last before this page is up. That goes on until the devices are known.
  const shape = !outputFader && running && listed && plannedChannels.length && planned.length ? `${JSON.stringify(plannedChannels)}|${JSON.stringify(planned.map((o) => [o.id, o.correction?.preset]))}` : null;
  const nothing = !shape && (!running || (listed && !(outputFader && virtual)));
  useEffect(() => {
    const now = latest.current;
    if (shape) plan.soon({ channels: now.plannedChannels, outputs: now.planned.map((o) => ({ id: o.id, preset: o.correction?.preset ?? FLAT })) });
    else if (nothing) plan.now(null);
  }, [plan, shape, nothing]);

  // Windows keeps an app pinned to a channel's device whether EarMixer runs or not, and without the
  // engine that device is a dead end. So quitting hands every app back to the Windows default
  // (`release_apps` in lib.rs), and this puts them where they belong whenever audio is running:
  // apps that were there before the quit, and apps that start later.
  const placing = useRef({ assignments, channels, devices, adopted: false, placed: new Set<number>() });
  placing.current.assignments = assignments;
  placing.current.channels = channels;
  placing.current.devices = devices;
  const audioOn = status.state === "running";
  const seenApps = useRef<Record<string, number>>({});
  useEffect(() => {
    if (!audioOn) return setOpenApps(null);
    let live = true;
    const place = async () => {
      const found = await p.apps.list().catch(() => null);
      if (!found || !live) return; // no answer is not the same as every app having closed
      seenApps.current = openNow(seenApps.current, found.map((a) => a.name));
      setOpenApps(unchanged<string[] | null>(Object.keys(seenApps.current)));
      const now = placing.current;
      const [ours, listed] = [now.channels.map((c) => c.device.id), now.devices.map((d) => d.id)];
      setPastApps(unchanged([...new Set(found.map((a) => a.name))].filter((name) => playsPast(name, found, ours, listed))));
      const extra = now.channels.slice(1);
      // Pins from before EarMixer kept track (or made in Windows' own volume mixer) are taken over once.
      if (!now.adopted && found.length) {
        now.adopted = true;
        const adopted = Object.fromEntries(found.flatMap((a) => (extra.find((c) => c.device.id === a.device) && !now.assignments[a.name] ? [[a.name, extra.find((c) => c.device.id === a.device)!.key]] : [])));
        if (Object.keys(adopted).length) setAssignments((old) => ({ ...adopted, ...old }));
      }
      for (const app of found) {
        const target = extra.find((c) => c.key === now.assignments[app.name])?.device.id;
        // Once per process even if it looks right: pins made before 2026-12-21 miss the communications role.
        if (target && (app.device !== target || !now.placed.has(app.pid))) p.apps.assign(app.pid, target).then(() => now.placed.add(app.pid), () => {}); // not ready yet: the next round tries again
      }
    };
    place();
    const poll = setInterval(place, 5000);
    return () => {
      live = false;
      clearInterval(poll);
    };
  }, [p.apps, audioOn]);

  // The headset's own dial is the balance, for as long as there is a Chat channel to balance against.
  const hasBalance = balanceExists(channelKeys);
  useEffect(() => void p.headset.setDial(dialOn && hasBalance).catch(() => {}), [p.headset, dialOn, hasBalance]);
  useEffect(() => {
    p.headset.state().then(setHeadset, () => {});
    const stop = p.headset.subscribe(setHeadset);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.headset]);
  // A headset appeared (or another one): learn what it can do, and send it the user's choices again, since it doesn't report them.
  const model = headset?.connected ? headset.model : null;
  const chosen = useRef(headsetSettings);
  chosen.current = headsetSettings;
  useEffect(() => {
    if (!model) return setFeatures(null);
    p.headset.features().then((found) => {
      setFeatures(found);
      for (const s of found?.settings ?? []) {
        const value = chosen.current[`${found!.model}:${s.key}`];
        if (value !== undefined) p.headset.set(s.key, value).catch(() => {});
      }
    }, () => {});
  }, [p.headset, model]);

  const [dialGame, dialChat] = headset?.dial ?? [null, null];
  useEffect(() => {
    if (dialGame === null || dialChat === null || !dialOn) return;
    const turned = dialChat - dialGame; // both sides full in the middle; turning it takes one side down
    setBalance(Math.abs(turned) < 0.03 ? 0 : turned);
  }, [dialGame, dialChat, dialOn]);

  useScreen({
    headset: p.headset,
    idle: p.info.idleSeconds,
    features,
    state: headset,
    settings: screen,
    balance: dialOn && displayOn && hasBalance ? { value: balance, left: balanceLeft(channelKeys) === "Game" ? "Game" : DISPLAY_LEFT, right: "Chat" } : null,
    sound: (mixer.main ?? DEFAULT_CHANNEL).presetName,
  });

  // Each for the page that is open and for the agent, who may listen at the same time.
  const [pageLevels, agentLevels] = useMemo(() => shareLevels(engine.levels, 2), [engine]);
  const [pageVoice, agentVoice] = useMemo(() => shareLevels(async () => ({ peak: await p.mic.level() }), 2).map((read) => async () => (await read()).peak), [p.mic]);
  const setAnalysing = useCallback((on: boolean) => void engine.setAnalysing(on), [engine]);
  const micLive = mic.on && micStatus.running; // the status is not asked for while the mic is off, so it goes stale
  const micDemo = demoOn === "mic";
  // Stable identities, here and for a channel below: the graph restarts its analyser loop when these change.
  // Null: nothing is playing, so the graph rests.
  const micSpectrum = useMemo(() => (micLive || micDemo ? () => p.mic.spectrum(96, micDemo) : null), [p.mic, micLive, micDemo]);
  const setMicAnalysing = useCallback((on: boolean) => void p.mic.setAnalysing(on).catch(() => {}), [p.mic]);

  const fullNameOf = (id: string) => devices.find((d) => d.id === id)?.name ?? outputs.find((o) => o.id === id)?.name ?? "Unknown device";
  const nameOf = (id: string) => shortName(fullNameOf(id), devices);
  // The output whose correction is shown and changed: the one that is playing, or the one that would while stopped.
  const activeId = status.state === "running" ? status.output : undefined;
  const editing = outputs.find((o) => o.id === listening) ?? outputs[0];
  // The channel whose page is open.
  const editingChannel = channels.find((c) => c.key === editingKey) ?? channels[0];
  const editedKey = editingChannel?.key;
  const spectrum = useMemo(() => (audioOn && editedKey ? () => engine.channelSpectrum(editedKey, true, 96) : null), [engine, audioOn, editedKey]);
  const sound = (editingChannel && mixer[editingChannel.key]) ?? DEFAULT_CHANNEL;
  // The hotkeys and the tray work without a window, so they always mean the game's preset, whatever page was open last.
  const mainSound = (channels[0] && mixer[channels[0].key]) ?? DEFAULT_CHANNEL;

  // A new object whenever something that shapes the mix changes: what was measured before it no longer counts.
  const correction = editing?.correction?.preset;
  const mixSettings = useMemo(() => ({}), [mixer, balance, correction, activeId, loud, bypass]);

  const demoOf = (key: string): Parameters<typeof DemoRow>[0] => ({
    sounds: DEMOS[key] ?? [],
    picked: demoPick(key)?.file ?? "",
    playing: demoOn === key,
    // On a channel it goes the way of the game's sound, so that way has to be there.
    blocked: key === "mic" ? (listening ? null : "Add your headphones in Devices first") : activeId === undefined ? "Start audio in Devices first" : null,
    info: key === "mic" ? "Only you hear it, your microphone goes on as it is." : "Plays through this page's effects.",
    caption: demoError ?? (outputSilent ? "The output is muted" : key !== "mic" && demoOn === key ? "In place of the live sound" : undefined),
    onPick: (file) => (setDemoError(null), setDemoPicks({ ...demoPicks, [key]: file })),
    onPlay: (on) => {
      setDemoError(null);
      setMicTesting(false);
      setDemoOn(on ? key : null);
    },
  });

  /** An edit to the curve on the page. */
  const applyPreset = (next: Preset) => {
    if (!editingChannel) return;
    remember(editingChannel.key);
    setMixer({ ...mixer, [editingChannel.key]: settled({ ...sound, preset: next, presetName: editedName(sound.presetName, next) }, loadable) });
  };
  // The mic's EQ takes presets like a channel's, under the key "mic", from a list of its own.
  const soundOf = (key: string): Sound => (key === "mic" ? micSound(mic) : channelSound(mixer[key] ?? DEFAULT_CHANNEL));
  /** The unsaved changes that wait with presets not loaded now. */
  const draftsOf = (key: string): Sound[] => (key === "mic" ? mic.drafts : mixer[key]?.drafts) ?? [];
  const setDrafts = (key: string, change: (old: Sound[]) => Sound[]) => {
    if (key === "mic") setMicSettings((m) => ({ ...m, drafts: change(m.drafts ?? []) }));
    else setMixer((old) => ({ ...old, [key]: { ...(old[key] ?? DEFAULT_CHANNEL), drafts: change(old[key]?.drafts ?? []) } }));
  };
  const setSound = (key: string, sound: Sound) => {
    if (key === "mic") setMicSettings((m) => withMicSound(m, sound));
    else setMixer((old) => ({ ...old, [key]: withSound(old[key] ?? DEFAULT_CHANNEL, sound) }));
  };
  const setCompressor = (key: string, compressor: Compressor) => {
    remember(key);
    setMixer((old) => ({ ...old, [key]: withCompressor(old[key] ?? DEFAULT_CHANNEL, compressor, library, presetsOf(key).builtin) }));
  };
  const changeLibrary = (key: string, change: (old: NamedPreset[]) => NamedPreset[]) => (key === "mic" ? setMicSettings((m) => ({ ...m, library: change(m.library) })) : setLibrary(change));
  const changeDeleted = (key: string, change: (old: string[]) => string[]) => (key === "mic" ? setMicSettings((m) => ({ ...m, deleted: change(m.deleted) })) : setDeleted(change));
  const findIn = (key: string) => (name: string) => [...presetsOf(key).builtin, ...presetsOf(key).library].find((n) => n.name === name) ?? null;
  /** Takes the last change to a channel's sound, or to the mic's EQ, back, or does it again. */
  const travel = (key: string, from: "undo" | "redo", to: "undo" | "redo") => {
    const own = steps[key];
    const last = own?.[from][own[from].length - 1];
    if (!last) return;
    setSteps({ ...steps, [key]: { ...own, [from]: own[from].slice(0, -1), [to]: pushUndo(own[to], soundOf(key), 0, true, draftsOf(key)) } });
    setSound(key, relabel(last.sound, findIn(key)));
    setDrafts(key, () => last.drafts);
  };
  const undoRedo = (key: string) => (
    <UndoRedo onUndo={steps[key]?.undo.length ? () => travel(key, "undo", "redo") : null} onRedo={steps[key]?.redo.length ? () => travel(key, "redo", "undo") : null} />
  );

  /** What the toolbar offers to save or take back. `saved` null: there is no preset to go back to (an agent's curve, a deleted preset). Null: nothing is unsaved. */
  const unsavedOf = (key: string) => {
    const sound = soundOf(key);
    const { builtin, library } = presetsOf(key);
    if (!isUnsaved(sound)) return null;
    const saved = savedSound(sound, [loadable[0], ...builtin, ...library]);
    return { saved, count: saved && Math.max(1, countChanges(sound, saved)), own: library.some((n) => n.name === saved?.presetName) };
  };
  /** Puts what plays into the preset of that name, a new one or the one it came from. */
  const saveSound = (key: string, name: string) => {
    const { preset, compressor } = soundOf(key);
    setLost(null);
    if (!presetsOf(key).library.some((n) => n.name === name)) star(key, name);
    changeLibrary(key, (now) => [...now.filter((n) => n.name !== name), { name, preset, compressor }]);
    setSound(key, { presetName: name, preset });
  };

  /** Loads a whole preset over a channel's sound or the mic's EQ, from anywhere. Unsaved changes stay with their preset (`loadOver`). Returns what plays then. */
  const loadPreset = (key: string, { name, preset, compressor }: NamedPreset, exact = false, agent?: true) => {
    const now = soundOf(key);
    const { sound, drafts } = loadOver(now, draftsOf(key), { presetName: name, preset, agent, compressor }, findIn(key), exact);
    if (sound === now) return now;
    remember(key, true);
    setSound(key, sound);
    setDrafts(key, () => drafts);
    return sound;
  };
  /** Whose sounds can come from this list of presets: the channels share theirs. */
  const usersOf = (key: string) => (key === "mic" ? ["mic"] : Object.keys(mixer));
  /** The names of unsaved sounds without a preset, on every channel: a preset that took one would take those changes too. */
  const looseNames = (key: string) => usersOf(key).flatMap((k) => [soundOf(k), ...draftsOf(k)]).filter((s) => isUnsaved(s) && !savedSound(s, [loadable[0], ...presetsOf(key).builtin, ...presetsOf(key).library])).map((s) => baseName(s.presetName));
  const newName = (key: string, name: string) => freeName([...presetsOf(key).library, ...looseNames(key).map((name) => ({ name, preset: FLAT }))], name, presetsOf(key).shipped);
  /** What plays as a new preset, whose name is typed next. A changed built-in one suggests its own name. */
  const newPreset = (key: string) => {
    const now = soundOf(key);
    const from = isUnsaved(now) && presetsOf(key).shipped.find((n) => n.name === baseName(now.presetName));
    const name = newName(key, from ? `${from.name} custom` : "New preset");
    saveSound(key, name);
    setNaming(name);
  };
  /** A copy of a preset, loaded, whose name is typed next. The one that is on is copied as it sounds now, and keeps its unsaved changes. */
  const duplicatePreset = (key: string, { name: from, preset, compressor }: NamedPreset) => {
    const now = soundOf(key);
    const values = isUnsaved(now) && baseName(now.presetName) === from ? { preset: now.preset, compressor: now.compressor } : { preset, compressor };
    const copy = { name: newName(key, `${from.slice(0, 50).trim()} copy`), ...values };
    setLost(null);
    changeLibrary(key, (old) => [...old, copy]);
    star(key, copy.name);
    loadPreset(key, copy, true);
    setNaming(copy.name);
  };
  /** Renames a preset and everything that names it. Returns why it can't, or null. */
  const renamePreset = (key: string, from: string, to: string) => {
    const { shipped, library } = presetsOf(key);
    const like = (name: string) => name.toLowerCase() === to.toLowerCase();
    const clash = library.find((n) => n.name !== from && like(n.name));
    if (!to) return "A preset needs a name.";
    if (to.endsWith(" (edited)")) return "A name can't end in “(edited)”.";
    if (reservedName(to, shipped)) return "That name belongs to a built-in preset.";
    if (clash) return `You already have “${clash.name}”.`;
    if (looseNames(key).some(like)) return `“${to}” is the name of unsaved changes.`;
    const nameNow = renamed(from, to);
    const sound = <S extends Sound>(s: S): S => ({ ...s, presetName: nameNow(s.presetName) });
    setLost(null); // what it would put back has the old name in it
    changeLibrary(key, (now) => now.map((n) => (n.name === from ? { ...n, name: to } : n)));
    if (key === "mic") {
      setMicSettings((m) => ({ ...m, presetName: nameNow(m.presetName), drafts: m.drafts?.map(sound) }));
      setFavourites((old) => ({ ...old, mic: old.mic.map(nameNow) }));
    } else {
      const next = followNames({ channels: mixer, held, outputs, removed, appPresets, favourites }, nameNow);
      setFavourites(next.favourites!);
      setMixer(next.channels);
      setHeld(next.held);
      setOutputs(next.outputs);
      setRemoved(next.removed);
      setAppPresets(next.appPresets);
    }
    const step = (list: UndoStep[]) => list.map((s) => ({ ...s, sound: sound(s.sound), drafts: s.drafts.map(sound) }));
    setSteps((old) => Object.fromEntries(Object.entries(old).map(([k, s]) => [k, (k === "mic") === (key === "mic") ? { undo: step(s.undo), redo: step(s.redo) } : s])));
    return null;
  };
  /** Deletes a preset, or the unsaved changes of that name that have none. What played it goes on with the next one in the list, as in HeadShift. */
  const deletePreset = (key: string, name: string) => {
    const { builtin, library } = presetsOf(key);
    const isBuiltin = builtin.some((n) => n.name === name);
    const list = isBuiltin ? builtin : library;
    const at = list.findIndex((n) => n.name === name);
    const ofIt = (s: Sound) => isUnsaved(s) && baseName(s.presetName) === name;
    if (at < 0) {
      const gone = draftsOf(key).filter(ofIt);
      setDrafts(key, (old) => old.filter((d) => !gone.includes(d)));
      return setLost({ text: `Deleted “${shownIn(key, name)}”.`, restore: () => setDrafts(key, (old) => [...old, ...gone]) });
    }
    const old = list[at];
    const next = list[at + 1] ?? list[at - 1] ?? loadable[0];
    const users = usersOf(key).map((k) => {
      const [sound, drafts] = [soundOf(k), draftsOf(k)]; // once: `playing` compares the object
      return { k, sound, drafts, after: leavePreset(sound, drafts, name, next, findIn(key)) };
    });
    const playing = users.filter((u) => u.after.sound !== u.sound);
    for (const { k } of playing) remember(k, true);
    for (const { k, after } of playing) setSound(k, after.sound);
    for (const { k, after } of users) setDrafts(k, () => after.drafts);
    // A built-in one keeps its star out of sight, for when it is restored. Its name stays taken till then.
    const starsBack = isBuiltin ? () => {} : unstar(key, [name]);
    if (isBuiltin) changeDeleted(key, (now) => [...now, name]);
    else changeLibrary(key, (now) => now.filter((n) => n.name !== name));
    if (key !== "mic") {
      setOutputs(dropRules(outputs, name));
      setRemoved(dropRules(removed, name));
      setAppPresets(Object.fromEntries(Object.entries(appPresets).filter(([, n]) => n !== name)));
      setHeld(leaveHeld(held, name, next));
    }
    setLost({
      text: `Deleted “${shownIn(key, name)}”${users.some((u) => [u.sound, ...u.drafts].some(ofIt)) ? " and its unsaved changes" : ""}.`,
      restore: () => {
        if (isBuiltin) changeDeleted(key, (now) => now.filter((n) => n !== name));
        else changeLibrary(key, (now) => [...now.slice(0, at), old, ...now.slice(at)]);
        starsBack();
        for (const { k, sound, drafts, after } of users) {
          const now = fresh.current.soundOf(k);
          if (now.preset === after.sound.preset && now.presetName === after.sound.presetName) {
            setSound(k, sound);
            setDrafts(k, () => drafts);
            setSteps((now) => ({ ...now, [k]: steps[k] ?? { undo: [], redo: [] } }));
          } else setDrafts(k, (now) => [...now, ...[sound, ...drafts].filter(ofIt)]); // something else was loaded meanwhile: it stays on
        }
        if (key === "mic") return;
        const rulesBack = (was: SavedOutput[]) => (now: SavedOutput[]) => now.map((o) => ({ ...o, presets: restoreRules(o.presets, was.find((w) => w.id === o.id)?.presets, name) }));
        setOutputs(rulesBack(outputs));
        setRemoved(rulesBack(removed));
        setAppPresets((now) => restoreRules(now, appPresets, name));
        setHeld(held); // a game open now still goes back to the sound from before it
      },
    });
  };
  /** Brings the deleted built-in presets back. The rules that loaded them stay gone: only Undo right after deleting one has those. */
  const restoreBuiltins = (key: string) => {
    const { shipped } = presetsOf(key);
    setLost(null);
    changeDeleted(key, () => []);
    // The toolbar's Undo can have left one's sound without a preset: unchanged, it is that preset again.
    for (const k of usersOf(key)) {
      setSound(k, settled(soundOf(k), shipped));
      setDrafts(k, (old) => old.filter((d) => isUnsaved(settled(d, shipped))));
    }
  };
  const viewRef = useRef(view);
  viewRef.current = view;
  const analyserOff = useRef(0);
  const micAnalyserOff = useRef(0);

  const startComparison = (channel: string, a: NamedPreset, b: NamedPreset) => {
    const presets: [NamedPreset, NamedPreset] = Math.random() < 0.5 ? [a, b] : [b, a];
    setPickerOpen(null);
    setEditingKey(channel);
    setView("channel");
    setComparison({ channel, presets, playing: 0, revealed: false });
  };
  /** Ends the test. `keep`: load that one (1 or 2, as the person heard it) into the channel. */
  const endComparison = (keep: 0 | 1 | null) => {
    if (!comparison) return null;
    const result = { one: comparison.presets[0].name, two: comparison.presets[1].name, kept: keep === null ? null : comparison.presets[keep].name };
    if (keep !== null) {
      loadPreset(comparison.channel, comparison.presets[keep], true);
      setBypass(false); // the sound they chose is the sound they get, even if the EQ was off before the test
    }
    setComparison(null);
    return result;
  };

  /** The preset a channel loads whenever this output starts playing. Null removes the rule. */
  const setRule = (outputId: string, key: string, name: string | null) =>
    setOutputs((old) =>
      old.map((o) => {
        if (o.id !== outputId) return o;
        const { [key]: _, ...rest } = o.presets ?? {};
        return { ...o, presets: name === null ? rest : { ...rest, [key]: name } };
      }),
    );

  const findPreset = (name: string) => findNamed(sounds, name);
  /** Takes over the channels a rule changed. Undo takes that back like any other load. */
  const follow = (next: { channels: typeof mixer; held: typeof held }) => {
    for (const key of Object.keys(next.channels)) if (next.channels[key] !== mixer[key]) remember(key, true);
    setMixer(next.channels);
    setHeld(next.held);
  };

  // Presets that follow the output: when another output starts playing, its rules load their presets.
  // Only on a real change of output, so a reconnect to the same one doesn't undo an edit.
  const followed = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!activeId || activeId === followed.current) return;
    followed.current = activeId;
    const result = followOutput(mixer, outputs.find((o) => o.id === activeId)?.presets, findPreset, held);
    if (result) follow(result);
  }, [activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Everything plays into the first channel unless it was put on another one that exists. */
  const channelOfApp = (app: string) => channels.slice(1).find((c) => c.key === assignments[app])?.key ?? "main";
  /** The preset an app loads into its channel while it is open. Null removes the rule. */
  const setAppRule = (app: string, name: string | null) => setAppPresets(({ [app]: _, ...rest }) => (name === null ? rest : { ...rest, [app]: name }));
  // Presets that follow an app. Not during a blind test: they load when it ends.
  const layout = channels.map((c) => c.key).join();
  useEffect(() => {
    if (!openApps || testing || !layout) return;
    const result = followApps(mixer, held, openApps, appPresets, channelOfApp, findPreset);
    if (result) follow(result);
  }, [openApps, appPresets, assignments, testing, layout]); // eslint-disable-line react-hooks/exhaustive-deps

  /** For whatever waited (a download, a file being read): the page has moved on since the render it started in. */
  const fresh = useRef({ now, presetsOf, loadPreset, soundOf });
  fresh.current = { now, presetsOf, loadPreset, soundOf };
  /** Counts the choices per output, so a download that comes in after another choice is dropped. */
  const corrections = useRef<Record<string, number>>({});
  const chooseCorrection = (outputId: string) => (corrections.current[outputId] = (corrections.current[outputId] ?? 0) + 1);
  const applyCorrection = (outputId: string, correction: SavedOutput["correction"]) => {
    chooseCorrection(outputId);
    setOutputs((old) => old.map((o) => (o.id === outputId ? { ...o, correction } : o))); // the plan takes it to the engine, by the output's id
  };
  /** False: another correction was chosen for that output meanwhile, or it was removed. */
  const downloadCorrection = async (outputId: string, entry: AutoEqEntry) => {
    const choice = chooseCorrection(outputId);
    const { preset } = await engine.parsePreset(await p.autoEq.fetchPreset(entry));
    if (choice !== corrections.current[outputId] || !fresh.current.now.outputs.some((o) => o.id === outputId)) return false;
    applyCorrection(outputId, { name: entry.name, source: entry.source, path: entry.path, preset, picked: true });
    return true;
  };

  // Shortcuts arrive while a game has the screen, so they act on the latest state without the
  // subscription being torn down and rebuilt on every render.
  const toggleMic = () => cable && micInUse && setMicSettings((m) => ({ ...m, on: !m.on }));
  const onHotkey = useRef<(action: string) => void>(() => {});
  onHotkey.current = (action) => {
    if (action === "bypass") toggleBypass();
    else if (action === "mic") toggleMic();
    else if (channels[0] && !testing) {
      const at = loadable.findIndex((n) => n.name === mainSound.presetName.replace(/ \(edited\)$/, "")); // -1: an agent's curve, "next" starts at Flat
      loadPreset(channels[0].key, loadable[action === "next-sound" ? (at + 1) % loadable.length : (Math.max(at, 0) + loadable.length - 1) % loadable.length]);
    }
  };
  useEffect(() => {
    const stop = p.hotkeys.subscribe((action) => onHotkey.current(action));
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.hotkeys]);

  const outputRail = outputs.map((o) => ({ id: o.id, name: nameOf(o.id), fullName: fullNameOf(o.id), icon: iconOf({ name: fullNameOf(o.id), icon: o.icon }, "output"), online: deviceOnline(o, devices, headsetAway), battery: batteryOf(headsets, fullNameOf(o.id)) }));
  const micRail = mic.list.map((m) => {
    const name = mics.find((d) => d.id === m.id)?.name ?? m.name;
    return { id: m.id, name: shortName(name, mics), fullName: name, icon: iconOf({ name, icon: m.icon }, "mic"), online: deviceOnline(m, mics.filter((d) => !isCable(d)), headsetAway), battery: batteryOf(headsets, name) };
  });
  // Nowhere to move to, or not allowed to: the headset stays the one in use, and nothing is heard there.
  const outputOff = status.state !== "stopped" && isOff(outputRail, listening);
  const micOff = mic.on && isOff(micRail, micInUse);

  // Where Windows plays can change behind our back, so it is asked again every few seconds, by the pages that show it
  // and the dot in the sidebar.
  const askWindows = useCallback(async () => {
    const [now, off] = await Promise.all([p.setup.defaultOutput().catch(() => null), p.sound.disabled().catch(() => null)]);
    setDefaultId(now);
    setDisabled((old) => (off && old && JSON.stringify(old) === JSON.stringify(off) ? old : off));
  }, [p.setup, p.sound]);
  useEffect(() => {
    void askWindows();
    const poll = setInterval(() => document.hidden || void askWindows(), 3000);
    return () => clearInterval(poll);
  }, [askWindows, audioOn]);

  /** The mic of the headset this output or mic is on is muted, and the headset is on. */
  const mutedOn = (name: string | null | undefined) => !!headset?.online && !!headset.micMuted && !!headset.model && !!name?.includes(inDeviceName(headset.model));

  /** What the app knows about the sound by itself. Whether any of it is wrong is decided in findings.ts. */
  const facts: Facts = {
    devices, mics, virtual, outputs: outputs.map((o) => o.id), output: listening ?? null, status, refused: refusedOutputs, outputOff, defaultId, disabled, bypass: eqOff,
    channels: channels.map((c) => ({ key: c.key, label: c.label, deviceId: c.device.id, muted: mixer[c.key]?.muted ?? false, volume: mixer[c.key]?.volume ?? 1, pull: balancePull(channelKeys, balance, c.key) })),
    nameOf: (id) => {
      const mic = mics.find((d) => d.id === id);
      const own = channels.find((c) => c.device.id === id) ? fullNameOf(id).replace(/ \(.*\)$/, "") : null; // "EarMixer Media", not its driver
      return mic ? shortName(mic.name, mics) : own || nameOf(id);
    },
    mic: { on: mic.on, cable: !!cable, name: micName ? shortName(micName, mics) : null, off: micOff, error: mic.on ? micStatus.error : null, muted: mutedOn(micName) },
  };
  const seen = findings(facts);
  const alertText = seen.find((k) => k.alert)?.title;
  const [alertShown, setAlertShown] = useState<string>();
  useEffect(() => {
    if (!alertText) return setAlertShown(undefined);
    const show = setTimeout(() => setAlertShown(alertText), ALERT_AFTER_MS);
    return () => clearTimeout(show);
  }, [alertText]);
  const onWhy = () => {
    setCheckNow(true);
    setView("troubleshoot");
  };
  useEffect(() => void (view !== "troubleshoot" && setCheckNow(false)), [view]);

  /** Everything a check reads from Windows. What can't be read is null. */
  const askAll = async (): Promise<Omit<Asked, "level" | "voice">> => {
    const none = () => null;
    const [now, , , calls, apps, recording, unreadable] = await Promise.all([
      engine.listOutputs().catch(none),
      p.mic.listMics().then((m) => setMics(unchanged(m)), () => {}),
      askWindows(),
      p.sound.callsOutput().catch(none),
      p.apps.list().catch(none),
      p.apps.recording().catch(none),
      p.apps.unreadable().catch(none),
    ]);
    const found = now ?? devices;
    setDevices(unchanged(found));
    const looked = found.filter((d) => isVirtualDevice(d) || d.id === virtual || outputs.some((o) => o.id === d.id));
    const volumes = Object.fromEntries(await Promise.all(looked.map(async (d) => [d.id, await p.sound.volume(d.id).catch(none)] as const)));
    return { listed: !!now, calls, apps, recording, unreadable, volumes };
  };
  /** A button in Troubleshoot. It does what it says and nothing more; Windows refusing it rejects. */
  const runFix = async (fix: Fix): Promise<unknown> => {
    switch (fix.do) {
      case "open": return setView(fix.view);
      case "channel": return openChannel(fix.key);
      case "unmuteChannel": return setMixer((old) => ({ ...old, [fix.key]: { ...(old[fix.key] ?? DEFAULT_CHANNEL), muted: false } }));
      case "start": return setRunning(true);
      case "makeDefault": return p.setup.makeDefault();
      case "calls": return p.sound.callsToUs();
      case "balance": return setBalance(0);
      case "eqOn": return setBypass(false);
      case "micOn": return setMicSettings((m) => ({ ...m, on: true }));
      case "soundSettings": return p.setup.openSoundSettings();
      case "sendApp": return Promise.all(fix.pids.map((pid) => p.apps.assign(pid, null)));
      case "unmuteApp": return Promise.all(fix.pids.map((pid) => p.apps.unmute(pid)));
      case "unmuteDevice": return p.sound.setMuted(fix.id, false);
      case "raiseDevice": return p.sound.setLevel(fix.id, RAISED_TO);
      case "deviceSettings": return p.sound.openDevice(fix.id);
    }
  };

  // The quick controls, over the tray icon and on the desktop, show the same state as the pages and act through the same setters.
  const quick: QuickState = {
    output: quickRow(virtual ? outputRail : [], listening, chosenOutput, outputOff ? { state: "idle", word: "Headset off" } : status.state === "running" ? { state: "active", word: "Active" } : status.state === "reconnecting" ? { state: "fault", word: "No sound", error: status.error } : { state: "idle", word: "Stopped" }),
    mic: quickRow(cable ? micRail : [], micInUse, mic.chosen, !mic.on ? { state: "idle", word: "Off" } : micOff ? { state: "idle", word: "Headset off" } : micStatus.error ? { state: "fault", word: "Mic failed", error: micStatus.error } : micLive ? { state: "active", word: "Active" } : { state: "idle", word: "Mic starting" }),
    micOn: cable && micInUse ? mic.on : null,
  };
  const quickKey = JSON.stringify(quick);
  useEffect(() => void p.tray.setQuick(JSON.parse(quickKey)).catch(() => {}), [p.tray, quickKey]);
  const places = useRef(widget.places);
  places.current = widget.places;
  useEffect(() => void p.tray.setWidget(widget.on, places.current).catch(() => {}), [p.tray, widget.on]);
  useEffect(() => {
    const stop = p.tray.onWidgetMoved((place) => setWidget((w) => ({ ...w, places: keepPlace(w.places, place) })));
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.tray]);
  const onTray = useRef<(id: string) => void>(() => {});
  onTray.current = (id) => {
    const [kind, value] = trayPick(id);
    if (kind === "hello") {
      p.tray.setQuick(quick).catch(() => {});
      relist();
    } else if (kind === "output") setChosenOutput(value);
    else if (kind === "usemic") setMicSettings((m) => ({ ...m, chosen: value }));
    else if (kind === "mic") toggleMic();
  };
  useEffect(() => {
    const stop = p.tray.subscribe((id) => onTray.current(id));
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.tray]);

  // An agent's tools act on whatever the state is when they are called, through the same setters as the UI.
  const agentHost = useRef<AgentHost>(null!);
  agentHost.current = {
    state: () => ({
      demo: demoOn === null ? null : { channel: demoOn, sound: demoPick(demoOn)?.name ?? "" },
      running: activeId !== undefined,
      bypass,
      loud,
      saves: saved.unreadable?.copied !== false, // as loaded: dismissing the notice makes no room
      channels: channels.map((c) => ({ key: c.key, label: c.label, sampleRate: c.device.sampleRate, ...(mixer[c.key] ?? DEFAULT_CHANNEL), noiseRemoval: plannedNoiseRemoval(c.key, mixer[c.key]) })),
      output: editing ? { name: fullNameOf(editing.id), correction: editing.correction ?? null, spatial: devices.find((d) => d.id === editing.id)?.spatial ?? null, presets: editing.presets ?? {}, earTest: editing.earTest ?? null, fader: outputVolume } : null,
      device: findVirtualDevice(devices) ? { name: findVirtualDevice(devices)!.name, spatial: findVirtualDevice(devices)!.spatial ?? null } : null,
      headset:
        features && headset?.online
          ? {
              model: features.model,
              battery: headset.charging ? "charging" : headset.battery === null ? null : `${Math.round(headset.battery * 100)} %`,
              settings: Object.fromEntries(
                features.settings.flatMap((s) => {
                  const value = headsetSettings[`${features.model}:${s.key}`];
                  return value === undefined ? [] : [[s.label, s.names[value - s.min] ?? String(value)]];
                }),
              ),
            }
          : null,
      headsets: headsets.flatMap((h) => {
        const battery = batteryOf([h], h.name);
        return battery ? [{ name: h.name, status: batteryInFull(battery) }] : [];
      }),
      presets: sounds.map((n) => n.name),
      apps: [...new Set([...(openApps ?? []), ...Object.keys(appPresets)])].map((app) => ({ name: app, open: openApps?.includes(app) ?? false, channel: channels.find((c) => c.key === channelOfApp(app))?.label ?? "", ...(pastApps.includes(app) && { plays_past_earmixer: true as const }), preset: appPresets[app] ?? null })),
      comparison: comparison && { channel: comparison.channel, playing: comparison.playing ? 2 : 1, revealed: comparison.revealed },
    }),
    preset: (name, mic) => (mic ? (micPresets.find((n) => n.name === name) ?? null) : findPreset(name)),
    startComparison,
    openEarTest: () => setView("ear"),
    endComparison: (keep) => endComparison(keep === null ? null : keep === 1 ? 0 : 1),
    setDevicePreset: (key, name) => activeId && setRule(activeId, key, name),
    setAppPreset: setAppRule,
    saveCurve: (name, preset, mic, compressor) => {
      if (mic && !micPresets.some((n) => n.name === name)) star("mic", name); // the other ones are saved on no channel
      changeLibrary(mic ? "mic" : "main", (old) => [...old.filter((n) => n.name !== name), { name, preset, compressor }]);
    },
    setSound: (key, name, preset) => void loadPreset(key, { name, preset }, true, true),
    setCompressor,
    setChatNoiseRemoval: (strength) => setMixer((old) => ({ ...old, chat: withChatNoise(old.chat ?? DEFAULT_CHANNEL, strength) })),
    usePreset: (key, name) => {
      const named = key === "mic" ? [loadable[0], ...micPresets].find((n) => n.name === name) : findNamed(loadable, name);
      return named ? loadPreset(key, named) : null;
    },
    savePreset: (key, name) => {
      const { preset, compressor } = soundOf(key);
      if (!presetsOf(key).library.some((n) => n.name === name)) star(key, name);
      changeLibrary(key, (old) => [...old.filter((n) => n.name !== name), { name, preset, compressor }]);
      setSound(key, { presetName: name, preset });
    },
    // The analyser only runs while someone looks at it; a channel page keeps it on for itself.
    spectrum: async (bands, channel) => {
      engine.setAnalysing(true);
      clearTimeout(analyserOff.current);
      analyserOff.current = window.setTimeout(() => (viewRef.current !== "channel" || document.hidden) && engine.setAnalysing(false), 1500);
      return channel ? engine.channelSpectrum(channel.key, channel.afterEq, bands) : engine.spectrum(bands);
    },
    mixPeak: async () => (await agentLevels()).unlimited ?? 0,
    micPeak: agentVoice,
    searchHeadphones: async (query) => {
      const words = query.toLowerCase().split(/\s+/).filter(Boolean);
      return (await p.autoEq.index()).filter((e) => words.every((w) => e.name.toLowerCase().includes(w))).slice(0, 20).map((e) => e.name);
    },
    useCorrection: async (name) => {
      if (!editing) return null;
      if (name === null) return applyCorrection(editing.id, null), fullNameOf(editing.id);
      const entry = (await p.autoEq.index()).find((e) => e.name === name);
      if (!entry) return null;
      // The headset may be off and the speakers playing: its correction is not for them.
      const { id } = homeOf(name, fullNameOf(editing.id), outputs) ?? editing;
      if (!(await downloadCorrection(id, entry))) throw new Error("not applied: another correction was chosen for that output meanwhile, or the output was removed");
      return fullNameOf(id);
    },
    mic: async () => {
      const list = (await p.mic.listMics().catch(() => [])).filter((d) => !isCable(d));
      return { cable: !!cable, on: mic.on, running: micStatus.running, error: micStatus.error, device: list.find((d) => d.id === micInUse)?.name ?? null, devices: list.map((d) => d.name), strength, volumeDb: mic.volumeDb, pitch: mic.pitch, compressor: mic.compressor, presetName: mic.presetName, eq: mic.eq, presets: micPresets.map((n) => n.name) };
    },
    // Strength 0 is the switch off; the slider keeps its place for when it is switched on again.
    setMic: ({ strength, eq, ...change }) => {
      setMicSettings((m) => ({ ...m, ...change, ...(strength !== undefined && { denoise: strength > 0, strength: strength || m.strength }) }));
      if (eq) loadPreset("mic", { name: eq.bands.length ? "Agent" : "Flat", preset: eq }, true, eq.bands.length ? true : undefined);
    },
    micSpectrum: async (bands) => {
      p.mic.setAnalysing(true);
      clearTimeout(micAnalyserOff.current);
      micAnalyserOff.current = window.setTimeout(() => (viewRef.current !== "mic" || document.hidden) && p.mic.setAnalysing(false), 1500);
      return p.mic.spectrum(bands);
    },
  };
  useEffect(() => {
    const version = p.info.about().then((a) => a.version, () => "unknown");
    const answer = async (message: string) => {
      setAgentUsed({ at: Date.now(), client: callerOf(message, agentsHeard.current) }); // agent.rs lets only the token's holders get here
      const known = await version; // before the state is looked at, not after
      return createAgent(agentHost.current, known)(message);
    };
    const stop = p.agent.subscribe(answer);
    return () => void stop.then((unsubscribe) => unsubscribe());
  }, [p.agent, p.info]);
  useEffect(() => {
    setAgentError(undefined);
    p.agent.setEnabled(agentOn && !!agentToken, agentToken).then(setAgentUrl, (e) => (setAgentUrl(null), setAgentError(String(e))));
  }, [p.agent, agentOn, agentToken]);

  // Headsets nobody can read yet: the Devices page says what that means and offers the check.
  const unread = outputs.filter((o) => {
    const name = devices.find((d) => d.id === o.id)?.name;
    const known = [...headsets.map((h) => h.name), ...learned.map((l) => l.outputName)];
    return headset && name && ["headset", "headphones", "earbuds"].includes(iconOf({ name, icon: o.icon }, "output")) && !known.some((k) => name.includes(k)) && !checkHidden.includes(hardwareName(name));
  });
  /** The battery of the headset that plays, while it is on. */
  const battery = batteryBeside(outputRail, activeId ?? editing?.id);
  const statusHead = outputOff ? "Headset off" : status.state === "running" ? (eqOff ? "Playing, EQ off" : backOn && fullNameOf(status.output).includes(backOn) ? "Back on" : "Playing on") : status.state === "reconnecting" ? "Reconnecting" : "Playback stopped";
  const statusLine = outputOff ? nameOf(listening!) : status.state === "running" ? nameOf(status.output) : status.state === "reconnecting" ? status.error : !virtual ? "Finish setup" : outputs.length ? "Press Start in Devices" : "Pick your outputs to start";
  const micState = !mic.on ? "off" : micOff ? "headset off" : micStatus.error ? "error" : "on";
  const openChannel = (key: string) => {
    setEditingKey(key);
    setView("channel");
  };
  const toDevices = () => {
    setOpenCorrection(editing?.id);
    setView("devices");
  };
  /** The unsaved changes to the preset on the page, in the toolbar. The button pressed goes away with them, so the focus moves to "All presets". */
  const unsavedBar = (key: string) => {
    const unsaved = unsavedOf(key);
    if (!unsaved) return null;
    const { saved, count, own } = unsaved;
    const focusMenu = () => setTimeout(() => document.querySelector<HTMLElement>(".preset-trigger")?.focus({ preventScroll: true })); // far down on the Mic page
    return (
      <Unsaved
        count={count}
        own={own}
        onRevert={
          saved &&
          (() => {
            remember(key, true);
            setSound(key, saved);
            focusMenu();
          })
        }
        onSave={() => {
          if (own && saved) return saveSound(key, saved.presetName), focusMenu();
          newPreset(key); // a built-in preset or Flat can't be saved into
          setPickerOpen(key);
        }}
      />
    );
  };
  /** The presets of a channel or the mic: the bar on its page and, as `strip`, the button in the Mixer. */
  const presetPicker = (channel: { key: string; label: string }, strip = false) => {
    const { key } = channel;
    const sound = soundOf(key);
    const { shipped, builtin, library } = presetsOf(key);
    const unsaved = [...draftsOf(key), ...(isUnsaved(sound) ? [sound] : [])].map((s) => ({ ...s, name: baseName(s.presetName) }));
    // Copies something still plays or loads are left alone.
    const inUse = key === "mic" ? [mic.presetName] : [...Object.values(mixer).map((c) => c.presetName), ...outputs.concat(removed).flatMap((o) => Object.values(o.presets ?? {})), ...Object.values(appPresets)];
    const oldCopies = library.filter((n) => isOldCopy(n.name) && !inUse.some((name) => baseName(name) === n.name));
    return (
      <PresetPicker
        channelKey={key}
        label={channel.label}
        strip={strip}
        favourites={favourites[key]}
        onFavourite={(name, on) => star(key, name, on)}
        shown={(name) => shownIn(key, name)}
        open={pickerOpen === key}
        onOpen={(open) => (setPickerOpen(open ? key : null), setNaming(null))}
        naming={naming}
        onNaming={setNaming}
        builtin={[{ ...loadable[0], about: "no change" }, ...builtin]}
        onRestore={builtin.length < shipped.length ? () => restoreBuiltins(key) : null}
        library={library}
        unsaved={unsaved.map((s) => s.name)}
        loose={unsaved.filter((s) => s.name !== "Flat" && !findIn(key)(s.name))}
        oldCopies={oldCopies.length}
        onTidy={() => {
          const starsBack = unstar(key, oldCopies.map((n) => n.name));
          changeLibrary(key, (now) => now.filter((n) => !oldCopies.includes(n)));
          setLost({ text: `Removed ${oldCopies.length} old ${oldCopies.length === 1 ? "copy" : "copies"}.`, restore: () => (starsBack(), changeLibrary(key, (now) => [...now, ...oldCopies])) });
        }}
        current={sound.presetName}
        sound={sound.preset}
        onLoad={(named) => loadPreset(key, named)}
        onImport={async (name, text) => {
          const { preset, skipped } = await engine.parsePreset(text);
          const { shipped, library } = fresh.current.presetsOf(key);
          const named = { name: freeName(library, name, shipped), preset: key === "mic" ? { ...preset, preampDb: 0 } : preset };
          fresh.current.loadPreset(key, named, true);
          star(key, named.name);
          changeLibrary(key, (old) => [...old, named]); // a file someone went to get is theirs to keep
          const noPreamp = preset.preampDb !== named.preset.preampDb && `The preamp of ${preset.preampDb} dB was left out: Mic volume sets the mic's level.`;
          return [skippedText(named.name, skipped), noPreamp].filter(Boolean).join(" ") || null;
        }}
        onSave={() => saveSound(key, baseName(sound.presetName))}
        onNew={() => newPreset(key)}
        onDuplicate={(named) => duplicatePreset(key, named)}
        onRename={(from, to) => renamePreset(key, from, to)}
        onDelete={(name) => deletePreset(key, name)}
        lost={lost}
        onLost={(back) => {
          if (back) lost?.restore();
          setLost(null);
        }}
        channel={
          key === "mic"
            ? undefined
            : {
                onDevices: toDevices,
                device: activeId ? { name: nameOf(activeId), rule: outputs.find((o) => o.id === activeId)?.presets?.[key] ?? null } : null,
                onRule: (name) => activeId && setRule(activeId, key, name),
                apps: {
                  open: openApps && openApps.filter((app) => channelOfApp(app) === key),
                  rules: Object.entries(appPresets).filter(([app]) => channelOfApp(app) === key),
                },
                onAppRule: setAppRule,
                onCompare: (a, b) => startComparison(key, a, b),
              }
        }
      />
    );
  };

  const navButton = (to: View, label: React.ReactNode, extra?: { current?: boolean; detail?: string; /** An amber dot, and what it is about. */ alert?: string; color?: string; icon?: keyof typeof NAV_ICONS; onClick?(): void }) => (
    <button
      key={typeof label === "string" ? label : to}
      className="nav"
      aria-current={(extra?.current ?? view === to) ? "page" : undefined}
      onClick={extra?.onClick ?? (() => setView(to))}
    >
      {extra?.icon && (
        <svg className="nav-icon" viewBox="0 0 16 16" aria-hidden="true">
          <path d={NAV_ICONS[extra.icon]} />
        </svg>
      )}
      {extra?.color && <i className="swatch" style={{ background: extra.color }} aria-hidden="true" />}
      <span className="nav-label">{label}</span>
      {extra?.detail && <small>{extra.detail}</small>}
      {extra?.alert && <i className="status-dot is-update" role="img" aria-label={extra.alert} title={extra.alert} />}
    </button>
  );

  return (
    <div className="window">
      <aside className="sidebar">
        <h1 className="brand" data-tauri-drag-region>
          <img src={appIcon} alt="" data-tauri-drag-region />
          <span data-tauri-drag-region>
            EarMixer
            {import.meta.env.DEV && <small>dev</small>}
          </span>
        </h1>
        <nav className="nav-primary" aria-label="Pages">
          {navButton("mixer", "Mixer", { icon: "mixer" })}
          {channels.map((c) =>
            navButton("channel", c.label, {
              current: view === "channel" && c === editingChannel,
              detail: mixer[c.key]?.muted ? "Muted" : eqOff ? "EQ off" : shownIn(c.key, (mixer[c.key] ?? DEFAULT_CHANNEL).presetName).replace(/ \(edited\)$/, "*"),
              color: channelColor(c.key),
              onClick: () => openChannel(c.key),
            }),
          )}
          {navButton("mic", "Mic", { detail: !cable ? undefined : micState !== "on" ? micState : micStatus.running ? shortName(micName ?? "on", mics) : "starting", color: channelColor("mic") })}
          <span className="nav-rule" aria-hidden="true" />
          {navButton("devices", "Devices", { icon: "devices", current: view === "devices" || view === "ear" || (view === "check" && checking?.from === "devices") })}
          {navButton("plugins", "Plugins", { icon: "plugins", current: view === "plugins" || (view === "check" && checking?.from === "plugins") })}
        </nav>
        <nav className="nav-secondary" aria-label="App">
          {navButton("troubleshoot", "Troubleshoot", { icon: "troubleshoot", alert: alertShown, onClick: () => (setCheckNow(false), setView("troubleshoot")) })}
          {navButton("settings", "Settings", { icon: "settings", alert: newVersion ? `EarMixer ${newVersion} is out` : undefined, current: view === "settings" || UNDER_SETTINGS.has(view) })}
        </nav>
        {/* A click on an icon pins that device, as "Play here", "Use this" and the tray do; with one there is no order to overrule. */}
        <StatusBlock
          title={outputOff ? fullNameOf(listening!) : status.state === "running" ? fullNameOf(status.output) : statusLine}
          onOpen={() => setView(virtual ? "devices" : "setup")}
          devices={virtual ? outputRail : null}
          active={listening}
          activeWord="Playing"
          live={status.state === "running" && !outputOff}
          what="Outputs"
          onPick={(id) => outputs.length > 1 && setChosenOutput(id)}
        >
          <span className="cap">
            <span className={`status-dot is-${outputOff ? "stopped" : status.state === "running" && eqOff ? "bypassed" : status.state}`} />
            {statusHead}
            {status.state === "running" && battery && <BatteryChip battery={battery.battery} device={battery.device.name} />}
          </span>
          <b className={status.state === "running" || outputOff ? "status-device" : undefined}>{statusLine}</b>
        </StatusBlock>
        {/* The voice has a state of its own: it goes out whether or not anything is playing. */}
        {mic.on && cable && (
          <StatusBlock
            className={micStatus.error && !micOff ? "status-alert" : undefined}
            title={micOff ? `${micName} is switched off` : micStatus.error ?? `Going out as EarMixer Mic: ${micName}`}
            onOpen={() => setView("mic")}
            devices={micRail}
            active={micInUse}
            activeWord="In use"
            live={micLive && !micStatus.error && !micOff}
            what="Microphones"
            onPick={(id) => mic.list.length > 1 && setMicSettings((m) => ({ ...m, chosen: id }))}
          >
            <span className="cap">
              <span className={`status-dot is-${micOff ? "stopped" : micLive && !micStatus.error ? "running" : "reconnecting"}`} />
              {micOff ? "Headset off" : micStatus.error ? "Mic failed" : micLive ? "Mic live" : "Mic starting"}
            </span>
            {micStatus.error && !micOff ? <small>{micStatus.error}</small> : <b className="status-device">{shortName(micName ?? "", mics)}</b>}
          </StatusBlock>
        )}
      </aside>

      <main className="main">
        <header className="toolbar" data-tauri-drag-region>
          <h2 className="toolbar-title" data-tauri-drag-region>
            {view === "channel" && editingChannel ? (
              <>
                <i className="swatch" style={{ background: channelColor(editingChannel.key) }} aria-hidden="true" />
                {editingChannel.label}
              </>
            ) : view === "check" && checking ? (
              `Check ${checking.name}`
            ) : view === "mic" ? (
              <>
                <i className="swatch" style={{ background: channelColor("mic") }} aria-hidden="true" />
                Mic
              </>
            ) : view === "plugins" ? (
              <PluginsTitle />
            ) : (
              TITLES[view]
            )}
          </h2>
          {/* Nothing here during a blind test: a preset, bypass or level change would spoil it. */}
          {view === "channel" && editingChannel && !comparison && (
            <>
              {undoRedo(editingChannel.key)}
              {unsavedBar(editingChannel.key)}
              <label className="toolbar-switch toolbar-eq" title="Every channel: the EQ and the headphone correction">
                <span>
                  EQ<span className="toolbar-scope">, all channels</span>
                </span>
                <input type="checkbox" role="switch" className="switch" aria-label="EQ, all channels" checked={!bypass} onChange={(e) => setBypass(!e.target.checked)} />
              </label>
            </>
          )}
          {view === "mic" && cable && undoRedo("mic")}
          {view === "mic" && cable && unsavedBar("mic")}
          {view === "mic" && cable && (
            <label className="toolbar-switch">
              <span className={`cap${micState === "on" && micStatus.running ? " is-live" : ""}`}>
                {micState === "on" && micStatus.running && <i className="swatch" style={{ background: channelColor("mic") }} aria-hidden="true" />}
                {micState === "on" && micStatus.running ? "Live in EarMixer Mic" : micState === "headset off" ? "Headset off" : micState === "error" ? "Mic failed" : micState === "on" ? "Starting" : "Mic off"}
              </span>
              <input type="checkbox" role="switch" className="switch" aria-label="Mic on" checked={mic.on} disabled={!micInUse} onChange={(e) => setMicSettings((m) => ({ ...m, on: e.target.checked }))} />
            </label>
          )}
          <div className="window-controls">
            <button onClick={p.win.minimize} aria-label="Minimize">
              <svg viewBox="0 0 10 10"><path d="M1 5h8" /></svg>
            </button>
            <button onClick={p.win.toggleMaximize} aria-label="Maximize">
              <svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7" /></svg>
            </button>
            <button className="is-close" onClick={p.win.close} aria-label="Close to tray" title="Close to tray. Audio keeps running.">
              <svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7m0-7l-7 7" /></svg>
            </button>
          </div>
        </header>

        {unreadable && (
          <p className="notice" role="status">
            {unreadable.copied
              ? "Your saved settings couldn't be read, so EarMixer started with new ones. A copy of the old ones is kept."
              : "Your saved settings couldn't be read, and there was no room to keep a copy. They are left as they are, so changes you make now won't be saved."}
            <button className="link" onClick={() => navigator.clipboard.writeText(settings.text(unreadable)).then(() => setOldCopied("Copied"), () => setOldCopied("Couldn't copy"))}>
              {oldCopied ?? "Copy the old settings"}
            </button>
            <button className="link" onClick={() => setUnreadable(null)}>
              Dismiss
            </button>
          </p>
        )}

        {view === "channel" &&
          (editing && editingChannel && comparison?.channel === editingChannel.key && matchDb ? (
            <BlindTest
              names={[shownIn(editingChannel.key, comparison.presets[0].name), shownIn(editingChannel.key, comparison.presets[1].name)]}
              matchDb={matchDb}
              playing={comparison.playing}
              revealed={comparison.revealed}
              playingAudio={audioOn}
              silent={outputSilent ? "Output" : gainOf(editingChannel.key) === 0 ? editingChannel.label : null}
              onUnmute={outputSilent ? unmuteOutput : sound.muted ? () => setMixer({ ...mixer, [editingChannel.key]: { ...sound, muted: false } }) : undefined}
              accent={channelColor(editingChannel.key)}
              onPlay={(playing) => setComparison({ ...comparison, playing })}
              onReveal={() => setComparison({ ...comparison, revealed: true })}
              onEnd={(keep) => {
                endComparison(keep);
                setTimeout(() => document.querySelector<HTMLElement>(".preset-trigger")?.focus()); // the button pressed is gone
              }}
            />
          ) : editing && editingChannel ? (
            <Equalizer
              preset={sound.preset}
              correction={editing.correction?.preset}
              bypass={bypass}
              accent={channelColor(editingChannel.key)}
              morphKey={`${editingChannel.key}|${sound.presetName.replace(/ \(edited\)$/, "")}`}
              onPreset={applyPreset}
              muted={unmuteOutput ? { label: "Output", unmute: unmuteOutput } : sound.muted ? { label: editingChannel.label, unmute: () => setMixer({ ...mixer, [editingChannel.key]: { ...sound, muted: false } }) } : undefined}
              spectrum={spectrum}
              source={editingChannel.label}
              graph={graph}
              onGraph={setGraph}
              onAnalysing={setAnalysing}
              onBrowsePresets={() => setPickerOpen(editingChannel.key)}
              presets={presetPicker(editingChannel)}
              loud={loud}
              onLoud={() => chooseLoud(true)}
              onEqOn={() => setBypass(false)}
              compressor={{
                settings: sound.compressor ?? DEFAULT_COMPRESSOR,
                playing: activeId !== undefined,
                reduction: () => engine.channelReduction(editingChannel.key),
                onChange: (compressor) => setCompressor(editingChannel.key, compressor),
              }}
              demo={demoOf(editingChannel.key)}
              mix={{ channel: editingChannel.key, playing: activeId !== undefined, levels: pageLevels, settings: mixSettings }}
              noiseRemoval={
                editingChannel.key === "chat"
                  ? { ...chatNoise(sound), at48k: editingChannel.device.sampleRate === 48000, onChange: ({ on, strength }) => setMixer({ ...mixer, chat: { ...sound, denoise: on, noiseRemoval: strength } }) }
                  : undefined
              }
            />
          ) : (
            <div className="page">
              {editingChannel && presetPicker(editingChannel)}
              <p className="hint">Add the headphones or speakers you listen on, then come back to tune them.</p>
              <div className="actions">
                <button className="button button-primary" onClick={() => setView("devices")}>
                  Open Devices
                </button>
              </div>
            </div>
          ))}
        {view === "mixer" && (
          <Mixer
            apps={p.apps}
            levels={pageLevels}
            output={editing && { name: nameOf(activeId ?? editing.id), fullName: fullNameOf(activeId ?? editing.id), correction: editing.correction ?? null, playing: activeId !== undefined, off: outputOff }}
            battery={battery}
            micMuted={!!editing && mutedOn(fullNameOf(activeId ?? editing.id))}
            channels={channels.map((c) => ({ key: c.key, label: c.label, deviceId: c.device.id, device: c.device.name.replace(/ \(.*\)$/, ""), ...(mixer[c.key] ?? DEFAULT_CHANNEL) }))} // the name to look for in an app's device list
            balance={balance}
            outputVolume={outputVolume}
            onOutputVolume={changeOutput}
            bypass={bypass}
            onEqOn={() => setBypass(false)}
            setup={p.setup}
            onBalance={setBalance}
            onChannel={(key, next) => setMixer({ ...mixer, [key]: next })}
            onAssign={(name, key) => setAssignments(({ [name]: _, ...rest }) => (key === "main" ? rest : { ...rest, [name]: key }))}
            onEdit={openChannel}
            presetPicker={(channel) => presetPicker(channel, true)}
            appPresets={appPresets}
            shownIn={shownIn}
            onOutput={toDevices}
            onDevices={() => setView("devices")}
            devices={devices}
            onWhy={onWhy}
            onRefresh={() => engine.listOutputs().then(setDevices)}
          />
        )}
        {view === "plugins" && (
          <Plugins
            headset={features}
            state={headset}
            channels={channels}
            hasChat={hasBalance}
            dial={dialOn}
            onDial={setDialOn}
            display={displayOn}
            onDisplay={setDisplayOn}
            screen={screen}
            onScreen={setScreen}
            learned={heard.map((h) => {
              const rule = learned.find((l) => l.outputName === h.name);
              return { ...h, tellsBattery: !!rule?.battery, tells: [rule?.power && "off and on", rule?.charging && "charging", rule?.battery && "battery level"].filter(Boolean).join(", ") };
            })}
            onForget={(name) => setLearned(learned.filter((l) => l.outputName !== name))}
            detectable={devices
              .filter((d) => d.id !== virtual && !isVirtualDevice(d) && !isCable(d))
              .map((d) => ({
                id: d.id,
                name: nameOf(d.id),
                hardware: hardwareName(d.name),
                icon: iconOf({ name: d.name, icon: outputs.find((o) => o.id === d.id)?.icon }, "output"),
                state: hasPlugin(d.name) ? "Has a plugin" : learned.some((l) => d.name.includes(l.outputName)) ? "Learned" : "",
              }))}
            onDetect={(device) => {
              setChecking({ ...device, from: "plugins" });
              setView("check");
            }}
            batteryAlerts={batteryAlerts}
            onBatteryAlerts={setBatteryAlerts}
            headsetSettings={headsetSettings}
            onHeadsetSetting={(key, value) => {
              if (!features) return;
              setHeadsetSettings({ ...headsetSettings, [`${features.model}:${key}`]: value });
              p.headset.set(key, value).catch(() => {});
            }}
          />
        )}
        {view === "settings" && (
          <Settings
            startup={p.startup}
            about={about}
            updates={{ auto: updates.auto, check: updateCheck, newVersion, upToDate: !newVersion && checkedToday(updates.checked, Date.now()) }}
            onAutoUpdates={(auto) => setUpdates({ ...updates, auto })}
            onCheckForUpdate={checkForUpdate}
            onOpenRelease={() => void p.info.openRelease().catch(() => {})}
            problems={entries.filter((e) => e.level !== "info").length}
            loud={loud}
            onLoud={chooseLoud}
            hotkeysOn={hotkeysOn}
            hotkeys={hotkeys}
            refusedHotkeys={refused}
            onHotkeys={setHotkeysOn}
            onRecording={setRecording}
            onHotkey={(action, keys) => setHotkeyKeys(pickKeys(hotkeyKeys, action, keys))}
            widget={widget.on}
            onWidget={(on) => setWidget({ ...widget, on })}
            agent={{ on: agentOn, url: agentUrl, token: agentToken, chosen: agentChosen, error: agentError, used: agentUsed }}
            onChooseAgent={setAgentChosen}
            onAgent={(on) => {
              if (on && !agentToken) setAgentToken(crypto.randomUUID().replace(/-/g, ""));
              setAgentOn(on);
            }}
            settings={now}
            imported={imported}
            onImport={async (next, file) => {
              // An app the file puts on no channel is let go first: a pin still there would be taken over as if the user had made it.
              const open = await p.apps.list().catch(() => []);
              await Promise.allSettled(open.filter((a) => assignments[a.name] && !next.assignments[a.name]).map((a) => p.apps.assign(a.pid, null)));
              if (!settings.save(onThisPc(next, fresh.current.now))) throw new Error("the old ones can't be read, and there is no room to keep a copy of them");
              p.onImported(file);
            }}
            onExport={p.info.saveExport}
            onOpenDownloads={() => void p.info.openDownloads().catch(() => {})}
            onQuit={() => (flush(), p.win.quit())}
            onSetup={() => setView("setup")}
            onLog={() => setView("log")}
            onOpenLogFolder={p.log.openFolder}
          />
        )}
        {view === "troubleshoot" && (
          <Troubleshoot
            key={String(checkNow)}
            now={checkNow}
            facts={facts}
            deleted={deleted}
            onAsk={askAll}
            levels={pageLevels}
            inputLevel={p.mic.inputLevel}
            onFix={runFix}
            onAdvice={(source) => void p.sound.openAdvice(source).catch(() => {})}
          />
        )}
        {view === "setup" && (
          <Setup
            setup={p.setup}
            detected={findVirtualDevice(devices)}
            hasCable={!!cable}
            cableWaits={cableWaits}
            onCableInstalled={() => setCableWaits(true)}
            onCableSite={p.mic.openCableSite}
            hasOutputs={outputs.length > 0}
            onRefresh={() => engine.listOutputs().then(setDevices)}
            onDone={() => setView("devices")}
          />
        )}
        {view === "log" && <Log entries={entries} onOpenFolder={p.log.openFolder} onBack={() => setView("settings")} />}
        {view === "mic" && (
          <Mic
            mics={mics}
            cable={cable}
            mic={mic}
            inUse={micInUse}
            autoSwitch={autoSwitch}
            onAutoSwitch={setAutoSwitch}
            headsets={headsets}
            headsetAway={headsetAway}
            onWhy={onWhy}
            status={micStatus}
            level={pageVoice}
            inputLevel={p.mic.inputLevel}
            reduction={() => p.mic.reduction(micDemo)}
            demo={demoOf("mic")}
            onMic={(next) => {
              if (next.eq === mic.eq) return setMicSettings(next);
              remember("mic");
              setMicSettings(withMicSound(next, settled(micSound({ ...next, presetName: editedName(mic.presetName, next.eq) }), [loadable[0], ...micPresets])));
            }}
            onBrowsePresets={() => setPickerOpen("mic")}
            presets={cable && presetPicker({ key: "mic", label: "Mic" })}
            listenOn={listening ? nameOf(listening) : null}
            testing={micTesting}
            onTesting={(on) => (setDemoOn(null), setMicTesting(on))}
            onRefresh={() => {
              engine.listOutputs().then(setDevices);
              p.mic.listMics().then(setMics, () => {});
            }}
            onCableSite={p.mic.openCableSite}
            cableWaits={cableWaits}
            onRestart={p.setup.restartWindows}
            onSetup={() => setView("setup")}
            spectrum={micSpectrum}
            graph={graph}
            onGraph={setGraph}
            onAnalysing={setMicAnalysing}
          />
        )}
        {view === "devices" && (
          <Devices
            devices={devices}
            detected={findVirtualDevice(devices)}
            source={source}
            outputs={outputs}
            activeId={activeId}
            running={running}
            autoSwitch={autoSwitch}
            onAutoSwitch={setAutoSwitch}
            chosen={chosenOutput}
            onChoose={setChosenOutput}
            headsets={headsets}
            headsetAway={headsetAway}
            status={status}
            seen={seen}
            defaultId={defaultId}
            onWhy={onWhy}
            refused={refusedOutputs}
            onSource={setSource}
            onOutputs={(next) => {
              const change = changeOutputs(outputs, next, removed, devices.map((d) => d.id));
              setOutputs(change.outputs);
              setRemoved(change.removed);
              setCheckHidden(checkHidden.filter((name) => next.some((o) => hardwareName(o.name) === name)));
              if (next.length === 0) setRunning(false); // nothing left to play on
            }}
            onRunning={(next) => {
              setRunning(next);
              if (next) setView("mixer"); // just started: see it play
            }}
            onSetup={() => setView("setup")}
            setup={p.setup}
            autoEq={p.autoEq}
            onCorrection={applyCorrection}
            onLoadAutoEq={async (id, entry) => void (await downloadCorrection(id, entry))}
            openCorrection={openCorrection}
            onRule={(id, key) => setRule(id, key, null)}
            onEarTest={() => setView("ear")}
            unread={unread.map((o) => ({ id: o.id, name: nameOf(o.id), hardware: hardwareName(fullNameOf(o.id)) }))}
            onCheck={(headset) => {
              setChecking({ ...headset, from: "devices" });
              setView("check");
            }}
            onHideCheck={(headset) => setCheckHidden([...checkHidden, headset.hardware])}
          />
        )}
        {view === "check" && checking && (
          <HeadsetCheck
            check={p.check}
            name={checking.name}
            hardware={checking.hardware}
            output={checking.id}
            mic={() => p.mic.listMics().then((found) => found.find((d) => d.name.includes(checking.hardware))?.id ?? null, () => null)}
            version={() => p.info.about().then((a) => `${a.version} (${a.commit})`)}
            hasPlugin={hasPlugin(checking.hardware)}
            used={learned.find((l) => l.outputName === checking.hardware)}
            onUse={(rule) => setLearned([...learned.filter((l) => l.outputName !== rule.outputName), rule])}
            onClose={() => setView(checking.from)}
          />
        )}
        {view === "ear" && editing && (
          <EarTest
            key={editing.id} // another output took over: its test starts from scratch
            device={nameOf(editing.id)}
            playing={activeId === editing.id}
            silent={outputSilent}
            correction={bypass ? null : (editing.correction?.name ?? null)}
            last={editing.earTest ?? null}
            onTone={(tone) => void engine.setProbe(tone).catch(() => {})}
            onDone={(points) => {
              const date = new Date().toISOString().slice(0, 10);
              const correction = bypass ? null : (editing.correction?.name ?? null);
              setOutputs((old) => old.map((o) => (o.id === editing.id ? { ...o, earTest: { date, correction, points } } : o)));
            }}
            onSave={(name, preset) => {
              if (editingChannel && !library.some((n) => n.name === name)) star(editingChannel.key, name); // the channel it offers to open next
              setLibrary((old) => [...old.filter((n) => n.name !== name), { name, preset }]);
            }}
            onBack={() => setView("devices")}
            channel={editingChannel ? { label: editingChannel.label, preset: shownIn(editingChannel.key, sound.presetName) } : null}
            onPresets={() => {
              setView("channel");
              setPickerOpen(editingChannel?.key ?? null);
            }}
          />
        )}
      </main>
    </div>
  );
}
