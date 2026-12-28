# Third-party material

EarShotMixer is licensed under the GNU Affero General Public License v3.0 (see `LICENSE`). It ships or relies on the following work by others.

## Shipped in the repository and the installer

- **FxSound virtual audio driver** (`app/src-tauri/resources/fxvad/`: `fxvad.sys`, `fxvad.inf`, `fxvadntamd64.cat`). Copyright FxSound LLC, AGPL-3.0, derived from Microsoft's SYSVAD sample (MS-LPL). Unmodified binaries from <https://github.com/fxsound2/fxsound-app> (`Installer/Drivers/Version14/win10/x64`), signed by the Microsoft Windows Hardware Compatibility Publisher. Source: <https://github.com/fxsound2/fxsound-driver>. The files must stay byte-identical: rebuilding or re-saving them loses the signature. The INF in FxSound's git repository is LF-normalised; the copy here has its original CRLF line endings restored so it matches the signed catalog.
- **VB-CABLE** (`app/src-tauri/resources/vbcable/VBCABLE_Driver_Pack46.zip`), the virtual microphone. By VB-Audio Software (Vincent Burel), from <https://www.vb-cable.com>. **VB-CABLE is donationware, all participations are welcome**: donate at <https://vb-audio.com/Cable/>. Closed source, not covered by this project's AGPL. Pack46, Windows 10/11 driver 3.5.2.0, downloaded on 2026-12-28 from <https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip>, 1,324,680 bytes, SHA-256 `bc44e8974191a5a2427d6c979e2dab08dbb09925f3f435dfa2f0ba3e45b6eb90`. The zip must stay exactly as downloaded; Setup checks that hash before it runs anything. [VB-Audio's licensing page](https://vb-audio.com/Services/licensing.htm) allows shipping the package as is and installing it silently as long as the user can see whose it is and can donate. The package's own `readme.txt` still asks for the author's agreement to do that; VB-Audio has not been asked. VB-CABLE A+B and C+D must not be bundled. Where users can't see or fund it (a company or a school deploying it), the distributor has to buy licences.
- **Inter** typeface, via `@fontsource-variable/inter`. Copyright The Inter Project Authors, SIL Open Font License 1.1.
- **Settings icon** path from Lucide (<https://lucide.dev>), ISC License.

## Used at run time, not shipped

- **AutoEq** headphone presets (<https://github.com/jaakkopasanen/AutoEq>), MIT License for the project; the underlying measurements belong to their authors (oratory1990, Rtings, crinacle and others). EarShotMixer downloads a preset only when the user picks one and does not redistribute the database.
- **Dolby Atmos for Headphones, DTS Headphone:X, Windows Sonic**: the user's own spatial renderer, used through Windows. EarShotMixer contains none of it.

## Knowledge, not code

- The Arctis Nova Pro Wireless base-station protocol (`src/headsets/arctis_nova_pro_wireless.rs`) follows what HeadsetControl (GPL-3.0), Dakumodo/Nova_pro_reloaded and hardtekpt/arctis_nova_pro_hid document. No code was copied.

Rust and npm dependencies carry their own licenses; `cargo tree` and `npm ls` list them.
