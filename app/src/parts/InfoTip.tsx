import { useId, useLayoutEffect, useRef, useState } from "react";
import { clamp } from "../eqmath";

/** The explanation that was opened to stay: opening another one from the keyboard closes it. */
let pinnedTip: ((open: false) => void) | undefined;

/**
 * An explanation on demand: `text`, a title with a dotted underline, opens a popover. A title that is explained must
 * not sit in a label, or a click would also flip its switch (SwitchRow). Where there is no title (the EQ graph),
 * `label` names a round "i" instead. It opens on hover, on a click (which keeps it open) and from the keyboard;
 * moving off it (unless clicked), Escape or a click elsewhere closes it. The pointer can go into it to select
 * its text. Its Escape is its own, so it never also cancels the voice setup or closes the preset menu. It sits in
 * the top layer, so a scrolled page or the window's edge can't cut it.
 */
export function InfoTip(p: ({ label: string; text?: undefined } | { label?: undefined; text: string }) & { children: React.ReactNode }) {
  const [open, setOpen] = useState<false | "hover" | "pinned">(false);
  const button = useRef<HTMLButtonElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const id = useId();
  const timer = useRef(0);
  const soon = (ms: number, next: () => void) => (clearTimeout(timer.current), void (timer.current = window.setTimeout(next, ms)));
  /** Leaving the title or the explanation: long enough to cross the gap between the two. */
  const leave = () => soon(200, () => setOpen((o) => (o === "hover" ? false : o)));
  useLayoutEffect(() => {
    const el = tip.current;
    if (!el) return;
    if (!open) return void (el.matches(":popover-open") && el.hidePopover());
    if (!el.matches(":popover-open")) el.showPopover();
    if (open === "pinned" && pinnedTip !== setOpen) {
      pinnedTip?.(false);
      pinnedTip = setOpen;
    }
    // Under the button, or over it when there is no room below, from where the title starts; never past the window's edge.
    const place = () => {
      const b = button.current!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const top = b.bottom + 6 + r.height <= innerHeight - 8 ? b.bottom + 6 : Math.max(8, b.top - 6 - r.height);
      el.style.top = `${top}px`;
      el.style.left = `${clamp(p.label ? b.left + b.width / 2 - r.width / 2 : b.left, 8, innerWidth - r.width - 8)}px`;
    };
    place();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // caught on the way down at window, so nothing further on hears it
      setOpen(false);
    };
    const away = (e: PointerEvent) => !button.current?.contains(e.target as Node) && !el.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", away, true);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", away, true);
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={p.text ? "tip-text" : "info-button"}
        aria-label={p.label}
        aria-describedby={p.text && id}
        aria-expanded={!!open}
        aria-controls={id}
        onClick={() => setOpen((o) => (o === "pinned" ? false : "pinned"))}
        onPointerEnter={() => soon(120, () => setOpen((o) => o || "hover"))} // one only crossed on the way elsewhere stays shut
        onPointerLeave={leave}
      >
        {p.text ?? "i"}
      </button>
      {/* A press in it starts a selection, which may be dragged past its edge: that keeps it open. */}
      <div ref={tip} id={id} popover="manual" role="tooltip" className="info-tip" onPointerEnter={() => clearTimeout(timer.current)} onPointerLeave={leave} onPointerDown={() => setOpen("pinned")}>
        {p.children}
      </div>
    </>
  );
}

/** A switch in a group whose title opens an explanation. Only the title does that; the rest of the row flips the switch. */
export function SwitchRow(p: { title: string; on: boolean; onSwitch(on: boolean): void; /** The explanation. */ children: React.ReactNode }) {
  return (
    <li className="row">
      <span className="row-title">
        <InfoTip text={p.title}>{p.children}</InfoTip>
      </span>
      <label className="row-switch">
        <input type="checkbox" role="switch" className="switch" aria-label={p.title} checked={p.on} onChange={(e) => p.onSwitch(e.target.checked)} />
      </label>
    </li>
  );
}
