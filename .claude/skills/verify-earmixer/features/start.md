# Outputs and start

Pick what you listen on and start audio.

## Sub-features

- `start-add` adds outputs in order of preference.
- `start-run` starts audio; the sidebar says "Playing on <device>".
- `start-restore` comes back playing after a reload.
- `settings-unreadable` (issue #54): settings that can't be read are copied, a notice stays above every page until it is dismissed, and with no room for a copy nothing is saved over them.
- `start-plays-on` (issue #119): a page that loads while audio runs never tells the engine to stop; one that starts stopped does.
- `output-stuck` (issue #105): an output that won't open is named on its row in Devices, while another one plays and with nothing else left.
- `correction-late` (issue #123): a slow correction download keeps an output added meanwhile, and doesn't bring back a removed correction.
- `correction-output` (issue #142): the correction shown in Devices, drawn in the graph and removed is that of the output in use, also after a switch with the picker open and while stopped.
- `correction-home` (issue #181): a headset's correction saved on the speakers goes to the headset at the start, once. Headset off, on, off: it shows and plays only on the headset. An agent asking for it over the speakers sets it on the headset; one picked by hand for the speakers stays.
- `rail-output` switches the output from its icon in the sidebar; the page stays and the icons keep their order.
- `rail-live` (issue #47): the icon of the output in use is grey before Start and green while it plays; the mic's is green while it is live and grey when it failed.
- `rail-more` adds six outputs (`?many`), opens "+3", picks one there, then shows the three that only `?many` lists as offline.
- `device-rows` (issue #39) measures that every device row is 56 px, with presets, with "+N" and without; opens the presets, removes them, follows the keyboard focus, and checks short names against their tooltips.
- `device-plugged` plugs a headset in and out with Devices and Mic open: it shows up under Add, and its dot turns red, within 5 s.
- `device-icon` picks another icon in Devices; the sidebar shows it, also after a reload.

## How to get to it (user POV)

- A fresh profile opens on Devices. Later: the Devices page, or the status block at the foot of the sidebar.

## Driving it with drive.mjs

Preconditions: fresh profile.

- `start`, one of the page's journeys: clicks `Add` twice, then `Start`. Expect `button.status::Playing on`, the Mixer's Output strip, and the same status after `go /`.

## Gotchas

- `button.link::Add` is always the first device still not added.
