//! Checks of uploaded images in a process of their own (`image_check`), with
//! the hub's binary.

use std::time::{Duration, Instant};

use roedy_hub_server::{
    apps,
    image_check::{Checker, Kind},
    images::Format,
};

const HUB: &str = env!("CARGO_BIN_EXE_roedy-hub");

const ICON: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>"#;

/// A PNG of one pixel.
const PHOTO: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==";

#[tokio::test]
async fn the_answer_is_the_checks_own() {
    let checker = Checker::new(HUB.into());
    let clean = checker.icon(ICON).await.unwrap().unwrap();
    assert_eq!(clean, apps::sanitize_icon(ICON).unwrap());
    let photo = checker.photo(PHOTO).await.unwrap().unwrap();
    assert_eq!(photo.format, Format::Png);
    assert!(photo.data.starts_with(b"\x89PNG"));

    let turned = ICON.replace("0 0 24 24", "0 0 24 12");
    let texted = ICON.replace("</svg>", "<text>Mail</text></svg>");
    for (icon, code) in [
        ("<svg", "unreadable"),
        ("", "unreadable"),
        (&turned, "not_square"),
        (&texted, "svg_text"),
    ] {
        assert_eq!(checker.icon(icon).await.unwrap(), Err(code), "{icon}");
    }
    let svg = checker.photo("data:image/svg+xml;base64,PHN2Zy8+").await;
    assert_eq!(svg.unwrap(), Err("unsupported"));
}

#[tokio::test]
async fn the_hub_waits_only_until_the_deadline() {
    let mut checker = Checker::new(HUB.into());
    checker.deadline = Duration::ZERO;
    assert_eq!(checker.icon(ICON).await.unwrap(), Err("too_large"));
    // The next one has its turn again.
    checker.deadline = Duration::from_secs(60);
    assert!(checker.icon(ICON).await.unwrap().is_ok());
    // Nothing to start: the hub's own error, not the image's.
    assert!(Checker::new("/nowhere".into()).icon(ICON).await.is_err());
}

/// The process has its limits before it reads the upload, and a signal ends
/// it without a core dump.
#[cfg(target_os = "linux")]
#[tokio::test]
async fn the_process_limits_itself() {
    use std::os::unix::process::ExitStatusExt as _;

    use rustix::process::{Pid, Signal, kill_process};

    let checker = Checker::new(HUB.into());
    for (kind, seconds, mebibytes) in [(Kind::Icon, 1, 256), (Kind::Photo, 2, 1024)] {
        let process = checker.command(kind).spawn().unwrap();
        let id = process.id().unwrap();
        let soft = |name: &str| {
            let limits = std::fs::read_to_string(format!("/proc/{id}/limits")).unwrap();
            let line = limits.lines().find(|line| line.starts_with(name)).unwrap();
            let soft = line[name.len()..].split_whitespace().next().unwrap();
            soft.parse::<u64>().ok()
        };
        let started = Instant::now();
        while soft("Max cpu time") != Some(seconds)
            || soft("Max address space") != Some(mebibytes << 20)
        {
            assert!(started.elapsed() < Duration::from_secs(30), "{kind:?}");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        let pid = Pid::from_raw(id.try_into().unwrap()).unwrap();
        kill_process(pid, Signal::ABORT).unwrap();
        let status = process.wait_with_output().await.unwrap().status;
        assert_eq!(status.signal(), Some(Signal::ABORT.as_raw()), "{kind:?}");
        assert!(!status.core_dumped(), "{kind:?}");
    }
}
