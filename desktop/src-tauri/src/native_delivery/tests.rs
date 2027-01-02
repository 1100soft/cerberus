use super::*;

struct Fixture {
    _directory: tempfile::TempDir,
    repo: std::path::PathBuf,
    data: std::path::PathBuf,
    remote: std::path::PathBuf,
    git: GitService,
    base: String,
    reviewed: String,
}

impl Fixture {
    fn new() -> Self {
        let directory = tempfile::tempdir().unwrap();
        let repo = directory.path().join("source");
        let remote = directory.path().join("remote.git");
        let data = directory.path().join("data");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&remote).unwrap();
        let git = GitService::default();
        let run = |path: &Path, args: &[&str]| git.text(path, args).unwrap();
        run(&remote, &["init", "--bare", "-q"]);
        run(&repo, &["init", "-q", "-b", "development"]);
        run(&repo, &["config", "user.name", "Fixture"]);
        run(&repo, &["config", "user.email", "fixture@example.test"]);
        run(
            &repo,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        run(&repo, &["commit", "--allow-empty", "-qm", "Base"]);
        let base = run(&repo, &["rev-parse", "HEAD"]);
        run(&repo, &["push", "-u", "origin", "development"]);
        run(&repo, &["commit", "--allow-empty", "-qm", "Reviewed"]);
        let reviewed = run(&repo, &["rev-parse", "HEAD"]);
        Self {
            _directory: directory,
            repo,
            data,
            remote,
            git,
            base,
            reviewed,
        }
    }

    fn approval(&self) -> Value {
        serde_json::json!({"reviewRun":"review","reviewedSha":self.reviewed,"sourceBranch":"development","remoteName":"origin","remoteUrl":self.remote,"upstreamRef":"refs/heads/development","upstreamSha":self.base})
    }

    fn claim(&self, approval: &Value) {
        let log = serde_json::json!({
            "automationId":"review-job","repositoryId":"project","runId":"review",
            "createdAt":1,"kind":"agent","status":"completed","command":"review","stdout":"",
            "stderr":"","response":"approved","activity":"","branch":"development","commitSha":self.reviewed,
            "emittedHandoffs":["publish"]
        });
        automation_logs::write(&self.data, &serde_json::from_value(log).unwrap()).unwrap();
        handoffs::write_payload(&self.repo, "publish", "review", &approval.to_string()).unwrap();
        handoffs::publish(&self.repo, "publish", "review").unwrap();
        handoffs::claim_selected(&self.repo, "publish", "review", &[]).unwrap();
    }

    fn deliver(&self) -> Result<DeliveryResult, String> {
        self.run(false, &["delivery-fallback".into()])
    }
    fn run(&self, merge: bool, outputs: &[String]) -> Result<DeliveryResult, String> {
        deliver(
            &self.git, &self.repo, &self.data, "project", "publish", "review", "delivery", outputs,
            merge, None,
        )
    }

    fn tip(&self) -> String {
        self.git
            .text(&self.remote, &["rev-parse", "refs/heads/development"])
            .unwrap()
    }
}

#[test]
fn exact_publication_preserves_dirty_checkout_and_reconciles_interrupted_push() {
    let fixture = Fixture::new();
    fixture.claim(&fixture.approval());
    fs::write(fixture.repo.join("untracked.txt"), "preserve").unwrap();
    let result = fixture.deliver().unwrap();
    assert_eq!(result.disposition, "delivered");
    assert_eq!(fixture.tip(), fixture.reviewed);
    assert_eq!(
        fs::read_to_string(fixture.repo.join("untracked.txt")).unwrap(),
        "preserve"
    );
    let journal = fixture
        .data
        .join("delivery-receipts/project/publish/review.json");
    let mut interrupted = result.clone();
    interrupted.disposition = "prepared".into();
    interrupted.verified_tip = None;
    write_receipt(&journal, &interrupted).unwrap();
    assert_eq!(fixture.deliver().unwrap().disposition, "alreadyDelivered");
    assert_eq!(fixture.tip(), fixture.reviewed);
}

#[test]
fn review_verdict_does_not_change_native_destination_authority() {
    for correct_destination in [true, false] {
        let fixture = Fixture::new();
        let mut approval = fixture.approval();
        approval["reviewVerdict"] = serde_json::json!({
            "schema":1,"reviewedSha":fixture.reviewed,"disposition":"approved",
            "approval":{"runId":"review","route":"publish"},
            "architecture":"none","justification":"Routine approved implementation."
        });
        if !correct_destination {
            approval["upstreamRef"] = serde_json::json!("refs/heads/unauthorized");
        }
        fixture.claim(&approval);
        if correct_destination {
            assert_eq!(fixture.deliver().unwrap().disposition, "delivered");
            assert_eq!(fixture.tip(), fixture.reviewed);
        } else {
            assert!(fixture.deliver().is_err());
            assert_eq!(fixture.tip(), fixture.base);
        }
    }
}

#[test]
fn mismatched_destination_and_stale_source_cannot_push() {
    let fixture = Fixture::new();
    let mut approval = fixture.approval();
    approval["upstreamRef"] = serde_json::json!("refs/heads/main");
    fixture.claim(&approval);
    assert!(fixture.deliver().is_err());
    assert_eq!(fixture.tip(), fixture.base);

    let fixture = Fixture::new();
    fixture.claim(&fixture.approval());
    fixture
        .git
        .text(
            &fixture.repo,
            &["commit", "--allow-empty", "-qm", "Unreviewed"],
        )
        .unwrap();
    assert!(fixture.deliver().is_err());
    assert_eq!(fixture.tip(), fixture.base);
}

#[test]
fn creates_only_explicitly_authorized_absent_branch() {
    let fixture = Fixture::new();
    fixture
        .git
        .text(
            &fixture.remote,
            &["update-ref", "-d", "refs/heads/development"],
        )
        .unwrap();
    let mut approval = fixture.approval();
    approval["upstreamSha"] = Value::Null;
    approval["firstPublication"] = Value::Bool(true);
    fixture.claim(&approval);
    assert_eq!(fixture.deliver().unwrap().disposition, "delivered");
    assert_eq!(fixture.tip(), fixture.reviewed);
}

#[test]
fn divergence_is_preserved_and_fallback_is_emitted_once() {
    let fixture = Fixture::new();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "--detach", &fixture.base])
        .unwrap();
    fixture
        .git
        .text(
            &fixture.repo,
            &["commit", "--allow-empty", "-qm", "Other development"],
        )
        .unwrap();
    fixture
        .git
        .text(
            &fixture.repo,
            &["push", "origin", "HEAD:refs/heads/development"],
        )
        .unwrap();
    let advanced = fixture.tip();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "development"])
        .unwrap();
    fixture.claim(&fixture.approval());
    assert_eq!(fixture.deliver().unwrap().disposition, "fallback");
    assert_eq!(fixture.tip(), advanced);
    let log:automation_logs::Entry=serde_json::from_value(serde_json::json!({
        "automationId":"native","repositoryId":"project","runId":"delivery","createdAt":2,
        "kind":"git","status":"completed","command":"deliver","stdout":"","stderr":"","response":"","activity":"",
        "handoffId":"review","handoffName":"publish","emittedHandoffs":["delivery-fallback"],
        "emittedHandoffIds":{"delivery-fallback":"review"}
    })).unwrap();
    automation_logs::write(&fixture.data, &log).unwrap();
    assert_eq!(
        producer_readiness(
            &fixture.repo,
            &fixture.data,
            "project",
            "delivery-fallback",
            "review"
        )
        .unwrap()
        .state,
        "ready"
    );
    handoffs::claim_selected(&fixture.repo, "delivery-fallback", "review", &[]).unwrap();
    handoffs::finish(&fixture.repo, "delivery-fallback", "review").unwrap();
    assert_eq!(fixture.deliver().unwrap().disposition, "fallback");
    assert!(!handoffs::has_pending_matching(&fixture.repo, "delivery-fallback", &[]).unwrap());
}

#[test]
fn rejected_remote_hook_leaves_target_unchanged() {
    let fixture = Fixture::new();
    fixture.claim(&fixture.approval());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let hook = fixture.remote.join("hooks/pre-receive");
        fs::write(&hook, "#!/bin/sh\nexit 1\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        assert!(fixture.deliver().is_err());
        assert_eq!(fixture.tip(), fixture.base);
    }
}
#[test]
fn authorized_merge_creates_one_unpublished_review_candidate() {
    let fixture = Fixture::new();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "--detach", &fixture.base])
        .unwrap();
    fixture
        .git
        .text(
            &fixture.repo,
            &["commit", "--allow-empty", "-qm", "Concurrent change"],
        )
        .unwrap();
    fixture
        .git
        .text(
            &fixture.repo,
            &["push", "origin", "HEAD:refs/heads/development"],
        )
        .unwrap();
    let target = fixture.tip();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "development"])
        .unwrap();
    fixture.claim(&fixture.approval());
    let result = fixture.run(true, &["delivery-fallback".into()]).unwrap();
    assert_eq!(result.disposition, "awaitingReview");
    let candidate = result.candidate.unwrap();
    let sha = candidate["sha"].as_str().unwrap();
    assert_eq!(
        fixture
            .git
            .text(&fixture.repo, &["rev-list", "--parents", "-n", "1", sha])
            .unwrap(),
        format!("{sha} {} {target}", fixture.reviewed)
    );
    assert_eq!(fixture.tip(), target);
    assert_eq!(
        fixture
            .run(true, &["delivery-fallback".into()])
            .unwrap()
            .candidate
            .unwrap(),
        candidate
    );
    assert_eq!(
        fixture
            .git
            .text(&fixture.repo, &["rev-parse", "HEAD"])
            .unwrap(),
        fixture.reviewed
    );
}

#[test]
fn release_ready_preserves_the_original_plan_and_is_emitted_once() {
    let fixture = Fixture::new();
    let plan = serde_json::json!({"schema":1,"requestRun":"release-request","remoteName":"origin","remoteUrl":fixture.remote,"sourceBranch":"development","sourceSha":fixture.base,"targetBranch":"stable","previousTargetSha":"","tag":"v1.0.0","sourceTag":"cerberus/source/v1.0.0","progressLevel":"major"});
    let log = serde_json::json!({"automationId":"release-job","repositoryId":"project","runId":"release-request","createdAt":1,"kind":"shell","status":"completed","command":"release","stdout":"","stderr":"","response":"","activity":"","emittedHandoffs":["release"]});
    automation_logs::write(&fixture.data, &serde_json::from_value(log).unwrap()).unwrap();
    handoffs::write_payload(
        &fixture.repo,
        "release",
        "release-request",
        &serde_json::json!({"releasePlan":plan}).to_string(),
    )
    .unwrap();
    handoffs::publish(&fixture.repo, "release", "release-request").unwrap();
    let mut approval = fixture.approval();
    approval["releasePlan"] = plan.clone();
    approval["variables"] = serde_json::json!({"release":true,"custom":true});
    approval["documentationReviewed"] = Value::Bool(true);
    approval["documentationPaths"] = serde_json::json!(["README.md"]);
    fixture.claim(&approval);
    let result = fixture
        .run(false, &["delivery-fallback".into(), "release-ready".into()])
        .unwrap();
    assert_eq!(
        result.verified_tip.as_deref(),
        Some(fixture.reviewed.as_str())
    );
    assert_eq!(result.emitted, vec!["release-ready"]);
    let ready =
        handoffs::retained_delivery_payload(&fixture.repo, "release-ready", "review").unwrap();
    assert_eq!(ready["releasePlan"], plan);
    assert_eq!(ready["reviewRun"], "review");
    assert_eq!(ready["publishedSha"], fixture.reviewed);
    assert_eq!(ready["variables"]["custom"], true);
    assert_eq!(ready["variables"]["releaseReady"], true);
    assert_eq!(ready["nativeDeliveryReceipt"]["emissionId"], "review");
    let mut producer:automation_logs::Entry=serde_json::from_value(serde_json::json!({
        "automationId":"native","repositoryId":"project","runId":"delivery","createdAt":2,
        "kind":"git","status":"running","command":"deliver","stdout":"","stderr":"","response":"","activity":"",
        "handoffId":"review","handoffName":"publish","emittedHandoffs":["release-ready"],
        "emittedHandoffIds":{"release-ready":"review"}
    })).unwrap();
    automation_logs::write(&fixture.data, &producer).unwrap();
    assert_eq!(
        producer_readiness(
            &fixture.repo,
            &fixture.data,
            "project",
            "release-ready",
            "review"
        )
        .unwrap()
        .state,
        "pending"
    );
    producer.status = "completed".into();
    automation_logs::write(&fixture.data, &producer).unwrap();
    assert_eq!(
        producer_readiness(
            &fixture.repo,
            &fixture.data,
            "project",
            "release-ready",
            "review"
        )
        .unwrap()
        .state,
        "ready"
    );
    let receipt = fixture
        .data
        .join("delivery-receipts/project/publish/review.json");
    let backup = receipt.with_extension("saved");
    fs::rename(&receipt, &backup).unwrap();
    assert_eq!(
        producer_readiness(
            &fixture.repo,
            &fixture.data,
            "project",
            "release-ready",
            "review"
        )
        .unwrap()
        .state,
        "blocked"
    );
    fs::rename(&backup, &receipt).unwrap();
    handoffs::claim_selected(&fixture.repo, "release-ready", "review", &[]).unwrap();
    handoffs::finish(&fixture.repo, "release-ready", "review").unwrap();
    fixture
        .run(false, &["delivery-fallback".into(), "release-ready".into()])
        .unwrap();
    assert!(!handoffs::has_pending_matching(&fixture.repo, "release-ready", &[]).unwrap());
    assert!(fixture
        .git
        .text(
            &fixture.remote,
            &["show-ref", "--verify", "refs/heads/stable"]
        )
        .is_err());
}

#[test]
fn tied_claims_share_the_original_delivery_receipt() {
    let fixture = Fixture::new();
    let mut approval = fixture.approval();
    approval.as_object_mut().unwrap().remove("reviewRun");
    fixture.claim(&approval);
    let fork = handoffs::fork_claim(&fixture.repo, "publish", "review").unwrap();
    let first = fixture.deliver().unwrap();
    let second = deliver(
        &fixture.git,
        &fixture.repo,
        &fixture.data,
        "project",
        "publish",
        &fork.id,
        "tied",
        &["delivery-fallback".into()],
        false,
        None,
    )
    .unwrap();
    assert_eq!(first.verified_tip, second.verified_tip);
    assert_eq!(second.approval_run, "review");
}
#[test]
fn local_only_and_wrong_remote_url_are_visible_failures() {
    for field_name in ["localOnly", "remoteUrl"] {
        let fixture = Fixture::new();
        let mut approval = fixture.approval();
        approval[field_name] = if field_name == "localOnly" {
            Value::Bool(true)
        } else {
            Value::String("wrong-url".into())
        };
        fixture.claim(&approval);
        assert!(fixture.deliver().is_err());
        assert_eq!(fixture.tip(), fixture.base);
    }
}

#[test]
fn architecture_child_must_be_a_reviewed_direct_child() {
    let fixture = Fixture::new();
    let approval = fixture.approval();
    handoffs::write_payload(&fixture.repo, "publish", "review", &approval.to_string()).unwrap();
    handoffs::stage_architecture_approval(&fixture.repo, "publish", "review", &fixture.reviewed)
        .unwrap();
    let original_log = serde_json::json!({"automationId":"review-job","repositoryId":"project","runId":"review","createdAt":1,"kind":"agent","status":"completed","command":"review","stdout":"","stderr":"","response":"approved","activity":"","branch":"development","commitSha":fixture.reviewed,"emittedHandoffs":["architecture-reviewed"]});
    automation_logs::write(
        &fixture.data,
        &serde_json::from_value(original_log).unwrap(),
    )
    .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "--detach", &fixture.reviewed])
        .unwrap();
    fs::write(
        fixture.repo.join("AGENTS.md"),
        "Architecture documentation
",
    )
    .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["add", "AGENTS.md"])
        .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["commit", "-qm", "Architecture child"])
        .unwrap();
    let child = fixture
        .git
        .text(&fixture.repo, &["rev-parse", "HEAD"])
        .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "development"])
        .unwrap();
    let child_log = serde_json::json!({"automationId":"architecture-review","repositoryId":"project","runId":"child-review","createdAt":2,"kind":"agent","status":"completed","command":"review child","stdout":"","stderr":"","response":"approved","activity":"","commitSha":child,"architectureStaged":true,"emittedHandoffs":["publish"]});
    automation_logs::write(&fixture.data, &serde_json::from_value(child_log).unwrap()).unwrap();
    let mut forwarded = approval;
    forwarded["deliverySha"] = serde_json::json!(child);
    forwarded["architectureReviewRun"] = serde_json::json!("child-review");
    forwarded["architecturePaths"] = serde_json::json!(["AGENTS.md"]);
    handoffs::write_payload(
        &fixture.repo,
        "publish",
        "child-review",
        &forwarded.to_string(),
    )
    .unwrap();
    handoffs::publish(&fixture.repo, "publish", "child-review").unwrap();
    let claim = handoffs::claim_selected(&fixture.repo, "publish", "child-review", &[]).unwrap();
    let mut checkpoint = automation_logs::read(
        &fixture.data,
        "architecture-review",
        "project",
        "child-review",
    )
    .unwrap();
    checkpoint.status = "running".into();
    automation_logs::write(&fixture.data, &checkpoint).unwrap();
    assert_eq!(
        producer_readiness(
            &fixture.repo,
            &fixture.data,
            "project",
            "publish",
            "child-review"
        )
        .unwrap()
        .state,
        "pending"
    );
    assert_eq!(fixture.tip(), fixture.base);
    checkpoint.status = "completed".into();
    automation_logs::write(&fixture.data, &checkpoint).unwrap();
    let deliver_child = || {
        deliver(
            &fixture.git,
            &fixture.repo,
            &fixture.data,
            "project",
            "publish",
            "child-review",
            "delivery",
            &["delivery-fallback".into(), "release-ready".into()],
            false,
            None,
        )
    };
    let refs = |repo: &Path| fixture.git.text(repo, &["show-ref"]).unwrap();
    let source_refs = refs(&fixture.repo);
    let remote_refs = refs(&fixture.remote);
    for (key, value, expected) in [
        (
            "remoteUrl",
            Some(serde_json::json!("changed-remote")),
            "Staged delivery changed the original approval.",
        ),
        (
            "architectureReviewRun",
            None,
            "Architecture child lacks its exact completed review.",
        ),
        (
            "architecturePaths",
            Some(serde_json::json!(["OTHER.md"])),
            "Architecture child differs from the reviewed direct-child evidence.",
        ),
        (
            "architecturePaths",
            None,
            "Architecture child differs from the reviewed direct-child evidence.",
        ),
    ] {
        let mut changed = forwarded.clone();
        let object = changed.as_object_mut().unwrap();
        if let Some(value) = value {
            object.insert(key.into(), value);
        } else {
            object.remove(key);
        }
        fs::write(&claim.path, changed.to_string()).unwrap();
        assert_eq!(deliver_child().err().unwrap(), expected, "{key}");
        assert_eq!(refs(&fixture.repo), source_refs);
        assert_eq!(refs(&fixture.remote), remote_refs);
        assert!(!fixture.data.join("delivery-receipts").exists());
        for name in ["delivery-fallback", "release-ready"] {
            assert!(!handoffs::delivery_emitted(&fixture.repo, name, "child-review").unwrap());
        }
    }
    fs::write(&claim.path, forwarded.to_string()).unwrap();
    assert_eq!(deliver_child().unwrap().verified_tip, Some(child.clone()));
    assert_eq!(fixture.tip(), child);
    assert_eq!(
        fixture
            .git
            .text(&fixture.repo, &["rev-parse", "HEAD"])
            .unwrap(),
        fixture.reviewed
    );
}

#[test]
fn verified_revision_integrates_only_to_original_upstream() {
    let fixture = Fixture::new();
    fixture.claim(&fixture.approval());
    handoffs::finish(&fixture.repo, "publish", "review").unwrap();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "-b", "correction/revision"])
        .unwrap();
    fixture
        .git
        .text(
            &fixture.repo,
            &["commit", "--allow-empty", "-qm", "Revision"],
        )
        .unwrap();
    let revised = fixture
        .git
        .text(&fixture.repo, &["rev-parse", "HEAD"])
        .unwrap();
    for (key, value) in [
        ("target", "development"),
        ("remote", "origin"),
        ("revision-run", "review"),
        ("revision-source", "development"),
        ("revision-checkpoint", fixture.reviewed.as_str()),
    ] {
        fixture
            .git
            .text(
                &fixture.repo,
                &[
                    "config",
                    &format!("branch.correction/revision.cerberus-{key}"),
                    value,
                ],
            )
            .unwrap();
    }
    let approval = serde_json::json!({"reviewRun":"revision-review","sourceBranch":"correction/revision","reviewedSha":revised,"targetRemote":"origin","targetRef":"refs/heads/development","remoteUrl":fixture.remote,"upstreamSha":fixture.base});
    let log = serde_json::json!({"automationId":"review-job","repositoryId":"project","runId":"revision-review","createdAt":2,"kind":"agent","status":"completed","command":"review","stdout":"","stderr":"","response":"approved","activity":"","branch":"correction/revision","commitSha":revised,"emittedHandoffs":["integrate"]});
    automation_logs::write(&fixture.data, &serde_json::from_value(log).unwrap()).unwrap();
    handoffs::write_payload(
        &fixture.repo,
        "integrate",
        "revision-review",
        &approval.to_string(),
    )
    .unwrap();
    handoffs::publish(&fixture.repo, "integrate", "revision-review").unwrap();
    handoffs::claim_selected(&fixture.repo, "integrate", "revision-review", &[]).unwrap();
    assert_eq!(
        deliver(
            &fixture.git,
            &fixture.repo,
            &fixture.data,
            "project",
            "integrate",
            "revision-review",
            "delivery",
            &["delivery-fallback".into()],
            false,
            None
        )
        .unwrap()
        .verified_tip,
        Some(revised.clone())
    );
    assert_eq!(fixture.tip(), revised);
}

#[test]
fn ci_authorization_uses_exact_provider_failure_and_target() {
    let fixture = Fixture::new();
    let db = crate::db::Database::open(fixture.data.join("fixture.sqlite")).unwrap();
    let project = db.import(&fixture.git, &fixture.repo).unwrap();
    for (key, value) in [
        ("target", "development"),
        ("remote", "origin"),
        ("failed-run", "https://example.test/runs/42"),
        ("failed-commit", fixture.base.as_str()),
    ] {
        fixture
            .git
            .text(
                &fixture.repo,
                &[
                    "config",
                    &format!("branch.correction/ci.cerberus-{key}"),
                    value,
                ],
            )
            .unwrap();
    }
    let approval = serde_json::json!({"targetRemote":"origin","targetRef":"refs/heads/development","remoteUrl":fixture.remote,"upstreamSha":fixture.base});
    let mut run = crate::github::CiRun {
        workflow_id:None,
        id: 42,
        run_attempt: 1,
        name: "CI".into(),
        head_branch: Some("development".into()),
        head_sha: fixture.base.clone(),
        conclusion: Some("failure".into()),
        updated_at: "2026-12-26T00:00:00Z".into(),
        html_url: "https://example.test/runs/42".into(),
    };
    assert!(ci_destination(
        &fixture.git,
        &fixture.repo,
        &db,
        &project,
        "correction/ci",
        &fixture.reviewed,
        &approval,
        || Ok(vec![run.clone()])
    )
    .unwrap()
    .is_some());
    run.head_branch = Some("stable".into());
    assert!(ci_destination(
        &fixture.git,
        &fixture.repo,
        &db,
        &project,
        "correction/ci",
        &fixture.reviewed,
        &approval,
        || Ok(vec![run])
    )
    .unwrap()
    .is_none());
}
#[test]
fn merge_conflict_retains_the_candidate_checkout_and_never_pushes() {
    let mut fixture = Fixture::new();
    fs::write(
        fixture.repo.join("conflict.txt"),
        "reviewed
",
    )
    .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["add", "conflict.txt"])
        .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["commit", "-qm", "Reviewed file"])
        .unwrap();
    fixture.reviewed = fixture
        .git
        .text(&fixture.repo, &["rev-parse", "HEAD"])
        .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "--detach", &fixture.base])
        .unwrap();
    fs::write(
        fixture.repo.join("conflict.txt"),
        "remote
",
    )
    .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["add", "conflict.txt"])
        .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["commit", "-qm", "Remote file"])
        .unwrap();
    fixture
        .git
        .text(
            &fixture.repo,
            &["push", "origin", "HEAD:refs/heads/development"],
        )
        .unwrap();
    let target = fixture.tip();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "development"])
        .unwrap();
    fixture.claim(&fixture.approval());
    let result = fixture.run(true, &["delivery-fallback".into()]).unwrap();
    assert_eq!(result.disposition, "fallback");
    assert_eq!(fixture.tip(), target);
    let checkout = result.candidate.unwrap()["checkout"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(fixture
        .git
        .text(Path::new(&checkout), &["status", "--porcelain"])
        .unwrap()
        .contains("AA conflict.txt"));
    assert_eq!(
        fs::read_to_string(fixture.repo.join("conflict.txt")).unwrap(),
        "reviewed
"
    );
}

#[cfg(unix)]
#[test]
fn concurrent_target_movement_during_push_is_not_overwritten() {
    use std::os::unix::fs::PermissionsExt;
    let fixture = Fixture::new();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "--detach", &fixture.base])
        .unwrap();
    fixture
        .git
        .text(
            &fixture.repo,
            &["commit", "--allow-empty", "-qm", "Concurrent remote update"],
        )
        .unwrap();
    let advanced = fixture
        .git
        .text(&fixture.repo, &["rev-parse", "HEAD"])
        .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["push", "origin", "HEAD:refs/heads/other"])
        .unwrap();
    fixture
        .git
        .text(&fixture.repo, &["checkout", "development"])
        .unwrap();
    fixture.claim(&fixture.approval());
    let hook = fixture.repo.join(".git/hooks/pre-push");
    fs::write(
        &hook,
        format!(
            "#!/bin/sh
git --git-dir=\"$2\" update-ref refs/heads/development {advanced} {}
",
            fixture.base
        ),
    )
    .unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    assert!(fixture.deliver().is_err());
    assert_eq!(fixture.tip(), advanced);
}

#[test]
fn unrelated_repository_delivery_does_not_wait_for_a_locked_repository() {
    let blocked = Fixture::new();
    let independent = Fixture::new();
    independent.claim(&independent.approval());
    let git = GitService::default();
    let (locked, ready) = std::sync::mpsc::channel();
    let (unlock, released) = std::sync::mpsc::channel();
    let (finished, done) = std::sync::mpsc::channel();
    std::thread::scope(|scope| {
        let holder = git.clone();
        scope.spawn(move || {
            holder
                .with_repository_lock(&blocked.repo, || {
                    locked.send(()).unwrap();
                    released.recv().unwrap();
                    Ok::<(), String>(())
                })
                .unwrap()
        });
        ready.recv().unwrap();
        let git = git.clone();
        scope.spawn(move || {
            let outcome = deliver(
                &git,
                &independent.repo,
                &independent.data,
                "project",
                "publish",
                "review",
                "delivery",
                &["delivery-fallback".into()],
                false,
                None,
            );
            finished
                .send(outcome.map(|result| result.disposition))
                .unwrap();
        });
        let outcome = done.recv_timeout(std::time::Duration::from_secs(5));
        unlock.send(()).unwrap();
        assert_eq!(outcome.unwrap().unwrap(), "delivered");
    });
}

#[test]
fn approval_is_deferred_until_producer_checkpoint_and_failed_checkpoint_cannot_authorize() {
    let fixture = Fixture::new();
    fixture.claim(&fixture.approval());
    let mut log = automation_logs::read(&fixture.data, "review-job", "project", "review").unwrap();
    log.status = "running".into();
    log.emitted_handoffs = None;
    automation_logs::write(&fixture.data, &log).unwrap();
    // Read through the durable filesystem, independently of any in-memory
    // producer or timer. The handoff remains available while the log is slow.
    for _ in 0..3 {
        assert_eq!(
            producer_readiness(&fixture.repo, &fixture.data, "project", "publish", "review")
                .unwrap()
                .state,
            "pending"
        );
        assert!(fixture.deliver().is_err());
        assert_eq!(fixture.tip(), fixture.base);
    }
    // Simulate restart after publication but before completion. A recovered
    // failed checkpoint never grants authority even if it lists the output.
    log.status = "error".into();
    log.emitted_handoffs = Some(vec!["publish".into()]);
    automation_logs::write(&fixture.data, &log).unwrap();
    assert_eq!(
        producer_readiness(&fixture.repo, &fixture.data, "project", "publish", "review")
            .unwrap()
            .state,
        "blocked"
    );
    assert!(fixture.deliver().is_err());
    assert_eq!(fixture.tip(), fixture.base);
    // A completed, explicitly recorded output is the durable boundary.
    log.status = "completed".into();
    automation_logs::write(&fixture.data, &log).unwrap();
    assert_eq!(
        producer_readiness(&fixture.repo, &fixture.data, "project", "publish", "review")
            .unwrap()
            .state,
        "ready"
    );
    assert_eq!(fixture.deliver().unwrap().disposition, "delivered");
}

#[test]
fn missing_fallback_blocks_before_any_delivery_effect() {
    let fixture = Fixture::new();
    fixture.claim(&fixture.approval());
    assert!(fixture
        .run(false, &[])
        .err()
        .unwrap()
        .contains("delivery-fallback"));
    assert_eq!(fixture.tip(), fixture.base);
}

#[test]
fn release_forwarded_by_verified_native_integration_fallback_preserves_original_review() {
    let fixture = Fixture::new();
    let plan = serde_json::json!({"schema":1,"requestRun":"release-request","remoteName":"origin","remoteUrl":fixture.remote,
        "sourceBranch":"development","sourceSha":fixture.base,"targetBranch":"stable","previousTargetSha":"",
        "tag":"v1.0.0","sourceTag":"cerberus/source/v1.0.0","progressLevel":"major"});
    let request = serde_json::json!({"automationId":"release-job","repositoryId":"project","runId":"release-request","createdAt":1,
        "kind":"shell","status":"completed","command":"release","stdout":"","stderr":"","response":"","activity":"","emittedHandoffs":["release"]});
    automation_logs::write(&fixture.data, &serde_json::from_value(request).unwrap()).unwrap();
    handoffs::write_payload(
        &fixture.repo,
        "release",
        "release-request",
        &serde_json::json!({"releasePlan":plan}).to_string(),
    )
    .unwrap();
    handoffs::publish(&fixture.repo, "release", "release-request").unwrap();
    let original = serde_json::json!({"schema":1,"reviewRun":"review","reviewedSha":fixture.reviewed,"sourceBranch":"correction/release",
        "targetRemote":"origin","targetRef":"refs/heads/development","remoteUrl":fixture.remote,"upstreamSha":fixture.base,
        "documentationReviewed":true,"documentationPaths":["README.md"],"releasePlan":plan,"variables":{"release":true}});
    let review = serde_json::json!({"automationId":"review-job","repositoryId":"project","runId":"review","createdAt":2,
        "kind":"agent","status":"completed","command":"review","stdout":"","stderr":"","response":"","activity":"",
        "branch":"correction/release","commitSha":fixture.reviewed,"emittedHandoffs":["integrate"]});
    automation_logs::write(&fixture.data, &serde_json::from_value(review).unwrap()).unwrap();
    handoffs::write_payload(&fixture.repo, "integrate", "review", &original.to_string()).unwrap();
    handoffs::publish(&fixture.repo, "integrate", "review").unwrap();
    handoffs::claim_selected(&fixture.repo, "integrate", "review", &[]).unwrap();
    handoffs::finish(&fixture.repo, "integrate", "review").unwrap();
    let fallback = DeliveryResult {
        schema: 1,
        repository_id: "project".into(),
        disposition: "fallback".into(),
        approval_run: "review".into(),
        emission_id: "review".into(),
        approval: original.clone(),
        observed_tip: Some(fixture.base.clone()),
        verified_tip: None,
        explanation: "Fixture integration requires agent judgment".into(),
        emitted: vec!["delivery-fallback".into()],
        continuation: None,
        candidate: None,
        input: None,
    };
    write_receipt(
        &fixture
            .data
            .join("delivery-receipts/project/integrate/review.json"),
        &fallback,
    )
    .unwrap();
    handoffs::publish_delivery_once(
        &fixture.repo,
        "delivery-fallback",
        "review",
        &fallback_payload(&fallback, "integrate")
            .unwrap()
            .to_string(),
    )
    .unwrap();
    let producer = serde_json::json!({"automationId":"native-integrate","repositoryId":"project","runId":"native-run","createdAt":3,
        "kind":"git","status":"completed","command":"deliver","stdout":"","stderr":"","response":"","activity":"",
        "handoffName":"integrate","handoffId":"review","emittedHandoffs":["delivery-fallback"],"emittedHandoffIds":{"delivery-fallback":"review"}});
    automation_logs::write(&fixture.data, &serde_json::from_value(producer).unwrap()).unwrap();
    assert_eq!(
        producer_readiness(
            &fixture.repo,
            &fixture.data,
            "project",
            "delivery-fallback",
            "review"
        )
        .unwrap()
        .state,
        "ready"
    );
    handoffs::claim_selected(&fixture.repo, "delivery-fallback", "review", &[]).unwrap();
    handoffs::finish(&fixture.repo, "delivery-fallback", "review").unwrap();
    let agent = serde_json::json!({"automationId":"fallback-integrate","repositoryId":"project","runId":"fallback-run","createdAt":4,
        "kind":"agent","status":"completed","command":"integrate","stdout":"","stderr":"","response":"","activity":"",
        "handoffName":"delivery-fallback","handoffId":"review","emittedHandoffs":["publish"]});
    automation_logs::write(&fixture.data, &serde_json::from_value(agent).unwrap()).unwrap();
    // The integrating agent already published the approved prepared commit.
    fixture
        .git
        .text(&fixture.repo, &["push", "origin", "development"])
        .unwrap();
    let mut forwarded = original;
    forwarded["sourceBranch"] = "development".into();
    forwarded["remoteName"] = "origin".into();
    forwarded["upstreamRef"] = "refs/heads/development".into();
    forwarded["integrateRun"] = "fallback-run".into();
    handoffs::write_payload(
        &fixture.repo,
        "publish",
        "fallback-run",
        &forwarded.to_string(),
    )
    .unwrap();
    handoffs::publish(&fixture.repo, "publish", "fallback-run").unwrap();
    handoffs::claim_selected(&fixture.repo, "publish", "fallback-run", &[]).unwrap();
    let result = deliver(
        &fixture.git,
        &fixture.repo,
        &fixture.data,
        "project",
        "publish",
        "fallback-run",
        "native-publish",
        &["delivery-fallback".into(), "release-ready".into()],
        false,
        None,
    )
    .unwrap();
    assert_eq!(result.disposition, "alreadyDelivered");
    let ready = handoffs::retained_delivery_payload(&fixture.repo, "release-ready", "fallback-run")
        .unwrap();
    assert_eq!(ready["reviewRun"], "review");
    assert_eq!(ready["releasePlan"], plan);
    assert_eq!(ready["publishedSha"], fixture.reviewed);
}

/// An approved commit whose destination moved, and the merge an agent made of both.
fn reconciled_fixture() -> (Fixture, String, String) {
    let fixture = Fixture::new();
    let run = |args: &[&str]| fixture.git.text(&fixture.repo, args).unwrap();
    run(&["checkout", "--detach", &fixture.base]);
    run(&["commit", "--allow-empty", "-qm", "Other development"]);
    run(&["push", "origin", "HEAD:refs/heads/development"]);
    let target = fixture.tip();
    fixture.claim(&fixture.approval());
    assert_eq!(fixture.deliver().unwrap().disposition, "fallback");
    run(&["checkout", "-b", "reconcile/fallback-run", &target]);
    run(&["merge", "--no-ff", "--no-edit", &fixture.reviewed]);
    let merge = run(&["rev-parse", "HEAD"]);
    (fixture, target, merge)
}
fn approve_merge(fixture: &Fixture, branch: &str, commit: &str, target: &str, changes: Value) -> Result<DeliveryResult, String> {
    let log = serde_json::json!({
        "automationId":"review-job","repositoryId":"project","runId":"second-review",
        "createdAt":3,"kind":"agent","status":"completed","command":"review","stdout":"","stderr":"",
        "response":"approved","activity":"","branch":branch,"commitSha":commit,"emittedHandoffs":["publish"]
    });
    automation_logs::write(&fixture.data, &serde_json::from_value(log).unwrap()).unwrap();
    let mut approval = serde_json::json!({"reviewRun":"second-review","reviewedSha":commit,"sourceBranch":branch,
        "remoteName":"origin","remoteUrl":fixture.remote,"upstreamRef":"refs/heads/development","upstreamSha":target});
    for (key, value) in changes.as_object().unwrap() {
        approval[key] = value.clone();
    }
    handoffs::write_payload(&fixture.repo, "publish", "second-review", &approval.to_string()).unwrap();
    handoffs::publish(&fixture.repo, "publish", "second-review").unwrap();
    handoffs::claim_selected(&fixture.repo, "publish", "second-review", &[]).unwrap();
    deliver(&fixture.git, &fixture.repo, &fixture.data, "project", "publish", "second-review", "second-delivery",
        &["delivery-fallback".into()], false, None)
}

#[test]
fn a_reviewed_reconciliation_reaches_the_originally_approved_destination() {
    let (fixture, target, merge) = reconciled_fixture();
    // Work continues on the source branch while its approved commit is delivered.
    let run = |args: &[&str]| fixture.git.text(&fixture.repo, args).unwrap();
    run(&["checkout", "development"]);
    run(&["commit", "--allow-empty", "-qm", "Later work"]);
    let original = reconciled::find(&fixture.git, &fixture.repo, &fixture.data, "project", &merge).unwrap().unwrap();
    assert_eq!((original.original_source.as_str(), original.delivery_sha.as_str(), original.target_sha.as_str()),
        ("development", fixture.reviewed.as_str(), target.as_str()));
    assert_eq!(reconciled::find(&fixture.git, &fixture.repo, &fixture.data, "other", &merge).unwrap(), None);
    let result = approve_merge(&fixture, "reconcile/fallback-run", &merge, &target, serde_json::json!({})).unwrap();
    assert_eq!(result.disposition, "delivered");
    assert_eq!(fixture.tip(), merge);
}

#[test]
fn a_reconciliation_can_follow_a_destination_that_moves_again() {
    let (fixture, target, merge) = reconciled_fixture();
    let run = |args: &[&str]| fixture.git.text(&fixture.repo, args).unwrap();
    run(&["checkout", "--detach", &target]);
    run(&["commit", "--allow-empty", "-qm", "Moved again"]);
    run(&["push", "origin", "HEAD:refs/heads/development"]);
    let moved = fixture.tip();
    let result = approve_merge(&fixture, "reconcile/fallback-run", &merge, &target, serde_json::json!({})).unwrap();
    assert_eq!(result.disposition, "fallback");
    assert_eq!(fixture.tip(), moved);
    run(&["merge", "--no-ff", "--no-edit", &merge]);
    let second = run(&["rev-parse", "HEAD"]);
    let original = reconciled::find(&fixture.git, &fixture.repo, &fixture.data, "project", &second).unwrap().unwrap();
    assert_eq!((original.original_source.as_str(), original.target_sha.as_str()), ("development", moved.as_str()));
}

#[test]
fn a_reconciliation_cannot_choose_its_destination_or_add_unapproved_work() {
    let other = serde_json::json!({"upstreamRef":"refs/heads/release"});
    let (fixture, target, merge) = reconciled_fixture();
    assert_eq!(approve_merge(&fixture, "reconcile/fallback-run", &merge, &target, other).err().unwrap(),
        "Reconciliation changed the originally approved destination.");
    assert_eq!(fixture.tip(), target);

    // A merge of a later, unapproved commit has no receipt.
    let (fixture, target, _) = reconciled_fixture();
    let run = |args: &[&str]| fixture.git.text(&fixture.repo, args).unwrap();
    run(&["checkout", "development"]);
    run(&["commit", "--allow-empty", "-qm", "Unapproved"]);
    let unapproved = run(&["rev-parse", "HEAD"]);
    run(&["checkout", "-b", "reconcile/unapproved", &target]);
    run(&["merge", "--no-ff", "--no-edit", &unapproved]);
    let merge = run(&["rev-parse", "HEAD"]);
    assert_eq!(approve_merge(&fixture, "reconcile/unapproved", &merge, &target, serde_json::json!({})).err().unwrap(),
        "Correction branch requires integration authorization.");

    // Work added on top of the merge is not the merge.
    let (fixture, target, _) = reconciled_fixture();
    fixture.git.text(&fixture.repo, &["commit", "--allow-empty", "-qm", "Extra"]).unwrap();
    let extra = fixture.git.text(&fixture.repo, &["rev-parse", "HEAD"]).unwrap();
    assert!(approve_merge(&fixture, "reconcile/fallback-run", &extra, &target, serde_json::json!({})).is_err());
    assert_eq!(fixture.tip(), target);

    // The source branch no longer publishes to that destination.
    let (fixture, target, merge) = reconciled_fixture();
    fixture.git.text(&fixture.repo, &["config", "branch.development.merge", "refs/heads/elsewhere"]).unwrap();
    assert!(approve_merge(&fixture, "reconcile/fallback-run", &merge, &target, serde_json::json!({})).is_err());
    assert_eq!(fixture.tip(), target);
}
