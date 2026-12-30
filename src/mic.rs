//! The microphone side: capture the real mic, clean it up, play it into a virtual cable's input
//! so that every app can pick the cable's output as its microphone. Same shape as `native.rs`,
//! pointed the other way: one thread, paced by the cable's render event, draining the mic's
//! capture on every wake. Noise suppression is RNNoise (`nnnoiseless`), 10 ms frames.

#![allow(unsafe_op_in_unsafe_fn)]

use crate::demo;
use crate::engine::{apply_gain, ramp, sound, DeviceInfo, PeakMeter, PresetCell};
use crate::eq::{self, Eq};
use crate::native::{at_rate, device, enumerator, format_of, id_of, CAPTURE_BUFFER_HNS, ID_PREFIX};
use crate::spectrum::Tap;
use crate::effects::{Compressor, CompressorSettings, Pitch, PitchSettings};
use crate::wasapi::{join_pro_audio, Feed, Tuning};
use crate::denoise::{Denoiser, Gate, FRAME, RATE as RNNOISE_RATE};
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use windows::core::{Interface, PCWSTR};
use windows::Win32::Devices::FunctionDiscovery::{PKEY_DeviceInterface_FriendlyName, PKEY_Device_FriendlyName};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::{CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};
use windows::Win32::System::Threading::{CreateEventW, WaitForSingleObject};

/// "Hear yourself" plays the cleaned-up voice on the user's own output. Its buffer is kept this
/// far ahead (three 10 ms periods); more than this much voice waiting for it is dropped.
const MONITOR_BUFFER_HNS: i64 = 1_000_000;
const CABLE_BUFFER_HNS: i64 = 400_000;
const MONITOR_AHEAD: u32 = 3 * 480;
const MONITOR_DROP: usize = 5 * 480;

/// What the UI changes while the mic runs.
pub struct Settings {
    /// How much of RNNoise's cleaned-up voice is used, 0 (the raw mic) to 1 (all of it), as f32 bits.
    strength: AtomicU32,
    /// The mic's volume as a linear gain, as f32 bits: the level control Windows' slider on the
    /// virtual mic used to be, before `hold_at_unity` took that slider over.
    gain: AtomicU32,
    pub pitch: PresetCell<PitchSettings>,
    pub compressor: PresetCell<CompressorSettings>,
    pub eq: PresetCell,
    /// The voice as it leaves, but before the limiter: over 1.0 is what the limiter has to bend.
    pub meter: PeakMeter,
    /// How many dB the compressor turned the voice down by, at most, since someone last looked.
    pub reduction: PeakMeter,
    /// The voice at the compressor's input, as its detector sees it (above 80 Hz), whether or not it
    /// is on: noise removed and pitch shifted, before the EQ and the volume. The voice setup reads it.
    pub input: PeakMeter,
    /// The analyser (an agent's `listen_mic`) only costs anything while someone is looking.
    analysing: AtomicBool,
    tap: Mutex<Tap>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings { strength: AtomicU32::new(1f32.to_bits()), gain: AtomicU32::new(1f32.to_bits()), pitch: PresetCell::default(), compressor: PresetCell::default(), eq: PresetCell::default(), meter: PeakMeter::default(), reduction: PeakMeter::default(), input: PeakMeter::default(), analysing: AtomicBool::new(false), tap: Mutex::new(Tap::default()) }
    }
}

impl Settings {
    pub fn set_strength(&self, strength: f32) {
        self.strength.store(strength.clamp(0.0, 1.0).to_bits(), Relaxed);
    }

    fn strength(&self) -> f32 {
        f32::from_bits(self.strength.load(Relaxed))
    }

    /// -12 to +12 dB.
    pub fn set_volume_db(&self, db: f32) {
        self.gain.store(10f32.powf(db.clamp(-12.0, 12.0) / 20.0).to_bits(), Relaxed);
    }

    fn gain(&self) -> f32 {
        f32::from_bits(self.gain.load(Relaxed))
    }

    pub fn set_analysing(&self, on: bool) {
        self.analysing.store(on, Relaxed);
    }

    /// dBFS per log-spaced band of the voice as it leaves (noise removed, pitch, compressor and EQ applied), or `None` while the analyser is off.
    pub fn spectrum(&self, bands: usize) -> Option<Vec<f32>> {
        self.analysing.load(Relaxed).then(|| self.tap.lock().unwrap().spectrum(bands))
    }

    /// For the mic thread. Never blocks: a frame that arrives while the UI reads is skipped.
    fn tap(&self, mono: &[f32], rate: u32) {
        if self.analysing.load(Relaxed) {
            if let Ok(mut tap) = self.tap.try_lock() {
                tap.push(mono, 1, rate as f32);
            }
        }
    }
}

/// The mic stream ends when this is dropped.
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

/// The microphones Windows has, in the same id form as the outputs.
pub fn mics() -> Result<Vec<DeviceInfo>, String> {
    unsafe {
        let all = enumerator()?.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE).map_err(|e| e.to_string())?;
        let mut found = Vec::new();
        for i in 0..all.GetCount().map_err(|e| e.to_string())? {
            let d = all.Item(i).map_err(|e| e.to_string())?;
            let id = id_of(&d)?;
            let name = d.OpenPropertyStore(STGM_READ).and_then(|s| s.GetValue(&PKEY_Device_FriendlyName)).map(|v| v.to_string()).unwrap_or_default();
            let Ok(client) = d.Activate::<IAudioClient>(CLSCTX_ALL, None) else { continue };
            let Ok((format, _)) = format_of(&client) else { continue };
            found.push(DeviceInfo { id: format!("{ID_PREFIX}{id}"), name, channels: format.channels as u16, sample_rate: format.rate, spatial: false });
        }
        Ok(found)
    }
}

/// Starts the mic: `from` is a microphone (or an output, whose loopback then stands in for one:
/// that is how the delay is measured), `into` the cable's input, `monitor` an output to also play
/// the voice on, so the user hears what the settings do. `on_lost` is called if the stream dies,
/// the way the output engine does it.
pub fn start(from: &str, into: &str, monitor: Option<&str>, settings: Arc<Settings>, on_lost: Box<dyn Fn() + Send + Sync>) -> Result<Session, String> {
    let (from, into, monitor) = (from.to_string(), into.to_string(), monitor.map(str::to_string));
    let stop = Arc::new(AtomicBool::new(false));
    let stopping = stop.clone();
    let (ready_tx, ready_rx) = std::sync::mpsc::channel();
    let thread = std::thread::Builder::new()
        .name("mic".into())
        .spawn(move || {
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            match unsafe { open(&from, &into, monitor.as_deref()) } {
                Ok(running) => {
                    let _ = ready_tx.send(Ok(()));
                    if let Err(e) = unsafe { run(running, &settings, &stopping) } {
                        log::error!("mic session died: {e}");
                        on_lost();
                    }
                }
                Err(e) => {
                    let _ = ready_tx.send(Err(e));
                }
            }
        })
        .map_err(|e| e.to_string())?;
    ready_rx.recv().map_err(|_| "the mic thread ended before it started".to_string())??;
    Ok(Session { stop, thread: Some(thread) })
}

struct Running {
    capture: IAudioClient,
    reader: IAudioCaptureClient,
    in_ch: usize,
    render: IAudioClient,
    writer: IAudioRenderClient,
    event: HANDLE,
    out_size: u32,
    out_ch: usize,
    rate: u32,
    monitor: Option<Monitor>,
    /// The cable's other end, the microphone apps record from.
    virtual_mic: Option<IAudioEndpointVolume>,
}

/// The recording end of the cable `into` plays into: the capture endpoint of the same driver.
unsafe fn virtual_mic(into: &IMMDevice) -> Option<IAudioEndpointVolume> {
    let driver = |d: &IMMDevice| d.OpenPropertyStore(STGM_READ).and_then(|s| s.GetValue(&PKEY_DeviceInterface_FriendlyName)).map(|v| v.to_string()).ok();
    let ours = driver(into)?;
    let all = enumerator().ok()?.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE).ok()?;
    let d = (0..all.GetCount().ok()?).filter_map(|i| all.Item(i).ok()).find(|d| driver(d).as_deref() == Some(ours.as_str()))?;
    d.Activate(CLSCTX_ALL, None).ok()
}

/// Windows' level on the virtual mic cuts the voice after all our processing: Discord's automatic
/// gain control left it at 40 %, -14 dB (2026-12-18). The level belongs on the real mic, so the
/// virtual one is held at 0 dB. Says whether it had to be put back.
unsafe fn hold_at_unity(v: &IAudioEndpointVolume) -> bool {
    let low = v.GetMasterVolumeLevelScalar().is_ok_and(|s| s < 0.999) || v.GetMute().is_ok_and(|m| m.as_bool());
    if low {
        let _ = v.SetMasterVolumeLevelScalar(1.0, std::ptr::null());
        let _ = v.SetMute(false, std::ptr::null());
    }
    low
}

/// The user's own output, playing the voice back ("hear yourself").
struct Monitor {
    client: IAudioClient,
    writer: IAudioRenderClient,
    ch: usize,
    size: u32,
}

unsafe fn open(from: &str, into: &str, monitor: Option<&str>) -> Result<Running, String> {
    let source = device(from)?;
    let capture: IAudioClient = source.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
    let (input, in_format) = format_of(&capture)?;
    let cable = device(into)?;
    let render: IAudioClient = cable.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
    let virtual_mic = virtual_mic(&cable);
    let (output, out_format) = format_of(&render)?;
    // RNNoise wants 48 kHz: Windows converts a mic or cable that runs at another rate.
    let (convert_in, convert_out) = (at_rate(&in_format, RNNOISE_RATE), at_rate(&out_format, RNNOISE_RATE));
    // An output as the source: capture its loopback (the delay measurement plays a click into one).
    let flow = source.cast::<IMMEndpoint>().and_then(|e| e.GetDataFlow()).map_err(|e| e.to_string())?;
    let flags = if flow == eRender { AUDCLNT_STREAMFLAGS_LOOPBACK } else { 0 } | convert_in;
    capture.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, CAPTURE_BUFFER_HNS, 0, in_format.0, None).map_err(|e| format!("mic: {e}"))?;
    let reader: IAudioCaptureClient = capture.GetService().map_err(|e| e.to_string())?;
    // 40 ms of room: the default (22 ms on VB-CABLE) cannot hold the three periods `run` keeps ahead.
    render.Initialize(AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_EVENTCALLBACK | convert_out, CABLE_BUFFER_HNS, 0, out_format.0, None).map_err(|e| format!("cable: {e}"))?;
    let event = CreateEventW(None, false, false, PCWSTR::null()).map_err(|e| e.to_string())?;
    render.SetEventHandle(event).map_err(|e| e.to_string())?;
    let writer: IAudioRenderClient = render.GetService().map_err(|e| e.to_string())?;
    let out_size = render.GetBufferSize().map_err(|e| e.to_string())?;
    // No monitor is not an error: the voice still reaches the cable.
    let monitor = monitor.and_then(|id| match open_monitor(id) {
        Ok(m) => Some(m),
        Err(e) => {
            log::warn!("mic: not playing the voice back: {e}");
            None
        }
    });
    capture.Start().map_err(|e| e.to_string())?;
    render.Start().map_err(|e| e.to_string())?;
    log::info!("mic: {} ch at {} Hz -> cable {} ch, {} ms of mic room, {} ms of cable room{}", input.channels, input.rate, output.channels, capture.GetBufferSize().map_or(0, |f| f * 1000 / RNNOISE_RATE), out_size * 1000 / RNNOISE_RATE, if monitor.is_some() { ", played back" } else { "" });
    Ok(Running { capture, reader, in_ch: input.channels, render, writer, event, out_size, out_ch: output.channels, rate: RNNOISE_RATE, monitor, virtual_mic })
}

unsafe fn open_monitor(id: &str) -> Result<Monitor, String> {
    let client: IAudioClient = device(id)?.Activate(CLSCTX_ALL, None).map_err(|e| e.to_string())?;
    let (info, format) = format_of(&client)?;
    let convert = at_rate(&format, RNNOISE_RATE);
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, convert, MONITOR_BUFFER_HNS, 0, format.0, None).map_err(|e| e.to_string())?;
    let writer: IAudioRenderClient = client.GetService().map_err(|e| e.to_string())?;
    let size = client.GetBufferSize().map_err(|e| e.to_string())?;
    client.Start().map_err(|e| e.to_string())?;
    Ok(Monitor { client, writer, ch: info.channels, size })
}

unsafe fn run(s: Running, settings: &Settings, stop: &AtomicBool) -> Result<(), String> {
    join_pro_audio();
    let started = Instant::now();
    let ms = |n: usize| s.rate as usize * s.out_ch * n / 1000;
    // No cushion in the queue: the device buffer is the cushion. It is kept three periods ahead,
    // and only what the queue holds is written, so a wake without a packet leaves it one period low
    // and the next wake, with two packets, fills it back up. Three, not two (2026-11-02): at two, one
    // missed packet left the cable with nothing in hand at the next wake, and a late wake after a
    // stall left it that way for the two seconds the stretch below took to pay the period back,
    // with every wake a gap waiting to happen. Below three periods for a whole second means the
    // mic's clock is slower than the cable's: the queue is then stretched over the difference.
    let tuning = Tuning { cushion: 0, slack: ms(2), frame: s.out_ch, per_ms: ms(1) };
    let last_packet_ms = Arc::new(AtomicU64::new(0));
    let queue = Arc::new(Mutex::new(VecDeque::with_capacity(ms(200))));
    let mut feed = Feed::new(queue.clone(), last_packet_ms.clone());
    let period = s.rate as usize / 100;
    let ahead = ((3 * period) as u32).min(s.out_size); // a cable that refused the bigger buffer is kept as full as it goes, not stretched for ever
    let window = ms(1000);
    let mut played = 0usize;
    let mut primed = false; // a write fills the device to three periods; until then nothing is written
    let mut ever_primed = false;
    // The least voice in hand after a write this second: the cable's buffer plus what waits in the
    // queue. One number, because a packet landing just after the cable's wake moves voice from the
    // one to the other without changing the sum (2026-11-13: the feed eased that "excess" out of the
    // queue on its own, the cable came up 10 ms short, the mic was stretched back, every 10-30 s).
    let mut least_lead = usize::MAX;
    let mut most_lead = 0usize; // and the most: one wake without a packet is not a second of being short
    let mut patience = Patience::default();
    let mut pending: Vec<f32> = Vec::with_capacity(FRAME * 4); // mono, waiting for a whole RNNoise frame
    let mut voice = Voice::new(settings);
    let mut clean = [0f32; FRAME];
    let mut monitor_q: Vec<f32> = Vec::new(); // mono, waiting for the monitor
    // Evidence for a voice that sounds wrong, once a second: packets the mic reported losing, and
    // wakes that found the cable's buffer empty (it played silence to Discord until this write).
    let (mut skipped, mut ran_dry) = (0u32, 0u32);
    let mut said_level = false;
    // A capture error is the microphone gone: the headset's base station dropping off USB for a
    // moment does it (2026-11-01). The session ends and the app starts it again every two seconds
    // until the mic is back; swallowed, Discord would hear silence until the user toggled the mic.
    let result = 'session: loop {
        if stop.load(Relaxed) {
            break Ok(());
        }
        if WaitForSingleObject(s.event, 1000) != WAIT_OBJECT_0 {
            // A second without the cable's event: is it gone?
            if let Err(e) = s.render.GetCurrentPadding() {
                break Err(format!("cable: {e}"));
            }
            continue;
        }
        let now_ms = started.elapsed().as_millis() as u64;
        // Everything the mic has, as mono.
        loop {
            let next = match s.reader.GetNextPacketSize() {
                Ok(n) => n,
                Err(e) => break 'session Err(format!("mic: {e}")),
            };
            if next == 0 {
                break;
            }
            let (mut data, mut got, mut flags) = (std::ptr::null_mut::<u8>(), 0u32, 0u32);
            if let Err(e) = s.reader.GetBuffer(&mut data, &mut got, &mut flags, None, None) {
                break 'session Err(format!("mic: {e}"));
            }
            let silent = flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 != 0;
            if flags & AUDCLNT_BUFFERFLAGS_DATA_DISCONTINUITY.0 as u32 != 0 {
                skipped += 1;
            }
            let samples = std::slice::from_raw_parts(data as *const f32, got as usize * s.in_ch);
            pending.extend(samples.chunks_exact(s.in_ch).map(|f| if silent { 0.0 } else { sound(f[0]) }));
            if let Err(e) = s.reader.ReleaseBuffer(got) {
                break 'session Err(format!("mic: {e}"));
            }
        }
        // Whole frames through the effects, then out to every cable channel.
        let mut q = queue.lock().unwrap();
        let mut taken = 0;
        for frame in pending.chunks_exact(FRAME) {
            voice.process(frame, &mut clean, settings);
            q.extend(clean.iter().flat_map(|&x| std::iter::repeat_n(x, s.out_ch)));
            if s.monitor.is_some() {
                monitor_q.extend_from_slice(&clean);
            }
            taken += FRAME;
        }
        if taken > 0 {
            pending.drain(..taken);
            last_packet_ms.store(now_ms, Relaxed);
        }
        drop(q);

        let padding = match s.render.GetCurrentPadding() {
            Ok(p) => p,
            Err(e) => break Err(format!("cable: {e}")),
        };
        // Run dry: the mic held its packets back (the headset does, for ~280 ms, 2026-11-14). Writing
        // each packet as it comes leaves the cable with nothing in hand at every wake until the stretch
        // has paid three periods back, a second of broken voice after every hole. So the cable is
        // primed again instead: 30 ms more silence, then clean voice with the lead back.
        if primed && padding == 0 {
            ran_dry += 1;
            primed = false;
        }
        let ready = feed.ready(&tuning) as u32;
        if !primed && !enough(ready, ahead) {
            continue;
        }
        if !primed && !ever_primed {
            (skipped, ran_dry) = (0, 0); // the first packet always says "discontinuity": nothing came before it
        }
        (primed, ever_primed) = (true, true);
        let space = (s.out_size - padding).min(ahead.saturating_sub(padding)).min(ready);
        if space == 0 {
            continue;
        }
        let buffer = match s.writer.GetBuffer(space) {
            Ok(b) => b,
            Err(e) => break Err(format!("cable: {e}")),
        };
        let data = std::slice::from_raw_parts_mut(buffer as *mut f32, space as usize * s.out_ch);
        data.fill(0.0);
        played += data.len();
        let second_over = played >= window;
        feed.mix_into(data, now_ms, false, &tuning); // the lead is steered here, not by the feed's own look at its queue
        let left = queue.lock().unwrap().len() / s.out_ch;
        let lead = (padding + space) as usize + left;
        (least_lead, most_lead) = (least_lead.min(lead), most_lead.max(lead));
        if second_over {
            played = 0;
            match patience.after_second(steer(least_lead, most_lead, ahead as usize, tuning.slack / s.out_ch, period)) {
                Steer::Stretch(n) => {
                    log::info!("mic: {} ms short of three periods all second: stretching the mic over it", n * 1000 / s.rate as usize);
                    feed.ease_by(-(n as isize));
                }
                Steer::Ease(n) => feed.ease_by(n as isize),
                Steer::Cut(n) => {
                    let n = n.min(left);
                    queue.lock().unwrap().drain(..n * s.out_ch);
                    log::info!("mic: dropped {} ms of voice that piled up behind a stall", n * 1000 / s.rate as usize);
                }
                Steer::Hold => {}
            }
            (least_lead, most_lead) = (usize::MAX, 0);
            if s.virtual_mic.as_ref().is_some_and(|v| hold_at_unity(v)) && !said_level {
                log::warn!("mic: something turned the virtual mic down in Windows (Discord's automatic gain control does); put back to 100 %, said once");
                said_level = true;
            }
            if skipped > 0 || ran_dry > 0 {
                log::warn!("mic: in the last second the microphone skipped {skipped} packet(s) and the cable had nothing in hand at {ran_dry} wake(s): a late wake there is a gap in the voice");
                (skipped, ran_dry) = (0, 0);
            }
        }
        if let Err(e) = s.writer.ReleaseBuffer(space, 0) {
            break Err(format!("cable: {e}"));
        }
        if let Some(m) = &s.monitor {
            play_back(m, &mut monitor_q);
        }
    };
    if let Some(m) = &s.monitor {
        let _ = m.client.Stop();
    }
    let _ = s.render.Stop();
    let _ = s.capture.Stop();
    let _ = CloseHandle(s.event);
    result
}

/// Everything that is done to the voice, a frame at a time at RNNoise's rate.
struct Voice {
    cleaner: MicCleaner,
    pitch: Pitch,
    compressor: Compressor,
    eq: Eq,
    /// The volume last applied, to ramp from.
    heard: f32,
}

impl Voice {
    fn new(settings: &Settings) -> Voice {
        Voice {
            cleaner: MicCleaner::new(settings.strength()),
            pitch: Pitch::new(&settings.pitch.get().in_range()),
            compressor: Compressor::new(&settings.compressor.get(), RNNOISE_RATE as f32, 1),
            eq: Eq::new(&settings.eq.get(), RNNOISE_RATE as f64, 1),
            heard: settings.gain(),
        }
    }

    /// RNNoise (it counts in 16-bit units), the strength's share of the raw voice added back (delayed to
    /// line up), the pitch, the compressor, the mic EQ. The compressor sits before the EQ so a bass boost
    /// doesn't set it off, and the volume comes after it, or turning the mic up would mostly be turned back down.
    fn process(&mut self, frame: &[f32], clean: &mut [f32; FRAME], settings: &Settings) {
        if let Some(preset) = settings.eq.take_changed() {
            self.eq.retune(&preset);
        }
        if let Some(changed) = settings.pitch.take_changed() {
            self.pitch.retune(&changed.in_range());
        }
        if let Some(changed) = settings.compressor.take_changed() {
            self.compressor.retune(&changed);
        }
        self.cleaner.process(frame, clean, settings.strength());
        self.pitch.process(clean);
        settings.reduction.feed(&[self.compressor.process(clean)]);
        settings.input.feed(&[self.compressor.take_input()]);
        apply_gain(clean, 1, &mut self.heard, settings.gain());
        self.eq.process(clean);
        settings.meter.feed(clean); // before the limiter, or nothing could tell how far over the voice went
        eq::limit(clean);
        settings.tap(clean, RNNOISE_RATE);
    }
}

/// Plays a demo voice through the mic's effects on `output`, over and over until the session is dropped.
/// It has a chain and `settings` of its own and knows no cable, so it can't reach the virtual microphone.
/// `volume`: the output's, linear, asked for again and again.
pub fn play_demo(samples: demo::Samples, output: &str, settings: Arc<Settings>, volume: impl Fn() -> f32 + Send + 'static) -> Result<Session, String> {
    const { assert!(demo::RATE == RNNOISE_RATE) };
    if samples.len() < FRAME {
        return Err("the demo sound is empty".into());
    }
    let output = output.to_string();
    let stop = Arc::new(AtomicBool::new(false));
    let stopping = stop.clone();
    let (ready_tx, ready_rx) = std::sync::mpsc::channel();
    let thread = std::thread::Builder::new()
        .name("mic demo".into())
        .spawn(move || {
            let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
            let monitor = match unsafe { open_monitor(&output) } {
                Ok(m) => m,
                Err(e) => return drop(ready_tx.send(Err(e))),
            };
            let _ = ready_tx.send(Ok(()));
            join_pro_audio();
            let mut frames = DemoVoice::new(samples, &settings, volume());
            let mut waiting: Vec<f32> = Vec::new();
            while !stopping.load(Relaxed) {
                while waiting.len() < MONITOR_AHEAD as usize {
                    waiting.extend(frames.next(&settings, volume()));
                }
                unsafe { play_back(&monitor, &mut waiting) };
                std::thread::sleep(Duration::from_millis(10));
            }
            // Out with a fade, not a click: what is waiting, one frame down to nothing, and the time the output needs for it.
            waiting.extend(frames.next(&settings, 0.0));
            for _ in 0..8 {
                unsafe { play_back(&monitor, &mut waiting) };
                std::thread::sleep(Duration::from_millis(10));
            }
            let _ = unsafe { monitor.client.Stop() };
        })
        .map_err(|e| e.to_string())?;
    ready_rx.recv().map_err(|_| "the demo's thread ended before it started".to_string())??;
    Ok(Session { stop, thread: Some(thread) })
}

/// The demo voice as it is heard, frame by frame.
struct DemoVoice {
    samples: demo::Samples,
    at: usize,
    voice: Voice,
    heard: f32,
}

impl DemoVoice {
    fn new(samples: demo::Samples, settings: &Settings, volume: f32) -> DemoVoice {
        DemoVoice { samples, at: 0, voice: Voice::new(settings), heard: volume }
    }

    fn next(&mut self, settings: &Settings, volume: f32) -> [f32; FRAME] {
        let raw: [f32; FRAME] = std::array::from_fn(|i| sound(self.samples[(self.at + i) % self.samples.len()][0])); // the left side, as from a real mic
        self.at = (self.at + FRAME) % self.samples.len();
        let mut clean = [0f32; FRAME];
        self.voice.process(&raw, &mut clean, settings);
        ramp(&mut clean, 1, self.heard, volume);
        self.heard = volume;
        clean
    }
}

/// Writes what the monitor has room for, keeping its buffer MONITOR_AHEAD at most. The monitor runs
/// on its own clock: when it is slower, voice piles up and is dropped (ponytail: a drop every few
/// minutes instead of a resampler); when faster, a wake without voice leaves a short gap.
unsafe fn play_back(m: &Monitor, voice: &mut Vec<f32>) {
    let Ok(padding) = m.client.GetCurrentPadding() else { return };
    let n = ((m.size - padding).min(MONITOR_AHEAD.saturating_sub(padding)) as usize).min(voice.len());
    if n > 0 {
        if let Ok(buffer) = m.writer.GetBuffer(n as u32) {
            let data = std::slice::from_raw_parts_mut(buffer as *mut f32, n * m.ch);
            for (frame, &x) in data.chunks_exact_mut(m.ch).zip(voice.iter()) {
                frame.fill(x);
            }
            let _ = m.writer.ReleaseBuffer(n as u32, 0);
        }
        voice.drain(..n);
    }
    if voice.len() > MONITOR_DROP {
        voice.clear();
    }
}

/// RNNoise and the gate on one frame of the voice; at strength 0 the frame as it is.
fn clean_frame(denoiser: &mut Denoiser, gate: &mut Gate, frame: &[f32], clean: &mut [f32; FRAME], strength: f32) {
    if strength > 0.0 {
        let voice = denoiser.process(frame, clean, strength);
        gate.process(clean, voice, strength);
    } else {
        clean.copy_from_slice(frame);
    }
}

/// How many frames the raw voice plays on after switching on, while RNNoise forgets what it held from before.
const SETTLE: usize = 10;

/// Noise removal on the mic's voice. Off, the voice passes as it is, with no delay. Switched on or off it fades over
/// within a frame, because the cleaned voice is 10 ms behind the raw one and a jump between them is a click.
struct MicCleaner {
    denoiser: Denoiser,
    gate: Gate,
    on: bool,
    /// The last strength above 0, for the fade out.
    held: f32,
    /// Frames until the cleaned voice is any good.
    warm: usize,
    /// How much of the cleaned voice is heard: 0 or 1 at the end of a frame.
    mix: f32,
}

impl MicCleaner {
    /// On from the start there is no raw voice to fade from.
    fn new(strength: f32) -> MicCleaner {
        let on = strength > 0.0;
        MicCleaner { denoiser: Denoiser::default(), gate: Gate::new(), on, held: strength, warm: 0, mix: if on { 1.0 } else { 0.0 } }
    }

    fn process(&mut self, frame: &[f32], clean: &mut [f32; FRAME], strength: f32) {
        let on = strength > 0.0;
        if on && !self.on {
            (self.warm, self.gate) = (SETTLE, Gate::new());
        }
        self.on = on;
        if on {
            self.held = strength;
        }
        let from = self.mix;
        if !on && from == 0.0 {
            return clean.copy_from_slice(frame);
        }
        clean_frame(&mut self.denoiser, &mut self.gate, frame, clean, self.held);
        self.mix = if on && self.warm == 0 { 1.0 } else { 0.0 };
        self.warm = self.warm.saturating_sub(1);
        if from < 1.0 || self.mix < 1.0 {
            for (i, (c, raw)) in clean.iter_mut().zip(frame).enumerate() {
                let part = from + (self.mix - from) * (i + 1) as f32 / FRAME as f32;
                *c = raw + (*c - raw) * part;
            }
        }
    }
}

/// Whether the queue has enough for the first write. `Feed::ready` keeps a frame back; without the 1 this waited
/// for a fourth packet.
fn enough(ready: u32, ahead: u32) -> bool {
    ready + 1 >= ahead
}

#[derive(Debug, PartialEq)]
enum Steer {
    Hold,
    /// The lead fell short all second (mic clock slower, or a stall): read this many frames fewer.
    Stretch(usize),
    /// A little extra lead all second: read this many more.
    Ease(usize),
    /// A backlog after a stall: easing it out at 2 % would speed the voice up for seconds. Cut it;
    /// there was a gap there anyway.
    Cut(usize),
}

/// What to do with the least and the most lead (cable buffer plus queue, frames) seen over a second.
fn steer(least_lead: usize, most_lead: usize, ahead: usize, slack: usize, period: usize) -> Steer {
    if most_lead + slack < ahead {
        Steer::Stretch(ahead - most_lead)
    } else if least_lead > ahead + 3 * period {
        Steer::Cut(least_lead - ahead)
    } else if least_lead > ahead + slack {
        Steer::Ease(least_lead - ahead)
    } else {
        Steer::Hold
    }
}

/// How many seconds in a row of extra lead it takes before it is eased out.
const EXTRA_SECONDS: u32 = 30;

/// Extra lead for a second or two is the mic's packets sliding past the cable's wakes. Eased out at once, it was missing
/// at the next slide and stretched back in: 13,857 corrections in a month of log, for nothing (2026-12-27).
#[derive(Default)]
struct Patience {
    seconds: u32,
    /// The least extra in any of them: that much really wasn't needed.
    least: usize,
}

impl Patience {
    fn after_second(&mut self, steer: Steer) -> Steer {
        let Steer::Ease(extra) = steer else {
            *self = Patience::default();
            return steer;
        };
        self.least = if self.seconds == 0 { extra } else { self.least.min(extra) };
        self.seconds += 1;
        if self.seconds < EXTRA_SECONDS {
            return Steer::Hold;
        }
        Steer::Ease(std::mem::take(self).least)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::peak_of;

    /// No device: the frames `play_demo` writes, with the settings changed while they play.
    #[test]
    fn a_demo_voice_follows_the_mic_s_settings_and_fades_out() {
        let settings = Settings::default();
        settings.set_strength(0.0);
        let tone = (0..4800).map(|i| [0.5 * (i as f32 * std::f32::consts::TAU / 48.0).sin(); 2]).collect(); // 1 kHz, 100 ms: it goes round
        let mut demo = DemoVoice::new(tone, &settings, 1.0);
        let mut peak = |settings: &Settings, volume: f32| (0..100).map(|_| peak_of(&demo.next(settings, volume))).last().unwrap();
        assert!((peak(&settings, 1.0) - 0.5).abs() < 0.01);
        settings.compressor.set(CompressorSettings { on: true, threshold_db: -30.0, ratio: 10.0, makeup_db: 0.0, ..Default::default() });
        assert!(peak(&settings, 1.0) < 0.1, "the compressor holds it down");
        assert!(settings.reduction.take() > 15.0);
        settings.compressor.set(CompressorSettings::default());
        settings.set_volume_db(-12.0);
        assert!((peak(&settings, 1.0) - 0.125).abs() < 0.01, "Mic volume");
        assert!((peak(&settings, 0.5) - 0.063).abs() < 0.01, "the output's volume");
        assert_eq!(peak(&settings, 0.0), 0.0);
    }

    #[test]
    fn extra_lead_is_eased_out_only_once_it_stays() {
        let mut patience = Patience::default();
        for _ in 0..3 {
            for _ in 0..EXTRA_SECONDS - 1 {
                assert_eq!(patience.after_second(Steer::Ease(480)), Steer::Hold);
            }
            assert_eq!(patience.after_second(Steer::Hold), Steer::Hold, "gone by itself: start over");
        }
        assert_eq!(patience.after_second(Steer::Ease(300)), Steer::Hold);
        for _ in 0..EXTRA_SECONDS - 2 {
            patience.after_second(Steer::Ease(480));
        }
        assert_eq!(patience.after_second(Steer::Ease(480)), Steer::Ease(300), "no more than was always there");
        assert_eq!(patience.after_second(Steer::Stretch(480)), Steer::Stretch(480), "too little is made up for at once");
        assert_eq!(patience.after_second(Steer::Cut(5000)), Steer::Cut(5000));
    }

    #[test]
    fn the_lead_is_steered_from_one_number() {
        let (ahead, slack, period) = (1440, 96, 480);
        assert_eq!(steer(1440, 1440, ahead, slack, period), Steer::Hold);
        assert_eq!(steer(1400, 1440, ahead, slack, period), Steer::Hold, "inside the slack");
        assert_eq!(steer(960, 1440, ahead, slack, period), Steer::Hold, "one wake without a packet");
        assert_eq!(steer(960, 960, ahead, slack, period), Steer::Stretch(480), "a period short all second");
        assert_eq!(steer(1920, 1920, ahead, slack, period), Steer::Ease(480), "a period extra all second");
        assert_eq!(steer(1440 + 10_000, 1440 + 10_000, ahead, slack, period), Steer::Cut(10_000), "a backlog is cut, not played 2 % fast for seconds");
    }

    #[test]
    fn three_packets_are_enough_to_start() {
        let tuning = Tuning { cushion: 0, slack: 192, frame: 2, per_ms: 96 };
        let ready = |packets: usize| {
            let queue = Arc::new(Mutex::new(VecDeque::from(vec![0f32; packets * FRAME * 2])));
            Feed::new(queue, Arc::new(AtomicU64::new(0))).ready(&tuning) as u32
        };
        assert!(!enough(ready(2), 3 * 480));
        assert!(enough(ready(3), 3 * 480));
    }

    /// The raw voice is 10 ms ahead of the cleaned one, so going from one to the other was a jump.
    #[test]
    fn switching_the_noise_removal_does_not_click_and_off_is_raw() {
        // 210 Hz: the 10 ms between the two are not a whole number of periods.
        let voice: Vec<f32> = (0..FRAME * 100).map(|i| 0.5 * (std::f32::consts::TAU * 210.0 * i as f32 / RNNOISE_RATE as f32).sin()).collect();
        let (mut cleaner, mut played) = (MicCleaner::new(0.0), Vec::new());
        for (i, frame) in voice.chunks_exact(FRAME).enumerate() {
            let mut out = [0f32; FRAME];
            cleaner.process(frame, &mut out, if (20..60).contains(&i) { 1e-6 } else { 0.0 }); // next to nothing: only the switching is heard
            played.extend(out);
        }
        let steepest = |s: &[f32]| s.windows(2).fold(0f32, |m, w| m.max((w[1] - w[0]).abs()));
        assert!(steepest(&played) < steepest(&voice) * 1.5, "{} against {}", steepest(&played), steepest(&voice));
        assert_eq!(played[..FRAME * 20], voice[..FRAME * 20]);
        assert_eq!(played[FRAME * 61..], voice[FRAME * 61..], "off again, with no delay left");
        assert_ne!(played[FRAME * 40..FRAME * 41], voice[FRAME * 40..FRAME * 41], "it was on in between");
    }

    #[test]
    fn on_from_the_start_nothing_raw_is_heard() {
        let (mut cleaner, mut out, mut alone) = (MicCleaner::new(1.0), [0f32; FRAME], [0f32; FRAME]);
        let (mut denoiser, mut gate) = (Denoiser::default(), Gate::new());
        for frame in noisy_voice(60).chunks_exact(FRAME) {
            cleaner.process(frame, &mut out, 1.0);
            clean_frame(&mut denoiser, &mut gate, frame, &mut alone, 1.0);
            assert_eq!(out, alone);
        }
    }

    #[test]
    fn a_broken_sample_is_over_with_its_frame() {
        let (mut denoiser, mut out) = (Denoiser::default(), [0f32; FRAME]);
        let mut broken = [0.1f32; FRAME];
        (broken[7], broken[9], broken[100]) = (f32::NAN, f32::INFINITY, 1e36);
        denoiser.process(&broken.map(sound), &mut out, 1.0);
        for i in 0..50 {
            denoiser.process(&[0.0; FRAME], &mut out, 1.0);
            assert!(out.iter().all(|x| x.is_finite() && x.abs() < 8.0), "frame {i}");
        }
    }

    /// A voice in a noisy room, deterministic: 210 Hz and harmonics in bursts over xorshift noise.
    fn noisy_voice(frames: usize) -> Vec<f32> {
        let mut seed = 0x2545F4914F6CDD1Du64;
        (0..frames * FRAME)
            .map(|i| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                let noise = (seed as f32 / u64::MAX as f32 - 0.5) * 0.02;
                let t = i as f32 / RNNOISE_RATE as f32;
                let on = (i / (FRAME * 25)) % 2 == 1;
                let voice = if on { (1..6).map(|h| (2.0 * std::f32::consts::PI * 210.0 * h as f32 * t).sin() / h as f32).sum::<f32>() * 0.2 } else { 0.0 };
                voice + noise
            })
            .collect()
    }

    /// The strength over the run: full, half, off (raw), back on, so every branch of the frame step runs.
    fn strength_at(frame: usize) -> f32 {
        match frame {
            0..100 => 1.0,
            100..150 => 0.5,
            150..180 => 0.0,
            _ => 0.7,
        }
    }

    /// The mic's frame step must give exactly what it gave before it moved to `denoise.rs`. The hash was
    /// taken from the code as it stood in `run` before the move (2026-12-24), on this same input.
    #[test]
    fn the_mic_sounds_the_same_after_the_move() {
        let input = noisy_voice(300);
        let mut output = Vec::with_capacity(input.len());
        let (mut denoiser, mut gate, mut clean) = (Denoiser::default(), Gate::new(), [0f32; FRAME]);
        for (i, frame) in input.chunks_exact(FRAME).enumerate() {
            clean_frame(&mut denoiser, &mut gate, frame, &mut clean, strength_at(i));
            output.extend_from_slice(&clean);
        }
        let hash = output.iter().fold(0xcbf29ce484222325u64, |h, x| (h ^ x.to_bits() as u64).wrapping_mul(0x100000001b3));
        println!("mic output hash {hash:#018x}");
        assert_eq!(hash, 0x9f2d72e2d4877be3);
    }
}
