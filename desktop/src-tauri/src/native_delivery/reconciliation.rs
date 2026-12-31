//! Merge candidate preparation under the native delivery repository lock.

use super::{git, write_receipt, DeliveryResult};
use crate::git::GitService;
use std::path::Path;

/// Keep the candidate in the existing app-owned checkout. The normal commit
/// intake observes the correction branch and sends its newly created SHA to Review.
pub(super) fn prepare(
    service: &GitService,
    repo: &Path,
    data: &Path,
    project: &str,
    approval_id: &str,
    source: &str,
    remote: &str,
    reference: &str,
    reviewed: &str,
    target: &str,
    journal: &Path,
    mut result: DeliveryResult,
) -> Result<DeliveryResult, String> {
    // Use the same receipt and checkout ID when retrying interrupted preparation.
    result.disposition = "merging".into();
    write_receipt(journal, &result)?;

    let checkout_id = format!("delivery-{approval_id}");
    let branch = format!("correction/{checkout_id}");
    let checkout =
        crate::automation_worktrees::prepare(data, repo, project, &checkout_id, Some(reviewed))?;
    let _activity = crate::automation_worktrees::activate(&checkout_id);
    let current_branch = git(service, &checkout, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if current_branch == format!("private/automation-{checkout_id}") {
        if !git(
            service,
            &checkout,
            &["status", "--porcelain", "--untracked-files=all"],
        )?
        .is_empty()
        {
            return Err("Delivery checkout contains existing changes.".into());
        }
        git(service, &checkout, &["switch", "-c", &branch])?;
        for (key, value) in [
            (
                "target",
                reference
                    .strip_prefix("refs/heads/")
                    .ok_or("Invalid merge destination.")?,
            ),
            ("remote", remote),
            ("revision-run", approval_id),
            ("revision-source", source),
            ("revision-checkpoint", reviewed),
        ] {
            git(
                service,
                &checkout,
                &["config", &format!("branch.{branch}.cerberus-{key}"), value],
            )?;
        }
    } else if current_branch != branch {
        return Err("Delivery checkout changed branches.".into());
    }
    let head = git(service, &checkout, &["rev-parse", "HEAD"])?;
    if head == reviewed {
        if !git(
            service,
            &checkout,
            &["status", "--porcelain", "--untracked-files=all"],
        )?
        .is_empty()
        {
            result.disposition = "fallback".into();
            result.explanation = "The existing reconciliation checkout contains unresolved changes; inspect it in place.".into();
            result.candidate = Some(
                serde_json::json!({"branch":branch,"checkout":checkout,"base":reviewed,"target":target}),
            );
            return Ok(result);
        }
        if let Err(error) = git(
            service,
            &checkout,
            &["merge", "--no-ff", "--no-edit", target],
        ) {
            result.disposition = "fallback".into();
            result.explanation = format!("Native reconciliation requires agent judgment: {error}");
            result.candidate = Some(
                serde_json::json!({"branch":branch,"checkout":checkout,"base":reviewed,"target":target}),
            );
            return Ok(result);
        }
    }
    let candidate = git(service, &checkout, &["rev-parse", "HEAD"])?;
    let parents = git(
        service,
        &checkout,
        &["rev-list", "--parents", "-n", "1", &candidate],
    )?;
    if parents != format!("{candidate} {reviewed} {target}") {
        return Err(
            "Reconciliation commit does not preserve the exact approved and target parents.".into(),
        );
    }
    git(
        service,
        &checkout,
        &["diff", "--check", reviewed, &candidate],
    )?;
    if !git(
        service,
        &checkout,
        &["status", "--porcelain", "--untracked-files=all"],
    )?
    .is_empty()
    {
        return Err("Reconciliation checkout has uncommitted changes.".into());
    }
    result.disposition = "awaitingReview".into();
    result.candidate = Some(
        serde_json::json!({"branch":branch,"sha":candidate,"checkout":checkout,"base":reviewed,"target":target}),
    );
    result.explanation = "Reconciliation candidate retained for ordinary commit Review.".into();
    Ok(result)
}
