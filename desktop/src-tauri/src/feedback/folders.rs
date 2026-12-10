use super::*;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderNode {
    pub role: Option<String>,
    pub path: String,
    pub delimiter: Option<String>,
    pub selectable: bool,
}
pub(super) fn special_role(attributes: &[imap::types::NameAttribute<'_>]) -> Option<String> {
    for role in ["drafts", "sent"] {
        if attributes.iter().any(|a|matches!(a,imap::types::NameAttribute::Custom(value) if value.eq_ignore_ascii_case(&format!("\\{role}")))) {return Some(role.into());}
    }
    None
}
pub(super) fn resolve_special_folders(c: &mut Config, nodes: &[FolderNode]) {
    for role in ["drafts", "sent"] {
        let current = if role == "drafts" { &c.drafts } else { &c.sent };
        let found = nodes
            .iter()
            .find(|n| n.selectable && n.role.as_deref() == Some(role))
            .or_else(|| nodes.iter().find(|n| n.selectable && n.path == *current))
            .or_else(|| {
                nodes.iter().find(|n| {
                    let leaf = n
                        .path
                        .rsplit(n.delimiter.as_deref().unwrap_or("/"))
                        .next()
                        .unwrap_or("")
                        .to_lowercase();
                    n.selectable
                        && if role == "drafts" {
                            matches!(leaf.as_str(), "drafts" | "draft")
                        } else {
                            matches!(
                                leaf.as_str(),
                                "sent" | "sent items" | "sent mail" | "sent messages"
                            )
                        }
                })
            });
        if let Some(n) = found {
            if role == "drafts" {
                c.drafts = n.path.clone();
            } else {
                c.sent = n.path.clone();
            }
        }
    }
}
pub(super) fn folder_tree(s: &mut Session) -> Result<Vec<FolderNode>, String> {
    let names = s
        .list(None, Some("*"))
        .map_err(|_| "Cannot list mail folders")?;
    Ok(names
        .iter()
        .map(|name| FolderNode {
            role: special_role(name.attributes()),
            path: display_folder(name.name()),
            delimiter: name.delimiter().map(str::to_owned),
            selectable: !name
                .attributes()
                .contains(&imap::types::NameAttribute::NoSelect),
        })
        .collect())
}
pub(super) fn subscribe_folder(s: &mut Session, path: &str) -> Result<(), String> {
    s.subscribe(wire_folder(path))
        .map_err(|_| format!("The mail server could not subscribe to “{path}”."))
}

pub(super) fn sync_folder_subscriptions(s: &mut Session) -> Result<serde_json::Value, String> {
    let subscribed: std::collections::HashSet<_> = s
        .lsub(None, Some("*"))
        .map_err(|_| "Cannot read folder subscriptions from the mail server")?
        .iter()
        .map(|entry| display_folder(entry.name()))
        .collect();
    let mut added = 0;
    let mut failures = Vec::new();
    for node in folder_tree(s)? {
        if node.selectable && !subscribed.contains(&node.path) {
            match subscribe_folder(s, &node.path) {
                Ok(()) => added += 1,
                Err(error) => failures.push(error),
            }
        }
    }
    Ok(serde_json::json!({"subscribed": added, "errors": failures}))
}

pub(super) fn create_child(
    s: &mut Session,
    nodes: &[FolderNode],
    parent: &str,
    name: &str,
) -> Result<(), String> {
    folder(name)?;
    let delimiter = if parent.is_empty() {
        nodes.iter().find_map(|node| node.delimiter.as_deref())
    } else {
        nodes
            .iter()
            .find(|node| node.path == parent)
            .ok_or("Choose an existing parent folder")?
            .delimiter
            .as_deref()
    };
    if name.trim() != name
        || name.contains(['/', '\\'])
        || delimiter.is_some_and(|separator| name.contains(separator))
    {
        return Err("Enter a folder name, not a path".into());
    }
    let destination = if parent.is_empty() {
        name.to_owned()
    } else {
        format!(
            "{parent}{}{name}",
            delimiter.ok_or("This server does not support subfolders here")?
        )
    };
    folder(&destination)?;
    s.create(wire_folder(&destination))
        .map_err(|_| "Cannot create folder here. Choose another parent or check permissions.")?;
    Ok(())
}
// Discover/create folders with unsaved credentials; this never saves settings or sends mail.
pub fn setup(
    root: &Path,
    id: &str,
    c: Config,
    secret: Option<String>,
    parent: Option<String>,
    name: Option<String>,
) -> Result<Vec<FolderNode>, String> {
    setup_operation(root, id, c, secret, parent, name, None)
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct FolderOperation {
    pub operation: String,
    pub parent: String,
    pub name: Option<String>,
}
#[derive(Clone, Debug, Serialize)]
pub struct FolderChange {
    pub forward: FolderOperation,
    pub inverse: FolderOperation,
}
#[derive(Debug, Serialize)]
pub struct FolderBatch {
    pub nodes: Vec<FolderNode>,
    pub changes: Vec<FolderChange>,
    pub processed: usize,
    pub error: Option<String>,
}
pub fn setup_operation(
    root: &Path,
    id: &str,
    c: Config,
    secret: Option<String>,
    parent: Option<String>,
    name: Option<String>,
    operation: Option<String>,
) -> Result<Vec<FolderNode>, String> {
    let operations = if operation.is_some() || name.is_some() {
        vec![FolderOperation {
            operation: operation.unwrap_or_else(|| "create".into()),
            parent: parent.unwrap_or_default(),
            name,
        }]
    } else {
        vec![]
    };
    let result = setup_batch(root, id, c, secret, operations)?;
    if let Some(error) = result.error {
        return Err(error);
    }
    Ok(result.nodes)
}
pub(super) fn folder_move_destination(
    nodes: &[FolderNode],
    source: &str,
    parent: &str,
) -> Result<String, String> {
    let node = nodes
        .iter()
        .find(|n| n.path == source)
        .ok_or("Folder no longer exists")?;
    if source.eq_ignore_ascii_case("INBOX") {
        return Err("The inbox cannot be moved".into());
    }
    if parent == source
        || node
            .delimiter
            .as_deref()
            .is_some_and(|d| parent.starts_with(&format!("{source}{d}")))
    {
        return Err("A folder cannot be moved into itself or its descendants".into());
    }
    let leaf = node
        .delimiter
        .as_deref()
        .and_then(|d| source.rsplit_once(d).map(|(_, name)| name))
        .unwrap_or(source);
    let destination = if parent.is_empty() {
        leaf.into()
    } else {
        let target = nodes
            .iter()
            .find(|n| n.path == parent)
            .ok_or("Destination folder no longer exists")?;
        let delimiter = target
            .delimiter
            .as_deref()
            .ok_or("Destination does not support child folders")?;
        if leaf.contains(delimiter) {
            return Err("The destination cannot represent this folder name".into());
        }
        format!("{parent}{delimiter}{leaf}")
    };
    if destination == source {
        return Err("The folder is already in that location".into());
    }
    if nodes.iter().any(|n| n.path == destination) {
        return Err("A folder with that name already exists".into());
    }
    folder(&destination)?;
    Ok(destination)
}
fn apply_folder_operation(
    root: &Path,
    id: &str,
    c: &Config,
    s: &mut Session,
    nodes: &mut Vec<FolderNode>,
    op: &FolderOperation,
) -> Result<Option<FolderChange>, String> {
    let canonical;
    let op = if op.operation == "create"
        && op.parent.is_empty()
        && c.provider == "proton"
        && nodes.iter().any(|n| n.path == "Folders" && !n.selectable)
    {
        canonical = FolderOperation {
            parent: "Folders".into(),
            ..op.clone()
        };
        &canonical
    } else {
        op
    };
    if op.operation == "create" {
        let name = op.name.as_deref().ok_or("Enter a folder name")?;
        let delimiter = if op.parent.is_empty() {
            nodes.iter().find_map(|n| n.delimiter.clone())
        } else {
            nodes
                .iter()
                .find(|n| n.path == op.parent)
                .and_then(|n| n.delimiter.clone())
        };
        let destination = if op.parent.is_empty() {
            name.into()
        } else {
            format!(
                "{}{}{name}",
                op.parent,
                delimiter
                    .as_deref()
                    .ok_or("This server does not support subfolders here")?
            )
        };
        if nodes.iter().any(|n| n.path == destination) {
            return Ok(None);
        }
        create_child(s, nodes, &op.parent, name)?;
        nodes.push(FolderNode {
            role: None,
            path: destination.clone(),
            delimiter,
            selectable: true,
        });
        return Ok(Some(FolderChange {
            forward: op.clone(),
            inverse: FolderOperation {
                operation: "delete".into(),
                parent: destination,
                name: None,
            },
        }));
    }
    let source = Some(op.parent.as_str()).ok_or("Choose a folder")?;
    let node = nodes
        .iter()
        .find(|n| n.path == source)
        .cloned()
        .ok_or("Folder no longer exists")?;
    if source.eq_ignore_ascii_case("INBOX") {
        return Err("The inbox cannot be renamed or deleted".into());
    }
    match op.operation.as_str() {
        "rename" | "move" => {
            let destination = if op.operation == "move" {
                if [&c.drafts, &c.sent, &c.notes, &c.metadata].iter().any(|p| {
                    p.as_str() == source
                        || node
                            .delimiter
                            .as_deref()
                            .is_some_and(|d| p.starts_with(&format!("{source}{d}")))
                }) {
                    return Err("Reassign configured folders before moving this folder".into());
                }
                folder_move_destination(
                    nodes,
                    source,
                    op.name.as_deref().ok_or("Choose a destination folder")?,
                )?
            } else {
                let name = op.name.as_deref().ok_or("Enter a folder name")?;
                folder(name)?;
                if name.trim() != name
                    || name.contains(['/', '\\'])
                    || node.delimiter.as_deref().is_some_and(|d| name.contains(d))
                {
                    return Err("Enter a folder name, not a path".into());
                }
                let destination = node
                    .delimiter
                    .as_deref()
                    .and_then(|d| source.rsplit_once(d).map(|(p, _)| format!("{p}{d}{name}")))
                    .unwrap_or_else(|| name.into());
                folder(&destination)?;
                if nodes.iter().any(|n| n.path == destination) {
                    return Err("A folder with that name already exists".into());
                }
                destination
            };
            s.rename(wire_folder(source), wire_folder(&destination))
                .map_err(|_| "Cannot move or rename folder. Check mailbox permissions.")?;
        }
        "delete" => {
            let stored = config(root, id)?;
            if std::iter::once(c).chain(stored.as_ref()).any(|config| {
                [
                    &config.drafts,
                    &config.sent,
                    &config.notes,
                    &config.metadata,
                ]
                .iter()
                .any(|p| {
                    p.as_str() == source
                        || node
                            .delimiter
                            .as_deref()
                            .is_some_and(|d| p.starts_with(&format!("{source}{d}")))
                })
            }) {
                return Err(
                    "Reassign configured folders and save before deleting this folder".into(),
                );
            }
            if node.delimiter.as_deref().is_some_and(|d| {
                nodes
                    .iter()
                    .any(|n| n.path.starts_with(&format!("{source}{d}")))
            }) {
                return Err("Remove child folders first".into());
            }
            let status = s
                .examine(wire_folder(source))
                .map_err(|_| "Cannot verify that this folder is empty")?;
            if status.exists > 0 {
                return Err("Move or remove the emails before deleting this folder".into());
            }
            s.delete(wire_folder(source))
                .map_err(|_| "Cannot delete folder. Check mailbox permissions.")?;
        }
        _ => return Err("Unknown folder operation".into()),
    }

    let inverse = if matches!(op.operation.as_str(), "rename" | "move") {
        let old_name = node
            .delimiter
            .as_deref()
            .and_then(|d| source.rsplit_once(d).map(|(_, n)| n))
            .unwrap_or(source);
        let new_name = op.name.as_deref().unwrap();
        let destination = if op.operation == "move" {
            folder_move_destination(nodes, source, new_name)?
        } else {
            node.delimiter
                .as_deref()
                .and_then(|d| {
                    source
                        .rsplit_once(d)
                        .map(|(p, _)| format!("{p}{d}{new_name}"))
                })
                .unwrap_or_else(|| new_name.into())
        };
        for entry in nodes.iter_mut() {
            if entry.path == source
                || node
                    .delimiter
                    .as_deref()
                    .is_some_and(|d| entry.path.starts_with(&format!("{source}{d}")))
            {
                entry.path = format!("{destination}{}", &entry.path[source.len()..]);
            }
        }
        FolderOperation {
            operation: op.operation.clone(),
            parent: destination,
            name: Some(if op.operation == "move" {
                node.delimiter
                    .as_deref()
                    .and_then(|d| source.rsplit_once(d).map(|(p, _)| p))
                    .unwrap_or("")
                    .into()
            } else {
                old_name.into()
            }),
        }
    } else {
        nodes.retain(|entry| entry.path != source);
        let (parent, name) = node
            .delimiter
            .as_deref()
            .and_then(|d| source.rsplit_once(d))
            .unwrap_or(("", source));
        FolderOperation {
            operation: "create".into(),
            parent: parent.into(),
            name: Some(name.into()),
        }
    };
    Ok(Some(FolderChange {
        forward: op.clone(),
        inverse,
    }))
}
pub fn setup_batch(
    root: &Path,
    id: &str,
    c: Config,
    secret: Option<String>,
    operations: Vec<FolderOperation>,
) -> Result<FolderBatch, String> {
    let lock = mailbox_lock(root, id)?;
    let _guard = lock.lock().map_err(|_| "The mailbox operation queue failed inside Cerberus. Reopen the app and try again.")?;
    validate_connection(&c)?;
    let secret = match secret.filter(|s| !s.is_empty()) {
        Some(secret) => secret,
        None => {
            let old = config(root, id)?.ok_or("Enter the mailbox password")?;
            if old.username != c.username
                || old.imap_host != c.imap_host
                || old.smtp_host != c.smtp_host
            {
                return Err(
                    "Enter the new mailbox password before changing its account or servers.".into(),
                );
            }
            password(id)?
        }
    };
    // Discovery only needs a coherent credential snapshot, not exclusive access
    // for the entire network request. Mutating batches keep their lock.
    if operations.is_empty() {
        drop(_guard);
    }
    let mut session = connect(&c, &secret)?;
    let result = (|| {
        let mut nodes = folder_tree(&mut session)?;
        let confirmed_nodes = nodes.clone();
        let mut changes = Vec::new();
        let mut processed = 0;
        let mut error = None;
        for op in operations {
            match apply_folder_operation(root, id, &c, &mut session, &mut nodes, &op) {
                Ok(Some(change)) => {
                    changes.push(change);
                    processed += 1;
                }
                Ok(None) => {
                    processed += 1;
                }
                Err(reason) => {
                    error = Some(reason);
                    break;
                }
            }
        }
        if !changes.is_empty() {
            match folder_tree(&mut session) {
                Ok(actual) => {
                    let mut subscription_errors = Vec::new();
                    for change in &changes {
                        if change.forward.operation != "create" {
                            continue;
                        }
                        let created = &change.inverse.parent;
                        if actual.iter().any(|node| node.path == *created && node.selectable) {
                            if let Err(reason) = subscribe_folder(&mut session, created) {
                                subscription_errors.push(reason);
                            }
                        } else {
                            subscription_errors.push(format!(
                                "The mail server did not confirm the new folder “{created}”."
                            ));
                        }
                    }
                    if !subscription_errors.is_empty() {
                        error = Some(error.into_iter().chain(subscription_errors).collect::<Vec<_>>().join(" "));
                    }
                    nodes = actual;
                }
                Err(reason) => {
                    nodes = confirmed_nodes;
                    error = Some(format!(
                        "{} Folder refresh failed: {reason}",
                        error.unwrap_or_default()
                    ));
                }
            }
        }
        Ok(FolderBatch {
            nodes,
            changes,
            processed,
            error,
        })
    })();
    let _ = session.logout();
    result
}
pub(super) fn available_folders(s: &mut Session) -> Result<Vec<String>, String> {
    let names = s
        .list(None, Some("*"))
        .map_err(|_| "Cannot list mail folders")?;
    Ok(names
        .iter()
        .filter(|name| {
            !name
                .attributes()
                .contains(&imap::types::NameAttribute::NoSelect)
        })
        .map(|name| display_folder(name.name()))
        .collect())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FolderOverview {
    #[serde(flatten)]
    pub(super) node: FolderNode,
    pub(super) count: Option<u32>,
    pub(super) unread: Option<u32>,
    pub(super) error: Option<String>,
    pub(super) trash: bool,
}
fn folder_counts(s: &mut Session, path: &str) -> Result<(u32, u32), String> {
    // imap 2.4 routes STATUS attributes to the unsolicited channel; its returned
    // Mailbox contains SELECT fields and otherwise reports misleading zero counts.
    while s.unsolicited_responses.try_recv().is_ok() {}
    let status = s
        .status(wire_folder(path), "(MESSAGES UNSEEN)")
        .map_err(|_| "Cannot read folder counts")?;
    let (mut count, mut unread) = if let Some(unread) = status.unseen {
        (Some(status.exists), Some(unread))
    } else {
        (None, None)
    };
    while let Ok(response) = s.unsolicited_responses.try_recv() {
        if let imap::types::UnsolicitedResponse::Status {
            mailbox,
            attributes,
        } = response
        {
            if display_folder(&mailbox) == path {
                for attr in attributes {
                    match attr {
                        imap::types::StatusAttribute::Messages(value) => count = Some(value),
                        imap::types::StatusAttribute::Unseen(value) => unread = Some(value),
                        _ => {}
                    }
                }
            }
        }
    }
    Ok((
        count.ok_or("Server omitted folder total")?,
        unread.ok_or("Server omitted unread count")?,
    ))
}
pub(super) fn folder_overview(s: &mut Session, _c: &Config) -> Result<Vec<FolderOverview>, String> {
    let names = s
        .list(None, Some("*"))
        .map_err(|_| "Cannot list mail folders")?;
    let mut folders = Vec::new();
    for name in names.iter() {
        let path = display_folder(name.name());
        let delimiter = name.delimiter().map(str::to_owned);
        let selectable = !name
            .attributes()
            .contains(&imap::types::NameAttribute::NoSelect);
        let trash=name.attributes().iter().any(|attr|matches!(attr,imap::types::NameAttribute::Custom(value) if value.eq_ignore_ascii_case("\\Trash")));
        let (count, unread, error) = if selectable {
            match folder_counts(s, &path) {
                Ok((count, unread)) => (Some(count), Some(unread), None),
                Err(_) => (None, None, Some("Cannot read folder counts".into())),
            }
        } else {
            (None, None, None)
        };
        folders.push(FolderOverview {
            node: FolderNode {
                role: special_role(name.attributes()),
                path,
                delimiter,
                selectable,
            },
            count,
            unread,
            error,
            trash,
        });
    }
    Ok(folders)
}

pub(super) fn folder_content_status(s: &mut Session, name: &str) -> Result<serde_json::Value, String> {
    folder(name)?;
    let mailbox = s
        .examine(wire_folder(name))
        .map_err(|_| "Cannot inspect this folder")?;
    Ok(
        serde_json::json!({"count":mailbox.exists,"validity":mailbox.uid_validity.ok_or("Server omitted UIDVALIDITY")?}),
    )
}
pub(super) fn move_folder_emails(
    s: &mut Session,
    c: &Config,
    name: &str,
    destination: &str,
    reference: &MailRef,
) -> Result<serde_json::Value, String> {
    folder(name)?;
    folder(destination)?;
    if reference.validity == 0
        || reference.folder != name
        || name == c.metadata
        || destination == c.metadata
        || destination == name
    {
        return Err(
            "Choose a different, non-reserved destination and inspect the source first".into(),
        );
    }
    ensure(s, destination)?;
    let mailbox = s
        .select(wire_folder(name))
        .map_err(|_| "Cannot select folder")?;
    if mailbox.uid_validity != Some(reference.validity) {
        return Err("This mailbox was reset. Inspect it again before moving emails".into());
    }
    if mailbox.exists > 0 {
        s.uid_mv("1:*",wire_folder(destination)).map_err(|_|"Moving emails failed. The server must support UID MOVE; no unsafe delete fallback is used")?;
    }
    Ok(serde_json::json!({"moved":mailbox.exists}))
}
