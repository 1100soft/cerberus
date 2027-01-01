//! Capabilities for explicitly configured mail-agent roles. This protects the
//! native mail and issue tools; provider processes still have their own sandbox.
use super::*;
use serde_json::Value;

/// Applies to both CLI aliases before resolving any run-specific role.
pub(super) fn validate_cli_action(action: &str, read_only: bool) -> Result<(), String> {
    if read_only && !matches!(
        action,
        "folders" | "folderNames" | "folderTree" | "folderStatus" | "list" | "read" | "related" | "attachments" | "attachment"
    ) {
        return Err("Analyze mode permits only reading email; use an edit automation for mailbox changes.".into());
    }
    if matches!(
        action,
        "ack" | "handled" | "poll" | "nativeMove" | "screenedRoute" | "verifyRoleEffects" | "test" | "status"
    ) {
        return Err("This operation is reserved for the automation scheduler".into());
    }
    Ok(())
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ScreenedRoute {
    pub(super) destination: String,
    pub(super) recipient: String,
    pub(super) priority: Option<u32>,
    pub(super) expected_state: String,
    pub(super) eligible: bool,
}
pub(super) struct Policy {
    role: String,
    automation: String,
    destinations: Vec<Vec<String>>,
    reference: MailRef,
    screened_routes: Vec<ScreenedRoute>,
}

impl Policy {
    pub(super) fn from_run(root: &Path, project: &str, run: &str) -> Result<Option<Self>, String> {
        let Some(entry) = crate::automation_logs::find_run(root, project, run)? else {
            return Ok(None);
        };
        let Some(retry) = entry.retry.as_ref() else {
            return Ok(None);
        };
        let Some(role) = retry["job"]["emailRole"].as_str() else {
            return Ok(None);
        };
        if entry.status != "running" {
            return Err("This mail automation is no longer running".into());
        }
        if !matches!(
            role,
            "guard"
                | "triage"
                | "support"
                | "follow-up"
                | "feedback"
                | "admin"
                | "security"
                | "expense"
                | "review"
        ) {
            return Err("Invalid mail role in active run".into());
        }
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
        folder(&reference.folder)?;
        if role == "expense" && reference.folder.eq_ignore_ascii_case("INBOX") {
            return Err("Expense roles require a screened queue outside Inbox".into());
        }
        if reference.uid == 0 || reference.validity == 0 {
            return Err("Invalid triggering message reference".into());
        }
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
            screened_routes: retry
                .get("screenedRoutes")
                .map(|value| {
                    serde_json::from_value(value.clone())
                        .map_err(|_| "Invalid screened routing snapshot")
                })
                .transpose()?
                .unwrap_or_default(),
        }))
    }

    pub(super) fn validate(&self, request: &mut Request) -> Result<(), String> {
        let action = request.action.as_str();
        if matches!(action, "folderNames" | "folders") {
            return Ok(());
        }
        if action == "related" && self.role == "guard" {
            return Err("Guard may read only its triggering message".into());
        }
        let allowed = matches!(action, "read" | "related")
            || match self.role.as_str() {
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

    pub(super) fn screened_route(
        &self,
        root: &Path,
        project: &str,
        s: &mut Session,
        c: &Config,
    ) -> Result<Value, String> {
        if self.role != "triage" {
            return Err("Screened routing requires the Triage role".into());
        }
        let operation = self.operation_id("screened-expense-move");
        let saved = Effect::saved_route(root, project, &operation)?;
        let replaying = saved.is_some();
        let selected = if let Some((destination, state)) = saved {
            if !self.screened_routes.iter().any(|route| {
                route.eligible && route.destination == destination && route.expected_state == state
            }) {
                return Err(
                    "Saved screened route is outside the original configured routing snapshot"
                        .into(),
                );
            }
            Some((destination, state))
        } else {
            let mail = message_header_with_flags(s, &self.reference)?;
            select_screened_route(&self.screened_routes, &mail)
                .map(|route| (route.destination.clone(), route.expected_state.clone()))
        };
        let Some((destination, expected_state)) = selected else {
            return Ok(serde_json::json!({"matched":false}));
        };
        let request = Request {
            scope: project.into(),
            action: "move".into(),
            message: Some(self.reference.clone()),
            operation_id: operation,
            destination,
            expected_state,
            ..Default::default()
        };
        if !replaying {
            self.validate_destination_inner(s, c, &request.destination, true)?;
        }
        let result = effects::move_message(s, c, root, &request, None)?;
        Ok(serde_json::json!({"matched":true,"effect":result}))
    }

    pub(super) fn validate_destination(
        &self,
        s: &mut Session,
        c: &Config,
        destination: &str,
    ) -> Result<(), String> {
        self.validate_destination_inner(s, c, destination, false)
    }
    fn validate_destination_inner(
        &self,
        s: &mut Session,
        c: &Config,
        destination: &str,
        screened: bool,
    ) -> Result<(), String> {
        if !screened
            && self
                .screened_routes
                .iter()
                .any(|route| route.destination == destination)
        {
            return Err(
                "This queue is reserved for the configured screened recipient route".into(),
            );
        }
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

    pub(super) fn verify_effects(&self, root: &Path, project: &str) -> Result<bool, String> {
        let mut moved = false;
        for action in ["draft", "note", "move"] {
            let confirmed =
                Effect::verify_result(root, project, &self.operation_id(action), action)?;
            if action == "move" {
                moved = confirmed;
            }
        }
        Ok(moved)
    }

    pub(super) fn allows_issue_write(&self) -> bool {
        self.role == "feedback"
    }
}

fn select_screened_route<'a>(
    routes: &'a [ScreenedRoute],
    mail: &Mail,
) -> Option<&'a ScreenedRoute> {
    let matches: Vec<_> = routes
        .iter()
        .filter(|route| {
            route.eligible
                && !route.recipient.is_empty()
                && mail
                    .recipients
                    .iter()
                    .any(|address| address.eq_ignore_ascii_case(&route.recipient))
                && match route.expected_state.as_str() {
                    "" => true,
                    "read" => mail.read,
                    "unread" => !mail.read,
                    "starred" => mail.starred,
                    "unstarred" => !mail.starred,
                    _ => false,
                }
        })
        .collect();
    if matches
        .iter()
        .map(|route| route.recipient.to_lowercase())
        .collect::<std::collections::HashSet<_>>()
        .len()
        != 1
    {
        return None;
    }
    let priority = matches
        .iter()
        .map(|route| route.priority.unwrap_or(u32::MAX))
        .min()?;
    let mut winners = matches
        .into_iter()
        .filter(|route| route.priority.unwrap_or(u32::MAX) == priority);
    let first = winners.next()?;
    if winners.any(|route| route.destination != first.destination) {
        return None;
    }
    Some(first)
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
    let policy =
        Policy::from_run(root, project, run)?.ok_or("Active guard snapshot unavailable")?;
    if policy.verify_effects(root, project)? {
        return Err("A moved message cannot emit a screened Inbox handoff".into());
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
    let bound = std::env::var("CERBERUS_EMAIL_ROLE_RUN").ok();
    let run = std::env::var("CERBERUS_ACTIVITY_RUN_ID").ok();
    resolve_scope(root, project, run.as_deref(), bound.as_deref())
}
pub(super) fn resolve_scope(
    root: &Path,
    project: &str,
    run: Option<&str>,
    bound: Option<&str>,
) -> Result<Option<Policy>, String> {
    if let Some(bound) = bound {
        let (expected_project, expected_run, expected_role): (String, String, String) =
            serde_json::from_str(bound).map_err(|_| "Invalid mail role binding")?;
        if expected_project != project || run != Some(expected_run.as_str()) {
            return Err("Mail role run or project scope changed".into());
        }
        let policy = Policy::from_run(root, project, &expected_run)?
            .ok_or("Active mail role snapshot is unavailable")?;
        if policy.role != expected_role {
            return Err("Active mail role changed".into());
        }
        return Ok(Some(policy));
    }
    let Some(run) = run else { return Ok(None) };
    Policy::from_run(root, project, run)
}

pub(super) fn binding(root: &Path, project: &str, run: &str) -> Result<Option<String>, String> {
    Policy::from_run(root, project, run)?
        .map(|policy| {
            serde_json::to_string(&(project, run, policy.role)).map_err(|e| e.to_string())
        })
        .transpose()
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
            screened_routes: vec![],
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
        request.action = "read".into();
        request.message = Some(MailRef {
            validity: 2,
            ..policy.reference.clone()
        });
        assert!(policy.validate(&mut request).is_err());
        request.message = Some(MailRef {
            folder: "Other".into(),
            ..policy.reference.clone()
        });
        assert!(policy.validate(&mut request).is_err());
        request.message = Some(policy.reference.clone());
        assert!(policy.validate(&mut request).is_ok());
        request.action = "list".into();
        assert!(policy.validate(&mut request).is_err());
        request.action = "related".into();
        assert!(policy.validate(&mut request).is_err());
        assert!(!policy.allows_issue_write());
    }
    #[test]
    fn screened_route_requires_claimed_recipient_state_and_project_eligibility() {
        let raw=b"Message-ID: <source@example.test>\r\nTo: expense@example.test, other@example.test\r\n\r\n";
        let mut mail = parse(raw, MailRef::default(), 0, false).unwrap();
        let expense = ScreenedRoute {
            destination: "Folders/Expense".into(),
            recipient: "expense@example.test".into(),
            priority: Some(1),
            expected_state: "unread".into(),
            eligible: true,
        };
        let mut other = expense.clone();
        other.recipient = "other@example.test".into();
        other.destination = "Other".into();
        other.eligible = false;
        assert_eq!(
            select_screened_route(&[expense.clone(), other.clone()], &mail)
                .unwrap()
                .destination,
            "Folders/Expense"
        );
        other.eligible = true;
        assert!(select_screened_route(&[expense.clone(), other], &mail).is_none());
        mail.read = true;
        assert!(select_screened_route(&[expense], &mail).is_none());
    }
}
