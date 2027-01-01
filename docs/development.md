# Building and developing

You need Windows 11, Rust (stable), Node 22 or newer and the Tauri 2 prerequisites (WebView2 ships with Windows 11).

```
cd app
npm ci
npm run tauri build -- --bundles nsis   # installer in app/src-tauri/target/release/bundle/nsis
```

`npm run upgrade` builds and installs a new version over the old one and keeps your settings. Over an installed EarShotMixer (the name until issue #195) it does the same: the new app replaces it and copies its settings.

To work on the code, turn on the commit check once. It runs what fits the files of each commit; `check.ps1` alone runs everything:

```
git config core.hooksPath .githooks
pwsh -File check.ps1
```

`cd app && npm run dev` opens the UI in a browser with a mock backend and no audio. `npm run tauri:dev` builds "EarMixer dev", which runs beside the installed app.

The demo sounds are `app/public/demo/<name>.wav`. To replace one, put your file there under the same name (any sample rate, mono or stereo; it loops, so it should start and end quietly) and build. The names in the dropdowns are in `app/src/demos.ts`. Those there now are placeholders computed by `node app/scripts/demo-sounds.mjs`, which writes over the files you name, or over all of them.

[AGENTS.md](../AGENTS.md) is the working brief for people and agents: the layout, what can disturb live audio, and what finishing a change means. [architecture.md](architecture.md) has the decisions behind the design.
