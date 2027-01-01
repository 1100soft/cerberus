//! Durable effect receipts. The mailbox mutation lock covers the entire
//! attempt/reconciliation, including calls from separate CLI processes.
use super::*;
use serde_json::{json, Value};

// Callers hold the mailbox mutation lock. Destination and message checks use
// the active IMAP session, while replay uses the receipt for this exact move.
pub(super) fn move_message(
    s: &mut Session,
    c: &Config,
    root: &Path,
    request: &Request,
    policy: Option<&policy::Policy>,
) -> Result<serde_json::Value, String> {
    let r = request.message.as_ref().ok_or("Choose an email")?;
    folder(&request.destination)?;
    if request.destination == c.metadata || r.folder == c.metadata {
        return Err("Automation receipt folder is reserved".into());
    }
    if !request.operation_id.is_empty()
        && [c.notes.as_str(), c.sent.as_str(), c.drafts.as_str()]
            .iter()
            .any(|folder| *folder == request.destination || *folder == r.folder)
    {
        return Err("Replay-aware moves cannot use protected folders".into());
    }
    let mut effect = Effect::open(root, c, request, r, &request.destination)?;
    if let Some(effect) = effect.as_mut() {
        if let Some(result) = effect.replay(s, &request.destination)? {
            return Ok(result);
        }
    }
    if let Some(policy) = policy {
        policy.validate_destination(s, c, &request.destination)?;
    }
    message_header(s, r)?;
    if !request.expected_state.is_empty() {
        let rows = s
            .uid_fetch(r.uid.to_string(), "(UID FLAGS)")
            .map_err(|_| "Cannot check source message state")?;
        let row = rows
            .iter()
            .find(|row| row.uid == Some(r.uid))
            .ok_or("Source message moved")?;
        let read = row.flags().contains(&imap::types::Flag::Seen);
        let starred = row.flags().contains(&imap::types::Flag::Flagged);
        let matches = match request.expected_state.as_str() {
            "read" => read,
            "unread" => !read,
            "starred" => starred,
            "unstarred" => !starred,
            _ => false,
        };
        if !matches {
            return Err("Message state changed before the configured move".into());
        }
    }
    // Replay-aware automation moves require an existing destination.
    if effect.is_none() {
        ensure(s, &request.destination)?;
    } else {
        select(s, &request.destination, None)?;
    }
    let source_mailbox = select_mailbox(s, &r.folder, Some(r.validity))?;
    if let Some(effect) = effect.as_mut() {
        effect.begin_move(
            s,
            r,
            source_mailbox
                .permanent_flags
                .contains(&imap::types::Flag::MayCreate),
        )?;
        let response = s
            .run_command_and_read_response(format!(
                "UID MOVE {} {}",
                r.uid,
                quote(&wire_folder(&request.destination))?
            ))
            .map_err(|_| "Moving failed or its outcome is uncertain; inspect the mailbox")?;
        effect.complete_move(s, &response, r, &request.destination)
    } else {
        s.uid_mv(r.uid.to_string(), wire_folder(&request.destination))
            .map_err(|_| "Moving failed. The server must support UID MOVE; no copy/delete fallback is used to avoid deleting other messages.")?;
        Ok(serde_json::json!({"moved":true}))
    }
}

pub(super) struct Effect {
    path: std::path::PathBuf,
    record: Value,
    existing: bool,
}

impl Effect {
    pub(super) fn open(
        root: &Path,
        c: &Config,
        request: &Request,
        reference: &MailRef,
        destination: &str,
    ) -> Result<Option<Self>, String> {
        if request.operation_id.is_empty() {
            return Ok(None); // Existing interactive clients can intentionally repeat actions.
        }
        if !valid_id(&request.operation_id) {
            return Err(
                "Use a stable operationId containing letters, digits, hyphens or underscores"
                    .into(),
            );
        }
        let dir = root.join("email-operations").join(&request.scope);
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let path = dir.join(format!("{}.json", request.operation_id));
        let scope = json!({
            "version": 1,
            "mailbox": [c.imap_host, c.imap_port.to_string(), c.imap_security, c.username, c.address],
            "action": request.action,
            "reference": reference,
            "destination": destination,
            "sender": request.sender,
            "expectedState": request.expected_state,
        });
        let existing = path.exists();
        let record = if existing {
            let old: Value = serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
                .map_err(|_| "Cannot read email operation receipt")?;
            if old["messageId"].as_str().is_none_or(|id| {
                !id.starts_with('<')
                    || !id.ends_with("@cerberus.local>")
                    || id.contains(['\r', '\n', '\0'])
            }) {
                return Err("Invalid email operation receipt identifier".into());
            }
            if old["moveMarker"]
                .as_str()
                .is_some_and(|marker| !valid_id(marker) || !marker.starts_with("CerberusMove-"))
            {
                return Err("Invalid email move receipt marker".into());
            }
            if old["scope"] != scope {
                return Err("This operationId belongs to different email input".into());
            }
            old
        } else {
            json!({"scope": scope, "messageId": format!("<{}@cerberus.local>", uuid::Uuid::new_v4())})
        };
        Ok(Some(Self {
            path,
            record,
            existing,
        }))
    }

    pub(super) fn verify_result(
        root: &Path,
        project: &str,
        operation: &str,
        action: &str,
    ) -> Result<bool, String> {
        if !valid_id(project) || !valid_id(operation) {
            return Err("Invalid email effect scope".into());
        }
        let path = root
            .join("email-operations")
            .join(project)
            .join(format!("{operation}.json"));
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(error.to_string()),
        };
        let record: Value =
            serde_json::from_slice(&bytes).map_err(|_| "Invalid email effect receipt")?;
        let confirmed = record["scope"]["action"] == action
            && if action == "move" {
                record["verifiedMove"] == true
                    && record["result"]["moved"] == true
                    && serde_json::from_value::<MailRef>(record["result"]["reference"].clone())
                        .is_ok_and(|reference| reference.uid > 0 && reference.validity > 0)
            } else {
                record["result"]["saved"] == action
            };
        if !confirmed {
            return Err(format!("Email {action} has an uncertain outcome. Inspect its receipt before reporting completion."));
        }
        Ok(true)
    }

    pub(super) fn saved_route(
        root: &Path,
        project: &str,
        operation: &str,
    ) -> Result<Option<(String, String)>, String> {
        if !valid_id(project) || !valid_id(operation) {
            return Err("Invalid move receipt scope".into());
        }
        let path = root
            .join("email-operations")
            .join(project)
            .join(format!("{operation}.json"));
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error.to_string()),
        };
        let value: Value =
            serde_json::from_slice(&bytes).map_err(|_| "Invalid saved route receipt")?;
        let destination = value["scope"]["destination"]
            .as_str()
            .ok_or("Missing saved route destination")?;
        let state = value["scope"]["expectedState"].as_str().unwrap_or_default();
        Ok(Some((destination.into(), state.into())))
    }

    fn persist(&self) -> Result<(), String> {
        use std::io::Write;
        let mut temp = tempfile::NamedTempFile::new_in(self.path.parent().unwrap())
            .map_err(|e| e.to_string())?;
        temp.write_all(&serde_json::to_vec(&self.record).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        temp.as_file().sync_all().map_err(|e| e.to_string())?;
        temp.persist(&self.path).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub(super) fn begin(&self) -> Result<(), String> {
        self.persist()
    }

    // IMAP servers supporting arbitrary permanent keywords can carry this
    // random correlation token across UID MOVE, even if COPYUID is lost.
    pub(super) fn begin_move(
        &mut self,
        s: &mut Session,
        source: &MailRef,
        supports_keywords: bool,
    ) -> Result<(), String> {
        if supports_keywords {
            let marker = format!("CerberusMove-{}", uuid::Uuid::new_v4());
            self.record["moveMarker"] = json!(marker);
            self.begin()?;
            s.uid_store(source.uid.to_string(), format!("+FLAGS.SILENT ({marker})"))
                .map_err(|_| "Cannot mark the exact source of the attempted move")?;
        } else {
            self.begin()?;
        }
        Ok(())
    }

    pub(super) fn reconcile_move(
        &self,
        s: &mut Session,
        source: &MailRef,
        destination: &str,
    ) -> Result<Option<MailRef>, String> {
        let Some(marker) = self.record["moveMarker"].as_str() else {
            return Ok(None);
        };
        select(s, &source.folder, Some(source.validity))?;
        if !s
            .uid_search(format!("UID {}", source.uid))
            .map_err(|_| "Cannot inspect move source")?
            .is_empty()
        {
            return Ok(None);
        }
        let validity = select(s, destination, None)?;
        let ids = s
            .uid_search(format!("UNDELETED KEYWORD {marker}"))
            .map_err(|_| "Cannot inspect move destination")?;
        if ids.len() != 1 {
            return Ok(None);
        }
        let reference = MailRef {
            folder: destination.into(),
            validity,
            uid: *ids.iter().next().unwrap(),
            message_id: source.message_id.clone(),
        };
        verify_destination(s, &reference, source)?;
        Ok(Some(reference))
    }
    pub(super) fn complete_move(
        &mut self,
        s: &mut Session,
        response: &[u8],
        source: &MailRef,
        destination: &str,
    ) -> Result<Value, String> {
        let reference = if let Some(reference) = moved_reference(response, source, destination) {
            verify_destination(s, &reference, source).map_err(|e|format!("UID MOVE destination is uncertain: {e}. Inspect the mailbox; the move will not be repeated."))?;
            Some(reference)
        } else {
            self.reconcile_move(s, source, destination)?
        };
        let reference = reference.ok_or("UID MOVE succeeded but its exact destination could not be verified. Inspect the mailbox before retrying; the move will not be repeated.")?;
        self.record["verifiedMove"] = json!(true);
        let result = self.finish(json!({"moved":true,"reference":reference}))?;
        self.clear_move_marker(s, &reference);
        Ok(result)
    }
    pub(super) fn clear_move_marker(&self, s: &mut Session, reference: &MailRef) {
        if let Some(marker) = self.record["moveMarker"].as_str() {
            if select(s, &reference.folder, Some(reference.validity)).is_ok() {
                let _ = s.uid_store(
                    reference.uid.to_string(),
                    format!("-FLAGS.SILENT ({marker})"),
                );
            }
        }
    }

    pub(super) fn finish(&mut self, result: Value) -> Result<Value, String> {
        if self.record["scope"]["action"] == "move" && self.record["verifiedMove"] != true {
            return Err("A move requires a verified destination before completion".into());
        }
        self.record["result"] = result.clone();
        self.persist()?;
        Ok(result)
    }

    pub(super) fn message_id(&self) -> String {
        self.record["messageId"].as_str().unwrap().to_owned()
    }

    pub(super) fn replay(
        &mut self,
        s: &mut Session,
        destination: &str,
    ) -> Result<Option<Value>, String> {
        if !self.existing {
            return Ok(None);
        }
        let action = self.record["scope"]["action"]
            .as_str()
            .unwrap_or_default()
            .to_owned();
        if let Some(result) = self.record.get("result") {
            if action != "move" {
                return Ok(Some(result.clone()));
            }
            let source: MailRef = serde_json::from_value(self.record["scope"]["reference"].clone())
                .map_err(|_| "Invalid saved move reference")?;
            if result["moved"] == true {
                if let Ok(reference) =
                    serde_json::from_value::<MailRef>(result["reference"].clone())
                {
                    if reference.folder == destination
                        && reference.validity > 0
                        && reference.uid > 0
                        && reference.message_id == source.message_id
                    {
                        if self.record["verifiedMove"] == true {
                            return Ok(Some(result.clone()));
                        }
                        if verify_destination(s, &reference, &source).is_ok() {
                            self.record["verifiedMove"] = json!(true);
                            let result =
                                self.finish(json!({"moved":true,"reference":reference}))?;
                            self.clear_move_marker(s, &reference);
                            return Ok(Some(result));
                        }
                    }
                }
            }
            // Previous versions could persist moved:true with no exact mapping.
            // Remove that false completion before attempting marker reconciliation.
            self.record.as_object_mut().unwrap().remove("result");
            self.persist()?;
        }
        if action == "move" {
            let source: MailRef = serde_json::from_value(self.record["scope"]["reference"].clone())
                .map_err(|_| "Invalid saved move reference")?;
            if let Some(reference) = self.reconcile_move(s, &source, destination)? {
                self.record["verifiedMove"] = json!(true);
                let result = self.finish(json!({"moved":true,"reference":reference}))?;
                self.clear_move_marker(s, &reference);
                return Ok(Some(result));
            }
        }
        // A random Message-ID generated before append identifies our own saved
        // draft/note. Search matches substrings, so confirm the exact header.
        if matches!(action.as_str(), "draft" | "note") {
            let id = self.message_id();
            let validity = select(s, destination, None)?;
            let matches = s
                .uid_search(format!("UNDELETED HEADER Message-ID {}", quote(&id)?))
                .map_err(|_| "Cannot inspect previous email append")?;
            let mut confirmed = Vec::new();
            for uid in matches {
                let rows = s
                    .uid_fetch(uid.to_string(), "(UID BODY.PEEK[HEADER])")
                    .map_err(|_| "Cannot inspect append receipt headers")?;
                let row = rows
                    .iter()
                    .find(|row| row.uid == Some(uid))
                    .ok_or("Append receipt changed during inspection")?;
                let (headers, _) = mailparse::parse_headers(
                    row.header().ok_or("Append receipt header unavailable")?,
                )
                .map_err(|_| "Invalid append receipt headers")?;
                if headers.get_first_value("Message-ID").as_deref() == Some(id.as_str()) {
                    confirmed.push(MailRef {
                        folder: destination.into(),
                        validity,
                        uid,
                        message_id: id.clone(),
                    });
                }
            }
            if confirmed.len() == 1 {
                return self
                    .finish(json!({"saved":action,"sent":false,"reference":confirmed[0]}))
                    .map(Some);
            }
        }
        Err("Previous email operation has an uncertain outcome. Inspect the mailbox before retrying; this operation will not be repeated.".into())
    }
}

fn verify_destination(
    s: &mut Session,
    reference: &MailRef,
    source: &MailRef,
) -> Result<(), String> {
    if reference.uid == 0
        || reference.validity == 0
        || message_header(s, reference)?.reference.message_id != source.message_id
    {
        return Err(
            "Move destination identity could not be verified. Inspect the mailbox before retrying."
                .into(),
        );
    }
    Ok(())
}

/// Parse an exact single-message COPYUID mapping. The IMAP client exposes
/// untagged responses; tagged-only mappings may be unavailable.
pub(super) fn moved_reference(
    response: &[u8],
    source: &MailRef,
    destination: &str,
) -> Option<MailRef> {
    let response = std::str::from_utf8(response).ok()?;
    let mut mapping: Option<MailRef> = None;
    for line in response.lines() {
        let upper = line.to_ascii_uppercase();
        let Some(start) = upper.find(" OK [COPYUID ") else {
            continue;
        };
        let end = upper[start..].find(']')? + start;
        let fields: Vec<_> = line[start + " OK [COPYUID ".len()..end]
            .split_whitespace()
            .collect();
        if fields.len() == 3 && fields[1].parse::<u32>().ok() == Some(source.uid) {
            let validity = fields[0].parse().ok()?;
            let uid = fields[2].parse().ok()?;
            if validity > 0 && uid > 0 {
                let reference = MailRef {
                    folder: destination.into(),
                    validity,
                    uid,
                    message_id: source.message_id.clone(),
                };
                if mapping
                    .as_ref()
                    .is_some_and(|old| identity(old) != identity(&reference))
                {
                    return None;
                }
                mapping = Some(reference);
            }
        }
    }
    mapping
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn copyuid_requires_exact_source_and_destination_uid() {
        let source = MailRef {
            uid: 9,
            validity: 2,
            folder: "INBOX".into(),
            message_id: "duplicate".into(),
        };
        let moved = moved_reference(
            b"* OK [COPYUID 7 9 82] Moved\r\na OK done\r\n",
            &source,
            "Processed",
        )
        .unwrap();
        assert_eq!((moved.validity, moved.uid), (7, 82));
        assert!(moved_reference(b"a OK [COPYUID 7 8 82] done", &source, "Processed").is_none());
    }
}
