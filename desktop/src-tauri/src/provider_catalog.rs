//! Model catalogs and allowances of the CLI and SDK providers.
//!
//! Every provider answers in the shape the Codex app server uses, so the model
//! pickers and usage labels need no provider-specific handling.
use crate::{agents, provider_paths};
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Command, Stdio},
    sync::mpsc::{self, RecvTimeoutError},
    time::{Duration, Instant},
};

const MODELS_LIMIT: Duration = Duration::from_secs(15);
const USAGE_LIMIT: Duration = Duration::from_secs(6);

pub(crate) fn model(id: &str, name: &str, efforts: &[&str], default_effort: &str) -> Value {
    json!({
        "model": id,
        "displayName": if name.trim().is_empty() { id } else { name.trim() },
        "isDefault": false,
        "defaultReasoningEffort": default_effort,
        "supportedReasoningEfforts": efforts.iter()
            .map(|effort| json!({"reasoningEffort": effort, "description": ""})).collect::<Vec<_>>(),
    })
}

fn strings(value: &Value) -> Vec<&str> {
    value.as_array().into_iter().flatten().filter_map(Value::as_str).collect()
}

/// `default` stands for "no model chosen", which the pickers already offer.
fn claude_models(response: &Value) -> Vec<Value> {
    response["models"].as_array().into_iter().flatten().filter_map(|item| {
        let id = item["value"].as_str().filter(|id| !id.is_empty() && *id != "default")?;
        Some(model(id, item["displayName"].as_str().unwrap_or(id), &strings(&item["supportedEffortLevels"]), ""))
    }).collect()
}

fn claude_window(window: &Value, minutes: u64) -> Option<Value> {
    let used = window["utilization"].as_f64()?;
    Some(json!({
        "usedPercent": used.round(),
        "windowDurationMins": minutes,
        "resetsAt": crate::codex::message_timestamp(&window["resets_at"]).map(|millis| millis / 1000),
    }))
}

/// The CLI leaves the windows out for accounts without a subscription allowance.
fn claude_usage(response: &Value) -> Option<Value> {
    const WEEK: u64 = 7 * 24 * 60;
    let limits = &response["rate_limits"];
    let mut buckets = serde_json::Map::new();
    let session = claude_window(&limits["five_hour"], 5 * 60);
    let week = claude_window(&limits["seven_day"], WEEK);
    if session.is_some() || week.is_some() {
        buckets.insert("claude".into(), json!({"limitName":"All models","primary":session,"secondary":week}));
    }
    for (key, name) in [("seven_day_opus", "Opus"), ("seven_day_sonnet", "Sonnet")] {
        if let Some(window) = claude_window(&limits[key], WEEK) {
            buckets.insert(key.into(), json!({"limitName":name,"primary":window}));
        }
    }
    (!buckets.is_empty()).then(|| json!({"rateLimitsByLimitId":buckets}))
}

/// Asks Claude Code itself over its control protocol. No prompt is sent, so the
/// query uses none of the allowance, and safe mode keeps the user's hooks,
/// plugins and MCP servers from starting.
pub fn claude(root: &Path) -> Result<Value, String> {
    let program = provider_paths::resolve(root, "claude")?.ok_or("Claude Code CLI is not installed.")?;
    let workspace = tempfile::tempdir().map_err(|error| error.to_string())?;
    let mut child = Command::new(program)
        .args(["--print", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
            "--no-session-persistence", "--safe-mode", "--strict-mcp-config"])
        .current_dir(workspace.path())
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|error| format!("Could not start Claude Code: {error}"))?;
    let result = claude_query(&mut child);
    let _ = child.kill();
    let _ = child.wait();
    result
}

fn claude_query(child: &mut std::process::Child) -> Result<Value, String> {
    let mut input = child.stdin.take().ok_or("Claude Code input unavailable.")?;
    let output = child.stdout.take().ok_or("Claude Code output unavailable.")?;
    let (sender, lines) = mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output.take(8 * 1024 * 1024)).lines().map_while(Result::ok) {
            if sender.send(line).is_err() { break; }
        }
    });
    for (id, subtype) in [("models", "initialize"), ("usage", "get_usage")] {
        writeln!(input, "{}", json!({"type":"control_request","request_id":id,"request":{"subtype":subtype}}))
            .map_err(|_| "Claude Code closed before listing models.")?;
    }
    input.flush().map_err(|error| error.to_string())?;
    let mut models = None;
    let mut usage = None;
    let mut deadline = Instant::now() + MODELS_LIMIT;
    while models.is_none() || usage.is_none() {
        let line = match lines.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
            Ok(line) => line,
            Err(_) if models.is_some() => break,
            Err(RecvTimeoutError::Timeout) => return Err("Claude Code model listing timed out.".into()),
            Err(RecvTimeoutError::Disconnected) => return Err("Claude Code could not list models. Update it in provider setup.".into()),
        };
        let Ok(event) = serde_json::from_str::<Value>(&line) else { continue };
        if event["type"] != "control_response" { continue; }
        let reply = &event["response"];
        let succeeded = reply["subtype"] == "success";
        match reply["request_id"].as_str() {
            Some("models") if succeeded => {
                models = Some(claude_models(&reply["response"]));
                deadline = Instant::now() + USAGE_LIMIT;
            }
            Some("models") => return Err("Claude Code could not list models for this account.".into()),
            // Releases without this request answer with an error.
            Some("usage") => usage = Some(if succeeded { claude_usage(&reply["response"]) } else { None }),
            _ => {}
        }
    }
    let models = models.unwrap_or_default();
    if models.is_empty() { return Err("Claude Code returned no available models.".into()); }
    let usage = usage.flatten();
    let error = usage.is_none().then_some("Claude Code did not report an allowance for this account.");
    Ok(json!({"models":models,"usage":usage,"usageError":error}))
}

pub fn cursor(root: &Path, profile_id: Option<&str>) -> Result<Value, String> {
    Ok(json!({"models":agents::cursor_models(root, profile_id)?}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_catalog_skips_the_default_entry_and_keeps_effort_levels() {
        let models = claude_models(&json!({"models":[
            {"value":"default","displayName":"Default (recommended)"},
            {"value":"opus","displayName":"Opus","supportedEffortLevels":["low","high"]},
            {"value":"small"},
        ]}));
        assert_eq!(models.iter().map(|item| item["model"].as_str().unwrap()).collect::<Vec<_>>(), ["opus", "small"]);
        assert_eq!(models[0]["supportedReasoningEfforts"][1]["reasoningEffort"], "high");
        assert_eq!(models[1]["displayName"], "small");
        assert_eq!(models[1]["supportedReasoningEfforts"], json!([]));
    }

    #[test]
    fn claude_allowance_uses_the_shared_window_shape() {
        let usage = claude_usage(&json!({"rate_limits":{
            "five_hour":{"utilization":17.6,"resets_at":"2027-01-01T16:00:00+00:00"},
            "seven_day":{"utilization":39,"resets_at":null},
            "seven_day_opus":null,
            "seven_day_sonnet":{"utilization":5,"resets_at":null},
        }})).unwrap();
        let all = &usage["rateLimitsByLimitId"]["claude"];
        assert_eq!(all["primary"], json!({"usedPercent":18.0,"windowDurationMins":300,"resetsAt":1798819200_i64}));
        assert_eq!(all["secondary"]["windowDurationMins"], 10080);
        assert_eq!(usage["rateLimitsByLimitId"]["seven_day_sonnet"]["limitName"], "Sonnet");
        assert!(usage["rateLimitsByLimitId"].get("seven_day_opus").is_none());
        assert!(claude_usage(&json!({"rate_limits_available":false,"rate_limits":null})).is_none());
    }

    #[cfg(unix)]
    fn answer(script: &str) -> Result<Value, String> {
        let mut child = Command::new("sh").args(["-c", script])
            .stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let result = claude_query(&mut child);
        let _ = child.kill();
        let _ = child.wait();
        result
    }

    #[cfg(unix)]
    #[test]
    fn claude_models_survive_a_release_without_the_usage_request() {
        let models = r#"{"type":"control_response","response":{"subtype":"success","request_id":"models","response":{"models":[{"value":"opus"}]}}}"#;
        let refused = r#"{"type":"control_response","response":{"subtype":"error","request_id":"usage","error":"Unsupported"}}"#;
        let result = answer(&format!("read a; read b; echo noise; echo '{models}'; echo '{refused}'")).unwrap();
        assert_eq!(result["models"][0]["model"], "opus");
        assert!(result["usage"].is_null());
        assert!(answer("read a; read b; exit 1").is_err());
    }

    /// Queries the signed-in CLIs without sending a prompt:
    /// `GITCERBERUS_LIVE_CATALOG=1 cargo test live_catalogs -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_catalogs() {
        if std::env::var_os("GITCERBERUS_LIVE_CATALOG").is_none() { return; }
        let root = tempfile::tempdir().unwrap();
        for (provider, result) in [("claude", claude(root.path())), ("cursor", cursor(root.path(), None))] {
            match result {
                Ok(value) => println!("{provider}: {} models, first {}, usage {}", value["models"].as_array().unwrap().len(), value["models"][0], value["usage"]),
                Err(error) => println!("{provider}: {error}"),
            }
        }
    }
}
