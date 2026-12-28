//! What played last, kept on disk, so that sound starts with the app and not with its window: at a PC start the web
//! page took 4 to 11 seconds to come up and say what to play (2026-12-27). The page's own settings stay the truth. Its
//! first plan replaces this one, and mostly only retunes what already plays.

use freeseries::engine::{Engine, Plan};
use freeseries::eq::Preset;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Sender};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Last {
    /// `None`: audio was stopped, or has never run.
    pub plan: Option<Plan>,
    pub bypass: bool,
    pub loud: bool,
    /// The Output's volume, linear, 0 when it is muted. A file without it is not used: it would play a muted PC at full volume.
    pub volume: f32,
}

impl Default for Last {
    fn default() -> Self {
        Last { plan: None, bypass: false, loud: false, volume: 1.0 }
    }
}

impl Last {
    /// The volume before the plan: nothing may open while it is still at full.
    pub fn play(self, engine: &Engine) {
        if self.plan.is_some() {
            engine.dsp.set_volume(self.volume);
            engine.dsp.set_bypass(self.bypass);
            engine.dsp.set_loud(self.loud);
            engine.set_plan(self.plan);
        }
    }

    /// The page sends the playing output's EQ by itself, without a plan.
    pub fn correct(&mut self, output: &str, preset: Preset) {
        if let Some(o) = self.plan.iter_mut().flat_map(|p| &mut p.outputs).find(|o| o.id == output) {
            o.preset = preset;
        }
    }
}

pub trait Store: Send + 'static {
    fn load(&self) -> Last;
    fn save(&self, last: &Last);
}

pub struct FileStore(pub PathBuf);

impl Store for FileStore {
    /// One that can't be read is from another version, or none: the page will say what to play.
    fn load(&self) -> Last {
        std::fs::read_to_string(&self.0).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
    }
    /// Beside it first, so that a PC that dies in the middle leaves the old one whole.
    fn save(&self, last: &Last) {
        let new = self.0.with_extension("new");
        let text = serde_json::to_string(last).unwrap_or_default();
        if let Err(e) = std::fs::write(&new, text).and_then(|_| std::fs::rename(&new, &self.0)) {
            log::warn!("couldn't note what is playing, so the next start waits for the window: {e}");
        }
    }
}

type Change = Box<dyn FnOnce(&mut Last) + Send>;

/// Takes changes as they come, 30 a second in a drag, and writes once they pause.
pub struct Keeper(Sender<Change>);

/// How long nothing may change before it is written.
pub const PAUSE: Duration = Duration::from_millis(300);

impl Keeper {
    pub fn start(store: impl Store, pause: Duration) -> Keeper {
        let (tx, rx) = channel::<Change>();
        std::thread::spawn(move || {
            let mut written = store.load();
            let mut last = written.clone();
            while let Ok(change) = rx.recv() {
                change(&mut last);
                // Stop and mute are written at once: a quit right after them must not leave a file that plays at the next start.
                let silenced = |l: &Last| (l.plan.is_none() && written.plan.is_some()) || (l.volume == 0.0 && written.volume != 0.0);
                while !silenced(&last) {
                    let Ok(change) = rx.recv_timeout(pause) else { break };
                    change(&mut last);
                }
                if last != written {
                    store.save(&last);
                    written = last.clone();
                }
            }
        });
        Keeper(tx)
    }

    pub fn note(&self, change: impl FnOnce(&mut Last) + Send + 'static) {
        let _ = self.0.send(Box::new(change));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use freeseries::engine::{AlwaysOn, AudioBackend, Channel, DeviceInfo, Dsp, Mix, Output, Status};
    use std::sync::{Arc, Mutex};

    #[derive(Clone, Default)]
    struct Fake(Arc<Mutex<Vec<Last>>>);
    impl Store for Fake {
        fn load(&self) -> Last {
            self.0.lock().unwrap().last().cloned().unwrap_or_default()
        }
        fn save(&self, last: &Last) {
            self.0.lock().unwrap().push(last.clone());
        }
    }

    fn plan(volume: f32) -> Option<Plan> {
        let channel: Channel = serde_json::from_value(serde_json::json!({ "id": "main", "from": "fx", "volume": volume, "preset": { "preampDb": -3.0, "bands": [{ "kind": "peak", "fc": 100.0, "gainDb": 3.0, "q": 1.0 }] }, "noiseRemoval": 0.0 })).unwrap();
        Some(Plan { channels: vec![channel], outputs: vec![Output { id: "headset".into(), preset: Default::default() }] })
    }

    fn written(store: &Fake, times: usize) {
        let start = std::time::Instant::now();
        while store.0.lock().unwrap().len() < times {
            assert!(start.elapsed() < Duration::from_secs(5), "nothing was written");
            std::thread::yield_now();
        }
    }

    #[test]
    fn a_drag_is_written_once_and_stop_at_once() {
        let store = Fake::default();
        let keeper = Keeper::start(store.clone(), Duration::from_millis(50));
        keeper.note(|l| l.loud = true); // the page says this first, while nothing plays
        written(&store, 1);
        for i in 0..100 {
            keeper.note(move |l| l.plan = plan(i as f32 / 100.0));
        }
        written(&store, 2);
        assert_eq!(store.load(), Last { plan: plan(0.99), loud: true, ..Last::default() });

        let slow = Keeper::start(store.clone(), Duration::from_secs(3600));
        slow.note(|l| l.plan = plan(0.5));
        slow.note(|l| l.volume = 0.0);
        written(&store, 3);
        assert_eq!((store.load().plan, store.load().volume), (plan(0.5), 0.0), "mute, with what came before it");
        slow.note(|l| l.volume = 0.8);
        slow.note(|l| l.plan = None);
        written(&store, 4);
        assert_eq!(store.load().plan, None);
    }

    /// Notes what the engine is set to at the moment the output opens.
    #[derive(Clone, Default)]
    struct Opening(Arc<Mutex<Vec<(f32, bool, bool)>>>);
    impl AudioBackend for Opening {
        type Session = ();
        fn outputs(&self) -> Result<Vec<DeviceInfo>, String> {
            Ok(vec![DeviceInfo { id: "headset".into(), name: "headset".into(), channels: 2, sample_rate: 48000, spatial: false }])
        }
        fn open(&self, _: &Mix, dsp: Arc<Dsp>, _: Box<dyn Fn() + Send + Sync>) -> Result<(), String> {
            self.0.lock().unwrap().push((dsp.volume(), dsp.bypassed(), dsp.loud()));
            Ok(())
        }
    }

    #[test]
    fn a_muted_output_is_muted_before_anything_opens() {
        let opening = Opening::default();
        let engine = Engine::start(opening.clone(), AlwaysOn);
        Last { plan: plan(1.0), bypass: true, loud: true, volume: 0.0 }.play(&engine);
        let start = std::time::Instant::now();
        while engine.status() != (Status::Running { output: "headset".into() }) {
            assert!(start.elapsed() < Duration::from_secs(5), "never played");
            std::thread::yield_now();
        }
        assert_eq!(*opening.0.lock().unwrap(), [(0.0, true, true)]);
    }

    #[test]
    fn a_new_correction_of_the_playing_output_is_kept() {
        let mut last = Last { plan: plan(1.0), ..Last::default() };
        let correction = Preset { preamp_db: -4.0, bands: vec![] };
        last.correct("other", correction.clone());
        assert_eq!(last.plan, plan(1.0));
        last.correct("headset", correction.clone());
        assert_eq!(last.plan.unwrap().outputs[0].preset, correction);
    }

    #[test]
    fn the_file_gives_back_what_it_got_and_a_broken_one_nothing() {
        let file = std::env::temp_dir().join(format!("earshotmixer-resume-{}.json", std::process::id()));
        let store = FileStore(file.clone());
        assert_eq!(store.load(), Last::default(), "no file yet");
        let last = Last { plan: plan(0.25), bypass: true, loud: true, volume: 0.36 };
        store.save(&last);
        store.save(&last); // over the old one
        assert_eq!(store.load(), last);
        std::fs::write(&file, "{\"plan\":{\"chan").unwrap();
        assert_eq!(store.load(), Last::default());
        let without = serde_json::json!({ "plan": plan(1.0), "bypass": false, "loud": false });
        std::fs::write(&file, without.to_string()).unwrap();
        assert_eq!(store.load().plan, None, "no volume: nobody knows how loud it would be");
        std::fs::remove_file(&file).unwrap();
    }
}
