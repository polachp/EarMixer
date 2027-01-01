import { iconPath } from "../deviceicons";
import type { DeviceIcon } from "../deviceicons";
import { batteryLabel, batteryWords } from "../headset";
import type { Battery } from "../headset";

/**
 * A headset's battery: the mark and the figure, amber when low, a bolt while charging, struck out when off.
 */
export function BatteryChip(p: { battery: Battery; device: string }) {
  const b = p.battery;
  const words = batteryWords(b);
  const title = batteryLabel(p.device, b);
  return (
    <span className={`battery is-${b.kind}${b.kind === "level" && b.low ? " is-low" : ""}`} role="img" aria-label={title} title={title}>
      <svg viewBox="0 0 20 12" aria-hidden="true">
        <path d="M3 1.5h12A1.5 1.5 0 0 1 16.5 3v6a1.5 1.5 0 0 1-1.5 1.5H3A1.5 1.5 0 0 1 1.5 9V3A1.5 1.5 0 0 1 3 1.5zM18.5 4.5v3" />
        {b.kind === "level" && <rect x="3.5" y="3.5" width={Math.max(1, (b.percent / 100) * 11)} height="5" rx="0.5" />}
        {b.kind === "charging" && <path className="battery-bolt" d="M9.8 2.8 6.6 6.5h4.8L8.2 9.2" />}
        {b.kind === "off" && <path d="M5.5 8.5l7-5" />}
      </svg>
      <span>{words}</span>
    </span>
  );
}

/**
 * A device's icon, line art from deviceicons.ts. Under a headset's a bar as long as its battery is full, or a bolt while
 * it charges; struck out when it is off. The words are in the label of the button around it.
 */
export function DeviceIconSvg(p: { icon: DeviceIcon; battery?: Battery | null }) {
  const b = p.battery;
  const icon = (
    <svg className="device-icon" viewBox="0 0 16 16" aria-hidden="true">
      <path d={b?.kind === "off" ? `${iconPath(p.icon)}M2 2l12 12` : iconPath(p.icon)} />
    </svg>
  );
  if (!b || b.kind === "off") return icon;
  return (
    <span className="device-mark">
      {icon}
      <span className={`battery-bar is-${b.kind}${b.kind === "level" && b.low ? " is-low" : ""}`} aria-hidden="true">
        {b.kind === "level" ? (
          <i style={{ width: `${b.percent}%` }} />
        ) : (
          <svg viewBox="0 0 8 9">
            <path d="M5 0 1 5.2h2.4L2.6 9 7 3.6H4.4z" />
          </svg>
        )}
      </span>
    </span>
  );
}
