use super::*;

pub(super) fn identity(r: &MailRef) -> String {
    if !r.message_id.is_empty() {
        r.message_id.clone()
    } else {
        format!("{}:{}:{}", r.folder, r.validity, r.uid)
    }
}
pub(super) fn receipt_key(subscription: &str, since: i64, folder: &str) -> String {
    URL_SAFE_NO_PAD.encode(format!("{subscription}:{since}:{folder}"))
}
pub(super) fn subscription_key(request: &Request, folder: &str) -> String {
    let subscription = if request.scope.is_empty() {
        request.subscription.clone()
    } else {
        format!("{}:{}", request.scope, request.subscription)
    };
    receipt_key(&subscription, request.since, folder)
}
pub(super) fn receipt_ids(
    s: &mut Session,
    c: &Config,
    key: &str,
) -> Result<std::collections::HashSet<String>, String> {
    ensure(s, &c.metadata)?;
    select(s, &c.metadata, None)?;
    let ids = s
        .uid_search(format!(
            "UNDELETED HEADER X-Cerberus-Subscription {}",
            quote(key)?
        ))
        .map_err(|_| "Cannot read automation receipts")?;
    if ids.is_empty() {
        return Ok(Default::default());
    }
    let mut result = std::collections::HashSet::new();
    // Header-only retrieval; no mail content is downloaded for scheduler state.
    for chunk in ids.into_iter().collect::<Vec<_>>().chunks(200) {
        let rows = s
            .uid_fetch(
                chunk
                    .iter()
                    .map(u32::to_string)
                    .collect::<Vec<_>>()
                    .join(","),
                "(UID BODY.PEEK[HEADER])",
            )
            .map_err(|_| "Cannot read automation receipt headers")?;
        for row in rows.iter() {
            if let Some(raw) = row.header() {
                if let Ok((headers, _)) = mailparse::parse_headers(raw) {
                    if let Some(value) = headers.get_first_value("X-Cerberus-Event") {
                        result.insert(value);
                    }
                }
            }
        }
    }
    Ok(result)
}
// Capture a server-side UID watermark on the first successful observation.
// UID arrival order also detects OLD messages moved into a watched folder.
pub(super) fn baseline(
    s: &mut Session,
    c: &Config,
    key: &str,
    name: &str,
) -> Result<Option<(u32, u32)>, String> {
    select(s, &c.metadata, None)?;
    let ids = s
        .uid_search(format!("HEADER X-Cerberus-Baseline {}", quote(key)?))
        .map_err(|_| "Cannot read feedback baseline")?;
    let old = if let Some(id) = ids.into_iter().max() {
        let rows = s
            .uid_fetch(id.to_string(), "(UID BODY.PEEK[HEADER])")
            .map_err(|_| "Cannot read feedback watermark")?;
        rows.iter().find_map(|row| {
            row.header()
                .and_then(|raw| mailparse::parse_headers(raw).ok())
                .and_then(|(headers, _)| headers.get_first_value("X-Cerberus-Watermark"))
                .and_then(|value| {
                    let (a, b) = value.split_once(':')?;
                    Some((a.parse::<u32>().ok()?, b.parse::<u32>().ok()?))
                })
        })
    } else {
        None
    };
    let mailbox = s
        .select(wire_folder(name))
        .map_err(|_| format!("Cannot open watched folder {name}"))?;
    let validity = mailbox.uid_validity.ok_or("Server omitted UIDVALIDITY")?;
    if let Some((previous, uid)) = old {
        if previous == validity {
            return Ok(Some((validity, uid)));
        }
    }
    let highest = mailbox
        .uid_next
        .ok_or("Server omitted UIDNEXT")?
        .saturating_sub(1);
    let raw=format!("From: {}\r\nTo: {}\r\nSubject: Cerberus email observation baseline\r\nDate: {}\r\nMessage-ID: <{}@cerberus.local>\r\nX-Cerberus-Baseline: {}\r\nX-Cerberus-Watermark: {}:{}\r\n\r\nExisting messages are excluded. Later arrivals and messages moved here are eligible.\r\n",c.address,c.address,chrono::Utc::now().to_rfc2822(),uuid::Uuid::new_v4(),key,validity,highest);
    s.append_with_flags(wire_folder(&c.metadata), raw, &[imap::types::Flag::Seen])
        .map_err(|_| "Cannot save feedback baseline")?;
    if old.is_some() {
        return Err("The watched mailbox was reset. Monitoring restarted with a new baseline; existing messages were not replayed.".into());
    }
    Ok(None)
}
pub(super) fn acknowledge(s: &mut Session, c: &Config, request: &Request, r: &MailRef) -> Result<(), String> {
    if !valid_id(&request.subscription) {
        return Err("Invalid feedback automation identifier".into());
    }
    let key = subscription_key(request, &r.folder);
    let event = URL_SAFE_NO_PAD.encode(identity(r));
    if receipt_ids(s, c, &key)?.contains(&event) {
        return Ok(());
    }
    let raw=format!("From: {}\r\nTo: {}\r\nSubject: Cerberus automation receipt\r\nDate: {}\r\nMessage-ID: <{}@cerberus.local>\r\nX-Cerberus-Subscription: {}\r\nX-Cerberus-Event: {}\r\nContent-Type: text/plain; charset=utf-8\r\n\r\nThis feedback was dispatched to automation {}. The original email stays in its mailbox.\r\n",c.address,c.address,chrono::Utc::now().to_rfc2822(),uuid::Uuid::new_v4(),key,event,request.subscription);
    s.append_with_flags(wire_folder(&c.metadata), raw, &[imap::types::Flag::Seen])
        .map_err(|_| "Cannot save automation receipt; the action was not started".into())
}

pub(super) fn poll(
    s: &mut Session,
    c: &Config,
    request: &Request,
    name: &str,
) -> Result<serde_json::Value, String> {
    if !valid_id(&request.subscription) || request.since <= 0 {
        return Err("Email trigger needs an identifier and observation start time".into());
    }
    if name == c.metadata || name == c.sent || name == c.drafts || name == c.notes {
        return Err("Do not watch internal, draft or sent folders; choose a email folder".into());
    }
    let key = subscription_key(request, name);
    let handled = receipt_ids(s, c, &key)?;
    let baseline = baseline(s, c, &key, name)?;
    let Some((validity, after)) = baseline else {
        return Ok(serde_json::json!([]));
    };
    let mailbox = select_mailbox(s, name, Some(validity))?;
    // Bridge rejects UID ranges on empty folders, and a reversed `start:*`
    // range can include old messages. Bound this read to the SELECT snapshot.
    let highest = mailbox
        .uid_next
        .ok_or("Server omitted UIDNEXT")?
        .saturating_sub(1);
    let Some(first) = after.checked_add(1) else {
        return Ok(serde_json::json!([]));
    };
    if mailbox.exists == 0 || first > highest {
        return Ok(serde_json::json!([]));
    }
    let mut ids: Vec<_> = s
        .uid_search(format!("UID {first}:{highest} UNDELETED"))
        .map_err(|error| format!("Cannot search email arrivals in {name}: {error}"))?
        .into_iter()
        .filter(|uid| *uid >= first && *uid <= highest)
        .collect();
    ids.sort_unstable();
    let mut events = vec![];
    for chunk in ids.chunks(100) {
        let rows = s
            .uid_fetch(
                chunk
                    .iter()
                    .map(u32::to_string)
                    .collect::<Vec<_>>()
                    .join(","),
                "(UID BODY.PEEK[HEADER])",
            )
            .map_err(|_| "Cannot read email arrival headers")?;
        for row in rows.iter() {
            if let Some(uid) = row.uid {
                let parsed = row.header().and_then(|raw| mailparse::parse_headers(raw).ok());
                let message_id = parsed.as_ref().and_then(|(headers, _)| headers.get_first_value("Message-ID")).unwrap_or_default();
                let mut recipients = Vec::new();
                if let Some((headers, _)) = parsed {
                    for field in ["To", "Cc", "Delivered-To", "X-Original-To"] {
                        for value in headers.get_all_values(field) {
                            if let Ok(addresses) = mailparse::addrparse(&value) {
                                for address in addresses.iter() {
                                    match address {
                                        mailparse::MailAddr::Single(address) => recipients.push(address.addr.clone()),
                                        mailparse::MailAddr::Group(group) => recipients.extend(group.addrs.iter().map(|address| address.addr.clone())),
                                    }
                                }
                            }
                        }
                    }
                }
                let reference = MailRef {
                    folder: name.into(),
                    validity,
                    uid,
                    message_id,
                };
                if !handled.contains(&URL_SAFE_NO_PAD.encode(identity(&reference))) {
                    events.push((reference, recipients));
                }
            }
        }
        if events.len() >= 50 {
            break;
        }
    }
    events.sort_by_key(|event| event.0.uid);
    events.truncate(50);
    Ok(serde_json::json!(events.into_iter().map(|(reference, recipients)| {
        let mut value = serde_json::json!(reference);
        value["recipients"] = serde_json::json!(recipients);
        value
    }).collect::<Vec<_>>()))
}
