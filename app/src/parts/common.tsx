import { useEffect, useRef, useState } from "react";

/** The button just used is about to disappear with its row: the keyboard goes on to the next one, or to `fallback`. */
export function focusNext(list: Element | null, fallback: string) {
  requestAnimationFrame(() => ((list?.isConnected && list.querySelector<HTMLElement>("button")) || document.querySelector<HTMLElement>(fallback))?.focus());
}

/**
 * A small panel hung from a button: Escape and a click outside close it and give the focus back to
 * the button, as in PresetPicker. `open` false renders nothing.
 */
export function usePopover(open: boolean, onClose: () => void) {
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!open) return;
    (box.current?.querySelector<HTMLElement>("[aria-pressed=true], button:not(:disabled)") ?? box.current)?.focus();
    const shut = (refocus: boolean) => {
      close.current();
      if (refocus) trigger.current?.focus();
    };
    const outside = (e: PointerEvent) => box.current?.contains(e.target as Node) || trigger.current?.contains(e.target as Node) || shut(false);
    const key = (e: KeyboardEvent) => e.key === "Escape" && (e.stopPropagation(), shut(true));
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", key, true);
    };
  }, [open]);
  /** Close after a pick, focus back on the button. */
  const done = () => {
    close.current();
    trigger.current?.focus();
  };
  return { box, trigger, done };
}

export const BIN = "M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.7 9h6.6l.7-9M6.7 7v4M9.3 7v4";

/** VB-Audio's terms: whose VB-CABLE is, where it comes from, that it is donationware, and a way to donate. */
export const CableCredit = (p: { onSite(): void }) => (
  <p className="hint">
    VB-CABLE is made by <strong>VB-Audio Software</strong>, www.vb-cable.com. VB-CABLE is donationware: free to use, all participations are welcome.{" "}
    <button className="link" onClick={p.onSite}>
      Donate
    </button>
  </p>
);

/** VB-CABLE is installed, and Windows hasn't restarted since. Only the user restarts it. */
export function CableRestart(p: { onRestart(): Promise<void> }) {
  const [error, setError] = useState<string>();
  return (
    <p className="notice" role="status">
      <span>{error ?? "VB-CABLE is installed. Restart Windows to finish; the microphone is ready after that."}</span>
      <button className="link" onClick={() => p.onRestart().catch((e) => setError(String(e)))}>
        Restart now
      </button>
    </p>
  );
}

const CHANNEL_COLORS: Record<string, string> = { main: "#ff6a3d", media: "#3dd6ff", chat: "#c3ff3d", mic: "#b48cff" };
export const channelColor = (key: string) => CHANNEL_COLORS[key] ?? "#f2f2f2";
