//! A small CBOR reader (RFC 8949) for what WebAuthn hands over: the
//! attestation object and public keys in COSE format (RFC 9052).
//!
//! Only definite lengths and no tags – authenticators encode CTAP2's
//! canonical CBOR, which has neither. Floats and simple values are read and
//! skipped. Nesting, the number of items and every length are bounded by the
//! input, so a hostile input cannot make it allocate much or recurse deeply.

/// One CBOR item; byte and text strings borrow from the input.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value<'a> {
    Unsigned(u64),
    /// The negative integer `-1 - n`, stored as `n`.
    Negative(u64),
    Bytes(&'a [u8]),
    Text(&'a str),
    Array(Vec<Value<'a>>),
    Map(Vec<(Value<'a>, Value<'a>)>),
    Bool(bool),
    Null,
    /// Floats and other simple values: read, never used.
    Other,
}

/// The input is no CBOR this reader understands.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Malformed;

/// Deepest nesting of arrays and maps; WebAuthn needs three.
const MAX_DEPTH: usize = 16;

/// Reads the item at the start of `input` and returns it with what follows.
pub fn read(input: &[u8]) -> Result<(Value<'_>, &[u8]), Malformed> {
    let mut reader = Reader { input, pos: 0 };
    let value = reader.item(0)?;
    Ok((value, &input[reader.pos..]))
}

/// Reads exactly one item: nothing may follow it.
pub fn read_all(input: &[u8]) -> Result<Value<'_>, Malformed> {
    match read(input)? {
        (value, []) => Ok(value),
        _ => Err(Malformed),
    }
}

impl<'a> Value<'a> {
    /// The integer as `i64` (COSE labels, algorithms and curves).
    pub fn int(&self) -> Option<i64> {
        match *self {
            Self::Unsigned(n) => i64::try_from(n).ok(),
            Self::Negative(n) => i64::try_from(n).ok().map(|n| -1 - n),
            _ => None,
        }
    }

    pub fn bytes(&self) -> Option<&'a [u8]> {
        match *self {
            Self::Bytes(bytes) => Some(bytes),
            _ => None,
        }
    }

    pub fn text(&self) -> Option<&'a str> {
        match *self {
            Self::Text(text) => Some(text),
            _ => None,
        }
    }

    /// The value of a map's entry with the integer label `label` (COSE).
    pub fn by_int(&self, label: i64) -> Option<&Value<'a>> {
        self.entry(|key| key.int() == Some(label))
    }

    /// The value of a map's entry with the text key `key`.
    pub fn by_text(&self, key: &str) -> Option<&Value<'a>> {
        self.entry(|k| k.text() == Some(key))
    }

    fn entry(&self, matches: impl Fn(&Value<'a>) -> bool) -> Option<&Value<'a>> {
        match self {
            Self::Map(entries) => entries.iter().find(|(k, _)| matches(k)).map(|(_, v)| v),
            _ => None,
        }
    }
}

struct Reader<'a> {
    input: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn remaining(&self) -> usize {
        self.input.len() - self.pos
    }

    fn take(&mut self, n: usize) -> Result<&'a [u8], Malformed> {
        if n > self.remaining() {
            return Err(Malformed);
        }
        let slice = &self.input[self.pos..self.pos + n];
        self.pos += n;
        Ok(slice)
    }

    fn take_array<const N: usize>(&mut self) -> Result<[u8; N], Malformed> {
        self.take(N)?.try_into().map_err(|_| Malformed)
    }

    /// The argument of an item's head (RFC 8949, 3). Indefinite lengths (31)
    /// and the reserved values (28–30) are refused.
    fn argument(&mut self, info: u8) -> Result<u64, Malformed> {
        Ok(match info {
            0..=23 => u64::from(info),
            24 => u64::from(self.take_array::<1>()?[0]),
            25 => u64::from(u16::from_be_bytes(self.take_array()?)),
            26 => u64::from(u32::from_be_bytes(self.take_array()?)),
            27 => u64::from_be_bytes(self.take_array()?),
            _ => return Err(Malformed),
        })
    }

    /// A length or count; never more than the bytes left, as every byte of a
    /// string and every item of an array or map takes at least one byte.
    fn length(&mut self, info: u8) -> Result<usize, Malformed> {
        let n = usize::try_from(self.argument(info)?).map_err(|_| Malformed)?;
        if n > self.remaining() {
            return Err(Malformed);
        }
        Ok(n)
    }

    fn item(&mut self, depth: usize) -> Result<Value<'a>, Malformed> {
        if depth > MAX_DEPTH {
            return Err(Malformed);
        }
        let head = self.take_array::<1>()?[0];
        let (major, info) = (head >> 5, head & 0x1f);
        Ok(match major {
            0 => Value::Unsigned(self.argument(info)?),
            1 => Value::Negative(self.argument(info)?),
            2 => {
                let n = self.length(info)?;
                Value::Bytes(self.take(n)?)
            }
            3 => {
                let n = self.length(info)?;
                Value::Text(std::str::from_utf8(self.take(n)?).map_err(|_| Malformed)?)
            }
            4 => {
                let n = self.length(info)?;
                // Grows with the items read: the declared count is the
                // sender's claim.
                let mut items = Vec::new();
                for _ in 0..n {
                    items.push(self.item(depth + 1)?);
                }
                Value::Array(items)
            }
            5 => {
                let n = self.length(info)?;
                let mut entries = Vec::new();
                for _ in 0..n {
                    let key = self.item(depth + 1)?;
                    let value = self.item(depth + 1)?;
                    entries.push((key, value));
                }
                Value::Map(entries)
            }
            7 => match info {
                20 => Value::Bool(false),
                21 => Value::Bool(true),
                22 => Value::Null,
                0..=19 | 23 => Value::Other,
                24 => {
                    self.take(1)?;
                    Value::Other
                }
                25 => {
                    self.take(2)?;
                    Value::Other
                }
                26 => {
                    self.take(4)?;
                    Value::Other
                }
                27 => {
                    self.take(8)?;
                    Value::Other
                }
                _ => return Err(Malformed),
            },
            // 6: tags, which WebAuthn does not use.
            _ => return Err(Malformed),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Examples from RFC 8949, appendix A.
    #[test]
    fn reads_the_examples_of_the_rfc() {
        let cases: &[(&[u8], Value<'_>)] = &[
            (&[0x00], Value::Unsigned(0)),
            (&[0x17], Value::Unsigned(23)),
            (&[0x18, 0x18], Value::Unsigned(24)),
            (&[0x19, 0x03, 0xe8], Value::Unsigned(1000)),
            (
                &[0x1b, 0, 0, 0, 0xe8, 0xd4, 0xa5, 0x10, 0x00],
                Value::Unsigned(1_000_000_000_000),
            ),
            (&[0x20], Value::Negative(0)),
            (&[0x38, 0x63], Value::Negative(99)),
            (&[0x40], Value::Bytes(&[])),
            (&[0x44, 1, 2, 3, 4], Value::Bytes(&[1, 2, 3, 4])),
            (&[0x62, 0xc3, 0xbc], Value::Text("ü")),
            (&[0xf4], Value::Bool(false)),
            (&[0xf6], Value::Null),
            (&[0xf9, 0x3c, 0x00], Value::Other),
            (
                &[0x83, 0x01, 0x82, 0x02, 0x03, 0x82, 0x04, 0x05],
                Value::Array(vec![
                    Value::Unsigned(1),
                    Value::Array(vec![Value::Unsigned(2), Value::Unsigned(3)]),
                    Value::Array(vec![Value::Unsigned(4), Value::Unsigned(5)]),
                ]),
            ),
            (
                &[0xa2, 0x61, 0x61, 0x01, 0x61, 0x62, 0x82, 0x02, 0x03],
                Value::Map(vec![
                    (Value::Text("a"), Value::Unsigned(1)),
                    (
                        Value::Text("b"),
                        Value::Array(vec![Value::Unsigned(2), Value::Unsigned(3)]),
                    ),
                ]),
            ),
        ];
        for (input, expected) in cases {
            assert_eq!(read_all(input).as_ref(), Ok(expected), "{input:02x?}");
        }
        assert_eq!(read_all(&[0x38, 0x63]).unwrap().int(), Some(-100));
    }

    #[test]
    fn refuses_what_webauthn_does_not_send() {
        for input in [
            // Indefinite length, tag, reserved argument.
            &[0x5f, 0x41, 0x00, 0xff][..],
            &[0xc1, 0x00],
            &[0x1c],
            // Truncated: a string, a map and an argument.
            &[0x44, 1, 2],
            &[0xa1, 0x01],
            &[0x19, 0x03],
            // A length larger than the input.
            &[0x9b, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff],
            // Invalid UTF-8.
            &[0x61, 0xff],
            // Something after the item.
            &[0x00, 0x00],
            // Empty.
            &[],
        ] {
            assert_eq!(read_all(input), Err(Malformed), "{input:02x?}");
        }
        // Nesting up to the limit, and deeper.
        let nested = |arrays: usize| [vec![0x81; arrays], vec![0x00]].concat();
        assert!(read_all(&nested(MAX_DEPTH)).is_ok());
        assert_eq!(read_all(&nested(MAX_DEPTH + 1)), Err(Malformed));
    }

    #[test]
    fn read_returns_what_follows() {
        let (value, rest) = read(&[0x01, 0xa0]).unwrap();
        assert_eq!(value, Value::Unsigned(1));
        assert_eq!(rest, [0xa0]);
        let map = read_all(&[0xa2, 0x01, 0x02, 0x20, 0x41, 0x07]).unwrap();
        assert_eq!(map.by_int(1).and_then(Value::int), Some(2));
        assert_eq!(map.by_int(-1).and_then(Value::bytes), Some(&[7][..]));
        assert_eq!(map.by_int(3), None);
    }
}
