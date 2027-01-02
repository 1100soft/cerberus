//! Persistent isolated checkouts for agent automation contexts and later resume.
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
fn active_runs() -> &'static std::sync::Mutex<std::collections::HashMap<String, usize>> {
    static RUNS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, usize>>> =
        std::sync::OnceLock::new();
    RUNS.get_or_init(Default::default)
}
pub fn is_active(run_id: &str) -> bool {
    active_runs()
        .lock()
        .map(|runs| runs.contains_key(run_id))
        .unwrap_or(true)
}
pub struct Activity(String);
pub fn activate(run_id: &str) -> Activity {
    *active_runs()
        .lock()
        .unwrap()
        .entry(run_id.into())
        .or_default() += 1;
    Activity(run_id.into())
}
impl Drop for Activity {
    fn drop(&mut self) {
        let mut runs = active_runs().lock().unwrap();
        if let Some(count) = runs.get_mut(&self.0) {
            *count -= 1;
            if *count == 0 {
                runs.remove(&self.0);
            }
        }
    }
}
fn valid(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 128
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}
fn git(repository: &Path, args: &[&str]) -> Result<String, String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repository)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().into());
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().into())
}
// CI may refer to a remote-only release commit. Fetch only that object; never
// update a branch/tag/FETCH_HEAD or substitute the current checkout's commit.
fn resolve_commit(repository: &Path, revision: &str) -> Result<String, String> {
    let expression = format!("{revision}^{{commit}}");
    let resolve = || {
        git(
            repository,
            &["rev-parse", "--verify", "--end-of-options", &expression],
        )
    };
    if let Ok(commit) = resolve() {
        return Ok(commit);
    }
    if !matches!(revision.len(), 40 | 64) || !revision.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!(
            "Automation revision {revision:?} is not available locally."
        ));
    }
    let configured = git(repository, &["remote"])?;
    let mut remotes: Vec<_> = configured.lines().collect();
    remotes.sort_by_key(|remote| *remote != "origin");
    let mut failures = Vec::new();
    for remote in remotes {
        if let Err(error) = fetch_commit(repository, remote, revision) {
            failures.push(format!("{remote}: {error}"));
        }
        if let Ok(commit) = resolve() {
            return Ok(commit);
        }
    }
    Err(format!("Cannot prepare automation at commit {revision}. The exact commit is missing locally and could not be fetched from configured remotes. Check remote access and retry. {}", failures.join("; ")))
}
fn fetch_commit(repository: &Path, remote: &str, revision: &str) -> Result<(), String> {
    use std::{
        io::{Read, Seek},
        process::Stdio,
        time::{Duration, Instant},
    };
    let mut errors = tempfile::tempfile().map_err(|e| e.to_string())?;
    let mut command = Command::new("git");
    command
        .arg("-C")
        .arg(repository)
        .args([
            "fetch",
            "--no-tags",
            "--no-write-fetch-head",
            "--refmap=",
            "--no-recurse-submodules",
            "--",
            remote,
            revision,
        ])
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(errors.try_clone().map_err(|e| e.to_string())?);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < Duration::from_secs(60) => {
                std::thread::sleep(Duration::from_millis(50));
            }
            result => {
                crate::setup_terminal::stop_process_tree(&mut child);
                let _ = child.wait();
                return Err(match result {
                    Err(error) => error.to_string(),
                    _ => "fetch timed out after 60 seconds".into(),
                });
            }
        }
    };
    if status.success() {
        return Ok(());
    }
    errors.rewind().map_err(|e| e.to_string())?;
    let mut message = String::new();
    errors
        .take(8192)
        .read_to_string(&mut message)
        .map_err(|e| e.to_string())?;
    Err(message.trim().into())
}
pub fn path(root: &Path, repository_id: &str, run_id: &str) -> Result<PathBuf, String> {
    if !valid(repository_id) || !valid(run_id) {
        return Err("Invalid automation checkout identifier.".into());
    }
    Ok(root
        .join("automation-worktrees")
        .join(repository_id)
        .join(run_id))
}
pub fn existing(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    run_id: &str,
) -> Result<PathBuf, String> {
    let path = path(root, repository_id, run_id)?;
    if path
        .symlink_metadata()
        .is_ok_and(|meta| meta.file_type().is_symlink())
    {
        return Err("Automation checkout cannot be a symbolic link.".into());
    }
    let common = git(
        repository,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    if git(
        &path,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )? != common
    {
        return Err("Automation checkout belongs to another repository.".into());
    }
    Ok(path)
}
pub fn clean_head(checkout: &Path) -> Result<String, String> {
    if !git(checkout, &["status", "--porcelain", "--untracked-files=normal"])?.is_empty() {
        return Err("The architecture checkout contains uncommitted changes.".into());
    }
    git(checkout, &["rev-parse", "--verify", "HEAD"])
}

pub fn prepare(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    run_id: &str,
    revision: Option<&str>,
) -> Result<PathBuf, String> {
    let path = path(root, repository_id, run_id)?;
    if path.exists() {
        return existing(root, repository, repository_id, run_id);
    }
    // The agent may have committed after its triggering revision. Restore the
    // final checkout state on continuation, even after safe cleanup.
    let restored = match fs::read_to_string(path.with_extension("revision")) {
        Ok(value) => {
            let value = value.trim();
            if !matches!(value.len(), 40 | 64) || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
                return Err("Invalid saved automation checkout revision.".into());
            }
            Some(value.to_owned())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string()),
    };
    let revision = restored
        .as_deref()
        .or(revision.filter(|value| !value.is_empty()))
        .unwrap_or("HEAD");
    let commit = resolve_commit(repository, revision)?;
    let area = root.join("automation-worktrees");
    if area
        .symlink_metadata()
        .is_ok_and(|meta| meta.file_type().is_symlink())
    {
        return Err("Automation checkout storage cannot be a symbolic link.".into());
    }
    let parent = path.parent().ok_or("Invalid automation checkout path")?;
    fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    if parent
        .symlink_metadata()
        .is_ok_and(|meta| meta.file_type().is_symlink())
    {
        return Err("Automation checkout storage cannot be a symbolic link.".into());
    }
    // Keep this checkout for execution and resume. Successful runs may clean it
    // only after their transcript is saved and their commits are referenced elsewhere.
    let branch = format!("private/automation-{run_id}");
    let reference = format!("refs/heads/{branch}");
    let destination = path.to_str().ok_or("Invalid checkout path")?;
    match git(repository, &["rev-parse", "--verify", &reference]) {
        Ok(tip) if tip == commit => {
            git(repository, &["worktree", "add", destination, &branch])?;
        }
        Ok(_) => return Err("The existing automation branch has a different revision.".into()),
        Err(_) => {
            git(
                repository,
                &["worktree", "add", "-b", &branch, destination, &commit],
            )?;
        }
    }
    existing(root, repository, repository_id, run_id)
}
pub fn advance_session_checkout(checkout: &Path, revision: &str) -> Result<(), String> {
    let target = resolve_commit(checkout, revision)?;
    let head = git(checkout, &["rev-parse", "HEAD"])?;
    if head == target {
        return Ok(());
    }
    if !git(
        checkout,
        &["status", "--porcelain", "--untracked-files=normal"],
    )?
    .is_empty()
    {
        return Err("The reusable automation checkout contains pending edits. Resolve them before continuing.".into());
    }
    let branch = git(checkout, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    let run_id = checkout
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or("Invalid automation checkout name")?;
    if branch != "HEAD" && branch != format!("private/automation-{run_id}") {
        return Err("Switch the reusable automation checkout back to its app-owned branch before continuing.".into());
    }
    if git(checkout, &["merge-base", "--is-ancestor", &head, &target]).is_ok() {
        git(checkout, &["merge", "--ff-only", "--no-edit", &target])?;
    } else {
        // Work another ref already holds needs no branch of its own.
        let own = format!("refs/heads/private/automation-{run_id}");
        let holders = git(checkout, &["for-each-ref", "--format=%(refname)", &format!("--contains={head}")])?;
        if !holders.lines().any(|name| name != own) {
            let retained = format!("refs/heads/private/automation-checkpoint-{head}");
            git(checkout, &["update-ref", &retained, &head])?;
        }
        git(checkout, &["reset", "--keep", &target])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reusable_checkout_keeps_diverged_commits_and_refuses_dirty_edits() {
        let repo = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        git(repo.path(), &["init", "-q"]).unwrap();
        let commit = |path: &Path, name: &str| {
            fs::write(path.join(name), name).unwrap();
            git(path, &["add", "--", name]).unwrap();
            git(
                path,
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.com",
                    "commit",
                    "-qm",
                    name,
                ],
            )
            .unwrap();
            git(path, &["rev-parse", "HEAD"]).unwrap()
        };
        let base = commit(repo.path(), "base");
        let checkout = prepare(root.path(), repo.path(), "repo", "session", Some(&base)).unwrap();
        let local = commit(&checkout, "architecture.md");
        let reviewed = commit(repo.path(), "product");
        fs::write(checkout.join("pending"), "keep me").unwrap();
        assert!(advance_session_checkout(&checkout, &reviewed).is_err());
        assert_eq!(git(&checkout, &["rev-parse", "HEAD"]).unwrap(), local);
        fs::remove_file(checkout.join("pending")).unwrap();
        advance_session_checkout(&checkout, &reviewed).unwrap();
        assert_eq!(git(&checkout, &["rev-parse", "HEAD"]).unwrap(), reviewed);
        let retained = format!("refs/heads/private/automation-checkpoint-{local}");
        assert_eq!(git(repo.path(), &["rev-parse", &retained]).unwrap(), local);
    }

    #[test]
    fn remote_only_commit_is_fetched_without_moving_existing_refs_or_dirty_files() {
        let remote = tempfile::tempdir().unwrap();
        let repo = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        git(remote.path(), &["init", "-q"]).unwrap();
        let commit = |path: &Path, message: &str| {
            git(
                path,
                &[
                    "-c",
                    "user.name=Fixture",
                    "-c",
                    "user.email=fixture@example.test",
                    "commit",
                    "--allow-empty",
                    "-qm",
                    message,
                ],
            )
            .unwrap();
            git(path, &["rev-parse", "HEAD"]).unwrap()
        };
        commit(remote.path(), "base");
        git(
            repo.path(),
            &["clone", "-q", remote.path().to_str().unwrap(), "."],
        )
        .unwrap();
        // Establish a FETCH_HEAD sentinel as well as ordinary tracking refs.
        git(repo.path(), &["fetch", "-q", "origin"]).unwrap();
        git(repo.path(), &["tag", "kept"]).unwrap();
        let fetch_head = fs::read(repo.path().join(".git/FETCH_HEAD")).unwrap();
        let refs = git(repo.path(), &["show-ref"]).unwrap();
        let head = git(repo.path(), &["rev-parse", "HEAD"]).unwrap();
        fs::write(repo.path().join("pending"), "local edit").unwrap();
        git(repo.path(), &["add", "pending"]).unwrap();
        let index = fs::read(repo.path().join(".git/index")).unwrap();
        let sha = commit(remote.path(), "remote release");
        git(remote.path(), &["tag", "new-release"]).unwrap();
        assert!(git(repo.path(), &["cat-file", "-e", &sha]).is_err());
        let checkout = prepare(root.path(), repo.path(), "repo", "run", Some(&sha)).unwrap();
        assert_eq!(git(&checkout, &["rev-parse", "HEAD"]).unwrap(), sha);
        assert_eq!(git(repo.path(), &["rev-parse", "HEAD"]).unwrap(), head);
        let new_refs = git(repo.path(), &["show-ref"]).unwrap();
        assert_eq!(
            new_refs
                .lines()
                .filter(|line| !line.contains("refs/heads/private/automation-run"))
                .collect::<Vec<_>>()
                .join("\n"),
            refs
        );
        assert_eq!(
            fs::read(repo.path().join(".git/FETCH_HEAD")).unwrap(),
            fetch_head
        );
        assert_eq!(fs::read(repo.path().join(".git/index")).unwrap(), index);
        assert_eq!(
            fs::read_to_string(repo.path().join("pending")).unwrap(),
            "local edit"
        );
        // A local revision requires no network access.
        git(
            repo.path(),
            &["remote", "set-url", "origin", "/nonexistent/remote"],
        )
        .unwrap();
        assert_eq!(resolve_commit(repo.path(), &sha).unwrap(), sha);
        let missing = "a".repeat(40);
        let error =
            prepare(root.path(), repo.path(), "repo", "missing", Some(&missing)).unwrap_err();
        assert!(error.contains("Check remote access and retry"), "{error}");
        assert!(!path(root.path(), "repo", "missing").unwrap().exists());
        assert!(resolve_commit(repo.path(), "--help").is_err());
        assert!(resolve_commit(repo.path(), "missing-branch").is_err());
    }
    #[test]
    fn contexts_are_isolated_resumable_and_preserve_dirty_edits() {
        let repo = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        git(repo.path(), &["init", "-q"]).unwrap();
        git(
            repo.path(),
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.test",
                "commit",
                "--allow-empty",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        let first = prepare(root.path(), repo.path(), "repo", "first", None).unwrap();
        let second = prepare(root.path(), repo.path(), "repo", "second", None).unwrap();
        assert_ne!(first, second);
        fs::write(first.join("dirty.txt"), "kept").unwrap();
        assert!(!second.join("dirty.txt").exists());
        assert!(!repo.path().join("dirty.txt").exists());
        assert_eq!(
            prepare(root.path(), repo.path(), "repo", "first", None).unwrap(),
            first
        );
        assert_eq!(fs::read_to_string(first.join("dirty.txt")).unwrap(), "kept");
        assert!(path(root.path(), "repo", "../escape").is_err());
        assert!(prepare(root.path(), repo.path(), "repo", "bad", Some("--help")).is_err());
    }
}

/// Remove only clean app-owned checkouts, preserving every uniquely referenced commit.
pub fn cleanup(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    run_id: &str,
) -> Result<bool, String> {
    cleanup_checkout(root, repository, repository_id, run_id, None)
}

fn cleanup_checkout(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    run_id: &str,
    archive: Option<&ArchivePolicy<'_>>,
) -> Result<bool, String> {
    let active = active_runs().lock().map_err(|e| e.to_string())?;
    if active.contains_key(run_id) {
        return Ok(false);
    }
    let checkout = path(root, repository_id, run_id)?;
    if !checkout.exists() {
        return Ok(false);
    }
    let checkout = existing(root, repository, repository_id, run_id)?;
    if !git(
        &checkout,
        &["status", "--porcelain", "--untracked-files=all"],
    )?
    .is_empty()
    {
        return Ok(false);
    }
    let owned_branch = format!("private/automation-{run_id}");
    let current = git(&checkout, &["rev-parse", "--abbrev-ref", "HEAD"])?;
    if current != "HEAD" && !crate::branch_listing::temporary(&current) {
        return Ok(false);
    }
    let branch = if current == "HEAD" {
        owned_branch
    } else {
        current.clone()
    };
    let reference = format!("refs/heads/{branch}");
    let head = git(&checkout, &["rev-parse", "HEAD"])?;
    let refs = git(
        repository,
        &[
            "for-each-ref",
            "--format=%(refname)",
            &format!("--contains={head}"),
            "refs/heads",
            "refs/remotes",
        ],
    )?;
    let preserved_elsewhere = refs.lines().any(durable_ref);
    if !preserved_elsewhere {
        let Some(policy) = archive else {
            // An independently named correction branch can keep the commit
            // available when removing its private execution checkout.
            if refs.lines().any(|name| {
                name != reference && !name.starts_with("refs/heads/private/automation-")
            }) {
                return finalize_checkout(
                    repository,
                    &checkout,
                    &reference,
                    &head,
                    current == "HEAD",
                );
            }
            return Ok(false);
        };
        let observed_ref = if current == "HEAD" {
            "HEAD"
        } else {
            &reference
        };
        if !policy.eligible(&checkout, observed_ref, &branch, &head, run_id)? {
            return Ok(false);
        }
        archive_tip(repository, &branch, &head)?;
    }
    finalize_checkout(repository, &checkout, &reference, &head, current == "HEAD")
}

fn finalize_checkout(
    repository: &Path,
    checkout: &Path,
    reference: &str,
    head: &str,
    detached: bool,
) -> Result<bool, String> {
    let tip = git(repository, &["rev-parse", "--verify", reference]).ok();
    // A detached checkout can be removed independently of its original branch.
    // The branch sweep evaluates an unrelated tip separately.
    if !detached && tip.as_deref().is_some_and(|tip| tip != head) {
        return Ok(false);
    }
    let tip = tip.filter(|tip| tip == head);
    // Persist before deletion so a crash cannot lose the state needed to resume.
    let mut marker =
        tempfile::NamedTempFile::new_in(checkout.parent().ok_or("Invalid checkout path")?)
            .map_err(|e| e.to_string())?;
    use std::io::Write;
    marker
        .write_all(head.as_bytes())
        .map_err(|e| e.to_string())?;
    marker.as_file().sync_all().map_err(|e| e.to_string())?;
    marker
        .persist(checkout.with_extension("revision"))
        .map_err(|e| e.to_string())?;
    git(
        repository,
        &[
            "worktree",
            "remove",
            checkout.to_str().ok_or("Invalid checkout path")?,
        ],
    )?;
    if let Some(tip) = tip {
        git(repository, &["update-ref", "-d", reference, &tip])?;
    }
    Ok(true)
}
#[cfg(test)]
mod cleanup_tests {
    use super::*;
    #[test]
    fn agent_named_temporary_branch_cleanup_preserves_unique_and_permanent_work() {
        let root = tempfile::tempdir().unwrap();
        let repo = tempfile::tempdir().unwrap();
        git(repo.path(), &["init", "-q"]).unwrap();
        git(
            repo.path(),
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.test",
                "commit",
                "--allow-empty",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        let checkout = prepare(root.path(), repo.path(), "repo", "renamed", None).unwrap();
        git(&checkout, &["checkout", "-b", "correction/fixture"]).unwrap();
        git(
            &checkout,
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.test",
                "commit",
                "--allow-empty",
                "-qm",
                "unique",
            ],
        )
        .unwrap();
        assert!(!cleanup(root.path(), repo.path(), "repo", "renamed").unwrap());
        git(repo.path(), &["branch", "preserved", "correction/fixture"]).unwrap();
        assert!(cleanup(root.path(), repo.path(), "repo", "renamed").unwrap());
        assert!(git(
            repo.path(),
            &["show-ref", "--verify", "refs/heads/correction/fixture"]
        )
        .is_err());
        assert!(git(
            repo.path(),
            &["show-ref", "--verify", "refs/heads/preserved"]
        )
        .is_ok());
        let other = prepare(root.path(), repo.path(), "repo", "permanent", None).unwrap();
        git(&other, &["checkout", "-b", "test-rebase"]).unwrap();
        assert!(!cleanup(root.path(), repo.path(), "repo", "permanent").unwrap());
        assert!(other.exists());
    }
    #[test]
    fn expired_orphan_refs_need_durable_history_and_no_checkout() {
        let root = tempfile::tempdir().unwrap();
        let repo = tempfile::tempdir().unwrap();
        git(repo.path(), &["init", "-q"]).unwrap();
        let commit = |path: &Path, message: &str| {
            git(
                path,
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.test",
                    "commit",
                    "--allow-empty",
                    "-qm",
                    message,
                ],
            )
            .unwrap();
        };
        commit(repo.path(), "base");
        git(repo.path(), &["branch", "private/automation-orphan"]).unwrap();
        git(repo.path(), &["branch", "private/automation-protected"]).unwrap();
        let checkout = prepare(root.path(), repo.path(), "orphan-repo", "checked", None).unwrap();
        commit(&checkout, "unpublished");
        git(
            repo.path(),
            &[
                "branch",
                "private/automation-unique",
                "private/automation-checked",
            ],
        )
        .unwrap();
        git(
            repo.path(),
            &[
                "branch",
                "private/temporary-anchor",
                "private/automation-checked",
            ],
        )
        .unwrap();
        let expiry = u64::MAX;
        assert_eq!(
            sweep_owned_refs(root.path(), repo.path(), "orphan-repo", &[], 0, None).unwrap(),
            0
        );
        assert_eq!(
            sweep_owned_refs(
                root.path(),
                repo.path(),
                "orphan-repo",
                &["protected".into()],
                expiry,
                None
            )
            .unwrap(),
            1
        );
        assert!(git(
            repo.path(),
            &[
                "show-ref",
                "--verify",
                "refs/heads/private/automation-orphan"
            ]
        )
        .is_err());
        for branch in ["checked", "protected", "unique"] {
            assert!(git(
                repo.path(),
                &[
                    "show-ref",
                    "--verify",
                    &format!("refs/heads/private/automation-{branch}")
                ]
            )
            .is_ok());
        }
        let base = git(repo.path(), &["rev-parse", "HEAD"]).unwrap();
        git(&checkout, &["checkout", "--detach", &base]).unwrap();
        assert!(cleanup(root.path(), repo.path(), "orphan-repo", "checked").unwrap());
        assert!(git(
            repo.path(),
            &[
                "show-ref",
                "--verify",
                "refs/heads/private/automation-checked"
            ]
        )
        .is_ok());
        assert_eq!(
            prepare(
                root.path(),
                repo.path(),
                "orphan-repo",
                "protected",
                Some(&base)
            )
            .unwrap()
            .parent(),
            checkout.parent()
        );
    }
    #[test]
    fn dormant_checkout_archives_and_resumes_after_pending_handoff_is_finished() {
        let root = tempfile::tempdir().unwrap();
        let repo = tempfile::tempdir().unwrap();
        git(repo.path(), &["init", "-q"]).unwrap();
        let commit = |path: &Path, message: &str| {
            git(
                path,
                &[
                    "-c",
                    "user.name=Test",
                    "-c",
                    "user.email=test@example.test",
                    "commit",
                    "--allow-empty",
                    "-qm",
                    message,
                ],
            )
            .unwrap();
        };
        commit(repo.path(), "base");
        let checkout = prepare(root.path(), repo.path(), "recoverable", "dormant", None).unwrap();
        commit(&checkout, "unpublished work");
        let tip = git(&checkout, &["rev-parse", "HEAD"]).unwrap();
        let archive = format!("refs/cerberus/archive/{tip}/private/automation-dormant");
        let policy = |payloads| ArchivePolicy {
            cutoff: u64::MAX,
            protected: &[],
            payloads,
        };
        let handoff = crate::handoffs::output_path(repo.path(), "review", "pending-run").unwrap();
        std::fs::write(
            &handoff,
            format!("Review private/automation-dormant at {tip}"),
        )
        .unwrap();
        assert!(crate::handoffs::publish(repo.path(), "review", "pending-run").unwrap());
        let payloads = crate::handoffs::checkout_protection(
            repo.path(),
            std::time::Duration::from_secs(86_400),
        )
        .unwrap();
        assert!(!cleanup_checkout(
            root.path(),
            repo.path(),
            "recoverable",
            "dormant",
            Some(&policy(payloads))
        )
        .unwrap());
        assert!(git(repo.path(), &["rev-parse", "--verify", &archive]).is_err());
        let claim = crate::handoffs::claim(repo.path(), "review")
            .unwrap()
            .unwrap();
        crate::handoffs::finish(repo.path(), "review", &claim.id).unwrap();
        let consumed = repo
            .path()
            .join(".git/cerberus-handoffs/consumed/review/pending-run.txt");
        std::fs::File::open(consumed)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(172_800))
            .unwrap();
        let payloads = crate::handoffs::checkout_protection(
            repo.path(),
            std::time::Duration::from_secs(86_400),
        )
        .unwrap();
        assert!(payloads.is_empty());
        assert!(cleanup_checkout(
            root.path(),
            repo.path(),
            "recoverable",
            "dormant",
            Some(&policy(payloads))
        )
        .unwrap());
        assert!(!checkout.exists());
        assert_eq!(
            git(repo.path(), &["rev-parse", "--verify", &archive]).unwrap(),
            tip
        );
        let resumed = prepare(root.path(), repo.path(), "recoverable", "dormant", None).unwrap();
        assert_eq!(git(&resumed, &["rev-parse", "HEAD"]).unwrap(), tip);
    }
    #[test]
    fn retention_deadline_controls_periodic_cleanup() {
        let root = tempfile::tempdir().unwrap();
        let repo = tempfile::tempdir().unwrap();
        git(repo.path(), &["init", "-q"]).unwrap();
        git(
            repo.path(),
            &[
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.test",
                "commit",
                "--allow-empty",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        let checkout = prepare(root.path(), repo.path(), "repo", "scheduled", None).unwrap();
        let deadline = cleanup_at(root.path(), &checkout).unwrap();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis() as u64;
        assert!(deadline > now + 23 * 3_600_000);
        assert_eq!(sweep(root.path(), repo.path(), "repo", &[]).unwrap(), 0);
        assert!(checkout.exists());
        fs::write(root.path().join("handoff-retention-hours"), "1").unwrap();
        assert_eq!(
            cleanup_at(root.path(), &checkout).unwrap() + 23 * 3_600_000,
            deadline
        );
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(7200);
        fs::OpenOptions::new()
            .write(true)
            .open(checkout.join(".git"))
            .unwrap()
            .set_times(fs::FileTimes::new().set_modified(old))
            .unwrap();
        assert_eq!(
            sweep(root.path(), repo.path(), "repo", &["scheduled".into()]).unwrap(),
            0
        );
        assert!(checkout.exists());
        assert_eq!(sweep(root.path(), repo.path(), "repo", &[]).unwrap(), 1);
        assert!(!checkout.exists());
    }
    #[test]
    fn clean_referenced_checkouts_are_removed_but_dirty_and_unique_work_are_kept() {
        let repo = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        git(repo.path(), &["init", "-q"]).unwrap();
        git(
            repo.path(),
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.test",
                "commit",
                "--allow-empty",
                "-qm",
                "base",
            ],
        )
        .unwrap();
        let clean = prepare(root.path(), repo.path(), "repo", "clean", None).unwrap();
        let lease = activate("clean");
        assert!(!cleanup(root.path(), repo.path(), "repo", "clean").unwrap());
        drop(lease);
        assert_eq!(
            sweep(root.path(), repo.path(), "repo", &["clean".into()]).unwrap(),
            0
        );
        assert!(cleanup(root.path(), repo.path(), "repo", "clean").unwrap());
        assert!(!clean.exists());
        let dirty = prepare(root.path(), repo.path(), "repo", "dirty", None).unwrap();
        fs::write(dirty.join("kept.txt"), "keep").unwrap();
        assert!(!cleanup(root.path(), repo.path(), "repo", "dirty").unwrap());
        let unique = prepare(root.path(), repo.path(), "repo", "unique", None).unwrap();
        git(
            &unique,
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=fixture@example.test",
                "commit",
                "--allow-empty",
                "-qm",
                "unique",
            ],
        )
        .unwrap();
        assert!(!cleanup(root.path(), repo.path(), "repo", "unique").unwrap());
        git(
            repo.path(),
            &[
                "branch",
                "correction/retained",
                &git(&unique, &["rev-parse", "HEAD"]).unwrap(),
            ],
        )
        .unwrap();
        let final_revision = git(&unique, &["rev-parse", "HEAD"]).unwrap();
        assert!(cleanup(root.path(), repo.path(), "repo", "unique").unwrap());
        let resumed = prepare(root.path(), repo.path(), "repo", "unique", Some("HEAD")).unwrap();
        assert_eq!(
            git(&resumed, &["rev-parse", "HEAD"]).unwrap(),
            final_revision
        );
    }
}

fn retention_millis(root: &Path) -> u64 {
    fs::read_to_string(root.join("handoff-retention-hours"))
        .ok()
        .and_then(|text| text.trim().parse::<u64>().ok())
        .filter(|hours| (1..=8760).contains(hours))
        .unwrap_or(24)
        * 3_600_000
}

fn now_millis() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn durable_ref(reference: &str) -> bool {
    let branch = reference.strip_prefix("refs/heads/").or_else(|| {
        reference
            .strip_prefix("refs/remotes/")?
            .split_once('/')
            .map(|(_, branch)| branch)
    });
    branch.is_some_and(|name| {
        !crate::branch_listing::temporary(name)
            && !name.starts_with("autosave/")
            && !name.starts_with("backup/")
    })
}

const ARCHIVE_MINIMUM_MS: u64 = 7 * 24 * 3_600_000;

fn ref_last_updated(repository: &Path, reference: &str) -> Result<Option<u64>, String> {
    let reflog = git(
        repository,
        &[
            "reflog",
            "show",
            "-1",
            "--date=unix",
            "--format=%gD",
            reference,
        ],
    )?;
    Ok(reflog
        .rsplit_once("@{")
        .and_then(|(_, value)| value.strip_suffix('}'))
        .and_then(|value| value.parse::<u64>().ok())
        .map(|seconds| seconds.saturating_mul(1000)))
}

fn archive_tip(repository: &Path, branch: &str, tip: &str) -> Result<(), String> {
    let archive = format!("refs/cerberus/archive/{tip}/{branch}");
    git(repository, &["update-ref", &archive, tip]).map(|_| ())
}

struct ArchivePolicy<'a> {
    cutoff: u64,
    protected: &'a [String],
    payloads: Vec<String>,
}

impl ArchivePolicy<'_> {
    fn pins(&self, branch: &str, tip: &str, id: &str) -> bool {
        self.protected
            .iter()
            .any(|value| value == branch || value == tip || value == id)
            || self
                .payloads
                .iter()
                .any(|payload| payload.contains(branch) || payload.contains(tip) || payload == id)
    }

    fn eligible(
        &self,
        repository: &Path,
        reference: &str,
        branch: &str,
        tip: &str,
        id: &str,
    ) -> Result<bool, String> {
        Ok(!self.pins(branch, tip, id)
            && ref_last_updated(repository, reference)?
                .is_some_and(|updated| updated <= self.cutoff))
    }
}

fn sweep_owned_refs(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    protected: &[String],
    now: u64,
    archive: Option<&ArchivePolicy<'_>>,
) -> Result<usize, String> {
    let Ok(_idle) = crate::repository_activity::change(repository_id) else {
        return Ok(0);
    };
    let retention = retention_millis(root);
    let refs = git(
        repository,
        &[
            "for-each-ref",
            "--format=%(refname)%09%(objectname)",
            "refs/heads/private",
        ],
    )?;
    let mut removed = 0;
    for line in refs.lines() {
        let Some((reference, tip)) = line.split_once('\t') else {
            continue;
        };
        let Some(id) = reference.strip_prefix("refs/heads/private/automation-") else {
            continue;
        };
        if !valid(id)
            || is_active(id)
            || protected.iter().any(|value| {
                value == id
                    || value == tip
                    || Some(value.as_str()) == reference.strip_prefix("refs/heads/")
            })
            || !git(
                repository,
                &["for-each-ref", "--format=%(worktreepath)", reference],
            )?
            .is_empty()
            || path(root, repository_id, id)?.exists()
            || archive.is_some_and(|policy| {
                policy.pins(reference.strip_prefix("refs/heads/").unwrap(), tip, id)
            })
        {
            continue;
        }
        let Some(updated) = ref_last_updated(repository, reference)? else {
            continue;
        };
        if now < updated.saturating_add(retention) {
            continue;
        }
        let anchors = git(
            repository,
            &[
                "for-each-ref",
                "--format=%(refname)",
                &format!("--contains={tip}"),
                "refs/heads",
                "refs/remotes",
            ],
        )?;
        if !anchors.lines().any(durable_ref) {
            let Some(policy) = archive else { continue };
            let branch = reference.strip_prefix("refs/heads/").unwrap();
            if !policy.eligible(repository, reference, branch, tip, id)? {
                continue;
            }
            archive_tip(repository, branch, tip)?;
        }
        // Compare and delete, so a concurrent ref update cannot discard new work.
        git(repository, &["update-ref", "-d", reference, tip])?;
        removed += 1;
    }
    Ok(removed)
}

/// Earliest periodic cleanup attempt; active/blocked leases and Git safety still apply.
pub fn cleanup_at(root: &Path, checkout: &Path) -> Option<u64> {
    let created = fs::metadata(checkout.join(".git"))
        .ok()?
        .modified()
        .ok()?
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?
        .as_millis() as u64;
    Some(created.saturating_add(retention_millis(root)))
}
/// Revisit retained checkouts after their active/blocked lease ends. Never force removal.
pub fn sweep(
    root: &Path,
    repository: &Path,
    repository_id: &str,
    protected: &[String],
) -> Result<usize, String> {
    let parent = path(root, repository_id, "scan")?
        .parent()
        .unwrap()
        .to_path_buf();
    let now = now_millis();
    let retention = retention_millis(root);
    let mut runtime_protected = protected.to_vec();
    let saved = crate::automation_logs::list_repository(root, repository_id);
    if let Ok(logs) = &saved {
        for log in logs {
            if log.status == "running"
                || (log.status == "error"
                    && now.saturating_sub(log.created_at.max(0) as u64) < retention)
            {
                runtime_protected.push(log.run_id.clone());
                runtime_protected.extend(log.context.branch.clone());
                runtime_protected.extend(log.context.commit_sha.clone());
            }
        }
    }
    let protected = runtime_protected.as_slice();
    let archive = saved
        .ok()
        .and_then(|_| {
            crate::handoffs::checkout_protection(
                repository,
                std::time::Duration::from_millis(retention),
            )
            .ok()
        })
        .map(|payloads| ArchivePolicy {
            cutoff: now.saturating_sub(retention.max(ARCHIVE_MINIMUM_MS)),
            protected,
            payloads,
        });
    let mut removed = 0;
    let entries = match fs::read_dir(parent) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return sweep_owned_refs(
                root,
                repository,
                repository_id,
                protected,
                now,
                archive.as_ref(),
            )
        }
        Err(error) => return Err(error.to_string()),
    };
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let id = entry.file_name().to_string_lossy().to_string();
        if !valid(&id)
            || protected.contains(&id)
            || !entry.file_type().map_err(|e| e.to_string())?.is_dir()
        {
            continue;
        }
        if cleanup_at(root, &entry.path()).is_none_or(|deadline| now < deadline) {
            continue;
        }
        if !protected.is_empty()
            || archive
                .as_ref()
                .is_some_and(|policy| !policy.payloads.is_empty())
        {
            let checkout = entry.path();
            let branch = git(&checkout, &["symbolic-ref", "--quiet", "--short", "HEAD"])
                .ok()
                .unwrap_or_else(|| format!("private/automation-{id}"));
            let Ok(tip) = git(&checkout, &["rev-parse", "--verify", "HEAD"]) else {
                continue;
            };
            if protected
                .iter()
                .any(|value| value == &branch || value == &tip)
                || archive
                    .as_ref()
                    .is_some_and(|policy| policy.pins(&branch, &tip, &id))
            {
                continue;
            }
        }
        let result = cleanup(root, repository, repository_id, &id).and_then(|removed| {
            if removed
                || cleanup_at(root, &entry.path()).is_none_or(|deadline| {
                    now < deadline.saturating_add(ARCHIVE_MINIMUM_MS.saturating_sub(retention))
                })
            {
                return Ok(removed);
            }
            let Ok(_idle) = crate::repository_activity::change(repository_id) else {
                return Ok(false);
            };
            cleanup_checkout(root, repository, repository_id, &id, archive.as_ref())
        });
        match result {
            Ok(true) => removed += 1,
            Ok(false) => {}
            Err(error) => eprintln!("Retained automation checkout {id}: {error}"),
        }
    }
    Ok(removed
        + sweep_owned_refs(
            root,
            repository,
            repository_id,
            protected,
            now,
            archive.as_ref(),
        )?)
}
