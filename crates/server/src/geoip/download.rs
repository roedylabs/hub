//! DB-IP's free databases (`ROEDY_GEOIP=country` or `city`): "IP to Country
//! Lite" and "IP to City Lite" in MaxMind DB format, licensed under CC BY 4.0
//! (<https://db-ip.com/db/lite.php>), without an account. DB-IP publishes a
//! new edition at the start of each month as
//! `https://download.db-ip.com/free/dbip-<edition>-lite-<YYYY-MM>.mmdb.gz`.
//!
//! The job `geoip_reload` fetches the current month's edition unless it is
//! loaded already: into `<ROEDY_DATA_DIR>/geoip/dbip-<edition>-lite-<YYYY-MM>.mmdb`
//! (the month in the name says which edition is there), unpacked and checked
//! before it replaces the previous one, which is deleted. Until the month's
//! edition is out (`404`), the previous one stays; the very first download
//! takes the previous month's then. The request is a plain `GET` with the
//! user agent `Roedy-Hub`: nothing about the instance or its users.
//!
//! New in the hub (Roedy Mail only read a file the operator provided).

use std::{
    fs::{self, File},
    io::{BufReader, Read as _},
    path::{Path, PathBuf},
    time::Duration,
};

use anyhow::{Context as _, bail, ensure};
use flate2::read::GzDecoder;
use reqwest::StatusCode;
use tokio::io::AsyncWriteExt as _;

use super::{GeoIp, Source, load};
use crate::db;

/// DB-IP's downloads.
pub const DBIP: &str = "https://download.db-ip.com/free/";
/// Directory in `ROEDY_DATA_DIR`.
pub const DIR: &str = "geoip";
/// Without the version: requests say nothing about the instance.
const USER_AGENT: &str = "Roedy-Hub";
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// The City edition is about 60 MB packed.
const TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Largest packed download and unpacked file (City Lite: about 60 and
/// 130 MB).
const MAX_DOWNLOAD: u64 = 256 << 20;
const MAX_FILE: u64 = 1 << 30;
/// Ending of files being written; [`sweep`] removes leftovers.
const PART: &str = ".part";

/// DB-IP's free editions.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Edition {
    /// "IP to Country Lite": the country only.
    Country,
    /// "IP to City Lite": city and country.
    City,
}

impl Edition {
    fn slug(self) -> &'static str {
        match self {
            Self::Country => "country",
            Self::City => "city",
        }
    }

    /// `dbip-city-lite-` and so on.
    fn prefix(self) -> String {
        format!("dbip-{}-lite-", self.slug())
    }

    /// `dbip-city-lite-2026-11.mmdb`.
    fn file_name(self, month: Month) -> String {
        format!("{}{month}.mmdb", self.prefix())
    }
}

/// A month of DB-IP's editions (UTC).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Month {
    pub year: i16,
    pub month: i8,
}

impl Month {
    pub fn now() -> Self {
        let date = jiff::Timestamp::now()
            .to_zoned_datetime(jiff::tz::TimeZone::UTC)
            .date();
        Self {
            year: date.year(),
            month: date.month(),
        }
    }

    pub fn previous(self) -> Self {
        if self.month == 1 {
            Self {
                year: self.year - 1,
                month: 12,
            }
        } else {
            Self {
                year: self.year,
                month: self.month - 1,
            }
        }
    }

    /// From `2026-11`.
    fn parse(text: &str) -> Option<Self> {
        let (year, month) = text.split_once('-')?;
        if year.len() != 4 || month.len() != 2 {
            return None;
        }
        let month = Self {
            year: year.parse().ok()?,
            month: month.parse().ok()?,
        };
        (1..=12).contains(&month.month).then_some(month)
    }
}

impl std::fmt::Display for Month {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:04}-{:02}", self.year, self.month)
    }
}

/// HTTP client for the download; it follows `HTTPS_PROXY` like the update
/// check.
pub fn client() -> anyhow::Result<reqwest::Client> {
    // As in `stalwart::http_client`: ring for the whole process.
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .context("HTTP client for the GeoIP download not created")
}

/// The newest edition of `edition` in `dir` with its month.
pub fn newest(dir: &Path, edition: Edition) -> Option<(PathBuf, Month)> {
    let prefix = edition.prefix();
    fs::read_dir(dir)
        .ok()?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let name = entry.file_name().into_string().ok()?;
            let month = month_of(&name, &prefix)?;
            Some((entry.path(), month))
        })
        .max_by_key(|(_, month)| *month)
}

/// The month in a file name such as `dbip-city-lite-2026-11.mmdb`.
fn month_of(name: &str, prefix: &str) -> Option<Month> {
    Month::parse(name.strip_prefix(prefix)?.strip_suffix(".mmdb")?)
}

/// Removes leftovers of an interrupted download.
pub fn sweep(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        if entry.file_name().to_string_lossy().ends_with(PART) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Fetches the edition of `now` unless it is loaded; the month of a new
/// database, `None` if there was nothing to do or DB-IP has none yet.
pub async fn update(geoip: &GeoIp, now: Month) -> anyhow::Result<Option<Month>> {
    let Source::DbIp { edition, dir } = geoip.source() else {
        return Ok(None);
    };
    let have = geoip
        .path()
        .and_then(|path| month_of(&path.file_name()?.to_string_lossy(), &edition.prefix()));
    if have.is_some_and(|have| have >= now) {
        return Ok(None);
    }
    // Without any database, last month's edition is better than none.
    let months = match have {
        Some(_) => vec![now],
        None => vec![now, now.previous()],
    };
    for month in months {
        let Some(mut loaded) = fetch(geoip, *edition, dir, month).await? else {
            continue;
        };
        let target = dir.join(edition.file_name(month));
        let (placed, kept, dir) = (loaded.path.clone(), target.clone(), dir.clone());
        db::blocking(move || {
            fs::rename(&placed, &kept).with_context(|| format!("{} not saved", kept.display()))?;
            sync_dir(&dir);
            remove_others(&dir, &kept);
            Ok(())
        })
        .await?;
        loaded.path = target;
        geoip.replace(loaded);
        return Ok(Some(month));
    }
    Ok(None)
}

/// Downloads and unpacks the edition of `month` next to the database
/// (`….mmdb.part`) and loads it; `None` if DB-IP does not have it.
async fn fetch(
    geoip: &GeoIp,
    edition: Edition,
    dir: &Path,
    month: Month,
) -> anyhow::Result<Option<super::Loaded>> {
    let name = edition.file_name(month);
    let url = geoip
        .download_url
        .join(&format!("{name}.gz"))
        .context("download address")?;
    let mut response = geoip
        .http
        .get(url.clone())
        .send()
        .await
        .with_context(|| format!("GeoIP database not downloaded from {url}"))?;
    match response.status() {
        StatusCode::NOT_FOUND => return Ok(None),
        status if !status.is_success() => {
            bail!("GeoIP database not downloaded from {url}: status {status}")
        }
        _ => {}
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_DOWNLOAD)
    {
        bail!("GeoIP database at {url} is larger than {MAX_DOWNLOAD} bytes");
    }
    let packed = dir.join(format!("{name}.gz{PART}"));
    let written = async {
        let mut file = tokio::fs::File::create(&packed).await?;
        let mut size = 0u64;
        while let Some(chunk) = response.chunk().await? {
            size += chunk.len() as u64;
            ensure!(
                size <= MAX_DOWNLOAD,
                "GeoIP database at {url} is larger than {MAX_DOWNLOAD} bytes"
            );
            file.write_all(&chunk).await?;
        }
        file.flush().await?;
        anyhow::Ok(())
    }
    .await;
    if let Err(error) = written {
        let _ = tokio::fs::remove_file(&packed).await;
        return Err(error.context(format!("GeoIP database not downloaded from {url}")));
    }
    let unpacked = dir.join(format!("{name}{PART}"));
    let loaded = db::blocking(move || {
        let result = unpack(&packed, &unpacked);
        let _ = fs::remove_file(&packed);
        if result.is_err() {
            let _ = fs::remove_file(&unpacked);
        }
        result
    })
    .await
    .with_context(|| format!("GeoIP database from {url} not usable"))?;
    Ok(Some(loaded))
}

/// Unpacks `packed` into `unpacked` and loads it (blocks).
fn unpack(packed: &Path, unpacked: &Path) -> anyhow::Result<super::Loaded> {
    let input = File::open(packed)?;
    let mut decoder = GzDecoder::new(BufReader::new(input)).take(MAX_FILE + 1);
    let mut output = File::create(unpacked)?;
    let size = std::io::copy(&mut decoder, &mut output).context("not a gzip file")?;
    ensure!(size <= MAX_FILE, "larger than {MAX_FILE} bytes unpacked");
    output.sync_all()?;
    drop(output);
    load(unpacked)
}

/// Removes the editions other than `kept` (older months, the other
/// edition after switching between `country` and `city`).
fn remove_others(dir: &Path, kept: &Path) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let name = entry.file_name().to_string_lossy().into_owned();
        let edition = [Edition::Country, Edition::City]
            .into_iter()
            .any(|edition| month_of(&name, &edition.prefix()).is_some());
        if edition && entry.path() != kept {
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// Makes the rename durable; not every file system supports it.
fn sync_dir(dir: &Path) {
    if let Ok(dir) = File::open(dir) {
        let _ = dir.sync_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn months_and_file_names() {
        let november = Month {
            year: 2026,
            month: 11,
        };
        assert_eq!(november.to_string(), "2026-11");
        assert_eq!(november.previous().to_string(), "2026-10");
        assert_eq!(
            Month {
                year: 2027,
                month: 1
            }
            .previous(),
            Month {
                year: 2026,
                month: 12
            }
        );
        assert_eq!(
            Edition::City.file_name(november),
            "dbip-city-lite-2026-11.mmdb"
        );
        let prefix = Edition::Country.prefix();
        assert_eq!(
            month_of("dbip-country-lite-2026-11.mmdb", &prefix),
            Some(november)
        );
        for name in [
            "dbip-city-lite-2026-11.mmdb",
            "dbip-country-lite-2026-13.mmdb",
            "dbip-country-lite-26-11.mmdb",
            "dbip-country-lite-2026-11.mmdb.part",
            "dbip-country-lite-2026-11.mmdb.gz",
        ] {
            assert_eq!(month_of(name, &prefix), None, "{name}");
        }
    }

    #[test]
    fn newest_edition_and_sweep() {
        let tmp = tempfile::tempdir().unwrap();
        for name in [
            "dbip-city-lite-2026-09.mmdb",
            "dbip-city-lite-2026-10.mmdb",
            "dbip-country-lite-2026-11.mmdb",
            "dbip-city-lite-2026-11.mmdb.part",
            "dbip-city-lite-2026-11.mmdb.gz.part",
        ] {
            fs::write(tmp.path().join(name), b"").unwrap();
        }
        let (path, month) = newest(tmp.path(), Edition::City).unwrap();
        assert!(path.ends_with("dbip-city-lite-2026-10.mmdb"));
        assert_eq!(month.to_string(), "2026-10");
        sweep(tmp.path());
        let mut left: Vec<String> = fs::read_dir(tmp.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(
            left,
            [
                "dbip-city-lite-2026-09.mmdb",
                "dbip-city-lite-2026-10.mmdb",
                "dbip-country-lite-2026-11.mmdb"
            ]
        );
    }
}
