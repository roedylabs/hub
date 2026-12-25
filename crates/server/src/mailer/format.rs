//! Details in mails – dates, times and names – in the recipient's time zone
//! and formats (`time_zone`, `date_format`, `time_format` of their settings,
//! `crate::settings`), with the words of their language (month names,
//! "Today") from the locale files. For recipients without an account
//! (invitations) the default formats apply in the inviter's language.
//!
//! Taken over from Roedy Mail (`crates/server/src/mailer/format.rs`) without
//! intervals, plus the date format `dmy`; sizes for the audit log.

use jiff::{Timestamp, tz::TimeZone};

pub use crate::api::sessions::short_ip;
use crate::{
    i18n::{plural, t, tf},
    settings::{DateFormat, Language, TimeFormat},
};

/// Default time zone, as in Roedy Mail.
pub const DEFAULT_TZ: &str = "Europe/Berlin";

/// Time zone, formats and language of a recipient.
#[derive(Debug, Clone)]
pub struct Format {
    tz: TimeZone,
    date: DateFormat,
    time: TimeFormat,
    lang: Language,
}

impl Default for Format {
    /// The default zone, the date spelled out and the 24-hour clock, in
    /// English.
    fn default() -> Self {
        Self {
            tz: named_zone(DEFAULT_TZ),
            date: DateFormat::De,
            time: TimeFormat::H24,
            lang: Language::default(),
        }
    }
}

impl Format {
    /// Time zone as IANA name (unknown → default), formats and language.
    pub fn new(tz: &str, date: DateFormat, time: TimeFormat, lang: Language) -> Self {
        Self {
            tz: named_zone(tz),
            date,
            time,
            lang,
        }
    }

    /// The same formats in `lang`: for recipients without settings
    /// (invitations).
    #[must_use]
    pub fn with_lang(self, lang: Language) -> Self {
        Self { lang, ..self }
    }

    /// Language of the recipient (templates, subjects, texts).
    pub fn lang(&self) -> Language {
        self.lang
    }

    /// Date: `de` spelled out with the month's name ("October 30, 2026", in
    /// German "30. Oktober 2026"), `dmy` "30/10/2026", `iso` "2026-10-30",
    /// `us` "10/30/2026".
    pub fn date(&self, at: Timestamp) -> String {
        let at = at.to_zoned_datetime(self.tz.clone());
        let (year, month, day) = (at.year(), at.month(), at.day());
        match self.date {
            DateFormat::De => tf(
                self.lang,
                "format.date",
                &[
                    ("day", &day),
                    ("month", &t(self.lang, &format!("format.month.{month}"))),
                    ("year", &year),
                ],
            ),
            DateFormat::Dmy => format!("{day:02}/{month:02}/{year:04}"),
            DateFormat::Iso => format!("{year:04}-{month:02}-{day:02}"),
            DateFormat::Us => format!("{month:02}/{day:02}/{year:04}"),
        }
    }

    /// Time: "15:57" with the suffix of the language if it has one, or
    /// "3:57 PM" in every language.
    pub fn time(&self, at: Timestamp) -> String {
        let at = at.to_zoned_datetime(self.tz.clone());
        let (hour, minute) = (at.hour(), at.minute());
        match self.time {
            TimeFormat::H24 => tf(
                self.lang,
                "format.time_24h",
                &[("time", &format!("{hour:02}:{minute:02}"))],
            ),
            TimeFormat::H12 => {
                let suffix = if hour < 12 { "AM" } else { "PM" };
                let hour = match hour % 12 {
                    0 => 12,
                    hour => hour,
                };
                format!("{hour}:{minute:02} {suffix}")
            }
        }
    }

    /// Point in time: "Today, 15:57", on another day "October 23, 2026,
    /// 14:28" (day in the recipient's time zone, compared with `now`).
    pub fn when(&self, at: Timestamp, now: Timestamp) -> String {
        let today = at.to_zoned_datetime(self.tz.clone()).date()
            == now.to_zoned_datetime(self.tz.clone()).date();
        let day = if today {
            t(self.lang, "format.today").to_owned()
        } else {
            self.date(at)
        };
        format!("{day}, {}", self.time(at))
    }
}

/// How long ago `at` was at `now`, in words: "just now", "5 minutes ago",
/// up to 47 hours in hours, then in days (the digest).
pub fn ago(at: Timestamp, now: Timestamp, lang: Language) -> String {
    let minutes = (now.as_millisecond() - at.as_millisecond()).div_euclid(60_000);
    let hours = minutes.div_euclid(60);
    let days = hours.div_euclid(24);
    let count = |key, n: i64| plural(lang, key, u64::try_from(n).unwrap_or(0), &[]);
    if minutes < 1 {
        t(lang, "format.ago.now").to_owned()
    } else if minutes < 60 {
        count("format.ago.minutes", minutes)
    } else if hours < 48 {
        count("format.ago.hours", hours)
    } else {
        count("format.ago.days", days)
    }
}

/// Time zone as IANA name; unknown ones get the default (and without the
/// default UTC).
pub fn named_zone(name: &str) -> TimeZone {
    TimeZone::get(name)
        .or_else(|_| TimeZone::get(DEFAULT_TZ))
        .unwrap_or(TimeZone::UTC)
}

/// Display name in reading order: "Example, Max" becomes "Max Example".
pub fn full_name(name: &str) -> String {
    match name.split_once(',') {
        Some((last, rest)) => {
            // Only the part up to the next comma.
            let first = rest.split(',').next().unwrap_or_default();
            format!("{} {}", first.trim(), last.trim())
                .trim()
                .to_owned()
        }
        None => name.trim().to_owned(),
    }
}

/// First name for the greeting ("Hi Max,").
pub fn first_name(name: &str) -> Option<String> {
    full_name(name).split_whitespace().next().map(str::to_owned)
}

/// Size in bytes: below 1 MB in whole KB (at least 1), below 1 GB in MB
/// with one decimal, above in GB with one decimal unless it is whole – with
/// the decimal mark of `lang`.
pub fn size(bytes: u64, lang: Language) -> String {
    const KB: u128 = 1 << 10;
    const MB: u128 = 1 << 20;
    const GB: u128 = 1 << 30;
    let point = t(lang, "format.decimal_mark");
    let bytes = u128::from(bytes);
    let tenths = |unit: u128| (bytes * 10 + unit / 2) / unit;
    if bytes >= GB {
        let t = tenths(GB);
        if t % 10 == 0 {
            format!("{} GB", t / 10)
        } else {
            format!("{}{point}{} GB", t / 10, t % 10)
        }
    } else if bytes < MB {
        format!("{} KB", ((bytes + KB / 2) / KB).max(1))
    } else {
        let t = tenths(MB);
        format!("{}{point}{} MB", t / 10, t % 10)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sizes_in_kb_mb_and_gb() {
        let en = Language::English;
        assert_eq!(size(0, en), "1 KB");
        assert_eq!(size(1536, en), "2 KB");
        assert_eq!(size(1_288_490, en), "1.2 MB");
        assert_eq!(size(1_288_490, Language::German), "1,2 MB");
        assert_eq!(size(3 << 30, en), "3 GB");
        assert_eq!(size((5 << 30) / 2, Language::German), "2,5 GB");
    }

    fn at(text: &str) -> Timestamp {
        text.parse().unwrap()
    }

    #[test]
    fn ago_in_words() {
        let now = at("2026-10-24T16:00:00Z");
        let ago_at = |when: &str| ago(at(when), now, Language::English);
        assert_eq!(ago_at("2026-10-24T15:59:00.001Z"), "just now");
        assert_eq!(ago_at("2026-10-24T15:59:00Z"), "1 minute ago");
        assert_eq!(ago_at("2026-10-24T15:01:00Z"), "59 minutes ago");
        assert_eq!(ago_at("2026-10-24T15:00:00Z"), "1 hour ago");
        assert_eq!(ago_at("2026-10-24T11:00:00Z"), "5 hours ago");
        assert_eq!(ago_at("2026-10-22T16:00:01Z"), "47 hours ago");
        assert_eq!(ago_at("2026-10-22T16:00:00Z"), "2 days ago");
        assert_eq!(
            ago(at("2026-10-16T16:00:00Z"), now, Language::German),
            "vor 8 Tagen"
        );
    }

    #[test]
    fn dates_in_the_recipients_zone() {
        let format = Format::default();
        // 30.10. 23:30 UTC is already the 31st in Berlin.
        assert_eq!(format.date(at("2026-10-30T23:30:00Z")), "October 31, 2026");
        assert_eq!(format.date(at("2026-03-01T12:00:00Z")), "March 1, 2026");
        let new_york = Format::new(
            "America/New_York",
            DateFormat::De,
            TimeFormat::H24,
            Language::English,
        );
        assert_eq!(
            new_york.date(at("2026-10-31T02:00:00Z")),
            "October 30, 2026"
        );
    }

    #[test]
    fn times_follow_daylight_saving() {
        let format = Format::default();
        // Daylight saving time until 25.10.2026, CET afterwards.
        assert_eq!(format.time(at("2026-10-24T13:57:00Z")), "15:57");
        assert_eq!(format.time(at("2026-10-26T13:57:00Z")), "14:57");
    }

    #[test]
    fn today_or_date() {
        let format = Format::default();
        let now = at("2026-10-24T20:00:00Z");
        assert_eq!(format.when(at("2026-10-24T13:57:00Z"), now), "Today, 15:57");
        assert_eq!(
            format.when(at("2026-10-23T12:28:00Z"), now),
            "October 23, 2026, 14:28"
        );
        // 22:30 UTC is already the next day in Berlin.
        assert_eq!(
            format.when(at("2026-10-24T22:30:00Z"), now),
            "October 25, 2026, 00:30"
        );
    }

    #[test]
    fn unknown_zone_falls_back() {
        let format = Format::new(
            "Mars/Olympus",
            DateFormat::De,
            TimeFormat::H24,
            Language::English,
        );
        assert_eq!(format.time(at("2026-10-24T13:57:00Z")), "15:57");
    }

    #[test]
    fn formats_in_digits_and_on_the_12_hour_clock() {
        let at_ = at("2026-10-30T13:07:00Z");
        let with = |date, time| Format::new("Europe/London", date, time, Language::German);
        assert_eq!(
            with(DateFormat::Dmy, TimeFormat::H12).date(at_),
            "30/10/2026"
        );
        assert_eq!(
            with(DateFormat::Iso, TimeFormat::H12).date(at_),
            "2026-10-30"
        );
        assert_eq!(
            with(DateFormat::Us, TimeFormat::H12).date(at_),
            "10/30/2026"
        );
        assert_eq!(with(DateFormat::Us, TimeFormat::H12).time(at_), "1:07 PM");
        let midnight = at("2026-10-30T00:05:00Z");
        assert_eq!(
            with(DateFormat::Us, TimeFormat::H12).time(midnight),
            "12:05 AM"
        );
        let noon = at("2026-10-30T12:00:00Z");
        assert_eq!(with(DateFormat::Us, TimeFormat::H12).time(noon), "12:00 PM");
        // The 24-hour clock keeps the language's suffix.
        assert_eq!(
            with(DateFormat::Iso, TimeFormat::H24).time(at_),
            tf(Language::German, "format.time_24h", &[("time", &"13:07")])
        );
    }

    #[test]
    fn names_in_reading_order() {
        assert_eq!(full_name("Example, Max"), "Max Example");
        assert_eq!(full_name(" Max Example "), "Max Example");
        assert_eq!(first_name("Example, Max"), Some("Max".into()));
        assert_eq!(first_name("Jonas Example"), Some("Jonas".into()));
        assert_eq!(first_name("  "), None);
        assert_eq!(full_name("Example,"), "Example");
    }

    #[test]
    fn english_is_the_default() {
        assert_eq!(Format::default().lang(), Language::English);
    }

    /// German uses the same digits with its own words.
    #[test]
    fn german_words_with_the_same_digits() {
        let de = Language::German;
        let format = Format::default().with_lang(de);
        let now = at("2026-10-24T20:00:00Z");
        let october = t(de, "format.month.10");
        assert_ne!(october, t(Language::English, "format.month.10"));
        assert_eq!(
            format.date(at("2026-10-23T12:28:00Z")),
            tf(
                de,
                "format.date",
                &[("day", &23), ("month", &october), ("year", &2026)]
            )
        );
        let time = tf(de, "format.time_24h", &[("time", &"15:57")]);
        assert_ne!(time, "15:57");
        assert_eq!(format.time(at("2026-10-24T13:57:00Z")), time);
        assert_eq!(
            format.when(at("2026-10-24T13:57:00Z"), now),
            format!("{}, {time}", t(de, "format.today"))
        );
    }
}
