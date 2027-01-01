//! Verify the retained Review approval and the completed architecture review
//! that authorize a staged delivery before resolving its destination.

use crate::{architecture_commit, automation_logs, handoffs};
use serde_json::Value;
use std::path::Path;

pub(super) fn verify(
    repo: &Path,
    approval: &Value,
    logs: &[automation_logs::Summary],
    route: &str,
    review_run: &str,
    id: &str,
    reviewed: &str,
    delivery_sha: &str,
) -> Result<(), String> {
    let staged = handoffs::retained_delivery_payload(repo, "architecture-reviewed", review_run)?;
    let mut original = staged
        .pointer("/delivery/approval")
        .cloned()
        .ok_or("Missing original staged approval.")?;
    let mut forwarded = approval.clone();
    for key in ["deliverySha", "architectureReviewRun", "architecturePaths"] {
        forwarded
            .as_object_mut()
            .ok_or("Invalid delivery payload.")?
            .remove(key);
    }
    if original.get("reviewRun").is_none() {
        original["reviewRun"] = serde_json::json!(review_run);
    }
    if original != forwarded
        || staged.pointer("/delivery/route").and_then(Value::as_str) != Some(route)
    {
        return Err("Staged delivery changed the original approval.".into());
    }
    let child_log = logs
        .iter()
        .find(|log| {
            log.run_id == id
                && log.status == "completed"
                && log.kind == "agent"
                && log.context.architecture_staged == Some(true)
                && log
                    .emitted_handoffs
                    .as_ref()
                    .is_some_and(|names| names.iter().any(|n| n == route))
        })
        .ok_or("Missing completed staged architecture run.")?;
    if delivery_sha != reviewed {
        if approval["architectureReviewRun"] != id
            || child_log.context.commit_sha.as_deref() != Some(delivery_sha)
        {
            return Err("Architecture child lacks its exact completed review.".into());
        }
        let change = serde_json::to_value(architecture_commit::inspect(repo, delivery_sha, false)?)
            .map_err(|e| e.to_string())?;
        if change["parentSha"] != reviewed
            || change["diagnostics"] != ""
            || change["paths"] != approval["architecturePaths"]
            || !change["paths"]
                .as_array()
                .is_some_and(|paths| !paths.is_empty())
        {
            return Err(
                "Architecture child differs from the reviewed direct-child evidence.".into(),
            );
        }
    }
    Ok(())
}
