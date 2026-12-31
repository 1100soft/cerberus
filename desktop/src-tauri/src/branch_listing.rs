//! Branch presentation state: ordinary refs and temporary automation/worktree refs.
use serde::Serialize;
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    process::Command,
};
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    pub name: String,
    pub latest_tag: Option<String>,
    pub kind: &'static str,
    pub worktree: Option<PathBuf>,
    pub cleanup_at: Option<u64>,
    pub cleanup_note: Option<String>,
}
pub(crate) fn temporary(name: &str) -> bool {
    matches!(name, "cleanup-temp" | "publish-merge-candidate" | "publish-reconcile-tmp" | "temp-reconcile") || [
        "private/",
        "correction/",
        "integration/",
        "revision/",
        "reconcile/",
        "temp/",
        "tmp/",
    ]
    .iter()
    .any(|prefix| name.starts_with(prefix))
}
fn kind(name: &str, checkout: Option<&Path>, managed: &Path, active: bool) -> &'static str {
    if !temporary(name) {
        return "permanent";
    }
    if checkout.is_some_and(|path| !path.starts_with(managed) || active) {
        "used"
    } else {
        "retained"
    }
}
fn worktree_listing(repo: &Path) -> Result<Vec<u8>, String> {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(["worktree", "list", "--porcelain", "-z"])
        .output()
        .map_err(|e| e.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).into());
    }
    Ok(output.stdout)
}

// Keep checkout paths lossless on Unix and branch names as bytes for exact ref lookup.
fn branch_checkouts(listing: &[u8]) -> impl Iterator<Item = (&[u8], PathBuf)> {
    let mut current = None;
    listing.split(|b| *b == 0).filter_map(move |field| {
        if let Some(value) = field.strip_prefix(b"worktree ") {
            #[cfg(unix)]
            {
                use std::os::unix::ffi::OsStrExt;
                current = Some(PathBuf::from(std::ffi::OsStr::from_bytes(value)));
            }
            #[cfg(not(unix))]
            {
                current = Some(PathBuf::from(String::from_utf8_lossy(value).as_ref()));
            }
        }
        let branch = field.strip_prefix(b"branch refs/heads/")?;
        Some((branch, current.as_ref()?.clone()))
    })
}

pub(crate) fn checkout_for_branch(repo: &Path, branch: &str) -> Result<Option<PathBuf>, String> {
    let listing = worktree_listing(repo)?;
    let checkout = branch_checkouts(&listing)
        .find(|(name, _)| *name == branch.as_bytes())
        .map(|(_, path)| path);
    Ok(checkout)
}

pub fn list(root: &Path, repo: &Path, id: &str, names: Vec<String>) -> Result<Vec<Branch>, String> {
    let listing = worktree_listing(repo)?;
    let worktrees: HashMap<_, _> = branch_checkouts(&listing)
        .map(|(name, path)| (String::from_utf8_lossy(name), path))
        .collect();
    let managed = root.join("automation-worktrees").join(id);
    Ok(names
        .into_iter()
        .map(|name| {
            let worktree = worktrees.get(name.as_str()).cloned();
            let active = worktree
                .as_ref()
                .and_then(|path| path.strip_prefix(&managed).ok())
                .and_then(|path| path.components().next())
                .is_some_and(|part| {
                    crate::automation_worktrees::is_active(&part.as_os_str().to_string_lossy())
                });
            let kind = kind(&name, worktree.as_deref(), &managed, active);
            let cleanup_at=if kind=="retained"{worktree.as_deref().filter(|path|path.starts_with(&managed)).and_then(|path|crate::automation_worktrees::cleanup_at(root,path))}else{None};
            let cleanup_note=if kind=="retained"{Some(if cleanup_at.is_some(){"Automatic cleanup after this time, when the app is running. Active runs, handoffs, retained retries, and dirty checkouts are protected. Unpublished commits may be archived after seven days or the longer retention setting."}else if name.starts_with("private/automation-"){"App-owned orphan refs are eligible for scheduled cleanup. Unpublished commits may be archived after seven days or the longer retention setting."}else{"No automatic deletion scheduled: this branch has no app-managed worktree. Remove it manually when no longer needed."}.into())}else{None};
            Branch {
                latest_tag: crate::git_tags::latest(repo,&name),
                cleanup_at,cleanup_note,
                name,
                kind,
                worktree,
            }
        })
        .collect())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn listing_tracks_real_managed_worktree_activity() {
        let root = tempfile::tempdir().unwrap();
        let repo = root.path().join("repo");
        std::fs::create_dir(&repo).unwrap();
        #[cfg(unix)]
        let run = "branch list fixture\nrun";
        #[cfg(not(unix))]
        let run = "branch list fixture";
        let checkout = root
            .path()
            .join("automation-worktrees/repository")
            .join(run);
        for args in [
            vec!["init", "-b", "main"],
            vec!["config", "user.name", "Test"],
            vec!["config", "user.email", "test@example.test"],
            vec!["commit", "--allow-empty", "-m", "base"],
        ] {
            assert!(Command::new("git")
                .arg("-C")
                .arg(&repo)
                .args(args)
                .output()
                .unwrap()
                .status
                .success());
        }
        std::fs::create_dir_all(checkout.parent().unwrap()).unwrap();
        assert!(Command::new("git")
            .arg("-C")
            .arg(&repo)
            .args([
                "worktree",
                "add",
                "-b",
                "private/automation-branch-list-fixture"
            ])
            .arg(&checkout)
            .output()
            .unwrap()
            .status
            .success());
        let branch = "private/automation-branch-list-fixture";
        let names = vec![branch.into()];
        let branches = list(root.path(), &repo, "repository", names.clone()).unwrap();
        assert_eq!(branches[0].kind, "retained");
        assert_eq!(branches[0].worktree.as_deref(), Some(checkout.as_path()));
        assert_eq!(checkout_for_branch(&repo, branch).unwrap(), Some(checkout));
        assert_eq!(
            checkout_for_branch(&repo, "private/automation").unwrap(),
            None
        );
        assert!(
            list(root.path(), &repo, "repository", names.clone()).unwrap()[0]
                .cleanup_at
                .is_some()
        );
        let activity = crate::automation_worktrees::activate(run);
        assert_eq!(
            list(root.path(), &repo, "repository", names.clone()).unwrap()[0].kind,
            "used"
        );
        assert!(
            list(root.path(), &repo, "repository", names.clone()).unwrap()[0]
                .cleanup_at
                .is_none()
        );
        drop(activity);
        assert_eq!(
            list(root.path(), &repo, "repository", names).unwrap()[0].kind,
            "retained"
        );
    }
    #[test]
    fn retained_managed_checkout_is_not_a_running_branch() {
        let managed = Path::new("/app/automation-worktrees/repo");
        let owned = managed.join("run");
        assert_eq!(kind("main", Some(&owned), managed, true), "permanent");
        assert_eq!(
            kind("private/automation-run", Some(&owned), managed, false),
            "retained"
        );
        assert_eq!(
            kind("private/automation-run", Some(&owned), managed, true),
            "used"
        );
        assert_eq!(kind("correction/ci", None, managed, false), "retained");
        assert_eq!(
            kind(
                "correction/ci",
                Some(Path::new("/external/worktree")),
                managed,
                false
            ),
            "used"
        );
        assert_eq!(kind("feature/login", None, managed, false), "permanent");
    }
}
