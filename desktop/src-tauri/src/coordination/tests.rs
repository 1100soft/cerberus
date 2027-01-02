use super::*;

struct Fixture {
    data: tempfile::TempDir,
    repo: tempfile::TempDir,
    base: String,
}

fn run(repo: &Path, args: &[&str]) -> String {
    String::from_utf8(git(repo, args, None).unwrap()).unwrap().trim().to_owned()
}

impl Fixture {
    fn new() -> Self {
        let (data, repo) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        run(repo.path(), &["init", "-q", "-b", "main"]);
        run(repo.path(), &["config", "user.email", "fixture@example.test"]);
        run(repo.path(), &["config", "user.name", "Fixture"]);
        let mut fixture = Self { data, repo, base: String::new() };
        fixture.base = fixture.change("one\n");
        fixture
    }
    fn change(&self, text: &str) -> String {
        fs::write(self.repo.path().join("file.txt"), text).unwrap();
        run(self.repo.path(), &["add", "-A"]);
        run(self.repo.path(), &["commit", "-qm", "change"]);
        run(self.repo.path(), &["rev-parse", "HEAD"])
    }
    fn submission(&self, commit: &str) -> Submission {
        Submission {
            id: "a4-routing".into(),
            base: self.base.clone(),
            commit: Some(commit.into()),
            patch: None,
            brief: "Extract routing".into(),
            checks: "cargo test passed".into(),
            conversation: None,
            run_id: None,
        }
    }
    fn submit(&self, commit: &str) -> Checkpoint {
        submit(self.data.path(), self.repo.path(), self.repo.path(), "project", self.submission(commit)).unwrap()
    }
    fn review(&self, run_id: &str, checkpoint: &Checkpoint, revision: u32, verdict: &str) -> Result<bool, String> {
        let sha256 = &checkpoint.revisions[revision as usize - 1].sha256;
        let findings = if verdict == "accept" { vec![] } else { vec!["Fix the order"] };
        self.review_raw(run_id, serde_json::json!({
            "checkpoint":{"id":checkpoint.id,"revision":revision,"sha256":sha256},"verdict":verdict,"findings":findings,
        }))
    }
    fn review_raw(&self, run_id: &str, payload: serde_json::Value) -> Result<bool, String> {
        handoffs::write_payload(self.repo.path(), REVIEWED, run_id, &payload.to_string()).unwrap();
        publish_review(self.data.path(), self.repo.path(), "project", run_id)
    }
    fn queued(&self, name: &str) -> Vec<String> {
        handoffs::selections(self.repo.path(), name, &[])
            .unwrap()
            .into_iter()
            .filter(|item| !item.retained)
            .map(|item| item.id)
            .collect()
    }
    fn claim(&self, name: &str) -> serde_json::Value {
        let claim = handoffs::claim_matching(self.repo.path(), name, &[]).unwrap().unwrap();
        serde_json::from_slice(&fs::read(claim.path).unwrap()).unwrap()
    }
    fn stored(&self) -> Checkpoint {
        list(self.data.path(), "project").unwrap().remove(0)
    }
    fn store(&self, checkpoint: &Checkpoint) {
        save(&directory(self.data.path(), "project").unwrap(), checkpoint).unwrap();
    }
}

#[test]
fn a_submission_reaches_the_reviewer_and_its_verdict_the_coordinator() {
    let fixture = Fixture::new();
    let checkpoint = fixture.submit(&fixture.change("two\n"));
    let ready = fixture.claim(READY);
    assert!(ready["patch"].as_str().unwrap().contains("+two"));
    assert_eq!(ready["checkpoint"]["sha256"], checkpoint.revisions[0].sha256.as_str());
    assert!(fixture.review_raw("review-run", serde_json::json!({
        "checkpoint": ready["checkpoint"], "verdict": "accept"
    })).unwrap());
    let accepted = ["accepted".to_owned()];
    assert!(!handoffs::has_pending_matching(fixture.repo.path(), REVIEWED, &["revise".to_owned()]).unwrap());
    assert!(handoffs::has_pending_matching(fixture.repo.path(), REVIEWED, &accepted).unwrap());
    let reviewed = fixture.claim(REVIEWED);
    assert_eq!((reviewed["verdict"].as_str(), reviewed["brief"].as_str()), (Some("accept"), Some("Extract routing")));
    let review = fixture.stored().revisions[0].review.clone().unwrap();
    assert!(review.forwarded && review.run_id == "review-run");
}

#[test]
fn the_same_change_is_reviewed_once() {
    let fixture = Fixture::new();
    let head = fixture.change("two\n");
    fixture.submit(&head);
    fixture.submit(&head);
    assert_eq!(fixture.queued(READY).len(), 1);
    fixture.claim(READY);
    assert_eq!(fixture.submit(&head).revisions.len(), 1);
    assert!(fixture.queued(READY).is_empty());
}

#[test]
fn simultaneous_submissions_queue_one_review() {
    let fixture = Fixture::new();
    let head = fixture.change("two\n");
    std::thread::scope(|scope| {
        for _ in 0..8 {
            scope.spawn(|| fixture.submit(&head));
        }
    });
    assert_eq!((fixture.stored().revisions.len(), fixture.queued(READY).len()), (1, 1));
}

#[test]
fn a_changed_snapshot_replaces_the_review_and_ignores_its_late_verdict() {
    let fixture = Fixture::new();
    let first = fixture.submit(&fixture.change("two\n"));
    let second = fixture.submit(&fixture.change("three\n"));
    assert_eq!(fixture.queued(READY), ["checkpoint-a4-routing-r2"]);
    assert!(!fixture.review("late", &first, 1, "accept").unwrap());
    assert!(fixture.queued(REVIEWED).is_empty());
    let stored = fixture.stored();
    assert_eq!(stored.revisions[0].review.as_ref().map(|review| review.forwarded), Some(false));
    assert!(stored.revisions[1].review.is_none());
    assert!(fixture.review("current", &second, 2, "revise").unwrap());
    let third = fixture.submit(&fixture.change("four\n"));
    let ready = fixture.claim(READY);
    assert_eq!(ready["checkpoint"]["revision"], 3);
    assert_eq!(ready["previousReviews"][1]["findings"][0], "Fix the order");
    assert_eq!(third.revisions.len(), 3);
}

#[test]
fn a_verdict_must_name_the_exact_change() {
    let fixture = Fixture::new();
    let checkpoint = fixture.submit(&fixture.change("two\n"));
    let sha = &checkpoint.revisions[0].sha256;
    let identity = |id: &str, revision: u32, sha: &str| serde_json::json!({"id":id,"revision":revision,"sha256":sha});
    for (run_id, payload) in [
        ("digest", serde_json::json!({"checkpoint":identity("a4-routing",1,"0"),"verdict":"accept"})),
        ("revision", serde_json::json!({"checkpoint":identity("a4-routing",2,sha),"verdict":"accept"})),
        ("unknown", serde_json::json!({"checkpoint":identity("other",1,sha),"verdict":"accept"})),
        ("escape", serde_json::json!({"checkpoint":identity("../a4-routing",1,sha),"verdict":"accept"})),
        ("verdict", serde_json::json!({"checkpoint":identity("a4-routing",1,sha),"verdict":"maybe"})),
        ("silent", serde_json::json!({"checkpoint":identity("a4-routing",1,sha),"verdict":"revise","findings":[" "]})),
        ("prose", serde_json::json!("Looks good")),
    ] {
        assert!(fixture.review_raw(run_id, payload).is_err(), "{run_id}");
    }
    assert!(fixture.queued(REVIEWED).is_empty() && fixture.stored().revisions[0].review.is_none());
}

#[test]
fn a_blocked_review_can_be_retried_but_a_decision_stands() {
    let fixture = Fixture::new();
    let checkpoint = fixture.submit(&fixture.change("two\n"));
    assert!(fixture.review("first", &checkpoint, 1, "blocked").unwrap());
    assert!(fixture.review("second", &checkpoint, 1, "accept").unwrap());
    assert!(!fixture.review("third", &checkpoint, 1, "revise").unwrap());
    assert_eq!(fixture.stored().revisions[0].review.as_ref().unwrap().run_id, "second");
    assert_eq!(fixture.queued(REVIEWED).len(), 2);
}

#[test]
fn interrupted_steps_finish_once() {
    let fixture = Fixture::new();
    let reconciled = || reconcile(fixture.data.path(), fixture.repo.path(), "project").unwrap();
    let mut checkpoint = fixture.submit(&fixture.change("two\n"));
    let emission_id = emission("a4-routing", 1);
    // The handoff exists, but the app stopped before saying so.
    checkpoint.revisions[0].dispatched = false;
    fixture.store(&checkpoint);
    reconciled();
    assert!(fixture.stored().revisions[0].dispatched && fixture.queued(READY).len() == 1);
    // The app stopped while writing the handoff.
    fs::remove_file(handoffs::claim_matching(fixture.repo.path(), READY, &[]).unwrap().unwrap().path).unwrap();
    handoffs::write_payload(fixture.repo.path(), READY, &emission_id, "{\"schema\":").unwrap();
    fixture.store(&checkpoint);
    reconciled();
    assert_eq!(fixture.claim(READY)["checkpoint"]["revision"], 1);
    // The verdict was recorded, but never reached the coordinator.
    checkpoint.revisions[0].dispatched = true;
    checkpoint.revisions[0].review = Some(Review {
        verdict: Verdict::Accept, findings: vec![], run_id: "review-run".into(), reviewed_at: 1, forwarded: false,
    });
    fixture.store(&checkpoint);
    reconciled();
    reconciled();
    assert_eq!(fixture.queued(REVIEWED), ["review-run"]);
    assert!(fixture.stored().revisions[0].review.as_ref().unwrap().forwarded);
}

#[test]
fn uncommitted_patches_are_checked_against_their_base() {
    let fixture = Fixture::new();
    fs::write(fixture.repo.path().join("file.txt"), "two\n").unwrap();
    let patch = fixture.data.path().join("work.diff");
    fs::write(&patch, git(fixture.repo.path(), &["diff"], None).unwrap()).unwrap();
    let submission = || Submission { commit: None, patch: Some(patch.clone()), ..fixture.submission("") };
    let send = |submission| submit(fixture.data.path(), fixture.repo.path(), fixture.repo.path(), "project", submission);
    assert!(send(submission()).unwrap().revisions[0].commit.is_none());
    assert_eq!(run(fixture.repo.path(), &["status", "--porcelain"]), "M file.txt");
    fs::write(&patch, "--- a/file.txt\n+++ b/file.txt\n@@ -1 +1 @@\n-other\n+two\n").unwrap();
    assert!(send(submission()).unwrap_err().contains("does not apply"));
    fs::write(&patch, "").unwrap();
    assert!(send(submission()).unwrap_err().contains("no changes"));
    assert!(send(Submission { commit: Some("HEAD".into()), ..submission() }).is_err());
    assert!(send(Submission { base: "missing".into(), ..submission() }).is_err());
    assert!(send(Submission { id: "../escape".into(), ..submission() }).is_err());
    assert_eq!(fixture.stored().revisions.len(), 1);
}

#[test]
fn the_command_line_finds_the_project_from_a_linked_worktree() {
    let fixture = Fixture::new();
    let other = Fixture::new();
    let root = fixture.data.path();
    let db = Database::open(root.join("gitcerberus.db")).unwrap();
    let service = crate::git::GitService::default();
    db.import(&service, other.repo.path()).unwrap();
    let id = db.import(&service, fixture.repo.path()).unwrap();
    let worktree = root.join("worktree");
    run(fixture.repo.path(), &["worktree", "add", "-q", "-b", "work", &worktree.to_string_lossy()]);
    fs::write(worktree.join("file.txt"), "two\n").unwrap();
    fs::write(worktree.join("work.diff"), git(&worktree, &["diff"], None).unwrap()).unwrap();
    let request = |value: serde_json::Value| run_cli(root, &value.to_string(), calling_conversation(|name| (name == "CODEX_THREAD_ID").then(|| "caller".into())));
    let submitted = request(serde_json::json!({"action":"submit","workspace":worktree,"checkpoint":{
        "id":"work","base":fixture.base,"patch":"work.diff","brief":"Work","checks":"None",
        "conversation":{"provider":"codex","id":"thread"}}})).unwrap();
    assert_eq!(submitted["repositoryId"], id.as_str());
    assert_eq!(fixture.queued(READY).len(), 1);
    assert!(other.queued(READY).is_empty());
    // HEAD is the worktree's commit, not the one checked out in the project folder.
    run(&worktree, &["commit", "-qam", "two"]);
    let committed = request(serde_json::json!({"action":"submit","workspace":worktree,"checkpoint":{
        "id":"head","base":"main","commit":"HEAD","brief":"Work","checks":"None"}})).unwrap();
    assert_eq!(committed["revisions"][0]["commit"], run(&worktree, &["rev-parse", "HEAD"]).as_str());
    assert_eq!(committed["revisions"][0]["conversation"], serde_json::json!({"provider":"codex","id":"caller"}));
    assert_eq!(calling_conversation(|_| Some("both".into())), None);
    let listed = request(serde_json::json!({"action":"list","workspace":worktree})).unwrap();
    assert_eq!(listed[1]["revisions"][0]["conversation"]["id"], "thread");
    assert!(request(serde_json::json!({"action":"show","workspace":other.repo.path(),"id":"work"})).is_err());
    assert!(request(serde_json::json!({"action":"list","workspace":root})).is_err());
}

mod plans {
    use super::*;
    use crate::coordination::{
        plans::{self, Author, NoteKind, Plan, PlanInput, PlanStatus, RoleModel},
        tasks::{self, Finished, Role, Task, TaskState, Turn, ASSIGNED, UPDATE},
    };

    fn model(name: &str, effort: Option<&str>) -> RoleModel {
        RoleModel { provider: "codex".into(), model: Some(name.into()), effort: effort.map(str::to_owned) }
    }
    fn task(id: &str, depends_on: &[&str], checks: &[&str]) -> Task {
        let list = |items: &[&str]| items.iter().map(|item| item.to_string()).collect();
        Task { id: id.into(), title: format!("Do {id}"), work: "Change file.txt".into(), depends_on: list(depends_on), checks: list(checks) }
    }
    fn input(id: Option<&str>, title: &str) -> PlanInput {
        PlanInput {
            id: id.map(str::to_owned),
            title: title.into(),
            text: "Split routing, then tests.".into(),
            coordinator: Some(model("planner", None)),
            reviewer: Some(model("critic", None)),
            implementers: vec![model("fast", None), model("deep", Some("high"))],
            tasks: vec![task("split", &[], &["grep -q good file.txt"]), task("test", &["split"], &[])],
        }
    }
    impl Fixture {
        fn save(&self, input: PlanInput, author: Author) -> Result<Plan, String> {
            plans::save(self.data.path(), "project", input, author)
        }
        fn status(&self, id: &str, status: PlanStatus) -> Result<Plan, String> {
            plans::set_status(self.data.path(), self.repo.path(), "project", id, status, None)
        }
        fn started(&self) -> String {
            let id = self.save(input(None, "Split routing"), Author::User).unwrap().id;
            self.status(&id, PlanStatus::Active).unwrap();
            id
        }
        fn plan(&self, id: &str) -> Plan {
            plans::find(self.data.path(), "project", id).unwrap().unwrap()
        }
        fn states(&self, id: &str) -> Vec<TaskState> {
            tasks::progress(&self.plan(id)).into_iter().map(|item| item.state).collect()
        }
        /// The newest message of one kind, as its agent receives it.
        fn message(&self, name: &str) -> serde_json::Value {
            let ids = self.queued(name);
            let plans = plans::list(self.data.path(), "project").unwrap();
            let plan = self.plan(&plans[0].plan.id);
            let message = plan.messages.iter().rev().find(|item| item.name == name).unwrap();
            assert!(message.sent && ids.contains(&message.id), "{name} is not waiting");
            message.payload.clone()
        }
        fn turn(&self, role: Role, run: &str, response: &str) -> Finished {
            let plan = plans::list(self.data.path(), "project").unwrap().remove(0);
            Finished {
                plan: plan.plan.id, role, run_id: run.into(), response: response.into(),
                assignment: plan.assignment.map(|item| item.id), checkout: Some("worker".into()), blocked: false,
            }
        }
        fn finish(&self, turn: Finished) -> Result<Turn, String> {
            tasks::finish(self.data.path(), self.repo.path(), "project", turn, None)
        }
        fn decide(&self, answer: &str) -> Turn {
            self.finish(self.turn(Role::Coordinator, "decision", answer)).unwrap()
        }
        fn assign(&self, task: &str) -> Turn {
            self.decide(&format!("Next {{not json}}.\n```json\n{{\"assign\":{{\"task\":\"{task}\",\"provider\":\"codex\",\"model\":\"fast\",\"effort\":\"low\",\"instructions\":\"Keep {{braces}}.\"}}}}\n```"))
        }
        /// Edit the implementer's worktree and finish its run.
        fn implement(&self, text: &str) -> Turn {
            let plan = plans::list(self.data.path(), "project").unwrap().remove(0);
            let commit = plan.assignment.unwrap().commit;
            let checkout = crate::automation_worktrees::prepare(self.data.path(), self.repo.path(), "project", "worker", Some(&commit)).unwrap();
            crate::automation_worktrees::advance_session_checkout(&checkout, &commit).unwrap();
            fs::write(checkout.join("file.txt"), text).unwrap();
            self.finish(self.turn(Role::Implementer, "work", "Changed the file.")).unwrap()
        }
        fn judge(&self, run: &str, verdict: &str) -> Result<Turn, String> {
            let checkpoint = list(self.data.path(), "project").unwrap().remove(0);
            let revision = checkpoint.current().unwrap();
            let findings = if verdict == "accept" { vec![] } else { vec!["Fix the order"] };
            handoffs::write_payload(self.repo.path(), REVIEWED, run, &serde_json::json!({
                "checkpoint": {"id": checkpoint.id, "revision": revision.number, "sha256": revision.sha256},
                "verdict": verdict, "findings": findings,
            }).to_string()).unwrap();
            self.finish(self.turn(Role::Reviewer, run, ""))
        }
    }

    #[test]
    fn a_plan_runs_from_its_first_task_to_a_branch() {
        let fixture = Fixture::new();
        let plan = fixture.started();
        let update = fixture.message(UPDATE);
        assert_eq!((update["reason"].as_str(), update["variables"]["plan_split_routing"].as_bool()), (Some("started"), Some(true)));
        assert_eq!(fixture.states(&plan), [TaskState::Ready, TaskState::Waiting]);

        let turn = fixture.assign("split");
        assert_eq!(turn.sent[0].name, ASSIGNED);
        let assigned = fixture.message(ASSIGNED);
        assert_eq!(assigned["variables"]["task_split_routing__split__1"], true);
        assert_eq!((assigned["instructions"].as_str(), assigned["base"].as_str()), (Some("Keep {braces}."), Some(fixture.base.as_str())));
        assert_eq!(fixture.plan(&plan).assignments[0].implementer, model("fast", Some("low")));

        let turn = fixture.implement("good\n");
        assert_eq!(turn.sent[0].name, READY);
        let stored = list(fixture.data.path(), "project").unwrap().remove(0);
        assert_eq!(stored.plan.as_deref(), Some(plan.as_str()));
        assert!(stored.revisions[0].checks.contains("`grep -q good file.txt`: passed") && stored.revisions[0].checks.contains("Changed the file."));
        assert_eq!(fixture.states(&plan), [TaskState::InReview, TaskState::Waiting]);

        // The same kind of work, based on what was accepted.
        assert_eq!(fixture.judge("review-1", "accept").unwrap().sent[0].name, UPDATE);
        assert!(!fixture.repo.path().join(".git/cerberus-handoffs/outgoing/checkpoint-reviewed/review-1.txt").exists());
        let first = fixture.plan(&plan).tip.unwrap();
        assert_eq!(fixture.message(UPDATE)["detail"]["commit"], first.as_str());
        fixture.assign("test");
        assert_eq!(fixture.message(ASSIGNED)["base"], first.as_str());
        fixture.implement("good\nbetter\n");
        fixture.judge("review-2", "accept").unwrap();
        assert_eq!(fixture.message(UPDATE)["allTasksAccepted"], true);

        let note = fixture.decide(r#"{"complete": "All done."}"#).note.unwrap();
        assert_eq!((note.kind, note.branch.as_deref()), (NoteKind::Complete, Some("plan/split-routing")));
        assert_eq!(fixture.plan(&plan).status, PlanStatus::Paused);
        assert_eq!(run(fixture.repo.path(), &["show", "plan/split-routing:file.txt"]), "good\nbetter");
        assert_eq!(run(fixture.repo.path(), &["rev-parse", "plan/split-routing~2"]), fixture.base);
        // The project folder itself never changed.
        assert_eq!(fs::read_to_string(fixture.repo.path().join("file.txt")).unwrap(), "one\n");
        assert!(run(fixture.repo.path(), &["status", "--porcelain"]).is_empty());
    }

    #[test]
    fn failed_checks_and_findings_return_to_the_same_implementer() {
        let fixture = Fixture::new();
        let plan = fixture.started();
        fixture.assign("split");
        assert_eq!(fixture.implement("bad\n").sent[0].name, ASSIGNED);
        let again = fixture.message(ASSIGNED);
        assert_eq!(again["round"], 2);
        assert!(again["findings"][0].as_str().unwrap().contains("`grep -q good file.txt` failed"));
        assert!(list(fixture.data.path(), "project").unwrap().is_empty(), "a failed check must not cost a review");

        fixture.implement("good\n");
        assert_eq!(fixture.judge("review-1", "revise").unwrap().sent[0].name, ASSIGNED);
        assert_eq!(fixture.message(ASSIGNED)["findings"][0], "Fix the order");
        fixture.implement("good 2\n");
        // The coordinator has heard nothing since it assigned the task.
        assert_eq!(fixture.plan(&plan).messages.iter().filter(|item| item.name == UPDATE).count(), 1);
        fixture.judge("review-2", "revise").unwrap();
        fixture.implement("good 3\n");
        assert_eq!(fixture.judge("review-3", "revise").unwrap().sent[0].name, UPDATE);
        let update = fixture.message(UPDATE);
        assert_eq!((update["reason"].as_str(), update["tasks"][0]["state"].as_str()), (Some("tooManyRevisions"), Some("returned")));

        // A new implementer starts over from accepted work.
        fixture.assign("split");
        let assignment = fixture.plan(&plan).assignments[1].clone();
        assert_eq!((assignment.id.as_str(), assignment.base.as_str()), ("split-routing--split--2", fixture.base.as_str()));
    }

    #[test]
    fn work_that_cannot_be_reviewed_goes_to_the_coordinator() {
        let fixture = Fixture::new();
        fixture.started();
        let reason = |fixture: &Fixture| fixture.message(UPDATE)["reason"].as_str().unwrap().to_owned();
        fixture.assign("split");
        fixture.implement("one\n");
        assert_eq!(reason(&fixture), "noChange");
        fixture.assign("split");
        fixture.finish(Finished { blocked: true, ..fixture.turn(Role::Implementer, "work", "BLOCKED: no access") }).unwrap();
        assert_eq!((reason(&fixture).as_str(), fixture.message(UPDATE)["detail"]["result"]["explanation"].as_str()), ("blocked", Some("BLOCKED: no access")));
        fixture.assign("split");
        fixture.implement("good\n");
        fixture.judge("review-1", "revise").unwrap();
        fixture.implement("good\n");
        assert_eq!(reason(&fixture), "unchangedRevision");
        fixture.assign("split");
        fixture.implement("good\n");
        fixture.judge("review-2", "blocked").unwrap();
        assert_eq!(reason(&fixture), "reviewBlocked");
        fixture.assign("split");
        fixture.implement(&"good\n".repeat(300_000));
        assert_eq!(reason(&fixture), "notReviewable");
        let turn = fixture.turn(Role::Reviewer, "silent", "Looks fine");
        assert!(fixture.finish(turn).unwrap_err().contains("did not write its verdict"));
    }

    #[test]
    fn the_coordinator_cannot_leave_the_plan() {
        let fixture = Fixture::new();
        let plan = fixture.started();
        let problem = |answer: &str| {
            let turn = fixture.decide(answer);
            turn.note.map_or_else(|| fixture.message(UPDATE)["detail"]["problem"].as_str().unwrap().to_owned(), |note| note.text)
        };
        assert!(problem("Let us begin.").contains("no JSON object"));
        assert!(problem(r#"{"assign":{"task":"test","provider":"codex","model":"fast"}}"#).contains("depends on split"));
        let note = problem(r#"{"assign":{"task":"split","provider":"codex","model":"deep","effort":"low"}}"#);
        assert!(note.contains("3 unusable answers") && note.contains("does not allow that model"));
        assert_eq!(fixture.plan(&plan).status, PlanStatus::Paused);

        plans::set_status(fixture.data.path(), fixture.repo.path(), "project", &plan, PlanStatus::Active, Some("Use fast".into())).unwrap();
        let update = fixture.message(UPDATE);
        assert_eq!((update["reason"].as_str(), update["detail"]["answer"].as_str()), (Some("resumed"), Some("Use fast")));
        assert!(problem(r#"{"complete":"Done"}"#).contains("not accepted yet"));
        assert!(problem(r#"{"assign":{"task":"other","provider":"codex","model":"fast"}}"#).contains("no task other"));
        // A fixed effort is filled in, and one usable answer clears the count.
        fixture.decide(r#"{"assign":{"task":"split","provider":"codex","model":"deep"}}"#);
        assert_eq!(fixture.plan(&plan).assignments[0].implementer, model("deep", Some("high")));
        // Nobody asked, so a second answer changes nothing.
        fixture.decide(r#"{"ask":"Which one?"}"#);
        assert_eq!((fixture.plan(&plan).status, fixture.plan(&plan).rejected), (PlanStatus::Active, 0));
    }

    #[test]
    fn interrupted_messages_are_sent_later_and_finishing_withdraws_them() {
        let fixture = Fixture::new();
        let plan = fixture.started();
        let folder = fixture.data.path().join("coordination/project/plans");
        let mut stored = fixture.plan(&plan);
        for area in ["pending", "outgoing"] {
            let _ = fs::remove_dir_all(fixture.repo.path().join(".git/cerberus-handoffs").join(area));
        }
        stored.messages[0].sent = false;
        plans::store(&folder, &stored).unwrap();
        reconcile(fixture.data.path(), fixture.repo.path(), "project").unwrap();
        reconcile(fixture.data.path(), fixture.repo.path(), "project").unwrap();
        assert_eq!(fixture.queued(UPDATE), ["plan-split-routing-1"]);

        // Work that ends during a pause is kept and waits.
        fixture.assign("split");
        fixture.status(&plan, PlanStatus::Paused).unwrap();
        fixture.implement("good\n");
        assert_eq!(fixture.queued(READY).len(), 1);
        fixture.status(&plan, PlanStatus::Active).unwrap();
        assert_eq!(fixture.plan(&plan).messages.iter().filter(|item| item.name == UPDATE).count(), 1);

        let late = fixture.turn(Role::Implementer, "late", "More");
        fixture.status(&plan, PlanStatus::Finished).unwrap();
        for name in [UPDATE, ASSIGNED, READY] {
            assert!(fixture.queued(name).is_empty(), "{name} is still waiting");
        }
        assert!(fixture.finish(late).unwrap().sent.is_empty());
        fixture.judge("late", "accept").unwrap();
        assert!(fixture.queued(UPDATE).is_empty() && fixture.plan(&plan).tip == Some(fixture.base.clone()));
        assert!(fixture.status(&plan, PlanStatus::Active).is_err());
        assert!(plans::delete(fixture.data.path(), "project", &plan).is_err());
    }

    #[test]
    fn submitted_checkpoints_stay_out_of_a_plan() {
        let fixture = Fixture::new();
        fixture.started();
        let checkpoint = fixture.submit(&fixture.change("two\n"));
        assert_eq!(checkpoint.plan, None);
        assert!(fixture.review("run", &checkpoint, 1, "accept").unwrap());
        assert_eq!(fixture.queued(REVIEWED).len(), 1);
    }

    #[test]
    fn agents_draft_and_the_user_decides() {
        let fixture = Fixture::new();
        let bare = PlanInput { coordinator: None, reviewer: None, implementers: vec![], tasks: vec![], ..input(None, "Drafted") };
        let draft = fixture.save(bare, Author::Agent).unwrap();
        let start = || fixture.status(&draft.id, PlanStatus::Active);
        assert!(start().unwrap_err().contains("Choose a coordinator"));
        fixture.save(PlanInput { implementers: vec![], ..input(Some(&draft.id), "Drafted") }, Author::User).unwrap();
        assert!(start().unwrap_err().contains("implementers"));
        fixture.save(PlanInput { tasks: vec![], ..input(Some(&draft.id), "Drafted") }, Author::User).unwrap();
        assert!(start().unwrap_err().contains("at least one task"));
        // An agent may revise the work, but not the models the user chose.
        let other = PlanInput { reviewer: Some(model("other", None)), implementers: vec![model("costly", None)], ..input(Some(&draft.id), "Drafted again") };
        let revised = fixture.save(other, Author::Agent).unwrap();
        assert_eq!((revised.title.as_str(), revised.reviewer, revised.implementers.len()), ("Drafted again", Some(model("critic", None)), 2));
        assert_eq!(revised.tasks.len(), 2);

        start().unwrap();
        let second = fixture.save(input(None, "Other"), Author::User).unwrap().id;
        assert!(fixture.status(&second, PlanStatus::Active).unwrap_err().contains("one plan at a time"));
        plans::delete(fixture.data.path(), "project", &second).unwrap();
        assert!(fixture.save(input(Some(&draft.id), "Changed"), Author::Agent).is_err());
        assert!(fixture.save(input(Some(&draft.id), "Changed"), Author::User).unwrap_err().contains("Pause"));
        fixture.assign("split");
        fixture.status(&draft.id, PlanStatus::Paused).unwrap();
        assert!(fixture.save(input(Some(&draft.id), "Changed"), Author::Agent).is_err());
        let removed = PlanInput { tasks: vec![task("test", &[], &[])], ..input(Some(&draft.id), "Changed") };
        assert!(fixture.save(removed, Author::User).unwrap_err().contains("already started"));
        fixture.save(input(Some(&draft.id), "Changed"), Author::User).unwrap();
        assert_eq!(fixture.plan(&draft.id).assignments.len(), 1);
        assert_eq!(plans::list(fixture.data.path(), "project").unwrap().len(), 1);
        assert!(plans::list(fixture.data.path(), "untouched").unwrap().is_empty());
        assert!(!fixture.data.path().join("coordination/untouched").exists());
    }

    #[test]
    fn the_guide_for_agents_holds_a_working_command() {
        let f = Fixture::new();
        let guide = fs::read_to_string(plans::guide(f.data.path()).unwrap()).unwrap();
        let command = guide.split("```bash\n").nth(1).unwrap().split("\nJSON").next().unwrap();
        let (line, request) = command.split_once('\n').unwrap();
        assert!(line.contains(&format!("\" --cerberus-checkpoint \"{}\" <<", f.data.path().display())), "{line}");
        let CliRequest::DraftPlan { plan, .. } = serde_json::from_str(request).unwrap() else { panic!("{request}") };
        let plan = f.save(plan, Author::Agent).unwrap();
        assert_eq!((plan.status, plan.tasks.len()), (PlanStatus::Draft, 2));
    }
    #[test]
    fn a_plan_rejects_tasks_that_could_never_run() {
        let error = |tasks: Vec<Task>| tasks::checked(tasks).unwrap_err();
        assert!(error(vec![task("a", &["b"], &[]), task("b", &["a"], &[])]).contains("circle"));
        assert!(error(vec![task("a", &["missing"], &[])]).contains("not in the plan"));
        assert!(error(vec![task("a", &[], &[]), task("a", &[], &[])]).contains("Two tasks"));
        assert!(error(vec![task("Bad id", &[], &[])]).contains("lowercase"));
        assert!(error(vec![task("a", &[], &["one\ntwo"])]).contains("one line"));
    }
}
