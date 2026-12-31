//! What Windows itself does with a playback device: switched off, muted, how loud. For Troubleshoot, which reads all of
//! it and changes one device when the user clicks its button.

use crate::native::{device, enumerator, id_of, ID_PREFIX};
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

pub fn unmute(id: &str) -> Result<(), String> {
    unsafe { endpoint(id)?.SetMute(false, std::ptr::null()) }.map_err(|e| format!("Windows refused to unmute it: {e}"))
}

pub fn set_level(id: &str, level: f32) -> Result<(), String> {
    unsafe { endpoint(id)?.SetMasterVolumeLevelScalar(level.clamp(0.0, 1.0), std::ptr::null()) }.map_err(|e| format!("Windows refused to change its volume: {e}"))
}
