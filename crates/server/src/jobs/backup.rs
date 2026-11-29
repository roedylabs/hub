//! Scheduled backups: checks every minute whether the schedule from
//! Administration › Maintenance is due. Retention follows a successful one
//! (`backups::scheduled`).
//!
//! Taken over from Roedy Mail (`crates/server/src/jobs/backup.rs`).

use std::time::Duration;

use super::Job;
use crate::{app::AppState, backups};

pub fn job() -> Job<AppState> {
    Job {
        name: "backup",
        first: Duration::from_secs(60),
        every: Duration::from_secs(60),
        run: |state| Box::pin(async move { backups::scheduled(&state).await }),
        wake: None,
    }
}
