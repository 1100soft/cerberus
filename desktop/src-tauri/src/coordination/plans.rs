//! A project's plans: what to build, and which models coordinate and review it.
//!
//! The Plan automation scope holds the roles once for every project. A plan
//! supplies what differs: its text, tasks and models, and whether it is running.
use super::{tasks::{Assignment, AssignmentView, Message, Task, TaskView}, *};

const MAX_PLAN: usize = 40_000;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum PlanStatus {
    Draft,
    Active,
    Paused,
    Finished,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoleModel {
    pub provider: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub effort: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Plan {
    pub schema: u32,
    pub id: String,
    pub repository_id: String,
    pub title: String,
    pub text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coordinator: Option<RoleModel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reviewer: Option<RoleModel>,
    /// The coordinator chooses each task's model from these.
    #[serde(default)]
    pub implementers: Vec<RoleModel>,
    #[serde(default)]
    pub tasks: Vec<Task>,
    pub status: PlanStatus,
    /// Why the plan stopped on its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<Note>,
    /// The commit that holds all accepted work. Set when the plan first starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tip: Option<String>,
    #[serde(default)]
    pub assignments: Vec<Assignment>,
    /// Everything Cerberus told an agent, saved before it is sent.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub messages: Vec<Message>,
    /// The coordinator has an update it has not answered.
    #[serde(default)]
    pub awaiting: bool,
    /// Unusable answers in a row.
    #[serde(default)]
    pub rejected: u32,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum NoteKind {
    Question,
    Complete,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Note {
    pub kind: NoteKind,
    pub text: String,
    /// The branch that holds a completed plan's work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PlanInput {
    /// Omit to create a plan. Its ID then comes from the title.
    pub id: Option<String>,
    pub title: String,
    pub text: String,
    /// An agent can leave the models for the user to choose.
    pub coordinator: Option<RoleModel>,
    pub reviewer: Option<RoleModel>,
    #[serde(default)]
    pub implementers: Vec<RoleModel>,
    #[serde(default)]
    pub tasks: Vec<Task>,
}

/// Who is changing a plan. Starting and steering one is the user's decision.
#[derive(Clone, Copy, PartialEq)]
pub enum Author {
    User,
    Agent,
}

/// What the app shows and schedules from.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanView {
    #[serde(flatten)]
    pub plan: Plan,
    /// The handoff flag that keeps this plan's checkpoints apart from others.
    pub flag: String,
    /// Each task with its state.
    pub progress: Vec<TaskView>,
    /// The work an implementer has now.
    pub assignment: Option<AssignmentView>,
}

pub(super) fn flag(id: &str) -> String {
    format!("plan_{}", id.replace('-', "_"))
}

fn folder(root: &Path, repository_id: &str) -> Result<PathBuf, String> {
    let path = directory(root, repository_id)?.join("plans");
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    Ok(path)
}

pub(super) fn load(folder: &Path, id: &str) -> Result<Option<Plan>, String> {
    if !valid_id(id) {
        return Err("Invalid plan ID.".into());
    }
    match fs::read(folder.join(format!("{id}.json"))) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|error| format!("Plan {id} could not be read: {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

pub(super) fn store(folder: &Path, plan: &Plan) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(plan).map_err(|error| error.to_string())?;
    write(&folder.join(format!("{}.json", plan.id)), &bytes)
}

pub(super) fn all(folder: &Path) -> Result<Vec<Plan>, String> {
    let mut plans = Vec::new();
    for entry in fs::read_dir(folder).map_err(|error| error.to_string())? {
        let path = entry.map_err(|error| error.to_string())?.path();
        if path.extension().is_none_or(|extension| extension != "json") {
            continue;
        }
        if let Some(id) = path.file_stem().and_then(|id| id.to_str()).filter(|id| valid_id(id)) {
            plans.extend(load(folder, id)?);
        }
    }
    plans.sort_by(|a, b| b.created_at.cmp(&a.created_at).then_with(|| a.id.cmp(&b.id)));
    Ok(plans)
}

pub(super) fn find(root: &Path, repository_id: &str, id: &str) -> Result<Option<Plan>, String> {
    load(&folder(root, repository_id)?, id)
}

/// The project's running plan. A project runs one at a time.
pub(super) fn running(root: &Path, repository_id: &str) -> Result<Option<Plan>, String> {
    Ok(all(&folder(root, repository_id)?)?.into_iter().find(|plan| plan.status == PlanStatus::Active))
}

/// Whether the plan behind a checkpoint has ended, so nothing should follow it.
pub(super) fn ended(root: &Path, repository_id: &str, plan: Option<&str>) -> Result<bool, String> {
    let Some(id) = plan else { return Ok(false) };
    Ok(find(root, repository_id, id)?.is_none_or(|plan| plan.status == PlanStatus::Finished))
}

fn view(mut plan: Plan) -> PlanView {
    plan.messages.clear();
    PlanView { flag: flag(&plan.id), progress: tasks::progress(&plan), assignment: tasks::current(&plan), plan }
}

/// A project's plans, newest first, with the state of their tasks.
pub fn list(root: &Path, repository_id: &str) -> Result<Vec<PlanView>, String> {
    // Looking must not create records for projects that never had a plan.
    if !root.join("coordination").join(repository_id).join("plans").is_dir() {
        return Ok(Vec::new());
    }
    Ok(all(&folder(root, repository_id)?)?.into_iter().map(view).collect())
}

/// Every running plan. A project whose records cannot be read is reported and skipped.
pub fn active(root: &Path) -> Result<Vec<PlanView>, String> {
    let projects = match fs::read_dir(root.join("coordination")) {
        Ok(projects) => projects,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let mut plans = Vec::new();
    for project in projects.flatten() {
        let Some(id) = project.file_name().to_str().map(str::to_owned) else { continue };
        if !project.path().join("plans").is_dir() {
            continue;
        }
        match running(root, &id) {
            Ok(plan) => plans.extend(plan.map(view)),
            Err(error) => eprintln!("Could not read plans for project {id}: {error}"),
        }
    }
    Ok(plans)
}

fn checked(role: Option<RoleModel>) -> Result<Option<RoleModel>, String> {
    let Some(role) = role else { return Ok(None) };
    if !matches!(role.provider.as_str(), "codex" | "cursor" | "copilot" | "claude") {
        return Err(format!("Unsupported provider: {}.", role.provider));
    }
    let text = |value: Option<String>| value.map(|value| value.trim().to_owned()).filter(|value| !value.is_empty());
    Ok(Some(RoleModel { provider: role.provider, model: text(role.model), effort: text(role.effort) }))
}

fn new_id(folder: &Path, title: &str) -> Result<String, String> {
    let words: Vec<_> = title
        .to_ascii_lowercase()
        .split(|letter: char| !letter.is_ascii_alphanumeric())
        .filter(|word| !word.is_empty())
        .map(str::to_owned)
        .collect();
    let mut base: String = words.join("-").chars().take(48).collect();
    base.truncate(base.trim_end_matches('-').len());
    if base.is_empty() {
        base = "plan".into();
    }
    for number in 1..1000 {
        let id = if number == 1 { base.clone() } else { format!("{base}-{number}") };
        if load(folder, &id)?.is_none() {
            return Ok(id);
        }
    }
    Err("Choose another title for this plan.".into())
}

/// Create a draft, or change a plan that is not running. Agents may only draft.
pub fn save(root: &Path, repository_id: &str, input: PlanInput, author: Author) -> Result<Plan, String> {
    let (title, text) = (input.title.trim(), input.text.trim());
    if title.is_empty() || title.chars().count() > 120 {
        return Err("Give the plan a title of up to 120 characters.".into());
    }
    if text.is_empty() || text.len() > MAX_PLAN {
        return Err("Describe the plan in up to 40,000 bytes.".into());
    }
    let (coordinator, reviewer) = (checked(input.coordinator)?, checked(input.reviewer)?);
    let mut implementers = Vec::new();
    for model in input.implementers {
        if let Some(model) = checked(Some(model))?.filter(|model| !implementers.contains(model)) {
            implementers.push(model);
        }
    }
    if implementers.len() > 20 {
        return Err("Allow up to 20 models for implementers.".into());
    }
    let tasks = tasks::checked(input.tasks)?;
    let _lock = lock(&directory(root, repository_id)?)?;
    let folder = folder(root, repository_id)?;
    let now = chrono::Utc::now().timestamp_millis();
    let plan = match &input.id {
        None => Plan {
            schema: 1,
            id: new_id(&folder, title)?,
            repository_id: repository_id.into(),
            title: title.into(),
            text: text.into(),
            coordinator,
            reviewer,
            implementers,
            tasks,
            status: PlanStatus::Draft,
            note: None,
            tip: None,
            assignments: Vec::new(),
            messages: Vec::new(),
            awaiting: false,
            rejected: 0,
            created_at: now,
            updated_at: now,
        },
        Some(id) => {
            let current = load(&folder, id)?.ok_or("This project has no such plan.")?;
            match current.status {
                PlanStatus::Draft => {}
                PlanStatus::Paused if author == Author::User => {}
                PlanStatus::Active if author == Author::User => return Err("Pause the plan before changing it.".into()),
                PlanStatus::Finished => return Err("This plan is finished.".into()),
                _ => return Err("Only the user can change a plan that has started.".into()),
            }
            if let Some(started) = current.assignments.iter().find(|item| !tasks.iter().any(|task| task.id == item.task)) {
                return Err(format!("Task {} has already started and cannot be removed.", started.task));
            }
            // A draft revised by an agent keeps the models the user already chose.
            let keep = |new: Option<RoleModel>, old: Option<RoleModel>| if author == Author::Agent { old.or(new) } else { new };
            Plan {
                title: title.into(),
                text: text.into(),
                coordinator: keep(coordinator, current.coordinator.clone()),
                reviewer: keep(reviewer, current.reviewer.clone()),
                implementers: if author == Author::Agent && !current.implementers.is_empty() { current.implementers.clone() } else { implementers },
                tasks,
                updated_at: now,
                ..current
            }
        }
    };
    if plan.status == PlanStatus::Paused {
        ready(&plan)?;
    }
    store(&folder, &plan)?;
    Ok(plan)
}

fn ready(plan: &Plan) -> Result<(), String> {
    if plan.coordinator.is_none() || plan.reviewer.is_none() {
        return Err("Choose a coordinator and a reviewer first.".into());
    }
    if plan.implementers.is_empty() {
        return Err("Choose at least one model for implementers first.".into());
    }
    if plan.tasks.is_empty() {
        return Err("Add at least one task first.".into());
    }
    Ok(())
}

/// Start, pause or finish a plan. `answer` goes to the coordinator with the
/// update that a resumed plan starts from. Finishing retires waiting messages.
pub fn set_status(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    id: &str,
    status: PlanStatus,
    answer: Option<String>,
) -> Result<Plan, String> {
    let directory = directory(root, repository_id)?;
    let _lock = lock(&directory)?;
    let folder = folder(root, repository_id)?;
    let mut plan = load(&folder, id)?.ok_or("This project has no such plan.")?;
    if plan.status == status {
        return Ok(plan);
    }
    match (plan.status, status) {
        (PlanStatus::Finished, _) => return Err("This plan is finished.".into()),
        (_, PlanStatus::Draft) | (PlanStatus::Draft, PlanStatus::Paused) => {
            return Err("A plan cannot return to that state.".into())
        }
        (_, PlanStatus::Active) => {
            ready(&plan)?;
            if let Some(other) = running(root, repository_id)? {
                return Err(format!("Pause or finish {} first. A project runs one plan at a time.", other.title));
            }
        }
        _ => {}
    }
    plan.status = status;
    plan.updated_at = chrono::Utc::now().timestamp_millis();
    if status == PlanStatus::Active {
        tasks::resume(repository, &mut plan, answer)?;
    }
    store(&folder, &plan)?;
    tasks::deliver(&folder, repository, &mut plan)?;
    if status == PlanStatus::Finished {
        tasks::withdraw(repository, &plan)?;
        for checkpoint in super::list(root, repository_id)? {
            if checkpoint.plan.as_deref() != Some(id) {
                continue;
            }
            if let Some(revision) = checkpoint.current() {
                handoffs::withdraw(repository, READY, &emission(&checkpoint.id, revision.number))?;
            }
        }
    }
    Ok(plan)
}

/// Remove a plan that never started. Started plans stay as a record.
pub fn delete(root: &Path, repository_id: &str, id: &str) -> Result<(), String> {
    let _lock = lock(&directory(root, repository_id)?)?;
    let folder = folder(root, repository_id)?;
    match load(&folder, id)? {
        None => Ok(()),
        Some(plan) if plan.status == PlanStatus::Draft => {
            fs::remove_file(folder.join(format!("{id}.json"))).map_err(|error| error.to_string())
        }
        Some(_) => Err("Only a draft can be deleted.".into()),
    }
}

/// Write the drafting guide where agents can read it, with this app's command in it.
pub fn guide(root: &Path) -> Result<String, String> {
    let quoted = |path: &Path| format!("\"{}\"", path.display());
    let program = std::env::current_exe().map_err(|error| error.to_string())?;
    let text = include_str!("../../../docs/plans.md").replace(
        "gitcerberus --cerberus-checkpoint APP_DATA_DIRECTORY",
        &format!("{} --cerberus-checkpoint {}", quoted(&program), quoted(root)),
    );
    let path = root.join("coordination").join("plans.md");
    fs::create_dir_all(root.join("coordination")).map_err(|error| error.to_string())?;
    if fs::read_to_string(&path).ok().as_deref() != Some(text.as_str()) {
        write(&path, text.as_bytes())?;
    }
    Ok(path.display().to_string())
}
