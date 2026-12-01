//! Durable per-conversation storage, independent of the WebView quota.
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{path::Path, sync::Mutex};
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

pub struct ConversationStore(Mutex<Connection>);
impl ConversationStore {
    pub fn open(root: &Path) -> Result<Self, String> {
        let connection =
            Connection::open(root.join("agent-conversations.db")).map_err(|e| e.to_string())?;
        connection.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY, updated INTEGER NOT NULL, payload TEXT NOT NULL); CREATE INDEX IF NOT EXISTS conversation_order ON conversations(updated DESC, id DESC);").map_err(|e|e.to_string())?;
        Ok(Self(Mutex::new(connection)))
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
