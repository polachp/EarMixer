//! The audio backend on WASAPI directly, without cpal. One thread per session: the render
//! endpoint's event wakes it every period, it drains every channel's loopback, runs the channel
//! EQ and volume, mixes, runs the output EQ and the limiter, and writes the render buffer. No
//! second thread and no hand-off between threads, which is where the cpal backend spent 12 to
//! 40 ms (`docs/roadmap.md`, the lowlat spike). Same `Feed` logic as the cpal backend for
//! priming and easing, so a sound that starts from silence is never cut.

#![allow(unsafe_op_in_unsafe_fn)] // whole functions are unsafe here, block by block would say nothing more

use crate::denoise::{self, ChannelDenoise};
use crate::engine::{apply_gain, fit, peak_of, AudioBackend, ChannelDsp, DeviceInfo, Dsp, Mix, CHAT};
use crate::effects::Compressor;
use crate::eq::{Eq, Limiter};
use crate::wasapi::{join_pro_audio, Playback, SETTLED_AFTER_MS};
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::Arc;
use std::time::Instant;
use windows::core::{implement, Owned, GUID, PCWSTR};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Foundation::{HANDLE, PROPERTYKEY, WAIT_OBJECT_0};
use windows::Win32::Media::Audio::*;
use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioEndpointVolumeCallback, IAudioEndpointVolumeCallback_Impl};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

/// How cpal spells a device id, and what the app has stored: "wasapi:" then Windows' own id.
pub(crate) const ID_PREFIX: &str = "wasapi:";
const IEEE_FLOAT: GUID = GUID::from_u128(0x00000003_0000_0010_8000_00aa00389b71);
const WAVE_FORMAT_EXTENSIBLE: u16 = 0xFFFE;
const WAVE_FORMAT_IEEE_FLOAT: u16 = 3;
/// 200 ms, in the 100 ns units WASAPI counts in.
pub(crate) const CAPTURE_BUFFER_HNS: i64 = 2_000_000;
/// The output holds two 10 ms periods after a wake, so it is empty about three after it.
const LATE_WAKE_MS: f64 = 30.0;
/// A wake later than this is the PC back from sleep.
const ASLEEP_MS: f64 = 5000.0;
/// Every endpoint seen so far runs 10 ms periods. A shorter one keeps this lead all the same: nobody has tried less.
const PERIOD_MS: usize = 10;
/// How often a volume is read although nothing said it changed, and how often if Windows won't tell us.
const VOLUME_CHECK_MS: u64 = 1000;
const VOLUME_POLL_MS: u64 = 50;
/// An output that gave no sign for this many seconds has stopped, if it had been going for this many wakes.
const STOPPED_AFTER: u32 = 3;
const GOING_AFTER: u32 = 1000;
/// The channel whose device is the Windows default.
const MAIN: &str = "main";

pub struct Native;

/// The stream ends when this is dropped.
pub struct Session {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Session {
    fn drop(&mut self) {
        self.stop.store(true, Relaxed);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

pub(crate) struct Format {
    pub(crate) rate: u32,
    pub(crate) channels: usize,
}

/// Memory Windows handed out with something in it, given back when we are done with it.
pub(crate) struct Handed<T>(pub *mut T);
impl<T> Drop for Handed<T> {
    fn drop(&mut self) {
        unsafe { CoTaskMemFree(Some(self.0 as *const std::ffi::c_void)) }
    }
}

pub(crate) unsafe fn id_of(device: &IMMDevice) -> Result<String, String> {
    let id = Handed(device.GetId().map_err(|e| e.to_string())?.0);
    PCWSTR(id.0).to_string().map_err(|e| e.to_string())
}

/// The endpoint's mix format, if it is what shared mode gives everyone: float samples.
pub(crate) unsafe fn format_of(client: &IAudioClient) -> Result<(Format, Handed<WAVEFORMATEX>), String> {
    let owned = Handed(client.GetMixFormat().map_err(|e| e.to_string())?);
    let f = owned.0;
    let tag = (*f).wFormatTag;
    let float = tag == WAVE_FORMAT_IEEE_FLOAT || (tag == WAVE_FORMAT_EXTENSIBLE && std::ptr::read_unaligned(std::ptr::addr_of!((*(f as *const WAVEFORMATEXTENSIBLE)).SubFormat)) == IEEE_FLOAT);
    if !float || (*f).wBitsPerSample != 32 {
        return Err("the endpoint's shared-mode format is not 32-bit float".into());
    }
    Ok((Format { rate: (*f).nSamplesPerSec, channels: (*f).nChannels as usize }, owned))
}

/// Asks Windows to convert between `rate` and the endpoint's own when they differ: rewrites the
/// format to `rate` and returns the stream flags that make Windows resample. Many USB DACs and
/// headset mics run at 44.1 kHz; without this their channel or the mic was simply left out.
pub(crate) unsafe fn at_rate(format: &Handed<WAVEFORMATEX>, rate: u32) -> u32 {
    let f = format.0;
    if (*f).nSamplesPerSec == rate {
        return 0;
    }
    let block = (*f).nBlockAlign as u32;
    (*f).nSamplesPerSec = rate;
    (*f).nAvgBytesPerSec = rate * block;
    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY
}

pub(crate) fn enumerator() -> Result<IMMDeviceEnumerator, String> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(|e| e.to_string())
    }
}

pub(crate) fn device(id: &str) -> Result<IMMDevice, String> {
    let raw = id.strip_prefix(ID_PREFIX).unwrap_or(id);
    let wide: Vec<u16> = raw.encode_utf16().chain([0]).collect();
    unsafe { enumerator()?.GetDevice(PCWSTR(wide.as_ptr())).map_err(|e| format!("device {raw}: {e}")) }
}

/// Windows offers this device right now: it is plugged in and not disabled.
pub(crate) fn is_listed(id: &str) -> bool {
    device(id).and_then(|d| unsafe { d.GetState() }.map_err(|e| e.to_string())).is_ok_and(|state| state == DEVICE_STATE_ACTIVE)
}

/// Which hardware an endpoint sits on, as "{1}.USB\VID_046D&PID_0AC4&MI_00\...". Not in Microsoft's
/// headers, but there on every endpoint; where it isn't, the caller has no receiver to listen to.
const PKEY_HARDWARE: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0xb3f8fa53_0004_438e_9003_51a46e139bfc), pid: 2 };

/// USB vendor and product id of the device behind an endpoint. `None`: it isn't on USB.
pub(crate) fn usb_ids(id: &str) -> Option<(u16, u16)> {
    let path = unsafe { device(id).ok()?.OpenPropertyStore(STGM_READ).ok()?.GetValue(&PKEY_HARDWARE).ok()? }.to_string();
    usb_ids_in(&path)
}

fn usb_ids_in(path: &str) -> Option<(u16, u16)> {
    let path = path.to_ascii_uppercase();
    let after = |tag: &str| u16::from_str_radix(path.split_once(tag)?.1.get(..4)?, 16).ok();
    path.contains("USB\\").then(|| after("VID_").zip(after("PID_")))?
}

impl AudioBackend for Native {
    type Session = Session;

    fn outputs(&self) -> Result<Vec<DeviceInfo>, String> {
        unsafe {
            let all = enumerator()?.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE).map_err(|e| e.to_string())?;
            let mut found = Vec::new();
            for i in 0..all.GetCount().map_err(|e| e.to_string())? {
                let d = all.Item(i).map_err(|e| e.to_string())?;
                let id = id_of(&d)?;
                let name = d.OpenPropertyStore(STGM_READ).and_then(|s| s.GetValue(&PKEY_Device_FriendlyName)).map(|v| v.to_string()).unwrap_or_default();
                let Ok(client) = d.Activate::<IAudioClient>(CLSCTX_ALL, None) else { continue };
                let Ok((format, _)) = format_of(&client) else { continue };
                // A spatial renderer offers dynamic objects; with spatial sound off there are none.
                let spatial = d.Activate::<ISpatialAudioClient>(CLSCTX_ALL, None).and_then(|c| c.GetMaxDynamicObjectCount()).is_ok_and(|objects| objects > 0);
                found.push(DeviceInfo { id: format!("{ID_PREFIX}{id}"), name, channels: format.channels as u16, sample_rate: format.rate, spatial });
            }
            Ok(found)
        }
    }

    fn open(&self, mix: &Mix, dsp: Arc<Dsp>, on_lost: Box<dyn Fn() + Send + Sync>) -> Result<Session, String> {
        let mix = mix.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let stopping = stop.clone();
        // Everything WASAPI is created on the thread that will use it.
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let thread = std::thread::Builder::new()
            .name("audio".into())
            .spawn(move || {
                let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
                match unsafe { start(&mix, &dsp) } {
                    Ok(session) => {
                        let _ = ready_tx.send(Ok(()));
                        if let Err(e) = unsafe { run(session, &dsp, &stopping) } {
                            log::error!("audio session died: {e}");
                            on_lost();
                        }
                    }
                    Err(e) => {
                        let _ = ready_tx.send(Err(e));
                    }
                }
            })
            .map_err(|e| e.to_string())?;
        ready_rx.recv().map_err(|_| "the audio thread ended before it started".to_string())??;
        Ok(Session { stop, thread: Some(thread) })
    }
}

struct Capture {
    channel: String,
    client: IAudioClient,
    reader: IAudioCaptureClient,
    in_ch: usize,
    eq: Eq,
    compressor: Compressor,
    /// Chat's noise removal; `None` on the other channels and when the device is not at 48 kHz.
    denoise: Option<Box<ChannelDenoise>>,
    dsp: Arc<ChannelDsp>,
    scratch: Vec<f32>,
    woke_ms: u64,
    /// The device position the next packet starts at, if nothing is lost in between.
    next_position: u64,
    /// Silence played into the channel's own device for as long as we capture it (see `keep_awake`).
    awake: Option<(IAudioClient, IAudioRenderClient, u32)>,
    /// The channel device's own volume and mute in Windows. Loopback hands us the sound before
    /// Windows applies them, so muting "EarMixer Main" or turning it down did nothing until we did.
    windows_volume: Option<WindowsVolume>,
    /// The gain last applied, ours and Windows' together (Main's is the whole mix's: `Dsp::volume`), to ramp from on a change instead of clicking.
    heard: f32,
}

/// The gain Windows would apply for this endpoint: 0 when muted or at the bottom of the slider. `None`: it doesn't say.
unsafe fn windows_gain(v: &IAudioEndpointVolume) -> Option<f32> {
    if v.GetMute().is_ok_and(|m| m.as_bool()) || v.GetMasterVolumeLevelScalar().is_ok_and(|s| s <= 0.0) {
        return Some(0.0);
    }
    v.GetMasterVolumeLevel().ok().map(|db| 10f32.powf(db / 20.0))
}

/// Windows calls this, on a thread of its own, when someone moves the slider or mutes.
#[implement(IAudioEndpointVolumeCallback)]
struct VolumeChanged(Box<dyn Fn() + Send + Sync>);

impl IAudioEndpointVolumeCallback_Impl for VolumeChanged_Impl {
    fn OnNotify(&self, _: *mut AUDIO_VOLUME_NOTIFICATION_DATA) -> windows::core::Result<()> {
        (self.0)();
        Ok(())
    }
}

/// Listens to one device's volume and mute until it is dropped.
pub struct VolumeWatch {
    endpoint: IAudioEndpointVolume,
    callback: IAudioEndpointVolumeCallback,
}

// Both are free-threaded: made, and let go, on threads of the multithreaded apartment (`enumerator`).
unsafe impl Send for VolumeWatch {}

impl VolumeWatch {
    /// `changed` runs on a thread of Windows' own, which must not be kept waiting.
    pub(crate) fn start(endpoint: IAudioEndpointVolume, changed: impl Fn() + Send + Sync + 'static) -> windows::core::Result<VolumeWatch> {
        let callback: IAudioEndpointVolumeCallback = VolumeChanged(Box::new(changed)).into();
        unsafe { endpoint.RegisterControlChangeNotify(&callback)? };
        Ok(VolumeWatch { endpoint, callback })
    }
}

impl Drop for VolumeWatch {
    fn drop(&mut self) {
        let _ = unsafe { self.endpoint.UnregisterControlChangeNotify(&self.callback) };
    }
}

/// A gain that is read when it changed, and now and then in case nobody said so.
struct Followed {
    changed: Arc<AtomicBool>,
    every_ms: u64,
    read_ms: u64,
    gain: f32,
}

impl Followed {
    /// `read`: `None` when it can't be read, and the last gain stands.
    fn gain(&mut self, now_ms: u64, read: impl FnOnce() -> Option<f32>) -> f32 {
        if self.changed.swap(false, Relaxed) || now_ms.saturating_sub(self.read_ms) >= self.every_ms {
            (self.read_ms, self.gain) = (now_ms, read().unwrap_or(self.gain));
        }
        self.gain
    }
}

/// A channel device's volume in Windows. Reading it is three calls into the Windows audio service, each of
/// which the audio thread waits for: at every wake that was 1200 a second. So it is read when it changed.
struct WindowsVolume {
    endpoint: IAudioEndpointVolume,
    /// `None`: Windows doesn't tell us, and it is polled.
    _watch: Option<VolumeWatch>,
    followed: Followed,
}

impl WindowsVolume {
    unsafe fn follow(endpoint: IAudioEndpointVolume) -> WindowsVolume {
        let changed = Arc::new(AtomicBool::new(false));
        let heard = changed.clone();
        // First the callback, then the first look: a change in between is seen.
        let watch = VolumeWatch::start(endpoint.clone(), move || heard.store(true, Relaxed))
            .map_err(|e| log::warn!("Windows doesn't say when a volume changes, looking every {VOLUME_POLL_MS} ms: {e}"))
            .ok();
        let gain = windows_gain(&endpoint).unwrap_or(1.0);
        let every_ms = if watch.is_some() { VOLUME_CHECK_MS } else { VOLUME_POLL_MS };
        WindowsVolume { endpoint, _watch: watch, followed: Followed { changed, every_ms, read_ms: 0, gain } }
    }

    unsafe fn gain(&mut self, now_ms: u64) -> f32 {
        self.followed.gain(now_ms, || windows_gain(&self.endpoint))
    }
}

/// A stream opening or closing on an idle EarMixer device (a notification sound, a Discord call
/// starting) stalled all of Windows audio for a moment: our loopback, the mic, the cable
/// (2026-11-16: every system sound, cold, three of three; with a silent stream held open, none of
/// three). So the device is never idle: we play silence into it while we capture it.
unsafe fn keep_awake(from: &IMMDevice) -> Result<(IAudioClient, IAudioRenderClient, u32), String> {
    let client: IAudioClient = from.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
    let (_, format) = format_of(&client)?;
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, 0, 1_000_000, 0, format.0, None).map_err(|e| e.to_string())?;
    let writer: IAudioRenderClient = client.GetService().map_err(|e| e.to_string())?;
    let size = client.GetBufferSize().map_err(|e| e.to_string())?;
    client.Start().map_err(|e| e.to_string())?;
    Ok((client, writer, size))
}

/// Tops the silent stream up; it holds 100 ms, and we come by every 10.
unsafe fn top_up((client, writer, size): &(IAudioClient, IAudioRenderClient, u32)) {
    let free = size - client.GetCurrentPadding().unwrap_or(*size);
    if free > 0 && writer.GetBuffer(free).is_ok() {
        let _ = writer.ReleaseBuffer(free, AUDCLNT_BUFFERFLAGS_SILENT.0 as u32);
    }
}

struct Running {
    render: IAudioClient,
    writer: IAudioRenderClient,
    event: Owned<HANDLE>,
    out_size: u32,
    out_ch: usize,
    rate: u32,
    captures: Vec<Capture>,
    master: Eq,
    limiter: Limiter,
    playback: Playback,
}

/// How often the endpoint's engine runs, in 100 ns units, and never less than `PERIOD_MS`.
unsafe fn period_hns(client: &IAudioClient) -> usize {
    let mut hns = 0i64;
    let _ = client.GetDevicePeriod(Some(&mut hns), None);
    (hns.max(0) as usize).max(PERIOD_MS * 10_000)
}

/// Whether to end a session whose output gave no sign for `seconds` although it reports no error: opening it
/// again may bring it back. One that has hardly been going in this session is left alone: opening it again is
/// what was just tried, and would go on for ever. `wakes`: how often it woke us. Sleep doesn't count, Windows
/// stops the wait's clock for it.
fn stopped(seconds: u32, wakes: u32) -> bool {
    seconds >= STOPPED_AFTER && wakes >= GOING_AFTER
}

unsafe fn start(mix: &Mix, dsp: &Arc<Dsp>) -> Result<Running, String> {
    let to = device(&mix.to)?;
    let mut render: IAudioClient = to.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
    let (out, out_format) = format_of(&render)?;
    // Everything runs at the channels' rate (the virtual device's); the output is converted to it.
    let first = mix.sources.iter().find_map(|s| device(&s.from).ok()?.Activate::<IAudioClient>(CLSCTX_ALL, None).ok().and_then(|c| format_of(&c).ok()));
    let (rate, out_ch) = (first.map_or(out.rate, |(f, _)| f.rate), out.channels);
    let out_period = period_hns(&render);
    let mut period = out_period.div_ceil(10_000); // whole ms

    // The output before the channels: one that refuses costs the session that is playing nothing.
    let convert = at_rate(&out_format, rate);
    if convert != 0 {
        log::info!("output runs at {} Hz: Windows converts from {rate} Hz", out.rate);
    }
    // Room for the deepest lead (60 ms; the default is 22). Room is not delay: only the lead is ever filled.
    let flags = AUDCLNT_STREAMFLAGS_EVENTCALLBACK | convert;
    let room_hns = (Playback::deepest_ms(period) + 8) as i64 * 10_000;
    if let Err(e) = render.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, room_hns, 0, out_format.0, None) {
        log::info!("output: no room for {} ms ({e}), taking what it gives", room_hns / 10_000);
        render = to.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?; // a client that failed once is not asked again
        render.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 0, 0, out_format.0, None).map_err(|e| format!("output: {e}"))?;
    }

    let mut captures = Vec::new();
    for source in &mix.sources {
        let Ok(from) = device(&source.from) else {
            log::warn!("channel {}: its device is gone, leaving it out", source.channel);
            continue;
        };
        let client: IAudioClient = from.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
        let (input, in_format) = format_of(&client)?;
        // One device set to another rate than the rest in Windows: Windows converts it, or it is left out.
        let convert = at_rate(&in_format, rate);
        if convert != 0 {
            log::info!("channel {}: runs at {} Hz, converted to {rate} Hz", source.channel, input.rate);
        }
        // The default buffer holds two packets. Three are waiting whenever our wake comes a little late at the
        // wrong moment, and the third is lost. Room costs no delay: it is only used when we are late.
        if let Err(e) = client.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK | convert, CAPTURE_BUFFER_HNS, 0, in_format.0, None) {
            if convert == 0 {
                return Err(format!("channel {}: {e}", source.channel));
            }
            log::warn!("channel {}: Windows doesn't convert it ({e}); leaving it out", source.channel);
            continue;
        }
        let reader: IAudioCaptureClient = client.GetService().map_err(|e| e.to_string())?;
        let channel = dsp.channel(&source.channel);
        period = period.max(period_hns(&client).div_ceil(10_000));
        let awake = keep_awake(&from).map_err(|e| log::warn!("channel {}: not kept awake, a sound starting on it may stall audio: {e}", source.channel)).ok();
        let windows_volume = from.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None).map_err(|e| log::warn!("channel {}: Windows' volume for it is not followed: {e}", source.channel)).ok();
        let windows_volume = windows_volume.map(|v| WindowsVolume::follow(v));
        captures.push(Capture {
            heard: windows_volume.as_ref().filter(|_| source.channel != MAIN).map_or(1.0, |v| v.followed.gain) * channel.volume(),
            windows_volume,
            awake,
            channel: source.channel.clone(),
            eq: Eq::new(&channel.eq.get(), rate as f64, out_ch),
            compressor: Compressor::new(&channel.compressor.get(), rate as f32, out_ch),
            denoise: (source.channel == CHAT && input.rate == denoise::RATE && rate == denoise::RATE).then(Box::default),
            woke_ms: 0,
            next_position: 0,
            client,
            reader,
            in_ch: input.channels,
            dsp: channel,
            scratch: Vec::new(),
        });
        let room = captures.last().and_then(|c: &Capture| c.client.GetBufferSize().ok()).unwrap_or(0) as usize * 1000 / rate as usize;
        log::info!("channel {}: {} ch -> {out_ch} ch at {rate} Hz (native, room for {room} ms of capture)", source.channel, input.channels);
    }
    if captures.is_empty() {
        return Err("none of the EarMixer audio devices can be captured".into());
    }

    let event = Owned::new(CreateEventW(None, false, false, PCWSTR::null()).map_err(|e| e.to_string())?);
    render.SetEventHandle(*event).map_err(|e| e.to_string())?;
    let writer: IAudioRenderClient = render.GetService().map_err(|e| e.to_string())?;
    let out_size = render.GetBufferSize().map_err(|e| e.to_string())?;
    let master = Eq::new(&dsp.eq.get(), rate as f64, out_ch);
    let playback = Playback::new(captures.len(), rate as usize, out_ch, (rate as usize * out_period).div_ceil(10_000_000), period, out_size as usize);
    for c in &captures {
        c.client.Start().map_err(|e| e.to_string())?;
    }
    render.Start().map_err(|e| e.to_string())?;
    Ok(Running { render, writer, event, out_size, out_ch, rate, captures, master, limiter: Limiter::new(rate as f64), playback })
}

/// Drains everything the device has for this channel, `lane` of `playback`, into its queue.
/// `windows` is what Windows' own volume of its device makes of it; 1 for Main, whose volume is the whole mix's.
unsafe fn drain(c: &mut Capture, playback: &mut Playback, lane: usize, dsp: &Dsp, out_ch: usize, now_ms: u64, wake_gap_ms: f64, windows: f32, rate: f32) -> windows::core::Result<()> {
    loop {
        if c.reader.GetNextPacketSize()? == 0 {
            return Ok(());
        }
        let (mut data, mut got, mut flags, mut position) = (std::ptr::null_mut::<u8>(), 0u32, 0u32, 0u64);
        c.reader.GetBuffer(&mut data, &mut got, &mut flags, Some(&mut position), None)?;
        let waking = playback.lanes[lane].silent(now_ms);
        if waking {
            c.woke_ms = now_ms;
        }
        if flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY.0 as u32 != 0 && !waking && now_ms - c.woke_ms >= SETTLED_AFTER_MS {
            // Frames the device counted that never reached us. None: Windows' own engine hiccuped upstream.
            let lost = position.saturating_sub(c.next_position);
            log::warn!("{} capture glitch: {lost} frames lost; this wake came {wake_gap_ms:.0} ms after the one before", c.channel);
        }
        c.next_position = position + got as u64;
        let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
        let samples = std::slice::from_raw_parts(data as *const f32, got as usize * c.in_ch);
        if let Some(preset) = c.dsp.eq.take_changed() {
            c.eq.retune(&preset);
        }
        if let Some(changed) = c.dsp.compressor.take_changed() {
            c.compressor.retune(&changed);
        }
        c.scratch.clear();
        for frame in samples.chunks_exact(c.in_ch) {
            if silent {
                c.scratch.extend(std::iter::repeat_n(0.0, out_ch));
            } else {
                c.scratch.extend(fit(frame, out_ch));
            }
        }
        c.dsp.demo.over(&mut c.scratch, out_ch, rate);
        let analysing = dsp.analysing();
        if analysing {
            c.dsp.tap(false, &c.scratch, out_ch, rate);
        }
        // Before the compressor, or its boost would lift the noise before it is taken out.
        if let Some(d) = c.denoise.as_mut() {
            d.process(&mut c.scratch, out_ch, c.dsp.noise_removal(), waking);
        }
        c.dsp.reduction.feed(&[c.compressor.process(&mut c.scratch)]); // before the EQ, so a bass boost doesn't set it off
        let before_eq = peak_of(&c.scratch);
        c.eq.follow(!dsp.bypassed(), dsp.loud());
        c.eq.process(&mut c.scratch);
        if analysing {
            c.dsp.tap(true, &c.scratch, out_ch, rate);
        }
        let gain = windows * c.dsp.volume();
        apply_gain(&mut c.scratch, out_ch, &mut c.heard, gain);
        c.dsp.feed_levels(before_eq, gain, &c.scratch);
        playback.take_in(lane, now_ms, &c.scratch);
        c.reader.ReleaseBuffer(got)?;
    }
}

unsafe fn run(mut s: Running, dsp: &Arc<Dsp>, stop: &AtomicBool) -> Result<(), String> {
    join_pro_audio();
    let started = Instant::now();
    let mut stats = (u32::MAX, 0u32, 0u64, 0u32); // padding at wake: min, max, sum, count, over the first seconds
    let (mut last_wake, mut late) = (Instant::now(), (0u32, 0f64)); // late wakes this second: how many, the worst
    let (mut working, mut work) = (false, 0f64); // since the last wake; the longest any wake kept us busy this second, in ms
    let (mut seconds_without, mut wakes) = (0u32, 0u32); // the output's event: seconds since the last one, and how many came
    dsp.set_volume(s.captures.iter().find(|c| c.channel == MAIN).and_then(|c| c.windows_volume.as_ref()).map_or(1.0, |v| v.followed.gain));
    let mut heard = dsp.volume();
    let result = loop {
        if std::mem::take(&mut working) {
            work = work.max(last_wake.elapsed().as_secs_f64() * 1000.0);
        }
        if stop.load(Relaxed) {
            break Ok(());
        }
        if WaitForSingleObject(*s.event, 1000) != WAIT_OBJECT_0 {
            // A second without the render event: is the device gone?
            if let Err(e) = s.render.GetCurrentPadding() {
                break Err(format!("output: {e}"));
            }
            seconds_without += 1;
            if stopped(seconds_without, wakes) {
                break Err(format!("output: no sign of it for {seconds_without} s, and no error"));
            }
            if seconds_without == STOPPED_AFTER {
                log::warn!("the output gives no sign and no error; waiting for it");
            }
            continue;
        }
        (seconds_without, wakes) = (0, wakes.saturating_add(1));
        let now_ms = started.elapsed().as_millis() as u64;
        let gap_ms = last_wake.elapsed().as_secs_f64() * 1000.0;
        last_wake = Instant::now();
        working = true;
        if gap_ms > LATE_WAKE_MS && gap_ms < ASLEEP_MS {
            late = (late.0 + 1, late.1.max(gap_ms));
        }
        for a in s.captures.iter().filter_map(|c| c.awake.as_ref()) {
            top_up(a);
        }
        // Main is the Windows default, so it is what the volume keys, the taskbar slider and mute move, and
        // they are expected to move everything you hear: it is the volume of the whole mix, applied after the limiter.
        // ponytail: Main is assumed to be the Windows default (EarMixer makes it so); follow the actual default if users move it.
        let volume = s.captures.iter_mut().find(|c| c.channel == MAIN).and_then(|c| c.windows_volume.as_mut()).map_or(1.0, |v| v.gain(now_ms));
        dsp.set_volume(volume);
        let playback = &mut s.playback;
        if let Some(e) = s.captures.iter_mut().enumerate().find_map(|(lane, c)| {
            let own = if c.channel == MAIN { 1.0 } else { c.windows_volume.as_mut().map_or(1.0, |v| v.gain(now_ms)) };
            drain(c, playback, lane, dsp, s.out_ch, now_ms, gap_ms, own, s.rate as f32).err().map(|e| format!("{} capture: {e}", c.channel))
        }) {
            break Err(e);
        }

        let padding = match s.render.GetCurrentPadding() {
            Ok(p) => p,
            Err(e) => break Err(format!("output: {e}")),
        };
        if stats.3 < 500 {
            stats = (stats.0.min(padding), stats.1.max(padding), stats.2 + padding as u64, stats.3 + 1);
            if stats.3 == 500 {
                log::info!("output buffer {} frames; at wake the device still held {}..{} frames, {} on average", s.out_size, stats.0, stats.1, stats.2 / 500);
            }
        }
        let space = s.playback.space(now_ms, gap_ms, padding as usize, s.out_size as usize) as u32;
        if space == 0 {
            continue;
        }
        let buffer = match s.writer.GetBuffer(space) {
            Ok(b) => b,
            Err(e) => break Err(format!("output: {e}")),
        };
        let data = std::slice::from_raw_parts_mut(buffer as *mut f32, space as usize * s.out_ch);
        data.fill(0.0);
        if s.playback.mix_into(data, now_ms, padding as usize) {
            // The device plays out what it holds while it waits for us: a wake this late is a hole in the sound,
            // whoever held it up (a stalled USB controller, a PC too busy to run this thread).
            if late.0 > 0 {
                log::warn!("the output woke the engine late {} times in the last second, worst {:.0} ms after the wake before; our own work took {work:.1} ms at most", late.0, late.1);
            }
            (late, work) = ((0, 0.0), 0.0);
        }
        dsp.probe_into(data, s.out_ch, s.rate as f32);
        dsp.finish(data, &mut s.master, |mix| s.limiter.process(mix, s.out_ch));
        dsp.tap(data, s.out_ch, s.rate as f32);
        dsp.apply_volume(data, s.out_ch, &mut heard);
        dsp.meter.feed(data);
        if let Err(e) = s.writer.ReleaseBuffer(space, 0) {
            break Err(format!("output: {e}"));
        }
    };
    dsp.set_volume(1.0);
    let _ = s.render.Stop();
    for c in &s.captures {
        let _ = c.client.Stop();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::ramp;
    use windows::Win32::System::Com::CoTaskMemAlloc;
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    /// Every wake used to read it, 100 times a second (issue #109).
    #[test]
    fn a_volume_is_read_once_a_second_and_right_after_a_change() {
        let changed = Arc::new(AtomicBool::new(false));
        let heard = changed.clone();
        let callback: IAudioEndpointVolumeCallback = VolumeChanged(Box::new(move || heard.store(true, Relaxed))).into(); // asked for by hand: no device is opened
        let mut followed = Followed { changed, every_ms: VOLUME_CHECK_MS, read_ms: 0, gain: 1.0 };
        let mut reads = 0;
        for now_ms in (0..10_000).step_by(10) {
            assert_eq!(followed.gain(now_ms, || { reads += 1; Some(1.0) }), 1.0);
        }
        assert_eq!(reads, 9);
        unsafe { callback.OnNotify(std::ptr::null_mut()).unwrap() };
        assert_eq!(followed.gain(9_991, || Some(0.25)), 0.25, "the next wake hears it");
        assert_eq!(followed.gain(9_992, || Some(0.5)), 0.25, "once");
        assert_eq!(followed.gain(20_000, || None), 0.25, "a read that fails doesn't jump to full");
    }

    #[test]
    fn an_output_that_stops_is_opened_again_but_not_for_ever() {
        assert!(!stopped(2, 100_000), "a pause");
        assert!(stopped(3, 100_000), "it was going, and stopped");
        assert!(!stopped(60, 0), "opened again and still nothing: wait, don't loop");
    }

    /// The id and the format of every device, listed every 2 s, were never given back.
    #[test]
    fn what_windows_hands_out_is_given_back() {
        const MB: usize = 1 << 20;
        let room = || unsafe {
            let mut m = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
            GlobalMemoryStatusEx(&mut m).unwrap();
            m.ullAvailVirtual as usize // this process's own address space
        };
        let before = room();
        for _ in 0..512 {
            drop(Handed(unsafe { CoTaskMemAlloc(MB) }));
        }
        assert!(before.saturating_sub(room()) < 256 * MB);
    }

    #[test]
    fn an_endpoint_says_which_usb_device_it_is() {
        assert_eq!(usb_ids_in(r"{1}.USB\VID_046D&PID_0AC4&MI_00\7&2F1B&0&0000"), Some((0x046d, 0x0ac4)));
        assert_eq!(usb_ids_in(r"{1}.HDAUDIO\FUNC_01&VEN_10EC&DEV_0897"), None);
        assert_eq!(usb_ids_in(r"{1}.BTHENUM\{0000110B}_VID&0001004C_PID&2014"), None);
    }

    #[test]
    fn a_volume_change_ramps_across_the_packet_and_ends_on_the_new_level() {
        let mut s = vec![1.0f32; 8]; // 4 stereo frames
        ramp(&mut s, 2, 1.0, 0.0);
        assert_eq!(s, [0.75, 0.75, 0.5, 0.5, 0.25, 0.25, 0.0, 0.0]);
        let mut s = vec![1.0f32; 4];
        ramp(&mut s, 2, 0.5, 0.5);
        assert_eq!(s, [0.5; 4]);
    }
}
