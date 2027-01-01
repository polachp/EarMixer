import { useEffect, useState } from "react";
import type { Device, SetupApi } from "../api";
import { CABLE_FAILED } from "../api";
import { CableCredit, CableRestart } from "../parts/common";

export function Setup(p: {
  setup: SetupApi;
  detected: Device | undefined;
  hasCable: boolean;
  /** VB-CABLE is installed and waits for a restart of Windows. */
  cableWaits: boolean;
  onCableInstalled(): void;
  onCableSite(): void;
  hasOutputs: boolean;
  onRefresh(): void;
  onDone(): void;
}) {
  const [withCable, setWithCable] = useState(true);
  const [cableError, setCableError] = useState<string>();
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string>();
  const [defaultId, setDefaultId] = useState<string | null>(null);

  // If Windows refuses the second step, the user does it in Windows' own settings: watch for it rather than ask.
  useEffect(() => {
    const check = () => p.setup.defaultOutput().then(setDefaultId, () => {});
    check();
    const poll = setInterval(check, 1500);
    return () => clearInterval(poll);
  }, [p.setup]);

  const installed = p.detected !== undefined;
  const isDefault = installed && defaultId === p.detected!.id;
  const offerCable = !p.hasCable && !p.cableWaits;
  const install = () => {
    const cable = offerCable && (installed || withCable);
    setInstalling(true);
    setError(undefined);
    setCableError(undefined);
    p.setup
      .installDevice(cable)
      .then(
        async (lines) => {
          const failed = lines.find((line) => line.startsWith(CABLE_FAILED));
          if (failed) setCableError(failed.slice(CABLE_FAILED.length));
          else if (cable) p.onCableInstalled();
          // Only VB-CABLE was missing: what Windows plays to is the user's by now.
          if (!installed) await p.setup.makeDefault().catch(() => {}); // refused: the second step says what to do
          await p.setup.defaultOutput().then(setDefaultId, () => {});
          p.onRefresh();
        },
        (e) => setError(String(e)),
      )
      .finally(() => setInstalling(false));
  };

  const step = (done: boolean, title: string, body: React.ReactNode) => (
    <li className={`step${done ? " is-done" : ""}`}>
      <span className="step-mark" aria-hidden="true">
        {done && <svg viewBox="0 0 12 12"><path d="M2.5 6.5 5 9l4.5-5.5" /></svg>}
      </span>
      <div>
        <h3>
          {title}
          {done && <span className="visually-hidden"> (done)</span>}
        </h3>
        {body}
      </div>
    </li>
  );

  return (
    <div className="page">
      <p className="hint">
        EarShotMixer sits between your apps and your headphones. Three steps get it there; the first one is the only one that needs your
        permission.
      </p>
      <ol className="steps">
        {step(
          installed,
          "Install the EarShotMixer audio device",
          <>
            <p className="hint">
              Your apps play into this device, and EarShotMixer passes the sound on to your headphones with your EQ applied. It's a driver signed
              by Microsoft, so Windows will ask for permission once.
            </p>
            {installed && <p className="step-state">Installed as {p.detected!.name}</p>}
            {offerCable && (
              <>
                {installed ? (
                  <h4>The virtual microphone (VB-CABLE) is missing</h4>
                ) : (
                  <ul className="group">
                    <li>
                      <label className="row">
                        <span className="row-title">Also install the virtual microphone (VB-CABLE)</span>
                        <input type="checkbox" role="switch" className="switch" checked={withCable} disabled={installing} onChange={(e) => setWithCable(e.target.checked)} />
                      </label>
                    </li>
                  </ul>
                )}
                <p className="hint">
                  <strong>Important if you talk in Discord, Teams or games.</strong> They hear you through this cable. Without it these don't work: background noise removal on your mic, Pitch, the mic's
                  Loudness equalization (compressor), Mic volume, Mic EQ, Test mic and Tune to my voice. The mixer and the EQ for what you hear work without it.
                </p>
                <p className="hint">Windows has to restart once afterwards. You choose when.</p>
              </>
            )}
            {p.cableWaits && <CableRestart onRestart={p.setup.restartWindows} />}
            {(offerCable || p.cableWaits) && <CableCredit onSite={p.onCableSite} />}
            {cableError && (
              <p className="notice" role="alert">
                <span>VB-CABLE wasn't installed: {cableError} Everything except the microphone works without it.</span>
                <button className="link" onClick={p.onCableSite}>
                  Get it from VB-Audio
                </button>
              </p>
            )}
            {(!installed || offerCable) && (
              <button className={`button${installed ? "" : " button-primary"}`} onClick={install} disabled={installing}>
                {installing ? "Waiting for Windows…" : !installed ? "Install" : cableError ? "Try VB-CABLE again" : "Install VB-CABLE"}
              </button>
            )}
            {error && <p className="notice">{error}</p>}
          </>,
        )}
        {step(
          isDefault,
          "Make it your default output",
          <>
            <p className="hint">
              Happens by itself after step 1. Windows then plays everything into EarShotMixer, and sound pauses until you press Start in step 3.
              From then on EarShotMixer gives the default back when it stops and takes it again when it starts.
            </p>
            {isDefault ? (
              <p className="step-state">Windows is playing into EarShotMixer</p>
            ) : (
              installed &&
              !installing && (
                <p className="notice" role="alert">
                  <span>
                    Windows didn't change the default output. Choose EarShotMixer under Output in Sound settings; this page notices when you've
                    done it.
                  </span>
                  <button className="link" onClick={() => p.setup.openSoundSettings()}>
                    Open Sound settings
                  </button>
                </p>
              )
            )}
          </>,
        )}
        {step(
          p.hasOutputs,
          "Choose what you listen on and press Start",
          <>
            <p className="hint">
              Add your headphones in Devices, then press Start there. For surround in games, turn spatial sound on for the EarShotMixer device
              and off for your headphones, so it's only applied once. Pick any format Windows offers there.
            </p>
            <button className={`button${isDefault && !p.hasOutputs ? " button-primary" : ""}`} onClick={p.onDone} disabled={!installed}>
              Open Devices
            </button>
          </>,
        )}
      </ol>
    </div>
  );
}
