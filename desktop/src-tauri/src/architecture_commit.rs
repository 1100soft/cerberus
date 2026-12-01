use serde::Serialize;
use std::{path::Path, process::Command};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitChange {
    paths: Vec<String>,
    diagnostics: String,
    parent_sha: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    diff: Option<String>,
}

pub fn inspect(repository: &Path, sha: &str, include_diff: bool) -> Result<CommitChange, String> {
    if !matches!(sha.len(), 40 | 64) || !sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("Expected a full commit SHA".into());
    }
    let git = |args: &[&str]| {
        Command::new("git")
            .current_dir(repository)
            .args(args)
            .output()
            .map_err(|error| error.to_string())
    };
    let parents = git(&["rev-list", "--parents", "-n", "1", sha])?;
    if !parents.status.success() {
        return Err(String::from_utf8_lossy(&parents.stderr).into_owned());
    }
    let line = String::from_utf8(parents.stdout).map_err(|error| error.to_string())?;
    let revisions: Vec<_> = line.split_whitespace().collect();
    // Merge commits always take the ordinary review route.
    if revisions.len() != 2 {
        return Ok(CommitChange {
            paths: Vec::new(),
            diagnostics: String::new(),
            parent_sha: None,
            diff: None,
        });
    }
    let parent = revisions[1];
    let changed = git(&[
        "diff",
        "--name-only",
        "--no-renames",
        "-z",
        parent,
        sha,
        "--",
    ])?;
    if !changed.status.success() {
        return Err(String::from_utf8_lossy(&changed.stderr).into_owned());
    }
    let paths = String::from_utf8(changed.stdout)
        .map_err(|error| error.to_string())?
        .split('\0')
        .filter(|path| !path.is_empty())
        .map(str::to_owned)
        .collect();
    let check = git(&["diff", "--check", "--no-ext-diff", parent, sha, "--"])?;
    let diagnostics = if check.status.success() {
        String::new()
    } else {
        let text = [check.stdout, check.stderr].concat();
        if text.is_empty() {
            "Git diff validation failed".into()
        } else {
            String::from_utf8_lossy(&text).into_owned()
        }
    };
    let diff = if include_diff {
        let patch = git(&[
            "diff",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            "--no-renames",
            parent,
            sha,
            "--",
        ])?;
        if !patch.status.success() || patch.stdout.len() > 48_000 {
            return Err("The exact commit diff is unavailable or too large for automatic architecture review.".into());
        }
        Some(String::from_utf8(patch.stdout).map_err(|_| "The commit diff is not valid UTF-8.")?)
    } else {
        None
    };
    Ok(CommitChange {
        paths,
        diagnostics,
        parent_sha: Some(parent.into()),
        diff,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_exact_paths_and_failed_diff_checks() {
        let directory = tempfile::tempdir().unwrap();
        let repo = directory.path();
        let git = |args: &[&str]| {
            let result = Command::new("git")
                .current_dir(repo)
                .args(args)
                .output()
                .unwrap();
            assert!(
                result.status.success(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
            String::from_utf8(result.stdout).unwrap().trim().to_owned()
        };
        git(&["init", "-q"]);
        git(&["config", "user.name", "Test"]);
        git(&["config", "user.email", "test@example.test"]);
        std::fs::write(repo.join("AGENTS.md"), "Original\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-qm", "Initial"]);
        std::fs::write(repo.join("AGENTS.md"), "Changed  \n").unwrap();
        std::fs::write(repo.join("source.rs"), "code\n").unwrap();
        git(&["add", "."]);
        git(&["commit", "-qm", "Mixed change"]);
        let report = inspect(repo, &git(&["rev-parse", "HEAD"]), true).unwrap();
        assert_eq!(report.paths, ["AGENTS.md", "source.rs"]);
        assert!(report.diagnostics.contains("trailing whitespace"));
        assert!(report.diff.as_deref().unwrap().contains("+Changed"));
        assert!(inspect(repo, "--all", true).is_err());
    }
}
