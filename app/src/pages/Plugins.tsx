import { Fragment, useState } from "react";
import type { LearnedHeadset, HeadsetFeatures, HeadsetState } from "../api";
import { shortName } from "../devices";
import type { DeviceIcon } from "../deviceicons";
import { ALERT_LEVELS, DEFAULT_ALERTS, alertSteps, batteryOf, inDeviceName } from "../headset";
import type { BatteryAlerts } from "../headset";
import type { ScreenMode, ScreenSettings } from "../screen";
import { usePopover } from "../parts/common";
import { BatteryChip, DeviceIconSvg } from "../parts/DeviceIcon";
import { InfoTip, SwitchRow } from "../parts/InfoTip";

const SCREEN_MODES: { mode: ScreenMode; label: string; detail: string }[] = [
  { mode: "stock", label: "The headset's own screen", detail: "EarShotMixer only draws on it while you turn the dial." },
  { mode: "ours", label: "EarShotMixer screen", detail: "The time, the battery and the sound you have on." },
  { mode: "off", label: "Dark", detail: "Nothing, until you turn a knob." },
];

/** The row with the battery levels Windows notifies at, for one headset. */
function AlertsRow(p: { name: string; /** What there is to know about this headset's levels. */ info?: string; alerts: BatteryAlerts; onAlerts(next: BatteryAlerts): void }) {
  const picked = p.alerts[p.name] ?? DEFAULT_ALERTS;
  return (
    <li className="row">
      <span className="row-title">{p.info ? <InfoTip text="Windows notification at">{p.info}</InfoTip> : "Windows notification at"}</span>
      <span className="alert-levels" role="group" aria-label={`${shortName(p.name)}: Windows notification at`}>
        {ALERT_LEVELS.map(({ percent }) => (
          <label key={percent}>
            <input type="checkbox" className="checkbox" checked={picked.includes(percent)} onChange={(e) => p.onAlerts({ ...p.alerts, [p.name]: e.target.checked ? [...picked, percent] : picked.filter((l) => l !== percent) })} />
            {percent} %
          </label>
        ))}
      </span>
    </li>
  );
}

/** An output the guided check can be started for. `state`: "Has a plugin", "Learned" or nothing. */
export interface Detectable { id: string; name: string; hardware: string; icon: DeviceIcon; state: string }

/** Starts the guided check for any output: a headset EarShotMixer doesn't recognise, or one to check again. */
function DetectFeatures(p: { devices: Detectable[]; onDetect(device: Detectable): void }) {
  const [open, setOpen] = useState(false);
  const { box, trigger } = usePopover(open, () => setOpen(false));
  return (
    <>
      <h2>
        <InfoTip text="Headset not listed?">Finds out whether a headset reports its battery, charging and when it is switched off.</InfoTip>
      </h2>
      <div className="actions actions-tight detect">
        <button ref={trigger} className="button" aria-expanded={open} disabled={p.devices.length === 0} onClick={() => setOpen(!open)}>
          Detect headset features
        </button>
        {open && (
          <div ref={box} className="rail-list" role="group" aria-label="Device to check">
            {p.devices.map((d) => (
              <button key={d.id} className="rail-item" onClick={() => p.onDetect(d)}>
                <DeviceIconSvg icon={d.icon} />
                <span className="row-title">{d.name}</span>
                <small>{d.state}</small>
              </button>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The explanation of the Plugins page, on its title in the toolbar (App.tsx). */
export const PluginsTitle = () => (
  <InfoTip text="Plugins">
    <p>Extras for the hardware you have plugged in. A plugin appears by itself when its device does.</p>
    <p>Each plugin is a small table describing a device, written by someone who owns it and shipped with EarShotMixer.</p>
  </InfoTip>
);

/**
 * Plugins are what EarShotMixer knows about particular hardware. One shows up here while its device
 * is plugged in, and its page is built from what that device's table says it can do.
 */
export function Plugins(p: {
  headset: HeadsetFeatures | null;
  state: HeadsetState | undefined;
  channels: { key: string; label: string }[];
  /** The channel the dial sets against Game. None: there is only one channel. */
  /** The dial sets the balance, which needs a Chat channel. */
  hasChat: boolean;
  dial: boolean;
  onDial(enabled: boolean): void;
  display: boolean;
  onDisplay(enabled: boolean): void;
  screen: ScreenSettings;
  onScreen(next: ScreenSettings): void;
  /** The user's choices, by "model:key". */
  headsetSettings: Record<string, number>;
  onHeadsetSetting(key: string, value: number): void;
  batteryAlerts: BatteryAlerts;
  onBatteryAlerts(next: BatteryAlerts): void;
  /** Headsets the guided check learned to read. */
  learned: (LearnedHeadset & { tells: string; tellsBattery: boolean })[];
  onForget(name: string): void;
  /** Every output a check can be started for. */
  detectable: Detectable[];
  onDetect(device: Detectable): void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const detect = <DetectFeatures devices={p.detectable} onDetect={p.onDetect} />;
  const learned = p.learned.length > 0 && (
    <>
      <h2>
        <InfoTip text="Learned from a check">
          EarShotMixer uses only what the check detected. It listens and never asks, so after a start it knows nothing until the headset says something: one
          that was already off counts as on.
        </InfoTip>
      </h2>
      <ul className="group">
        {p.learned.map((l) => {
          const battery = batteryOf([l], l.name);
          return (
          <Fragment key={l.name}>
          <li className="row">
            <span className="row-title" title={l.name}>
              {shortName(l.name)}
              <small>Tells: {l.tells}</small>
            </span>
            {battery && battery.kind !== "off" && <BatteryChip battery={battery} device={shortName(l.name)} />}
            {l.online !== null ? (
              <span className="row-detail">{l.online ? "Switched on" : "Switched off"}</span>
            ) : (
              l.charging === null && l.battery === null && <span className="row-detail">Not heard from yet</span>
            )}
            <button className="link link-danger" onClick={() => p.onForget(l.name)}>
              Stop using
            </button>
          </li>
          {l.tellsBattery && <AlertsRow name={l.name} alerts={p.batteryAlerts} onAlerts={p.onBatteryAlerts} />}
          </Fragment>
          );
        })}
      </ul>
    </>
  );
  if (!p.headset && learned)
    return (
      <div className="page">
        {detect}
        {learned}
      </div>
    );
  if (!p.headset) {
    return (
      <div className="page">
        <p className="hint">Nothing EarShotMixer has a plugin for is plugged in right now.</p>
        {detect}
      </div>
    );
  }
  const status = [
    p.state?.online === false ? "Headset switched off" : p.state?.online ? "Connected" : null,
    p.state?.online && p.state.charging ? "charging" : null,
    p.state?.online && p.state.battery !== null ? `battery ${Math.round(p.state.battery * 100)}%` : null,
    p.state?.online && p.state.micMuted ? "mic muted" : null,
  ].filter(Boolean).join(", ");

  if (open !== p.headset.model) {
    return (
      <div className="page">
        <ul className="group">
          <li>
            <button className="row row-link" onClick={() => setOpen(p.headset!.model)}>
              <span className="row-title">{p.headset.model}</span>
              <span className="row-detail">{status}</span>
              <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>
            </button>
          </li>
        </ul>
        {detect}
        {learned}
      </div>
    );
  }

  const controls = p.headset.dial || p.headset.settings.length > 0;
  return (
    <div className="page">
      <div className="actions actions-tight">
        <button className="link" autoFocus onClick={() => setOpen(null)}>
          All plugins
        </button>
      </div>
      <h2>
        {controls ? (
          p.headset.model
        ) : (
          <InfoTip text={p.headset.model}>The headset tells EarShotMixer its battery and when it is switched off, so the sound can move to your next device.</InfoTip>
        )}
      </h2>
      <p className="hint">{status}</p>
      {/* shortcut: every table so far has a battery, hide this for one that doesn't */}
      <h2>Low battery</h2>
      <ul className="group">
        <AlertsRow name={inDeviceName(p.headset.model)} info={p.headset.batterySteps ? alertSteps(p.headset.batterySteps).replace(/ %/g, "\u00a0%") : undefined} alerts={p.batteryAlerts} onAlerts={p.onBatteryAlerts} />
      </ul>
      {controls && (
        <>
          <h2>Controls</h2>
          <ul className="group">
            {p.headset.dial && (
              <SwitchRow title="The ChatMix dial sets the Mixer's balance" on={p.dial} onSwitch={p.onDial}>
                The slider in the Mixer makes the same balance. SteelSeries GG wants the dial for itself, so close it if the dial doesn't respond.
              </SwitchRow>
            )}
            {p.headset.dial && p.headset.display && (
              <li>
                <label className={`row${p.dial ? "" : " is-unused"}`}>
                  <span className="row-title">Show the balance on its display while the dial turns</span>
                  <input type="checkbox" role="switch" className="switch" checked={p.display} disabled={!p.dial} onChange={(e) => p.onDisplay(e.target.checked)} />
                </label>
              </li>
            )}
            {p.headset.settings.map((s) => {
              const value = p.headsetSettings[`${p.headset!.model}:${s.key}`];
              return (
                <li key={s.key}>
                  <label className="row">
                    <span className="row-title">{s.label}</span>
                    <select value={value ?? ""} onChange={(e) => p.onHeadsetSetting(s.key, Number(e.target.value))}>
                      {/* The headset doesn't say what it is set to, so until the user picks, we don't pretend to know. */}
                      {value === undefined && <option value="">As it is</option>}
                      {Array.from({ length: s.max - s.min + 1 }, (_, i) => (
                        <option key={i} value={s.min + i}>
                          {s.names[i] ?? s.min + i}
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              );
            })}
          </ul>
          {p.headset.dial && !p.hasChat && <p className="hint hint-below">The dial needs a Chat channel: add it in the Mixer.</p>}
        </>
      )}

      {p.headset.display && (
        <>
          <h2>Display</h2>
          <ul className="group" role="radiogroup" aria-label="What the display shows">
            {SCREEN_MODES.map((m) => (
              <li key={m.mode} className="row">
                <input id={`screen-${m.mode}`} type="radio" name="screen" aria-label={m.label} checked={p.screen.mode === m.mode} onChange={() => p.onScreen({ ...p.screen, mode: m.mode })} />
                <span className="row-title">
                  <InfoTip text={m.label}>{m.detail}</InfoTip>
                </span>
                {/* The rest of the row picks it, as in SwitchRow. */}
                <label htmlFor={`screen-${m.mode}`} className="row-switch" />
              </li>
            ))}
          </ul>
          <h2>
            <InfoTip text="Burn-in protection">
              An OLED keeps a ghost of whatever sits still on it for months. EarShotMixer can only protect the screen while it is the one drawing:
              with the headset's own screen selected, that is up to the headset. The dial and the volume knob show up on the EarShotMixer screen;
              anything else you do on the headset gives it its own screen back for ten seconds, so its menu stays usable.
            </InfoTip>
          </h2>
          <ul className="group">
            <li>
              <label className={`row${p.screen.mode === "ours" ? "" : " is-unused"}`}>
                <span className="row-title">Move the EarShotMixer screen by a pixel every minute</span>
                <input type="checkbox" role="switch" className="switch" checked={p.screen.shift} onChange={(e) => p.onScreen({ ...p.screen, shift: e.target.checked })} />
              </label>
            </li>
            <li>
              <label className={`row${p.screen.mode === "ours" ? "" : " is-unused"}`}>
                <span className="row-title">Go dark when you are away from the PC</span>
                <select value={p.screen.idleMinutes} onChange={(e) => p.onScreen({ ...p.screen, idleMinutes: Number(e.target.value) })}>
                  {[1, 2, 5, 10, 30].map((m) => (
                    <option key={m} value={m}>{`After ${m} min`}</option>
                  ))}
                  <option value={0}>Never</option>
                </select>
              </label>
            </li>
          </ul>
        </>
      )}
    </div>
  );
}
