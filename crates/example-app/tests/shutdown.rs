//! The built example app ends by itself on SIGTERM and SIGINT, before Docker
//! would kill it: while it runs, with an open stream, and while it waits for
//! a hub that does not answer.
#![cfg(unix)]

use std::{
    io::{BufRead as _, BufReader, Lines, Read as _, Write as _},
    net::{TcpListener, TcpStream},
    process::{Child, ChildStderr, Command, Stdio},
    time::{Duration, Instant},
};

use roedy_hub_contract::{Jwks, pairing::Paired};

const PUBLIC_URL: &str = "https://app.example.com/example";
const CODE: &str = "7K2M-Q9XA-4HT1-VB8N";
/// Docker kills a container that long after SIGTERM.
const DOCKER_KILLS: Duration = Duration::from_secs(10);

struct App {
    child: Child,
    log: Lines<BufReader<ChildStderr>>,
}

impl App {
    /// Without the environment of the test, which may name a proxy.
    fn start(hub: &str, code: &str) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_roedy-hub-example"))
            .env_clear()
            .env("ROEDY_PUBLIC_URL", PUBLIC_URL)
            .env("ROEDY_HUB_INTERNAL_URL", hub)
            .env("ROEDY_LISTEN", "127.0.0.1:0")
            .env("ROEDY_PAIRING_CODE", code)
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        let log = BufReader::new(child.stderr.take().unwrap()).lines();
        Self { child, log }
    }

    /// Waits for the line that starts with `start` and returns the rest.
    fn logged(&mut self, start: &str) -> String {
        self.log
            .by_ref()
            .find_map(|line| line.unwrap().strip_prefix(start).map(str::to_owned))
            .unwrap_or_else(|| panic!("the app ended without {start:?}"))
    }

    /// Exit code 0 shows that a handler ended the app and not the signal
    /// itself: as process 1 of a container it would run on without one.
    fn stops_on(mut self, signal: &str) {
        let id = self.child.id().to_string();
        let sent = Instant::now();
        let kill = Command::new("kill").args(["-s", signal, &id]).status();
        assert!(kill.unwrap().success());
        let status = loop {
            if let Some(status) = self.child.try_wait().unwrap() {
                break status;
            }
            assert!(sent.elapsed() < DOCKER_KILLS, "runs on after {signal}");
            std::thread::sleep(Duration::from_millis(20));
        };
        assert_eq!(status.code(), Some(0), "{signal}: {status}");
    }
}

impl Drop for App {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Reads the app's next request to `hub` whole and leaves it unanswered.
fn request(hub: &TcpListener) -> TcpStream {
    let (stream, _) = hub.accept().unwrap();
    let mut reader = BufReader::new(&stream);
    let mut length = 0;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        if let Some(value) = line.strip_prefix("content-length: ") {
            length = value.trim().parse().unwrap();
        }
        if line.trim().is_empty() {
            break;
        }
    }
    reader.read_exact(&mut vec![0; length]).unwrap();
    stream
}

#[test]
fn stops_while_it_runs() {
    for signal in ["TERM", "INT"] {
        let mut app = App::start("http://127.0.0.1:9", "");
        app.logged("not paired");
        app.stops_on(signal);
    }
}

#[test]
fn stops_with_an_open_stream() {
    let mut app = App::start("http://127.0.0.1:9", "");
    let started = app.logged("example app on ");
    let address = started.split(',').next().unwrap();
    let mut stream = TcpStream::connect(address).unwrap();
    stream
        .write_all(b"GET /example/sse?count=0 HTTP/1.1\r\nhost: app.example.com\r\n\r\n")
        .unwrap();
    let mut events = BufReader::new(&stream).lines();
    assert!(events.any(|line| line.unwrap() == "data: tick 0"));
    app.stops_on("TERM");
}

#[test]
fn stops_while_it_waits_for_the_hub() {
    let hub = TcpListener::bind("127.0.0.1:0").unwrap();
    let hub_url = format!("http://{}", hub.local_addr().unwrap());

    let mut app = App::start(&hub_url, CODE);
    app.logged("example app on ");
    let _pairing = request(&hub);
    app.stops_on("TERM");

    // Paired, but the hub does not answer with the events.
    let mut app = App::start(&hub_url, CODE);
    app.logged("example app on ");
    let mut pairing = request(&hub);
    let paired = serde_json::to_string(&Paired {
        app_id: "app-1".into(),
        slug: "example".into(),
        app_secret: "secret".into(),
        issuer: "https://app.example.com".into(),
        public_url: PUBLIC_URL.into(),
        jwks: Jwks::default(),
        contract: 1,
    })
    .unwrap();
    write!(
        pairing,
        "HTTP/1.1 200 OK\r\nconnection: close\r\ncontent-length: {}\r\n\r\n{paired}",
        paired.len()
    )
    .unwrap();
    app.logged("paired as example");
    let _events = request(&hub);
    app.stops_on("TERM");
}
