// One button that checks the whole way of the sound and the microphone. What is wrong is decided in findings.ts.
import { useEffect, useRef, useState } from "react";
import type { LevelsNow } from "./headroom";
import { GAMES, adviceFor, openGame } from "./gameadvice";
import { toDb } from "./micsetup";
import { AREAS, findings, hasVoice, levelOf, restOf } from "./findings";
import type { Area, Asked, Facts, Finding, Fix } from "./findings";
import { InfoTip } from "./parts/InfoTip";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const LISTEN_MS = 1500;
const SPEAK_MS = 10_000;
/** The engine and Windows need a moment before a change can be read back. */
const SETTLE_MS = 1300;

const SYMPTOMS: { title: string; short: string; steps: string[] }[] = [
  { title: "I hear nothing", short: "The headset's own volume wheel, the game's volume", steps: ["Turn the volume wheel on the headset up, and look for a mute button on it.", "Check the game's own master volume, and that its output is the Windows default.", "Play something else, a video for example. If you hear that, the game is the one to look at."] },
  {
    title: "Footsteps are hard to place",
    short: "The headset's own 7.1, the game's HRTF",
    steps: [
      "Switch the headset's own 7.1 or surround off, in its program or with the switch on it. EarShotMixer can't see it.",
      "Use one spatial sound only: the game's own (often called HRTF or 3D audio), or the one in Windows on the EarShotMixer device.",
      "With spatial sound off in Windows, set the game to stereo or headphones. In 7.1 the sounds from behind get lost.",
    ],
  },
  { title: "Sound plays twice", short: "“Listen to this device” in Windows", steps: ["In Windows' Sound settings open More sound settings, Recording, your microphone, Properties, Listen. “Listen to this device” should be off.", "Look for a monitoring or preview setting in recording and streaming programs."] },
  { title: "Others hear me badly", short: "Two noise removals at once", steps: ["Noise removal in EarShotMixer and in Discord or the microphone's own program can spoil a voice together. Leave one of them on.", "Use Test mic on the Mic page to hear yourself as the others do."] },
];

export function Troubleshoot(p: {
  facts: Facts;
  /** The built-in presets that were deleted: a game's own advice is for its preset. */
  deleted: string[];
  /** Reads Windows. `level` and `voice` are for this page to measure. */
  onAsk(): Promise<Omit<Asked, "level" | "voice">>;
  levels(): Promise<LevelsNow>;
  /** The peak of the microphone since the last call, linear. */
  inputLevel(): Promise<number>;
  onFix(fix: Fix): Promise<unknown>;
  onAdvice(source: string): void;
  /** Came from "Find out why": check at once. */
  now: boolean;
}) {
  const [stage, setStage] = useState<"start" | "reading" | "speak" | "done">("start");
  const [asked, setAsked] = useState<Asked>();
  const [failed, setFailed] = useState<{ id: string; text: string } | null>(null);
  const [voice, setVoice] = useState(0);
  const [game, setGame] = useState<string | null>(null); // null: the one that is open
  const latest = useRef(p);
  latest.current = p;
  /** Counts the checks, so one that was left or started over ends without a word. */
  const run = useRef(0);
  const skip = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => void (stage !== "start" && heading.current?.focus()), [stage]);

  /** `heard`: what the voice said in the check before a fix, so nobody has to speak again after every button. */
  const check = async (heard?: Asked["voice"]) => {
    const mine = ++run.current;
    const over = () => mine !== run.current;
    setFailed(null);
    setStage("reading");
    const measure = async (): Promise<Asked["level"]> => {
      if (latest.current.facts.status.state !== "running") return "quiet";
      const read = latest.current.levels;
      try {
        await read(); // what was held from before
        const samples: LevelsNow[] = [];
        for (const until = performance.now() + LISTEN_MS; performance.now() < until && !over(); await wait(50)) samples.push(await read());
        return levelOf(samples);
      } catch {
        return null;
      }
    };
    const [read, level] = await Promise.all([latest.current.onAsk(), measure()]);
    if (over()) return;
    let said: Asked["voice"] = heard ?? "skipped";
    setAsked({ ...read, level, voice: "skipped" });
    const { mic } = latest.current.facts;
    if (heard === undefined && mic.on && mic.cable && !mic.off && !mic.error && !mic.muted) {
      skip.current = false;
      setVoice(0);
      setStage("speak");
      said = "silent";
      const peaks: number[] = [];
      try {
        await latest.current.inputLevel();
        for (const until = performance.now() + SPEAK_MS; performance.now() < until && said === "silent"; ) {
          await wait(50);
          const peak = await latest.current.inputLevel();
          if (over()) return;
          peaks.push(peak);
          setVoice((held) => Math.max(peak, held * 0.8));
          if (skip.current) said = "skipped";
          else if (hasVoice(peaks)) said = "heard";
        }
      } catch {
        said = null;
      }
      if (over()) return;
    }
    setAsked({ ...read, level, voice: said });
    setStage("done");
  };
  useEffect(() => {
    if (p.now) void check();
    return () => void run.current++;
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const fix = async (finding: Finding) => {
    const { fix } = finding.button!;
    setFailed(null);
    try {
      await p.onFix(fix);
    } catch (e) {
      return setFailed({ id: finding.id, text: e instanceof Error ? e.message : String(e) });
    }
    if (["open", "channel", "soundSettings", "deviceSettings"].includes(fix.do)) return; // another page or window: nothing has changed yet
    const mine = ++run.current;
    setStage("reading");
    await wait(SETTLE_MS);
    if (mine === run.current) await check(fix.do === "micOn" ? undefined : asked?.voice);
  };

  if (stage === "start")
    return (
      <div className="page">
        <h2>
          <InfoTip text="Check your sound">Goes through everything between your game and your ears, and your microphone. It plays nothing and changes nothing.</InfoTip>
        </h2>
        <p className="hint">Leave the game running, so its sound can be checked too.</p>
        <div className="actions actions-tight">
          <button className="button button-primary" onClick={() => void check()}>
            Check everything
          </button>
        </div>
        <h2>What it looks at</h2>
        <ul className="group">
          {AREAS.map((a) => (
            <Row key={a.area} mark="none" title={a.title} detail={a.looks} />
          ))}
        </ul>
      </div>
    );

  const facts: Facts = { ...p.facts, asked };
  const found = findings(facts);
  const fixes = found.filter((k) => k.kind === "fix");
  if (stage !== "done") {
    const things = (area: Area) => fixes.filter((k) => k.area === area).length;
    return (
      <div className="page">
        <h2 ref={heading} tabIndex={-1}>Checking</h2>
        <ul className="group" role="status">
          {AREAS.map(({ area, title }) =>
            stage === "reading" || area === "mic" ? (
              <Row key={area} mark="now" title={title} detail={stage === "speak" ? "Say something in your normal voice" : undefined}>
                {stage === "speak" && (
                  <span className="meter meter-wide check-voice" aria-hidden="true">
                    <span className="meter-bar" style={{ clipPath: `inset(0 ${(Math.min(60, Math.max(0, -toDb(voice))) / 60) * 100}% 0 0)` }} />
                  </span>
                )}
              </Row>
            ) : (
              <Row key={area} mark={things(area) ? "bad" : found.some((k) => k.area === area) || !restOf(area, facts).checked ? "ask" : "ok"} title={title} detail={things(area) ? toFix(things(area)) : undefined} />
            ),
          )}
        </ul>
        {stage === "speak" && (
          <div className="actions actions-tight">
            <button className="button button-quiet" onClick={() => void (skip.current = true)}>
              Skip the microphone
            </button>
          </div>
        )}
      </div>
    );
  }

  const asks = found.filter((k) => k.kind === "ask");
  const unknown = found.filter((k) => k.kind === "unknown");
  const fine = AREAS.filter(({ area }) => !found.some((k) => k.area === area));
  const card = (k: Finding) => (
    <section key={k.id} className={`finding is-${k.kind}`} aria-label={k.title}>
      <Mark kind={k.kind === "fix" ? "bad" : "ask"} />
      <div>
        <h3>{k.title}</h3>
        <p className="hint">{k.text}</p>
        {failed?.id === k.id && <p className="notice" role="alert">{failed.text}</p>}
        {k.button && (
          <div className="actions actions-tight">
            <button className={`button${k === fixes[0] ? " button-primary" : ""}`} onClick={() => void fix(k)}>
              {k.button.label}
            </button>
          </div>
        )}
      </div>
    </section>
  );
  const spatial = !!facts.devices.find((d) => d.id === facts.virtual)?.spatial;
  const open = openGame(asked?.apps ?? []);
  const shown = game ?? open;
  return (
    <div className="page">
      <h2 ref={heading} tabIndex={-1}>{fixes.length ? toFix(fixes.length) : unknown.length ? "Nothing found, but not everything could be checked" : "Nothing to fix"}</h2>
      {fixes.map(card)}
      {asks.length > 0 && <h2>Fine if you meant it</h2>}
      {asks.map(card)}
      {unknown.length > 0 && <h2>Couldn't be checked</h2>}
      {unknown.map(card)}
      {fine.length > 0 && (
        <>
          {found.length > 0 && <h2>Nothing wrong here</h2>}
          <ul className="group">
            {fine.map(({ area, title }) => {
              const { text, checked } = restOf(area, facts);
              return <Row key={area} mark={checked ? "ok" : "ask"} title={title} detail={text} />;
            })}
          </ul>
        </>
      )}
      <div className="actions actions-tight">
        <button className="button" onClick={() => void check()}>
          Check again
        </button>
      </div>

      {fixes.length === 0 && (
        <>
          <h2>Still not right? What do you notice?</h2>
          <div className="group symptoms">
            {SYMPTOMS.map((s) => (
              <details key={s.title}>
                <summary className="row row-link">
                  <span className="row-title">
                    {s.title}
                    <small>{s.short}</small>
                  </span>
                  <svg className="chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" /></svg>
                </summary>
                <ul>
                  {s.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
        </>
      )}

      <h2>
        <InfoTip text="In your game">EarShotMixer can't see these, so check them in the game's menu. A game update may have changed them.</InfoTip>
      </h2>
      <select aria-label="Game" value={shown ?? ""} onChange={(e) => setGame(e.target.value)}>
        <option value="">Any game</option>
        {GAMES.map((g) => (
          <option key={g.name} value={g.name}>
            {g.name === open ? `${g.name}, open now` : g.name}
          </option>
        ))}
      </select>
      <ul className="group group-below">
        {adviceFor(shown && !p.deleted.includes(GAMES.find((g) => g.name === shown)?.preset ?? "") ? shown : null, spatial).map((a) => (
          <li key={a.what} className="set">
            <span className="set-what">{a.what}</span>
            <b>{a.set}</b>
            {a.source ? (
              <button className="link" onClick={() => p.onAdvice(a.source!.id)}>
                {a.source.label}
              </button>
            ) : (
              a.anyGame && <span className="row-detail">Any game</span>
            )}
            <small>{a.why}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

const toFix = (n: number) => `${n} ${n === 1 ? "thing" : "things"} to fix`;

type MarkKind = "none" | "ok" | "bad" | "ask" | "now";
const WORDS: Record<MarkKind, string | undefined> = { none: undefined, ok: "Fine", bad: "To fix", ask: "Not sure", now: "Checking" };
const Mark = (p: { kind: MarkKind }) => (
  <span className={`mark is-${p.kind}`} role={p.kind === "none" ? undefined : "img"} aria-label={WORDS[p.kind]}>
    {p.kind === "ok" ? <svg viewBox="0 0 12 12"><path d="M2.5 6.5l2.3 2.3 4.7-5.3" /></svg> : p.kind === "bad" ? "!" : p.kind === "ask" ? "?" : null}
  </span>
);
const Row = (p: { mark: MarkKind; title: string; detail?: string; children?: React.ReactNode }) => (
  <li className="row">
    <Mark kind={p.mark} />
    <span className="row-title">
      {p.title}
      {p.detail && <small>{p.detail}</small>}
    </span>
    {p.children}
  </li>
);
