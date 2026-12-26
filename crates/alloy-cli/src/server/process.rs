//! Stop an analyzer together with the Python and Node processes it started.
use std::process::Command;

#[cfg(unix)]
mod system {
    use std::sync::atomic::{AtomicI32, Ordering};

    extern "C" {
        fn kill(pid: i32, signal: i32) -> i32;
        fn raise(signal: i32) -> i32;
        fn signal(number: i32, handler: usize) -> usize;
    }
    const SIGHUP: i32 = 1;
    const SIGINT: i32 = 2;
    const SIGKILL: i32 = 9;
    const SIGTERM: i32 = 15;
    const DEFAULT: usize = 0;
    const IGNORE: usize = 1;

    /// The running analyzer group, for the signal handler. Zero means none.
    static RUNNING: AtomicI32 = AtomicI32::new(0);

    pub fn stop(group: u32) {
        // SAFETY: a plain system call. The caller has not reaped this child yet.
        unsafe { kill(-(group as i32), SIGKILL) };
    }

    pub fn remember(group: u32) {
        RUNNING.store(group as i32, Ordering::SeqCst);
    }

    pub fn forget() {
        RUNNING.store(0, Ordering::SeqCst);
    }

    /// The analyzer has its own process group, so closing the
    /// terminal, Ctrl+C or a SIGTERM would leave it running.
    extern "C" fn exit(number: i32) {
        let group = RUNNING.load(Ordering::SeqCst);
        // SAFETY: kill, signal and raise are async-signal-safe.
        unsafe {
            if group > 0 {
                kill(-group, SIGKILL);
            }
            signal(number, DEFAULT);
            raise(number);
        }
    }

    pub fn stop_on_exit() {
        for number in [SIGHUP, SIGINT, SIGTERM] {
            // SAFETY: the handler only makes async-signal-safe calls.
            unsafe {
                // Keep signals that the parent asked to ignore, as `nohup` does.
                if signal(number, exit as extern "C" fn(i32) as usize) == IGNORE {
                    signal(number, IGNORE);
                }
            }
        }
    }
}

#[cfg(not(unix))]
mod system {
    pub fn stop(group: u32) {
        let _ = std::process::Command::new("taskkill.exe")
            .args(["/pid", &group.to_string(), "/T", "/F"])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
    pub fn remember(_: u32) {}
    pub fn forget() {}
    pub fn stop_on_exit() {}
}

pub use system::{forget, remember, stop, stop_on_exit};

pub fn group(command: &mut Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    #[cfg(not(unix))]
    let _ = command;
}
