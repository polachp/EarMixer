---
name: verify-earshotmixer
description: Drive the EarShotMixer UI in headless Chrome on its mock backend and screenshot it, to prove a change to app/src works. Use after any UI, settings or preset change, or when a UI bug is reported.
---

# Verify EarShotMixer

Drives the real React UI with real mouse and key events against the mock backends in `app/src/api.ts`. No audio device, no Tauri, no installed app.

Run everything from the repo root.

## Launch

Nothing to launch by hand. `drive.mjs` starts its own Vite server on a free port, starts its own headless Chrome with a throwaway profile, and stops both. Needs `npm ci` in `app/` and Chrome (`CHROME=<path>` if it is elsewhere).

## Doctor

```
node .claude/skills/verify-earshotmixer/drive.mjs run "go /" "see button.nav::Devices" "shot doctor"
```

Exit 0 means the server, Chrome and the app all render.

## Drive

```
node .claude/skills/verify-earshotmixer/drive.mjs journeys mixer      # a page: the ones you changed, eight at a time (JOBS=1: one by one)
node .claude/skills/verify-earshotmixer/drive.mjs journeys undo mic   # journeys and pages; a name that is both is the page
node .claude/skills/verify-earshotmixer/drive.mjs run <step>...       # your own; the step list is at the top of drive.mjs
```

Run the pages your change touches, once. The pages are the files in [features/](features/README.md). Without a name it runs all of them, which GitHub does after a merge to main (`journeys.yml`). Only failures are printed, and a last line with the count and the time.

The viewport is 1040x700, the app's window. For the smallest window the app allows: `WIDTH=860 HEIGHT=600`.

Mock switches, on the URL: `/?fresh` (nothing set up), `/?nocable` (no VB-CABLE; `&cablefail`: installing it goes wrong), `/?media`, `/?chat` (that channel's device exists), `/?chat44` (the Chat device at 44.1 kHz), `/?many` (three more outputs, six in all), `/?eight` (eight outputs and eight mics), `/?apps` (eight more apps in the Mixer, twelve in all), `/?away` (the headset is switched off), `/?stuck` (Windows lists the headset and won't open it), `/?micfail` (the mic won't open), `/?nodefault` (Windows refuses to change its default output), `/?taken` (another program owns Ctrl+Shift+F11), `/?g535` (a Logitech G535 and a second Realtek output, listed first, and the G535 is the headset; `&battery=18` or `&charging` say how it is, `window.headset({ online: false })` changes it later; `g535=sample` gives it a name without a brand, for the README pictures), `/?trouble` (the first output muted in Windows, calls and Spotify sent elsewhere, chrome muted, Discord on another mic), `/?once` (spatial sound only on the EarShotMixer device), `/?unread` (Windows answers none of Troubleshoot's questions), `/?switchedoff` (our device is disabled in Windows), `/?noplugin` (no headset with a plugin is plugged in), `/?x200` (a headset without a table, for the guided check; `x200=quiet` says nothing, `=power` and `=charging` only that, `x200=windows` drops out of the device list). `/?flyout` and `/?widget` show the quick controls' window; the app itself runs in a frame out of sight, with the other switches passed on.

Add a journey to `journeys.mjs` for each UI bug reported: watch it fail, fix, watch it pass. Put its name on its page in `pages` at the end of the file; a journey on no page is an error.

## Evidence

Screenshots go to a new temp folder, printed on the last line. To keep them, set `OUT` to an absolute path, for example `OUT="$PWD/.claude/skills/verify-earshotmixer/evidence"` (gitignored). Open them: "passed" says the selectors were found, not that the page looks right. A failed journey saves `FAIL-<name>.png`.

## README screenshots

```
OUT="$PWD/docs/images" SCALE=2 node .claude/skills/verify-earshotmixer/drive.mjs journeys readme
```

Writes `mixer`, `equalizer`, `devices`, `mic` and `quick`. Look at them before committing.

## Cleanup

Automatic, including after a failure. Screenshots stay. Never stop a `node`, `chrome` or `EarShotMixer` process by name.

## What this cannot prove

The engine, the Tauri commands, the tray, the hotkeys, the real MCP endpoint, headset hardware, and anything about sound. Those need the checks in `check.ps1`, or a person at the dev build (see AGENTS.md). AutoEq is not mocked: the headphone picker downloads from GitHub.
