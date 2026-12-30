import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Band, Kind, Preset } from "./api";
import { DB_RANGE, F_MAX, F_MIN, bandGainDb, clamp, followLevels, formatDb, formatHz, frequencies, totalGainDb } from "./eqmath";
import type { LiveLevels } from "./eqmath";
import { paintLoop } from "./paint";
import type { GraphLine, GraphView } from "./store";

// A log grid the way analysers draw it: every step of the leading digit, decades emphasised.
const GRID_MINOR = [1, 2, 3, 4].flatMap((decade) => [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n * 10 ** decade)).filter((hz) => hz > F_MIN && hz < F_MAX);
const DECADES = new Set([100, 1000, 10000]);
const LABEL_HZ = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const GRID_DB = [-12, -6, 0, 6, 12];
const PAD = { left: 36, right: 14, top: 14, bottom: 24 };
const FREQS = frequencies(240);
const KINDS: [Kind, string][] = [["lowShelf", "Low shelf"], ["peak", "Peak"], ["highShelf", "High shelf"]];

// Analyser. Levels are tilted 4.5 dB/octave around 1 kHz, the usual analyser convention, so music
// (which falls off towards the treble) fills the display instead of sagging to the right.
const TILT_DB_PER_OCTAVE = 4.5;
const ANALYSER_TOP_DB = -12;
const ANALYSER_BOTTOM_DB = -84;
const FRAME_MS = 33;
const AVERAGE_SECONDS = [1, 3, 10];

interface Props {
  preset: Preset;
  /** A fixed curve underneath (the headphone correction), drawn for reference only. */
  base?: Preset;
  selected: number | null;
  bypass: boolean;
  /** The channel's colour: the curve and the band in hand. */
  accent: string;
  /** False while a preset change is animating: what's drawn isn't what an edit would change. */
  interactive: boolean;
  /** dBFS per log-spaced band of this channel's own sound. Null while nothing plays: what was drawn last stays. */
  spectrum: (() => Promise<number[] | null>) | null;
  /** Whose sound it is, for the legend. Another one starts the live levels over. */
  source: string;
  view: GraphView;
  onView(view: GraphView): void;
  onSelect(index: number | null): void;
  onChange(index: number, band: Band): void;
  onAdd(band: Band): void;
  onRemove(index: number): void;
}

export default function EqGraph({ preset, base, selected, bypass, accent, interactive, spectrum, source, view, onView, onSelect, onChange, onAdd, onRemove }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const shows = (line: GraphLine) => !view.hidden.includes(line);
  const showEq = shows("eq");
  const [size, setSize] = useState({ w: 800, h: 360 });
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const plot = { w: size.w - PAD.left - PAD.right, h: size.h - PAD.top - PAD.bottom };
  const x = (hz: number) => PAD.left + (Math.log(hz / F_MIN) / Math.log(F_MAX / F_MIN)) * plot.w;
  const y = (db: number) => PAD.top + (0.5 - clamp(db, -DB_RANGE, DB_RANGE) / (2 * DB_RANGE)) * plot.h;
  const hzAt = (px: number) => F_MIN * (F_MAX / F_MIN) ** clamp((px - PAD.left) / plot.w, 0, 1);
  const dbAt = (py: number) => (0.5 - clamp((py - PAD.top) / plot.h, 0, 1)) * 2 * DB_RANGE;

  const line = (gain: (hz: number) => number) => FREQS.map((hz, i) => `${i ? "L" : "M"}${x(hz).toFixed(1)},${y(gain(hz)).toFixed(1)}`).join("");
  const toZero = `L${x(F_MAX)},${y(0)}L${x(F_MIN)},${y(0)}Z`;
  // The curve leaves the preamp out so every handle sits on it; the preamp has its own fader.
  const total = useMemo(() => line((hz) => totalGainDb({ ...preset, preampDb: 0 }, hz)), [preset.bands, size]);
  const baseLine = useMemo(() => (base?.bands.length ? line((hz) => totalGainDb({ ...base, preampDb: 0 }, hz)) : null), [base, size]);
  const fill = useMemo(() => (selected !== null && preset.bands[selected] ? line((hz) => bandGainDb(preset.bands[selected], hz)) + toZero : null), [preset.bands, selected, size]);

  const local = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { px: e.clientX - r.left, py: e.clientY - r.top };
  };
  const round = (b: Band): Band => ({ ...b, fc: Math.round(b.fc), gainDb: Math.round(b.gainDb * 10) / 10, q: Math.round(b.q * 100) / 100 });

  const drag = (i: number) => (e: React.PointerEvent) => {
    if (!(e.buttons & 1)) return;
    const { px, py } = local(e);
    onChange(i, round({ ...preset.bands[i], fc: hzAt(px), gainDb: dbAt(py) }));
  };
  const nudge = (i: number) => (e: React.KeyboardEvent) => {
    const b = preset.bands[i];
    const step = e.shiftKey ? 5 : 1;
    const moves: Record<string, Band> = {
      ArrowUp: { ...b, gainDb: clamp(b.gainDb + 0.5 * step, -DB_RANGE, DB_RANGE) },
      ArrowDown: { ...b, gainDb: clamp(b.gainDb - 0.5 * step, -DB_RANGE, DB_RANGE) },
      ArrowRight: { ...b, fc: clamp(b.fc * 1.02 ** step, F_MIN, F_MAX) },
      ArrowLeft: { ...b, fc: clamp(b.fc / 1.02 ** step, F_MIN, F_MAX) },
    };
    if (moves[e.key]) onChange(i, round(moves[e.key]));
    else if (e.key === "Delete" || e.key === "Backspace") onRemove(i);
    else return;
    e.preventDefault();
  };

  // React listens to wheel passively, so its onWheel can't stop the page scrolling under a point.
  const onWheel = useRef<(e: WheelEvent) => void>(null);
  onWheel.current = (e) => {
    const i = Number((e.target as Element).closest<SVGGElement>(".handle")?.dataset.index ?? -1);
    const b = preset.bands[i];
    if (!b || !interactive) return; // off a point the page scrolls as usual
    e.preventDefault();
    onChange(i, round({ ...b, q: clamp(b.q * (e.deltaY < 0 ? 1.1 : 1 / 1.1), 0.1, 10) }));
  };
  useEffect(() => {
    const wheel = (e: WheelEvent) => onWheel.current?.(e);
    const el = box.current!;
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  // A point's own menu: its type, and Remove. On the body so neither the card nor the window edge cuts it.
  const [menu, setMenu] = useState<{ i: number; x: number; y: number } | null>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const handleAt = (i: number) => box.current?.querySelectorAll<SVGGElement>(".handle")[i];
  const openMenu = (i: number, x: number, y: number) => {
    onSelect(i);
    setMenu({ i, x, y });
  };
  const closeMenu = (refocus: boolean) => {
    if (refocus && menu) handleAt(menu.i)?.focus({ preventScroll: true });
    setMenu(null);
  };
  useLayoutEffect(() => {
    const el = menuBox.current;
    if (!menu || !el) return;
    // Opens below and right of the pointer, flips when that would leave the window, and stays inside it.
    const { width, height } = el.getBoundingClientRect();
    const left = menu.x + width + 4 > innerWidth ? menu.x - width : menu.x;
    const top = menu.y + height + 4 > innerHeight ? menu.y - height : menu.y;
    el.style.left = `${clamp(left, 4, innerWidth - width - 4)}px`;
    el.style.top = `${clamp(top, 4, innerHeight - height - 4)}px`;
    (el.querySelector<HTMLElement>("[aria-checked=true]") ?? el.querySelector("button"))?.focus({ preventScroll: true });
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    if (selected !== menu.i || !preset.bands[menu.i] || !interactive) return setMenu(null);
    const outside = (e: PointerEvent) => menuBox.current?.contains(e.target as Node) || setMenu(null);
    const scrolled = (e: Event) => menuBox.current?.contains(e.target as Node) || setMenu(null);
    const away = () => setMenu(null);
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", away);
    window.addEventListener("blur", away);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", away);
      window.removeEventListener("blur", away);
    };
  }, [menu, selected, preset.bands, interactive]);
  const menuKey = (e: React.KeyboardEvent) => {
    const items = [...menuBox.current!.querySelectorAll<HTMLElement>("button")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: items.length - 1 }[e.key];
    if (go !== undefined) items[(go + items.length) % items.length].focus();
    else if (e.key === "Escape" || e.key === "Tab") closeMenu(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const pickKind = (kind: Kind) => {
    const { i } = menu!;
    if (preset.bands[i].kind !== kind) onChange(i, { ...preset.bands[i], kind });
    closeMenu(true);
  };
  const removeFromMenu = () => {
    const { i } = menu!;
    const left = preset.bands.length - 1;
    onRemove(i);
    setMenu(null);
    // Onto the point that took its place, else the one before it, else the graph itself.
    requestAnimationFrame(() => (left > 0 ? handleAt(Math.min(i, left - 1)) : box.current)?.focus({ preventScroll: true }));
  };

  // The analyser paints straight onto a canvas, outside React: 30 frames a second must not
  // re-render the editor. It rests while nothing plays, and what it last showed stays.
  const canvas = useRef<HTMLCanvasElement>(null);
  const held = useRef<{ source: string; levels: LiveLevels | null }>({ source, levels: null });
  const [frozen, setFrozen] = useState(false);
  const [resets, setResets] = useState(0);
  const { live, seconds } = view;
  const [showAverage, showMax] = [shows("average"), shows("max")];
  useEffect(() => setFrozen(false), [source, live]);
  useEffect(() => {
    const el = canvas.current!;
    const ctx = el.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(size.w * dpr);
    el.height = Math.round(size.h * dpr); // clears it too
    if (held.current.source !== source || !live) held.current = { source, levels: null };
    if (!live) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bottom = PAD.top + plot.h;

    // A curve through the midpoints rather than a row of corners.
    const contour = (levels: number[]) => {
      const points = levels.map((db, i) => {
        const hz = F_MIN * (F_MAX / F_MIN) ** ((i + 0.5) / levels.length);
        const shown = clamp(db + TILT_DB_PER_OCTAVE * Math.log2(hz / 1000), ANALYSER_BOTTOM_DB, ANALYSER_TOP_DB);
        return [x(hz), bottom - ((shown - ANALYSER_BOTTOM_DB) / (ANALYSER_TOP_DB - ANALYSER_BOTTOM_DB)) * plot.h];
      });
      const path = new Path2D();
      path.moveTo(PAD.left, points[0][1]);
      for (let i = 0; i < points.length - 1; i++) {
        path.quadraticCurveTo(points[i][0], points[i][1], (points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2);
      }
      path.lineTo(PAD.left + plot.w, points[points.length - 1][1]);
      return path;
    };
    const paint = () => {
      ctx.clearRect(0, 0, size.w, size.h);
      const { levels } = held.current;
      if (!levels) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(PAD.left, PAD.top, plot.w, plot.h - 1); // a line at the very bottom is nothing playing there
      ctx.clip();
      if (showAverage) {
        const area = contour(levels.average);
        area.lineTo(PAD.left + plot.w, bottom);
        area.lineTo(PAD.left, bottom);
        area.closePath();
        ctx.fillStyle = "rgb(237 237 238 / 0.13)";
        ctx.fill(area);
      }
      if (showMax) {
        ctx.lineWidth = 1.25;
        ctx.strokeStyle = "rgb(237 237 238 / 0.8)";
        ctx.stroke(contour(levels.max));
      }
      ctx.restore();
    };
    paint();
    if (!spectrum || frozen) return;

    let on = true;
    const stop = paintLoop(FRAME_MS, (steps) =>
      spectrum().then(
        (now) => {
          if (!on || !now) return;
          // At most a quarter of a second: what played while the window was in the tray isn't known.
          const next = followLevels(held.current.levels, now, Math.min((steps * FRAME_MS) / 1000, 0.25), seconds);
          if (next === held.current.levels) return; // silence: touching a canvas costs a frame, also when nothing changes on it
          held.current.levels = next;
          paint();
        },
        () => {},
      ),
    );
    return () => {
      on = false;
      stop();
    };
  }, [spectrum, source, size, live, seconds, showAverage, showMax, frozen, resets]);
  const resetMax = () => {
    const { levels } = held.current;
    if (levels) held.current.levels = { ...levels, max: levels.average };
    setResets(resets + 1); // paints it, also while frozen
  };

  const legend: { line: GraphLine; name: string; about: string; color?: string; key: React.ReactNode }[] = [
    { line: "eq", name: "Your EQ", about: "What this EQ turns up and down", color: accent, key: <path d="M1 5h20" /> },
    ...(baseLine ? [{ line: "correction" as const, name: "Headphone correction", about: "Set in Devices, here for reference only", key: <path d="M1 5h20" strokeDasharray="3 3" /> }] : []),
    ...(live
      ? [
          { line: "average" as const, name: `${source} average`, about: `What plays after this EQ, averaged over about ${seconds} s. Its height is not on the dB scale`, key: <path className="legend-area" d="M1 10V6q5-5 10-1t10-2v7z" /> },
          { line: "max" as const, name: `${source} max`, about: "The loudest each frequency got lately", key: <path d="M1 7q5-8 10-2t10-2" /> },
        ]
      : []),
  ];
  const focused = selected !== null ? preset.bands[selected] : undefined;

  return (
    <>
    <div className="graph-live">
      <label>
        <input type="checkbox" className="switch" role="switch" checked={live} onChange={(e) => onView({ ...view, live: e.target.checked })} />
        Live
      </label>
      {live && (
        <>
          <div className="segmented" role="radiogroup" aria-label="Average over">
            {AVERAGE_SECONDS.map((s) => (
              <button key={s} role="radio" aria-checked={seconds === s} title={`Average over about ${s} s`} onClick={() => onView({ ...view, seconds: s })}>
                {s} s
              </button>
            ))}
          </div>
          <button className="button" onClick={resetMax} title="Start the maximum over">
            Reset max
          </button>
          <button className="button" aria-pressed={frozen} onClick={() => setFrozen(!frozen)} title="Keep the live sound as it is now">
            Freeze
          </button>
        </>
      )}
    </div>
    <div
      ref={box}
      tabIndex={-1}
      className={`graph${live ? " is-live" : ""}${bypass ? " is-bypassed" : ""}${interactive ? "" : " is-morphing"}`}
      // The menu is portalled out of this box, but its events still bubble here through React.
      onPointerDown={(e) => !e.currentTarget.contains(e.target as Node) || (e.target as Element).closest(".handle") || onSelect(null)}
      onDoubleClick={(e) => {
        if (!e.currentTarget.contains(e.target as Node) || (e.target as Element).closest(".handle") || !showEq) return;
        const { px, py } = local(e);
        onAdd(round({ kind: "peak", fc: hzAt(px), gainDb: dbAt(py), q: 1.41 }));
      }}
    >
      <canvas ref={canvas} className="analyser" style={{ width: size.w, height: size.h }} aria-hidden="true" />
      <svg width={size.w} height={size.h} role="group" aria-label="Frequency response. Double-click to add a band.">
        {GRID_MINOR.map((hz) => (
          <line key={hz} className={DECADES.has(hz) ? "grid grid-major" : "grid"} x1={x(hz)} x2={x(hz)} y1={PAD.top} y2={PAD.top + plot.h} />
        ))}
        {LABEL_HZ.map((hz) => (
          <text key={hz} className="tick" x={x(hz)} y={size.h - 7} textAnchor={hz === F_MIN ? "start" : hz === F_MAX ? "end" : "middle"}>
            {hz >= 1000 ? `${hz / 1000}k` : hz}
          </text>
        ))}
        {GRID_DB.map((db) => (
          <g key={db}>
            <line className={db === 0 ? "grid grid-zero" : "grid grid-major"} x1={PAD.left} x2={PAD.left + plot.w} y1={y(db)} y2={y(db)} />
            <text className="tick" x={PAD.left - 8} y={y(db) + 3.5} textAnchor="end">
              {db > 0 ? `+${db}` : db}
            </text>
          </g>
        ))}
        {showEq && fill && <path className="band-fill" d={fill} fill={accent} />}
        {baseLine && shows("correction") && <path className="curve-base" d={baseLine} />}
        {showEq && <path className="curve-body" d={total + toZero} />}
        {showEq && <path className="curve" d={total} stroke={accent} />}
        {showEq && preset.bands.map((b, i) => (
          <g
            key={i}
            className={`handle${selected === i ? " is-selected" : ""}`}
            transform={`translate(${x(b.fc)},${y(b.gainDb)})`}
            style={{ color: accent }}
            tabIndex={0}
            role="slider"
            aria-label={`Band ${i + 1}`}
            aria-valuetext={`${formatHz(b.fc)}, ${formatDb(b.gainDb)}, Q ${b.q}`}
            onFocus={() => onSelect(i)}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              onSelect(i);
            }}
            onPointerMove={drag(i)}
            onKeyDown={(e) => {
              if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
                e.preventDefault();
                const r = e.currentTarget.getBoundingClientRect();
                openMenu(i, r.left + r.width / 2, r.bottom);
              } else nudge(i)(e);
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              if (menu?.i === i) return; // the contextmenu that follows the key, or a second right-click
              openMenu(i, e.clientX, e.clientY);
            }}
            onDoubleClick={() => onRemove(i)}
            data-index={i}
          >
            <rect className="handle-hit" x="-16" y="-16" width="32" height="32" />
            <rect className="handle-ring" x="-11" y="-11" width="22" height="22" />
            <rect className="handle-dot" x="-5" y="-5" width="10" height="10" />
          </g>
        ))}
      </svg>

      {focused && showEq && interactive && !menu && (
        <output
          className={`readout${y(focused.gainDb) < 64 ? " is-below" : ""}`}
          style={{ left: clamp(x(focused.fc), 86, size.w - 86), top: y(focused.gainDb) }}
        >
          <b>{selected! + 1}</b>
          <span>{formatHz(focused.fc)}</span>
          <span>{formatDb(focused.gainDb)}</span>
          <span>Q {focused.q.toFixed(2)}</span>
        </output>
      )}

      {menu &&
        createPortal(
          <div ref={menuBox} className="graph-menu" role="menu" aria-label={`Band ${menu.i + 1}`} onKeyDown={menuKey} onContextMenu={(e) => e.preventDefault()}>
            {KINDS.map(([kind, label]) => (
              <button key={kind} role="menuitemradio" aria-checked={preset.bands[menu.i].kind === kind} tabIndex={-1} onClick={() => pickKind(kind)}>
                {label}
              </button>
            ))}
            <hr />
            <button role="menuitem" tabIndex={-1} onClick={removeFromMenu}>
              Remove
            </button>
          </div>,
          document.body,
        )}
    </div>
    <div className="graph-legend" role="group" aria-label="Lines of the graph">
      {legend.map(({ line, name, about, color, key }) => (
        <button key={line} aria-pressed={shows(line)} title={`${about}. Click to ${shows(line) ? "hide" : "show"} it`} onClick={() => onView({ ...view, hidden: shows(line) ? [...view.hidden, line] : view.hidden.filter((l) => l !== line) })}>
          <svg viewBox="0 0 22 10" aria-hidden="true" style={{ color }}>{key}</svg>
          {name}
        </button>
      ))}
    </div>
    </>
  );
}
