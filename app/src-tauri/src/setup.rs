//! First-run setup: install the virtual audio device and give its endpoint our name.
//!
//! The work happens in `resources/setup.ps1`. Installing a driver needs admin rights, so that run
//! goes through a UAC prompt; naming the endpoint doesn't, so it runs quietly.

use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub trait Setup: Send + Sync {
    /// Installs the driver (UAC prompt) and names the endpoint. With `cable` the same prompt also installs VB-CABLE;
    /// that going wrong is a line "VB-CABLE failed: ..." and no error. Returns what was done, line by line.
    fn install_device(&self, cable: bool) -> Result<Vec<String>, String>;
    /// Names the endpoint of an already installed driver. No prompt.
    fn name_device(&self) -> Result<Vec<String>, String>;
    /// Installs one more instance of the driver (UAC prompt): the virtual device behind another channel.
    /// `channel`: "media" or "chat".
    fn add_channel_device(&self, channel: &str) -> Result<Vec<String>, String>;
}

pub struct ScriptSetup {
    pub script: PathBuf,
    pub package: PathBuf,
    /// VB-Audio's VB-CABLE package, the zip as they publish it.
    pub cable: PathBuf,
}

/// Quotes a value as a PowerShell single-quoted string.
fn quoted(value: &str) -> String {
    format!("'{}'", value.replace('\'', "''"))
}

/// The command that starts the script elevated and waits for it. 1223 is ERROR_CANCELLED: the user
/// said no to the UAC prompt.
fn elevated_command(script: &str, package: &str, result: &str, extra: &[&str]) -> String {
    let (script, package, result) = (format!("\"{script}\""), format!("\"{package}\""), format!("\"{result}\""));
    let args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", &script, "-Pkg", &package, "-Result", &result];
    let list = args.iter().chain(extra).map(|a| quoted(a)).collect::<Vec<_>>().join(",");
    format!("try {{ $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList {list}; exit $p.ExitCode }} catch {{ exit 1223 }}")
}

/// The script's name for a channel. Nothing else from the page reaches the elevated command line.
fn channel_name(channel: &str) -> Result<&'static str, String> {
    match channel {
        "media" => Ok("Media"),
        "chat" => Ok("Chat"),
        other => Err(format!("There is no {other} channel to add.")),
    }
}

impl ScriptSetup {
    fn run(&self, elevated: bool, extra: &[&str]) -> Result<Vec<String>, String> {
        let result = std::env::temp_dir().join("freeseries-setup-result.txt");
        let _ = std::fs::remove_file(&result);
        let (script, package, result_arg) = (self.script.to_string_lossy(), self.package.to_string_lossy(), result.to_string_lossy());

        let mut powershell = Command::new("powershell.exe");
        powershell.creation_flags(CREATE_NO_WINDOW).args(["-NoProfile", "-ExecutionPolicy", "Bypass"]);
        if elevated {
            powershell.args(["-Command", &elevated_command(&script, &package, &result_arg, extra)]);
        } else {
            powershell.args(["-File", &script, "-Pkg", &package, "-Result", &result_arg]).args(extra);
        }
        let status = powershell.status().map_err(|e| format!("Couldn't start PowerShell: {e}"))?;
        if status.code() == Some(1223) {
            return Err("Setup needs administrator rights to install the audio device. Nothing was changed.".into());
        }

        // The script reports through the file: the elevated run is a different process tree.
        let report = std::fs::read_to_string(&result).map_err(|_| "Setup didn't finish, and left no report. Nothing may have been changed.".to_string())?;
        let mut lines = report.trim_start_matches('\u{feff}').lines().map(str::to_string);
        let verdict = lines.next().unwrap_or_default();
        let detail: Vec<String> = lines.collect();
        for line in &detail {
            log::info!("setup: {line}");
        }
        match verdict.strip_prefix("FAILED: ") {
            None if verdict == "OK" => Ok(detail),
            Some(reason) => Err(reason.to_string()),
            None => Err(format!("Setup reported something unexpected: {verdict}")),
        }
    }
}

impl Setup for ScriptSetup {
    fn install_device(&self, cable: bool) -> Result<Vec<String>, String> {
        let zip = format!("\"{}\"", self.cable.to_string_lossy());
        let extra = ["-Cable", zip.as_str()];
        self.run(true, if cable { &extra } else { &[] })
    }

    fn name_device(&self) -> Result<Vec<String>, String> {
        self.run(false, &["-RenameOnly"])
    }

    fn add_channel_device(&self, channel: &str) -> Result<Vec<String>, String> {
        self.run(true, &["-AddInstance", "-Channel", channel_name(channel)?])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_channels_reach_the_elevated_script() {
        assert_eq!(channel_name("chat"), Ok("Chat"));
        assert_eq!(channel_name("media"), Ok("Media"));
        assert!(channel_name("Chat' ; calc").is_err());
    }

    /// The app started from a PowerShell 7 window has its module folders in the environment, and Windows PowerShell finds
    /// modules there that it can't load (issue #121). The package folder is empty, so the script stops before any device.
    #[test]
    fn the_script_runs_with_module_folders_it_cannot_load_from() {
        let dir = std::env::temp_dir().join(format!("earshotmixer-setup-{}", std::process::id()));
        let (package, result) = (dir.join("package"), dir.join("result.txt"));
        for name in ["Microsoft.PowerShell.Security", "Microsoft.PowerShell.Utility"] {
            let module = dir.join("modules").join(name);
            std::fs::create_dir_all(&module).unwrap();
            std::fs::write(module.join(format!("{name}.psd1")), "@{ ModuleVersion = '7.0'; PowerShellVersion = '99.0'; CmdletsToExport = 'Get-AuthenticodeSignature', 'Add-Type' }").unwrap();
        }
        std::fs::create_dir_all(&package).unwrap();
        let script = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/setup.ps1");
        let ran = Command::new("powershell.exe").creation_flags(CREATE_NO_WINDOW).env("PSModulePath", dir.join("modules")).args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(&script).arg("-Pkg").arg(&package).arg("-Result").arg(&result).arg("-DryRun").output().unwrap();
        let report = std::fs::read_to_string(&result);
        std::fs::remove_dir_all(&dir).unwrap();
        let report = report.unwrap_or_else(|e| panic!("no report ({e}): {}", String::from_utf8_lossy(&ran.stderr)));
        assert!(report.contains("fxvad.sys"), "it looks for the driver: {report}");
    }

    /// The shipped zip has to be the one the script knows, and a bad one must not fail the rest. Installs nothing.
    #[test]
    fn a_damaged_cable_package_is_refused_and_the_rest_goes_on() {
        let dir = std::env::temp_dir().join(format!("earshotmixer cable-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let resources = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("resources");
        let damaged = dir.join("damaged.zip");
        std::fs::write(&damaged, "not it").unwrap();
        let report = |cable: &std::path::Path| {
            let result = dir.join("result.txt");
            Command::new("powershell.exe").creation_flags(CREATE_NO_WINDOW).args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-File"]).arg(resources.join("setup.ps1")).arg("-Pkg").arg(resources.join("fxvad")).arg("-Result").arg(&result).arg("-DryRun").arg("-Cable").arg(cable).output().unwrap();
            std::fs::read_to_string(&result).unwrap()
        };
        let (good, bad) = (report(&resources.join("vbcable/VBCABLE_Driver_Pack46.zip")), report(&damaged));
        std::fs::remove_dir_all(&dir).unwrap();
        assert!(good.contains("VB-CABLE: package verified"), "{good}");
        assert!(bad.contains("VB-CABLE failed: its package is damaged."), "{bad}");
        assert!(bad.trim_start_matches('\u{feff}').starts_with("OK"), "{bad}");
    }

    #[test]
    fn elevated_command_survives_spaces_and_apostrophes() {
        let cmd = elevated_command(r"C:\Users\Dara O'Neil\App Data\setup.ps1", r"C:\pkg dir", r"C:\Temp\r.txt", &["-AddInstance"]);
        // Paths with spaces stay one argument (inner double quotes), apostrophes are doubled.
        assert!(cmd.contains(r#"'"C:\Users\Dara O''Neil\App Data\setup.ps1"'"#), "{cmd}");
        assert!(cmd.contains(r#"'-Pkg','"C:\pkg dir"'"#), "{cmd}");
        assert!(cmd.contains("-Verb RunAs -Wait"));
        assert!(cmd.contains(r#""C:\Temp\r.txt"','-AddInstance'"#), "{cmd}");
        assert!(cmd.ends_with("catch { exit 1223 }"));
    }
}
