// What to set in a game, which EarShotMixer can't see. Only what docs/game-audio.md or an official page says: a game
// without such a source has no entry of its own.

/** `source`: an official page, by an id `open_advice` (lib.rs) knows the address of. `anyGame`: it holds for every game. */
export interface Advice { what: string; set: string; why: string; anyGame?: true; source?: { id: string; label: string } }

const OUTPUT: Advice = { what: "Output device", set: "Windows default", why: "If the game lets you choose. By name it is EarShotMixer, not your headset.", anyGame: true };
const MIC: Advice = { what: "Microphone", set: "EarShotMixer Mic", why: "Not “EarShotMixer Mic Feed”, which is the other end of the cable.", anyGame: true };
const MUSIC: Advice = { what: "Music", set: "Off or low", why: "It covers quiet steps. Effects go up.", anyGame: true };
const SPATIAL = (spatial: boolean): Advice => ({
  what: "Spatial sound",
  set: spatial ? "Off in the game" : "Only one of the two",
  why: spatial ? "It is on for EarShotMixer in Windows, and one is enough." : "The game's own, or the one in Windows. Both together blur the direction.",
  anyGame: true,
});

interface Game { name: string; /** In the app's name or its file's. */ is: RegExp; own(spatial: boolean): Advice[]; /** What its own advice already covers. */ without: string[]; /** The built-in preset for it. */ preset?: string }

export const GAMES: Game[] = [
  {
    name: "VALORANT",
    is: /valorant/i,
    without: ["Spatial sound"],
    own: (spatial) =>
      spatial
        ? [{ what: "Speaker Configuration", set: "Auto-Detect", why: "Spatial sound is on for EarShotMixer in Windows. VALORANT then switches its own HRTF off, so sound is made spatial once.", source: { id: "valorant-8.0", label: "Riot, patch notes 8.0" } }]
        : [
            { what: "Speaker Configuration", set: "Stereo", why: "Spatial sound is off for EarShotMixer in Windows. Auto-Detect is for when it is on.", source: { id: "valorant-8.07", label: "Riot, patch notes 8.07" } },
            { what: "HRTF", set: "On, for direction in headphones", why: "It works only with Stereo.", source: { id: "valorant-8.01", label: "Riot, patch notes 8.01" } },
          ],
  },
  { name: "Escape from Tarkov", is: /escape ?from ?tarkov/i, without: ["Music"], preset: "Game Escape from Tarkov", own: () => [{ what: "Sound", set: "Defaults, music off", why: "The preset for this game is made for these settings." }] },
  {
    name: "Apex Legends",
    is: /apex legends|r5apex/i,
    without: ["Music"],
    preset: "Game Apex, Siege, ARC Raiders",
    own: () => [{ what: "Sound", set: "Sound effects 100 %, dialogue about 50 %, music down", why: "The preset for this game is made for these settings." }],
  },
  { name: "PUBG", is: /pubg|tslgame/i, without: [], preset: "Game PUBG", own: () => [{ what: "Sound", set: "Defaults", why: "The preset for this game is made for these settings." }] },
];

/** The game with advice of its own among the open apps. */
export const openGame = (apps: { name: string; path: string }[]): string | null => GAMES.find((g) => apps.some((a) => g.is.test(a.name) || g.is.test(a.path.split("\\").pop()!)))?.name ?? null;

/** `spatial`: it is on for the EarShotMixer device in Windows. */
export function adviceFor(game: string | null, spatial: boolean): Advice[] {
  const g = GAMES.find((g) => g.name === game);
  return [...(g?.own(spatial) ?? []), ...[OUTPUT, SPATIAL(spatial), MIC, MUSIC].filter((a) => !g?.without.includes(a.what))];
}
