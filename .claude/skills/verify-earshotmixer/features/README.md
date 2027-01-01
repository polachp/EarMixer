# EarShotMixer verification map

Baseline for every recipe: a fresh profile (the driver clears storage), mock backend, run from the repo root with `node .claude/skills/verify-earshotmixer/drive.mjs`. Each file is a page: `journeys <file name>` runs its journeys, listed in `pages` in `journeys.mjs`. Prefer ARIA labels and visible text over position.

- [Outputs and start](./start.md)
- [Presets and EQ](./eq.md)
- [Mixer](./mixer.md)
- [Microphone](./mic.md)
- [Headset battery and switched off](./battery.md)
- [Quick controls and shortcuts](./quick.md)
- [Headset check](./headset-check.md)
- [Troubleshoot](./troubleshoot.md)
- [Settings](./settings.md)
- [Export and import of settings](./settings-file.md)
- [Checking for a new version](./updates.md)

Explanations that open from a title (issue #163) are on every page: `explain-switch` has the mouse, the keyboard and selecting text in Settings, `explain-pages` opens every title of every page and of the preset menu at 860x600, `explain-last` (issue #166) has the Mic heading with one microphone, Troubleshoot's "In your game" and the ear test before and after a result. Not covered: titles that need a learned headset.

Not mapped yet: blind A/B, ear test, the Nova Pro's plugin page. Setup on a fresh PC (`?fresh`) has only its journeys, `setup` and `setup-cable`.
