# Game audio

Where the built-in game presets come from, and what to set in each game. Everything here is one person's tuning by ear or a written guide, retold in our own words. None of it was measured in the games by us.

Last checked: 2026-12-30. An entry whose check is older than six months counts as unverified, and so does one from before a big audio patch of its game.

## Before anything else

- Turn the game's music down or off, and effects up.
- Use one spatial processing only: the game's own, or the one in Windows.
- A preset can't add direction the game doesn't send. It only makes what is there easier to hear.
- Compare a game's preset with Game Footsteps by the blind A/B. If you hear no difference, Game Footsteps is enough.

## The presets

| Preset | For | Source | Status |
|---|---|---|---|
| Game Footsteps | Any game without a preset of its own: CS2, Valorant, Call of Duty, Battlefield 6, Wardogs | [video](https://youtu.be/8uKkHto_thY), late 2025 or newer | Curve from the video |
| Game Escape from Tarkov | Escape from Tarkov | [video](https://youtu.be/Y-qZJ2g1oK4), summer 2025 | Curve from the video, from before version 1.0 |
| Game Apex, Siege, ARC Raiders | Apex Legends, Rainbow Six Siege, ARC Raiders | [video](https://youtu.be/LKZntt5Pp5Y), probably the oldest of the six | Curve from the video for Apex Legends; the game's footsteps are said to have changed in March 2026 |
| Game Arena Breakout | Arena Breakout Infinite | [video](https://youtu.be/3enUCSrvYjA), probably 2025 | Curve from the video |
| Game Delta Force | Delta Force | [video](https://youtu.be/_gWg9tOCVhM), August 2025 | Curve from the video |
| Game PUBG | PUBG | [video](https://youtu.be/sRF-GZsZJMA), probably 2025 | Curve from the video |

The videos are all from the channel stereobites. Their ages are estimated from what is on screen, not from the upload date.

### Merged on 2026-12-31

Nine presets became six, because three were nearly the same as others. The owner chose this from a comparison of the curves. The differences are calculated from the curves, brought to the same loudness. **Nobody listened to them**, in a game or otherwise.

| Gone | In its place (names without "Game" until later that day) | Difference |
|---|---|---|
| Call of Duty | Game Footsteps | 2.0 dB RMS |
| Wardogs + Battlefield 6 | Game Footsteps | 1.1 dB RMS |
| Rainbow Six Siege + ARC Raiders | Game Apex, Siege, ARC Raiders, which is the former Apex Legends curve | 1.0 dB RMS above 120 Hz; below 80 Hz it has much less bass |

The three that went followed written guides only ([Modern Warfare 4](https://dovesonic.com/guides/modern-warfare-4-audio-settings-eq-guide), [Warzone](https://dovesonic.com/guides/warzone-audio-settings-eq-guide), [Siege](https://dovesonic.com/guides/rainbow-six-siege-audio-settings-eq-guide), [ARC Raiders](https://dovesonic.com/guides/arc-raiders-audio-settings-eq-guide), [Wardogs](https://dovesonic.com/guides/wardogs-audio-settings-eq-guide), [Battlefield 6](https://dovesonic.com/guides/battlefield-6-audio-settings-eq-guide)), so nothing made for these games is built in now. Their curves are in this file's history.

## In the game

Troubleshoot in the app shows the rows that are official or from a video (`app/src/gameadvice.ts`), links only the official ones and does not name the videos, and leaves the unverified ones and those whose sources disagree out.

| Game | Set | Status |
|---|---|---|
| VALORANT, spatial sound on in Windows | Speaker Configuration: Auto-Detect. The game then switches its own HRTF off | Official: [Riot, 8.0](https://playvalorant.com/en-us/news/game-updates/valorant-patch-notes-8-0/), January 2024 |
| VALORANT, spatial sound off in Windows | Speaker Configuration: Stereo ([Riot, 8.07](https://playvalorant.com/en-us/news/game-updates/valorant-patch-notes-8-07/)), and HRTF, which works only with Stereo ([Riot, 8.01](https://playvalorant.com/en-us/news/game-updates/valorant-patch-notes-8-01/)) | Official, 2024 |
| Escape from Tarkov | Defaults, music off | From the video |
| Apex Legends | Sound effects 100 %, dialogue about 50 %, music down | From the video |
| Delta Force | Effects 100, music 0, output Headphones. The game's HRTF: the video says off, [a guide](https://dovesonic.com/guides/delta-force-audio-settings-eq-guide) says on. Try both | Sources disagree |
| PUBG | Defaults | From the video |
| Arena Breakout Infinite | The video names nothing | Unknown |
| Modern Warfare 4, Warzone | Audio mix: Headphones. [A patch on 2026-12-07](https://mw4.gg/news/mw4-patch-notes-december-7/) is said to have changed the movement sounds | Unverified, web only |
| Rainbow Six Siege | Dynamic range: Low | Unverified, web only |
| ARC Raiders | Night Mode off when an EQ is on | Unverified, web only |
| Wardogs | Effects at the maximum, 3D spatial sound on | Unverified, web only |
| Battlefield 6 | Stereo, and the Default mix with the preset's compressor (Night Mode without it) | Unverified, web only |

## The curves

| Preset | Bands (Hz, dB, Q) | Preamp |
|---|---|---|
| Game Footsteps | low shelf 70 / -12 / 0.71; peak 2700 / +4 / 1 | -4.1 |
| Game Escape from Tarkov | low shelf 60 / -18 / 0.85; peak 550 / -2 / 1.1; peak 6000 / -3 / 5; high shelf 10000 / +3 / 0.71 | -3.0 |
| Game Apex, Siege, ARC Raiders | low shelf 66 / -18 / 1.35; peak 300 / +4 / 2.2; peak 440 / +3 / 9; peak 3170 / +3 / 4 | -4.9 |
| Game Arena Breakout | low shelf 100 / -12 / 0.71; peak 315 / +6 / 3; peak 6300 / +6 / 3 | -6.1 |
| Game Delta Force | low shelf 68 / -18 / 1.05; high shelf 2000 / +6 / 0.71 | -6.1 |
| Game PUBG | low shelf 58 / -15 / 1.35; high shelf 1000 / +4 / 0.71; peak 3700 / -9 / 9; peak 10500 / -9 / 9 | -4.0 |

Where they differ from the videos:

- Tarkov, Apex Legends, Delta Force and PUBG use a high-pass there. EarShotMixer has none, so a low shelf stands in, fitted to within 0.3 to 0.6 dB RMS between 35 and 1000 Hz (calculated).
- The width of the shelves is not given; 0.71 is assumed.
- The preamps are calculated so that the loudest point is at 0 dB.

## The compressor

All six switch it on with the same values: threshold -24 dB, ratio 2.5:1, attack 5 ms, release 120 ms, makeup 5 dB. These are the owner's, not the videos'. The videos for Footsteps, Tarkov, Arena Breakout and Delta Force put a limiter after the EQ, with thresholds from -6 to -9 dB; the ones for Apex Legends and PUBG use none. In EarShotMixer the compressor comes before the EQ, so the same numbers would not sound the same anyway.

## Not done yet

- Five more videos of [the playlist](https://youtube.com/playlist?list=PLnoFCwSjG3qKs-4FrLUuYhH0qOTExLs55): two on Rainbow Six Siege, one on Black Ops 7 and Warzone, one on Battlefield 6, one on The Finals. They may show whether these games need a preset of their own.
- Gray Zone Warfare: no source with a curve was found. Game Footsteps is a guess for it.
