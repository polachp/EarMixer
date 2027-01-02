//! Which app plays into which device: the per-app "Output device" setting of the Windows volume
//! mixer, driven from code. This is how an app gets into the Chat or Media channel.
//!
//! Windows has no documented API for it. `Windows.Media.Internal.AudioPolicyConfig` is the
//! interface the Settings app itself uses; EarTrumpet and SoundSwitch have relied on it for years.
//! Layout taken from EarTrumpet (`IAudioPolicyConfigFactoryVariantFor21H2`): IInspectable, 19
//! methods we don't use, then Set / Get / ClearAll. Windows 10 before 21H2 has the same layout
//! under a different IID. Windows remembers a pin per app, across restarts, by itself.

use std::ffi::c_void;
use windows::core::{Interface, GUID, HRESULT, HSTRING, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_INVALID_PARAMETER};
use windows::Win32::Media::Audio::{
    eCapture, eCommunications, eConsole, eMultimedia, eRender, AudioSessionStateActive, AudioSessionStateExpired, EDataFlow, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume,
    MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED};
use windows::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioApp {
    pub pid: u32,
    /// What the app calls itself ("Google Chrome"), or the executable's name without ".exe" if it doesn't say.
    pub name: String,
    pub path: String,
    /// The device this app is pinned to, as a `DeviceInfo::id`. `None`: it follows the Windows default.
    pub device: Option<String>,
    /// The devices it has a running stream on. A pin is only a wish: an app that picks a device in its own settings ignores it.
    pub playing: Vec<String>,
    /// The devices it is muted on in the Windows Volume mixer.
    pub muted: Vec<String>,
}

/// An app's icon as raw pixels, ready for a canvas: `width * height * 4` bytes of RGBA.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Icon {
    pub width: u32,
    pub height: u32,
    pub rgba: Vec<u8>,
}

pub trait AppRouting: Send + Sync {
    /// Every app that has an audio session on a playback device right now.
    fn apps(&self) -> Result<Vec<AudioApp>, String>;
    /// Every app that records right now; `playing` is then what it records from.
    fn recording(&self) -> Result<Vec<AudioApp>, String>;
    /// How many programs `apps` or `recording` has to leave out, or whose output or mute it can't tell, because Windows doesn't let us read them.
    /// Only those with a running stream.
    fn unreadable(&self) -> Result<usize, String>;
    /// Unmutes that process in the Windows Volume mixer, on every device it is muted on, and nothing else.
    fn unmute(&self, pid: u32) -> Result<(), String>;
    /// Pins an app to a device (`DeviceInfo::id`), or with `None` lets it follow the default again.
    fn assign(&self, pid: u32, device: Option<&str>) -> Result<(), String>;
    /// The icon Windows shows for that executable. `None` if it has none we can read.
    fn icon(&self, path: &str) -> Option<Icon>;
}

/// Lets every app that is pinned to one of `devices` follow the Windows default again, and names
/// them. For when the engine goes away: a pin outlives us, and an app pinned to a virtual device
/// nobody listens to is silent until someone finds the setting in Windows.
pub fn release(routing: &dyn AppRouting, devices: &[String]) -> Result<Vec<String>, String> {
    let mut released = Vec::new();
    for app in routing.apps()? {
        if app.device.as_ref().is_some_and(|pinned| devices.contains(pinned)) && routing.assign(app.pid, None).is_ok() && !released.contains(&app.name) {
            released.push(app.name);
        }
    }
    Ok(released)
}

/// The parts of Windows with the volume keys, the flyout, the taskbar slider and the volume settings. With an output of
/// its own, each of them takes that one for the default device and turns it instead of everything you hear (issue #200).
fn handles_volume(exe: &str) -> bool {
    let name = exe.rsplit('\\').next().unwrap_or(exe);
    ["explorer.exe", "ShellExperienceHost.exe", "ShellHost.exe", "sihost.exe", "SystemSettings.exe", "SndVol.exe"].iter().any(|n| name.eq_ignore_ascii_case(n))
}

/// Any EarMixer (installed, dev build, the freeseries CLI) plays the finished mix: moving it would break the chain.
fn is_us(exe: &str) -> bool {
    let name = exe.rsplit('\\').next().unwrap_or(exe).to_lowercase();
    ["earmixer", "earshotmixer", "freeseries"].iter().any(|n| name.starts_with(n))
}

/// The volume controls among `processes` (pid, executable) that are pinned to one of `ours`, which is asked for only if any is pinned at all.
fn pins_to_remove(processes: Vec<(u32, String)>, pinned: impl Fn(u32) -> Option<String>, ours: impl FnOnce() -> Vec<String>) -> Vec<(u32, String)> {
    let pins: Vec<_> = processes.into_iter().filter(|(_, exe)| handles_volume(exe)).filter_map(|(pid, exe)| Some((pid, exe, pinned(pid)?))).collect();
    let ours = if pins.is_empty() { Vec::new() } else { ours() };
    pins.into_iter().filter(|(.., device)| ours.contains(device)).map(|(pid, exe, _)| (pid, exe)).collect()
}

/// Lets Windows' own volume controls follow the default again where they are pinned to one of `ours`, and names them.
/// By process and not by audio session: most of them have none.
pub fn free_volume_controls(ours: impl FnOnce() -> Vec<String>) -> Result<Vec<String>, String> {
    let policy = Policy::open()?;
    let found = pins_to_remove(processes().map_err(|e| e.to_string())?, |pid| pinned_device(&policy, pid).ok().flatten(), ours);
    // All of them are tried before an error counts.
    let tried: Vec<_> = found.into_iter().map(|(pid, exe)| WindowsRouting.assign(pid, None).map(|()| exe)).collect();
    tried.into_iter().collect()
}

/// Everything `read` finds on `count` endpoints. One that fails (a device just being unplugged) costs what is on it, not
/// the rest. An error only if none could be read.
fn on_each<T, E>(count: u32, mut read: impl FnMut(u32, &mut Vec<T>) -> Result<(), E>) -> Result<Vec<T>, E> {
    let mut found = Vec::new();
    let mut failed = Vec::new();
    for i in 0..count {
        failed.extend(read(i, &mut found).err());
    }
    match failed.pop() {
        Some(e) if failed.len() + 1 == count as usize => Err(e),
        _ => Ok(found),
    }
}

pub struct WindowsRouting;

const DEVICE_ID_PREFIX: &str = "wasapi:"; // how cpal spells a device id; Windows' own id follows
const MMDEVAPI: &str = r"\\?\SWD#MMDEVAPI#";
const RENDER_INTERFACE: &str = "#{e6327cad-dcec-4949-ae8a-991e976a79d2}";
const POLICY_CLASS: &str = "Windows.Media.Internal.AudioPolicyConfig";
const IID_21H2: GUID = GUID::from_u128(0xab3d4648_e242_459f_b02f_541c70306324);
const IID_DOWNLEVEL: GUID = GUID::from_u128(0x2a59116d_6c4f_45e0_a74f_707e3fef9258);
/// IUnknown (3) + IInspectable (3) + 19 unused methods.
const SET_PERSISTED: usize = 25;
const GET_PERSISTED: usize = 26;

type SetFn = unsafe extern "system" fn(*mut c_void, u32, i32, i32, *mut c_void) -> HRESULT;
type GetFn = unsafe extern "system" fn(*mut c_void, u32, i32, i32, *mut *mut c_void) -> HRESULT;

/// The policy object, released on drop.
struct Policy(windows::core::IUnknown);

impl Policy {
    fn open() -> Result<Policy, String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let class = HSTRING::from(POLICY_CLASS);
            for iid in [IID_21H2, IID_DOWNLEVEL] {
                let mut raw: *mut c_void = std::ptr::null_mut();
                let class_abi: *mut c_void = std::mem::transmute_copy(&class);
                if roget(class_abi, &iid, &mut raw).is_ok() && !raw.is_null() {
                    return Ok(Policy(windows::core::IUnknown::from_raw(raw)));
                }
            }
            Err("this version of Windows doesn't offer per-app audio routing".into())
        }
    }

    /// The function at `index` of the object's vtable. The caller names its real signature.
    unsafe fn method<F: Copy>(&self, index: usize) -> F {
        unsafe {
            let vtable = *(self.0.as_raw() as *const *const *const c_void);
            std::mem::transmute_copy(&*vtable.add(index))
        }
    }
}

/// `RoGetActivationFactory` with an IID chosen at run time (the generated binding fixes it at compile time).
unsafe fn roget(class: *mut c_void, iid: &GUID, out: *mut *mut c_void) -> windows::core::Result<()> {
    #[link(name = "combase", kind = "raw-dylib")] // no import library needed: this toolchain has no combase.lib
    unsafe extern "system" {
        #[link_name = "RoGetActivationFactory"]
        fn raw(class: *mut c_void, iid: *const GUID, factory: *mut *mut c_void) -> HRESULT;
    }
    unsafe { raw(class, iid, out).ok() }
}

/// One app's stream or its remains on one device.
struct Session {
    pid: u32,
    device: String,
    active: bool,
    /// `None`: Windows doesn't say.
    muted: Option<bool>,
    volume: Option<ISimpleAudioVolume>,
}

/// Every app's session that isn't over, on the playback (`eRender`) or recording (`eCapture`) devices.
fn sessions(flow: EDataFlow) -> Result<Vec<Session>, String> {
    let scan = || -> windows::core::Result<Vec<Session>> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let endpoints = devices.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE)?;
            on_each(endpoints.GetCount()?, |i, found| {
                let endpoint = endpoints.Item(i)?;
                let id = {
                    let raw = endpoint.GetId()?;
                    let id = raw.to_string();
                    CoTaskMemFree(Some(raw.0 as *const c_void));
                    format!("{DEVICE_ID_PREFIX}{}", id?)
                };
                let manager: IAudioSessionManager2 = endpoint.Activate(CLSCTX_ALL, None)?;
                let sessions = manager.GetSessionEnumerator()?;
                for j in 0..sessions.GetCount()? {
                    let session: IAudioSessionControl2 = sessions.GetSession(j)?.cast()?;
                    let state = session.GetState()?;
                    let pid = session.GetProcessId()?;
                    // pid 0 is "System sounds"; our own engine plays the mix and must never be re-routed.
                    if state != AudioSessionStateExpired && pid != 0 && pid != std::process::id() {
                        let volume: Option<ISimpleAudioVolume> = session.cast().ok();
                        let muted = volume.as_ref().and_then(|v| v.GetMute().ok()).map(|m| m.as_bool());
                        found.push(Session { pid, device: id.clone(), active: state == AudioSessionStateActive, muted, volume });
                    }
                }
                Ok(())
            })
        }
    };
    scan().map_err(|e| e.to_string())
}

/// Whether Windows refuses to say what this process is. One that has already gone is no secret.
fn is_secret(pid: u32) -> bool {
    match unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) } {
        Ok(process) => {
            let _ = unsafe { CloseHandle(process) };
            executable_of(pid).is_none()
        }
        Err(e) => e.code() != ERROR_INVALID_PARAMETER.to_hresult(),
    }
}

/// The apps behind `sessions`, by process.
fn apps_of(sessions: &[Session], pinned: impl Fn(u32) -> Option<String>) -> Vec<AudioApp> {
    let mut apps: Vec<AudioApp> = Vec::new();
    let mut pids: Vec<u32> = sessions.iter().map(|s| s.pid).collect();
    pids.sort_unstable();
    pids.dedup();
    for pid in pids {
        let Some(path) = executable_of(pid).filter(|path| !is_us(path) && !handles_volume(path)) else { continue };
        let name = std::path::Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let name = description_of(&path).unwrap_or(name);
        let on = |wanted: fn(&Session) -> bool| {
            let mut on: Vec<String> = sessions.iter().filter(|s| s.pid == pid && wanted(s)).map(|s| s.device.clone()).collect();
            on.sort_unstable();
            on.dedup();
            on
        };
        apps.push(AudioApp { pid, name, device: pinned(pid), playing: on(|s| s.active), muted: on(|s| s.muted == Some(true)), path });
    }
    apps.sort_by_key(|a| a.name.to_lowercase());
    apps
}

/// Every process: its id and the file name of its executable.
fn processes() -> windows::core::Result<Vec<(u32, String)>> {
    use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)?;
        let mut entry = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
        let mut found = Vec::new();
        let mut next = Process32FirstW(snapshot, &mut entry);
        while next.is_ok() {
            let name = entry.szExeFile.split(|c| *c == 0).next().unwrap_or_default();
            found.push((entry.th32ProcessID, String::from_utf16_lossy(name)));
            next = Process32NextW(snapshot, &mut entry);
        }
        let _ = CloseHandle(snapshot);
        Ok(found)
    }
}

fn executable_of(pid: u32) -> Option<String> {
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buffer = [0u16; 1024];
        let mut len = buffer.len() as u32;
        let found = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buffer.as_mut_ptr()), &mut len);
        let _ = CloseHandle(process);
        found.ok()?;
        Some(String::from_utf16_lossy(&buffer[..len as usize]))
    }
}

impl AppRouting for WindowsRouting {
    fn apps(&self) -> Result<Vec<AudioApp>, String> {
        let policy = Policy::open()?;
        Ok(apps_of(&sessions(eRender)?, |pid| pinned_device(&policy, pid).ok().flatten()))
    }

    fn recording(&self) -> Result<Vec<AudioApp>, String> {
        let mut running = sessions(eCapture)?;
        running.retain(|s| s.active);
        Ok(apps_of(&running, |_| None))
    }

    fn unreadable(&self) -> Result<usize, String> {
        let policy = Policy::open()?;
        let is_running = |s: &Session| s.active;
        let playing: Vec<Session> = sessions(eRender)?.into_iter().filter(is_running).collect();
        let recording: Vec<Session> = sessions(eCapture)?.into_iter().filter(is_running).collect();
        let hidden = |s: &&Session| is_secret(s.pid) || executable_of(s.pid).is_some() && (s.muted.is_none() || pinned_device(&policy, s.pid).is_err());
        let pids: std::collections::HashSet<u32> = playing.iter().filter(hidden).chain(recording.iter().filter(|s| is_secret(s.pid))).map(|s| s.pid).collect();
        Ok(pids.len())
    }

    fn unmute(&self, pid: u32) -> Result<(), String> {
        for volume in sessions(eRender)?.into_iter().filter(|s| s.pid == pid && s.muted == Some(true)).filter_map(|s| s.volume) {
            unsafe { volume.SetMute(false, std::ptr::null()) }.map_err(|e| format!("Windows refused to unmute that app: {e}"))?;
        }
        Ok(())
    }

    fn assign(&self, pid: u32, device: Option<&str>) -> Result<(), String> {
        if device.is_some() && executable_of(pid).is_some_and(|path| handles_volume(&path)) {
            return Err("that is a part of Windows that handles the volume: with an output of its own, the volume keys would move only that one".into());
        }
        let policy = Policy::open()?;
        // An empty HSTRING (a null handle) clears the pin.
        let target = device.map(|id| HSTRING::from(format!("{MMDEVAPI}{}{RENDER_INTERFACE}", id.strip_prefix(DEVICE_ID_PREFIX).unwrap_or(id))));
        unsafe {
            let set: SetFn = policy.method(SET_PERSISTED);
            let handle: *mut c_void = target.as_ref().map_or(std::ptr::null_mut(), |h| std::mem::transmute_copy(h));
            // Communications too: Discord's "Default" output asks for that one, and unpinned it leads to
            // whatever Windows calls the communications device.
            for role in [eMultimedia, eConsole, eCommunications] {
                set(policy.0.as_raw(), pid, eRender.0, role.0, handle).ok().map_err(|e| format!("Windows refused to move that app: {e}"))?;
            }
        }
        Ok(())
    }

    fn icon(&self, path: &str) -> Option<Icon> {
        icon_of(path)
    }
}

/// The "File description" of an executable's version resource: what Task Manager shows as the app's name.
fn description_of(path: &str) -> Option<String> {
    use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
    unsafe {
        let path = HSTRING::from(path);
        let size = GetFileVersionInfoSizeW(&path, None);
        if size == 0 {
            return None;
        }
        let mut block = vec![0u8; size as usize];
        GetFileVersionInfoW(&path, None, size, block.as_mut_ptr() as *mut c_void).ok()?;
        let query = |key: &str| {
            let (mut value, mut len) = (std::ptr::null_mut::<c_void>(), 0u32);
            (VerQueryValueW(block.as_ptr() as *const c_void, &HSTRING::from(key), &mut value, &mut len).as_bool() && len > 0).then_some((value, len))
        };
        // The strings are filed under the language and code page the resource was built with.
        let (translation, _) = query(r"\VarFileInfo\Translation")?;
        let [language, code_page] = *(translation as *const [u16; 2]);
        let (text, len) = query(&format!(r"\StringFileInfo\{language:04x}{code_page:04x}\FileDescription"))?;
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(text as *const u16, len as usize));
        // Some resources (Spotify's) claim a length that runs past the terminator into the next entry.
        let text = text.split('\0').next().unwrap_or_default().trim();
        (!text.is_empty()).then(|| text.to_string())
    }
}

/// `None`: it follows the Windows default. An error: Windows doesn't say.
fn pinned_device(policy: &Policy, pid: u32) -> windows::core::Result<Option<String>> {
    unsafe {
        let get: GetFn = policy.method(GET_PERSISTED);
        let mut handle: *mut c_void = std::ptr::null_mut();
        get(policy.0.as_raw(), pid, eRender.0, eMultimedia.0, &mut handle).ok()?;
        let id: HSTRING = std::mem::transmute(handle); // takes ownership, frees on drop
        let id = id.to_string();
        let id = id.strip_prefix(MMDEVAPI).unwrap_or(&id);
        let id = id.strip_suffix(RENDER_INTERFACE).unwrap_or(id);
        Ok((!id.is_empty()).then(|| format!("{DEVICE_ID_PREFIX}{id}")))
    }
}

/// The shell's large (32 px) icon for a file, read out of GDI as top-down RGBA.
fn icon_of(path: &str) -> Option<Icon> {
    use windows::Win32::Graphics::Gdi::{DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS};
    use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
    use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
    use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, ICONINFO};

    // The shell hands out one icon at a time: asked from several threads at once, all but one call fail.
    static SHELL: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _one_at_a_time = SHELL.lock().unwrap_or_else(|e| e.into_inner());
    unsafe {
        let mut info = SHFILEINFOW::default();
        let found = SHGetFileInfoW(&HSTRING::from(path), FILE_FLAGS_AND_ATTRIBUTES(0), Some(&mut info), size_of::<SHFILEINFOW>() as u32, SHGFI_ICON | SHGFI_LARGEICON);
        if found == 0 || info.hIcon.is_invalid() {
            return None;
        }
        let mut parts = ICONINFO::default();
        let pixels = (|| {
            GetIconInfo(info.hIcon, &mut parts).ok()?;
            let mut shape = BITMAP::default();
            if GetObjectW(parts.hbmColor.into(), size_of::<BITMAP>() as i32, Some(&mut shape as *mut _ as *mut c_void)) == 0 {
                return None;
            }
            let (width, height) = (shape.bmWidth as u32, shape.bmHeight as u32);
            let mut header = BITMAPINFO {
                // A negative height asks for the rows top-down, the order a canvas wants.
                bmiHeader: BITMAPINFOHEADER { biSize: size_of::<BITMAPINFOHEADER>() as u32, biWidth: width as i32, biHeight: -(height as i32), biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() },
                ..Default::default()
            };
            let mut bgra = vec![0u8; (width * height * 4) as usize];
            let screen = GetDC(None);
            let rows = GetDIBits(screen, parts.hbmColor, 0, height, Some(bgra.as_mut_ptr() as *mut c_void), &mut header, DIB_RGB_COLORS);
            ReleaseDC(None, screen);
            if rows == 0 {
                return None;
            }
            // Icons from before Windows XP carry no alpha channel at all: every pixel reads transparent.
            let opaque = bgra.chunks_exact(4).all(|p| p[3] == 0);
            for p in bgra.chunks_exact_mut(4) {
                p.swap(0, 2);
                if opaque {
                    p[3] = 255;
                }
            }
            Some(Icon { width, height, rgba: bgra })
        })();
        if !parts.hbmColor.is_invalid() {
            let _ = DeleteObject(parts.hbmColor.into());
        }
        if !parts.hbmMask.is_invalid() {
            let _ = DeleteObject(parts.hbmMask.into());
        }
        let _ = DestroyIcon(info.hIcon);
        pixels
    }
}

#[cfg(test)]
mod tests {
    use super::{AppRouting, AudioApp, Icon};
    use std::sync::Mutex;

    struct Fake(Mutex<Vec<AudioApp>>);
    impl AppRouting for Fake {
        fn apps(&self) -> Result<Vec<AudioApp>, String> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn recording(&self) -> Result<Vec<AudioApp>, String> {
            Ok(vec![])
        }
        fn unreadable(&self) -> Result<usize, String> {
            Ok(0)
        }
        fn unmute(&self, _: u32) -> Result<(), String> {
            Ok(())
        }
        fn assign(&self, pid: u32, device: Option<&str>) -> Result<(), String> {
            self.0.lock().unwrap().iter_mut().filter(|a| a.pid == pid).for_each(|a| a.device = device.map(str::to_string));
            Ok(())
        }
        fn icon(&self, _: &str) -> Option<Icon> {
            None
        }
    }

    #[test]
    fn release_frees_only_the_apps_on_our_devices() {
        let app = |pid, name: &str, device: Option<&str>| AudioApp { pid, name: name.into(), path: String::new(), device: device.map(str::to_string), playing: vec![], muted: vec![] };
        let fake = Fake(Mutex::new(vec![app(1, "Discord", Some("media")), app(2, "Discord", Some("media")), app(3, "Game", None), app(4, "Spotify", Some("speakers"))]));
        assert_eq!(super::release(&fake, &["media".into(), "main".into()]).unwrap(), ["Discord"]);
        let pins: Vec<_> = fake.apps().unwrap().into_iter().map(|a| a.device).collect();
        assert_eq!(pins, [None, None, None, Some("speakers".to_string())], "the user's own pin to a real device is none of our business");
    }

    #[test]
    fn volume_controls_are_left_alone_and_lose_only_pins_to_our_devices() {
        for exe in [r"C:\WINDOWS\Explorer.EXE", r"C:\Windows\SystemApps\ShellExperienceHost_cw5n1h2txyewy\ShellExperienceHost.exe", r"C:\WINDOWS\system32\shellhost.exe", "SndVol.exe"] {
            assert!(super::handles_volume(exe), "{exe}");
        }
        for exe in [r"C:\Games\explorer.exe\game.exe", "iexplorer.exe", "chrome.exe"] {
            assert!(!super::handles_volume(exe), "{exe}");
        }
        let processes = || [(1, "explorer.exe"), (2, "ShellExperienceHost.exe"), (3, "chrome.exe"), (4, "SndVol.exe"), (5, "ShellHost.exe")].map(|(pid, exe)| (pid, exe.to_string())).to_vec();
        let pinned = |pid| [(1, "media"), (2, "main"), (3, "media"), (4, "speakers")].into_iter().find(|(p, _)| *p == pid).map(|(_, device)| device.to_string());
        let removed = super::pins_to_remove(processes(), pinned, || vec!["main".into(), "media".into()]);
        assert_eq!(removed.iter().map(|(pid, _)| *pid).collect::<Vec<_>>(), [1, 2], "an app keeps its channel, and a pin to a real device is the user's own");
        assert!(super::pins_to_remove(processes(), |_| None, || panic!("nothing is pinned: no need to list devices")).is_empty());
    }

    #[test]
    fn the_process_list_has_us_in_it() {
        assert!(super::processes().unwrap().iter().any(|(pid, exe)| *pid == std::process::id() && exe.ends_with(".exe")));
    }

    /// The app asks for every icon at once, from worker threads.
    #[test]
    fn apps_go_by_the_name_they_give_themselves() {
        assert_eq!(super::description_of(r"C:\Windows\explorer.exe").as_deref(), Some("Windows Explorer"));
        assert_eq!(super::description_of(r"C:\Windows\no-such.exe"), None);
    }

    #[test]
    fn icons_survive_being_fetched_in_parallel() {
        let exes = ["explorer.exe", "notepad.exe", "regedit.exe", r"System32\cmd.exe", r"System32\taskmgr.exe", r"System32\control.exe", r"System32\calc.exe"];
        let threads: Vec<_> = exes.into_iter().map(|exe| std::thread::spawn(move || (exe, super::icon_of(&format!(r"C:\Windows\{exe}")).is_some()))).collect();
        let missing: Vec<_> = threads.into_iter().map(|t| t.join().unwrap()).filter(|(_, found)| !found).map(|(exe, _)| exe).collect();
        assert!(missing.is_empty(), "no icon for {missing:?}");
    }

    #[test]
    fn a_process_that_is_gone_is_no_secret() {
        assert!(!super::is_secret(std::process::id()));
        assert!(!super::is_secret(0x7fff_fff0), "no process has this id");
    }

    #[test]
    fn one_bad_endpoint_does_not_hide_the_apps_on_the_others() {
        let read = |bad: &'static [u32]| move |i, found: &mut Vec<u32>| if bad.contains(&i) { Err("device invalidated") } else { Ok(found.push(i)) };
        assert_eq!(super::on_each(3, read(&[1])), Ok(vec![0, 2]));
        assert_eq!(super::on_each(2, read(&[0, 1])), Err("device invalidated"), "nothing could be read: that is not \"no apps\"");
        assert_eq!(super::on_each(0, read(&[])), Ok(vec![]));
    }
}
