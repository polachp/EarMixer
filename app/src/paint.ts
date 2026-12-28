/** Between two paints while another window has the focus: about 10 a second, slow enough to stay out of a game's way and still readable on a second monitor. */
const UNFOCUSED_MS = 100;

/**
 * Runs `task` every `everyMs`, slower while the window doesn't have the focus and at once when it gets it back.
 * It always runs on an animation frame, so it stops by itself while the window sits in the tray, and never twice at a time.
 * `steps` is how many `everyMs` have passed, for what falls over time. Returns the way to stop it.
 */
export function paintLoop(everyMs: number, task: (steps: number) => Promise<void>): () => void {
  let frame = 0;
  let timer = 0;
  let last = 0;
  let waiting = false;
  const ask = () => (frame = requestAnimationFrame(loop));
  const loop = (now: number) => {
    // Covered by a game, the window still counts as visible: every frame asked for is drawn, so ask for few.
    if (document.hasFocus()) ask();
    // On the same beat for every loop on the page, so that they share one frame.
    else timer = window.setTimeout(ask, UNFOCUSED_MS - (performance.now() % UNFOCUSED_MS));
    if (waiting || now - last < everyMs) return;
    const steps = (now - last) / everyMs;
    last = now;
    waiting = true;
    task(steps).finally(() => (waiting = false));
  };
  const stop = () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
  };
  const focused = () => {
    stop();
    ask();
  };
  window.addEventListener("focus", focused);
  ask();
  return () => {
    stop();
    window.removeEventListener("focus", focused);
  };
}
