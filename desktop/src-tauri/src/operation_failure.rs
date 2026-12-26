//! Failure evidence crossing native operation boundaries. Unknown transport
//! errors never establish that no turn started.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    PreTurn,
    Accepted,
    Uncertain,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationFailure {
    pub version: u8,
    pub category: String,
    pub diagnostic: String,
    pub phase: Phase,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_seconds: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cancelled: Option<bool>,
}

impl OperationFailure {
    pub fn new(category: &str, diagnostic: impl Into<String>, phase: Phase) -> Self {
        Self {
            version: 1,
            category: category.into(),
            diagnostic: diagnostic.into(),
            phase,
            retry_after_seconds: None,
            session_id: None,
            cancelled: None,
        }
    }
    pub fn preflight(category: &str, diagnostic: impl Into<String>) -> Self {
        Self::new(category, diagnostic, Phase::PreTurn)
    }
    pub fn with_session(mut self, session: Option<&str>) -> Self {
        self.session_id = session.map(str::to_owned);
        self
    }
    pub fn cancelled(mut self) -> Self {
        self.cancelled = Some(true);
        self
    }
    pub fn redact(mut self, secret: &str) -> Self {
        if !secret.is_empty() {
            self.diagnostic = self.diagnostic.replace(secret, "[redacted]");
        }
        self
    }
    pub fn event(&self) -> serde_json::Value {
        serde_json::json!({"type":"automation.failure","failure":self})
    }
    pub fn emit_profile(&self, output: &tauri::ipc::Channel<crate::setup_terminal::SetupOutput>) {
        let _ = output.send(crate::setup_terminal::SetupOutput {
            text: format!("{}\n", self.event()),
        });
    }
    pub fn http_category(status: u16) -> &'static str {
        match status {
            401 => "authentication",
            403 => "configuration",
            429 => "usageLimit",
            500..=599 => "providerOutage",
            400 | 422 => "configuration",
            _ => "unknown",
        }
    }
}

impl std::fmt::Display for OperationFailure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.diagnostic)
    }
}
impl From<String> for OperationFailure {
    fn from(diagnostic: String) -> Self {
        Self::new("unknown", diagnostic, Phase::Uncertain)
    }
}
impl From<&str> for OperationFailure {
    fn from(diagnostic: &str) -> Self {
        diagnostic.to_owned().into()
    }
}
