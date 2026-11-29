//! Manifest notification topic boundaries (app contract § 8).

use roedy_hub_contract::{Channel, Manifest, ManifestError};
use serde_json::{Value, json};

fn manifest(topics: Value) -> Value {
    json!({
        "contract": 1,
        "id": "example.calendar",
        "version": "1.0.0",
        "name": { "en": "Calendar", "de": "Kalender" },
        "description": { "en": "Shared calendars", "de": "Gemeinsame Kalender" },
        "icon": "<svg xmlns='http://www.w3.org/2000/svg'/>",
        "roles": [{ "id": "member", "name": { "en": "Member", "de": "Mitglied" }, "description": { "en": "Uses the calendar", "de": "Nutzt den Kalender" }, "default": true }],
        "notifications": { "topics": topics },
    })
}

fn invalid_fields(value: &Value) -> Vec<(String, &'static str)> {
    match Manifest::parse(value) {
        Err(ManifestError::Invalid(fields)) => fields.into_iter().collect(),
        other => panic!("expected invalid fields, got {other:?}"),
    }
}

#[test]
fn accepts_the_maximum_number_of_topics() {
    let topics: Vec<_> = (1..=32)
        .map(|i| json!({ "id": format!("topic-{i}"), "name": { "en": "Topic", "de": "Thema" } }))
        .collect();
    let parsed = Manifest::parse(&manifest(json!(topics)))
        .unwrap()
        .notifications
        .unwrap();

    assert_eq!(parsed.topics.len(), 32);
    assert_eq!(parsed.topic("topic-32").unwrap().channels, [Channel::App]);
}

#[test]
fn topic_descriptions_count_characters_and_report_the_language() {
    let text = "é".repeat(200);
    let mut value = manifest(json!([{
        "id": "reminders",
        "name": { "en": "Reminders", "de": "Erinnerungen" },
        "description": { "en": "Before an event", "de": text },
        "channels": ["push", "email"],
    }]));
    let parsed = Manifest::parse(&value).unwrap().notifications.unwrap();
    let topic = parsed.topic("reminders").unwrap();
    assert_eq!(topic.description.as_ref().unwrap()["de"], text);
    assert_eq!(topic.channels, [Channel::Email, Channel::Push]);

    value["notifications"]["topics"][0]["description"]["de"] = json!("é".repeat(201));
    assert_eq!(
        invalid_fields(&value),
        [(
            "notifications.topics.0.description.de".to_owned(),
            "too_long"
        )]
    );
}
