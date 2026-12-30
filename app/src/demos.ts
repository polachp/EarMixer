// The demo sounds: `public/demo/<file>.wav`. To replace one, put another file there under the same name.
// Any rate, mono or stereo. It plays round and round, so it should start and end quietly.

export interface DemoSound { file: string; name: string }

const VOICES: DemoSound[] = [
  { file: "voice-quiet", name: "Quiet" },
  { file: "voice-loud", name: "Loud" },
  { file: "voice-mixed", name: "Mixed loudness" },
  { file: "voice-noisy", name: "Noisy (traffic)" },
];

/** By channel key, the first one picked at the start. */
export const DEMOS: Record<string, DemoSound[]> = {
  main: [
    { file: "game-firefight", name: "Firefight" },
    { file: "game-footsteps", name: "Footsteps" },
    { file: "game-explosion", name: "Explosion" },
  ],
  media: [
    { file: "media-music", name: "Music" },
    { file: "media-film", name: "Film" },
    { file: "media-podcast", name: "Podcast" },
  ],
  chat: VOICES,
  mic: VOICES,
};

/** The file as the engine takes it (demo.rs): left and right in turn at 48 kHz. Offline: nothing here can be heard. */
export async function demoSamples(file: string): Promise<Float32Array> {
  const found = await fetch(`/demo/${file}.wav`);
  if (!found.ok) throw new Error(`demo/${file}.wav: HTTP ${found.status}`);
  const sound = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await found.arrayBuffer());
  const left = sound.getChannelData(0);
  const right = sound.numberOfChannels > 1 ? sound.getChannelData(1) : left;
  const samples = new Float32Array(left.length * 2);
  left.forEach((x, i) => {
    samples[2 * i] = x;
    samples[2 * i + 1] = right[i];
  });
  return samples;
}
