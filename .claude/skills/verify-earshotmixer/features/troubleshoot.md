# Troubleshoot

One button checks the way of the sound and the microphone (issue #153). What is wrong is decided in `app/src/findings.ts`, tested by `npm run check`.

## Sub-features

- `troubleshoot` finds six things with `?trouble`, clicks their buttons one by one, sees each gone after the check that follows, and that Windows was asked to change only that (`window.asked`), and nothing before the first click.
- `troubleshoot-mixer` finds the Output and a channel muted, unmutes both, and lists the mic that is off as a question, not a fault.
- `troubleshoot-clear` finds nothing, opens two symptoms, checks the game's advice, with a link only to an official page, then a silent microphone and skipping it.
- `troubleshoot-unread`: with nothing readable no part it asks Windows about is shown as fine.
- `troubleshoot-links`: "Find out why" in Devices and Mic checks at once; a device switched off in Windows opens Troubleshoot and not Setup.

## How to get to it (user POV)

- Troubleshoot in the sidebar, above Settings, or "Find out why" in a warning.

## Gotchas

- The dot appears only after 3 s of a problem that lasts.
- With the mic on, the check waits up to 10 s for a voice. The mock's voice ends that at once; `window.mockVoice(-90)` is silence.
- The mock's first output has spatial sound on too, so without `?once` there is always one finding.
