//! Demo sounds: a short recording that plays in place of a channel's live sound, in front of everything the
//! channel does to it, so noise removal, compressor and EQ can be set by ear. The mic's is `mic::play_demo`.

use crate::engine::fit;
use std::sync::Mutex;

/// The rate demo samples come in. The UI decodes the files to it.
pub const RATE: u32 = 48000;

/// Left and right.
pub type Samples = Vec<[f32; 2]>;

struct Playing {
    samples: Samples,
    /// The next sample, with what lies between two of them.
    at: f64,
    /// How much of the demo is heard instead of the live sound: 0 or 1 at the end of a packet.
    level: f32,
    stopping: bool,
}

/// One channel's demo, set by the UI and played by the channel's audio callback, over and over until it is stopped.
#[derive(Default)]
pub struct Demo(Mutex<Option<Playing>>);

impl Demo {
    pub fn play(&self, samples: Samples) {
        let next = (!samples.is_empty()).then_some(Playing { samples, at: 0.0, level: 0.0, stopping: false });
        let mut now = self.0.lock().unwrap();
        // From one demo to the next the live sound isn't let through.
        let level = now.as_ref().map_or(0.0, |old| old.level);
        let old = std::mem::replace(&mut *now, next.map(|n| Playing { level, ..n }));
        drop(now);
        drop(old); // megabytes, given back outside the lock
    }

    /// The live sound comes back with the next packet. The samples stay until the next demo: the audio thread frees nothing.
    pub fn stop(&self) {
        if let Some(p) = self.0.lock().unwrap().as_mut() {
            p.stopping = true;
        }
    }

    /// For the audio callback: puts the demo over the `live` packet. Never blocks: a packet that comes while the UI changes the demo plays as it was.
    pub(crate) fn over(&self, live: &mut [f32], channels: usize, rate: f32) {
        let Ok(mut demo) = self.0.try_lock() else { return };
        let Some(p) = demo.as_mut() else { return };
        let (from, to) = (p.level, if p.stopping { 0.0 } else { 1.0 });
        if live.is_empty() || (from, to) == (0.0, 0.0) {
            return;
        }
        let (step, frames) = (RATE as f64 / rate as f64, (live.len() / channels) as f32);
        for (i, frame) in live.chunks_exact_mut(channels).enumerate() {
            let part = from + (to - from) * (i + 1) as f32 / frames;
            let (n, between) = (p.at as usize, p.at.fract() as f32);
            let (a, b) = (p.samples[n], p.samples[(n + 1) % p.samples.len()]);
            let sound = [0, 1].map(|side| a[side] + (b[side] - a[side]) * between);
            for (x, demo) in frame.iter_mut().zip(fit(&sound, channels)) {
                *x = *x * (1.0 - part) + demo * part;
            }
            p.at = (p.at + step) % p.samples.len() as f64;
        }
        p.level = to;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn packet(demo: &Demo, rate: f32) -> Vec<f32> {
        let mut live = vec![0.5; 960]; // 10 ms of stereo at 48 kHz
        demo.over(&mut live, 2, rate);
        live
    }

    #[test]
    fn a_demo_takes_the_live_sound_s_place_and_stop_gives_it_back() {
        let demo = Demo::default();
        assert_eq!(packet(&demo, 48000.0), [0.5; 960]);
        demo.play(vec![[-0.2, 0.1]; 700]); // shorter than two packets: it goes round
        let first = packet(&demo, 48000.0);
        assert!(first[0] > 0.49 && (first[958] + 0.2).abs() < 1e-3, "faded over, no click");
        for _ in 0..3 {
            assert!(packet(&demo, 48000.0).chunks(2).all(|f| f == [-0.2, 0.1]), "nothing of the live sound is left");
        }
        demo.play(vec![[0.3, 0.3]; 700]);
        assert_eq!(packet(&demo, 48000.0), [0.3; 960], "another demo doesn't let the live sound through");
        demo.stop();
        assert!((packet(&demo, 48000.0)[958] - 0.5).abs() < 1e-3);
        assert_eq!(packet(&demo, 48000.0), [0.5; 960], "bit for bit");
        demo.play(Vec::new());
        assert_eq!(packet(&demo, 48000.0), [0.5; 960], "an empty file is no demo");
    }

    #[test]
    fn a_demo_keeps_its_pitch_on_a_device_at_another_rate() {
        for (rate, turns) in [(44100.0, 441), (48000.0, 480), (96000.0, 960)] {
            let demo = Demo::default();
            demo.play((0..48000).map(|i| [(i as f32 * std::f32::consts::TAU * 441.0 / 48000.0).sin(); 2]).collect());
            let heard: Vec<f32> = (0..rate as usize / turns).flat_map(|_| { let mut p = vec![0.0; turns]; demo.over(&mut p, 1, rate); p }).collect();
            let crossings = heard.windows(2).filter(|w| w[0] < 0.0 && w[1] >= 0.0).count();
            assert!((440..=441).contains(&crossings), "{rate} Hz: {crossings}");
        }
    }
}
