use super::*;

pub(super) fn path(root: &Path, id: &str) -> Result<std::path::PathBuf, String> {
    if !valid_id(id) {
        return Err("Invalid project identifier".into());
    }
    Ok(root.join("feedback-mailboxes").join(format!("{id}.json")))
}
pub fn config(root: &Path, id: &str) -> Result<Option<Config>, String> {
    let p = path(root, id)?;
    if !p.exists() {
        return Ok(None);
    }
    serde_json::from_slice(&fs::read(p).map_err(|e| e.to_string())?)
        .map(Some)
        .map_err(|e| e.to_string())
}
fn credential(id: &str) -> Result<keyring::Entry, String> {
    #[cfg(target_os = "linux")]
    let entry = keyring::Entry::new_with_target("GitCerberus", "dev.gitcerberus.feedback", id);
    #[cfg(not(target_os = "linux"))]
    let entry = keyring::Entry::new("dev.gitcerberus.feedback", id);
    entry.map_err(|_| {
        "Email credential storage is unavailable. Unlock or repair the system credential store."
            .into()
    })
}
pub(super) fn password(id: &str) -> Result<String, String> {
    credential(id)?.get_password().map_err(|e|match e {keyring::Error::NoEntry=>"Email mailbox password is missing. Open its settings and save the password again.".into(),_=>"Email credential storage is unavailable. Unlock or repair the system credential store before reconnecting.".into()})
}

pub(super) fn validate_connection(c: &Config) -> Result<(), String> {
    validate_sender_identity_names(c)?;
    if !c.webmail_url.trim().is_empty() {
        webmail_url(c)?;
    }
    if providers().iter().any(|provider| {
        provider["id"].as_str() == Some(c.provider.as_str()) && provider["auth"] == "oauth"
    }) {
        return Err("This provider requires OAuth mailbox sign-in, which Cerberus does not support yet. Password login is unavailable.".into());
    }
    c.address
        .parse::<lettre::message::Mailbox>()
        .map_err(|_| "Enter a valid sending email address")?;
    if c.sender_name.chars().any(char::is_control) {
        return Err("Invalid sender display name".into());
    }
    let mut senders = std::collections::HashSet::from([c.address.to_lowercase()]);
    let mut sender_ids = std::collections::HashSet::new();
    for sender in &c.sender_identities {
        sender
            .address
            .parse::<lettre::Address>()
            .map_err(|_| "Enter a valid sender identity address")?;
        if sender.name.chars().any(char::is_control)
            || (!sender.id.is_empty() && !sender_ids.insert(&sender.id))
            || ((sender.id.is_empty() || sender.id.starts_with("local:"))
                && !senders.insert(sender.address.to_lowercase()))
        {
            return Err(
                "Sender identities must have unique addresses and valid display names".into(),
            );
        }
    }
    if c.username.is_empty() || c.username.contains(['\r', '\n']) {
        return Err("Enter the mailbox username".into());
    }
    for (host, port, security) in [
        (&c.imap_host, c.imap_port, &c.imap_security),
        (&c.smtp_host, c.smtp_port, &c.smtp_security),
    ] {
        if host.is_empty()
            || host.chars().any(|c| c.is_whitespace() || c.is_control())
            || port == 0
            || !matches!(security.as_str(), "tls" | "starttls")
        {
            return Err("Both servers require a host, port and TLS or STARTTLS".into());
        }
    }
    Ok(())
}
pub(super) fn validate(c: &Config) -> Result<(), String> {
    if !c.enabled {
        return Ok(());
    }
    validate_connection(c)?;
    let folders = [&c.drafts, &c.sent, &c.notes, &c.metadata];
    for name in folders {
        folder(name)?;
    }
    if folders
        .iter()
        .enumerate()
        .any(|(index, name)| folders[..index].contains(name))
    {
        return Err("Drafts, Sent, Notes and automation receipts must use distinct folders".into());
    }
    Ok(())
}
// Import only public certificates; never persist an exported Bridge private key.
pub(super) fn import_certificate(root: &Path, id: &str, source: &str) -> Result<String, String> {
    use std::io::{Read, Write};
    path(root, id)?;
    if !fs::metadata(source)
        .map_err(|_| "Cannot read the selected certificate. Import it again.")?
        .is_file()
    {
        return Err("Choose a regular public certificate file".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(source)
        .map_err(|_| "Cannot read the selected certificate. Import it again.")?
        .take(262_145)
        .read_to_end(&mut bytes)
        .map_err(|_| "Cannot read the selected certificate")?;
    if bytes.len() > 262_144 {
        return Err("Certificate must be smaller than 256 KiB".into());
    }
    let pem = std::str::from_utf8(&bytes)
        .map_err(|_| "Choose a public PEM certificate")?
        .trim();
    if pem.contains("PRIVATE KEY") {
        return Err(
            "Choose the public certificate, not a private key or a file containing one.".into(),
        );
    }
    if !pem.starts_with("-----BEGIN CERTIFICATE-----")
        || !pem.ends_with("-----END CERTIFICATE-----")
        || pem.matches("-----BEGIN ").count() != 1
        || pem.matches("-----END ").count() != 1
    {
        return Err("Choose a single public PEM certificate file".into());
    }
    native_tls::Certificate::from_pem(pem.as_bytes())
        .map_err(|_| "Invalid public PEM certificate")?;
    let directory = root
        .join("feedback-mailboxes")
        .join("certificates")
        .join(id);
    // A saved app-managed copy remains stable across saves and source-file deletion.
    let selected = Path::new(source);
    if selected.is_absolute() && selected.parent() == Some(directory.as_path()) {
        return Ok(source.into());
    }
    fs::create_dir_all(&directory).map_err(|_| "Cannot create certificate storage")?;
    let destination = directory.join(format!("{}.pem", uuid::Uuid::new_v4()));
    let mut output =
        tempfile::NamedTempFile::new_in(&directory).map_err(|_| "Cannot import certificate")?;
    output
        .write_all(pem.as_bytes())
        .map_err(|_| "Cannot save imported certificate")?;
    output
        .persist(&destination)
        .map_err(|_| "Cannot finish certificate import")?;
    Ok(destination.to_string_lossy().into())
}
pub fn save(root: &Path, id: &str, mut c: Config, secret: Option<String>) -> Result<(), String> {
    let lock = mailbox_lock(root, id)?;
    let _guard = lock.lock().map_err(|_| "The mailbox operation queue failed inside Cerberus. Reopen the app and try again.")?;
    let snapshot=configuration_lock(root,id)?;
    let _snapshot=snapshot.lock().map_err(|_|"Mailbox settings are busy")?;
    c.sender_identity_name = c.sender_identity_name.trim().into();
    for sender in &mut c.sender_identities {
        sender.identity_name = sender.identity_name.trim().into();
    }
    validate(&c)?;
    // Never send a previously stored mailbox password to a newly selected server/account.
    if secret.as_ref().is_none_or(|value| value.is_empty())
        && config(root, id)?.is_some_and(|old| {
            old.username != c.username
                || old.imap_host != c.imap_host
                || old.smtp_host != c.smtp_host
        })
    {
        return Err(
            "Enter the new mailbox password before changing its account or servers.".into(),
        );
    }
    let p = path(root, id)?;
    if !c.certificate_path.is_empty() {
        c.certificate_path = import_certificate(root, id, &c.certificate_path)?;
    }
    if let Some(secret) = secret.filter(|s| !s.is_empty()) {
        let entry = credential(id)?;
        entry
            .set_password(&secret)
            .map_err(|_| "Could not save the mailbox password in the system credential store")?;
        if credential(id)?
            .get_password()
            .map_err(|_| "Could not verify the saved mailbox password")?
            != secret
        {
            return Err("Mailbox credential verification failed".into());
        }
    } else if c.enabled {
        password(id)?;
    }
    fs::create_dir_all(p.parent().unwrap()).map_err(|e| e.to_string())?;
    use std::io::Write;
    let mut output =
        tempfile::NamedTempFile::new_in(p.parent().unwrap()).map_err(|e| e.to_string())?;
    output
        .write_all(&serde_json::to_vec_pretty(&c).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    output.persist(p).map_err(|e| e.to_string())?;
    release_sessions(id);
    Ok(())
}
