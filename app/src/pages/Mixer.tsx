import { useEffect, useRef, useState } from "react";
import type { AppsApi, AudioApp, Device, Preset, SetupApi } from "../api";
import { unchanged } from "../api";
import { clamp, formatDb, frequencies, totalGainDb } from "../eqmath";
import { EXTRA_CHANNELS, METER_FLOOR_DB, VOLUME_STEP_DB, balanceLeft, balancePull, balanceWords, hasBalance, pullWords, playsPast, shortName, sliderDb, sliderVolume, straysInto } from "../devices";
import { EQ_OFF } from "../findings";
import type { Battery } from "../headset";
import type { ExtraChannel } from "../devices";
import type { Fader, NamedPreset, SavedChannel } from "../store";
import { paintLoop } from "../paint";
import { channelColor } from "../parts/common";
import { BatteryChip } from "../parts/DeviceIcon";
import type { RailDevice } from "../parts/StatusBlock";
import { resetTip } from "../parts/effects";

const THUMB_FREQS = frequencies(56);

/** A fader's volume (0 to 1) as the gain it stands for. The engine squares the volume. */
const faderDb = (volume: number) => (volume <= 0 ? "−∞ dB" : formatDb(40 * Math.log10(volume)));

// Icons are fetched once per executable and turned into an image the browser can cache.
const iconCache = new Map<string, Promise<string | null>>();
function iconUrl(apps: AppsApi, path: string): Promise<string | null> {
  if (!iconCache.has(path)) {
    iconCache.set(
      path,
      apps.icon(path).then(
        (icon) => {
          if (!icon) return null;
          const canvas = Object.assign(document.createElement("canvas"), { width: icon.width, height: icon.height });
          canvas.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(icon.rgba), icon.width, icon.height), 0, 0);
          return canvas.toDataURL();
        },
        () => null,
      ),
    );
  }
  return iconCache.get(path)!;
}

function AppIcon(p: { apps: AppsApi; name: string; path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    iconUrl(p.apps, p.path).then((u) => live && setUrl(u));
    return () => void (live = false);
  }, [p.apps, p.path]);
  return url ? <img className="app-icon" src={url} alt="" draggable={false} /> : <span className="app-icon app-icon-letter" aria-hidden="true">{p.name[0]?.toUpperCase()}</span>;
}

/** The channel's EQ as a small curve: enough to tell "flat" from "footsteps" at a glance. */
function EqThumb(p: { preset: Preset | undefined }) {
  const d = THUMB_FREQS.map((hz, i) => {
    const db = p.preset ? clamp(totalGainDb({ ...p.preset, preampDb: 0 }, hz), -12, 12) : 0;
    return `${i ? "L" : "M"}${((i / (THUMB_FREQS.length - 1)) * 100).toFixed(1)},${(18 - (db / 12) * 15).toFixed(1)}`;
  }).join("");
  return (
    <svg className="eq-thumb" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
      <path className="eq-thumb-zero" d="M0,18H100" />
      <path className="eq-thumb-fill" d={`${d}L100,18L0,18Z`} />
      <path className="eq-thumb-line" d={d} />
    </svg>
  );
}

type Strip = { key: string; label: string; deviceId: string; device: string } & SavedChannel;

/** Where a value from -1 to 1 sits along a range input whose 16 px thumb travels 8 px in from each end. */
const along = (v: number) => `calc(8px + ${(v + 1) / 2} * (100% - 16px))`;
/** The Mixer's balance: Game (and Media) against Chat. Each side says under its name how much quieter it is. */
function Balance(p: { keys: string[]; balance: number; onBalance(balance: number): void }) {
  const left = balanceLeft(p.keys);
  const leftColor = left === "Game" ? channelColor("main") : "var(--ink)"; // two channels share the fill, so it has neither's colour
  const from = Math.min(0, p.balance);
  const inHue = (name: string, key: string) => <span style={{ color: channelColor(key) }}>{name}</span>;
  const side = (name: React.ReactNode, pull: number) => (
    <span className="balance-side">
      <span>{name}</span>
      <small className={pull > 0 ? "is-down" : undefined}>{pullWords(pull)}</small>
    </span>
  );
  return (
    <section className="crossfade" aria-label="Balance">
      <b>Balance</b>
      {side(<>{inHue("Game", "main")}{left !== "Game" && <> + {inHue("Media", "media")}</>}</>, p.balance)}
      <div className="balance-track">
        <span className="balance-rail" aria-hidden="true" />
        <span
          className="balance-fill"
          aria-hidden="true"
          style={{ left: along(from), width: `calc(${Math.abs(p.balance) / 2} * (100% - 16px))`, background: p.balance > 0 ? channelColor("chat") : leftColor }}
        />
        <span className="balance-mid" aria-hidden="true" />
        <input
          type="range"
          min={-1}
          max={1}
          step={0.05} // coarse enough that the middle is easy to hit, so it needs no snapping the arrow keys would stick in
          value={p.balance}
          onChange={(e) => p.onBalance(e.target.valueAsNumber)}
          onDoubleClick={() => p.onBalance(0)}
          aria-label={`${left.replace(" + ", " and ")} against Chat balance`}
          aria-valuetext={balanceWords(p.keys, p.balance)}
          title={resetTip("Even", "Towards one side, the other gets quieter")}
        />
      </div>
      {side(inHue("Chat", "chat"), -p.balance)}
    </section>
  );
}

/** What the balance does to a channel, under its level: "6 dB quieter", "Silent", or a blank that keeps the line. */
const balanceLine = (pull: number) => (pull <= 0 ? "\u00a0" : pullWords(pull));

/** The mixing console: a strip per channel with its EQ, its apps, a fader and a live meter. */
export function Mixer(p: {
  apps: AppsApi;
  levels(): Promise<Record<string, number>>;
  channels: Strip[];
  output: { name: string; fullName: string; correction: NamedPreset | null; playing: boolean; /** A headset that is switched off, with nothing else to play on. */ off: boolean } | undefined;
  /** The battery of the output's headset, while it is on. */
  battery: { device: RailDevice; battery: Battery } | null;
  /** The output's headset is on and its mic is muted. */
  micMuted: boolean;
  /** Game and Media against Chat, -1 to 1 (devices.ts). */
  balance: number;
  /** The volume of everything EarMixer plays, which is the Windows volume. Null: Windows didn't say. */
  outputVolume: Fader | null;
  onOutputVolume(next: Fader): void;
  /** The EQ is off everywhere. */
  bypass: boolean;
  onEqOn(): void;
  setup: SetupApi;
  onBalance(balance: number): void;
  onChannel(key: string, next: SavedChannel): void;
  /** Open that channel's page. */
  onEdit(key: string): void;
  /** That channel's preset button, its menu opening in place. */
  presetPicker(channel: { key: string; label: string }): React.ReactNode;
  /** The preset an app loads while it is open, by app name. */
  appPresets: Record<string, string>;
  /** A preset's name as its channel shows it. */
  shownIn(key: string, name: string): string;
  /** Open the output's headphone correction in Devices. */
  onOutput(): void;
  onDevices(): void;
  devices: Device[];
  onWhy(): void;
  /** The user moved an app: remembered, so it can be put back after EarMixer was closed. */
  onAssign(app: string, key: string): void;
  onRefresh(): void;
}) {
  const [apps, setApps] = useState<AudioApp[]>([]);
  const [error, setError] = useState<string>();
  /** The apps couldn't be listed. Gone with the next look that works. */
  const [listError, setListError] = useState<string>();
  const [adding, setAdding] = useState<ExtraChannel | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // An app moved with the arrow keys is drawn anew in its other column: the focus follows it there.
  const follow = useRef<string | null>(null);
  useEffect(() => {
    if (follow.current) document.querySelector<HTMLElement>(`.app[data-app="${CSS.escape(follow.current)}"]`)?.focus();
    follow.current = null;
  }, [apps]);

  const refresh = () => p.apps.list().then((a) => (setApps(unchanged(a)), setListError(undefined)), (e) => setListError(String(e)));
  useEffect(() => {
    refresh();
    const poll = setInterval(() => document.hidden || refresh(), 3000); // apps come and go
    return () => clearInterval(poll);
  }, [p.apps]);

  // Meters move 20 times a second, so they are painted straight onto their elements, outside React.
  const meters = useRef(new Map<string, HTMLElement>());
  const playing = p.output?.playing ?? false;
  useEffect(() => {
    // Nothing is going through the engine, so there is nothing to meter: the bars fall back to
    // the empty state the stylesheet gives them rather than ask 20 times a second for silence.
    if (!playing) {
      for (const bar of meters.current.values()) {
        bar.style.removeProperty("clip-path");
        bar.classList.remove("is-hot");
      }
      return;
    }
    const shown = new Map<string, number>();
    let live = true;
    const stop = paintLoop(50, (steps) =>
      p.levels()
        .then((levels) => {
          if (!live) return;
          for (const [key, bar] of meters.current) {
            const db = Math.max(METER_FLOOR_DB, 20 * Math.log10(Math.max(levels[key] ?? 0, 1e-6)));
            const held = Math.max(db, (shown.get(key) ?? METER_FLOOR_DB) - 2.2 * steps); // rises at once, falls ~44 dB/s
            shown.set(key, held);
            bar.style.clipPath = `inset(0 ${(held / METER_FLOOR_DB) * 100}% 0 0)`; // hide the part of the scale above the level
            bar.classList.toggle("is-hot", held > -1);
          }
        }, () => {}),
    );
    return () => {
      live = false;
      stop();
    };
  }, [p.levels, playing]);
  /** The lower part of a strip: the level, a line under it and Mute, then the slider and the meter over one scale (the numbers under the Output are its slider's). */
  const fader = (key: string, label: string, f: Fader, onChange: (next: Fader) => void, line: string) => {
    // The Output stands where the slider in Windows does, 0 to 100. No double-click to full there: that would be loud.
    const inWindows = key === "out";
    const text = inWindows ? `${Math.round(f.volume * 100)} %` : faderDb(f.volume);
    return (
      <>
        <div className="strip-foot">
          <div className="strip-level">
            <output>{f.muted ? "Muted" : text}</output>
            <small className="strip-balance">{line}</small>
          </div>
          <button className="mute" aria-pressed={f.muted} onClick={() => onChange({ volume: f.volume, muted: !f.muted })} aria-label={`Mute ${label}`}>
            Mute
          </button>
        </div>
        <div className="strip-fader">
          <input
            type="range"
            className="fader"
            min={inWindows ? 0 : METER_FLOOR_DB}
            max={inWindows ? 100 : 0}
            step={inWindows ? 1 : VOLUME_STEP_DB}
            value={inWindows ? Math.round(f.volume * 100) : sliderDb(f.volume)}
            onChange={(e) => onChange({ volume: inWindows ? e.target.valueAsNumber / 100 : sliderVolume(e.target.valueAsNumber), muted: f.muted })}
            onDoubleClick={inWindows ? undefined : () => onChange({ volume: 1, muted: f.muted })}
            aria-label={`${label} volume`}
            aria-valuetext={f.volume > 0 ? text : "Off"}
            title={inWindows ? "The Windows volume, the one the volume keys move" : resetTip(faderDb(1))}
          />
          <span className="meter" aria-hidden="true">
            <span className="meter-bar" ref={(el) => void (el ? meters.current.set(key, el) : meters.current.delete(key))} />
          </span>
          <span className="meter-scale" aria-hidden="true">
            {(inWindows ? [0, 25, 50, 75, 100] : [-48, -36, -24, -12, 0]).map((mark) => (
              <span key={mark} style={{ left: `${inWindows ? mark : (1 - mark / METER_FLOOR_DB) * 100}%` }}>
                {mark < 0 ? `−${-mark}` : mark}
              </span>
            ))}
          </span>
        </div>
      </>
    );
  };

  if (p.channels.length === 0) {
    return (
      <div className="page">
        <p className="hint">The mixer shows up once the EarMixer audio device is installed.</p>
      </div>
    );
  }

  // Discord, browsers and games are several processes each: the user thinks in apps, so they move together.
  const open = [...new Set(apps.map((a) => a.name))];
  // One that Windows sends to an output of its own plays in no channel, so it isn't shown in one (issue #151).
  const pastTo = (name: string) => playsPast(name, apps, p.channels.map((c) => c.deviceId), p.devices.map((d) => d.id));
  const past = open.filter(pastTo);
  const names = open.filter((name) => !past.includes(name));
  const main = p.channels[0];
  const stripOf = (name: string) => {
    const pinned = apps.find((a) => a.name === name && a.device)?.device;
    return p.channels.find((c) => c.deviceId === pinned) ?? main; // unpinned: it plays with everything else
  };
  const move = (name: string, to: Strip) => {
    setError(undefined);
    p.onAssign(name, to.key);
    // The main channel is the Windows default device: moving an app there means un-pinning it.
    Promise.all(apps.filter((a) => a.name === name).map((a) => p.apps.assign(a.pid, to === main ? null : to.deviceId)))
      .catch((e) => setError(String(e)))
      .then(refresh);
  };
  const addChannel = (channel: ExtraChannel) => {
    setAdding(channel);
    setError(undefined);
    p.setup
      .addChannelDevice(channel)
      .then(p.onRefresh, (e) => setError(String(e)))
      .finally(() => setAdding(null));
  };
  const keys = p.channels.map((c) => c.key);
  // A column keeps its place whether its channel exists yet or not.
  const slot = (key: string) => ({ main: 0, media: 1, chat: 2 })[key] ?? 3;
  const missing = EXTRA_CHANNELS.filter(({ key }) => !p.channels.some((c) => c.key === key));

  return (
    <div className={`console${p.bypass ? " is-bypassed" : ""}`}>
      {p.bypass && (
        <p className="notice">
          {EQ_OFF}
          <button className="link" onClick={p.onEqOn}>
            Turn it on
          </button>
        </p>
      )}
      {past.length > 0 && (
        <p className="hint past-apps">
          {past.map((name) => `${name} plays straight to ${shortName(p.devices.find((d) => d.id === pastTo(name))!.name, p.devices)}`).join(", ")}, not through a channel. That is set in the Windows Volume mixer.
          <button className="link" onClick={p.onWhy}>
            Change it
          </button>
        </p>
      )}
      {/* Above the strips: the app lists make room for it, and no fader moves under the pointer. */}
      {(error ?? listError) && <p className="notice">{error ?? listError}</p>}
      <div className="mix">
        <div className="mix-channels">
          <div className="strips">
            {p.channels.map((strip) => {
              const { key, label, device, deviceId: _, ...c } = strip;
              const mine = names.filter((name) => stripOf(name) === strip);
              return (
                <section
                  key={key}
                  className={`strip-col${c.muted ? " is-muted" : ""}${over === key && dragging && stripOf(dragging) !== strip ? " is-over" : ""}`}
                  style={{ "--channel": channelColor(key), order: slot(key) } as React.CSSProperties}
                  aria-label={`${label} channel`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    setOver(key);
                  }}
                  onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(null)}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (dragging && stripOf(dragging) !== strip) move(dragging, strip);
                    setDragging(null);
                    setOver(null);
                  }}
                >
                  <h2 className="strip-plate">
                    <button onClick={() => p.onEdit(key)} title={`Open ${label}`}>
                      <i className="swatch" aria-hidden="true" />
                      <span>{label}</span>
                      <small>{device}</small>
                    </button>
                  </h2>
                  <div className="strip-eq">
                    <button className="eq-thumb-button" onClick={() => p.onEdit(key)} title={`Edit the ${label} EQ`} aria-label={`Edit the ${label} EQ`}>
                      <EqThumb preset={c.preset} />
                    </button>
                    {p.presetPicker(strip)}
                  </div>

                  <ul className="strip-apps">
                    {mine.map((name) => {
                      const stray = straysInto(name, apps, p.channels, strip);
                      return (
                      <li
                        key={name}
                        data-app={name}
                        className={`app${stray ? " is-stray" : ""}${p.appPresets[name] ? " has-preset" : ""}${dragging === name ? " is-dragging" : ""}`}
                        draggable
                        // The same move without a mouse: focus the app, then left or right.
                        tabIndex={0}
                        aria-label={`${name}, in ${label}. ${stray ? `but playing into ${stray.label}. ` : ""}Arrow keys move it to another channel.`}
                        onKeyDown={(e) => {
                          const to = p.channels[p.channels.indexOf(strip) + (e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0)];
                          if (!to || to === strip) return;
                          follow.current = name;
                          move(name, to);
                        }}
                        onDragStart={(e) => {
                          setDragging(name);
                          e.dataTransfer.effectAllowed = "move";
                          e.dataTransfer.setData("text/plain", name);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setOver(null);
                        }}
                      >
                        <AppIcon apps={p.apps} name={name} path={apps.find((a) => a.name === name)!.path} />
                        <span className="app-name" title={name}>{name}</span>
                        {p.channels.length > 1 && (
                          <svg className="grip" viewBox="0 0 10 16" aria-hidden="true">
                            <path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" />
                          </svg>
                        )}
                        {p.appPresets[name] && <small className="app-preset" title={`${label} loads ${p.shownIn(key, p.appPresets[name])} while ${name} is open`}>Loads {p.shownIn(key, p.appPresets[name])}</small>}
                        {stray && (
                          <small className="app-stray">
                            Playing into {stray.label}. Set the output to Default in the app's own settings, then it follows the Mixer.
                          </small>
                        )}
                      </li>
                      );
                    })}
                    {mine.length === 0 && <li className="strip-apps-empty">{p.channels.length > 1 ? "Drop apps here" : "Apps playing sound show up here"}</li>}
                  </ul>

                  {/* Always there, so the foot doesn't jump while the balance moves. */}
                  {fader(key, label, c, (next) => p.onChannel(key, { ...c, ...next }), balanceLine(c.muted ? 0 : balancePull(keys, p.balance, key)))}
                </section>
              );
            })}

            {missing.map(({ key, label }) => (
              <section key={key} className="strip-col strip-add" style={{ order: slot(key) }} aria-label={`Add a ${label} channel`}>
                <h2 className="strip-plate">
                  <i className="swatch swatch-empty" style={{ "--channel": channelColor(key) } as React.CSSProperties} aria-hidden="true" />
                  {label}
                  <small>Not set up</small>
                </h2>
                <p className="hint">
                  {key === "media" ? "Music and video get their own volume and EQ." : "Discord gets its own volume and EQ."} Windows asks for permission once. Then drag {key === "media" ? "your music app" : "Discord"} here.
                </p>
                <button className="button" onClick={() => addChannel(key)} disabled={adding !== null}>
                  {adding === key ? "Waiting for Windows…" : `Add ${label} channel`}
                </button>
              </section>
            ))}
          </div>
          {hasBalance(keys) && <Balance keys={keys} balance={p.balance} onBalance={p.onBalance} />}
        </div>

        {p.output && (
          <section className={`strip-col strip-out${p.outputVolume?.muted ? " is-muted" : ""}`} aria-label="Output">
            <h2 className="strip-plate">
              <button onClick={p.onDevices} title="Open Devices">
                <span>{p.output.off ? "Headset off" : p.output.playing ? "Output" : "Stopped"}</span>
                {/* On the lines that are always there: nothing moves under a drag when the headset goes on or off. */}
                {p.battery && <BatteryChip battery={p.battery.battery} device={p.battery.device.name} />}
                <small className="strip-device" title={p.output.fullName}>
                  <span>{p.output.name}</span>
                  {p.micMuted && <span> mic muted</span>}
                </small>
              </button>
            </h2>
            <div className="strip-eq">
              <button className="eq-thumb-button" onClick={p.onOutput} title="The headphone correction for this output. Change it in Devices." aria-label="Headphone correction">
                <EqThumb preset={p.output.correction?.preset} />
              </button>
              <span className="strip-correction">{p.output.correction ? p.output.correction.name : "No correction"}</span>
            </div>
            {/* Apps go into a channel, the channels go into the Output: the same place in the strip. */}
            <ul className="strip-in" aria-label="Channels in the Output">
              {p.channels.map((c) => (
                <li key={c.key} className={c.muted ? "is-off" : undefined} style={{ "--channel": channelColor(c.key) } as React.CSSProperties}>
                  <i className={`swatch${c.muted ? " swatch-empty" : ""}`} aria-hidden="true" />
                  <span>{c.label}</span>
                  <small>{c.muted ? "Muted" : faderDb(c.volume * (1 - balancePull(keys, p.balance, c.key)))}</small>
                </li>
              ))}
            </ul>
            {p.outputVolume && fader("out", "Output", p.outputVolume, p.onOutputVolume, "All channels")}
          </section>
        )}
      </div>
    </div>
  );
}
