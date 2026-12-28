//! Notification retention (daily): deletes notifications older than
//! [`KEEP_DAYS`], removed ones after [`KEY_DAYS`] (their key no longer
//! counts) and, per user, those beyond the newest [`MAX_PER_USER`] (one with
//! a key younger than [`KEY_DAYS`] is only marked removed). Of the last, those
//! whose email or push still waits stay for a later run: whoever gets a digest
//! would otherwise never hear of the oldest of a busy day. The bell does not
//! wait for the job: it holds no more than that at any time
//! (`notifications::send`). Open bells of the users affected get the new
//! count.
//!
//! Taken over from Roedy Mail (`jobs/notification_cleanup.rs`).

use std::time::Duration;

use super::Job;
use crate::{
    app::AppState,
    db,
    db::repo::notifications::{self, KEEP_DAYS, KEY_DAYS, MAX_PER_USER},
};

pub fn job() -> Job<AppState> {
    Job {
        name: "notification_retention",
        first: Duration::from_secs(5 * 60),
        every: Duration::from_secs(24 * 60 * 60),
        run: |state| Box::pin(async move { run(&state).await.map(|_| ()) }),
        wake: None,
    }
}

/// One run; returns the number of deleted notifications.
pub async fn run(state: &AppState) -> anyhow::Result<usize> {
    let retained = db::call(&state.db, |conn| {
        Ok(notifications::retain(
            conn,
            KEEP_DAYS,
            KEY_DAYS,
            MAX_PER_USER,
        )?)
    })
    .await?;
    for user_id in &retained.users {
        state.notifier.changed(user_id);
    }
    let deleted = retained.deleted;
    if deleted > 0 {
        tracing::info!(deleted, "old notifications deleted");
    }
    Ok(deleted)
}
