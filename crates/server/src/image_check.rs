//! Checking an uploaded image in a process of its own. The hub starts its
//! own binary once more as `roedy-hub check-image <kind>`, hands it the
//! upload on stdin and reads the answer from stdout: a check that fails or
//! takes too much ends alone, and the hub keeps serving.
//!
//! - The process limits itself before it reads the upload: CPU time and
//!   memory ([`Kind::limits`]), no core dump, a lower priority. It gets no
//!   environment, so it knows nothing of the hub's configuration.
//! - It answers with a line – the type of the checked image or the code of
//!   the rejection – and the image after it.
//! - An image that takes the process to one of its limits is `too_large`,
//!   one the check panics on `unreadable`. Any other failure is the hub's
//!   own error.
//! - One check runs at a time. A fixed number of others wait for their turn
//!   ([`Kind::places`]), as the hub keeps their uploads in memory; one more is
//!   refused at once ([`Busy`]).

use std::{
    io::{Read as _, Write as _},
    panic,
    path::PathBuf,
    process::{self, Output, Stdio},
    thread,
    time::Duration,
};

use anyhow::{Context as _, anyhow};
use clap::ValueEnum;
use tokio::{io::AsyncWriteExt as _, process::Command, sync::Semaphore};

use crate::{
    api::avatar,
    apps,
    auth::password::Busy,
    images::{Format, Image, Rejected},
};

const MIB: u64 = 1024 * 1024;

/// Stack of the thread that checks.
const STACK: usize = 16 * 1024 * 1024;

/// Exit code of a check that panicked, the usual one.
const PANICKED: i32 = 101;

/// The hub waits at most this long for an answer.
const DEADLINE: Duration = Duration::from_secs(15);

/// Codes of the rejections ([`Rejected::code`] and `not_square`).
const CODES: [&str; 6] = [
    "unsupported",
    "too_large",
    "unreadable",
    "dimensions",
    "svg_text",
    "not_square",
];

/// What is checked.
#[derive(Debug, Clone, Copy, PartialEq, Eq, ValueEnum)]
pub enum Kind {
    /// An app's icon: an SVG ([`apps::sanitize_icon`]).
    Icon,
    /// A user's photo: a data URL ([`avatar::check_photo`]).
    Photo,
}

impl Kind {
    fn name(self) -> &'static str {
        match self {
            Self::Icon => "icon",
            Self::Photo => "photo",
        }
    }

    /// CPU time in seconds and address space in bytes: many times what an
    /// ordinary image needs, so that a slow machine manages as well. A photo
    /// is decoded in full.
    fn limits(self) -> (u64, u64) {
        match self {
            Self::Icon => (1, 256 * MIB),
            Self::Photo => (2, 1024 * MIB),
        }
    }

    /// How many checks there may be at a time, the one that runs and those
    /// that wait. An app's icons are checked one after another, so their
    /// places do for as many apps that start together.
    pub fn places(self) -> usize {
        match self {
            Self::Icon => 32,
            Self::Photo => 8,
        }
    }

    fn check(self, upload: &str) -> Result<Image, &'static str> {
        match self {
            Self::Icon => apps::sanitize_icon(upload).map(|svg| Image {
                format: Format::Svg,
                data: svg.into_bytes(),
            }),
            Self::Photo => avatar::check_photo(upload),
        }
    }
}

/// `roedy-hub check-image <kind>`: checks the upload on stdin.
pub fn run(kind: Kind) -> anyhow::Result<()> {
    #[cfg(unix)]
    limit(kind).context("limits not set")?;
    // Ends with its own exit code, whatever the build makes of a panic
    // ([`answer`]).
    panic::set_hook(Box::new(|info| {
        eprintln!("{info}");
        process::exit(PANICKED);
    }));
    let mut upload = String::new();
    std::io::stdin().read_to_string(&mut upload)?;
    let checked = thread::Builder::new()
        .stack_size(STACK)
        .spawn(move || kind.check(&upload))?
        .join()
        .map_err(|_| anyhow!("the check panicked"))?;
    let mut stdout = std::io::stdout().lock();
    match checked {
        Ok(image) => {
            writeln!(stdout, "{}", image.format.mime())?;
            stdout.write_all(&image.data)?;
        }
        Err(code) => writeln!(stdout, "{code}")?,
    }
    stdout.flush()?;
    Ok(())
}

/// Limits this process.
#[cfg(unix)]
fn limit(kind: Kind) -> std::io::Result<()> {
    use rustix::process::{Resource, Rlimit, getrlimit, nice, setrlimit};

    // The hub's own work goes first, and should the machine run out of
    // memory, the kernel takes this process before any other.
    let _ = nice(10);
    #[cfg(target_os = "linux")]
    {
        use rustix::process::{DumpableBehavior, set_dumpable_behavior};
        let _ = std::fs::write("/proc/self/oom_score_adj", "1000");
        // Nobody's upload ends up in a core dump.
        set_dumpable_behavior(DumpableBehavior::NotDumpable)?;
    }
    let (cpu, memory) = kind.limits();
    for (resource, limit) in [(Resource::Cpu, cpu), (Resource::As, memory)] {
        // Never above a limit the hub runs with itself.
        let maximum = getrlimit(resource).maximum;
        let current = Some(maximum.map_or(limit, |maximum| maximum.min(limit)));
        setrlimit(resource, Rlimit { current, maximum })?;
    }
    Ok(())
}

/// Starts the checks, one at a time.
pub struct Checker {
    /// The hub's binary.
    program: PathBuf,
    turn: Semaphore,
    /// Free places ([`Kind::places`]), separate ones: however many photos
    /// wait, an app's icons still get in.
    icons: Semaphore,
    photos: Semaphore,
    /// How long to wait for an answer.
    pub deadline: Duration,
}

impl Default for Checker {
    /// With the running binary: the link leads to it even after an update
    /// has replaced its file.
    fn default() -> Self {
        Self::new(if cfg!(target_os = "linux") {
            "/proc/self/exe".into()
        } else {
            std::env::current_exe().unwrap_or_else(|_| "roedy-hub".into())
        })
    }
}

impl Checker {
    pub fn new(program: PathBuf) -> Self {
        Self {
            program,
            turn: Semaphore::new(1),
            icons: Semaphore::new(Kind::Icon.places()),
            photos: Semaphore::new(Kind::Photo.places()),
            deadline: DEADLINE,
        }
    }

    /// An app's icon, sanitized ([`apps::sanitize_icon`]), or the code of
    /// the rejection; [`Busy`] while all places are taken.
    pub async fn icon(&self, svg: &str) -> anyhow::Result<Result<String, &'static str>> {
        Ok(match self.check(Kind::Icon, svg).await? {
            Ok(image) => Ok(String::from_utf8(image.data)?),
            Err(code) => Err(code),
        })
    }

    /// A user's photo from a data URL ([`avatar::check_photo`]), or the code
    /// of the rejection; [`Busy`] while all places are taken.
    pub async fn photo(&self, url: &str) -> anyhow::Result<Result<Image, &'static str>> {
        self.check(Kind::Photo, url).await
    }

    /// The process that checks a `kind` ([`run`]), not started yet.
    pub fn command(&self, kind: Kind) -> Command {
        let mut command = Command::new(&self.program);
        command
            .args(["check-image", kind.name()])
            .env_clear()
            // mimalloc reserves 1 GiB of addresses at once by default, more
            // than the process may have.
            .env("MIMALLOC_ARENA_RESERVE", "8MiB")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);
        command
    }

    async fn check(&self, kind: Kind, upload: &str) -> anyhow::Result<Result<Image, &'static str>> {
        let places = match kind {
            Kind::Icon => &self.icons,
            Kind::Photo => &self.photos,
        };
        let _place = places.try_acquire().map_err(|_| Busy)?;
        let _turn = self.turn.acquire().await?;
        let mut process = self
            .command(kind)
            .spawn()
            .context("image check not started")?;
        let stdin = process.stdin.take();
        let answered = async {
            if let Some(mut stdin) = stdin {
                // Fails when the process ends before it has read everything;
                // its status tells the rest.
                let _ = stdin.write_all(upload.as_bytes()).await;
            }
            process.wait_with_output().await
        };
        let Ok(output) = tokio::time::timeout(self.deadline, answered).await else {
            tracing::warn!(kind = kind.name(), "image check stopped: no answer in time");
            return Ok(Err(Rejected::TooLarge.code()));
        };
        let output = output.context("image check")?;
        let status = output.status;
        let checked = answer(output).with_context(|| format!("image check failed: {status}"))?;
        if !status.success() {
            tracing::warn!(kind = kind.name(), %status, "image check ended without an answer");
        }
        Ok(checked)
    }
}

/// What the end of the process says about the image ([`run`]); `None` if it
/// failed for another reason.
fn answer(output: Output) -> Option<Result<Image, &'static str>> {
    match output.status.code() {
        Some(0) => {}
        // By a signal: a limit.
        None => return Some(Err(Rejected::TooLarge.code())),
        Some(PANICKED) => return Some(Err(Rejected::Unreadable.code())),
        Some(_) => return None,
    }
    let mut data = output.stdout;
    let end = data.iter().position(|byte| *byte == b'\n')?;
    let line = std::str::from_utf8(&data[..end]).ok()?;
    if let Some(code) = CODES.into_iter().find(|code| *code == line) {
        return Some(Err(code));
    }
    let format = Format::of_mime(line)?;
    data.drain(..=end);
    Some(Ok(Image { format, data }))
}

#[cfg(all(test, unix))]
mod tests {
    use std::{os::unix::process::ExitStatusExt as _, process::ExitStatus};

    use super::*;

    /// Reads the answer of a process with the wait status `status`.
    fn read(status: i32, stdout: &[u8]) -> Option<Result<Image, &'static str>> {
        answer(Output {
            status: ExitStatus::from_raw(status),
            stdout: stdout.to_vec(),
            stderr: Vec::new(),
        })
    }

    #[test]
    fn reads_the_answer() {
        assert_eq!(
            read(0, b"image/svg+xml\n<svg>\n</svg>"),
            Some(Ok(Image {
                format: Format::Svg,
                data: b"<svg>\n</svg>".to_vec(),
            }))
        );
        for code in CODES {
            assert_eq!(read(0, format!("{code}\n").as_bytes()), Some(Err(code)));
        }
        // Cut off, unknown or empty.
        for stdout in ["image/svg+xml", "image/gif\nGIF89a", ""] {
            assert_eq!(read(0, stdout.as_bytes()), None, "{stdout}");
        }
    }

    #[test]
    fn tells_a_limit_a_panic_and_a_failure_apart() {
        use rustix::process::Signal;
        let stdout = b"image/svg+xml\n<svg/>";
        for signal in [Signal::XCPU, Signal::ABORT, Signal::KILL] {
            assert_eq!(
                read(signal.as_raw(), stdout),
                Some(Err("too_large")),
                "{signal:?}"
            );
        }
        assert_eq!(read(PANICKED << 8, stdout), Some(Err("unreadable")));
        assert_eq!(read(1 << 8, stdout), None);
    }

    #[test]
    fn every_rejection_has_its_code() {
        for rejected in [
            Rejected::Unsupported,
            Rejected::TooLarge,
            Rejected::Unreadable,
            Rejected::Dimensions,
            Rejected::SvgText,
        ] {
            assert!(CODES.contains(&rejected.code()), "{rejected:?}");
        }
    }
}
