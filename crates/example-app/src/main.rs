//! `roedy-hub-example`: runs the example app until SIGTERM or SIGINT.
//!
//! Configuration from the environment:
//!
//! - `ROEDY_PUBLIC_URL` (required): `<hub public URL>/<slug>`.
//! - `ROEDY_HUB_INTERNAL_URL`: the hub's internal listener, default
//!   `http://roedy-hub:8081`.
//! - `ROEDY_LISTEN`: default `0.0.0.0:8080`.
//! - `ROEDY_PAIRING_CODE`: pairs at start with this code, as the hub shows
//!   it (`7K2M-Q9XA-4HT1-VB8N`). The example keeps its connection in memory
//!   only, so every start needs a new code.
//! - `ROEDY_EXAMPLE_ENTRIES=on`: pairs with the manifest with two entries,
//!   Notes and Calendar (`manifest_with_entries`, contract § 8).

use std::{net::SocketAddr, time::Duration};

use anyhow::Context as _;
use roedy_hub_example::{Example, manifest, manifest_with_entries};

/// The JWKS is refreshed at least this often (contract § 4.4).
const JWKS_EVERY: Duration = Duration::from_secs(60 * 60);

/// Grace period for running requests after a signal; Docker kills after 10 s.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(3);

fn env(name: &str) -> Option<String> {
    std::env::var(name)
        .ok()
        .filter(|value| !value.trim().is_empty())
}

fn main() -> anyhow::Result<()> {
    let runtime = tokio::runtime::Runtime::new()?;
    let result = runtime.block_on(run());
    // Dropping it would wait for a lookup of the hub's name still running.
    runtime.shutdown_background();
    result
}

async fn run() -> anyhow::Result<()> {
    // Before anything else: as process 1 of its container the app ignores a
    // signal without a handler.
    let mut shutdown = Box::pin(shutdown_signal()?);
    let public_url = env("ROEDY_PUBLIC_URL").context("ROEDY_PUBLIC_URL is not set")?;
    let hub = env("ROEDY_HUB_INTERNAL_URL").unwrap_or_else(|| "http://roedy-hub:8081".into());
    let listen: SocketAddr = env("ROEDY_LISTEN")
        .unwrap_or_else(|| "0.0.0.0:8080".into())
        .parse()
        .context("ROEDY_LISTEN is not an address")?;
    let example = Example::new(&public_url, &hub)?;
    let listener = tokio::net::TcpListener::bind(listen)
        .await
        .with_context(|| format!("address {listen} not available"))?;
    eprintln!(
        "example app on {}, public URL {}",
        listener.local_addr()?,
        example.public_url()
    );

    if let Some(code) = env("ROEDY_PAIRING_CODE") {
        // A signal does not wait for the hub's answer.
        tokio::select! {
            paired = pair(&example, &code) => paired?,
            () = &mut shutdown => return Ok(()),
        }
    } else {
        eprintln!("not paired: set ROEDY_PAIRING_CODE to a code from the hub's administration");
    }

    let refresher = example.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(JWKS_EVERY).await;
            if refresher.connection().is_some()
                && let Err(error) = refresher.refresh_jwks().await
            {
                eprintln!("JWKS not refreshed: {error}");
            }
        }
    });

    let (stopping, stopped) = tokio::sync::oneshot::channel();
    let server = roedy_hub_example::serve(listener, &example, async {
        shutdown.await;
        let _ = stopping.send(());
    });
    let deadline = async {
        let _ = stopped.await;
        tokio::time::sleep(SHUTDOWN_GRACE).await;
    };
    tokio::select! {
        result = server => result?,
        // Open streams and WebSockets would hold the graceful shutdown up.
        () = deadline => eprintln!("open requests aborted"),
    }
    Ok(())
}

/// Pairs with `code`, then catches up on events as on every start of a real
/// app (contract § 10.3).
async fn pair(example: &Example, code: &str) -> anyhow::Result<()> {
    let manifest = if env("ROEDY_EXAMPLE_ENTRIES").as_deref() == Some("on") {
        manifest_with_entries()
    } else {
        manifest()
    };
    let paired = example
        .pair_with(code, &manifest)
        .await
        .context("pairing failed")?;
    eprintln!("paired as {} with the hub {}", paired.slug, paired.issuer);
    match example.catch_up().await {
        Ok(done) => eprintln!("caught up on {} events", done.processed),
        Err(error) => eprintln!("events not caught up: {error}"),
    }
    Ok(())
}

/// Installs the handlers right away; the future ends at the first signal.
#[cfg(unix)]
fn shutdown_signal() -> std::io::Result<impl Future<Output = ()> + Send + 'static> {
    use tokio::signal::unix::{SignalKind, signal};
    let mut terminate = signal(SignalKind::terminate())?;
    let mut interrupt = signal(SignalKind::interrupt())?;
    Ok(async move {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
        eprintln!("stopping");
    })
}

#[cfg(not(unix))]
fn shutdown_signal() -> std::io::Result<impl Future<Output = ()> + Send + 'static> {
    Ok(async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
        eprintln!("stopping");
    })
}
