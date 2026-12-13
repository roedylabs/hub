//! Copies of the accounts' data ("Download your data"): builds the
//! requested ones and removes those past their seven days, every ten minutes
//! and right after a request (`data_export::wake`).

use std::time::Duration;

use super::Job;
use crate::{app::AppState, data_export};

pub fn job() -> Job<AppState> {
    Job {
        name: "data_export",
        first: Duration::from_secs(30),
        every: Duration::from_secs(10 * 60),
        run: |state| Box::pin(async move { data_export::run(&state).await }),
        wake: Some(&data_export::WAKE),
    }
}
