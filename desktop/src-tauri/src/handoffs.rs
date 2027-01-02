use serde::Serialize;
use std::{fs, path::{Path,PathBuf}, process::Command, time::{Duration,SystemTime}};

#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Claim { pub id:String, pub path:String }

pub fn valid_name(name:&str)->bool{
    !name.is_empty()&&name.len()<=64&&name.as_bytes()[0].is_ascii_alphanumeric()&&name.bytes().all(|byte|byte.is_ascii_alphanumeric()||matches!(byte,b'-'|b'_'))
}
fn valid_id(id:&str)->bool{!id.is_empty()&&id.len()<=128&&id.bytes().all(|byte|byte.is_ascii_alphanumeric()||matches!(byte,b'-'|b'_'))}
fn root(repository:&Path)->Result<PathBuf,String>{
    let output=Command::new("git").arg("-C").arg(repository).args(["rev-parse","--absolute-git-dir"]).output().map_err(|error|error.to_string())?;
    if !output.status.success(){return Err("Handoffs require a local Git repository.".into());}
    let git_dir=PathBuf::from(String::from_utf8_lossy(&output.stdout).trim());
    let root=git_dir.join("cerberus-handoffs");
    if root.symlink_metadata().is_ok_and(|meta|meta.file_type().is_symlink()){return Err("Handoff storage is a symbolic link.".into());}
    fs::create_dir_all(&root).map_err(|error|error.to_string())?;
    Ok(root)
}
fn folder(repository:&Path,area:&str,name:&str)->Result<PathBuf,String>{
    if !valid_name(name){return Err("Handoff names must contain 1–64 letters, numbers, hyphens, or underscores, starting with a letter or number.".into());}
    let area_path=root(repository)?.join(area);
    if area_path.symlink_metadata().is_ok_and(|meta|meta.file_type().is_symlink()){return Err("Handoff storage area is a symbolic link.".into());}
    let path=area_path.join(name);
    if path.symlink_metadata().is_ok_and(|meta|meta.file_type().is_symlink()){return Err("Handoff folder is a symbolic link.".into());}
    fs::create_dir_all(&path).map_err(|error|error.to_string())?;
    Ok(path)
}
fn file(repository:&Path,area:&str,name:&str,id:&str)->Result<PathBuf,String>{
    if !valid_id(id){return Err("Invalid handoff emission ID.".into());}
    Ok(folder(repository,area,name)?.join(format!("{id}.txt")))
}
pub fn delivery_emission_id(repository: &Path, name: &str, id: &str) -> Result<String, String> {
    let path = file(repository, "forks", name, id)?;
    match fs::read_to_string(path) {
        Ok(original) if valid_id(original.trim()) => Ok(original.trim().into()),
        Ok(_) => Err("Invalid original handoff emission ID.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(id.into()),
        Err(e) => Err(e.to_string()),
    }
}

pub fn delivery_payload(
    repository: &Path,
    name: &str,
    id: &str,
) -> Result<serde_json::Value, String> {
    let path = file(repository, "claimed", name, id)?;
    validate_release_plan(repository, name, &path)?;
    let payload = architecture_payload(&path)?;
    if matches!(name, "publish" | "integrate") {
        review_verdict(&payload, name, &delivery_emission_id(repository, name, id)?)?;
    }
    Ok(payload)
}

pub fn retained_delivery_payload(
    repository: &Path,
    name: &str,
    id: &str,
) -> Result<serde_json::Value, String> {
    for area in ["claimed", "consumed", "pending", "archived"] {
        let path = file(repository, area, name, id)?;
        if path.exists() {
            return architecture_payload(&path);
        }
    }
    Err("The original approval handoff is no longer retained.".into())
}

/// Delivery outputs use an approval-scoped ID so an interrupted run can
/// reconcile emission even after a downstream subscriber claims the payload.
pub fn delivery_emitted(repository: &Path, name: &str, id: &str) -> Result<bool, String> {
    for area in ["pending", "claimed", "consumed", "archived"] {
        if file(repository, area, name, id)?.exists() {
            return Ok(true);
        }
    }
    Ok(false)
}

pub fn publish_delivery_once(
    repository: &Path,
    name: &str,
    id: &str,
    payload: &str,
) -> Result<bool, String> {
    if delivery_emitted(repository, name, id)? {
        return Ok(false);
    }
    let path = file(repository, "outgoing", name, id)?;
    if !path.exists() {
        use std::io::Write;
        let mut temporary =
            tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid handoff directory")?)
                .map_err(|e| e.to_string())?;
        temporary
            .write_all(payload.as_bytes())
            .map_err(|e| e.to_string())?;
        temporary.as_file().sync_all().map_err(|e| e.to_string())?;
        temporary
            .persist_noclobber(&path)
            .map_err(|e| e.to_string())?;
    } else if fs::read_to_string(&path).map_err(|e| e.to_string())? != payload {
        return Err("Existing delivery output differs from the saved receipt.".into());
    }
    publish(repository, name, id)
}

pub fn architecture_revision(repository: &Path, name: &str, id: &str) -> Result<String, String> {
    if !matches!(name, "architecture-reviewed" | "architecture-check" | "architecture-repair") {
        return Err("Unknown architecture handoff".into());
    }
    let path = file(repository, "claimed", name, id)?;
    let payload = architecture_payload(&path)?;
    if payload.get("delivery").is_some() {
        architecture_target_at(repository, "claimed", name, id)?;
    }
    checked_reviewed_sha(&payload)
}

/// Review verdicts supplement the existing approval, which remains the
/// authority for delivery. Missing architecture decisions retain maintenance.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewVerdict {
    schema: u64,
    reviewed_sha: String,
    disposition: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    architecture: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    justification: Option<String>,
    approval: Option<serde_json::Value>,
    findings: Option<String>,
}

fn review_verdict(
    value: &serde_json::Value,
    name: &str,
    id: &str,
) -> Result<Option<ReviewVerdict>, String> {
    let Some(v) = value.get("reviewVerdict") else {
        return Ok(None);
    };
    let sha = checked_reviewed_sha(value)?;
    let disposition = if name == "revise" {
        "revise"
    } else {
        "approved"
    };
    if v["schema"] != 1 || v["reviewedSha"] != sha || v["disposition"] != disposition {
        return Err("Review verdict schema, SHA or disposition conflicts with its handoff.".into());
    }
    if disposition == "approved" && name != "architecture-local-approved" {
        let run = value["reviewRun"]
            .as_str()
            .filter(|run| valid_id(run))
            .ok_or("Missing Review approval run")?;
        let release_continuation = name == "publish"
            && run != id
            && v["approval"]["route"] == "integrate"
            && value.pointer("/variables/release") == Some(&serde_json::Value::Bool(true));
        if v["approval"]["runId"] != run
            || (v["approval"]["route"] != name && !release_continuation)
        {
            return Err(
                "Review verdict approval reference conflicts with its delivery approval.".into(),
            );
        }
        if run != id && value.get("deliverySha").is_none() && !release_continuation {
            return Err("Review approval run differs from its emission.".into());
        }
    }
    if disposition == "revise" && !v["findings"].as_str().is_some_and(|s| !s.trim().is_empty()) {
        return Err("Revision verdict requires findings.".into());
    }
    let architecture = match v.get("architecture") {
        None => None,
        Some(a) => Some(
            a.as_str()
                .filter(|a| matches!(*a, "none" | "needed" | "uncertain"))
                .ok_or("Invalid Review architecture disposition")?
                .to_owned(),
        ),
    };
    let justification = v["justification"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    if architecture.is_some() && justification.is_none() {
        return Err("Review architecture disposition requires justification.".into());
    }
    Ok(Some(ReviewVerdict {
        schema: 1,
        reviewed_sha: sha,
        disposition: disposition.into(),
        architecture,
        justification,
        approval: v.get("approval").cloned(),
        findings: v["findings"].as_str().map(str::to_owned),
    }))
}

fn validate_review_routes(repository: &Path, name: &str, id: &str) -> Result<(), String> {
    for other in ["publish", "integrate", "architecture-local-approved", "revise"] {
        if other != name && file(repository, "outgoing", other, id)?.exists() {
            return Err("A versioned Review verdict must choose one approval or revision route.".into());
        }
    }
    Ok(())
}

fn selective_bypass(
    repository: &Path,
    name: &str,
    value: &serde_json::Value,
    verdict: Option<&ReviewVerdict>,
) -> bool {
    if name != "publish"
        || verdict.and_then(|v| v.architecture.as_deref()) != Some("none")
        || value.get("releasePlan").is_some()
        || value.get("release").is_some()
        || value.pointer("/variables/release") == Some(&serde_json::Value::Bool(true))
        || value["firstPublication"] == true
        || value.get("originalCheckpoint").is_some()
        || value
            .get("authorizationType")
            .is_some_and(|a| a != "trackedPublication" && a != "verifiedSameName")
    {
        return false;
    }
    let Some(tip) = value["upstreamSha"]
        .as_str()
        .filter(|s| matches!(s.len(), 40 | 64) && s.bytes().all(|b| b.is_ascii_hexdigit()))
    else {
        return false;
    };
    let Some(sha) = value["reviewedSha"].as_str() else {
        return false;
    };
    let git = |args: &[&str]| {
        Command::new("git")
            .current_dir(repository)
            .args(args)
            .output()
    };
    let Some(source) = value["sourceBranch"].as_str() else {
        return false;
    };
    for key in [
        "cerberus-release-phase",
        "cerberus-release-run",
        "cerberus-revision-run",
        "cerberus-failed-run",
        "cerberus-failed-commit",
    ] {
        if !git(&["config", "--get", &format!("branch.{source}.{key}")])
            .is_ok_and(|o| o.status.code() == Some(1))
        {
            return false;
        }
    }
    git(&["show", "-s", "--format=%(trailers:key=Cerberus-Release,key=Cerberus-Release-Run,key=Cerberus-Release-Tag,key=Cerberus-Release-Source)", sha])
        .is_ok_and(|o| o.status.success() && o.stdout.iter().all(|b| b.is_ascii_whitespace()))
        && git(&["merge-base", "--is-ancestor", tip, sha]).is_ok_and(|o| o.status.success())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArchitectureApproval {
    reviewed_sha: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    review_verdict: Option<ReviewVerdict>,
    #[serde(skip_serializing_if = "Option::is_none")]
    skip_maintenance: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    remote_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    upstream_ref: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    local_only: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    delivery: Option<serde_json::Value>,
}

pub fn outgoing_architecture_approval(repository: &Path, name: &str, id: &str) -> Result<Option<ArchitectureApproval>, String> {
    let path = file(repository, "outgoing", name, id)?;
    if path.symlink_metadata().is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound) {
        return Ok(None);
    }
    let approval = architecture_approval(repository, name, id)?;
    validate_release_plan(repository, name, &path)?;
    Ok(Some(approval))
}

pub fn stage_architecture_approval(repository: &Path, name: &str, id: &str, reviewed_sha: &str) -> Result<bool, String> {
    let Some(mut approval) = outgoing_architecture_approval(repository, name, id)? else {
        let staged = retained_delivery_payload(repository, "architecture-reviewed", id)?;
        if staged["reviewedSha"] == reviewed_sha && staged.pointer("/delivery/route").and_then(serde_json::Value::as_str) == Some(name) {
            return Ok(true);
        }
        return Err("The original Review approval is missing or differs from the staged approval.".into());
    };
    if approval.reviewed_sha != reviewed_sha || approval.delivery.is_none() {
        return Err("The original Review approval changed or is not eligible for combined delivery.".into());
    }
    if let Some(delivery) = approval.delivery.as_mut() {
        let original = delivery.get_mut("approval").ok_or("Missing staged approval.")?;
        if original.get("reviewRun").is_none() { original["reviewRun"] = serde_json::json!(id); }
        if original["reviewRun"] != id { return Err("Original approval run conflicts with its emission ID.".into()); }
    }
    let payload = serde_json::to_string(&approval).map_err(|error| error.to_string())?;
    if delivery_emitted(repository, "architecture-reviewed", id)? {
        let mut retained = retained_delivery_payload(repository, "architecture-reviewed", id)?;
        let mut proposed = serde_json::to_value(&approval).map_err(|error| error.to_string())?;
        // Older staged approvals omitted the conservative maintenance decision.
        // Normalize only that additive false field, keeping approval evidence exact.
        for payload in [&mut retained, &mut proposed] {
            if payload["skipMaintenance"] == false {
                if let Some(object) = payload.as_object_mut() {
                    object.remove("skipMaintenance");
                }
            }
        }
        if retained != proposed {
            return Err("The retained staged approval differs from the outgoing approval.".into());
        }
    } else if !publish_delivery_once(repository, "architecture-reviewed", id, &payload)? {
        return Err("The architecture approval could not be staged.".into());
    }
    // The staged handoff now owns the complete approval. Remove the staging
    // file only after persistence, so it cannot pin a checkout indefinitely.
    let _ = fs::remove_file(file(repository, "outgoing", name, id)?);
    Ok(true)
}

pub fn architecture_approval(repository: &Path, name: &str, id: &str) -> Result<ArchitectureApproval, String> {
    if !matches!(name, "publish" | "integrate" | "architecture-local-approved") {
        return Err("Expected a publish or integrate approval".into());
    }
    let value = architecture_payload(&file(repository, "outgoing", name, id)?)?;
    let reviewed_sha = checked_reviewed_sha(&value)?;
    let review_verdict = review_verdict(&value, name, id)?;
    if review_verdict.is_some() {
        validate_review_routes(repository, name, id)?;
        if name != "architecture-local-approved" && value["reviewRun"] != id {
            return Err("Fresh Review approval must reference its own run.".into());
        }
    }
    let skip_maintenance = Some(selective_bypass(repository, name, &value, review_verdict.as_ref()));
    if name == "architecture-local-approved" {
        return Ok(ArchitectureApproval { reviewed_sha, review_verdict, skip_maintenance, remote_name: None, upstream_ref: None, local_only: Some(true), delivery: None });
    }
    let remote_name = if name == "integrate" {
        value["targetRemote"].as_str().or_else(|| value["remoteName"].as_str())
    } else {
        value["remoteName"].as_str()
    }.filter(|remote| valid_architecture_remote(remote)).ok_or("Review approval has no verified remote name")?;
    let upstream_ref = if name == "integrate" {
        value["targetRef"].as_str().map(str::to_owned)
            .or_else(|| value["targetBranch"].as_str().map(|branch| if branch.starts_with("refs/heads/") { branch.to_owned() } else { format!("refs/heads/{branch}") }))
    } else {
        value["upstreamRef"].as_str().map(str::to_owned)
    }.filter(|reference| reference.starts_with("refs/heads/")).ok_or("Review approval has no branch destination")?;
    let valid_ref = Command::new("git").current_dir(repository)
        .args(["check-ref-format", &upstream_ref]).status().map_err(|error| error.to_string())?;
    if !valid_ref.success() {
        return Err("Review approval has an invalid branch destination".into());
    }
    let configured_remote = Command::new("git").current_dir(repository)
        .args(["remote", "get-url", "--push", "--", remote_name]).output().map_err(|error| error.to_string())?;
    if !configured_remote.status.success() {
        return Err("Review approval's remote is unavailable".into());
    }
    // The lightweight reviewer and Integrate re-check the remote and ancestry
    // at delivery time. Preserve the approved branch rather than guessing one.
    let is_release = value.get("releasePlan").is_some()
        || value.pointer("/release/releasePlan").is_some()
        || value.pointer("/variables/release").and_then(serde_json::Value::as_bool) == Some(true);
    let delivery = (!is_release).then(|| serde_json::json!({"route": name, "approval": value}));
    Ok(ArchitectureApproval { reviewed_sha, review_verdict, skip_maintenance, remote_name: Some(remote_name.into()), upstream_ref: Some(upstream_ref), local_only: None, delivery })
}

pub fn architecture_target(repository: &Path, name: &str, id: &str) -> Result<ArchitectureApproval, String> {
    if !matches!(name, "architecture-reviewed" | "architecture-check" | "architecture-repair") {
        return Err("Unknown architecture handoff".into());
    }
    architecture_target_at(repository, "claimed", name, id)
}

fn architecture_target_at(repository: &Path, area: &str, name: &str, id: &str) -> Result<ArchitectureApproval, String> {
    let value = architecture_payload(&file(repository, area, name, id)?)?;
    let reviewed_sha = checked_reviewed_sha(&value)?;
    if value["localOnly"] == true {
        return Ok(ArchitectureApproval { reviewed_sha, review_verdict: None, skip_maintenance: None, remote_name: None, upstream_ref: None, local_only: Some(true), delivery: None });
    }
    let remote = value["remoteName"].as_str().filter(|remote| valid_architecture_remote(remote))
        .ok_or("Architecture handoff has no verified remote")?;
    let reference = value["upstreamRef"].as_str().filter(|reference| reference.starts_with("refs/heads/"))
        .ok_or("Architecture handoff has no verified branch")?;
    let mut delivery = value.get("delivery").cloned();
    if name == "architecture-reviewed" {
        if let Some(original) = delivery.as_mut().and_then(|d| d.get_mut("approval")) {
            if original.get("reviewRun").is_none() { original["reviewRun"] = serde_json::json!(id); }
        }
    }
    if let Some(staged) = delivery.as_ref().filter(|_| name != "architecture-reviewed") {
        let original_run = staged.pointer("/approval/reviewRun").and_then(serde_json::Value::as_str)
            .filter(|run| valid_id(run)).ok_or("Missing original staged Review run.")?;
        let mut original = retained_delivery_payload(repository, "architecture-reviewed", original_run)?;
        if let Some(approval) = original.pointer_mut("/delivery/approval") {
            if approval.get("reviewRun").is_none() {
                approval["reviewRun"] = serde_json::json!(original_run);
            }
        }
        if original.get("delivery") != Some(staged)
            || original["remoteName"] != remote || original["upstreamRef"] != reference {
            return Err("Architecture child changed the original staged approval.".into());
        }
        let change = serde_json::to_value(crate::architecture_commit::inspect(repository, &reviewed_sha, false)?)
            .map_err(|error| error.to_string())?;
        if change["parentSha"] != staged["approval"]["reviewedSha"] {
            return Err("Architecture child does not descend directly from the reviewed implementation.".into());
        }
        if name == "architecture-repair" {
            let refs = Command::new("git").current_dir(repository)
                .args(["for-each-ref", "--format=%(refname)", "--contains", &reviewed_sha, "refs/remotes", "refs/tags"])
                .output().map_err(|error| error.to_string())?;
            if !refs.status.success() || !refs.stdout.is_empty() {
                return Err("Rejected architecture child is already referenced remotely or publication cannot be checked.".into());
            }
        }
    }
    Ok(ArchitectureApproval { reviewed_sha, review_verdict: None, skip_maintenance: None, remote_name: Some(remote.into()), upstream_ref: Some(reference.into()), local_only: None, delivery })
}

/// Return a delivered base for an architecture approval. Only the exact
/// configured target's observed remote tip can provide delivery evidence.
pub fn architecture_delivery_base(repository: &Path, id: &str, claimed: bool) -> Result<Option<String>, String> {
    let area = if claimed { "claimed" } else { "pending" };
    let approved = architecture_target_at(repository, area, "architecture-reviewed", id)?;
    if approved.delivery.is_some() || approved.local_only == Some(true) {
        return Ok(Some(approved.reviewed_sha));
    }
    let remote = approved.remote_name.ok_or("Architecture approval has no remote")?;
    let upstream = approved.upstream_ref.ok_or("Architecture approval has no destination")?;
    let branch = upstream.strip_prefix("refs/heads/").ok_or("Invalid architecture destination")?;
    let tracking_ref = format!("refs/remotes/{remote}/{branch}");
    let configured = Command::new("git").current_dir(repository)
        .args(["remote", "get-url", "--", &remote]).output().map_err(|error| error.to_string())?;
    if !configured.status.success() { return Err("The approved architecture remote is unavailable.".into()); }
    let tip = Command::new("git").current_dir(repository)
        .args(["rev-parse", "--verify", "--end-of-options", &format!("{tracking_ref}^{{commit}}")])
        .output().map_err(|error| error.to_string())?;
    if !tip.status.success() { return Ok(None); }
    let tip = String::from_utf8_lossy(&tip.stdout).trim().to_owned();
    let delivered = Command::new("git").current_dir(repository)
        .args(["merge-base", "--is-ancestor", &approved.reviewed_sha, &tip])
        .output().map_err(|error| error.to_string())?;
    Ok(delivered.status.success().then_some(tip))
}

fn valid_architecture_remote(remote: &str) -> bool {
    !remote.is_empty() && !remote.starts_with('-') && remote.len() <= 256 &&
        !remote.chars().any(|character| character.is_whitespace() || character.is_control())
}

fn architecture_payload(path: &Path) -> Result<serde_json::Value, String> {
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > 2_000_000 {
        return Err("Invalid architecture handoff".into());
    }
    serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())
}

fn checked_reviewed_sha(value: &serde_json::Value) -> Result<String, String> {
    let sha = value["reviewedSha"].as_str().ok_or("Architecture handoff has no reviewed SHA")?;
    if !matches!(sha.len(), 40 | 64) || !sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Architecture handoff has an invalid reviewed SHA".into());
    }
    Ok(sha.into())
}
pub fn output_path(repository:&Path,name:&str,run_id:&str)->Result<String,String>{
    let path=file(repository,"outgoing",name,run_id)?;
    if path.symlink_metadata().is_ok_and(|meta|meta.file_type().is_symlink()){return Err("Handoff output is a symbolic link.".into());}
    Ok(path.to_string_lossy().into_owned())
}
pub fn write_payload(repository:&Path,name:&str,run_id:&str,payload:&str)->Result<(),String>{
    use std::io::Write;
    if payload.len()>2_000_000{return Err("Handoff payload exceeds 2 MB.".into());}
    let path=output_path(repository,name,run_id)?;
    let mut output=fs::OpenOptions::new().write(true).create_new(true).open(path).map_err(|error|error.to_string())?;
    output.write_all(payload.as_bytes()).map_err(|error|error.to_string())
}
/// Write an app-authored payload, replacing one left by an interrupted attempt.
pub fn replace_payload(repository: &Path, name: &str, id: &str, payload: &str) -> Result<(), String> {
    match fs::remove_file(output_path(repository, name, id)?) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.to_string()),
        _ => write_payload(repository, name, id, payload),
    }
}
/// Whether this emission already left its producer, in any later state.
pub fn emitted(repository: &Path, name: &str, id: &str) -> Result<bool, String> {
    for area in ["pending", "claimed", "consumed", "archived"] {
        if file(repository, area, name, id)?.symlink_metadata().is_ok() {
            return Ok(true);
        }
    }
    Ok(false)
}
/// Retire an emission nobody has claimed. A claimed one keeps running.
pub fn withdraw(repository: &Path, name: &str, id: &str) -> Result<(), String> {
    match fs::rename(file(repository, "pending", name, id)?, file(repository, "archived", name, id)?) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}
fn validate_release_plan(repository: &Path, name: &str, source: &Path) -> Result<(), String> {
    if !matches!(name, "integrate" | "publish" | "release-ready") {
        return Ok(());
    }
    let bytes = fs::read(source).map_err(|error| error.to_string())?;
    let Ok(payload) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Ok(());
    };
    let plan = payload
        .get("releasePlan")
        .or_else(|| payload.pointer("/release/releasePlan"));
    if plan.is_none()
        && payload
            .pointer("/variables/release")
            .and_then(|value| value.as_bool())
            != Some(true)
        && name != "release-ready"
    {
        return Ok(());
    }
    let plan = plan.ok_or("Release approval is missing its original release plan.")?;
    let request = plan["requestRun"]
        .as_str()
        .filter(|id| valid_id(id))
        .ok_or("Release approval is missing its original request ID.")?;
    for area in ["consumed", "claimed", "pending"] {
        let original = file(repository, area, "release", request)?;
        if !original.exists() {
            continue;
        }
        let original = architecture_payload(&original)?;
        if original.get("releasePlan") == Some(plan) && plan["schema"] == 1 {
            return Ok(());
        }
        return Err("Release approval changed the original plan. Copy the original releasePlan object unchanged.".into());
    }
    Err("The original Release handoff is unavailable. Cannot verify this approval.".into())
}
pub fn validate_review_checkpoint(
    repository: &Path,
    name: &str,
    id: &str,
    expected_sha: &str,
) -> Result<Option<ReviewVerdict>, String> {
    if !matches!(
        name,
        "publish" | "integrate" | "architecture-local-approved" | "revise"
    ) {
        return Ok(None);
    }
    let path = file(repository, "outgoing", name, id)?;
    if !path.exists() {
        return Ok(None);
    }
    if let Ok(payload) = architecture_payload(&path) {
        if let Some(verdict) = review_verdict(&payload, name, id)? {
            if verdict.reviewed_sha != expected_sha {
                return Err("Review verdict does not match the triggering checkpoint.".into());
            }
            return Ok(Some(verdict));
        }
    }
    Ok(None)
}

pub fn publish(repository:&Path,name:&str,run_id:&str)->Result<bool,String>{
    let source=file(repository,"outgoing",name,run_id)?;
    if !source.exists(){return Ok(false);}
    if !source.symlink_metadata().map_err(|error|error.to_string())?.file_type().is_file(){return Err("Handoff payload must be a regular file.".into());}
    if source.metadata().map_err(|error|error.to_string())?.len()>2_000_000{let _=fs::remove_file(&source);return Err("Handoff payload exceeds 2 MB.".into());}
    validate_release_plan(repository, name, &source)?;
    if matches!(name, "publish" | "integrate" | "architecture-local-approved" | "revise") {
        if let Ok(payload) = architecture_payload(&source) {
            if review_verdict(&payload, name, run_id)?.is_some() {
                validate_review_routes(repository, name, run_id)?;
            }
        }
    }
    let destination=file(repository,"pending",name,run_id)?;
    if destination.exists(){return Err("Handoff emission already exists.".into());}
    fs::rename(source,destination).map_err(|error|error.to_string())?;
    Ok(true)
}
fn pending(repository:&Path,name:&str)->Result<Vec<PathBuf>,String>{
    let directory=folder(repository,"pending",name)?;
    let mut files=fs::read_dir(directory).map_err(|error|error.to_string())?.filter_map(Result::ok).map(|item|item.path()).filter(|path|path.symlink_metadata().is_ok_and(|meta|meta.file_type().is_file())&&path.extension().is_some_and(|extension|extension=="txt")&&path.file_stem().and_then(|stem|stem.to_str()).is_some_and(valid_id)).collect::<Vec<_>>();
    files.sort();Ok(files)
}
#[cfg(test)]
pub fn cleanup_stale(repository:&Path)->Result<usize,String>{cleanup(repository,24,abandoned_claim_age(false))}
/// How old a claim must be before the run that took it is considered gone.
/// While any job runs, the claim may be its own, so allow for the longest turn.
fn abandoned_claim_age(jobs_running:bool)->Duration{
    if jobs_running{crate::awake::AGENT_TURN_LIMIT+Duration::from_secs(900)}else{Duration::from_secs(1800)}
}
pub fn cleanup_with_retention(repository:&Path,hours:u64)->Result<usize,String>{
    cleanup(repository,hours,abandoned_claim_age(crate::awake::jobs_running()))
}
fn cleanup(repository:&Path,hours:u64,abandoned:Duration)->Result<usize,String>{
    // A process interruption cannot cause another run of the same emission.
    // Abandoned claims are archived without automatically retriggering, even
    // when the automation is disabled.
    let claimed_root=root(repository)?.join("claimed");
    let mut removed=0;
    if claimed_root.exists(){for namespace in fs::read_dir(claimed_root).map_err(|error|error.to_string())?.filter_map(Result::ok){
        let name=namespace.file_name().to_string_lossy().into_owned();
        if !valid_name(&name)||!namespace.file_type().is_ok_and(|kind|kind.is_dir()){continue;}
        for item in fs::read_dir(namespace.path()).map_err(|error|error.to_string())?.filter_map(Result::ok){
            let path=item.path();
            if !path.symlink_metadata().is_ok_and(|meta|meta.file_type().is_file()){continue;}
            let old=path.metadata().and_then(|meta|meta.modified()).ok().and_then(|time|SystemTime::now().duration_since(time).ok()).is_some_and(|age|age>abandoned);
            if !old{continue;}
            let Some(id)=path.file_stem().and_then(|stem|stem.to_str())else{continue};
            if !valid_id(id){continue;}
            let consumed=file(repository,"consumed",&name,id)?;
            if fs::rename(&path,&consumed).is_ok(){let _=fs::File::open(consumed).and_then(|file|file.set_modified(SystemTime::now()));removed+=1;}
        }
    }}
    for area in ["consumed","archived"] {
    let consumed_root=root(repository)?.join(area);
    if consumed_root.exists(){for namespace in fs::read_dir(consumed_root).map_err(|error|error.to_string())?.filter_map(Result::ok){
        if !namespace.file_type().is_ok_and(|kind|kind.is_dir()){continue;}
        for item in fs::read_dir(namespace.path()).map_err(|error|error.to_string())?.filter_map(Result::ok){
            if item.file_type().is_ok_and(|kind|kind.is_file())&&item.metadata().and_then(|meta|meta.modified()).ok().and_then(|time|SystemTime::now().duration_since(time).ok()).is_some_and(|age|age>Duration::from_secs(hours*3600)){let _=fs::remove_file(item.path());}
        }
    }}
    }
    Ok(removed)
}
/// Collect payloads still available to downstream automations when checking
/// whether a dormant checkout can be moved out of the branch namespace.
pub(crate) fn checkout_protection(repository: &Path, retention: Duration) -> Result<Vec<String>, String> {
    let directory = root(repository)?;
    let mut payloads = Vec::new();
    let mut total = 0;
    for area in ["outgoing", "pending", "claimed", "consumed", "archived"] {
        let path = directory.join(area);
        let entries = match fs::symlink_metadata(&path) {
            Ok(meta) if meta.is_dir() => fs::read_dir(path).map_err(|error| error.to_string())?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
            _ => return Err("Cannot verify handoff storage for checkout cleanup.".into()),
        };
        for namespace in entries {
            let namespace = namespace.map_err(|error| error.to_string())?;
            if !namespace.file_type().map_err(|error| error.to_string())?.is_dir() { continue; }
            for item in fs::read_dir(namespace.path()).map_err(|error| error.to_string())? {
                let item = item.map_err(|error| error.to_string())?;
                if !item.file_type().map_err(|error| error.to_string())?.is_file() { continue; }
                let path = item.path();
                if path.extension().is_none_or(|value| value != "txt") { continue; }
                let meta = item.metadata().map_err(|error| error.to_string())?;
                if matches!(area, "consumed" | "archived")
                    && meta.modified().ok().and_then(|time| time.elapsed().ok()).is_some_and(|age| age > retention)
                { continue; }
                total += meta.len();
                // If this inventory is incomplete, defer archival.
                if meta.len() > 2_000_000 || total > 16_000_000 {
                    return Err("Handoff inventory exceeds the checkout cleanup scan limit.".into());
                }
                let data = fs::read(&path).map_err(|error| error.to_string())?;
                payloads.push(String::from_utf8_lossy(&data).into_owned());
                if let Some(id) = path.file_stem().and_then(|id| id.to_str()) {
                    payloads.push(id.to_owned());
                }
            }
        }
    }
    Ok(payloads)
}

fn matches_variables(path: &Path, variables: &[String]) -> bool {
    if variables.is_empty() {
        return true;
    }
    if !path.metadata().is_ok_and(|meta| meta.len() <= 2_000_000) {
        return false;
    }
    let Ok(payload) = fs::read(path) else {
        return false;
    };
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&payload) else {
        return false;
    };
    variables.iter().all(|name| {
        value
            .get("variables")
            .and_then(|vars| vars.get(name))
            .and_then(serde_json::Value::as_bool)
            == Some(true)
    })
}
pub fn has_pending_matching(
    repository: &Path,
    name: &str,
    variables: &[String],
) -> Result<bool, String> {
    Ok(pending(repository, name)?
        .iter()
        .any(|path| matches_variables(path, variables)))
}
#[cfg(test)]
pub fn has_pending(repository:&Path,name:&str)->Result<bool,String>{Ok(!pending(repository,name)?.is_empty())}
#[cfg(test)]
pub fn claim(repository:&Path,name:&str)->Result<Option<Claim>,String>{claim_matching(repository,name,&[])}
pub fn claim_matching(
    repository: &Path,
    name: &str,
    variables: &[String],
) -> Result<Option<Claim>, String> {
    for source in pending(repository, name)? {
        if !matches_variables(&source, variables) {
            continue;
        }
        let Some(id) = source
            .file_stem()
            .and_then(|stem| stem.to_str())
            .map(str::to_owned)
        else {
            continue;
        };
        let destination = file(repository, "claimed", name, &id)?;
        if fs::hard_link(&source, &destination).is_ok() {
            if let Err(error)=fs::remove_file(&source){let _=fs::remove_file(&destination);return Err(error.to_string());}
            // The payload may have waited in the queue for hours. Lease age
            // begins at claim time, not at the agent's original write.
            if let Err(error) =
                fs::File::open(&destination).and_then(|file| file.set_modified(SystemTime::now()))
            {
                let _ = fs::rename(&destination, &source);
                return Err(format!("Could not timestamp handoff claim: {error}"));
            }
            return Ok(Some(Claim {
                id,
                path: destination.to_string_lossy().into_owned(),
            }));
        }
    }
    Ok(None)
}
#[derive(Serialize)]
#[serde(rename_all="camelCase")]
pub struct Selection {pub id:String,pub preview:String,pub retained:bool}
pub fn selections(repository:&Path,name:&str,variables:&[String])->Result<Vec<Selection>,String>{
    let mut result=Vec::new();
    for area in ["pending","consumed","archived"] {
        for entry in fs::read_dir(folder(repository,area,name)?).map_err(|error|error.to_string())?.filter_map(Result::ok) {
            let path=entry.path();
            if !entry.file_type().is_ok_and(|kind|kind.is_file())||!path.metadata().is_ok_and(|meta|meta.len()<=2_000_000)||!matches_variables(&path,variables){continue;}
            let Some(id)=path.file_stem().and_then(|stem|stem.to_str())else{continue};
            if !valid_id(id){continue;}
            result.push(Selection{id:id.into(),preview:fs::read_to_string(&path).map_err(|error|error.to_string())?.chars().take(500).collect(),retained:area!="pending"});
        }
    }
    result.sort_by(|a,b|a.id.cmp(&b.id));Ok(result)
}
pub fn claim_selected(repository:&Path,name:&str,id:&str,variables:&[String])->Result<Claim,String>{
    let destination=file(repository,"claimed",name,id)?;
    if destination.exists(){return Err("This handoff is already being used by another run.".into());}
    for area in ["pending","consumed","archived"] {
        let source=file(repository,area,name,id)?;
        if !source.symlink_metadata().is_ok_and(|meta|meta.file_type().is_file())||!matches_variables(&source,variables){continue;}
        // A hard link creates the claim atomically without overwriting an active claim.
        fs::hard_link(&source,&destination).map_err(|error|error.to_string())?;
        if let Err(error)=fs::remove_file(&source){let _=fs::remove_file(&destination);return Err(error.to_string());}
        fs::File::open(&destination).and_then(|file|file.set_modified(SystemTime::now())).map_err(|error|error.to_string())?;
        return Ok(Claim{id:id.into(),path:destination.to_string_lossy().into_owned()});
    }
    Err("The selected handoff is no longer available or its flags do not match.".into())
}
/// Give a tied subscriber an independent claim of the already claimed payload.
pub fn fork_claim(repository: &Path, name: &str, original: &str) -> Result<Claim, String> {
    let source = file(repository, "claimed", name, original)?;
    let id = uuid::Uuid::new_v4().to_string();
    let destination = file(repository, "claimed", name, &id)?;
    let mut temp = tempfile::NamedTempFile::new_in(destination.parent().ok_or("Invalid handoff directory")?).map_err(|error| error.to_string())?;
    let mut input = fs::File::open(source).map_err(|error| error.to_string())?;
    std::io::copy(&mut input, &mut temp).map_err(|error| error.to_string())?;
    temp.persist_noclobber(&destination).map_err(|error| error.to_string())?;
    let origin = delivery_emission_id(repository, name, original)?;
    if let Err(error) = fs::write(file(repository, "forks", name, &id)?, origin) {
        let _ = fs::remove_file(&destination);
        return Err(error.to_string());
    }
    Ok(Claim { id, path: destination.to_string_lossy().into_owned() })
}
pub fn finish(repository:&Path,name:&str,id:&str)->Result<(),String>{
    let source=file(repository,"claimed",name,id)?;
    if !source.exists(){return Ok(());}
    // Retain the original payload outside the pending queue. Cleanup cannot
    // turn a completed action into an automatically pending event.
    let consumed=file(repository,"consumed",name,id)?;
    fs::rename(source,&consumed).map_err(|error|error.to_string())?;
    fs::File::open(consumed).and_then(|file|file.set_modified(SystemTime::now())).map_err(|error|error.to_string())
}
pub fn release(repository:&Path,name:&str,id:&str)->Result<(),String>{
    let source=file(repository,"claimed",name,id)?;
    if source.exists(){fs::rename(source,file(repository,"pending",name,id)?).map_err(|error|error.to_string())?;}
    Ok(())
}
#[cfg(test)] mod notification_tests {
    #[test] fn notification_payload_publishes_once(){
        let root=tempfile::tempdir().unwrap();
        std::process::Command::new("git").args(["init","-q"]).arg(root.path()).status().unwrap();
        super::write_payload(root.path(),"notice","run","Ready to review").unwrap();
        assert!(super::write_payload(root.path(),"notice","run","Overwrite").is_err());
        assert!(super::publish(root.path(),"notice","run").unwrap());
        assert!(!super::publish(root.path(),"notice","run").unwrap());
        assert!(super::write_payload(root.path(),"../bad","run","Payload").is_err());
    }
}
#[cfg(test)]mod tests{
    use super::*;
    #[test]
    fn release_approval_preserves_the_original_release_plan() {
        let root = tempfile::tempdir().unwrap();
        assert!(Command::new("git")
            .args(["init", "-q"])
            .arg(root.path())
            .status()
            .unwrap()
            .success());
        let plan = serde_json::json!({
            "schema":1, "requestRun":"original", "sourceBranch":"wip",
            "targetBranch":"main", "tag":"v1.2.3", "sourceTag":"cerberus/source/v1.2.3",
            "progressLevel":"patch", "versionCheck":""
        });
        write_payload(
            root.path(),
            "release",
            "original",
            &serde_json::json!({"releasePlan":plan}).to_string(),
        )
        .unwrap();
        assert!(publish(root.path(), "release", "original").unwrap());
        let mut approval = serde_json::json!({"releasePlan":plan,"variables":{"release":true},"targetBranch":"wip"});
        approval["releasePlan"]["targetBranch"] = serde_json::json!("wip");
        write_payload(root.path(), "integrate", "drifted", &approval.to_string()).unwrap();
        assert!(publish(root.path(), "integrate", "drifted")
            .unwrap_err()
            .contains("changed the original plan"));
        assert!(!has_pending(root.path(), "integrate").unwrap());

        approval["releasePlan"] = plan;
        write_payload(root.path(), "integrate", "verified", &approval.to_string()).unwrap();
        assert!(publish(root.path(), "integrate", "verified").unwrap());
    }

    #[test]
    fn selective_review_verdict_routes_only_ordinary_fast_forwards() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path();
        let git = |args: &[&str]| {
            let result = Command::new("git").current_dir(repo).args(args).output().unwrap();
            assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
            String::from_utf8(result.stdout).unwrap().trim().to_owned()
        };
        git(&["init", "-q"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        git(&["commit", "--allow-empty", "-qm", "base"]);
        let base = git(&["rev-parse", "HEAD"]);
        git(&["commit", "--allow-empty", "-qm", "routine implementation"]);
        let sha = git(&["rev-parse", "HEAD"]);
        let mut approval = serde_json::json!({
            "reviewedSha": sha, "sourceBranch": "wip", "upstreamSha": base, "reviewRun": "run",
            "reviewVerdict": {"schema":1,"reviewedSha":sha,"disposition":"approved",
                "approval":{"runId":"run","route":"publish"},"architecture":"none","justification":"Routine test change."}
        });
        let route = |value: &serde_json::Value| {
            let verdict = review_verdict(value, "publish", "run").unwrap();
            selective_bypass(repo, "publish", value, verdict.as_ref())
        };
        assert!(route(&approval));
        for disposition in ["needed", "uncertain"] {
            approval["reviewVerdict"]["architecture"] = serde_json::json!(disposition);
            assert!(!route(&approval));
        }
        approval["reviewVerdict"]["architecture"] = serde_json::json!("none");
        let mut legacy = approval.clone();
        legacy.as_object_mut().unwrap().remove("reviewVerdict");
        assert!(!route(&legacy));
        let mut incomplete = approval.clone();
        incomplete["reviewVerdict"].as_object_mut().unwrap().remove("architecture");
        assert!(!route(&incomplete));
        let mut release = approval.clone();
        release["variables"] = serde_json::json!({"release":true});
        assert!(!route(&release));
        let mut divergent = approval.clone();
        divergent["upstreamSha"] = serde_json::json!("a".repeat(40));
        assert!(!route(&divergent));
        let mut revision = approval.clone();
        revision["authorizationType"] = serde_json::json!("reviewedRevision");
        assert!(!route(&revision));
        let mut malformed = approval.clone();
        malformed["reviewVerdict"]["approval"]["runId"] = serde_json::json!("other");
        assert!(review_verdict(&malformed, "publish", "run").is_err());
        write_payload(repo, "publish", "run", &malformed.to_string()).unwrap();
        assert!(publish(repo, "publish", "run").is_err());
        assert!(!has_pending(repo, "publish").unwrap());
        malformed["reviewVerdict"] = serde_json::Value::Null;
        assert!(review_verdict(&malformed, "publish", "run").is_err());
        assert!(review_verdict(&approval, "publish", "different").is_err());
        let mut revise = serde_json::json!({"reviewedSha":sha,"reviewVerdict":{
            "schema":1,"reviewedSha":sha,"disposition":"revise","architecture":"uncertain",
            "justification":"Implementation defect obscures the consequences.","findings":"Fix defect."
        }});
        assert!(review_verdict(&revise, "revise", "revision").is_ok());
        write_payload(repo, "revise", "revision", &revise.to_string()).unwrap();
        assert_eq!(validate_review_checkpoint(repo, "revise", "revision", &sha).unwrap().unwrap().disposition, "revise");
        assert!(validate_review_checkpoint(repo, "revise", "revision", &"b".repeat(40)).is_err());
        revise["reviewVerdict"]["findings"] = serde_json::json!("");
        assert!(review_verdict(&revise, "revise", "revision").is_err());
        approval["reviewVerdict"]["reviewedSha"] = serde_json::json!("b".repeat(40));
        assert!(review_verdict(&approval, "publish", "run").is_err());
    }

    #[test]
    fn architecture_delivery_requires_the_exact_approved_destination() {
        let root = tempfile::tempdir().unwrap();
        let repo = root.path();
        let git = |args: &[&str]| {
            let result = Command::new("git").current_dir(repo).args(args).output().unwrap();
            assert!(result.status.success(), "{}", String::from_utf8_lossy(&result.stderr));
            String::from_utf8(result.stdout).unwrap().trim().to_owned()
        };
        git(&["init", "-q"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        git(&["remote", "add", "origin", "."]);
        git(&["commit", "--allow-empty", "-qm", "base"]);
        let previous = git(&["rev-parse", "HEAD"]);
        git(&["commit", "--allow-empty", "-qm", "reviewed"]);
        let reviewed = git(&["rev-parse", "HEAD"]);
        git(&["commit", "--allow-empty", "-qm", "later"]);
        let tip = git(&["rev-parse", "HEAD"]);
        let payload = serde_json::json!({
            "reviewedSha": reviewed, "remoteName": "origin", "upstreamRef": "refs/heads/wip"
        });
        write_payload(repo, "architecture-reviewed", "approval", &payload.to_string()).unwrap();
        assert!(publish(repo, "architecture-reviewed", "approval").unwrap());

        let source = serde_json::json!({
            "reviewedSha": reviewed, "remoteName": "origin", "upstreamRef": "refs/heads/wip",
            "sourceBranch": "wip"
        });
        write_payload(repo, "publish", "staged", &source.to_string()).unwrap();
        // Simulate a pre-selective-routing crash after staging but before
        // deleting the original outgoing approval.
        let mut legacy = source.clone();
        legacy["reviewRun"] = serde_json::json!("staged");
        let legacy_staged = serde_json::json!({
            "reviewedSha": reviewed,
            "remoteName": "origin",
            "upstreamRef": "refs/heads/wip",
            "delivery": {"route":"publish", "approval":legacy}
        });
        write_payload(repo, "architecture-reviewed", "staged", &legacy_staged.to_string()).unwrap();
        assert!(publish(repo, "architecture-reviewed", "staged").unwrap());
        assert!(stage_architecture_approval(repo, "publish", "staged", &reviewed).unwrap());
        assert!(stage_architecture_approval(repo, "publish", "staged", &reviewed).unwrap());
        assert!(!has_pending(repo, "publish").unwrap());
        assert!(outgoing_architecture_approval(repo, "publish", "staged").unwrap().is_none());
        assert_eq!(architecture_delivery_base(repo, "staged", false).unwrap(), Some(reviewed.clone()));
        claim_selected(repo, "architecture-reviewed", "staged", &[]).unwrap();
        let claimed = architecture_target(repo, "architecture-reviewed", "staged").unwrap();
        let mut expected = source;
        expected["reviewRun"] = serde_json::json!("staged");
        let original_delivery = claimed.delivery.unwrap();
        assert_eq!(original_delivery["approval"], expected);
        let candidate = serde_json::json!({"reviewedSha":tip,"remoteName":"origin",
            "upstreamRef":"refs/heads/wip","delivery":original_delivery});
        write_payload(repo, "architecture-check", "child", &candidate.to_string()).unwrap();
        assert!(publish(repo, "architecture-check", "child").unwrap());
        claim_selected(repo, "architecture-check", "child", &[]).unwrap();
        assert!(architecture_target(repo, "architecture-check", "child").is_ok());
        let mut changed = candidate;
        changed["delivery"]["approval"]["upstreamRef"] = serde_json::json!("refs/heads/main");
        write_payload(repo, "architecture-repair", "forged", &changed.to_string()).unwrap();
        assert!(publish(repo, "architecture-repair", "forged").unwrap());
        claim_selected(repo, "architecture-repair", "forged", &[]).unwrap();
        assert!(architecture_revision(repo, "architecture-repair", "forged").is_err());

        git(&["update-ref", "refs/remotes/origin/main", &tip]);
        assert_eq!(architecture_delivery_base(repo, "approval", false).unwrap(), None);
        git(&["update-ref", "refs/remotes/origin/wip", &previous]);
        assert_eq!(architecture_delivery_base(repo, "approval", false).unwrap(), None);
        git(&["update-ref", "refs/remotes/origin/wip", &tip]);
        assert_eq!(architecture_delivery_base(repo, "approval", false).unwrap(), Some(tip.clone()));
        claim_selected(repo, "architecture-reviewed", "approval", &[]).unwrap();
        assert_eq!(architecture_delivery_base(repo, "approval", true).unwrap(), Some(tip));

        let local = serde_json::json!({"reviewedSha": reviewed, "localOnly": true});
        write_payload(repo, "architecture-reviewed", "local", &local.to_string()).unwrap();
        assert!(publish(repo, "architecture-reviewed", "local").unwrap());
        assert_eq!(architecture_delivery_base(repo, "local", false).unwrap(), Some(reviewed));
    }

    #[test]
    fn architecture_approval_uses_the_review_destination_or_explicit_local_scope() {
        let root = tempfile::tempdir().unwrap();
        let run_git = |args: &[&str]| {
            assert!(Command::new("git").current_dir(root.path()).args(args).status().unwrap().success());
        };
        run_git(&["init", "-q"]);
        run_git(&["remote", "add", "company.git", "/tmp/architecture-test-remote"]);
        let sha = "1".repeat(40);
        let approval = serde_json::json!({
            "reviewedSha":sha, "targetRemote":"company.git", "targetBranch":"development/xr"
        });
        write_payload(root.path(),"integrate","review-run",&approval.to_string()).unwrap();
        let target = architecture_approval(root.path(),"integrate","review-run").unwrap();
        assert_eq!(target.remote_name.as_deref(),Some("company.git"));
        assert_eq!(target.upstream_ref.as_deref(),Some("refs/heads/development/xr"));
        let local = serde_json::json!({"reviewedSha":sha});
        write_payload(root.path(),"architecture-local-approved","local-review",&local.to_string()).unwrap();
        let target = architecture_approval(root.path(),"architecture-local-approved","local-review").unwrap();
        assert_eq!(target.local_only,Some(true));
        assert!(target.remote_name.is_none());
    }

    #[test]
    fn tied_subscribers_have_independent_claims() {
        let root = tempfile::tempdir().unwrap();
        assert!(Command::new("git").args(["init", "-q"]).current_dir(root.path()).status().unwrap().success());
        fs::write(output_path(root.path(),"review","original").unwrap(),"payload").unwrap();
        publish(root.path(),"review","original").unwrap();
        let first = claim(root.path(),"review").unwrap().unwrap();
        let second = fork_claim(root.path(),"review",&first.id).unwrap();
        finish(root.path(),"review",&first.id).unwrap();
        assert_eq!(fs::read_to_string(&second.path).unwrap(),"payload");
        assert!(claim(root.path(),"review").unwrap().is_none());
        finish(root.path(),"review",&second.id).unwrap();
    }
    #[test]fn validates_names_and_claims_each_emission_once(){
        let root=tempfile::tempdir().unwrap();assert!(Command::new("git").args(["init","-q"]).current_dir(root.path()).status().unwrap().success());
        for bad in ["","../review","review/x",".hidden","a b"]{assert!(!valid_name(bad));}
        for id in ["one","two"]{fs::write(output_path(root.path(),"review",id).unwrap(),id).unwrap();assert!(publish(root.path(),"review",id).unwrap());}
        let first=claim(root.path(),"review").unwrap().unwrap();let second=claim(root.path(),"review").unwrap().unwrap();assert_ne!(first.id,second.id);assert!(claim(root.path(),"review").unwrap().is_none());
        assert_eq!(fs::read_to_string(&first.path).unwrap(),first.id);finish(root.path(),"review",&first.id).unwrap();assert!(!Path::new(&first.path).exists());release(root.path(),"review",&second.id).unwrap();assert_eq!(claim(root.path(),"review").unwrap().unwrap().id,second.id);
    }
    #[test]fn concurrent_claim_has_one_winner(){
        let root=tempfile::tempdir().unwrap();assert!(Command::new("git").args(["init","-q"]).current_dir(root.path()).status().unwrap().success());
        fs::write(output_path(root.path(),"correction","one").unwrap(),"payload").unwrap();publish(root.path(),"correction","one").unwrap();
        let path=root.path().to_path_buf();let threads=(0..8).map(|_|{let path=path.clone();std::thread::spawn(move||claim(&path,"correction").unwrap())}).collect::<Vec<_>>();
        assert_eq!(threads.into_iter().filter_map(|thread|thread.join().unwrap()).count(),1);
    }
    #[test]fn old_pending_payload_gets_a_fresh_claim_lease(){
        let root=tempfile::tempdir().unwrap();assert!(Command::new("git").args(["init","-q"]).current_dir(root.path()).status().unwrap().success());
        let output=output_path(root.path(),"review","old").unwrap();fs::write(&output,"old payload").unwrap();publish(root.path(),"review","old").unwrap();
        let pending=file(root.path(),"pending","review","old").unwrap();fs::File::open(pending).unwrap().set_modified(SystemTime::now()-Duration::from_secs(7200)).unwrap();
        let claimed=claim(root.path(),"review").unwrap().unwrap();assert_eq!(fs::read_to_string(&claimed.path).unwrap(),"old payload");
        assert!(!has_pending(root.path(),"review").unwrap());
    }
    #[test]fn handoffs_are_scoped_to_their_repository(){
        let left=tempfile::tempdir().unwrap();let right=tempfile::tempdir().unwrap();
        for root in [&left,&right]{assert!(Command::new("git").args(["init","-q"]).current_dir(root.path()).status().unwrap().success());}
        fs::write(output_path(left.path(),"review","one").unwrap(),"left only").unwrap();publish(left.path(),"review","one").unwrap();
        assert!(has_pending(left.path(),"review").unwrap());assert!(!has_pending(right.path(),"review").unwrap());
    }
    #[test]fn a_long_running_turn_keeps_its_claim(){
        let root=tempfile::tempdir().unwrap();assert!(Command::new("git").args(["init","-q"]).current_dir(root.path()).status().unwrap().success());
        fs::write(output_path(root.path(),"review","one").unwrap(),"payload").unwrap();publish(root.path(),"review","one").unwrap();
        let claimed=claim(root.path(),"review").unwrap().unwrap();
        let aged=|age|fs::File::open(&claimed.path).unwrap().set_modified(SystemTime::now()-age).unwrap();
        aged(crate::awake::AGENT_TURN_LIMIT);
        assert_eq!(cleanup(root.path(),24,abandoned_claim_age(true)).unwrap(),0);
        release(root.path(),"review","one").unwrap();
        assert!(has_pending(root.path(),"review").unwrap(),"a failed long turn can still return its handoff");
        claim(root.path(),"review").unwrap().unwrap();
        aged(crate::awake::AGENT_TURN_LIMIT+Duration::from_secs(1800));
        assert_eq!(cleanup(root.path(),24,abandoned_claim_age(true)).unwrap(),1);
    }
    #[test]fn interrupted_claim_is_discarded_without_retriggering(){
        let root=tempfile::tempdir().unwrap();assert!(Command::new("git").args(["init","-q"]).current_dir(root.path()).status().unwrap().success());
        fs::write(output_path(root.path(),"review","one").unwrap(),"payload").unwrap();publish(root.path(),"review","one").unwrap();
        let claimed=claim(root.path(),"review").unwrap().unwrap();
        fs::File::open(&claimed.path).unwrap().set_modified(SystemTime::now()-Duration::from_secs(7200)).unwrap();
        assert_eq!(cleanup_stale(root.path()).unwrap(),1);
        assert!(!has_pending(root.path(),"review").unwrap());assert!(claim(root.path(),"review").unwrap().is_none());
        assert!(!Path::new(&claimed.path).exists());
    }
}

#[cfg(test)]
mod variable_tests {
    use super::*;
    #[test]
    fn strict_boolean_filters_skip_nonmatching_payloads_without_consuming_them() {
        let root = tempfile::tempdir().unwrap();
        assert!(Command::new("git")
            .args(["init", "-q"])
            .arg(root.path())
            .status()
            .unwrap()
            .success());
        for (id, payload) in [
            ("a", r#"{"variables":{"v":false,"ready":true}}"#),
            ("b", r#"{"variables":{"v":"true","ready":true}}"#),
            ("c", r#"{"variables":{"v":true}}"#),
            ("d", "plain text"),
            (
                "e",
                r#"{"variables":{"v":true,"ready":true},"details":"context"}"#,
            ),
        ] {
            write_payload(root.path(), "review", id, payload).unwrap();
            publish(root.path(), "review", id).unwrap();
        }
        let variables = vec!["v".into(), "ready".into()];
        assert!(has_pending_matching(root.path(), "review", &variables).unwrap());
        assert!(!has_pending_matching(root.path(), "review", &["V".into()]).unwrap());
        let matched = claim_matching(root.path(), "review", &variables)
            .unwrap()
            .unwrap();
        assert_eq!(matched.id, "e");
        finish(root.path(), "review", &matched.id).unwrap();
        assert!(!has_pending_matching(root.path(), "review", &variables).unwrap());
        assert!(claim_matching(root.path(), "review", &variables)
            .unwrap()
            .is_none());
        assert_eq!(pending(root.path(), "review").unwrap().len(), 4);
        assert_eq!(claim(root.path(), "review").unwrap().unwrap().id, "a");
    }
    #[test]
    fn concurrent_filtered_claim_has_one_winner() {
        let root = tempfile::tempdir().unwrap();
        assert!(Command::new("git")
            .args(["init", "-q"])
            .arg(root.path())
            .status()
            .unwrap()
            .success());
        write_payload(root.path(), "review", "one", r#"{"variables":{"v":true}}"#).unwrap();
        publish(root.path(), "review", "one").unwrap();
        let threads = (0..8)
            .map(|_| {
                let path = root.path().to_path_buf();
                std::thread::spawn(move || claim_matching(&path, "review", &["v".into()]).unwrap())
            })
            .collect::<Vec<_>>();
        assert_eq!(
            threads
                .into_iter()
                .filter_map(|thread| thread.join().unwrap())
                .count(),
            1
        );
    }
}

#[cfg(test)] mod selection_tests {
    use super::*;
    #[test] fn selected_handoffs_keep_original_ids_and_require_flags(){
        let repo=tempfile::tempdir().unwrap();Command::new("git").args(["init","-q"]).arg(repo.path()).status().unwrap();
        write_payload(repo.path(),"review","original",r#"{"variables":{"ready":true}}"#).unwrap();publish(repo.path(),"review","original").unwrap();
        assert!(selections(repo.path(),"review",&["missing".into()]).unwrap().is_empty());
        let claim=claim_selected(repo.path(),"review","original",&["ready".into()]).unwrap();
        assert!(claim_selected(repo.path(),"review","original",&[]).is_err());
        finish(repo.path(),"review",&claim.id).unwrap();
        let items=selections(repo.path(),"review",&[]).unwrap();assert_eq!(items[0].id,"original");assert!(items[0].retained);
        assert!(!has_pending(repo.path(),"review").unwrap());
        let retry=claim_selected(repo.path(),"review","original",&[]).unwrap();assert_eq!(retry.id,claim.id);finish(repo.path(),"review",&retry.id).unwrap();
        let path=file(repo.path(),"consumed","review","original").unwrap();fs::File::open(path).unwrap().set_modified(SystemTime::now()-Duration::from_secs(7200)).unwrap();
        cleanup_with_retention(repo.path(),1).unwrap();assert!(selections(repo.path(),"review",&[]).unwrap().is_empty());
    }
}

pub fn retained(repository:&Path,name:&str,id:&str,hours:u64)->Result<bool,String>{
    cleanup_with_retention(repository,hours)?;
    for area in ["pending","consumed","archived"]{let path=file(repository,area,name,id)?;if path.symlink_metadata().is_ok_and(|meta|meta.file_type().is_file()&&meta.len()<=2_000_000){return Ok(true);}}
    Ok(false)
}
pub fn retry_with_retention(repository:&Path,name:&str,id:&str,hours:u64)->Result<Claim,String>{
    if !retained(repository,name,id,hours)?{return Err("The original handoff has expired or is unavailable.".into());}
    claim_selected(repository,name,id,&[])
}

#[cfg(test)] mod retry_retention_tests {
    use super::*;
    #[test] fn exact_retry_preserves_payload_and_refuses_active_claim_or_expiry(){
        let temp=tempfile::tempdir().unwrap();let repo=temp.path();
        assert!(Command::new("git").args(["init","-q"]).arg(repo).status().unwrap().success());
        write_payload(repo,"revise","original","original payload").unwrap();publish(repo,"revise","original").unwrap();
        let original=claim(repo,"revise").unwrap().unwrap();finish(repo,"revise","original").unwrap();
        assert!(retained(repo,"revise","original",24).unwrap());
        let retried=retry_with_retention(repo,"revise","original",24).unwrap();
        assert_eq!(original.id,retried.id);assert_eq!(original.path,retried.path);
        assert_eq!(fs::read_to_string(&retried.path).unwrap(),"original payload");
        assert!(retry_with_retention(repo,"revise","original",24).is_err());
        finish(repo,"revise","original").unwrap();
        let archive=file(repo,"consumed","revise","original").unwrap();
        fs::File::open(archive).unwrap().set_modified(SystemTime::now()-Duration::from_secs(7200)).unwrap();
        assert!(!retained(repo,"revise","original",1).unwrap());
        assert!(retry_with_retention(repo,"revise","original",1).is_err());
    }
}
