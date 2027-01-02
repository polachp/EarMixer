# EarMixer

Free game audio for Windows: a parametric EQ that sits after the user's own spatial sound, a Game / Media / Chat mixer with per-app routing, AutoEq headphone correction, an RNNoise mic through VB-CABLE, headset plugins (Arctis Nova Pro Wireless, Logitech G535, a guided check for the rest) and a local MCP endpoint an agent can tune the sound through. AGPL-3.0. [README.md](README.md) is the short product page, [docs/guide.md](docs/guide.md) what every part does in detail, [PRODUCT.md](PRODUCT.md) the audience and purpose, [DESIGN.md](DESIGN.md) the look.

## The layout

| Where | What |
|---|---|
| `src/` | The audio engine crate. WASAPI, EQ, mixing, routing, mic, headset protocol. `src/headsets/` has one table per headset. `cargo run` is a CLI for it. |
| `app/src-tauri/` | The Tauri 2 shell: commands, setup, autostart, the quick controls' windows, the MCP server, handing the Windows default back. |
| `app/src/` | The React UI. `App.tsx` holds the state, `pages/` has one file per page (Troubleshoot and the headset check are beside `App.tsx`), `parts/` what several pages use (a channel's page is `parts/Equalizer.tsx`, the Mic page has it too), `api.ts` the Tauri and mock backends. |
| `app/src/styles/` | The styles by page and shared part. `main.tsx` imports them, and that order decides which rule wins. |
| `app/public/demo/` | The demo sounds, one file each. Replacing one: [docs/development.md](docs/development.md). |
| `examples/` | Hardware probes and measurement tools (`latency.rs`, `soak.rs`, `wakes.rs`, `miclatency.rs`). |
| `tools/` | PowerShell for load, stall and mic tests. |
| `.claude/skills/verify-earmixer/` | Drives the UI in headless Chrome: `journeys.mjs` has the journeys, `features/` what each page should do. |
| `docs/roadmap.md` | A dated log of what was built, what was measured and what is still unproven. Read it before trusting a number. |

## Trying a change without touching the live setup

The installed app is the user's live audio. It runs in the tray and owns the Windows default output. Never stop a EarMixer process by name, and never assume the thing you started is the only one running.

```
cd app && npm run dev          # the UI alone in a browser, mock backend, no audio. ?nocable fakes a PC without VB-CABLE.
cd app && npm run tauri:dev    # "EarMixer dev": a second app beside the installed one, its own identifier and settings
```

The dev build never opens the mic path, because that would fight the installed app for the cable, and it does not register autostart.

Before any soak or tone run, read the installed app's last `engine Running` line and send the dev engine somewhere else. The tone tools measure whatever is on the output they listen to, so a shared output or a channel carrying live audio gives numbers that are about the other app, not about your change.

## Checks

Test only what your change touches, once: the type check, the unit tests of the code you changed, and the journeys of the pages you changed. The whole set runs on GitHub after the merge to main, not on the owner's PC. A failure that has nothing to do with your change is one line in the PR; don't look into it. If an unstable test like that stops the commit, commit once more.

`.githooks/pre-commit` does the first two at the commit, so don't run them before it as well: `check.ps1 -Staged` picks the steps that fit the staged files, and none for docs. In a new clone: `git config core.hooksPath .githooks`, then `npm ci` in `app/`. Where the hook is not set (`git config core.hooksPath` prints nothing), run `pwsh -File check.ps1 -Staged` yourself after `git add`.

The steps, all of them with `pwsh -File check.ps1`; it stops at the first failure:

```
cargo test                            # the engine: EQ math, mixing, routing, headset protocol, mic
cd app && npm run check               # curve math, agent protocol, settings, tray, devices, battery, updates
cd app && npm run build               # tsc, which is the only type check the UI gets
cd app/src-tauri && cargo test --lib  # the shell: token auth, elevation, default handback
```

On GitHub, on every push to main and not on a pull request: `build.yml` runs the tests and builds the NSIS installer (also on every `v*` tag), and `journeys.yml` runs all journeys beside it, so a failed journey doesn't hold up a build. A release is still a manual `gh release`.

Never skip, delete or loosen a check to get a pass. If a check is wrong, say so and show why.

## Proving a UI change

```
node .claude/skills/verify-earmixer/drive.mjs journeys mixer   # the pages you changed; mock backend, prints failures and where the screenshots are
```

A page is a file in the skill's `features/`; a new journey needs a page. Open the screenshots. How to add a journey and what this cannot prove: [the skill](.claude/skills/verify-earmixer/SKILL.md).

## Ways to hurt the live setup

- Pressing Start in `npm run tauri:dev` plays real audio and takes the Windows default output.
- The Output's slider and Mute there are the Windows volume of the EarMixer device, which the installed app plays at too.
- `cargo run` and the programs in `examples/` open real audio devices.
- `npm run upgrade` replaces the installed app.
- `cargo test -- --ignored` writes to the real Task Scheduler.

Ask before any of these.

## Surfaces a change has to hit

A behaviour is usually reachable from more than one place. When you change one, say in the report which of these applied:

- The page in `app/src/pages/` (a channel's: `app/src/parts/Equalizer.tsx`) and whatever state it needs in `App.tsx`.
- The hotkeys (`app/src/hotkeys.ts`), which act on the Game channel and the mic.
- The quick controls (`app/src/Quick.tsx`, windows in `app/src-tauri/src/quick.rs`): the tray flyout and the desktop widget. They show what `App.tsx` sends and answer with ids (`app/src/tray.ts`); they never mount `App`.
- The MCP agent (`app/src/agent.ts`, `app/src-tauri/src/agent.rs`) and its `get_state`.
- Saved settings in `app/src/store.ts`, including a migration when the shape changes.
- `docs/roadmap.md` for what was measured, `docs/guide.md` when the user-visible behaviour or a published number changes, and `README.md` when what it says is no longer true.

A fork, `freeseries-linux` on branch `linux-port`, consumes the engine code and the settings shape. Shared files in `src/` now have a second reader; Windows-only paths are cfg-gated there.

## Finishing a change

1. The checks your change touches pass, and you saw them pass: the commit hook, and for a UI change the journeys of its pages.
2. Anything visible was seen in a screenshot, in every state it has. The `readme` journey re-shoots the README set into `docs/images/`: see the skill.
3. `docs/roadmap.md` has a dated entry for what was built and what is still unproven on hardware.
4. The docs that describe the behaviour say the new behaviour.
5. A measured number in `docs/guide.md` matches the measurement it came from, and the roadmap says how it was measured.
