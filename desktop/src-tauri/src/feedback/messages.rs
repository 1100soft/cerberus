use super::*;

fn attachment_name(mail: &mailparse::ParsedMail<'_>) -> Option<String> {
    let disposition = mail.get_content_disposition();
    let filename = disposition.params.get("filename").or_else(|| mail.ctype.params.get("name"));
    if disposition.disposition != mailparse::DispositionType::Attachment &&
        matches!(mail.ctype.mimetype.as_str(), "image/png" | "image/jpeg" | "image/gif" | "image/webp") &&
        mail.headers.get_first_value("Content-ID").is_some_and(|id| !id.trim().trim_matches(['<', '>']).is_empty()) {
        return None;
    }
    if disposition.disposition == mailparse::DispositionType::Attachment || filename.is_some() ||
        mail.ctype.mimetype == "application/pdf" {
        return Some(filename.cloned().unwrap_or_else(|| "Attachment".into()));
    }
    None
}

fn attachment_parts<'a, 'b>(mail: &'a mailparse::ParsedMail<'b>, parts: &mut Vec<(&'a mailparse::ParsedMail<'b>, String)>) {
    if let Some(name) = attachment_name(mail) {
        parts.push((mail, name));
        return;
    }
    for part in &mail.subparts {
        attachment_parts(part, parts);
    }
}

fn text_parts(
    mail: &mailparse::ParsedMail<'_>,
    body: &mut String,
    html: &mut String,
    images: &mut std::collections::HashMap<String, String>,
) {
    let disposition = mail.get_content_disposition();
    let mime = mail.ctype.mimetype.as_str();
    let cid = mail
        .headers
        .get_first_value("Content-ID")
        .unwrap_or_default()
        .trim()
        .trim_matches(['<', '>'])
        .to_owned();
    if !cid.is_empty()
        && matches!(
            mime,
            "image/png" | "image/jpeg" | "image/gif" | "image/webp"
        )
        && disposition.disposition != mailparse::DispositionType::Attachment
    {
        if let Ok(bytes) = mail.get_body_raw() {
            use base64::engine::general_purpose::STANDARD;
            images.insert(
                cid,
                format!("data:{mime};base64,{}", STANDARD.encode(bytes)),
            );
        }
        return;
    }
    if attachment_name(mail).is_some() {
        return;
    }
    if mime == "text/plain" {
        if let Ok(text) = mail.get_body() {
            body.push_str(&text);
            body.push('\n');
        }
    } else if mime == "text/html" {
        if let Ok(text) = mail.get_body() {
            html.push_str(&text);
        }
    }
    for part in &mail.subparts {
        text_parts(part, body, html, images);
    }
}
pub(super) fn parse(
    bytes: &[u8],
    reference: MailRef,
    timestamp: i64,
    include_body: bool,
) -> Result<Mail, String> {
    let mail = mailparse::parse_mail(bytes).map_err(|_| "Cannot parse this email")?;
    let mut body = String::new();
    let mut attachments = vec![];
    let mut html = String::new();
    let mut images = std::collections::HashMap::new();
    if include_body {
        text_parts(&mail, &mut body, &mut html, &mut images);
        let mut parts = Vec::new();
        attachment_parts(&mail, &mut parts);
        attachments = parts.into_iter().map(|(_, name)| name).collect();
    }
    let message_id = mail
        .headers
        .get_first_value("Message-ID")
        .unwrap_or_default();
    Ok(Mail {
        reference: MailRef {
            message_id,
            ..reference
        },
        subject: mail.headers.get_first_value("Subject").unwrap_or_default(),
        from: mail.headers.get_first_value("From").unwrap_or_default(),
        reply_to: mail
            .headers
            .get_first_value("Reply-To")
            .or_else(|| mail.headers.get_first_value("From"))
            .unwrap_or_default(),
        in_reply_to: mail
            .headers
            .get_first_value("In-Reply-To")
            .unwrap_or_default(),
        references: mail
            .headers
            .get_first_value("References")
            .unwrap_or_default(),
        date: mail.headers.get_first_value("Date").unwrap_or_default(),
        timestamp,
        body,
        html,
        inline_images: images,
        read: false,
        starred: false,
        attachments,
    })
}
fn search_uids(s: &mut Session, query: &str) -> Result<Vec<u32>, String> {
    Ok(s
        .uid_search(query)
        .map_err(|_| "Cannot list mailbox messages")?
        .into_iter()
        .collect())
}
/// First page searches the newest UID window, then the whole mailbox only when
/// that window does not hold a full page. Older pages keep an explicit upper bound.
fn recent_message_uids(s: &mut Session, uid_next: Option<u32>) -> Result<Vec<u32>, String> {
    let Some(highest) = uid_next.and_then(|next| next.checked_sub(1)).filter(|uid| *uid >= 1) else {
        return search_uids(s, "UNDELETED");
    };
    let start = highest.saturating_sub(399).max(1);
    let ids = search_uids(s, &format!("UID {start}:{highest} UNDELETED"))?;
    if ids.len() >= 50 || start == 1 {
        return Ok(ids);
    }
    search_uids(s, "UNDELETED")
}
pub(super) fn list(s: &mut Session, name: &str, before: Option<u32>) -> Result<Vec<Mail>, String> {
    let mailbox=select_mailbox(s,name,None)?;
    let validity=mailbox.uid_validity.ok_or("Server omitted UIDVALIDITY")?;
    if mailbox.exists==0||before.is_some_and(|uid|uid<=1){return Ok(vec![]);}
    let mut ids: Vec<_> = if let Some(uid) = before {
        search_uids(s, &format!("UID 1:{} UNDELETED", uid - 1))?
    } else {
        recent_message_uids(s, mailbox.uid_next)?
    }
    .into_iter()
    .filter(|id| before.is_none_or(|before| *id < before))
    .collect();
    ids.sort_unstable();
    ids.reverse();
    ids.truncate(50);
    if ids.is_empty() {
        return Ok(vec![]);
    }
    let set = ids.iter().map(u32::to_string).collect::<Vec<_>>().join(",");
    let fetched = s
        .uid_fetch(set, "(UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (MESSAGE-ID SUBJECT FROM REPLY-TO DATE IN-REPLY-TO REFERENCES CONTENT-TYPE CONTENT-TRANSFER-ENCODING)])")
        .map_err(|_| "Cannot read message headers")?;
    let mut rows = vec![];
    for item in fetched.iter() {
        if let (Some(uid), Some(bytes)) = (item.uid, item.header()) {
            let mut parsed = parse(
                bytes,
                MailRef {
                    folder: name.into(),
                    validity,
                    uid,
                    message_id: String::new(),
                },
                item.internal_date()
                    .map(|d| d.timestamp_millis())
                    .unwrap_or(0),
                false,
            )?;
            parsed.read = item.flags().contains(&imap::types::Flag::Seen);
            parsed.starred = item.flags().contains(&imap::types::Flag::Flagged);
            rows.push(parsed);
        }
    }
    rows.sort_by(|a, b| b.reference.uid.cmp(&a.reference.uid));
    Ok(rows)
}
pub(super) fn message_header(s: &mut Session, r: &MailRef) -> Result<Mail, String> {
    select(s, &r.folder, Some(r.validity))?;
    let rows = s
        .uid_fetch(r.uid.to_string(), "(UID BODY.PEEK[HEADER])")
        .map_err(|_| "Cannot read message headers")?;
    let row = rows
        .iter()
        .find(|row| row.uid == Some(r.uid))
        .ok_or("This message was moved or removed; refresh the mailbox")?;
    let mail = parse(
        row.header().ok_or("Message headers unavailable")?,
        r.clone(),
        0,
        false,
    )?;
    if !r.message_id.is_empty() && mail.reference.message_id != r.message_id {
        return Err("Message identity changed; refresh the mailbox".into());
    }
    Ok(mail)
}
pub(super) fn read(s: &mut Session, r: &MailRef) -> Result<Mail, String> {
    select(s, &r.folder, Some(r.validity))?;
    let sizes = s
        .uid_fetch(r.uid.to_string(), "(UID RFC822.SIZE)")
        .map_err(|_| "Cannot read message size")?;
    if sizes
        .iter()
        .find(|i| i.uid == Some(r.uid))
        .ok_or("This message was moved or removed; refresh the mailbox")?
        .size
        .unwrap_or(MAX_MESSAGE + 1)
        > MAX_MESSAGE
    {
        return Err("Message exceeds the 2 MB reader limit; open it in your mail client".into());
    }
    let rows = s
        .uid_fetch(r.uid.to_string(), "(UID FLAGS INTERNALDATE BODY.PEEK[])")
        .map_err(|_| "Cannot read email")?;
    let row = rows
        .iter()
        .find(|i| i.uid == Some(r.uid))
        .ok_or("This message was moved or removed; refresh the mailbox")?;
    let mut mail = parse(
        row.body().ok_or("Message body is unavailable")?,
        r.clone(),
        row.internal_date()
            .map(|d| d.timestamp_millis())
            .unwrap_or(0),
        true,
    )?;
    if !r.message_id.is_empty() && mail.reference.message_id != r.message_id {
        return Err("Message identity changed; refresh the mailbox".into());
    }
    mail.read = row.flags().contains(&imap::types::Flag::Seen);
    mail.starred = row.flags().contains(&imap::types::Flag::Flagged);
    Ok(mail)
}
const MAX_ATTACHMENT: usize = 10_000_000;
const MAX_ATTACHMENT_MESSAGE: u32 = 16_000_000;

fn save_attachment(bytes: &[u8], reference: &MailRef, index: usize, directory: &Path) -> Result<serde_json::Value, String> {
    use std::io::Write;
    let mail = mailparse::parse_mail(bytes).map_err(|_| "Cannot parse this email")?;
    if mail.headers.get_first_value("Message-ID").as_deref().unwrap_or_default() != reference.message_id {
        return Err("Message identity changed; refresh the mailbox".into());
    }
    let mut parts = Vec::new();
    attachment_parts(&mail, &mut parts);
    let (part, filename) = parts.get(index).ok_or("Attachment index is out of range")?;
    let data = part.get_body_raw().map_err(|_| "Cannot decode this attachment")?;
    if data.len() > MAX_ATTACHMENT {
        return Err("Attachment exceeds the 10 MB download limit".into());
    }
    let extension = if data.starts_with(b"%PDF-") { ".pdf" } else { ".attachment" };
    let mut file = tempfile::Builder::new().prefix("attachment-").suffix(extension)
        .tempfile_in(directory).map_err(|_| "Cannot create temporary attachment file")?;
    file.write_all(&data).map_err(|_| "Cannot save temporary attachment")?;
    let (_, path) = file.keep().map_err(|_| "Cannot retain temporary attachment")?;
    Ok(serde_json::json!({"path":path,"filename":filename,"mimeType":part.ctype.mimetype,"size":data.len()}))
}

fn attachment_message(s: &mut Session, reference: &MailRef) -> Result<Vec<u8>, String> {
    if reference.message_id.is_empty() {
        return Err("Use the complete message reference returned by the mailbox".into());
    }
    select(s, &reference.folder, Some(reference.validity))?;
    let sizes = s.uid_fetch(reference.uid.to_string(), "(UID RFC822.SIZE)")
        .map_err(|_| "Cannot read message size")?;
    let size = sizes.iter().find(|row| row.uid == Some(reference.uid))
        .ok_or("This message was moved or removed; refresh the mailbox")?
        .size.unwrap_or(MAX_ATTACHMENT_MESSAGE + 1);
    if size > MAX_ATTACHMENT_MESSAGE {
        return Err("Message exceeds the 16 MB attachment retrieval limit".into());
    }
    let rows = s.uid_fetch(reference.uid.to_string(), "(UID BODY.PEEK[])")
        .map_err(|_| "Cannot read email attachment")?;
    let bytes = rows.iter().find(|row| row.uid == Some(reference.uid))
        .and_then(|row| row.body()).ok_or("Message body is unavailable; refresh the mailbox")?;
    if bytes.len() > MAX_ATTACHMENT_MESSAGE as usize {
        return Err("Message exceeds the 16 MB attachment retrieval limit".into());
    }
    Ok(bytes.to_vec())
}

pub(super) fn download_attachment(s: &mut Session, reference: &MailRef, index: usize, directory: &Path) -> Result<serde_json::Value, String> {
    save_attachment(&attachment_message(s, reference)?, reference, index, directory)
}

pub(super) fn list_attachments(s: &mut Session, reference: &MailRef) -> Result<serde_json::Value, String> {
    let bytes = attachment_message(s, reference)?;
    let mail = mailparse::parse_mail(&bytes).map_err(|_| "Cannot parse this email")?;
    if mail.headers.get_first_value("Message-ID").as_deref().unwrap_or_default() != reference.message_id {
        return Err("Message identity changed; refresh the mailbox".into());
    }
    let mut parts = Vec::new();
    attachment_parts(&mail, &mut parts);
    Ok(serde_json::json!(parts.into_iter().enumerate().map(|(index, (part, filename))|
        serde_json::json!({"attachmentIndex":index,"filename":filename,"mimeType":part.ctype.mimetype})).collect::<Vec<_>>()))
}


pub(super) fn email(
    c: &Config,
    to: &str,
    subject: &str,
    text: &str,
    parent: Option<&MailRef>,
    id: Option<String>,
) -> Result<Message, String> {
    if text.len() > 1_000_000 {
        return Err("Email text exceeds 1 MB".into());
    }
    let mut builder = Message::builder()
        .from(c.address.parse().map_err(|_| "Invalid sender")?)
        .to(to.parse().map_err(|_| "Invalid recipient")?)
        .subject(subject)
        .header(ContentType::TEXT_PLAIN);
    if let Some(parent) = parent.filter(|p| !p.message_id.is_empty()) {
        builder = builder
            .in_reply_to(parent.message_id.clone())
            .references(parent.message_id.clone());
    }
    if let Some(id) = id {
        builder = builder.message_id(Some(id));
    }
    builder
        .body(text.to_owned())
        .map_err(|_| "Cannot construct email; check its headers".into())
}

pub(super) fn reply(
    s: &mut Session,
    c: &Config,
    secret: &str,
    request: &Request,
    r: &MailRef,
) -> Result<serde_json::Value, String> {
    if request.action == "send" && !c.allow_send {
        return Err("Sending is disabled for this project mailbox. Save a draft or explicitly enable sending in Email settings.".into());
    }
    let source = message_header(s, r)?;
    let subject = if source.subject.to_lowercase().starts_with("re:") {
        source.subject.clone()
    } else {
        format!("Re: {}", source.subject)
    };
    // Honor the original Reply-To (reporting forms use it), never an arbitrary recipient from agent input.
    let id = if request.action == "send" {
        if !valid_id(&request.operation_id) {
            return Err("Sending requires a stable operationId (letters, digits, hyphens). Reuse it when checking an uncertain send.".into());
        }
        Some(format!(
            "<cerberus-{}@cerberus.local>",
            request.operation_id
        ))
    } else {
        None
    };
    let mut outgoing = c.clone();
    outgoing.address = selected_sender(c, &request.sender)?;
    let message = email(
        &outgoing,
        &source.reply_to,
        &subject,
        &request.text,
        Some(r),
        id.clone(),
    )?;
    let raw = message.formatted();
    if request.action == "draft" {
        ensure(s, &c.drafts)?;
        s.append_with_flags(wire_folder(&c.drafts), raw, &[imap::types::Flag::Draft])
            .map_err(|_| "Could not save reply draft")?;
        return Ok(serde_json::json!({"saved":"draft"}));
    }
    if !c.allow_send {
        return Err("Sending is disabled for this project mailbox. Save a draft or explicitly enable sending in Email settings.".into());
    }
    let id = id.unwrap();
    ensure(s, &c.sent)?;
    select(s, &c.sent, None)?;
    if !s
        .uid_search(format!("HEADER Message-ID {}", quote(&id)?))
        .map_err(|_| "Cannot check Sent for a previous send")?
        .is_empty()
    {
        return Ok(serde_json::json!({"sent":true,"alreadySent":true}));
    }
    // A receipt is written BEFORE SMTP. An uncertain SMTP result is never blindly retried.
    ensure(s, &c.metadata)?;
    select(s, &c.metadata, None)?;
    if !s
        .uid_search(format!("HEADER Message-ID {}", quote(&id)?))
        .map_err(|_| "Cannot check send receipt")?
        .is_empty()
    {
        return Err("This send was already attempted and its outcome is uncertain. Inspect Sent and the recipient conversation before sending again with a new operation ID.".into());
    }
    let marker=email(c,&c.address,"Cerberus send attempt",&format!("Attempted reply to message {}. Check Sent before retrying. No reply content is stored here.",identity(r)),None,Some(id.clone()))?;
    s.append_with_flags(
        wire_folder(&c.metadata),
        marker.formatted(),
        &[imap::types::Flag::Seen],
    )
    .map_err(|_| "Cannot save send attempt receipt")?;
    let mut tls = TlsParameters::builder(c.smtp_host.clone());
    if !c.certificate_path.is_empty() {
        tls = tls.add_root_certificate(
            Certificate::from_pem(
                &fs::read(&c.certificate_path)
                    .map_err(|_| "Cannot read trusted SMTP certificate")?,
            )
            .map_err(|_| "Invalid SMTP certificate")?,
        );
    }
    let tls = tls.build().map_err(|_| "Cannot configure SMTP TLS")?;
    let transport = SmtpTransport::builder_dangerous(&c.smtp_host)
        .port(c.smtp_port)
        .tls(if c.smtp_security == "starttls" {
            Tls::Required(tls)
        } else {
            Tls::Wrapper(tls)
        })
        .timeout(Some(TIMEOUT))
        .credentials(Credentials::new(c.username.clone(), secret.into()))
        .build();
    transport.send(&message).map_err(|_|"SMTP delivery failed or is uncertain. Inspect Sent before retrying; Cerberus will not resend this operation automatically.")?;
    s.append_with_flags(wire_folder(&c.sent),raw,&[imap::types::Flag::Seen]).map_err(|_|"SMTP accepted the reply, but saving the Sent copy failed. Do not resend; check delivery in your mail client.")?;
    Ok(serde_json::json!({"sent":true}))
}

pub(super) fn update_flag(s: &mut Session, r: &MailRef, flag: &str) -> Result<serde_json::Value, String> {
    let command = match flag {
        "read" => "+FLAGS.SILENT (\\Seen)",
        "unread" => "-FLAGS.SILENT (\\Seen)",
        "star" => "+FLAGS.SILENT (\\Flagged)",
        "unstar" => "-FLAGS.SILENT (\\Flagged)",
        _ => return Err("Unknown email flag".into()),
    };
    message_header(s, r)?;
    s.uid_store(r.uid.to_string(), command)
        .map_err(|_| "Cannot update email flags")?;
    Ok(serde_json::json!({"updated":true}))
}

#[cfg(test)]
mod attachment_tests {
    use super::*;

    #[test]
    fn download_preserves_bytes_and_checks_identity_and_index() {
        let message = b"Message-ID: <receipt@example.org>\r\nContent-Type: multipart/mixed; boundary=test\r\n\r\n--test\r\nContent-Type: text/plain\r\n\r\nReceipt\r\n--test\r\nContent-Type: application/pdf; name=receipt.pdf\r\nContent-Disposition: attachment; filename=../../receipt.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERi0xLjQK\r\n--test--\r\n";
        let reference = MailRef { message_id: "<receipt@example.org>".into(), ..Default::default() };
        let directory = tempfile::tempdir().unwrap();
        let parsed = parse(message, reference.clone(), 0, true).unwrap();
        assert_eq!(parsed.attachments.len(), 1);
        let downloaded = save_attachment(message, &reference, 0, directory.path()).unwrap();
        let path = Path::new(downloaded["path"].as_str().unwrap());
        assert_eq!(path.parent(), Some(directory.path()));
        assert_eq!(path.extension().unwrap(), "pdf");
        assert_eq!(std::fs::read(path).unwrap(), b"%PDF-1.4\n");
        assert_eq!(downloaded["filename"], parsed.attachments[0]);
        assert!(save_attachment(message, &reference, 1, directory.path()).is_err());
        let wrong = MailRef { message_id: "<different@example.org>".into(), ..reference };
        assert!(save_attachment(message, &wrong, 0, directory.path()).is_err());
    }
}
