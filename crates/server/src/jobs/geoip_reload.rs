//! Keeps the GeoIP database current (`geoip`), every six hours: with
//! `ROEDY_GEOIP=country` or `city` it fetches DB-IP's edition of the month
//! unless it has it (`geoip::download`; right after the start when there is
//! none yet), with `ROEDY_GEOIP_DB` it reloads the file when a tool such as
//! `geoipupdate` has replaced it. Nothing while GeoIP is off.
//!
//! Taken over from Roedy Mail (`crates/server/src/jobs/geoip_reload.rs`) with
//! the download.

use std::time::Duration;

use super::Job;
use crate::{
    app::AppState,
    db,
    geoip::{
        Source,
        download::{self, Month},
    },
};

pub fn job() -> Job<AppState> {
    Job {
        name: "geoip_reload",
        first: Duration::from_secs(60),
        every: Duration::from_secs(6 * 60 * 60),
        run: |state| Box::pin(run(state)),
        wake: None,
    }
}

async fn run(state: AppState) -> anyhow::Result<()> {
    let Some(geoip) = state.geoip.clone() else {
        return Ok(());
    };
    match geoip.source() {
        Source::File(_) => {
            // Reading and checking the file blocks.
            let reloaded = db::blocking({
                let geoip = geoip.clone();
                move || geoip.reload_if_changed()
            })
            .await?;
            if reloaded && let Some(path) = geoip.path() {
                tracing::info!(path = %path.display(), "GeoIP database reloaded");
            }
        }
        Source::DbIp { .. } => {
            if let Some(month) = download::update(&geoip, Month::now()).await? {
                tracing::info!(%month, "GeoIP database of DB-IP downloaded");
            }
        }
    }
    Ok(())
}
