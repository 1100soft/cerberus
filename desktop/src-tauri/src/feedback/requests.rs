//! Mailbox request entry points shared by the native command and headless tools.
//! Owns request mapping and the lifetime of the config snapshot, locks and IMAP session.
use super::*;

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Request {
    #[serde(skip)]
    pub(super) scope: String,
    pub action: String,
    pub sender: String,
    pub flag: String,
    pub expected_state: String,
    pub folder: String,
    pub message: Option<MailRef>,
    pub attachment_index: Option<usize>,
    pub destination: String,
    pub text: String,
    pub operation_id: String,
    pub subscription: String,
    pub since: i64,
}

pub(super) fn read_only_request(action: &str) -> bool {
    matches!(
        action,
        "folderTree"
            | "folderNames"
            | "folders"
            | "folderStatus"
            | "list"
            | "read"
            | "related"
            | "attachments"
            | "attachment"
            | "status"
            | "test"
    )
}
fn overview_request(action: &str) -> bool {
    matches!(
        action,
        "folderTree" | "folderNames" | "folders" | "folderStatus" | "status" | "test" | "poll"
    )
}
pub fn execute(root: &Path, id: &str, mut request: Request) -> Result<serde_json::Value, String> {
    if request.action == "verifyRoleEffects" {
        let policy = policy::Policy::from_run(root, id, &request.subscription)?
            .ok_or("Active mail role snapshot unavailable")?;
        return Ok(serde_json::json!({"moved":policy.verify_effects(root,id)?}));
    }
    if request.action == "nativeMove" {
        use sha2::{Digest, Sha256};
        if !valid_id(&request.subscription) {
            return Err("Native move requires an automation identifier".into());
        }
        let reference = request
            .message
            .as_ref()
            .ok_or("Native move requires an exact message reference")?;
        let input =
            serde_json::to_vec(&("native-mail-move-v1", id, &request.subscription, reference))
                .map_err(|e| e.to_string())?;
        request.operation_id = format!("{:x}", Sha256::digest(input));
        request.action = "move".into();
    }
    execute_scoped(root, id, request, None)
}
pub(super) fn execute_scoped(
    root: &Path,
    id: &str,
    mut request: Request,
    policy: Option<&policy::Policy>,
) -> Result<serde_json::Value, String> {
    // Reject role denials before taking locks, loading credentials or opening a session.
    if let Some(policy) = policy {
        policy.validate(&mut request)?;
    }
    let read_only = read_only_request(&request.action);
    let lock = mailbox_lock(root, id)?;
    let _guard = if read_only {
        None
    } else {
        Some(lock.lock().map_err(|_| {
            "The mailbox operation queue failed inside Cerberus. Reopen the app and try again."
        })?)
    };
    request.scope = id.into();
    let snapshot = configuration_lock(root, id)?;
    let snapshot_guard = snapshot.lock().map_err(|_| "Mailbox settings are busy")?;
    let mut c = config(root, id)?
        .filter(|c| c.enabled || matches!(request.action.as_str(), "test" | "folders"))
        .ok_or("No configured email mailbox. Configure Email for this project.")?;
    // Testing is allowed before enabling the mailbox, but validates all settings.
    c.enabled = true;
    validate(&c)?;
    let secret = password(id)?;
    // Release the short credential/config snapshot lock before network I/O.
    // Read-only operations never enter the long scheduler/mutation queue.
    drop(snapshot_guard);
    let lock_path = path(root, id)?.with_extension("lock");
    let process_lock = fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(lock_path)
        .map_err(|_| "Cannot open mailbox operation lock")?;
    if !read_only {
        process_lock
            .lock()
            .map_err(|_| "Cannot lock mailbox operations")?;
    }
    let account = c.clone();
    let overview = overview_request(&request.action);
    with_session(id, &account, &secret, overview, read_only, |s| {
        if c.auto_special_folders == Some(true)
            && matches!(request.action.as_str(), "draft" | "send")
        {
            let nodes = folder_tree(s)?;
            resolve_special_folders(&mut c, &nodes);
            validate(&c)?;
        }
        let name = if request.folder.is_empty() {
            "INBOX"
        } else {
            request.folder.as_str()
        };
        match request.action.as_str() {
            "test" | "status" => mailbox_status(s, "INBOX"),
            "folders" => Ok(serde_json::json!(available_folders(s)?)),
            "folderNames" => Ok(serde_json::json!(folder_tree(s)?)),
            "folderTree" => Ok(serde_json::json!(folder_overview(s, &c)?)),
            "folderStatus" => folder_content_status(s,name),
            "list" => Ok(serde_json::to_value(list(s,name,request.message.as_ref().map(|r| r.uid))?).unwrap()),
            "read" => {
                let r=request.message.as_ref().ok_or("Choose an email")?;
                let mail=if policy.is_some() { read_agent_text(s,r)? } else { read(s,r)? };
                Ok(serde_json::to_value(mail).unwrap())
            }
            "related" => {
                if policy.is_none() { return Err("Related lookup is reserved for a scoped email role".into()); }
                let r=request.message.as_ref().ok_or("Choose the triggering email")?;
                Ok(serde_json::to_value(related_messages(s,&c,r)?).unwrap())
            }
            "attachments" => list_attachments(s, request.message.as_ref().ok_or("Choose an email")?),
            "attachment" => download_attachment(s, request.message.as_ref().ok_or("Choose an email")?,
                request.attachment_index.ok_or("Choose a zero-based attachment index")?, &attachment_directory()?),

            "moveAll" => move_folder_emails(s,&c,name,&request.destination,request.message.as_ref().ok_or("Inspect this folder before moving its emails")?),
            "flag" => update_flag(s,request.message.as_ref().ok_or("Choose an email")?,&request.flag),
            "syncFolderSubscriptions" => sync_folder_subscriptions(s),
            "create" => {
                folder(&request.destination)?;
                ensure(s, &request.destination)?;
                subscribe_folder(s, &request.destination)?;
                Ok(serde_json::json!({"created":true}))
            }
            "move" => effects::move_message(s,&c,root,&request,policy),
            "screenedRoute" => {
                let policy=policy::Policy::from_run(root,id,&request.subscription)?.ok_or("Active screened routing snapshot unavailable")?;
                policy.screened_route(root,id,s,&c)
            }
            "draft" | "send" => {
                let r = request.message.as_ref().ok_or("Choose an email")?;
                let mut effect = if request.action == "draft" { Effect::open(root, &c, &request, r, &c.drafts)? } else { None };
                if let Some(effect) = effect.as_mut() {
                    if let Some(result) = effect.replay(s, &c.drafts)? { return Ok(result); }
                }
                reply_with_effect(s,&c,&secret,&request,r,effect.as_mut())
            }
            "note" => {
                let r = request.message.as_ref().ok_or("Choose an email")?;
                let mut effect = Effect::open(root, &c, &request, r, &c.notes)?;
                if let Some(effect) = effect.as_mut() {
                    if let Some(result) = effect.replay(s, &c.notes)? { return Ok(result); }
                }
                let source = message_header(s, r)?;
                let note = email(&c,&c.address,&format!("Internal note: {}", source.subject),&request.text,Some(r),effect.as_ref().map(Effect::message_id))?;
                ensure(s, &c.notes)?;
                if let Some(effect) = effect.as_ref() { effect.begin()?; }
                s.append_with_flags(wire_folder(&c.notes),note.formatted(),&[imap::types::Flag::Seen]).map_err(|_| "Could not append internal note")?;
                let result = serde_json::json!({"saved":"note","sent":false});
                if let Some(effect) = effect.as_mut() { effect.finish(result) } else { Ok(result) }
            }
            "poll" => poll(s, &c, &request, name),
            "handled" => {
                let r = request.message.as_ref().ok_or("Choose an email")?;
                let key = subscription_key(&request, &r.folder);
                let ids = receipt_ids(s, &c, &key)?;
                Ok(serde_json::json!(ids.contains(&URL_SAFE_NO_PAD.encode(identity(r))) ||
                    ids.contains(&URL_SAFE_NO_PAD.encode(legacy_identity(r)))))
            }
            "ack" => {
                let r = request.message.as_ref().ok_or("Choose an email")?;
                acknowledge(s, &c, &request, r)?;
                Ok(serde_json::json!({"acknowledged":true}))
            }
            _ => Err("Unknown email operation. Use folders, folderTree, create, list, read, attachments, attachment, flag, move, draft, send or note.".into()),
        }
    })
}
/// Scoped tools consume JSON from stdin. Downloads are written only to the
/// run’s temporary attachment directory. Providers may retain tool transcripts.
pub fn cli_main() -> Option<i32> {
    if !matches!(
        std::env::args().nth(1).as_deref(),
        Some("--cerberus-email" | "--cerberus-feedback")
    ) {
        return None;
    }
    use std::io::Read;
    let result: Result<serde_json::Value, String> = (|| {
        let root = std::env::var_os("CERBERUS_EMAIL_DATA_DIR")
            .or_else(|| std::env::var_os("CERBERUS_FEEDBACK_ROOT"))
            .ok_or("Email tools are available only in a configured Cerberus run")?;
        let id = std::env::var("CERBERUS_EMAIL_PROJECT")
            .or_else(|_| std::env::var("CERBERUS_FEEDBACK_REPOSITORY"))
            .map_err(|_| "Missing email project scope")?;
        let mut input = String::new();
        std::io::stdin()
            .take(1_100_000)
            .read_to_string(&mut input)
            .map_err(|e| e.to_string())?;
        let request: Request = serde_json::from_str(&input).map_err(|e| e.to_string())?;
        let read_only = ["CERBERUS_EMAIL_READ_ONLY", "CERBERUS_FEEDBACK_READ_ONLY"]
            .iter()
            .any(|name| std::env::var(name).as_deref() == Ok("true"));
        policy::validate_cli_action(&request.action, read_only)?;
        let message = request.message.clone();
        let policy = policy::current(Path::new(&root), &id)?;
        let result = execute_scoped(Path::new(&root), &id, request, policy.as_ref())?;
        if let Some(message) = message {
            crate::item_activity::record(Path::new(&root), &id, Some(message), None);
        }
        Ok(result)
    })();
    match result {
        Ok(value) => {
            println!("{value}");
            Some(0)
        }
        Err(error) => {
            eprintln!("{error}");
            Some(1)
        }
    }
}
