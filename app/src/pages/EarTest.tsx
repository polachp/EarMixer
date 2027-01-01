import { useEffect, useRef, useState } from "react";
import type { Preset } from "../api";
import { formatDb, formatHz } from "../eqmath";
import { EAR_BANDS, REFERENCE_DB, answer, earPreset, startEar } from "../eartest";
import type { EarAnswer, EarPoint } from "../eartest";
import { InfoTip } from "../parts/InfoTip";

const KEYS: Record<string, EarAnswer> = { "1": "quieter", "2": "same", "3": "louder" };

/** How a band came out, in words a person can act on. */
const earWords = (p: EarPoint) =>
  p.limited ? (p.deviationDb > 0 ? "very weak: never matched" : "very strong: never matched") : Math.abs(p.deviationDb) < 1 ? "as expected" : `${formatDb(Math.abs(p.deviationDb)).replace(/^\+/, "")} ${p.deviationDb > 0 ? "weak" : "strong"}`;

/**
 * The ear test: the headset plays a 1 kHz reference band, then a band under test, every two seconds;
 * the person answers until they sound the same. Everything else is silent while it runs.
 */
export function EarTest(p: {
  device: string;
  /** False: audio isn't playing on this output, so nothing can be heard. */
  playing: boolean;
  /** The Output is muted or all the way down in the Mixer. */
  silent: boolean;
  correction: string | null;
  last: { date: string; correction: string | null; points: EarPoint[] } | null;
  onTone(tone: { hz: number; db: number; referenceDb: number } | null): void;
  onDone(points: EarPoint[]): void;
  onSave(name: string, preset: Preset): void;
  onBack(): void;
  /** The channel a saved result would go on, and what it has now. */
  channel: { label: string; preset: string } | null;
  /** Open that channel's preset menu. */
  onPresets(): void;
}) {
  const [test, setTest] = useState<ReturnType<typeof startEar> | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const running = test !== null && test.band < EAR_BANDS.length;
  const tone = running ? `${EAR_BANDS[test.band]}|${test.db}` : null;
  const onTone = useRef(p.onTone);
  onTone.current = p.onTone;
  useEffect(() => {
    if (!running) return;
    onTone.current({ hz: EAR_BANDS[test.band], db: test.db, referenceDb: REFERENCE_DB });
  }, [tone]); // eslint-disable-line react-hooks/exhaustive-deps
  // Whatever ends the test (an answer, Stop, leaving the page) gives the audio back.
  useEffect(() => void (!running && onTone.current(null)), [running]);
  useEffect(() => () => onTone.current(null), []);
  // The output stopped halfway: the rest would be answered in silence.
  useEffect(() => void (!p.playing && setTest((t) => (t && t.band < EAR_BANDS.length ? null : t))), [p.playing]);
  const reply = useRef((_: EarAnswer) => {});
  reply.current = (heard) => {
    if (!test || !running) return;
    const next = answer(test, heard);
    setTest(next);
    if (next.band >= EAR_BANDS.length) p.onDone(next.points);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => KEYS[e.key] && !(e.target as HTMLElement).closest("input, select, textarea") && reply.current(KEYS[e.key]);
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  const points = test && !running ? test.points : p.last?.points;
  const name = `Ear test, ${p.device}`;
  const fix = earPreset(points ?? []);
  const found = test ? "What it found" : `Last run, ${p.last?.date}`;
  const about =
    "The headset plays two bursts of noise: a reference, then a higher or lower band. You say whether the second was quieter, the same or louder, until they match. Eight bands, two or three minutes. It measures your headset on your ears, pads and all, against how a typical ear hears. Rough by nature: two runs differ by a few dB.";
  const start = () => {
    setSaved(null);
    setTest(startEar());
  };
  return (
    <div className="page ear">
      {running ? (
        <section className="ear-run" aria-live="polite">
          <p className="cap">
            Band {test.band + 1} of {EAR_BANDS.length} · {formatHz(EAR_BANDS[test.band])}
          </p>
          <div className="ear-progress" aria-hidden="true">
            {EAR_BANDS.map((hz, i) => (
              <i key={hz} className={i < test.band ? "is-done" : i === test.band ? "is-now" : ""} />
            ))}
          </div>
          <p className="ear-question">Was the second sound quieter, the same, or louder than the first?</p>
          <div className="ear-answers">
            {(["quieter", "same", "louder"] as const).map((heard, i) => (
              <button key={heard} className="button" onClick={() => reply.current(heard)}>
                {heard === "same" ? "About the same" : `Second was ${heard}`}
                <kbd>{i + 1}</kbd>
              </button>
            ))}
          </div>
          <p className="hint">The pair repeats every two seconds, so take your time. It plays again from the first sound after each answer.</p>
          <div className="actions">
            <button className="button" onClick={() => setTest(null)}>
              Stop
            </button>
          </div>
        </section>
      ) : (
        <>
          {points && (
            <>
              <h2>
                {fix.bands.length > 0 ? (
                  <InfoTip text={found}>Weak means you needed more of that band than a typical ear does. A preset made from this fills the dips and tames the peaks, at most 6 dB each.</InfoTip>
                ) : (
                  found
                )}
              </h2>
              {(!fix.bands.length || saved) && (
                <p className="hint">
                  {!fix.bands.length
                    ? "Nothing stands out: the headset sounds even on your ears, so there is nothing to fix."
                    : `Saved as "${saved}". It plays once you pick it on a channel${p.channel ? `, where it replaces ${p.channel.label}'s ${p.channel.preset}` : ""}.`}
                </p>
              )}
              <div className="actions actions-tight">
                {fix.bands.length > 0 &&
                  (saved && p.channel ? (
                    <button className="button button-primary" onClick={p.onPresets}>
                      Open {p.channel.label} presets
                    </button>
                  ) : (
                    <button className="button button-primary" disabled={!!saved} onClick={() => (p.onSave(name, fix), setSaved(name))}>
                      Save as a preset
                    </button>
                  ))}
                <button className="button" disabled={!p.playing || p.silent} onClick={start}>
                  Run again
                </button>
                <button className="button button-quiet" onClick={p.onBack}>
                  Back to Devices
                </button>
              </div>
              <ul className="group group-below">
                {points.map((point) => (
                  <li key={point.hz} className="row row-short">
                    <span className="row-title">{formatHz(point.hz)}</span>
                    <span className={`row-detail${Math.abs(point.deviationDb) >= 3 || point.limited ? " is-strong" : ""}`}>{earWords(point)}</span>
                  </li>
                ))}
              </ul>
              <h2>
                <InfoTip text="About the test">{about}</InfoTip>
              </h2>
            </>
          )}
          {!points && <p className="hint">{about}</p>}
          {!p.playing ? (
            <p className="notice">Audio isn't playing on {p.device}. Start it in Devices, then come back.</p>
          ) : p.silent ? (
            <p className="notice">The Output is muted or turned all the way down in the Mixer. Turn it up, then come back.</p>
          ) : (
            <p className="hint">
              Everything else goes quiet while it runs. Set the volume where you usually listen; the reference is soft, so turn it up if you can
              barely hear it. {p.correction ? `${p.correction} stays on, so this measures what is left after it.` : "No headphone correction is on."}
            </p>
          )}
          {!points && (
            <div className="actions">
              <button className="button button-primary" disabled={!p.playing || p.silent} onClick={start}>
                Start the test
              </button>
              <button className="button button-quiet" onClick={p.onBack}>
                Back to Devices
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
