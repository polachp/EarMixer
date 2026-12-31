# EarShotMixer

Free, open-source sound control for Windows gamers: a mixer, an EQ and a clean microphone, for any headset.

**Do you play for hours and want to go easier on your ears? EarShotMixer helps: hear quiet steps without turning everything up, and have loud blasts turned down.** It only helps if you also keep the listening volume reasonable.

Bring footsteps and your friends forward without raising the rest. No account, no ads, no telemetry. If you use spatial sound in Windows, you keep it: the EQ runs after it.

![The Mixer: Game, Media and Chat channels, the Balance and the Output](docs/images/mixer.png)

## Mix your game, music and friends

Game, Media and Chat each have their own volume; you add Media and Chat when you want them. Drag Discord onto Chat and Spotify onto Media, and they stay there. Balance trades everything else against the voices in Chat, and the Output sets the volume of it all.

## Shape the sound

![The equalizer on the Game channel](docs/images/equalizer.png)

- **Every channel has its own parametric EQ.** Drag the curve over a live spectrum, or start from a preset such as Game Footsteps, Chat Voice clarity or one made for your game.
- **Presets load by themselves**, for a game when it opens or for a headset when it starts playing.
- **Blind A/B** plays two presets at matched loudness and hides their names until you pick.
- **Headphone correction** comes from the AutoEq database: search for your model and pick it.
- **The ear test** measures roughly how your headset sounds to your own ears and can save the result as a preset.

## Easier on the ears in long sessions

- **Loudness equalization**, a compressor on each channel, with its own switch: "Soften loud sounds" turns explosions and shouting down, and Boost brings quiet sounds up.
- **A limiter on the whole mix** is always on. When a boosted preset or several channels together would go over full scale, it turns the peaks down instead of letting them clip.
- **Chat can be cleaned too**: remove the fan or keyboard noise in your friends' voices.
- **The Media Late night preset** adds bass and treble for listening at low volume.

With quiet sounds easier to hear, you can listen at a lower volume. That part is up to you: how loud it gets in your ears depends on the Windows volume and your headset, and EarShotMixer doesn't measure it.

## Sound clear on the mic

![The Mic page: noise removal, pitch and Tune to my voice](docs/images/mic.png)

Remove background noise and change your pitch. The mic has the same compressor as the channels, so your voice stays at a more even level, and "Tune to my voice" sets it from four short takes. Discord and games then use a virtual microphone called EarShotMixer Mic.

## Know your headset

EarShotMixer works with any headset Windows can play to. Put your devices in order, and when one is unplugged the sound moves to the next.

For [some wireless headsets](docs/headsets.md#supported-headsets) a plugin also shows the battery and when the headset is switched off. Windows can notify you at 20, 10 and 5 %. For the others, "Detect headset features" checks what yours reports; many report only some of it.

## Switch without opening the app

<img src="docs/images/quick.png" width="141" alt="Quick controls: outputs and microphones as icons, the battery, and the Mic live button">

Right-click the tray icon to change output or microphone, or to turn the mic off. The same panel can stay on your desktop as a widget. Global shortcuts work inside games.

## Also in the box

- Troubleshoot checks the whole way of the sound and the microphone with one button and offers a fix for what it finds.
- Export all settings to one file and import them on another PC.
- Check for a new version from Settings, or once a day if you switch that on.
- Let an AI agent tune the sound with you, through a local MCP server that is off by default. Settings has the setup for Claude Code, ChatGPT, Codex, Antigravity, Cursor and VS Code to copy.

## Install

You need Windows 11 (x64).

1. Download the installer from [the latest release](https://github.com/polachp/EarShotMixer/releases/latest). It is not code-signed, so SmartScreen may warn: More info, then Run anyway.
2. Open EarShotMixer and follow Setup. Step 1 installs a virtual audio device, signed by Microsoft, and VB-CABLE, with one admin prompt.
3. Restart Windows when it suits you. The microphone works after that; the mixer and the EQ don't need it.

The microphone runs through VB-CABLE by VB-Audio Software, from [www.vb-cable.com](https://www.vb-cable.com). VB-CABLE is donationware, all participations are welcome: [donate](https://vb-audio.com/Cable/). If you don't want the microphone, switch VB-CABLE off in step 1. If installing it from Setup fails, install it from that page. Version 0.4.0 and older don't bring it along; there, always install it from that page.

If you use spatial sound, turn it on for the EarShotMixer device and off for your headphones.

## More

- [What every part does](docs/guide.md), with how it works and the latency it adds
- [The presets for games](docs/game-audio.md): their sources, and what to set in each game
- [Supported headsets, and how to add one](docs/headsets.md)
- [Building and developing](docs/development.md)
- [Roadmap](docs/roadmap.md): what was built, measured and is still unproven. The app is used daily on one PC so far.

The screenshots use sample devices and data.

## License

AGPL-3.0-or-later. EarShotMixer is a modified fork of [FreeSeries](https://github.com/noxire-dev/freeseries) by noxire-dev, changed since December 2026. Third-party material is listed in [THIRD-PARTY.md](THIRD-PARTY.md).
