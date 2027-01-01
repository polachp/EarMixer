import { useState } from "react";
import type { LearnedHeadset, Device } from "../api";
import { shortName } from "../devices";
import { DEVICE_ICONS, iconOf } from "../deviceicons";
import type { DeviceIcon, DeviceKind } from "../deviceicons";
import { batteryOf } from "../headset";
import type { Battery } from "../headset";
import { focusNext, usePopover } from "./common";
import { BatteryChip, DeviceIconSvg } from "./DeviceIcon";

/** The icon button in a DeviceOrder row, and its 6 x 2 grid of icons. */
function IconPick(p: { name: string; icon: DeviceIcon; battery: Battery | null; open: boolean; onOpen(open: boolean): void; onPick(icon: DeviceIcon): void }) {
  const { box, trigger, done } = usePopover(p.open, () => p.onOpen(false));
  return (
    <span className="icon-pick">
      <button ref={trigger} className="device-button" data-icon={p.icon} aria-label={`Change the icon of ${p.name}`} aria-expanded={p.open} title="Change the icon" onClick={() => p.onOpen(!p.open)}>
        <DeviceIconSvg icon={p.icon} battery={p.battery} />
      </button>
      {p.open && (
        // Not part of the row's drag: a press in here must not start moving the row.
        <div ref={box} className="icon-grid" role="group" aria-label={`Icon for ${p.name}`} draggable onDragStart={(e) => (e.preventDefault(), e.stopPropagation())}>
          {DEVICE_ICONS.map((i) => (
            <button
              key={i.key}
              className="device-button"
              data-icon={i.key}
              aria-label={i.name}
              aria-pressed={i.key === p.icon}
              title={i.name}
              onClick={() => {
                p.onPick(i.key);
                done();
              }}
            >
              <DeviceIconSvg icon={i.key} />
            </button>
          ))}
        </div>
      )}
    </span>
  );
}

/** Under a DeviceOrder while a device is picked by hand: the way back to the order. */
export function FollowOrder(p: { onClick(): void }) {
  return (
    <button className="link follow-order" onClick={() => (focusNext(document.querySelector(".page ol.group"), ".page button:not(.tip-text)"), p.onClick())} title="Stop using this one whatever the order says">
      Follow the order
    </button>
  );
}

/**
 * Devices in order of preference, for what you listen on and what you talk into: drag a row or use its
 * arrows, pin one to use it whatever the order says, pick its icon, remove it.
 */
export function DeviceOrder<T extends { id: string; name: string; icon?: DeviceIcon }>(p: {
  items: T[];
  kind: DeviceKind;
  /** The full Windows name; the row shows it shortened. */
  nameOf(item: T): string;
  /** The headsets we follow: their devices show their battery. */
  headsets: LearnedHeadset[];
  /** Every device listed, so two never get the same short name. */
  devices: Device[];
  stateOf(item: T): "active" | "online" | "offline";
  onItems(items: T[]): void;
  chosen: string | null;
  /** The one in use, or that would be: a headset that is off says so there. */
  selected: string | null | undefined;
  /** Greyed: it won't be used, because switching is off. */
  unused(item: T): boolean;
  /** The button that pins another. */
  use: string;
  useTitle: string;
  canUse: boolean;
  onUse(item: T): void;
  /** The row's second line, after the headset's battery. Every row is as tall with it as without. */
  detail?(item: T, name: string): React.ReactNode;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const move = (from: number, to: number) => {
    const next = [...p.items];
    next.splice(to, 0, ...next.splice(from, 1));
    p.onItems(next);
  };
  return (
    <ol className="group" onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node) || setOver(null)}>
      {p.items.map((o, i) => {
        const fullName = p.nameOf(o);
        const battery = batteryOf(p.headsets, fullName);
        // Windows still lists a headset that is off, and the mic can be open on it: nothing is heard there.
        const state = battery?.kind === "off" ? "offline" : p.stateOf(o);
        const selectedOff = battery?.kind === "off" && o.id === p.selected;
        const word = { active: "Active", online: "Online", offline: "Offline" }[state];
        const name = shortName(fullName, p.devices);
        const detail = p.detail?.(o, name);
        return (
          <li
            key={o.id}
            className={`row row-device row-draggable${drag === i ? " is-dragging" : ""}${over === i && drag !== null && drag !== i ? (drag < i ? " is-over-below" : " is-over-above") : ""}${state === "active" ? " is-active" : ""}${selectedOff ? " is-selected" : ""}${p.unused(o) ? " is-unused" : ""}`}
            draggable={picking !== o.id}
            onDragStart={(e) => {
              setDrag(i);
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", o.id);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              setOver(i);
            }}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== null && drag !== i) move(drag, i);
            }}
            onDragEnd={() => {
              setDrag(null);
              setOver(null);
            }}
          >
            <svg className="grip" viewBox="0 0 10 16" aria-hidden="true">
              <path d="M3 3h.01M7 3h.01M3 8h.01M7 8h.01M3 13h.01M7 13h.01" />
            </svg>
            <span className="row-order">{i + 1}</span>
            <span className={`status-dot is-${state === "active" ? "running" : state}`} role="img" aria-label={word} title={word} />
            <IconPick
              name={name}
              icon={iconOf(o, p.kind)}
              battery={battery}
              open={picking === o.id}
              onOpen={(open) => setPicking(open ? o.id : null)}
              onPick={(icon) => p.onItems(p.items.map((x) => (x.id === o.id ? { ...x, icon } : x)))}
            />
            <div className="device-text">
              <span className="row-title" title={fullName}>{name}</span>
              {(battery || detail) && (
                <div className="device-line">
                  {battery && <BatteryChip battery={battery} device={name} />}
                  {detail}
                </div>
              )}
            </div>
            {state === "active" && (
              <span className="badge badge-active">
                <DeviceIconSvg icon={p.kind === "mic" ? "deskmic" : "speaker"} />
                {word}
              </span>
            )}
            {selectedOff && <span className="badge">Headset off</span>}
            {o.id !== p.chosen && state === "online" && p.canUse && (
              <button className="link" onClick={() => (focusNext(null, ".follow-order"), p.onUse(o))} title={p.useTitle}>
                {p.use}
              </button>
            )}
            <button className="icon-button" onClick={() => move(i, i - 1)} disabled={i === 0} aria-label={`Move ${name} up`} title="Prefer this one more">
              <svg viewBox="0 0 12 12"><path d="M2.5 7.5 6 4l3.5 3.5" /></svg>
            </button>
            <button className="icon-button" onClick={() => move(i, i + 1)} disabled={i === p.items.length - 1} aria-label={`Move ${name} down`} title="Prefer this one less">
              <svg viewBox="0 0 12 12"><path d="M2.5 4.5 6 8l3.5-3.5" /></svg>
            </button>
            <button className="icon-button is-danger" onClick={() => p.onItems(p.items.filter((x) => x.id !== o.id))} aria-label={`Remove ${name}`} title="Remove">
              <svg viewBox="0 0 12 12"><path d="M3 3l6 6M9 3l-6 6" /></svg>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
