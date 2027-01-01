# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(A Tauri 2 desktop app for Windows; the UI is React in a WebView2 window with its own title bar.)

## Users

PC gamers with a headset who find it on GitHub, play for hours at a time, and want a mixer, an EQ and a clean mic that are free and open source. They open the app between games or calls to switch a sound, drag an app onto a channel, or fix their mic, then close it to the tray; audio keeps running.

## Product Purpose

Free, open-source (AGPL) game audio for Windows. A Game/Media/Chat mixer with per-app routing, an EQ that sits after the user's own spatial sound, loudness equalization per channel and a limiter on the mix, AutoEq headphone correction, an RNNoise-cleaned virtual mic through VB-CABLE, headset plugins (battery, dial, display) and an MCP agent that can tune the sound. Success: a gamer sets it once, hears the game and their friends clearly, and is comfortable through a long session.

## Positioning

Made for gaming and long sessions: the mix is easy to balance and loud sounds can be held down. Works alongside the user's own spatial sound instead of replacing it, with any headset, needs no account, and is open source. Never claim that it protects hearing: loudness at the ear depends on the Windows volume and the headset. Presentation texts name no other company's product, except where a device has to be identified.

## Operating Context

- Lives in the tray; the window is opened briefly and closed again.
- Real devices: headsets, monitors over HDMI, laptop speakers, USB mics, VB-CABLE, the EarShotMixer virtual devices (fxvad).
- Pages: Equalizer, Mixer, Presets, Devices, Mic, Plugins, Settings, Log, first-run Setup.
- Browser preview with mocked devices: `npx vite` in `app/` (query flags `?media`, `?fresh`, `?nocable`).

## Capabilities and Constraints

- Windows only. Dark title bar region is the app's own (minimize, maximize, close to tray).
- Every current feature and setting stays; behaviour is defined in `app/src/App.tsx`, `pages/` and `parts/`.
- Terms in use: channel (Game, Media, Chat), sound (a preset on a channel), correction (per-output AutoEq curve), output (what you listen on), virtual mic (EarShotMixer Mic), Loud / Headroom, bypass.

## Brand Commitments

- Name: EarShotMixer. Logo mark in `app/src/assets`.
- Voice: plain, short sentences that say what happens; no marketing tone inside the app.
- VB-CABLE attribution with its Donate link stays in Setup and on the Mic page (donationware terms).

## Evidence on Hand

No user counts, testimonials or press. Do not invent any.

## Product Principles

1. Audio never waits on the UI: the window can close at any moment and sound keeps going.
2. State tells the truth: what plays where, what is on, what failed.
3. Familiar to anyone who has used a game audio mixer, without copying another product's look or assets.
4. Every control explains itself in one line where its effect is not obvious.
