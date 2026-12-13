//! Background jobs of `roedy-hub serve`: [`scheduler`] runs them, [`start`]
//! registers them.
//!
//! Taken over from Roedy Mail (`crates/server/src/jobs/mod.rs`) with the two
//! cleanup jobs the hub needs, plus the rotation of the signing keys, the
//! health checks of the apps, the end of the streams of ended sessions, the
//! retention of the events, the renewal of the TLS certificate, the
//! retention of the notifications and their delivery by email and web push,
//! the update check, the scheduled backups, the GeoIP database's updates
//! and the copies of the accounts' data. The event delivery itself runs
//! apart from these (`events::start`).

pub mod audit_retention;
pub mod backup;
pub mod certificate_renewal;
pub mod data_export;
pub mod event_retention;
pub mod gateway_streams;
pub mod geoip_reload;
pub mod health_poll;
pub mod key_rotation;
pub mod notification_mailer;
pub mod notification_retention;
pub mod push_sender;
pub mod scheduler;
pub mod session_cleanup;
pub mod update_check;

use crate::app::AppState;
pub use scheduler::{Job, Scheduler};

/// Starts the server's jobs; [`Scheduler::shutdown`] stops them.
pub fn start(state: &AppState) -> Scheduler {
    Scheduler::start(
        state,
        [
            session_cleanup::job(),
            audit_retention::job(),
            event_retention::job(),
            key_rotation::job(),
            health_poll::job(),
            gateway_streams::job(),
            certificate_renewal::job(),
            notification_retention::job(),
            notification_mailer::job(),
            push_sender::job(),
            update_check::job(),
            backup::job(),
            geoip_reload::job(),
            data_export::job(),
        ],
    )
}
