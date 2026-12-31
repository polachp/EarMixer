import type { Band, Compressor } from "./api";
import type { NamedPreset } from "./store";

const pk = (fc: number, gainDb: number, q = 1.41): Band => ({ kind: "peak", fc, gainDb, q });
const ls = (fc: number, gainDb: number, q = 0.71): Band => ({ kind: "lowShelf", fc, gainDb, q });
const hs = (fc: number, gainDb: number): Band => ({ kind: "highShelf", fc, gainDb, q: 0.71 });

/** What Footsteps and the game presets switch the channel's compressor to: quiet sounds up, shots held down. */
const GAME: Compressor = { on: true, thresholdDb: -24, ratio: 2.5, attackMs: 5, releaseMs: 120, makeupDb: 5 };
const game = (name: string, preampDb: number, bands: Band[]): NamedPreset => ({ name, preset: { preampDb, bands }, compressor: GAME });

/** Footsteps until issue #137. Settings that still play it move on to the new one (meetBuiltins in store.ts). */
export const OLD_FOOTSTEPS = { preampDb: -4.7, bands: [ls(110, -4), pk(250, -2, 1), pk(2500, 4, 1.2), pk(4500, 3, 1.5), hs(9000, 1.5)] };

/**
 * Presets that ship with the app: general-purpose starting points, written for EarShotMixer. They shape
 * the sound rather than correct a headphone, so they work on top of any headphone correction; a
 * particular model is the correction's job (Devices, "Find yours"). Each preamp cancels that preset's
 * loudest point. The first word is the channel a preset is meant for, and its group in the menu; the order is the menu's. Where the game ones come from: docs/game-audio.md.
 */
export const BUILTIN: NamedPreset[] = [
  // Less rumble to mask them, more around 2.7 kHz where footsteps and reloads live.
  { ...game("Game Footsteps", -4.1, [ls(70, -12), pk(2700, 4, 1)]), about: "any game, Call of Duty, Battlefield 6, Wardogs" },
  game("Game Escape from Tarkov", -3, [ls(60, -18, 0.85), pk(550, -2, 1.1), pk(6000, -3, 5), hs(10000, 3)]),
  game("Game Apex, Siege, ARC Raiders", -4.9, [ls(66, -18, 1.35), pk(300, 4, 2.2), pk(440, 3, 9), pk(3170, 3, 4)]),
  // The two narrow cuts are the ringing after a grenade.
  game("Game PUBG", -4, [ls(58, -15, 1.35), hs(1000, 4), pk(3700, -9, 9), pk(10500, -9, 9)]),
  game("Game Arena Breakout", -6.1, [ls(100, -12), pk(315, 6, 3), pk(6300, 6, 3)]),
  game("Game Delta Force", -6.1, [ls(68, -18, 1.05), hs(2000, 6)]),
  { name: "Media Bass boost", about: "more low end", preset: { preampDb: -6, bands: [ls(90, 6), pk(250, -1.5, 1)] } },
  // Ears lose bass and treble first at low volume; this puts some back.
  { name: "Media Late night", about: "fuller at low volume", preset: { preampDb: -4, bands: [ls(80, 4), pk(1000, -1, 0.8), hs(8000, 3)] } },
  // Thins out the boxy low mids and lifts consonants, for calls, streams and dialogue.
  { name: "Chat Voice clarity", about: "clearer speech", preset: { preampDb: -3.5, bands: [ls(120, -3), pk(300, -2, 1), pk(3000, 3.5, 1), hs(8000, 1)] } },
];

/** Built in until issue #170, and the one that stands for each now (mergeBuiltins in store.ts). */
export const MERGED = new Map([
  ["Call of Duty", "Game Footsteps"],
  ["Wardogs + Battlefield 6", "Game Footsteps"],
  ["Apex Legends", "Game Apex, Siege, ARC Raiders"],
  ["Rainbow Six Siege + ARC Raiders", "Game Apex, Siege, ARC Raiders"],
]);

/** What the built-in ones were called until issue #183 (mergeBuiltins in store.ts). */
export const RENAMED = new Map([
  ["Footsteps", "Game Footsteps"],
  ["Escape from Tarkov", "Game Escape from Tarkov"],
  ["Apex, Siege, ARC Raiders", "Game Apex, Siege, ARC Raiders"],
  ["PUBG", "Game PUBG"],
  ["Arena Breakout", "Game Arena Breakout"],
  ["Delta Force", "Game Delta Force"],
  ["Bass boost", "Media Bass boost"],
  ["Late night", "Media Late night"],
  ["Voice clarity", "Chat Voice clarity"],
]);

/** The mic's own: for the voice going out. No preamp: Mic volume stands in for it. Nobody has checked the numbers by ear yet. */
export const MIC_BUILTIN: NamedPreset[] = [
  { name: "Clear voice", about: "less rumble, clearer words", preset: { preampDb: 0, bands: [ls(100, -6), pk(300, -2.5, 1), pk(3200, 3, 1)] } },
  { name: "Broadcast", about: "fuller, closer", preset: { preampDb: 0, bands: [ls(120, 3), pk(300, -2, 1), pk(4000, 2, 1)] } },
  { name: "Less boomy", about: "thins out a close mic", preset: { preampDb: 0, bands: [ls(120, -3), pk(250, -4, 1)] } },
  { name: "Less nasal", about: "softer around 1 kHz", preset: { preampDb: 0, bands: [pk(900, -3.5, 1.2), pk(3000, 1.5, 1)] } },
  { name: "Softer S", about: "less hiss on S and T", preset: { preampDb: 0, bands: [pk(6500, -4, 2)] } },
];
