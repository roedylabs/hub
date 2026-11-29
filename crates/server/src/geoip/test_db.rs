//! A small MaxMind DB writer for the tests: an IPv6 search tree with 24-bit
//! records (IPv4 networks under `::/96`), the data section and the metadata
//! as the format describes them (<https://maxmind.github.io/MaxMind-DB/>).
//! The tests build their databases from the documentation ranges
//! (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24, 2001:db8::/32), so no
//! real address appears and nothing is downloaded. The integration tests
//! include this file (`#[path]`).

use std::net::IpAddr;

/// A value of the data section.
#[derive(Debug, Clone)]
pub enum Value {
    Str(String),
    U16(u16),
    U32(u32),
    U64(u64),
    Map(Vec<(String, Value)>),
    Array(Vec<Value>),
}

/// Where a record of the search tree points.
#[derive(Debug, Clone, Copy)]
enum Record {
    Empty,
    Node(usize),
    /// Offset in the data section.
    Data(usize),
}

pub struct Writer {
    database_type: String,
    build_epoch: u64,
    nodes: Vec<[Record; 2]>,
    data: Vec<u8>,
}

impl Writer {
    pub fn new(database_type: &str) -> Self {
        Self {
            database_type: database_type.to_owned(),
            build_epoch: 1_788_220_800,
            nodes: vec![[Record::Empty; 2]],
            data: Vec::new(),
        }
    }

    /// Puts `value` at `network` (`203.0.113.0/24`, `2001:db8::/32`);
    /// networks must not overlap.
    pub fn insert(&mut self, network: &str, value: &Value) {
        let (address, prefix) = network.split_once('/').expect("network with prefix");
        let address: IpAddr = address.parse().expect("IP address");
        let prefix: usize = prefix.parse().expect("prefix length");
        let (bits, prefix) = match address {
            IpAddr::V4(v4) => (u128::from(u32::from(v4)), prefix + 96),
            IpAddr::V6(v6) => (u128::from(v6), prefix),
        };
        assert!((1..=128).contains(&prefix), "prefix {prefix}");
        let offset = self.data.len();
        encode(value, &mut self.data);
        let bit = |i: usize| usize::from((bits >> (127 - i)) & 1 == 1);
        let mut node = 0;
        for i in 0..prefix - 1 {
            node = match self.nodes[node][bit(i)] {
                Record::Node(next) => next,
                Record::Empty => {
                    self.nodes.push([Record::Empty; 2]);
                    let next = self.nodes.len() - 1;
                    self.nodes[node][bit(i)] = Record::Node(next);
                    next
                }
                Record::Data(_) => panic!("{network} overlaps another network"),
            };
        }
        self.nodes[node][bit(prefix - 1)] = Record::Data(offset);
    }

    /// The database file.
    pub fn build(&self) -> Vec<u8> {
        let count = self.nodes.len();
        let mut out = Vec::new();
        for node in &self.nodes {
            for record in node {
                let value = match *record {
                    Record::Empty => count,
                    Record::Node(next) => next,
                    Record::Data(offset) => count + 16 + offset,
                };
                let value = u32::try_from(value).expect("fits");
                assert!(value < 1 << 24, "too large for 24-bit records");
                out.extend_from_slice(&value.to_be_bytes()[1..]);
            }
        }
        out.extend_from_slice(&[0; 16]);
        out.extend_from_slice(&self.data);
        out.extend_from_slice(b"\xAB\xCD\xEFMaxMind.com");
        let metadata = Value::Map(vec![
            (
                "node_count".into(),
                Value::U32(u32::try_from(count).expect("fits")),
            ),
            ("record_size".into(), Value::U16(24)),
            ("ip_version".into(), Value::U16(6)),
            (
                "database_type".into(),
                Value::Str(self.database_type.clone()),
            ),
            (
                "languages".into(),
                Value::Array(vec![Value::Str("en".into()), Value::Str("de".into())]),
            ),
            ("binary_format_major_version".into(), Value::U16(2)),
            ("binary_format_minor_version".into(), Value::U16(0)),
            ("build_epoch".into(), Value::U64(self.build_epoch)),
            (
                "description".into(),
                Value::Map(vec![("en".into(), Value::Str("Test database".into()))]),
            ),
        ]);
        encode(&metadata, &mut out);
        out
    }
}

/// `{"names": {"en": …, "de": …}}`, `de` only if given.
pub fn names(en: Option<&str>, de: Option<&str>) -> Value {
    let mut names = Vec::new();
    if let Some(en) = en {
        names.push(("en".into(), Value::Str(en.into())));
    }
    if let Some(de) = de {
        names.push(("de".into(), Value::Str(de.into())));
    }
    Value::Map(vec![("names".into(), Value::Map(names))])
}

/// A City record with city and country, each `(english, german)`.
pub fn city(city: (&str, &str), country: (&str, &str)) -> Value {
    Value::Map(vec![
        ("city".into(), names(Some(city.0), Some(city.1))),
        ("country".into(), names(Some(country.0), Some(country.1))),
    ])
}

/// The tests' database (`GeoLite2-City`): 203.0.113.0/24 in Hamburg, the
/// client of the API tests; 198.51.100.0/24 only with a country;
/// 2001:db8::/32 with an English city name only; 192.0.2.0/24 unknown.
pub fn sample() -> Vec<u8> {
    sample_of("GeoLite2-City")
}

/// [`sample`] with another database type, e.g. `DBIP-City-Lite`.
pub fn sample_of(database_type: &str) -> Vec<u8> {
    let mut writer = Writer::new(database_type);
    writer.insert(
        "203.0.113.0/24",
        &city(("Hamburg", "Hamburg"), ("Germany", "Deutschland")),
    );
    writer.insert(
        "198.51.100.0/24",
        &Value::Map(vec![(
            "country".into(),
            names(Some("Austria"), Some("Österreich")),
        )]),
    );
    writer.insert(
        "2001:db8::/32",
        &Value::Map(vec![
            ("city".into(), names(Some("Lyon"), None)),
            ("country".into(), names(Some("France"), Some("Frankreich"))),
        ]),
    );
    writer.build()
}

fn encode(value: &Value, out: &mut Vec<u8>) {
    match value {
        Value::Str(text) => {
            control(out, 2, text.len());
            out.extend_from_slice(text.as_bytes());
        }
        Value::U16(n) => unsigned(out, 5, u64::from(*n)),
        Value::U32(n) => unsigned(out, 6, u64::from(*n)),
        Value::U64(n) => unsigned(out, 9, *n),
        Value::Map(pairs) => {
            control(out, 7, pairs.len());
            for (key, value) in pairs {
                encode(&Value::Str(key.clone()), out);
                encode(value, out);
            }
        }
        Value::Array(items) => {
            control(out, 11, items.len());
            for item in items {
                encode(item, out);
            }
        }
    }
}

/// An unsigned number in as few big-endian bytes as it needs.
fn unsigned(out: &mut Vec<u8>, kind: u8, n: u64) {
    let bytes = n.to_be_bytes();
    let skip = bytes.iter().take_while(|b| **b == 0).count();
    control(out, kind, bytes.len() - skip);
    out.extend_from_slice(&bytes[skip..]);
}

/// Control byte with type and size; types above 7 are extended.
fn control(out: &mut Vec<u8>, kind: u8, size: usize) {
    let (bits, extra): (u8, Vec<u8>) = match size {
        0..29 => (u8::try_from(size).expect("fits"), Vec::new()),
        29..285 => (29, vec![u8::try_from(size - 29).expect("fits")]),
        285..65_821 => (
            30,
            u16::try_from(size - 285)
                .expect("fits")
                .to_be_bytes()
                .to_vec(),
        ),
        _ => (
            31,
            u32::try_from(size - 65_821).expect("fits").to_be_bytes()[1..].to_vec(),
        ),
    };
    if kind <= 7 {
        out.push((kind << 5) | bits);
    } else {
        out.push(bits);
        out.push(kind - 7);
    }
    out.extend_from_slice(&extra);
}
