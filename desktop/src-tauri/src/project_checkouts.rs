//! The folders whose agent conversations belong to one project: its own and its
//! linked Git worktrees. Implementers usually work in a linked worktree, and
//! their progress has to be visible in the project that is waiting for it.
//!
//! Lists refresh every few seconds, so this reads Git's own files and starts
//! no process. Worktrees that Cerberus creates for automations are left out:
//! those runs already have their own history entries.
//!
//! Git forgets a worktree once it is removed, usually right after its change is
//! merged. Each project's past worktrees are remembered in app data so that
//! their conversations stay in its history.
use std::{
    fs,
    path::{Path, PathBuf},
};

const AUTOMATION_WORKTREES: &str = "automation-worktrees";
const REMEMBERED: &str = "project-checkouts";
const MOST_REMEMBERED: usize = 200;

pub struct Checkouts(Vec<PathBuf>);

fn canonical(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.to_owned())
}

/// Read a one-line Git path file. Git writes some of them relative to their folder.
fn linked_path(file: &Path, prefix: &str) -> Option<PathBuf> {
    let text = fs::read_to_string(file).ok()?;
    file.parent()?.join(text.trim().strip_prefix(prefix)?.trim()).canonicalize().ok()
}

fn remember(record: &Path, linked: &[PathBuf]) -> std::io::Result<()> {
    let folder = record.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(folder)?;
    let mut file = tempfile::NamedTempFile::new_in(folder)?;
    serde_json::to_writer(&mut file, linked)?;
    file.persist(record)?;
    Ok(())
}

impl Checkouts {
    /// Use this where a conversation must continue in exactly this folder.
    pub fn only(folder: &Path) -> Self {
        Self(vec![canonical(folder)])
    }

    pub fn of_project(project: &Path, app_data: &Path, repository_id: &str) -> Self {
        let mut folders = Self::only(project).0;
        let automations = canonical(&app_data.join(AUTOMATION_WORKTREES));
        let mut linked: Vec<_> = fs::read_dir(project.join(".git/worktrees"))
            .into_iter()
            .flatten()
            .flatten()
            .filter_map(|entry| linked_path(&entry.path().join("gitdir"), ""))
            .filter_map(|git| git.parent().map(Path::to_owned))
            .filter(|folder| !folder.starts_with(&automations))
            .collect();
        linked.sort();
        let record = app_data.join(REMEMBERED).join(format!("{repository_id}.json"));
        let remembered: Vec<PathBuf> =
            fs::read(&record).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
        // A folder that exists again without being a worktree of this project is something else now.
        linked.extend(remembered.iter().filter(|folder| !folder.exists()).cloned());
        linked.truncate(MOST_REMEMBERED);
        if linked.iter().any(|folder| !remembered.contains(folder)) {
            if let Err(error) = remember(&record, &linked) {
                eprintln!("Could not remember this project's worktrees: {error}");
            }
        }
        folders.extend(linked);
        Self(folders)
    }

    pub fn contains(&self, folder: &Path) -> bool {
        self.0.iter().any(|known| known == folder) || self.0.contains(&canonical(folder))
    }

    pub fn project(&self) -> &Path {
        &self.0[0]
    }

    pub fn is_project(&self, folder: &Path) -> bool {
        folder == self.project() || canonical(folder) == self.project()
    }

    pub fn linked(&self) -> &[PathBuf] {
        &self.0[1..]
    }

    pub fn all(&self) -> &[PathBuf] {
        &self.0
    }

    /// The first checkout that has the conversation. Report the project's own
    /// error when none does.
    pub fn find<T>(&self, read: impl Fn(&Path) -> Result<T, String>) -> Result<T, String> {
        read(self.project())
            .or_else(|error| self.linked().iter().find_map(|folder| read(folder).ok()).ok_or(error))
    }
}

/// The project folder that a linked worktree belongs to.
pub fn project_of(folder: &Path, app_data: &Path) -> Option<PathBuf> {
    let git = folder.join(".git");
    if !git.is_file() || canonical(folder).starts_with(canonical(&app_data.join(AUTOMATION_WORKTREES))) {
        return None;
    }
    let common = linked_path(&linked_path(&git, "gitdir:")?.join("commondir"), "")?;
    common.file_name().is_some_and(|name| name == ".git").then(|| common.parent().map(Path::to_owned))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn git(folder: &Path, args: &[&str]) {
        assert!(std::process::Command::new("git").arg("-C").arg(folder).args(args).status().unwrap().success());
    }

    #[test]
    fn linked_worktrees_belong_to_the_project_except_automation_checkouts() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path().canonicalize().unwrap();
        let (project, data, other) = (root.join("project"), root.join("data"), root.join("other"));
        for folder in [&project, &other] {
            fs::create_dir(folder).unwrap();
            git(folder, &["init", "-q"]);
            git(folder, &["-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "-q", "--allow-empty", "-m", "one"]);
        }
        let (implementer, removed, relative) = (root.join("implementer"), root.join("removed"), root.join("relative"));
        let automation = data.join(AUTOMATION_WORKTREES).join("project/run");
        for folder in [&implementer, &removed, &relative, &automation] {
            git(&project, &["worktree", "add", "-q", "--detach", folder.to_str().unwrap()]);
        }
        fs::remove_dir_all(&removed).unwrap();
        // Git can record relative paths, which resolve from the file that holds them.
        fs::write(project.join(".git/worktrees/relative/gitdir"), "../../../../relative/.git\n").unwrap();
        fs::write(relative.join(".git"), "gitdir: ../project/.git/worktrees/relative\n").unwrap();

        let checkouts = Checkouts::of_project(&project, &data, "project");
        assert_eq!(checkouts.all(), [project.clone(), implementer.clone(), relative.clone()]);
        assert!(checkouts.contains(&implementer) && !checkouts.contains(&automation) && !checkouts.contains(&other));
        assert!(!Checkouts::only(&project).contains(&implementer));

        for folder in [&implementer, &relative] {
            assert_eq!(project_of(folder, &data), Some(project.clone()));
        }
        for folder in [&project, &other, &automation, &removed, &root] {
            assert_eq!(project_of(folder, &data), None);
        }

        // A removed worktree stays, until its folder is used for something else.
        git(&project, &["worktree", "remove", "--force", implementer.to_str().unwrap()]);
        let folders = || Checkouts::of_project(&project, &data, "project").all().to_vec();
        assert_eq!(folders(), [project.clone(), relative.clone(), implementer.clone()]);
        assert_eq!(Checkouts::of_project(&other, &data, "other").all(), [other.clone()]);
        fs::create_dir(&implementer).unwrap();
        assert_eq!(folders(), [project.clone(), relative.clone()]);
    }

    #[test]
    fn a_conversation_is_read_from_whichever_checkout_has_it() {
        let checkouts = Checkouts(vec!["/project".into(), "/one".into(), "/two".into()]);
        let read = |holder: &'static str| move |folder: &Path| {
            if folder == Path::new(holder) { Ok(holder) } else { Err(format!("not in {}", folder.display())) }
        };
        assert_eq!(checkouts.find(read("/two")), Ok("/two"));
        assert_eq!(checkouts.find(read("/missing")), Err("not in /project".into()));
    }
}
