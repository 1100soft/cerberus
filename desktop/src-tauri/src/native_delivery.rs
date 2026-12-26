//! Delivery of a retained Review approval, independent of the current checkout.
use crate::{automation_logs, git::GitService, handoffs};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs, io::Write, path::Path};

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DeliveryInput {
    schema: u32,
    repository_id: String,
    source_branch: String,
    reviewed_sha: String,
    delivery_sha: String,
    remote_name: String,
    remote_url: String,
    destination_ref: String,
    approved_target_tip: Option<String>,
    approval_run: String,
    authorization_type: String,
    release_plan: Option<Value>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DeliveryResult {
    schema: u32,
    disposition: String,
    repository_id: String,
    approval_run: String,
    emission_id: String,
    approval: Value,
    observed_tip: Option<String>,
    verified_tip: Option<String>,
    explanation: String,
    #[serde(default)]
    emitted: Vec<String>,
    #[serde(default)]
    continuation: Option<Value>,
    #[serde(default)]
    candidate: Option<Value>,
    #[serde(default)]
    input: Option<DeliveryInput>,
}

fn field<'a>(value: &'a Value, key: &str) -> Result<&'a str, String> {
    value[key]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("Delivery approval requires {key}."))
}

fn sha(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn git(service: &GitService, repo: &Path, args: &[&str]) -> Result<String, String> {
    service.text(repo, args).map_err(|error| error.to_string())
}

fn remote_tip(
    service: &GitService,
    repo: &Path,
    remote: &str,
    reference: &str,
) -> Result<Option<String>, String> {
    let output = git(
        service,
        repo,
        &["ls-remote", "--heads", "--", remote, reference],
    )?;
    if output.is_empty() {
        return Ok(None);
    }
    let (tip, found) = output
        .split_once('\t')
        .ok_or("Invalid remote lookup response.")?;
    if found != reference || !sha(tip) {
        return Err("Remote lookup did not return the exact destination.".into());
    }
    Ok(Some(tip.into()))
}

fn ancestor(_service: &GitService, repo: &Path, base: &str, tip: &str) -> Result<bool, String> {
    let output = std::process::Command::new("git")
        .current_dir(repo)
        .args(["merge-base", "--is-ancestor", base, tip])
        .output()
        .map_err(|e| e.to_string())?;
    match output.status.code() {
        Some(0) => Ok(true),
        Some(1) => Ok(false),
        _ => Err("Could not verify exact commit ancestry.".into()),
    }
}

fn verify_review_context(
    repo: &Path,
    review: &automation_logs::Summary,
    reviewed: &str,
    source: &str,
) -> Result<(), String> {
    if review.context.commit_sha.as_deref() == Some(reviewed)
        && review.context.branch.as_deref() == Some(source)
    {
        return Ok(());
    }
    if review
        .context
        .commit_sha
        .as_ref()
        .is_some_and(|v| v != reviewed)
        || review.context.branch.as_ref().is_some_and(|v| v != source)
    {
        return Err("Approval differs from the exact Review event.".into());
    }
    if review.context.handoff_name.as_deref() == Some("review") {
        let input = handoffs::retained_delivery_payload(
            repo,
            "review",
            review
                .context
                .handoff_id
                .as_deref()
                .ok_or("Missing original Review input.")?,
        )?;
        let input_sha = input
            .get("reviewedSha")
            .or_else(|| input.get("candidateSha"))
            .or_else(|| input.get("commitSha"));
        if input_sha.and_then(Value::as_str) == Some(reviewed) && input["sourceBranch"] == source {
            return Ok(());
        }
    }
    Err("No exact source branch and SHA in the retained Review event.".into())
}

fn execute(
    service: &GitService,
    repo: &Path,
    data: &Path,
    repository_id: &str,
    route: &str,
    claimed_id: &str,
    id: &str,
    run_id: &str,
    journal: &Path,
    outputs: &[String],
    allow_merge: bool,
    db: Option<&crate::db::Database>,
) -> Result<DeliveryResult, String> {
    if !matches!(route, "publish" | "integrate") {
        return Err("Expected a publication or integration approval.".into());
    }
    let approval = handoffs::delivery_payload(repo, route, claimed_id)?;
    if approval.get("schema").is_some_and(|v| v != 1) {
        return Err("Unknown delivery approval schema.".into());
    }
    if approval.get("authorizationType").is_some_and(|value| {
        !matches!(
            value.as_str(),
            Some(
                "trackedPublication"
                    | "verifiedSameName"
                    | "reviewedRevision"
                    | "ciCorrection"
                    | "releasePreparation"
            )
        )
    }) {
        return Err("Unknown explicit delivery authorization type.".into());
    }
    let reviewed = field(&approval, "reviewedSha")?;
    if !sha(reviewed) {
        return Err("Invalid reviewed SHA.".into());
    }
    let review_run = match approval.get("reviewRun") {
        Some(_) => field(&approval, "reviewRun")?,
        None => id,
    };
    if approval
        .get("repositoryId")
        .is_some_and(|value| value != repository_id)
    {
        return Err("Approval project differs from delivery project.".into());
    }
    let delivery_sha = match approval.get("deliverySha") {
        Some(_) => field(&approval, "deliverySha")?,
        None => reviewed,
    };
    if !sha(delivery_sha) {
        return Err("Invalid delivery SHA.".into());
    }
    // The scheduler records the originating commit and actual emitted route.
    // A retained payload alone cannot authorize a push.
    let logs = automation_logs::list_repository(data, repository_id)?;
    let source = field(&approval, "sourceBranch")?;
    let legacy_release = route == "publish"
        && review_run != id
        && approval["integrateRun"] == id
        && approval.pointer("/variables/release") == Some(&Value::Bool(true));
    let expected_route = if legacy_release { "integrate" } else { route };
    let review = logs
        .iter()
        .find(|log| {
            log.run_id == review_run
                && log.kind == "agent"
                && log.status == "completed"
                && log.emitted_handoffs.as_ref().is_some_and(|names| {
                    names
                        .iter()
                        .any(|name| name == expected_route || name == "architecture-reviewed")
                })
        })
        .ok_or("No completed Review run confirms this approval.")?;
    let original_source = if legacy_release {
        let original = handoffs::retained_delivery_payload(repo, "integrate", review_run)?;
        let continuation = logs
            .iter()
            .find(|log| {
                log.run_id == id
                    && log.status == "completed"
                    && log.kind == "agent"
                    && log
                        .emitted_handoffs
                        .as_ref()
                        .is_some_and(|names| names.iter().any(|name| name == "publish"))
            })
            .ok_or("Release continuation has no completed integrating producer.")?;
        let incoming_name = continuation
            .context
            .handoff_name
            .as_deref()
            .ok_or("Release continuation has no integration input.")?;
        let incoming_id = continuation
            .context
            .handoff_id
            .as_deref()
            .ok_or("Release continuation has no integration approval ID.")?;
        let original_input = handoffs::delivery_emission_id(repo, incoming_name, incoming_id)?;
        if original_input != review_run
            || !matches!(incoming_name, "integrate" | "delivery-fallback")
        {
            return Err(
                "Release continuation does not name the original integration approval.".into(),
            );
        }
        if incoming_name == "delivery-fallback" {
            let fallback = handoffs::retained_delivery_payload(repo, incoming_name, incoming_id)?;
            if fallback.pointer("/nativeDelivery/route") != Some(&Value::String("integrate".into()))
                || fallback.pointer("/variables/nativeIntegrate") != Some(&Value::Bool(true))
                || producer_readiness(repo, data, repository_id, incoming_name, incoming_id)?.state
                    != "ready"
            {
                return Err(
                    "Release continuation has no verified native integration fallback receipt."
                        .into(),
                );
            }
        }
        let original_plan = original
            .get("releasePlan")
            .or_else(|| original.pointer("/release/releasePlan"));
        let plan = approval
            .get("releasePlan")
            .or_else(|| approval.pointer("/release/releasePlan"));
        if original_plan != plan
            || plan.is_none()
            || plan.and_then(|p| p["sourceBranch"].as_str()) != Some(source)
            || [
                "reviewedSha",
                "reviewRun",
                "documentationReviewed",
                "documentationPaths",
            ]
            .iter()
            .any(|key| original[*key] != approval[*key])
        {
            return Err(
                "Legacy release continuation changed its original integration approval.".into(),
            );
        }
        field(&original, "sourceBranch")?.to_owned()
    } else {
        source.to_owned()
    };
    verify_review_context(repo, review, reviewed, &original_source)?;
    if approval["localOnly"] == true {
        return Err("Local-only approval cannot authorize delivery.".into());
    }
    let mut result = DeliveryResult {
        schema: 1,
        disposition: "fallback".into(),
        repository_id: repository_id.into(),
        approval_run: review_run.into(),
        emission_id: id.into(),
        approval: approval.clone(),
        observed_tip: None,
        verified_tip: None,
        explanation: String::new(),
        emitted: Vec::new(),
        continuation: None,
        candidate: None,
        input: None,
    };
    let trailers = git(service, repo, &["show", "-s", "--format=%(trailers:key=Cerberus-Release,key=Cerberus-Release-Run,key=Cerberus-Release-Tag,key=Cerberus-Release-Source)", reviewed])?;
    let release = approval.get("releasePlan").is_some()
        || approval.get("release").is_some()
        || approval.pointer("/variables/release") == Some(&Value::Bool(true))
        || !trailers.is_empty()
        || config_value(
            service,
            repo,
            &format!("branch.{source}.cerberus-release-phase"),
        )?
        .is_some()
        || config_value(
            service,
            repo,
            &format!("branch.{source}.cerberus-release-run"),
        )?
        .is_some();
    // Verify staged architecture approval against the retained original and
    // the scheduler's completed child-review record before using a child SHA.
    if review_run != id && !legacy_release {
        let staged =
            handoffs::retained_delivery_payload(repo, "architecture-reviewed", review_run)?;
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
            let change = serde_json::to_value(crate::architecture_commit::inspect(
                repo,
                delivery_sha,
                false,
            )?)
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
    } else if delivery_sha != reviewed || approval.get("architectureReviewRun").is_some() {
        return Err("Architecture child lacks staged approval provenance.".into());
    }

    // Ordinary revision integration is authorized by the original saved
    // Review and the persistent source's unchanged tracking configuration.
    let (source_for_tracking, remote, reference, url, observed) = if route == "integrate" {
        let prefix = format!("branch.{source}.cerberus-");
        let config = |key: &str| {
            git(
                service,
                repo,
                &["config", "--get-all", &format!("{prefix}{key}")],
            )
        };
        if release {
            let plan = approval
                .get("releasePlan")
                .or_else(|| approval.pointer("/release/releasePlan"))
                .ok_or("Release integration lacks the original plan.")?;
            let source_branch = field(plan, "sourceBranch")?;
            let remote = field(plan, "remoteName")?;
            let reference = format!("refs/heads/{source_branch}");
            let url = field(plan, "remoteUrl")?;
            if config("target")? != source_branch
                || config("remote")? != remote
                || config("release-run")? != field(plan, "requestRun")?
                || config("release-source")? != field(plan, "sourceSha")?
                || config("release-phase")? != "prepare"
                || serde_json::from_str::<Value>(&config("release-plan")?)
                    .map_err(|e| e.to_string())?
                    != *plan
                || field(&approval, "targetRemote")? != remote
                || field(&approval, "targetRef")? != reference
            {
                return Err(
                    "Release preparation integration changed its original authorization.".into(),
                );
            }
            let observed = approval
                .get("upstreamSha")
                .or_else(|| approval.get("targetSha"))
                .ok_or("Release approval lacks observed development target.")?
                .clone();
            if !observed.as_str().is_some_and(sha) {
                return Err("Release development target must exist.".into());
            }
            (
                source_branch.into(),
                remote.into(),
                reference,
                url.into(),
                observed,
            )
        } else if let Ok(original_run) = config("revision-run") {
            let original_source = config("revision-source")?;
            let checkpoint = config("revision-checkpoint")?;
            let original = handoffs::retained_delivery_payload(repo, "publish", &original_run)?;
            if original["reviewedSha"] != checkpoint
                || original["sourceBranch"] != original_source
                || !sha(&checkpoint)
                || !ancestor(service, repo, &checkpoint, reviewed)?
                || !logs.iter().any(|log| {
                    log.run_id == original_run
                        && log.status == "completed"
                        && log.context.commit_sha.as_deref() == Some(&checkpoint)
                        && log.context.branch.as_deref() == Some(&original_source)
                        && log
                            .emitted_handoffs
                            .as_ref()
                            .is_some_and(|names| names.iter().any(|n| n == "publish"))
                })
            {
                return Err(
                    "Revision integration does not preserve the original Review evidence.".into(),
                );
            }
            let remote = field(&original, "remoteName")?.to_owned();
            let reference = field(&original, "upstreamRef")?.to_owned();
            if config("remote")? != remote
                || format!("refs/heads/{}", config("target")?) != reference
                || field(&approval, "targetRemote")? != remote
                || field(&approval, "targetRef")? != reference
                || field(&approval, "remoteUrl")? != field(&original, "remoteUrl")?
            {
                return Err(
                    "Revision integration changed the original publication destination.".into(),
                );
            }
            if release
                || original.get("releasePlan").is_some()
                || original.pointer("/variables/release") == Some(&Value::Bool(true))
            {
                result.explanation =
                    "Release integration requires its original release preparation authorization."
                        .into();
                return Ok(result);
            }
            let previous = original
                .get("upstreamSha")
                .ok_or("Missing original observed target.")?;
            let observed = approval
                .get("upstreamSha")
                .or_else(|| approval.get("targetSha"))
                .ok_or("Revision approval lacks its observed target.")?
                .clone();
            if observed.is_null()
                && (!previous.is_null()
                    || original["firstPublication"] != true
                    || approval["firstPublication"] != true)
            {
                return Err("Missing original branch creation authorization.".into());
            }
            if git(
                service,
                repo,
                &[
                    "rev-parse",
                    "--verify",
                    &format!("refs/heads/{original_source}"),
                ],
            )? != checkpoint
            {
                return Err("Original source branch moved since the revision checkpoint.".into());
            }
            (
                original_source,
                remote,
                reference,
                field(&original, "remoteUrl")?.to_owned(),
                observed,
            )
        } else {
            let Some(db) = db else {
                result.explanation =
                    "Integration requires verified original CI authorization.".into();
                return Ok(result);
            };
            let Some(destination) = ci_destination(
                service,
                repo,
                db,
                repository_id,
                source,
                reviewed,
                &approval,
                || current_ci_runs(db, repository_id),
            )?
            else {
                result.explanation =
                    "CI branch authorization could not be established mechanically.".into();
                return Ok(result);
            };
            destination
        }
    } else {
        if crate::branch_listing::temporary(source)
            || config_value(service, repo, &format!("branch.{source}.cerberus-target"))?.is_some()
        {
            return Err("Correction branch requires integration authorization.".into());
        }
        if approval
            .get("targetRemote")
            .is_some_and(|v| v != &approval["remoteName"])
            || approval
                .get("targetRef")
                .is_some_and(|v| v != &approval["upstreamRef"])
        {
            return Err("Conflicting publication authorization.".into());
        }
        let observed = approval
            .get("upstreamSha")
            .ok_or("Approval is missing the observed upstream tip.")?
            .clone();
        if observed.is_null() && approval["firstPublication"] != true {
            return Err("Missing branch creation authorization.".into());
        }
        (
            source.to_owned(),
            field(&approval, "remoteName")?.to_owned(),
            field(&approval, "upstreamRef")?.to_owned(),
            field(&approval, "remoteUrl")?.to_owned(),
            observed,
        )
    };
    let (remote, reference, url) = (remote.as_str(), reference.as_str(), url.as_str());
    let authorization = if release {
        "releasePreparation"
    } else if route == "integrate" {
        if config_value(
            service,
            repo,
            &format!("branch.{source}.cerberus-revision-run"),
        )?
        .is_some()
        {
            "reviewedRevision"
        } else {
            "ciCorrection"
        }
    } else if approval["upstreamResolution"] == "verified-same-name" {
        "verifiedSameName"
    } else {
        "trackedPublication"
    };
    if approval
        .get("authorizationType")
        .is_some_and(|value| value != authorization)
    {
        return Err("Unknown or conflicting explicit delivery authorization.".into());
    }
    result.input = Some(DeliveryInput {
        schema: 1,
        repository_id: repository_id.into(),
        source_branch: source.into(),
        reviewed_sha: reviewed.into(),
        delivery_sha: delivery_sha.into(),
        remote_name: remote.into(),
        remote_url: url.into(),
        destination_ref: reference.into(),
        approved_target_tip: observed.as_str().map(str::to_owned),
        approval_run: review_run.into(),
        authorization_type: authorization.into(),
        release_plan: approval
            .get("releasePlan")
            .or_else(|| approval.pointer("/release/releasePlan"))
            .cloned(),
    });

    if url::Url::parse(url).is_ok_and(|url| {
        matches!(url.scheme(), "http" | "https")
            && (!url.username().is_empty() || url.password().is_some())
    }) {
        return Err("Delivery approval contains credentials in its remote URL.".into());
    }

    if remote == "."
        || remote.starts_with('-')
        || remote.chars().any(|c| c.is_whitespace() || c.is_control())
        || !reference.starts_with("refs/heads/")
    {
        return Err("Invalid destination.".into());
    }
    git(service, repo, &["check-ref-format", reference])?;
    let source_ref = format!("refs/heads/{source}");
    git(service, repo, &["check-ref-format", &source_ref])?;
    if !(observed.as_str().is_some_and(sha) || observed.is_null()) {
        return Err("Invalid observed target.".into());
    }
    {
        verify_tracking(
            service,
            repo,
            db,
            repository_id,
            &source_for_tracking,
            remote,
            reference,
            url,
            &approval,
            &observed,
        )?;
        for args in [
            ["remote", "get-url", "--all", "--", remote].as_slice(),
            ["remote", "get-url", "--push", "--all", "--", remote].as_slice(),
        ] {
            if git(service, repo, args)? != url {
                return Err(
                    "Approved remote URL differs from configured fetch or push URL.".into(),
                );
            }
        }
        if git(
            service,
            repo,
            &["rev-parse", "--verify", &format!("{reviewed}^{{commit}}")],
        )? != reviewed
        {
            return Err("Reviewed commit is unavailable.".into());
        }
        if git(
            service,
            repo,
            &[
                "rev-parse",
                "--verify",
                &format!("{delivery_sha}^{{commit}}"),
            ],
        )? != delivery_sha
        {
            return Err("Delivery commit is unavailable.".into());
        }
        let release_plan = if release {
            if delivery_sha != reviewed {
                return Err("Release requires exact reviewed preparation SHA.".into());
            }
            if !outputs.iter().any(|n| n == "release-ready") {
                return Err("Release approval requires a configured release-ready output.".into());
            }
            let (plan, completed) = verify_release(
                service, repo, &approval, remote, url, reference, reviewed, &logs,
            )?;
            if completed {
                result.disposition = "alreadyReleased".into();
                result.explanation =
                    "Existing release and source tags match the original approved plan.".into();
                return Ok(result);
            }
            Some(plan)
        } else {
            None
        };
        let tip = remote_tip(service, repo, remote, reference)?;
        result.observed_tip = tip.clone();
        if let Some(target) = &tip {
            // Fetch only objects, without updating the checkout, tags, or local branch.
            git(
                service,
                repo,
                &[
                    "fetch",
                    "--no-tags",
                    "--no-write-fetch-head",
                    "--refmap=",
                    "--",
                    remote,
                    reference,
                ],
            )?;
            if ancestor(service, repo, delivery_sha, target)? {
                if remote_tip(service, repo, remote, reference)? != tip {
                    return Err("Remote moved during already-delivered verification. Retry with refreshed evidence.".into());
                }
                if release && target != delivery_sha {
                    return Err(
                        "Release development target advanced beyond its reviewed SHA.".into(),
                    );
                }
                result.disposition = "alreadyDelivered".into();
                result.verified_tip = tip;
                if let Some(plan) = release_plan {
                    result.continuation = Some(release_ready(&approval, plan, reviewed, run_id));
                }
                return Ok(result);
            }
            if let Some(previous) = observed.as_str() {
                if !ancestor(service, repo, previous, target)? {
                    return Err(
                        "Remote target no longer contains the approved observed tip.".into(),
                    );
                }
            }
            if !ancestor(service, repo, target, delivery_sha)? {
                if allow_merge
                    && !release
                    && route == "publish"
                    && delivery_sha == reviewed
                    && review_run == id
                {
                    if git(service, repo, &["rev-parse", "--verify", &source_ref])? != reviewed {
                        return Err(
                            "Source branch moved since approval; fresh review required.".into()
                        );
                    }
                    result.disposition = "merging".into();
                    write_receipt(journal, &result)?;
                    return reconcile_merge(
                        service,
                        repo,
                        data,
                        repository_id,
                        id,
                        source,
                        remote,
                        reference,
                        reviewed,
                        target,
                        result,
                    );
                }
                result.explanation =
                    "Target diverged. Review an isolated reconciliation before delivery.".into();
                return Ok(result);
            }
        } else if !observed.is_null() {
            return Err("Previously existing target disappeared.".into());
        }
        if git(service, repo, &["rev-parse", "--verify", &source_ref])? != reviewed {
            return Err("Source branch moved since approval; fresh review required.".into());
        }
        if remote_tip(service, repo, remote, reference)? != tip {
            return Err(
                "Remote moved during delivery preparation. Retry with refreshed evidence.".into(),
            );
        }
        // Persist intent before the only remote mutation. If interrupted,
        // the next run rechecks the exact remote and reconciles the effect.
        result.disposition = "prepared".into();
        write_receipt(journal, &result)?;
        verify_tracking(
            service,
            repo,
            db,
            repository_id,
            &source_for_tracking,
            remote,
            reference,
            url,
            &approval,
            &observed,
        )?;
        if git(service, repo, &["remote", "get-url", "--all", "--", remote])? != url
            || git(
                service,
                repo,
                &["remote", "get-url", "--push", "--all", "--", remote],
            )? != url
        {
            return Err("Remote URL changed before publication.".into());
        }
        if git(service, repo, &["rev-parse", "--verify", &source_ref])? != reviewed {
            return Err("Source branch moved during delivery preparation.".into());
        }
        let refspec = format!("{delivery_sha}:{reference}");
        git(
            service,
            repo,
            &[
                "-c",
                "push.followTags=false",
                "-c",
                &format!("remote.{remote}.mirror=false"),
                "push",
                "--recurse-submodules=no",
                "--",
                remote,
                &refspec,
            ],
        )?;
        let verified = remote_tip(service, repo, remote, reference)?;
        if verified.as_deref() != Some(delivery_sha) {
            return Err("Could not verify the exact published SHA.".into());
        }
        result.disposition = "delivered".into();
        result.verified_tip = verified;
        if let Some(plan) = release_plan {
            let (_, completed) = verify_release(
                service, repo, &approval, remote, url, reference, reviewed, &logs,
            )?;
            if completed {
                result.disposition = "alreadyReleased".into();
                return Ok(result);
            }
            result.continuation = Some(release_ready(&approval, plan, reviewed, run_id));
        }
        Ok(result)
    }
}

type Destination = (String, String, String, String, Value);

fn config_value(_service: &GitService, repo: &Path, key: &str) -> Result<Option<String>, String> {
    // Git exits 1 for an absent key; other failures cannot authorize fallback.
    let output = std::process::Command::new("git")
        .current_dir(repo)
        .args(["config", "--get-all", key])
        .output()
        .map_err(|e| e.to_string())?;
    match output.status.code() {
        Some(0) => Ok(Some(
            String::from_utf8(output.stdout)
                .map_err(|e| e.to_string())?
                .trim()
                .to_owned(),
        )),
        Some(1) => Ok(None),
        _ => Err(format!("Could not read Git configuration {key}.")),
    }
}

fn verify_tracking(
    service: &GitService,
    repo: &Path,
    db: Option<&crate::db::Database>,
    project: &str,
    source: &str,
    remote: &str,
    reference: &str,
    url: &str,
    approval: &Value,
    observed: &Value,
) -> Result<(), String> {
    let configured_remote = config_value(service, repo, &format!("branch.{source}.remote"))?;
    let configured_ref = config_value(service, repo, &format!("branch.{source}.merge"))?;
    if configured_remote.as_deref() == Some(remote) && configured_ref.as_deref() == Some(reference)
    {
        return Ok(());
    }
    if configured_remote.is_some()
        || configured_ref.is_some()
        || approval["upstreamResolution"] != "verified-same-name"
        || crate::branch_listing::temporary(source)
        || reference != format!("refs/heads/{source}")
        || observed.is_null()
    {
        return Err("Source branch tracking differs from the approved destination.".into());
    }
    let canonical = db
        .ok_or("Project repository identity is unavailable.")?
        .list()?
        .into_iter()
        .find(|item| item.id == project)
        .and_then(|item| item.canonical_remote)
        .ok_or("Project has no bound canonical remote.")?;
    if crate::git::canonical_remote(url) != canonical {
        return Err("Approval remote differs from the bound project repository.".into());
    }
    let names = git(service, repo, &["remote"])?;
    let mut matches = Vec::new();
    for name in names.lines() {
        let fetch = git(service, repo, &["remote", "get-url", "--all", "--", name])?;
        let push = git(
            service,
            repo,
            &["remote", "get-url", "--push", "--all", "--", name],
        )?;
        if !fetch.contains('\n')
            && !push.contains('\n')
            && crate::git::canonical_remote(&fetch) == canonical
            && crate::git::canonical_remote(&push) == canonical
        {
            matches.push(name);
        }
    }
    if matches != [remote] || remote_tip(service, repo, remote, reference)?.is_none() {
        return Err(
            "Same-name publication requires a unique bound remote and existing exact branch."
                .into(),
        );
    }
    Ok(())
}

fn current_ci_runs(
    db: &crate::db::Database,
    project: &str,
) -> Result<Vec<crate::github::CiRun>, String> {
    if crate::is_azure_repository(db, project)? {
        crate::azure::ci_runs(db, project)
    } else {
        crate::github::ci_runs(db, project)
    }
    .map_err(|e| e.message)
}

fn ci_destination(
    service: &GitService,
    repo: &Path,
    db: &crate::db::Database,
    project: &str,
    source: &str,
    reviewed: &str,
    approval: &Value,
    ci_lookup: impl FnOnce() -> Result<Vec<crate::github::CiRun>, String>,
) -> Result<Option<Destination>, String> {
    let prefix = format!("branch.{source}.cerberus-");
    let read = |key: &str| config_value(service, repo, &format!("{prefix}{key}"));
    let (Some(run), Some(failed), Some(target), Some(remote)) = (
        read("failed-run")?,
        read("failed-commit")?,
        read("target")?,
        read("remote")?,
    ) else {
        return Ok(None);
    };
    if !sha(&failed)
        || !ancestor(service, repo, &failed, reviewed)?
        || crate::branch_listing::temporary(&target)
    {
        return Ok(None);
    }
    if config_value(service, repo, "cerberus.ciTarget")?.is_some_and(|policy| policy != target) {
        return Ok(None);
    }
    let reference = format!("refs/heads/{target}");
    if field(approval, "targetRemote")? != remote || field(approval, "targetRef")? != reference {
        return Err("CI integration target conflicts with its saved correction contract.".into());
    }
    let url = field(approval, "remoteUrl")?;
    let canonical = db
        .list()?
        .into_iter()
        .find(|item| item.id == project)
        .and_then(|item| item.canonical_remote)
        .ok_or("Missing project repository identity.")?;
    if crate::git::canonical_remote(url) != canonical {
        return Err("CI target differs from the bound project repository.".into());
    }
    if remote.starts_with('-')
        || remote == "."
        || git(
            service,
            repo,
            &["remote", "get-url", "--all", "--", &remote],
        )? != url
        || git(
            service,
            repo,
            &["remote", "get-url", "--push", "--all", "--", &remote],
        )? != url
    {
        return Err("CI correction remote differs from its approved URL.".into());
    }
    let runs = ci_lookup()?;
    if !runs.iter().any(|item| {
        item.html_url == run
            && item.head_sha == failed
            && item.head_branch.as_deref() == Some(&target)
            && matches!(
                item.conclusion.as_deref(),
                Some("failure" | "timed_out" | "action_required" | "startup_failure")
            )
    }) {
        return Ok(None);
    }
    // A CI ref name may represent a tag. A colliding tag or absent branch
    // requires the separately verified release/tag integration policy.
    let tag = format!("refs/tags/{target}");
    if !git(
        service,
        repo,
        &["ls-remote", "--refs", "--tags", "--", &remote, &tag],
    )?
    .is_empty()
    {
        return Ok(None);
    }
    let Some(tip) = remote_tip(service, repo, &remote, &reference)? else {
        return Ok(None);
    };
    git(
        service,
        repo,
        &[
            "fetch",
            "--no-tags",
            "--no-write-fetch-head",
            "--refmap=",
            "--",
            &remote,
            &reference,
        ],
    )?;
    if !ancestor(service, repo, &failed, &tip)? {
        return Ok(None);
    }
    let observed = approval
        .get("upstreamSha")
        .or_else(|| approval.get("targetSha"))
        .ok_or("CI approval is missing the observed target.")?
        .clone();
    if !observed.as_str().is_some_and(sha) {
        return Err("Invalid observed CI target.".into());
    }
    Ok(Some((target, remote, reference, url.into(), observed)))
}

/// Keep the candidate in the existing app-owned checkout. The normal commit
/// intake observes the correction branch and sends its newly created SHA to Review.
fn reconcile_merge(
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
    mut result: DeliveryResult,
) -> Result<DeliveryResult, String> {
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

fn verify_release(
    service: &GitService,
    repo: &Path,
    approval: &Value,
    remote: &str,
    url: &str,
    reference: &str,
    reviewed: &str,
    logs: &[automation_logs::Summary],
) -> Result<(Value, bool), String> {
    let plan = approval
        .get("releasePlan")
        .or_else(|| approval.pointer("/release/releasePlan"))
        .ok_or("Missing original release plan.")?;
    if plan["schema"] != 1
        || approval["documentationReviewed"] != true
        || approval.pointer("/variables/release") != Some(&Value::Bool(true))
        || !approval["documentationPaths"]
            .as_array()
            .is_some_and(|paths| {
                !paths.is_empty()
                    && paths.iter().all(|p| {
                        p.as_str().is_some_and(|p| {
                            !p.is_empty()
                                && !p.starts_with('/')
                                && !p.split('/').any(|part| part == "..")
                        })
                    })
            })
        || field(approval, "reviewRun").is_err()
    {
        return Err("Incomplete release approval.".into());
    }
    for key in [
        "requestRun",
        "remoteName",
        "remoteUrl",
        "sourceBranch",
        "sourceSha",
        "targetBranch",
        "tag",
        "sourceTag",
        "progressLevel",
    ] {
        field(plan, key)?;
    }
    if !matches!(field(plan, "progressLevel")?, "major" | "minor" | "patch") {
        return Err("Invalid release progress level.".into());
    }
    let request = field(plan, "requestRun")?;
    let original = handoffs::retained_delivery_payload(repo, "release", request)?;
    if original.get("releasePlan") != Some(plan) {
        return Err("Release plan differs from the original request.".into());
    }
    if !logs.iter().any(|log| {
        log.run_id == request
            && log.status == "completed"
            && log
                .emitted_handoffs
                .as_ref()
                .is_some_and(|names| names.iter().any(|n| n == "release"))
    }) {
        return Err("Original release request is unavailable.".into());
    }
    if field(plan, "remoteName")? != remote
        || field(plan, "remoteUrl")? != url
        || format!("refs/heads/{}", field(plan, "sourceBranch")?) != reference
    {
        return Err("Release plan and approved development destination disagree.".into());
    }
    for (trailer, key) in [
        ("Cerberus-Release-Run", "requestRun"),
        ("Cerberus-Release-Tag", "tag"),
        ("Cerberus-Release-Source", "sourceSha"),
    ] {
        let format = format!("--format=%(trailers:key={trailer},valueonly)");
        let actual = git(service, repo, &["show", "-s", &format, reviewed])?;
        if !actual.is_empty() && actual != field(plan, key)? {
            return Err(format!(
                "Release trailer {trailer} conflicts with the original plan."
            ));
        }
    }
    let source = field(plan, "sourceSha")?;
    if !sha(source) || !ancestor(service, repo, source, reviewed)? {
        return Err(
            "Reviewed release does not descend from the captured development commit.".into(),
        );
    }
    let target = format!("refs/heads/{}", field(plan, "targetBranch")?);
    git(service, repo, &["check-ref-format", &target])?;
    if target == reference {
        return Err("Release branches must differ.".into());
    }
    let previous = plan["previousTargetSha"]
        .as_str()
        .ok_or("Missing release target checkpoint.")?;
    if !previous.is_empty() && !sha(previous) {
        return Err("Invalid release target checkpoint.".into());
    }
    let stable_tip = remote_tip(service, repo, remote, &target)?;
    let tag = format!("refs/tags/{}", field(plan, "tag")?);
    let source_tag = format!("refs/tags/{}", field(plan, "sourceTag")?);
    let release_tag = lookup_tag(service, repo, remote, &tag)?;
    let development_tag = lookup_tag(service, repo, remote, &source_tag)?;
    match (release_tag, development_tag) {
        (None, None) => {
            if stable_tip.as_deref().unwrap_or("") != previous {
                return Err(
                    "Release target moved; original release continuation is blocked.".into(),
                );
            }
            Ok((plan.clone(), false))
        }
        (Some(release_object), Some(source_object)) => {
            let stable_tip = stable_tip.ok_or("Release target disappeared.")?;
            git(
                service,
                repo,
                &[
                    "fetch",
                    "--no-tags",
                    "--no-write-fetch-head",
                    "--refmap=",
                    "--",
                    remote,
                    &tag,
                    &source_tag,
                    &target,
                ],
            )?;
            let release_commit = git(
                service,
                repo,
                &[
                    "rev-parse",
                    "--verify",
                    &format!("{release_object}^{{commit}}"),
                ],
            )?;
            let source_commit = git(
                service,
                repo,
                &[
                    "rev-parse",
                    "--verify",
                    &format!("{source_object}^{{commit}}"),
                ],
            )?;
            let expected_parents = if previous.is_empty() {
                release_commit.clone()
            } else {
                format!("{release_commit} {previous}")
            };
            if source_commit != reviewed
                || !ancestor(service, repo, &release_commit, &stable_tip)?
                || git(
                    service,
                    repo,
                    &["rev-list", "--parents", "-n", "1", &release_commit],
                )? != expected_parents
                || git(
                    service,
                    repo,
                    &["rev-parse", &format!("{release_commit}^{{tree}}")],
                )? != git(
                    service,
                    repo,
                    &["rev-parse", &format!("{reviewed}^{{tree}}")],
                )?
            {
                return Err("Existing release tags conflict with the original plan.".into());
            }
            Ok((plan.clone(), true))
        }
        _ => Err("Only one release provenance tag exists; verify the interrupted release.".into()),
    }
}

fn lookup_tag(
    service: &GitService,
    repo: &Path,
    remote: &str,
    reference: &str,
) -> Result<Option<String>, String> {
    git(service, repo, &["check-ref-format", reference])?;
    let output = git(
        service,
        repo,
        &["ls-remote", "--refs", "--tags", "--", remote, reference],
    )?;
    if output.is_empty() {
        return Ok(None);
    }
    let (tip, found) = output
        .split_once('\t')
        .ok_or("Invalid remote tag lookup.")?;
    if found != reference || !sha(tip) {
        return Err("Remote tag lookup did not return the exact requested tag.".into());
    }
    Ok(Some(tip.into()))
}

fn release_ready(approval: &Value, plan: Value, reviewed: &str, run: &str) -> Value {
    let mut ready = approval.clone();
    ready["remoteName"] = plan["remoteName"].clone();
    ready["remoteUrl"] = plan["remoteUrl"].clone();
    ready["upstreamRef"] = serde_json::json!(format!(
        "refs/heads/{}",
        plan["sourceBranch"].as_str().unwrap_or_default()
    ));
    ready["releasePlan"] = plan;
    ready["sourcePublished"] = Value::Bool(true);
    ready["publishedSha"] = Value::String(reviewed.into());
    ready["publishRun"] = Value::String(run.into());
    ready["variables"]["releaseReady"] = Value::Bool(true);
    ready
}

fn write_receipt(path: &Path, result: &DeliveryResult) -> Result<(), String> {
    let parent = path.parent().ok_or("Invalid receipt path.")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    file.write_all(&serde_json::to_vec(result).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    file.as_file().sync_all().map_err(|e| e.to_string())?;
    file.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

/// A handoff file is only an emission candidate until its producer's final
/// checkpoint records both successful completion and that exact output.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProducerReadiness {
    pub state: &'static str,
    pub reason: String,
}
fn readiness(state: &'static str, reason: impl Into<String>) -> ProducerReadiness {
    ProducerReadiness {
        state,
        reason: reason.into(),
    }
}

pub fn producer_readiness(
    repo: &Path,
    data: &Path,
    project: &str,
    name: &str,
    id: &str,
) -> Result<ProducerReadiness, String> {
    let emission_id = handoffs::delivery_emission_id(repo, name, id)?;
    let payload = handoffs::retained_delivery_payload(repo, name, id)?;
    let logs = automation_logs::list_repository(data, project)?;
    let emitted = |log: &automation_logs::Summary| {
        let mapped = log
            .context
            .emitted_handoff_ids
            .as_ref()
            .and_then(|ids| ids.get(name));
        mapped.map_or(log.run_id == emission_id, |value| value == &emission_id)
            && log
                .emitted_handoffs
                .as_ref()
                .is_some_and(|names| names.iter().any(|n| n == name))
    };
    if !logs.iter().any(|log| {
        log.status == "completed"
            && emitted(log)
            && (!matches!(name, "publish" | "integrate") || log.kind == "agent")
    }) {
        // Native outputs share the original approval ID. A native retry
        // can still be working toward its own durable completion checkpoint.
        let active = logs.iter().any(|log| {
            log.status == "running"
                && (log.run_id == emission_id
                    || emitted(log)
                    || (log.kind == "git"
                        && log.context.handoff_id.as_deref() == Some(&emission_id)))
        });
        return Ok(if active {
            readiness(
                "pending",
                "Waiting for the producing run's completed checkpoint.",
            )
        } else {
            readiness("blocked","The producing run has no completed checkpoint for this handoff. Repair or retry the producer before delivery.")
        });
    }
    if matches!(name, "release-ready" | "delivery-fallback") {
        // Native continuation IDs are approval-scoped. Require the durable
        // effect receipt as well as the completed native producer log.
        let native = logs.iter().find(|log| {
            log.status == "completed"
                && log.kind == "git"
                && emitted(log)
                && log
                    .context
                    .emitted_handoff_ids
                    .as_ref()
                    .is_some_and(|ids| ids.contains_key(name))
        });
        if (name == "delivery-fallback" || payload.get("nativeDeliveryReceipt").is_some())
            && native.is_none()
        {
            return Ok(readiness(
                "blocked",
                "Native continuation has no completed native producer.",
            ));
        }
        if let Some(producer) = native {
            let route = producer
                .context
                .handoff_name
                .as_deref()
                .filter(|route| matches!(*route, "publish" | "integrate"));
            let Some(route) = route else {
                return Ok(readiness(
                    "blocked",
                    "Native continuation has no original delivery route.",
                ));
            };
            let path = data
                .join("delivery-receipts")
                .join(project)
                .join(route)
                .join(format!("{emission_id}.json"));
            let receipt = fs::read(path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<DeliveryResult>(&bytes).ok());
            let verified = receipt.as_ref().is_some_and(|receipt| {
                receipt.schema == 1
                    && receipt.emission_id == emission_id
                    && receipt.emitted.iter().any(|output| output == name)
                    && if name == "delivery-fallback" {
                        receipt.disposition == "fallback"
                            && fallback_payload(receipt, route)
                                .is_ok_and(|expected| expected == payload)
                    } else {
                        matches!(
                            receipt.disposition.as_str(),
                            "delivered" | "alreadyDelivered"
                        ) && receipt.verified_tip.as_deref() == payload["publishedSha"].as_str()
                            && receipt.continuation.as_ref().is_some_and(|ready| {
                                [
                                    "reviewedSha",
                                    "reviewRun",
                                    "releasePlan",
                                    "publishRun",
                                    "publishedSha",
                                    "variables",
                                ]
                                .iter()
                                .all(|key| ready[*key] == payload[*key])
                            })
                            && payload.get("nativeDeliveryReceipt").is_none_or(|metadata| {
                                metadata["schema"] == 1
                                    && metadata["route"] == route
                                    && metadata["emissionId"] == emission_id
                                    && metadata["approvalRun"] == receipt.approval_run
                            })
                    }
            });
            if !verified {
                return Ok(readiness(
                    "blocked",
                    "Native continuation has no matching verified delivery receipt.",
                ));
            }
        }
    }
    // Forwarded architecture and release approvals bind additional producers.
    // Leave them pending as well if those checkpoints are still in flight.
    let mut dependencies = Vec::new();
    for key in ["reviewRun", "architectureReviewRun", "integrateRun"] {
        if let Some(run) = payload[key].as_str() {
            dependencies.push(run);
        }
    }
    if let Some(run) = payload
        .get("releasePlan")
        .or_else(|| payload.pointer("/release/releasePlan"))
        .and_then(|plan| plan["requestRun"].as_str())
    {
        dependencies.push(run);
    }
    for run in dependencies {
        if logs
            .iter()
            .any(|log| log.run_id == run && log.status == "completed")
        {
            continue;
        }
        if logs
            .iter()
            .any(|log| log.run_id == run && log.status == "running")
        {
            return Ok(readiness(
                "pending",
                "Waiting for an original approval checkpoint.",
            ));
        }
        return Ok(readiness(
            "blocked",
            "An original approval has no completed checkpoint. Repair or retry the producer.",
        ));
    }
    Ok(readiness("ready", ""))
}

fn fallback_payload(result: &DeliveryResult, route: &str) -> Result<Value, String> {
    let mut payload = result.approval.clone();
    if payload.get("reviewRun").is_none() {
        payload["reviewRun"] = serde_json::json!(result.approval_run);
    }
    if payload.get("variables").is_none() {
        payload["variables"] = serde_json::json!({});
    }
    if !payload["variables"].is_object() {
        return Err("Invalid delivery approval flags.".into());
    }
    payload["variables"]["nativePublish"] = Value::Bool(route == "publish");
    payload["variables"]["nativeIntegrate"] = Value::Bool(route == "integrate");
    payload["nativeDelivery"] = serde_json::json!({"schema":1,"route":route,"observedTip":result.observed_tip,"explanation":result.explanation,"candidate":result.candidate});
    Ok(payload)
}

pub fn validate_outputs(outputs: &[String]) -> Result<(), String> {
    if !outputs.iter().any(|name| name == "delivery-fallback") {
        return Err(
            "Configure the conditional delivery-fallback output before running Delivery.".into(),
        );
    }
    if outputs
        .iter()
        .any(|name| !matches!(name.as_str(), "delivery-fallback" | "release-ready"))
    {
        return Err(
            "Delivery supports conditional delivery-fallback and release-ready outputs.".into(),
        );
    }
    Ok(())
}

pub fn deliver(
    service: &GitService,
    repo: &Path,
    data: &Path,
    repository_id: &str,
    route: &str,
    id: &str,
    run_id: &str,
    outputs: &[String],
    allow_merge: bool,
    db: Option<&crate::db::Database>,
) -> Result<DeliveryResult, String> {
    validate_outputs(outputs)?;
    let approval = handoffs::delivery_payload(repo, route, id)?;
    if ![repository_id, route, id, run_id].iter().all(|s| {
        !s.is_empty()
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
    }) {
        return Err("Invalid delivery identifier.".into());
    }
    let emission_id = handoffs::delivery_emission_id(repo, route, id)?;
    let journal = data
        .join("delivery-receipts")
        .join(repository_id)
        .join(route)
        .join(format!("{emission_id}.json"));
    service.with_repository_lock(repo, || {
        let producer=producer_readiness(repo,data,repository_id,route,id)?;
        if producer.state!="ready" {return Err(producer.reason);}
        let existing = match fs::read(&journal) {
            Ok(bytes) => Some(serde_json::from_slice::<DeliveryResult>(&bytes).map_err(|e|e.to_string())?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(e.to_string()),
        };
        if existing.as_ref().is_some_and(|r| r.approval != approval || r.schema != 1) {
            return Err("Delivery receipt conflicts with the claimed approval.".into());
        }
        let mut result = if let Some(saved) = existing.filter(|r| r.disposition != "prepared" && r.disposition != "merging") {
            saved
        } else {
            execute(service, repo, data, repository_id, route, id, &emission_id, run_id, &journal, outputs, allow_merge, db)?
        };
        write_receipt(&journal, &result)?;
        if !result.emitted.iter().any(|name|name=="release-ready") {
            if let Some(payload)=result.continuation.as_mut() {
                if !handoffs::delivery_emitted(repo,"release-ready",&emission_id)? && payload.get("nativeDeliveryReceipt").is_none() {
                    payload["nativeDeliveryReceipt"]=serde_json::json!({"schema":1,"route":route,"emissionId":emission_id,"approvalRun":result.approval_run});
                    write_receipt(&journal,&result)?;
                }
            }
        }
        let outgoing = if result.disposition == "fallback" {
            let payload=fallback_payload(&result,route)?;
            Some(("delivery-fallback", payload))
        } else {
            result.continuation.clone().map(|payload| ("release-ready", payload))
        };
        if let Some((name, payload)) = outgoing {
            if !outputs.iter().any(|output| output == name) { return Err(format!("Configure the {name} output before continuing delivery.")); }
            if !result.emitted.iter().any(|output| output == name) {
                if name == "release-ready" && !handoffs::delivery_emitted(repo,name,&emission_id)? {
                    let remote = field(&payload, "remoteName")?;
                    let reference = field(&payload, "upstreamRef")?;
                    let reviewed = field(&payload, "reviewedSha")?;
                    let url = field(&payload, "remoteUrl")?;
                    for args in [["remote","get-url","--all","--",remote].as_slice(),["remote","get-url","--push","--all","--",remote].as_slice()] {
                        if git(service,repo,args)? != url { return Err("Release remote changed before continuation emission.".into()); }
                    }
                    let logs = automation_logs::list_repository(data, repository_id)?;
                    if remote_tip(service, repo, remote, reference)?.as_deref() != Some(reviewed) {
                        return Err("Release development tip changed before continuation emission.".into());
                    }
                    let (_, completed) = verify_release(service, repo, &payload, remote, url, reference, reviewed, &logs)?;
                    if completed {
                        result.disposition = "alreadyReleased".into();
                        result.continuation = None;
                        write_receipt(&journal, &result)?;
                        return Ok(result);
                    }
                }
                handoffs::publish_delivery_once(repo, name, &emission_id, &serde_json::to_string(&payload).map_err(|e|e.to_string())?)?;
                result.emitted.push(name.into());
                write_receipt(&journal, &result)?;
            }
        }
        Ok(result)
    })
}

#[cfg(test)]
mod tests;
