use serde::{Deserialize,Serialize};
use std::{fs,path::{Path,PathBuf}};

#[derive(Clone,Default,Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Context {
    #[serde(default,skip_serializing_if="Option::is_none")] pub previous_run_id:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub recovery:Option<serde_json::Value>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub review_verdict:Option<serde_json::Value>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub review_verdict_status:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub architecture_no_change:Option<bool>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub architecture_maintenance_bypassed:Option<bool>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub emitted_handoff_ids:Option<std::collections::HashMap<String,String>>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub produced_commits:Option<Vec<String>>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub architecture_staged:Option<bool>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub architecture_target:Option<serde_json::Value>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub feedback:Option<crate::feedback::MailRef>,
    #[serde(default)] pub commit_triggered:bool,
    #[serde(default,skip_serializing_if="Option::is_none")] pub branch:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub commit_sha:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub handoff_name:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub handoff_id:Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Triage {
    pub checked_at: i64,
    pub diagnosis: String,
}

#[derive(Clone,Serialize,Deserialize)]
#[serde(rename_all="camelCase")]
pub struct Entry {
    #[serde(default,skip_serializing_if="Option::is_none")] pub operation_failure:Option<serde_json::Value>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub execution_phase:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub recovery_input:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub definition_revision:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub triage:Option<Triage>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub title:Option<String>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub emitted_handoffs:Option<Vec<String>>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub events:Option<Vec<LogEvent>>,
    #[serde(default,skip_serializing_if="Option::is_none")] pub input_values:Option<serde_json::Value>,
    #[serde(default)] pub dismissed:bool,
    #[serde(flatten)] pub context:Context,
    pub automation_id:String,
    pub repository_id:String,
    pub run_id:String,
    pub created_at:i64,
    pub kind:String,
    pub status:String,
    pub command:String,
    pub stdout:String,
    pub stderr:String,
    pub response:String,
    pub activity:String,
    #[serde(default,skip_serializing_if="Option::is_none")] pub conversation:Option<serde_json::Value>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    pub retry:Option<serde_json::Value>,
}
#[derive(Clone,Serialize,Deserialize)]
pub struct LogEvent { pub at:i64,pub stream:String,pub text:String }
#[derive(Clone,Serialize)]
#[serde(rename_all="camelCase")]
pub struct Summary {#[serde(skip_serializing_if="Option::is_none")] pub triage:Option<Triage>,pub automation_id:String,pub title:Option<String>,pub emitted_handoffs:Option<Vec<String>>,pub conversation_id:Option<String>, #[serde(flatten)] pub context:Context,pub repository_id:String,pub run_id:String,pub created_at:i64,pub kind:String,pub status:String }
fn valid(value:&str)->bool{!value.is_empty()&&value.len()<=128&&value.bytes().all(|byte|byte.is_ascii_alphanumeric()||matches!(byte,b'-'|b'_'))}
fn folder(root:&Path,automation_id:&str,repository_id:&str)->Result<PathBuf,String>{
    if !valid(automation_id)||!valid(repository_id){return Err("Invalid automation log identifier".into());}
    Ok(root.join("automation-logs").join(automation_id).join(repository_id))
}
fn file(root:&Path,automation_id:&str,repository_id:&str,run_id:&str)->Result<PathBuf,String>{
    if !valid(run_id){return Err("Invalid automation run identifier".into());}
    Ok(folder(root,automation_id,repository_id)?.join(format!("{run_id}.json")))
}
pub fn write(root:&Path,entry:&Entry)->Result<(),String>{
    if !matches!(entry.kind.as_str(),"shell"|"agent"|"git"|"notification")||!matches!(entry.status.as_str(),"running"|"completed"|"error"){return Err("Invalid automation log type or status".into());}
    if entry.events.as_ref().is_some_and(|events|events.len()>2000||events.iter().map(|event|event.text.len()).sum::<usize>()>2_000_000){return Err("Automation event log exceeds limit".into());}
    let path=file(root,&entry.automation_id,&entry.repository_id,&entry.run_id)?;
    if [entry.command.len(),entry.stdout.len(),entry.stderr.len(),entry.response.len(),entry.activity.len()].iter().any(|size|*size>2_000_000){return Err("Automation log exceeds the 2 MB per field limit".into());}
    fs::create_dir_all(path.parent().ok_or("Invalid log path")?).map_err(|error|error.to_string())?;
    validate_retry_checkpoint(root,entry)?;
    let bytes=serde_json::to_vec_pretty(entry).map_err(|error|error.to_string())?;
    let mut output=tempfile::NamedTempFile::new_in(path.parent().ok_or("Invalid log path")?).map_err(|error|error.to_string())?;
    use std::io::Write;output.write_all(&bytes).map_err(|error|error.to_string())?;
    output.as_file().sync_all().map_err(|error|error.to_string())?;
    output.persist(&path).map_err(|error|error.to_string())?;
    forget_summary(&path);
    mark_retry_started(root,entry)?;
    Ok(())
}
/// Listings return short summaries, but each log body can hold megabytes of output.
/// Keep a parsed summary until its file changes, so polling does not reread every body.
struct CachedSummary { modified: std::time::SystemTime, length: u64, summary: Summary }
static SUMMARIES: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<PathBuf, CachedSummary>>> =
    std::sync::LazyLock::new(Default::default);
fn summaries() -> std::sync::MutexGuard<'static, std::collections::HashMap<PathBuf, CachedSummary>> {
    SUMMARIES.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}
fn forget_summary(path: &Path) { summaries().remove(path); }
fn summarize(path: &Path, metadata: &fs::Metadata, automation_id: &str, repository_id: &str, run_id: &str) -> Option<Summary> {
    let modified = metadata.modified().ok()?;
    if let Some(cached) = summaries().get(path) {
        if cached.modified == modified && cached.length == metadata.len() { return Some(cached.summary.clone()); }
    }
    let entry: Entry = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    if entry.automation_id != automation_id || entry.repository_id != repository_id || entry.run_id != run_id { return None; }
    let summary = Summary {
        triage: entry.triage, automation_id: entry.automation_id, title: entry.title, emitted_handoffs: entry.emitted_handoffs,
        conversation_id: entry.conversation.as_ref().and_then(|value| value["id"].as_str()).map(str::to_owned),
        context: entry.context, repository_id: entry.repository_id, run_id: entry.run_id,
        created_at: entry.created_at, kind: entry.kind, status: entry.status,
    };
    summaries().insert(path.to_owned(), CachedSummary { modified, length: metadata.len(), summary: summary.clone() });
    Some(summary)
}
fn list_folder(root: &Path, automation_id: &str, repository_id: &str) -> Result<Vec<Summary>, String> {
    let folder = folder(root, automation_id, repository_id)?;
    if !folder.exists() { return Ok(Vec::new()); }
    let mut results = Vec::new();
    for item in fs::read_dir(folder).map_err(|error| error.to_string())? {
        let item = item.map_err(|error| error.to_string())?;
        let Some(run_id) = item.file_name().to_str().and_then(|name| name.strip_suffix(".json")).map(str::to_owned) else { continue };
        if !valid(&run_id) { continue; }
        // Atomic replacement or deletion can race the directory scan.
        let Ok(metadata) = item.metadata() else { continue };
        if !metadata.is_file() { continue; }
        results.extend(summarize(&item.path(), &metadata, automation_id, repository_id, &run_id));
    }
    Ok(results)
}
pub fn list_repository(root:&Path,repository_id:&str)->Result<Vec<Summary>,String>{
    if !valid(repository_id){return Err("Invalid repository identifier".into());}
    let parent=root.join("automation-logs");
    if !parent.exists(){return Ok(Vec::new());}
    let mut results=Vec::new();
    for item in fs::read_dir(parent).map_err(|e|e.to_string())? {
        let item=item.map_err(|e|e.to_string())?;
        if !item.file_type().map_err(|e|e.to_string())?.is_dir(){continue;}
        let id=item.file_name().to_string_lossy().to_string();
        if valid(&id){results.extend(list_folder(root,&id,repository_id)?);}
    }
    results.sort_by(|a,b|b.created_at.cmp(&a.created_at));
    Ok(results)
}
pub fn list(root:&Path,automation_id:&str)->Result<Vec<Summary>,String>{
    if !valid(automation_id){return Err("Invalid automation identifier".into());}
    let parent=root.join("automation-logs").join(automation_id);
    if !parent.exists(){return Ok(Vec::new());}
    let mut summaries=Vec::new();
    for repository in fs::read_dir(parent).map_err(|error|error.to_string())?{
        let repository=repository.map_err(|error|error.to_string())?;
        if !repository.file_type().map_err(|error|error.to_string())?.is_dir(){continue;}
        let repository_id=repository.file_name().to_string_lossy().to_string();
        if !valid(&repository_id){continue;}
        summaries.extend(list_folder(root,automation_id,&repository_id)?);
    }
    summaries.sort_by(|a,b|b.created_at.cmp(&a.created_at));
    Ok(summaries)
}
pub fn read(root:&Path,automation_id:&str,repository_id:&str,run_id:&str)->Result<Entry,String>{
    let bytes=fs::read(file(root,automation_id,repository_id,run_id)?).map_err(|error|error.to_string())?;
    let entry:Entry=serde_json::from_slice(&bytes).map_err(|error|error.to_string())?;
    if entry.automation_id!=automation_id||entry.repository_id!=repository_id||entry.run_id!=run_id{return Err("Automation log identifier mismatch".into());}
    Ok(entry)
}
/// Look up the exact active run without loading unrelated log bodies.
pub fn find_run(root: &Path, project: &str, run: &str) -> Result<Option<Entry>, String> {
    if !valid(project) || !valid(run) { return Err("Invalid run scope".into()); }
    let parent = root.join("automation-logs");
    if !parent.exists() { return Ok(None); }
    for item in fs::read_dir(parent).map_err(|e| e.to_string())? {
        let item = item.map_err(|e| e.to_string())?;
        let id = item.file_name().to_string_lossy().into_owned();
        if valid(&id) && file(root, &id, project, run)?.is_file() {
            return read(root, &id, project, run).map(Some);
        }
    }
    Ok(None)
}
/// Reserve a single automatic continuation across app instances and launches.
pub fn claim_resume(root:&Path,automation_id:&str,repository_id:&str,run_id:&str)->Result<bool,String>{
    let entry=read(root,automation_id,repository_id,run_id)?;
    if entry.status!="error"||entry.retry.is_none()||entry.dismissed{return Ok(false);}
    if entry.kind!="agent" && !(entry.kind=="git" && entry.retry.as_ref().and_then(|retry|retry["job"]["gitAction"].as_str())==Some("deliver")){return Ok(false);}
    let marker=file(root,automation_id,repository_id,run_id)?.with_extension("auto-resume");
    match fs::OpenOptions::new().write(true).create_new(true).open(marker){
        Ok(_)=>Ok(true),
        Err(error) if error.kind()==std::io::ErrorKind::AlreadyExists=>Ok(false),
        Err(error)=>Err(error.to_string()),
    }
}
/// A parent retry owns a cross-process lock until its successor is durable.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RetryReservation {
    version: u8,
    input: String,
    definition_revision:String,
    attempt: u64,
    successor_id: String,
    started: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RetryClaim {
    pub state: &'static str,
    pub successor_id: Option<String>,
}

struct RetryLock(fs::File);
impl RetryLock{
    fn unlock(&self)->std::io::Result<()>{self.0.unlock()}
}
impl Drop for RetryLock{
    fn drop(&mut self){let _=self.0.unlock();}
}
static RETRY_LEASES: std::sync::OnceLock<
    std::sync::Mutex<std::collections::HashMap<PathBuf, (String, RetryLock)>>,
> = std::sync::OnceLock::new();

fn retry_leases(
) -> &'static std::sync::Mutex<std::collections::HashMap<PathBuf, (String, RetryLock)>> {
    RETRY_LEASES.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn retry_paths(
    root: &Path,
    automation_id: &str,
    repository_id: &str,
    run_id: &str,
) -> Result<(PathBuf, PathBuf), String> {
    let path = file(root, automation_id, repository_id, run_id)?;
    Ok((
        path.with_extension("retry-lock"),
        path.with_extension("retry-reservation"),
    ))
}

fn try_retry_lock(path: &Path) -> Result<Option<RetryLock>, String> {
    let lock = fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    match lock.try_lock() {
        Ok(()) => Ok(Some(RetryLock(lock))),
        Err(std::fs::TryLockError::WouldBlock) => Ok(None),
        Err(std::fs::TryLockError::Error(error)) => Err(error.to_string()),
    }
}

fn read_reservation(path: &Path) -> Result<Option<RetryReservation>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|e| e.to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn save_reservation(path: &Path, reservation: &RetryReservation) -> Result<(), String> {
    use std::io::Write;
    let directory = path.parent().ok_or("Invalid retry receipt location")?;
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    temp.write_all(&serde_json::to_vec(reservation).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    temp.as_file().sync_all().map_err(|e| e.to_string())?;
    temp.persist(path).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    fs::File::open(directory)
        .and_then(|file| file.sync_all())
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub fn reserve_retry(
    root: &Path,
    automation_id: &str,
    repository_id: &str,
    run_id: &str,
    input: &str,
    definition_revision:&str,
    successor_id: &str,
    automatic: bool,
    deferred: bool,
) -> Result<RetryClaim, String> {
    if !valid(successor_id) || successor_id == run_id || input.len() > 200_000 || definition_revision.len()>200_000 {
        return Err("Invalid retry identity".into());
    }
    let (lock_path, receipt_path) = retry_paths(root, automation_id, repository_id, run_id)?;
    let mut leases = retry_leases().lock().map_err(|e| e.to_string())?;
    if leases.contains_key(&lock_path) {
        return Ok(RetryClaim {
            state: "busy",
            successor_id: None,
        });
    }
    let Some(lock) = try_retry_lock(&lock_path)? else {
        return Ok(RetryClaim {
            state: "busy",
            successor_id: None,
        });
    };
    let entry = read(root, automation_id, repository_id, run_id)?;
    if entry.status != "error"
        || entry.retry.is_none()
        || (entry.dismissed && (automatic || deferred))
    {
        return Ok(RetryClaim {
            state: "unavailable",
            successor_id: None,
        });
    }
    if entry
        .recovery_input
        .as_deref()
        .is_some_and(|saved| saved != input)
    {
        return Err("Retry input no longer matches the saved run.".into());
    }
    let attempt = entry
        .context
        .recovery
        .as_ref()
        .and_then(|value| value["attempt"].as_u64())
        .unwrap_or(0);
    if deferred {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis();
        if entry
            .context
            .recovery
            .as_ref()
            .and_then(|value| value["nextEligibleAt"].as_u64())
            .is_none_or(|at| u128::from(at) > now)
        {
            return Ok(RetryClaim {
                state: "unavailable",
                successor_id: None,
            });
        }
    }
    if let Some(existing) = read_reservation(&receipt_path)? {
        if existing.input != input {
            return Err("Reserved retry input no longer matches.".into());
        }
        let successor_path = file(root, automation_id, repository_id, &existing.successor_id)?;
        if existing.started || successor_path.exists() {
            let _=lock.unlock();
            return Ok(RetryClaim {
                state: "successor",
                successor_id: Some(existing.successor_id),
            });
        }
        if existing.definition_revision!=definition_revision&&(automatic||deferred){
            let _=lock.unlock();
            return Ok(RetryClaim{state:"unavailable",successor_id:None});
        }
        // A previous process died before persisting any successor. Native log
        // persistence precedes effect dispatch; the released OS lock proves
        // the old owner is gone. Reuse the same attempt, or replace an
        // unstarted reservation when the caller has a new eligible attempt.
        if existing.definition_revision==definition_revision&&existing.attempt==attempt{
            let id=existing.successor_id;
            leases.insert(lock_path,(id.clone(),lock));
            return Ok(RetryClaim{state:"reserved",successor_id:Some(id)});
        }
    }
    if automatic
        && !deferred
        && file(root, automation_id, repository_id, run_id)?
            .with_extension("auto-resume")
            .exists()
    {
        return Ok(RetryClaim {
            state: "unavailable",
            successor_id: None,
        });
    }
    if file(root, automation_id, repository_id, successor_id)?.exists() {
        return Err("Retry successor already exists.".into());
    }
    save_reservation(
        &receipt_path,
        &RetryReservation {
            version: 1,
            input: input.into(),
            definition_revision:definition_revision.into(),
            attempt,
            successor_id: successor_id.into(),
            started: false,
        },
    )?;
    leases.insert(lock_path, (successor_id.into(), lock));
    Ok(RetryClaim {
        state: "reserved",
        successor_id: Some(successor_id.into()),
    })
}

/// Mark a successor's durable checkpoint before any external operation can
/// start. The caller's successful write is the dispatch boundary.
fn validate_retry_checkpoint(root: &Path, entry: &Entry) -> Result<(), String> {
    let Some(parent) = entry.context.previous_run_id.as_deref() else {
        return Ok(());
    };
    let (lock_path, receipt_path) =
        retry_paths(root, &entry.automation_id, &entry.repository_id, parent)?;
    let Some(receipt) = read_reservation(&receipt_path)? else {
        return Ok(());
    };
    if receipt.successor_id != entry.run_id
        || entry.recovery_input.as_deref() != Some(receipt.input.as_str())
        || entry.definition_revision.as_deref()!=Some(receipt.definition_revision.as_str())
    {
        return Err("Retry checkpoint does not match its reservation.".into());
    }
    if !receipt.started {
        let owns = retry_leases()
            .lock()
            .map_err(|e| e.to_string())?
            .get(&lock_path)
            .is_some_and(|(id, _)| id == &entry.run_id);
        // A crash can occur after the successor was persisted but before
        // the receipt was updated. A matching on-disk checkpoint is enough
        // to finalize it, but never grants fresh dispatch.
        if !owns {
            let existing = read(
                root,
                &entry.automation_id,
                &entry.repository_id,
                &entry.run_id,
            )?;
            if existing.context.previous_run_id != entry.context.previous_run_id
                || existing.recovery_input != entry.recovery_input
            {
                return Err("Retry reservation is not owned by this process.".into());
            }
        }
    }
    Ok(())
}

fn mark_retry_started(root: &Path, entry: &Entry) -> Result<(), String> {
    let Some(parent) = entry.context.previous_run_id.as_deref() else {
        return Ok(());
    };
    let (_, receipt_path) = retry_paths(root, &entry.automation_id, &entry.repository_id, parent)?;
    let Some(mut receipt) = read_reservation(&receipt_path)? else {
        return Ok(());
    }; // Legacy retries
    if receipt.successor_id != entry.run_id
        || entry.recovery_input.as_deref() != Some(receipt.input.as_str())
        || entry.definition_revision.as_deref()!=Some(receipt.definition_revision.as_str())
    {
        return Err("Retry checkpoint does not match its reservation.".into());
    }
    if !receipt.started {
        receipt.started = true;
        save_reservation(&receipt_path, &receipt)?;
    }
    Ok(())
}

pub fn release_retry(
    root: &Path,
    automation_id: &str,
    repository_id: &str,
    run_id: &str,
    successor_id: &str,
) -> Result<(), String> {
    let (lock_path, receipt_path) = retry_paths(root, automation_id, repository_id, run_id)?;
    let mut leases = retry_leases().lock().map_err(|e| e.to_string())?;
    if !leases
        .get(&lock_path)
        .is_some_and(|(id, _)| id == successor_id)
    {
        return Ok(());
    }
    let result = (|| {
        if let Some(receipt) = read_reservation(&receipt_path)? {
            if !receipt.started && !file(root, automation_id, repository_id, successor_id)?.exists()
            {
                // No durable successor means no external action was dispatched.
                fs::remove_file(&receipt_path).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })();
    if let Some((_, lock)) = leases.remove(&lock_path) {
        let _ = lock.unlock();
    }
    result
}

pub fn retry_successor_active(
    root: &Path,
    automation_id: &str,
    repository_id: &str,
    parent_id: &str,
    successor_id: &str,
) -> Result<bool, String> {
    let (lock_path, receipt_path) = retry_paths(root, automation_id, repository_id, parent_id)?;
    let Some(receipt) = read_reservation(&receipt_path)? else {
        return Ok(false);
    };
    if receipt.successor_id != successor_id {
        return Ok(false);
    }
    if retry_leases()
        .lock()
        .map_err(|e| e.to_string())?
        .contains_key(&lock_path)
    {
        return Ok(true);
    }
    match try_retry_lock(&lock_path)?{Some(lock)=>{let _=lock.unlock();Ok(false)},None=>Ok(true)}
}

/// Delete saved output only; conversations and handoff payloads have independent lifetimes.
pub fn delete(root:&Path,automation_id:&str,repository_id:&str,run_id:&str)->Result<(),String>{
    let path=file(root,automation_id,repository_id,run_id)?;
    if !path.exists(){return Ok(());}
    let entry=read(root,automation_id,repository_id,run_id)?;
    if entry.status=="running"{return Err("An active run cannot be deleted.".into());}
    let (retry_lock,retry_receipt)=retry_paths(root,automation_id,repository_id,run_id)?;
    let _guard=try_retry_lock(&retry_lock)?.ok_or("A retry is active.")?;
    if let Some(parent)=entry.context.previous_run_id.as_deref(){
        if read(root,automation_id,repository_id,parent).ok().is_some_and(|parent|parent.retry.is_some()){
            return Err("Resolve the original retry context before deleting its successor.".into());
        }
    }
    fs::remove_file(&path).map_err(|e|e.to_string())?;
    forget_summary(&path);
    let _=fs::remove_file(path.with_extension("auto-resume"));
    let _=fs::remove_file(retry_receipt);
    let _=fs::remove_file(retry_lock);
    let records=root.join("automation-commits").join(repository_id).join(run_id);
    if records.exists(){fs::remove_dir_all(records).map_err(|e|e.to_string())?;}
    Ok(())
}

#[cfg(test)]mod tests{
    use super::*;
    #[test]
    fn retry_reservation_survives_restart_and_serializes_successors(){
        let root=tempfile::tempdir().unwrap();
        let root=root.path();
        let mut original:Entry=serde_json::from_value(serde_json::json!({
            "automationId":"job","repositoryId":"repo","runId":"original","kind":"agent","status":"error",
            "createdAt":1,"command":"Review","stdout":"","stderr":"Busy","response":"","activity":"",
            "recoveryInput":"immutable","definitionRevision":"revision","recovery":{"version":1,"attempt":1,"category":"busy","disposition":"deferred","nextEligibleAt":0},
            "retry":{"job":{"kind":"prompt","prompt":"Review"}}
        })).unwrap();
        write(root,&original).unwrap();
        let first=reserve_retry(root,"job","repo","original","immutable","revision","successor",false,true).unwrap();
        assert_eq!(first.state,"reserved");
        assert_eq!(reserve_retry(root,"job","repo","original","immutable","revision","duplicate",false,true).unwrap().state,"busy");
        assert!(retry_successor_active(root,"job","repo","original","successor").unwrap());
        // Simulate the process exiting after the durable reservation, before
        // the first successor checkpoint. The OS lock is released.
        let (lock,_)=retry_paths(root,"job","repo","original").unwrap();
        drop(retry_leases().lock().unwrap().remove(&lock));
        let mut mismatched=reserve_retry(root,"job","repo","original","immutable","changed-revision","different",false,true).unwrap();
        for _ in 0..20 {
            if mismatched.state!="busy"{break;}
            std::thread::sleep(std::time::Duration::from_millis(10));
            mismatched=reserve_retry(root,"job","repo","original","immutable","changed-revision","different",false,true).unwrap();
        }
        assert_eq!(mismatched.state,"unavailable");
        let mut resumed=reserve_retry(root,"job","repo","original","immutable","revision","different",false,true).unwrap();
        for _ in 0..20 {
            if resumed.state!="busy"{break;}
            std::thread::sleep(std::time::Duration::from_millis(10));
            resumed=reserve_retry(root,"job","repo","original","immutable","revision","different",false,true).unwrap();
        }
        assert_eq!(resumed.successor_id.as_deref(),Some("successor"));
        let mut child=original.clone();
        child.run_id="successor".into();
        child.context.previous_run_id=Some("original".into());
        child.status="running".into();
        child.execution_phase=Some("prepared".into());
        write(root,&child).unwrap();
        let receipt_path=retry_paths(root,"job","repo","original").unwrap().1;
        let mut receipt=read_reservation(&receipt_path).unwrap().unwrap();
        assert!(receipt.started);
        // Simulate the atomic log write succeeding immediately before a crash
        // that prevented the receipt's started update from becoming durable.
        receipt.started=false;
        save_reservation(&receipt_path,&receipt).unwrap();
        drop(retry_leases().lock().unwrap().remove(&lock));
        let mut existing=reserve_retry(root,"job","repo","original","immutable","revision","duplicate",false,true).unwrap();
        for _ in 0..20 {
            if existing.state!="busy"{break;}
            std::thread::sleep(std::time::Duration::from_millis(10));
            existing=reserve_retry(root,"job","repo","original","immutable","revision","duplicate",false,true).unwrap();
        }
        assert_eq!(existing.state,"successor");
        assert_eq!(existing.successor_id.as_deref(),Some("successor"));
        assert!(!retry_successor_active(root,"job","repo","original","successor").unwrap());
        // The restart reconciler may finalize the durable successor, but no
        // caller can dispatch the original reservation again.
        child.status="error".into();
        child.context.recovery=Some(serde_json::json!({"version":1,"attempt":2,"category":"busy","disposition":"deferred","nextEligibleAt":0}));
        write(root,&child).unwrap();
        assert!(delete(root,"job","repo","successor").is_err());
        original.retry=None;
        write(root,&original).unwrap();
        assert_eq!(reserve_retry(root,"job","repo","original","immutable","revision","duplicate",false,true).unwrap().state,"unavailable");
        let next=reserve_retry(root,"job","repo","successor","immutable","revision","third",false,true).unwrap();
        assert_eq!(next.state,"reserved");
        assert_eq!(next.successor_id.as_deref(),Some("third"));
        release_retry(root,"job","repo","successor","third").unwrap();
        assert_eq!(reserve_retry(root,"job","repo","successor","immutable","revision","fourth",false,true).unwrap().state,"reserved");
        release_retry(root,"job","repo","successor","fourth").unwrap();
    }

    #[test]fn running_entry_updates_in_place(){
        let root=tempfile::tempdir().unwrap();
        let mut entry=Entry{operation_failure:None,execution_phase:None,recovery_input:None,definition_revision:None,triage:None,title:None,emitted_handoffs:None,events:None,input_values:None,dismissed:false,context:Context::default(),conversation:None,retry:None,automation_id:"live".into(),repository_id:"repo".into(),run_id:"run".into(),created_at:42,kind:"agent".into(),status:"running".into(),command:"review".into(),stdout:String::new(),stderr:String::new(),response:String::new(),activity:String::new()};
        write(root.path(),&entry).unwrap();assert_eq!(list(root.path(),"live").unwrap()[0].status,"running");
        assert!(delete(root.path(),"live","repo","run").is_err());
        entry.context.branch=Some("correction/test".into());entry.context.commit_sha=Some("selected-commit".into());entry.activity="working".into();write(root.path(),&entry).unwrap();
        assert_eq!(read(root.path(),"live","repo","run").unwrap().activity,"working");assert_eq!(list(root.path(),"live").unwrap()[0].context.branch.as_deref(),Some("correction/test"));
        entry.context.review_verdict_status=Some("missing".into());
        write(root.path(),&entry).unwrap();
        assert_eq!(list(root.path(),"live").unwrap()[0].context.review_verdict_status.as_deref(),Some("missing"));
        entry.triage=Some(Triage{checked_at:43,diagnosis:"Destination unverified".into()});
        entry.context.recovery=Some(serde_json::json!({"version":1,"category":"busy","disposition":"deferred","attempt":2,"reason":"Busy","nextEligibleAt":1234}));
        entry.context.previous_run_id=Some("origin".into());
        entry.recovery_input=Some("input".into());
        entry.status="error".into();entry.retry=Some(serde_json::json!({"job":{"prompt":"original"},"incoming":{"name":"revise","id":"original"}}));
        write(root.path(),&entry).unwrap();
        assert_eq!(list(root.path(),"live").unwrap()[0].triage.as_ref().unwrap().diagnosis,"Destination unverified");
        assert_eq!(read(root.path(),"live","repo","run").unwrap().retry,entry.retry);
        let summary=list(root.path(),"live").unwrap().remove(0);
        assert_eq!(summary.context.recovery,entry.context.recovery);
        assert_eq!(summary.context.previous_run_id.as_deref(),Some("origin"));
        assert_eq!(read(root.path(),"live","repo","run").unwrap().recovery_input.as_deref(),Some("input"));
        assert!(claim_resume(root.path(),"live","repo","run").unwrap());
        assert!(!claim_resume(root.path(),"live","repo","run").unwrap());
        entry.retry=None;
        entry.status="completed".into();entry.response="done".into();write(root.path(),&entry).unwrap();
        assert_eq!(list(root.path(),"live").unwrap().len(),1);
        assert_eq!(read(root.path(),"live","repo","run").unwrap().response,"done");
        assert!(read(root.path(),"live","repo","run").unwrap().retry.is_none());
        delete(root.path(),"live","repo","run").unwrap();assert!(list(root.path(),"live").unwrap().is_empty());
        delete(root.path(),"live","repo","run").unwrap();
    }
    #[test]fn listings_reuse_unchanged_logs_and_notice_every_change(){
        let root=tempfile::tempdir().unwrap();
        let mut entry:Entry=serde_json::from_value(serde_json::json!({"automationId":"job","repositoryId":"repo","runId":"run","createdAt":1,"kind":"shell","status":"running","command":"true","stdout":"","stderr":"","response":"","activity":""})).unwrap();
        write(root.path(),&entry).unwrap();
        let path=file(root.path(),"job","repo","run").unwrap();
        assert_eq!(list(root.path(),"job").unwrap()[0].status,"running");
        // An unchanged file is answered from its parsed summary, never its body.
        let (body,times)=(fs::read(&path).unwrap(),fs::FileTimes::new().set_modified(path.metadata().unwrap().modified().unwrap()));
        fs::write(&path,vec![b' ';body.len()]).unwrap();
        fs::File::options().write(true).open(&path).unwrap().set_times(times).unwrap();
        assert_eq!(list_repository(root.path(),"repo").unwrap()[0].run_id,"run");
        // This process's writes, another process's writes and deletions all show at once.
        entry.status="error".into();write(root.path(),&entry).unwrap();
        assert_eq!(list(root.path(),"job").unwrap()[0].status,"error");
        entry.status="completed".into();fs::write(&path,serde_json::to_vec(&entry).unwrap()).unwrap();
        assert_eq!(list_repository(root.path(),"repo").unwrap()[0].status,"completed");
        delete(root.path(),"job","repo","run").unwrap();
        assert!(list_repository(root.path(),"repo").unwrap().is_empty());
    }
    #[test]fn entries_are_scoped_to_automation_and_repository(){
        let root=tempfile::tempdir().unwrap();
        let entry=Entry{operation_failure:None,execution_phase:None,recovery_input:None,definition_revision:None,triage:None,title:None,emitted_handoffs:None,events:None,input_values:Some(serde_json::json!({"version":"minor","publish":false})),dismissed:false,context:Context::default(),conversation:None,retry:None,automation_id:"job-1".into(),repository_id:"repo-1".into(),run_id:"run-1".into(),created_at:42,kind:"shell".into(),status:"completed".into(),command:"printf hello".into(),stdout:"hello".into(),stderr:String::new(),response:String::new(),activity:String::new()};
        let mut entry=entry;
        entry.title=Some("Release".into());
        entry.emitted_handoffs=Some(vec!["review".into()]);
        entry.context.handoff_name=Some("publish".into());
        entry.context.handoff_id=Some("upstream-run".into());
        entry.events=Some(vec![LogEvent{at:1234,stream:"stdout".into(),text:"hello".into()}]);
        write(root.path(),&entry).unwrap();
        let rows=list_repository(root.path(),"repo-1").unwrap();
        assert_eq!(rows.len(),1);
        assert_eq!(rows[0].title.as_deref(),Some("Release"));
        assert_eq!(rows[0].context.handoff_id.as_deref(),Some("upstream-run"));
        assert_eq!(rows[0].emitted_handoffs.as_ref().unwrap(),&vec!["review".to_string()]);
        assert_eq!(read(root.path(),"job-1","repo-1","run-1").unwrap().events.unwrap()[0].at,1234);
        assert!(list_repository(root.path(),"repo-2").unwrap().is_empty());
        assert!(list_repository(root.path(),"../repo-1").is_err());
        assert_eq!(list(root.path(),"job-1").unwrap().len(),1);
        assert!(list(root.path(),"job-2").unwrap().is_empty());
        assert_eq!(read(root.path(),"job-1","repo-1","run-1").unwrap().stdout,"hello");
        assert_eq!(read(root.path(),"job-1","repo-1","run-1").unwrap().input_values,entry.input_values);
        assert!(read(root.path(),"job-1","../repo-1","run-1").is_err());
    }
}
