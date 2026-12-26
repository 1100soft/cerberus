//! Azure DevOps Services adapter. Tokens stay in the system credential store.
use crate::{
    db::Database,
    git::GitService,
    github::{CiPollError, CiRun, RepositoryEvent},
    models::{Identity, ImportResult},
};
use base64::{engine::general_purpose::STANDARD, Engine};
use reqwest::{
    blocking::{Client, Response},
    Method,
};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{path::Path, process::Command, time::Duration};
use url::Url;

#[derive(Debug, PartialEq)]
pub struct Remote {
    pub organization: String,
    pub project: String,
    pub repository: String,
}

fn organization_valid(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 100
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

fn organization_from_input(value: &str) -> Result<String, String> {
    let value = value.trim();
    let with_scheme = value
        .starts_with("dev.azure.com/")
        .then(|| format!("https://{value}"));
    let parsed = Url::parse(with_scheme.as_deref().unwrap_or(value)).ok();
    let organization = if let Some(url) = parsed.as_ref() {
        if url.scheme() != "https"
            || url.host_str() != Some("dev.azure.com")
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
        {
            return Err("Paste an Azure DevOps URL starting with https://dev.azure.com/.".into());
        }
        url.path_segments()
            .and_then(|mut segments| segments.next())
            .unwrap_or("")
    } else {
        value
    };
    if !organization_valid(organization) {
        return Err("Enter the organization name or paste its Azure DevOps URL.".into());
    }
    Ok(organization.to_ascii_lowercase())
}

pub fn token_settings_url(organization: &str) -> Result<Url, String> {
    Ok(url(&[
        &organization_from_input(organization)?,
        "_usersSettings",
        "tokens",
    ]))
}

fn segment_valid(value: &str) -> bool {
    !value.trim().is_empty()
        && value.len() <= 256
        && value != "."
        && value != ".."
        && !value.contains(['/', '\\', '\0'])
        && !value.chars().any(char::is_control)
}

fn decode(segment: &str) -> String {
    let encoded = segment.replace('+', "%2B").replace('&', "%26");
    url::form_urlencoded::parse(format!("v={encoded}").as_bytes())
        .next()
        .map(|(_, value)| value.into_owned())
        .unwrap_or_default()
}

pub fn remote(value: &str) -> Option<Remote> {
    let ssh = value
        .strip_prefix("git@ssh.dev.azure.com:")
        .map(|path| format!("ssh://git@ssh.dev.azure.com/{path}"));
    let url = Url::parse(ssh.as_deref().unwrap_or(value)).ok()?;
    if url.password().is_some()
        || url.port().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return None;
    }
    let host = url.host_str()?;
    let parts: Vec<_> = url
        .path()
        .trim_end_matches('/')
        .trim_start_matches('/')
        .split('/')
        .collect();
    let (organization, project, repository) = match (url.scheme(), host, parts.as_slice()) {
        ("https", "dev.azure.com", [org, project, "_git", repo]) => (*org, *project, *repo),
        ("ssh", "ssh.dev.azure.com", ["v3", org, project, repo]) => (*org, *project, *repo),
        ("https", host, [project, "_git", repo]) if host.ends_with(".visualstudio.com") => {
            (host.strip_suffix(".visualstudio.com")?, *project, *repo)
        }
        _ => return None,
    };
    let remote = Remote {
        organization: decode(organization).to_ascii_lowercase(),
        project: decode(project),
        repository: decode(repository),
    };
    (organization_valid(&remote.organization)
        && segment_valid(&remote.project)
        && segment_valid(&remote.repository))
    .then_some(remote)
}

fn url(parts: &[&str]) -> Url {
    let mut url = Url::parse("https://dev.azure.com").expect("fixed Azure DevOps URL");
    url.path_segments_mut()
        .expect("Azure DevOps base path")
        .extend(parts);
    url
}

impl Remote {
    pub fn web_url(&self) -> Url {
        url(&[&self.organization, &self.project, "_git", &self.repository])
    }
}

pub fn permitted_url(value: &str) -> bool {
    let Ok(target) = Url::parse(value) else {
        return false;
    };
    if target.scheme() != "https"
        || target.host_str() != Some("dev.azure.com")
        || target.port().is_some()
        || !target.username().is_empty()
        || target.password().is_some()
    {
        return false;
    }
    if remote(value).is_some() {
        return true;
    }
    let parts: Vec<_> = target.path().trim_start_matches('/').split('/').collect();
    let numeric = |value: &str| value.parse::<u64>().is_ok_and(|number| number > 0);
    match parts.as_slice() {
        [org, project, "_git", repo, "pullrequest", id] => {
            organization_valid(org)
                && segment_valid(&decode(project))
                && segment_valid(&decode(repo))
                && numeric(id)
                && target.query().is_none()
        }
        [org, project, "_build", "results"] => {
            organization_valid(org)
                && segment_valid(&decode(project))
                && target
                    .query_pairs()
                    .collect::<Vec<_>>()
                    .as_slice()
                    .first()
                    .is_some_and(|(key, value)| key == "buildId" && numeric(value))
                && target.query_pairs().count() == 1
        }
        _ => false,
    }
}

fn credential(id: &str) -> Result<keyring::Entry, String> {
    let user = format!("azure:{id}");
    #[cfg(target_os = "linux")]
    let entry = keyring::Entry::new_with_target("GitCerberus", "dev.gitcerberus.app", &user);
    #[cfg(not(target_os = "linux"))]
    let entry = keyring::Entry::new("dev.gitcerberus.app", &user);
    entry.map_err(|error| format!("Azure DevOps credential storage is unavailable: {error}"))
}

fn token(id: &str) -> Result<String, String> {
    credential(id)?.get_password().map_err(|error| match error {
        keyring::Error::NoEntry => "Azure DevOps token missing. Reconnect the identity.".into(),
        error => format!("Azure DevOps credential storage is unavailable: {error}"),
    })
}

pub fn disconnect(identity: &Identity) -> Result<(), String> {
    if identity.azure_organization.is_none() {
        return Err("Choose an Azure DevOps identity.".into());
    }
    match credential(&identity.id)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!(
            "Could not remove the Azure DevOps credential: {error}"
        )),
    }
}

fn error(kind: &str, message: impl Into<String>) -> CiPollError {
    CiPollError {
        kind: kind.into(),
        message: message.into(),
        retry_after_seconds: None,
    }
}

struct Api {
    client: Client,
    token: String,
}
impl Api {
    fn new(token: String) -> Result<Self, CiPollError> {
        let client = Client::builder()
            .user_agent("GitCerberus/0.1")
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| error("transport", "Could not initialize Azure DevOps access."))?;
        Ok(Self { client, token })
    }

    fn request(
        &self,
        method: Method,
        mut endpoint: Url,
        query: &[(&str, &str)],
        body: Option<serde_json::Value>,
    ) -> Result<Response, CiPollError> {
        endpoint
            .query_pairs_mut()
            .append_pair("api-version", "7.1")
            .extend_pairs(query.iter().copied());
        let mut request = self
            .client
            .request(method, endpoint)
            .basic_auth("", Some(&self.token))
            .header("Accept", "application/json");
        if let Some(body) = body {
            request = request.json(&body);
        }
        let response = request.send().map_err(|failure| {
            error(
                if failure.is_timeout() {
                    "timeout"
                } else {
                    "transport"
                },
                "Azure DevOps request failed. Check the network connection.",
            )
        })?;
        let status = response.status();
        if status.is_success()
            && response
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .is_some_and(|v| v.contains("application/json"))
        {
            return Ok(response);
        }
        let retry_after = response
            .headers()
            .get("retry-after")
            .and_then(|x| x.to_str().ok())
            .and_then(|x| x.parse().ok());
        let (kind, message) = match status.as_u16() {
            200..=399 | 401 => ("authentication", "Azure DevOps did not accept the credential. Reconnect the assigned identity."),
            403 | 404 => ("access", "Azure DevOps denied access or could not find this resource. Check the organization, project permissions and token scopes."),
            409 => ("configuration", "The Azure repository already exists. Link it instead."),
            429 => ("rateLimit", "Azure DevOps rate limit reached."),
            500..=599 => ("server", "Azure DevOps is temporarily unavailable."),
            _ => ("response", "Azure DevOps rejected the request."),
        };
        Err(CiPollError {
            kind: kind.into(),
            message: format!("{message} (HTTP {status})"),
            retry_after_seconds: retry_after,
        })
    }

    fn get<T: DeserializeOwned>(
        &self,
        endpoint: Url,
        query: &[(&str, &str)],
    ) -> Result<T, CiPollError> {
        read_json(self.request(Method::GET, endpoint, query, None)?)
    }
}

fn read_json<T: DeserializeOwned>(response: Response) -> Result<T, CiPollError> {
    response
        .json()
        .map_err(|_| error("response", "Azure DevOps returned an invalid response."))
}

#[derive(Deserialize)]
struct Rows<T> {
    value: Vec<T>,
}
#[derive(Clone, Deserialize, Serialize)]
struct Project {
    name: String,
    #[serde(default)]
    visibility: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repository {
    id: String,
    name: String,
    project: Project,
    default_branch: Option<String>,
    #[serde(default)]
    is_disabled: bool,
}

fn project_list(api: &Api, org: &str) -> Result<Vec<Project>, CiPollError> {
    let mut rows = Vec::new();
    let mut continuation = String::new();
    loop {
        let mut query = vec![("$top", "100")];
        if !continuation.is_empty() {
            query.push(("continuationToken", &continuation));
        }
        let response = api.request(Method::GET, url(&[org, "_apis", "projects"]), &query, None)?;
        let next = response
            .headers()
            .get("x-ms-continuationtoken")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_owned();
        rows.extend(read_json::<Rows<Project>>(response)?.value);
        if next.is_empty() {
            return Ok(rows);
        }
        if next == continuation {
            return Err(error("response", "Azure DevOps repeated a project page."));
        }
        continuation = next;
    }
}

pub fn connect(
    db: &Database,
    existing: Option<String>,
    organization: &str,
    pat: &str,
) -> Result<Identity, String> {
    let org = organization_from_input(organization)?;
    let pat = pat.trim();
    if pat.is_empty() || pat.chars().any(char::is_whitespace) {
        return Err("Paste the token value shown after selecting Create in Azure DevOps.".into());
    }
    let previous = if let Some(id) = existing {
        let identity = find_identity(db, &id)?;
        if identity.azure_organization.as_deref() != Some(&org) {
            return Err("Add a separate identity for a different organization.".into());
        }
        Some(identity)
    } else {
        None
    };
    let id = previous
        .as_ref()
        .map(|identity| identity.id.clone())
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let api = Api::new(pat.into()).map_err(|e| e.message)?;
    api.get::<Rows<Project>>(url(&[&org, "_apis", "projects"]), &[("$top", "1")])
        .map_err(|error| error.message)?;
    api.get::<Rows<Repository>>(url(&[&org, "_apis", "git", "repositories"]), &[])
        .map_err(|e| e.message)?;
    credential(&id)?
        .set_password(pat)
        .map_err(|error| format!("Could not save the Azure DevOps token: {error}"))?;
    if token(&id)? != pat {
        return Err("Could not verify the saved Azure DevOps token.".into());
    }
    if let Some(mut identity) = previous {
        identity.connected = true;
        return Ok(identity);
    }
    db.save_azure_identity(&id, &org)
}

pub fn find_identity(db: &Database, id: &str) -> Result<Identity, String> {
    db.identities()?
        .into_iter()
        .find(|identity| identity.id == id && identity.azure_organization.is_some())
        .ok_or_else(|| "Choose an Azure DevOps identity.".into())
}

pub fn connection(identity: &Identity) -> (bool, Option<String>) {
    let result = (|| {
        let org = identity
            .azure_organization
            .as_deref()
            .ok_or("Azure organization missing")?;
        let api = Api::new(token(&identity.id)?).map_err(|e| e.message)?;
        api.get::<Rows<Project>>(url(&[org, "_apis", "projects"]), &[("$top", "1")])
            .map_err(|e| e.message)?;
        Ok::<_, String>(())
    })();
    match result {
        Ok(()) => (true, None),
        Err(error) => (false, Some(error)),
    }
}

pub fn projects(db: &Database, id: &str) -> Result<Vec<String>, String> {
    let identity = find_identity(db, id)?;
    let org = identity.azure_organization.as_deref().unwrap();
    let api = Api::new(token(id)?).map_err(|e| e.message)?;
    let mut names: Vec<_> = project_list(&api, org)
        .map_err(|e| e.message)?
        .into_iter()
        .map(|p| p.name)
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    Ok(names)
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    repositories: Vec<CatalogRepository>,
    warnings: Vec<String>,
    failed_identity_ids: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CatalogRepository {
    id: String,
    provider: &'static str,
    name: String,
    full_name: String,
    owner: String,
    private: bool,
    html_url: String,
    default_branch: Option<String>,
    identity_id: String,
}

impl Catalog {
    pub fn assign_unambiguous_identities(&self, db: &Database) -> Result<(), String> {
        for repo in db
            .list()?
            .into_iter()
            .filter(|repo| repo.identity.is_none())
        {
            let Some(remote) = repo.canonical_remote.as_deref().and_then(remote) else {
                continue;
            };
            let url = remote.web_url();
            let mut candidates = self
                .repositories
                .iter()
                .filter(|item| item.html_url.eq_ignore_ascii_case(url.as_str()));
            if let Some(identity) = candidates.next().filter(|_| candidates.next().is_none()) {
                db.assign_identity(&repo.id, &identity.identity_id)?;
            }
        }
        Ok(())
    }
}

pub fn catalog(db: &Database) -> Result<Catalog, String> {
    let mut catalog = Catalog::default();
    for identity in db.identities()? {
        let Some(org) = identity.azure_organization.as_deref() else {
            continue;
        };
        let result = token(&identity.id).and_then(|secret| {
            let api = Api::new(secret).map_err(|e| e.message)?;
            api.get::<Rows<Repository>>(url(&[org, "_apis", "git", "repositories"]), &[])
                .map_err(|e| e.message)
        });
        match result {
            Ok(rows) => {
                for row in rows.value.into_iter().filter(|row| !row.is_disabled) {
                    let remote = Remote {
                        organization: org.into(),
                        project: row.project.name,
                        repository: row.name,
                    };
                    if !segment_valid(&remote.project) || !segment_valid(&remote.repository) {
                        continue;
                    }
                    catalog.repositories.push(CatalogRepository {
                        id: row.id,
                        provider: "azure",
                        full_name: format!("{}/{}/{}", org, remote.project, remote.repository),
                        html_url: remote.web_url().into(),
                        name: remote.repository,
                        owner: org.into(),
                        private: row.project.visibility != "public",
                        default_branch: row
                            .default_branch
                            .as_deref()
                            .map(branch_name)
                            .map(str::to_owned),
                        identity_id: identity.id.clone(),
                    });
                }
            }
            Err(error) => {
                catalog.failed_identity_ids.push(identity.id);
                catalog
                    .warnings
                    .push(format!("{}: {error}", identity.label));
            }
        }
    }
    Ok(catalog)
}

fn branch_name(value: &str) -> &str {
    value.strip_prefix("refs/heads/").unwrap_or(value)
}

fn scoped_api(db: &Database, identity: &str, remote: &Remote) -> Result<Api, CiPollError> {
    let account = find_identity(db, identity)?;
    if account.azure_organization.as_deref() != Some(&remote.organization) {
        return Err(error(
            "configuration",
            "Assign an Azure DevOps identity for this repository’s organization.",
        ));
    }
    Api::new(token(identity).map_err(crate::github::ci_credential_failure)?)
}

fn get_repository(api: &Api, remote: &Remote) -> Result<Repository, CiPollError> {
    api.get(
        url(&[
            &remote.organization,
            &remote.project,
            "_apis",
            "git",
            "repositories",
            &remote.repository,
        ]),
        &[],
    )
}

pub fn check_access(db: &Database, identity: &str, remote: &Remote) -> Result<(), String> {
    if identity.is_empty() {
        return Ok(());
    }
    let api = scoped_api(db, identity, remote).map_err(|e| e.message)?;
    get_repository(&api, remote)
        .map(|_| ())
        .map_err(|e| e.message)
}

pub fn prepare_creation(
    db: &Database,
    identity: &str,
    remote: Remote,
) -> Result<impl FnOnce() -> Result<String, String>, String> {
    let api = scoped_api(db, identity, &remote).map_err(|e| e.message)?;
    Ok(move || {
        let response = api
            .request(
                Method::POST,
                url(&[
                    &remote.organization,
                    &remote.project,
                    "_apis",
                    "git",
                    "repositories",
                ]),
                &[],
                Some(serde_json::json!({"name":remote.repository})),
            )
            .map_err(|e| e.message)?;
        let created: Repository = read_json(response).map_err(|e| e.message)?;
        let created = Remote {
            project: created.project.name,
            repository: created.name,
            ..remote
        };
        Ok(created.web_url().into())
    })
}

pub fn clone_repository(
    db: &Database,
    git: &GitService,
    id: &str,
    remote: Remote,
    parent: &Path,
) -> Result<ImportResult, String> {
    let api = scoped_api(db, id, &remote).map_err(|e| e.message)?;
    let repository = get_repository(&api, &remote).map_err(|e| e.message)?;
    if !segment_valid(&repository.name)
        || repository
            .name
            .contains([':', '*', '?', '"', '<', '>', '|'])
    {
        return Err("Azure DevOps repository name cannot be used as a local folder.".into());
    }
    let remote_url = remote.web_url();
    let destination = parent.join(repository.name);
    std::fs::create_dir(&destination).map_err(|e| e.to_string())?;
    let authorization = STANDARD.encode(format!(":{}", api.token));
    let result = Command::new("git")
        .args(["clone", "--", remote_url.as_str()])
        .arg(&destination)
        .env("GIT_CONFIG_COUNT", "2")
        .env(
            "GIT_CONFIG_KEY_0",
            "http.https://dev.azure.com/.extraHeader",
        )
        .env(
            "GIT_CONFIG_VALUE_0",
            format!("Authorization: Basic {authorization}"),
        )
        .env("GIT_CONFIG_KEY_1", "http.followRedirects")
        .env("GIT_CONFIG_VALUE_1", "false")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output();
    match result {
        Ok(output) if output.status.success() => {}
        other => {
            let _ = std::fs::remove_dir(&destination);
            let detail = match other {
                Ok(output) => String::from_utf8_lossy(&output.stderr)
                    .replace(&api.token, "[redacted]")
                    .replace(&authorization, "[redacted]"),
                Err(error) => error.to_string(),
            };
            return Err(format!("Azure DevOps clone failed: {detail}"));
        }
    }
    let existing = db.list()?.into_iter().find(|repo| {
        !repo.local_present
            && repo.canonical_remote.as_deref().is_some_and(|value| {
                crate::git::canonical_remote(value).eq_ignore_ascii_case(remote_url.as_str())
            })
    });
    let id_in_workspace = if let Some(existing) = existing {
        db.restore_clone_location(&existing.id, &destination)?;
        existing.id
    } else {
        db.import(git, &destination)?
    };
    db.assign_identity(&id_in_workspace, id)?;
    let repository = db
        .list()?
        .into_iter()
        .find(|repo| repo.id == id_in_workspace)
        .ok_or("Cloned project was not found")?;
    let repository = crate::scan(git, repository)?;
    db.save_snapshot(&id_in_workspace, &repository)?;
    Ok(ImportResult {
        repository,
        warnings: vec![],
    })
}

fn repository_scope(db: &Database, id: &str) -> Result<(Remote, Api, Repository), CiPollError> {
    let repo = db
        .list()?
        .into_iter()
        .find(|repo| repo.id == id)
        .ok_or_else(|| error("configuration", "Project is not linked on this device."))?;
    let remote = repo
        .canonical_remote
        .as_deref()
        .and_then(remote)
        .ok_or_else(|| error("configuration", "Project has no Azure Repos remote."))?;
    let identity = repo
        .identity
        .ok_or_else(|| error("configuration", "Assign an Azure DevOps identity."))?;
    let api = scoped_api(db, &identity.id, &remote)?;
    let repository = get_repository(&api, &remote)?;
    Ok((remote, api, repository))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Build {
    id: u64,
    source_branch: String,
    source_version: String,
    finish_time: Option<String>,
    result: Option<String>,
    reason: String,
    definition: Definition,
}
#[derive(Deserialize)]
struct Definition {
    #[serde(default)]
    id:Option<u64>,
    name: String,
}

fn build_run(build: Build, remote: &Remote) -> Option<CiRun> {
    if !matches!(build.reason.as_str(), "individualCI" | "batchedCI")
        || !sha_valid(&build.source_version)
    {
        return None;
    }
    let branch = build.source_branch.strip_prefix("refs/heads/")?;
    let conclusion = match build.result.as_deref()? {
        "succeeded" => "success",
        "failed" => "failure",
        _ => return None,
    };
    let mut details = url(&[&remote.organization, &remote.project, "_build", "results"]);
    details
        .query_pairs_mut()
        .append_pair("buildId", &build.id.to_string());
    Some(CiRun {
        id: build.id,
        workflow_id:build.definition.id,
        run_attempt: 1,
        name: build.definition.name,
        head_branch: Some(branch.into()),
        head_sha: build.source_version,
        conclusion: Some(conclusion.into()),
        updated_at: build.finish_time?,
        html_url: details.into(),
    })
}

fn sha_valid(value: &str) -> bool {
    value.len() == 40
        && value.bytes().all(|c| c.is_ascii_hexdigit())
        && value.bytes().any(|c| c != b'0')
}

pub fn ci_runs(db: &Database, id: &str) -> Result<Vec<CiRun>, CiPollError> {
    let (remote, api, repository) = repository_scope(db, id)?;
    let builds: Rows<Build> = api.get(
        url(&[
            &remote.organization,
            &remote.project,
            "_apis",
            "build",
            "builds",
        ]),
        &[
            ("repositoryId", &repository.id),
            ("repositoryType", "TfsGit"),
            ("statusFilter", "completed"),
            ("queryOrder", "finishTimeDescending"),
            ("$top", "100"),
        ],
    )?;
    Ok(builds
        .value
        .into_iter()
        .filter_map(|build| build_run(build, &remote))
        .collect())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Push {
    push_id: u64,
    date: String,
    #[serde(default)]
    ref_updates: Vec<RefUpdate>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefUpdate {
    name: String,
    new_object_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pull {
    pull_request_id: u64,
    source_ref_name: String,
    creation_date: String,
    closed_date: Option<String>,
    last_merge_source_commit: Option<RefCommit>,
    status: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefCommit {
    commit_id: String,
}

pub fn repository_events(db: &Database, id: &str) -> Result<Vec<RepositoryEvent>, CiPollError> {
    let (remote, api, repository) = repository_scope(db, id)?;
    let prefix: [&str; 6] = [
        &remote.organization,
        &remote.project,
        "_apis",
        "git",
        "repositories",
        &repository.id,
    ];
    let endpoint = |resource| {
        url(&[
            prefix[0], prefix[1], prefix[2], prefix[3], prefix[4], prefix[5], resource,
        ])
    };
    let pushes: Rows<Push> = api.get(
        endpoint("pushes"),
        &[("$top", "50"), ("searchCriteria.includeRefUpdates", "true")],
    )?;
    let pulls: Rows<Pull> = api.get(
        endpoint("pullrequests"),
        &[("$top", "50"), ("searchCriteria.status", "all")],
    )?;
    let mut events = Vec::new();
    for push in pushes.value {
        for update in push.ref_updates {
            let Some(branch) = update.name.strip_prefix("refs/heads/") else {
                continue;
            };
            if !sha_valid(&update.new_object_id) {
                continue;
            }
            events.push(RepositoryEvent {
                id: format!("azure:push:{}:{branch}", push.push_id),
                kind: "push".into(),
                branch: branch.into(),
                sha: Some(update.new_object_id),
                action: None,
                created_at: push.date.clone(),
                html_url: remote.web_url().into(),
            });
        }
    }
    for pull in pulls.value {
        let Some(branch) = pull.source_ref_name.strip_prefix("refs/heads/") else {
            continue;
        };
        let source = pull
            .last_merge_source_commit
            .and_then(|commit| sha_valid(&commit.commit_id).then_some(commit.commit_id));
        let mut actions = vec![("opened", pull.creation_date)];
        if let Some(date) = pull
            .closed_date
            .filter(|_| matches!(pull.status.as_str(), "completed" | "abandoned"))
        {
            actions.push(("closed", date));
        }
        let target = url(&[
            &remote.organization,
            &remote.project,
            "_git",
            &remote.repository,
            "pullrequest",
            &pull.pull_request_id.to_string(),
        ]);
        for (action, date) in actions {
            events.push(RepositoryEvent {
                id: format!("azure:pr:{}:{action}", pull.pull_request_id),
                kind: "pullRequest".into(),
                branch: branch.into(),
                sha: source.clone(),
                action: Some(action.into()),
                created_at: date,
                html_url: target.as_str().into(),
            });
        }
    }
    events.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    Ok(events)
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum CliRequest {
    Catalog,
    Projects {
        identity_id: String,
    },
    Connect {
        identity_id: Option<String>,
        organization: String,
        token: String,
    },
    Disconnect {
        identity_id: String,
    },
    Clone {
        identity_id: String,
        remote: String,
        parent: std::path::PathBuf,
    },
    Create {
        update: crate::models::RepositoryUpdate,
    },
    Runs {
        repository_id: String,
    },
    Events {
        repository_id: String,
    },
}

pub fn cli_main() -> Option<i32> {
    use std::io::Read;
    let mut args = std::env::args_os().skip(1);
    if args.next().as_deref() != Some(std::ffi::OsStr::new("--cerberus-azure")) {
        return None;
    }
    let result = (|| {
        let root = args
            .next()
            .ok_or("Usage: gitcerberus --cerberus-azure APP_DATA_DIRECTORY < request.json")?;
        if args.next().is_some() {
            return Err("Expected only the app data directory after --cerberus-azure.".into());
        }
        let mut input = String::new();
        std::io::stdin()
            .take(65_537)
            .read_to_string(&mut input)
            .map_err(|e| e.to_string())?;
        if input.len() > 65_536 {
            return Err("Azure DevOps command is too large.".into());
        }
        let request: CliRequest =
            serde_json::from_str(&input).map_err(|_| "Invalid Azure DevOps command JSON.")?;
        let path = Path::new(&root).join("gitcerberus.db");
        if !path.is_file() {
            return Err("Could not find the Cerberus workspace database.".into());
        }
        let write = matches!(
            request,
            CliRequest::Connect { .. }
                | CliRequest::Disconnect { .. }
                | CliRequest::Clone { .. }
                | CliRequest::Create { .. }
        );
        let db = if write {
            Database::open(path)?
        } else {
            Database::open_read_only(path)?
        };
        let value = match request {
            CliRequest::Catalog => serde_json::to_value(catalog(&db)?),
            CliRequest::Projects { identity_id } => {
                serde_json::to_value(projects(&db, &identity_id)?)
            }
            CliRequest::Connect {
                identity_id,
                organization,
                token,
            } => serde_json::to_value(connect(&db, identity_id, &organization, &token)?),
            CliRequest::Disconnect { identity_id } => {
                disconnect(&find_identity(&db, &identity_id)?)?;
                Ok(serde_json::json!({"disconnected":true}))
            }
            CliRequest::Clone {
                identity_id,
                remote: value,
                parent,
            } => {
                let remote = remote(&value).ok_or("Choose an Azure Repos URL.")?;
                serde_json::to_value(clone_repository(
                    &db,
                    &GitService::default(),
                    &identity_id,
                    remote,
                    &parent,
                )?)
            }
            CliRequest::Create { update } => {
                if update.host_type != "azure" {
                    return Err("Choose the Azure DevOps host type.".into());
                }
                serde_json::to_value(crate::repository_creation::create(
                    &db,
                    &GitService::default(),
                    update,
                )?)
            }
            CliRequest::Runs { repository_id } => {
                serde_json::to_value(ci_runs(&db, &repository_id).map_err(|e| e.message)?)
            }
            CliRequest::Events { repository_id } => {
                serde_json::to_value(repository_events(&db, &repository_id).map_err(|e| e.message)?)
            }
        };
        value.map_err(|e| e.to_string())
    })();
    match result {
        Ok(value) => {
            println!("{value}");
            Some(0)
        }
        Err(error) => {
            eprintln!("{error}");
            Some(1)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_settings_accept_org_names_and_azure_project_urls() {
        for value in ["Contoso", "https://dev.azure.com/Contoso/Example/_git/Repo"] {
            assert_eq!(
                token_settings_url(value).unwrap().as_str(),
                "https://dev.azure.com/contoso/_usersSettings/tokens"
            );
        }
        assert!(token_settings_url("https://dev.azure.com.example.org/contoso").is_err());
        assert!(token_settings_url("https://user:secret@dev.azure.com/contoso").is_err());
    }

    #[test]
    fn canonicalizes_cloud_https_ssh_and_legacy_remotes() {
        let expected = "https://dev.azure.com/org/My%20Project/_git/R+e";
        for value in [
            "https://org@dev.azure.com/org/My%20Project/_git/R%2Be",
            "git@ssh.dev.azure.com:v3/Org/My%20Project/R%2Be",
            "https://org.visualstudio.com/My%20Project/_git/R%2Be",
        ] {
            let remote = remote(value).unwrap();
            assert_eq!(remote.repository, "R+e");
            assert_eq!(remote.web_url().as_str(), expected);
        }
        for value in [
            "https://dev.azure.com.evil/org/p/_git/r",
            "https://dev.azure.com/org/p/_git/a%2Fb",
            "https://org:secret@dev.azure.com/org/p/_git/r",
        ] {
            assert!(remote(value).is_none());
        }
    }

    #[test]
    fn filters_non_ci_and_unsuccessful_resource_records() {
        let remote = remote("https://dev.azure.com/org/project/_git/repo").unwrap();
        let build = |reason: &str, result: &str| Build {
            id: 5,
            source_branch: "refs/heads/wip".into(),
            source_version: "a".repeat(40),
            finish_time: Some("2025-05-01T12:00:00Z".into()),
            reason: reason.into(),
            result: Some(result.into()),
            definition: Definition {
                id:None,
                name: "Desktop CI".into(),
            },
        };
        let run = build_run(build("batchedCI", "failed"), &remote).unwrap();
        assert_eq!(run.conclusion.as_deref(), Some("failure"));
        assert_eq!(run.head_branch.as_deref(), Some("wip"));
        assert!(build_run(build("manual", "failed"), &remote).is_none());
        assert!(build_run(build("individualCI", "canceled"), &remote).is_none());
    }
}
