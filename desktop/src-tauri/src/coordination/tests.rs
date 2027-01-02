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
    use crate::coordination::plans::{self, Author, PlanInput, PlanStatus, RoleModel};

    fn role(model: &str) -> Option<RoleModel> {
        Some(RoleModel { provider: "codex".into(), model: Some(model.into()), effort: None })
    }
    fn input(id: Option<&str>, title: &str) -> PlanInput {
        PlanInput {
            id: id.map(str::to_owned),
            title: title.into(),
            text: "Split routing, then tests.".into(),
            coordinator: role("planner"),
            reviewer: role("critic"),
        }
    }
    impl Fixture {
        fn plan(&self, title: &str) -> String {
            plans::save(self.data.path(), "project", input(None, title), Author::User).unwrap().id
        }
        fn status(&self, id: &str, status: PlanStatus) -> Result<plans::Plan, String> {
            plans::set_status(self.data.path(), self.repo.path(), "project", id, status)
        }
        fn pending(&self, name: &str, flag: &str) -> bool {
            handoffs::has_pending_matching(self.repo.path(), name, &[flag.to_owned()]).unwrap()
        }
    }

    #[test]
    fn a_checkpoint_stays_with_the_plan_it_was_submitted_under() {
        let fixture = Fixture::new();
        let (first, second) = (fixture.plan("Split routing"), fixture.plan("Split routing"));
        assert_eq!((first.as_str(), second.as_str()), ("split-routing", "split-routing-2"));
        fixture.status(&first, PlanStatus::Active).unwrap();
        assert!(fixture.status(&second, PlanStatus::Active).unwrap_err().contains("one plan at a time"));
        let checkpoint = fixture.submit(&fixture.change("two\n"));
        assert_eq!(checkpoint.plan.as_deref(), Some("split-routing"));

        // Another plan's roles must not pick up a waiting checkpoint.
        fixture.status(&first, PlanStatus::Paused).unwrap();
        fixture.status(&second, PlanStatus::Active).unwrap();
        assert!(fixture.pending(READY, "plan_split_routing"));
        assert!(!fixture.pending(READY, "plan_split_routing_2"));
        assert!(fixture.review("run", &checkpoint, 1, "accept").unwrap());
        assert!(fixture.pending(REVIEWED, "plan_split_routing") && fixture.pending(REVIEWED, "accepted"));
        assert!(!fixture.pending(REVIEWED, "plan_split_routing_2"));

        let shown = plans::list(fixture.data.path(), "project").unwrap();
        let first = shown.iter().find(|view| view.plan.id == first).unwrap();
        assert_eq!((first.flag.as_str(), first.checkpoints.len()), ("plan_split_routing", 1));
        assert_eq!(first.checkpoints[0].verdict, Some(Verdict::Accept));
        let active = plans::active(fixture.data.path()).unwrap();
        assert_eq!(active.iter().map(|view| view.plan.id.as_str()).collect::<Vec<_>>(), ["split-routing-2"]);
    }

    #[test]
    fn work_finished_during_a_pause_waits_for_its_plan() {
        let fixture = Fixture::new();
        let plan = fixture.plan("Split routing");
        fixture.status(&plan, PlanStatus::Active).unwrap();
        fixture.status(&plan, PlanStatus::Paused).unwrap();
        assert_eq!(fixture.submit(&fixture.change("two\n")).plan, Some(plan.clone()));
        assert!(fixture.pending(READY, "plan_split_routing"));

        // With two paused plans, Cerberus does not guess.
        let other = fixture.plan("Other");
        fixture.status(&other, PlanStatus::Active).unwrap();
        assert_eq!(plans::current(fixture.data.path(), "project").unwrap().map(|plan| plan.id), Some(other.clone()));
        fixture.status(&other, PlanStatus::Paused).unwrap();
        assert!(plans::current(fixture.data.path(), "project").unwrap().is_none());
    }

    #[test]
    fn a_finished_plan_starts_nothing_more() {
        let fixture = Fixture::new();
        let plan = fixture.plan("Split routing");
        fixture.status(&plan, PlanStatus::Active).unwrap();
        let checkpoint = fixture.submit(&fixture.change("two\n"));
        fixture.status(&plan, PlanStatus::Finished).unwrap();
        assert!(!fixture.pending(READY, "plan_split_routing"));
        reconcile(fixture.data.path(), fixture.repo.path(), "project").unwrap();
        assert!(!fixture.pending(READY, "plan_split_routing"));
        // A review that was already running is recorded, and goes no further.
        assert!(!fixture.review("late", &checkpoint, 1, "accept").unwrap());
        assert!(fixture.stored().revisions[0].review.is_some() && !fixture.pending(REVIEWED, "accepted"));
        let change = fixture.change("three\n");
        assert!(submit(fixture.data.path(), fixture.repo.path(), fixture.repo.path(), "project", fixture.submission(&change))
            .unwrap_err().contains("finished plan"));
        assert!(fixture.status(&plan, PlanStatus::Active).is_err());
        assert!(plans::delete(fixture.data.path(), "project", &plan).is_err());
    }

    #[test]
    fn agents_draft_and_the_user_decides() {
        let fixture = Fixture::new();
        let save = |input, author| plans::save(fixture.data.path(), "project", input, author);
        let bare = PlanInput { coordinator: None, reviewer: None, ..input(None, "Drafted") };
        let draft = save(bare, Author::Agent).unwrap();
        assert!(fixture.status(&draft.id, PlanStatus::Active).unwrap_err().contains("Choose a coordinator"));
        save(input(Some(&draft.id), "Drafted"), Author::User).unwrap();
        let other = PlanInput { reviewer: role("other"), ..input(Some(&draft.id), "Drafted again") };
        let revised = save(other, Author::Agent).unwrap();
        assert_eq!((revised.title.as_str(), revised.reviewer), ("Drafted again", role("critic")));

        fixture.status(&draft.id, PlanStatus::Active).unwrap();
        assert!(save(input(Some(&draft.id), "Changed"), Author::Agent).is_err());
        assert!(save(input(Some(&draft.id), "Changed"), Author::User).unwrap_err().contains("Pause"));
        fixture.status(&draft.id, PlanStatus::Paused).unwrap();
        assert!(save(input(Some(&draft.id), "Changed"), Author::Agent).is_err());
        save(input(Some(&draft.id), "Changed"), Author::User).unwrap();
        let unused = fixture.plan("Unused");
        plans::delete(fixture.data.path(), "project", &unused).unwrap();
        assert_eq!(plans::list(fixture.data.path(), "project").unwrap().len(), 1);
        assert!(plans::list(fixture.data.path(), "untouched").unwrap().is_empty());
        assert!(!fixture.data.path().join("coordination/untouched").exists());
    }
}
