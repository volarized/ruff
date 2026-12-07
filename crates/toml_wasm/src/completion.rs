//! Find the key being edited before TOML deserialization discards incomplete entries.

use std::ops::Range;

use serde::Serialize;
use toml::de::{DeTable, DeValue};
use toml_parser::Source;
use toml_parser::parser::{Event, EventKind, RecursionGuard, parse_document};

use crate::Offsets;

// Match toml::de::DeTable's limit for both nested containers and dotted keys.
const MAX_DEPTH: u32 = 80;

#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Key,
    Value,
    Table,
    ArrayTable,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CompletionContext {
    json_prefix: String,
    existing: Vec<String>,
    kind: Kind,
    range: Range<usize>,
    closing: &'static str,
}

pub(super) fn context(text: &str, offset: usize) -> Option<CompletionContext> {
    let source = Source::new(text);
    let tokens = source.lex().into_vec();
    let mut events = Vec::with_capacity(tokens.len());
    parse_document(
        &tokens,
        &mut RecursionGuard::new(&mut events, MAX_DEPTH),
        &mut (),
    );

    let offsets = Offsets::new(text);
    let mut path = Vec::new();
    let mut kind = Some(Kind::Key);
    let mut range = offset..offset;
    let mut closing = "";

    // A comma or newline starts a new entry in the innermost inline table
    // or array. At the top level, return to the last table header instead.
    let mut table_depth = 0;
    let mut scopes = Vec::new();
    let mut events = events
        .into_iter()
        .filter(|e| e.kind() != EventKind::Whitespace)
        .peekable();
    while let Some(event) = events.next() {
        let span = event.span();
        if matches!(event.kind(), EventKind::SimpleKey | EventKind::Scalar)
            && offset <= offsets.get(span.end())
        {
            // An unterminated string can include the CR in a CRLF line ending.
            // Monaco completion edits must stay on one line.
            let token = source.get(event)?.as_str().trim_end_matches('\r');
            range = offsets.range(span.start()..span.start() + token.len());
            if offset > range.end || token.contains(['\r', '\n']) {
                return None;
            }
            closing = match (kind?, events.peek().map(Event::kind)) {
                (
                    _,
                    Some(EventKind::KeySep | EventKind::StdTableClose | EventKind::ArrayTableClose),
                ) => "",
                (Kind::Table, _) => "]",
                // A single ']' doesn't produce an ArrayTableClose event.
                (Kind::ArrayTable, _) if text[span.end()..].starts_with(']') => "]",
                (Kind::ArrayTable, _) => "]]",
                _ => "",
            };
            break;
        }
        if offset <= offsets.get(span.start()) {
            break;
        }
        if offset < offsets.get(span.end()) {
            return None;
        }

        match event.kind() {
            EventKind::StdTableOpen | EventKind::ArrayTableOpen => {
                path.clear();
                kind = Some(if event.kind() == EventKind::StdTableOpen {
                    Kind::Table
                } else {
                    Kind::ArrayTable
                });
            }
            EventKind::SimpleKey => path.push(event),
            EventKind::StdTableClose | EventKind::ArrayTableClose => {
                table_depth = path.len();
                kind = None;
            }
            EventKind::KeyValSep => kind = Some(Kind::Value),
            EventKind::InlineTableOpen | EventKind::ArrayOpen => {
                let entry = if event.kind() == EventKind::InlineTableOpen {
                    Kind::Key
                } else {
                    Kind::Value
                };
                scopes.push((path.len(), entry));
                kind = Some(entry);
            }
            EventKind::InlineTableClose | EventKind::ArrayClose => {
                // During recovery the parser can close an unfinished table at its opening brace.
                if !span.is_empty() {
                    scopes.pop();
                    kind = None;
                }
            }
            EventKind::Newline | EventKind::ValueSep => {
                let (length, entry) = scopes.last().copied().unwrap_or((table_depth, Kind::Key));
                path.truncate(length);
                kind = Some(entry);
            }
            EventKind::Scalar | EventKind::Comment | EventKind::Error => kind = None,
            EventKind::Whitespace | EventKind::KeySep => {}
        }
    }
    // RecursionGuard only counts containers. Each dotted key component also
    // becomes a nested object in the JSON language service.
    if path.len() >= MAX_DEPTH as usize {
        return None;
    }
    let kind = kind?;
    let (json_prefix, existing) = completion_table(source, &path, kind, range.start, &offsets)?;
    Some(CompletionContext {
        json_prefix,
        existing,
        kind,
        range,
        closing,
    })
}

/// Build the JSON prefix for the cursor and collect keys to omit from suggestions.
/// For a key under `[overrides.rules]`, the service can complete at the end of
/// `{"overrides":[{"rules":{` without matching every other override.
fn completion_table(
    source: Source<'_>,
    path: &[Event],
    kind: Kind,
    cursor: usize,
    offsets: &Offsets,
) -> Option<(String, Vec<String>)> {
    // Events retain unfinished keys. The recovered tree groups the completed
    // keys into tables, including the individual entries in [[overrides]].
    let (root, _) = DeTable::parse_recoverable(source.input());
    let mut table = Some(root.get_ref());
    let mut json = String::new();
    for &event in path {
        let mut name = String::new();
        source.get(event)?.decode_key(&mut name, &mut ());
        json.push('{');
        json.push_str(&serde_json::to_string(&name).ok()?);
        json.push(':');
        let mut value = table.and_then(|t| t.get(name.as_str()));
        if let Some(DeValue::Array(items)) = value.map(toml::Spanned::get_ref) {
            json.push('[');
            value = items
                .iter()
                .rfind(|item| offsets.get(item.span().start) <= cursor);
        }
        table = value.and_then(|v| v.get_ref().as_table());
    }

    let mut existing = Vec::new();
    if !matches!(kind, Kind::Value) {
        json.push('{');
        if let Some(table) = table {
            for key in table.keys() {
                if offsets.get(key.span().start) != cursor {
                    existing.push(key.get_ref().to_string());
                }
            }
        }
    }
    Some((json, existing))
}

#[cfg(test)]
mod tests {
    use super::context;

    #[test]
    fn incomplete_key_in_an_override() -> Result<(), &'static str> {
        let text = "[[overrides]]\n[overrides.rules]\nall = 'warn'\ninvalid-arg";
        let ctx = context(text, text.len()).ok_or("expected a key completion")?;
        assert_eq!(ctx.json_prefix, r#"{"overrides":[{"rules":{"#);
        assert_eq!(ctx.existing, ["all"]);
        assert_eq!(&text[ctx.range], "invalid-arg");
        Ok(())
    }

    #[test]
    fn deeply_nested_dotted_key() {
        let text = "a.".repeat(1000);
        assert!(context(&text, text.len()).is_none());
    }
}
