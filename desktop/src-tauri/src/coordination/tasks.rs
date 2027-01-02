//! What happens inside a running plan: who works on which task, and who hears
//! about it next.
//!
//! The coordinator decides and Cerberus enforces. Every step is saved in the
//! plan before its handoff is sent, so an interrupted step can be repeated and
//! another coordinator can take over from the record.
use super::{
    plans::{self, flag, Note, NoteKind, Plan, PlanStatus, RoleModel},
    *,
};
use crate::{automation_worktrees, shell_automation};
use serde_json::{json, Value};

/// To the coordinator, and to an implementer.
pub const UPDATE: &str = "plan-update";
pub const ASSIGNED: &str = "task-assigned";
/// An implementer's first try and its revisions, before the coordinator steps in.
const MAX_ROUNDS: u32 = 4;
/// Unusable answers in a row before Cerberus asks the user.
const MAX_REJECTED: u32 = 3;
const CHECK_MINUTES: u64 = 60;
const MAX_TASKS: usize = 100;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Task {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub work: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
    /// Commands that must succeed. They come from the user's plan, never from an agent's answer.
    #[serde(default)]
    pub checks: Vec<String>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum AssignmentState {
    Open,
    Accepted,
    /// Back with the coordinator.
    Returned,
}

/// One implementer's work on one task. Its ID is also its checkpoint's.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Assignment {
    pub id: String,
    pub task: String,
    pub implementer: RoleModel,
    pub instructions: String,
    pub base: String,
    /// The implementer's latest work.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    /// How often the implementer was asked, including the first time.
    pub rounds: u32,
    /// The reviewer has it.
    pub submitted: bool,
    pub state: AssignmentState,
    pub assigned_at: i64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub name: String,
    pub id: String,
    pub payload: Value,
    pub sent: bool,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum TaskState {
    Waiting,
    Ready,
    Working,
    InReview,
    Accepted,
    Returned,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskView {
    pub id: String,
    pub title: String,
    pub state: TaskState,
    pub attempts: usize,
    pub rounds: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub implementer: Option<RoleModel>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssignmentView {
    pub id: String,
    /// Keeps a stale view of the plan from picking up another task.
    pub flag: String,
    pub implementer: RoleModel,
    /// Where the implementer continues and the reviewer looks.
    pub commit: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub sent: Vec<Sent>,
    /// The plan stopped and needs the user.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<Note>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Sent {
    pub name: String,
    pub id: String,
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Role {
    Coordinator,
    Implementer,
    Reviewer,
}

/// What an agent's finished run leaves behind.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finished {
    pub plan: String,
    pub role: Role,
    pub run_id: String,
    pub response: String,
    /// Implementer only: its assignment, the run that owns its worktree and
    /// whether it reported that it cannot do the work.
    pub assignment: Option<String>,
    pub checkout: Option<String>,
    #[serde(default)]
    pub blocked: bool,
}

pub(super) fn checked(tasks: Vec<Task>) -> Result<Vec<Task>, String> {
    if tasks.len() > MAX_TASKS {
        return Err("A plan holds up to 100 tasks.".into());
    }
    let mut result: Vec<Task> = Vec::new();
    for task in tasks {
        let task = Task {
            title: task.title.trim().into(),
            work: task.work.trim().into(),
            checks: task.checks.iter().map(|check| check.trim().to_owned()).filter(|check| !check.is_empty()).collect(),
            ..task
        };
        if !valid_id(&task.id) || task.id.len() > 32 {
            return Err(format!("Task ID \"{}\" must have 1–32 lowercase letters, digits or hyphens.", task.id));
        }
        if result.iter().any(|other| other.id == task.id) {
            return Err(format!("Two tasks are called {}.", task.id));
        }
        if task.title.is_empty() || task.title.chars().count() > 120 {
            return Err(format!("Give task {} a title of up to 120 characters.", task.id));
        }
        if task.work.len() > 10_000 {
            return Err(format!("Describe task {} in up to 10,000 bytes.", task.id));
        }
        if task.checks.len() > 20 || task.checks.iter().any(|check| check.len() > 1_000 || check.contains('\n')) {
            return Err(format!("Task {} can have 20 checks. Each is one command on one line.", task.id));
        }
        result.push(task);
    }
    for task in &result {
        if let Some(unknown) = task.depends_on.iter().find(|id| !result.iter().any(|other| &other.id == *id)) {
            return Err(format!("Task {} depends on {unknown}, which is not in the plan.", task.id));
        }
    }
    // Every task must become ready once the ones before it are done.
    let mut done: Vec<&str> = Vec::new();
    while done.len() < result.len() {
        let next = result.iter().find(|task| {
            !done.contains(&task.id.as_str()) && task.depends_on.iter().all(|id| done.contains(&id.as_str()))
        });
        match next {
            Some(task) => done.push(&task.id),
            None => return Err("Some tasks depend on each other in a circle.".into()),
        }
    }
    Ok(result)
}

fn open(plan: &Plan) -> Option<&Assignment> {
    plan.assignments.iter().find(|item| item.state == AssignmentState::Open)
}

fn accepted(plan: &Plan, task: &str) -> bool {
    plan.assignments.iter().any(|item| item.task == task && item.state == AssignmentState::Accepted)
}

pub(super) fn progress(plan: &Plan) -> Vec<TaskView> {
    plan.tasks
        .iter()
        .map(|task| {
            let attempts: Vec<_> = plan.assignments.iter().filter(|item| item.task == task.id).collect();
            let latest = attempts.last();
            let state = match latest {
                Some(item) if item.state == AssignmentState::Accepted => TaskState::Accepted,
                Some(item) if item.state == AssignmentState::Returned => TaskState::Returned,
                Some(item) if item.submitted => TaskState::InReview,
                Some(_) => TaskState::Working,
                None if task.depends_on.iter().all(|id| accepted(plan, id)) => TaskState::Ready,
                None => TaskState::Waiting,
            };
            TaskView {
                id: task.id.clone(),
                title: task.title.clone(),
                state,
                attempts: attempts.len(),
                rounds: latest.map_or(0, |item| item.rounds),
                implementer: latest.map(|item| item.implementer.clone()),
            }
        })
        .collect()
}

fn task_flag(assignment: &str) -> String {
    format!("task_{}", assignment.replace('-', "_"))
}

pub(super) fn current(plan: &Plan) -> Option<AssignmentView> {
    open(plan).map(|item| AssignmentView {
        id: item.id.clone(),
        flag: task_flag(&item.id),
        implementer: item.implementer.clone(),
        commit: item.head.clone().unwrap_or_else(|| item.base.clone()),
    })
}

fn flags<'a>(names: impl IntoIterator<Item = &'a str>) -> Value {
    Value::Object(names.into_iter().map(|name| (name.to_owned(), true.into())).collect())
}

/// Tell the coordinator something it must answer.
fn update(plan: &mut Plan, reason: &str, detail: Value) {
    let number = plan.messages.iter().filter(|message| message.name == UPDATE).count() + 1;
    let complete = plan.tasks.iter().all(|task| accepted(plan, &task.id));
    let payload = json!({
        "schema": 1,
        "plan": plan.id,
        "variables": flags([flag(&plan.id).as_str()]),
        "reason": reason,
        "detail": detail,
        "tasks": plan.tasks.iter().zip(progress(plan)).map(|(task, view)| json!({
            "id": task.id, "title": task.title, "work": task.work, "dependsOn": task.depends_on,
            "checks": task.checks, "state": view.state, "attempts": view.attempts,
        })).collect::<Vec<_>>(),
        "allTasksAccepted": complete,
        "implementers": plan.implementers,
        "acceptedWork": plan.tip,
        "respond": "End your reply with one JSON object and nothing after it. It must be one of: \
            {\"assign\": {\"task\": \"<id>\", \"provider\": \"…\", \"model\": \"…\", \"effort\": \"…\", \"instructions\": \"…\"}} \
            to give a task in state ready or returned to a new implementer; \
            {\"ask\": \"…\"} to stop the plan and ask the user; \
            {\"complete\": \"…\"} with a summary, once every task is accepted. \
            Choose provider, model and effort from \"implementers\". An entry without a model means the provider's \
            default, and one without an effort allows any. Cerberus runs each task's checks itself and starts \
            every task from \"acceptedWork\".",
    });
    plan.messages.push(Message { name: UPDATE.into(), id: format!("plan-{}-{number}", plan.id), payload, sent: false });
    plan.awaiting = true;
}

/// Give the open assignment to its implementer, the first time or with findings.
fn assign(plan: &mut Plan, findings: &[String]) {
    let Some(item) = open(plan).cloned() else { return };
    let Some(task) = plan.tasks.iter().find(|task| task.id == item.task).cloned() else { return };
    plan.messages.push(Message {
        name: ASSIGNED.into(),
        id: format!("task-{}-{}", item.id, item.rounds),
        payload: json!({
            "schema": 1,
            "plan": plan.id,
            "assignment": item.id,
            "round": item.rounds,
            "variables": flags([flag(&plan.id).as_str(), task_flag(&item.id).as_str()]),
            "task": task,
            "instructions": item.instructions,
            "base": item.base,
            "findings": findings,
        }),
        sent: false,
    });
}

fn stop(plan: &mut Plan, kind: NoteKind, text: String, branch: Option<String>) {
    plan.awaiting = false;
    plan.rejected = 0;
    plan.note = Some(Note { kind, text, branch });
    if plan.status == PlanStatus::Active {
        plan.status = PlanStatus::Paused;
    }
}

/// Send what was saved. Safe to repeat after an interruption at any step.
pub(super) fn deliver(folder: &Path, repository: &Path, plan: &mut Plan) -> Result<Vec<Sent>, String> {
    let mut sent = Vec::new();
    if plan.status == PlanStatus::Finished {
        return Ok(sent);
    }
    for index in 0..plan.messages.len() {
        let message = plan.messages[index].clone();
        if message.sent {
            continue;
        }
        if !handoffs::emitted(repository, &message.name, &message.id)? {
            handoffs::replace_payload(repository, &message.name, &message.id, &message.payload.to_string())?;
            handoffs::publish(repository, &message.name, &message.id)?;
        }
        plan.messages[index].sent = true;
        plans::store(folder, plan)?;
        sent.push(Sent { name: message.name, id: message.id });
    }
    Ok(sent)
}

pub(super) fn withdraw(repository: &Path, plan: &Plan) -> Result<(), String> {
    for message in plan.messages.iter().filter(|message| message.sent) {
        handoffs::withdraw(repository, &message.name, &message.id)?;
    }
    Ok(())
}

pub(super) fn reconcile(directory: &Path, repository: &Path) -> Result<(), String> {
    let folder = directory.join("plans");
    if !folder.is_dir() {
        return Ok(());
    }
    for mut plan in plans::all(&folder)? {
        deliver(&folder, repository, &mut plan)?;
    }
    Ok(())
}

/// Start a plan at the project's current commit, or continue it. The coordinator
/// hears about it unless somebody is already at work.
pub(super) fn resume(repository: &Path, plan: &mut Plan, answer: Option<String>) -> Result<(), String> {
    plan.note = None;
    let answer = answer.map(|text| text.trim().chars().take(10_000).collect::<String>()).filter(|text| !text.is_empty());
    if plan.tip.is_none() {
        plan.tip = Some(commit(repository, "HEAD").map_err(|_| "Commit something in this project first.")?);
        update(plan, "started", json!({}));
    } else if open(plan).is_none() && !plan.awaiting {
        update(plan, "resumed", json!({ "answer": answer, "note": "The user may have changed the plan." }));
    }
    Ok(())
}

#[derive(Deserialize)]
struct Choice {
    task: String,
    provider: String,
    model: Option<String>,
    effort: Option<String>,
    #[serde(default)]
    instructions: String,
}

enum Decision {
    Assign(Choice),
    Ask(String),
    Complete(String),
}

/// The last decision object in the reply. Agents put text and fences around it.
fn decision(response: &str) -> Result<Decision, String> {
    let mut found = None;
    let mut at = 0;
    while let Some(start) = response[at..].find('{').map(|offset| at + offset) {
        at = start + 1;
        let mut values = serde_json::Deserializer::from_str(&response[start..]).into_iter::<Value>();
        let Some(Ok(Value::Object(object))) = values.next() else { continue };
        if ["assign", "ask", "complete"].iter().filter(|name| object.contains_key(**name)).count() == 1 {
            at = start + values.byte_offset();
            found = Some(object);
        }
    }
    let mut object = found.ok_or("The reply has no JSON object with assign, ask or complete.")?;
    if let Some(choice) = object.remove("assign") {
        return serde_json::from_value(choice).map(Decision::Assign).map_err(|error| format!("The assignment is incomplete: {error}"));
    }
    let (ask, value) = match object.remove("ask") {
        Some(value) => (true, value),
        None => (false, object.remove("complete").unwrap_or_default()),
    };
    let text = value.as_str().map(str::trim).filter(|text| !text.is_empty()).ok_or("The ask or complete text is empty.")?;
    let text = text.chars().take(10_000).collect();
    Ok(if ask { Decision::Ask(text) } else { Decision::Complete(text) })
}

/// The allowed model that this choice names, with its effort filled in.
fn allowed(plan: &Plan, choice: &Choice) -> Result<RoleModel, String> {
    let text = |value: &Option<String>| value.as_deref().map(str::trim).filter(|value| !value.is_empty()).map(str::to_owned);
    let (model, effort) = (text(&choice.model), text(&choice.effort));
    plan.implementers
        .iter()
        .find(|item| {
            item.provider == choice.provider
                && item.model == model
                && (item.effort.is_none() || effort.is_none() || item.effort == effort)
        })
        .map(|item| RoleModel { effort: item.effort.clone().or(effort), ..item.clone() })
        .ok_or_else(|| {
            let names: Vec<_> = plan.implementers.iter().map(|item| json!(item).to_string()).collect();
            format!("The plan does not allow that model. Choose one of: {}.", names.join(", "))
        })
}

fn apply(repository: &Path, plan: &mut Plan, decision: Decision) -> Result<(), String> {
    match decision {
        Decision::Ask(question) => stop(plan, NoteKind::Question, question, None),
        Decision::Complete(summary) => {
            if let Some(task) = plan.tasks.iter().find(|task| !accepted(plan, &task.id)) {
                return Err(format!("Task {} is not accepted yet, so the plan is not complete.", task.id));
            }
            let tip = plan.tip.clone().ok_or("The plan has no accepted work.")?;
            let branch = branch(repository, &plan.id, &tip)?;
            stop(plan, NoteKind::Complete, summary, Some(branch));
        }
        Decision::Assign(choice) => {
            let task = plan.tasks.iter().find(|task| task.id == choice.task)
                .ok_or_else(|| format!("The plan has no task {}.", choice.task))?;
            if accepted(plan, &task.id) {
                return Err(format!("Task {} is already accepted.", task.id));
            }
            if let Some(missing) = task.depends_on.iter().find(|id| !accepted(plan, id)) {
                return Err(format!("Task {} depends on {missing}, which is not accepted yet.", task.id));
            }
            if choice.instructions.len() > MAX_TEXT / 2 {
                return Err("The instructions can hold 10,000 bytes.".into());
            }
            let implementer = allowed(plan, &choice)?;
            let attempt = plan.assignments.iter().filter(|item| item.task == task.id).count() + 1;
            plan.assignments.push(Assignment {
                // A plan's own ID never holds two hyphens in a row, so this stays unique.
                id: format!("{}--{}--{attempt}", plan.id, task.id),
                task: task.id.clone(),
                implementer,
                instructions: choice.instructions.trim().into(),
                base: plan.tip.clone().ok_or("The plan has not started.")?,
                head: None,
                rounds: 1,
                submitted: false,
                state: AssignmentState::Open,
                assigned_at: chrono::Utc::now().timestamp_millis(),
            });
            plan.awaiting = false;
            plan.rejected = 0;
            assign(plan, &[]);
        }
    }
    Ok(())
}

/// Put completed work on a new branch. An existing branch is never moved.
fn branch(repository: &Path, plan: &str, tip: &str) -> Result<String, String> {
    let mut error = String::new();
    for number in 1..100 {
        let name = if number == 1 { format!("plan/{plan}") } else { format!("plan/{plan}-{number}") };
        let reference = format!("refs/heads/{name}");
        if commit(repository, &reference).is_ok_and(|current| current == tip) {
            return Ok(name);
        }
        match git(repository, &["update-ref", &reference, tip, ""], None) {
            Ok(_) => return Ok(name),
            Err(reason) => error = reason,
        }
    }
    Err(format!("The branch for the finished work could not be created: {error}"))
}

fn returned(plan: &mut Plan, index: usize, reason: &str, detail: Value) {
    plan.assignments[index].state = AssignmentState::Returned;
    plan.assignments[index].submitted = false;
    let (task, assignment) = (plan.assignments[index].task.clone(), plan.assignments[index].id.clone());
    update(plan, reason, json!({ "task": task, "assignment": assignment, "result": detail }));
}

/// Straight back to the same implementer, until it has had enough tries.
fn revise(plan: &mut Plan, index: usize, findings: &[String]) {
    if plan.assignments[index].rounds >= MAX_ROUNDS {
        return returned(plan, index, "tooManyRevisions", json!({ "findings": findings, "rounds": MAX_ROUNDS }));
    }
    plan.assignments[index].submitted = false;
    plan.assignments[index].rounds += 1;
    assign(plan, findings);
}

/// Act on a recorded verdict. The caller holds the project's lock.
pub(super) fn settle(
    directory: &Path,
    repository: &Path,
    plan: &str,
    checkpoint: &Checkpoint,
    revision: &Revision,
    review: &Review,
) -> Result<(), String> {
    let folder = directory.join("plans");
    let Some(mut plan) = plans::load(&folder, plan)? else { return Ok(()) };
    let waiting = |item: &Assignment| item.id == checkpoint.id && item.state == AssignmentState::Open && item.submitted;
    if let Some(index) = plan.assignments.iter().position(waiting).filter(|_| plan.status != PlanStatus::Finished) {
        match review.verdict {
            Verdict::Accept => {
                plan.tip = revision.commit.clone().or(plan.tip);
                plan.assignments[index].state = AssignmentState::Accepted;
                let item = plan.assignments[index].clone();
                update(&mut plan, "accepted", json!({
                    "task": item.task, "assignment": item.id, "commit": revision.commit,
                    "rounds": item.rounds, "checks": revision.checks, "remarks": review.findings,
                }));
            }
            Verdict::Revise => revise(&mut plan, index, &review.findings),
            Verdict::Blocked => returned(&mut plan, index, "reviewBlocked", json!({ "findings": review.findings })),
        }
        plans::store(&folder, &plan)?;
    }
    deliver(&folder, repository, &mut plan).map(|_| ())
}

/// The implementer's files as one commit on its base. Its worktree then sits on
/// that commit, so a revision continues from there. None without any change.
fn capture(checkout: &Path, run_id: &str, base: &str, message: &str, keep: &str) -> Result<(String, String), String> {
    let scratch = tempfile::tempdir().map_err(|error| error.to_string())?;
    let index = scratch.path().join("index");
    let text = |args: &[&str], index: Option<&Path>| {
        git(checkout, args, index).map(|output| String::from_utf8_lossy(&output).trim().to_owned())
    };
    text(&["read-tree", "HEAD"], Some(&index))?;
    text(&["add", "-A"], Some(&index))?;
    let tree = text(&["write-tree"], Some(&index))?;
    let commit = text(&["commit-tree", &tree, "-p", base, "-m", message], None)?;
    text(&["update-ref", keep, &commit], None)?;
    // The implementer may have switched branches. Nothing below touches its files.
    text(&["symbolic-ref", "HEAD", &format!("refs/heads/private/automation-{run_id}")], None)?;
    text(&["reset", "-q", &commit], None)?;
    Ok((commit, tree))
}

fn tail(text: &str, bytes: usize) -> &str {
    let mut start = text.len().saturating_sub(bytes);
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

/// Run the plan's own checks in the implementer's worktree. Returns a report
/// for the reviewer and what failed.
fn run_checks(root: &Path, checkout: &Path, checks: &[String], output: Option<tauri::ipc::Channel<shell_automation::ShellChunk>>) -> Result<(String, Vec<String>), String> {
    let (mut report, mut failures) = (Vec::new(), Vec::new());
    let runtime = crate::script_runtime::settings(root)?;
    for check in checks {
        let ended = shell_automation::execute(checkout, check, output.clone(), None, &Default::default(), &Default::default(), &runtime, CHECK_MINUTES);
        let problem = match ended {
            Ok(ended) if ended.status.success() => None,
            Ok(ended) => Some(format!("`{check}` failed ({}).\n{}\n{}", ended.status, tail(ended.stdout.trim(), 3_000), tail(ended.stderr.trim(), 3_000))),
            Err(error) => Some(format!("`{check}` failed. {error}")),
        };
        match problem {
            None => report.push(format!("Cerberus ran `{check}`: passed.")),
            Some(problem) => failures.push(problem),
        }
    }
    if checks.is_empty() {
        report.push("The plan sets no checks for this task.".into());
    }
    Ok((report.join("\n"), failures))
}

/// Act on a finished run: an answer, a change or a verdict.
pub fn finish(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    turn: Finished,
    output: Option<tauri::ipc::Channel<shell_automation::ShellChunk>>,
) -> Result<Turn, String> {
    let directory = directory(root, repository_id)?;
    let folder = directory.join("plans");
    match turn.role {
        Role::Reviewer => {
            let before = sent(&folder, &turn.plan)?;
            if record_review(root, repository, repository_id, &turn.run_id)? == Recorded::Missing
                && !super::list(root, repository_id)?.iter().flat_map(|item| &item.revisions)
                    .any(|item| item.review.as_ref().is_some_and(|review| review.run_id == turn.run_id))
            {
                return Err("The reviewer did not write its verdict.".into());
            }
            let plan = plans::load(&folder, &turn.plan)?.ok_or("The plan is missing.")?;
            Ok(Turn {
                sent: plan.messages.iter().filter(|message| message.sent && !before.contains(&message.id))
                    .map(|message| Sent { name: message.name.clone(), id: message.id.clone() }).collect(),
                note: None,
            })
        }
        Role::Coordinator => {
            let _lock = lock(&directory)?;
            let mut plan = plans::load(&folder, &turn.plan)?.ok_or("The plan is missing.")?;
            if plan.status == PlanStatus::Finished || !plan.awaiting {
                return Ok(Turn::default());
            }
            if let Err(error) = decision(&turn.response).and_then(|decision| apply(repository, &mut plan, decision)) {
                plan.rejected += 1;
                if plan.rejected >= MAX_REJECTED {
                    stop(&mut plan, NoteKind::Question, format!("The coordinator gave {MAX_REJECTED} unusable answers in a row. The last problem: {error}"), None);
                } else {
                    update(&mut plan, "unusableAnswer", json!({ "problem": error }));
                }
            }
            plans::store(&folder, &plan)?;
            Ok(Turn { sent: deliver(&folder, repository, &mut plan)?, note: plan.note.clone() })
        }
        Role::Implementer => implement(root, repository, repository_id, turn, output),
    }
}

fn sent(folder: &Path, plan: &str) -> Result<Vec<String>, String> {
    Ok(plans::load(folder, plan)?.map_or_else(Vec::new, |plan| {
        plan.messages.into_iter().filter(|message| message.sent).map(|message| message.id).collect()
    }))
}

fn implement(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    turn: Finished,
    output: Option<tauri::ipc::Channel<shell_automation::ShellChunk>>,
) -> Result<Turn, String> {
    let directory = directory(root, repository_id)?;
    let folder = directory.join("plans");
    let id = turn.assignment.ok_or("The run names no assignment.")?;
    // Anything else means the plan moved on while this run was working.
    let at_work = |plan: &Plan| {
        plan.assignments.iter()
            .position(|item| item.id == id && item.state == AssignmentState::Open && !item.submitted)
            .filter(|_| plan.status != PlanStatus::Finished)
    };
    let plan = plans::load(&folder, &turn.plan)?.ok_or("The plan is missing.")?;
    let Some(index) = at_work(&plan) else { return Ok(Turn::default()) };
    let item = plan.assignments[index].clone();
    let task = plan.tasks.iter().find(|task| task.id == item.task).cloned().ok_or("The task is missing.")?;
    let explanation = tail(turn.response.trim(), 6_000).to_owned();

    // Capturing and checking can take long. The lock waits until the result is known.
    let result = if turn.blocked {
        Err(("blocked", json!({ "explanation": explanation })))
    } else {
        let owner = turn.checkout.ok_or("The implementer's worktree is unknown.")?;
        let checkout = automation_worktrees::existing(root, repository, repository_id, &owner)?;
        let _active = automation_worktrees::activate(&owner);
        let message = format!("{}\n\nPlan: {}\nTask: {}", task.title, plan.title, task.id);
        let keep = format!("refs/cerberus/plans/{}/{}-{}", plan.id, item.id, item.rounds);
        let (head, tree) = capture(&checkout, &owner, &item.base, &message, &keep)?;
        let same = |commit: &str| git(&checkout, &["rev-parse", &format!("{commit}^{{tree}}")], None)
            .map(|output| String::from_utf8_lossy(&output).trim() == tree);
        if same(&item.base)? {
            Err(("noChange", json!({ "explanation": explanation })))
        } else if item.head.as_deref().map(same).transpose()? == Some(true) {
            // It saw the findings and changed nothing, so it disagrees with them.
            Err(("unchangedRevision", json!({ "explanation": explanation })))
        } else {
            let (checks, failures) = run_checks(root, &checkout, &task.checks, output)?;
            let submission = Submission {
                id: id.clone(),
                base: item.base.clone(),
                commit: Some(head.clone()),
                patch: None,
                brief: [task.title.as_str(), &task.work, &item.instructions].iter().filter(|text| !text.is_empty()).copied().collect::<Vec<_>>().join("\n\n"),
                checks: format!("{checks}\n\nThe implementer reports:\n{explanation}"),
                conversation: None,
                run_id: Some(turn.run_id.clone()),
            };
            match snapshot(&checkout, &submission) {
                Err(error) => Err(("notReviewable", json!({ "problem": error, "explanation": explanation }))),
                Ok(change) => Ok((head, failures, submission, change)),
            }
        }
    };

    let _lock = lock(&directory)?;
    let mut plan = plans::load(&folder, &turn.plan)?.ok_or("The plan is missing.")?;
    let Some(index) = at_work(&plan) else { return Ok(Turn::default()) };
    match result {
        Err((reason, detail)) => returned(&mut plan, index, reason, detail),
        Ok((head, failures, submission, change)) => {
            plan.assignments[index].head = Some(head);
            if failures.is_empty() {
                let checkpoint = record(&directory, repository, repository_id, Some(&plan.id), submission, change)?;
                plan.assignments[index].submitted = true;
                plans::store(&folder, &plan)?;
                let revision = checkpoint.revisions.last().ok_or("The checkpoint is empty.")?;
                // A repeated submission can already have its verdict.
                if let Some(review) = &revision.review {
                    let before = sent(&folder, &plan.id)?;
                    settle(&directory, repository, &plan.id, &checkpoint, revision, review)?;
                    let sent = plans::load(&folder, &plan.id)?.map_or_else(Vec::new, |plan| plan.messages).into_iter()
                        .filter(|message| message.sent && !before.contains(&message.id))
                        .map(|message| Sent { name: message.name, id: message.id }).collect();
                    return Ok(Turn { sent, note: None });
                }
                return Ok(Turn { sent: vec![Sent { name: READY.into(), id: emission(&checkpoint.id, revision.number) }], note: None });
            }
            revise(&mut plan, index, &failures);
        }
    }
    plans::store(&folder, &plan)?;
    Ok(Turn { sent: deliver(&folder, repository, &mut plan)?, note: None })
}
