# Mixer

Channels with their own volume and EQ, and apps sorted onto them.

## Sub-features

- `mixer-add` adds the Media or the Chat channel, in either order.
- `mixer-balance` moves the balance (Game and Media against Chat), shows how much quieter each side and each channel is, and a double-click brings it back.
- `output-volume` (issue #202): the Output's slider and Mute are the Windows volume of the Game device, and a change in Windows shows at once; a muted Output is said on the ear test and the channel's page, and unmuted there. `window.windowsVolume({ level, muted })` is the volume keys, without an argument it says where they stand.
- `output-volume-moves`: the Output's own volume in older settings goes into the Windows volume once and is gone.
- `output-master` (issue #78): the Output beside the channels lists each with the level it arrives at, follows the balance and Mute, and leaves out a channel that isn't set up; the Balance's names have their channels' colours.
- `mixer-room` (issues #56, #133): the Balance stands under the channels, as wide as they are, also without an output; six apps show in Game at the default size and more in a taller window; from 860x600 to 1920x1080 nothing is cut, the channels' faders line up and the page is filled to the bottom; with a headset battery, the longest words on the Balance, the EQ-off notice, and without Chat.
- `save-drag` (issue #123): how often a fader drag is saved and sent to the engine, and that its last step always is.
- `fader-still` (issue #171): each fader dragged to 0 dB, to −∞ and back at 1040x700 and 860x600, also at 150 % scaling: nothing in the strips moves and the volume follows the pointer. An app that comes or goes, or a notice, leaves the faders where they are.
- `fader-headset` (issue #186): the headset goes off in the middle of a drag of the Output's slider, and comes back: its battery goes and comes, the strip names only the output in use, and nothing in it moves. "mic muted" is in `fader-still`: only while that headset plays.
- `fader-scale` (issue #179): the cap pulled to a mark of the scale gives that volume and the meter spans the same scale, at five sizes, also at 150 %; the marks stay apart. A saved −80 dB stands near the left end and is not changed by showing it; arrows, Page Up and Down, Home, End and the double-click.
- `apps-fail` (issue #123): the notice about the app list goes away once the list works again.
- `unfocused` (issue #114): without the focus the meters and the EQ page's analyser ask for about 10 frames a second, and for the 20 to 50 they paint again once it is back. The driver gives every page the focus, so the journey overrides `document.hasFocus`.
- `mixer-past` (issue #151): an app Windows sends to an output of its own is named above the channels and in none of them; Troubleshoot's button brings it back.
- `mixer-heading` (issue #155): a click or Enter on a strip's heading opens the channel's page, the Output's opens Devices; an app dropped on a heading still moves.
- `mixer-move` moves an app to another channel.
- `mixer-keep` remembers where the app was.

## How to get to it (user POV)

- Mixer in the sidebar. Move an app by dragging it, or focus it and press left or right.

## Driving it with drive.mjs

Preconditions: audio started.

- `mixer`, one of the page's journeys: `Add Media channel`, clicks Spotify, `key ArrowRight`, reloads with `?media`.
- `journeys chat-first balance-with balance-nochat`: Chat without Media ("Game against Chat"), the balance towards each side, the double-click, and Media without Chat, where there is no balance.

## Gotchas

- The mock forgets an added device on reload, so reload with `?media`, `?chat` or `?media&chat`. `?chat44` is Chat at 44.1 kHz.
- The mock keeps the last plan in `window.plan`; read it with `call` into a `data-` attribute and `see` that.
