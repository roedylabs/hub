//! A small ZIP writer (PKWARE APPNOTE 6.3.10) for the copy of an account's
//! data: files compressed with deflate – stored as they are where that does
//! not make them smaller, as with a photo –, their CRC-32 and one
//! modification time. No ZIP64, encryption, comments or extra fields: the copy
//! stays far below the format's limits of 65 535 entries and 4 GiB, and
//! [`Zip::add`] and [`Zip::finish`] refuse anything beyond them. Deflate and
//! CRC-32 come from `flate2`, which the backups use already.

use std::io::Write as _;

use anyhow::Context as _;
use flate2::{Compression, Crc, write::DeflateEncoder};
use jiff::civil::{self, DateTime};

const LOCAL_HEADER: u32 = 0x0403_4b50;
const CENTRAL_HEADER: u32 = 0x0201_4b50;
const END_OF_CENTRAL: u32 = 0x0605_4b50;
/// 2.0: deflate.
const VERSION: u16 = 20;
/// Made on Unix (high byte 3), so that readers take the permissions from the
/// external attributes.
const MADE_BY: u16 = (3 << 8) | VERSION;
/// General purpose flag: the name is UTF-8.
const UTF8_NAME: u16 = 1 << 11;
const STORED: u16 = 0;
const DEFLATED: u16 = 8;
/// A regular file, `rw-r--r--`.
const FILE_MODE: u32 = 0o100_644;

/// An archive being written in memory.
#[derive(Debug)]
pub struct Zip {
    out: Vec<u8>,
    central: Vec<u8>,
    entries: u16,
    /// DOS date and time of every entry.
    date: u16,
    time: u16,
}

impl Zip {
    /// A new archive; its entries carry `at` – the local time of the person
    /// who will open it, which is what ZIP readers expect – as their time.
    pub fn new(at: DateTime) -> Self {
        let (date, time) = dos(at);
        Self {
            out: Vec::new(),
            central: Vec::new(),
            entries: 0,
            date,
            time,
        }
    }

    /// Adds the file `name` with `data`.
    pub fn add(&mut self, name: &str, data: &[u8]) -> anyhow::Result<()> {
        anyhow::ensure!(self.entries < u16::MAX, "too many entries for a ZIP");
        let name_len = u16::try_from(name.len()).context("name too long for a ZIP")?;
        let size = u32::try_from(data.len()).context("file too large for a ZIP")?;
        let mut crc = Crc::new();
        crc.update(data);
        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        encoder.write_all(data)?;
        let deflated = encoder.finish()?;
        let (method, body) = if deflated.len() < data.len() {
            (DEFLATED, deflated.as_slice())
        } else {
            (STORED, data)
        };
        let packed = u32::try_from(body.len()).context("file too large for a ZIP")?;
        let offset = u32::try_from(self.out.len()).context("archive too large for a ZIP")?;
        let flags = if name.is_ascii() { 0 } else { UTF8_NAME };

        let out = &mut self.out;
        put32(out, LOCAL_HEADER);
        put16(out, VERSION);
        put16(out, flags);
        put16(out, method);
        put16(out, self.time);
        put16(out, self.date);
        put32(out, crc.sum());
        put32(out, packed);
        put32(out, size);
        put16(out, name_len);
        put16(out, 0);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(body);

        let central = &mut self.central;
        put32(central, CENTRAL_HEADER);
        put16(central, MADE_BY);
        put16(central, VERSION);
        put16(central, flags);
        put16(central, method);
        put16(central, self.time);
        put16(central, self.date);
        put32(central, crc.sum());
        put32(central, packed);
        put32(central, size);
        put16(central, name_len);
        // Extra field, comment, disk, internal attributes.
        put16(central, 0);
        put16(central, 0);
        put16(central, 0);
        put16(central, 0);
        put32(central, FILE_MODE << 16);
        put32(central, offset);
        central.extend_from_slice(name.as_bytes());

        self.entries += 1;
        Ok(())
    }

    /// The finished archive: the entries, the central directory and its end.
    pub fn finish(mut self) -> anyhow::Result<Vec<u8>> {
        let offset = u32::try_from(self.out.len()).context("archive too large for a ZIP")?;
        let size = u32::try_from(self.central.len()).context("archive too large for a ZIP")?;
        u32::try_from(self.out.len() + self.central.len() + 22)
            .context("archive too large for a ZIP")?;
        self.out.append(&mut self.central);
        let out = &mut self.out;
        put32(out, END_OF_CENTRAL);
        // This disk and the one with the central directory.
        put16(out, 0);
        put16(out, 0);
        put16(out, self.entries);
        put16(out, self.entries);
        put32(out, size);
        put32(out, offset);
        // No comment.
        put16(out, 0);
        Ok(self.out)
    }
}

fn put16(out: &mut Vec<u8>, value: u16) {
    out.extend_from_slice(&value.to_le_bytes());
}

fn put32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// MS-DOS date and time (two-second steps, 1980 to 2107).
fn dos(at: DateTime) -> (u16, u16) {
    let at = at.clamp(
        civil::date(1980, 1, 1).at(0, 0, 0, 0),
        civil::date(2107, 12, 31).at(23, 59, 58, 0),
    );
    let part = |value: i16| u16::try_from(value).unwrap_or(0);
    let date =
        (part(at.year() - 1980) << 9) | (part(at.month().into()) << 5) | part(at.day().into());
    let time = (part(at.hour().into()) << 11)
        | (part(at.minute().into()) << 5)
        | part((at.second() / 2).into());
    (date, time)
}

#[cfg(test)]
pub(crate) mod tests {
    use std::io::Read as _;

    use flate2::read::DeflateDecoder;

    use super::*;

    fn u16_at(data: &[u8], at: usize) -> u16 {
        u16::from_le_bytes([data[at], data[at + 1]])
    }

    fn u32_at(data: &[u8], at: usize) -> u32 {
        u32::from_le_bytes([data[at], data[at + 1], data[at + 2], data[at + 3]])
    }

    fn usize_at(data: &[u8], at: usize) -> usize {
        usize::try_from(u32_at(data, at)).unwrap()
    }

    /// One entry as a reader finds it.
    #[derive(Debug)]
    pub(crate) struct Entry {
        pub name: String,
        pub data: Vec<u8>,
        pub method: u16,
        pub date: u16,
        pub time: u16,
        pub mode: u32,
    }

    /// Reads an archive the way unzip does – end record, central directory,
    /// then each local header – and checks every value that both headers
    /// carry, the sizes and the CRC-32.
    pub(crate) fn read(zip: &[u8]) -> Vec<Entry> {
        let end = zip.len() - 22;
        assert_eq!(u32_at(zip, end), END_OF_CENTRAL);
        assert_eq!(u16_at(zip, end + 20), 0, "no comment");
        let count = usize::from(u16_at(zip, end + 10));
        assert_eq!(u16_at(zip, end + 8), u16_at(zip, end + 10));
        let (size, mut at) = (usize_at(zip, end + 12), usize_at(zip, end + 16));
        assert_eq!(
            at + size,
            end,
            "the central directory ends at the end record"
        );
        let mut entries = Vec::new();
        for _ in 0..count {
            assert_eq!(u32_at(zip, at), CENTRAL_HEADER);
            assert_eq!(u16_at(zip, at + 4), MADE_BY);
            let name_len = usize::from(u16_at(zip, at + 28));
            assert_eq!(u16_at(zip, at + 30), 0, "no extra field");
            let local = usize_at(zip, at + 42);
            let name = &zip[at + 46..at + 46 + name_len];
            // The local header repeats version, flags, method, time, date,
            // CRC, sizes and name.
            assert_eq!(u32_at(zip, local), LOCAL_HEADER);
            assert_eq!(zip[local + 4..local + 26], zip[at + 6..at + 28]);
            assert_eq!(u16_at(zip, local + 26), u16_at(zip, at + 28));
            assert_eq!(u16_at(zip, local + 28), 0, "no extra field");
            assert_eq!(&zip[local + 30..local + 30 + name_len], name);
            let (crc, packed, size) = (
                u32_at(zip, at + 16),
                usize_at(zip, at + 20),
                usize_at(zip, at + 24),
            );
            let start = local + 30 + name_len;
            let body = &zip[start..start + packed];
            let method = u16_at(zip, at + 10);
            let data = match method {
                STORED => body.to_vec(),
                DEFLATED => {
                    let mut data = Vec::new();
                    DeflateDecoder::new(body).read_to_end(&mut data).unwrap();
                    data
                }
                other => panic!("method {other}"),
            };
            assert_eq!(data.len(), size);
            let mut check = Crc::new();
            check.update(&data);
            assert_eq!(check.sum(), crc);
            let name = String::from_utf8(name.to_vec()).unwrap();
            let utf8 = u16_at(zip, at + 8) & UTF8_NAME != 0;
            assert_eq!(utf8, !name.is_ascii());
            entries.push(Entry {
                name,
                data,
                method,
                date: u16_at(zip, at + 14),
                time: u16_at(zip, at + 12),
                mode: u32_at(zip, at + 38) >> 16,
            });
            at += 46 + name_len;
        }
        entries
    }

    #[test]
    fn writes_what_a_reader_finds_again() {
        let at = civil::date(2026, 12, 13).at(10, 30, 43, 0);
        let mut zip = Zip::new(at);
        let text = "{\"display_name\": \"Max Example\"}\n".repeat(50);
        // Bytes that deflate cannot make smaller (xorshift) stay as they are.
        let mut x: u32 = 0x9e37_79b9;
        let noise: Vec<u8> = (0..4096)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                x.to_le_bytes()[0]
            })
            .collect();
        zip.add("profile.json", text.as_bytes()).unwrap();
        zip.add("profile-picture.jpg", &noise).unwrap();
        zip.add("übersicht.txt", b"").unwrap();
        let entries = read(&zip.finish().unwrap());

        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            ["profile.json", "profile-picture.jpg", "übersicht.txt"]
        );
        assert_eq!(entries[0].data, text.as_bytes());
        assert_eq!(entries[0].method, DEFLATED);
        assert_eq!(entries[1].data, noise);
        assert_eq!(entries[1].method, STORED);
        assert_eq!(entries[2].data, b"");
        for entry in &entries {
            // 2026-12-13, 10:30:42 (two-second steps).
            assert_eq!(entry.date, (46 << 9) | (12 << 5) | 13);
            assert_eq!(entry.time, (10 << 11) | (30 << 5) | 21);
            assert_eq!(entry.mode, 0o100_644);
        }
    }

    #[test]
    fn an_empty_archive_is_just_the_end_record() {
        let zip = Zip::new(civil::date(2026, 1, 1).at(0, 0, 0, 0))
            .finish()
            .unwrap();
        assert_eq!(zip.len(), 22);
        assert!(read(&zip).is_empty());
    }

    #[test]
    fn times_outside_the_dos_range_are_clamped() {
        assert_eq!(
            dos(civil::date(1970, 1, 1).at(0, 0, 0, 0)),
            ((1 << 5) | 1, 0)
        );
        assert_eq!(
            dos(civil::date(2200, 1, 1).at(0, 0, 0, 0)),
            ((127 << 9) | (12 << 5) | 31, (23 << 11) | (59 << 5) | 29)
        );
    }
}
