import { readdirSync } from "node:fs";

export const app = {
  // The UI alone: main.tsx picks the mock backends outside Tauri, so no audio is touched.
  // Vite's configured port 1420 is strict and `tauri dev` uses it, so take a free one.
  start: ({ root, serve }) => serve("npx vite --port 0 --strictPort false", `${root}app`),
  ready: "button.nav, .quick-tile", // the app, or the quick controls' own window
  size: [1040, 700], // tauri.conf.json
};

// A fresh profile lands on Devices. Add the first two outputs and start.
// With one virtual device the channel is called "Everything"; it becomes "Game" once Media exists.
// Opens every part of the library that is folded away: the presets of other channels, the rules, the blind test, import.
const unfold = "call document.querySelectorAll('.popover details').forEach((d) => (d.open = true))";
const playing = ["go /", "click button.link::Add", "click button.link::Add", "click button.button-primary::Start", "see button.status::Playing on", "wait 300"]; // changes that follow each other are saved up to 250 ms later: wait for that before touching localStorage
const micOn = [...playing, "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarMixer Mic", "wait 300"];

// Two mics, the first one live; and the Arctis first in both lists.
const twoMics = [...playing, "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarMixer Mic"];
const headsetFirst = [...twoMics, "click button.nav::Devices", "click button.link::Add", "click button[aria-label=\"Move Arctis Nova Pro Wireless up\"]", "click button[aria-label=\"Move Arctis Nova Pro Wireless up\"]", "see button.status::Arctis Nova Pro Wireless"];

// The quick controls with that many outputs and mics set up, the first of each in use (?eight: eight of each are there).
const quickWith = (n) => ["go /?eight", ...Array(n).fill("click button.link::Add"), "click button.button-primary::Start", "see button.status::Playing on", "click button.nav::Mic", ...Array(n).fill("click button.link::Add"), "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarMixer Mic", "go /?flyout&eight", "see .quick-mic::Mic live"];
// The buttons of each row, the window's size against the panel's, and nothing wider than the panel.
const quickRows = (rows) => ["call document.body.dataset.rows = [...document.querySelectorAll('.quick-tiles')].map((r) => [...r.children].map((b) => b.textContent.trim() || 'icon').join()).join('|')", `see body[data-rows="${rows}"]`,
  "call document.body.dataset.fits = (() => { const q = document.querySelector('.quick'), r = q.getBoundingClientRect(); return document.body.dataset.fit === `${Math.ceil(r.width)}x${Math.ceil(r.height)}` && r.width < 160 && r.height < 205 && q.scrollWidth <= q.clientWidth; })()", "see body[data-fits=true]"];

// Into data-room: how many apps Game shows whole (7 at most) and "+", or what is wrong with the Mixer's layout.
const mixerRoom = `call document.body.dataset.room = (() => {
  const all = (s) => [...document.querySelectorAll(s)], box = (e) => e.getBoundingClientRect(), list = document.querySelector(".strip-apps");
  const wrong = [
    all(".strip-in").some((e) => e.scrollHeight > e.clientHeight) && "the Output's channels scroll",
    all(".balance-side > *").some((e) => e.offsetHeight > 20) && "a balance side wraps",
    all(".strip-out *").some((e) => box(e).right > box(e.closest(".strip-out")).right - 10) && "sticks out of the Output",
    all(".strip-col").some((e) => e.scrollHeight > e.clientHeight) && "a strip is cut",
    all(".crossfade").some((e) => Math.abs(box(e).width - box(document.querySelector(".strips")).width) > 1 || box(e).top < box(document.querySelector(".strips")).bottom || Math.abs(box(e).bottom - box(document.querySelector(".strip-out")).bottom) > 1) && "the Balance isn't under the channels",
    new Set(all(document.querySelector(".crossfade") ? ".strips .strip-fader" : ".strip-fader").map((e) => Math.round(box(e).top) + "+" + e.offsetHeight)).size > 1 && "the faders don't line up",
    innerHeight - box(document.querySelector(".strip-out")).bottom > 24 && "an empty band below",
  ].filter(Boolean);
  list.scrollTop = 0; if (wrong.length) throw new Error(innerWidth + "x" + innerHeight + ": " + wrong.join()); return Math.min(7, [...list.querySelectorAll(".app")].filter((e) => box(e).bottom <= box(list).bottom + 1).length) + "+";
})()`.replace(/\n\s*/g, " ");

// Drags a strip's fader from the middle right to 0 dB, left to −∞ and back, and throws if anything in the Mixer moved or the volume jumped against the pointer.
const fader = (strip) => [`call (() => {
  const el = document.querySelector('${strip} .fader'), text = "output, .strip-in small", rect = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); };
  const look = () => [...document.querySelectorAll(".strip-col *")].filter((e) => !e.matches(".meter-bar")).map((e) => e.matches(text) ? rect(e).filter((_, i) => i % 2) : rect(e)).join("|");
  const before = look(), seen = window.seen = { values: [], moved: "" };
  el.addEventListener("input", () => { seen.values.push(el.valueAsNumber); requestAnimationFrame(() => look() === before || (seen.moved ||= document.querySelector('${strip} output').textContent)); });
})()`.replace(/\n\s*/g, " "), `drag ${strip} .fader >> .window-controls button:last-child >> .brand >> .window-controls button:last-child`, "wait 50", `call (() => {
  const { values, moved } = window.seen, el = document.querySelector('${strip} .fader'), low = values.indexOf(+el.min), rises = (list) => list.every((v, i) => !i || v >= list[i - 1]), top = values.indexOf(+el.max);
  if (moved) throw new Error("${strip.replace(/"/g, "'")} at " + innerWidth + ": the strip moves at " + moved);
  if (top < 0 || low < top || values.at(-1) !== +el.max || !rises(values.slice(top, low + 1).reverse()) || !rises(values.slice(low))) throw new Error("the volume jumps: " + values.join());
})()`.replace(/\n\s*/g, " ")];
// Pulls a strip's cap to marks of its scale: the volume is that mark's, the meter spans the same scale, and no two marks touch.
const scaleFits = (strip, marks = ["0", "−24", "−48"]) => [...marks.flatMap((mark) => [`drag ${strip} .fader >> ${strip} .meter-scale span::${mark}`, `call (() => {
  const { valueAsNumber: at, min, max } = document.querySelector('${strip} .fader'); if (Math.abs(at - ${mark.replace("−", "-")}) > (max - min) / 100) throw new Error(innerWidth + ": at the mark ${mark} the volume is " + at);
})()`.replace(/\n\s*/g, " ")]), `call (() => {
  const box = (e) => e.getBoundingClientRect(), { min, max } = document.querySelector('${strip} .fader'), m = box(document.querySelector('${strip} .meter')), marks = [...document.querySelectorAll('${strip} .meter-scale span')].filter((e) => e.offsetWidth);
  for (const e of marks) { const r = box(e), want = m.right + ((parseInt(e.textContent.replace("−", "-")) - max) / (max - min)) * m.width; if (Math.abs((r.left + r.right) / 2 - want) > 0.6) throw new Error(innerWidth + ": the mark " + e.textContent + " is off the meter"); }
  const gap = Math.min(...marks.slice(1).map((e, i) => box(e).left - box(marks[i]).right)); if (gap < 4) throw new Error(innerWidth + ": marks " + gap + " px apart");
})()`.replace(/\n\s*/g, " ")];
// Keeps where the faders are, and throws if they are anywhere else later.
const fadersAt = "[...document.querySelectorAll('.fader')].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.height].map(Math.round); }).join('|')";
// The Output strip from top to bottom, without its texts: a headset that goes on or off, also in the middle of a drag, moves none of it.
const outputAt = `[...document.querySelectorAll(".strip-out, .strip-out :is(.strip-plate, .strip-eq, .eq-thumb, .strip-in, .strip-in li, .strip-foot, .mute, .fader, .meter)")].map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); }).join("|")`;
const outputStays = (when) => `call (() => { const now = ${outputAt}; if (now !== window.outputAt) throw new Error(innerWidth + ", ${when}: the Output strip moves from " + window.outputAt + " to " + now); })()`;
// Only the output in use is named in the Output strip, tooltips included.
const noG535 = `call (() => { const at = document.querySelector(".strip-out").outerHTML; if (at.includes("G535")) throw new Error("the Output strip names the headset that is off: " + at); })()`;
const keepFaders = `call window.faders = ${fadersAt}`;
const fadersStay = (when) => `call (() => { const now = ${fadersAt}; if (now !== window.faders) throw new Error(innerWidth + ', ${when}: the faders move from ' + window.faders + ' to ' + now); })()`;

// Opens every explained title on the page (in the preset menu, if that is open) from the keyboard's focus and throws what is wrong with one.
const everyTip = `call (async () => {
  const titles = [...(document.querySelector(".popover") ?? document).querySelectorAll(".tip-text")].filter((b) => b.offsetParent), frame = () => new Promise((r) => setTimeout(r, 60));
  if (!titles.length) throw new Error("no explained title here");
  for (const b of titles) {
    b.scrollIntoView({ block: "center" }); b.focus(); b.click(); await frame();
    const tip = document.getElementById(b.getAttribute("aria-describedby")), r = tip.getBoundingClientRect();
    const wrong = b.closest("label") ? "in a label" : !tip.matches(":popover-open") ? "didn't open" : tip.innerText.trim().length < 20 ? "says nothing" : r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight ? "is cut" : document.querySelectorAll(".info-tip:popover-open").length > 1 ? "leaves another open" : "";
    if (wrong) throw new Error(b.textContent + " " + wrong);
    b.click(); await frame();
    if (tip.matches(":popover-open")) throw new Error(b.textContent + " stays open");
  }
})()`.replace(/\n\s*/g, " ");

// Puts the longest states into the rows of effects and throws if a row, or anything under it, moved.
const stateMovesNothing = `call (() => {
  const all = () => [...document.querySelectorAll(".demo-row, .effect-row, .effect, .page > .hint:last-child")].map((e) => Math.round(e.getBoundingClientRect().top * 10) + "+" + Math.round(e.getBoundingClientRect().height * 10)).join();
  const lines = [...document.querySelectorAll(".demo-row small, [aria-label='Remove background noise'] small")], had = lines.map((l) => l.textContent), before = all();
  if (lines.length !== 2) throw new Error(lines.length + " state lines");
  lines[0].textContent = "Finish Tune to my voice first"; lines[1].textContent = document.querySelector(".page-mic") ? "NVIDIA Broadcast already does this" : "Needs EarMixer Chat at 48 kHz in Windows";
  const after = all(); lines.forEach((l, i) => (l.textContent = had[i]));
  if (after !== before) throw new Error(innerWidth + ": " + before + " became " + after);
})()`.replace(/\n\s*/g, " ");

// Settings from before issue #18: PSense Game on the channel and in the first output's rule.
const psenseSeed = `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.channels = { ...s.channels, main: { volume: 1, muted: false, presetName: "PSense Game", preset: { preampDb: -4.5, bands: [{ kind: "peak", fc: 62, gainDb: 4.5, q: 1.41 }] } } }; s.outputs[0].presets = { main: "PSense Game" }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;

// Puts a preset file with these lines into the Import field of the open preset menu.
const importFile = (name, ...lines) => `call (() => { const files = new DataTransfer(); files.items.add(new File([${JSON.stringify(lines.join("\n"))}], ${JSON.stringify(name)}, { type: "text/plain" })); const field = document.querySelector(".popover input[type=file]"); field.files = files.files; field.dispatchEvent(new Event("change", { bubbles: true })); })()`;

// Puts a file with this text (a js expression) into the Import field of Settings.
const importSettings = (name, text) => `call (() => { const files = new DataTransfer(); files.items.add(new File([${text}], ${JSON.stringify(name)}, { type: "application/json" })); const field = document.querySelector(".page input[type=file]"); field.files = files.files; field.dispatchEvent(new Event("change", { bubbles: true })); })()`;

// Presets the first output loads, and the heights of the device rows (with the 1 px between them) on <body>.
const loads = (presets) => `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.outputs[0].presets = ${JSON.stringify(presets)}; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;
const rowHeights = "call document.body.dataset.rows = [...document.querySelectorAll('.row-device')].map((r) => Math.round(r.getBoundingClientRect().height)).join()";

// Three bands on the mic EQ, the last low in the far right corner of the graph.
const micBands = `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.mic.eq = { preampDb: 0, bands: [{ kind: "peak", fc: 120, gainDb: -3, q: 1.41 }, { kind: "peak", fc: 3000, gainDb: 3, q: 1.41 }, { kind: "highShelf", fc: 16000, gainDb: -11, q: 0.71 }] }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;
// Going live wraps the hint above the graph onto a second line: wait for it, or a click lands 19 px off.
const micEq = [...micOn, `call ${micBands}`, "go /", "click button.nav::Mic", "see .toolbar-switch::Live in EarMixer Mic", "see .handle[aria-label=\"Band 3\"]"];
// Where the page is scrolled, kept on <body> to compare after a wheel notch.
const keepScroll = "call document.body.dataset.scroll = document.querySelector('.page').scrollTop";
const scrolled = (how) => `call document.body.dataset.scrolled = String(document.querySelector('.page').scrollTop ${how} Number(document.body.dataset.scroll))`;

// One band added, dragged, narrowed and made a high shelf on the graph, with Advanced shut all along.
const graphOnly = ["dblclick .graph .grid-zero", "see .handle[aria-label=\"Band 1\"]", "drag .handle[aria-label=\"Band 1\"] >> .graph .tick::5k", "see .handle[aria-label=\"Band 1\"][aria-valuetext*=\"−18.0 dB\"]",
  "wheel .handle[aria-label=\"Band 1\"] >> -100", "see .handle[aria-label=\"Band 1\"][aria-valuetext$=\"Q 1.55\"]",
  "rclick .handle[aria-label=\"Band 1\"]", "click [role=menu] button::High shelf", "gone [role=menu]", "see .eq-advanced:not([open])"];
const tableShows = ["value select[aria-label=\"Band 1 type\"] >> highShelf", "see input[aria-label=\"Band 1 gain\"]", "value input[aria-label=\"Band 1 gain\"] >> −18.0 dB", "value input[aria-label=\"Band 1 width (Q)\"] >> 1.55"];
const removeAndUndo = ["wait 800", "rclick .handle[aria-label=\"Band 1\"]", "click [role=menu] button::Remove", "gone .handle", "click .toolbar button[aria-label=Undo]", "see .handle[aria-label=\"Band 1\"][aria-valuetext$=\"Q 1.55\"]"];
// Ten bands from 30 Hz up, for a table wider than its box. `set` puts P where it belongs.
// One of the user's own presets with five bands, a high shelf last.
const fiveBands = (url) => [`call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.library = [{ name: "Five bands", preset: { preampDb: -4.7, bands: [["lowShelf", 110, -4, 0.71], ["peak", 250, -2, 1], ["peak", 2500, 4, 1.2], ["peak", 4500, 3, 1.5], ["highShelf", 9000, 1.5, 0.71]].map(([kind, fc, gainDb, q]) => ({ kind, fc, gainDb, q })) } }]; localStorage.setItem("freeseries", JSON.stringify(s)); })()`, `go ${url}`, "see button.status::Playing on"];
const tenBands = (set) => `(() => { const s = JSON.parse(localStorage.getItem("freeseries")); const P = { preampDb: -2, bands: [30, 60, 120, 250, 500, 1000, 2000, 4000, 8000, 16000].map((fc, i) => ({ kind: "peak", fc, gainDb: i % 2 ? 2 : -2, q: 1.41 })) }; ${set}; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;
const columnShown = "call (() => { const box = document.querySelector('.bands-scroll').getBoundingClientRect(); const th = document.querySelector('.bands th.is-selected').getBoundingClientRect(); document.body.dataset.column = box.width > 0 && th.left >= box.left && th.right <= box.right + 0.5 ? 'yes' : JSON.stringify([box.left, box.right, th.left, th.right]); })()";

// The headset check on the X200 of `?x200`. A step runs 20 s, so the page's clock is moved on instead of waited for.
const later = (seconds) => `call ((t) => (performance.now = () => t() + ${seconds * 1000}))(performance.now.bind(performance))`;
const checking = (kind = "") => [`go /?x200${kind}`, "click .group-below li:last-child button.link::Add", "see .hint::EarMixer doesn't know whether Wireless Headset X200"];
const didIt = (button) => [`click .check-now button::${button}`, "see .check-now button:disabled", later(9)];
const offAndOn = [later(11), "see .check-now h3::Switch the headset off", ...didIt("It is off"), "see .check-now h3::Switch it on", ...didIt("It is on"), "see .check-now h3::Switch it off again", ...didIt("It is off"), "see .check-now h3::Switch it on again", ...didIt("It is on"), "see .check-now h3::Plug the charger in"];
const charger = ["see .check-now h3::Plug the charger in", ...didIt("It is plugged in"), "see .check-now h3::Unplug the charger", ...didIt("It is unplugged"), "see .check-now h3::Plug it in again", ...didIt("It is plugged in"), "see .check-now h3::Unplug it again", ...didIt("It is unplugged")];
const startCheck = ["click .hint button.link::Detect its features", "click button.button-primary::Start", "see .check-now h3::Leave it on"];

/** Holds the mock mix over full scale: Game's level in it, and what it would be without its EQ. */
const mixOver = ({ main, before }) => `call (() => { window.mockMix = { main: ${main}, "main:before-eq": ${before}, mixed: ${main}, unlimited: ${main} }; })()`;

/** One tool call by the agent; a refusal fails the step that looks for what it should have done. */
const boost = (db) => `see .effect > .effect-sliders label:nth-child(2) output::${db}`;
const agentCall = (name, args) => `call window.agent(${JSON.stringify(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }))})`;
/** Asks the agent's get_state and leaves the answer on <body>. */
// Issue #181: what shows and plays on the output in use, in every place: the Mixer's Output strip, the graph, Devices, the agent's get_state and the plan the engine gets.
const correctionIs = (shot, on) => ["click button.nav::Mixer", `see .strip-correction::${on ? "Logitech G535 LIGHTSPEED" : "No correction"}`, `shot correction-home-${shot}-mixer`,
  "click button.nav::Everything", "see .graph", `${on ? "see" : "gone"} .graph .curve-base`, "click button.nav::Devices", `see .page .row-detail::${on ? "Logitech G535 LIGHTSPEED" : "None"}`, "inview .page .group:last-of-type", `shot correction-home-${shot}-devices`,
  `call window.agent(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_state" } })).then((r) => { const { output } = JSON.parse(JSON.parse(r).result.content[0].text); const plays = window.plan.outputs.map((o) => o.preset.bands.length).join(); if (output.headphone_correction !== ${on ? '"Logitech G535 LIGHTSPEED"' : "null"} || plays !== "1,0") throw new Error(JSON.stringify([output, plays])); })`];
const agentState = [`call window.agent(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_state" } })).then((reply) => {
  const state = JSON.parse(JSON.parse(reply).result.content[0].text);
  Object.assign(document.body.dataset, { headsets: state.headsets.map((h) => h.name + ": " + h.status).join(), level: state.level.split(":")[0], warning: String(state.warning) });
})`];

// The frames the meters ask for in a second, on <body>: "few" is 5 to 12, "many" what 20 to 50 paints need. More would be the monitor's rate, whether something is painted or not.
const FRAMES = "call (async () => { const real = window.realFrame ??= requestAnimationFrame; const at = new Set(); window.requestAnimationFrame = (f) => real((now) => (at.add(now), f(now))); await new Promise((r) => setTimeout(r, 300)); at.clear(); await new Promise((r) => setTimeout(r, 1000)); window.requestAnimationFrame = real; const n = at.size; document.body.dataset.frames = n >= 14 && n <= 65 ? 'many' : n >= 5 && n <= 12 ? 'few' : `odd: ${n}`; })()";
// The window goes to the tray, and comes back.
const hidden = (on) => `call (() => { Object.defineProperty(document, "hidden", { configurable: true, get: () => ${on} }); document.dispatchEvent(new Event("visibilitychange")); })()`;
// The analyser: how often it was painted in 400 ms, and whether anything is on it.
const analyser = (test) => `call (async () => { const at = document.querySelector("canvas.analyser"), g = at.getContext("2d"), clear = g.clearRect; let paints = 0; g.clearRect = function (...a) { paints++; return clear.apply(this, a); }; await new Promise((r) => setTimeout(r, 400)); delete g.clearRect; const drawn = g.getImageData(0, 0, at.width, at.height).data.some((v) => v); if (!(${test})) throw new Error(\`\${paints} paints, \${drawn ? "something" : "nothing"} on it\`); })()`;
// A curve on the channel, a correction on the output.
const liveSeed = `(() => { const s = JSON.parse(localStorage.getItem("freeseries")), band = (kind, fc, gainDb, q) => ({ kind, fc, gainDb, q }); s.channels.main = { volume: 1, muted: false, presetName: "Mine", preset: { preampDb: -3, bands: [band("lowShelf", 60, -18, 0.71), band("peak", 550, -2, 1), band("peak", 6000, -3, 5), band("highShelf", 10000, 3, 0.71)] } }; s.library = [{ name: "Mine", preset: s.channels.main.preset }]; s.outputs[0].correction = { name: "Sennheiser HD 600", preset: { preampDb: -6, bands: [band("lowShelf", 40, 6, 0.71), band("peak", 150, -4, 1), band("peak", 430, 5, 1.8), band("peak", 2900, -3, 1.5), band("peak", 4600, 6, 5)] } }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`;
const setRange = "const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }, wait = (ms) => new Promise((r) => setTimeout(r, ms));";
const unfocus = "call document.hasFocus = () => false";
const refocus = "call delete document.hasFocus, window.dispatchEvent(new Event('focus'))";

// The shortcuts in Settings: the field of an action, what is registered with Windows ("*": it contains), and Ctrl+Alt+K held or let go.
const field = (action) => `.key-field button[aria-label^="${action}: "]`;
const registered = (keys) => ["wait 200", "call document.body.dataset.keys = window.hotkeys.join('|')", keys[0] === "*" ? `see body[data-keys*="${keys.slice(1)}"]` : `see body[data-keys="${keys}"]`];
const press = (type) => `call document.activeElement.dispatchEvent(new KeyboardEvent('${type}', { key: 'k', keyCode: 75, ctrlKey: true, altKey: true, bubbles: true }))`;

export const journeys = {
  // Issue #41: a headset without a table. The check learns on and off, offers it, and the output then moves with it, also after a restart.
  "headset-check": [...checking(), "shot check-offer", "click .hint button.link::Detect its features", "see h2.toolbar-title::Check Wireless Headset X200", "shot check-start",
    "click button.button-primary::Start", "see .check-now h3::Leave it on", "gone .check-now button::Restart", later(6), "see .check-ready::Switch the headset off in", "shot check-ready", later(5),
    "see .check-now h3::Switch the headset off", "wait 1200", "see .check-seen::The receiver sent a new message", "wait 1200", "see .check-seen::The microphone went completely silent", "inview .check-now .actions", "shot check-step",
    "click .check-now button::Restart this step", "see .check-seen::Nothing has changed yet",
    ...didIt("It is off"), "see .check-now h3::Switch it on", ...didIt("It is on"), "see .check-now h3::Switch it off again", ...didIt("It is off"), "see .check-now h3::Switch it on again", ...didIt("It is on"),
    "see .check-now h3::Plug the charger in", "inview .check-now .actions", "shot check-charger", "wait 1500", ...charger,
    "see h2::What Wireless Headset X200 tells", "see .row:nth-child(1)::Sound and mic move to your next device", "see .row:nth-child(2)::A charging mark", "see .row:nth-child(3)::one notification at 20 %", "gone .row::Not compatible", "shot check-found",
    "click button::Prepare a report", "see .check-report::vendor 1234, product 5678", "see .check-report::aa 01 01 4f", "see .check-report::ab..., byte 1 is 01", "shot check-report",
    "call navigator.clipboard.writeText = async (text) => void (window.copied = text)", "click button::Copy and open GitHub", "see .hint::Copied. Paste it into the issue.",
    "call document.body.dataset.sent = String(window.issueOpened && window.copied === document.querySelector('.check-report').textContent)", "see body[data-sent=true]", "shot check-copied",
    "click button::Back", "click button::Use what was detected", "see .hint::In use. You can stop", "gone button::Use what was detected", "shot check-in-use", "click button::Close", "gone .hint::EarMixer doesn't know whether",
    "gone .battery", "click button.button-primary::Start", "see button.status::Playing on", "gone .battery",
    "call heard({ online: true, battery: 0.64 })", "see button.status .battery::64 %", "click button.nav::Devices", "see .row-draggable .battery::64 %", "shot check-battery",
    "call heard({ charging: true })", "see button.status .battery.is-charging::64 %", "shot check-charging", "call heard({ charging: false, battery: 0.2 })", "see button.status .battery.is-low::20 %", "shot check-low",
    "call heard({ battery: 0.18 })", "see button.status .battery.is-low::18 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"Wireless Headset X200 has 20 % left.\"]",
    "call heard({ online: false, charging: null, battery: null })", "see button.status::Headset off", "click button.nav::Plugins", "gone .page .battery", "see .row::Tells: off and on, charging, battery level", "see .row::Switched off", "see .row .alert-levels", "shot check-plugins",
    "go /?x200", "click button.nav::Plugins", "see .row::Not heard from yet", "click button.link::Stop using", "gone h2::Learned from a check", "click button.nav::Devices", "see .hint::EarMixer doesn't know whether"],
  // Issue #84: the check started from Plugins, for an output that was never added; it goes back there, and a second check of it can replace the first.
  "detect-features": ["go /?x200&many", "click button.nav::Plugins", "see h2::Headset not listed?", "shot detect-page", "click button::Detect headset features", "see .detect .rail-item::Realtek", "see .detect .rail-item::Has a plugin", "gone .detect .rail-item::EarMixer", "shot detect-list",
    "key Escape", "gone .detect .rail-item", "click button::Detect headset features", "click .detect .rail-item::X200", "see h2.toolbar-title::Check Wireless Headset X200", "gone .notice", "see .nav[aria-current=page]::Plugins", "click button::Cancel", "see h2::Headset not listed?",
    "click button::Detect headset features", "click .detect .rail-item::X200", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn, "click button::Skip the charger", "click button.button-primary::Use what was detected", "see .hint::In use.", "click button::Close",
    "see .row::Tells: off and on, battery level", "shot detect-learned", "click button::Detect headset features", "see .detect .rail-item::Learned", "click .detect .rail-item::X200", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn, ...charger,
    "see .hint::differs from the earlier check", "shot detect-replace", "click button.button-primary::Use what was detected", "see .hint::In use.", "click button::Close", "see .row::Tells: off and on, charging, battery level"],
  // A headset with a plugin: the check runs, and there is nothing to turn on.
  "detect-plugin": ["go /?g535&x200", "click button.nav::Plugins", "click button::Detect headset features", "click .detect .rail-item::G535", "see .notice::has a plugin for this headset", "shot detect-plugin-start", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn, ...charger,
    "see .hint::has a plugin for this headset", "gone button::Use what was detected", "see button.button-primary::Prepare a report", "shot detect-plugin-result"],
  // Nothing recognised: Plugins is there all the same.
  "detect-no-plugin": ["go /?noplugin&x200", "click button.nav::Plugins", "see .hint::Nothing EarMixer has a plugin for", "shot detect-no-plugin", "click button::Detect headset features", "see .detect .rail-item::X200"],
  // A headset that tells one thing gets that one thing: on and off without a battery mark, or the charging mark without on and off.
  "headset-check-power": [...checking("=power"), ...startCheck, ...offAndOn, ...charger, "see .row:nth-child(1)::Sound and mic move", "see .row:nth-child(2)::Not compatible", "see .row:nth-child(3)::Not compatible", "see .hint::if you missed one, check again", "see button::Check again", "shot check-power",
    "click button::Use what was detected", "click button.nav::Plugins", "see .row::Tells: off and on", "gone .alert-levels", "gone .row::charging", "call heard({ online: true })", "see .row::Switched on", "gone .battery", "shot check-power-plugins",
    "call heard({ online: false })", "see .row::Switched off", "click button.nav::Devices", "see .row-draggable .status-dot.is-offline", "shot check-switched-off"],
  "headset-check-charging": [...checking("=charging"), ...startCheck, ...offAndOn, ...charger, "see .row:nth-child(1)::Not compatible", "see .row:nth-child(2)::A charging mark", "see .row:nth-child(3)::Not compatible", "shot check-charging-only",
    "click button::Use what was detected", "click button.nav::Plugins", "see .row::Tells: charging", "see .row::Not heard from yet", "call heard({ charging: true })", "see .row .battery", "gone .row::Switched", "gone .row::Not heard", "shot check-charging-plugins",
    "call heard({ charging: false })", "gone .battery"],
  // Nothing learned: says so, and why. The charger can be skipped. Hide is remembered, until the headset is taken off the list and added again.
  "headset-check-nothing": [...checking("=quiet"), "click .hint button.link::Detect its features", "click button.button-primary::Start", "see .check-now h3::Leave it on", ...offAndOn,
    "click button::Skip the charger", "see h2::Nothing EarMixer can use", "see .row::Not compatible", "see .row::Skipped", "gone button::Use what was detected", "shot check-nothing", "click button::Close",
    "click .hint button.link::Hide", "gone .hint::EarMixer doesn't know whether", "go /?x200=quiet", "click button.nav::Devices", "gone .hint::EarMixer doesn't know whether",
    "click button[aria-label^=\"Remove Wireless Headset X200\"]", "click .group-below li:last-child button.link::Add", "see .hint::EarMixer doesn't know whether"],
  // Windows drops it from the list by itself: found, with nothing to turn on. Without a press a step ends with its timer, and Stop goes back.
  "headset-check-windows": [...checking("=windows"), "click .hint button.link::Detect its features", "click button.button-primary::Start", "see .check-now h3::Leave it on", later(11),
    ...["Switch the headset off", "Switch it on", "Switch it off again", "Switch it on again"].flatMap((title) => [`see .check-now h3::${title}`, later(21)]), "see .check-now h3::Plug the charger in", "click button::Skip the charger",
    "see .row::Windows drops it from its device list", "gone button::Use what was detected", "shot check-windows",
    "click button::Check again", "see .check-now h3::Leave it on", "click button::Stop the check", "see h2::You listen on"],
  // Issue #18: the PSense presets are gone from the menu; a channel that had one keeps the curve, unsaved, and its rule goes.
  // Issue #54: settings that can't be read are copied, and a notice says so on every page, also after a restart, until it is dismissed.
  "settings-unreadable": [...playing, "call localStorage.setItem('freeseries', '{\"outputs\":[{')", "go /", "see .main > .notice::A copy of the old ones is kept", "shot settings-unreadable",
    "call document.body.dataset.kept = localStorage.getItem('freeseries.unreadable')", "see body[data-kept='{\"outputs\":[{']", "call navigator.clipboard.writeText = (text) => { document.body.dataset.copied = text; return Promise.resolve(); }", "click .notice button::Copy the old settings", "see .notice button::Copied", "see body[data-copied='{\"outputs\":[{']",
    "go /", "see .main > .notice", "click button.nav::Everything", "see .main > .notice", "shot settings-unreadable-eq", "click button.nav::Mixer", "shot settings-unreadable-mixer", "click .notice button::Dismiss", "gone .main > .notice", "go /", "gone .main > .notice",
    // Storage too full for a copy: the old settings stay, whatever is changed.
    "call (() => { localStorage.clear(); localStorage.setItem('freeseries', '{'.repeat(3e6)); })()", "go /", "see .main > .notice::won't be saved", "shot settings-unreadable-full", "click button.link::Add", "wait 200", "call document.body.dataset.left = localStorage.getItem('freeseries').length", "see body[data-left=\"3000000\"]"],
  "psense-retired": [...playing, `call ${psenseSeed}`, "go /", "see button.status::Playing on", "click button.nav::Everything",
    "see .preset-pick[aria-pressed=true]::PSense Game", "see .unsaved::Unsaved", "gone .unsaved button::Revert", "value input[aria-label=\"Band 1 gain\"] >> +4.5 dB", "click button.preset-trigger", unfold, "see .preset-row[data-name=\"Media Late night\"]", "gone .popover ul.preset-list:first-of-type button::PSense", "shot psense-picker",
    "click .preset-row[data-name=\"Game Footsteps\"]", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "click button.preset-trigger", "see button.preset-row::PSense Game", "hover button.preset-row::PSense Game", "see button[aria-label=\"More for PSense Game\"]", "shot psense-kept", "key Escape",
    "click button.nav::Mixer", "click .preset-trigger", "click .preset-all", unfold, "see .preset-row[data-name=\"Media Late night\"]", "gone .popover ul.preset-list:first-of-type button::PSense", "shot psense-mixer", "key Escape",
    "click button.nav::Devices", "see button[aria-label^=\"Remove Odyssey\"]", "gone .preset-labels", "shot psense-devices"],
  start: [...playing, "see section[aria-label=\"Output\"]", "shot start-mixer", "go /", "see button.status::Playing on"],
  preset: [...playing, "click button.nav::Everything", "click button.preset-trigger", "see [role=dialog]", "shot preset-picker",
    "click .preset-row[data-name=\"Game Footsteps\"]", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "shot preset-loaded",
    "go /", "see button.nav::Footsteps",
    // Issue #183: the name it had before still finds it, and an agent hears the new one.
    `call window.agent(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "use_preset", arguments: { channel: "main", name: "Bass boost" } } })).then((r) => (document.body.dataset.loaded = JSON.parse(JSON.parse(r).result.content[0].text).loaded))`, "see body[data-loaded=\"Media Bass boost\"]", "see button.nav::Media Bass boost"],
  "eq-off": [...playing, "click button.nav::Everything", "click .toolbar-eq input", "see button.status::Playing, EQ off",
    "see button.nav::EQ off", "shot eq-off", "click .toolbar-eq input", "see button.status::Playing on"],
  // Another window has the focus: the meters and the analyser go on, slowly, and at full rate as soon as it comes back.
  unfocused: [...playing, "click button.nav::Mixer", "see .meter-bar", FRAMES, "see body[data-frames=many]", unfocus, FRAMES, "see body[data-frames=few]", "shot unfocused-mixer", refocus, FRAMES, "see body[data-frames=many]",
    unfocus, "click button.nav::Everything", "see .analyser", "wait 300", FRAMES, "see body[data-frames=few]", "shot unfocused-eq", refocus, FRAMES, "see body[data-frames=many]"],
  mixer: [...playing, "click button::Add Media channel", "see section[aria-label=\"Media channel\"]",
    "click li.app[aria-label^=\"Spotify\"]", "key ArrowRight", "see li.app[aria-label^=\"Spotify, in Media\"]", "shot mixer-moved",
    // ?media: the mock forgets the added device on reload; the app's own assignment must survive.
    "go /?media", "see li.app[aria-label^=\"Spotify, in Media\"]"],
  mic: [...playing, "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]",
    "see .toolbar-switch::Live in EarMixer Mic", "shot mic-live"],
  // Pitch and compressor switch on, and both survive a restart; Pitch off keeps its value.
  // Live first, then click: the hint above grows by a line when the mic goes live, and moves the rows from under the pointer.
  "mic-effects": [...playing, "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarMixer Mic", "gone .effect input[type=range]",
    "see section[aria-label=Pitch] output::Off", "see section[aria-label=Pitch] input[type=range]:disabled", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::50 lower", "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "see .effect output::50 %", "see .effect small::Now ",
    "shot mic-effects", "click section[aria-label=Pitch] input[type=range]", "key ArrowRight", "key ArrowRight", "key ArrowRight", "see section[aria-label=Pitch] output::15 higher", "hover section[aria-label=\"Loudness equalization (compressor)\"] .effect-advanced", "shot mic-effects-end",
    "go /", "click button.nav::Mic", "see .toolbar-switch::Live in EarMixer Mic", "see section[aria-label=Pitch] output::15 higher", "see .effect output::50 %", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::Off", "go /", "click button.nav::Mic", "see .toolbar-switch::Live in EarMixer Mic", "see section[aria-label=Pitch] output::Off", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::15 higher"],
  // Mic volume, noise and Pitch are one row each: values in words, the noise switch keeps its strength, and a real double-click puts each slider back.
  "mic-rows": [...micOn, "see .eq + section[aria-label=\"Mic volume\"] + section[aria-label=\"Remove background noise\"] + section[aria-label=Pitch]", "see section[aria-label=\"Mic volume\"] output::Normal", "gone section[aria-label=\"Mic volume\"] [role=switch]", "click section[aria-label=Pitch] input[role=switch]", "hover section[aria-label=Pitch] output", "shot mic-rows",
    "click section[aria-label=\"Mic volume\"] input", "key Home", "see section[aria-label=\"Mic volume\"] output::12 dB quieter", "key ArrowRight", "see section[aria-label=\"Mic volume\"] output::11.5 dB quieter", "click section[aria-label=\"Remove background noise\"] input[type=range]", "key Home", "see section[aria-label=\"Remove background noise\"] output::5 %", "key ArrowRight", "see section[aria-label=\"Remove background noise\"] output::10 %", "click section[aria-label=Pitch] input[type=range]", "see section[aria-label=Pitch] output::Normal", "key End", "see section[aria-label=Pitch] output::100 higher", "key Home", "see section[aria-label=Pitch] output::100 lower", "shot mic-rows-moved",
    "click section[aria-label=\"Remove background noise\"] input[role=switch]", "see section[aria-label=\"Remove background noise\"] output::Off", "see section[aria-label=\"Remove background noise\"] input[type=range]:disabled", "shot mic-rows-off", "go /", "click button.nav::Mic", "see .mic-hint::Talk normally", "see section[aria-label=\"Remove background noise\"] output::Off", "click section[aria-label=\"Remove background noise\"] input[role=switch]", "see section[aria-label=\"Remove background noise\"] output::10 %",
    "dblclick section[aria-label=\"Mic volume\"] input", "see section[aria-label=\"Mic volume\"] output::Normal", "dblclick section[aria-label=\"Remove background noise\"] input[type=range]", "see section[aria-label=\"Remove background noise\"] output::100 %", "dblclick section[aria-label=Pitch] input[type=range]", "see section[aria-label=Pitch] output::50 lower"],
  // Settings from before the switch and with a mic preamp: 0 is off, and the preamp is in Mic volume.
  "mic-migrate": [...micOn, `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); delete s.mic.denoise; s.mic.strength = 0; s.mic.volumeDb = 2; s.mic.eq = { preampDb: -3, bands: [{ kind: "peak", fc: 3000, gainDb: 10.4, q: 1.41 }] }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`, "go /", "click button.nav::Mic", "see .mic-hint::Talk normally",
    "see section[aria-label=\"Remove background noise\"] output::Off", "see section[aria-label=\"Mic volume\"] output::1 dB quieter"],
  // One per channel: set on Game, it must not show up on Chat, and it survives a preset and a restart.
  compressor: ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "gone .effect-sliders", "shot compressor-off", "click .effect input[role=switch]", "see .effect-sliders output::50 %", "see .effect small::Now ",
    "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB", "call document.querySelector('.eq').scrollTop = 1e6", "inview .effect", "shot compressor-on",
    "click button.nav::Chat", "see .effect", "gone .effect-sliders", "click button.nav::Game", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Chat Voice clarity\"]", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB", "shot compressor-bands",
    "go /?media&chat", "click button.nav::Game", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB"],
  // Issue #47: the sidebar's device in use is green, like its row in Devices and Mic, only while it plays or records.
  "rail-live": [...playing.slice(0, 3), "see [aria-label=Outputs]:not(.is-live) > .device-button[aria-pressed=true]", "shot rail-stopped",
    "click button.button-primary::Start", "see [aria-label=Outputs].is-live > .device-button[aria-pressed=true]",
    "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see [aria-label=Microphones].is-live > .device-button[aria-pressed=true]", "shot rail-live",
    "go /?micfail", "see button.status::Mic failed", "see [aria-label=Microphones]:not(.is-live) > .device-button[aria-pressed=true]", "see [aria-label=Outputs].is-live", "shot rail-mic-failed"],
  // Pinning the second mic with switching off used to leave "Only the first one is used." on the page.
  // Issue #32: one row marked as active in each list, and it moves with the device; a connected one has no green dot.
  "device-active": [...playing, "click button.nav::Devices", "see .row.is-active:nth-child(1) .badge-active::Active", "see .row:nth-child(2):not(.is-active) .status-dot.is-online[aria-label=Online]", "shot active-devices",
    "click .row button.link::Play here", "see .row.is-active:nth-child(2)", "see .hint::You picked Realtek Audio by hand", "see button.follow-order:focus", "gone .row.is-active:nth-child(1)", "shot active-devices-pinned",
    "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "gone .badge-active", "shot active-mic-off", "click input[aria-label=\"Mic on\"]",
    "see .row.is-active:nth-child(1) .badge-active::Active", "see .row:nth-child(2):not(.is-active) .status-dot.is-online", "shot active-mic",
    "click .row button.link::Use this", "see .row.is-active:nth-child(2)", "see .hint::You picked Realtek Audio by hand", "see button.follow-order:focus", "gone .row.is-active:nth-child(1)", "shot active-mic-pinned"],
  "mic-pinned": [...playing, "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarMixer Mic",
    "click .group-below input[role=switch]",
    "see .hint::Only Arctis Nova Pro Wireless is used", "click button.link::Use this", "see .hint::Only Realtek Audio is used", "shot mic-pinned"],
  // The mock never added the Chat device, so this step could not be seen without the real driver.
  chat: [...playing, "click button::Add Media channel", "see section[aria-label=\"Media channel\"]", "click button::Add Chat channel", "shot chat-waiting",
    "see section[aria-label=\"Chat channel\"]", "shot chat-added"],
  // Chat used to be offered only after Media. Alone, it is the other side of the balance.
  "chat-first": [...playing, "see button::Add Media channel", "click button::Add Chat channel", "shot chat-first-waiting", "see section[aria-label=\"Chat channel\"]",
    "see button::Add Media channel", "see input[aria-label=\"Game against Chat balance\"]", "shot chat-first"],
  // Issue #4: the balance is Game and Media against Chat. Each side says how much quieter it is, and so does each channel it turns down; a double-click brings it back, and there is no Reset button.
  "balance-with": ["go /?media&chat", ...playing.slice(1), "see input[aria-label=\"Game and Media against Chat balance\"]", "see .balance-side:nth-child(2) small::Normal", "see .balance-side:last-child small::Normal",
    "gone .crossfade button", "gone .hint::Drag an app", "see .crossfade input[title$=\"Double-click to reset (Even)\"]", "see input.fader[title=\"Double-click to reset (0.0 dB)\"]", "shot balance-even", "click .crossfade input", "key ArrowRight", "key ArrowRight", "key ArrowRight", "value .crossfade input >> 0.15",
    "see section[aria-label=\"Game channel\"] .strip-balance::3 dB quieter", "see section[aria-label=\"Media channel\"] .strip-balance::3 dB quieter", "gone section[aria-label=\"Chat channel\"] .strip-balance::quieter",
    "see .balance-side:nth-child(2) small::3 dB quieter", "see .balance-side:last-child small::Normal", "see .crossfade input[aria-valuetext=\"Game and Media are 3 dB quieter\"]", "shot balance-chat", "go /?media&chat", "value .crossfade input >> 0.15",
    "click .crossfade input", "key End", "see .balance-side:nth-child(2) small::Silent", "shot balance-left-off", "dblclick .balance-fill", "value .crossfade input >> 0",
    "key Home", "see .balance-side:last-child small::Silent", "see .balance-side:nth-child(2) small::Normal", "see section[aria-label=\"Chat channel\"] .strip-balance::Silent", "shot balance-chat-off",
    "click button.nav::Plugins", "click button.row-link", "gone .row-title::Balance Game against", "shot balance-plugin"],
  // Issue #78: the Output stands apart from the channels and lists each with the level it arrives at: its volume less what the balance takes, or "Muted".
  "output-master": ["go /?g535&media&chat&battery=72", ...playing.slice(1), "see .strip-in li:nth-child(1)::Game0.0 dB", "see .strip-in li:nth-child(3)::Chat0.0 dB", "gone .strips .strip-out",
    "see .crossfade .balance-side:nth-child(2) span[style*=\"255, 106, 61\"]::Game", "see .crossfade .balance-side:nth-child(2) span[style*=\"61, 214, 255\"]::Media", "shot output-master",
    "click .crossfade input", "key ArrowRight", "key ArrowRight", "key ArrowRight", "see .strip-in li:nth-child(2)::Media−2.8 dB", "see .strip-in li:nth-child(3)::Chat0.0 dB",
    "click button[aria-label=\"Mute Chat\"]", "see .strip-in li.is-off::ChatMuted", "inview .strip-in li:nth-child(3)", "inview .strip-out .mute", "inview .crossfade", "shot output-master-changed",
    "click button[aria-label=\"Mute Output\"]", "see .strip-out.is-muted output::Muted", "shot output-master-muted",
    "go /?media", "click button.nav::Mixer", "see .strip-in li:nth-child(2)::Media", "gone .strip-in li::Chat", "shot output-master-nochat"],
  // Issue #56: the app list had room for three or four apps, no more in a tall window, and the page stopped growing at 760 px. The Balance is under the channels (issue #133), as wide as they are.
  // At every size: no scrollbar on the Output's channels, no wrapped name, nothing cut or sticking out, the channels' faders in one line, the strips and the Balance down to the page's end.
  "mixer-room": ["go /?g535&media&chat&battery=72&apps", ...playing.slice(1), "click button.nav::Mixer", "drag li.app::Spotify >> section[aria-label=\"Media channel\"]", "see section[aria-label=\"Media channel\"] li.app::Spotify",
    ...["chrome", "VLC"].flatMap((name) => [`drag li.app::${name} >> section[aria-label="Media channel"]`, `see section[aria-label="Media channel"] li.app::${name}`]),
    ...["Discord", "Teams"].flatMap((name) => [`drag li.app::${name} >> section[aria-label="Chat channel"]`, `see section[aria-label="Chat channel"] li.app::${name}`]),
    // 0.95 towards Game + Media: the longest words a side can say.
    "click .crossfade input", "key Home", "key ArrowRight", "see .balance-side:last-child small::52 dB quieter",
    ...[["860x600", 5], ["1040x600", 5], ["1040x661", 5], ["1040x700", 6], ["1040x800", 7], ["1040x900", 7], ["1920x1080", 7]].flatMap(([size, apps]) => [`size ${size}`, "wait 200", mixerRoom, `see body[data-room="${apps}+"]`, `shot room-${size}`]),
    // The notice that the EQ is off takes height from all of it.
    "size 1040x700", "wait 300", `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.bypass = true; localStorage.setItem("freeseries", JSON.stringify(s)); })()`, "go /?g535&media&chat&battery=72&apps", "click button.nav::Mixer", "see .notice::The EQ is off",
    ...["860x600", "1040x600", "1040x661", "1040x700", "1040x761", "1040x841", "1040x900"].flatMap((size) => [`size ${size}`, "wait 200", mixerRoom, "see body[data-room$=\"+\"]", `shot room-eqoff-${size}`]),
    "click .notice button::Turn it on", "wait 300",
    // Without Chat there is no Balance, and the Output's volume lines up with the channels'.
    "go /?g535&media&battery=72&apps", "click button.nav::Mixer", "gone .crossfade", ...["860x600", "1040x700", "1040x900"].flatMap((size) => [`size ${size}`, "wait 200", mixerRoom, "see body[data-room$=\"+\"]", `shot room-nochat-${size}`]),
    // The Balance doesn't need an output.
    "call localStorage.clear()", "go /?media&chat", "click button.nav::Mixer", "see .mix-channels .crossfade", "gone .strip-out", "size 1040x700", "wait 200", "shot room-nooutput"],
  // Media without Chat: no balance, and a balance saved before doesn't turn anything down.
  "balance-nochat": ["go /?media", ...playing.slice(1), "see section[aria-label=\"Media channel\"]", "gone .crossfade", "gone .strip-balance::quieter", "shot balance-nochat"],
  // Panel 2026-12-22. Saving over a preset, and deleting one, lost it without a word.
  "preset-safety": [...playing, "click button.nav::Everything", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "see .preset-pick[aria-pressed=true][data-name=\"Media Bass boost\"]",
    "click button.preset-trigger", "click .preset-new", "type Mine", "key Enter", "see button.preset-row::Mine",
    unfold, "click .device-rule input", "see .device-rule::Load Mine",
    "click .preset-row[data-name=\"Game Footsteps\"]", "click button.preset-trigger", "hover button.preset-row::Mine", "click .preset-item:has([data-name=\"Mine\"]) .preset-more", "click .row-menu button::Delete", "see .preset-lost::Deleted “Mine”", "gone button.preset-row::Mine", "shot preset-deleted",
    "key Enter", "see button.preset-row::Mine",
    "hover button.preset-row::Mine", "click .preset-item:has([data-name=\"Mine\"]) .preset-more", "click .row-menu button::Delete", "key Escape", "click button.nav::Devices", "gone .preset-labels"],
  // Issue #149: the rows of HeadShift's profile menu. A name typed in a row, by mouse and by keys only; a taken one is refused; the output's and the app's rule follow a rename and a delete, and Undo.
  "preset-menu": ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "click button.preset-trigger", "inview .preset-new", "click button[aria-label=\"More for Flat\"]", "see .row-menu button::Duplicate", "gone .row-menu button::Delete", "key Escape", "gone .row-menu", "see button[aria-label=\"More for Flat\"]:focus", unfold, "click button[aria-label=\"More for Media Bass boost\"]", "see .row-menu button::Delete", "gone .row-menu button::Rename", "shot preset-menu-hover", "key Escape",
    "click .preset-item:has([data-name=\"Media Bass boost\"]) .preset-more", "click .row-menu button::Duplicate", "see .preset-name:focus", "value .preset-name >> Media Bass boost copy", "inview .preset-name", "shot preset-menu-name", "type game footsteps", "key Enter", "see .name-error::belongs to a built-in", `call (() => { const at = (s) => document.querySelector(s).getBoundingClientRect(); if (at(".name-error").bottom > at(".preset-foot").top) throw new Error("the last row covers the error"); })()`, "shot preset-menu-taken",
    "call document.querySelector('.preset-name').select()", "type  ", "key Enter", "see .name-error::needs a name", "key Escape", "gone .preset-name", "see .preset-row.is-current:focus", "see .preset-row.is-current::Media Bass boost copy",
    // By keys alone: from the row past its star to its menu.
    "key Tab", "see .preset-star[aria-pressed=true]:focus", "key Tab", "key Enter", "see .row-menu button:focus::Duplicate", "key Tab", "key Enter", "see .preset-name:focus", "type Raid", "key Enter", "see .preset-row.is-current:focus", "see .preset-pick[aria-pressed=true]::Raid", "inview .preset-new", "shot preset-menu-own",
    "click .device-rule input", "see .device-rule::Load Raid", "click .preset-item:has([data-name=\"Raid\"]) .preset-more", "click .row-menu button::Duplicate", "type raid", "key Enter", "see .name-error::You already have “Raid”.", "call document.querySelector('.preset-name').select()", "type Night", "click .popover h3::Yours", "gone .preset-name", "see .preset-pick[aria-pressed=true]::Night",
    // A name is kept by a click outside too, and the rule and the other channel follow it.
    "hover button[data-name=Raid]", "click .preset-item:has([data-name=\"Raid\"]) .preset-more", "click .row-menu button::Rename", "type Raid night", "click h2.toolbar-title", "gone .popover", "click button.nav::Devices", "see .preset-labels::Raid night",
    "click button.nav::Mixer", "click section[aria-label=\"Chat channel\"] .preset-trigger", "click .preset-all", "click button.preset-row::Raid night", "click section[aria-label=\"Chat channel\"] .preset-trigger", "inview .popover", "shot preset-menu-mixer",
    // Deleting it while it plays on Chat: the next one takes over there, Undo brings all of it back.
    "click .preset-all", "click .preset-item:has([data-name=\"Raid night\"]) .preset-more", "click .row-menu button::Delete", "see .preset-lost button:focus", "see section[aria-label=\"Chat channel\"] .preset-trigger::Night", "gone .preset-row::Raid night", "inview .preset-lost", "shot preset-menu-deleted", "key Enter", "gone .preset-lost", "see section[aria-label=\"Chat channel\"] .preset-trigger::Raid night",
    "key Escape", "wait 400", "go /?media&chat", "click button.nav::Devices", "see .preset-labels::Raid night", "click button.nav::Chat", "see .preset-pick[aria-pressed=true]::Raid night"],
  // Its unsaved changes: the copy takes them, the preset keeps them, a rename carries them, and a deletion while it is loaded gives them back with Undo.
  "preset-menu-unsaved": [...playing, ...fiveBands("/"), "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Five bands", "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "key Tab", "see .unsaved-count::1",
    "click button.preset-trigger", "click .preset-item:has([data-name=\"Five bands\"]) .preset-more", "click .row-menu button::Rename", "type Six", "key Enter", "see .preset-row.is-current::Sixunsaved", "click .preset-item:has([data-name=\"Six\"]) .preset-more", "click .row-menu button::Duplicate", "key Enter", "gone .unsaved", "see .preset-row.is-current::Six copy", "see .preset-row::Sixunsaved", "value input[aria-label=\"Band 1 gain\"] >> +3.0 dB", "shot preset-menu-unsaved",
    "click .preset-row::Sixunsaved", "see .unsaved-count::1", "click button.preset-trigger", "click .preset-item:has([data-name=\"Six\"]) .preset-more", "click .row-menu button::Delete", "see .preset-lost::Deleted “Six” and its unsaved changes.", "see .preset-pick[aria-pressed=true]::Six copy", "gone .unsaved", "click .preset-lost button::Undo", "see .preset-pick[aria-pressed=true]::Six", "see .unsaved-count::1",
    // Not undone: the last preset of one's own gives way to Flat, and the toolbar's Undo still has the sound.
    "hover button.preset-row::Six copy", "click .preset-item:has([data-name=\"Six copy\"]) .preset-more", "click .row-menu button::Delete", "click .preset-item:has([data-name=\"Six\"]) .preset-more", "click .row-menu button::Delete", "see .preset-pick[aria-pressed=true]::Flat", "key Escape", "key Ctrl+z", "see .preset-pick[aria-pressed=true]::Six", "see .unsaved::Unsaved", "value input[aria-label=\"Band 1 gain\"] >> +3.0 dB"],
  // Issue #169: a built-in preset is deleted like one's own, its rules and the channel on it with it, and Undo brings all of it back.
  "builtin-delete": ["go /?media&chat", ...playing.slice(1), "click button.nav::Chat", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Game Footsteps\"]", "click button.nav::Game", "click button.preset-trigger", "gone .popover::Restore built-in", "click .preset-row[data-name=\"Game Footsteps\"]", "click button.preset-trigger", unfold, "click .device-rule input", "see .device-rule::Load Footsteps",
    "pick .app-rule-form select >> VALORANT-Win64-Shipping", "click .app-rule-form button", "see .app-rules li::loads Footsteps", "call document.querySelector('.popover').scrollTo(0, 0)", "hover .preset-row[data-name=\"Game Footsteps\"]", "inview .popover h3::Yours", "shot builtin-row",
    "click .preset-item:has([data-name=\"Game Footsteps\"]) .preset-more", "click .row-menu button::Delete", "see .preset-lost::Deleted “Footsteps”.", "see .preset-lost button:focus", "gone .preset-row[data-name=\"Game Footsteps\"]", "gone .app-rules", "see .preset-pick[aria-pressed=true][data-name=\"Game Escape from Tarkov\"]", "see .preset-tidy button::Restore built-in presets", "shot builtin-deleted",
    "key Enter", "see .preset-row[data-name=\"Game Footsteps\"]", "see .app-rules li::loads Footsteps", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "see .device-rule input:checked", "gone .popover::Restore built-in",
    // Kept over a restart, offered nowhere: menus, shortcuts, blind test, agent. Its name stays taken.
    "click .preset-item:has([data-name=\"Game Footsteps\"]) .preset-more", "click .row-menu button::Delete", "gone .preset-row[data-name=\"Game Footsteps\"]", "key Escape", "wait 400", "go /?media&chat", "click button.nav::Devices", "gone .preset-labels", "see button.nav::GameEscape from Tarkov", "call window.hotkey('previous-sound')", "see button.nav::GameFlat", "call window.hotkey('next-sound')", "see button.nav::GameEscape from Tarkov", "click button.nav::Chat", "see .preset-pick[aria-pressed=true][data-name=\"Game Escape from Tarkov\"]", "click button.preset-trigger", "gone .preset-row[data-name=\"Game Footsteps\"]", "click .popover summary::Compare two presets blind", "gone .compare-form option::Game Footsteps",
    "click .preset-new", "type Game Footsteps", "key Enter", "see .name-error::belongs to a built-in", "key Escape", "key Escape",
    `call window.agent(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "get_state" } })).then((r) => (document.body.dataset.presets = JSON.parse(JSON.parse(r).result.content[0].text).presets.join()))`, "see body[data-presets^=\"Flat,Game Escape from Tarkov,Game Apex, Siege, ARC Raiders\"]",
    `call window.agent(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "use_preset", arguments: { channel: "chat", name: "Footsteps" } } })).then((r) => (document.body.dataset.refused = String(JSON.parse(r).result.isError)))`, "see body[data-refused=true]"],
  // Restore brings back all of them, not their rules. A sound the toolbar's Undo left without its preset belongs to it again, and changes come back with it.
  "builtin-restore": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "click button.preset-trigger", unfold, "click .device-rule input", "see .device-rule::Load Footsteps", "call document.querySelector('.popover').scrollTo(0, 0)", "click .preset-item:has([data-name=\"Game Footsteps\"]) .preset-more", "click .row-menu button::Delete",
    "hover .preset-row[data-name=\"Game PUBG\"]", "click .preset-item:has([data-name=\"Game PUBG\"]) .preset-more", "click .row-menu button::Delete", "gone .preset-row[data-name=\"Game PUBG\"]", "key Escape", "key Ctrl+z", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "see .unsaved::Unsaved",
    "click button.preset-trigger", "see .preset-item.is-loose::Footsteps", "call document.querySelector('.popover').scrollTo(0, 0)", "hover .preset-tidy button::Restore built-in presets", "shot builtin-restore", "click .preset-tidy button::Restore built-in presets", "see .preset-row[data-name=\"Game PUBG\"]", "see .preset-row.is-current[data-name=\"Game Footsteps\"]", "gone .is-loose", "gone .unsaved", "gone .preset-lost", "gone .preset-tidy", "see button[data-name=\"Game Footsteps\"]:focus", "shot builtin-restored",
    "key Escape", "wait 400", "go /", "click button.nav::Devices", "gone .preset-labels", "click button.nav::Everything", "click button.preset-trigger", "see .preset-row[data-name=\"Game PUBG\"]"],
  // Every one of the mic's deleted: only Flat is left, the menu still works, and the channels' presets are another list.
  "builtin-mic": [...micOn, "click .preset-trigger", ...["Clear voice", "Broadcast", "Less boomy", "Less nasal", "Softer S"].flatMap((name) => [`hover .preset-row::${name}`, `click button[aria-label="More for ${name}"]`, "click .row-menu button::Delete", `gone .preset-row::${name}`]), "see .preset-row::Flat", "shot builtin-mic",
    "key Escape", "wait 400", "go /", "click button.nav::Everything", "click .preset-trigger", "gone .popover::Restore built-in", "click button.nav::Mic", "click .preset-trigger", "gone .preset-row::Broadcast", "click .preset-tidy button::Restore built-in presets", "see .preset-row::Broadcast", "see .preset-row::Softer S"],
  // All of the channels' deleted: the blind test has nothing to compare Flat with, and doesn't break the menu.
  "builtin-none": [...playing, `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.deleted = ["Footsteps", "Bass boost", "Voice clarity", "Late night", "Escape from Tarkov", "Apex, Siege, ARC Raiders", "Arena Breakout", "Delta Force", "PUBG"]; localStorage.setItem("freeseries", JSON.stringify(s)); })()`,
    "go /", "click button.nav::Everything", "click button.preset-trigger", "see button.preset-row::Flat", "click .popover summary::Compare two presets blind", "see .compare-form button:disabled", "call if (document.querySelectorAll('.preset-item').length !== 1) throw new Error('a deleted preset is offered')", "shot builtin-none",
    // Troubleshoot's advice for a game that is made for its preset goes too.
    "key Escape", "click button.nav::Troubleshoot", "click button::Check everything", "see button::Check again", ...["PUBG", "Apex Legends"].flatMap((game) => [`pick select[aria-label=Game] >> ${game}`, "see .set::Output device", "gone .set::The preset for this game"])],
  // A changed built-in preset is saved under its own name with "custom", the next one with a number, also from the mic; the built-in one stays, and one's own saves into itself.
  "builtin-custom": [...playing, "click button.nav::Everything", ...[["", "+3.0 dB"], [" 2", "+4.0 dB"]].flatMap(([n, gain], i) => ["click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", ...(i ? [] : ["click .eq-advanced summary"]), "value input[aria-label=\"Band 1 gain\"] >> −12.0 dB", "click input[aria-label=\"Band 1 gain\"]", `type ${3 + i}`, "key Tab", "click .unsaved button::Save", "see .preset-name:focus", `value .preset-name >> Game Footsteps custom${n}`, "inview .preset-name", `shot builtin-custom${i + 1}`, "key Enter", "gone .unsaved", `see .preset-pick[aria-pressed=true]::Game Footsteps custom${n}`, `value input[aria-label="Band 1 gain"] >> ${gain}`, "key Escape"]),
    "click input[aria-label=\"Band 1 gain\"]", "type 5", "key Tab", "click .unsaved button::Save", "gone .unsaved", "gone .popover", "see .preset-pick[aria-pressed=true]::Game Footsteps custom 2",
    "click button.preset-trigger", "click button.preset-row::Flat", "click input[aria-label=\"Preamp\"]", "type -3", "key Tab", "click .unsaved button::Save", "value .preset-name >> New preset"],
  // The lists of plain selects look like the preset menu; Escape closes the list, not the menu around it.
  "selects": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .popover summary::Compare two presets blind", "click .compare-form select", "see .compare-form option::Chat Voice clarity", "shot select-compare", "key Escape", "gone .compare-form option", "see .popover", "key Escape", "gone .popover",
    "click select[aria-label=\"Demo sound\"]", "see .demo-row option", "shot select-demo", "key Escape",
    "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "click .eq-advanced summary", "click select[aria-label=\"Band 1 type\"]", "see .bands-scroll option", "shot select-band", "key ArrowDown", "key Enter", "gone .bands-scroll option", "see .unsaved-count"],
  // Issue #52: an import left out high-pass and notch filters without a word. One it takes whole closes the menu as before.
  "preset-import": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .popover summary::Import or copy",
    importFile("Peace ParametricEQ.txt", "Preamp: -3 dB", "Filter 1: ON HP Fc 30 Hz", "Filter 2: ON PK Fc 2500 Hz Gain -2.5 dB Q 1.41", "Filter 3: ON NO Fc 50 Hz Q 30", "Filter 4: ON NO Fc 100 Hz Q 30"),
    "see .popover .notice::Imported “Peace” without 3 filters EarMixer can't use: 1 high-pass, 2 notch.", "inview .popover .notice", "see .preset-pick[aria-pressed=true]::Peace", "see button.preset-row.is-current::Peace", "shot import-skipped", "key Escape", "gone .popover",
    "click button.preset-trigger", "see .popover", "gone .popover .notice", "click .popover summary::Import or copy",
    importFile("Whole.txt", "Filter 1: ON PK Fc 2500 Hz Gain -2.5 dB Q 1.41", "Filter 2: ON None"), "gone .popover", "see .preset-pick[aria-pressed=true]::Whole",
    "click button.nav::Mixer", "click .preset-trigger", "click .preset-all", "click .popover summary::Import or copy", importFile("Strip.txt", "Filter 1: ON HP Fc 30 Hz"),
    "see .popover .notice::without 1 filter EarMixer can't use: 1 high-pass.", "inview .popover .notice", "shot import-skipped-mixer"],
  "preset-own": [...playing, "click button.nav::Everything", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "click button.preset-trigger",
    "click .preset-new", "type A name nobody should type but somebody will anyway, 60 lo", "key Enter", "see button.preset-row.is-current::60 lo", "inview .popover .is-current + .preset-actions", "shot long-name",
    "key Escape", "click button.nav::Mixer", "inview .strip-out", "shot long-mixer", "click button.nav::Everything",
    "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "click button.preset-trigger", "click .popover > button::Save changes", "see .preset-pick[aria-pressed=true]::60 lo", "gone .unsaved"],
  // Issue #138: a preset of one's own brings the compressor it was saved with, by hand, for an app and through the agent; a built-in one and Flat leave it.
  "preset-compressor": ["go /?media&chat", "call apps.close('VALORANT-Win64-Shipping')", ...playing.slice(1), "click button.nav::Game",
    "click .effect input[role=switch]", "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", boost("+5.5 dB"), "see .preset-pick[aria-pressed=true]::Flat",
    "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", boost("+5.5 dB"),
    "click button.preset-trigger", "click .preset-new", "type Shooter", "key Enter", "see button.preset-row.is-current::Shooter", "inview .preset-new", "shot preset-compressor-saved", "key Escape",
    "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", "key ArrowRight", "see .unsaved-count::1", "wait 800", "click .toolbar button[aria-label=Undo]", boost("+5.5 dB"), "gone .unsaved",
    "click .effect input[role=switch]", "gone .effect-sliders", "see .unsaved-count::1",
    "click button.preset-trigger", "click .preset-new", "type Calm", "key Enter", "see button.preset-row.is-current::Calm",
    "click button.preset-row::Shooter", boost("+5.5 dB"), "shot preset-compressor-on",
    "click button.preset-trigger", "click button.preset-row::Flat", boost("+5.5 dB"), "click .toolbar button[aria-label=Undo]", "see .preset-pick[aria-pressed=true]::Shooter",
    "click button.preset-trigger", "click button.preset-row::Calm", "gone .effect-sliders", "click .toolbar button[aria-label=Undo]", boost("+5.5 dB"),
    // A game: its preset switches it off, closing it switches it on again.
    "call apps.open('VALORANT-Win64-Shipping')", "wait 5200", "click button.preset-trigger", "click button.preset-row::Calm", "click button.preset-trigger", unfold, "pick .app-rule-form select >> VALORANT-Win64-Shipping", "click .app-rule-form button", "see .app-rules li::VALORANT", "key Escape",
    "call apps.close('VALORANT-Win64-Shipping')", "wait 11000", "click button.preset-trigger", "click button.preset-row::Shooter", boost("+5.5 dB"),
    "call apps.open('VALORANT-Win64-Shipping')", "wait 5200", "see .preset-pick[aria-pressed=true]::Calm", "gone .effect-sliders", "shot preset-compressor-app",
    "go /?media&chat", "call apps.close('VALORANT-Win64-Shipping')", "wait 11000", "click button.nav::Game", "see .preset-pick[aria-pressed=true]::Shooter", boost("+5.5 dB"),
    agentCall("use_preset", { channel: "main", name: "Calm" }), "gone .effect-sliders", agentCall("use_preset", { channel: "main", name: "Shooter" }), boost("+5.5 dB"),
    "click button.preset-trigger", "click .popover summary::Import or copy", "click .popover summary::Compare two presets blind", "call document.querySelector('.popover').scrollTo(0, 1e6)", "wait 200", "shot preset-compressor-hints"],
  // Issue #140: Revert and Save left of the preset menu, as in HeadShift. The EQ and the compressor both count and both go back.
  "unsaved": [...playing, "click button.nav::Everything", "gone .unsaved", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "click .effect input[role=switch]", "gone .unsaved",
    "click button.preset-trigger", "click .preset-new", "type Shooter", "key Enter", "key Escape", "gone .unsaved", "shot unsaved-none",
    "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", boost("+5.5 dB"), "see .unsaved-count::1", "key ArrowLeft", boost("+5.0 dB"), "gone .unsaved", "key ArrowRight",
    "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "key Tab", "see .unsaved-count::2", "inview .unsaved button::Save", "inview .preset-trigger", "shot unsaved-both",
    "click .unsaved button::Revert", "gone .unsaved", "see .preset-trigger:focus", boost("+5.0 dB"), "value input[aria-label=\"Band 1 gain\"] >> +6.0 dB", "gone .unsaved",
    "click .toolbar button[aria-label=Undo]", "see .unsaved-count::2", boost("+5.5 dB"), "value input[aria-label=\"Band 1 gain\"] >> +3.0 dB",
    "click .unsaved button::Save", "gone .unsaved", "see .preset-trigger:focus", "wait 500", "go /", "click button.nav::Everything", "see .preset-pick[aria-pressed=true]::Shooter", "gone .unsaved", boost("+5.5 dB"), "value input[aria-label=\"Band 1 gain\"] >> +3.0 dB",
    // A built-in preset can't be saved into: Save makes a new one and asks for its name.
    "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "key Tab", "click .unsaved button::Save", "see .preset-name:focus", "shot unsaved-built-in",
    "type Steps", "key Enter", "gone .unsaved", "see .preset-pick[aria-pressed=true]::Steps", "see .preset-row[data-name=\"Game Footsteps\"]", "gone .preset-row .unsaved-dot"],
  // Issue #146: unsaved changes wait with their preset, marked in the menu, over a switch and a restart; Undo and Redo go through all of it. No copies are made, and old ones go with one click.
  "unsaved-stay": [...playing, "click button.nav::Everything", "see button[aria-label=Undo]:disabled", "see button[aria-label=Redo]:disabled", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]",
    "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "key Tab", "see .unsaved-count::1 unsaved", "inview .preset-trigger", "shot unsaved-stay-bar",
    "click button.preset-trigger", "see .preset-row.is-current .unsaved-dot", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "see .preset-pick[aria-pressed=true][data-name=\"Media Bass boost\"]", "gone .unsaved",
    "click button.preset-trigger", "see .preset-row[data-name=\"Game Footsteps\"]::unsaved", "see .popover::Nothing saved yet", "shot unsaved-stay-menu", "key Escape", "wait 500",
    "go /", "click button.nav::Everything", "see .preset-pick[aria-pressed=true][data-name=\"Media Bass boost\"]", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "see .unsaved-count::1", "click .eq-advanced summary", "value input[aria-label=\"Band 1 gain\"] >> +3.0 dB",
    // Picking the preset that is on keeps its changes.
    "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "see .unsaved-count::1", "value input[aria-label=\"Band 1 gain\"] >> +3.0 dB",
    "click .unsaved button::Revert", "gone .unsaved", "click button[aria-label=Undo]", "see .unsaved-count::1", "click button[aria-label=Redo]", "gone .unsaved", "see button[aria-label=Redo]:disabled",
    "key Ctrl+z", "see .unsaved-count::1", "key Ctrl+z", "see .preset-pick[aria-pressed=true][data-name=\"Media Bass boost\"]", "key Ctrl+y", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "see .unsaved-count::1"],
  // An agent's curve has no preset: it is a row of its own while it waits, and can be deleted. A deleted preset takes its changes along.
  "unsaved-loose": [...playing, "click button.nav::Everything", agentCall("set_eq", { channel: "main", bands: [{ type: "peak", fc: 3000, gain_db: 2 }] }), "see .preset-pick[aria-pressed=true]::Agent", "see .unsaved::Unsaved", "gone .unsaved button::Revert", "shot unsaved-agent",
    "click button.preset-trigger", "gone button[aria-label=\"More for Agent\"]", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "click button.preset-trigger", "see button.preset-row::Agentunsaved", "hover button.preset-row::Agent", "click .preset-item:has([data-name=\"Agent\"]) .preset-more", "click .row-menu button::Delete", "see .preset-lost::Deleted “Agent”.", "gone button.preset-row::Agent",
    "click .preset-lost button::Undo", "click button.preset-row::Agent", "see .unsaved::Unsaved", "click .unsaved button::Save", "see .preset-name:focus", "type Mine", "key Enter", "gone .unsaved", "key Escape",
    "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 5", "key Tab", "see .unsaved-count::1", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "click button.preset-trigger",
    "hover button.preset-row::Mine", "click .preset-item:has([data-name=\"Mine\"]) .preset-more", "click .row-menu button::Delete", "see .preset-lost::Deleted “Mine” and its unsaved changes.", "gone button.preset-row::Mine", "click .preset-lost button::Undo", "see button.preset-row::Mineunsaved", "click button.preset-row::Mine", "see .unsaved-count::1", "value input[aria-label=\"Band 1 gain\"] >> +5.0 dB"],
  // Copies earlier versions made stay until one click; one that plays stays then too.
  "unsaved-old-copies": [...playing, `call (() => { const s = JSON.parse(localStorage.freeseries); const preset = { preampDb: 0, bands: [{ kind: "peak", fc: 1000, gainDb: 3, q: 1 }] };
      s.library = ["Mine", "Flat (unsaved)", "Footsteps (unsaved 2)", "Flat (before agent)", "Mine (before app closed)"].map((name) => ({ name, preset })); s.channels.main = { volume: 1, muted: false, ...s.channels.main, presetName: "Flat (unsaved)", preset }; localStorage.freeseries = JSON.stringify(s); })()`,
    "go /", "click button.nav::Everything", "click button.preset-trigger", "see button.preset-row::Footsteps (unsaved 2)", "hover .preset-tidy button", "shot unsaved-old-copies", "click .preset-tidy button::Remove 3 old copies", "see .preset-lost::Removed 3 old copies.", "gone button.preset-row::Footsteps (unsaved 2)", "gone button.preset-row::(before",
    "see button.preset-row::Flat (unsaved)", "see button.preset-row::Mine", "gone .preset-tidy button", "click .preset-lost button::Undo", "see button.preset-row::Footsteps (unsaved 2)", "see .preset-tidy button::Remove 3"],
  // Issue #138: settings from before it. A game's EQ-only preset is tuned while it runs and saved back with one button; closing the game brings the old compressor back.
  "preset-compressor-old": ["go /?media&chat", "call apps.close('VALORANT-Win64-Shipping')", ...playing.slice(1), "wait 11000",
    `call (() => { const s = JSON.parse(localStorage.freeseries); s.library = [{ name: "Old", preset: { preampDb: 0, bands: [{ kind: "peak", fc: 1000, gainDb: 3, q: 1 }] } }]; s.appPresets = { "VALORANT-Win64-Shipping": "Old" }; localStorage.freeseries = JSON.stringify(s); })()`,
    "go /?media&chat", "click button.nav::Game", "see .preset-pick[aria-pressed=true]::Old", "gone .effect-sliders", "click .effect input[role=switch]", boost("+5.0 dB"), "see .unsaved-count::1",
    "click button.preset-trigger", "shot preset-compressor-old", "click .popover > button::Save changes", "gone .unsaved", "key Escape",
    "call apps.close('VALORANT-Win64-Shipping')", "wait 11000", "see .preset-pick[aria-pressed=true]::Flat", "gone .effect-sliders"],
  // Issue #137: the built-in game presets bring their compressor, and settings from before them: the old Game Footsteps moves on, a preset of one's own with a built-in name merges when it is the same and keeps its rule under a free name when not.
  "game-presets": ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "gone .effect-sliders", "click button.preset-trigger", "see .popover h3::Yours", "see .preset-row::Call of Duty, Battlefield 6, Wardogs", "see .popover h3::Game", "gone .popover h3::Media", unfold, "see .popover h3::Media", "see .popover h3::Chat", "gone .preset-row::compressor", "gone .preset-row::Apex Legends", "inview .preset-row[data-name=\"Media Late night\"]", "shot game-presets-menu",
    "click .preset-row[data-name=\"Game Apex, Siege, ARC Raiders\"]", "see .preset-pick[aria-pressed=true][data-name=\"Game Apex, Siege, ARC Raiders\"]", boost("+5.0 dB"), "shot game-presets-long",
    "click button.nav::Mixer", "see section[aria-label=\"Game channel\"] .preset-trigger::Apex, Siege", "shot game-presets-mixer", "click section[aria-label=\"Game channel\"] .preset-trigger", "click .preset-all", "see .preset-row.is-current[data-name=\"Game Apex, Siege, ARC Raiders\"]", "call document.querySelector('.popover').scrollTo(0, 0)", "hover .preset-row[data-name=\"Game Footsteps\"]", "shot game-presets-mixer-menu", "key Escape", "click button.nav::Game",
    "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", "see .preset-pick[aria-pressed=true][data-name=\"Game Apex, Siege, ARC Raiders\"]", "see .unsaved-count", "shot game-presets-edited",
    "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", boost("+5.5 dB"),
    `call (() => { const s = JSON.parse(localStorage.freeseries); const pk = (fc, gainDb, q) => ({ kind: "peak", fc, gainDb, q }); const ls = (fc, gainDb, q) => ({ kind: "lowShelf", fc, gainDb, q }); const hs = (fc, gainDb, q) => ({ kind: "highShelf", fc, gainDb, q });
      s.library = [{ name: "Game Delta Force", preset: { preampDb: -6.1, bands: [ls(68, -18, 1.05), hs(2000, 6, 0.71)] }, compressor: { on: true, thresholdDb: -24, ratio: 2.5, attackMs: 5, releaseMs: 120, makeupDb: 5 } }, { name: "Game PUBG", preset: { preampDb: 0, bands: [pk(900, 2, 1)] } }];
      s.channels.main = { volume: 1, muted: false, presetName: "Footsteps", preset: { preampDb: -4.7, bands: [ls(110, -4, 0.71), pk(250, -2, 1), pk(2500, 4, 1.2), pk(4500, 3, 1.5), hs(9000, 1.5, 0.71)] } };
      s.channels.chat = { volume: 1, muted: false, presetName: "Game PUBG", preset: s.library[1].preset }; s.outputs[0].presets = { media: "Game PUBG" }; localStorage.freeseries = JSON.stringify(s); })()`,
    "go /?media&chat", "click button.nav::Game", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "see .eq-preamp::Preamp −4.1 dB", boost("+5.0 dB"), "shot game-presets-upgraded",
    "click button.preset-trigger", "click button[aria-label=\"More for Game PUBG 2\"]", "see .row-menu button::Delete", "gone button[aria-label^=\"More for Game Delta Force\"]", "shot game-presets-own", "key Escape", "key Escape",
    "click button.nav::Chat", "see .preset-pick[aria-pressed=true]::Game PUBG 2", "click button.nav::Devices", "see .preset-labels::Game PUBG 2"],
  // Picking a preset in the Mixer used to throw you onto the channel's page.
  // Issue #197: the favourites over the graph. One click loads one; the star is the channel's own, follows a rename and a deletion, and is saved. What is loaded is always there.
  favourites: ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "see .preset-bar[aria-label=\"Favourite presets for Game\"]",
    `call (() => { const names = [...document.querySelectorAll(".preset-pick")].map((b) => b.textContent).join("|"); if (names !== "Footsteps|Escape from Tarkov|Apex, Siege, ARC Raiders|PUBG|Arena Breakout|Delta Force|Flat") throw new Error(names); })()`,
    "click .preset-pick::Arena Breakout", "see .preset-pick[aria-pressed=true]::Arena Breakout", "see button.nav::GameArena Breakout", "see .preset-pick:focus::Arena Breakout", "shot favourites",
    // Not a favourite any more, but loaded: it stays till another one is.
    "click button.preset-trigger", "click .preset-star[aria-label=\"Favourite Arena Breakout\"]", "see .preset-star:focus[aria-pressed=false]", "see .preset-pick::Arena Breakout", unfold, "click .preset-star[aria-label=\"Favourite Media Late night\"]", "see .preset-pick[aria-pressed=false]::Media Late night", "shot favourites-library", "key Escape", "gone .popover", "see .preset-trigger:focus",
    "click .preset-pick::Footsteps", "gone .preset-pick::Arena Breakout", "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "key Tab", "see .preset-pick[aria-pressed=true]:has(.unsaved-dot)::Footsteps, unsaved", "shot favourites-unsaved",
    // Save on a built-in one makes a new one: a favourite here, not in Chat.
    "click .unsaved button::Save", "type Raid", "key Enter", "see .preset-pick[aria-pressed=true]::Raid", "key Escape", "click .preset-pick::Flat", "see .preset-pick[aria-pressed=false]::Raid",
    "click button.nav::Chat", "see .preset-pick::Voice clarity", "gone .preset-pick::Raid", "gone .preset-pick::Late night", "click button.nav::Game",
    "click button.preset-trigger", "click button[aria-label=\"More for Raid\"]", "click .row-menu button::Rename", "type Night", "key Enter", "see .preset-pick::Night",
    "click button[aria-label=\"More for Night\"]", "click .row-menu button::Delete", "see .preset-lost::Deleted", "gone .preset-pick::Night", "click .preset-lost button::Undo", "see .preset-pick::Night", "see .preset-star[aria-label=\"Favourite Night\"][aria-pressed=true]", "key Escape", "wait 400",
    "go /?media&chat", "click button.nav::Game", "see .preset-pick::Night", "see .preset-pick::Media Late night", "gone .preset-pick::Arena Breakout",
    // A strip has the favourites only, and the rest one click further.
    "click button.nav::Mixer", "click section[aria-label=\"Game channel\"] .preset-trigger", "see .preset-row.is-current:focus::Flat", "see .preset-row::Night", "gone .preset-row::Arena Breakout", "gone .popover .preset-star", "shot favourites-strip", "click .preset-all", "see .preset-row::Arena Breakout", "see .preset-row.is-current:focus::Flat", "key Escape", "gone .popover", "see section[aria-label=\"Game channel\"] .preset-trigger:focus"],
  "mixer-preset": ["go /?media&chat", ...playing.slice(1), "click section[aria-label=\"Chat channel\"] .preset-trigger", "see [role=dialog][aria-label=\"Presets for Chat\"]", "inview .popover", "shot mixer-picker",
    "click .preset-all", unfold, "click .preset-row[data-name=\"Game Footsteps\"]", "gone .popover", "see h2.toolbar-title::Mixer", "see section[aria-label=\"Chat channel\"] .preset-trigger:focus", "see section[aria-label=\"Chat channel\"] .preset-trigger::Game Footsteps", "see section[aria-label=\"Game channel\"] .preset-trigger::Flat",
    "key Enter", "see .popover", "key Escape", "gone .popover", "see section[aria-label=\"Chat channel\"] .preset-trigger:focus",
    "click section[aria-label=\"Media channel\"] .preset-trigger", "see [role=dialog][aria-label=\"Presets for Media\"]", "click h2.toolbar-title::Mixer", "gone .popover"],
  // A strip's heading opens its page (issue #155), by mouse and keyboard; a drop on it still moves the app.
  "mixer-heading": ["go /?g535&media&chat&battery=72", ...playing.slice(1), "click button.nav::Mixer",
    "drag li.app::Spotify >> section[aria-label=\"Media channel\"] .strip-plate button", "see section[aria-label=\"Media channel\"] li.app::Spotify", "see h2.toolbar-title::Mixer",
    ...["Game", "Media", "Chat"].flatMap((name) => [`hover .strip-plate button::${name}`, `shot heading-hover-${name}`, `click .strip-plate button::${name}`, `see button.nav[aria-current=page]::${name}`, "click button.nav::Mixer"]),
    "hover .strip-plate button::Output", "shot heading-hover-Output", "click .strip-plate button::Output", "see button.nav[aria-current=page]::Devices", "gone .picker", "click button.nav::Mixer",
    "call document.querySelector('[aria-label=\"Chat channel\"] .strip-plate button').focus()", "key Tab", "key Shift+Tab", "see .strip-plate button:focus-visible::Chat", "shot heading-focus", "key Enter", "see button.nav[aria-current=page]::Chat"],
  // A preset for one app: loads when it opens, goes back when it closes, also after a restart in between.
  "app-preset": ["go /?media&chat", "call apps.close('VALORANT-Win64-Shipping')", ...playing.slice(1),
    "click section[aria-label=\"Game channel\"] .preset-trigger", "click .preset-all", unfold, "click .preset-row[data-name=\"Media Bass boost\"]",
    "call apps.open('VALORANT-Win64-Shipping')", "see li.app::VALORANT", "wait 2500", "click section[aria-label=\"Game channel\"] .preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]",
    "click section[aria-label=\"Game channel\"] .preset-trigger", "click .preset-all", unfold, "pick .app-rule-form select >> VALORANT-Win64-Shipping", "shot app-rule-form", "click .app-rule-form button", "see .app-rules li::VALORANT", "shot app-rule",
    "click .preset-row[data-name=\"Media Bass boost\"]", "see li.app::Loads Footsteps", "shot app-rule-mixer",
    "call apps.close('VALORANT-Win64-Shipping')", "gone li.app::VALORANT", "wait 11000",
    "call apps.open('VALORANT-Win64-Shipping')", "wait 5200", "see section[aria-label=\"Game channel\"] .preset-trigger::Footsteps", "shot app-open",
    "go /?media&chat", "see section[aria-label=\"Game channel\"] .preset-trigger::Footsteps",
    "call apps.close('VALORANT-Win64-Shipping')", "wait 11000", "see section[aria-label=\"Game channel\"] .preset-trigger::Media Bass boost", "shot app-closed",
    "click section[aria-label=\"Game channel\"] .preset-trigger", "click .preset-all", unfold, "click button[aria-label=\"Stop loading Footsteps for VALORANT-Win64-Shipping\"]", "gone .app-rules"],
  undo: [...playing, ...fiveBands("/"), "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Five bands", "wait 500",
    "click .eq-advanced summary", "click button[aria-label=\"Select band 5\"]", "click button[aria-label=\"Remove band 5\"]", "gone button[aria-label=\"Select band 5\"]", "key Ctrl+z", "see button[aria-label=\"Select band 5\"]",
    "click .toolbar button[aria-label=Undo]", "see .preset-pick[aria-pressed=true]::Flat", "see button[aria-label=Undo]:disabled", "shot undone"],
  // Issue #23: a point's type and Remove on a right-click, without the table; both undo. Keeps Freq, Gain and Q.
  "graph-menu": [...playing, ...fiveBands("/"), "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Five bands", "wait 800",
    "rclick .handle[aria-label=\"Band 2\"]", "see [role=menu][aria-label=\"Band 2\"] [aria-checked=true]::Peak", "see .handle.is-selected[aria-label=\"Band 2\"]", "gone .readout", "inview [role=menu]", "shot graph-menu",
    "click [role=menu] button::High shelf", "gone [role=menu]", "value select[aria-label=\"Band 2 type\"] >> highShelf", "value input[aria-label=\"Band 2 frequency\"] >> 250 Hz",
    "value input[aria-label=\"Band 2 gain\"] >> −2.0 dB", "value input[aria-label=\"Band 2 width (Q)\"] >> 1.00", "see .handle[aria-label=\"Band 2\"]:focus", "see .readout",
    "click .toolbar button[aria-label=Undo]", "value select[aria-label=\"Band 2 type\"] >> peak", "wait 800",
    "rclick .handle[aria-label=\"Band 5\"]", "see [role=menu] [aria-checked=true]::High shelf", "inview [role=menu]", "shot graph-menu-edge", "click [role=menu] button::Remove", "gone .handle[aria-label=\"Band 5\"]", "gone [role=menu]",
    "click .toolbar button[aria-label=Undo]", "see .handle[aria-label=\"Band 5\"]",
    // Closes on a scroll of the page and on a click elsewhere; a click on another point selects that one.
    "rclick .handle[aria-label=\"Band 1\"]", "see [role=menu]", "call document.querySelector('.eq').dispatchEvent(new Event('scroll'))", "gone [role=menu]",
    "rclick .handle[aria-label=\"Band 1\"]", "see [role=menu]", "click .preset-trigger", "gone [role=menu]", "key Escape",
    "rclick .handle[aria-label=\"Band 1\"]", "click .handle[aria-label=\"Band 3\"]", "gone [role=menu]", "see .handle.is-selected[aria-label=\"Band 3\"]"],
  "graph-menu-keys": [...playing, ...fiveBands("/"), "click button.nav::Everything", "click button.preset-trigger", "click button.preset-row::Five bands", "wait 800",
    "call document.querySelector('.handle[aria-label=\"Band 1\"]').focus()", "key Shift+F10", "see [role=menu] button:focus::Low shelf",
    "key ArrowDown", "key ArrowDown", "see [role=menu] button:focus::High shelf", "key Enter", "gone [role=menu]", "value select[aria-label=\"Band 1 type\"] >> highShelf", "see .handle[aria-label=\"Band 1\"]:focus",
    "key ContextMenu", "see [role=menu] button:focus::High shelf", "key Escape", "gone [role=menu]", "see .handle[aria-label=\"Band 1\"]:focus", "value select[aria-label=\"Band 1 type\"] >> highShelf", "wait 800",
    "key ContextMenu", "key ArrowDown", "see [role=menu] button:focus::Remove", "key ArrowDown", "see [role=menu] button:focus::Low shelf", "key ArrowUp", "see [role=menu] button:focus::Remove", "key Home", "see [role=menu] button:focus::Low shelf", "key End", "see [role=menu] button:focus::Remove", "shot graph-menu-keys",
    "key Enter", "gone [role=menu]", "gone .handle[aria-label=\"Band 5\"]", "see .handle[aria-label=\"Band 1\"]:focus",
    "key Ctrl+z", "see .handle[aria-label=\"Band 5\"]", "value select[aria-label=\"Band 1 type\"] >> highShelf"],
  "graph-menu-mic": [...micEq, "rclick .handle[aria-label=\"Band 1\"]", "see [role=menu][aria-label=\"Band 1\"]", "inview [role=menu]", "shot graph-menu-mic",
    "click [role=menu] button::Low shelf", "value select[aria-label=\"Band 1 type\"] >> lowShelf", "value input[aria-label=\"Band 1 frequency\"] >> 120 Hz", "click .toolbar button[aria-label=Undo]", "value select[aria-label=\"Band 1 type\"] >> peak", "wait 800",
    "rclick .handle[aria-label=\"Band 3\"]", "see [role=menu] [aria-checked=true]::High shelf", "inview [role=menu]", "shot graph-menu-mic-edge", "key Escape", "gone [role=menu]", "see .handle[aria-label=\"Band 3\"]:focus",
    "call document.querySelector('.handle[aria-label=\"Band 2\"]').focus()", "key ContextMenu", "key End", "key Enter", "gone .handle[aria-label=\"Band 3\"]", "see .handle[aria-label=\"Band 2\"]:focus",
    "click .toolbar button[aria-label=Undo]", "see .handle[aria-label=\"Band 3\"]"],
  // The wheel over a point changes its Q and leaves the page where it was; off a point it scrolls the page.
  "graph-wheel-mic": [...micEq, "call document.querySelector('.graph').scrollIntoView({ block: 'center' })", "wait 300", keepScroll, "call document.body.dataset.scrolled = String(Number(document.body.dataset.scroll) > 0)", "see body[data-scrolled=true]",
    "wheel .handle[aria-label=\"Band 2\"] >> -100", "see .handle[aria-label=\"Band 2\"][aria-valuetext$=\"Q 1.55\"]", "wait 500", scrolled("=="), "see body[data-scrolled=true]",
    "wheel .graph .tick >> -100", "wait 500", scrolled("<"), "see body[data-scrolled=true]", "see .handle[aria-label=\"Band 2\"][aria-valuetext$=\"Q 1.55\"]"],
  // Issue #23: only the graph until Advanced is opened. Add, drag, width, type and remove all work on the graph alone,
  // a click on a point leaves Advanced shut, and the table it opens holds what the graph did.
  "eq-graph-only": [...playing, "click button.nav::Everything", "see .eq-advanced:not([open])", "gone .bands-scroll", "gone .eq-help", "gone .eq-preamp", "see .toolbar button[aria-label=Undo]:disabled", "shot eq-flat",
    ...graphOnly, "shot eq-closed", "click .eq-advanced summary", ...tableShows, "inview .eq-advanced", "shot eq-open",
    "click .eq-advanced summary", "see .eq-advanced:not([open])", ...removeAndUndo],
  "mic-eq-graph-only": [...micOn, "see .eq-advanced:not([open])", "gone .bands-scroll", "shot mic-eq-flat",
    ...graphOnly, "shot mic-eq-closed", "click .eq-advanced summary", ...tableShows, "inview .eq-advanced", "shot mic-eq-open",
    "click .eq-advanced summary", ...removeAndUndo],
  // Closed, the preamp is said beside Advanced; "Lower preamp" works without opening it. The "i" says how to use the graph.
  "eq-footer": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "see .eq-preamp::Preamp −4.1 dB",
    "hover button[aria-label=\"How to use the graph\"]", "see .info-tip::Right-click a point", "inview .info-tip", "shot eq-info", "key Escape", "gone .info-tip",
    "click .eq-advanced summary", "gone .eq-preamp", "see .bands-side button::Add band", "gone .bands-side button::Undo", "value input[aria-label=Preamp] >> −4.1 dB"],
  // Issues #88 and #90: the notice is measured on the mix right before the limiter. A hot curve alone says nothing; "Lower preamp" only when the EQ is why; not in Loud.
  "eq-loud-notice": [...playing, `call ${tenBands("P.preampDb = 6; s.channels.main = { volume: 1, muted: false, ...s.channels.main, presetName: 'Hot', preset: P }")}`, "go /", "click button.nav::Everything", "wait 700", "gone .eq-notice .notice", "inview .eq-advanced", "shot eq-hot-curve-quiet",
    mixOver({ main: 1.8, before: 1 }), "see .eq-notice::The sound peaked +5.1 dB above full scale", "see .eq-notice button::Lower preamp to −0.1 dB", "inview .eq-notice button", "shot eq-headroom-notice",
    "click button.nav::Settings", "pick select[aria-label=\"Level, every channel\"] >> Loud", "click button.nav::Everything", "gone .eq-notice .notice", "wait 700", "gone .eq-notice .notice", "inview .eq-advanced", "shot eq-loud-notice", "click button.nav::Settings", "pick select[aria-label=\"Level, every channel\"] >> Headroom", "click button.nav::Everything", "see .eq-notice button::Lower preamp",
    "call (() => { window.mockMix = undefined; })()", "click .eq-notice button::Lower preamp", "gone .eq-notice .notice", "see .eq-preamp::Preamp −0.1 dB"],
  // Issue #90: over full scale without the EQ being why points at the Boost (when it is on) or the channel volumes, also over the "Plays quieter" hint.
  "eq-over-other": [...playing, "click button.nav::Everything", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "see .eq-notice::Plays 6.0 dB quieter",
    mixOver({ main: 1.8, before: 1.8 }), "see .eq-notice::The EQ isn't the main reason: lower a channel's volume in the Mixer", "gone .eq-notice button", "inview .eq-notice .notice", "shot eq-over-volume",
    "click .effect input[role=switch]", "see .eq-notice::lower Boost below or a channel's volume in the Mixer", "gone .eq-notice button", "inview .eq-notice .notice", "shot eq-over-boost",
    "call (() => { window.mockMix = undefined; })()", "click .effect input[role=switch]", "see .eq-notice::Plays 6.0 dB quieter"],
  // Issue #93: the mic's own presets, EQ only. A curve from before them loads as "Flat (edited)" and waits with Flat when another preset loads (issue #146).
  "mic-presets": [...micOn, "see .preset-pick[aria-pressed=true]::Flat", "gone .toolbar .segmented", "click section[aria-label=Pitch] input[role=switch]",
    `call ${micBands}`, `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); delete s.mic.presetName; delete s.mic.library; localStorage.setItem("freeseries", JSON.stringify(s)); })()`, "go /", "click button.nav::Mic", "see .preset-pick[aria-pressed=true]::Flat", "see .unsaved-count", "see .handle[aria-label=\"Band 3\"]",
    "click .preset-trigger", "see .popover::Only the EQ", "gone .popover::When an app opens", "gone .popover::Compare two presets", "gone .preset-row[data-name=\"Game Footsteps\"]", "inview .popover", "shot mic-presets-menu",
    "click .preset-row::Less boomy", "see .preset-pick[aria-pressed=true]::Less boomy", "gone .handle[aria-label=\"Band 3\"]", "see section[aria-label=Pitch] output::50 lower",
    "click .preset-trigger", "see .preset-row::Flatunsaved", "gone .popover::(unsaved)", "click .preset-new", "type My podcast", "key Enter", "see .preset-pick[aria-pressed=true]::My podcast", "shot mic-presets-saved",
    "click .preset-item:has([data-name=\"My podcast\"]) .preset-more", "click .row-menu button::Delete", "see .preset-lost::Deleted", "click .preset-lost button::Undo", "see .preset-row::My podcast", "click .preset-row::Flat", "see .handle[aria-label=\"Band 3\"]", "see .unsaved-count", "key Ctrl+z", "gone .handle[aria-label=\"Band 3\"]", "see .preset-pick[aria-pressed=true]::My podcast",
    "go /", "click button.nav::Mic", "see .preset-pick[aria-pressed=true]::My podcast", "click button.nav::Everything", "click .preset-trigger", "see .preset-row[data-name=\"Game Footsteps\"]", "gone .preset-row::My podcast"],
  // Issue #140: the same for the mic's presets, where only the EQ counts.
  "unsaved-mic": [...micOn, "gone .unsaved", "click .preset-trigger", "click .preset-row::Less boomy", "click section[aria-label=Pitch] input[role=switch]", "gone .unsaved",
    "click .eq-advanced summary", "click input[aria-label=\"Band 1 gain\"]", "type 3", "key Tab", "see .unsaved-count::1", "inview .unsaved button::Save", "inview .preset-trigger", "inview input[aria-label=\"Mic on\"]", "shot unsaved-mic",
    "click .unsaved button::Revert", "gone .unsaved", "see .preset-pick[aria-pressed=true]::Less boomy", "see section[aria-label=Pitch] input:checked"],
  // Issue #93: an agent's set_mic keeps the curve made by hand and can be undone; it saves and loads the mic's presets.
  "mic-presets-agent": [...micEq, "see .preset-pick[aria-pressed=true]::Flat", "see .unsaved-count", agentCall("set_mic", { bands: [{ type: "peak", fc: 3000, gain_db: 2 }] }), "see .preset-pick[aria-pressed=true]::Agent", "see .unsaved::Unsaved", "gone .handle[aria-label=\"Band 3\"]", "key Ctrl+z", "see .handle[aria-label=\"Band 3\"]", "see .preset-pick[aria-pressed=true]::Flat", "see .unsaved-count",
    agentCall("use_preset", { channel: "mic", name: "Broadcast" }), "see .preset-pick[aria-pressed=true]::Broadcast", agentCall("save_preset", { channel: "mic", name: "Radio" }), "see .preset-pick[aria-pressed=true]::Radio", agentCall("use_preset", { channel: "mic", name: "Flat" }), "see .preset-pick[aria-pressed=true]::Flat", "see .unsaved-count", "see .handle[aria-label=\"Band 3\"]",
    "click .preset-trigger", "see .preset-row::Radio", "shot mic-presets-agent"],
  "mic-eq-footer": [...micEq, "wait 500", "gone .eq-notice .notice", "gone .eq-preamp", "shot mic-eq-boost-quiet",
    // The notice is about the voice, not the curve: only once it was over full scale, and gone when the volume is down.
    "call window.mockVoice(2)", "see .eq-notice::Your voice peaked +2.0 dB above full scale", "hover .eq-notice button", "shot mic-eq-loudest", "click .eq-notice button::Lower Mic volume to 3 dB quieter", "see section[aria-label=\"Mic volume\"] output::3 dB quieter", "gone .eq-notice .notice", "gone .bands-preamp", "see .eq-advanced:not([open])",
    "click button[aria-label=\"How to use the graph\"]", "see .info-tip::Double-click a point", "inview .info-tip", "shot mic-eq-info", "key Escape", "gone .info-tip"],
  // Ten bands: the one picked on the graph before opening is the column in view after it.
  "eq-ten": [...playing, `call ${tenBands("s.channels.main = { volume: 1, muted: false, ...s.channels.main, presetName: 'Ten', preset: P }")}`, "go /", "click button.nav::Everything", "see .handle[aria-label=\"Band 10\"]",
    "click .handle[aria-label=\"Band 10\"]", "see .eq-advanced:not([open])", "click .eq-advanced summary", columnShown, "see body[data-column=yes]", "shot eq-ten"],
  "mic-eq-ten": [...micOn, `call ${tenBands("s.mic.eq = P")}`, "go /", "click button.nav::Mic", "see .toolbar-switch::Live in EarMixer Mic", "see .handle[aria-label=\"Band 10\"]",
    "click .handle[aria-label=\"Band 10\"]", "click .eq-advanced summary", columnShown, "see body[data-column=yes]", "inview .eq-advanced", "shot mic-eq-ten"],
  // What the field shows can be typed into it; Escape means no.
  typing: [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "wait 500",
    "click .eq-advanced summary", "click input[aria-label=\"Band 2 frequency\"]", "wait 100", "type 1.2k", "key Enter", "value input[aria-label=\"Band 2 frequency\"] >> 1.2 kHz", "wait 800", "type 700", "key Escape", "value input[aria-label=\"Band 2 frequency\"] >> 1.2 kHz", "shot typed"],
  "balance-keys": ["go /?media&chat", ...playing.slice(1), "click .crossfade input", "key ArrowRight", "key ArrowRight", "value .crossfade input >> 0.1", "key ArrowLeft", "key ArrowLeft", "value .crossfade input >> 0",
    "click li.app::Discord", "key ArrowRight", "see li.app[aria-label^=\"Discord, in Media\"]:focus", "shot app-focus", "key ArrowRight", "see li.app[aria-label^=\"Discord, in Chat\"]:focus"],
  "output-back": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "click button.preset-trigger", unfold, "click .device-rule input", "key Escape",
    "click button.nav::Devices", "see .preset-labels::Game Footsteps", "click button[aria-label^=\"Remove Odyssey\"]", "gone .preset-labels",
    "click .group-below button.link::Add", "see .preset-labels::Game Footsteps", "shot output-back"],
  // Issue #202 (the Output is issue #74's): its volume and Mute are the Windows volume of the Game device, in both directions and at once. The channels stay, nothing of it is saved,
  // a double-click doesn't jump to full, and a muted Output is said where the silence would puzzle.
  "output-volume": [...playing, "click button.nav::Mixer", "see section[aria-label=Output] output::100 %", "call document.querySelector('input[aria-label=\"Output volume\"]').focus()", ...Array(8).fill("key ArrowDown"),
    "see input[aria-label=\"Output volume\"][aria-valuetext=\"92 %\"]", "see section[aria-label=Output] output::92 %", "see section[aria-label=\"Everything channel\"] output::0.0 dB",
    "call document.body.dataset.at = [windowsVolume().level, window.plan.channels[0].volume].join()", "see body[data-at=\"0.92,1\"]",
    "call void windowsVolume({ level: 0.404 })", "see section[aria-label=Output] output::40 %", "value input[aria-label=\"Output volume\"] >> 40", "dblclick input[aria-label=\"Output volume\"]", "gone section[aria-label=Output] output::100 %", "call void windowsVolume({ level: 0.4 })", "see section[aria-label=Output] output::40 %", "shot output-volume",
    "call void windowsVolume({ muted: true })", "see section[aria-label=Output].is-muted output::Muted", "click button[aria-label=\"Mute Output\"]", "see section[aria-label=Output]:not(.is-muted) output::40 %",
    "click button[aria-label=\"Mute Output\"]", "call document.body.dataset.muted = windowsVolume().muted", "see body[data-muted=true]", "shot output-muted",
    "call (() => { if ('outputFader' in JSON.parse(localStorage.freeseries)) throw new Error('a second volume is saved'); })()",
    "click button.nav::Devices", "click .row:has(.row-title) button.link::Start", "see .notice::The Output is muted", "see button:disabled::Start the test", "shot output-muted-ear",
    "click button.nav::Everything", "see .eq-notice::Output is muted", "shot output-muted-channel", "click .eq-notice button::Unmute it", "gone .eq-notice .notice",
    "click button.nav::Mixer", "see section[aria-label=Output] output::40 %"],
  // Issue #202: the Output's own volume from before goes into the Windows volume once, before anything is sent to play, and is gone.
  "output-volume-moves": [...playing, "call (() => { const s = JSON.parse(localStorage.freeseries); s.outputFader = { volume: 0.5, muted: true }; localStorage.freeseries = JSON.stringify(s); })()", "go /", "click button.nav::Mixer", "see section[aria-label=Output] output::Muted", "see button.status::Playing on",
    "call document.body.dataset.asked = [window.asked.join('|'), windowsVolume().level].join()", "see body[data-asked=\"lower wasapi:fx 0.25,0.5\"]", "wait 400", "call (() => { if ('outputFader' in JSON.parse(localStorage.freeseries)) throw new Error('it would be moved again'); })()",
    "go /", "click button.nav::Mixer", "see section[aria-label=Output] output::100 %"],
  muted: [...playing, "click button[aria-label=\"Mute Everything\"]", "see button.nav::Muted", "click button.nav::Everything", "see .eq-notice::is muted", "shot muted", "click .eq-notice button::Unmute it", "gone .eq-notice .notice"],
  // The mic is live whether or not anything plays: "Stopped" alone read as "nobody hears me".
  "mic-alone": ["go /", "click button.nav::Mic", "click button.link::Add", "see section[aria-label=\"Mic test\"] button:disabled", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live", "see button.status::Playback stopped", "shot mic-alone",
    "click input[aria-label=\"Mic on\"]", "see .mic-hint::hear silence", "gone button.status::Mic live"],
  // The voice setup on the mock: window.mockVoice holds the voice at a level per take. 3 + 6 + 6 + 6 + 4 s of listening.
  // -80 / -45 / -25 / -12 is the first worked example in issue #6: 39 dB, 3.7:1, +10 dB makeup, +12 dB mic volume, and too quiet a voice for more.
  "mic-setup": [...micOn, "click button::Tune to my voice", "see .voice-setup::Stay silent", "inview .voice-setup button::Start", "shot mic-setup-start",
    "call window.mockVoice(-80)", "click .voice-setup button::Start", "see .voice-setup [role=timer]", "wait 3300",
    "see .voice-setup::Whisper", "call window.mockVoice(-45)", "click .voice-setup button::Go", "wait 1500", "shot mic-setup-listening", "wait 4800",
    "see .voice-setup::Talk as you normally do", "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 6300",
    "see .voice-setup::Raise your voice", "call window.mockVoice(-12)", "click .voice-setup button::Go", "wait 6300",
    "see .voice-setup::Talk normally again", "see section[aria-label=\"Mic volume\"] output::12 dB louder", "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 4300",
    "see .voice-setup .row::Soften loud sounds", "see .voice-setup output::Your voice", "gone .voice-setup output::3.7:1", "see .voice-setup output::+10.0 dB", "see .voice-setup output::12 dB louder", "see .voice-setup .notice::Your voice is quiet", "inview .voice-setup button::Keep", "shot mic-setup-result",
    "click .voice-setup button::Keep", "gone .voice-setup", "see .effect output::Your voice", "see .effect output::+10.0 dB",
    "click .effect-advanced summary", "see .effect-advanced summary::Advanced (changed)", "see .effect-advanced output::39 dB", "see .effect-advanced output::3.7:1", "shot mic-setup-kept",
    "go /", "click button.nav::Mic", "see .effect output::Your voice", "see section[aria-label=\"Mic volume\"] output::12 dB louder"],
  // Nobody heard in the whisper take is said and repeated; Escape after the new settings went on puts back the old ones.
  "mic-setup-cancel": [...micOn, "click button::Tune to my voice",
    "call window.mockVoice(-80)", "click .voice-setup button::Start", "wait 3300",
    "click .voice-setup button::Go", "wait 6300", "see .voice-setup .notice::We didn't hear you", "see .voice-setup .notice::Remove background noise", "inview .voice-setup button::Try again", "shot mic-setup-error",
    "call window.mockVoice(-45)", "click .voice-setup button::Try again", "wait 6300",
    "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-12)", "click .voice-setup button::Go", "wait 6300",
    "see .voice-setup::Talk normally again", "see section[aria-label=\"Mic volume\"] output::12 dB louder", "key Escape", "gone .voice-setup",
    "see section[aria-label=\"Mic volume\"] output::Normal", "gone section[aria-label=\"Loudness equalization (compressor)\"] output", "see button::Tune to my voice"],
  // Issue #119: the shell has started the audio before the page is there. The page must not stop it while it is still finding
  // out which devices there are. A page that starts stopped still says so.
  "start-plays-on": [...playing, "wait 400", "go /", "see button.status::Playing on", "call (() => { if (!window.plans?.length || window.plans.includes(null)) throw new Error(`the plans sent: ${JSON.stringify(window.plans)?.slice(0, 200)}`); })()",
    "click button.nav::Devices", "click .row-device:nth-child(1) button[aria-label^=Remove]", "click .row-device:nth-child(1) button[aria-label^=Remove]", "see button.status::Playback stopped", "call (() => { if (window.plans.at(-1) !== null) throw new Error('the stop was not sent'); })()",
    "wait 400", "go /", "see button.status::Playback stopped", "wait 300", "call (() => { if (window.plans?.at(-1) !== null) throw new Error('nothing told the engine that it is stopped'); })()"],
  // Issue #123: something that was waited for must not write back what the page was when the waiting began.
  "correction-late": [...playing, "click button.nav::Devices", "call (() => { const real = window.fetch; window.fetch = (url, o) => { url = String(url); if (url.endsWith('INDEX.md')) return Promise.resolve(new Response('- [Arctis One](./x/Arctis%20One) by x\\n- [Arctis Two](./x/Arctis%20Two) by x')); if (url.includes('ParametricEQ')) return new Promise((r) => (window[url.includes('One') ? 'one' : 'two'] = () => r(new Response('Preamp: -3 dB\\nFilter 1: ON PK Fc 1000 Hz Gain 3 dB Q 1')))); return real(url, o); }; })()",
    "click .page button.link::Find yours", "click .picker input", "type Arctis", "see .picker .row::Arctis One", "call [...document.querySelectorAll('.picker .row')].find((r) => r.textContent.includes('Arctis One')).querySelector('button').click()",
    "call [...document.querySelectorAll('.group-below button.link')].find((b) => b.textContent === 'Add' && !b.closest('.picker')).click()", "wait 100", "call window.one()", "wait 400", "shot correction-late",
    "call (() => { const { outputs } = JSON.parse(localStorage.freeseries); if (outputs.length !== 3 || outputs[0].correction?.name !== 'Arctis One') throw new Error(JSON.stringify(outputs)); })()",
    // Removed while another one is on its way: it stays removed.
    "call (async () => { const wait = (ms) => new Promise((r) => setTimeout(r, ms)); [...document.querySelectorAll('.picker .row')].find((r) => r.textContent.includes('Arctis Two')).querySelector('button').click(); await wait(100); [...document.querySelectorAll('.page .row')].find((r) => r.textContent.includes('Arctis One, measured by')).querySelector('.link-danger').click(); await wait(100); window.two(); await wait(400); const { outputs } = JSON.parse(localStorage.freeseries); if (outputs[0].correction) throw new Error('it came back after it was removed'); })()"],
  // Issue #142: the correction shown, drawn and removed is that of the output in use, also when Devices was opened from the Mixer for another one.
  "correction-output": ["go /?g535", ...playing.slice(1), `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); for (const o of s.outputs) o.correction = { picked: true, name: "Logitech G535 LIGHTSPEED", preset: { preampDb: -6, bands: [{ kind: "peak", fc: 415, gainDb: 4.6, q: 1.68 }] } }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`,
    "go /?g535", "click button.nav::Mixer", "click button[aria-label=\"Headphone correction\"]", "see .picker",
    "click [aria-label=Outputs] > .device-button[aria-pressed=false]", "see button.status::Realtek Digital Output", "gone .picker", "shot correction-output-devices",
    "click button.nav::Everything", "see .graph .curve-base", "click button.nav::Devices", "click .page button.link-danger::Remove", "wait 400",
    "call (() => { const { outputs } = JSON.parse(localStorage.freeseries); if (!outputs[0].correction || outputs[1].correction) throw new Error(`the wrong output lost it: ${outputs.map((o) => !!o.correction)}`); })()",
    "click button.nav::Everything", "see .graph", "gone .graph .curve-base", "shot correction-output-speakers",
    "click [aria-label=Outputs] > .device-button[aria-pressed=false]", "see button.status::G535", "see .graph .curve-base", "shot correction-output-headset",
    // Stopped: the output picked by hand is the one that would play, so it is its correction that shows.
    "click [aria-label=Outputs] > .device-button[aria-pressed=false]", "see button.status::Realtek Digital Output", "wait 400", `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.running = false; localStorage.setItem("freeseries", JSON.stringify(s)); })()`,
    "go /?g535", "see button.status::Playback stopped", "click button.nav::Everything", "see .graph", "gone .graph .curve-base"],
  // Issue #181: settings from before, with the headset's correction on the speakers and the headset switched off. It goes to
  // the headset, plays only there, and a restart changes nothing more. The agent can't put it back on the speakers either.
  "correction-home": ["go /?g535", "click .group-below .row:has([title*=G535]) button.link", "click .group-below .row:has([title=\"Speakers (Realtek(R) Audio)\"]) button.link", "click button.button-primary::Start", "see button.status::Playing on", "wait 400",
    `call (() => { const s = JSON.parse(localStorage.freeseries); s.outputs[1].correction = { name: "Logitech G535 LIGHTSPEED", preset: { preampDb: -6, bands: [{ kind: "peak", fc: 415, gainDb: 4.6, q: 1.68 }] } }; localStorage.freeseries = JSON.stringify(s); })()`,
    "go /?g535&away", "see button.status::Realtek", ...correctionIs("speakers", false), "wait 400",
    "call (() => { document.body.dataset.kept = JSON.stringify(JSON.parse(localStorage.freeseries).outputs); sessionStorage.kept = document.body.dataset.kept; })()",
    "go /?g535&away", "see button.status::Realtek", "wait 400", "call (() => { const now = JSON.stringify(JSON.parse(localStorage.freeseries).outputs); if (now !== sessionStorage.kept) throw new Error(`the second start changed ${sessionStorage.kept} to ${now}`); })()",
    "call window.headset({ online: true })", "see button.status::G535", ...correctionIs("headset", true),
    "call window.headset({ online: false })", "see button.status::Realtek", ...correctionIs("speakers-again", false),
    "call window.headset({ online: true })", "see button.status::G535", ...correctionIs("headset-again", true),
    // An agent asks for it while the speakers play: it is the headset's all the same.
    "call window.headset({ online: false })", "see button.status::Realtek",
    "call (() => { const real = window.fetch; window.fetch = (url, o) => { url = String(url); if (url.endsWith('INDEX.md')) return Promise.resolve(new Response('- [Logitech G535 LIGHTSPEED](./x/G535) by x\\n- [Sennheiser HD 560S](./x/HD560S) by x')); if (url.includes('ParametricEQ')) return Promise.resolve(new Response('Preamp: -3 dB\\nFilter 1: ON PK Fc 1000 Hz Gain 3 dB Q 1')); return real(url, o); }; })()",
    agentCall("use_headphone_correction", { name: "Logitech G535 LIGHTSPEED" }), "wait 400", "call (() => { const { outputs } = JSON.parse(localStorage.freeseries); if (outputs[0].correction?.preset.bands[0].fc !== 1000 || outputs[1].correction) throw new Error(JSON.stringify(outputs)); })()",
    // Headphones in the speaker jack: picked for that output by hand, also the headset's own model, it plays at once and stays.
    ...["Sennheiser HD 560S", "Logitech G535 LIGHTSPEED"].flatMap((model) => ["click button.nav::Devices", `call [...document.querySelectorAll('.page .row button.link')].find((b) => /Find yours|Change/.test(b.textContent)).click()`, "click .picker input", `type ${model.split(" ")[1]}`, `see .picker .row::${model}`,
      `call [...document.querySelectorAll('.picker .row')].find((r) => r.textContent.includes('${model}')).querySelector('button').click()`, "see .picker .row-state::In use", "call (() => { if (!window.plan.outputs[1].preset.bands.length) throw new Error('the picked one does not play'); })()", "wait 400",
      "go /?g535&away", "see button.status::Realtek", "click button.nav::Mixer", `see .strip-correction::${model}`])],
  // Issue #123: a file that is read slowly, and another preset loaded meanwhile: Undo goes back to that one.
  "import-late": [...playing, "click button.nav::Everything", "click button.preset-trigger", "click .popover summary::Import or copy", "call (() => { const read = File.prototype.text; File.prototype.text = async function () { await new Promise((go) => (window.arrive = go)); return read.call(this); }; const el = document.querySelector('.popover input[type=file]'); const d = new DataTransfer(); d.items.add(new File(['Preamp: -3 dB\\nFilter 1: ON PK Fc 100 Hz Gain -4 dB Q 2'], 'room.txt')); el.files = d.files; el.dispatchEvent(new Event('change', { bubbles: true })); })()",
    "wait 100", "call window.hotkey('next-sound')", "gone .preset-pick[aria-pressed=true]::Flat", "call document.body.dataset.meanwhile = document.querySelector('.preset-pick[aria-pressed=true]').textContent", "call window.arrive()", "see .preset-pick[aria-pressed=true]::room", "click .toolbar button[aria-label=Undo]", "gone .preset-pick[aria-pressed=true]::room", "call (() => { const now = document.querySelector('.preset-pick[aria-pressed=true]').textContent; if (now !== document.body.dataset.meanwhile) throw new Error(`${now}, not ${document.body.dataset.meanwhile}`); })()"],
  // Issue #171: the value under a fader wrapped in a narrow strip, which moved the fader away from under the pointer. Nor may an app that comes or goes move it.
  "fader-still": ["go /?media&chat&trouble", ...playing.slice(1), "click button.nav::Mixer",
    ...["1040x700", "860x600", "981x700@1.5", "860x600@1.5"].flatMap((size) => [`size ${size}`, "wait 200", ...["Game channel", "Media channel", "Chat channel", "Output"].flatMap((name) => fader(`section[aria-label="${name}"]`)),
      "click section[aria-label=\"Game channel\"] .fader", "key ArrowDown", "key ArrowDown", "shot fader-" + size.replace("@", "-at-")]),
    "size 860x600", "wait 200", keepFaders, "call apps.close('chrome')", "gone li.app::chrome", fadersStay("an app leaves"), "call apps.open('chrome')", "see li.app::chrome", fadersStay("an app appears"),
    "call apps.close('Spotify')", "gone .past-apps", fadersStay("the line above goes"), "call apps.open('Spotify')", "see .past-apps", fadersStay("the line above appears"),
    "call apps.close('Spotify')", "gone .past-apps", "call apps.fail(true)", "see .notice::The audio service", fadersStay("the app list fails"), "shot fader-list-fails", "call apps.fail(false)", "gone .notice::The audio service", fadersStay("it works again"),
    // The mic's state belongs to the output in use too: said while that headset plays, not on the speakers, nor once it is off.
    "click button.nav::Devices", "click button.link::Add", "wait 300", ...["1040x700", "860x600"].flatMap((size) => [`size ${size}`, "go /?media&chat", "click [aria-label=Outputs] button[aria-label^=Arctis]", "click button.nav::Mixer", "see .strip-out small::Arctis Nova Pro Wireless", "see .strip-out .battery::75 %", `call window.outputAt = ${outputAt}`, "call window.headset({ micMuted: true })", "see .strip-out small::mic muted", outputStays("the mic is muted"), `shot battery-mic-muted-${size}`,
      "click [aria-label=Outputs] button[aria-label^=Odyssey]", "see .strip-out small::Odyssey", "gone .strip-out small::mic muted", "gone .strip-out .battery"])],
  // Issue #186: the headset goes off in the middle of a drag, and comes back.
  "fader-headset": ["go /?g535&media&chat&battery=72", ...playing.slice(1), "click button.nav::Mixer",
    ...["1040x700", "860x600"].flatMap((size) => [`size ${size}`, "wait 200", "click button.nav::Mixer", "see .strip-out .battery::72 %", `call window.outputAt = ${outputAt}`,
      "call document.querySelector('.strip-out .fader').addEventListener('input', () => window.headset({ online: false }), { once: true })", "drag .strip-out .fader >> .brand", "value .strip-out .fader >> 0", "gone .strip-out .battery", outputStays("the headset goes off"),
      "see .strip-out small::Realtek Digital", noG535, outputStays("the speakers play"), `shot fader-headset-off-${size}`, "call window.headset({ online: true })", "see .strip-out .battery::72 %", "see .strip-out small::G535", outputStays("the headset is back"), "call void windowsVolume({ level: 1 })", "see .strip-out output::100 %"])],
  // Issue #179: slider, meter and marks share one scale in dB. A saved -80 dB stays as it is until it is moved; the keys step by 0.5 and 6 dB.
  "fader-scale": ["go /?media&chat", ...playing.slice(1), "click button.nav::Mixer",
    ...["1040x700", "860x600", "1920x1200", "981x700@1.5", "860x600@1.5"].flatMap((size) => [`size ${size}`, "wait 200", ...scaleFits(`section[aria-label="Game channel"]`), ...scaleFits(`section[aria-label="Output"]`, ["100", "50", "0"]), "shot scale-" + size.replace("@", "-at-")]),
    "wait 400", "call (() => { const s = JSON.parse(localStorage.freeseries); s.channels.main.volume = 0.01; localStorage.freeseries = JSON.stringify(s); })()", "go /?media&chat", "click button.nav::Mixer",
    "see section[aria-label=\"Game channel\"] output::−80.0 dB", "value input[aria-label=\"Game volume\"] >> -59.5", "size 1040x700", "click button[aria-label=\"Mute Game\"]", "click button[aria-label=\"Mute Game\"]", "wait 400",
    "call (() => { const { volume } = JSON.parse(localStorage.freeseries).channels.main; if (volume !== 0.01) throw new Error(`-80 dB became ${volume}`); })()", "shot scale-quiet",
    "call document.querySelector('input[aria-label=\"Game volume\"]').focus()", "key ArrowLeft", "see section[aria-label=\"Game channel\"] output::−∞ dB", "see input[aria-label=\"Game volume\"][aria-valuetext=Off]", "key ArrowRight", "see section[aria-label=\"Game channel\"] output::−59.5 dB",
    "key End", "see section[aria-label=\"Game channel\"] output::0.0 dB", "key PageDown", "see section[aria-label=\"Game channel\"] output::−6.0 dB", "key ArrowUp", "see section[aria-label=\"Game channel\"] output::−5.5 dB", "key PageUp", "see section[aria-label=\"Game channel\"] output::0.0 dB",
    "key Home", "see section[aria-label=\"Game channel\"] output::−∞ dB", "shot scale-off", "dblclick input[aria-label=\"Game volume\"]", "see section[aria-label=\"Game channel\"] output::0.0 dB"],
  // Issue #123: a drag. Its first step is saved at once, then four a second, and always the last one, also when the page goes away or into the tray.
  "save-drag": [...playing, "click button.nav::Mixer", "wait 400", `call (async () => { ${setRange} const el = document.querySelector('input[aria-label="Everything volume"]') ?? document.querySelector('.strip-fader input'), saves = [], put = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'freeseries') saves.push(JSON.parse(v).channels.main.volume); return put.call(this, k, v); }; window.plans = []; for (let i = 1; i <= 60; i++) { set(el, -i / 2); await wait(8); if (i === 1 && saves[0] !== 10 ** (-0.5 / 40)) throw new Error('the first step waits'); } const during = saves.length, plans = window.plans.length; await wait(400); Storage.prototype.setItem = put; if (during > 8 || saves.at(-1) !== 10 ** (-30 / 40)) throw new Error(\`\${during} saves, the last \${saves.at(-1)}\`); if (plans > 40 || Math.abs(window.plans.at(-1).channels[0].volume - 10 ** (-30 / 20)) > 1e-6) throw new Error(\`\${plans} plans, the last \${window.plans.at(-1).channels[0].volume}\`); })()`,
    `call (async () => { ${setRange} const el = document.querySelector('.strip-fader input'); set(el, -6); await wait(20); set(el, -20); await wait(20); location.reload(); })()`, "wait 1000", "see button.status::Playing on", "click button.nav::Mixer", "value .strip-fader input >> -20",
    hidden(true), `call (async () => { ${setRange} const el = document.querySelector('.strip-fader input'); for (const v of [-9, -12, -14]) { set(el, v); await wait(20); } const { volume } = JSON.parse(localStorage.freeseries).channels.main; if (volume !== 10 ** (-14 / 40)) throw new Error(\`saved \${volume}\`); })()`],
  // Issue #143: the Live bar and the legend, the same on every channel and the mic, and both kept over a restart. Silence and Freeze leave the picture.
  "graph-live": [...playing, `call ${liveSeed}`, "go /", "click button.nav::Everything", "see .graph-legend button::Headphone correction", "see .graph-legend button::Everything average", "wait 1500", analyser("drawn && paints >= 6"), "shot graph-live",
    "call window.silent = true", "wait 100", analyser("drawn && paints === 0"), "shot graph-live-silence", "call window.silent = false", "wait 100", analyser("drawn && paints >= 6"),
    "click .graph-live button::Freeze", "see .graph-live button[aria-pressed=true]", "wait 100", analyser("drawn && paints === 0"), "click .graph-live button::Reset max", "wait 100", analyser("drawn && paints === 0"), "shot graph-live-frozen", "click .graph-live button::Freeze", "wait 100", analyser("paints >= 6"),
    "click .graph-legend button::Everything average", "click .graph-legend button::Everything max", "wait 100", analyser("!drawn"), "click .graph-legend button::Everything average", "wait 100", analyser("drawn"),
    "click .graph-legend button::Headphone correction", "gone .curve-base", "click .graph-legend button::Your EQ", "gone .graph .curve", "gone .handle", "dblclick .graph .grid-zero", "gone .handle", "shot graph-live-hidden", "click .graph-legend button::Your EQ", "see .handle[aria-label=\"Band 4\"]", "gone .handle[aria-label=\"Band 5\"]",
    "click .graph-live button[role=radio]::10 s", "click .graph-live .switch", "gone .graph-live button", "gone .graph-legend button::average", "wait 300", analyser("!drawn && paints === 0"), "shot graph-live-off",
    "go /", "click button.nav::Everything", "see .graph-live .switch:not(:checked)", "gone .curve-base", "click .graph-live .switch", "see .graph-live button[aria-checked=true]::10 s", "see .graph-legend button[aria-pressed=false]::Everything max"],
  "graph-live-mic": [...micEq, "see .graph-legend button::Voice average", "gone .graph-legend button::Headphone correction", "wait 1500", analyser("drawn && paints >= 6"), "shot graph-live-mic"],
  // Issue #123: nothing to draw, nothing is painted, and the engine doesn't analyse for a page in the tray. It starts again by itself.
  analyser: ["go /?g535", "click button.link::Add", "click button.button-primary::Start", "see button.status::Playing on", "click button.nav::Everything", "wait 500", analyser("drawn && paints >= 6 && paints <= 15"), "shot analyser-playing",
    hidden(true), "wait 100", "call (() => { if (window.analysing) throw new Error('the engine still analyses for a hidden page'); })()", hidden(false), "wait 100", "call (() => { if (!window.analysing) throw new Error('not analysing'); })()",
    "call window.headset({ online: false })", "see button.status::Headset off", "wait 1500", analyser("drawn && paints === 0"), "shot analyser-stopped", "call window.headset({ online: true })", "see button.status::Back on", "wait 1500", analyser("drawn && paints >= 6")],
  // Issue #123: one failed look at the apps left its notice up for good.
  "apps-fail": [...playing, "click button.nav::Mixer", "call apps.fail(true)", "see .notice::The audio service", "shot apps-fail", "call apps.fail(false)", "gone .notice::The audio service"],
  // Issue #105: a headset Windows lists and won't open is named on its row, whether something else plays or nothing does.
  "output-stuck": ["go /?stuck", "click .group-below .row:has([title*=Arctis]) button.link", "click button.link::Add", "click button.button-primary::Start", "see button.status::Playing on", "click button.nav::Devices",
    "see .row-device:nth-child(1):not(.is-active) .device-problem::Doesn't work now", "see .row-device:nth-child(2).is-active", "gone .row-device:nth-child(2) .device-problem", "shot output-stuck",
    "click .row-device:nth-child(2) button[aria-label^=Remove]", "see button.status::Reconnecting", "see button.status::The device did not answer", "see .row-device:nth-child(1) .device-problem", "shot output-stuck-alone",
    "click .row-device:nth-child(1) button[aria-label^=Remove]", "gone .device-problem"],
  // No Stop or Refresh devices: the page finds what is plugged in and out by itself, every 5 s. The mock lists its devices by the URL.
  "device-plugged": [...playing, "click button.nav::Devices", "gone .page button::Stop", "gone .page button::Refresh devices", "gone .group-below .row-title::G535", "shot plug-before",
    "call history.replaceState(null, '', '/?g535')", "wait 5500", "click .group-below button.link::Add", "see .row-device .row-title::G535", "see .row-device:nth-child(3) .status-dot.is-online", "shot plug-in",
    "call history.replaceState(null, '', '/')", "wait 5500", "see .row-device:nth-child(3) .status-dot.is-offline", "shot plug-out",
    "click button.nav::Mic", "gone .group-below .row-title::G535", "call history.replaceState(null, '', '/?g535')", "wait 5500", "see .group-below .row-title::G535"],
  // Issue #39: every device row is 56 px, with presets or without; names are the model alone, the Windows name in the tooltip.
  "device-rows": ["go /?g535&media&chat", ...playing.slice(1), "click button.nav::Devices", "click .group-below button.link::Add", "click .group-below button.link::Add",
    "see button.status[title=\"Headset Earphone (Logitech G535 Gaming Headset)\"] .status-device::G535", "see [aria-label=Outputs] button[aria-label^=G535][title*=Logitech]",
    "see .row-device:nth-child(1) .row-title[title=\"Headset Earphone (Logitech G535 Gaming Headset)\"]::G535", "gone .row-device .row-title::Logitech",
    "see .row-device:nth-child(2) .row-title::Realtek Digital Output (Realtek Audio)", "see .row-device:nth-child(4) .row-title::Speakers (Realtek Audio)", "gone .preset-labels",
    "wait 300", `call ${loads({ main: "Footsteps", media: "Flat" })}`, "go /?g535&media&chat", "click button.nav::Devices", "see .preset-labels button[aria-label=\"G535 loads Game Footsteps on Game, Flat on Media\"]", "gone .preset-labels button > span::+", rowHeights, "see body[data-rows=\"56,56,56,56\"]", "shot rows",
    "click .preset-labels button", "see .preset-loads li::Game loads Game Footsteps", "shot rows-presets", "click .preset-loads button[aria-label=\"Remove Game Footsteps on Game\"]", "gone .preset-loads li::Game Footsteps", "see .preset-loads button:focus", "key Escape", "gone .preset-loads", "see .preset-labels button:focus",
    "key Enter", "click .preset-loads button::Remove", "gone .preset-labels", "see .row-device:nth-child(1) button:focus",
    "wait 300", `call ${loads({ main: "Footsteps for the big maps", media: "Late night with the door open", chat: "Voice clarity" })}`, "go /?g535&media&chat", "click button.nav::Devices", "see .preset-labels button > span::+", rowHeights, "see body[data-rows=\"56,56,56,56\"]", "shot rows-more",
    "click .preset-labels button", "see .preset-loads li::Chat loads Chat Voice clarity", "key Escape", "click .row button.link::Play here", "see .hint::You picked", "click button.follow-order", "gone .follow-order", "hover .tip-text::You listen on", "see .info-tip:popover-open::In your order of preference", "see .row-device button:focus",
    "click .group-below input[role=switch]", "see .hint::Only G535 plays", "click .preset-labels button", "shot rows-unused", "key Escape",
    "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live", "see .status-device::G535", rowHeights, "see body[data-rows=\"56,56\"]", "click .row button.link::Use this", "see .hint::Only Arctis Nova Pro Wireless is used", "shot rows-mic"],
  // Issue #40: the battery chip beside "Playing on", in the device rows, the Mixer and the flyout, in each of its states.
  battery: ["go /?g535&media&chat", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "wait 300", `call ${loads({ main: "Footsteps", media: "Flat" })}`,
    "go /?g535&media&chat&battery=72", "see button.status .battery.is-level:not(.is-low)::72 %", "see section[aria-label=Output] .battery::72 %", "shot battery-mixer", "click button.nav::Devices", "see .row-device:nth-child(1) .battery::72 %", "gone .row-device:nth-child(2) .battery", rowHeights, "see body[data-rows=\"56,56\"]", "gone button::Detect its features", "shot battery-devices",
    "go /?g535&media&chat&battery=18", "see button.status .battery.is-low[aria-label=\"G535, battery: 18 %, low\"]", "shot battery-low-mixer", "click button.nav::Mic", "see .row-device:nth-child(1) .battery.is-low::18 %", rowHeights, "see body[data-rows=\"56,56\"]", "shot battery-low-mic", "click button.nav::Devices", "see .row-device .battery.is-low", "shot battery-low",
    "go /?g535&media&chat&charging", "see button.status .battery.is-charging::Charging", "gone .battery::%", "shot battery-charging-mixer", "click button.nav::Devices", "see .row-device .battery.is-charging::Charging", "shot battery-charging",
    "click button.nav::Game", "click .toolbar-eq input", "see button.status::Playing, EQ off", "shot battery-charging-eq-off", "click .toolbar-eq input", "click button.nav::Devices",
    "call window.headset({ online: false })", "see button.status b::Realtek Digital", "gone button.status .battery", "see .row-device:nth-child(1) .battery.is-off::Off", "see .row-device:nth-child(2).is-active", "see [aria-label=Microphones] button[aria-label^=\"Arctis Nova Pro Wireless\"][aria-pressed=true]", rowHeights, "see body[data-rows=\"56,56\"]", "shot battery-off",
    "click button.nav::Mixer", "see .strip-out small::Realtek Digital", "gone .strip-out .battery", noG535, "shot battery-off-mixer",
    "call window.headset({ online: true, charging: false, battery: 0.72 })", "see button.status::Back on", "see button.status .battery::72 %", "shot battery-back", "wait 3500", "see button.status::Playing on"],
  // The owner's desk: the headset is the first output, but the camera is the first mic. Off moves the sound alone, and on brings it back;
  // with the headset first in both lists both move, and with switching off neither does.
  "headset-off": ["go /?g535", ...playing.slice(1), "click button.nav::Devices", "hover .tip-text::Switch outputs and microphones", "see .info-tip:popover-open::Also when a supported headset is switched off", "click button.nav::Mic", "click .group-below .row:has([title=\"Microphone (Brio 505)\"]) button.link", "click .group-below .row:has([title*=G535]) button.link", "click input[aria-label=\"Mic on\"]", "hover .tip-text::Switch outputs and microphones", "see .info-tip:popover-open::Also when a supported headset is switched off",
    "see .row-device:nth-child(1).is-active .row-title::Brio 505", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]",
    "call window.headset({ online: false })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "wait 1500", "see .row-device:nth-child(1).is-active .row-title::Brio 505", "see .row-device:nth-child(2) .battery.is-off", "see [aria-label=Microphones] button[aria-pressed=true][aria-label=\"Brio 505\"]", "shot headset-off-output-only",
    "call window.headset({ online: true })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]", "see [aria-label=Microphones] button[aria-pressed=true][aria-label=\"Brio 505\"]",
    "click button[aria-label^=Move][aria-label*=G535][aria-label$=up]", "see .row-device:nth-child(1).is-active .row-title::G535",
    "call window.headset({ online: false })", "see .row-device:nth-child(2).is-active .row-title::Brio 505", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "call window.headset({ online: true })", "see .row-device:nth-child(1).is-active .row-title::G535", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]",
    "click .group-below input[role=switch]", "call window.headset({ online: false })", "wait 1500", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]", "see [aria-label=Microphones] button[aria-pressed=true][aria-label^=G535]"],
  // Issue #102: settings with the mic's own switch off, from when it had one, and the headset's mic picked by hand. The mic follows the output anyway.
  "headset-off-mic": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click .group-below .row:has([title*=G535]) button.link", "click .group-below .row:has([title=\"Microphone (Brio 505)\"]) button.link", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live", "wait 300",
    "call (() => { const s = JSON.parse(localStorage.getItem('freeseries')); s.mic.autoSwitch = false; s.mic.chosen = s.mic.list[0].id; localStorage.setItem('freeseries', JSON.stringify(s)); })()", "go /?g535", "see [aria-label=Microphones].is-live button[aria-pressed=true][aria-label^=G535]",
    "call window.headset({ online: false })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "see [aria-label=Microphones].is-live button[aria-pressed=true][aria-label=\"Brio 505\"]", "click button.nav::Mic", "see .group-below input[role=switch]:checked", "shot headset-off-mic",
    "call window.headset({ online: true })", "see [aria-label=Microphones].is-live button[aria-pressed=true][aria-label^=G535]"],
  // Issue #117: the receiver of a headset that is off stops answering (sleep, a USB error). Neither the sound nor the mic goes back to it until it says it is on.
  "headset-off-lost": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click .group-below .row:has([title*=G535]) button.link", "click .group-below .row:has([title=\"Microphone (Brio 505)\"]) button.link", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live",
    "call window.headset({ online: false })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "see [aria-label=Microphones].is-live button[aria-pressed=true][aria-label=\"Brio 505\"]",
    "call window.headset({ connected: false, battery: null, charging: null })", "wait 1500", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=\"Realtek Digital\"]", "see [aria-label=Microphones].is-live button[aria-pressed=true][aria-label=\"Brio 505\"]", "click button.nav::Devices", "see .row-device:nth-child(1) .battery.is-off", "shot headset-off-lost",
    "call window.headset({ connected: true, online: true, battery: 0.72, charging: false })", "see [aria-label=Outputs] button[aria-pressed=true][aria-label^=G535]", "see [aria-label=Microphones].is-live button[aria-pressed=true][aria-label^=G535]"],
  // Issue #70: the agent's get_state names a switched-off headset, the Loud level and settings that can't be saved.
  "agent-state": ["go /?g535&battery=72", ...playing.slice(1), ...agentState, "see body[data-headsets=\"Logitech G535: 72 %\"][data-level=headroom][data-warning=undefined]",
    "call window.headset({ online: false })", "click button.nav::Settings", "call document.querySelector('[aria-label=\"Level, every channel\"]').scrollIntoView({ block: 'center' })", "pick select[aria-label=\"Level, every channel\"] >> Loud", "value select[aria-label=\"Level, every channel\"] >> loud", "shot settings-level", "wait 300", ...agentState, "see body[data-headsets=\"Logitech G535: Off\"][data-level=loud]",
    "call (() => { localStorage.clear(); localStorage.setItem('freeseries', '{'.repeat(3e6)); })()", "go /", "click .notice button::Dismiss", "wait 300", ...agentState, "see body[data-warning^=\"Nothing is being saved\"]"],
  // Issue #160: when an agent last used it and what it said its name is, over a restart and as time goes by, and the example prompts by mouse and keyboard.
  "agent-section": [...playing, "click button.nav::Settings", "call [...document.querySelectorAll('h2')].find((h) => h.textContent === 'AI agents').scrollIntoView()", "gone .hint .tip-text", "gone .row-title::Connect an AI agent",
    "click input[aria-label=\"Let an agent tune your sound\"]", "see .row-title small::Nobody has used it yet", "see .hint::Try: \"Make footsteps easier to hear in Tarkov.\"", "shot agent-unused",
    `call window.agent(JSON.stringify({ id: 0, method: "initialize", params: { clientInfo: { name: "claude-code", title: "Claude Code" } } }))`, "see .row-title small::Last used by Claude Code, just now",
    "wait 400", "call (() => { const s = JSON.parse(localStorage.getItem('freeseries')); s.agentUsed.at -= 119e3; localStorage.setItem('freeseries', JSON.stringify(s)); })()", "go /", "click button.nav::Settings",
    "call [...document.querySelectorAll('h2')].find((h) => h.textContent === 'AI agents').scrollIntoView()", "see .row-title small::Last used by Claude Code, ", "wait 8000", "see .row-title small::Last used by Claude Code, 2 min ago", "shot agent-used",
    "hover .hint .tip-text", "see .info-tip:popover-open li::Let me compare two presets blind and tell me which one I picked.", "see .info-tip:popover-open h3#agent-prompts::What to tell an agent", "see .info-tip:popover-open ul[aria-labelledby=agent-prompts] li:last-child::Or just: \"Use EarMixer to tune my sound.\"", "shot agent-tip", "hover h2::AI agents", "gone .info-tip:popover-open",
    "call document.querySelector('.hint .tip-text').focus()", "key Enter", "see .info-tip:popover-open li::Make everyone in Chat equally loud.", "shot agent-tip-key", "key Escape", "gone .info-tip:popover-open", "see .tip-text:focus",
    `call window.agent(JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "<b>" + "W".repeat(99) } } }))`, `see .row-title small::Last used by <b>${"W".repeat(37)}, just now`, "gone .row-title small b", "shot agent-long",
    `call window.agent(JSON.stringify({ id: 2, method: "initialize", params: { clientInfo: { name: "Other" } } }))`, "see .row-title small::Last used by Other, just now", `call window.agent(JSON.stringify({ id: 3, method: "tools/list" }))`, "see .row-title small::Last used just now"],
  // Issue #163: an explanation opens from its title by mouse and keyboard, never flips the switch beside it, and its text can be selected with the mouse.
  "explain-switch": [...playing, "click button.nav::Settings", "gone .hint::Starts in the tray", "see input[role=switch][aria-label=\"Start with Windows\"]:not(:checked)",
    "hover .tip-text::Start with Windows", "see .info-tip:popover-open::Starts in the tray", "inview .info-tip:popover-open", "hover h2::Startup", "gone .info-tip:popover-open",
    "click .tip-text::Start with Windows", "hover h2::Startup", "wait 400", "see .info-tip:popover-open::Starts in the tray", "see input[aria-label=\"Start with Windows\"]:not(:checked)", "click h2::Startup", "gone .info-tip:popover-open",
    "click .row:has([aria-label=\"Start with Windows\"]) .row-switch", "see input[aria-label=\"Start with Windows\"]:checked", "gone .info-tip:popover-open",
    // Tab goes from the title to its switch; Enter opens, and a second title closes the first.
    "call document.querySelector('.row-title .tip-text').focus()", "key Enter", "see .info-tip:popover-open::Starts in the tray", "see input[aria-label=\"Start with Windows\"]:checked", "key Tab", "see input[aria-label=\"Start with Windows\"]:focus", "key Tab", "see .tip-text:focus::Closing the window", "key Enter", "see .info-tip:popover-open::Quit ends EarMixer", "gone .info-tip:popover-open::Starts in the tray", "key Escape", "gone .info-tip:popover-open", "see .tip-text:focus::Closing the window",
    // The rule for new keys is on the page only while they are awaited.
    "gone .hint::Click a field", "click .key-field button", "see .hint::Click a field, then press Ctrl or Alt", "key Escape", "gone .hint::Click a field",
    "click input[aria-label=\"Let an agent tune your sound\"]", "hover .tip-text::Let an agent tune your sound", "see .info-tip:popover-open::It can't install anything", "inview .info-tip:popover-open", "shot explain-agent",
    "pick select[aria-label=\"Agent to connect\"] >> Other MCP client", "hover .tip-text::Connect an AI agent", "see .info-tip:popover-open::Choose your agent and copy.", "hover .info-tip:popover-open .row-selectable", "wait 500", "see .info-tip:popover-open::http://127.0.0.1:47630/mcp, with the token in the Authorization header", "inview .info-tip:popover-open", "shot explain-connect",
    "drag .info-tip:popover-open .row-selectable >> .row-switch:has([aria-label=\"Let an agent tune your sound\"])", "wait 400", "call document.body.dataset.selected = getSelection().toString().length > 5", "see body[data-selected=true]", "see .info-tip:popover-open::Local MCP server over HTTP", "see input[aria-label=\"Let an agent tune your sound\"]:checked",
    "dblclick .info-tip:popover-open .row-selectable::Local MCP", "call document.body.dataset.word = /^\\w+\\s?$/.test(getSelection().toString())", "see body[data-word=true]", "click h2::Audio device", "gone .info-tip:popover-open"],
  // Every explained title on every page: outside a label, described for a screen reader, and its explanation fits the smallest window.
  "explain-pages": ["go /", "size 860x600", ...headsetFirst.slice(1), ...["Everything", "Mic", "Devices", "Plugins", "Settings", "Troubleshoot"].flatMap((page) => [`click button.nav::${page}`, "wait 200", everyTip]),
    "click button.nav::Plugins", "hover .toolbar .tip-text", "see .info-tip:popover-open::A plugin appears by itself", "inview .info-tip:popover-open", "shot explain-plugins", "key Escape", "gone .info-tip:popover-open", "click .row-link::Arctis Nova Pro Wireless", "wait 200", everyTip, "see .hint::The dial needs a Chat channel",
    // In the preset menu Escape closes the explanation first and the menu second.
    "click button.nav::Everything", "click button.preset-trigger", unfold, everyTip, "click .popover .tip-text::On this device", "see .info-tip:popover-open::press Play here", "shot explain-preset-menu", "key Escape", "gone .info-tip:popover-open", "see .popover", "key Escape", "gone .popover"],
  // Issue #166: the last three texts. The ear test's stands on the page until there is a result.
  "explain-last": [...playing, "click button.nav::Mic", "gone h2 .tip-text", "click button.link::Add", "gone .hint::Add a second one", "hover h2 .tip-text::You talk into", "see .info-tip:popover-open::Add a second one to fall back on", "inview .info-tip:popover-open", "shot explain-mic-one", "key Escape", everyTip,
    "click button.link::Add", "hover h2 .tip-text::You talk into", "see .info-tip:popover-open::In your order of preference", "key Escape",
    "click button.nav::Troubleshoot", "click button::Check everything", "see button::Check again", "gone .hint::EarMixer can't see these", "call document.querySelector('.page').scrollTop = 1e6", "wait 200", "hover h2 .tip-text::In your game", "see .info-tip:popover-open::check them in the game's menu", "inview .info-tip:popover-open", "shot explain-game", "key Escape", everyTip,
    "click button.nav::Devices", "click .row:has(.row-title) button.link::Start", "see .hint::The headset plays two bursts of noise", "gone h2::About the test", "shot explain-ear-first", "click button::Start the test", "click .ear-answers button::Second was louder", "wait 100", ...Array(8).fill(["click .ear-answers button::About the same", "wait 100"]).flat(),
    "see h2::What it found", "gone .hint::The headset plays two bursts of noise", "see .hint::Everything else goes quiet", "call document.querySelector('.page').scrollTop = 1e6", "wait 200", "shot explain-ear-closed", "hover h2 .tip-text::About the test", "see .info-tip:popover-open::The headset plays two bursts of noise", "inview .info-tip:popover-open", "shot explain-ear", "key Escape", everyTip,
    "click button::Run again", "see .ear-question", "click button::Stop", "see h2::Last run", "see h2 .tip-text::About the test"],
  // Issue #175: a row's grey line is a state or a value. What describes opens from the title, and a state that comes or goes moves nothing, in the smallest window too.
  "explain-rows": [...micOn, "size 860x600", "gone .row small::Presets, corrections", ...["Use this, not Windows' slider", "Fans, keys and room hum", "Lower also sounds bigger", "From four short takes", "With all effects and EQ"].map((text) => `gone .page-mic small::${text}`),
    "click .tip-text::Remove background noise", "see .info-tip:popover-open::Fans, keys and room hum", "see section[aria-label=\"Remove background noise\"] input[role=switch]:checked", "shot explain-noise", "key Escape", "click .tip-text::Set it by your voice", "see .info-tip:popover-open::from four short takes", "gone .voice-setup", "key Escape", "hover .toolbar-title", everyTip,
    "see .effect-row input[type=range][aria-label=\"Mic volume\"]", "size 1040x700", "call document.querySelector('.page').scrollTop = 1e6", "wait 200", "shot explain-rows-mic",
    ...["1040x700", "860x600"].flatMap((size) => [`size ${size}`, "wait 100", stateMovesNothing]),
    "go /?media&chat", "click button.nav::Chat", "size 860x600", "wait 200", stateMovesNothing, "hover .toolbar-title", everyTip, "size 1040x700", "wait 200", "call document.querySelector('.eq').scrollTop = 1e6", "shot explain-rows-chat",
    "click button.nav::Settings", "hover .tip-text::All settings in one file", "see .info-tip:popover-open::Presets, corrections, app rules, devices and mic. For a new PC", "key Escape",
    // The display's three choices: the title explains, the rest of the row picks.
    "size 860x600", "go /", "click button.nav::Plugins", "click .row-link::Arctis Nova Pro Wireless", "see [role=radiogroup]", "gone .row-detail::Nothing, until you turn a knob", "call document.querySelector('[role=radiogroup]').scrollIntoView({ block: 'center' })",
    "click .tip-text::Dark", "see .info-tip:popover-open::Nothing, until you turn a knob", "see input[aria-label=Dark]:not(:checked)", "shot explain-display", "key Escape", "click .row:has(input[aria-label=Dark]) .row-switch", "see input[aria-label=Dark]:checked", "gone .info-tip:popover-open"],
  // Issue #172: the hint takes the state line's place for two seconds after the last copy, at the same height, also over a name of two lines.
  "agent-copy": ["go /", "click button.nav::Settings", "click input[aria-label=\"Let an agent tune your sound\"]", "call navigator.clipboard.writeText = async () => {}", "call document.querySelector('.copy-button').scrollIntoView({ block: 'center' })", "see .copy-lines [role=status]:empty", "shot agent-copy-before",
    ...["1040x700", "860x600"].flatMap((size) => [`size ${size}`, ...["Nobody has used it yet", "W"].flatMap((state) => [
      ...(state === "W" ? [`call window.agent(JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "W W".repeat(30) } } }))`, "wait 100"] : []),
      "call document.body.dataset.before = document.querySelector('.row:has(.copy-button)').getBoundingClientRect().height + ' ' + document.querySelector('.copy-button').offsetWidth", "click .copy-button", "see .copy-button::Copied", "see .copy-lines.is-copied [role=status]::Paste it into a terminal",
      "call (() => { const state = document.querySelector('.copy-lines > small'), now = document.querySelector('.row:has(.copy-button)').getBoundingClientRect().height + ' ' + document.querySelector('.copy-button').offsetWidth; if (getComputedStyle(state).visibility !== 'hidden') throw new Error('both lines show'); if (now !== document.body.dataset.before) throw new Error(document.body.dataset.before + ' became ' + now); })()", `shot agent-copy-${size}-${state[0]}`,
      "wait 1300", "click .copy-button", "wait 1000", "see .is-copied", "gone .is-copied", "see .copy-button::Copy command", "see .copy-lines [role=status]:empty"])])],
  // Issue #182: every agent has its own button text and hint, nothing in the row moves with either, the token is only in what is copied, and the choice stays.
  "agent-choice": ["go /", "click button.nav::Settings", "click input[aria-label=\"Let an agent tune your sound\"]", "value select[aria-label=\"Agent to connect\"] >> claude-code",
    "call navigator.clipboard.writeText = async (text) => { window.copied = text; }", "call document.querySelector('.agent-choice').scrollIntoView({ block: 'center' })",
    ...["1040x700", "860x600"].flatMap((size) => [`size ${size}`, "wait 100", "call window.boxes = () => ['.row:has(.agent-choice)', '.agent-choice', '.copy-button', '.hint-below:has(.tip-text)'].map((s) => { const b = document.querySelector(s).getBoundingClientRect(); return [b.x, b.y + document.querySelector('.agent-choice').closest('main, .page').scrollTop, b.width, b.height].map(Math.round).join(); }).join(' ')", "call document.body.dataset.before = window.boxes()",
      ...[["Claude Code", "command", "Paste it into a terminal", "claude mcp add "], ["ChatGPT desktop app", "settings", "Into %USERPROFILE%\\.codex\\config.toml", "[mcp_servers.earmixer]"], ["OpenAI Codex", "settings", "Into %USERPROFILE%\\.codex\\config.toml", "[mcp_servers.earmixer]"],
        ["Google Antigravity", "command", "Paste it into a terminal", "agy mcp add "], ["Cursor", "settings", "Into %USERPROFILE%\\.cursor\\mcp.json", "{"], ["VS Code (Copilot)", "settings", "Into %USERPROFILE%\\.copilot\\mcp-config.json", "{"], ["Other MCP client", "settings", "Into the MCP settings of your client", "{"]].flatMap(([name, kind, put, start], i) => [
        `pick .agent-choice >> ${name}`, "gone .is-copied", `see .copy-button::Copy ${kind}`, `shot agent-choice-${size}-${i}`, "click .copy-button", "see .copy-button::Copied", `see .copy-lines.is-copied [role=status]::${put}`,
        `call (() => { const now = window.boxes(), token = JSON.parse(localStorage.getItem('freeseries')).agentToken; if (now !== document.body.dataset.before) throw new Error(document.body.dataset.before + ' became ' + now); if (!token || !window.copied.startsWith(${JSON.stringify(start)}) || !window.copied.includes(token)) throw new Error('not the setup of this agent'); if (document.documentElement.outerHTML.includes(token)) throw new Error('the token is on the page'); const c = document.querySelector('.agent-choice'); if (c.scrollWidth > c.clientWidth) throw new Error('the name is cut'); })()`,
        `shot agent-copied-${size}-${i}`])]),
    "wait 400", "size 1040x700", "go /", "click button.nav::Settings", "value .agent-choice >> other", "call document.querySelector('.agent-choice').scrollIntoView({ block: 'center' })", "click .agent-choice", "wait 200", "shot agent-list"],
  // Issue #49: the level as a bar under the headset's icon wherever it stands, and a selected headset that is off isn't green.
  "battery-bar": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live",
    ...[[100, ""], [40, ""], [15, ", low"]].flatMap(([level, low]) => [
      `go /?g535&battery=${level}`, `see [aria-label=Outputs].is-live button[aria-label="G535, battery: ${level} %${low}"] .battery-bar${low ? ".is-low" : ":not(.is-low)"} i[style="width: ${level}%;"]`, `see [aria-label=Microphones].is-live button[aria-label="G535, battery: ${level} %${low}"] .battery-bar`,
      "click button.nav::Devices", "see .row-device:nth-child(1).is-active .battery-bar", "gone .row-device:nth-child(2) .battery-bar", `shot bar-${level}-devices`, "click button.nav::Mic", "see .row-device:nth-child(1).is-active .battery-bar", "gone .row-device:nth-child(2) .battery-bar", `shot bar-${level}-mic`,
      ...["flyout", "widget"].flatMap((window) => [`go /?${window}&g535&battery=${level}`, ...["Output", "Mic"].map((row) => `see [aria-label=${row}] .quick-tile[aria-pressed=true][aria-label$="Battery: ${level} %${low}"] .battery-bar`), `shot bar-${level}-${window}`])]),
    "go /?g535&charging", "see [aria-label=Outputs] button[aria-label=\"G535, battery: Charging\"] .battery-bar.is-charging svg", "see [aria-label=Microphones] .battery-bar.is-charging svg", "gone .battery-bar i", "click button.nav::Devices", "see .row-device .battery-bar.is-charging", "shot bar-charging-devices",
    "go /?flyout&g535&charging", "see [aria-label=Output] .battery-bar.is-charging", "see [aria-label=Mic] [aria-pressed=true] .battery-bar.is-charging", "see [aria-label=Output] [aria-pressed=true]", "gone .battery-bar i", "shot bar-charging-flyout"],
  "headset-off-selected": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live", "click .group-below input[role=switch]", "click button.nav::Devices", "see .group-below input[role=switch]:not(:checked)", "see .row-device:nth-child(1).is-active",
    "call window.headset({ online: false })", "see .status-block:nth-of-type(1) button.status::Headset off", "see .status-block:nth-of-type(2) button.status::Headset off", "gone button.status::Mic live", "gone .rail.is-live", "gone .status .status-dot.is-running", "see [aria-label=Outputs] button[aria-pressed=true][aria-label=\"G535 is switched off\"]", "gone .battery-bar",
    "gone .row.is-active", "see .row-device:nth-child(1).is-selected .badge::Headset off", rowHeights, "see body[data-rows=\"56,56\"]", "shot off-selected-devices", "click button.nav::Mic", "gone .row.is-active", "see .row-device:nth-child(1).is-selected .badge::Headset off", "see .toolbar-switch::Headset off", "shot off-selected-mic", "gone button.status .battery", "click button.nav::Mixer", "see .strip-out .strip-plate span::Headset off", "gone .strip-out .battery", "shot off-selected-mixer",
    ...["flyout", "widget"].flatMap((window) => [`go /?${window}&g535&away`, "see [aria-label=Output] .quick-tile.is-selected[aria-label=\"G535 (offline). Headset off\"]", "see [aria-label=Mic] .quick-tile.is-selected[aria-label=\"G535 (offline). Headset off\"]", "gone [aria-pressed=true]", "gone .is-fault", "see .quick-mic:not(.is-live, .is-off)::Headset off", `shot off-selected-${window}`]),
    "go /?g535", "see .rail.is-live[aria-label=Outputs]", "see button.status::Mic live", "call window.headset({ online: false })", "see button.status::Headset off", "call window.headset({ online: true })", "see button.status::Back on", "see [aria-label=Microphones].is-live"],
  "battery-flyout": ["go /?g535", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live",
    "go /?flyout&g535&battery=72", "see [aria-label=Output] .quick-label .battery::72 %", "see .quick-tile[title=\"Headset Earphone (Logitech G535 Gaming Headset). Active. Battery: 72 %\"]", "gone [aria-label=Mic] .battery", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout",
    "go /?flyout&g535&battery=18", "see .quick .battery.is-low::18 %", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout-low", "go /?flyout&g535&charging", "see .quick .battery.is-charging", "see .quick-tile[title*=\"Battery: Charging\"]", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout-charging",
    "go /?flyout&g535&away", "see [aria-label=Output] .quick-tile[aria-label=\"G535 (offline)\"]:disabled", "gone .quick .battery", "see [aria-label=Output] [aria-pressed=true]", "see [aria-label=Mic] [aria-pressed=true]", "shot battery-flyout-off"],
  // A headset with a table but nothing to set.
  "battery-plugin": ["go /?g535&battery=72", ...playing.slice(1), "click button.nav::Plugins", "click .row-link::Logitech G535", "see .hint::Connected, battery 72%", "hover h2 .tip-text::Logitech G535", "see .info-tip:popover-open::so the sound can move to your next device", "gone h2::Controls", "gone h2::Display", "gone .row .tip-text::Windows notification", "shot battery-plugin"],
  // Issue #82: the levels Windows notifies at, per headset: each once, kept over a restart, none when none is ticked.
  "battery-alerts": ["go /?g535&battery=72", ...playing.slice(1), "click button.nav::Plugins", "click .row-link::Logitech G535", "see .alert-levels label:nth-child(1) input:checked", "see .alert-levels label:nth-child(2) input:not(:checked)", "see .alert-levels label:nth-child(3) input:not(:checked)",
    "click .alert-levels label:nth-child(2)", "click .alert-levels label:nth-child(3) input", "see .alert-levels label:nth-child(2) input:checked", "see .alert-levels label:nth-child(3) input:checked", "shot battery-alerts",
    "call window.headset({ battery: 0.2 })", "see .battery.is-low::20 %", "call window.headset({ battery: 0.1 })", "see .battery.is-low::10 %", "call window.headset({ battery: 0.11 })", "see .battery.is-low::11 %", "call window.headset({ battery: 0.09 })", "see .battery.is-low::9 %",
    "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 20 % left.|G535 has 10 % left.\"]",
    "go /?g535&battery=4", "see .battery.is-low::4 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 4 % left.\"]",
    "go /?battery=13", "click button.nav::Plugins", "click .row-link::Arctis Nova Pro Wireless", "see .alert-levels label:nth-child(2) input:not(:checked)", "hover .tip-text::Windows notification", "see .info-tip:popover-open::warn together at", "shot battery-alerts-steps",
    "click .alert-levels label:nth-child(1)", "see .alert-levels label:nth-child(1) input:not(:checked)", "call window.headset({ battery: 0.75 })", "see .hint::battery 75%", "call window.headset({ battery: 0 })", "see .hint::battery 0%", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"Arctis Nova Pro has 13 % left.\"]"],
  // One notification at 20 % for a headset with a table too, not again after a restart, and none for one that is off.
  "battery-told": ["go /?g535&battery=21", ...playing.slice(1), "call window.headset({ battery: 0.2 })", "see .battery.is-low::20 %", "call window.headset({ battery: 0.22 })", "call window.headset({ battery: 0.19 })", "see .battery.is-low::19 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 20 % left.\"]",
    "go /?g535&battery=15", "see .battery.is-low::15 %", "call document.body.dataset.told = String(window.notified)", "see body[data-told=undefined]", "call window.headset({ battery: null, charging: true })", "see .battery.is-charging", "call window.headset({ online: false, charging: false, battery: 0 })", "see button.status b::Realtek Digital", "gone button.status .battery", "call document.body.dataset.told = String(window.notified)", "see body[data-told=undefined]",
    "call window.headset({ online: true, battery: 0.18 })", "see .battery.is-low::18 %", "call document.body.dataset.told = window.notified.join('|')", "see body[data-told=\"G535 has 18 % left.\"]"],
  // Issue #3: a device's icon in the sidebar switches to it in one click; the page stays and the order of the icons doesn't change.
  "rail-output": [...playing, "see h2.toolbar-title::Mixer", "see [aria-label=Outputs] button:first-child[aria-label=\"Odyssey G65B\"][aria-pressed=true]",
    "click [aria-label=Outputs] button[aria-label=\"Realtek Audio\"]", "see button.status::Realtek Audio", "see [aria-label=Outputs] button[aria-label=\"Realtek Audio\"][aria-pressed=true]",
    "see [aria-label=Outputs] button:first-child[aria-label=\"Odyssey G65B\"]", "see h2.toolbar-title::Mixer", "shot rail-output"],
  "rail-mic": [...playing, "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see button.status::Mic live",
    "click button.nav::Mixer", "click [aria-label=Microphones] button[aria-label=\"Realtek Audio\"]", "see .status b::Realtek Audio",
    "see [aria-label=Microphones] button:first-child[aria-label^=\"Arctis Nova Pro Wireless\"]", "see h2.toolbar-title::Mixer", "shot rail-mic"],
  "device-icon": [...playing, "click button.nav::Devices", "click button[aria-label^=\"Change the icon of Odyssey\"]", "see .icon-grid button[aria-pressed=true][aria-label=\"Monitor or TV\"]", "key Escape", "gone .icon-grid",
    "see button[aria-label^=\"Change the icon of Odyssey\"]:focus", "click button[aria-label^=\"Change the icon of Realtek\"]", "shot device-icon-grid", "click .icon-grid button[aria-label=Laptop]", "gone .icon-grid",
    "see [aria-label=Outputs] button[aria-label=\"Realtek Audio\"][data-icon=laptop]", "go /", "see [aria-label=Outputs] button[aria-label=\"Realtek Audio\"][data-icon=laptop]"],
  // ?many: three more outputs, six in all. Without it they are offline.
  "rail-more": ["go /?many", "click button.link::Add", "click button.link::Add", "click button.link::Add", "click button.link::Add", "click button.link::Add", "click button.link::Add",
    "click button.button-primary::Start", "see button.status::Playing on", "see [aria-label=Outputs] button::+3", "click [aria-label=Outputs] button::+3", "see .rail-list button[aria-pressed=true]::Odyssey G65B", "shot rail-more",
    "click .rail-list button::Samsung HW-Q60", "gone .rail-list", "see [aria-label=Outputs] button:focus::+3", "see button.status::Samsung HW-Q60", "see [aria-label=Outputs] button:nth-child(3)[aria-pressed=true][aria-label=\"Samsung HW-Q60\"]",
    "go /", "see [aria-label=Outputs] button[aria-label=\"Samsung HW-Q60\"]:disabled", "click [aria-label=Outputs] button::+3", "see .rail-list button:disabled::AirPods Pro", "shot rail-offline", "key Escape", "gone .rail-list",
    "click [aria-label=Outputs] button::+3", "click .rail-list button::Order and icons", "see h2.toolbar-title::Devices"],
  // Issue #7: Reset puts a compressor's numbers back, leaves it on and leaves every other channel alone. It is there only while one is changed, and nothing below it moves.
  "reset-channel": ["go /?media&chat", ...playing.slice(1), "click button.nav::Chat", "click .effect input[role=switch]", "click .effect > .effect-sliders label:nth-child(1) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(1) output::55 %",
    "click button.nav::Game", "click .effect input[role=switch]", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "call document.body.dataset.top = Math.round(document.querySelector('.effect-sliders').getBoundingClientRect().top - document.querySelector('.effect').getBoundingClientRect().top)", "shot reset-channel-default",
    "click .effect > .effect-sliders label:nth-child(2) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(2) output::+5.5 dB", "see button[aria-label=\"Reset Loudness equalization (compressor)\"][title=\"Reset to default\"]", "call document.body.dataset.same = document.body.dataset.top === String(Math.round(document.querySelector('.effect-sliders').getBoundingClientRect().top - document.querySelector('.effect').getBoundingClientRect().top))", "see body[data-same=true]", "shot reset-channel-changed", "hover button[aria-label=\"Reset Loudness equalization (compressor)\"]", "shot reset-channel-hover",
    "call document.querySelector('.effect-head .tip-text').focus()", "key Tab", "see button[aria-label=\"Reset Loudness equalization (compressor)\"]:focus-visible", "shot reset-channel-focus", "key Enter", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "see .effect > .effect-sliders label:nth-child(1) output::50 %", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see .effect input[role=switch]:checked", "see .effect input:focus",
    "click button.nav::Chat", "see .effect > .effect-sliders label:nth-child(1) output::55 %", "go /?media&chat", "click button.nav::Game", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "click .effect input[role=switch]", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "shot reset-channel-off"],
  "reset-mic": [...micOn, "click section[aria-label=Pitch] input[role=switch]", "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]",
    "click section[aria-label=Pitch] input[type=range]", "key ArrowRight", "see section[aria-label=Pitch] output::5 higher", "gone section[aria-label=Pitch] button:not(.tip-text)", "dblclick section[aria-label=Pitch] input[type=range]", "see section[aria-label=Pitch] output::50 lower", "see section[aria-label=Pitch] input[role=switch]:checked",
    "click section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) input", "key End", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+10.0 dB", "shot reset-mic-changed",
    "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+5.0 dB", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]:checked",
    "see section[aria-label=\"Mic volume\"] output::Normal", "go /", "click button.nav::Mic", "see section[aria-label=Pitch] output::50 lower", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+5.0 dB"],
  // Issue #8: Reaction and Recovery wait in a closed "Advanced", which says "(changed)" once one is moved, stays open while it is, and Reset puts it back.
  "advanced-channel": ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "click .effect input[role=switch]", "see .effect-advanced:not([open])", "see .effect-advanced summary::Advanced",
    "gone .effect-advanced summary::(changed)", "click .effect-advanced summary", "click .effect-advanced label:nth-child(3) input", "key End", "see .effect-advanced label:nth-child(3) output::100 ms",
    "see .effect-advanced[open] summary::Advanced (changed)", "inview .effect-advanced", "shot advanced-channel", "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "gone .effect-advanced summary::(changed)", "see .effect-advanced label:nth-child(3) output::5 ms"],
  "advanced-mic": [...micOn, "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "see .effect-advanced:not([open])", "click .effect-advanced summary", "click .effect-advanced label:nth-child(3) input", "key End",
    "see .effect-advanced label:nth-child(3) output::100 ms", "see .effect-advanced[open] summary::Advanced (changed)", "inview .effect-advanced summary", "shot advanced-mic", "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "gone .effect-advanced summary::(changed)"],
  // Issue #9: the Mic page is one column; every panel has the same edges, and the three one-row sliders start and end in the same place, measured.
  // Switching Pitch on doesn't move the panel.
  "mic-column": [...micOn, "call document.body.dataset.top = String(document.querySelector('section[aria-label=Pitch]').getBoundingClientRect().top + document.querySelector('.page').scrollTop)", "click section[aria-label=Pitch] input[role=switch]", "see section[aria-label=Pitch] output::50 lower", "call document.body.dataset.stayed = String(Math.abs(Number(document.body.dataset.top) - document.querySelector('section[aria-label=Pitch]').getBoundingClientRect().top - document.querySelector('.page').scrollTop) < 1)", "see body[data-stayed=true]",
    "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "click section[aria-label=\"Loudness equalization (compressor)\"] .effect-advanced summary", "call (() => { const page = document.querySelector('.page'); const box = (e) => e.getBoundingClientRect(); const same = (rs) => rs.every((r) => Math.abs(r.left - rs[0].left) < 1 && Math.abs(r.right - rs[0].right) < 1); const panels = [...page.querySelectorAll(':scope > .group, .mic-test, .eq-card, .effect-row, .effect')].map(box); const bars = [...page.querySelectorAll('.effect-row input[type=range]')].map(box); document.body.dataset.aligned = panels.length >= 7 && bars.length === 3 && same(panels) && same(bars) ? 'yes' : JSON.stringify({ panels: panels.map((r) => [r.left, r.right]), bars: bars.map((r) => [r.left, r.right]) }); })()", "see body[data-aligned=yes]", "shot mic-column"],
  // Issue #11: "Test mic" plays your voice back; it stops on leaving the page and after a reload, and stays in view under the toolbar, measured, at the Mic EQ.
  "mic-test": [...micOn, "see section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Mic test\"] small::On Odyssey G65B", "shot mic-test-ready", "click section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Mic test\"] button::Stop testing",
    "see .mic-test.is-testing small::On Odyssey G65B", "shot mic-test-on", "call (() => { const page = document.querySelector('.page'); page.scrollTop = page.scrollHeight; const bar = document.querySelector('.toolbar').getBoundingClientRect(); const row = document.querySelector('.mic-test').getBoundingClientRect(); const dock = document.querySelector('.mic-test-dock').getBoundingClientRect(); document.body.dataset.stuck = row.top >= bar.bottom - 0.5 && row.bottom <= innerHeight && dock.top <= bar.bottom + 0.5 && page.scrollTop > 300 ? 'yes' : JSON.stringify({ bar: bar.bottom, row: [row.top, row.bottom], dock: dock.top, scroll: page.scrollTop }); })()", "see body[data-stuck=yes]", "shot mic-test-stuck",
    "click section[aria-label=\"Mic test\"] button::Stop testing", "see section[aria-label=\"Mic test\"] button::Test mic", "click section[aria-label=\"Mic test\"] button::Test mic", "click button.nav::Mixer", "click button.nav::Mic", "see section[aria-label=\"Mic test\"] button::Test mic",
    "click section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Mic test\"] button::Stop testing", "go /", "click button.nav::Mic", "see section[aria-label=\"Mic test\"] button::Test mic",
    "click input[aria-label=\"Mic on\"]", "see section[aria-label=\"Mic test\"] button:disabled::Test mic", "see section[aria-label=\"Mic test\"] small::Switch the mic on first", "shot mic-test-off"],
  "mic-test-nooutput": ["go /", "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see section[aria-label=\"Mic test\"] button:disabled::Test mic", "see section[aria-label=\"Mic test\"] small::Add your headphones in Devices first", "shot mic-test-nooutput"],
  "mic-nocable": ["go /?nocable", "click button.nav::Mic", "see button::Install it in Setup", "see .hint::www.vb-cable.com", "see button::Donate", "gone .toolbar-switch", "shot mic-nocable",
    "click button::Install it in Setup", "see .step button::Install VB-CABLE"],
  // Issue #22: "Soften loud sounds" moves Sensitivity and Ratio together; a hand-set pair reads "Custom" and Advanced says "(changed)"; Reset puts all back.
  // The title's explanation opens on hover, on a click (without switching the card) and from the keyboard, and its numbers follow the sliders.
  "loudness-channel": ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "hover .effect-head .tip-text", "see .info-tip::Quiet sounds easier to hear, loud ones softer. Boost then", "see .info-tip output::0 dB", "hover .effect-state", "gone .info-tip",
    "click .effect input[role=switch]", "see .effect > .effect-sliders label:nth-child(1) output::50 %", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "gone .effect > .effect-sliders small", "click .effect-advanced summary",
    "see .effect-advanced label:nth-child(1) output::24 dB", "see .effect-advanced label:nth-child(2) output::2.5:1", "gone .effect-advanced summary::(changed)",
    "click .effect > .effect-sliders label:nth-child(1) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(1) output::55 %", "see .effect-advanced label:nth-child(1) output::25 dB", "see .effect-advanced label:nth-child(2) output::2.7:1", "see .effect > .effect-sliders label:nth-child(2) output::+5.0 dB", "see .effect-advanced label:nth-child(3) output::5 ms",
    "click .effect-advanced label:nth-child(2) input", "key ArrowRight", "see .effect > .effect-sliders label:nth-child(1) output::Custom", "see .effect-advanced summary::Advanced (changed)", "inview .effect-advanced", "shot loudness-custom",
    "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see .effect > .effect-sliders label:nth-child(1) output::50 %", "see .effect-advanced label:nth-child(2) output::2.5:1", "gone .effect-advanced summary::(changed)", "see .effect input[role=switch]:checked",
    "click .effect-head .tip-text", "see .info-tip output::+5 dB", "see .info-tip output::−6 dB", "see .effect input[role=switch]:checked", "inview .info-tip", "shot loudness-explainer",
    "call document.querySelector('.effect > .effect-sliders label:nth-child(2) input').focus()", "key ArrowRight", "see .info-tip output::+6 dB", "see .info-tip output::−5 dB", "click .effect-state", "gone .info-tip", "see .effect input[role=switch]:not(:checked)",
    "call document.querySelector('.effect-head .tip-text').focus()", "key Enter", "see .info-tip output::0 dB", "key Escape", "gone .info-tip", "see .effect-head .tip-text:focus"],
  "loudness-mic": [...micOn, "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1)::Soften loud sounds", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::50 %", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(2) output::+5.0 dB",
    "gone section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) small", "see section[aria-label=\"Loudness equalization (compressor)\"] small::Now ", "click .effect-advanced summary", "see .effect-advanced label:nth-child(1)::Sensitivity", "see .effect-advanced label:nth-child(2) output::2.5:1",
    "click section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) input", "key ArrowLeft", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::45 %", "see .effect-advanced label:nth-child(1) output::23 dB", "see .effect-advanced label:nth-child(2) output::2.4:1",
    "click .effect-advanced label:nth-child(1) input", "key ArrowRight", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::Custom", "see .effect-advanced summary::Advanced (changed)", "shot loudness-mic-custom",
    "click button[aria-label=\"Reset Loudness equalization (compressor)\"]", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::50 %", "gone .effect-advanced summary::(changed)", "see section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]:checked",
    "call document.querySelector('section[aria-label=\"Loudness equalization (compressor)\"] .effect-head .tip-text').focus()", "key Enter", "see .info-tip::Quiet voice easier to hear, loud voice softer. Boost then", "see .info-tip li::Whisper", "see .info-tip output::+5 dB", "see .info-tip output::−6 dB", "inview .info-tip", "shot loudness-mic-explainer", "key Escape", "gone .info-tip",
    // Escape closes the explainer and only the explainer: the voice setup stays until a second Escape.
    "click button::Tune to my voice", "see .voice-setup::Stay silent", "gone button[aria-label=\"Reset Loudness equalization (compressor)\"]", "click section[aria-label=\"Loudness equalization (compressor)\"] .effect-head .tip-text", "see .info-tip", "key Escape", "gone .info-tip", "see .voice-setup::Stay silent", "key Escape", "gone .voice-setup", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::50 %"],
  // Undo after the four takes brings back what the slider said before; Keep is in mic-setup.
  "mic-setup-undo": [...micOn, "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "click section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) input", "key ArrowRight", "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::55 %", "click button::Tune to my voice",
    "call window.mockVoice(-80)", "click .voice-setup button::Start", "wait 3300",
    "call window.mockVoice(-45)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-12)", "click .voice-setup button::Go", "wait 6300",
    "call window.mockVoice(-25)", "click .voice-setup button::Go", "wait 4300", "see .voice-setup output::Your voice", "inview .voice-setup button::Undo", "shot mic-setup-undo", "click .voice-setup button::Undo", "gone .voice-setup",
    "see section[aria-label=\"Loudness equalization (compressor)\"] > .effect-sliders label:nth-child(1) output::55 %", "see section[aria-label=\"Mic volume\"] output::Normal"],
  // Issues #20 and #92: Chat's own noise removal with its switch, Off by default, between its EQ and its compressor; it belongs to the channel, so a
  // restart, a preset and EQ off leave it; Game and Media have none; a Chat device not at 48 kHz shows Off and keeps the value.
  "chat-noise": ["go /?media&chat", ...playing.slice(1), "click button.nav::Chat", "see section[aria-label=\"Remove background noise\"] output::Off", "see .effect-row + .effect",
    "gone .effect-row small:not(:empty)", "hover .effect-row .tip-text", "see .info-tip:popover-open::Can also dull music and stream sound", "key Escape", `call document.body.dataset.noise = String(window.plan.channels.find((c) => c.id === "chat").noiseRemoval)`, "see body[data-noise=\"0\"]", "inview .effect-row", "shot chat-noise-off",
    "see .effect-row input[type=range]:disabled", "click .effect-row input[role=switch]", "see .effect-row output::100 %", "click .effect-row input[type=range]", "key Home", "see .effect-row output::5 %", "key ArrowRight", "key ArrowRight", "key ArrowRight", "key ArrowRight", "see .effect-row output::25 %", "inview .effect-row", "shot chat-noise-on", "wait 300",
    `call document.body.dataset.noise = String(window.plan.channels.find((c) => c.id === "chat").noiseRemoval)`, "see body[data-noise=\"0.25\"]",
    `call document.body.dataset.games = window.plan.channels.filter((c) => c.id !== "chat").map((c) => c.noiseRemoval).join()`, "see body[data-games=\"0,0\"]",
    "click .effect-row input[role=switch]", "see .effect-row output::Off", "see .effect-row input[type=range]:disabled", "inview .effect-row", "shot chat-noise-kept", "wait 300",
    `call document.body.dataset.noise = String(window.plan.channels.find((c) => c.id === "chat").noiseRemoval)`, "see body[data-noise=\"0\"]",
    "go /?media&chat", "click button.nav::Chat", "see .effect-row output::Off", "click .effect-row input[role=switch]", "see .effect-row output::25 %", "wait 300",
    "go /?media&chat", "click button.nav::Chat", "see .effect-row output::25 %",
    "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Game Footsteps\"]", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "see .effect-row output::25 %",
    "click button.preset-trigger", "click button.preset-row::Flat", "see .preset-pick[aria-pressed=true]::Flat", "see .effect-row output::25 %",
    "click .toolbar-eq input", "see button.status::Playing, EQ off", "see .effect-row output::25 %", "click .toolbar-eq input",
    "click button.nav::Game", "see .effect", "gone .effect-row", "click button.nav::Media", "see .effect", "gone .effect-row",
    "go /?media&chat44", "click button.nav::Chat", "see .effect-row input[type=range]:disabled", "see .effect-row input[role=switch]:disabled", "see .effect-row output::Off", "see .effect-row small::Needs EarMixer Chat at 48 kHz in Windows", "inview .effect-row", "shot chat-noise-44k",
    "go /?media&chat", "click button.nav::Chat", "see .effect-row output::25 %",
    `call document.querySelector(".effect-row input").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }))`, "see .effect-row output::100 %"],
  // Issue #135: the demo sounds. `window.demo` is what the engine would play; every file is really decoded here. It stops on leaving the page, on closing to the tray and with the audio.
  "demo-channel": ["go /?media&chat", ...playing.slice(1), "click button.nav::Game", "inview section[aria-label=\"Demo sound\"]", "see section[aria-label=\"Demo sound\"] small:empty", "see .eq-notice + .demo-row + .effect", "shot demo-ready",
    ...[["Game", "main", ["Firefight", "Footsteps", "Explosion"]], ["Media", "media", ["Music", "Film", "Podcast"]], ["Chat", "chat", ["Quiet", "Loud", "Mixed loudness", "Noisy (traffic)"]]].flatMap(([label, key, sounds]) => [`click button.nav::${label}`, "click section[aria-label=\"Demo sound\"] button::Play", "see section[aria-label=\"Demo sound\"] button::Stop", "see section[aria-label=\"Demo sound\"] small::In place of the live sound",
      ...sounds.flatMap((sound) => ["call document.body.dataset.demo = ''", "call window.demo = null", `pick section[aria-label=\"Demo sound\"] select >> ${sound}`, "click section[aria-label=\"Demo sound\"] button::Stop", "click section[aria-label=\"Demo sound\"] button::Play", "wait 400", `call document.body.dataset.demo = window.demo?.channel === '${key}' && window.demo.length > 5 && window.demo.length < 10 && window.demo.peak > 0.01 ? 'yes' : JSON.stringify(window.demo)`, "see body[data-demo=yes]"]), `shot demo-${key}`]),
    "see .demo-row + .effect-row", // Chat's noise removal under it
    "click button.nav::Game", "see section[aria-label=\"Demo sound\"] button::Play", "call document.body.dataset.demo = String(window.demo)", "see body[data-demo=null]", // another channel's page
    "click section[aria-label=\"Demo sound\"] button::Play", "wait 300", "click button.nav::Mixer", "wait 100", "call document.body.dataset.demo = String(window.demo)", "see body[data-demo=null]", "click button.nav::Game", "see section[aria-label=\"Demo sound\"] button::Play",
    "click section[aria-label=\"Demo sound\"] button::Play", "see section[aria-label=\"Demo sound\"] button::Stop", "wait 300", "call window.dispatchEvent(new Event('mock-hidden'))", "see section[aria-label=\"Demo sound\"] button::Play", "wait 100", "call document.body.dataset.demo = String(window.demo)", "see body[data-demo=null]",
    "click section[aria-label=\"Demo sound\"] button::Play", "click section[aria-label=\"Demo sound\"] button::Stop", "wait 400", "call document.body.dataset.demo = String(window.demo)", "see body[data-demo=null]", // stopped before it was loaded
    "call window.fetch = async () => new Response('not a sound')", "click section[aria-label=\"Demo sound\"] button::Play", "see section[aria-label=\"Demo sound\"] small::Couldn't play it", "see section[aria-label=\"Demo sound\"] button::Play", "shot demo-broken"],
  "demo-stopped": ["go /", "click button.link::Add", "click button.nav::Everything", "see section[aria-label=\"Demo sound\"] button:disabled::Play", "see section[aria-label=\"Demo sound\"] small::Start audio in Devices first", "inview section[aria-label=\"Demo sound\"]", "shot demo-stopped"],
  "demo-mic": [...micOn, "click section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Mic test\"] button::Stop testing", "see .eq + .effect-row[aria-label=\"Mic volume\"]", "click section[aria-label=\"Demo sound\"] button::Play", "see section[aria-label=\"Demo sound\"] button::Stop", "see section[aria-label=\"Mic test\"] button::Test mic", "wait 400",
    "call document.body.dataset.demo = window.demo?.channel + ' ' + window.demo?.output", "see body[data-demo^=\"mic wasapi:\"]", "call document.querySelector('.page').scrollTop = 1e6", "wait 200", "inview section[aria-label=\"Demo sound\"]", "shot demo-mic",
    "click section[aria-label=\"Mic test\"] button::Test mic", "see section[aria-label=\"Demo sound\"] button::Play", "click section[aria-label=\"Mic test\"] button::Stop testing",
    // Without the mic too, and then the voice setup still waits for it.
    "click input[aria-label=\"Mic on\"]", "click section[aria-label=\"Demo sound\"] button::Play", "click section[aria-label=\"Loudness equalization (compressor)\"] input[role=switch]", "see section[aria-label=\"Loudness equalization (compressor)\"] .effect-state::Now", "see button:disabled::Tune to my voice", "call document.querySelector('.page').scrollTop = 1e6", "wait 200", "inview button::Tune to my voice", "shot demo-mic-off",
    "click button.nav::Devices", "wait 100", "call document.body.dataset.demo = String(window.demo)", "see body[data-demo=null]"],
  // Issue #92: Chat's settings from before the switch. A strength is on, 0 is off and switches on at full strength.
  "chat-noise-migrate": ["go /?media&chat", ...playing.slice(1), ...[0.4, 0].flatMap((strength) => [
    `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.channels.chat = { volume: 1, muted: false, presetName: "Flat", preset: { preampDb: 0, bands: [] }, noiseRemoval: ${strength} }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`,
    "go /?media&chat", "click button.nav::Chat", `see .effect-row output::${strength ? "40 %" : "Off"}`]), "click .effect-row input[role=switch]", "see .effect-row output::100 %"],
  // A wide window doesn't stretch a page, it centres it. A channel: 720 px, the graph 360 px, as much space left as right, the toolbar's controls ending with it, the window buttons in the corner. The Mixer: 986 px.
  "wide-window": ["go /?media&chat", ...playing.slice(1), ...fiveBands("/?media&chat"), "click button.nav::Chat", "see .eq-card",
    "call Object.assign(document.querySelector('.window').style, { width: '1900px', height: '1000px' })", "wait 300",
    `call document.body.dataset.wide = (() => { const at = (s) => document.querySelector(s).getBoundingClientRect(); const right = Math.round(at(".eq-card").right); return [at(".eq-card").width, at(".graph").height, at(".eq-card").left - at(".main").left - at(".main").right + at(".eq-card").right, Math.round(at(".toolbar-eq").right) - right, Math.round(at(".window-controls").right)].join(); })()`,
    "see body[data-wide=\"720,360,0,0,1900\"]",
    // Five bands fit in the column without scrolling sideways.
    "click button.preset-trigger", "click button.preset-row::Five bands", "click .eq-advanced summary", "see .bands-scroll th:nth-child(6)",
    "call document.body.dataset.fits = (() => { const b = document.querySelector('.bands-scroll'); return b.clientWidth > 0 && b.scrollWidth <= b.clientWidth; })()", "see body[data-fits=true]", "shot wide-channel",
    "click button.nav::Mixer", "see .strips",
    `call document.body.dataset.mixer = (() => { const at = (s) => document.querySelector(s).getBoundingClientRect(); const c = at(".mix"), m = at(".main"); return [c.width, c.left - m.left - m.right + c.right].join(); })()`,
    "see body[data-mixer=\"1010,0\"]", "shot wide-mixer"],
  // Issue #35: the tray flyout (`/?flyout`), with the real App answering from a frame out of sight. Icons only: names, state
  // and faults are in the tooltips, the one in use is pressed. A click switches the device, Escape closes it, and the app opens from it.
  flyout: [...twoMics, "go /?flyout", "see [aria-label=Output] [aria-pressed=true][title=\"Odyssey G65B (NVIDIA High Definition Audio). Active\"]", "see [aria-label=Mic] [aria-pressed=true][title=\"Microphone (7- Arctis Nova Pro Wireless). Active. Battery: 75 %\"]", "gone button.nav", "shot flyout",
    "call document.body.dataset.text = document.querySelector('.quick').innerText.split(/\\s+/).join()", "see body[data-text=\"EarMixer,Output,Mic,Mic,live\"]",
    "call document.body.dataset.mark = getComputedStyle(document.querySelector('.quick [aria-pressed=true]'), '::after').content.includes('\u2713')", "see body[data-mark=true]",
    "click [aria-label=Output] button[title*=\"Realtek\"]", "see [aria-label=Output] [aria-pressed=true][title=\"Speakers (Realtek(R) Audio). Active\"]", "shot flyout-picked",
    "click [aria-label=Mic] button[title*=\"Realtek\"]", "see [aria-label=Mic] [aria-pressed=true][title*=\"Realtek\"]",
    ...quickRows("icon,icon|icon,icon"),
    "key Escape", "see body[data-quick=closed]", "see .quick-head img", "click .quick-head button[aria-label=\"Open EarMixer\"][title=\"Open EarMixer\"]", "see body[data-quick=app]",
    // The mic switch is the Mic page's: off is a struck-through icon, no mic is marked, and the app shows it.
    "see .quick [role=switch][aria-checked=true][title$=\"turn the mic off\"]::Mic live", "call document.body.dataset.icon = document.querySelector('.quick-mic path').getAttribute('d')", "click .quick-mic", "see .quick-mic[aria-checked=false][title$=\"turn the mic on\"]::Mic off", "gone [aria-label=Mic] [aria-pressed=true]", "see [aria-label=Mic] button[title$=\"Off\"]",
    "call document.body.dataset.struck = String(document.querySelector('.quick-mic path').getAttribute('d') !== document.body.dataset.icon)", "see body[data-struck=true]", "shot flyout-mic-off", "go /", "see button.nav::off", "go /?flyout", "click .quick-mic", "see [aria-label=Mic] [aria-pressed=true]"],
  // Issue #45: at most two icons a row, then "+N"; the one in use is always one of them.
  "flyout-1": [...quickWith(1), ...quickRows("icon|icon"), "shot flyout-1"],
  "flyout-2": [...quickWith(2), ...quickRows("icon,icon|icon,icon"), "shot flyout-2"],
  "flyout-3": [...quickWith(3), ...quickRows("icon,icon,+1|icon,icon,+1"), "shot flyout-3",
    "click [aria-label=Mic] button::+1", "click .quick-list button::Brio 505", "gone .quick-list", "see [aria-label=Mic] .quick-tile:nth-child(2)[aria-pressed=true][aria-label=\"Brio 505. Active\"][title=\"Microphone (Brio 505). Active\"]", "see [aria-label=Mic] button[aria-expanded=false]:focus", ...quickRows("icon,icon,+1|icon,icon,+1")],
  // The list: all eight by name, the panel as wide as before and as tall as the list makes it, one list at a time. Escape closes
  // the list, then the flyout. Without the other devices (no ?eight) they are greyed and keep their place, and the mic is told apart.
  "flyout-8": [...quickWith(8), ...quickRows("icon,icon,+6|icon,icon,+6"), "shot flyout-8", "call document.body.dataset.before = document.body.dataset.fit",
    "click [aria-label=Output] button[aria-label=\"+6, all outputs\"]", "see .quick-list[aria-label=\"All outputs\"] button:nth-child(8)[title=\"Speakers (JBL Flip 6)\"]::Flip 6", "see .quick-list button[aria-pressed=true]::\u2713", "shot flyout-8-list",
    "call document.body.dataset.grown = (() => { const [w, h] = document.body.dataset.fit.split('x'), [w0, h0] = document.body.dataset.before.split('x'); return w === w0 && Number(h) > Number(h0) + 200 && document.querySelector('.quick-list').scrollHeight <= document.querySelector('.quick-list').clientHeight; })()", "see body[data-grown=true]",
    "click [aria-label=Mic] button::+6", "see .quick-list[aria-label=\"All microphones\"]", "gone .quick-list[aria-label=\"All outputs\"]", "key Escape", "gone .quick-list", "gone body[data-quick=closed]", "see [aria-label=Mic] button[aria-expanded=false]:focus",
    "click [aria-label=Output] button::+6", "click .quick-list button::WH-1000XM5", "gone .quick-list", "see [aria-label=Output] .quick-tile:nth-child(2)[aria-pressed=true][aria-label=\"WH-1000XM5. Active\"][title=\"Headphones (WH-1000XM5). Active\"]", ...quickRows("icon,icon,+6|icon,icon,+6"), "shot flyout-8-picked", "key Escape", "see body[data-quick=closed]",
    "go /?flyout", "click [aria-label=Output] button::+6", "see .quick-list button:nth-child(7):disabled::Offline", "see .quick-list button:nth-child(1):not(:disabled)", "shot flyout-8-offline"],
  // Its faults: a headset that is switched off is greyed and named while the next device plays; a mic that won't open; no mic at all.
  "flyout-faults": [...headsetFirst, "go /?flyout&away", "see .quick button[title=\"Headphones (Arctis Nova Pro Wireless) (offline)\"]:disabled", "see [aria-label=Output] [aria-pressed=true][title$=\"Active. Arctis Nova Pro Wireless is offline\"]", "see [aria-label=Mic] [aria-pressed=true][title$=\"is offline\"]", "shot flyout-offline",
    "go /?flyout&micfail", "see [aria-label=Mic] .is-fault[title*=\"Mic failed. the microphone isn't plugged in\"]", "gone [aria-label=Mic] [aria-pressed=true]", "see .quick-mic[aria-checked=true]::Mic failed", "see [aria-label=Output] [aria-pressed=true]", "shot flyout-mic-failed",
    "go /?flyout&nocable", "see [aria-label=Mic] small::Not set up", "see .quick-mic:disabled", "see [aria-label=Output] [aria-pressed=true]", "shot flyout-nocable"],
  // The same thing on the desktop: off by default, switched on in Settings, and it can be dragged by everything but its buttons.
  // Where it is dragged to is kept per monitor, the latest last, and handed back at the next start.
  widget: [...twoMics, "call document.body.dataset.widget = String(window.widget.on)", "see body[data-widget=false]", "click button.nav::Settings", "see h2::Desktop widget", "click input[aria-label=\"Show desktop widget\"]", "wait 200", "call document.body.dataset.widget = String(window.widget.on)", "see body[data-widget=true]", "inview .row::Show desktop widget", "shot widget-setting",
    "call window.moveWidget({ monitor: 'one', x: 10, y: 20 })", "call window.moveWidget({ monitor: 'two', x: 30, y: 40 })", "call window.moveWidget({ monitor: 'one', x: 50, y: 60 })", "wait 200",
    "go /", "wait 200", "call document.body.dataset.places = window.widget.on + window.widget.places.map((p) => p.monitor + p.x).join()", "see body[data-places=\"truetwo30,one50\"]",
    "go /?widget", "see .quick[data-tauri-drag-region] [aria-label=Mic] [aria-pressed=true]", "call document.body.dataset.drag = [getComputedStyle(document.querySelector('.quick')), getComputedStyle(document.querySelector('.quick-tile'))].map((s) => s.getPropertyValue('app-region')).join()", "see body[data-drag=\"drag,no-drag\"]", "shot widget",
    // It looks exactly like the flyout: the same markup, apart from being draggable.
    "call document.body.dataset.same = document.querySelector('.quick').innerHTML", "call sessionStorage.quick = document.body.dataset.same", "go /?flyout", "see [aria-label=Mic] [aria-pressed=true]", "see [aria-label=Output] [aria-pressed=true]", "call document.body.dataset.same = String(sessionStorage.quick === document.querySelector('.quick').innerHTML)", "see body[data-same=true]", "go /?widget",
    "click [aria-label=Output] button[title*=\"Realtek\"]", "see [aria-pressed=true][title=\"Speakers (Realtek(R) Audio). Active\"]", "click button[aria-label=\"Open EarMixer\"]", "see body[data-quick=app]",
    "go /?widget&micfail", "see .quick-tile.is-fault[title*=\"Mic failed. the microphone\"]", "shot widget-mic-failed", "go /?widget&away", "see .quick-tile[title^=\"Microphone (7- Arctis Nova Pro Wireless) (offline)\"]:disabled", "see [aria-label=Mic] [aria-pressed=true]", "shot widget-offline"],
  // The mic's shortcut, set as in HeadShift: click the field, press, and it is set on release. All shortcuts are off meanwhile and
  // back on every way out: set, Escape, Tab, a click elsewhere, focus lost, the page left. Keys without Ctrl or Alt aren't taken.
  hotkeys: [...micOn, "click button.nav::Settings", "see .key-field::Ctrl+Shift+F8", "gone .row::Quick controls", "call window.hotkey('mic')", "see button.nav::off", "call window.hotkey('mic')", "see button.nav::Arctis",
    "inview .key-field::Ctrl+Shift+F8", "shot hotkeys-list", ...registered("next-sound,Ctrl+Shift+F10|previous-sound,Ctrl+Shift+F9|bypass,Ctrl+Shift+F11|mic,Ctrl+Shift+F8"),
    `click ${field("Mic on / off")}`, "see .is-waiting::Press the keys", "see .hint::Esc cancels, Delete clears", ...registered(""), "shot hotkeys-recording",
    "key m", "see .is-waiting", "see .notice::These keys can't be a shortcut", "shot hotkeys-unusable", "key Escape", "gone .is-waiting", "gone .notice", "see .key-field::Ctrl+Shift+F8", ...registered("*F8"),
    `click ${field("Mic on / off")}`, "see .is-waiting", ...registered(""), "key Tab", "gone .is-waiting", ...registered("*F8"), "see .icon-button[aria-label=\"Clear Mic on / off\"]:focus",
    `click ${field("Mic on / off")}`, "see .is-waiting", ...registered(""), "click h2::Startup", "gone .is-waiting", ...registered("*F8"),
    `click ${field("Mic on / off")}`, "see .is-waiting", ...registered(""), "call document.activeElement.blur()", "gone .is-waiting", ...registered("*F8"),
    `click ${field("Mic on / off")}`, "see .is-waiting", ...registered(""), "click button.nav::Mixer", ...registered("*F8"), "click button.nav::Settings", "gone .is-waiting",
    // Held: nothing is set, and nothing registered, before the key is let go.
    `click ${field("Mic on / off")}`, press("keydown"), "wait 200", "see .is-waiting::Press the keys", ...registered(""), press("keyup"), "see .key-field::Ctrl+Alt+K", ...registered("*mic,Ctrl+Alt+K"),
    `click ${field("Mic on / off")}`, "key Ctrl+Alt+M", "see .key-field::Ctrl+Alt+M", "gone .is-waiting", ...registered("*mic,Ctrl+Alt+M"), "shot hotkeys-set",
    "go /", "click button.nav::Settings", "see .key-field::Ctrl+Alt+M"],
  // Every shortcut can be changed (issue #55): the way out when another app owns the keys. Keys another action has move over, as in HeadShift.
  "hotkeys-all": ["go /?taken", "click button.nav::Settings", "see .row::Taken by another app", "inview .key-field::Ctrl+Shift+F8", "shot hotkeys-taken",
    `click ${field("EQ on / off")}`, "key Ctrl+Alt+E", "see .key-field::Ctrl+Alt+E", "gone .row::Taken by another app",
    `click ${field("Next Game preset")}`, "see .is-waiting", `click ${field("Previous Game preset")}`, "key Ctrl+Alt+P", "see .key-field::Ctrl+Alt+P", "see .key-field::Ctrl+Shift+F10",
    `click ${field("Next Game preset")}`, "key Ctrl+Alt+P", "see button[aria-label=\"Next Game preset: Ctrl+Alt+P\"]", "see button[aria-label=\"Previous Game preset: Not set\"]", "shot hotkeys-moved",
    `click ${field("Previous Game preset")}`, "key Ctrl+Shift+F9", "see .key-field::Ctrl+Shift+F9",
    "go /?taken", "click button.nav::Settings", "see .key-field::Ctrl+Alt+E", "gone .row::Taken by another app",
    ...registered("next-sound,Ctrl+Alt+P|previous-sound,Ctrl+Shift+F9|bypass,Ctrl+Alt+E|mic,Ctrl+Shift+F8"), "shot hotkeys-all"],
  // Cleared by the bin (seen only on its field), by Delete on the field and by Delete while keys are awaited. Empty over a restart, registered nowhere.
  "hotkeys-clear": ["go /", "click button.nav::Settings", "call document.body.dataset.bin = getComputedStyle(document.querySelector('.key-field .icon-button')).opacity", "see body[data-bin=\"0\"]",
    `hover ${field("Mic on / off")}`, "wait 100", "call document.body.dataset.bin = getComputedStyle(document.querySelector('[aria-label=\"Clear Mic on / off\"]')).opacity", "see body[data-bin=\"1\"]", "shot hotkeys-bin",
    "click button[aria-label=\"Clear Mic on / off\"]", "see button[aria-label=\"Mic on / off: Not set\"]:focus", "gone button[aria-label=\"Clear Mic on / off\"]", "gone .is-waiting", ...registered("next-sound,Ctrl+Shift+F10|previous-sound,Ctrl+Shift+F9|bypass,Ctrl+Shift+F11"),
    `click ${field("EQ on / off")}`, "see .is-waiting", "key Delete", "see button[aria-label=\"EQ on / off: Not set\"]", "gone .is-waiting",
    `click ${field("Previous Game preset")}`, "key Escape", "gone .is-waiting", "key Delete", "see button[aria-label=\"Previous Game preset: Not set\"]", ...registered("next-sound,Ctrl+Shift+F10"), "shot hotkeys-cleared",
    "go /", ...registered("next-sound,Ctrl+Shift+F10"), "click button.nav::Settings", "see button[aria-label=\"Mic on / off: Not set\"]", "see button[aria-label=\"EQ on / off: Not set\"]",
    `click ${field("Mic on / off")}`, "key Ctrl+Alt+M", "see .key-field::Ctrl+Alt+M", ...registered("next-sound,Ctrl+Shift+F10|mic,Ctrl+Alt+M")],
  // Issue #57: installing the device makes it the Windows default too. Sound settings is only offered when Windows refuses.
  setup: ["go /?fresh&nodefault", "see .step button::Install", "gone .step .notice", "gone .step button::Open Sound settings", "shot setup-fresh",
    "click .step button::Install", "see .step-state::Installed as", "see .step .notice::Windows didn't change the default output", "shot setup-refused",
    "click .step .notice button.link::Open Sound settings", "see .step-state::Windows is playing into EarMixer", "gone .step .notice",
    "go /?fresh", "click .step button::Install", "see .step-state::Windows is playing into EarMixer", "gone .step .notice", "see .step button.button-primary::Open Devices", "shot setup-default"],
  // Issue #104: VB-CABLE comes with step 1, can be left out, and going wrong leaves the rest of Setup working.
  "setup-cable": ["go /?fresh&nocable", "see .step .hint::Important if you talk", "see .step .hint::www.vb-cable.com", "see .step button::Donate", "shot setup-cable-fresh",
    "click .step button::Install", "see .step button:disabled::Waiting for Windows", "see .step .notice::Restart Windows to finish", "see .step-state::Installed as", "see .step-state::Windows is playing into EarMixer", "gone .step input[role=switch]", "gone .step button::Install VB-CABLE", "gone body[data-restart]", "shot setup-cable-installed",
    "click button.nav::Mic", "see .notice::Restart Windows to finish", "gone button::Install it in Setup", "shot mic-cable-waits",
    "click .notice button::Restart now", "see body[data-restart=yes]",
    "go /?fresh&nocable", "click .step input[role=switch]", "click .step button::Install", "see .step h4::is missing", "gone .step .notice", "shot setup-cable-skipped",
    "click .step button::Install VB-CABLE", "see .step .notice::Restart Windows to finish",
    "go /?fresh&nocable&cablefail", "click .step button::Install", "see .step .notice::VB-CABLE wasn't installed", "see .step button::Get it from VB-Audio", "see .step button::Try VB-CABLE again", "see .step-state::Windows is playing into EarMixer", "see .step button.button-primary::Open Devices", "shot setup-cable-failed",
    "go /?fresh", "see .step button::Install", "gone .step input[role=switch]"],
  // The tray icon has no menu, so Settings is the one place to quit: it has to be in sight without scrolling.
  quit: ["go /", "click button.nav::Settings", "inview button::Quit EarMixer", "shot quit", "click button::Quit EarMixer", "see body[data-quit=yes]"],
  // Long pages have failed to scroll, and clicks have been swallowed, before.
  // Issue #60: export catches the file it would have saved; an import asks first, replaces everything but what belongs to this PC, and refuses other files.
  "settings-file": [...playing, "click button.nav::Everything", "click button.preset-trigger", unfold, "click .preset-row[data-name=\"Media Bass boost\"]", "see .preset-pick[aria-pressed=true][data-name=\"Media Bass boost\"]", "click button.nav::Settings", "call document.querySelector('.picker-anchor').scrollIntoView({ block: 'center' })", "inview button::Export",
    "shot settings-file-rest", "call (() => { const make = URL.createObjectURL; URL.createObjectURL = (blob) => { blob.text().then((t) => { window.exported ??= t; document.body.dataset.token = t.includes('agentToken'); }); return make.call(URL, blob); }; HTMLAnchorElement.prototype.click = function () { document.body.dataset.file = this.download; }; })()",
    "call window.exportError = 'Access is denied.'", "click button.button::Export", "see .notice::Couldn't save the settings to Downloads (Access is denied.).", "inview .notice", "shot settings-file-failed", "call window.exportError = undefined",
    "click button.button::Export", "gone .notice", "see [role=status]::Saved to Downloads as EarMixer settings 20", "wait 3000", "see [role=status]::Saved to Downloads as", "inview [role=status]", "shot settings-file-saved", "click [role=status] button::Open folder", "see body[data-downloads=open]", "see body[data-file^=\"EarMixer settings 20\"]", "see body[data-token=false]",
    // Another sound, then the file: asked first, Escape and Cancel leave everything as it is.
    "click button.nav::Everything", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "see .preset-pick[aria-pressed=true][data-name=\"Game Footsteps\"]", "click button.nav::Settings",
    importSettings("mine.json", "window.exported"), "see .import-confirm::0 presets, 0 headphone corrections, 0 app rules, 2 outputs and 0 mics.", "inview .import-confirm", "call (() => { const page = document.querySelector('.page'); document.body.dataset.wide = page.scrollWidth > page.clientWidth; })()", "shot settings-file-ask", "see body[data-wide=false]", "click .import-confirm button::Export it first", "see .import-confirm [role=status]::Saved to Downloads as", "see .import-confirm button:focus::Open folder", "inview .import-confirm", "shot settings-file-ask-saved", "key Escape", "gone .import-confirm",
    importSettings("mine.json", "window.exported"), "click .import-confirm button::Cancel", "gone .import-confirm", "see button.nav::Footsteps",
    importSettings("notes.json", "'{\"a\":1}'"), "see .notice::“notes.json” isn't an EarMixer settings file", "inview .notice", "shot settings-file-wrong",
    importSettings("mine.json", "window.exported"), "gone .notice", "click .import-confirm button::Replace settings", "see [role=status]::Imported mine.json.", "inview [role=status]", "gone .import-confirm", "see button.nav::Media Bass boost", "see button.status::Playing on", "shot settings-file-done",
    "click button.nav::Mixer", "click button.nav::Settings", "gone [role=status]::Imported", "go /", "see button.nav::Media Bass boost"],
  // Issue #59: nothing is asked before the button or the switch; up to date is neutral, a new version amber, and a restart still knows it.
  updates: ["go /", "click button.nav::Settings", "wait 500", "call document.body.dataset.checks = window.versionChecks ?? 0", "see body[data-checks='0']", "call document.querySelector('.page').scrollTop = 1e6", "inview button::Check for updates", "gone .nav .status-dot", "shot updates",
    "call document.body.dataset.order = [...document.querySelectorAll('.page h2')].slice(-2).map((h) => (h.querySelector('.tip-text') ?? h).textContent).join()", "see body[data-order='Updates,About']",
    "click button::Check for updates", "see button:disabled::Checking", "see .row [role=status]::Up to date", "gone .page .notice", "call document.querySelector('.page').scrollTop = 1e6", "inview button::Check for updates", "shot updates-current",
    "call window.latestVersion = null", "click button::Check for updates", "see .row [role=status]::Could not check with GitHub", "shot updates-failed",
    "call window.latestVersion = 'v0.4.0'", "click button::Try again", "see .page .notice::EarMixer 0.4.0 is out. You have 0.0.0.", "see .nav .status-dot[aria-label='EarMixer 0.4.0 is out']", "gone .row [role=status]::Up to date", "call document.querySelector('.page').scrollTop = 1e6", "inview .page .notice", "shot updates-new",
    "click .notice button::Open release page", "call document.body.dataset.opened = String(window.releaseOpened)", "see body[data-opened=true]",
    "go /", "see .nav .status-dot", "shot updates-dot", "call document.body.dataset.checks = window.versionChecks ?? 0", "see body[data-checks='0']",
    // Switched on with yesterday's answer: asked at once, and again at the next start only when a day has passed.
    "click button.nav::Settings", "call (() => { const s = JSON.parse(localStorage.getItem('freeseries')); s.updates = { auto: true, checked: Date.now() - 9e7, latest: '0.4.0' }; localStorage.setItem('freeseries', JSON.stringify(s)); })()", "go /", "gone .nav .status-dot", "click button.nav::Settings", "see .row [role=status]::Up to date",
    "call document.body.dataset.checked = String(window.versionChecks > 0)", "see body[data-checked=true]", "go /", "wait 500", "call document.body.dataset.checks = window.versionChecks ?? 0", "see body[data-checks='0']",
    "click button.nav::Settings", "click label::Check automatically once a day", "wait 200", "call document.body.dataset.auto = String(JSON.parse(localStorage.getItem('freeseries')).updates.auto)", "see body[data-auto=false]"],
  // The README's pictures, taken with OUT and SCALE set: see "README screenshots" in SKILL.md. The dev badge goes, a correction
  // is put in the settings (the picker would download it) and the mic is live.
  readme: ["go /?g535=sample&media&chat&battery=72", ...playing.slice(1), "click button.nav::Mic", "click button.link::Add", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "see .toolbar-switch::Live in EarMixer Mic",
    "wait 300", `call (() => { const s = JSON.parse(localStorage.getItem("freeseries")); s.outputs[0].correction = { name: "Wireless Headset", preset: { preampDb: -4, bands: [{ kind: "lowShelf", fc: 105, gainDb: 4, q: 0.7 }, { kind: "peak", fc: 3200, gainDb: -3, q: 1.4 }] } }; localStorage.setItem("freeseries", JSON.stringify(s)); })()`,
    "go /?g535=sample&media&chat&battery=72", "call document.querySelector('.brand small').style.display = 'none'", "click button.nav::Mixer",
    "drag li.app::Spotify >> section[aria-label=\"Media channel\"]", "drag li.app::Discord >> section[aria-label=\"Chat channel\"]", "see section[aria-label=\"Media channel\"] li.app::Spotify", "see section[aria-label=\"Chat channel\"] li.app::Discord",
    "click button.nav::Game", "click button.preset-trigger", "click .preset-row[data-name=\"Game Footsteps\"]", "wait 600", "shot equalizer", "click button.nav::Mixer", "wait 300", "shot mixer",
    "click button.nav::Devices", "wait 300", "shot devices", "click button.nav::Mic", "see section[aria-label=Pitch]", "call document.querySelector('.page').scrollTop = 1e6", "wait 300", "shot mic",
    "size 141x198", "go /?flyout&g535=sample&media&chat&battery=72", "see .quick-mic::Mic live", "shot quick"],
  // Issue #153: what is wrong, the buttons, and the check after each. Nothing is asked of Windows before a click.
  troubleshoot: ["go /?trouble", ...micOn.slice(1), "see .nav .is-update", "click button.nav::Troubleshoot", "see .row::Your apps reach EarMixer", "gone .finding", "shot trouble-start",
    "click button::Check everything", "see h2::Checking", "see h2::4 things to fix", "shot trouble-findings",
    "see .finding.is-fix:first-of-type h3::Odyssey G65B is muted in Windows", "see .finding.is-fix::chrome is muted in the Windows Volume mixer", "see .finding.is-fix::Spotify plays past EarMixer", "see .finding.is-fix::Sound is made spatial twice",
    "see .finding.is-ask::Calls play to Realtek", "see .finding.is-ask::Discord records from another microphone",
    "call document.body.dataset.asked = String(window.asked)", "see body[data-asked=undefined]",
    "click .finding[aria-label*=\"Odyssey\"] button::Unmute it", "see h2::Checking", "gone .row::Say something", "see h2::things to fix", "gone .finding::is muted in Windows",
    "click .finding[aria-label*=\"Spotify\"] button::Send it through EarMixer", "see h2::Checking", "see h2::things to fix", "gone .finding::Spotify",
    "click .finding[aria-label*=\"chrome\"] button::Unmute it", "see h2::Checking", "see h2::to fix", "gone .finding::chrome",
    "click .finding[aria-label*=\"Calls play\"] button::Send calls", "see h2::Checking", "see h2::to fix", "gone .finding::Calls play",
    "click .finding[aria-label*=\"spatial twice\"] button::Open its Windows settings", "call document.body.dataset.asked = window.asked.join('|')", "see body[data-asked=\"unmute wasapi:hdmi|unmute app 201|calls|open wasapi:hdmi\"]", "shot trouble-fixed"],
  "troubleshoot-mixer": ["go /?once", ...playing.slice(1), "click button[aria-label=\"Mute Output\"]", "click button[aria-label=\"Mute Everything\"]", "click button.nav::Troubleshoot", "click button::Check everything",
    "see h2::2 things to fix", "see .finding.is-ask::The microphone is off", "click .finding[aria-label*=\"EarMixer is muted in Windows\"] button", "see h2::Checking", "see h2::1 thing to fix", "click .finding[aria-label*=\"Everything is muted\"] button", "see h2::Checking", "see h2::Nothing to fix", "gone .finding.is-fix"],
  "troubleshoot-clear": ["go /?once", ...micOn.slice(1), "gone .nav .is-update", "click button.nav::Troubleshoot", "click button::Check everything", "see h2::Nothing to fix", "gone .finding", "see .row::your voice comes through", "shot trouble-clear",
    "click summary::Footsteps are hard to place", "see details[open] li::7.1", "click summary::Others hear me badly", "see details[open] li::Noise removal", "call document.querySelector('.symptoms').previousElementSibling.scrollIntoView()", "shot trouble-symptoms",
    "see .set::Speaker Configuration", "see .set button::Riot, patch notes 8.0", "call document.querySelector('.page').scrollTop = 1e6", "shot trouble-game", "click .set button::Riot", "call document.body.dataset.asked = window.asked.join('|')", "see body[data-asked=\"advice valorant-8.0\"]",
    "pick select[aria-label=Game] >> PUBG", "see .set::Defaults", "gone .set button", "gone .set::Speaker Configuration", "gone .set::video", "gone .hint::video", "inview .set::Defaults", "shot trouble-game-pubg", "pick select[aria-label=Game] >> Any game", "gone .set button",
    "call window.mockVoice(-90)", "click button::Check again", "see .row::Say something", "shot trouble-speak", "wait 10500", "see .finding.is-fix::No voice came from", "shot trouble-silent",
    "click button::Check again", "see button::Skip the microphone", "click button::Skip the microphone", "see h2::Nothing to fix", "see .row:has(.mark.is-ask)::Not checked whether it is silent"],
  // Windows answers nothing: none of it may look fine.
  "troubleshoot-unread": ["go /?once&unread", ...micOn.slice(1), "click button.nav::Troubleshoot", "click button::Check everything", "see h2::Nothing found, but not everything could be checked", "see .finding.is-unknown::Couldn't check the volume of Odyssey", "see .finding.is-unknown::Couldn't check where Windows plays",
    "see .finding.is-unknown::Couldn't check your apps", "see .finding.is-unknown::Couldn't check one program", "see .finding.is-unknown::Couldn't check where calls play", "see .finding.is-unknown::Couldn't check what apps record from", "gone .row .mark.is-ok:not(:has(+ .row-title small))",
    "call document.body.dataset.fine = [...document.querySelectorAll('.row .mark.is-ok + .row-title')].map((e) => e.firstChild.textContent).join()", "see body[data-fine=\"Direction and level\"]", "shot trouble-unread"],
  // The ways in: the warnings of the other pages, and our device switched off in Windows, which is no reason to install it.
  "troubleshoot-links": ["go /?micfail", ...playing.slice(1), "see button.nav::Troubleshoot", "click button.nav::Devices", "see .notice::Spatial sound is also switched on", "shot trouble-link", "click .notice button::Find out why", "see h2::Checking", "see h2::to fix",
    "click button.nav::Mic", "click button.link::Add", "click input[aria-label=\"Mic on\"]", "click .notice-below button::Find out why", "see .finding.is-fix::The microphone doesn't work",
    "go /?switchedoff", "see h2.toolbar-title::Troubleshoot", "click button.nav::Devices", "see .notice::EarMixer is switched off in Windows", "gone .notice button::Set it up", "click .notice button::Find out why", "see .finding.is-fix:first-of-type h3::EarMixer is switched off in Windows", "shot trouble-switched-off"],
  // Issue #151: an app Windows sends elsewhere is in no channel.
  "mixer-past": ["go /?trouble&media&chat", ...playing.slice(1), "see section[aria-label=\"Game channel\"] li.app::Discord", "gone li.app::Spotify", "see .past-apps::Spotify plays straight to Realtek", mixerRoom, "shot mixer-past",
    "click .past-apps button", "click .finding[aria-label*=\"Spotify\"] button::Send it through", "see h2::Checking", "see h2::to fix", "click button.nav::Mixer", "see section[aria-label=\"Game channel\"] li.app::Spotify", "gone .past-apps"],
  log: ["go /", "click button.nav::Settings", "click button.button::View log", "see h2.toolbar-title::Log", "shot log"],
};

// `journeys <page>` runs these. A page is a file in features/, and every journey is on at least one. A name that is both (mic) means the page.
export const pages = Object.fromEntries(Object.entries({
  start: `start start-plays-on settings-unreadable output-stuck device-active device-plugged device-rows device-icon rail-live rail-output rail-more
    correction-late correction-output correction-home setup setup-cable explain-pages explain-last readme`,
  eq: `preset favourites preset-safety preset-menu preset-menu-unsaved preset-import preset-own preset-compressor preset-compressor-old builtin-delete builtin-restore builtin-none
    builtin-custom game-presets app-preset import-late psense-retired selects unsaved unsaved-stay unsaved-loose unsaved-old-copies undo typing eq-off eq-graph-only eq-footer
    eq-loud-notice eq-over-other eq-ten graph-menu graph-menu-keys graph-live analyser output-back compressor advanced-channel reset-channel loudness-channel
    chat-noise chat-noise-migrate demo-channel demo-stopped wide-window`,
  mixer: `mixer mixer-room mixer-preset favourites mixer-heading mixer-past chat chat-first balance-with balance-nochat balance-keys output-master output-volume output-volume-moves muted
    fader-still fader-scale fader-headset save-drag apps-fail unfocused wide-window`,
  mic: `mic mic-effects mic-rows mic-migrate mic-pinned mic-alone mic-nocable mic-column mic-test mic-test-nooutput mic-setup mic-setup-cancel mic-setup-undo
    mic-presets mic-presets-agent unsaved-mic builtin-mic mic-eq-graph-only mic-eq-footer mic-eq-ten graph-menu-mic graph-wheel-mic graph-live-mic
    advanced-mic reset-mic loudness-mic demo-mic rail-mic explain-rows explain-last`,
  battery: "battery battery-bar battery-flyout battery-plugin battery-alerts battery-told fader-headset headset-off headset-off-mic headset-off-lost headset-off-selected",
  quick: "flyout flyout-1 flyout-2 flyout-3 flyout-8 flyout-faults battery-flyout widget hotkeys hotkeys-all hotkeys-clear quit",
  "headset-check": `headset-check headset-check-power headset-check-charging headset-check-nothing headset-check-windows
    detect-features detect-plugin detect-no-plugin`,
  troubleshoot: "troubleshoot troubleshoot-mixer troubleshoot-clear troubleshoot-unread troubleshoot-links mixer-past",
  settings: "agent-state agent-section agent-copy agent-choice explain-switch explain-rows log quit hotkeys-all hotkeys-clear settings-file updates",
  "settings-file": "settings-file",
  updates: "updates",
}).map(([page, names]) => [page, names.split(/\s+/)]));

const placed = new Set(Object.values(pages).flat());
const files = readdirSync(new URL("features/", import.meta.url)).map((f) => f.replace(/\.md$/, "")).filter((f) => f !== "README");
const wrong = [
  ...Object.keys(journeys).filter((n) => !placed.has(n)).map((n) => `journey "${n}" is on no page`),
  ...[...placed].filter((n) => !journeys[n]).map((n) => `no journey "${n}"`),
  ...files.filter((f) => !pages[f]).map((f) => `features/${f}.md has no page`),
  ...Object.keys(pages).filter((p) => !files.includes(p)).map((p) => `page "${p}" has no features/${p}.md`),
];
if (wrong.length) throw new Error(`pages in journeys.mjs: ${wrong.join("; ")}`);
