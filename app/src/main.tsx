import React from "react";
import ReactDOM from "react-dom/client";
// The order of the styles decides which rule wins: keep it.
import "./styles/base.css";
import "./styles/frame.css";
import "./styles/controls.css";
import "./styles/equalizer.css";
import "./styles/columns.css";
import "./styles/effects.css";
import "./styles/presets.css";
import "./styles/listening-tests.css";
import "./styles/preset-rules.css";
import "./styles/page.css";
import "./styles/rows.css";
import "./styles/steps.css";
import "./styles/mixer.css";
import "./styles/fader.css";
import "./styles/mixer-output.css";
import "./styles/meters.css";
import "./styles/mic.css";
import "./styles/log.css";
import "./styles/small-windows.css";
import "./styles/voice-setup.css";
import "./styles/device-icons.css";
import "./styles/effects-advanced.css";
import "./styles/mic-test.css";
import "./styles/info-tip.css";
import "./styles/quick.css";
import "./styles/headset-check.css";
import "./styles/troubleshoot.css";
import "./styles/mixer-past-apps.css";
import App from "./App";
import Quick from "./Quick";
import { githubAutoEq, mockAgent, mockCheck, mockHeadset, mockApps, mockEngine, mockHotkeys, mockInfo, mockLog, mockMic, mockQuick, mockSetup, mockSound, mockStartup, mockTray, mockWindow, tauriAgent, tauriCheck, tauriHeadset, tauriApps, tauriEngine, tauriHotkeys, tauriInfo, tauriLog, tauriMic, tauriQuick, tauriSetup, tauriSound, tauriStartup, tauriTray, tauriWindow } from "./api";
import { localSettings } from "./store";

const inTauri = "__TAURI_INTERNALS__" in window;
const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
const quick = location.search.match(/flyout|widget/)?.[0];

// The quick controls' windows load this page too. They must not mount App: it would be a second controller of the engine.
if (quick) {
  root.render(
    <React.StrictMode>
      <Quick api={inTauri ? await tauriQuick() : mockQuick()} widget={quick === "widget"} />
    </React.StrictMode>,
  );
} else {
  const [engine, win, log, startup, setup, info, hotkeys, apps, agent, headset, mic, tray, check, sound] = inTauri
    ? await Promise.all([tauriEngine(), tauriWindow(), tauriLog(), tauriStartup(), tauriSetup(), tauriInfo(), tauriHotkeys(), tauriApps(), tauriAgent(), tauriHeadset(), tauriMic(), tauriTray(), tauriCheck(), tauriSound()])
    : [mockEngine(), mockWindow(), mockLog(), mockStartup(), mockSetup(), mockInfo(), mockHotkeys(), mockApps(), mockAgent(), mockHeadset(), mockMic(), mockTray(), mockCheck(), mockSound()];

  root.render(
    <React.StrictMode>
      <App engine={engine} win={win} log={log} startup={startup} setup={setup} info={info} hotkeys={hotkeys} apps={apps} agent={agent} headset={headset} mic={mic} tray={tray} check={check} sound={sound} autoStart={!(inTauri && import.meta.env.DEV)} autoEq={githubAutoEq()} settings={localSettings()} />
    </React.StrictMode>,
  );
}
