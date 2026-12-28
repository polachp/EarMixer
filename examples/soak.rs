//! Glitch test for a running engine: plays a continuous quiet 1130 Hz tone into one endpoint and
//! watches the loopback of another in 10 ms blocks. A block whose level sags is an underrun (the
//! engine ran dry and played silence); a step in the tone's phase between blocks means samples were
//! dropped or inserted. A steady slide passes: that is clock drift, or the engine easing delay out by
//! playing a fraction of a percent fast; only a sudden change in how fast the phase moves counts.
//! 1130 Hz and not 1 kHz: a cut of whole milliseconds (the engine used to trim 4 ms at a time) is
//! whole cycles of a 1 kHz tone, which this tool could never have seen.
//!
//! Both ends are recorded, and every silence of half a millisecond or more in the tone is counted at each: one that is
//! in the output and not in the input is the engine's, one that is in both is this tool's or Windows'.
//!
//! With `starts` the tone's stream stops for 0.7 s after every second, so the channel falls silent and wakes again: the holes
//! right after a sound begins. Only the holes mean anything then.
//!
//! cargo run --release --example soak -- <play#> <measure#> [seconds] [peak dBFS, default -26] [starts]

//! Run it on its own: a `latency.rs` run just before it leaves the virtual device's loopback slipping
//! for a while, and that reads as phase jumps that are nobody's fault (2026-09-22).

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::{Arc, Mutex};

const TONE_HZ: f64 = 1130.0;

/// The tone at one end, as its loopback has it.
#[derive(Default)]
struct Heard {
    /// (RMS, tone phase) of L per 10 ms block.
    blocks: Vec<(f32, f64)>,
    /// Silences inside the tone: where, in frames, and how long.
    holes: Vec<(u64, u64)>,
    /// What WASAPI said went wrong with the recording itself.
    errors: u32,
    frames: u64,
    quiet: u64,
    sum: f32,
    re: f64,
    im: f64,
}

impl Heard {
    fn hear(&mut self, x: f32, step: f64, block: u64, floor: f32) {
        // A tone is this near zero for a sample or two at a time.
        if x.abs() < floor {
            self.quiet += 1;
        } else {
            if self.quiet >= block / 20 && self.quiet < self.frames {
                self.holes.push((self.frames - self.quiet, self.quiet)); // not what came before the tone
            }
            self.quiet = 0;
        }
        self.sum += x * x;
        self.re += x as f64 * (step * self.frames as f64).cos();
        self.im -= x as f64 * (step * self.frames as f64).sin();
        self.frames += 1;
        if self.frames % block == 0 {
            self.blocks.push(((self.sum / block as f32).sqrt(), self.im.atan2(self.re)));
            (self.sum, self.re, self.im) = (0.0, 0.0, 0.0);
        }
    }

    fn report(&self, end: &str, rate: u64, starts: bool) {
        let steady = &self.blocks[self.blocks.len().min(100)..]; // skip the first second while everything starts
        let mut sorted: Vec<f32> = steady.iter().map(|b| b.0).collect();
        sorted.sort_by(f32::total_cmp);
        let nominal = sorted.get(sorted.len() / 2).copied().unwrap_or(0.0);
        // How far the phase moves per block is constant for a steady tone, whatever its exact pitch. A
        // block where that changes by more than 0.5 rad (about 3 samples) had samples cut or inserted.
        let wrap = |a: f64| (a + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU) - std::f64::consts::PI;
        let jumps: Vec<String> = steady
            .windows(3)
            .enumerate()
            .filter(|(_, w)| wrap((w[2].1 - w[1].1) - (w[1].1 - w[0].1)).abs() > 0.5)
            .map(|(i, w)| format!("{:.2}s:{:.1}dB", (102 + i) as f32 / 100.0, 20.0 * w[2].0.max(1e-9).log10())) // louder than the tone: another sound
            .collect();
        let holes: Vec<&(u64, u64)> = self.holes.iter().filter(|h| if starts { h.1 < rate * 3 / 10 } else { h.0 > rate }).collect(); // longer is the pause between two sounds
        let ms = |frames: u64| frames as f64 * 1000.0 / rate as f64;
        let at: Vec<String> = holes.iter().map(|h| format!("{:.2}s:{:.1}ms", h.0 as f64 / rate as f64, ms(h.1))).collect();
        println!("{end}: {} blocks of 10 ms, level {:.1} dBFS, recording errors {}", steady.len(), 20.0 * nominal.max(1e-9).log10(), self.errors);
        println!("  holes: {} ({:.1} ms) {}", holes.len(), ms(holes.iter().map(|h| h.1).sum()), at[..at.len().min(40)].join(" "));
        if starts {
            return println!("  sounds: {}", 1 + self.holes.iter().filter(|h| h.1 >= rate * 3 / 10).count());
        }
        println!("  phase jumps: {} {}", jumps.len(), jumps[..jumps.len().min(40)].join(" "));
    }
}

/// The counter has to see a hole of 8 ms and must not see one in a clean tone.
fn self_check() {
    let step = std::f64::consts::TAU * TONE_HZ / 48_000.0;
    let holes = |cut: std::ops::Range<u64>| {
        let mut h = Heard::default();
        (0..96_000u64).for_each(|n| h.hear(if n < 5000 || cut.contains(&n) { 0.0 } else { (0.05 * (step * n as f64).sin()) as f32 }, step, 480, 0.001));
        h.holes
    };
    assert!(holes(0..0).is_empty());
    let found = holes(60_000..60_384);
    assert!(found.len() == 1 && found[0].1.abs_diff(384) < 4, "{found:?}");
}

/// Under load it is the engine that is tested, so this tool's threads are in the same class as the engine's.
fn join_pro_audio() {
    thread_local!(static JOINED: std::cell::Cell<bool> = const { std::cell::Cell::new(false) });
    if !JOINED.with(|j| j.replace(true)) {
        let _ = unsafe { windows::Win32::System::Threading::AvSetMmThreadCharacteristicsW(windows::core::w!("Pro Audio"), &mut 0) };
    }
}

fn listen_to(device: &cpal::Device, floor: f32) -> Result<(cpal::Stream, Arc<Mutex<Heard>>, u64), Box<dyn std::error::Error>> {
    let cfg = device.default_output_config()?;
    let (channels, rate) = (cfg.channels() as usize, cfg.sample_rate() as u64);
    let step = std::f64::consts::TAU * TONE_HZ / rate as f64;
    let heard = Arc::new(Mutex::new(Heard::default()));
    let (sink, failed) = (heard.clone(), heard.clone());
    let stream = device.build_input_stream(
        cfg.config(),
        move |data: &[f32], _: &_| {
            join_pro_audio();
            let mut h = sink.lock().unwrap();
            data.chunks_exact(channels).for_each(|f| h.hear(f[0], step, rate / 100, floor));
        },
        move |_| failed.lock().unwrap().errors += 1,
        None,
    )?;
    Ok((stream, heard, rate))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    self_check();
    let arg = |n: usize| std::env::args().nth(n);
    let devices: Vec<cpal::Device> = cpal::default_host().output_devices()?.collect();
    let usage = "usage: soak <play#> <measure#> [seconds] [peak dBFS]";
    let play = devices.get(arg(1).ok_or(usage)?.parse::<usize>()?).ok_or("no such play device")?;
    let output = devices.get(arg(2).ok_or(usage)?.parse::<usize>()?).ok_or("no such measure device")?;
    let seconds: u64 = arg(3).map(|s| s.parse()).transpose()?.unwrap_or(20);
    let peak = 10f32.powf(arg(4).map(|s| s.parse::<f32>()).transpose()?.unwrap_or(-26.0).min(-26.0) / 20.0);
    println!("into: {}\nout of: {}", play.description()?.name(), output.description()?.name());

    let (in_stream, heard_in, in_rate) = listen_to(play, peak * 0.02)?;
    let (out_stream, heard_out, out_rate) = listen_to(output, peak * 0.02)?;
    let cfg = play.default_output_config()?;
    let (out_ch, w) = (cfg.channels() as usize, std::f64::consts::TAU * TONE_HZ / cfg.sample_rate() as f64);
    let mut n = 0u64;
    let playback = play.build_output_stream(
        cfg.config(),
        move |data: &mut [f32], _: &_| {
            join_pro_audio();
            for frame in data.chunks_exact_mut(out_ch) {
                frame.fill(peak * (w * n as f64).sin() as f32);
                n += 1;
            }
        },
        |e| eprintln!("playback error: {e}"),
        None,
    )?;

    in_stream.play()?;
    out_stream.play()?;
    playback.play()?;
    let starts = arg(5).as_deref() == Some("starts");
    if starts {
        let wait = |ms| std::thread::sleep(std::time::Duration::from_millis(ms));
        for _ in 0..seconds * 10 / 17 {
            wait(1000);
            playback.pause()?;
            wait(700);
            playback.play()?;
        }
    }
    std::thread::sleep(std::time::Duration::from_secs(if starts { 1 } else { seconds }));
    drop((in_stream, out_stream, playback));
    heard_in.lock().unwrap().report("input", in_rate, starts);
    heard_out.lock().unwrap().report("output", out_rate, starts);
    Ok(())
}
