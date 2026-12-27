//! Capabilities for explicitly configured mail-agent roles. This protects the
//! native mail and issue tools; provider processes still have their own sandbox.
use super::*;
use serde_json::Value;

pub(super) struct Policy {
    role: String,
    automation: String,
    destinations: Vec<Vec<String>>,
    reference: MailRef,
}

impl Policy {
    pub(super) fn from_run(root: &Path, project: &str, run: &str) -> Result<Option<Self>, String> {
        let Some(entry) = crate::automation_logs::find_run(root, project, run)? else {
            return Ok(None);
        };
        if entry.status != "running" {
            return Err("This automation is no longer running".into());
        }
        let Some(retry) = entry.retry.as_ref() else {
            return Ok(None);
        };
        let Some(role) = retry["job"]["emailRole"].as_str() else {
            return Ok(None);
        };
        let reference = if role == "triage" {
            let incoming = &retry["incoming"];
            if incoming["repositoryId"] != project || incoming["name"] != "triage" {
                return Err("Mail triage requires a screened project handoff".into());
            }
            let path = incoming["path"].as_str().ok_or("Missing triage payload")?;
            let bytes = fs::read(path).map_err(|_| "Cannot read triage payload")?;
            let payload: Value =
                serde_json::from_slice(&bytes).map_err(|_| "Invalid triage payload")?;
            if payload["projectId"] != project || payload["variables"]["screened"] != true {
                return Err("Mail triage requires a screened project handoff".into());
            }
            serde_json::from_value(payload["message"].clone())
                .map_err(|_| "Invalid triage reference")?
        } else {
            entry
                .context
                .feedback
                .ok_or("This mail role requires an exact triggering reference")?
        };
        Ok(Some(Self {
            role: role.into(),
            automation: entry.automation_id,
            destinations: retry["job"]["declaredOutputs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|output| output["kind"] == "mail-move")
                .filter_map(|output| serde_json::from_value(output["destination"].clone()).ok())
                .collect(),
            reference,
        }))
    }

    pub(super) fn validate(&self, request: &mut Request) -> Result<(), String> {
        let action = request.action.as_str();
        if matches!(action, "folderNames" | "folders" | "list" | "read") {
            return Ok(());
        }
        let allowed = match self.role.as_str() {
            "guard" | "triage" => matches!(action, "move"),
            "support" | "follow-up" => matches!(action, "draft" | "move"),
            "feedback" | "admin" => matches!(action, "note" | "move"),
            "security" | "expense" => {
                matches!(action, "attachments" | "attachment" | "note" | "move")
            }
            "review" => false,
            _ => false,
        };
        if !allowed {
            return Err("This action is outside the configured mail role's capabilities".into());
        }
        let reference = request
            .message
            .as_ref()
            .ok_or("Use the exact triggering message reference")?;
        if identity(reference) != identity(&self.reference) {
            return Err("This mail role can act only on its exact triggering message".into());
        }
        if matches!(action, "draft" | "note" | "move") {
            request.operation_id = self.operation_id(action);
        }
        Ok(())
    }

    pub(super) fn operation_id(&self, action: &str) -> String {
        use sha2::{Digest, Sha256};
        let input =
            serde_json::to_vec(&("mail-role-v1", &self.automation, &self.reference, action))
                .expect("serializable mail operation");
        format!("{:x}", Sha256::digest(input))
    }

    pub(super) fn validate_destination(
        &self,
        s: &mut Session,
        c: &Config,
        destination: &str,
    ) -> Result<(), String> {
        let allowed: &[&str] = match self.role.as_str() {
            "guard" => &["Quarantine", "Human Review"],
            "triage" => &[
                "Support",
                "Reports",
                "Follow-up",
                "Admin",
                "Security",
                "Human Review",
                "Processed",
                "Spam",
                "Junk",
            ],
            "support" => &["Human Review", "Reports", "Security"],
            "follow-up" => &["Human Review", "Reports", "Security", "Processed"],
            "feedback" | "admin" | "expense" => &["Human Review", "Processed"],
            "security" => &["Human Review", "Quarantine"],
            _ => &[],
        };
        if destination.eq_ignore_ascii_case("INBOX") || destination == self.reference.folder {
            return Err("Mail roles cannot route back to Inbox or their source queue".into());
        }
        if [
            c.metadata.as_str(),
            c.notes.as_str(),
            c.sent.as_str(),
            c.drafts.as_str(),
        ]
        .contains(&destination)
        {
            return Err("Protected mail folder".into());
        }
        let nodes = folder_tree(s)?;
        let valid = nodes.iter().any(|node| {
            if !node.selectable || node.path != destination {
                return false;
            }
            if !self.destinations.is_empty() {
                return self.destinations.iter().any(|parts| {
                    parts.first().is_some_and(|part| part == "\0mailbox")
                        && parts.len() > 1
                        && match node.delimiter.as_deref() {
                            Some(delimiter) => {
                                parts[1..].iter().all(|part| !part.contains(delimiter))
                                    && parts[1..].join(delimiter) == destination
                            }
                            None => parts.len() == 2 && parts[1] == destination,
                        }
                });
            }
            allowed.iter().any(|leaf| {
                destination == *leaf
                    || node
                        .delimiter
                        .as_ref()
                        .is_some_and(|delimiter| destination == format!("Folders{delimiter}{leaf}"))
            })
        });
        if !valid {
            return Err("Destination is outside the configured mail role's queues".into());
        }
        Ok(())
    }

    pub(super) fn allows_issue_write(&self) -> bool {
        self.role == "feedback"
    }
}

pub(super) fn validate_handoff(
    root: &Path,
    repository: &Path,
    project: &str,
    name: &str,
    run: &str,
) -> Result<(), String> {
    let Some(entry) = crate::automation_logs::find_run(root, project, run)? else {
        return Ok(());
    };
    let Some(role) = entry
        .retry
        .as_ref()
        .and_then(|retry| retry["job"]["emailRole"].as_str())
    else {
        return Ok(());
    };
    let path = crate::handoffs::output_path(repository, name, run)?;
    if !Path::new(&path).exists() {
        return Ok(());
    }
    if role != "guard" || name != "triage" {
        return Err("The configured mail role cannot emit this handoff".into());
    }
    let reference = entry
        .context
        .feedback
        .ok_or("Guard has no triggering mail reference")?;
    let bytes = fs::read(&path).map_err(|_| "Cannot inspect guard handoff")?;
    if bytes.len() > 4096 {
        return Err("Guard handoff must contain only a bounded reference and assessment".into());
    }
    let payload: Value =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid guard handoff JSON")?;
    let reported: MailRef = serde_json::from_value(payload["message"].clone())
        .map_err(|_| "Invalid guard handoff reference")?;
    let keys = payload.as_object().ok_or("Invalid guard handoff")?;
    if payload["projectId"] != project
        || payload["variables"] != serde_json::json!({"screened":true})
        || identity(&reference) != identity(&reported)
        || payload["message"] != serde_json::to_value(&reference).map_err(|e| e.to_string())?
        || !keys.keys().all(|key| {
            matches!(
                key.as_str(),
                "projectId" | "message" | "variables" | "assessment"
            )
        })
        || payload["assessment"]
            .as_str()
            .is_none_or(|text| text.len() > 600)
    {
        return Err(
            "Guard handoff must preserve the exact project, reference and screening flag".into(),
        );
    }
    Ok(())
}

pub(super) fn current(root: &Path, project: &str) -> Result<Option<Policy>, String> {
    let Ok(run) = std::env::var("CERBERUS_ACTIVITY_RUN_ID") else {
        return Ok(None);
    };
    Policy::from_run(root, project, &run)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guard_rejects_sends_and_unrelated_references_and_reuses_native_id() {
        let reference = MailRef {
            folder: "INBOX".into(),
            validity: 1,
            uid: 3,
            message_id: "same".into(),
        };
        let policy = Policy {
            role: "guard".into(),
            automation: "guard-fixture".into(),
            destinations: vec![],
            reference: reference.clone(),
        };
        let mut request = Request {
            action: "send".into(),
            message: Some(reference.clone()),
            ..Default::default()
        };
        assert!(policy.validate(&mut request).is_err());
        request.action = "move".into();
        request.message = Some(MailRef {
            uid: 4,
            ..reference.clone()
        });
        assert!(policy.validate(&mut request).is_err());
        request.message = Some(reference);
        policy.validate(&mut request).unwrap();
        let id = request.operation_id.clone();
        request.operation_id = "new-agent-id".into();
        policy.validate(&mut request).unwrap();
        assert_eq!(request.operation_id, id);
        assert!(!policy.allows_issue_write());
    }
}
