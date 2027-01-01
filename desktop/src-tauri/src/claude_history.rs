//! Read-only Claude Code transcript reader. Claude stores one JSONL transcript per local session.
use crate::codex::{Message, MessagePage, ThreadPage, ThreadSummary};
use crate::project_checkouts::Checkouts;
use serde_json::Value;
use std::{collections::BTreeMap, fs, io::{BufRead, BufReader, Seek, SeekFrom}, path::{Path, PathBuf}, sync::Mutex, time::Duration};

fn root() -> Option<PathBuf> {
    std::env::var_os("GITCERBERUS_CLAUDE_PROJECTS_DIR").map(PathBuf::from)
        .or_else(|| std::env::var_os("CLAUDE_CONFIG_DIR").map(|p| PathBuf::from(p).join("projects")))
        .or_else(|| std::env::var_os("HOME").or_else(||std::env::var_os("USERPROFILE")).map(|p| PathBuf::from(p).join(".claude/projects")))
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
fn message(index: usize, event: &Value, cwd: &Checkouts) -> Option<Message> {
    let role=event["type"].as_str()?;
    if !matches!(role,"user"|"assistant") || !cwd.contains(Path::new(event["cwd"].as_str()?)) {return None}
    let text=content(&event["message"]["content"]);
    if text.trim().is_empty(){return None}
    Some(Message{created_at:crate::codex::message_timestamp(&event["timestamp"]),id:event["uuid"].as_str().map(str::to_owned).unwrap_or_else(||format!("{index}")),role:role.into(),text,edits:vec![]})
}
fn transcript(file: &Path, cwd: &Checkouts) -> Vec<Message> {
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
/// What a listing needs from one transcript. Claude Code only appends to these
/// files and they grow to tens of megabytes, so each pass reads what was added.
#[derive(Default, Clone)]
struct Scan {
    offset: u64,
    renamed: Option<String>,
    generated: Option<String>,
    /// Folders with messages, in order of appearance, and each one's latest branch.
    folders: Vec<(String, Option<String>)>,
    /// The first request written in each folder.
    openings: Vec<(String, String)>,
    /// The last turn has not finished. A closed or crashed session also leaves this set.
    unfinished: bool,
}
impl Scan {
    fn read(&mut self, file: &Path) -> std::io::Result<()> {
        let mut input=fs::File::open(file)?;
        if input.metadata()?.len()<self.offset {*self=Self::default()}
        input.seek(SeekFrom::Start(self.offset))?;
        let mut reader=BufReader::new(input);
        let mut line=Vec::new();
        while reader.read_until(b'\n',&mut line)?>0 {
            let event=serde_json::from_slice(&line);
            // The last line may still be being written. Read it again next time.
            if line.last()!=Some(&b'\n') && event.is_err() {break}
            self.offset+=line.len() as u64;
            if let Ok(event)=event {self.add(&event)}
            line.clear();
        }
        Ok(())
    }
    fn add(&mut self, event: &Value) {
        let title=|key:&str|event[key].as_str().map(str::trim).filter(|title|!title.is_empty()).map(str::to_owned);
        let role=match event["type"].as_str() {
            Some("custom-title")=>{self.renamed=title("customTitle").or(self.renamed.take());return}
            Some("ai-title")=>{self.generated=title("aiTitle").or(self.generated.take());return}
            Some(role @ ("user"|"assistant"))=>role,
            _=>return,
        };
        let text=content(&event["message"]["content"]);
        self.turn(role,event,&text);
        let Some(folder)=event["cwd"].as_str().filter(|_|!text.trim().is_empty()) else {return};
        let branch=event["gitBranch"].as_str().filter(|branch|!branch.is_empty()&&*branch!="HEAD").map(str::to_owned);
        match self.folders.iter_mut().find(|(known,_)|known==folder) {
            Some(known)=>known.1=branch,
            None=>self.folders.push((folder.into(),branch)),
        }
        if role=="user" && !self.openings.iter().any(|(known,_)|known==folder) {
            let opening:String=authored_text(&text).chars().take(180).collect();
            if !opening.is_empty() {self.openings.push((folder.into(),opening))}
        }
    }
    fn turn(&mut self, role: &str, event: &Value, text: &str) {
        let flag=|name:&str|event[name]==true;
        if flag("isSidechain") || flag("isMeta") || flag("isCompactSummary") {return}
        if role=="assistant" {
            self.unfinished=matches!(event["message"]["stop_reason"].as_str(),None|Some("tool_use"|"pause_turn"));
        } else if text.starts_with("[Request interrupted by user") {
            self.unfinished=false;
        } else if !text.starts_with("<command-") && !text.starts_with("<local-command-") {
            // Slash commands such as /clear add messages that no reply follows.
            self.unfinished=true;
        }
    }
    /// The conversation as it appears in a project, if any of it happened there.
    fn summary(&self, cwd: &Checkouts) -> Option<Summary> {
        let held:Vec<_>=self.folders.iter().filter(|(folder,_)|cwd.contains(Path::new(folder))).collect();
        // A session can move between checkouts. Work in the project folder decides.
        let (folder,branch)=held.iter().find(|(folder,_)|cwd.is_project(Path::new(folder))).or(held.first())?;
        let preview=self.openings.iter().find(|(known,_)|held.iter().any(|(folder,_)|folder==known)).map(|(_,text)|text.clone()).unwrap_or_default();
        Some(Summary{name:self.renamed.clone().or_else(||self.generated.clone()),preview,folder:folder.clone(),branch:branch.clone()})
    }
}
#[derive(Debug, PartialEq)]
struct Summary { name: Option<String>, preview: String, folder: String, branch: Option<String> }

fn scan(file: &Path) -> Scan {
    static SCANS: Mutex<BTreeMap<PathBuf,Scan>>=Mutex::new(BTreeMap::new());
    let mut scans=SCANS.lock().unwrap_or_else(|error|error.into_inner());
    let scan=scans.entry(file.to_owned()).or_default();
    // An unreadable file keeps what is known about it.
    let _=scan.read(file);
    scan.clone()
}
/// Codex uses the same limit: a session silent for this long is not shown as working.
fn recently_changed(file: &Path) -> bool {
    file.metadata().and_then(|meta|meta.modified()).ok().and_then(|time|time.elapsed().ok()).is_some_and(|age|age<Duration::from_secs(600))
}
/// Whether a changed file is a session transcript, and if so its folder and state.
/// Subagent transcripts are stored deeper and belong to their session.
pub fn activity(file: &Path) -> Option<(String, String, bool)> {
    if file.parent()?.parent()!=root().as_deref() {return None}
    let scan=scan(file);
    Some((file.file_stem()?.to_str()?.to_owned(),scan.folders.last()?.0.clone(),scan.unfinished&&recently_changed(file)))
}
pub fn projects_folder() -> Option<PathBuf> { root() }
fn files() -> Vec<PathBuf> {
    let Some(root)=root() else {return vec![]};
    fs::read_dir(root).into_iter().flatten().filter_map(Result::ok)
        .filter(|entry|entry.path().is_dir())
        .flat_map(|entry|fs::read_dir(entry.path()).into_iter().flatten().filter_map(Result::ok))
        .map(|entry|entry.path()).filter(|path|path.extension().is_some_and(|ext|ext=="jsonl"))
        .collect()
}
pub fn threads(cwd:&Checkouts, archived:bool)->Result<ThreadPage,String>{
    if archived{return Ok(ThreadPage{data:vec![],next_cursor:None})}
    let mut data=Vec::new();
    for file in files(){
        let scan=scan(&file);
        let Some(Summary{name,preview,folder,branch})=scan.summary(cwd) else{continue};
        let Some(id)=file.file_stem().and_then(|name|name.to_str()) else{continue};
        let updated_at=file.metadata().and_then(|meta|meta.modified()).ok().and_then(|time|time.duration_since(std::time::UNIX_EPOCH).ok()).map(|time|time.as_secs() as i64).unwrap_or(0);
        data.push(ThreadSummary{id:id.into(),name,preview,linked_checkout:!cwd.is_project(Path::new(&folder)),cwd:folder,updated_at,git_info:branch.map(|branch|serde_json::json!({"branch":branch})),working:scan.unfinished&&recently_changed(&file)});
    }
    data.sort_by(|a,b|b.updated_at.cmp(&a.updated_at));
    Ok(ThreadPage{data,next_cursor:None})
}
pub fn messages(cwd:&Checkouts,id:&str)->Result<MessagePage,String>{
    if id.contains('/') || id.contains('\\') || id.contains("..") {return Err("Invalid Claude session ID".into())}
    let file=files().into_iter().find(|file|file.file_stem().is_some_and(|name|name==id) && !transcript(file,cwd).is_empty()).ok_or("Claude session not found in this directory")?;
    Ok(MessagePage{data:transcript(&file,cwd),next_cursor:None})
}
#[cfg(test)] mod tests {
    use super::*;
    fn summarized(file:&Path,cwd:&Checkouts)->Option<(Option<String>,String)>{
        let mut scan=Scan::default();scan.read(file).unwrap();
        scan.summary(cwd).map(|summary|(summary.name,summary.preview))
    }
    #[test] fn a_growing_transcript_is_read_once_and_shows_when_a_turn_is_open(){
        use std::io::Write;
        let dir=tempfile::tempdir().unwrap();
        let file=dir.path().join("session.jsonl");
        let mut output=fs::File::create(&file).unwrap();
        let mut scan=Scan::default();
        let user=|content:Value|serde_json::json!({"type":"user","cwd":"/work","gitBranch":"topic","message":{"content":content}});
        let reply=|reason:&str|serde_json::json!({"type":"assistant","cwd":"/work","gitBranch":"topic","message":{"stop_reason":reason,"content":[{"type":"text","text":"ok"}]}});
        let mut sidechain=reply("tool_use");sidechain["isSidechain"]=true.into();
        for (event,open) in [
            (user("Build it".into()),true),(reply("tool_use"),true),
            (user(serde_json::json!([{"type":"tool_result","content":"x"}])),true),(reply("end_turn"),false),
            (sidechain,false),(user("<command-name>/clear</command-name>".into()),false),
            (user("More".into()),true),(user(serde_json::json!([{"type":"text","text":"[Request interrupted by user for tool use]"}])),false),
        ]{
            writeln!(output,"{event}").unwrap();
            scan.read(&file).unwrap();
            assert_eq!(scan.unfinished,open,"{event}");
            assert_eq!(scan.offset,file.metadata().unwrap().len());
        }
        let known=scan.offset;
        let line=user("Later".into()).to_string();
        write!(output,"{}",&line[..20]).unwrap();
        scan.read(&file).unwrap();
        assert_eq!((scan.offset,scan.unfinished),(known,false),"a partial line must wait");
        writeln!(output,"{}",&line[20..]).unwrap();
        scan.read(&file).unwrap();
        assert!(scan.unfinished);
        let summary=scan.summary(&Checkouts::only(Path::new("/work"))).unwrap();
        assert_eq!((summary.preview.as_str(),summary.branch.as_deref()),("Build it",Some("topic")));
        fs::write(&file,format!("{}\n",reply("end_turn"))).unwrap();
        scan.read(&file).unwrap();
        assert!(!scan.unfinished && scan.openings.is_empty(),"a replaced file is read again");
    }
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
        let messages=transcript(&file,&Checkouts::only(&repo));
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
        assert_eq!(summarized(&file,&Checkouts::only(dir.path())),Some((None,"Real request".into())));
        write(&[user("Real request"),serde_json::json!({"type":"ai-title","aiTitle":"First"}),serde_json::json!({"type":"ai-title","aiTitle":"Latest"})]);
        assert_eq!(summarized(&file,&Checkouts::only(dir.path())).unwrap().0.as_deref(),Some("Latest"));
        write(&[user("Real request"),serde_json::json!({"type":"custom-title","customTitle":"Mine"}),serde_json::json!({"type":"ai-title","aiTitle":"Later"})]);
        assert_eq!(summarized(&file,&Checkouts::only(dir.path())).unwrap().0.as_deref(),Some("Mine"));
        assert_eq!(summarized(&file,&Checkouts::only(&dir.path().join("other"))),None);
    }
}
