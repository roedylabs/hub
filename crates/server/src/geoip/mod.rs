//! Places of client IP addresses ("Hamburg, Germany") for sessions, the
//! audit log and the security notices, from a GeoIP database in MaxMind DB
//! format. Off by default (`ROEDY_GEOIP`); then everything shows the
//! shortened IP address as before.
//!
//! - `ROEDY_GEOIP=country` or `city`: the hub downloads DB-IP's free "IP to
//!   Country Lite" or "IP to City Lite" database (CC BY 4.0, no account)
//!   into `<ROEDY_DATA_DIR>/geoip` and fetches each month's new edition
//!   ([`download`], job `geoip_reload`). The request carries nothing about
//!   the instance or its users.
//! - `ROEDY_GEOIP_DB`: an own file instead (GeoLite2 or GeoIP2 City or
//!   Country, DB-IP), kept up to date by the operator; it is reloaded when it
//!   changes, as in Roedy Mail.
//!
//! Lookups never leave the process. Loopback, private, link-local and other
//! local addresses have no place and are not looked up. The place is stored
//! with the session and the audit entry when they come about ([`Place`], in
//! English and German), so it stays what it was at that moment.
//!
//! The file is kept in memory: a database costs as much RAM as its size
//! (DB-IP Country Lite ≈ 9 MB, City Lite ≈ 130 MB, GeoLite2-City ≈ 60 MB).
//! With `mmap` it would be less, but `maxminddb` opens that only as `unsafe`,
//! and the server forbids `unsafe` (workspace lints).
//!
//! Taken over from Roedy Mail (`crates/server/src/geoip.rs`) with places in
//! both languages, the download of DB-IP Lite and without local addresses.

pub mod download;
#[cfg(test)]
pub mod test_db;

use std::{
    net::IpAddr,
    path::{Path, PathBuf},
    sync::RwLock,
    time::SystemTime,
};

use anyhow::{Context as _, ensure};
use maxminddb::{Reader, geoip2};
use serde::{Deserialize, Serialize};
use url::Url;

use crate::{
    config::{Config, GeoIpMode},
    settings::Language,
};

/// A place in the languages of the hub's texts, e.g. `Munich, Germany` and
/// `München, Deutschland`, with whom to credit for it. Stored as JSON
/// (`{"en": …, "de": …, "by": "dbip"}`) in `sessions.place` and
/// `audit_log.place`, so the credit follows the place even after the
/// database changed or GeoIP was turned off.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Place {
    pub en: String,
    pub de: String,
    /// The database's maker, if its licence asks for a credit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub by: Option<Credit>,
}

impl Place {
    /// The name in `lang`; `System` counts as English, like the server's
    /// other texts without a known language.
    pub fn name(&self, lang: Language) -> &str {
        match lang {
            Language::German => &self.de,
            Language::English | Language::System => &self.en,
        }
    }

    /// For the database.
    pub fn to_json(&self) -> String {
        serde_json::to_string(self).unwrap_or_else(|_| unreachable!("two strings"))
    }

    /// From the database; anything else (say from a later version) counts as
    /// no place.
    pub fn from_json(text: &str) -> Option<Self> {
        serde_json::from_str::<Self>(text)
            .ok()
            .filter(|place| !place.en.trim().is_empty() && !place.de.trim().is_empty())
    }
}

/// Whom to credit for a place: DB-IP's licence (CC BY 4.0) requires it,
/// MaxMind asks for it for GeoLite2. Paid editions need none.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Credit {
    Dbip,
    Geolite2,
}

impl Credit {
    pub fn attribution(self) -> Attribution {
        match self {
            Self::Dbip => Attribution {
                name: "DB-IP",
                url: "https://db-ip.com",
            },
            Self::Geolite2 => Attribution {
                name: "MaxMind GeoLite2",
                url: "https://www.maxmind.com",
            },
        }
    }
}

/// The credit as the pages show it below the places (`place_sources`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Attribution {
    pub name: &'static str,
    pub url: &'static str,
}

/// The credits of `places`, each once, for the pages that show them.
pub fn credits<'a>(places: impl IntoIterator<Item = &'a Place>) -> Vec<Attribution> {
    attributions(places.into_iter().filter_map(|place| place.by))
}

/// `by`, each once, as the pages show it.
pub fn attributions(by: impl IntoIterator<Item = Credit>) -> Vec<Attribution> {
    let mut by: Vec<Credit> = by.into_iter().collect();
    by.sort_unstable();
    by.dedup();
    by.into_iter().map(Credit::attribution).collect()
}

/// Where the database comes from.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    /// The operator's file (`ROEDY_GEOIP_DB`).
    File(PathBuf),
    /// DB-IP Lite, downloaded into `dir`.
    DbIp {
        edition: download::Edition,
        dir: PathBuf,
    },
}

pub struct GeoIp {
    source: Source,
    loaded: RwLock<Option<Loaded>>,
    /// Where DB-IP's files are ([`download::DBIP`]); tests put a fake there.
    pub download_url: Url,
    /// Client for the download; it follows `HTTPS_PROXY`.
    pub http: reqwest::Client,
}

struct Loaded {
    reader: Reader<Vec<u8>>,
    path: PathBuf,
    modified: Option<SystemTime>,
}

impl GeoIp {
    /// GeoIP as configured; `None` when off. An own file must load (a wrong
    /// path or a different kind of file is an error at startup, so that a
    /// wrong setting gets noticed); a downloaded one is loaded if there,
    /// otherwise the job fetches it shortly after the start. Blocks.
    pub fn open(config: &Config) -> anyhow::Result<Option<Self>> {
        let source = match (&config.geoip_db, config.geoip) {
            (Some(path), _) => Source::File(path.clone()),
            (None, GeoIpMode::Off) => return Ok(None),
            (None, GeoIpMode::Country) => Source::DbIp {
                edition: download::Edition::Country,
                dir: config.data_dir.join(download::DIR),
            },
            (None, GeoIpMode::City) => Source::DbIp {
                edition: download::Edition::City,
                dir: config.data_dir.join(download::DIR),
            },
        };
        let geoip = Self::new(source)?;
        match &geoip.source {
            Source::File(path) => {
                let loaded = load(path)?;
                *geoip.write() = Some(loaded);
            }
            Source::DbIp { edition, dir } => {
                crate::db::create_private_dir(dir)
                    .with_context(|| format!("GeoIP directory {} not created", dir.display()))?;
                download::sweep(dir);
                if let Some((path, _)) = download::newest(dir, *edition) {
                    match load(&path) {
                        Ok(loaded) => *geoip.write() = Some(loaded),
                        // Fetched again by the job.
                        Err(error) => tracing::warn!("{error:#}"),
                    }
                }
            }
        }
        Ok(Some(geoip))
    }

    /// Without a database yet; [`Self::open`] or the job loads one.
    pub fn new(source: Source) -> anyhow::Result<Self> {
        Ok(Self {
            source,
            loaded: RwLock::new(None),
            download_url: Url::parse(download::DBIP).context("DB-IP's address")?,
            http: download::client()?,
        })
    }

    pub fn source(&self) -> &Source {
        &self.source
    }

    /// The file in use, if one is loaded.
    pub fn path(&self) -> Option<PathBuf> {
        self.read().as_ref().map(|loaded| loaded.path.clone())
    }

    /// Place of `ip`: city and country, otherwise one of them. `None` for
    /// local addresses, addresses the database does not know and without a
    /// database.
    pub fn place(&self, ip: IpAddr) -> Option<Place> {
        let ip = ip.to_canonical();
        if is_local(ip) {
            return None;
        }
        let loaded = self.read();
        let reader = &loaded.as_ref()?.reader;
        let city: geoip2::City<'_> = reader.lookup(ip).ok()?.decode().ok()??;
        let mut place = place_of(&city)?;
        place.by = credit_of(&reader.metadata().database_type);
        Some(place)
    }

    /// Reloads the own file if it has changed; `true` after reloading. Until
    /// then the old one applies. Blocks.
    pub fn reload_if_changed(&self) -> anyhow::Result<bool> {
        let Source::File(path) = &self.source else {
            return Ok(false);
        };
        let modified = modified(path)?;
        let current = self.read().as_ref().and_then(|loaded| loaded.modified);
        if modified.is_some() && modified == current {
            return Ok(false);
        }
        let loaded = load(path)?;
        *self.write() = Some(loaded);
        Ok(true)
    }

    /// Puts a database in place of the current one.
    fn replace(&self, loaded: Loaded) {
        *self.write() = Some(loaded);
    }

    fn read(&self) -> std::sync::RwLockReadGuard<'_, Option<Loaded>> {
        self.loaded.read().unwrap_or_else(|e| e.into_inner())
    }

    fn write(&self) -> std::sync::RwLockWriteGuard<'_, Option<Loaded>> {
        self.loaded.write().unwrap_or_else(|e| e.into_inner())
    }
}

/// Loads and checks a database file.
fn load(path: &Path) -> anyhow::Result<Loaded> {
    let modified = modified(path)?;
    let reader = Reader::open_readfile(path)
        .with_context(|| format!("GeoIP database {} not readable", path.display()))?;
    // An ASN or Anonymous IP database would also load but never name a
    // place.
    let kind = &reader.metadata().database_type;
    ensure!(
        is_place_database(kind),
        "GeoIP database {} contains no places (type {kind}, expected City or Country)",
        path.display()
    );
    // Opening checks the metadata only; a damaged search tree or data
    // section would make lookups fail. Walks the whole file once per load
    // (a second or two for a City database), so a damaged replacement
    // leaves the previous database in use.
    reader
        .verify()
        .with_context(|| format!("GeoIP database {} is damaged", path.display()))?;
    Ok(Loaded {
        reader,
        path: path.to_owned(),
        modified,
    })
}

/// GeoLite2/GeoIP2 City and Country, DB-IP City/Country Lite.
fn is_place_database(kind: &str) -> bool {
    kind.contains("City") || kind.contains("Country")
}

/// The credit by the database's type: DB-IP's Lite editions
/// (`DBIP-City-Lite`, `DBIP-Country-Lite`) and MaxMind's GeoLite2. Paid
/// editions need none.
fn credit_of(kind: &str) -> Option<Credit> {
    if kind.starts_with("DBIP-") && kind.ends_with("-Lite") {
        Some(Credit::Dbip)
    } else if kind.starts_with("GeoLite2-") {
        Some(Credit::Geolite2)
    } else {
        None
    }
}

fn modified(path: &Path) -> anyhow::Result<Option<SystemTime>> {
    let meta = std::fs::metadata(path)
        .with_context(|| format!("GeoIP database {} missing", path.display()))?;
    Ok(meta.modified().ok())
}

/// Addresses without a place: loopback, unspecified, private (RFC 1918,
/// unique local), shared (CGNAT), link-local, multicast and broadcast. The
/// documentation ranges are looked up like public ones (no database knows
/// them; the tests use them).
pub fn is_local(ip: IpAddr) -> bool {
    match ip.to_canonical() {
        IpAddr::V4(ip) => {
            let [a, b, ..] = ip.octets();
            ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_private()
                || ip.is_link_local()
                || ip.is_multicast()
                || ip.is_broadcast()
                || a == 0
                || (a == 100 && (64..128).contains(&b))
        }
        IpAddr::V6(ip) => {
            let first = ip.segments()[0];
            ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_multicast()
                // Unique local fc00::/7, link-local fe80::/10.
                || first & 0xfe00 == 0xfc00
                || first & 0xffc0 == 0xfe80
        }
    }
}

/// "City, Country" ("Hamburg, Germany"); without a city only the country.
/// Each language falls back to the other where the database has no name
/// (DB-IP names many cities only in English).
fn place_of<'a>(record: &geoip2::City<'a>) -> Option<Place> {
    let name = |names: &geoip2::Names<'a>, german: bool| -> Option<&'a str> {
        let (first, second) = if german {
            (names.german, names.english)
        } else {
            (names.english, names.german)
        };
        [first, second]
            .into_iter()
            .flatten()
            .map(str::trim)
            .find(|name| !name.is_empty())
    };
    let in_lang = |german: bool| -> Option<String> {
        match (
            name(&record.city.names, german),
            name(&record.country.names, german),
        ) {
            (Some(city), Some(country)) => Some(format!("{city}, {country}")),
            (city, country) => city.or(country).map(str::to_owned),
        }
    };
    Some(Place {
        en: in_lang(false)?,
        de: in_lang(true)?,
        by: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use test_db::{Value, Writer};

    fn record<'a>(city: geoip2::Names<'a>, country: geoip2::Names<'a>) -> geoip2::City<'a> {
        let mut record = geoip2::City::default();
        record.city.names = city;
        record.country.names = country;
        record
    }

    fn names<'a>(de: Option<&'a str>, en: Option<&'a str>) -> geoip2::Names<'a> {
        geoip2::Names {
            german: de,
            english: en,
            ..Default::default()
        }
    }

    fn place(en: &str, de: &str) -> Option<Place> {
        Some(Place {
            en: en.into(),
            de: de.into(),
            by: None,
        })
    }

    #[test]
    fn city_and_country_in_both_languages() {
        let both = record(
            names(Some("München"), Some("Munich")),
            names(Some("Deutschland"), Some("Germany")),
        );
        assert_eq!(
            place_of(&both),
            place("Munich, Germany", "München, Deutschland")
        );
        let english_city = record(
            names(None, Some("Lyon")),
            names(Some("Frankreich"), Some("France")),
        );
        assert_eq!(
            place_of(&english_city),
            place("Lyon, France", "Lyon, Frankreich")
        );
        let german_only = record(names(Some("Wien"), None), names(None, None));
        assert_eq!(place_of(&german_only), place("Wien", "Wien"));
        let country = record(
            names(None, None),
            names(Some("Österreich"), Some("Austria")),
        );
        assert_eq!(place_of(&country), place("Austria", "Österreich"));
        let blank = record(names(Some(" "), None), names(None, None));
        assert_eq!(place_of(&blank), None);
    }

    #[test]
    fn places_round_trip_through_json() {
        let munich = place("Munich, Germany", "München, Deutschland").unwrap();
        assert_eq!(Place::from_json(&munich.to_json()), Some(munich.clone()));
        assert_eq!(munich.name(Language::German), "München, Deutschland");
        assert_eq!(munich.name(Language::English), "Munich, Germany");
        assert_eq!(munich.name(Language::System), "Munich, Germany");
        for text in [
            "",
            "null",
            "\"Berlin\"",
            r#"{"en": "Berlin"}"#,
            r#"{"en": "", "de": ""}"#,
        ] {
            assert_eq!(Place::from_json(text), None, "{text}");
        }
    }

    #[test]
    fn only_city_and_country_databases() {
        for kind in [
            "GeoLite2-City",
            "GeoIP2-City",
            "GeoLite2-Country",
            "DBIP-City-Lite",
            "DBIP-Country-Lite",
        ] {
            assert!(is_place_database(kind), "{kind}");
        }
        for kind in ["GeoLite2-ASN", "GeoIP2-Anonymous-IP", "GeoIP2-ISP"] {
            assert!(!is_place_database(kind), "{kind}");
        }
    }

    #[test]
    fn credit_for_the_free_databases() {
        assert_eq!(credit_of("DBIP-City-Lite"), Some(Credit::Dbip));
        assert_eq!(credit_of("DBIP-Country-Lite"), Some(Credit::Dbip));
        assert_eq!(credit_of("GeoLite2-City"), Some(Credit::Geolite2));
        assert_eq!(credit_of("GeoIP2-City"), None);
        assert_eq!(credit_of("DBIP-Location-ISP"), None);
        assert_eq!(Credit::Dbip.attribution().name, "DB-IP");
        assert_eq!(Credit::Geolite2.attribution().name, "MaxMind GeoLite2");
    }

    #[test]
    fn credits_of_the_places_shown() {
        let by = |by| Place {
            by,
            ..place("Vienna", "Wien").unwrap()
        };
        let places = [
            by(Some(Credit::Geolite2)),
            by(None),
            by(Some(Credit::Dbip)),
            by(Some(Credit::Geolite2)),
        ];
        let names: Vec<&str> = credits(&places).iter().map(|a| a.name).collect();
        assert_eq!(names, ["DB-IP", "MaxMind GeoLite2"]);
        assert!(credits(&[by(None)]).is_empty());
        // Stored with the place, also when read back.
        let stored = by(Some(Credit::Dbip)).to_json();
        assert!(stored.contains(r#""by":"dbip""#), "{stored}");
        assert_eq!(Place::from_json(&stored).unwrap().by, Some(Credit::Dbip));
        assert_eq!(by(None).to_json(), r#"{"en":"Vienna","de":"Wien"}"#);
    }

    #[test]
    fn local_addresses_have_no_place() {
        for ip in [
            "127.0.0.1",
            "0.0.0.0",
            "10.1.2.3",
            "172.16.0.1",
            "192.168.1.1",
            "169.254.169.254",
            "100.64.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::1",
            "::",
            "fd00::1",
            "fe80::1",
            "ff02::1",
            "::ffff:192.168.1.1",
        ] {
            assert!(is_local(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "192.0.2.1",
            "203.0.113.7",
            "2001:db8::1",
            "::ffff:198.51.100.1",
        ] {
            assert!(!is_local(ip.parse().unwrap()), "{ip}");
        }
    }

    #[test]
    fn missing_file_is_an_error() {
        let config = Config {
            geoip_db: Some(PathBuf::from("/does/not/exist.mmdb")),
            ..Config::default()
        };
        let error = GeoIp::open(&config).err().unwrap();
        assert!(
            format!("{error:#}").contains("/does/not/exist.mmdb"),
            "{error:#}"
        );
    }

    #[test]
    fn off_without_setting() {
        assert!(GeoIp::open(&Config::default()).unwrap().is_none());
    }

    #[test]
    fn looks_up_an_own_file_and_reloads_it() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("GeoLite2-City.mmdb");
        std::fs::write(&path, test_db::sample()).unwrap();
        let config = Config {
            geoip_db: Some(path.clone()),
            ..Config::default()
        };
        let geoip = GeoIp::open(&config).unwrap().unwrap();
        // Credited to GeoLite2 by the database's type.
        let at = |ip: &str| {
            geoip.place(ip.parse().unwrap()).map(|found| {
                assert_eq!(found.by, Some(Credit::Geolite2));
                Place { by: None, ..found }
            })
        };
        assert_eq!(
            at("203.0.113.7"),
            place("Hamburg, Germany", "Hamburg, Deutschland")
        );
        assert_eq!(at("::ffff:203.0.113.7"), at("203.0.113.7"));
        assert_eq!(at("198.51.100.20"), place("Austria", "Österreich"));
        assert_eq!(at("2001:db8::1"), place("Lyon, France", "Lyon, Frankreich"));
        assert_eq!(at("192.0.2.1"), None);
        assert_eq!(at("127.0.0.1"), None);
        assert!(!geoip.reload_if_changed().unwrap());

        // A new edition replaces the file.
        let mut writer = Writer::new("GeoLite2-City");
        writer.insert(
            "203.0.113.0/24",
            &test_db::city(("Bremen", "Bremen"), ("Germany", "Deutschland")),
        );
        let new = tmp.path().join("new.mmdb");
        std::fs::write(&new, writer.build()).unwrap();
        let later = SystemTime::now() + std::time::Duration::from_secs(60);
        std::fs::File::options()
            .write(true)
            .open(&new)
            .unwrap()
            .set_modified(later)
            .unwrap();
        std::fs::rename(&new, &path).unwrap();
        assert!(geoip.reload_if_changed().unwrap());
        assert_eq!(
            at("203.0.113.7"),
            place("Bremen, Germany", "Bremen, Deutschland")
        );
        assert_eq!(at("198.51.100.20"), None);
    }

    #[test]
    fn damaged_databases_are_refused_and_keep_the_previous_one() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("GeoLite2-City.mmdb");
        std::fs::write(&path, test_db::sample()).unwrap();
        let config = Config {
            geoip_db: Some(path.clone()),
            ..Config::default()
        };
        let geoip = GeoIp::open(&config).unwrap().unwrap();
        // Valid metadata, but a record of the search tree points past the
        // data section.
        let mut damaged = test_db::sample();
        damaged[0..3].copy_from_slice(&[0xff, 0xff, 0xf0]);
        let new = tmp.path().join("new.mmdb");
        std::fs::write(&new, &damaged).unwrap();
        let later = SystemTime::now() + std::time::Duration::from_secs(60);
        std::fs::File::options()
            .write(true)
            .open(&new)
            .unwrap()
            .set_modified(later)
            .unwrap();
        std::fs::rename(&new, &path).unwrap();
        let error = geoip.reload_if_changed().unwrap_err();
        assert!(format!("{error:#}").contains("damaged"), "{error:#}");
        assert!(geoip.place("203.0.113.7".parse().unwrap()).is_some());
    }

    #[test]
    fn databases_without_places_are_refused() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("asn.mmdb");
        let mut writer = Writer::new("GeoLite2-ASN");
        writer.insert(
            "203.0.113.0/24",
            &Value::Map(vec![(
                "autonomous_system_number".into(),
                Value::U32(64_496),
            )]),
        );
        std::fs::write(&path, writer.build()).unwrap();
        let config = Config {
            geoip_db: Some(path),
            ..Config::default()
        };
        let error = GeoIp::open(&config).err().unwrap();
        assert!(
            format!("{error:#}").contains("type GeoLite2-ASN"),
            "{error:#}"
        );
    }
}
