//! What Windows itself does with a playback device: switched off, muted, how loud. For Troubleshoot, which reads all of
//! it and changes one device when the user clicks its button, and for the Output in the Mixer, which is the volume of
//! the Game device.

use crate::native::{device, enumerator, id_of, VolumeWatch, ID_PREFIX};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eRender, DEVICE_STATE_DISABLED};
use windows::Win32::System::Com::{CLSCTX_ALL, STGM_READ};

#[derive(Debug, Clone, Copy, PartialEq, serde::Serialize)]
pub struct Volume {
    pub muted: bool,
    /// Where the slider in Windows stands, 0 to 1.
    pub level: f32,
}

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Disabled {
    /// As `DeviceInfo::id`.
    pub id: String,
    pub name: String,
}

/// The playback devices someone switched off in Windows. `AudioBackend::outputs` leaves them out, as if they weren't installed.
pub fn disabled_outputs() -> Result<Vec<Disabled>, String> {
    unsafe {
        let all = enumerator()?.EnumAudioEndpoints(eRender, DEVICE_STATE_DISABLED).map_err(|e| e.to_string())?;
        let mut found = Vec::new();
        for i in 0..all.GetCount().map_err(|e| e.to_string())? {
            let d = all.Item(i).map_err(|e| e.to_string())?;
            let name = d.OpenPropertyStore(STGM_READ).and_then(|s| s.GetValue(&PKEY_Device_FriendlyName)).map_err(|e| e.to_string())?.to_string();
            found.push(Disabled { id: format!("{ID_PREFIX}{}", id_of(&d)?), name });
        }
        Ok(found)
    }
}

fn endpoint(id: &str) -> Result<IAudioEndpointVolume, String> {
    unsafe { device(id)?.Activate(CLSCTX_ALL, None) }.map_err(|e| e.to_string())
}

pub fn volume(id: &str) -> Result<Volume, String> {
    let v = endpoint(id)?;
    unsafe { Ok(Volume { muted: v.GetMute().map_err(|e| e.to_string())?.as_bool(), level: v.GetMasterVolumeLevelScalar().map_err(|e| e.to_string())? }) }
}

/// `changed` runs when someone moves that device's volume or mutes it, until the watch is dropped.
pub fn watch_volume(id: &str, changed: impl Fn() + Send + Sync + 'static) -> Result<VolumeWatch, String> {
    VolumeWatch::start(endpoint(id)?, changed).map_err(|e| e.to_string())
}

pub fn set_muted(id: &str, muted: bool) -> Result<(), String> {
    unsafe { endpoint(id)?.SetMute(muted, std::ptr::null()) }.map_err(|e| format!("Windows refused to {} it: {e}", if muted { "mute" } else { "unmute" }))
}

pub fn set_level(id: &str, level: f32) -> Result<(), String> {
    unsafe { endpoint(id)?.SetMasterVolumeLevelScalar(level.clamp(0.0, 1.0), std::ptr::null()) }.map_err(|e| format!("Windows refused to change its volume: {e}"))
}

/// A volume in dB with a linear gain put into it. Never louder than it was, and not below what the device can do, where Windows' slider is at 0.
fn lowered(db: f32, gain: f32, lowest: f32) -> f32 {
    (db + 20.0 * gain.clamp(0.0, 1.0).log10()).max(lowest).min(db)
}

/// Turns a device down by `gain` from where it stands, and mutes it if asked: the Output's own volume, from before it was the Windows volume (issue #202).
pub fn lower(id: &str, gain: f32, mute: bool) -> Result<(), String> {
    if mute {
        set_muted(id, true)?;
    }
    let v = endpoint(id)?;
    let (mut lowest, mut highest, mut step) = (0.0, 0.0, 0.0);
    unsafe {
        v.GetVolumeRange(&mut lowest, &mut highest, &mut step).map_err(|e| e.to_string())?;
        let db = v.GetMasterVolumeLevel().map_err(|e| e.to_string())?;
        v.SetMasterVolumeLevel(lowered(db, gain, lowest), std::ptr::null())
    }
    .map_err(|e| format!("Windows refused to change its volume: {e}"))
}

#[cfg(test)]
mod tests {
    use super::lowered;

    /// Issue #202: the two volumes multiplied, so the one that is left has to be as loud as both were.
    #[test]
    fn the_old_output_volume_goes_into_the_windows_volume() {
        let gain = |db: f32| 10f32.powf(db / 20.0);
        for (windows, ours) in [(0.0, 1.0), (0.0, 0.25), (-12.0, 0.5), (-30.0, 0.01)] {
            assert!((gain(lowered(windows, ours, -96.0)) - gain(windows) * ours).abs() < 1e-5, "{windows} dB and {ours}");
        }
        assert_eq!(lowered(-10.0, 0.0, -96.0), -96.0, "all the way down");
        assert_eq!(lowered(-60.0, 0.001, -65.0), -65.0, "no lower than the device goes");
        assert_eq!(lowered(-10.0, 4.0, -96.0), -10.0, "never up");
    }
}
