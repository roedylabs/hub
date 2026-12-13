//! Table `avatars`: the colour of a user's initials and their photo
//! (`api::avatar`).

use rusqlite::{Connection, OptionalExtension as _};

/// Colours of the palette an avatar may take; without one it is apricot, the
/// hub's colour, in every app.
pub const COLORS: [&str; 6] = ["apricot", "sage", "lavender", "sky", "rose", "honey"];

/// What is set: the colour and, with a photo, its version (`updated_at`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Avatar {
    pub color: Option<String>,
    pub photo: Option<String>,
}

pub fn get(conn: &Connection, user_id: &str) -> rusqlite::Result<Avatar> {
    Ok(conn
        .query_row(
            "SELECT color, CASE WHEN data IS NULL THEN NULL ELSE updated_at END \
             FROM avatars WHERE user_id = ?1",
            [user_id],
            |row| {
                Ok(Avatar {
                    color: row.get(0)?,
                    photo: row.get(1)?,
                })
            },
        )
        .optional()?
        .unwrap_or_default())
}

/// The photo: type, bytes and version.
pub fn photo(
    conn: &Connection,
    user_id: &str,
) -> rusqlite::Result<Option<(String, Vec<u8>, String)>> {
    conn.query_row(
        "SELECT mime, data, updated_at FROM avatars WHERE user_id = ?1 AND data IS NOT NULL",
        [user_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )
    .optional()
}

pub fn set_photo(
    conn: &Connection,
    user_id: &str,
    mime: &str,
    data: &[u8],
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO avatars (user_id, mime, data) VALUES (?1, ?2, ?3) \
         ON CONFLICT (user_id) DO UPDATE SET mime = ?2, data = ?3, \
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')",
        (user_id, mime, data),
    )?;
    Ok(())
}

/// Removes the photo; returns whether there was one.
pub fn remove_photo(conn: &Connection, user_id: &str) -> rusqlite::Result<bool> {
    Ok(conn.execute(
        "UPDATE avatars SET mime = NULL, data = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') \
         WHERE user_id = ?1 AND data IS NOT NULL",
        [user_id],
    )? > 0)
}

/// Sets the colour (`None`: apricot again).
pub fn set_color(conn: &Connection, user_id: &str, color: Option<&str>) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO avatars (user_id, color) VALUES (?1, ?2) \
         ON CONFLICT (user_id) DO UPDATE SET color = ?2",
        (user_id, color),
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::repo::users::{
        Role,
        tests::{add, conn},
    };

    #[test]
    fn colour_and_photo_are_independent() {
        let conn = conn();
        let id = add(&conn, "max@example.com", Role::User);
        assert_eq!(get(&conn, &id).unwrap(), Avatar::default());
        set_color(&conn, &id, Some("sage")).unwrap();
        set_photo(&conn, &id, "image/webp", b"RIFF").unwrap();
        let avatar = get(&conn, &id).unwrap();
        assert_eq!(avatar.color.as_deref(), Some("sage"));
        assert!(avatar.photo.is_some());
        assert_eq!(photo(&conn, &id).unwrap().unwrap().0, "image/webp");
        assert!(remove_photo(&conn, &id).unwrap());
        assert!(!remove_photo(&conn, &id).unwrap());
        assert_eq!(get(&conn, &id).unwrap().color.as_deref(), Some("sage"));
        assert_eq!(get(&conn, &id).unwrap().photo, None);
        set_color(&conn, &id, None).unwrap();
        assert_eq!(get(&conn, &id).unwrap(), Avatar::default());
        assert!(set_color(&conn, &id, Some("purple")).is_err());
    }
}
