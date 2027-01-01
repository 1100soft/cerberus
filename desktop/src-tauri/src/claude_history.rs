//! Read-only Claude Code transcript reader. Claude stores one JSONL transcript per local session.
use crate::codex::{Message, MessagePage, ThreadPage, ThreadSummary};
use serde_json::Value;
use std::{fs, io::{BufRead, BufReader}, path::{Path, PathBuf}};

fn root() -> Option<PathBuf> {
    std::env::var_os("GITCERBERUS_CLAUDE_PROJECTS_DIR").map(PathBuf::from)
        .or_else(|| std::env::var_os("CLAUDE_CONFIG_DIR").map(|p| PathBuf::from(p).join("projects")))
        .or_else(|| std::env::var_os("HOME").or_else(||std::env::var_os("USERPROFILE")).map(|p| PathBuf::from(p).join(".claude/projects")))
}
fn same_directory(a: &str, b: &Path) -> bool {
    let a=Path::new(a);
    a==b || a.canonicalize().ok().is_some_and(|path| Some(path)==b.canonicalize().ok())
}
fn content(value: &Value) -> String {
    if let Some(text)=value.as_str(){return text.to_owned()}
    value.as_array().into_iter().flatten()
        .filter(|block| block["type"]=="text")
        .filter_map(|block| block["text"].as_str())
        .collect::<Vec<_>>().join("\n")
}
fn events(file: &Path) -> impl Iterator<Item = Value> {
    fs::File::open(file).map(BufReader::new).into_iter().flat_map(|reader| reader.lines().map_while(Result::ok))
        .filter_map(|line| serde_json::from_str(&line).ok())
}
fn message(index: usize, event: &Value, cwd: &Path) -> Option<Message> {
    let role=event["type"].as_str()?;
    if !matches!(role,"user"|"assistant") || !same_directory(event["cwd"].as_str()?,cwd) {return None}
    let text=content(&event["message"]["content"]);
    if text.trim().is_empty(){return None}
    Some(Message{created_at:crate::codex::message_timestamp(&event["timestamp"]),id:event["uuid"].as_str().map(str::to_owned).unwrap_or_else(||format!("{index}")),role:role.into(),text,edits:vec![]})
}
fn transcript(file: &Path, cwd: &Path) -> Vec<Message> {
    events(file).enumerate().filter_map(|(index,event)|message(index,&event,cwd)).collect()
}
/// Claude Code wraps editor context, pasted text and slash commands in tags inside
/// the user's message. Keep what the user wrote and drop the surrounding markup.
fn authored_text(text: &str) -> String {
    const CONTEXT: [&str; 7] = ["ide_opened_file","ide_selection","ide_diagnostics","system-reminder","local-command-caveat","local-command-stdout","command-message"];
    const WRAPPERS: [&str; 3] = ["pasted_content","command-name","command-args"];
    let mut rest=text;
    let mut kept=String::new();
    while let Some(start)=rest.find('<') {
        kept.push_str(&rest[..start]);
        rest=&rest[start..];
        let name=rest[1..].trim_start_matches('/');
        let name=&name[..name.find(|c:char|!(c.is_ascii_alphanumeric()||c=='_'||c=='-')).unwrap_or(name.len())];
        let Some(end)=rest.find('>').filter(|_|CONTEXT.contains(&name)||WRAPPERS.contains(&name)) else {
            kept.push('<');
            rest=&rest[1..];
            continue;
        };
        let closing=format!("</{name}>");
        rest=match rest.find(&closing).filter(|_|CONTEXT.contains(&name)) {
            Some(close)=>&rest[close+closing.len()..],
            None=>&rest[end+1..],
        };
        kept.push(' ');
    }
    kept.push_str(rest);
    kept.split_whitespace().collect::<Vec<_>>().join(" ")
}
/// The session's own title, if Claude Code recorded one, and the opening request.
fn summary(file: &Path, cwd: &Path) -> Option<(Option<String>, String)> {
    let (mut renamed,mut generated,mut found,mut preview)=(None,None,false,String::new());
    for (index,event) in events(file).enumerate() {
        let title=|key:&str|event[key].as_str().map(str::trim).filter(|title|!title.is_empty()).map(str::to_owned);
        match event["type"].as_str() {
            Some("custom-title")=>renamed=title("customTitle").or(renamed),
            Some("ai-title")=>generated=title("aiTitle").or(generated),
            _=>if let Some(message)=message(index,&event,cwd) {
                found=true;
                if preview.is_empty() && message.role=="user" {preview=authored_text(&message.text).chars().take(180).collect();}
            }
        }
    }
    found.then(||(renamed.or(generated),preview))
}
fn files() -> Vec<PathBuf> {
    let Some(root)=root() else {return vec![]};
    fs::read_dir(root).into_iter().flatten().filter_map(Result::ok)
        .filter(|entry|entry.path().is_dir())
        .flat_map(|entry|fs::read_dir(entry.path()).into_iter().flatten().filter_map(Result::ok))
        .map(|entry|entry.path()).filter(|path|path.extension().is_some_and(|ext|ext=="jsonl"))
        .collect()
}
pub fn threads(cwd:&Path, archived:bool)->Result<ThreadPage,String>{
    if archived{return Ok(ThreadPage{data:vec![],next_cursor:None})}
    let mut data=Vec::new();
    for file in files(){
        let Some((name,preview))=summary(&file,cwd) else{continue};
        let Some(id)=file.file_stem().and_then(|name|name.to_str()) else{continue};
        let updated_at=file.metadata().and_then(|meta|meta.modified()).ok().and_then(|time|time.duration_since(std::time::UNIX_EPOCH).ok()).map(|time|time.as_secs() as i64).unwrap_or(0);
        data.push(ThreadSummary{id:id.into(),name,preview,cwd:cwd.to_string_lossy().into_owned(),updated_at,git_info:None,working:false});
    }
    data.sort_by(|a,b|b.updated_at.cmp(&a.updated_at));
    Ok(ThreadPage{data,next_cursor:None})
}
pub fn messages(cwd:&Path,id:&str)->Result<MessagePage,String>{
    if id.contains('/') || id.contains('\\') || id.contains("..") {return Err("Invalid Claude session ID".into())}
    let file=files().into_iter().find(|file|file.file_stem().is_some_and(|name|name==id) && !transcript(file,cwd).is_empty()).ok_or("Claude session not found in this directory")?;
    Ok(MessagePage{data:transcript(&file,cwd),next_cursor:None})
}
#[cfg(test)] mod tests {
    use super::*;
    #[test] fn reads_only_text_blocks(){assert_eq!(content(&serde_json::json!([{"type":"text","text":"hello"},{"type":"tool_use","name":"Bash"}])),"hello")}
    #[test] fn transcript_scopes_messages_to_repository(){
        let dir=tempfile::tempdir().unwrap();
        let repo=dir.path().join("repo");std::fs::create_dir(&repo).unwrap();
        let other=dir.path().join("other");std::fs::create_dir(&other).unwrap();
        let file=dir.path().join("session.jsonl");
        let events=[
            serde_json::json!({"type":"user","cwd":repo,"uuid":"u1","message":{"content":"Build it"}}),
            serde_json::json!({"type":"assistant","cwd":repo,"uuid":"a1","message":{"content":[{"type":"text","text":"Done"},{"type":"tool_use","name":"Bash"}]}}),
            serde_json::json!({"type":"user","cwd":other,"uuid":"u2","message":{"content":"Private"}}),
        ];
        std::fs::write(&file,events.iter().map(|event|event.to_string()).collect::<Vec<_>>().join("\n")).unwrap();
        let messages=transcript(&file,&repo);
        assert_eq!(messages.iter().map(|message|message.text.as_str()).collect::<Vec<_>>(),vec!["Build it","Done"]);
    }
    #[test] fn titles_leave_out_the_markup_claude_adds(){
        assert_eq!(authored_text("<ide_opened_file>The user opened /a/b.rs</ide_opened_file>Fix the\n title"),"Fix the title");
        assert_eq!(authored_text("<pasted_content id=\"a1\">\nPasted request\n</pasted_content>"),"Pasted request");
        assert_eq!(authored_text("<command-message>review</command-message><command-name>/review</command-name><command-args>12</command-args>"),"/review 12");
        assert_eq!(authored_text("Why is a<b and <div> broken?"),"Why is a<b and <div> broken?");
        assert_eq!(authored_text("<ide_selection>never closed"),"never closed");
    }
    #[test] fn recorded_titles_win_over_the_first_message(){
        let dir=tempfile::tempdir().unwrap();
        let file=dir.path().join("session.jsonl");
        let user=|text:&str|serde_json::json!({"type":"user","cwd":dir.path(),"message":{"content":text}});
        let write=|events:&[Value]|std::fs::write(&file,events.iter().map(Value::to_string).collect::<Vec<_>>().join("\n")).unwrap();
        write(&[user("<ide_opened_file>x</ide_opened_file>"),user("Real request")]);
        assert_eq!(summary(&file,dir.path()),Some((None,"Real request".into())));
        write(&[user("Real request"),serde_json::json!({"type":"ai-title","aiTitle":"First"}),serde_json::json!({"type":"ai-title","aiTitle":"Latest"})]);
        assert_eq!(summary(&file,dir.path()).unwrap().0.as_deref(),Some("Latest"));
        write(&[user("Real request"),serde_json::json!({"type":"custom-title","customTitle":"Mine"}),serde_json::json!({"type":"ai-title","aiTitle":"Later"})]);
        assert_eq!(summary(&file,dir.path()).unwrap().0.as_deref(),Some("Mine"));
        assert_eq!(summary(&file,&dir.path().join("other")),None);
    }
}
