use crate::operation_failure::{OperationFailure, Phase};
use github_copilot_sdk::{Client, ClientOptions};
use serde_json::{json,Value};
use github_copilot_sdk::types::{MessageOptions, PermissionRequestData, PermissionRequestKind, SessionConfig, ResumeSessionConfig, SessionId};
use std::{time::Duration, sync::{Arc, atomic::{AtomicBool,Ordering}}};

fn response_text(data:&Value)->Option<&str>{
    ["content","message","text"].iter().find_map(|key|data.get(*key).and_then(Value::as_str).filter(|text|!text.trim().is_empty()))
}
fn editing_permission(mode:&str)->Result<bool,String>{match mode{"analyze"=>Ok(false),"edit"|"full"=>Ok(true),_=>Err("Unsupported Copilot permission mode".into())}}
fn draft_permission_allowed(request:&PermissionRequestData)->bool{matches!(request.kind,Some(PermissionRequestKind::Read))}

fn sdk_failure(
    error: github_copilot_sdk::Error,
    phase: Phase,
    session: Option<&str>,
) -> OperationFailure {
    use github_copilot_sdk::{ErrorKind, ProtocolErrorKind, SessionErrorKind};
    let category = match error.kind() {
        ErrorKind::BinaryNotFound { .. } | ErrorKind::InvalidConfig => "configuration",
        ErrorKind::GitHubTokenProvider => "authentication",
        ErrorKind::Rpc {
            code: -32600 | -32601 | -32602,
        } => "configuration",
        ErrorKind::Protocol(
            ProtocolErrorKind::VersionMismatch { .. }
            | ProtocolErrorKind::InvalidProtocolVersion { .. }
            | ProtocolErrorKind::VersionChanged { .. },
        ) => "configuration",
        ErrorKind::Protocol(
            ProtocolErrorKind::RequestCancelled
            | ProtocolErrorKind::CliStartupTimeout
            | ProtocolErrorKind::CliStartupFailed,
        )
        | ErrorKind::Io => "network",
        ErrorKind::Session(SessionErrorKind::NotFound(_)) => "staleContext",
        ErrorKind::Session(SessionErrorKind::SendWhileWaiting) => "busy",
        ErrorKind::Session(SessionErrorKind::Timeout(_) | SessionErrorKind::EventLoopClosed) => {
            "network"
        }
        _ => "unknown",
    };
    OperationFailure::new(category, error.to_string(), phase).with_session(session)
}

fn session_failure(data: &Value, session: &str) -> OperationFailure {
    let category = match data["errorType"].as_str() {
        Some("authentication" | "authorization") => "authentication",
        Some("quota") if data["errorCode"] == "billing_not_configured" => "configuration",
        Some("quota" | "rate_limit") => "usageLimit",
        Some("context_limit") => "configuration",
        _ => data["statusCode"]
            .as_u64()
            .and_then(|code| u16::try_from(code).ok())
            .map(OperationFailure::http_category)
            .unwrap_or("unknown"),
    };
    let mut failure = OperationFailure::new(
        category,
        data["message"]
            .as_str()
            .unwrap_or("Copilot reported a session error."),
        Phase::Accepted,
    )
    .with_session(Some(session));
    // The SDK's generated session.error schema has no retry-after field.
    // Do not infer reset timing from error prose or unrelated quota snapshots.
    failure.retry_after_seconds = data["retryAfterSeconds"].as_u64();
    failure
}

pub async fn new_conversation(
    _data_dir: &std::path::Path,
    identity_id: &str,
    repository: &std::path::Path,
    mode: &str,
    prompt: &str,
    session_id: Option<&str>,
    cancelled: Option<Arc<AtomicBool>>,
    output: Option<tauri::ipc::Channel<Value>>,
    tracking: Option<std::collections::HashMap<String, String>>,
    model: Option<&str>,
    reasoning_effort: Option<&str>,
) -> Result<Value, OperationFailure> {
    let result = new_conversation_inner(
        identity_id,
        repository,
        mode,
        prompt,
        session_id,
        cancelled,
        output.clone(),
        tracking,
        model,
        reasoning_effort,
    )
    .await;
    if let (Err(failure), Some(output)) = (&result, &output) {
        let _ = output.send(failure.event());
    }
    result
}

async fn new_conversation_inner(
    identity_id: &str,
    repository: &std::path::Path,
    mode: &str,
    prompt: &str,
    session_id: Option<&str>,
    cancelled: Option<Arc<AtomicBool>>,
    output: Option<tauri::ipc::Channel<Value>>,
    tracking: Option<std::collections::HashMap<String, String>>,
    model: Option<&str>,
    reasoning_effort: Option<&str>,
) -> Result<Value, OperationFailure> {
    if prompt.trim().is_empty() || prompt.len() > 100_000 {
        return Err(OperationFailure::preflight(
            "configuration",
            "Enter a prompt of at most 100,000 characters",
        ));
    }
    let editing =
        editing_permission(mode).map_err(|e| OperationFailure::preflight("configuration", e))?;
    let token = crate::github_credentials::typed_token(identity_id)?;
    let client = start_tracked_client(&token, tracking)
        .await
        .map_err(|failure| failure.redact(&token))?;
    let model=model.filter(|value|!value.is_empty());
    let effort=reasoning_effort.filter(|value|!value.is_empty());
    let result=async {
        let mut config=SessionConfig::default().with_working_directory(repository).with_github_token(token.clone());
        if let Some(model)=model{config=config.with_model(model);}
        if let Some(effort)=effort{config=config.with_reasoning_effort(effort);}
        let config=if editing{config.approve_all_permissions()}else{config.with_available_tools(["view","read_file"]).approve_permissions_if(draft_permission_allowed)};
        let session=if let Some(id)=session_id{
            let mut resume=ResumeSessionConfig::new(SessionId::new(id)).with_working_directory(repository).with_github_token(token.clone());
            if let Some(model)=model{resume=resume.with_model(model);}
            if let Some(effort)=effort{resume=resume.with_reasoning_effort(effort);}
            let resume=if editing{resume.approve_all_permissions()}else{resume.with_available_tools(["view","read_file"]).approve_permissions_if(draft_permission_allowed)};
            client.resume_session(resume).await.map_err(|e|sdk_failure(e,Phase::PreTurn,Some(id)))?
        }else{client.create_session(config).await.map_err(|e|sdk_failure(e,Phase::PreTurn,None))?};
        let id=session.id().as_str().to_owned();
        if session_id.is_some_and(|requested|requested!=id){return Err(OperationFailure::preflight("staleContext","Copilot returned a different session."));}
        let mut events=session.subscribe();
        if let Some(output)=&output{let _=output.send(json!({"type":"session.start","data":{"sessionId":id}}));}
        if cancelled.as_ref().is_some_and(|flag|flag.load(Ordering::SeqCst)){
            return Err(OperationFailure::preflight("interruption","Draft stopped").cancelled().with_session(Some(&id)));
        }
        let mut deadline=crate::awake::ActiveDeadline::new(crate::awake::AGENT_TURN_LIMIT);
        let reply_future=session.send_and_wait(MessageOptions::new(prompt).with_wait_timeout(Duration::from_secs(7*24*3600)));
        tokio::pin!(reply_future);
        let mut deadline_tick=tokio::time::interval(Duration::from_millis(250));
        deadline_tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut terminal=None;
        let mut aborted=false;
        let reply=loop{
            tokio::select!{
                event=events.recv()=>match event{
                    Ok(event)=>{
                        if event.event_type=="session.error"&&!event.is_transient_error()&&event.agent_id.is_none(){terminal=Some(session_failure(&event.data,&id));}
                        if event.event_type=="session.idle"&&event.data["aborted"]==true{aborted=true;}
                        if let Some(output)=&output{if let Ok(value)=serde_json::to_value(event){let _=output.send(value);}}
                    }
                    Err(_)=>tokio::time::sleep(Duration::from_millis(10)).await,
                },
                reply=&mut reply_future=>break reply,
                _=deadline_tick.tick()=>{
                    if cancelled.as_ref().is_some_and(|flag|flag.load(Ordering::SeqCst)){
                        let _=session.abort().await;
                        return Err(OperationFailure::new("interruption","Draft stopped",Phase::Accepted).cancelled().with_session(Some(&id)));
                    }
                    if deadline.expired(){
                        let _=session.abort().await;
                        return Err(OperationFailure::new("interruption",format!("Copilot timed out after {} of active execution. The conversation is preserved.",crate::awake::AGENT_TURN_LIMIT_TEXT),Phase::Accepted).with_session(Some(&id)));
                    }
                }
            }
        };
        let reply=match reply{
            Ok(reply)=>reply,
            Err(error)=>{
                // The SDK signals its waiter just before broadcasting session.error.
                // Drain the subscription before falling back to the typed SDK kind.
                tokio::task::yield_now().await;
                let drain_until=tokio::time::Instant::now()+Duration::from_millis(100);
                while terminal.is_none(){
                    let Ok(Ok(event))=tokio::time::timeout_at(drain_until,events.recv()).await else{break;};
                    if event.event_type=="session.error"&&!event.is_transient_error()&&event.agent_id.is_none(){terminal=Some(session_failure(&event.data,&id));}
                    if let Some(output)=&output{if let Ok(value)=serde_json::to_value(event){let _=output.send(value);}}
                }
                let matched=terminal.filter(|failure|error.message()==Some(failure.diagnostic.as_str()));
                return Err(matched.unwrap_or_else(||sdk_failure(error,Phase::Uncertain,Some(&id))));
            }
        };
        if aborted||cancelled.as_ref().is_some_and(|flag|flag.load(Ordering::SeqCst)){
            return Err(OperationFailure::new("interruption","Draft stopped",Phase::Accepted).cancelled().with_session(Some(&id)));
        }
        let direct=reply.as_ref().and_then(|event|response_text(&event.data));
        let (text,diagnostic)=if let Some(text)=direct{(text.to_owned(),String::new())}else{
            let messages=session.get_events().await.map_err(|e|sdk_failure(e,Phase::Accepted,Some(&id)))?;
            let text=messages.iter().rev().take_while(|event|event.event_type!="user.message").filter(|event|event.event_type=="assistant.message").find_map(|event|response_text(&event.data)).unwrap_or("").to_owned();
            let diagnostic=messages.iter().rev().take(8).map(|event|format!("{}({})",event.event_type,event.data.as_object().map(|item|item.keys().cloned().collect::<Vec<_>>().join(",")).unwrap_or_default())).collect::<Vec<_>>().join("; ");
            (text,diagnostic)
        };
        let _=session.disconnect().await;
        if text.trim().is_empty(){
            eprintln!("Copilot draft had no text response; event summary: {}",if diagnostic.is_empty(){"none"}else{&diagnostic});
            return Err(OperationFailure::new("invalidResponse","Copilot completed without a text response.",Phase::Accepted).with_session(Some(&id)));
        }
        Ok(json!({"text":text,"sessionId":id}))
    }.await;
    let _ = client.stop().await;
    result.map_err(|failure| failure.redact(&token))
}

async fn start_tracked_client(
    token: &str,
    tracking: Option<std::collections::HashMap<String, String>>,
) -> Result<Client, OperationFailure> {
    // Runtime login and per-session routing both use the assigned GitHub identity.
    let options = ClientOptions::default()
        .with_github_token(token)
        .with_use_logged_in_user(false);
    let options = if let Some(env) = tracking {
        options.with_env(env)
    } else {
        options
    };
    Client::start(options)
        .await
        .map_err(|error| sdk_failure(error, Phase::PreTurn, None))
}

pub async fn repository_snapshot(
    _data_dir: &std::path::Path,
    identity_id: &str,
    _repository: &str,
) -> Result<Value, String> {
    let token = crate::oauth::github_token(identity_id)?;
    let client = start_tracked_client(&token, None)
        .await
        .map_err(|error| error.to_string())?;
    let quota = client.call("account.getQuota", Some(json!({}))).await;
    let _ = client.stop().await;
    Ok(json!({"quota":quota.map_err(|e|e.to_string())?}))
}

fn catalog(models: &[github_copilot_sdk::types::Model]) -> Vec<Value> {
    use github_copilot_sdk::rpc::ModelPolicyState;
    models.iter()
        .filter(|item| !item.policy.as_ref().is_some_and(|policy| policy.state == ModelPolicyState::Disabled))
        .map(|item| {
            let efforts: Vec<_> = item.supported_reasoning_efforts.iter().flatten().map(String::as_str).collect();
            crate::provider_catalog::model(&item.id, &item.name, &efforts, item.default_reasoning_effort.as_deref().unwrap_or_default())
        }).collect()
}

/// Models the account's plan and policies allow, without creating a session.
pub async fn models(identity_id: &str) -> Result<Value, String> {
    let token = crate::github_credentials::typed_token(identity_id).map_err(|error| error.to_string())?;
    let client = start_tracked_client(&token, None).await
        .map_err(|failure| failure.redact(&token).to_string())?;
    let listed = tokio::time::timeout(Duration::from_secs(20), client.list_models()).await;
    let _ = client.stop().await;
    let models = catalog(&listed.map_err(|_| "Copilot model listing timed out.")?
        .map_err(|error| sdk_failure(error, Phase::PreTurn, None).redact(&token).to_string())?);
    if models.is_empty() { return Err("Copilot returned no available models.".into()); }
    Ok(json!({"models":models}))
}

#[cfg(test)]
fn event_messages(result:&Value)->Vec<crate::codex::Message>{
    result["events"].as_array().into_iter().flatten().filter_map(|event|{
        let role=match event["type"].as_str()?{"user.message"=>"user","assistant.message"=>"assistant",_=>return None};
        let text=event["data"]["content"].as_str()?.trim();if text.is_empty(){return None}
        Some(crate::codex::Message{created_at:crate::codex::message_timestamp(&event["timestamp"]),id:event["id"].as_str().unwrap_or_default().into(),role:role.into(),text:text.into(),edits:vec![]})
    }).collect()
}
#[cfg(test)] mod tests {
    use super::*;
    #[test]
    fn catalog_leaves_out_models_disabled_by_policy(){
        let models=serde_json::from_value::<Vec<github_copilot_sdk::types::Model>>(json!([
            {"id":"auto","name":"Auto","capabilities":{}},
            {"id":"gpt","name":"GPT","capabilities":{},"policy":{"state":"enabled"},"supportedReasoningEfforts":["low","high"],"defaultReasoningEffort":"low"},
            {"id":"blocked","name":"Blocked","capabilities":{},"policy":{"state":"disabled"}},
        ])).unwrap();
        let listed=catalog(&models);
        assert_eq!(listed.iter().map(|item|item["model"].as_str().unwrap()).collect::<Vec<_>>(),["auto","gpt"]);
        assert_eq!(listed[1]["defaultReasoningEffort"],"low");
        assert_eq!(listed[1]["supportedReasoningEfforts"][1]["reasoningEffort"],"high");
    }
    #[test]
    fn session_error_uses_structured_codes_and_preserves_phase(){
        let failure=session_failure(&json!({"errorType":"rate_limit","errorCode":"user_weekly_rate_limited","message":"limit reached","retryAfterSeconds":120}),"session");
        assert_eq!(failure.category,"usageLimit");
        assert_eq!(failure.phase,Phase::Accepted);
        assert_eq!(failure.session_id.as_deref(),Some("session"));
        assert_eq!(failure.retry_after_seconds,Some(120));
        assert_eq!(session_failure(&json!({"errorType":"authentication","message":"revoked"}),"id").category,"authentication");
        assert_eq!(session_failure(&json!({"errorType":"future_code","message":"429 quota auth"}),"id").category,"unknown");
        assert_eq!(session_failure(&json!({"statusCode":503,"message":"service unavailable"}),"id").category,"providerOutage");
    }
    #[test]
    fn full_permissions_are_supported_without_widening_analyze(){
        assert!(editing_permission("full").unwrap());assert!(editing_permission("edit").unwrap());
        assert!(!editing_permission("analyze").unwrap());assert!(editing_permission("unknown").is_err());
    }
    #[test]
    fn extracts_copilot_final_message_shapes(){
        assert_eq!(response_text(&json!({"message":"Draft script"})),Some("Draft script"));
        assert_eq!(response_text(&json!({"content":"Draft prompt"})),Some("Draft prompt"));
        assert_eq!(response_text(&json!({"content":" ","message":"Fallback"})),Some("Fallback"));
    }
    #[test]
    fn drafting_allows_file_reads_only(){
        let read=PermissionRequestData{kind:Some(PermissionRequestKind::Read),..Default::default()};
        let write=PermissionRequestData{kind:Some(PermissionRequestKind::Write),..Default::default()};
        let shell=PermissionRequestData{kind:Some(PermissionRequestKind::Shell),..Default::default()};
        assert!(draft_permission_allowed(&read));
        assert!(!draft_permission_allowed(&write));
        assert!(!draft_permission_allowed(&shell));
        assert!(!draft_permission_allowed(&PermissionRequestData::default()));
    }
    #[test]
    #[ignore = "requires a connected GitHub identity and consumes a Copilot request"]
    fn live_reply_shape(){
        let root=std::env::var("CERBERUS_COPILOT_TEST_DATA").expect("data dir");
        let identity=std::env::var("CERBERUS_COPILOT_TEST_ID").expect("identity id");
        let repo=std::env::var("CERBERUS_COPILOT_TEST_REPO").expect("repository path");
        let prompt=std::env::var("CERBERUS_COPILOT_TEST_PROMPT").unwrap_or_else(|_|"Reply with exactly READY.".into());
        let result=tauri::async_runtime::block_on(new_conversation(std::path::Path::new(&root),&identity,std::path::Path::new(&repo),"analyze",&prompt,None,None,None,None,None,None));
        assert!(result.as_ref().ok().and_then(|reply|reply["text"].as_str()).is_some_and(|text|!text.trim().is_empty()),"{result:?}");
        let result=result.unwrap();
        let session=result["sessionId"].as_str().expect("Copilot session ID");
        let resumed=tauri::async_runtime::block_on(new_conversation(std::path::Path::new(&root),&identity,std::path::Path::new(&repo),"analyze","Reply with exactly RESUMED.",Some(session),None,None,None,None,None));
        assert!(resumed.as_ref().ok().and_then(|reply|reply["text"].as_str()).is_some_and(|text|text.contains("RESUMED")),"{resumed:?}");
    }
    #[test]
    fn runtime_starts_with_the_connected_github_token() {
        let started = tauri::async_runtime::block_on(async {
            match Client::start(ClientOptions::default().with_github_token("fixture-github-token").with_use_logged_in_user(false)).await {
                Ok(client) => { let _ = client.stop().await; Ok(()) }
                Err(error) => Err(error.to_string()),
            }
        });
        started.expect("Copilot runtime should start with the saved GitHub token");
    }
    #[test] fn maps_only_complete_conversation_messages(){
        let input=json!({"events":[
            {"id":"1","type":"user.message","data":{"content":"Review this"}},
            {"id":"2","type":"tool.execution_start","data":{"content":"private command"}},
            {"id":"3","type":"assistant.message","data":{"content":"  Done  "}},
            {"id":"4","type":"assistant.message_delta","data":{"content":"duplicate"}}
        ]});
        let messages=event_messages(&input);
        assert_eq!(messages.iter().map(|message|(message.role.as_str(),message.text.as_str())).collect::<Vec<_>>(),vec![("user","Review this"),("assistant","Done")]);
    }
}
