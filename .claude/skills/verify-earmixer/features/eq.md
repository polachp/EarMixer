# Presets and EQ

Load a preset into a channel, and switch the EQ off for every channel.

## Sub-features

- `favourites` (issue #197): the favourite presets as buttons above the graph, the loaded one always among them; the star per channel, over a rename, a deletion with Undo and a reload; the short names in a preset's own channel; the strip's menu. `.preset-pick[aria-pressed=true]` is what is loaded, `data-name` its full name.
- `preset-load` loads a built-in from the library (All presets); the sidebar shows its name.
- `preset-keep` keeps it after a reload.
- `eq-off` bypasses every channel and says so in the sidebar.
- `eq-undo`: Ctrl+Z and the Undo button in the toolbar (journey `undo`); Redo in `unsaved-stay`. `eq-typing`: values typed into the band table (journey `typing`).
- `eq-graph` (issue #23): the graph alone does everything with Advanced shut: add, drag, width by wheel, type and Remove by right-click, Undo; the table opened afterwards holds the same values (`eq-graph-only`, `mic-eq-graph-only`). The right-click menu by mouse and by keyboard only (`graph-menu`, `graph-menu-keys`, `graph-menu-mic`). The wheel over a point leaves the page where it is, off a point it scrolls it (`graph-wheel-mic`).
- `eq-footer`: Advanced closed with "Preamp …" beside it, the "i", no second Undo in the table, (`eq-footer`). The mic has no preamp: its notice shows only once the voice went over full scale (`window.mockVoice(2)`), says "Lower Mic volume" and moves that slider (`mic-eq-footer`). On a channel the notice shows once the mix went over full scale (`window.mockMix = { unlimited: 1.8, … }`), in Headroom and not in Loud, and offers "Lower preamp" when the EQ is why (`eq-loud-notice`); otherwise it points at Boost or the channel volumes (`eq-over-other`). Ten bands: the point picked before opening is the column in view (`eq-ten`, `mic-eq-ten`).
- `preset-menu` (issue #149): duplicate, rename and delete from the row's "..." button, by mouse and by keys, a taken name refused, and the rules and other channels that follow. `preset-menu-unsaved`: the same with unsaved changes, and deleting the loaded preset. `selects`: the lists of plain selects.
- `builtin-delete`, `builtin-restore`, `builtin-none`, `builtin-custom` (issue #169): a built-in preset is deleted with its rules, Undo and Restore, nothing offers a deleted one (the agent included), an empty list (Troubleshoot drops the advice for its preset too), and the "Game Footsteps custom" names. The mic's: `builtin-mic`.
- `preset-safety`: deleting a preset says so and can be undone. `preset-own`: saving an edit back, and a long name.
- `preset-compressor` (issue #138): a preset of one's own switches the compressor along with the EQ, picked by hand, for a game (and back when it closes, after a restart too) and through the agent. Flat and the built-in ones without a compressor leave it. Changing it counts as unsaved, and Undo takes it back. `preset-compressor-old`: an EQ-only preset from before, tuned and saved back while its game runs.
- `unsaved` (issue #140): the dot, the count, Revert and Save in the toolbar; the EQ and the compressor both count and both go back, a value put back by hand counts no more, and Save on a built-in preset makes a new one and opens the library at its name. Look at it at 860x600 and 1300x760 too: a short toolbar drops the word "unsaved".
- `game-presets` (issues #137, #170, #183): the library's groups, those of other channels folded away, with the games Game Footsteps is for beside it; the built-in game presets switch the compressor on, a long name fits the library, the bar and the strip, and a changed compressor counts as unsaved. Settings from before them: the old Footsteps becomes the new one, an own preset that is the same as a built-in one merges into it, one that differs becomes "Game PUBG 2" and its channel and rule follow.
- `unsaved-stay` (issue #146): unsaved changes wait with their preset over a switch and a restart, marked in the menu; Undo and Redo, by button and key. `unsaved-loose`: an agent's curve and a deleted preset's changes. `unsaved-old-copies`: the "(unsaved)" and "(before ...)" copies of earlier versions go with one click, except one that plays. No journey should ever find a new copy.
- `preset-import` (issue #52): a file with filters EarMixer has no type for is imported without them, and the menu stays open and says how many and which. A file it takes whole closes the menu.
- `import-late` (issue #123): a file that is read slowly, with another preset loaded meanwhile: Undo goes back to that one.
- `graph-live`, `graph-live-mic` (issue #143): the Live bar (time, Reset max, Freeze, off) and the legend that hides lines, both kept over a reload. Silence (`window.silent = true`) and Freeze leave the picture as it was.
- `analyser` (issue #123): it paints about 30 times a second while something plays, not at all while nothing does (the last picture stays), and the engine doesn't analyse for a page in the tray.
- `demo-channel` (issue #135): the "Demo sound" row on Game, Media and Chat: every sound is decoded and handed over for its channel, and the live sound is back on another page, on closing to the tray, and when Stop comes before the file is loaded; a file that isn't a sound says so. `demo-stopped`: Play waits for the audio. `window.demo` is what plays (null: nothing).
- `advanced-channel` (on a channel's page): the same for the strip.
- `reset-channel` (on a channel's page): the compressor's Reset is there only while a number is changed, and nothing moves when it appears; from the keyboard it puts the numbers back, leaves the compressor on and Chat's alone, and hands the focus to the switch.
- `loudness-channel` (on a channel's page): "Loudness equalization (compressor)". Soften loud sounds moves Sensitivity and Ratio together, a hand-set Ratio reads "Custom" with "Advanced (changed)", Reset puts it back; the title's explanation opens on hover, on a click (the switch stays) and from the keyboard, and its numbers follow Boost.
- `chat-noise` (on Chat's page): "Remove background noise" sits between the EQ and the compressor, Off by default, has a switch that keeps the strength (over a reload too), survives a reload, a preset, Flat and EQ off, reaches the plan as `noiseRemoval` on Chat only, is not on Game or Media, reads Off with slider and switch disabled at `?chat44` (the Chat device at 44.1 kHz), and a double-click puts it back to 100 %.
- `chat-noise-migrate` loads Chat settings from before the switch: a strength is on, 0 is off and switches on at 100 %.
- `psense-retired`: settings that used the retired PSense presets keep the curve as an unsaved one and lose the rule (issue #18).

## How to get to it (user POV)

- A channel in the sidebar, or a channel's preset button on the Mixer.
- Tray menu and hotkeys (not reachable here).

## Driving it with drive.mjs

Preconditions: audio started (the journeys do this first).

- `journeys preset`: opens the channel, All presets, picks Game Footsteps, reloads, and loads another through the agent by the name it had before issue #183.
- `journeys eq-off`: the EQ switch off, expects "Playing, EQ off" and the channel's "EQ off", then back on.

## Gotchas

- The library folds the presets of other channels, the rules, the blind test and the import: `unfold` in `journeys.mjs` opens them all. In the Mixer the library is behind `.preset-all`.
- The band table sits in a closed "Advanced": click `.eq-advanced summary` before clicking into it. `value` reads a field even while it is shut.
- `dblclick` and `wheel` are real CDP input. A synthetic `WheelEvent` never scrolls the page, so it cannot show the wheel bug.

- With one virtual device the channel is called "Everything". It is "Game" once Media exists.
