//! Submit a saved prompt only when the selected history ID belongs to a resumable runtime.
//! Editor history is never modified to manufacture a conversation turn.
use crate::operation_failure::{OperationFailure,Phase};
use crate::{codex::CodexService, cursor::CursorService, provider_paths};
use serde::Serialize;
use serde_json::{json,Value};
use std::{collections::HashSet, io::Read, path::Path, process::{Command, Stdio}, sync::{Arc, Mutex, OnceLock, atomic::{AtomicBool, Ordering}}, time::Duration};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capability { pub automatic: bool, pub reason: String }

fn cli_args(provider:&str,id:&str,prompt:&str)->Vec<String>{
    if provider=="claude" {vec!["--print","--resume",id,"--permission-prompts","none","--output-format","json",prompt].into_iter().map(str::to_owned).collect()}
    else {vec!["--resume",id,"--print","--output-format","json",prompt].into_iter().map(str::to_owned).collect()}
}

fn valid_id(id: &str) -> bool {
    id.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric) && id.len() <= 128 && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}
fn assigned_cli_identity(root:&Path,provider:&str,repository_key:&str)->Result<(String,Vec<crate::external_identities::ExternalIdentity>),String>{
    let identities=crate::external_identities::identities(root);
    let settings=crate::external_identities::settings_for(root,&identities)?;
    let assigned=settings.repositories.get(provider).and_then(|items|items.get(repository_key)).cloned().unwrap_or_else(||settings.default_accounts.get(provider).cloned().unwrap_or(None));
    let Some(id)=assigned else{return Err(format!("Assign a {provider} identity to this repository before scheduling prompts."));};
    if provider == "cursor" && identities.iter().any(|identity| identity.provider == provider && !identity.connected) {
        return Err(crate::external_identities::CURSOR_RECONNECT.into());
    }
    let connected=identities.iter().filter(|identity|identity.provider==provider&&identity.connected).count();
    if identities.iter().any(|identity|identity.provider==provider&&identity.id==id&&identity.connected)
        || (connected==1 && id.starts_with(&format!("{provider}:")) && id.len()>provider.len()+1)
    {Ok((id,identities))}
    else{Err(format!("The assigned {provider} identity is not the active CLI account. Reconnect it before sending."))}
}
static ACTIVE:OnceLock<Mutex<HashSet<String>>>=OnceLock::new();
struct SessionLock(String);
impl SessionLock {
    fn acquire(provider:&str,id:&str)->Result<Self,String>{
        let key=format!("{provider}:{id}");
        let mut active=ACTIVE.get_or_init(||Mutex::new(HashSet::new())).lock().map_err(|e|e.to_string())?;
        if !active.insert(key.clone()){return Err("A saved prompt is already running in this conversation".into());}
        Ok(Self(key))
    }
}
impl Drop for SessionLock {fn drop(&mut self){if let Some(active)=ACTIVE.get(){if let Ok(mut active)=active.lock(){active.remove(&self.0);}}}}

fn drain(mut input:impl Read+Send+'static,limit:usize,output:Option<tauri::ipc::Channel<Value>>,stream:&'static str)->std::thread::JoinHandle<String>{
    std::thread::spawn(move||{let mut retained=Vec::new();let mut buffer=[0u8;4096];while let Ok(size)=input.read(&mut buffer){if size==0{break;}
        if let Some(output)=&output{let _=output.send(json!({"stream":stream,"text":String::from_utf8_lossy(&buffer[..size])}));}let remaining=limit.saturating_sub(retained.len());retained.extend_from_slice(&buffer[..size.min(remaining)]);}String::from_utf8_lossy(&retained).trim().to_owned()})
}

fn response_text(value:&Value)->Option<&str>{
    for key in ["result","message","text","content"] {
        if let Some(text)=value.get(key).and_then(Value::as_str).filter(|text|!text.trim().is_empty()){return Some(text);}
    }
    for key in ["result","message","content"] {
        if let Some(nested)=value.get(key){
            if let Some(text)=response_text(nested){return Some(text);}
            if let Some(items)=nested.as_array(){for item in items.iter().rev(){if let Some(text)=response_text(item){return Some(text);}}}
        }
    }
    None
}

// CLI JSON result envelopes are authoritative only when explicitly marked
// as errors. Cursor and Claude text/unknown status codes carry no phase proof.
fn cli_result_failure(provider: &str, result: &Value) -> Option<OperationFailure> {
    if result["is_error"].as_bool() != Some(true) && result["isError"].as_bool() != Some(true) {
        return None;
    }
    let category = if provider == "claude" && result["type"] == "result" {
        match result["subtype"].as_str() {
            Some("error_max_budget_usd") => "usageLimit",
            Some("error_max_turns") => "configuration",
            Some("error_max_structured_output_retries") => "invalidResponse",
            _ => "unknown",
        }
    } else {
        "unknown"
    };
    let session = result["session_id"]
        .as_str()
        .or_else(|| result["sessionId"].as_str());
    Some(
        OperationFailure::new(
            category,
            response_text(result).unwrap_or("Agent returned an error result."),
            Phase::Uncertain,
        )
        .with_session(session),
    )
}

pub fn new_cli_conversation(
    root: &Path,
    repo: &Path,
    repository_key: Option<&str>,
    provider: &str,
    identity_id: &str,
    mode: &str,
    prompt: &str,
    session_id: Option<&str>,
    cancelled: Option<Arc<AtomicBool>>,
    output: Option<tauri::ipc::Channel<Value>>,
    tracking: Option<std::collections::HashMap<String, String>>,
    model: Option<&str>,
    reasoning_effort: Option<&str>,
) -> Result<Value, OperationFailure> {
    let result = new_cli_conversation_inner(
        root,
        repo,
        repository_key,
        provider,
        identity_id,
        mode,
        prompt,
        session_id,
        cancelled,
        output.clone(),
        tracking,
        model,
        reasoning_effort,
    );
    if let (Err(failure), Some(output)) = (&result, &output) {
        let _ = output.send(failure.event());
    }
    result
}

fn model_args<'a>(model: Option<&'a str>, effort: Option<&'a str>) -> Vec<&'a str> {
    [("--model", model), ("--effort", effort)].into_iter()
        .filter_map(|(flag, value)| Some([flag, value.filter(|value| !value.is_empty())?]))
        .flatten().collect()
}

fn new_cli_conversation_inner(
    root: &Path,
    repo: &Path,
    repository_key: Option<&str>,
    provider: &str,
    identity_id: &str,
    mode: &str,
    prompt: &str,
    session_id: Option<&str>,
    cancelled: Option<Arc<AtomicBool>>,
    output: Option<tauri::ipc::Channel<Value>>,
    tracking: Option<std::collections::HashMap<String, String>>,
    model: Option<&str>,
    reasoning_effort: Option<&str>,
) -> Result<Value, OperationFailure> {
    if !matches!(provider, "cursor" | "claude") || !matches!(mode, "analyze" | "edit" | "full") {
        return Err(OperationFailure::preflight(
            "configuration",
            "Unsupported provider or permission mode",
        ));
    }
    if prompt.trim().is_empty() || prompt.len() > 100_000 {
        return Err(OperationFailure::preflight(
            "configuration",
            "Enter a prompt of at most 100,000 characters",
        ));
    }
    if session_id.is_some_and(|id| !valid_id(id)) {
        return Err(OperationFailure::preflight(
            "staleContext",
            "Invalid session ID",
        ));
    }
    if let Some(repository_key) = repository_key {
        let (assigned, identities) = assigned_cli_identity(root, provider, repository_key).map_err(|e|{
            let category=if e==crate::external_identities::CURSOR_RECONNECT||e==format!("The assigned {provider} identity is not the active CLI account. Reconnect it before sending."){"authentication"}
              else if e==format!("Assign a {provider} identity to this repository before scheduling prompts."){"configuration"}else{"unknown"};
            OperationFailure::preflight(category,e)
        })?;
        if !crate::external_identities::same_cli_session(
            provider,
            &assigned,
            identity_id,
            &identities,
        ) {
            return Err(OperationFailure::preflight(
                "authentication",
                "The selected account is no longer assigned to this repository",
            ));
        }
    } else if !crate::external_identities::identities(root)
        .iter()
        .any(|identity| {
            identity.provider == provider && identity.id == identity_id && identity.connected
        })
    {
        return Err(OperationFailure::preflight(
            "authentication",
            "Reconnect the selected account before sending.",
        ));
    }
    let tool = if provider == "cursor" {
        "cursor-agent"
    } else {
        "claude"
    };
    let program = provider_paths::resolve(root, tool)
        .map_err(|e| OperationFailure::preflight("configuration", e))?
        .ok_or_else(|| {
            OperationFailure::preflight(
                "configuration",
                format!("Install {tool} in provider setup first"),
            )
        })?;
    let mut command = Command::new(program);
    command
        .current_dir(repo)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let prompt = if provider == "cursor" {
        let prompt = provider_paths::configure_cursor_print(&mut command, prompt);
        command.args(["--print", "--output-format", "json"]);
        // Cursor does not list which effort levels a model supports, so none is offered.
        command.args(model_args(model, None));
        if repository_key.is_none() {
            // The App agent uses a Cerberus-owned directory that holds no project files.
            command
                .env_remove("CURSOR_API_KEY")
                .args(["--trust", "--sandbox", "enabled"]);
        }
        if mode == "analyze" {
            command.args(["--mode", "ask"]);
        } else {
            command.arg("--force");
        }
        if let Some(id) = session_id {
            command.args(["--resume", id]);
        }
        prompt
    } else {
        command.args([
            "--print",
            "--output-format",
            "json",
            "--permission-prompts",
            "none",
            "--permission-mode",
            if mode == "analyze" {
                "plan"
            } else if mode == "full" {
                "bypassPermissions"
            } else {
                "acceptEdits"
            },
        ]);
        command.args(model_args(model, reasoning_effort));
        if let Some(id) = session_id {
            command.args(["--resume", id]);
        }
        prompt.into()
    };
    command.arg(prompt.as_ref());
    if let Some(env) = tracking {
        crate::commit_provenance::configure(&mut command, &env, false);
    }
    if cancelled
        .as_ref()
        .is_some_and(|flag| flag.load(Ordering::SeqCst))
    {
        return Err(OperationFailure::preflight("interruption", "Draft stopped").cancelled());
    }
    let mut child = command.spawn().map_err(|e| {
        OperationFailure::preflight("applicationDefect", format!("Could not start {tool}: {e}"))
    })?;
    let stdout = drain(
        child.stdout.take().ok_or("Agent output unavailable")?,
        200_000,
        output.clone(),
        "stdout",
    );
    let stderr = drain(
        child
            .stderr
            .take()
            .ok_or("Agent diagnostic stream unavailable")?,
        2_000,
        output,
        "stderr",
    );
    let mut deadline = crate::awake::ActiveDeadline::new(crate::awake::AGENT_TURN_LIMIT);
    let status = loop {
        if cancelled
            .as_ref()
            .is_some_and(|flag| flag.load(Ordering::SeqCst))
        {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout.join();
            let _ = stderr.join();
            return Err(
                OperationFailure::new("interruption", "Draft stopped", Phase::Uncertain)
                    .cancelled()
                    .with_session(session_id),
            );
        }
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if deadline.expired() {
            let _ = child.kill();
            let _ = child.wait();
            let _ = stdout.join();
            let _ = stderr.join();
            return Err(OperationFailure::new("interruption",format!("{tool} timed out after {}. Check the app conversation before retrying.",crate::awake::AGENT_TURN_LIMIT_TEXT),Phase::Uncertain).with_session(session_id));
        }
        std::thread::sleep(Duration::from_millis(250));
    };
    let output = stdout.join().unwrap_or_default();
    let diagnostic = stderr.join().unwrap_or_default();
    let parsed = serde_json::from_str::<Value>(&output).ok();
    if let Some(result) = &parsed {
        if let Some(failure) = cli_result_failure(provider, result) {
            return Err(failure);
        }
    }
    if !status.success() {
        if diagnostic.lines().any(|line| {
            line.trim() == "Error: Authentication required. Please run 'agent login' first"
        }) && crate::external_identities::cursor_auth_rejected(root, provider, &diagnostic)
        {
            return Err(OperationFailure::new(
                "authentication",
                crate::external_identities::CURSOR_RECONNECT,
                Phase::Uncertain,
            )
            .with_session(session_id));
        }
        return Err(OperationFailure::new(
            "unknown",
            format!("{tool} exited with {status}. {diagnostic}"),
            Phase::Uncertain,
        )
        .with_session(session_id));
    }
    let parsed=parsed.ok_or_else(||OperationFailure::new("invalidResponse",format!("{tool} completed but returned unreadable JSON. Check its conversation before retrying."),Phase::Uncertain).with_session(session_id))?;
    let text = response_text(&parsed).ok_or_else(|| {
        OperationFailure::new(
            "invalidResponse",
            format!(
                "{tool} completed without a text response. Inspect its conversation and try again."
            ),
            Phase::Uncertain,
        )
        .with_session(session_id)
    })?;
    let returned_id = parsed["session_id"]
        .as_str()
        .or_else(|| parsed["sessionId"].as_str());
    if session_id.is_some() && returned_id.is_some() && session_id != returned_id {
        return Err(OperationFailure::new(
            "staleContext",
            "The provider returned a different session than requested.",
            Phase::Uncertain,
        ));
    }
    Ok(json!({"text":text,"sessionId":returned_id.or(session_id)}))
}

pub fn capability(root: &Path, repo: &Path, repository_key:&str, provider: &str, id: &str, codex: &CodexService, cursor: &CursorService) -> Capability {
    let available = || -> Result<&'static str, String> {
        if !valid_id(id) { return Err("This history entry has no supported session ID.".into()); }
        match provider {
            "codex" => { codex.can_append(repo, id)?; Ok("Codex App Server can append a turn to this thread.") }
            "claude" => {
                assigned_cli_identity(root,provider,repository_key)?;
                crate::claude_history::messages(&crate::project_checkouts::Checkouts::only(repo), id)?;
                provider_paths::resolve(root, "claude")?.ok_or("Claude Code CLI is unavailable")?;
                Ok("Claude Code CLI can resume this session by ID.")
            }
            "cursor" => {
                assigned_cli_identity(root,provider,repository_key)?;
                // Editor composer IDs and Cursor CLI chat IDs live in different stores.
                // A coincidental-looking editor ID must never become a different CLI chat.
                provider_paths::resolve(root, "cursor-agent")?.ok_or("Cursor Agent CLI is unavailable")?;
                if !crate::agent_sessions::cursor_session_exists(id) { return Err("This Cursor editor conversation has no matching Cursor CLI session. Open it in Cursor and paste the prompt there.".into()); }
                cursor.messages(repo,id.to_owned())?;
                Ok("A matching Cursor CLI session exists. Cursor print mode can edit files.")
            }
            "copilot" => Err("VS Code Copilot chats are separate from Copilot SDK sessions. Open this chat in VS Code and paste the prompt there.".into()),
            _ => Err("Unknown agent provider".into()),
        }
    };
    match available() { Ok(reason) => Capability {automatic:true,reason:reason.into()}, Err(reason) => Capability {automatic:false,reason} }
}

pub fn submit(root:&Path,repo:&Path,repository_key:&str,provider:&str,id:&str,prompt:&str,codex:&CodexService,cursor:&CursorService) -> Result<String,String> {
    let prompt=prompt.trim();
    if prompt.is_empty() || prompt.len()>100_000 {return Err("Enter a prompt of at most 100,000 characters".into());}
    let status=capability(root,repo,repository_key,provider,id,codex,cursor);
    if !status.automatic {return Err(status.reason);}
    let _lock=SessionLock::acquire(provider,id)?;
    match provider {
        "codex" => {
            codex.submit_saved_turn(repo,id,prompt)?;
            Ok("Codex completed the selected thread turn.".into())
        }
        "claude" | "cursor" => {
            let tool=if provider=="claude" {"claude"} else {"cursor-agent"};
            let executable=provider_paths::resolve(root,tool)?.ok_or_else(||format!("{tool} is unavailable"))?;
            let mut command=Command::new(executable);
            command.current_dir(repo).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
            let prompt = if provider == "cursor" { provider_paths::configure_cursor_print(&mut command, prompt) } else { prompt.into() };
            command.args(cli_args(provider,id,prompt.as_ref()));
            let mut child=command.spawn().map_err(|e|format!("Could not start {tool}: {e}"))?;
            let mut stderr=child.stderr.take().ok_or("Agent diagnostic stream is unavailable")?;
            let diagnostic=std::thread::spawn(move||{
                let mut retained=Vec::new();let mut buffer=[0u8;4096];
                while let Ok(size)=stderr.read(&mut buffer){if size==0{break;}let remaining=1024usize.saturating_sub(retained.len());retained.extend_from_slice(&buffer[..size.min(remaining)]);}
                String::from_utf8_lossy(&retained).trim().to_owned()
            });
            let mut deadline=crate::awake::ActiveDeadline::new(crate::awake::AGENT_TURN_LIMIT);
            loop {
                if let Some(status)=child.try_wait().map_err(|e|e.to_string())? {
                    let detail=diagnostic.join().unwrap_or_default();
                    if status.success() {return Ok(format!("{tool} completed the selected session turn."));}
                    if crate::external_identities::cursor_auth_rejected(root,provider,&detail) {
                        return Err(crate::external_identities::CURSOR_RECONNECT.into());
                    }
                    return Err(format!("{tool} exited with {status}. {}",if detail.is_empty(){"Inspect the selected conversation before retrying.".into()}else{detail}));
                }
                if deadline.expired() {let _=child.kill();let _=child.wait();let _=diagnostic.join();return Err(format!("{tool} timed out after {}; inspect the conversation before retrying.",crate::awake::AGENT_TURN_LIMIT_TEXT));}
                std::thread::sleep(Duration::from_millis(250));
            }
        }
        _ => Err("This editor conversation has no supported automatic submission path.".into()),
    }
}

#[cfg(test)] mod tests {
    use super::*;
    #[test] fn rejects_ambiguous_or_unsafe_session_ids() {
        assert!(valid_id("abc-123"));
        for id in ["", "editor:abc", "../other", "a/b", "--force"] {assert!(!valid_id(id),"{id}");}
    }
    #[test] fn only_chosen_models_reach_the_cli() {
        assert_eq!(model_args(Some("opus"),Some("high")),["--model","opus","--effort","high"]);
        assert_eq!(model_args(Some("opus"),Some("")),["--model","opus"]);
        assert!(model_args(Some(""),None).is_empty());
    }
    #[test] fn copilot_editor_chat_is_handoff_only() {
        let service=CodexService::new("/missing".into());let cursor=CursorService::new("/missing".into());
        let status=capability(Path::new("/missing"),Path::new("/missing"),"missing","copilot","abc",&service,&cursor);
        assert!(!status.automatic);
        assert!(status.reason.contains("VS Code"));
    }
    #[test] fn cli_delivery_resumes_the_exact_id_without_shell_interpolation(){
        let text="Review `$(touch /tmp/never)` and explain";
        for provider in ["cursor","claude"] {
            let args=cli_args(provider,"session-42",text);
            assert_eq!(args.iter().filter(|arg|arg.as_str()=="session-42").count(),1);
            assert_eq!(args.last().map(String::as_str),Some(text));
            assert!(args.iter().any(|arg|arg=="--resume"));
        }
        assert!(cli_args("claude","session-42",text).windows(2).any(|pair|pair==["--permission-prompts","none"]));
    }
    #[test] fn one_delivery_at_a_time_per_session(){
        let first=SessionLock::acquire("codex","session-42").unwrap();
        assert!(SessionLock::acquire("codex","session-42").is_err());
        drop(first);
        assert!(SessionLock::acquire("codex","session-42").is_ok());
    }
    #[test] fn cursor_cli_aliases_count_as_the_same_assigned_account(){
        let live=crate::external_identities::ExternalIdentity{id:"cursor:cursor account".into(),provider:"cursor".into(),label:"Cursor account".into(),connected:true,detail:String::new()};
        assert!(crate::external_identities::same_cli_session("cursor","cursor:cursor account","cursor:eric.holt.930@gmail.com",&[live.clone()]));
        assert!(!crate::external_identities::same_cli_session("cursor","cursor:cursor account","claude:eric.holt.930@gmail.com",&[live]));
    }
    #[test] fn extracts_text_from_cli_response_shapes(){
        assert_eq!(response_text(&json!({"result":"script"})),Some("script"));
        assert_eq!(response_text(&json!({"message":{"content":[{"type":"text","text":"prompt"}]}})),Some("prompt"));
        assert_eq!(response_text(&json!({"result":"  ","text":"fallback"})),Some("fallback"));
        assert_eq!(response_text(&json!({"result":{}})),None);
    }

    #[cfg(unix)]
    #[test]
    fn cursor_print_extends_background_wait_only_on_supported_grok() {
        use std::{fs, os::unix::fs::PermissionsExt};

        for (heading, supported) in [
            ("Grok Build TUI", true),
            ("Grok Build TUI", false),
            ("Cursor Agent", false),
        ] {
            let root = tempfile::tempdir().unwrap();
            let agent = root.path().join("agent");
            fs::write(&agent, format!(r#"#!/bin/sh
case "$*" in
    'status --format json') echo '{{"isAuthenticated":true,"email":"test@example.com"}}'; exit ;;
    '--help') echo '{heading}'; exit ;;
    '--background-wait-timeout 7200 --print --help')
        touch "$0.probed"
        [ '{supported}' = true ] || exit 2
        echo '{heading}'; exit ;;
esac
case " $* " in
    *' --background-wait-timeout 7200 '*) [ '{supported}' = true ] || exit 2 ;;
    *) [ '{supported}' = false ] || exit 1 ;;
esac
for prompt do :; done
if [ '{heading}' = 'Grok Build TUI' ]; then
    case "$prompt" in *'unset CLICOLOR_FORCE'*'
finish'|*'unset CLICOLOR_FORCE'*'
fail') ;; *) exit 3 ;; esac
else
    [ "$prompt" = finish ] || exit 3
fi
echo '{{"type":"result","is_error":false,"result":"finished","session_id":"session-42"}}'
if [ "${{prompt##*"
"}}" = fail ]; then echo 'real failure' >&2; exit 7; fi
"#)).unwrap();
            fs::set_permissions(&agent, fs::Permissions::from_mode(0o700)).unwrap();
            provider_paths::save(root.path(), "cursor-agent", &agent).unwrap();
            fs::write(root.path().join("claude-executable.txt"), "/missing-claude").unwrap();
            let run = |prompt| new_cli_conversation(
                root.path(), root.path(), None, "cursor", "cursor:test@example.com", "edit",
                prompt, Some("session-42"), None, None, None, None, None,
            );
            assert_eq!(run("finish").unwrap(), json!({"text":"finished","sessionId":"session-42"}));
            assert_eq!(root.path().join("agent.probed").exists(), heading == "Grok Build TUI");
            if supported {
                let failure = run("fail").unwrap_err();
                assert!(failure.diagnostic.contains("exit status: 7"));
                assert!(failure.diagnostic.contains("real failure"));
            }
        }
    }
}


#[cfg(test)]
mod recovery_tests{
    use super::*;
    #[test]
    fn cli_error_envelopes_are_not_assistant_prose(){
        assert!(cli_result_failure("cursor",&json!({"type":"result","is_error":false,"result":"401 quota exceeded"})).is_none());
        let cursor=cli_result_failure("cursor",&json!({"type":"result","is_error":true,"result":"429 quota exceeded"})).unwrap();
        assert_eq!(cursor.category,"unknown");
        assert_eq!(cursor.phase,Phase::Uncertain);
        let claude=cli_result_failure("claude",&json!({"type":"result","is_error":true,"subtype":"error_max_budget_usd","session_id":"saved"})).unwrap();
        assert_eq!(claude.category,"usageLimit");
        assert_eq!(claude.session_id.as_deref(),Some("saved"));
        assert_eq!(claude.phase,Phase::Uncertain);
    }
}
