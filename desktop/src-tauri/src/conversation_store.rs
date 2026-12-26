//! Durable per-conversation storage, independent of the WebView quota.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{File, OpenOptions},
    path::{Path, PathBuf},
    sync::Mutex,
};
#[derive(Serialize, Deserialize)]
pub struct Cursor {
    updated: i64,
    id: String,
}
#[derive(Serialize)]
pub struct Page {
    records: Vec<Value>,
    next: Option<Cursor>,
}
const PAGE_BYTES: usize = 4_000_000;
const PAGE_ROWS: usize = 32;

pub struct ConversationStore(Mutex<Connection>, PathBuf, Mutex<Option<File>>);
impl ConversationStore {
    pub fn open(root: &Path) -> Result<Self, String> {
        let connection =
            Connection::open(root.join("agent-conversations.db")).map_err(|e| e.to_string())?;
        connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY, updated INTEGER NOT NULL, payload TEXT NOT NULL); CREATE INDEX IF NOT EXISTS conversation_order ON conversations(updated DESC, id DESC); CREATE TABLE IF NOT EXISTS architect_state (id INTEGER PRIMARY KEY CHECK (id = 1), revision INTEGER NOT NULL, payload TEXT NOT NULL);").map_err(|e|e.to_string())?;
        Ok(Self(
            Mutex::new(connection),
            root.join("architect-coordinator.lock"),
            Mutex::new(None),
        ))
    }
    fn claim_architect_owner(&self) -> Result<(), String> {
        let mut owner = self.2.lock().map_err(|e| e.to_string())?;
        if owner.is_some() {
            return Ok(());
        }
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&self.1)
            .map_err(|e| e.to_string())?;
        file.try_lock()
            .map_err(|_| "Another Cerberus process owns the Architect queue.".to_owned())?;
        *owner = Some(file);
        Ok(())
    }
    pub fn architect_state(&self) -> Result<Value, String> {
        self.claim_architect_owner()?;
        let connection = self.0.lock().map_err(|e| e.to_string())?;
        let saved: Option<(i64, String)> = connection
            .query_row(
                "SELECT revision, payload FROM architect_state WHERE id=1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;
        match saved {
            Some((revision, payload)) => {
                let document: Value = serde_json::from_str(&payload).map_err(|e| e.to_string())?;
                Ok(serde_json::json!({"revision":revision, "document":document}))
            }
            None => Ok(serde_json::json!({"revision":0, "document":null})),
        }
    }

    /// Compare and replace the complete coordinator state in one SQLite transaction.
    /// A stale renderer cannot overwrite newer reservations or queued inputs.
    pub fn save_architect_state(&self, revision: i64, document: Value) -> Result<i64, String> {
        self.claim_architect_owner()?;
        if revision < 0
            || document["schema"] != 2
            || !document["turns"].is_array()
            || !document["conditions"].is_object()
            || !document["bindings"].is_object()
        {
            return Err("Invalid Architect coordinator state".into());
        }
        let payload = serde_json::to_string(&document).map_err(|e| e.to_string())?;
        if payload.len() > 16_000_000 {
            return Err("Architect queue exceeds the 16 MB state limit".into());
        }
        let mut connection = self.0.lock().map_err(|e| e.to_string())?;
        let transaction = connection
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let current: i64 = transaction
            .query_row(
                "SELECT revision FROM architect_state WHERE id=1",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?
            .unwrap_or(0);
        if current != revision {
            return Err(
                "Architect coordinator changed in another session. Reload before dispatching."
                    .into(),
            );
        }
        let next = revision
            .checked_add(1)
            .ok_or("Architect revision exhausted")?;
        transaction.execute("INSERT INTO architect_state VALUES (1,?1,?2) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload", params![next,payload])
            .map_err(|e| e.to_string())?;
        transaction.commit().map_err(|e| e.to_string())?;
        Ok(next)
    }
    pub fn save(&self, chat: Value) -> Result<(), String> {
        let id = chat["id"].as_str().ok_or("Missing conversation ID")?;
        if id.is_empty()
            || id.len() > 128
            || !id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err("Invalid conversation ID".into());
        }
        if !chat["messages"].is_array()
            || !chat["repositoryId"].is_string()
            || !chat["profile"].is_object()
        {
            return Err("Invalid conversation record".into());
        }
        let updated = chat["updatedAt"]
            .as_i64()
            .ok_or("Missing conversation timestamp")?;
        let payload = serde_json::to_string(&chat).map_err(|e| e.to_string())?;
        if payload.len() > 16_000_000 {
            return Err("Conversation exceeds the 16 MB record limit".into());
        }
        self.0.lock().map_err(|e|e.to_string())?.execute("INSERT INTO conversations VALUES (?1,?2,?3) ON CONFLICT(id) DO UPDATE SET updated=excluded.updated,payload=excluded.payload WHERE excluded.updated >= conversations.updated",params![id,updated,payload]).map_err(|e|e.to_string())?;
        Ok(())
    }
    pub fn page(&self, before: Option<Cursor>) -> Result<Page, String> {
        let connection = self.0.lock().map_err(|e| e.to_string())?;
        let mut statement = connection
            .prepare(
                "SELECT id, updated, payload FROM conversations
             WHERE (?1 IS NULL OR updated < ?1 OR (updated = ?1 AND id < ?2))
             ORDER BY updated DESC, id DESC LIMIT ?3",
            )
            .map_err(|e| e.to_string())?;
        let mut rows = statement
            .query(params![
                before.as_ref().map(|cursor| cursor.updated),
                before.as_ref().map(|cursor| cursor.id.as_str()),
                PAGE_ROWS + 1
            ])
            .map_err(|e| e.to_string())?;
        let mut records = Vec::new();
        let mut cursor = None;
        let mut bytes: usize = 0;
        while let Some(row) = rows.next().map_err(|e| e.to_string())? {
            let payload: String = row.get(2).map_err(|e| e.to_string())?;
            if records.len() == PAGE_ROWS
                || !records.is_empty() && bytes + payload.len() > PAGE_BYTES
            {
                return Ok(Page {
                    records,
                    next: cursor,
                });
            }
            cursor = Some(Cursor {
                id: row.get(0).map_err(|e| e.to_string())?,
                updated: row.get(1).map_err(|e| e.to_string())?,
            });
            bytes += payload.len();
            records.push(serde_json::from_str(&payload).map_err(|e| e.to_string())?);
        }
        Ok(Page {
            records,
            next: None,
        })
    }
    pub fn read(&self, id: &str, repository_id: &str) -> Result<Option<Value>, String> {
        let connection = self.0.lock().map_err(|e| e.to_string())?;
        let payload: Option<String> = connection.query_row(
            "SELECT payload FROM conversations WHERE id = ?1 AND json_extract(payload, '$.repositoryId') = ?2",
            params![id, repository_id], |row| row.get(0)
        ).optional().map_err(|e| e.to_string())?;
        payload
            .map(|content| serde_json::from_str(&content).map_err(|e| e.to_string()))
            .transpose()
    }
    pub fn list(&self) -> Result<Vec<Value>, String> {
        let connection = self.0.lock().map_err(|e| e.to_string())?;
        let mut query = connection
            .prepare("SELECT payload FROM conversations ORDER BY updated DESC")
            .map_err(|e| e.to_string())?;
        let rows = query
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.map(|row| {
            serde_json::from_str(&row.map_err(|e| e.to_string())?).map_err(|e| e.to_string())
        })
        .collect()
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn architect_state_persists_and_rejects_stale_reservations() {
        let root = tempfile::tempdir().unwrap();
        let store = ConversationStore::open(root.path()).unwrap();
        let other = ConversationStore::open(root.path()).unwrap();
        let mut queued = serde_json::json!({"schema":2,"turns":[{"id":"turn","state":"queued"}],"conditions":{},"bindings":{}});
        assert_eq!(store.save_architect_state(0, queued.clone()).unwrap(), 1);
        queued["turns"][0]["state"] = "dispatching".into();
        assert_eq!(store.save_architect_state(1, queued.clone()).unwrap(), 2);
        assert!(store.save_architect_state(1, queued.clone()).is_err());
        assert!(other.architect_state().is_err());
        assert!(other.save_architect_state(2, queued.clone()).is_err());
        drop(store);
        let reopened = ConversationStore::open(root.path()).unwrap();
        assert_eq!(
            reopened.architect_state().unwrap(),
            serde_json::json!({"revision":2,"document":queued})
        );
    }
    #[test]
    fn pages_keep_equal_timestamp_records_and_scope_direct_reads() {
        let root = tempfile::tempdir().unwrap();
        let store = ConversationStore::open(root.path()).unwrap();
        for id in ["published", "architect"] {
            store
                .save(serde_json::json!({
                    "id":id,"repositoryId":"repo","profile":{},"messages":[],
                    "updatedAt":20,"activity":"a".repeat(3_000_000)
                }))
                .unwrap();
        }
        let first = store.page(None).unwrap();
        assert_eq!(first.records[0]["id"], "published");
        let second = store.page(first.next).unwrap();
        assert_eq!(second.records[0]["id"], "architect");
        assert!(second.next.is_none());
        assert!(store.read("architect", "other").unwrap().is_none());
        assert!(store.read("architect", "repo").unwrap().is_some());
    }

    #[test]
    fn large_completed_records_survive_reopen_and_late_stream_updates() {
        let root = tempfile::tempdir().unwrap();
        let store = ConversationStore::open(root.path()).unwrap();
        let chat = serde_json::json!({"id":"chat","repositoryId":"repo","profile":{},"messages":[],"updatedAt":20,"status":"Completed","activity":"a".repeat(6_000_000)});
        store.save(chat.clone()).unwrap();
        let mut stale = chat.clone();
        stale["updatedAt"] = 10.into();
        stale["status"] = "Working".into();
        store.save(stale).unwrap();
        drop(store);
        assert_eq!(
            ConversationStore::open(root.path())
                .unwrap()
                .list()
                .unwrap(),
            vec![chat]
        );
    }
}
