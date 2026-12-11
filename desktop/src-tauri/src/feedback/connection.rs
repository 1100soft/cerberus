use super::*;

pub(super) fn tls_failure(stage: &str, detail: &str) -> String {
    let lower = detail.to_lowercase();
    let advice = if [
        "timed out",
        "timeout",
        "would block",
        "temporarily unavailable",
        "os error 11",
    ]
    .iter()
    .any(|word| lower.contains(word))
    {
        "The server did not complete the TLS handshake in time. Retry and check server availability or network access."
    } else if ["certificate", "issuer", "hostname", "verify failed"]
        .iter()
        .any(|word| lower.contains(word))
    {
        "Certificate verification failed. Check the hostname and trusted certificate; Proton Bridge may require importing its current certificate."
    } else {
        "The TLS connection was interrupted or rejected. Retry and verify the server port and TLS/STARTTLS mode."
    };
    format!("IMAP {stage} failed. {advice} Details: {detail}")
}

pub(super) fn connect(c: &Config, secret: &str) -> Result<Session, String> {
    let mut tls = native_tls::TlsConnector::builder();
    if !c.certificate_path.is_empty() {
        let bytes =
            fs::read(&c.certificate_path).map_err(|_| "Cannot read the trusted PEM certificate")?;
        tls.add_root_certificate(
            native_tls::Certificate::from_pem(&bytes)
                .map_err(|_| "Invalid trusted PEM certificate")?,
        );
    }
    let tls = tls
        .build()
        .map_err(|_| "Could not initialize mailbox TLS")?;
    let addresses = (c.imap_host.as_str(), c.imap_port)
        .to_socket_addrs()
        .map_err(|_| "Cannot resolve the IMAP server")?;
    let mut stream = None;
    for address in addresses {
        if let Ok(value) = TcpStream::connect_timeout(&address, Duration::from_secs(3)) {
            stream = Some(value);
            break;
        }
    }
    let stream=stream.ok_or("Cannot connect to the IMAP server. Check the server, port and network; Proton requires Bridge running locally.")?;
    stream
        .set_read_timeout(Some(TIMEOUT))
        .map_err(|e| e.to_string())?;
    stream
        .set_write_timeout(Some(TIMEOUT))
        .map_err(|e| e.to_string())?;
    let client = if c.imap_security == "starttls" {
        let mut plain = imap::Client::new(stream);
        plain
            .read_greeting()
            .map_err(|_| "Cannot read IMAP greeting")?;
        plain
            .secure(&c.imap_host, &tls)
            .map_err(|error| tls_failure("STARTTLS", &error.to_string()))?
    } else {
        let mut client = imap::Client::new(
            tls.connect(&c.imap_host, stream)
                .map_err(|error| tls_failure("TLS", &error.to_string()))?,
        );
        client
            .read_greeting()
            .map_err(|_| "Cannot read IMAP greeting")?;
        client
    };
    client
        .login(&c.username, secret)
        .map_err(|_| "IMAP login failed. Check the username and app/Bridge password.".into())
}

pub(super) struct LiveSession {pub(super) fingerprint:String,pub(super) session:Session}
pub(super) struct MailboxSessions {pub(super) slots:[Mutex<Option<LiveSession>>;2]}
fn session_pools()->&'static Mutex<HashMap<String,Arc<MailboxSessions>>> {
    static POOLS:OnceLock<Mutex<HashMap<String,Arc<MailboxSessions>>>>=OnceLock::new();
    POOLS.get_or_init(||Mutex::new(HashMap::new()))
}
fn connection_fingerprint(c:&Config)->String {
    format!("{}\n{}\n{}\n{}\n{}",c.imap_host,c.imap_port,c.imap_security,c.username,c.certificate_path)
}
fn sessions_for(id:&str)->Result<Arc<MailboxSessions>,String> {
    let mut pools=session_pools().lock().map_err(|_| "The mailbox connection pool failed inside Cerberus. Reopen the app and try again.")?;
    Ok(pools.entry(id.to_owned()).or_insert_with(||Arc::new(MailboxSessions{slots:[Mutex::new(None),Mutex::new(None)]})).clone())
}
pub(super) fn release_sessions(id:&str) {
    let pool=session_pools().lock().ok().and_then(|mut pools|pools.remove(id));
    if let Some(pool)=pool {
        for slot in &pool.slots {
            if let Ok(mut guard)=slot.lock() {
                if let Some(mut live)=guard.take() {let _=live.session.logout();}
            }
        }
    }
}
pub(super) fn lock_session_slot(
    pool: &MailboxSessions,
    prefer: usize,
) -> std::sync::MutexGuard<'_, Option<LiveSession>> {
    use std::sync::{LockResult, MutexGuard, TryLockError};

    fn recover<'a>(
        slot: &Mutex<Option<LiveSession>>,
        result: LockResult<MutexGuard<'a, Option<LiveSession>>>,
    ) -> MutexGuard<'a, Option<LiveSession>> {
        match result {
            Ok(guard) => guard,
            Err(error) => {
                let mut guard = error.into_inner();
                // A panic may interrupt the IMAP exchange. Close that connection
                // without issuing any more commands on it.
                *guard = None;
                slot.clear_poison();
                guard
            }
        }
    }

    for slot in [&pool.slots[prefer], &pool.slots[1 - prefer]] {
        match slot.try_lock() {
            Ok(guard) => return guard,
            Err(TryLockError::Poisoned(error)) => return recover(slot, Err(error)),
            Err(TryLockError::WouldBlock) => {}
        }
    }
    let slot = &pool.slots[prefer];
    recover(slot, slot.lock())
}
fn prepare_slot(slot:&mut Option<LiveSession>,fingerprint:&str,c:&Config,secret:&str)->Result<(),String> {
    if slot.as_ref().is_some_and(|live|live.fingerprint!=fingerprint) {
        if let Some(mut live)=slot.take() {let _=live.session.logout();}
    }
    if slot.is_none() {*slot=Some(LiveSession{fingerprint:fingerprint.into(),session:connect(c,secret)?});}
    Ok(())
}
/// Interactive reads and folder scans use separate logged-in connections.
/// A dropped connection is discarded. Read-only work retries once; mutations do not.
fn run_on_session<T>(id:&str,c:&Config,secret:&str,overview:bool,mut op:impl FnMut(&mut Session)->Result<T,String>)->Result<T,(String,bool)> {
    let pool=sessions_for(id).map_err(|error|(error,false))?;
    let mut guard=lock_session_slot(&pool, usize::from(overview));
    if let Err(error)=prepare_slot(&mut guard,&connection_fingerprint(c),c,secret) {return Err((error,true));}
    let session=&mut guard.as_mut().unwrap().session;
    match op(session) {
        Ok(value)=>Ok(value),
        Err(error)=>{
            let dead=session.noop().is_err();
            if dead {let _=session.logout();*guard=None;}
            Err((error,dead))
        }
    }
}
pub(super) fn with_session<T>(id:&str,c:&Config,secret:&str,overview:bool,read_only:bool,mut op:impl FnMut(&mut Session)->Result<T,String>)->Result<T,String> {
    match run_on_session(id,c,secret,overview,&mut op) {
        Ok(value)=>Ok(value),
        Err((_,true)) if read_only=>run_on_session(id,c,secret,overview,&mut op).map_err(|(error,_)|error),
        Err((error,_))=>Err(error),
    }
}
