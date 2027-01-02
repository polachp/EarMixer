// Runnable check that the drawn curve matches the engine's filters: `npm run check`.
import { eqIsWhy, holdLevels, shareLevels } from "./headroom.ts";
import { bandGainDb, combine, formatPreset, followLevels, levelMatch, loudnessDb, peakDb, skippedText, totalGainDb, parseValue } from "./eqmath.ts";
import { FLAT, channelSound, countChanges, savedSound, settled, withCompressor, withSound, changeOutputs, dropRules, editedName, followApps, followOutput, openNow, pushUndo, relabel, freeName, isOldCopy, isUnsaved, keepPlace, loadOver, migrate, nameCustomFlat, ownNames, reservedName } from "./store.ts";
import { quickRow, trayPick } from "./tray.ts";
import { hotkeysWith, pickKeys, shortcutOf } from "./hotkeys.ts";
import { METER_FLOOR_DB, VOLUME_STEP_DB, adoptRenamed, balanceLeft, balancePull, balanceWords, hasBalance, pickMic, pullDb, pullWords, playsPast, sameDevice, seemsPast, shortName, sliderDb, sliderVolume, straysInto, virtualChannels } from "./devices.ts";
import { MIC_BUILTIN } from "./builtin.ts";
import { findings, hasVoice, levelOf, restOf } from "./findings.ts";
import type { Asked, Facts } from "./findings.ts";
import type { AudioApp } from "./api.ts";
import { GAMES, adviceFor, openGame } from "./gameadvice.ts";
import type { SavedMic } from "./store.ts";
import { DEMOS } from "./demos.ts";
import { DEFAULT_COMPRESSOR, DEFAULT_PITCH, micSound, withMicSound, migrateMic, plannedNoiseRemoval, chatNoise, withChatNoise } from "./store.ts";

const { existsSync, readFileSync } = await import("node:fs" as string); // no Node types in this project

const near = (actual: number, expected: number, what: string) => {
  if (Math.abs(actual - expected) >= 0.1) throw new Error(`${what}: got ${actual.toFixed(2)}, expected ${expected}`);
};

near(bandGainDb({ kind: "peak", fc: 1000, gainDb: 6, q: 1 }, 1000), 6, "peak at its centre");
near(bandGainDb({ kind: "peak", fc: 1000, gainDb: 6, q: 1 }, 60), 0, "peak far below its centre");
near(bandGainDb({ kind: "lowShelf", fc: 200, gainDb: -4, q: 1 }, 20), -4, "low shelf plateau");
near(bandGainDb({ kind: "highShelf", fc: 4000, gainDb: 5, q: 1 }, 18000), 5, "high shelf plateau");
// Same band the engine measured on hardware: +6 dB peak at 1 kHz, Q 1.41 read +1.1 dB at 500 Hz.
near(bandGainDb({ kind: "peak", fc: 1000, gainDb: 6, q: 1.41 }, 500), 1.1, "skirt matches the hardware measurement");
near(totalGainDb({ preampDb: -3, bands: [{ kind: "peak", fc: 1000, gainDb: 6, q: 1 }] }, 1000), 3, "preamp adds in");
// Issue #90: a narrow band between two of the 120 frequencies still counts in full, and a centre nobody hears doesn't.
for (const fc of [103, 3050, 9700, 17900]) near(peakDb({ preampDb: -1, bands: [{ kind: "peak", fc, gainDb: 6, q: 10 }] }), 5, `narrow band at ${fc} Hz`);
near(peakDb({ preampDb: 0, bands: [] }), 0, "flat peaks at 0");
if (!Number.isFinite(peakDb({ preampDb: 0, bands: [{ kind: "peak", fc: 24000, gainDb: 6, q: 1 }] }))) throw new Error("an imported band above the range doesn't break the search");
// The graph's Live mode (issue #143).
{
  let live = followLevels(null, [-20, -120], 0.1, 3)!;
  for (let i = 0; i < 30; i++) live = followLevels(live, [-60, -120], 0.1, 3)!;
  near(live.average[0], -20 - 4.34, "after its 3 seconds a sound is down to 1/e in power");
  near(live.max[0], -21.5, "the maximum falls half a dB a second");
  if (followLevels(live, [-120, -95], 0.1, 3) !== live) throw new Error("silence leaves the live levels as they were");
  if (followLevels(null, [-120, -120], 0.1, 3) !== null) throw new Error("silence is not a first reading");
  for (let i = 0; i < 3000; i++) live = followLevels(live, [-60, -80], 0.1, 10)!;
  if (live.max.some((db, i) => db < live.average[i])) throw new Error("the maximum is never under the average");
}
// Why the mix is over full scale: this channel's EQ, or something "Lower preamp" can't help with.
const mixOf = (main: number, before: number, others = 0, correctionGain = 1) => ({ main, "main:before-eq": before, mixed: main + others, unlimited: (main + others) * correctionGain });
if (!eqIsWhy(mixOf(1.8, 1), "main")) throw new Error("a bass boost without a preamp is the EQ");
if (!eqIsWhy(mixOf(2.2, 1.1), "main")) throw new Error("content that is a little hot by itself doesn't hide the EQ");
if (!eqIsWhy(mixOf(1, 1, 0, 1.5), "main")) throw new Error("the correction counts with the EQ");
if (eqIsWhy(mixOf(1.8, 1.8), "main")) throw new Error("Flat with a Boost is not the EQ");
if (eqIsWhy(mixOf(1.1, 2, 0.9), "main")) throw new Error("an EQ that turns down is not why");
if (eqIsWhy(mixOf(1, 1, 1), "main")) throw new Error("two loud channels are not the EQ");
if (eqIsWhy(mixOf(0, 0, 1.8), "main")) throw new Error("a silent channel is not why, whatever its curve");
if (holdLevels({ a: 1 }, { a: 0.2 }).a !== 0.98 || holdLevels({ a: 0.5 }, { a: 0.9 }).a !== 0.9 || holdLevels({}, { a: 0.3 }).a !== 0.3) throw new Error("levels rise at once and fall slowly");
// Two readers of one meter: neither takes a peak from the other.
const readings = [{ a: 0.9 }, { a: 0.2 }, { a: 0.1 }];
const [page, listener] = shareLevels(async () => readings.shift()!, 2);
if ((await page()).a !== 0.9 || (await listener()).a !== 0.9 || (await page()).a !== 0.2) throw new Error("shareLevels gives every reader every peak");
const correction = { preampDb: -5.8, bands: [{ kind: "peak" as const, fc: 4875, gainDb: 6.6, q: 1.76 }] };
const sound = { preampDb: -4.7, bands: [{ kind: "lowShelf" as const, fc: 110, gainDb: -4, q: 0.71 }] };
const both = combine(correction, sound);
if (both.preampDb !== -10.5 || both.bands.length !== 2) throw new Error(`layers should add up, got ${JSON.stringify(both)}`);
if (combine(undefined, sound) !== sound) throw new Error("no correction means the sound preset as it is");
const text = formatPreset(both);
if (text !== "Preamp: -10.5 dB\nFilter 1: ON PK Fc 4875 Hz Gain 6.6 dB Q 1.76\nFilter 2: ON LSC Fc 110 Hz Gain -4.0 dB Q 0.71\n") throw new Error(`unexpected export:\n${text}`);

// Issue #52: an import says how many filters it left out, and of which type.
if (skippedText("Mine", []) !== null) throw new Error("nothing skipped, nothing to say");
const skipped = skippedText("Mine", ["HP", "NO", "HPQ", "XY"]);
if (skipped !== "Imported “Mine” without 4 filters EarMixer can't use: 2 high-pass, 1 notch, 1 XY. It will sound different from the file.") throw new Error(`skipped filters: ${skipped}`);
// Loudness for a blind A/B: pink noise through the curve, K-weighted. A preamp moves it one for one,
// a boost where the ear is sensitive counts more than the same boost in the sub-bass, and Loud drops a negative preamp.
near(loudnessDb({ preampDb: 0, bands: [] }), 0, "flat is 0");
near(loudnessDb({ preampDb: -6, bands: [] }), -6, "a preamp is a level change");
const presence = loudnessDb({ preampDb: 0, bands: [{ kind: "peak", fc: 3000, gainDb: 6, q: 1 }] });
const subBass = loudnessDb({ preampDb: 0, bands: [{ kind: "peak", fc: 30, gainDb: 6, q: 1 }] });
if (!(presence > subBass && subBass > 0 && presence < 6)) throw new Error(`a presence boost is louder than a sub-bass one: ${presence} vs ${subBass}`);
near(loudnessDb({ preampDb: -6, bands: [] }, true), 0, "Loud skips a negative preamp");
// The louder one comes down to the quieter one, never the other way: nothing gets louder than it was.
const match = levelMatch({ preampDb: -6, bands: [] }, { preampDb: -2, bands: [] }, false);
near(match[0], 0, "the quieter one stays");
near(match[1], -4, "the louder one comes down");
console.log("eqmath ok");

// Settings from before the sound moved onto the channels: a channel that named a preset keeps it,
// the main channel otherwise inherits what the output played, and outputs keep only their correction.
const curve = { preampDb: -2, bands: [] };
const stacked = migrate({ outputs: [{ id: "a", name: "A", presetName: "Mine (edited)", preset: curve, correction: null }], channels: { main: { volume: 0.5, muted: false, presetName: "Bass boost" }, chat: { volume: 1, muted: true, presetName: null } } });
if (stacked.channels!.main.presetName !== "Media Bass boost" || stacked.channels!.main.preset.preampDb !== -6 || stacked.channels!.main.volume !== 0.5) throw new Error(`a channel's own pick wins: ${JSON.stringify(stacked.channels!.main)}`);
if (stacked.channels!.chat.presetName !== "Flat" || !stacked.channels!.chat.muted) throw new Error(`chat starts flat: ${JSON.stringify(stacked.channels!.chat)}`);
if ("preset" in stacked.outputs![0]) throw new Error("outputs keep no sound");
const single = migrate({ outputs: [{ id: "a", name: "A", presetName: "Mine (edited)", preset: curve }] });
if (single.channels!.main.presetName !== "Mine (edited)" || single.channels!.main.preset !== curve) throw new Error(`main inherits the output's sound: ${JSON.stringify(single.channels)}`);
const old = migrate({ route: { to: "a" }, presetName: "Bass boost", preset: curve });
if (old.channels!.main.preset !== curve || old.outputs![0].id !== "a") throw new Error(`0.1.x settings come through: ${JSON.stringify(old)}`);
const current = { outputs: [{ id: "a", name: "A" }], channels: { main: { volume: 1, muted: false, presetName: "Flat", preset: curve } } };
if (migrate(current) !== current) throw new Error("current settings are left alone");

// A curve drawn by hand says so, from Flat too, and it stays with its preset (issue #146, below).
const band = { preampDb: 0, bands: [{ kind: "peak" as const, fc: 1000, gainDb: 3, q: 1 }] };
if (editedName("Flat", band) !== "Flat (edited)" || editedName("Footsteps (edited)", band) !== "Footsteps (edited)" || editedName("Footsteps", FLAT) !== "Flat") throw new Error("editedName");
const tuned = { volume: 1, muted: false, presetName: "Flat (edited)", preset: band };
const other = { ...band, preampDb: -1 };
const renamed = nameCustomFlat({ main: { ...tuned, presetName: "Flat" }, chat: { ...tuned, presetName: "Flat", preset: FLAT } });
if (renamed.main.presetName !== "Flat (edited)" || renamed.chat.presetName !== "Flat") throw new Error("a curve stored as Flat by older versions is marked");

// Issue #146: unsaved changes wait with their preset while another one is on, and nothing puts copies among the presets.
{
  const saved = [{ name: "Footsteps", preset: { preampDb: -3, bands: [] } }, { name: "Shooter", preset: other, compressor: { ...DEFAULT_COMPRESSOR, on: true } }];
  const look = (name: string) => saved.find((n) => n.name === name) ?? null;
  const load = (name: string) => ({ presetName: name, preset: look(name)?.preset ?? FLAT, compressor: look(name)?.compressor });
  const mine = { presetName: "Shooter (edited)", preset: band, compressor: DEFAULT_COMPRESSOR };
  const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  const names = (list: { presetName: string }[]) => list.map((d) => d.presetName);

  const away = loadOver(mine, [], load("Footsteps"), look);
  is([away.sound.presetName, names(away.drafts)], ["Footsteps", ["Shooter (edited)"]], "the changes wait");
  const back = loadOver(away.sound, away.drafts, load("Shooter"), look);
  is([back.sound.presetName, back.sound.preset, back.sound.compressor, back.drafts], ["Shooter (edited)", band, DEFAULT_COMPRESSOR, []], "and come back, compressor too");
  if (loadOver(mine, [], load("Shooter"), look).sound !== mine) throw new Error("picking the preset that is on keeps its changes");
  is(loadOver(load("Shooter"), [], load("Footsteps"), look).drafts, [], "a saved preset leaves nothing");
  // Over a preset without a compressor the channel's own plays, so it isn't part of the changes.
  is("compressor" in loadOver({ ...mine, presetName: "Footsteps (edited)" }, [], load("Shooter"), look).drafts[0], false, "no compressor of its own");
  // The result of a blind test is the preset as saved; the changes go on waiting, and new ones take nothing's place.
  const exact = loadOver(mine, [], load("Shooter"), look, true);
  is([exact.sound.presetName, names(exact.drafts)], ["Shooter", ["Shooter (edited)"]], "as it was saved");
  is(names(loadOver({ ...mine, preset: other }, exact.drafts, load("Footsteps"), look).drafts), ["Shooter (edited)", "Shooter 2 (edited)"], "a second set of changes doesn't overwrite the first");
  is(names(loadOver(mine, exact.drafts, load("Footsteps"), look).drafts), ["Shooter (edited)"], "the same ones aren't kept twice");
  // Saved in the meantime: what waits is the preset itself.
  is(loadOver(load("Footsteps"), [{ ...load("Shooter"), presetName: "Shooter (edited)" }], load("Shooter"), look).sound.presetName, "Shooter", "nothing unsaved about it");
  is([relabel(load("Shooter"), look).presetName, relabel({ ...mine, presetName: "Shooter" }, look).presetName, relabel({ ...mine, presetName: "Gone (edited)" }, look).presetName], ["Shooter", "Shooter (edited)", "Gone (edited)"], "undo past a save shows what is unsaved now");

  // An agent's curve has no preset. It waits when a person loads over it, not each time the agent tunes it again.
  const byAgent = { presetName: "Agent", preset: band, agent: true as const };
  if (!isUnsaved(byAgent) || isUnsaved({ ...byAgent, preset: FLAT }) || isUnsaved(load("Shooter"))) throw new Error("isUnsaved");
  is(names(loadOver(byAgent, [], load("Shooter"), look).drafts), ["Agent (edited)"], "an agent's curve waits");
  is(loadOver(byAgent, [], { ...byAgent, preset: other }, look, true), { sound: { ...byAgent, preset: other }, drafts: [] }, "but not from the agent");
  is(names(loadOver({ ...byAgent, presetName: "Agent (edited)" }, [], { ...byAgent, preset: other }, look, true).drafts), ["Agent (edited)"], "one the person changed does");
  is(names(loadOver(mine, [], byAgent, look, true).drafts), ["Shooter (edited)"], "what the person had is not lost to an agent");

  is(["Flat (unsaved)", "Mine (unsaved 2)", "A (before agent)", "A (before app opened 3)", "A (before switching output)", "unsaved", "Mine (before)", "Night (loud)"].map(isOldCopy), [true, true, true, true, true, false, false, false], "copies from before");
}
// A preset of one's own can't share a name with a built-in one: every lookup by name would find the built-in.
if (!reservedName("Game Footsteps") || !reservedName("flat") || !reservedName("Mine (edited)") || reservedName("Mine")) throw new Error("reservedName");
if (freeName([{ name: "Arctis", preset: band }], "Arctis") !== "Arctis 2" || freeName([], "Game Footsteps") !== "Game Footsteps 2" || freeName([], "Arctis") !== "Arctis") throw new Error("freeName");
if (ownNames([{ name: "Game Footsteps", preset: band }, { name: "Mine", preset: band }]).map((n) => n.name).join() !== "Game Footsteps 2,Mine") throw new Error("a stored preset hidden behind a built-in gets a name of its own");

// Presets that follow the output: a rule loads its preset, an unsaved edit waits with its own,
// a channel already on the rule's preset (even edited) and a rule naming a deleted preset change nothing.
const footsteps = { preampDb: -3, bands: [] };
const find = (name: string) => (name === "Footsteps" ? { name, preset: footsteps } : null);
const ch = (presetName: string) => ({ volume: 0.7, muted: false, presetName, preset: curve });
const followed = followOutput({ main: ch("Music (edited)"), media: ch("Footsteps (edited)"), chat: ch("Flat") }, { main: "Footsteps", media: "Footsteps", chat: "Gone" }, find);
if (!followed || followed.channels.main.preset !== footsteps || followed.channels.main.presetName !== "Footsteps" || followed.channels.main.volume !== 0.7) throw new Error(`a rule loads its preset: ${JSON.stringify(followed)}`);
if (followed.channels.main.drafts?.length !== 1 || followed.channels.main.drafts[0].presetName !== "Music (edited)" || followed.channels.main.drafts[0].preset !== curve) throw new Error(`an unsaved edit waits: ${JSON.stringify(followed)}`);
if (followed.channels.media.presetName !== "Footsteps (edited)" || followed.channels.chat.presetName !== "Flat") throw new Error("a channel already on it, and a deleted preset, are left alone");
if (followOutput({ main: ch("Flat") }, undefined, find) !== null || followOutput({ main: ch("Footsteps") }, { main: "Footsteps" }, find) !== null) throw new Error("nothing to do is null");
if (followOutput({}, { main: "Footsteps" }, find)?.channels.main.presetName !== "Footsteps") throw new Error("a channel never touched still follows");
// Chat's noise removal (issue #20) and a channel's compressor belong to the channel: a preset without a compressor, loaded by a rule, leaves them.
{
  const own = { ...ch("Flat"), noiseRemoval: 0.6, compressor: { ...DEFAULT_COMPRESSOR, on: true } };
  const byOutput = followOutput({ chat: own }, { chat: "Footsteps" }, find)!.channels.chat;
  const byApp = followApps({ chat: own }, {}, ["Discord"], { Discord: "Footsteps" }, () => "chat", find)!.channels.chat;
  for (const [how, c] of [["output", byOutput], ["app", byApp]] as const)
    if (c.presetName !== "Footsteps" || c.noiseRemoval !== 0.6 || !c.compressor?.on) throw new Error(`a preset loaded by an ${how} rule keeps the channel's own: ${JSON.stringify(c)}`);
  // Settings from before issue #20 have no value: off. Only Chat's plan carries one.
  if (plannedNoiseRemoval("chat", ch("Flat")) !== 0 || plannedNoiseRemoval("chat", undefined) !== 0) throw new Error("no saved noise removal is off");
  if (plannedNoiseRemoval("chat", own) !== 0.6 || plannedNoiseRemoval("main", own) !== 0 || plannedNoiseRemoval("media", own) !== 0) throw new Error("only Chat's plan carries noise removal");
  // Issue #92: the switch. Settings from before it: 0 is off and switches on at full strength, anything else is on.
  if (chatNoise({ ...own, noiseRemoval: 0 }).on || chatNoise({ ...own, noiseRemoval: 0 }).strength !== 1 || !chatNoise(own).on) throw new Error("Chat's noise removal from before the switch");
  const off = withChatNoise(own, 0);
  if (plannedNoiseRemoval("chat", off) !== 0 || chatNoise(off).strength !== 0.6 || plannedNoiseRemoval("chat", { ...off, denoise: true }) !== 0.6 || plannedNoiseRemoval("chat", withChatNoise(off, 0.3)) !== 0.3) throw new Error(`off keeps Chat's strength: ${JSON.stringify(off)}`);
}

// Issue #138: a preset carries the channel's compressor. One without (built-in, imported, saved before) leaves it alone.
const loud = { ...DEFAULT_COMPRESSOR, on: true, makeupDb: 8 };
{
  const mine = { ...DEFAULT_COMPRESSOR, on: true, makeupDb: 2 };
  const night = { ...DEFAULT_COMPRESSOR, on: true, makeupDb: 9 };
  const library = [{ name: "Shooter", preset: band, compressor: loud }, { name: "Night", preset: other, compressor: night }, { name: "Plain", preset: footsteps }];
  const look = (name: string) => library.find((n) => n.name === name) ?? null;
  const rules: Record<string, string> = { Game: "Shooter", Film: "Night", Old: "Plain" };
  type State = NonNullable<ReturnType<typeof followApps>>;
  const step = (s: State, open: string[], r = rules): State => followApps(s.channels, s.held, open, r, () => "main", look) ?? s;
  const makeup = (s: { channels: State["channels"] }, want: number | undefined, what: string) => {
    if (s.channels.main.compressor?.makeupDb !== want) throw new Error(`${what}: ${JSON.stringify(s)}`);
  };
  const idle: State = { channels: { main: { ...ch("Mine"), compressor: mine } }, held: {} };
  makeup(step(idle, ["Game"]), 8, "a game's preset brings its compressor");
  makeup(step(JSON.parse(JSON.stringify(step(idle, ["Game"]))), []), 2, "closing it brings the one from before back, also after a restart");
  const untouched = step(step({ ...idle, channels: { main: ch("Mine") } }, ["Game"]), []);
  if (untouched.channels.main.compressor?.on !== false) throw new Error("a compressor nobody had touched goes back to off");
  makeup(step(idle, ["Old"]), 2, "a preset without a compressor leaves it");
  const moved = step(idle, ["Old"]);
  makeup(step({ ...moved, channels: { main: { ...moved.channels.main, compressor: night } } }, []), 9, "and so does closing its app: a change made meanwhile stays");
  // Tuned while the game runs, then saved into its preset, which had no compressor until then.
  const resaved = library.map((n) => (n.name === "Plain" ? { ...n, compressor: night } : n));
  const after = followApps({ main: { ...moved.channels.main, compressor: night } }, moved.held, [], rules, () => "main", (name) => resaved.find((n) => n.name === name) ?? null)!;
  makeup(after, 2, "a compressor saved into the game's preset meanwhile goes with it");
  // An open app's rule moves to a preset with a compressor, under an app whose preset has none.
  const swapped = { Old: "Shooter", Film: "Plain" };
  const beneath = step(step(step(idle, ["Old"], { Old: "Night", Film: "Plain" }), ["Old", "Film"], { Old: "Night", Film: "Plain" }), ["Old", "Film"], swapped);
  makeup(step(beneath, ["Old"], swapped), 8, "closing the one on top loads the changed one's");
  makeup(step(step(beneath, ["Old"], swapped), [], swapped), 2, "and then the first one");
  // Two apps on one channel, one of them without a compressor, closing in either order.
  for (const [a, b] of [["Game", "Old"], ["Old", "Game"], ["Game", "Film"]] as const)
    for (const left of [a, b]) makeup(step(step(step(step(idle, [a]), [a, b]), [left]), []), 2, `${a}, then ${b}, ${left} closing last`);
  // The rule of an open app changes to a preset with a compressor, alone and under another app.
  const shooter = { ...rules, Old: "Shooter" };
  makeup(step(step(idle, ["Old"]), ["Old"], shooter), 8, "a changed rule brings the compressor");
  makeup(step(step(step(idle, ["Old"]), ["Old"], shooter), [], shooter), 2, "and goes back to the one from before");
  const below = step(step(step(idle, ["Old"]), ["Old", "Film"]), ["Old", "Film"], shooter);
  makeup(below, 9, "the app on top keeps its own");
  makeup(step(below, ["Old"], shooter), 8, "the changed one is there under it");
  makeup(step(step(below, ["Old"], shooter), [], shooter), 2, "and the first one under both");

  // Outputs: the rule brings it, and during a game it becomes the one to go back to.
  makeup(followOutput(idle.channels, { main: "Shooter" }, look)!, 8, "an output's preset brings its compressor");
  makeup(followOutput(idle.channels, { main: "Plain" }, look)!, 2, "or leaves it");
  const playing = step(idle, ["Game"]);
  for (const [name, want] of [["Night", 9], ["Plain", 2]] as const) {
    const under = followOutput(playing.channels, { main: name }, look, playing.held)! as State;
    makeup(under, 8, "the game keeps its compressor when the output changes");
    makeup(step(under, []), want, `after it, ${name}'s`);
  }

  // Changing it edits a preset of one's own, so it can be saved back and isn't lost; Flat and most built-in ones carry none.
  const on = (name: string) => withCompressor({ ...ch(name), preset: band }, night, library).presetName;
  if ([on("Shooter"), on("Shooter (edited)"), on("Flat"), on("Media Bass boost"), on("Game Footsteps")].join() !== "Shooter (edited),Shooter (edited),Flat,Media Bass boost,Game Footsteps (edited)") throw new Error("which names a compressor change edits");
  const edited = channelSound(withCompressor({ ...ch("Shooter"), preset: band }, night, library));
  if (loadOver(edited, [], { presetName: "Flat", preset: FLAT }, look).drafts[0]?.compressor !== night) throw new Error("a changed compressor alone is worth keeping");
  const step1 = pushUndo([], channelSound(idle.channels.main), 0, true)[0].sound;
  if (withSound(step(idle, ["Game"]).channels.main, step1).compressor !== mine) throw new Error("undo brings the compressor back");

  // Issue #140, Revert: how many things changed, what it goes back to, and that a change put back by hand is none.
  const shooterSound = channelSound({ ...ch("Shooter"), preset: library[0].preset, compressor: library[0].compressor });
  const changed = { ...shooterSound, presetName: "Shooter (edited)", compressor: night, preset: { preampDb: -9, bands: [...library[0].preset.bands, ...band.bands] } };
  const back = savedSound(changed, library)!;
  if (countChanges(changed, back) !== 3 || back.presetName !== "Shooter" || countChanges(back, shooterSound)) throw new Error(`revert: ${JSON.stringify(back)}`);
  if (settled({ ...shooterSound, presetName: "Shooter (edited)" }, library).presetName !== "Shooter" || settled(changed, library) !== changed) throw new Error("put back by hand");
  if (savedSound(shooterSound, library) || savedSound({ ...changed, presetName: "Gone (edited)" }, library)) throw new Error("nothing to revert to");
  // A preset without a compressor: Revert brings the one from before the first change, and Undo and Save know it too.
  const plain = library.find((n) => n.name === "Plain")!;
  const first = withCompressor({ ...ch("Plain"), preset: plain.preset, compressor: mine }, night, library);
  const second = withCompressor(first, loud, library);
  if (savedSound(channelSound(second), library)?.compressor !== mine || countChanges(channelSound(second), savedSound(channelSound(second), library)!) !== 1) throw new Error("the compressor from before");
  if (withCompressor(second, mine, library).presetName !== "Plain") throw new Error("the compressor put back by hand");
  if (pushUndo([], channelSound(second), 0)[0].sound.compressorWas !== mine || withSound(second, { presetName: "Plain", preset: plain.preset }).compressorWas) throw new Error("kept for undo, gone with the next preset");
}

// Presets that follow an app: opening it loads its preset, closing it brings back the sound from before.
{
  const bass = { preampDb: -5, bands: [] };
  const look = (name: string) => (name === "Footsteps" ? { name, preset: footsteps } : name === "Bass" ? { name, preset: bass } : null);
  const rules = { Game: "Footsteps", Music: "Bass" };
  const onMain = () => "main";
  const start = { main: ch("Mine") };
  const step = (s: { channels: Record<string, any>; held: Record<string, any> }, open: string[], r: Record<string, string> = rules, on: (app: string) => string = onMain) => followApps(s.channels, s.held, open, r, on, look) ?? s;
  const is = (s: any, name: string, what: string, key = "main") => {
    if (s.channels[key]?.presetName !== name) throw new Error(`${what}: ${JSON.stringify(s)}`);
  };
  const idle = { channels: start, held: {} };
  if (followApps(start, {}, ["Discord"], rules, onMain, look) !== null) throw new Error("an app without a rule changes nothing");
  const playing = step(idle, ["Discord", "Game"]);
  is(playing, "Footsteps", "opening loads");
  if (playing.channels.main.preset !== footsteps || playing.channels.main.volume !== 0.7) throw new Error("the preset, at the channel's own volume");
  if (step(playing, ["Game"]) !== playing) throw new Error("nothing more happens while it stays open");
  const done = step(JSON.parse(JSON.stringify(playing)), []); // as read back from the settings after a restart
  is(done, "Mine", "closing brings back what was there, also after a restart");
  if (JSON.stringify(done.channels.main.preset) !== JSON.stringify(curve) || Object.keys(done.held).length) throw new Error("nothing is held afterwards");
  // Something else picked during the game stays, during it and after it.
  const picked = { ...playing, channels: { main: ch("Bass") } };
  if (step(picked, ["Game"]) !== picked) throw new Error("a pick during the game is not overruled");
  is(step(picked, []), "Bass", "nor taken back afterwards");
  // Tuned during the game: the old sound comes back and the tuning waits with the game's preset.
  const tuning = step({ ...playing, channels: { main: { ...ch("Footsteps (edited)"), preset: band } } }, []);
  is(tuning, "Mine", "a tuned preset still goes back");
  if (tuning.channels.main.drafts.length !== 1 || tuning.channels.main.drafts[0].preset !== band) throw new Error(`the tuning is kept: ${JSON.stringify(tuning)}`);
  is(step(tuning, ["Game"]), "Footsteps (edited)", "and is there when the game opens again");
  // An unsaved curve from before the game waits too, and comes back as it was, also after a restart.
  const unsaved = step({ ...idle, channels: { main: ch("Mine (edited)") } }, ["Game"]);
  if (unsaved.channels.main.drafts.length !== 1) throw new Error("an unsaved curve waits when a game loads over it");
  const again = step(JSON.parse(JSON.stringify(unsaved)), []);
  is(again, "Mine (edited)", "and comes back");
  if (again.channels.main.drafts.length) throw new Error("once");
  // Two on one channel: the one opened last wins, and each closing uncovers what was under it.
  const two = step(step(idle, ["Music"]), ["Music", "Game"]);
  is(two, "Footsteps", "the one opened last wins");
  is(step(two, ["Music"]), "Bass", "closing it uncovers the other");
  is(step(step(two, ["Music"]), []), "Mine", "and then the sound from before both");
  is(step(two, ["Game"]), "Footsteps", "closing the lower one is not heard");
  is(step(step(two, ["Game"]), []), "Mine", "and its preset doesn't come back from the dead");
  is(step(two, []), "Mine", "both closing at once");
  // Rules changed while the app is open.
  is(step(playing, ["Game"], {}), "Footsteps", "removing the rule leaves the sound alone");
  if (Object.keys(step(playing, ["Game"], {}).held).length) throw new Error("and lets go of it");
  is(step(playing, ["Game"], { Game: "Bass" }), "Bass", "a new preset for an open app loads");
  is(step(step(playing, ["Game"], { Game: "Bass" }), [], { Game: "Bass" }), "Mine", "and still goes back to before");
  is(step(idle, ["Game"], { Game: "Gone" }), "Mine", "a preset that is gone is skipped");
  is(step(idle, ["Game"], { Game: "Flat" }), "Flat", "Flat counts");
  // Made while its preset was already loaded: there is no other sound to go back to.
  const already = step({ ...idle, channels: { main: ch("Footsteps") } }, ["Game"]);
  is(step({ ...already, channels: { main: ch("Footsteps (edited)") } }, []), "Footsteps (edited)", "nothing to go back to");
  // Moved to another channel while open: its old channel gets its sound back.
  const moved = step(playing, ["Game"], rules, () => "chat");
  is(moved, "Mine", "the old channel goes back");
  is(moved, "Footsteps", "the new one loads", "chat");
  // An output with a rule starts playing during the game: the game keeps its preset, the output's is what it goes back to.
  const under = followOutput(playing.channels, { main: "Bass" }, look, playing.held)!;
  is(under, "Footsteps", "the game's preset stays over the output's");
  is(step(under, []), "Bass", "and the output's is there afterwards");
  is(followOutput(picked.channels, { main: "Footsteps" }, look, picked.held)!, "Footsteps", "unless the game's preset was already replaced by hand");

  // One missed look isn't a closed app: games drop their audio for a moment when the device changes.
  let seen = openNow({}, ["Game"]);
  seen = openNow(seen, []);
  if (!("Game" in seen)) throw new Error("missed once: still open");
  if (!("Game" in openNow(openNow(seen, ["Game"]), []))) throw new Error("seen again: the count starts over");
  if ("Game" in openNow(seen, [])) throw new Error("missed twice: closed");
}

// The agent's door: MCP handshake, tool listing, a checked and clamped set_eq with its automatic preamp.
import { callerOf, createAgent, lastUsed, toPreset } from "./agent.ts";
import type { AgentHost } from "./agent.ts";
const applied: { channel: string; name: string; preset: ReturnType<typeof toPreset> }[] = [];
const saved: { name: string; preset: ReturnType<typeof toPreset>; compressor?: typeof DEFAULT_COMPRESSOR }[] = [];
const listened: unknown[] = [];
const rules: [string, string | null][] = [];
const appRules: [string, string | null][] = [];
const compressed: [string, typeof DEFAULT_COMPRESSOR][] = [];
let comparing: [string, string, string] | null = null;
let ended: unknown;
let earOpened = false;
const setup = { loud: false, saves: true };
let fader: { volume: number; muted: boolean } | null = null;
let chat: Record<string, unknown> | null = null; // the Chat channel, once a check adds it
const chatSet: number[] = [];
let mic = { strength: 1, volumeDb: 0, pitch: DEFAULT_PITCH, compressor: DEFAULT_COMPRESSOR, presetName: "Flat", eq: { preampDb: 0, bands: [] } as ReturnType<typeof toPreset>, presets: ["Clear voice"] };
const micCalls: unknown[] = [];
const host = {
  state: () => ({ running: true, bypass: false, ...setup, headsets: [{ name: "G535", status: "Off" }], channels: [{ key: "main", label: "Game", presetName: "Flat", preset: { preampDb: 0, bands: [] }, sampleRate: 48000, volume: 1, muted: false }, ...(chat ? [chat] : [])], output: { name: "Arctis", correction: null, spatial: false, presets: {}, earTest: { date: "2026-12-18", correction: null, points: [{ hz: 63, deviationDb: 4.5, limited: false }] }, fader }, device: { name: "EarMixer", spatial: true }, headset: { model: "Arctis Nova Pro Wireless", settings: { "Noise cancelling": "On" }, battery: "72 %" }, presets: ["Footsteps"], apps: [{ name: "Game.exe", open: true, channel: "Game", preset: null }], comparison: null, demo: { channel: "main", sound: "Firefight" } }),
  preset: (name: string, mic?: boolean) => name === "Steps" && !mic ? { name: "Footsteps", preset: FLAT, compressor: loud } : (name === (mic ? "Clear voice" : "Footsteps") ? { name, preset: { preampDb: -3, bands: [{ kind: "peak", fc: 3000, gainDb: 3, q: 1.41 }] } } : name === "Night" && !mic ? { name, preset: FLAT, compressor: loud } : null),
  saveCurve: (name: string, preset: ReturnType<typeof toPreset>, mic?: boolean, compressor?: typeof DEFAULT_COMPRESSOR) => void (mic ? micCalls.push(["curve", name, preset.preampDb]) : saved.push({ name, preset, compressor })),
  setSound: (channel: string, name: string, preset: ReturnType<typeof toPreset>) => void applied.push({ channel, name, preset }),
  setCompressor: (channel: string, compressor: typeof DEFAULT_COMPRESSOR) => void compressed.push([channel, compressor]),
  setChatNoiseRemoval: (strength: number) => void (chatSet.push(strength), chat && (chat = { ...chat, noiseRemoval: strength })),
  usePreset: (key: string, name: string) => key === "mic" && name === "Clear voice" ? (micCalls.push(["use", name]), { presetName: name, preset: FLAT }) : key === "main" && name === "Night" ? { presetName: "Night (edited)", preset: band, compressor: loud } : null,
  savePreset: (key: string, name: string) => void micCalls.push(["save", key, name]),
  openEarTest: () => void (earOpened = true),
  startComparison: (channel: string, a: { name: string }, b: { name: string }) => void (comparing = [channel, a.name, b.name]),
  endComparison: (keep: 1 | 2 | null) => (comparing ? ((ended = keep), { one: comparing[1], two: comparing[2], kept: keep && comparing[keep] }) : null),
  setDevicePreset: (channel: string, name: string | null) => void rules.push([channel, name]),
  setAppPreset: (app: string, name: string | null) => void appRules.push([app, name]),
  mic: async () => ({ cable: true, on: true, running: true, error: null, device: "Arctis", devices: ["Arctis"], ...mic }),
  setMic: (change: Partial<typeof mic>) => void (mic = { ...mic, ...change }),
  spectrum: async (bands: number, channel?: { key: string; afterEq: boolean }) => (listened.push(channel), new Array(bands).fill(channel?.afterEq === false ? -30 : -20)),
  mixPeak: async () => mixPeaks.shift() ?? 0.5,
  micPeak: async () => 2,
  useCorrection: async (name: string | null) => (name === "Unknown" ? null : name === "G535" ? "Headset (G535)" : "Arctis"),
  micSpectrum: async (bands: number) => Array.from({ length: bands }, (_, i) => (i === 10 || i === 11 ? -20 : -80)),
} as unknown as AgentHost;
const mixPeaks: number[] = [];
const agent = createAgent(host, "0.0.0");
const rpc = async (method: string, params?: unknown, notify = false) => JSON.parse((await agent(JSON.stringify({ jsonrpc: "2.0", ...(!notify && { id: 1 }), method, params }))) ?? "null");

const hello = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "check", version: "0" } });
if (hello.result.protocolVersion !== "2025-06-18" || !hello.result.capabilities.tools) throw new Error(`initialize: ${JSON.stringify(hello)}`);
if ((await rpc("initialize", { protocolVersion: "1999-01-01" })).result.protocolVersion !== "2025-11-25") throw new Error("an unknown version gets our latest");
if ((await rpc("notifications/initialized", undefined, true)) !== null) throw new Error("notifications get no answer");
if ((await rpc("tools/list")).result.tools.length !== 19) throw new Error("nineteen tools");
if ((await rpc("nope")).error.code !== -32601) throw new Error("unknown method");
if ((await rpc("tools/call", { name: "nope" })).error.code !== -32602) throw new Error("unknown tool");

// Issue #160: who asked last. A name counts for later requests only while nobody else has been heard.
{
  const hi = (clientInfo?: unknown) => JSON.stringify({ id: 1, method: "initialize", params: { clientInfo } });
  const probe = JSON.stringify({ id: 0, method: "server/discover", params: { _meta: { "io.modelcontextprotocol/clientInfo": { name: "claude-code", title: "Claude Code" } } } });
  const later = JSON.stringify({ id: 2, method: "tools/list" });
  const claude = hi({ name: "claude-code", title: "Claude Code" });
  const names = (...messages: string[]) => { const heard = new Set<string>(); return messages.map((m) => callerOf(m, heard)).join("|"); };
  const said = (name: unknown) => names(hi({ name }));
  const cases: [string, string][] = [
    [names(probe, claude, later, claude, later), "Claude Code|Claude Code|Claude Code|Claude Code|Claude Code"],
    [names(claude, later, hi({ name: "other" }), later, claude, later), "Claude Code|Claude Code|other||Claude Code|"],
    [names(later, claude, later), "|Claude Code|"], // the first one was there before the app restarted
    [names(claude, hi(), later), "Claude Code||"],
    [names("{", "null", "[]", '"x"'), "|||"],
    [said("x".repeat(500)), "x".repeat(40)],
    [said(" a\n\u202Eb\u0000\u200B c "), "a b c"],
    [said({ a: 1 }) + said(7) + said(null), ""],
  ];
  for (const [got, want] of cases) if (got !== want) throw new Error(`who asked: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
  const min = 60_000;
  const line = (ago: number, client = "") => lastUsed({ at: 1e12, client }, 1e12 + ago);
  const lines = [lastUsed({ at: 0, client: "" }, 1e12), line(2 * min, "Claude Code"), line(2 * min), line(-5), line(min - 1), line(59 * min), line(60 * min), line(1440 * min), line(2880 * min)].join("|");
  if (lines !== "Nobody has used it yet|Last used by Claude Code, 2 min ago|Last used 2 min ago|Last used just now|Last used just now|Last used 59 min ago|Last used 1 h ago|Last used 1 day ago|Last used 2 days ago") throw new Error(`state line: ${lines}`);
}

// Issue #182: what each agent gets, read back the way a shell, a JSON and a TOML reader would.
import { AGENTS, agentSetup } from "./agentsetup.ts";
{
  const url = "http://127.0.0.1:47630/mcp", token = "0123456789abcdef0123456789abcdef", auth = `Bearer ${token}`;
  const text = (id: string) => agentSetup(id).text(url, token);
  const same = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`setup of ${what}: ${JSON.stringify(got)}`); };
  const args = (line: string) => {
    if (/[$`%!^&|<>;'\\\n]/.test(line)) throw new Error(`a character that cmd, PowerShell or bash reads differently: ${line}`);
    return [...line.matchAll(/"([^"]*)"|[^\s"]+/g)].map((m) => m[1] ?? m[0]);
  };
  same(args(text("claude-code")), ["claude", "mcp", "add", "--scope", "user", "--transport", "http", "earmixer", url, "--header", `Authorization: ${auth}`], "claude-code");
  same(args(text("antigravity")), ["agy", "mcp", "add", "--type", "http", "-H", `Authorization: ${auth}`, "earmixer", url], "antigravity");
  const headers = { Authorization: auth };
  for (const [id, server] of Object.entries({ cursor: { url, headers }, vscode: { type: "http", url, headers, tools: ["*"] }, other: { type: "http", url, headers } }))
    same(JSON.parse(text(id)), { mcpServers: { earmixer: server } }, id);
  for (const id of ["chatgpt", "codex"]) {
    // Only the TOML this entry uses: a table, strings, and an inline table with one string.
    const [table, address, header, ...rest] = text(id).split("\n");
    same([table, JSON.parse(/^url = (".*")$/.exec(address)![1]), /^http_headers = \{ "Authorization" = (".*") \}$/.exec(header)!.slice(1).map((s) => JSON.parse(s)), rest], ["[mcp_servers.earmixer]", url, [auth], [""]], id);
  }
  same(AGENTS.map((a) => a.id), ["claude-code", "chatgpt", "codex", "antigravity", "cursor", "vscode", "other"], "all, in this order");
  for (const a of AGENTS) if (!!a.command !== !text(a.id).includes("\n") || (a.where(url) + a.put).includes(token)) throw new Error(`${a.id}: a command is one line, and no hint has the token`);
  same(agentSetup("nobody").id, "claude-code", "an unknown one");
}

const set = await rpc("tools/call", { name: "set_eq", arguments: { channel: "game", name: "Test", bands: [{ type: "peak", fc: 3000, gain_db: 4 }, { type: "peak", fc: 5, gain_db: -40, q: 99 }, { type: "high_shelf", fc: 9000, gain_db: -2 }] } });
if (set.result.isError) throw new Error(`set_eq: ${set.result.content[0].text}`);
const made = applied[0].preset;
if (applied[0].channel !== "main" || applied[0].name !== "Test") throw new Error("set_eq finds the channel by its label");
if (made.bands[0].q !== 1.41 || made.bands[1].fc !== 20 || made.bands[1].gainDb !== -18 || made.bands[1].q !== 10 || made.bands[2].kind !== "highShelf" || made.bands[2].q !== 0.71) throw new Error(`defaults and clamps: ${JSON.stringify(made)}`);
near(made.preampDb, -4, "automatic preamp cancels the loudest boost");
near(JSON.parse(set.result.content[0].text).loudest_point_db, 0, "so the loudest point sits at 0 dB");
for (const bad of [{ channel: "nope", bands: [] }, { channel: "main", bands: [{ type: "notch", fc: 1000, gain_db: 1 }] }, { channel: "main", bands: [{ type: "peak", fc: "1k", gain_db: 1 }] }, { channel: "main", bands: new Array(21).fill({ type: "peak", fc: 1000, gain_db: 1 }) }]) {
  const refused = await rpc("tools/call", { name: "set_eq", arguments: bad });
  if (!refused.result.isError) throw new Error(`should have been refused: ${JSON.stringify(bad)}`);
}
if (applied.length !== 1) throw new Error("a refused set_eq changes nothing");
const missing = await rpc("tools/call", { name: "use_preset", arguments: { channel: "main", name: "Nope" } });
if (!missing.result.isError || !missing.result.content[0].text.includes("Footsteps")) throw new Error("a missing preset names the ones there are");
if ((await agent("{")) === null || JSON.parse((await agent("{"))!).error.code !== -32700) throw new Error("parse error");

// The mic tools: get_mic reads the host, set_mic applies the strength, the volume and an EQ without a preamp, listen_mic averages and sums.
const tool = async (name: string, args: object) => {
  const reply = (await rpc("tools/call", { name, arguments: args })).result;
  return reply.isError ? { error: reply.content[0].text } : JSON.parse(reply.content[0].text);
};
const corrected = await Promise.all(["Plain", "G535", "Unknown"].map((name) => tool("use_headphone_correction", { name })));
if (corrected[0].output !== "Arctis" || corrected[0].note || corrected[1].output !== "Headset (G535)" || !corrected[1].note || !corrected[2].error) throw new Error(`the agent hears which output got the correction: ${JSON.stringify(corrected)}`);
if (!(await tool("get_mic", {})).virtual_microphone.startsWith("running")) throw new Error("get_mic reads the host");
const micSet = await tool("set_mic", { strength: 0.6, volume_db: -20, bands: [{ type: "high_shelf", fc: 3000, gain_db: 3 }] });
if (micSet.error || mic.strength !== 0.6 || mic.eq.bands.length !== 1 || mic.eq.preampDb !== 0 || mic.volumeDb !== -12) throw new Error(`set_mic: ${JSON.stringify(micSet)}`);
if (!(await tool("set_mic", {})).error || !(await tool("set_mic", { strength: "loud" })).error || !(await tool("set_mic", { volume_db: "loud" })).error || !(await tool("set_mic", { preamp_db: -3, bands: [] })).error) throw new Error("set_mic refuses nothing and nonsense");
// The mic EQ's own presets, through the same tools as a channel's.
const micNow = await tool("get_mic", {});
if (micNow.eq_preset !== "Flat" || micNow.presets.join() !== "Flat,Clear voice") throw new Error(`get_mic presets: ${JSON.stringify(micNow)}`);
const boost = [{ type: "peak", fc: 3000, gain_db: 4 }];
for (const [name, args] of [["use_preset", { name: "Clear voice" }], ["save_preset", { name: "Mine" }], ["save_preset", { name: "Footsteps", bands: boost }], ["get_preset", { name: "Clear voice" }]] as const) {
  const reply = await tool(name, { channel: "mic", ...args });
  if (reply.error) throw new Error(`${name} for the mic: ${reply.error}`);
}
if (JSON.stringify(micCalls) !== '[["use","Clear voice"],["save","mic","Mine"],["curve","Footsteps",0]]') throw new Error(`mic presets: ${JSON.stringify(micCalls)}`);
for (const [name, args] of [["use_preset", { name: "Footsteps" }], ["get_preset", { name: "Footsteps" }], ["save_preset", { name: "Clear voice" }], ["save_preset", { name: "Mine", bands: boost, preamp_db: -4 }]] as const) if (!(await tool(name, { channel: "mic", ...args })).error) throw new Error(`${name} for the mic should refuse ${JSON.stringify(args)}`);
// Pitch and compressor: only what is given changes, giving something switches it on, out of range is clamped, a wrong name is refused.
const deep = await tool("set_mic", { pitch: { cents: -4000 }, compressor: { threshold_db: -30 } });
if (deep.error || JSON.stringify(mic.pitch) !== JSON.stringify({ on: true, cents: -100 })) throw new Error(`set_mic pitch: ${JSON.stringify(mic.pitch)}`);
if (!mic.compressor.on || mic.compressor.thresholdDb !== -30 || mic.compressor.ratio !== DEFAULT_COMPRESSOR.ratio || mic.strength !== 0.6) throw new Error(`set_mic compressor: ${JSON.stringify(mic.compressor)}`);
if ((await tool("get_mic", {})).compressor.threshold_db !== -30) throw new Error("get_mic shows the compressor");
// A channel's compressor is its own: found by label, the rest at its defaults, and the mic's stays as it was.
const squeezed = await tool("set_compressor", { channel: "Game", ratio: 5000, makeup_db: 9 });
if (squeezed.error || JSON.stringify(compressed) !== JSON.stringify([["main", { ...DEFAULT_COMPRESSOR, on: true, ratio: 10, makeupDb: 9 }]])) throw new Error(`set_compressor: ${JSON.stringify([squeezed, compressed])}`);
if (!(await tool("set_compressor", { channel: "Game" })).error || !(await tool("set_compressor", { channel: "nope", ratio: 2 })).error || mic.compressor.ratio !== DEFAULT_COMPRESSOR.ratio) throw new Error("set_compressor refuses nothing and an unknown channel");
if ((await tool("get_state", {})).channels[0].compressor.on !== false) throw new Error("get_state shows an untouched compressor as off");
// Chat's noise removal: its own tool, nothing without a Chat channel, clamped; get_state shows it on Chat only, as 0 when the device is not at 48 kHz.
if (!(await tool("set_chat_noise_removal", { strength: 0.5 })).error || chatSet.length) throw new Error("set_chat_noise_removal without a Chat channel is refused");
chat = { key: "chat", label: "Chat", presetName: "Flat", preset: { preampDb: 0, bands: [] }, sampleRate: 48000, volume: 1, muted: false }; // settings from before: no noiseRemoval
if ((await tool("get_state", {})).channels[1].noise_removal_strength !== 0) throw new Error("get_state shows Chat's untouched noise removal as off");
if ("noise_removal_strength" in (await tool("get_state", {})).channels[0]) throw new Error("only Chat has noise removal");
const cleaned = await tool("set_chat_noise_removal", { strength: 7 });
if (cleaned.error || cleaned.noise_removal_strength !== 1 || chatSet.join() !== "1" || mic.strength !== 0.6) throw new Error(`set_chat_noise_removal clamps and leaves the mic alone: ${JSON.stringify([cleaned, chatSet, mic.strength])}`);
if (!(await tool("set_chat_noise_removal", {})).error || !(await tool("set_chat_noise_removal", { strength: "high" })).error || chatSet.length !== 1) throw new Error("set_chat_noise_removal refuses nothing and nonsense");
await tool("set_chat_noise_removal", { strength: 0.35 });
if ((await tool("get_state", {})).channels[1].noise_removal_strength !== 0.35) throw new Error("get_state shows Chat's noise removal");
chat = { ...chat, sampleRate: 44100 };
const slow = (await tool("get_state", {})).channels[1];
if (slow.noise_removal_strength !== 0 || !slow.note.includes("48 kHz") || !slow.note.includes("0.35")) throw new Error(`at 44.1 kHz it does nothing and says so: ${JSON.stringify(slow)}`);
const listedTools = (await rpc("tools/list")).result.tools;
if (!listedTools.find((t: { name: string }) => t.name === "set_mic").description.includes("set_chat_noise_removal") || !listedTools.find((t: { name: string }) => t.name === "set_chat_noise_removal").description.includes("set_mic")) throw new Error("the two noise removals point at each other");
await tool("set_mic", { pitch: { on: false } });
if (mic.pitch.on || mic.pitch.cents !== -100) throw new Error("switching the pitch off keeps its setting");
for (const bad of [{ pitch: -3 }, { pitch: { semitones: -3 } }, { compressor: { ratio: "hard" } }, { compressor: { on: 1 } }]) if (!(await tool("set_mic", bad)).error) throw new Error(`set_mic should refuse ${JSON.stringify(bad)}`);
const heard = await tool("listen_mic", { seconds: 1 });
if (heard.error || heard.bands.length !== 30 || heard.bands[10].db !== -20) throw new Error(`listen_mic: ${JSON.stringify(heard)}`);
near(heard.peak_before_limiter_db, 6, "listen_mic gives the peak before the limiter");
near(heard.level_db, -17, "two -20 dB bands make a -17 dB level");
// Curves an agent works out or stores never reach the live sound.
const preview = await tool("preview_eq", { bands: [{ type: "peak", fc: 1000, gain_db: 6, q: 1 }] });
if (preview.error || preview.curve.length !== 30 || applied.length !== 1) throw new Error(`preview_eq applies nothing: ${JSON.stringify(preview)}`);
const top = Math.max(...preview.curve.map((p: { db: number }) => p.db));
if (top > 0 || top < -0.5) throw new Error(`the previewed curve includes the automatic preamp: top ${top}`); // third-octave points straddle the peak
if (!(await tool("preview_eq", { channel: "nope", bands: [] })).error) throw new Error("preview_eq refuses an unknown channel");
const stored = await tool("save_preset", { name: "Silent", bands: [{ type: "low_shelf", fc: 100, gain_db: -3 }] });
if (stored.error || saved.length !== 1 || saved[0].name !== "Silent" || applied.length !== 1) throw new Error(`save_preset with bands saves silently: ${JSON.stringify(stored)}`);
if (!(await tool("save_preset", { name: "Game Footsteps", bands: [] })).error || !(await tool("set_eq", { channel: "main", name: "Flat", bands: [] })).error || saved.length !== 1 || applied.length !== 1) throw new Error("an agent can't take a built-in preset's name");
// Issue #138: with a compressor of its own, or the one the replaced preset had; the mic's presets have none.
const quietSave = async (args: object) => ((await tool("save_preset", args)).error ? "refused" : saved.pop()!.compressor?.makeupDb);
if (saved[0].compressor || (await quietSave({ name: "Night", bands: [] })) !== 8 || (await quietSave({ name: "Night", bands: [], compressor: { makeup_db: 3 } })) !== 3 || (await quietSave({ name: "New", bands: [], compressor: { on: false } })) !== 5) throw new Error("save_preset with a compressor");
if ((await quietSave({ name: "New", channel: "main", compressor: { on: true } })) !== "refused" || (await quietSave({ name: "New", channel: "mic", bands: [], compressor: { on: true } })) !== "refused") throw new Error("a compressor goes with bands, and not to the mic");
if ((await tool("get_preset", { name: "Night" })).compressor.makeup_db !== 8 || (await tool("use_preset", { channel: "main", name: "Night" })).compressor.makeup_db !== 8 || !(await tool("use_preset", { channel: "main", name: "Night" })).with_unsaved_changes || "note" in (await tool("use_preset", { channel: "mic", name: "Clear voice" })) || "compressor" in (await tool("get_preset", { name: "Footsteps" }))) throw new Error("get_preset and use_preset say which compressor comes with it");
const read = await tool("get_preset", { name: "Footsteps" });
if (read.error || read.bands[0].fc !== 3000 || !(await tool("get_preset", { name: "Nope" })).error) throw new Error(`get_preset: ${JSON.stringify(read)}`);
const state = await tool("get_state", {});
if (!state.earmixer_device.spatial_sound.startsWith("on") || state.output.spatial_sound !== "off" || state.headset.set_by_earmixer["Noise cancelling"] !== "On" || state.headset.battery !== "72 %") throw new Error(`get_state: ${JSON.stringify(state)}`);
// The volume over the whole mix is the Windows volume (issue #202): 0 to 100, or muted.
const outputPercent = async (now: typeof fader) => ((fader = now), (await tool("get_state", {})).output.volume_percent);
if ((await outputPercent(null)) !== null || (await outputPercent({ volume: 0.404, muted: false })) !== 40 || (await outputPercent({ volume: 0.4, muted: true })) !== "muted" || (await outputPercent({ volume: 0, muted: false })) !== 0) throw new Error("get_state shows the output volume");
// A switched-off headset, the Loud level (preamp cuts don't count) and settings that can't be saved are all said.
if (state.headsets[0].status !== "Off" || !state.level.startsWith("headroom") || state.warning) throw new Error(`get_state: ${JSON.stringify(state)}`);
Object.assign(setup, { loud: true, saves: false });
const boosted = await tool("preview_eq", { channel: "main", bands: [{ type: "peak", fc: 1000, gain_db: 6, q: 1 }] });
near(boosted.loudest_point_db, 6, "Loud skips the preamp cut");
const unsavedState = await tool("get_state", {});
if (!unsavedState.level.startsWith("loud") || !unsavedState.warning || !(await tool("save_preset", { name: "Silent", bands: [] })).warning) throw new Error(`loud and unsaved: ${JSON.stringify(unsavedState)}`);
Object.assign(setup, { loud: false, saves: true });
// set_device_preset: a known preset or null reaches the host by channel key; an unknown one doesn't.
if ((await tool("set_device_preset", { channel: "Game", name: "Footsteps" })).error || (await tool("set_device_preset", { channel: "main", name: null })).error) throw new Error("set_device_preset");
if (!(await tool("set_device_preset", { channel: "main", name: "Nope" })).error || JSON.stringify(rules) !== '[["main","Footsteps"],["main",null]]') throw new Error(`set_device_preset rules: ${JSON.stringify(rules)}`);
if ((await tool("set_device_preset", { channel: "main", name: "Steps" })).error || JSON.stringify(rules.pop()) !== '["main","Footsteps"]' || (await tool("get_preset", { name: "Steps" })).name !== "Footsteps") throw new Error("a preset asked for by an old name goes by its new one");
if ((await quietSave({ name: "Steps", bands: [] })) !== undefined) throw new Error("a new preset with an old name replaces nothing");
// set_app_preset: the same for an app get_state knows, however it is capitalised.
if ((await tool("set_app_preset", { app: "game.EXE", name: "Footsteps" })).error || (await tool("set_app_preset", { app: "Game.exe", name: null })).error) throw new Error("set_app_preset");
if (!(await tool("set_app_preset", { app: "Game.exe", name: "Nope" })).error || !(await tool("set_app_preset", { app: "Other", name: "Flat" })).error || JSON.stringify(appRules) !== '[["Game.exe","Footsteps"],["Game.exe",null]]') throw new Error(`set_app_preset rules: ${JSON.stringify(appRules)}`);
// compare_presets: both presets must exist and differ; end_comparison passes keep through and names them.
if (!(await tool("compare_presets", { channel: "main", a: "Flat", b: "Flat" })).error || !(await tool("compare_presets", { channel: "main", a: "Flat", b: "Nope" })).error || comparing) throw new Error("compare_presets refuses a pair it can't play");
if ((await tool("compare_presets", { channel: "Game", a: "Flat", b: "Footsteps" })).error || JSON.stringify(comparing) !== '["main","Flat","Footsteps"]') throw new Error(`compare_presets: ${JSON.stringify(comparing)}`);
const over = await tool("end_comparison", { keep: 2 });
if (over.error || over.kept !== "Footsteps" || ended !== 2 || !(await tool("end_comparison", { keep: 3 })).error) throw new Error(`end_comparison: ${JSON.stringify(over)}`);
// ear_test reads the last run without opening anything; open: true opens it.
const earRead = await tool("ear_test", {});
if (earRead.error || earRead.last_run.bands[0].vs_typical_db !== 4.5 || earOpened || (await tool("ear_test", { open: true })).error || !earOpened) throw new Error(`ear_test: ${JSON.stringify(earRead)}`);
// listen: one channel before its EQ reaches the host as that channel; a stage without a channel is refused.
const before = await tool("listen", { seconds: 1, channel: "Game", stage: "before_eq" });
if (before.error || before.stage !== "before_eq" || before.bands[0].db !== -30 || JSON.stringify(listened[0]) !== '{"key":"main","afterEq":false}') throw new Error(`listen per channel: ${JSON.stringify(before)}`);
if ("peak_before_limiter_db" in before) throw new Error("a channel alone has no peak before the limiter");
mixPeaks.push(8, 0.5, 1.8, 0.7); // the first one is from before we listened
near((await tool("listen", { seconds: 1 })).peak_before_limiter_db, 5.1, "listen gives the mix's highest peak before the limiter");
for (const name of ["get_state", "set_eq", "preview_eq", "get_preset", "get_mic", "set_mic"]) if (!/loudest_point_db.*EQ curve/.test((await rpc("tools/list")).result.tools.find((t: { name: string }) => t.name === name).description)) throw new Error(`${name} says loudest_point_db is the curve only`);
if (!(await tool("listen", { stage: "after_eq" })).error || !(await tool("listen", { channel: "main", stage: "raw" })).error) throw new Error("listen refuses a stage without a channel, and an unknown stage");
console.log("agent ok");

// A device id with colons in it survives the round trip.
if (trayPick("output:wasapi:{a}").join("|") !== "output|wasapi:{a}") throw new Error("device id round trip");
console.log("tray ok");

// The quick controls: the device in use by name, and a missing one ahead of it said.
const tiles = [{ id: "a", name: "Arctis", fullName: "Headphones (Arctis)", icon: "headset", online: false }, { id: "b", name: "Odyssey", fullName: "Odyssey (NVIDIA)", icon: "monitor", online: true }] as const;
const row = (current: string | null, chosen: string | null, state: "active" | "fault" | "idle", error?: string) => quickRow([...tiles], current, chosen, { state, word: "x", error });
if (row("b", null, "active").note !== "Arctis is offline") throw new Error(`the first in the order is missing: ${JSON.stringify(row("b", null, "active"))}`);
if (row("b", "b", "active").note !== null) throw new Error("a device picked by hand misses nothing");
if (row("a", null, "idle").note !== null || row("a", null, "fault", "boom").note !== "boom") throw new Error("off says nothing, a fault says what");
if (quickRow([], null, null, { state: "active", word: "Active" }).note !== null) throw new Error("nothing set up");
if (JSON.stringify(keepPlace([{ monitor: "1", x: 1, y: 1 }, { monitor: "2", x: 2, y: 2 }], { monitor: "1", x: 5, y: 5 })) !== '[{"monitor":"2","x":2,"y":2},{"monitor":"1","x":5,"y":5}]') throw new Error("one place per monitor, the latest last");
console.log("quick controls ok");

// Shortcuts: only presses that leave typing and games alone, and every action's keys can be changed.
const press = (keyCode: number, held = "") => shortcutOf({ keyCode, ctrlKey: held.includes("c"), altKey: held.includes("a"), shiftKey: held.includes("s"), metaKey: held.includes("w") });
if (press(119, "cs") !== "Ctrl+Shift+F8" || press(77, "ca") !== "Ctrl+Alt+M" || press(49, "a") !== "Alt+1") throw new Error("shortcut names");
if (press(77) || press(77, "s") || press(119) || press(17, "c") || press(13, "c") || press(77, "cw")) throw new Error("a bare key, Shift alone, a modifier alone, Enter and the Windows key are no shortcuts");
const picked = hotkeysWith({ mic: "Ctrl+Alt+M", bypass: "Ctrl+B" });
if (picked.find((h) => h.action === "mic")!.keys !== "Ctrl+Alt+M" || picked.find((h) => h.action === "bypass")!.keys !== "Ctrl+B" || picked.find((h) => h.action === "next-sound")!.keys !== "Ctrl+Shift+F10") throw new Error("picked keys");
if (new Set(picked.map((h) => h.keys)).size !== picked.length) throw new Error("two shortcuts on the same keys");
const keysOf = (k: Parameters<typeof hotkeysWith>[0]) => hotkeysWith(k).map((h) => h.keys).join();
if (keysOf({}) !== "Ctrl+Shift+F10,Ctrl+Shift+F9,Ctrl+Shift+F11,Ctrl+Shift+F8") throw new Error("settings without picked keys keep the defaults");
if (keysOf(pickKeys({}, "mic", "")) !== "Ctrl+Shift+F10,Ctrl+Shift+F9,Ctrl+Shift+F11," || keysOf(pickKeys({ mic: "" }, "bypass", "")) !== "Ctrl+Shift+F10,Ctrl+Shift+F9,,") throw new Error("a cleared shortcut is none, not its default, and clearing one leaves the others");
if (keysOf(pickKeys({ mic: "Ctrl+M" }, "bypass", "Ctrl+M")) !== "Ctrl+Shift+F10,Ctrl+Shift+F9,Ctrl+M," || keysOf(pickKeys({}, "mic", "Ctrl+Shift+F9")) !== "Ctrl+Shift+F10,,Ctrl+Shift+F11,Ctrl+Shift+F9") throw new Error("keys another action has move over");
if (keysOf(pickKeys({}, "mic", "Ctrl+Shift+F8")) !== keysOf({})) throw new Error("its own keys again change nothing");
console.log("hotkeys ok");

// A monitor back under a new endpoint id is adopted by its saved entry (correction and all); a
// device that is already saved is not stolen; nothing moved returns the same array.
const savedOutputs = [{ id: "wasapi:{old}", name: "Odyssey G65B (NVIDIA High Definition Audio)", correction: { name: "x", preset: FLAT } }, { id: "wasapi:{a}", name: "Headphones (Arctis)" }];
const listed = [{ id: "wasapi:{new}", name: "Odyssey G65B (NVIDIA High Definition Audio)", channels: 2, sampleRate: 48000 }, { id: "wasapi:{a}", name: "Headphones (Arctis)", channels: 2, sampleRate: 48000 }];
const adopted = adoptRenamed(savedOutputs, listed);
if (adopted[0].id !== "wasapi:{new}" || adopted[0].correction?.name !== "x" || adopted[1].id !== "wasapi:{a}") throw new Error(`adoption: ${JSON.stringify(adopted)}`);
if (adoptRenamed(adopted, listed) !== adopted) throw new Error("nothing moved should return the same array");
if (adoptRenamed([{ id: "wasapi:{gone}", name: "Headphones (Arctis)" }, savedOutputs[1]], listed)[0].id !== "wasapi:{gone}") throw new Error("a saved device must not be stolen by another entry");
// Windows' re-detection counter ("7-" -> "8-") is the same device; a different device is not.
if (!sameDevice("Microphone (7- Arctis Nova Pro Wireless)", "Microphone (8- Arctis Nova Pro Wireless)") || !sameDevice("Microphone (Arctis Nova Pro Wireless)", "Microphone (2- Arctis Nova Pro Wireless)")) throw new Error("counter should not matter");
if (sameDevice("Microphone (8- Arctis Nova Pro Wireless)", "Headphones (8- Arctis Nova Pro Wireless)")) throw new Error("mic is not headphones");
const counted = adoptRenamed([{ id: "wasapi:{7}", name: "Headphones (7- Arctis Nova Pro Wireless)" }], [{ id: "wasapi:{8}", name: "Headphones (8- Arctis Nova Pro Wireless)", channels: 2, sampleRate: 48000 }]);
if (counted[0].id !== "wasapi:{8}" || counted[0].name !== "Headphones (8- Arctis Nova Pro Wireless)") throw new Error(`counter adoption: ${JSON.stringify(counted)}`);
// A monitor goes by its own name, not its graphics driver's; everything else by the bracketed part,
// because Windows translates the part before it ("Speakers", "Hoparlör").
for (const [full, short] of [
  ["Odyssey G65B (NVIDIA High Definition Audio)", "Odyssey G65B"],
  ["DELL U2720Q (2- AMD High Definition Audio Device)", "DELL U2720Q"],
  ["LG TV (Intel(R) Display Audio)", "LG TV"],
  ["Headphones (8- Arctis Nova Pro Wireless)", "Arctis Nova Pro Wireless"],
  ["Hoparlör (Realtek(R) Audio)", "Realtek Audio"],
  // Vendor and "Gaming Headset" go when a model is left, and stay when it isn't.
  ["Headset Earphone (Logitech G535 Gaming Headset)", "G535"],
  ["Headset Earphone (3- Logitech PRO X Wireless Gaming Headset)", "PRO X Wireless"],
  ["Microphone (Logitech BRIO)", "BRIO"],
  ["Headphones (SteelSeries Arctis 7)", "Arctis 7"],
  ["Headset (Logitech Wireless Gaming Headset)", "Logitech Wireless Gaming Headset"],
  ["Speakers (Focusrite USB Audio)", "Focusrite USB Audio"],
  ["Microphone (NVIDIA Broadcast)", "NVIDIA Broadcast"],
  ["Unknown device", "Unknown device"],
]) if (shortName(full) !== short) throw new Error(`shortName("${full}") = "${shortName(full)}"`);
// Two that would read the same keep the part that tells them apart; the device itself in the list is no clash.
const twins = [{ name: "Speakers (Realtek(R) Audio)" }, { name: "Realtek Digital Output (Realtek(R) Audio)" }, { name: "Headphones (Arctis 7)" }];
if (twins.map((d) => shortName(d.name, twins)).join() !== "Speakers (Realtek Audio),Realtek Digital Output (Realtek Audio),Arctis 7") throw new Error(`twins: ${twins.map((d) => shortName(d.name, twins))}`);
// The mic in use: the first one that is there, the pinned one before the order, a switched-off headset's
// mic skipped although Windows still lists it, and the preferred one (so it is retried) when none is there.
const arctisMic = { id: "a", name: "Microphone (7- Arctis Nova Pro Wireless)" };
const laptopMic = { id: "r", name: "Microphone Array (Realtek(R) Audio)" };
const there = (...d: { id: string; name: string }[]) => d.map((x) => ({ ...x, channels: 1, sampleRate: 48000 }));
const set2 = { list: [arctisMic, laptopMic], chosen: null as string | null, autoSwitch: true };
for (const [what, got, want] of [
  ["first in the order", pickMic(set2, there(arctisMic, laptopMic), null), "a"],
  ["next when unplugged", pickMic(set2, there(laptopMic), null), "r"],
  ["next when the headset is off", pickMic(set2, there(arctisMic, laptopMic), "Arctis Nova Pro"), "r"],
  ["pinned beats the order", pickMic({ ...set2, chosen: "r" }, there(arctisMic, laptopMic), null), "r"],
  ["pinned and gone falls back", pickMic({ ...set2, chosen: "r" }, there(arctisMic), null), "a"],
  ["no switching: only the first", pickMic({ ...set2, autoSwitch: false }, there(laptopMic), null), "a"],
  ["none there: the preferred one", pickMic(set2, [], null), "a"],
  ["a pin on a removed mic is ignored", pickMic({ ...set2, chosen: "x" }, there(arctisMic), null), "a"],
  ["no mics", pickMic({ ...set2, list: [] }, there(arctisMic), null), null],
] as const) if (got !== want) throw new Error(`pickMic, ${what}: ${got}`);
// Settings from before the list had one mic. Strength 0 was forced by NVIDIA Broadcast, it wasn't a choice.
const oneMic = migrateMic({ device: "a", deviceName: arctisMic.name, on: true, strength: 0.4 });
if (JSON.stringify(oneMic.list) !== JSON.stringify([arctisMic]) || oneMic.strength !== 0.4 || !oneMic.on || "device" in oneMic) throw new Error(`migrateMic: ${JSON.stringify(oneMic)}`);
if (migrateMic({ device: "n", deviceName: "Microphone (NVIDIA Broadcast)", strength: 0 }).strength !== 1 || migrateMic({ device: null }).list!.length) throw new Error("migrateMic: Broadcast, and no mic picked");
// Discord pinned to Media, with the Game device picked in its own settings (2026-12-21).
const [game, media] = [{ deviceId: "game" }, { deviceId: "media" }];
const stray = (...playing: string[][]) => straysInto("Discord", [...playing.map((on) => ({ name: "Discord", playing: on })), { name: "Steam", playing: ["game"] }], [game, media], media);
if (stray([], ["game"]) !== game) throw new Error("an app playing into another channel is noticed");
if (stray([]) || stray(["media"]) || stray(["game"], ["media"]) || stray(["headphones"])) throw new Error("silent, at home, on both, or on a real device: nothing to say");
// Issue #151: an app that Windows sends to an output of its own plays in no channel.
{
  const app = (name: string, device: string | null, ...playing: string[]) => ({ name, device, playing });
  const past = (...apps: ReturnType<typeof app>[]) => playsPast("Game", apps, ["main", "media"], ["main", "media", "speakers"]);
  if (past(app("Game", null), app("Game", "speakers")) !== "speakers") throw new Error("sent to the speakers, one of its processes is enough");
  if (past(app("Game", "media")) || past(app("Game", null, "speakers")) || past(app("Other", "speakers"))) throw new Error("in a channel, with no setting, or another app");
  if (past(app("Game", "unplugged"))) throw new Error("Windows plays an app sent to a device that is gone on the default");
  if (past(app("Game", "speakers", "main"))) throw new Error("it is seen playing into us, whatever the setting says");
  const seems = (...apps: ReturnType<typeof app>[]) => seemsPast("Game", apps, ["main", "media"]);
  if (seems(app("Game", null, "speakers")) !== "speakers" || seems(app("Game", null)) || seems(app("Game", null, "speakers"), app("Game", null, "media"))) throw new Error("only one with no sound in us");
}
// Troubleshoot (issue #153): what counts as wrong.
{
  const device = (id: string, name: string, spatial = false) => ({ id, name, channels: 2, sampleRate: 48000, spatial });
  const asked: Asked = { listed: true, calls: "fx", volumes: { fx: { muted: false, level: 1 }, phones: { muted: false, level: 0.8 } }, apps: [], recording: [], unreadable: 0, level: "fine", voice: "heard" };
  const well: Facts = {
    devices: [device("fx", "EarMixer (FxSound Audio Enhancer)", true), device("phones", "Headphones"), device("tv", "TV")],
    mics: [device("ours", "EarMixer Mic (VB-Audio Virtual Cable)"), device("desk", "Desk mic")],
    virtual: "fx", channels: [{ key: "main", label: "Game", deviceId: "fx", muted: false, volume: 1, pull: 0 }], outputs: ["phones", "tv"], output: "phones", nameOf: (id) => id,
    status: { state: "running", output: "phones" }, refused: {}, outputOff: false, defaultId: "fx", disabled: [], bypass: false,
    mic: { on: true, cable: true, name: "Desk mic", off: false, error: null, muted: false }, asked,
  };
  const app = (over: Partial<AudioApp> = {}): AudioApp => ({ pid: 1, name: "App", path: "", device: null, playing: [], muted: [], ...over });
  const is = (what: string, change: Partial<Facts>, want: string) => {
    const got = findings({ ...well, ...change }).map((k) => `${k.kind} ${k.id}${k.alert ? "!" : ""}`).join();
    if (got !== want) throw new Error(`${what}: "${got}", expected "${want}"`);
  };
  const ask = (change: Partial<Asked>) => ({ asked: { ...asked, ...change } });
  is("all well", {}, "");
  is("nothing read yet", { asked: undefined, defaultId: undefined, disabled: undefined }, "");
  is("not installed", { virtual: null, channels: [], defaultId: "tv" }, "fix device!");
  is("switched off in Windows", { virtual: null, channels: [], disabled: [{ id: "fx", name: "EarMixer (FxSound Audio Enhancer)" }] }, "fix disabled:fx!");
  is("Windows didn't say which", { virtual: null, channels: [], disabled: null }, "unknown device!");
  is("stopped: where Windows plays is its own business", { status: { state: "stopped" }, defaultId: "tv", asked: undefined }, "fix stopped!");
  is("no output", { outputs: [], output: null, status: { state: "stopped" } }, "fix no-output");
  is("headset off is no fault", { outputOff: true, status: { state: "reconnecting", error: "off" } }, "fix headset-off");
  is("nothing opens", { status: { state: "reconnecting", error: "why" }, refused: { phones: { name: "Headphones", error: "why" } } }, "fix refused:phones!");
  is("another default", { defaultId: "tv" }, "fix default!");
  is("the default not read", { defaultId: null }, "unknown default");
  is("outputs not listed", ask({ listed: false }), "unknown devices");
  is("a channel's device switched off", { disabled: [{ id: "m", name: "EarMixer Media (FxSound Audio Enhancer)" }, { id: "x", name: "Speakers (FxSound Audio Enhancer)" }] }, "ask disabled:m");
  is("calls elsewhere", ask({ calls: "tv" }), "ask calls");
  is("calls not read", ask({ calls: null }), "unknown calls");
  is("muted output before what plays past", { ...ask({ volumes: { ...asked.volumes, phones: { muted: true, level: 1 } }, apps: [app({ device: "tv" })] }) }, "fix volume:phones,fix past:App");
  is("at 0", ask({ volumes: { ...asked.volumes, phones: { muted: false, level: 0 } } }), "fix volume:phones");
  is("volume not read", ask({ volumes: { fx: asked.volumes.fx, phones: null } }), "unknown volume:phones");
  is("picked its own output", ask({ apps: [app({ playing: ["tv"] })] }), "ask past:App");
  is("calls play there anyway", ask({ calls: "tv", apps: [app({ playing: ["tv"] })] }), "ask calls");
  is("muted where it plays", ask({ apps: [app({ playing: ["fx"], muted: ["fx"] })] }), "fix app-muted:App");
  is("muted where it doesn't play", ask({ apps: [app({ playing: ["fx"], muted: ["tv"] })] }), "");
  is("no list of apps", ask({ apps: null, unreadable: 2 }), "unknown apps,unknown unreadable");
  is("the Output at 0", ask({ volumes: { ...asked.volumes, fx: { muted: false, level: 0 } } }), "fix volume:fx");
  is("mixer", { ...ask({ volumes: { ...asked.volumes, fx: { muted: true, level: 1 } } }), channels: [{ ...well.channels[0], pull: 1 }], bypass: true }, "fix volume:fx,fix balance,fix eq-off");
  is("a muted channel", { channels: [{ ...well.channels[0], muted: true, pull: 1 }] }, "fix muted:main");
  is("spatial twice", { devices: well.devices.map((d) => ({ ...d, spatial: d.id !== "tv" })) }, "fix spatial-twice!");
  is("spatial only on the output", { devices: well.devices.map((d) => ({ ...d, spatial: d.id === "phones" })) }, "fix spatial-output");
  is("too loud", ask({ level: { db: 3, channel: "main" } }), "fix level");
  is("meters not read", ask({ level: null }), "unknown level");
  is("mic off, the rest of it unasked", { ...ask({ voice: "skipped", recording: [app({ playing: ["desk"] })] }), mic: { ...well.mic, on: false } }, "ask mic-off");
  is("no cable", { mic: { ...well.mic, on: false, cable: false } }, "ask mic-cable");
  is("mic fails", { mic: { ...well.mic, error: "gone" } }, "fix mic-error!");
  is("silent mic, another one recorded", ask({ voice: "silent", recording: [app({ playing: ["desk"] })] }), "fix mic-silent,ask records:App");
  is("records from ours", ask({ recording: [app({ playing: ["ours"] })] }), "");
  is("mic not read", ask({ voice: null, recording: null }), "unknown mic-silent,unknown recording");
  const checked = (change: Partial<Facts>) => (["reach", "hear", "direction", "mic"] as const).filter((area) => restOf(area, { ...well, ...change }).checked).join();
  if (checked({}) !== "reach,hear,direction,mic" || checked(ask({ level: "quiet", voice: "skipped" })) !== "reach,hear" || checked({ virtual: null, status: { state: "stopped" } }) !== "hear,mic") throw new Error("what wasn't looked at isn't called fine");
  // The numbers behind "too loud" and "silent".
  const mix = (main: number, before: number) => ({ main, "main:before-eq": before, mixed: main, unlimited: main });
  if (levelOf([]) !== "quiet" || levelOf([mix(0, 0)]) !== "quiet" || levelOf([mix(0, 0), mix(0.5, 0.5)]) !== "fine") throw new Error("nothing played, or nothing too loud");
  const loud = levelOf([mix(0.5, 0.3), mix(2, 0.9), mix(1.5, 0.9)]);
  if (typeof loud !== "object" || loud?.channel !== "main") throw new Error("the EQ is why");
  near(loud.db, 6, "the highest peak counts");
  if (hasVoice(Array(100).fill(0.001)) || hasVoice([0.5, 0.5]) || !hasVoice([0, ...Array(6).fill(0.02)])) throw new Error("a room or a knock is no voice");
  // Every source the page can ask for has its address in the shell.
  const shell = readFileSync(new URL("../src-tauri/src/lib.rs", import.meta.url), "utf8");
  for (const game of [null, ...GAMES.map((g) => g.name)]) for (const spatial of [true, false]) for (const a of adviceFor(game, spatial)) if (a.source && !shell.includes(`"${a.source.id}" =>`)) throw new Error(`no address for ${a.source.id}`);
  if (openGame([{ name: "TslGame", path: "" }]) !== "PUBG" || openGame([{ name: "Steam", path: "C:\\Games\\Apex Legends\\steam.exe" }])) throw new Error("a game goes by its own name, not its folder's");
}
console.log("troubleshoot ok");
// Channels: Chat can be added without Media, and Windows lists devices in any order.
{
  const fx = (id: string, name: string) => ({ id, name: `${name} (FxSound Audio Enhancer)`, channels: 2, sampleRate: 48000 });
  const [main, media, chat] = [fx("1", "EarMixer"), fx("2", "EarMixer Media"), fx("3", "EarMixer Chat")];
  const keys = (...d: ReturnType<typeof fx>[]) => virtualChannels(d).map((c) => c.key).join();
  if (keys(chat, media, main) !== "main,media,chat") throw new Error(`channel order: ${keys(chat, media, main)}`);
  if (keys(chat, main) !== "main,chat") throw new Error("Chat without Media");
}
// The balance (issue #4): Game and Media against Chat. Which channels it turns down, for every set of channels there can be.
{
  const pulled = (keys: string[], b: number) => keys.filter((k) => balancePull(keys, b, k) > 0).join() || "none";
  const all = ["main", "media", "chat"];
  for (const [keys, b, want] of [
    [all, 0, "none"], [all, 0.5, "main,media"], [all, -0.5, "chat"], [all, 1, "main,media"], [all, -1, "chat"],
    [["main", "chat"], 0.5, "main"], [["main", "chat"], -0.5, "chat"],
    [["main", "media"], 0.5, "none"], [["main", "media"], -0.5, "none"],
    [["main"], 0.5, "none"],
  ] as const) {
    if (pulled([...keys], b) !== want) throw new Error(`${keys} at ${b}: ${pulled([...keys], b)}, expected ${want}`);
  }
  if (balancePull(all, 0.5, "main") !== balancePull(all, 0.5, "media")) throw new Error("Game and Media by the same amount, so their ratio stays");
  if (hasBalance(["main", "media"]) || !hasBalance(["main", "chat"]) || hasBalance(["main"])) throw new Error("a balance only with Chat");
  if (balanceLeft(all) !== "Game + Media" || balanceLeft(["main", "chat"]) !== "Game") throw new Error("the left side's name");
  near(pullDb(0), 0, "the middle turns nothing down");
  const down = (db: number) => 1 - 10 ** (-db / 40); // the pull that is `db` dB
  near(pullDb(down(6)), -6, "6 dB down");
  near(pullDb(0.5), -12.04, "half way is -12 dB");
  if (pullDb(1) !== -Infinity) throw new Error("the end is silent");
  for (const [pull, want] of [[-0.5, "Normal"], [0, "Normal"], [down(6), "6 dB quieter"], [1, "Silent"]] as const) if (pullWords(pull) !== want) throw new Error(`a side at ${pull}: "${pullWords(pull)}", expected "${want}"`);
  for (const [keys, b, want] of [
    [all, 0, "Nothing is turned down"], [all, -down(6), "Chat is 6 dB quieter"], [all, down(6), "Game and Media are 6 dB quieter"],
    [all, -1, "Chat is silent"], [all, 1, "Game and Media are silent"], [["main", "chat"], down(6), "Game is 6 dB quieter"], [["main", "chat"], 1, "Game is silent"],
    [["main", "media"], 0.5, "Nothing is turned down"],
  ] as const) {
    if (balanceWords([...keys], b) !== want) throw new Error(`${keys} at ${b}: "${balanceWords([...keys], b)}", expected "${want}"`);
  }
}

// Issue #179: a volume slider is linear in dB, and off at its left end.
{
  const same = (got: number, want: number, what: string) => { if (got !== want) throw new Error(`${what}: ${got}, not ${want}`); };
  same(sliderDb(0), METER_FLOOR_DB, "off stands at the left end");
  same(sliderVolume(METER_FLOOR_DB), 0, "the left end is off");
  same(sliderDb(1), 0, "full stands at the right end");
  same(sliderVolume(0), 1, "the right end is full");
  same(sliderVolume(5), 1, "never over full");
  near(sliderVolume(-12) ** 2, 10 ** (-12 / 20), "-12 dB is the gain the engine gets");
  same(sliderDb(0.53), -11, "a saved 0.53 is -11.0 dB and stands there");
  same(sliderDb(0.01), METER_FLOOR_DB + VOLUME_STEP_DB, "a saved -80 dB stands near the left end, not on off");
  same(sliderDb(0.999), -VOLUME_STEP_DB, "just under full can still be moved to full");
  for (let db = METER_FLOOR_DB; db <= 0; db += VOLUME_STEP_DB) same(sliderDb(sliderVolume(db)), db, "every step stands where it was put");
}
console.log("devices ok");

// Typed values: what a field shows can be typed back into it, and nonsense changes nothing.
for (const [text, want] of [["1200", 1200], ["1.2k", 1200], ["1,5 kHz", 1500], ["2.5 kHz", 2500], ["110 Hz", 110], ["\u22124.0 dB", -4], ["+3dB", 3], [".5", 0.5], ["5.", 5], ["", null], ["-", null], ["abc", null], ["1.2.3", null], ["3 dogs", null]] as const)
  if (parseValue(text) !== want) throw new Error(`parseValue(${JSON.stringify(text)}) = ${parseValue(text)}`);

// Undo: a drag is one step, two separate edits are two, a loaded preset is always its own.
{
  const sound = (n: number) => ({ presetName: `s${n}`, preset: { preampDb: n, bands: [] } });
  let steps = pushUndo([], sound(1), 1000);
  steps = pushUndo(pushUndo(steps, sound(2), 1100), sound(3), 1700); // each within a moment of the one before
  if (steps.length !== 1 || steps[0].sound.presetName !== "s1") throw new Error("a drag undoes to where it began");
  steps = pushUndo(steps, sound(4), 5000);
  steps = pushUndo(steps, sound(5), 5100, true);
  if (steps.map((s) => s.sound.presetName).join() !== "s1,s4,s5") throw new Error("separate edits");
  if (pushUndo(steps, sound(6), 5200).length !== 4) throw new Error("an edit right after a load must not swallow the load");
}

// An output taken off the list keeps its correction, rules and ear test for when it comes back, also under a new id.
{
  const headset = { id: "a", name: "Headphones (7- Arctis)", correction: { name: "Arctis", preset: FLAT }, presets: { main: "Mine" } };
  const other = { id: "b", name: "Speakers" };
  const gone = changeOutputs([headset, other], [other], []);
  if (gone.outputs.length !== 1 || gone.removed[0]?.id !== "a") throw new Error("remembers what was removed");
  const back = changeOutputs(gone.outputs, [other, { id: "c", name: "Headphones (8- Arctis)" }], gone.removed);
  if (back.outputs[1].id !== "c" || back.outputs[1].correction?.name !== "Arctis" || back.outputs[1].presets?.main !== "Mine" || back.removed.length) throw new Error("gets it back");
  if (changeOutputs([other], [], []).removed.length) throw new Error("nothing set up, nothing to remember");
  if (changeOutputs([headset, other], [other, headset], []).removed.length) throw new Error("a new order removes nothing");
  // A second device of the same name, while Windows still lists the removed one, is not that one come back.
  const second = changeOutputs([other], [other, { id: "c", name: "Headphones (8- Arctis)" }], gone.removed, ["a", "b", "c"]);
  if (second.outputs[1].correction || second.removed[0]?.id !== "a") throw new Error("another device gets nobody's correction");
  if (dropRules([headset, other], "Mine")[0].presets?.main !== undefined || dropRules([headset], "Yours")[0].presets?.main !== "Mine") throw new Error("a deleted preset takes its rules along");
}
console.log("edits ok");

// Issue #181: whose correction is it. Names as AutoEq and Windows write them.
import { homeOf, isMeasuredOn } from "./devices.ts";
import { correctionsHome } from "./store.ts";
{
  const g535 = "Headset Earphone (Logitech G535 Gaming Headset)", nova = "Headphones (7- Arctis Nova Pro Wireless)", speakers = "Speakers (Realtek(R) Audio)";
  const cases: [string, string, boolean][] = [
    ["Logitech G535 LIGHTSPEED", g535, true],
    ["Logitech G535 LIGHTSPEED", "Headset Earphone (2- G535 Wireless Gaming Headset)", true],
    ["SteelSeries Arctis Nova Pro Wireless", nova, true],
    ["Sony WH-1000XM4", "Headphones (WH-1000XM4 Stereo)", true],
    ["HyperX Cloud II Wireless", "Headset (HyperX Cloud II Wireless)", true],
    ["HyperX Cloud II Wireless", "Headset (HyperX Cloud II)", false],
    ["HyperX Cloud II", "Headset (HyperX Cloud III)", false],
    ["SteelSeries Arctis Nova Pro", nova, false],
    ["SteelSeries Arctis Nova Pro Wireless (wired)", nova, false],
    ["Logitech G533", g535, false],
    ["Razer G535", g535, false],
    ["Logitech G535 LIGHTSPEED", speakers, false],
    ["Sennheiser HD 560S", speakers, false],
    ["Logitech Gaming Headset", "Headset (USB Gaming Headset)", false],
    ["", "", false],
  ];
  for (const [correction, device, want] of cases) if (isMeasuredOn(correction, device) !== want) throw new Error(`"${correction}" on "${device}" should be ${want}`);
  const both = [{ name: g535 }, { name: speakers }];
  if (homeOf("Logitech G535 LIGHTSPEED", speakers, both) !== both[0]) throw new Error("the headset's, not the speakers'");
  if (homeOf("Logitech G535 LIGHTSPEED", g535, both) || homeOf("Sennheiser HD 560S", speakers, both) || homeOf("Logitech G535 LIGHTSPEED", nova, both) || homeOf("Logitech G535 LIGHTSPEED", "Sluchátka (Realtek(R) Audio)", both)) throw new Error("its own output, an unknown model and other headphones keep it");

  const c = (name: string, gainDb = 1, more = {}) => ({ name, preset: { preampDb: 0, bands: [{ kind: "peak" as const, fc: 1000, gainDb, q: 1 }] }, ...more });
  const out = (name: string, correction?: ReturnType<typeof c>) => ({ id: name, name, correction });
  const after = (outputs: ReturnType<typeof out>[], removed: ReturnType<typeof out>[] = []) => {
    const once = correctionsHome({ outputs, removed });
    if (correctionsHome(once) !== once) throw new Error("a second run changes nothing");
    return [...once.outputs, ...once.removed].map((o) => (o.correction ? `${o.correction.name} ${o.correction.preset.bands[0].gainDb}` : "-")).join();
  };
  const wrong = c("Logitech G535 LIGHTSPEED"), own = c("Logitech G535 LIGHTSPEED", 2);
  const is = (got: string, want: string, what: string) => { if (got !== want) throw new Error(`${what}: ${got}`); };
  is(after([out(g535), out(speakers, wrong)]), "Logitech G535 LIGHTSPEED 1,-", "the headset gets it");
  is(after([out(speakers, wrong), out(g535, own)]), "-,Logitech G535 LIGHTSPEED 2", "the headset keeps its own");
  is(after([out(speakers, wrong)], [out(g535)]), "-,Logitech G535 LIGHTSPEED 1", "a headset taken off the list");
  is(after([out(g535)], [out(speakers, wrong)]), "Logitech G535 LIGHTSPEED 1,-", "speakers taken off the list");
  is(after([out(nova), out(speakers, wrong)]), "-,Logitech G535 LIGHTSPEED 1", "no output matches: it stays");
  is(after([out(g535), out(speakers, c("Logitech G535 LIGHTSPEED", 1, { picked: true }))]), "-,Logitech G535 LIGHTSPEED 1", "picked for this output: it stays");
  is(after([out(g535), out(speakers, c("Sennheiser HD 560S"))]), "-,Sennheiser HD 560S 1", "headphones in the speaker jack");
  is(after([out(g535, own), out(nova, wrong)]), "Logitech G535 LIGHTSPEED 2,Logitech G535 LIGHTSPEED 1", "another headset keeps what it has");
}
console.log("correction's output ok");

// Ear test: ISO 226 says a typical ear needs more level in the bass at 60 phon; the staircase closes in
// on the level that sounds the same, a "same" ends a band at once, and a flat result makes a flat preset.
import { EAR_BANDS, REFERENCE_DB, answer, earPreset, startEar, typicalDb } from "./eartest.ts";
near(typicalDb(1000), 0, "1 kHz is the reference");
if (!(typicalDb(63) > 20 && typicalDb(63) < 30 && typicalDb(3150) < 0)) throw new Error(`ISO 226 at 60 phon: 63 Hz ${typicalDb(63)}, 3150 Hz ${typicalDb(3150)}`);
let ear = startEar();
if (ear.band !== 0 || ear.db !== REFERENCE_DB + typicalDb(EAR_BANDS[0])) throw new Error(`starts where a typical ear would match: ${JSON.stringify(ear)}`);
// Someone whose headset is 6 dB weak at 63 Hz: matches at typical + 6.
const truth = REFERENCE_DB + typicalDb(EAR_BANDS[0]) + 6;
for (let i = 0; i < 20 && ear.band === 0; i++) ear = answer(ear, Math.abs(ear.db - truth) < 1 ? "same" : ear.db > truth ? "louder" : "quieter");
const first = ear.points[0];
if (ear.band !== 1 || Math.abs(first.deviationDb - 6) > 1.5) throw new Error(`the staircase finds the 6 dB dip: ${JSON.stringify(first)}`);
ear = answer(ear, "same");
if (ear.band !== 2 || ear.points[1].deviationDb !== 0) throw new Error("same on the first try is no deviation");
// Always "quieter": it stops at the ceiling and says it couldn't match.
for (let i = 0; i < 30 && ear.band === 2; i++) ear = answer(ear, "quieter");
if (ear.band !== 3 || !ear.points[2].limited) throw new Error(`a band that never matches is marked: ${JSON.stringify(ear.points[2])}`);
const fix = earPreset([{ hz: 63, deviationDb: 6, limited: false }, { hz: 4000, deviationDb: -0.5, limited: false }, { hz: 8000, deviationDb: -12, limited: false }]);
if (fix.bands.length !== 2 || fix.bands[0].gainDb !== 6 || fix.bands[1].gainDb !== -6 || fix.preampDb > -5) throw new Error(`a dip is filled, a tiny one ignored, a big one capped, headroom kept: ${JSON.stringify(fix)}`);
console.log("ear ok");

// Setting the mic's compressor from the voice: the worked examples in issue #6, which replace issue #2's
// now that makeup stops at 10 dB (0.5 dB), then levels out of order, both reasons a whisper stays quiet, and the limits.
import { OVER_MS, correct, curve as micCurve, outOfOrder, overNow, percentile, quietLevel, toDb, tune, voiceLevel, volumeBelow } from "./micsetup.ts";
const close = (actual: number, expected: number, what: string) => {
  if (Math.abs(actual - expected) > 0.5) throw new Error(`${what}: got ${actual.toFixed(2)}, expected ${expected}`);
};
for (const [quiet, whisper, talk, loud, ratio, threshold, makeup, volume, outW, outN, outL] of [
  [-80, -45, -25, -12, 3.7, -39, 10, 12, -23.0, -13.2, -9.7],
  [-85, -38, -20, -8, 3.3, -40, 10, 11, -18.5, -12.9, -9.3],
  [-80, -30, -22, -14, 1.8, -33, 10, 4, -17.3, -12.9, -8.4],
  [-60, -45, -25, -10, 3.9, -25, 10, 0, -35.0, -15.6, -11.2],
  [-85, -55, -42, -30, 2.8, -40, 10, 12, -33.0, -20.1, -14.4],
]) {
  const t = tune({ quiet, whisper, talk, loud });
  const row = `${quiet}/${whisper}/${talk}/${loud}`;
  close(t.compressor.ratio, ratio, `${row} ratio`);
  close(t.compressor.thresholdDb, threshold, `${row} threshold`);
  close(t.compressor.makeupDb, makeup, `${row} makeup`);
  close(t.volumeDb, volume, `${row} volume`);
  if (t.compressor.makeupDb !== makeup || t.volumeDb !== volume) throw new Error(`${row}: makeup and volume exactly as in the issue, on the sliders' 0.5 dB steps: ${t.compressor.makeupDb}, ${t.volumeDb}`);
  close(t.out.whisper, outW, `${row} whisper out`);
  close(t.out.talk, outN, `${row} talk out`);
  close(t.out.loud, outL, `${row} raised out`);
  if (!t.compressor.on || t.compressor.attackMs !== 5 || t.compressor.releaseMs !== 120) throw new Error(`${row}: on, attack and release at their defaults: ${JSON.stringify(t.compressor)}`);
  // Rows 1 and 5 run out of makeup and volume in a quiet room; row 4's room is noisy; 2 and 3 get the whole lift.
  const why = quiet === -60 ? "noise" : row === "-80/-45/-25/-12" || row === "-85/-55/-42/-30" ? "range" : null;
  if (t.limited !== why) throw new Error(`${row}: limited by ${t.limited}, expected ${why}`);
}
// The notice on the Mic page: the loudest the voice went over full scale, kept for a while, and the volume that ends it.
if (overNow(null, 0.99, 0)) throw new Error("a voice under full scale is not over it");
const wentOver = overNow(overNow(null, 1.5, 0), 1.2, 100)!;
near(wentOver.db, 3.5, "the loudest of two peaks counts");
if (overNow(wentOver, 0.1, OVER_MS) !== wentOver || overNow(wentOver, 0.1, 100 + OVER_MS)) throw new Error("kept for OVER_MS after the last one, then forgotten");
near(volumeBelow(0, 3.5), -4.5, "down to the limiter's -1 dBFS, on the slider's steps");
near(volumeBelow(6, toDb(10 ** (2 / 20))), 3, "from where the volume is");
near(volumeBelow(-10, 6), -12, "not past the slider's end");
near(micCurve(-40, -24, 4), -40, "under the knee passes");
near(micCurve(-8, -24, 4), -20, "16 dB over becomes 4");
near(micCurve(-24, -24, 4), -24 - 0.75 * 9 / 12, "in the middle of the knee");
// Out of order: say the whisper again when it is as loud as talk, the raised voice when it is not louder.
if (outOfOrder({ quiet: -80, whisper: -27, talk: -25, loud: -12 }) !== "whisper") throw new Error("a whisper as loud as talk is repeated");
if (outOfOrder({ quiet: -80, whisper: -45, talk: -25, loud: -23 }) !== "loud") throw new Error("a raised voice no louder than talk is repeated");
if (outOfOrder({ quiet: -80, whisper: -45, talk: -25, loud: -12 }) !== null) throw new Error("levels in order pass");
// Limits: a whisper as loud as a shout still gets 1.5:1, a huge spread at most 8:1; makeup and volume cap the
// gain at 22 dB (10 + 12), a room louder than -50 dBFS gets none, and the threshold stays between -40 and -6.
const narrow = tune({ quiet: -90, whisper: -20, talk: -16, loud: -12 });
if (narrow.compressor.ratio !== 1.5) throw new Error(`ratio floor: ${narrow.compressor.ratio}`);
const wide = tune({ quiet: -100, whisper: -90, talk: -50, loud: -2 });
if (wide.compressor.ratio !== 8 || wide.gainMaxDb !== 22 || wide.compressor.thresholdDb !== -40) throw new Error(`ratio ceiling, gain ceiling, threshold floor: ${JSON.stringify(wide)}`);
if (wide.compressor.makeupDb !== 10 || wide.volumeDb !== 12 || wide.limited !== "range") throw new Error(`makeup and volume at the ends of their sliders, and it says why: ${JSON.stringify(wide)}`);
const loudRoom = tune({ quiet: -45, whisper: -30, talk: -15, loud: -3 });
if (loudRoom.gainMaxDb !== 0 || loudRoom.compressor.makeupDb !== 0 || loudRoom.volumeDb !== 0 || loudRoom.limited !== "noise") throw new Error(`no lift in a loud room: ${JSON.stringify(loudRoom)}`);
if (loudRoom.compressor.thresholdDb > -6) throw new Error(`threshold ceiling: ${loudRoom.compressor.thresholdDb}`);
// Noise lifted never passes -50 dBFS.
for (const quiet of [-90, -70, -60, -55]) {
  const t = tune({ quiet, whisper: -45, talk: -30, loud: -15 });
  if (quiet + t.compressor.makeupDb + t.volumeDb > -50 + 0.25) throw new Error(`${quiet}: noise lifted to ${quiet + t.compressor.makeupDb + t.volumeDb}`);
}
// Measuring: the silence's 90th percentile, a voice's 80th of what stands 6 dB over it, too little voice is nobody.
near(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9), 9, "nearest-rank percentile");
near(quietLevel([-80, -79, -81, -60, -80, -80, -80, -80, -80, -80]), -79, "one click doesn't make the room loud");
near(voiceLevel([...Array(20).fill(-80), ...Array.from({ length: 10 }, (_, i) => -30 + i)], -80)!, -23, "voice only: the 8th of 10");
if (voiceLevel([...Array(30).fill(-80), ...Array(9).fill(-40)], -80) !== null) throw new Error("nine samples of voice are not enough");
// The check step: inside -18 to -6 nothing moves; too quiet moves up by at most 6 dB, makeup first up to 10,
// never past the gain allowed, never past 10 dB of makeup and 12 of volume.
if (correct({ makeupDb: 8, volumeDb: 0, gainMaxDb: 22 }, -12) !== null) throw new Error("talk in range is left alone");
const up = correct({ makeupDb: 8, volumeDb: 0, gainMaxDb: 22 }, -25)!;
if (up.makeupDb !== 10 || up.volumeDb !== 4) throw new Error(`6 dB up, makeup first: ${JSON.stringify(up)}`);
const capped = correct({ makeupDb: 10, volumeDb: 8, gainMaxDb: 20 }, -25)!;
if (capped.makeupDb + capped.volumeDb !== 20) throw new Error(`not past the noise's limit: ${JSON.stringify(capped)}`);
const full = correct({ makeupDb: 10, volumeDb: 12, gainMaxDb: 22 }, -30)!;
if (full.makeupDb !== 10 || full.volumeDb !== 12) throw new Error(`no more than 10 dB of makeup and 12 of volume: ${JSON.stringify(full)}`);
const down = correct({ makeupDb: 3, volumeDb: 0, gainMaxDb: 22 }, -2)!;
if (down.makeupDb !== 0 || down.volumeDb !== -3) throw new Error(`too loud comes down 6 dB, into the volume once makeup is 0: ${JSON.stringify(down)}`);
console.log("mic setup ok");

// Device icons (issue #3): a guess from the whole Windows name, first match wins; the sidebar's row keeps the
// saved order, shows up to four, and from five on three and a "+N" with the one in use always among them.
import { fitLabels, guessIcon, iconOf, railItems } from "./deviceicons.ts";
for (const [name, kind, icon] of [
  ["Microphone (Logitech BRIO)", "mic", "webcam"],
  ["Headphones (AirPods Pro)", "output", "earbuds"],
  ["Headset Earphone (Galaxy Buds2)", "output", "earbuds"],
  ["Headphones (Arctis Nova Pro Wireless)", "output", "headset"],
  ["Microphone (7- Arctis Nova Pro Wireless)", "mic", "headset"],
  ["Headphones (Realtek(R) Audio)", "output", "headphones"],
  ["Sluchátka (Realtek(R) Audio)", "output", "headphones"],
  ["SOUNDBAR (Samsung HW-Q60)", "output", "soundbar"],
  ["Odyssey G65B (NVIDIA High Definition Audio)", "output", "monitor"],
  ["Line (Focusrite USB Audio)", "mic", "interface"],
  ["Speakers (Realtek(R) Audio)", "output", "speakers"],
  ["Microphone Array (Realtek(R) Audio)", "mic", "deskmic"],
] as const) {
  if (guessIcon(name, kind) !== icon) throw new Error(`${name}: ${guessIcon(name, kind)}, expected ${icon}`);
}
if (iconOf({ name: "Speakers (Realtek(R) Audio)", icon: "laptop" }, "output") !== "laptop") throw new Error("a picked icon wins over the guess");
if (iconOf({ name: "Speakers (Realtek(R) Audio)", icon: "toaster" }, "output") !== "speakers") throw new Error("an unknown saved icon counts as none");
const devs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `d${i + 1}` }));
const ids = (r: { shown: { id: string }[]; more: number }) => `${r.shown.map((d) => d.id).join(",")}+${r.more}`;
for (const [n, active, want] of [
  [1, "d1", "d1+0"],
  [4, "d4", "d1,d2,d3,d4+0"],
  [5, "d2", "d1,d2,d3+2"],
  [6, "d5", "d1,d2,d5+3"],
  [6, null, "d1,d2,d3+3"],
] as const) {
  if (ids(railItems(devs(n), active)) !== want) throw new Error(`${n} devices, ${active} in use: ${ids(railItems(devs(n), active))}, expected ${want}`);
}
// Preset labels on a device's row: all when they fit, else what leaves room for "+N", never none.
for (const [widths, room, want] of [[[50, 50], 112, 2], [[50, 50], 111, 1], [[50, 50, 50], 140, 2], [[50, 50, 50], 139, 1], [[130], 40, 1]] as const)
  if (fitLabels([...widths], room) !== want) throw new Error(`fitLabels(${widths}, ${room}) = ${fitLabels([...widths], room)}`);
// The quick controls show two at most (issue #45).
for (const [n, active, want] of [
  [1, "d1", "d1+0"],
  [2, "d2", "d1,d2+0"],
  [3, "d1", "d1,d2+1"],
  [3, "d3", "d1,d3+1"],
  [8, "d7", "d1,d7+6"],
  [8, null, "d1,d2+6"],
] as const) {
  if (ids(railItems(devs(n), active, 2, 2)) !== want) throw new Error(`quick controls, ${n} devices, ${active} in use: ${ids(railItems(devs(n), active, 2, 2))}, expected ${want}`);
}
// The icon stays with a device Windows gives a new id, and comes back with a removed output.
const reId = adoptRenamed([{ id: "old", name: "Headphones (7- Arctis Nova Pro Wireless)", icon: "speaker" as const }], [{ id: "new", name: "Headphones (8- Arctis Nova Pro Wireless)", channels: 2, sampleRate: 48000 }]);
if (reId[0].id !== "new" || reId[0].icon !== "speaker") throw new Error(`icon after a new id: ${JSON.stringify(reId)}`);
const iconed = { id: "a", name: "Speakers (Realtek(R) Audio)", icon: "laptop" as const };
const dropped = changeOutputs([iconed], [], []);
const back = changeOutputs([], [{ id: "a2", name: "Speakers (Realtek(R) Audio)" }], dropped.removed);
if (back.outputs[0].icon !== "laptop") throw new Error(`a removed output keeps its icon: ${JSON.stringify(back)}`);
console.log("device icons ok");

// Settings from before the balance was always Chat: a balance meant for Media goes back to the middle.
import { dropBalanceWith } from "./store.ts";
{
  const media = dropBalanceWith({ balance: 0.4, balanceWith: "media", running: true });
  if (media.balance !== 0 || "balanceWith" in media || !media.running) throw new Error(`"media": ${JSON.stringify(media)}`);
  const chat = dropBalanceWith({ balance: 0.4, balanceWith: "chat" });
  if (chat.balance !== 0.4 || "balanceWith" in chat) throw new Error(`"chat": ${JSON.stringify(chat)}`);
  const none = dropBalanceWith({ balance: -0.3 });
  if (none.balance !== -0.3) throw new Error(`no field: ${JSON.stringify(none)}`);
}
console.log("balance ok");

// Settings saved while the compressor's ranges were wider come in clamped, the mic's and a channel's; a channel without one stays without.
import { loadCompressors } from "./store.ts";
{
  const wild = { ...DEFAULT_COMPRESSOR, on: true, thresholdDb: -48, ratio: 1000, makeupDb: 24 };
  const tamed = { ...wild, thresholdDb: -40, ratio: 10, makeupDb: 10 };
  const before = { mic: { compressor: wild, strength: 0.5 }, channels: { main: { volume: 1, compressor: wild }, chat: { volume: 0.5 } } as Record<string, { volume: number; compressor?: typeof wild }> };
  const loaded = loadCompressors(before);
  if (JSON.stringify(loaded.mic.compressor) !== JSON.stringify(tamed) || loaded.mic.strength !== 0.5) throw new Error(`the mic's compressor: ${JSON.stringify(loaded.mic)}`);
  if (JSON.stringify(loaded.channels.main.compressor) !== JSON.stringify(tamed) || "compressor" in loaded.channels.chat) throw new Error(`the channels: ${JSON.stringify(loaded.channels)}`);
}
console.log("compressor ranges ok");

// Issue #22: "Soften loud sounds" sets the threshold and ratio together. The table in the issue, every step reads
// back as itself, a pair off the steps is "Custom" on the step that turns -6 dBFS down most alike, and the mic's
// pair from the voice setup is "Your voice".
import { SOFTEN_STEPS, curve as softCurve, soften, softenAt, softenLabel } from "./micsetup.ts";
{
  for (const [a, thresholdDb, ratio] of [[0, -18, 1], [0.25, -21, 1.8], [0.5, -24, 2.5], [1, -30, 4]]) {
    if (JSON.stringify(soften(a)) !== JSON.stringify({ thresholdDb, ratio })) throw new Error(`soften(${a}): ${JSON.stringify(soften(a))}`);
  }
  if (SOFTEN_STEPS.length !== 21 || SOFTEN_STEPS[1] !== 0.05) throw new Error(`steps of 5 %: ${SOFTEN_STEPS}`);
  for (const a of SOFTEN_STEPS) {
    const at = softenAt(soften(a));
    if (!at.exact || at.a !== a) throw new Error(`step ${a} reads back as ${JSON.stringify(at)}`);
    if (softenLabel(soften(a)) !== (a === 0 ? "Off" : `${Math.round(a * 100)} %`)) throw new Error(`step ${a} reads ${softenLabel(soften(a))}`);
  }
  if (DEFAULT_COMPRESSOR.thresholdDb !== soften(0.5).thresholdDb || DEFAULT_COMPRESSOR.ratio !== soften(0.5).ratio || softenLabel(DEFAULT_COMPRESSOR) !== "50 %") throw new Error("the default is 50 %");
  const odd = { thresholdDb: -15, ratio: 3 };
  const at = softenAt(odd);
  const off = (a: number) => Math.abs(softCurve(-6, soften(a).thresholdDb, soften(a).ratio) - softCurve(-6, -15, 3));
  if (at.exact || softenLabel(odd) !== "Custom" || SOFTEN_STEPS.some((a) => off(a) < off(at.a))) throw new Error(`15 dB at 3:1: ${JSON.stringify(at)}`);
  if (SOFTEN_STEPS.some((a) => a < at.a && off(a) === off(at.a))) throw new Error("a tie goes to the lower step");
  if (softenLabel(odd, odd) !== "Your voice" || softenLabel(soften(0.5), odd) !== "50 %" || softenLabel(odd, { thresholdDb: -15, ratio: 3.1 }) !== "Custom") throw new Error("Your voice only for its own pair");
}
console.log("soften ok");

// Issue #22: a saved compressor that is off with exactly the old defaults loads with the new ones, the mic's and a
// channel's; one that is on, or off with anything changed, keeps its numbers.
{
  const old = { on: false, thresholdDb: -24, ratio: 4, attackMs: 5, releaseMs: 120, makeupDb: 6 };
  const reordered = { makeupDb: 6, releaseMs: 120, attackMs: 5, ratio: 4, thresholdDb: -24, on: false };
  const loaded = loadCompressors({ mic: { compressor: old }, channels: { main: { compressor: reordered }, chat: { compressor: { ...old, on: true } }, media: { compressor: { ...old, makeupDb: 7 } } } });
  if (JSON.stringify(loaded.mic.compressor) !== JSON.stringify(DEFAULT_COMPRESSOR) || JSON.stringify(loaded.channels.main.compressor) !== JSON.stringify(DEFAULT_COMPRESSOR)) throw new Error(`old defaults, off: ${JSON.stringify(loaded)}`);
  if (JSON.stringify(loaded.channels.chat.compressor) !== JSON.stringify({ ...old, on: true }) || softenLabel(loaded.channels.chat.compressor!) !== "Custom") throw new Error(`on, it sounds as it did: ${JSON.stringify(loaded.channels.chat)}`);
  if (loaded.channels.media.compressor!.makeupDb !== 7 || loaded.channels.media.compressor!.ratio !== 4) throw new Error(`off but changed: ${JSON.stringify(loaded.channels.media)}`);
  if (JSON.stringify(DEFAULT_COMPRESSOR) !== JSON.stringify({ on: false, thresholdDb: -24, ratio: 2.5, attackMs: 5, releaseMs: 120, makeupDb: 5 })) throw new Error(`the new defaults: ${JSON.stringify(DEFAULT_COMPRESSOR)}`);
  // Settings from before the voice pair was saved load without it.
  if ("voice" in migrateMic({ list: [], on: true, compressor: old })) throw new Error("no voice pair made up");
}
console.log("compressor defaults ok");

// "Test mic" always starts off (issue #11): a saved `monitor` is dropped, the rest of the mic stays.
{
  const was = migrateMic({ list: [{ id: "a", name: "Mic" }], on: true, strength: 0.4, monitor: true, autoSwitch: false });
  // Issue #71: noise removal at 0 becomes the switch off, and the EQ's preamp moves into the mic volume, inside its range.
  const quiet = migrateMic({ list: [], strength: 0, volumeDb: 2, eq: { preampDb: -3.2, bands: [] } });
  if (quiet.denoise !== false || quiet.strength !== 1 || quiet.volumeDb !== -1.2 || quiet.eq?.preampDb !== 0) throw new Error(`mic preamp and noise switch: ${JSON.stringify(quiet)}`);
  // Issue #93: a curve from before the mic had presets is unsaved, so the first preset loaded keeps it. Issue #94: the pitch's range.
  const tuned = migrateMic({ list: [], eq: { preampDb: 0, bands: [{ kind: "peak", fc: 3000, gainDb: 3, q: 1 }] }, pitch: { on: true, cents: -300 } }) as SavedMic;
  if (tuned.presetName !== "Flat (edited)" || quiet.presetName !== "Flat" || migrateMic({ ...tuned, presetName: "Mine" }).presetName !== "Mine") throw new Error("migrateMic: the preset's name");
  const kept = loadOver(micSound(tuned), [], { presetName: "Agent", preset: FLAT, agent: true }, () => null, true).drafts;
  if (kept[0]?.presetName !== "Flat (edited)" || kept[0].preset !== tuned.eq) throw new Error("the mic's curve is kept");
  if (JSON.stringify(withMicSound(tuned, micSound(tuned))) !== JSON.stringify(tuned)) throw new Error("the mic's sound goes back as it was");
  if (tuned.pitch.cents !== -100 || !tuned.pitch.on || migrateMic({ list: [], pitch: { on: false, cents: 120 } }).pitch!.cents !== 100 || migrateMic({ list: [], pitch: { on: false, cents: -30 } }).pitch!.cents !== -30) throw new Error("migrateMic: the pitch's range");
  for (const { name, preset } of MIC_BUILTIN) if (preset.preampDb !== 0 || !reservedName(name, MIC_BUILTIN) || reservedName(name)) throw new Error(`the mic's built-in ${name}`);
  if (JSON.stringify(migrateMic(quiet)) !== JSON.stringify(quiet)) throw new Error("the mic migrates once");
  if (migrateMic({ list: [], volumeDb: -10, eq: { preampDb: -6, bands: [] } }).volumeDb !== -12) throw new Error("the moved preamp stays in the volume's range");
  if ("monitor" in was || "autoSwitch" in was || !was.on || was.strength !== 0.4 || was.list?.length !== 1) throw new Error(`monitor dropped: ${JSON.stringify(was)}`);
  // Issue #100: settings from the version with voice effects load through an import too, without them and with the rest as it was.
  const plain = importSettings(JSON.stringify({ app: "EarMixer", settings: { mic: { ...was, pitch: { on: true, cents: -80 }, library: [{ name: "Mine", preset: tuned.eq }] } } }));
  const effects = importSettings(JSON.stringify({ app: "EarMixer", settings: { mic: { ...plain.mic, effect: "robot", effectApps: [{ exe: "discord.exe", name: "Discord" }] } } }));
  if (JSON.stringify(effects) !== JSON.stringify(plain) || effects.mic.pitch.cents !== -80 || effects.mic.library.length !== 1) throw new Error(`voice effects dropped: ${JSON.stringify(effects.mic)}`);
}
console.log("mic test ok");

// The PSense presets are retired (issue #18): a channel keeps the curve as an unsaved one, the rules that load
// them go, a preset of one's own with the name stays untouched, and a second load changes nothing.
import { dropRetired } from "./store.ts";
import { BUILTIN } from "./builtin.ts";
{
  const curve = { preampDb: -4.5, bands: [{ kind: "peak" as const, fc: 62, gainDb: 4.5, q: 1.41 }] };
  const before = {
    channels: { main: { volume: 1, muted: false, presetName: "PSense Game", preset: curve }, media: { volume: 1, muted: false, presetName: "PSense Media (edited)", preset: curve }, chat: { volume: 1, muted: false, presetName: "Footsteps", preset: FLAT } },
    held: { main: [{ app: "game.exe", preset: "PSense Game", before: { presetName: "PSense Media", preset: curve } }] },
    outputs: [{ id: "a", name: "Arctis", presets: { main: "PSense Game", chat: "Footsteps" } }],
    removed: [{ id: "b", name: "Speakers", presets: { media: "PSense Media" } }],
    appPresets: { "game.exe": "PSense Game", "music.exe": "Late night" },
    library: [],
  };
  const after = dropRetired(before);
  const ch = after.channels;
  if (ch.main.presetName !== "PSense Game (edited)" || ch.main.preset !== curve) throw new Error(`a channel on PSense keeps its curve, unsaved: ${JSON.stringify(ch.main)}`);
  if (ch.media.presetName !== "PSense Media (edited)" || ch.chat.presetName !== "Footsteps") throw new Error(`edited and other channels stay: ${JSON.stringify(ch)}`);
  if (after.held.main[0].preset !== "PSense Game" || after.held.main[0].before.presetName !== "PSense Media (edited)") throw new Error(`held: ${JSON.stringify(after.held)}`);
  if (JSON.stringify(after.outputs[0].presets) !== '{"chat":"Footsteps"}' || JSON.stringify(after.removed[0].presets) !== "{}") throw new Error(`output rules: ${JSON.stringify([after.outputs, after.removed])}`);
  if (JSON.stringify(after.appPresets) !== '{"music.exe":"Late night"}') throw new Error(`app rules: ${JSON.stringify(after.appPresets)}`);
  if (JSON.stringify(dropRetired(after)) !== JSON.stringify(after)) throw new Error("a second load changes nothing");
  // Their own preset called "PSense Game": nothing about it changes; "PSense Media" is still retired.
  const own = dropRetired({ ...before, library: [{ name: "PSense Game", preset: curve }] });
  if (own.channels.main.presetName !== "PSense Game" || own.outputs[0].presets.main !== "PSense Game" || own.appPresets["game.exe"] !== "PSense Game" || own.held.main[0].before.presetName !== "PSense Media (edited)") throw new Error(`their own preset stays: ${JSON.stringify(own)}`);
  if (BUILTIN.map((n) => n.name).join() !== "Game Footsteps,Game Escape from Tarkov,Game Apex, Siege, ARC Raiders,Game PUBG,Game Arena Breakout,Game Delta Force,Media Bass boost,Media Late night,Chat Voice clarity") throw new Error(`built in: ${BUILTIN.map((n) => n.name)}`);
}
console.log("retired presets ok");

// Issue #137: the game presets are built in, and Footsteps has a new curve. Presets of one's own with those names, and whoever used them.
import { meetBuiltins } from "./store.ts";
import { OLD_FOOTSTEPS } from "./builtin.ts";
{
  for (const { name, preset } of BUILTIN) if (Math.abs(peakDb(preset)) > 0.35) throw new Error(`${name}'s preamp cancels its loudest point: ${peakDb(preset)}`);
  const builtIn = (name: string) => BUILTIN.find((b) => b.name === name)!;
  const [apex, footsteps] = [builtIn("Game Apex, Siege, ARC Raiders"), builtIn("Game Footsteps")];
  const mine = { preampDb: 0, bands: [{ kind: "peak" as const, fc: 900, gainDb: 2, q: 1 }] };
  const soft = { on: true, thresholdDb: -30, ratio: 4, attackMs: 5, releaseMs: 120, makeupDb: 10 };
  // The same preset with its fields in another order, as an import and the sliders write it.
  const twin = { compressor: Object.fromEntries(Object.entries(apex.compressor!).reverse()) as unknown as typeof soft, preset: { bands: apex.preset.bands.map(({ q, ...b }) => ({ q, ...b })), preampDb: apex.preset.preampDb }, name: apex.name };
  const on = (presetName: string, preset: typeof mine | typeof apex.preset, compressor?: typeof soft) => ({ volume: 0.7, muted: false, presetName, preset, compressor });
  const after = meetBuiltins({
    library: [twin, { name: "game pubg", preset: mine }, { name: "Game Delta Force", preset: builtIn("Game Delta Force").preset }, { name: "Footsteps (video)", preset: footsteps.preset }] as typeof BUILTIN,
    channels: { main: on("game pubg", mine), media: { ...on("game pubg (edited)", FLAT), drafts: [{ presetName: "game pubg (edited)", preset: mine }] }, chat: on("Footsteps", OLD_FOOTSTEPS, soft) },
    held: { main: [{ app: "p.exe", preset: "game pubg", before: { presetName: "Footsteps", preset: OLD_FOOTSTEPS } }] },
    outputs: [{ id: "a", name: "A", presets: { main: "Footsteps", media: "game pubg", chat: apex.name } }, { id: "c", name: "C" }],
    removed: [{ id: "b", name: "B", presets: { main: "Game Delta Force" } }],
    appPresets: { "a.exe": apex.name, "p.exe": "game pubg" },
  });
  const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  is(after.library.map((n) => n.name), ["game pubg 2", "Game Delta Force 2", "Footsteps (video)", "Footsteps (before update)"], "the same one becomes the built-in, one that differs (also only in the compressor) gets a free name");
  is([after.channels.main.presetName, after.channels.media.presetName, after.channels.main.preset], ["game pubg 2", "game pubg 2 (edited)", mine], "channels follow their preset");
  is(after.channels.media.drafts?.map((d) => d.presetName), ["game pubg 2 (edited)"], "and so do unsaved changes that wait");
  is([after.channels.chat.presetName, after.channels.chat.preset, after.channels.chat.compressor, after.channels.chat.volume], ["Game Footsteps", footsteps.preset, footsteps.compressor, 0.7], "the old Footsteps becomes the new one");
  is([after.library[3].preset, after.library[3].compressor], [OLD_FOOTSTEPS, soft], "a compressor that was on with it is kept");
  is([after.outputs[0].presets, after.removed[0].presets, after.appPresets], [{ main: "Footsteps", media: "game pubg 2", chat: apex.name }, { main: "Game Delta Force 2" }, { "a.exe": apex.name, "p.exe": "game pubg 2" }], "rules follow their preset");
  is(meetBuiltins(after), after, "a second load changes nothing");
  // The game that was open closes: back to the new Footsteps, compressor and all.
  const closed = followApps(after.channels, after.held, [], after.appPresets, () => "main", (name) => [...BUILTIN, ...after.library].find((n) => n.name === name) ?? null)!;
  is([closed.channels.main.presetName, closed.channels.main.preset, closed.channels.main.compressor], ["Game Footsteps", footsteps.preset, footsteps.compressor], "a held sound moves on too");
  is(meetBuiltins({ ...after, channels: { main: on("Footsteps (edited)", mine) } }).channels.main.preset, mine, "an edited Footsteps stays as it was tuned");
}
// Issue #170: nine built-in game presets became six. What names one that is gone, on a channel, waiting, held, in a rule or among the deleted.
import { mergeBuiltins } from "./store.ts";
{
  const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  const APEX = "Game Apex, Siege, ARC Raiders";
  const [footsteps, apex] = ["Game Footsteps", APEX].map((name) => BUILTIN.find((b) => b.name === name)!);
  const game = footsteps.compressor!;
  const curve = (gainDb: number): (typeof BUILTIN)[number]["preset"] => ({ preampDb: 0, bands: [{ kind: "peak" as const, fc: 900, gainDb, q: 1 }] });
  const on = (presetName: string, preset = curve(1), more = {}) => ({ volume: 0.7, muted: false, presetName, preset, compressor: game, ...more });
  const none = { library: [] as typeof BUILTIN, channels: {}, held: {}, outputs: [], removed: [], appPresets: {}, deleted: [] as string[] };
  const merged = (saved: object) => {
    const once = mergeBuiltins({ ...none, ...saved } as Parameters<typeof mergeBuiltins>[0]);
    is(mergeBuiltins(once), once, "a second load changes nothing");
    return once;
  };
  const channel = (c: object, saved: object = {}) => merged({ ...saved, channels: { main: c } }).channels.main;
  const loads = (c: object, saved: object = {}) => { const { presetName, preset, compressor, volume } = channel(c, saved); return [presetName, preset, compressor, volume]; };

  for (const [from, to] of [["Call of Duty", footsteps], ["Wardogs + Battlefield 6", footsteps], ["Apex Legends", apex], ["Rainbow Six Siege + ARC Raiders", apex]] as const) {
    is(loads(on(from)), [to.name, to.preset, game, 0.7], `${from}, unedited, plays the one that stands for it`);
    is(loads(on(`${from} (edited)`)), [`${to.name} (edited)`, curve(1), game, 0.7], `${from}, edited, sounds as it did`);
  }
  is(channel(on("Apex Legends (edited)", apex.preset)).presetName, APEX, "changes that are the new preset are none");
  is(channel(on("Call of Duty", curve(1), { agent: true })).preset, curve(1), "an agent's curve of that name is no preset");
  is(loads(on("Mine")), ["Mine", curve(1), game, 0.7], "others stay");

  const drafts = (c: object) => channel(c).drafts!.map((d) => [d.presetName, d.preset.bands[0].gainDb]);
  const wait = (presetName: string, gainDb: number) => ({ presetName, preset: curve(gainDb), compressor: game });
  is(drafts(on("Flat", FLAT, { drafts: [wait("Call of Duty (edited)", 2), wait("Footsteps (edited)", 3), wait("Wardogs + Battlefield 6 (edited)", 4), wait("Rainbow Six Siege + ARC Raiders (edited)", 5)] })),
    [["Game Footsteps (edited)", 3], ["Game Footsteps 2 (edited)", 2], ["Game Footsteps 3 (edited)", 4], [`${APEX} (edited)`, 5]], "changes that wait all stay, under names of their own");
  is(drafts(on("Call of Duty (edited)", curve(1), { drafts: [wait("Footsteps (edited)", 3)] })), [["Game Footsteps 2 (edited)", 3]], "also beside the ones that play");

  const rules = { a: "Call of Duty", b: "Wardogs + Battlefield 6", c: "Apex Legends", d: "Rainbow Six Siege + ARC Raiders", e: "PUBG" };
  const now = { a: "Game Footsteps", b: "Game Footsteps", c: APEX, d: APEX, e: "Game PUBG" };
  const used = { appPresets: rules, outputs: [{ id: "a", name: "A", presets: rules }, { id: "c", name: "C" }], removed: [{ id: "b", name: "B", presets: rules }], held: { main: [{ app: "a", preset: "Call of Duty", before: on("Apex Legends") }] } };
  const after = merged(used);
  is([after.appPresets, after.outputs.map((o) => o.presets), after.removed[0].presets], [now, [now, undefined], now], "rules of apps and outputs, also removed ones");
  is([after.held.main[0].preset, after.held.main[0].before.presetName, after.held.main[0].before.preset], ["Game Footsteps", APEX, apex.preset], "an open game, and what it goes back to");

  is(merged({ deleted: ["PUBG", "Apex Legends", "Call of Duty", "Wardogs + Battlefield 6"] }).deleted, ["Game PUBG"], "one of the two behind it is not enough, and Footsteps was not deleted");
  is(merged({ deleted: ["Apex Legends", "Rainbow Six Siege + ARC Raiders", "Footsteps"] }).deleted, ["Game Footsteps", APEX], "both are, and a deleted one stays deleted");
  // Nothing brings the deleted Footsteps back: what stood on Call of Duty goes on as unsaved, its rules go.
  const without = merged({ ...used, deleted: ["Footsteps"], channels: { main: on("Call of Duty", curve(1), { drafts: [wait("Wardogs + Battlefield 6 (edited)", 4)] }) } });
  is([without.deleted, without.channels.main.presetName, without.channels.main.preset, without.channels.main.drafts!.map((d) => d.presetName)], [["Game Footsteps"], "Call of Duty (edited)", curve(1), ["Wardogs + Battlefield 6 (edited)"]], "its sounds stay");
  is([without.appPresets, without.outputs[0].presets, without.removed[0].presets], [{ c: APEX, d: APEX, e: "Game PUBG" }, { c: APEX, d: APEX, e: "Game PUBG" }, { c: APEX, d: APEX, e: "Game PUBG" }], "its rules go");

  // One's own preset with the new name gets a free one first, through a restart and a settings file; one that has a name which is free now keeps it.
  const own = { library: [{ name: APEX, preset: curve(7) }, { name: "Call of Duty", preset: curve(8) }], channels: { main: on(APEX, curve(7)), media: on("Apex Legends"), chat: on("Call of Duty", curve(8)) }, appPresets: { mine: APEX, theirs: "Apex Legends", cod: "Call of Duty" }, deleted: ["Rainbow Six Siege + ARC Raiders"] };
  const file = (settings: object) => importSettings(JSON.stringify({ app: "EarMixer", settings }));
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => JSON.stringify(own) } });
  const started = localSettings().load();
  if (real) Object.defineProperty(globalThis, "localStorage", real);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
  for (const got of [started, file(own)]) {
    is([got.unreadable, got.library.map((n) => [n.name, n.preset])], [null, [[`${APEX} 2`, curve(7)], ["Call of Duty", curve(8)]]], "one's own presets keep their sound");
    is(Object.values(got.channels).map((c) => [c.presetName, c.preset]), [[`${APEX} 2`, curve(7)], [APEX, apex.preset], ["Call of Duty", curve(8)]], "and their channels");
    is([got.appPresets, got.deleted], [{ mine: `${APEX} 2`, theirs: APEX, cod: "Call of Duty" }, []], "and their rules");
    is(file(JSON.parse(exportSettings(got)).settings), got, "exported and imported again");
  }
}
console.log("merged game presets ok");

// Issue #183: the built-in presets carry their channel in the name. Only names move: in what plays, waits, is held, in rules and among the deleted.
import { findNamed } from "./store.ts";
import { MERGED, RENAMED } from "./builtin.ts";
{
  const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  const curve = (gainDb: number) => ({ preampDb: 0, bands: [{ kind: "peak" as const, fc: 900, gainDb, q: 1 }] });
  const file = (settings: object) => importSettings(JSON.stringify({ app: "EarMixer", settings }));
  const load = (settings: object) => {
    const once = file(settings);
    is(file(JSON.parse(exportSettings(once)).settings), once, "a second load changes nothing");
    return once;
  };
  const on = (presetName: string, preset: object = curve(1), more = {}) => ({ volume: 0.7, muted: false, presetName, preset, ...more });
  is([...RENAMED.values()].sort(), BUILTIN.map((n) => n.name).sort(), "every built-in one has its old name");

  for (const [from, to] of RENAMED) {
    const { preset, compressor } = BUILTIN.find((n) => n.name === to)!;
    const rules = { main: from };
    const got = load({
      channels: { main: on(from, preset, { compressor, drafts: [on(`${from} (edited)`, curve(2))] }), media: on(`${from} (edited)`) },
      held: { main: [{ app: "a", preset: from, before: on(`${from} (edited)`, curve(3)) }] },
      outputs: [{ id: "a", name: "A", presets: rules }], removed: [{ id: "b", name: "B", presets: rules }], appPresets: rules,
    });
    const { main, media } = got.channels;
    is([main.presetName, main.preset, main.compressor, main.volume, main.drafts!.map((d) => [d.presetName, d.preset])], [to, preset, compressor, 0.7, [[`${to} (edited)`, curve(2)]]], `${from}: what plays and what waits`);
    is([media.presetName, media.preset], [`${to} (edited)`, curve(1)], `${from}: unsaved changes`);
    is([got.held.main[0].preset, got.held.main[0].before.presetName, got.held.main[0].before.preset], [to, `${to} (edited)`, curve(3)], `${from}: an open game`);
    is([got.outputs[0].presets, got.removed[0].presets, got.appPresets], [{ main: to }, { main: to }, { main: to }], `${from}: rules`);
    // Deleted stays deleted, and its unsaved changes are not taken for the preset itself.
    const gone = load({ deleted: [from], channels: { main: on(`${from} (edited)`, preset, { compressor }) } });
    is([gone.deleted, gone.channels.main.presetName, gone.channels.main.preset], [[to], `${to} (edited)`, preset], `${from}, deleted`);
  }
  for (const [from, to] of MERGED) is(load({ appPresets: { a: from } }).appPresets, { a: to }, `${from} goes straight to the new name`);
  is(load({ deleted: ["Apex Legends", "Rainbow Six Siege + ARC Raiders"] }).deleted, ["Game Apex, Siege, ARC Raiders"], "deleted before the merge");
  is(load({ channels: { main: on("Footsteps", OLD_FOOTSTEPS) } }).channels.main.presetName, "Game Footsteps", "the first Footsteps");
  is(migrate({ outputs: [{ id: "a", name: "A" }], channels: { main: { presetName: "Late night" } } }).channels!.main.presetName, "Media Late night", "from before 0.2.0");

  // One's own: with the new name it gets a free one and what used it follows; a copy, and one that has an old name, stay.
  const mine = [{ name: "Game Footsteps", preset: curve(7) }, { name: "Footsteps custom", preset: curve(8) }, { name: "PUBG", preset: curve(9) }];
  const own = load({ library: mine, channels: { main: on("Game Footsteps", curve(7)), media: on("Footsteps custom (edited)"), chat: on("PUBG", curve(9)) }, appPresets: { a: "Game Footsteps", b: "Footsteps", c: "Footsteps custom", d: "PUBG" } });
  is(own.library, [{ name: "Game Footsteps 2", preset: curve(7) }, mine[1], mine[2]], "one's own presets");
  is(Object.values(own.channels).map((c) => [c.presetName, c.preset]), [["Game Footsteps 2", curve(7)], ["Footsteps custom (edited)", curve(1)], ["PUBG", curve(9)]], "their channels");
  is(own.appPresets, { a: "Game Footsteps 2", b: "Game Footsteps", c: "Footsteps custom", d: "PUBG" }, "their rules");
  is(load({ library: [{ name: "Footsteps", preset: OLD_FOOTSTEPS }], channels: { main: on("Footsteps", OLD_FOOTSTEPS) } }).channels.main, on("Footsteps", OLD_FOOTSTEPS), "one's own Footsteps is not the first built-in one");
  const agents = load({ channels: { main: on("Footsteps", curve(1), { agent: true, drafts: [on("PUBG (edited)", curve(2), { agent: true })] }) } }).channels.main;
  is([agents.presetName, agents.drafts![0].presetName], ["Footsteps", "PUBG (edited)"], "an agent's curves are no presets");

  // An agent may still ask by an old name.
  const all = [...BUILTIN, ...mine];
  is(["Footsteps", "Call of Duty", "PUBG", "Nope"].map((name) => findNamed(all, name)?.name ?? null), ["Game Footsteps", "Game Footsteps", "PUBG", null], "a preset by its old name, unless one's own has it");
  is(findNamed(BUILTIN.slice(1), "Footsteps"), null, "a deleted one isn't found");
}
console.log("renamed presets ok");

// Issue #149: a preset renamed or deleted in the menu takes everything that names it along.
import { followNames, leaveHeld, leavePreset, relabel as relabelled, renamed as toName, restoreRules } from "./store.ts";
{
  const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  const curve = { preampDb: 0, bands: [{ kind: "peak" as const, fc: 900, gainDb: 2, q: 1 }] };
  const on = (presetName: string, drafts: string[] = []) => ({ volume: 0.7, muted: false, presetName, preset: curve, drafts: drafts.map((d) => ({ presetName: d, preset: curve })) });
  const links = {
    channels: { main: on("Mine (edited)", ["Mine 2 (edited)"]), chat: on("Flat", ["Mine (edited)"]) },
    held: { main: [{ app: "g.exe", preset: "Mine", before: { presetName: "Mine", preset: curve } }] },
    outputs: [{ id: "a", name: "A", presets: { main: "Mine", chat: "Mine 2" } }],
    removed: [{ id: "b", name: "B", presets: { media: "Mine" } }],
    appPresets: { "g.exe": "Mine", "h.exe": "Mine 2" },
  };
  const after = followNames(links, toName("Mine", "Yours"));
  is(JSON.stringify(after), JSON.stringify(links).replace(/"Mine( \(edited\))?"/g, '"Yours$1"'), "every link follows, a longer name that starts the same stays");
  is(followNames({ ...links, favourites: { main: ["Flat", "Mine"], chat: ["Mine 2"], mic: ["Mine"] } }, toName("Mine", "Yours")).favourites, { main: ["Flat", "Yours"], chat: ["Mine 2"], mic: ["Mine"] }, "the star too; the mic's presets are others");
  is(followApps(after.channels, after.held, ["g.exe"], after.appPresets, () => "main", (name) => ({ name, preset: curve })), null, "an open game notices nothing");

  const next = { name: "Next", preset: FLAT, compressor: DEFAULT_COMPRESSOR };
  const find = (name: string) => (name === "Next" ? next : null);
  const left = leavePreset(on("Mine (edited)"), on("", ["Mine (edited)", "Other (edited)"]).drafts, "Mine", next, find);
  is([left.sound.presetName, left.sound.preset, left.drafts.map((d) => d.presetName)], ["Next", FLAT, ["Other (edited)"]], "the next preset takes over, and only the deleted one's changes go");
  const waiting = leavePreset(on("Mine"), on("", ["Next (edited)"]).drafts, "Mine", next, find);
  is([waiting.sound.presetName, waiting.drafts], ["Next (edited)", []], "with the changes that waited for it");
  const other = on("Other");
  is(leavePreset(other, [], "Mine", next, find).sound === other, true, "another preset plays on");
  is(leaveHeld(links.held, "Mine", next).main[0].before, { presetName: "Next", preset: FLAT, compressor: DEFAULT_COMPRESSOR }, "a closing game goes back to a preset that is there");
  is(restoreRules({ chat: "New", x: "Renamed" }, { main: "Mine", chat: "Mine", x: "Old" }, "Mine"), { main: "Mine", chat: "New", x: "Renamed" }, "only its own rules come back, and none over a newer one");
  is(relabelled({ presetName: "Mine", preset: curve }, find).presetName, "Mine (edited)", "Undo to a deleted preset is unsaved, not lost");
  is([freeName([{ name: "mine copy", preset: FLAT }], "Mine copy"), freeName([], "Game Footsteps")], ["Mine copy 2", "Game Footsteps 2"], "a copy never takes a name that differs only in its case");
}
console.log("preset menu ok");

console.log("game presets ok");

// Settings that can't be read are copied before anything is saved over them (issue #54).
import { localSettings } from "./store.ts";
{
  const kept = new Map<string, string>();
  let full = false;
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error("quota"); kept.set(k, v); },
  } });
  const keys = () => [...kept.keys()].join();
  const start = () => { const s = localSettings("s"); s.load(); const saved = s.load(); s.save(saved); return { s, saved }; }; // StrictMode loads twice
  if (start().saved.unreadable !== null || keys() !== "s") throw new Error(`a first start has nothing to copy: ${keys()}`);
  // Cut off, not an object, and an object the migrations trip over.
  const broken = ['{"outputs":[{"id"', '"text"', "[]", "null", '{"channels":{"main":null}}'];
  broken.forEach((raw, i) => {
    kept.set("s", raw);
    const { s, saved } = start();
    if (!saved.unreadable?.copied || s.text(saved.unreadable) !== raw || saved.outputs.length) throw new Error(`${raw}: ${JSON.stringify(saved.unreadable)}`);
    if (kept.size !== i + 2) throw new Error(`one copy each, none replaced: ${keys()}`);
    if (start().saved.unreadable?.key !== saved.unreadable.key || kept.size !== i + 2) throw new Error("the notice stays after a restart, without another copy");
  });
  // No room for a copy: the old settings stay where they are and nothing is saved over them.
  kept.set("s", "{broken");
  full = true;
  const { s, saved } = start();
  full = false;
  if (s.save(saved)) throw new Error("save says when it kept nothing"); // an import relies on it
  if (saved.unreadable?.copied !== false || kept.get("s") !== "{broken" || s.text(saved.unreadable) !== "{broken") throw new Error(`no room: ${JSON.stringify(saved.unreadable)}`);

  // A drag: its first step is saved at once, its last one always. A save that replaces everything also drops what is held.
  full = false;
  kept.clear();
  const drag = localSettings("d");
  const base = drag.load();
  const saveSoon = (balance: number) => drag.saveSoon({ ...base, balance });
  const expect = (want: number, what: string) => {
    const got = JSON.parse(kept.get("d")!).balance;
    if (got !== want) throw new Error(`${what}: saved ${got}, not ${want}`);
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  saveSoon(0.1);
  expect(0.1, "the first step is saved at once");
  saveSoon(0.2);
  saveSoon(0.3);
  expect(0.1, "a drag is held back");
  drag.flush();
  expect(0.3, "quitting saves the last step");
  saveSoon(0.4);
  await wait(300);
  expect(0.4, "the last step comes by itself");
  saveSoon(0.5);
  saveSoon(0.6);
  drag.save({ ...base, balance: 0.9 });
  await wait(300);
  expect(0.9, "imported settings replace what was held");
  saveSoon(0.5);
  saveSoon(0.6);
  kept.set("d", JSON.stringify({ ...base, balance: 0 }));
  drag.flush();
  expect(0, "settings that were cleared or replaced elsewhere stay so");

  if (real) Object.defineProperty(globalThis, "localStorage", real);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
}
console.log("unreadable settings ok");

// All settings go out to a file and come back (issue #60), without what belongs to this PC; anything else is refused.
import { exportSettings, importSettings, onThisPc, settingsSummary } from "./store.ts";
import type { Saved } from "./store.ts";
{
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null } });
  const fresh = localSettings().load();
  if (real) Object.defineProperty(globalThis, "localStorage", real);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
  const curve = { preampDb: -2, bands: [{ kind: "peak" as const, fc: 1000, gainDb: 3, q: 1 }] };
  const mine: Saved = {
    ...fresh, source: "cable", running: true, agent: true, agentToken: "secret", agentChosen: "codex", agentUsed: { at: 5, client: "Claude Code" }, updates: { auto: true, checked: 5, latest: "9.0.0" }, library: [{ name: "Night", preset: curve, compressor: loud }], mic: { ...fresh.mic, presetName: "Podcast", eq: { ...curve, preampDb: 0 }, library: [{ name: "Podcast", preset: { ...curve, preampDb: 0 } }] },
    outputs: [{ id: "a", name: "A", correction: { name: "HD 560S", preset: curve }, presets: { main: "Night" } }, { id: "b", name: "B" }],
    channels: { main: { volume: 0.5, muted: false, presetName: "Night", preset: curve } }, assignments: { Discord: "chat" }, appPresets: { Discord: "Night", cs2: "Night" },
    held: { main: [{ app: "cs2", preset: "Night", before: { presetName: "Flat", preset: fresh.mic.eq } }] },
  };
  const text = exportSettings(mine);
  if (/secret|agentToken|agentChosen|agentUsed|"running"|"source"|"updates"/.test(text)) throw new Error("the token and this PC's own state stay out of the file");
  const next = importSettings(text);
  if (JSON.stringify(onThisPc(next, mine)) !== JSON.stringify(mine)) throw new Error("a round trip changes nothing");
  const there = onThisPc(next, { ...fresh, agentToken: "other" });
  if (there.agentToken !== "other" || there.running || there.source !== null || there.updates.auto || there.library[0].name !== "Night") throw new Error("another PC keeps its own token, state and cable");
  const older = importSettings(JSON.stringify({ app: "EarMixer", settings: { ...JSON.parse(text).settings, outputs: [{ id: "a", name: "Headset Earphone (Logitech G535 Gaming Headset)" }, { id: "b", name: "Speakers (Realtek(R) Audio)", correction: { name: "Logitech G535 LIGHTSPEED", preset: curve } }] } }));
  if (older.outputs[0].correction?.name !== "Logitech G535 LIGHTSPEED" || older.outputs[1].correction) throw new Error("a file from before issue #181 brings no headset correction back to the speakers");
  if (settingsSummary(next) !== "2 presets, 1 headphone correction, 2 app rules, 2 outputs and 0 mics.") throw new Error(settingsSummary(next));
  if (JSON.stringify(importSettings(text.replace("EarMixer", "EarShotMixer"))) !== JSON.stringify(next)) throw new Error("a file from before issue #195");
  const file = (change: object) => JSON.stringify({ app: "EarMixer", settings: { ...JSON.parse(text).settings, ...change } });
  if (importSettings(file({ library: [{ name: "Night", preset: curve }] })).library[0].compressor) throw new Error("a preset from before issue #138 stays without a compressor");
  importSettings(file({ screen: undefined })); // from a version that didn't have it yet
  // Issue #202: the Output's old volume is kept until it has gone into the Windows volume, and only when it turned something down.
  for (const [old, want] of [[undefined, undefined], [{ volume: 1, muted: false }, undefined], [{ volume: 0.5, muted: false }, { volume: 0.5, muted: false }], [{ volume: 1, muted: true }, { volume: 1, muted: true }]] as const) {
    const got = importSettings(file({ outputFader: old })).outputFader;
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`the Output's old volume ${JSON.stringify(old)} became ${JSON.stringify(got)}`);
  }
  if (text.includes("outputFader")) throw new Error("no output volume goes into a file any more");
  if (JSON.stringify(importSettings(file({ lowTold: ["G535"], batteryAlerts: undefined })).lowTold) !== '{"G535":20}') throw new Error("settings from before issue #82 keep who was warned");
  const refused = ["", "{", "null", "[]", "{}", '{"app":"EarMixer"}', '{"app":"EarMixer","settings":[]}', text.replace("EarMixer", "Other"),
    file({ library: [{ name: "x" }] }), file({ library: [{ name: "x", preset: curve, compressor: { on: true } }] }), file({ held: { main: [{ app: "cs2", preset: "Night", before: { presetName: "Flat", preset: curve, compressor: "x" } }] } }), file({ library: [{ name: "x", preset: { preampDb: 0, bands: [{ kind: "peak" }] } }] }), file({ outputs: [{ id: 1 }] }), file({ outputs: [{ id: "a", name: "A", correction: {} }] }),
    file({ channels: { main: { presetName: "Flat", preset: {} } } }), file({ held: { main: [{}] } }), file({ balance: "0" }), file({ outputFader: { volume: "1", muted: false } }), file({ appPresets: { cs2: 1 } }), file({ mic: { list: "x" } }), file({ mic: { library: [{ name: "x" }] } }), file({ batteryAlerts: { G535: 20 } }), file({ lowTold: { G535: "20" } }), file({ favourites: { main: [1] } }), file({ favourites: { main: "Flat" } })];
  for (const bad of refused) {
    let took = true;
    try { importSettings(bad); } catch { took = false; }
    if (took) throw new Error(`took a bad file: ${bad.slice(0, 200)}`);
  }
}
console.log("settings file ok");

// Issue #197: the stars that settings from before it get, those they keep, and a built-in preset's name in its own channel.
import { nameIn } from "./store.ts";
{
  const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  const curve = { preampDb: 0, bands: [{ kind: "peak" as const, fc: 1000, gainDb: 3, q: 1 }] };
  const named = (...names: string[]) => names.map((name) => ({ name, preset: curve }));
  const settings = {
    library: named("Loaded", "For a game", "For a call", "On speakers", "Under a game", "Unused"),
    channels: { main: { volume: 1, muted: false, presetName: "Loaded (edited)", preset: curve } },
    held: { main: [{ app: "g", preset: "For a game", before: { presetName: "Under a game", preset: curve } }] },
    outputs: [{ id: "a", name: "A", presets: { media: "On speakers", chat: "Game PUBG" } }],
    appPresets: { g: "For a game", d: "For a call" }, assignments: { d: "chat" },
    mic: { presetName: "Voice", eq: curve, library: named("Voice", "Other") },
  };
  const file = (more: object) => importSettings(JSON.stringify({ app: "EarMixer", settings: { ...settings, ...more } }));
  const { favourites, ...rest } = file({});
  const meant = (word: string) => BUILTIN.map((n) => n.name).filter((n) => n.startsWith(word));
  is(favourites, { main: [...meant("Game "), "Flat", "Loaded", "For a game", "Under a game"], media: [...meant("Media "), "Flat", "On speakers"], chat: [...meant("Chat "), "Flat", "For a call"], mic: [...MIC_BUILTIN.map((n) => n.name), "Flat", "Voice"] }, "the stars to begin with");
  is([rest.library, rest.outputs, rest.appPresets, rest.channels.main.presetName], [settings.library, settings.outputs, settings.appPresets, "Loaded (edited)"], "nothing else changes");
  is(file({ favourites: { main: [], chat: ["Unused"] } }).favourites, { ...favourites, main: [], chat: ["Unused"] }, "chosen stars stay as they are, none included");
  is(["Game Footsteps", "Game Footsteps (edited)", "Media Late night", "Game night", "Flat"].map((n) => nameIn("main", n, [])), ["Footsteps", "Footsteps (edited)", "Media Late night", "Game night", "Flat"], "only a built-in preset of this channel loses the channel's name");
  is([nameIn("chat", "Game Footsteps", []), nameIn("main", "Game Footsteps", named("Footsteps"))], ["Game Footsteps", "Game Footsteps"], "elsewhere, and beside one's own of that name, it stays whole");
}
console.log("favourites ok");

// Issue #169: which built-in presets were deleted. It survives a restart and a settings file, older settings have none, and the names stay taken.
{
  let stored: string | null = null;
  const real = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => stored, setItem: (_: string, text: string) => void (stored = text) } });
  const is = (got: unknown, want: unknown, what: string) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: ${JSON.stringify(got)}`); };
  const curve = { preampDb: 0, bands: [{ kind: "peak" as const, fc: 1000, gainDb: 3, q: 1 }] };
  stored = JSON.stringify({ library: [{ name: "Mine", preset: curve }], appPresets: { cs2: "Footsteps" }, mic: { library: [{ name: "Voice", preset: curve }] } });
  const old = localSettings().load();
  is([old.deleted, old.mic.deleted, old.library[0].name, old.appPresets, old.mic.library[0].name, old.unreadable], [[], [], "Mine", { cs2: "Game Footsteps" }, "Voice", null], "settings from before");
  localSettings().save({ ...old, deleted: ["Footsteps", "PUBG"], mic: { ...old.mic, deleted: ["Broadcast"] } });
  const next = localSettings().load();
  is([next.deleted, next.mic.deleted], [["Game Footsteps", "Game PUBG"], ["Broadcast"]], "a restart");
  const file = exportSettings(next);
  is([importSettings(file).deleted, importSettings(file).mic.deleted], [["Game Footsteps", "Game PUBG"], ["Broadcast"]], "a settings file");
  for (const bad of [{ deleted: [1] }, { deleted: "Footsteps" }, { mic: { ...next.mic, deleted: [null] } }]) {
    let took = true;
    try { importSettings(JSON.stringify({ app: "EarMixer", settings: { ...JSON.parse(file).settings, ...bad } })); } catch { took = false; }
    if (took) throw new Error(`took a bad file: ${JSON.stringify(bad)}`);
  }
  is([freeName([], "Footsteps custom"), freeName([{ name: "Footsteps custom", preset: curve }], "Footsteps custom")], ["Footsteps custom", "Footsteps custom 2"], "the name a changed one gets");
  // Its unsaved changes, back by the toolbar's Undo, stay unsaved when only the compressor is put back to what the deleted one held.
  const footsteps = BUILTIN.find((n) => n.name === "Game Footsteps")!;
  const loose = { volume: 1, muted: false, presetName: "Game Footsteps (edited)", preset: footsteps.preset };
  is([withCompressor(loose, footsteps.compressor!, [], []).presetName, withCompressor(loose, footsteps.compressor!, []).presetName], ["Game Footsteps (edited)", "Game Footsteps"], "a deleted preset's compressor");
  if (real) Object.defineProperty(globalThis, "localStorage", real);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
}
console.log("deleted built-in presets ok");

// Issue #59: a release counts as new only when it is, and an answer is good for a day.
import { checkedToday, isNewer, versionOf } from "./updates.ts";
{
  const pairs = [["0.4.0", "0.3.0"], ["0.10.0", "0.9.9"], ["1.0.0", "0.9.9"], ["0.3.0", "0.3.0"], ["0.3.0", "0.4.0"], ["0.9.9", "1.0.0"], ["0.3.9", "0.4.0"]];
  if (pairs.map(([a, b]) => Number(isNewer(a, b))).join("") !== "1110000") throw new Error("newer versions");
  if (versionOf("v0.4.0") !== "0.4.0" || versionOf("0.4.0") !== "0.4.0") throw new Error("the version in a tag");
  for (const bad of [undefined, "", "latest", "v1.2", "v1.2.3-beta"]) {
    let took = true;
    try { versionOf(bad); } catch { took = false; }
    if (took) throw new Error(`took ${bad} for a version`);
  }
  const day = 86_400_000;
  if ([0, day, day * 1.5, day * 2 + 1].map((at) => Number(checkedToday(at, day * 2))).join("") !== "0010") throw new Error("checked today");
}
console.log("updates ok");

// Devices named while the app was EarShotMixer or FreeSeries (issues #195, #21) are still ours until the app renames them, and they are the ones it renames.
import { findVirtualDevice as findOurs, isCableUnnamed, isOldName, lostNames, virtualChannels as ourChannels } from "./devices.ts";
{
  const dev = (id: string, name: string) => ({ id, name, channels: 2, sampleRate: 48000 });
  for (const was of ["EarShotMixer", "FreeSeries"]) {
    const old = [dev("m", `${was} Media (2- FxSound Audio Enhancer)`), dev("x", `${was} (FxSound Audio Enhancer)`), dev("c", `${was} Chat (3- FxSound Audio Enhancer)`)];
    if (findOurs(old)?.id !== "x") throw new Error("the main device under the old name");
    if (ourChannels(old).map((c) => c.label).join() !== "Game,Media,Chat") throw new Error(`channels under the old names: ${ourChannels(old).map((c) => c.label)}`);
    const mixed = [dev("m", "EarMixer Media (2- FxSound Audio Enhancer)"), dev("x", `${was} (FxSound Audio Enhancer)`)];
    if (findOurs(mixed)?.id !== "x" || ourChannels(mixed).map((c) => c.label).join() !== "Game,Media") throw new Error("halfway renamed");
    if (!isOldName(`${was} (FxSound Audio Enhancer)`) || !isCableUnnamed(dev("c", `${was} Mic Feed - do not pick (VB-Audio Virtual Cable)`))) throw new Error("old names");
    if (lostNames(old.slice(0, 1)).length) throw new Error("one already ours needs no name");
  }
  if (findOurs([dev("m", "EarMixer Media (2- FxSound Audio Enhancer)"), dev("x", "EarMixer (FxSound Audio Enhancer)")])?.id !== "x") throw new Error("the main device under the new name");
  if (isOldName("EarMixer (FxSound Audio Enhancer)")) throw new Error("old names");
  if (!isCableUnnamed(dev("c", "CABLE Input (VB-Audio Virtual Cable)")) || isCableUnnamed(dev("c", "EarMixer Mic Feed - do not pick (VB-Audio Virtual Cable)"))) throw new Error("cable names");
  const reset = [dev("x", "Speakers (FxSound Audio Enhancer)"), dev("m", "EarMixer Media (2- FxSound Audio Enhancer)"), dev("c", "Speakers (3- FxSound Audio Enhancer)")];
  if (lostNames(reset).map((d) => d.id).join() !== "x,c") throw new Error("channels a reboot put back to Speakers");
  if (lostNames([dev("x", "Speakers (FxSound Audio Enhancer)")]).length) throw new Error("a lone FxSound device needs no name");
}
console.log("old names ok");

// The headset check (issue #41): each thing it can detect stands alone, what it says must not be surer than what was seen, and the report holds what a table needs.
import { hardwareName } from "./devices.ts";
import { checkReport, checkResults, messageHex } from "./checksteps.ts";
{
  const from = "vid_1234&pid_5678&mi_03&col01";
  const step = (id: string, ...bytes: number[]) => ({ id, pressed: bytes.length ? 3.62 : null, events: bytes.length ? [{ at: 4.1, kind: "message" as const, from, bytes, times: 2 }] : [], overflow: false });
  const level = { kind: { from, bytes: [3] }, at: 2, min: 0, max: 100 };
  const recording = { receiver: [{ from, usagePage: 0xff00, usage: 1 }], mic: true, levels: [level], steps: [step("normal"), step("off1", 0xaa, 1, 0, 0), step("in1"), step("out2")] };
  const power = { off: { from, bytes: [0xaa, 1, 0, 0] }, on: { from, bytes: [0xaa, 1] } };
  const charging = { kind: { from, bytes: [0xab] }, at: 1, value: 1 };
  const nothing = { recording, rule: null, windowsFollows: false, micFollows: false };
  const states = (f: Parameters<typeof checkResults>[0]) => checkResults(f).map((r) => `${r.state}${r.gives ? "+" : ""}`).join();
  const D = "Detected+", N = "Not compatible";
  for (const [p, c, b] of [[1, 1, 1], [1, 0, 0], [0, 1, 0], [0, 0, 1]]) {
    const got = states({ ...nothing, rule: { outputName: "X200", power: p ? power : null, charging: c ? charging : null, battery: b ? level : null } });
    if (got !== [p, c, b].map((x) => (x ? D : N)).join()) throw new Error(`capabilities ${[p, c, b]}: ${got}`);
  }
  if (states({ ...nothing, micFollows: true }) !== [N, N, N].join()) throw new Error("the microphone alone is not a sign");
  if (states({ ...nothing, windowsFollows: true }) !== [D, N, N].join()) throw new Error("Windows follows it");
  const skipped = { ...nothing, recording: { ...recording, receiver: [], levels: [], steps: recording.steps.slice(0, 3) } };
  if (states(skipped) !== `${N},Skipped,${N}` || !checkResults(skipped)[0].detail.includes("no USB receiver")) throw new Error(`nothing: ${JSON.stringify(checkResults(skipped))}`);
  if (messageHex([0xaa, 1, 0, 0]) !== "aa 01 (then zeros, 4 bytes)" || messageHex([0, 0]) !== "00 (then zeros, 2 bytes)" || messageHex([5]) !== "05") throw new Error("messages in hex");
  const report = checkReport("X200", "0.3.0", { ...nothing, rule: { outputName: "X200", power, charging, battery: null } });
  for (const part of ["vendor 1234, product 5678", "mi_03&col01, usage page ff00, usage 0001", "ab..., byte 1 is 01", "declared, not sent", "off1, pressed at 3.6 s", "4.1 s  mi_03&col01  aa 01 (then zeros, 4 bytes)  x2"]) if (!report.includes(part)) throw new Error(`the report lacks "${part}":\n${report}`);
  // A rule is matched with this against full names: it must be a part of them, counter and shortening aside.
  for (const [full, name] of [["Headset Earphone (3- Logitech G535 Gaming Headset)", "Logitech G535 Gaming Headset"], ["Speakers (Realtek(R) Audio)", "Realtek(R) Audio"], ["Lone", "Lone"]])
    if (hardwareName(full) !== name || !full.includes(name)) throw new Error(`hardware name of ${full}: ${hardwareName(full)}`);
}
console.log("headset check ok");
// The battery (issue #40): whose it is, what it says, what stands beside the device in use, and when to warn.
import { alertSteps, batteryBeside, batteryLabel, batteryOf, batteryWords, isOff, lowBattery } from "./headset.ts";
{
  const g535 = { name: "Logitech G535", online: true as boolean | null, battery: 0.72 as number | null, charging: false as boolean | null };
  const out = "Headset Earphone (Logitech G535 Gaming Headset)";
  const says = (change: Partial<typeof g535>, device = out) => {
    const b = batteryOf([{ ...g535, ...change }], device);
    return b && `${b.kind} ${batteryWords(b)}${b.kind === "level" && b.low ? " low" : ""}`;
  };
  for (const [change, want] of [
    [{}, "level 72 %"],
    [{ battery: 0.206 }, "level 21 %"],
    [{ battery: 0.204, online: null }, "level 20 % low"],
    [{ battery: null, charging: true }, "charging Charging"],
    [{ battery: 0.1, charging: true }, "charging 10 %"],
    [{ online: false, charging: true }, "off Off"],
    [{ battery: null }, null],
  ] as const)
    if (says(change) !== want) throw new Error(`battery of ${JSON.stringify(change)}: ${says(change)}, expected ${want}`);
  if (says({}, "Speakers (Realtek(R) Audio)") !== null || says({ name: "Arctis Nova Pro" }, "Headphones (8- Arctis Nova Pro Wireless)") !== "level 72 %") throw new Error("whose battery it is");
  const pair = (change: object) => [{ id: "h", battery: batteryOf([{ ...g535, ...change }], out) }, { id: "s", battery: null }];
  const beside = (change: object, current: string) => batteryBeside(pair(change), current)?.battery.kind;
  if (beside({}, "h") !== "level" || beside({}, "s") !== undefined || beside({ online: false }, "s") !== undefined || beside({ online: false }, "h") !== undefined) throw new Error("the chip beside the device in use");
  const label = (change: object) => batteryLabel("G535", batteryOf([{ ...g535, ...change }], out));
  if ([label({}), label({ battery: 0.15 }), label({ battery: 0.1, charging: true }), label({ battery: null, charging: true }), label({ online: false }), label({ battery: null })].join("|") !== "G535, battery: 72 %|G535, battery: 15 %, low|G535, battery: 10 %, charging|G535, battery: Charging|G535 is switched off|G535") throw new Error("the battery in full");
  if (!isOff(pair({ online: false }), "h") || isOff(pair({ online: false }), "s") || isOff(pair({ online: null }), "h") || isOff(pair({}), "h")) throw new Error("only the device in use, and only when it says it is off");
  // One warning per discharge, none while it charges or for a headset that never gave a level.
  let told: Record<string, number> = {};
  let alerts: Record<string, number[]> = {};
  const at = (battery: number | null, charging: boolean | null = null, online: boolean | null = true) => {
    const next = lowBattery(told, [{ name: "X200", online, charging, battery }], alerts);
    told = next.told;
    return next.tell.map((t) => t.title.replace("Headset battery is ", "")).join() || 0;
  };
  const warned = [at(null), at(0.21), at(0.2), at(0.19), at(0.22), at(0.2), at(null), at(0.15), at(0.15, true), at(0.18, false), at(0.6), at(0, null, false), at(0.204), at(0.4), at(0.1)].join("");
  if (warned !== "00low000000low00low00") throw new Error(`low battery: ${warned}`);
  // Issue #82: each picked level once, the lowest of several passed at once, none when none is picked, and only this headset's.
  const run = (picked: number[], ...levels: number[]) => ((told = {}), (alerts = { X200: picked, Other: [20] }), levels.map((l) => at(l / 100)).join());
  for (const [got, want] of [
    [run([20, 10, 5], 21, 20, 11, 10, 12, 10, 5, 4, 9, 60, 15), "0,low,0,very low,0,0,almost empty,0,0,0,low"],
    [run([5, 20, 10], 22, 4, 9, 18), "0,almost empty,0,0"],
    [run([20, 5], 13, 8, 0), "low,0,almost empty"],
    [run([10], 20, 11, 9), "0,0,very low"],
    [run([], 20, 5, 0), "0,0,0"],
  ])
    if (got !== want) throw new Error(`battery levels: ${got}, expected ${want}`);
  told = { X200: 20 };
  alerts = { X200: [20, 10] };
  if (at(0.15) !== 0 || at(0.1) !== "very low") throw new Error("a level already said stays said after a restart");
  if (alertSteps(8) !== "This headset reports its battery in steps: 25 %, 13 %, 0 %. 20 % warns at 13 %; 10 % and 5 % warn together at 0 %.") throw new Error(alertSteps(8));
}
console.log("battery ok");

// Every demo sound in a dropdown has its file, and each channel and the mic has some.
for (const key of ["main", "media", "chat", "mic"]) {
  if (!DEMOS[key]?.length) throw new Error(`no demo sounds for ${key}`);
  for (const { file } of DEMOS[key]) if (!existsSync(new URL(`../public/demo/${file}.wav`, import.meta.url))) throw new Error(`public/demo/${file}.wav is missing`);
}
console.log("demo sounds ok");
