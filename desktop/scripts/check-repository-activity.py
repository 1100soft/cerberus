"""Exercise mixed agent/script activity, live logs, timestamps and handoff navigation in WebKitGTK.
Also verifies automatic commit-SHA relationships. Requires the existing Vite server on 127.0.0.1:3000.
"""
import json
import re
from pathlib import Path
import sys
import urllib.request
import gi

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, WebKit2, GLib

urllib.request.urlopen('http://127.0.0.1:3000', timeout=5).close()
script = r"""
(async()=>{
 for(let i=0;i<50&&getComputedStyle(document.body).margin!=='0px';i++)await new Promise(resolve=>setTimeout(resolve,40));
 if(getComputedStyle(document.body).margin!=='0px')throw Error('Fixture stylesheet did not apply');
 const pause=()=>new Promise(r=>setTimeout(r,100));const wait=async(get)=>{for(let i=0;i<100;i++){const v=get();if(v)return v;await pause();}throw Error('UI timeout '+get.toString());};const assert=(v,m)=>{if(!v)throw Error(m);};
 const source=await(await fetch('/src/lib/conversationCache.ts')).text();const {api}=await import(source.match(/from "([^"\n]*\/api\.ts[^"\n]*)"/)[1]);
 const componentSource=await(await fetch('/src/components/ScriptRun.tsx')).text();
 const modulePath=(source,name)=>source.match(new RegExp('from [\"\']([^\"\'\\n]*/'+name+'\\.ts[^\"\'\\n]*)[\"\']'))[1];
 const {beginAutomationLog,updateAutomationLog,finishAutomationLog}=await import(modulePath(componentSource,'automationLogs'));
 const browserSource=await(await fetch('/src/components/CodexHistory.tsx')).text();
 const {restoreAgentConversation}=await import(modulePath(browserSource,'agentChats'));
 const {savePrompt,savedPrompts}=await import(modulePath(browserSource,'savedPrompts'));
 const repo=(await api.repositories())[0];let records=[];
 const scrollProfile={id:'fixture',provider:'codex',label:'Fixture'};
 const addTranscript=(id,name,repositoryId=repo.id)=>{
  restoreAgentConversation({id,repositoryId,profile:scrollProfile,name,status:'Completed',running:false,activity:'',updatedAt:Date.now(),
    messages:Array.from({length:40},(_,i)=>({id:id+'-'+i,role:i%2?'assistant':'user',text:name+' message '+i}))});
 };
 const visibleMessage=pane=>[...pane.querySelectorAll('[data-message-id]')].find(row=>row.getBoundingClientRect().bottom>pane.getBoundingClientRect().top)?.dataset.messageId;
 const sessionCheck=JSON.parse(sessionStorage.getItem('fixture-conversation-scroll-reload')||'null');
 if(sessionCheck){
  addTranscript('reader-two','Scroll conversation two');
  addTranscript('architect-one','Scroll architect one');
  await wait(()=>document.querySelector('.repo-row'));document.querySelector('.repo-row').click();
  const architect=await wait(()=>document.querySelector('.architect-reader [data-message-id="architect-one-0"]')?.closest('.codex-messages'));
  await wait(()=>visibleMessage(architect)===sessionCheck.architect);
  assert(localStorage.getItem('gitcerberus.architectOpen')==='true','Architect state did not survive reload');
  document.querySelector('[aria-label="Hide architect"]').click();
  const reader=await wait(()=>document.querySelector('.chat-message-column [data-message-id="reader-two-0"]')?.closest('.codex-messages'));
  await wait(()=>Math.abs(reader.scrollTop-sessionCheck.readerTop)<7);
  window.__savedPromptCheck={passed:true,checks:'mixed activity, live logs, handoff navigation, and scroll and Architect state across conversations, projects and reload'};
  return;
 }
 api.repositoryAutomationLogs=async id=>records.filter(run=>run.repositoryId===id).map(run=>({...run,conversationId:run.conversation?.id}));
 api.repositoryCommitOrigins=async()=>({'script-run':['a'.repeat(40)]});
 api.writeAutomationLog=async entry=>{records=records.filter(item=>item.runId!==entry.runId);records.push(entry);};
 api.readAutomationLog=async(a,r,id)=>records.find(run=>run.runId===id);
 const now=Date.now();
 const parent={automationId:'review-job',repositoryId:repo.id,runId:'review-run',title:'Review fixture',createdAt:now-90000000,kind:'agent',status:'completed',command:'Review',stdout:'',stderr:'',response:'Reviewed',activity:'',emittedHandoffs:['revise'],conversation:{id:'review-chat'}};
 await beginAutomationLog(parent);await finishAutomationLog(parent);
 restoreAgentConversation({id:'review-chat',repositoryId:repo.id,profile:{id:'fixture',provider:'codex',label:'Fixture'},name:'Review fixture',messages:[{id:'answer',role:'assistant',text:'Reviewed',createdAt:now-7200000}],status:'Completed',running:false,activity:'',updatedAt:now,automationContext:{runId:'review-run'}});
 const run={automationId:'script-job',repositoryId:repo.id,runId:'script-run',title:'Revision script fixture',createdAt:now,kind:'shell',status:'running',command:'printf revised',stdout:'',stderr:'',response:'',activity:'',handoffName:'revise',handoffId:'review-run'};
 await beginAutomationLog(run);
 savePrompt({id:'script-job',title:run.title,repositoryId:repo.id,kind:'shell',provider:'codex',threadId:'',prompt:run.command,trigger:'manual',minutes:5,enabled:false,nextAt:0,editor:'vscode',errorUnread:true,state:'error'});
 await wait(()=>document.querySelector('.repo-row'));document.querySelector('.repo-row').click();
 await wait(()=>document.querySelector('.script-run-view'));
 await wait(()=>!savedPrompts().find(job=>job.id==='script-job').errorUnread);
 await wait(()=>document.querySelector('.script-log-messages .automation-event'));
 assert(document.querySelector('.agent-heading').textContent.includes('Agent/Script'),'Heading missing');
 assert(document.querySelector('.handoff-trail').textContent.includes('Review fixture'),'Missing source relationship');
 assert(document.querySelector('.handoff-trail').textContent.includes('revise'),'Missing handoff');
 // Wait for the agent row as well as the independently rendered script pane.
 const oldRunButton=await wait(()=>[...document.querySelectorAll('.codex-thread-list > button')].find(button=>button.textContent.includes('Review fixture')));
 assert(oldRunButton.querySelector('time').dateTime===new Date(parent.createdAt).toISOString(),'Old run incorrectly uses recent metadata timestamp');
 assert(!oldRunButton.querySelector('time').textContent.includes(':'),'Old run should display a date');
 const scriptIcon=document.querySelector('.codex-thread-list > button.provider-script .conversation-provider-mark svg');
 const agentIcon=document.querySelector('.codex-thread-list > button.provider-codex .conversation-provider-mark > *');
 assert(scriptIcon&&agentIcon&&scriptIcon.getBoundingClientRect().width===agentIcon.getBoundingClientRect().width&&scriptIcon.getBoundingClientRect().height===agentIcon.getBoundingClientRect().height,'Script icon size differs');

 updateAutomationLog(run,{stdout:'First live output\n'});
 await wait(()=>document.querySelector('.script-log-messages')?.textContent.includes('First live output'));
 assert(document.querySelector('.script-log-messages time').textContent==='Now','New output time');
 updateAutomationLog(run,{stdout:'First live output\nSecond live output\n'});
 await wait(()=>document.querySelector('.script-log-messages')?.textContent.includes('Second live output'));
 assert(document.querySelectorAll('.script-log-messages .automation-event.stdout').length===2,'Output duplicated or missing');
 const many='First live output\nSecond live output\n'+Array.from({length:150},(_,index)=>'line '+index+'\n').join('');
 updateAutomationLog(run,{stdout:many});
 const logPane=await wait(()=>document.querySelector('.script-log-messages'));
 await wait(()=>logPane.textContent.includes('line 149'));
 await wait(()=>logPane.scrollHeight-logPane.clientHeight-logPane.scrollTop<25);
 logPane.scrollTop=0;logPane.dispatchEvent(new Event('scroll'));await pause();
 updateAutomationLog(run,{stdout:many+'Latest while reading above\n'});
 await wait(()=>logPane.textContent.includes('Latest while reading above'));
 assert(logPane.scrollTop<5,'Live output lost manual scroll position');

 document.querySelector('.handoff-trail button').click();
 await wait(()=>document.querySelector('.conversation-markdown')?.textContent.includes('Reviewed'));
 assert(document.querySelector('.handoff-trail').textContent.includes('Revision script fixture'),'Missing downstream relationship');
 assert(/^\d\d:\d\d$/.test(document.querySelector('.codex-message time').textContent),'Past-day timestamp');
 const scriptLabel=[...document.querySelectorAll('.provider-controls label')].find(label=>label.textContent==='Script');
 scriptLabel.click();await wait(()=>![...document.querySelectorAll('.codex-thread-list > button')].some(button=>button.textContent.includes('Revision script fixture')));
 assert(localStorage.getItem('gitcerberus.showScripts')==='false','Script preference not saved');
 const publish={automationId:'publish-job',repositoryId:repo.id,runId:'publish-run',title:'Publish fixture',createdAt:now-1000,kind:'git',status:'completed',command:'publish',stdout:'Pushed wip',stderr:'',response:'',activity:''};
 await beginAutomationLog(publish);await finishAutomationLog(publish);
 scriptLabel.click();await wait(()=>[...document.querySelectorAll('.codex-thread-list > button')].some(button=>button.textContent.includes('Revision script fixture')));
 (await wait(()=>[...document.querySelectorAll('.codex-thread-list > button')].find(button=>button.textContent.includes('Publish fixture')))).click();
 await wait(()=>document.querySelector('.script-run-view')?.textContent.includes('Pushed wip'));
 const button=[...document.querySelectorAll('.codex-thread-list > button')].find(button=>button.textContent.includes('Revision script fixture'));button.click();await wait(()=>document.querySelector('.script-run-view'));
 for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);await pause();const node=document.querySelector('.codex-panel'),rect=node.getBoundingClientRect();assert(rect.bottom<=innerHeight+2,'Pane overflow '+zoom);assert(node.scrollWidth<=node.clientWidth+2,'Horizontal overflow '+zoom);}
 const originalNow=Date.now;
 Date.now=()=>now+90000000;window.dispatchEvent(new Event('focus'));
 await wait(()=>{const label=document.querySelector('.script-log-messages time')?.textContent;return label&&label!=='Now'&&!label.includes(':');});
 Date.now=originalNow;window.dispatchEvent(new Event('focus'));
 const review={...parent,automationId:'commit-review-job',runId:'commit-review-run',title:'Commit review fixture',createdAt:Date.now(),commitTriggered:true,commitSha:'a'.repeat(40),handoffId:undefined,handoffName:undefined,conversation:{id:'commit-review-chat'}};
 await beginAutomationLog(review);await finishAutomationLog(review);
 restoreAgentConversation({id:'commit-review-chat',repositoryId:repo.id,profile:{id:'fixture',provider:'codex',label:'Fixture'},name:review.title,messages:[{id:'commit-answer',role:'assistant',text:'Commit reviewed',createdAt:Date.now()}],status:'Completed',running:false,activity:'',updatedAt:Date.now(),automationContext:{runId:review.runId}});
 document.querySelector('[aria-label="Refresh conversations"]').click();
 await wait(()=>[...document.querySelectorAll('.handoff-trail code')].some(node=>node.title==='Commit '+'a'.repeat(40)));
 const reviewLink=await wait(()=>[...document.querySelectorAll('.handoff-trail button')].find(button=>button.textContent==='Commit review fixture'));reviewLink.click();
 await wait(()=>document.querySelector('.conversation-markdown')?.textContent.includes('Commit reviewed'));
 assert(document.querySelector('.handoff-trail').textContent.includes('Revision script fixture'),'Missing source script for commit-triggered review');
 const sourceLink=[...document.querySelectorAll('.handoff-trail button')].find(button=>button.textContent==='Revision script fixture');sourceLink.click();await wait(()=>document.querySelector('.script-run-view'));
 const notification={...review,automationId:'notice-job',runId:'notice-run',kind:'notification',title:'Commit notification fixture',conversation:undefined,response:'Commit notification delivered',emittedHandoffs:[]};
 await beginAutomationLog(notification);await finishAutomationLog(notification);
 document.querySelector('[aria-label="Refresh conversations"]').click();
 const noticeLink=await wait(()=>[...document.querySelectorAll('.handoff-trail button')].find(button=>button.textContent==='Commit notification fixture'));noticeLink.click();
 await wait(()=>document.querySelector('[role="dialog"][aria-label="Details for Commit notification fixture"]'));
 await wait(()=>document.querySelector('.automation-log-lines')?.textContent.includes('Commit notification delivered'));
 document.querySelector('[aria-label="Close automation details"]').click();


 // Discover agent threads through both durable records and the saved run log.
 document.documentElement.style.setProperty('--ui-zoom',1);
 const profile={id:'fixture',provider:'codex',label:'Fixture'};
 const storedPublish={id:'stored-publish',repositoryId:repo.id,profile,name:'Saved Publish fixture',messages:[{id:'published',role:'assistant',text:'Published exact commit'}],status:'Completed',running:false,activity:'',updatedAt:Date.now()};
 api.readAgentConversation=async (id,conversationId)=>id===repo.id&&conversationId===storedPublish.id?storedPublish:null;
 for(const [id,title,response] of [[storedPublish.id,storedPublish.name,'Published exact commit'],['log-architect','Saved Architect fixture','Documented architecture']]){
  const entry={...review,automationId:'saved-'+id,runId:'run-'+id,title,createdAt:Date.now(),status:'completed',response,conversation:{id,profile,name:title,prompt:'Work on the verified commit'}};
  await beginAutomationLog(entry);await finishAutomationLog(entry);
  const row=await wait(()=>[...document.querySelectorAll('.codex-thread-list > button')].find(button=>button.textContent.includes(title)));
  row.click();
  await wait(()=>[...document.querySelectorAll('.conversation-markdown')].some(message=>message.textContent.includes(response)));
 }
 addTranscript('reader-one','Scroll conversation one');
 addTranscript('reader-two','Scroll conversation two');
 addTranscript('architect-one','Scroll architect one');
 const rowNamed=name=>[...document.querySelectorAll('.codex-thread-list > button')].find(button=>button.textContent.includes(name));
 const openConversation=async(name,id)=>{
  (await wait(()=>rowNamed(name))).click();
  return wait(()=>{const pane=document.querySelector('.chat-message-column .codex-messages');return pane?.querySelector('[data-message-id="'+id+'-0"]')&&pane;});
 };
 const moveReader=async(pane,top)=>{
  pane.dispatchEvent(new WheelEvent('wheel',{deltaY:-1,bubbles:true}));
  pane.scrollTop=top;
  await pause();assert(Math.abs(pane.scrollTop-top)<5,'Fixture did not reach requested scroll position');
 };
 let reader=await openConversation('Scroll conversation one','reader-one');
 await moveReader(reader,164);
 reader=await openConversation('Scroll conversation two','reader-two');
 await moveReader(reader,287);
 reader=await openConversation('Scroll conversation one','reader-one');
 await wait(()=>Math.abs(reader.scrollTop-164)<5);
 reader=await openConversation('Scroll conversation two','reader-two');
 await wait(()=>Math.abs(reader.scrollTop-287)<5);
 let savedReaderTop=reader.scrollTop;
 const typeDraft=(input,text)=>{
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,text);
  input.dispatchEvent(new Event('input',{bubbles:true}));
 };
 typeDraft(document.querySelector('.chat-message-column textarea[aria-label="Message agent"]'),'Agent draft');

 // Architect shares the fixed window-edge toggle lane with Cerberus (not the conversations pane).
 const edge=await wait(()=>document.querySelector('.architect-edge-toggle'));
 assert(Math.abs(edge.getBoundingClientRect().right-innerWidth)<2,'Architect tab is away from right edge');
 assert(edge.querySelector('svg').getBoundingClientRect().right<=innerWidth+1,'Architect chevrons are clipped');
 const cerberusEdge=document.querySelector('.cerberus-edge-toggle');
 if(cerberusEdge)assert(edge.getBoundingClientRect().top>=cerberusEdge.getBoundingClientRect().bottom-1,'Architect overlaps Cerberus edge toggle');
 const accent=getComputedStyle(edge).borderTopColor;
 const findArchitect=()=>document.querySelector('.architect-reader [data-message-id="architect-one-0"]')?.closest('.codex-messages');
 edge.click();
 let architect=await wait(findArchitect);
 assert(architect===reader,'Architect did not reuse the conversation reader');
 assert(document.querySelectorAll('.chat-message-column').length===1,'Architect created a second reader');
 assert(getComputedStyle(architect.closest('.architect-reader')).borderTopColor===accent,'Architect frame and toggle colors differ');
 await moveReader(architect,120);
 assert(!rowNamed('Scroll architect one'),'Interactive Architect leaked into the Agent list');
 assert(rowNamed('Saved Architect fixture'),'Automated Architect disappeared from the Agent list');
 typeDraft(document.querySelector('.architect-reader textarea[aria-label="Message agent"]'),'Architect draft');

 document.querySelector('[aria-label="Hide architect"]').click();
 await wait(()=>!document.querySelector('.architect-reader'));
 assert(localStorage.getItem('gitcerberus.architectOpen')==='false','Architect closed state was not saved');
 assert(document.querySelector('.chat-message-column textarea[aria-label="Message agent"]').value==='Agent draft','Hiding Architect changed the Agent draft');
 document.querySelector('.architect-edge-toggle').click();
 architect=await wait(findArchitect);
 await wait(()=>Math.abs(architect.scrollTop-120)<5);
 assert(document.querySelector('.architect-reader textarea[aria-label="Message agent"]').value==='Architect draft','Architect draft was not isolated across reopening');

 rowNamed('Saved Architect fixture').click();
 await wait(()=>!document.querySelector('.architect-reader')&&document.querySelector('.chat-message-column').textContent.includes('Documented architecture'));
 assert(localStorage.getItem('gitcerberus.architectOpen')==='false','Selecting a history entry did not hide Architect');
 reader=await openConversation('Scroll conversation two','reader-two');
 savedReaderTop=reader.scrollTop;
 document.querySelector('.architect-edge-toggle').click();
 await wait(findArchitect);

 const projectRows=[...document.querySelectorAll('.repo-row')];
 assert(projectRows.length>1,'Project-switch fixture needs two projects');
 const selectedRow=projectRows.find(row=>row.classList.contains('selected'))||projectRows[0];
 const otherRow=projectRows.find(row=>row!==selectedRow);
 otherRow.click();
 await wait(()=>!findArchitect());
 assert(document.querySelector('.architect-reader')&&localStorage.getItem('gitcerberus.architectOpen')==='true','Architect did not stay open on project switch');
 selectedRow.click();
 architect=await wait(findArchitect);
 await pause();assert(Math.abs(architect.scrollTop-120)<5,'Architect project return offset '+architect.scrollTop+' '+localStorage.getItem('gitcerberus.conversationScroll'));
 await wait(()=>Object.keys(JSON.parse(localStorage.getItem('gitcerberus.conversationScroll')||'{}')).some(key=>{try{const parsed=JSON.parse(key);return parsed[0]===repo.id&&parsed[1]==='architect';}catch{return false;}}));
 await pause();await pause();await pause();
 sessionStorage.setItem('fixture-conversation-scroll-reload',JSON.stringify({readerTop:savedReaderTop,architect:visibleMessage(architect)}));
 location.reload();
})().catch(e=>{window.__savedPromptCheck={passed:false,error:String(e),pane:document.querySelector('.chat-message-column')?.textContent}});
"""

window=Gtk.OffscreenWindow()
# Seed provider visibility before React reads preferences or subscribes to changes.
# Clipboard behavior is mocked before React mounts; never touch the host clipboard.
manager=WebKit2.UserContentManager()
manager.add_script(WebKit2.UserScript.new("localStorage.setItem('gitcerberus.architect:1','architect-one');localStorage.setItem('gitcerberus.providers',JSON.stringify({codex:true,cursor:false,copilot:false,claude:false}));let fixtureClipboard='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:async()=>fixtureClipboard,writeText:async value=>{fixtureClipboard=value;}}});",WebKit2.UserContentInjectedFrames.TOP_FRAME,WebKit2.UserScriptInjectionTime.START,None,None))
# Apply the real stylesheet without waiting for external Google font imports.
fixture_root=Path(__file__).resolve().parents[1]/"src"
fixture_css=(fixture_root/"palette.css").read_text()+re.sub(r"""@import\s+(?:url\([^)]*\)|"[^"]*"|'[^']*')\s*;""", "", (fixture_root/"styles.css").read_text())
script="const fixtureStyle=document.createElement('style');fixtureStyle.textContent="+json.dumps(fixture_css)+";document.head.append(fixtureStyle);\n"+script
view=WebKit2.WebView(web_context=WebKit2.WebContext.new_ephemeral(),user_content_manager=manager)
view.set_size_request(*(map(int,sys.argv[1:3]) if len(sys.argv)>2 else (900,620)))
window.add(view)
window.show_all()
exit_code=1
started=False
finished=False

def checked(webview,result):
    global exit_code, finished
    try:
        raw=webview.evaluate_javascript_finish(result).to_string()
        if raw in ('undefined','null'):return
        value=json.loads(raw)
        if value is None:return
        print(json.dumps(value))
        exit_code=0 if value['passed'] else 1
        finished=True
        # Unload React and its timers before tearing down WebKit's JS context.
        view.load_html('<!doctype html><html></html>',None)
        GLib.timeout_add(400,lambda:(Gtk.main_quit(),False)[1])
    except Exception as error:
        print(str(error),file=sys.stderr)
        Gtk.main_quit()

def poll():
    if finished:return False
    view.evaluate_javascript('JSON.stringify(window.__savedPromptCheck || null)',-1,None,None,None,checked)
    return True

def loaded(webview,event):
    global started
    if event==WebKit2.LoadEvent.FINISHED and not finished:
        view.evaluate_javascript(script+'\nvoid 0;',-1,None,None,None,None)
        if not started:
            started=True
            GLib.timeout_add(300,poll)

view.connect('load-changed',loaded)
view.load_uri('http://127.0.0.1:3000')
GLib.timeout_add_seconds(35,lambda:(Gtk.main_quit(),False)[1])
Gtk.main()
sys.exit(exit_code)
