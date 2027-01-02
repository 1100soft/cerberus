//! Recognize a reviewed merge that brings an approved delivery up to date.
//!
//! When a destination has moved, the approved commit cannot be published as it
//! is. An agent merges the two on a temporary branch and the merge gets its own
//! Review. Its destination comes from the receipt Cerberus saved for the first
//! approval. Branch names and settings written by an agent are not evidence.

use super::{ancestor, git, sha, DeliveryResult};
use crate::git::GitService;
use serde::Serialize;
use std::{fs, path::Path};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reconciliation {
    /// The persistent branch whose tracking authorizes the destination.
    pub original_source: String,
    pub approval_run: String,
    pub delivery_sha: String,
    /// The destination commit that was merged in.
    pub target_sha: String,
    pub remote_name: String,
    pub remote_url: String,
    pub destination_ref: String,
}

pub fn find(
    service: &GitService,
    repo: &Path,
    data: &Path,
    project: &str,
    commit: &str,
) -> Result<Option<Reconciliation>, String> {
    if !sha(commit) || project.is_empty() || !project.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')) {
        return Err("Invalid reconciliation identifier.".into());
    }
    let line = git(service, repo, &["rev-list", "--parents", "-n", "1", commit])?;
    let parents: Vec<&str> = line.split_whitespace().skip(1).collect();
    let [first, second] = parents[..] else {
        return Ok(None);
    };
    let entries = match fs::read_dir(data.join("delivery-receipts").join(project).join("publish")) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let mut found: Option<Reconciliation> = None;
    for entry in entries {
        let path = entry.map_err(|error| error.to_string())?.path();
        if path.extension().is_none_or(|extension| extension != "json") {
            continue;
        }
        // An unreadable receipt authorizes nothing and must not hide the others.
        let Some(receipt) = fs::read(&path).ok()
            .and_then(|bytes| serde_json::from_slice::<DeliveryResult>(&bytes).ok())
        else {
            continue;
        };
        // These dispositions follow every authorization check and mean that only
        // the moved destination prevented delivery.
        if receipt.schema != 1 || receipt.repository_id != project
            || !matches!(receipt.disposition.as_str(), "fallback" | "awaitingReview")
        {
            continue;
        }
        let (Some(input), Some(observed)) = (receipt.input, receipt.observed_tip) else {
            continue;
        };
        if input.release_plan.is_some() {
            continue;
        }
        let target = if input.delivery_sha == first {
            second
        } else if input.delivery_sha == second {
            first
        } else {
            continue;
        };
        if !ancestor(service, repo, &observed, target)? {
            continue;
        }
        let candidate = Reconciliation {
            original_source: input.reconciles.unwrap_or(input.source_branch),
            approval_run: receipt.approval_run,
            delivery_sha: input.delivery_sha,
            target_sha: target.into(),
            remote_name: input.remote_name,
            remote_url: input.remote_url,
            destination_ref: input.destination_ref,
        };
        if let Some(previous) = &found {
            if (&previous.original_source, &previous.remote_name, &previous.remote_url, &previous.destination_ref)
                != (&candidate.original_source, &candidate.remote_name, &candidate.remote_url, &candidate.destination_ref)
            {
                return Err("This merge matches approvals for different destinations.".into());
            }
        }
        found = Some(candidate);
    }
    Ok(found)
}
