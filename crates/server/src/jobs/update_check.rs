//! Update check: every few minutes the job asks the sources whose last check
//! is older than `ROEDY_UPDATE_CHECK_INTERVAL` (`updates::check`). The time
//! of the last check per source is in the database, so restarts cause no
//! extra requests, and a newly paired app is checked within minutes. A
//! failed check counts as a check; the next one follows after the
//! interval. With `ROEDY_UPDATE_CHECK=off` it does nothing.
//!
//! Taken over from Roedy Mail (`crates/server/src/jobs/update_check.rs`)
//! with an interval instead of a schedule.

use std::time::Duration;

use super::Job;
use crate::{app::AppState, updates};

pub fn job() -> Job<AppState> {
    Job {
        name: "update_check",
        first: Duration::from_secs(2 * 60),
        every: Duration::from_secs(5 * 60),
        run: |state| Box::pin(async move { updates::check(&state, false).await.map(|_| ()) }),
        wake: None,
    }
}
