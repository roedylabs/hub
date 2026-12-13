//! "Download your data" (Account › Profile): a copy of an account's data as
//! a ZIP file, at most one per account (`repo::data_exports`); [`content`]
//! says what it holds.
//!
//! - `POST auth/me/export` asks for it (`api::data_export`); the job
//!   `data_export` builds it in the background ([`run`]), woken at once
//!   ([`wake`]). [`content`] collects the data in one transaction, [`zip`]
//!   packs it, and the file appears in `<ROEDY_DATA_DIR>/exports` only by
//!   being renamed. Its name is the copy's random ID (128 bits), which never
//!   comes from a request: the download finds the copy by the session's
//!   account.
//! - When it is ready, the bell and, with system email, a mail say so
//!   (`notices::export_ready`).
//! - It is kept for seven days from then; a new request replaces it,
//!   cancelling or deleting removes it at once, and a locked or removed
//!   account loses it.
//! - Backups do not include the files. Every run first matches rows and
//!   files ([`Exports::sweep`]): a ready copy without its file is forgotten,
//!   a file without its copy (expired, replaced, left behind by a restore or
//!   a crash) is deleted.

pub mod content;
pub mod zip;

use std::{
    collections::{HashMap, HashSet},
    fs::{self, OpenOptions},
    io::{self, Write as _},
    path::{Path, PathBuf},
};

use anyhow::Context as _;
use tokio::sync::Notify;

use crate::{
    app::AppState,
    db::{
        self,
        repo::data_exports::{self, Pending},
    },
    notices::{self, Outbox},
};

/// Subdirectory in the data directory.
pub const DIR: &str = "exports";
const SUFFIX: &str = ".zip";
/// A copy while it is written; renamed when it is complete.
const WORK_PREFIX: &str = ".tmp-";

/// Wakes the job `data_export` (see [`wake`]).
pub static WAKE: Notify = Notify::const_new();

/// Wakes the job `data_export`: a new request is built at once, and the file
/// of a locked or removed account goes right away. Like `push::wake`, the
/// job only sees the caller's change after its commit.
pub fn wake() {
    WAKE.notify_one();
}

/// A new ID for a copy: 32 hex digits (128 random bits).
pub fn new_id() -> anyhow::Result<String> {
    let bytes = crate::random::bytes::<16>()?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Whether `id` has the form of [`new_id`].
fn is_id(id: &str) -> bool {
    id.len() == 32
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The directory of the copies.
#[derive(Debug)]
pub struct Exports {
    dir: PathBuf,
}

impl Exports {
    pub fn new(data_dir: &Path) -> Self {
        Self {
            dir: data_dir.join(DIR),
        }
    }

    /// The file of the copy `id`, an ID from the database.
    pub fn path(&self, id: &str) -> PathBuf {
        self.dir.join(format!("{id}{SUFFIX}"))
    }

    /// Writes the copy `id`: under a work name first, renamed when complete.
    /// Only the hub can read it (0600, the directory 0700).
    fn write(&self, id: &str, data: &[u8]) -> anyhow::Result<()> {
        db::create_private_dir(&self.dir)
            .with_context(|| format!("cannot create directory {}", self.dir.display()))?;
        let work = self.dir.join(format!("{WORK_PREFIX}{id}"));
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let written = options.open(&work).and_then(|mut file| {
            file.write_all(data)?;
            file.sync_all()
        });
        if let Err(error) = written.and_then(|()| fs::rename(&work, self.path(id))) {
            let _ = fs::remove_file(&work);
            return Err(error).context("copy of the account's data not written");
        }
        Ok(())
    }

    /// Removes the file of the copy `id`; `false` if it is already gone.
    pub fn remove(&self, id: &str) -> io::Result<bool> {
        match fs::remove_file(self.path(id)) {
            Ok(()) => Ok(true),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
            Err(error) => Err(error),
        }
    }

    /// Deletes the files of copies not in `copies` (ID → ready), and work
    /// files; returns the ready copies whose file is missing. Other files in
    /// the directory stay untouched. Only the job calls it: no copy is
    /// written meanwhile.
    fn sweep(&self, copies: &HashMap<String, bool>) -> io::Result<Vec<String>> {
        let mut present = HashSet::new();
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => Some(entries),
            Err(error) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        for entry in entries.into_iter().flatten() {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            if let Some(id) = name.strip_suffix(SUFFIX).filter(|id| is_id(id)) {
                if copies.get(id) == Some(&true) {
                    present.insert(id.to_owned());
                    continue;
                }
            } else if !name.strip_prefix(WORK_PREFIX).is_some_and(is_id) {
                continue;
            }
            match fs::remove_file(entry.path()) {
                Ok(()) => {}
                Err(error) if error.kind() == io::ErrorKind::NotFound => {}
                Err(error) => tracing::warn!("file of an account's data not deleted: {error}"),
            }
        }
        Ok(copies
            .iter()
            .filter(|&(id, &ready)| ready && !present.contains(id))
            .map(|(id, _)| id.clone())
            .collect())
    }
}

/// One run of the job `data_export`: drops expired copies and those of
/// accounts no longer active, matches rows and files, then builds every
/// requested copy, oldest first. A copy that fails stays requested and is
/// tried again at the next run.
pub async fn run(state: &AppState) -> anyhow::Result<()> {
    let copies = db::call(&state.db, |conn| {
        let tx = conn.transaction()?;
        data_exports::retain(&tx)?;
        let copies = data_exports::all(&tx)?;
        tx.commit()?;
        Ok(copies)
    })
    .await?;
    let exports = state.exports.clone();
    let missing = db::blocking(move || Ok(exports.sweep(&copies)?)).await?;
    if !missing.is_empty() {
        tracing::warn!(
            count = missing.len(),
            "copies of account data without their file forgotten"
        );
        db::call(&state.db, move |conn| {
            for id in &missing {
                data_exports::forget(conn, id)?;
            }
            Ok(())
        })
        .await?;
    }
    let pending = db::call(&state.db, |conn| Ok(data_exports::pending(conn)?)).await?;
    for Pending { user_id, id } in pending {
        if let Err(error) = build(state, &user_id, &id).await {
            tracing::warn!(user_id, "copy of an account's data not built: {error:#}");
        }
    }
    Ok(())
}

/// Builds the requested copy `id` of `user_id`. If it was cancelled or
/// replaced meanwhile, or the account is no longer active, the file goes
/// again and nothing is announced.
async fn build(state: &AppState, user_id: &str, id: &str) -> anyhow::Result<()> {
    let (owner, copy) = (user_id.to_owned(), id.to_owned());
    let content = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        if !data_exports::is_pending(&tx, &owner, &copy)? {
            return Ok(None);
        }
        content::collect(&tx, &owner)
    })
    .await?;
    let Some(content) = content else {
        return Ok(());
    };
    let (exports, copy) = (state.exports.clone(), id.to_owned());
    let (file_name, size) = db::blocking(move || {
        let mut archive = zip::Zip::new(content.at);
        for (name, data) in &content.files {
            archive.add(name, data)?;
        }
        let data = archive.finish()?;
        exports.write(&copy, &data)?;
        Ok((content.file_name, u64::try_from(data.len())?))
    })
    .await?;
    let (owner, copy, worker) = (user_id.to_owned(), id.to_owned(), state.clone());
    let announced = db::call(&state.db, move |conn| {
        let tx = conn.transaction()?;
        let Some(ready) = data_exports::mark_ready(&tx, &owner, &copy, &file_name, size)? else {
            return Ok(false);
        };
        let mut outbox = Outbox::default();
        notices::export_ready(&tx, &mut outbox, &owner, &ready)?;
        tx.commit()?;
        // Still in the database job: the notice goes out even if the job is
        // cancelled meanwhile (shutdown); a started job runs to its end.
        outbox.send(&worker);
        Ok(true)
    })
    .await;
    match announced {
        Ok(true) => Ok(()),
        Ok(false) => {
            state.exports.remove(id)?;
            Ok(())
        }
        Err(error) => {
            // Not ready in the database: the file must not stay.
            let _ = state.exports.remove(id);
            Err(error)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_random_hex() {
        let (a, b) = (new_id().unwrap(), new_id().unwrap());
        assert!(is_id(&a) && is_id(&b));
        assert_ne!(a, b);
        assert!(!is_id("0123456789ABCDEF0123456789ABCDEF"));
        assert!(!is_id("0123456789abcdef"));
        assert!(!is_id("../0123456789abcdef0123456789ab"));
    }

    #[test]
    fn writes_privately_and_sweeps_what_has_no_copy() {
        let tmp = tempfile::tempdir().unwrap();
        let exports = Exports::new(tmp.path());
        let (kept, gone, missing, pending) = (
            "0123456789abcdef0123456789abcdef",
            "fedcba9876543210fedcba9876543210",
            "00000000000000000000000000000000",
            "11111111111111111111111111111111",
        );
        exports.write(kept, b"kept").unwrap();
        exports.write(gone, b"gone").unwrap();
        assert_eq!(fs::read(exports.path(kept)).unwrap(), b"kept");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt as _;
            let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode(&exports.dir), 0o700);
            assert_eq!(mode(&exports.path(kept)), 0o600);
        }
        let work = exports.dir.join(format!("{WORK_PREFIX}{pending}"));
        fs::write(&work, "half").unwrap();
        fs::write(exports.dir.join("notes.txt"), "foreign").unwrap();

        let copies = HashMap::from([
            (kept.to_owned(), true),
            (missing.to_owned(), true),
            (pending.to_owned(), false),
        ]);
        assert_eq!(exports.sweep(&copies).unwrap(), [missing]);
        assert!(exports.path(kept).exists());
        assert!(!exports.path(gone).exists());
        assert!(!work.exists());
        assert!(exports.dir.join("notes.txt").exists());

        assert!(exports.remove(kept).unwrap());
        assert!(!exports.remove(kept).unwrap());
    }

    #[test]
    fn sweeping_without_a_directory_finds_every_file_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let exports = Exports::new(tmp.path());
        let copies = HashMap::from([("0123456789abcdef0123456789abcdef".to_owned(), true)]);
        assert_eq!(exports.sweep(&copies).unwrap().len(), 1);
        assert!(exports.sweep(&HashMap::new()).unwrap().is_empty());
    }
}
