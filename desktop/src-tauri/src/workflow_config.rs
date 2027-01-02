//! Editable proposals, kept separate from active configuration until reviewed in-app.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::Path;
fn write(path: &Path, text: &str) -> Result<(), String> {
    use std::io::Write;
    let mut file =
        tempfile::NamedTempFile::new_in(path.parent().ok_or("Missing configuration directory")?)
            .map_err(|e| e.to_string())?;
    file.write_all(text.as_bytes()).map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub path: String,
    pub current: Value,
    pub draft: String,
    pub guide: String,
    pub schema: Value,
    pub validation_errors: Vec<String>,
}
pub fn sync(root: &Path, automations: Value, catalog: Value) -> Result<Workspace, String> {
    let rows = automations
        .as_array()
        .ok_or("Expected an automation array")?;
    let version = if rows.iter().any(|row| row.get("emailState").is_some() || row.get("emailRole").is_some() || row.get("nativeMailMove").is_some()) {
        5
    } else if rows
        .iter()
        .any(|row| row["gitAction"] == "deliver" || row.get("deliveryMerge").is_some())
    {
        4
    } else if rows.iter().any(|row| {
        row["declaredOutputs"]
            .as_array()
            .is_some_and(|outputs| outputs.iter().any(|output| output["kind"] == "mail-move"))
    }) {
        3
    } else if rows.iter().any(|row| row.get("declaredOutputs").is_some()) {
        2
    } else {
        1
    };
    let dir = root.join("automation-config");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let current_path = dir.join("current.json");
    let draft_path = dir.join("workflows.json");
    let old = std::fs::read_to_string(&current_path).ok();
    let previous: Option<Value> = old.as_deref().and_then(|s| serde_json::from_str(s).ok());
    let current = if previous
        .as_ref()
        .is_some_and(|v| v["automations"] == automations && v["schemaVersion"] == version)
    {
        previous.unwrap()
    } else {
        json!({"schemaVersion":version,"revision":uuid::Uuid::new_v4().to_string(),"automations":automations})
    };
    let text = serde_json::to_string_pretty(&current).map_err(|e| e.to_string())?;
    // Mirror UI changes only while the proposal is untouched. Preserve external edits.
    let draft = std::fs::read_to_string(&draft_path).ok();
    if draft.is_none() || draft.as_deref() == old.as_deref() {
        write(&draft_path, &text)?;
    }
    if let Some(previous) = std::fs::read_to_string(&current_path)
        .ok()
        .filter(|old| old != &text)
    {
        let backups = root.join("automation-config/backups");
        std::fs::create_dir_all(&backups).map_err(|e| e.to_string())?;
        write(
            &backups.join(format!("{}.json", uuid::Uuid::new_v4())),
            &previous,
        )?;
    }
    write(&current_path, &text)?;
    write(
        &dir.join("catalog.json"),
        &serde_json::to_string_pretty(&catalog).map_err(|e| e.to_string())?,
    )?;
    write(
        &dir.join("README.md"),
        include_str!("../../docs/automation-config.md"),
    )?;
    write(
        &dir.join("schema.json"),
        include_str!("../../docs/automation-config.schema.json"),
    )?;
    write(
        &dir.join("handoffs.md"),
        include_str!("../../docs/handoffs.md"),
    )?;
    write(
        &dir.join("persistent-agents.md"),
        include_str!("../../docs/persistent-agents.md"),
    )?;
    // Bound snapshot history to the latest twenty revisions.
    if let Ok(entries) = std::fs::read_dir(dir.join("backups")) {
        let mut entries = entries
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .collect::<Vec<_>>();
        entries.sort_by_key(|e| e.metadata().and_then(|m| m.modified()).ok());
        let excess = entries.len().saturating_sub(20);
        for entry in entries.into_iter().take(excess) {
            let _ = std::fs::remove_file(entry.path());
        }
    }
    read(root)
}
fn delivery_definition_errors(current: &Value) -> Vec<String> {
    let Some(rows) = current["automations"].as_array() else {
        return Vec::new();
    };
    let has_handoff = |row: &Value| {
        row["conditionSets"].as_array().is_some_and(|sets| {
            sets.iter().any(|set| {
                set.as_array()
                    .is_some_and(|conditions| conditions.iter().any(|value| value == "handoff"))
            })
        }) || row["conditions"]
            .as_array()
            .is_some_and(|conditions| conditions.iter().any(|value| value == "handoff"))
    };
    let mut errors = Vec::new();
    for row in rows.iter().filter(|row| row["gitAction"] == "deliver") {
        let title = row["title"].as_str().unwrap_or("Delivery");
        let valid = row["emitsHandoffs"].as_array().is_some_and(|items| {
            items.iter().any(|item| item == "(delivery-fallback)")
                && items.iter().all(|item| {
                    matches!(
                        item.as_str(),
                        Some("(delivery-fallback)" | "(release-ready)")
                    )
                })
        });
        if !valid {
            errors.push(format!("{title}: Add the conditional delivery-fallback output and repair unsupported Delivery outputs."));
            continue;
        }
        if !row["emitsHandoffs"]
            .as_array()
            .is_some_and(|items| items.iter().any(|item| item == "(release-ready)"))
        {
            continue;
        }
        let matching = rows.iter().filter(|candidate| {
            candidate["id"] != row["id"]
                && candidate["scope"] != "app"
                && (row["enabled"] != true || candidate["enabled"] == true)
                && candidate["handoffName"] == "release-ready"
                && has_handoff(candidate)
                && candidate["handoffVariables"]
                    .as_array()
                    .is_some_and(|flags| {
                        ["release", "releaseReady"]
                            .iter()
                            .all(|name| flags.iter().any(|flag| flag == *name))
                    })
        });
        let covered = if row["includeFutureRepositories"] == true {
            matching
                .clone()
                .any(|candidate| candidate["includeFutureRepositories"] == true)
        } else {
            row["repositoryIds"].as_array().is_some_and(|projects| {
                projects.iter().all(|project| {
                    matching.clone().any(|candidate| {
                        candidate["includeFutureRepositories"] == true
                            || candidate["repositoryIds"]
                                .as_array()
                                .is_some_and(|ids| ids.contains(project))
                    })
                })
            })
        };
        if !covered {
            errors.push(format!("{title}: Configure release-ready subscribers requiring release and releaseReady for every Delivery project."));
        }
    }
    errors
}
pub fn read(root: &Path) -> Result<Workspace, String> {
    let dir = root.join("automation-config");
    let current = serde_json::from_str(
        &std::fs::read_to_string(dir.join("current.json")).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let path = dir.join("workflows.json");
    if std::fs::metadata(&path).map_err(|e| e.to_string())?.len() > 8 * 1024 * 1024 {
        return Err("Workflow proposals must be at most 8 MiB".into());
    }
    let draft = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
    let validation_errors = delivery_definition_errors(&current);
    Ok(Workspace {
        validation_errors,
        path: dir.to_string_lossy().into_owned(),
        current,
        draft,
        guide: format!(
            "{}\n\n{}\n\n{}",
            include_str!("../../docs/automation-config.md"),
            include_str!("../../docs/handoffs.md"),
            include_str!("../../docs/persistent-agents.md")
        ),
        schema: serde_json::from_str(include_str!("../../docs/automation-config.schema.json"))
            .map_err(|e| e.to_string())?,
    })
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn native_release_subscription_covers_enabled_delivery_projects() {
        let root = tempfile::tempdir().unwrap();
        let delivery = json!({"id":"delivery","title":"Delivery","gitAction":"deliver","enabled":true,"repositoryIds":["p"],"emitsHandoffs":["(delivery-fallback)","(release-ready)"]});
        let mut subscriber = json!({"id":"publisher","enabled":false,"repositoryIds":["p"],"conditions":["handoff"],"handoffName":"release-ready","handoffVariables":["release","releaseReady"]});
        assert_eq!(
            sync(root.path(), json!([delivery, subscriber]), json!({}))
                .unwrap()
                .validation_errors
                .len(),
            1
        );
        subscriber["enabled"] = true.into();
        assert!(sync(root.path(), json!([delivery, subscriber]), json!({}))
            .unwrap()
            .validation_errors
            .is_empty());
    }
    #[test]
    fn legacy_delivery_config_reports_repair_without_discarding_definition() {
        let root = tempfile::tempdir().unwrap();
        let invalid =
            json!([{"id":"delivery","gitAction":"deliver","title":"Delivery","enabled":true}]);
        let workspace = sync(root.path(), invalid.clone(), json!({})).unwrap();
        assert_eq!(workspace.current["automations"], invalid);
        assert_eq!(workspace.current["schemaVersion"], 4);
        assert_eq!(workspace.validation_errors.len(), 1);
        let corrected = json!([{"id":"delivery","gitAction":"deliver","title":"Delivery","enabled":true,"emitsHandoffs":["(delivery-fallback)"]}]);
        let workspace = sync(root.path(), corrected.clone(), json!({})).unwrap();
        assert_eq!(workspace.current["automations"], corrected);
        assert!(workspace.validation_errors.is_empty());
    }
    #[test]
    fn submitted_update_is_distinct_from_the_editable_draft() {
        let dir = tempfile::tempdir().unwrap();
        sync(dir.path(), json!([]), json!({})).unwrap();
        assert_eq!(pending_update(dir.path()).unwrap(), None);
        let workspace = dir.path().join("automation-config");
        let submitted = r#"{"id":"request","apply":true}"#;
        write(&workspace.join("apply-request.json"), submitted).unwrap();
        assert_eq!(
            pending_update(dir.path()).unwrap().as_deref(),
            Some(submitted)
        );
        assert!(acknowledge_update(dir.path(), "different request", None).is_err());
        acknowledge_update(dir.path(), submitted, None).unwrap();
        let receipt: Value = serde_json::from_str(
            &std::fs::read_to_string(workspace.join("apply-result.json")).unwrap(),
        )
        .unwrap();
        assert_eq!(receipt["applied"], true);
        assert_eq!(receipt["requestId"], "request");
        assert_eq!(pending_update(dir.path()).unwrap(), None);
        assert!(workspace.join("workflows.json").exists());
        // The README links to these guides, so they must sit beside it.
        assert!(workspace.join("handoffs.md").exists() && workspace.join("persistent-agents.md").exists());
    }

    #[test]
    fn preserves_external_edits_and_advances_revision() {
        let dir = tempfile::tempdir().unwrap();
        let a = sync(dir.path(), json!([]), json!({})).unwrap();
        std::fs::write(
            dir.path().join("automation-config/workflows.json"),
            "external edits",
        )
        .unwrap();
        let b = sync(dir.path(), json!([{"id":"new"}]), json!({})).unwrap();
        assert_ne!(a.current["revision"], b.current["revision"]);
        assert_eq!(b.draft, "external edits");
        assert_eq!(b.current["automations"], json!([{"id":"new"}]));
    }
    #[test]
    fn stable_revision_and_bounded_backups() {
        let dir = tempfile::tempdir().unwrap();
        let a = sync(dir.path(), json!([]), json!({})).unwrap();
        let b = sync(dir.path(), json!([]), json!({})).unwrap();
        assert_eq!(a.current["revision"], b.current["revision"]);
        for n in 0..24 {
            sync(dir.path(), json!([{"id":n}]), json!({})).unwrap();
        }
        assert_eq!(
            std::fs::read_dir(dir.path().join("automation-config/backups"))
                .unwrap()
                .count(),
            20
        );
    }
    #[test]
    fn exports_version_two_only_while_commit_declarations_exist() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = json!([{"id":"job","emitsHandoffs":["(Review)"]}]);
        assert_eq!(
            sync(dir.path(), legacy.clone(), json!({})).unwrap().current["schemaVersion"],
            1
        );
        let rows = json!([{"id":"job","emitsHandoffs":["(Review)"],"declaredOutputs":[{"kind":"commit"}]}]);
        let declared = sync(dir.path(), rows.clone(), json!({})).unwrap();
        assert_eq!(declared.current["schemaVersion"], 2);
        assert_eq!(declared.current["automations"], rows);
        assert_eq!(
            serde_json::from_str::<Value>(&declared.draft).unwrap(),
            declared.current
        );
        assert_eq!(
            sync(dir.path(), rows, json!({})).unwrap().current,
            declared.current
        );
        assert_eq!(
            sync(dir.path(), legacy, json!({})).unwrap().current["schemaVersion"],
            1
        );
    }
    #[test]
    fn mail_moves_require_version_three_without_rewriting_other_outputs() {
        let dir = tempfile::tempdir().unwrap();
        let rows = json!([{"id":"job","emitsHandoffs":["(Review)"],"declaredOutputs":[
            {"kind":"commit"},{"kind":"mail-move","destination":["\u{0}mailbox","INBOX"]}]}]);
        let workspace = sync(dir.path(), rows.clone(), json!({})).unwrap();
        assert_eq!(workspace.current["schemaVersion"], 3);
        assert_eq!(workspace.current["automations"], rows);
        assert_eq!(read(dir.path()).unwrap().current, workspace.current);
    }
    #[test]
    fn oversized_proposal_is_rejected_without_replacing_it() {
        let dir = tempfile::tempdir().unwrap();
        sync(dir.path(), json!([]), json!({})).unwrap();
        let path = dir.path().join("automation-config/workflows.json");
        std::fs::OpenOptions::new()
            .write(true)
            .open(&path)
            .unwrap()
            .set_len(8 * 1024 * 1024 + 1)
            .unwrap();
        assert!(read(dir.path()).is_err());
        assert_eq!(std::fs::metadata(path).unwrap().len(), 8 * 1024 * 1024 + 1);
    }
    #[test]
    fn untouched_proposal_tracks_configuration() {
        let dir = tempfile::tempdir().unwrap();
        sync(dir.path(), json!([]), json!({})).unwrap();
        let b = sync(dir.path(), json!([{"id":"new"}]), json!({})).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&b.draft).unwrap(), b.current);
    }
}

/// Explicitly submitted changes are distinct from the editable workflow draft.
pub fn pending_update(root: &Path) -> Result<Option<String>, String> {
    let path = root.join("automation-config/apply-request.json");
    let metadata = match std::fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if !metadata.is_file() || metadata.len() > 8 * 1024 * 1024 {
        return Err(
            "The submitted workflow update must be a regular JSON file of at most 8 MiB.".into(),
        );
    }
    std::fs::read_to_string(path)
        .map(Some)
        .map_err(|error| error.to_string())
}

pub fn acknowledge_update(
    root: &Path,
    submitted: &str,
    error: Option<String>,
) -> Result<(), String> {
    if pending_update(root)?.as_deref() != Some(submitted) {
        return Err("The submitted workflow update changed before acknowledgement.".into());
    }
    let workspace = root.join("automation-config");
    let applied = error.is_none();
    let receipts = workspace.join("updates");
    std::fs::create_dir_all(&receipts).map_err(|error| error.to_string())?;
    let request_id = serde_json::from_str::<Value>(submitted)
        .ok()
        .and_then(|request| request["id"].as_str().map(str::to_owned));
    let outcome = json!({"requestId":request_id,"applied":applied,"error":error});
    write(&workspace.join("apply-result.json"), &outcome.to_string())?;
    std::fs::rename(
        workspace.join("apply-request.json"),
        receipts.join(format!("{}.json", uuid::Uuid::new_v4())),
    )
    .map_err(|error| error.to_string())
}
