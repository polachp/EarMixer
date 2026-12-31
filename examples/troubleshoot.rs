//! What Troubleshoot reads from Windows on this PC. Read-only: nothing is played, opened or changed.
//! cargo run --example troubleshoot
use freeseries::default_output::{DefaultOutput, WindowsDefaults, ROLES};
use freeseries::engine::AudioBackend;
use freeseries::routing::{AppRouting, WindowsRouting};
use freeseries::{endpoints, native::Native};

fn main() {
    println!("switched off: {:#?}", endpoints::disabled_outputs());
    for role in ROLES {
        println!("default for {role:?}: {:?}", WindowsDefaults.get(role));
    }
    for d in Native.outputs().unwrap_or_default() {
        println!("{} {}: {:?}, spatial {}", d.id, d.name, endpoints::volume(&d.id), d.spatial);
    }
    println!("a device that isn't there: {:?}", endpoints::volume("wasapi:{0.0.0.00000000}.{00000000-0000-0000-0000-000000000000}"));
    for (what, apps) in [("plays", WindowsRouting.apps()), ("records", WindowsRouting.recording())] {
        match apps {
            Ok(apps) => apps.iter().for_each(|a| println!("{what}: {} (pid {}) pinned {:?}, running on {:?}, muted on {:?}", a.name, a.pid, a.device, a.playing, a.muted)),
            Err(e) => println!("{what}: {e}"),
        }
    }
    println!("programs Windows doesn't let us read: {:?}", WindowsRouting.unreadable());
}
