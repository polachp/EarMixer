import { useState } from "react";
import { railItems } from "../deviceicons";
import type { DeviceIcon } from "../deviceicons";
import { batteryLabel } from "../headset";
import type { Battery } from "../headset";
import { usePopover } from "./common";
import { DeviceIconSvg } from "./DeviceIcon";

/** One device as the sidebar sees it. */
export interface RailDevice {
  id: string;
  name: string;
  fullName: string;
  icon: DeviceIcon;
  online: boolean;
  /** The headset's, on its output and its mic. */
  battery?: Battery | null;
}

/**
 * A status block at the foot of the sidebar: the state and the device name (a click opens the page),
 * and under it a row of icons that switches to another device in one click, without leaving the page.
 */
export function StatusBlock(p: {
  className?: string;
  title: string;
  onOpen(): void;
  children: React.ReactNode;
  /** The device row; none without devices. */
  devices: RailDevice[] | null;
  active: string | null | undefined;
  /** "Playing" or "In use". */
  activeWord: string;
  /** The active device is playing or recording right now: its button goes green, like the active row in Devices. */
  live: boolean;
  /** What the row switches, for the "+N" list's label. */
  what: string;
  onPick(id: string): void;
}) {
  const [more, setMore] = useState(false);
  const { box, trigger, done } = usePopover(more, () => setMore(false));
  const rail = p.devices && p.devices.length > 0 ? railItems(p.devices, p.active) : null;
  const stateWord = (d: RailDevice) => (d.battery?.kind === "off" ? "Off" : d.id === p.active ? p.activeWord : d.online ? "" : "Offline");
  const button = (d: RailDevice) => (
    <button
      key={d.id}
      className="device-button"
      data-icon={d.icon}
      aria-label={batteryLabel(d.name, d.battery)}
      aria-pressed={d.id === p.active}
      title={d.online || d.battery ? batteryLabel(d.fullName, d.battery) : `${d.fullName} (offline)`}
      disabled={!d.online}
      onClick={() => p.onPick(d.id)}
    >
      <DeviceIconSvg icon={d.icon} battery={d.battery} />
    </button>
  );
  return (
    <div className="status-block">
      <button className={`status${p.className ? ` ${p.className}` : ""}`} onClick={p.onOpen} title={p.title}>
        {p.children}
      </button>
      {rail && (
        <div className={`rail${p.live ? " is-live" : ""}`} role="group" aria-label={p.what}>
          {rail.shown.map(button)}
          {rail.more > 0 && (
            <button ref={trigger} className="device-button device-more" aria-label={`${rail.more} more`} aria-expanded={more} title={`All ${p.what.toLowerCase()}`} onClick={() => setMore(!more)}>
              +{rail.more}
            </button>
          )}
          {more && (
            <div ref={box} className="rail-list" role="group" aria-label={`All ${p.what.toLowerCase()}`}>
              {p.devices!.map((d) => (
                <button
                  key={d.id}
                  className="rail-item"
                  aria-label={[batteryLabel(d.name, d.battery), stateWord(d)].filter(Boolean).join(", ")}
                  aria-pressed={d.id === p.active}
                  disabled={!d.online}
                  onClick={() => {
                    p.onPick(d.id);
                    done();
                  }}
                >
                  <DeviceIconSvg icon={d.icon} battery={d.battery} />
                  <span className="row-title" title={d.fullName}>{d.name}</span>
                  <small>{stateWord(d)}</small>
                </button>
              ))}
              <button
                className="rail-item rail-manage"
                onClick={() => {
                  done();
                  p.onOpen();
                }}
              >
                Order and icons
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
