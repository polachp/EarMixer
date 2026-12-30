// Writes the placeholder demo sounds into public/demo. All of it is computed here, nothing is recorded or downloaded.
//
//   node scripts/demo-sounds.mjs [name...]     only those; without a name every one, over whatever is there
import { mkdirSync, writeFileSync } from "node:fs";

const RATE = 24000; // enough for a placeholder, and half the size
const TAU = 2 * Math.PI;
const db = (x) => 10 ** (x / 20);

let seed = 1;
const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = () => random() * 2 - 1;
const silence = (seconds) => new Float32Array(Math.round(seconds * RATE));
const make = (seconds, f) => silence(seconds).map((_, i) => f(i / RATE));

/** A biquad: "low", "high" or "band" (0 dB at `hz`). */
function filter(sound, kind, hz, q = 0.7) {
  const w = (TAU * hz) / RATE, alpha = Math.sin(w) / (2 * q), c = Math.cos(w), a0 = 1 + alpha;
  const [b0, b1, b2] = { low: [(1 - c) / 2, 1 - c, (1 - c) / 2], high: [(1 + c) / 2, -1 - c, (1 + c) / 2], band: [alpha, 0, -alpha] }[kind];
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return sound.map((x) => {
    const y = (b0 * x + b1 * x1 + b2 * x2 + 2 * c * y1 - (1 - alpha) * y2) / a0;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    return y;
  });
}

/** Scaled so its loudest sample is at `peakDb`. */
const at = (sound, peakDb) => {
  const gain = db(peakDb) / sound.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  return sound.map((x) => x * gain);
};
/** Lays the parts, [seconds, sound] each, over one another. What runs past the end comes round to the start, as it is played. */
const mix = (seconds, ...parts) => {
  const out = silence(seconds);
  for (const [start, sound] of parts) sound.forEach((x, i) => (out[(Math.round(start * RATE) + i) % out.length] += x));
  return out;
};

// Formants of a few vowels, Hz.
const VOWELS = [[730, 1090, 2440], [530, 1840, 2480], [390, 1990, 2550], [570, 840, 2410], [440, 1020, 2240], [640, 1190, 2390]];
/** Babble with the shape of speech: a buzz through gliding formants, syllables about four a second, a hiss before some. */
function voice(seconds, hz, size = 1) {
  const buzz = silence(seconds), hiss = silence(seconds), formants = [silence(seconds), silence(seconds), silence(seconds)];
  let phase = 0, syllable = null, next = 0.05, before = VOWELS[0];
  for (let i = 0; i < buzz.length; i++) {
    const t = i / RATE;
    if (t >= next && t < seconds - 0.4) {
      const length = 0.13 + 0.12 * random();
      syllable = { from: t, length, vowel: VOWELS[Math.floor(random() * VOWELS.length)], before, stress: 0.55 + 0.45 * random(), hiss: random() < 0.4, pitch: 0.9 + 0.25 * random() };
      before = syllable.vowel;
      next = t + length + (random() < 0.15 ? 0.22 : 0.05);
    }
    const s = syllable, along = s ? (t - s.from) / s.length : 1;
    const envelope = s && along < 1.25 ? s.stress * Math.min(1, along / 0.18) * Math.min(1, Math.max(0, (1.25 - along) / 0.4)) : 0;
    phase += (hz * (s?.pitch ?? 1) * (1.06 - 0.12 * Math.min(1, along)) * (1 + 0.012 * Math.sin(TAU * 5.2 * t))) / RATE;
    const turn = phase % 1;
    buzz[i] = envelope * ((turn < 0.6 ? Math.sin((Math.PI * turn) / 0.6) ** 2 : 0) - 0.3 + 0.02 * noise());
    hiss[i] = s?.hiss && along < 0.3 ? noise() * s.stress * Math.sin((Math.PI * along) / 0.3) : 0;
    for (let f = 0; f < 3; f++) formants[f][i] = size * (s ? s.before[f] + (s.vowel[f] - s.before[f]) * Math.min(1, along / 0.35) : VOWELS[0][f]);
  }
  // The glottis's edge, then resonators whose frequency moves with the vowels.
  const edge = buzz.map((x, i) => x - 0.9 * (buzz[i - 1] ?? 0));
  const out = filter(filter(hiss, "high", 3500), "low", 8000).map((x) => x * 0.25);
  [[1, 80], [0.5, 100], [0.28, 140]].forEach(([gain, width], f) => {
    const r = Math.exp((-Math.PI * width) / RATE);
    let [y1, y2] = [0, 0];
    edge.forEach((x, i) => {
      const y = (1 - r) * x + 2 * r * Math.cos((TAU * formants[f][i]) / RATE) * y1 - r * r * y2;
      [y2, y1] = [y1, y];
      out[i] += gain * y * 6;
    });
  });
  return out;
}

const burst = (seconds, decay, from = 0.001) => make(seconds, (t) => noise() * Math.min(1, t / from) * Math.exp(-t / decay) * Math.min(1, (seconds - t) * 50));
/** A crack, a thump and a tail. `far`: only what carries. */
const shot = (far = false) => mix(0.7, ...(far ? [[0, filter(burst(0.7, 0.16, 0.006), "low", 900)]] : [[0, burst(0.1, 0.012)], [0, at(filter(burst(0.4, 0.05), "low", 400), -3)], [0.01, at(filter(burst(0.69, 0.18), "band", 1200), -14)]]));
/** Heel, then sole. */
const step = () => mix(0.25, [0, at(filter(burst(0.12, 0.018), "low", 350), 0)], [0.05, at(filter(burst(0.18, 0.03, 0.01), "band", 2200), -8)]);
const steps = (from, to, every, peakDb) => Array.from({ length: Math.round((to - from) / every) }, (_, i) => [from + i * every + 0.02 * random(), at(step(), peakDb - 3 * random())]);
const boom = (seconds) => mix(seconds, [0, at(filter(burst(seconds, 0.5, 0.004), "low", 180), 0)], [0, at(burst(0.3, 0.04), -4)], [0.03, at(filter(burst(seconds - 0.03, 0.9, 0.05), "band", 600), -13)]);
/** Engines and tyres: rumble and hiss that swell as cars go by. */
const traffic = (seconds) => {
  const swell = (t, n) => 0.35 + 0.65 * Math.sin((Math.PI * ((t * n) / seconds + 0.3 * n)) % Math.PI) ** 4; // whole turns: no seam
  const raw = make(seconds, noise);
  const [rumble, tyres] = [filter(raw, "low", 160), filter(filter(raw, "high", 500), "low", 1800)];
  const out = rumble.map((x, i) => x * 2.2 * swell(i / RATE, 2) + tyres[i] * 0.5 * swell(i / RATE, 3));
  const seam = 0.15 * RATE;
  return out.map((x, i) => x * Math.min(1, i / seam, (out.length - i) / seam));
};
const NOTE = (n) => 220 * 2 ** (n / 12);
const pluck = (hz, seconds) => make(seconds, (t) => [1, 2, 3, 4, 5].reduce((s, h) => s + Math.sin(TAU * hz * h * t) * Math.exp(-t * (2 + 1.5 * h)) / h, 0) * Math.min(1, t * 400) * Math.min(1, (seconds - t) * 30));
const CHORDS = [[0, 3, 7, 12], [-4, 0, 3, 8], [-9, -5, 3, 7], [-2, 2, 5, 10]];
const music = () => {
  const beat = 0.5, parts = [];
  CHORDS.concat(CHORDS).forEach((chord, bar) => {
    const loud = bar >= 4, start = bar * 2 * beat;
    for (let n = 0; n < 4; n++) parts.push([start + (n * beat) / 2, at(pluck(NOTE(chord[n]), 0.9), loud ? -16 : -30)]);
    if (!loud) return;
    parts.push([start, at(make(2 * beat, (t) => chord.reduce((s, n) => s + ((NOTE(n) * t) % 1) - 0.5, 0) * Math.min(1, t * 60) * Math.min(1, (2 * beat - t) * 30)), -15)], [start, at(make(2 * beat, (t) => Math.sin(TAU * NOTE(chord[0] - 24) * t) * Math.min(1, t * 100) * Math.min(1, (2 * beat - t) * 30)), -13)]);
    for (const b of [0, 1]) parts.push([start + b * beat, at(make(0.25, (t) => Math.sin(TAU * (45 * t - 9 * Math.exp(-t * 30))) * Math.exp(-t * 14)), -9)], [start + (b + 0.5) * beat, at(filter(burst(0.2, 0.05), "high", 1500), -16)]);
  });
  return mix(8, ...parts);
};

const SOUNDS = {
  "voice-quiet": () => at(voice(6, 115), -34),
  "voice-loud": () => at(voice(6, 135), -5),
  "voice-mixed": () => mix(9, [0, at(voice(2.9, 115), -34)], [3, at(voice(2.9, 135), -5)], [6, at(voice(2.9, 205, 1.15), -20)]),
  "voice-noisy": () => mix(8, [1.5, at(voice(5.5, 115), -14)], [0, at(traffic(8), -20)]),
  "game-firefight": () => mix(8, ...steps(0.1, 2.6, 0.42, -30), ...[2.8, 2.92, 3.04, 3.9, 4.02, 4.14, 4.26].map((t) => [t, at(shot(), -4)]), ...[3.4, 3.55, 5.1, 5.3, 5.5, 6.6].map((t) => [t, at(shot(true), -20)]), ...steps(5, 7.6, 0.33, -32)),
  "game-footsteps": () => mix(8, ...steps(0.1, 7.7, 0.48, -32), [3.6, at(shot(), -8)], [6.7, at(shot(true), -22)]),
  "game-explosion": () => mix(8, [0.8, at(boom(3.5), -3)], ...steps(4, 7.7, 0.45, -34)),
  "media-music": music,
  "media-film": () => mix(9, [0, at(voice(2.4, 105), -30)], [2.5, at(voice(2.2, 200, 1.15), -33)], [4.9, at(boom(2.5), -4)], ...[5.6, 5.8, 6, 7].map((t) => [t, at(shot(), -7)]), [7.3, at(voice(1.6, 105), -14)]),
  "media-podcast": () => mix(9, [0, at(voice(3.2, 110), -9)], [3.3, at(voice(2.6, 210, 1.15), -30)], [6, at(voice(2.9, 110), -9)]),
};

const wav = (sound) => {
  const data = Buffer.alloc(44 + sound.length * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(36 + sound.length * 2, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  [1, 1].forEach((x, i) => data.writeUInt16LE(x, 20 + 2 * i)); // PCM, mono
  data.writeUInt32LE(RATE, 24);
  data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(sound.length * 2, 40);
  sound.forEach((x, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), 44 + 2 * i));
  return data;
};

const names = process.argv.slice(2);
const unknown = names.filter((n) => !SOUNDS[n]);
if (unknown.length) throw new Error(`no sound: ${unknown.join(", ")}. Have: ${Object.keys(SOUNDS).join(", ")}`);
const folder = new URL("../public/demo/", import.meta.url);
mkdirSync(folder, { recursive: true });
for (const name of names.length ? names : Object.keys(SOUNDS)) {
  seed = 1 + Object.keys(SOUNDS).indexOf(name) * 1000; // the same file every time
  const sound = SOUNDS[name]();
  if (!sound.every(Number.isFinite)) throw new Error(`${name} is broken`);
  writeFileSync(new URL(`${name}.wav`, folder), wav(sound));
  console.log(`${name}: ${sound.length / RATE} s, peak ${(20 * Math.log10(sound.reduce((m, x) => Math.max(m, Math.abs(x)), 0))).toFixed(1)} dBFS`);
}
