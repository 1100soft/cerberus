"""Check that Email and Automation stay readable in narrow, short and zoomed windows.
Requires the existing Vite server on 127.0.0.1:3000. Runs every window size in parallel.
"""
import subprocess
import sys
from webkit_fixture import run_fixture

SIZES = [(900, 620), (1200, 760), (2200, 700)]

script = r"""
(async()=>{
 const pause=(ms=80)=>new Promise(resolve=>setTimeout(resolve,ms));
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 const wait=async get=>{for(let i=0;i<120;i++){const value=get();if(value)return value;await pause();}throw Error('Timed out: '+get);};
 const modulePath=async(file,name)=>(await(await fetch(file)).text()).match(new RegExp('from ["\']([^"\'\\n]*/'+name+'\\.ts[^"\'\\n]*)["\']'))[1];
 const {feedback,defaultMailbox}=await import(await modulePath('/src/components/EmailPage.tsx','feedback'));
 const saved=await import(await modulePath('/src/components/SavedPromptsPanel.tsx','savedPrompts'));
 const folder=path=>({path,delimiter:'/',selectable:true});
 const paths=['INBOX','INBOX/Customer support','INBOX/Customer support/Waiting for reply','Cerberus Notes','Cerberus Receipts','Invoices and expenses',...Array.from({length:14},(_,i)=>'Archive '+i)];
 const config={...defaultMailbox(),enabled:true,address:'feedback@example.org',username:'f',imapHost:'imap.fixture',smtpHost:'smtp.fixture'};
 const mails=Array.from({length:16},(_,i)=>({folder:'INBOX',validity:7,uid:i+1,messageId:'<m'+i+'@example.org>',subject:'Cannot export notebooks while offline',from:'Jordan Blake <jordan.blake@customer.example.org>',replyTo:'j@example.org',date:'now',timestamp:Date.now(),body:'',read:false,attachments:[]}));
 feedback.config=async()=>config;feedback.setup=async()=>paths.map(folder);
 feedback.request=async(id,request)=>request.action==='folderTree'?paths.map(path=>({...folder(path),count:1234,unread:56})):request.action==='list'?mails:request.action==='read'?{...mails.find(mail=>mail.uid===request.message.uid),body:'A line of the message.\n'.repeat(80)}:{connected:true,count:0};
 for(const job of saved.savedPrompts())saved.removePrompt(job.id);
 for(let i=0;i<14;i++)saved.savePrompt({id:'layout-'+i,title:'Review committed changes before publishing '+i,repositoryId:'1',repositoryIds:['1'],provider:'codex',threadId:'',prompt:'Fixture',trigger:'commit',conditions:['commit'],commitBranch:'main',minutes:60,enabled:false,nextAt:0,editor:'vscode',kind:'prompt',target:'new'});

 const shell=()=>document.querySelector('.shell');
 const toggle=await wait(()=>document.querySelector('[aria-label="Toggle navigation"]'));
 const sidebar=async open=>{if(shell().classList.contains('sidebar-open')!==open){toggle.click();await wait(()=>shell().classList.contains('sidebar-open')===open);}};
 const nav=async page=>{await sidebar(true);(await wait(()=>[...document.querySelectorAll('aside nav button')].find(node=>node.textContent.startsWith(page)))).click();};
 const zoomTo=async value=>{document.documentElement.style.setProperty('--ui-zoom',String(value));await pause(200);return value;};
 const box=node=>node.getBoundingClientRect();
 // Opening the pane inside its own scroller must be possible; nothing may leak outside the window.
 const reachable=(scroller,pane,label)=>{
   const outer=box(scroller),inner=box(pane);
   assert(outer.left>=-1&&outer.right<=innerWidth+2&&outer.bottom<=innerHeight+2,label+' workspace leaves the window');
   assert(inner.left>=outer.left-1&&inner.right<=outer.right+2,label+' is cut off sideways');
   assert(inner.bottom<=outer.bottom+2||getComputedStyle(scroller).overflowY==='auto',label+' cannot be reached');
 };
 const states=[];for(const zoom of [1,1.4,1.5])for(const open of [false,true])states.push({zoom,open});
 const arrangements=new Set();

 await nav('Email');
 (await wait(()=>document.querySelector('.feedback-list > button'))).click();
 await wait(()=>document.querySelector('[aria-label="Compose reply"]'));
 for(const {zoom,open} of states){
   await zoomTo(zoom);await sidebar(open);await pause(200);
   const at=`${innerWidth}x${innerHeight} @${zoom}${open?' sidebar':''}: `;
   const workspace=document.querySelector('.email-three-pane'),layout=workspace.dataset.layout;
   arrangements.add(layout);
   const [folders,list,reader]=['.email-folders','.feedback-list','.feedback-reader'].map(name=>workspace.querySelector(name));
   for(const [name,pane] of Object.entries({folders,list,reader}))reachable(workspace,pane,at+name);
   for(const name of folders.querySelectorAll('.mail-folder-name > span')){
     const range=document.createRange();range.selectNodeContents(name);
     assert(name.clientWidth>=24&&name.scrollWidth<=name.clientWidth+1&&box(range).width<=box(name).width+1,at+'folder name is cut off: '+name.textContent);
     assert(box(name).right<=box(folders).right+1,at+'folder name needs sideways scrolling: '+name.textContent);
   }
   const tree=folders.querySelector('[role=tree]');
   assert(tree.scrollHeight>tree.clientHeight&&tree.clientHeight>=40*1,at+'folder list does not scroll: '+tree.clientHeight);
   assert(list.scrollHeight>list.clientHeight&&list.offsetWidth>=200,at+'message list is not usable');
   assert(reader.offsetWidth>=300&&reader.offsetHeight>=130,at+'viewer is too small '+reader.offsetWidth+'x'+reader.offsetHeight);
   const below=box(reader).top>=box(folders).bottom-1;
   assert(below===(layout!=='wide'),at+'viewer is in the wrong place for '+layout);
   // Opening a message shows it, even where the viewer starts below the fold.
   workspace.scrollTop=0;
   const pressed=list.querySelector('button[aria-pressed=true]');
   [...list.querySelectorAll(':scope > button')].find(button=>button!==pressed&&button.querySelector('strong')).click();
   await pause(150);
   assert(box(reader).bottom<=box(workspace).bottom+2,at+'opened message stays out of view');
 }

 await zoomTo(1);await nav('Automation');
 await wait(()=>document.querySelector('.automation-definition-row'));
 for(const {zoom,open} of states){
   await zoomTo(zoom);await sidebar(open);await pause(200);
   const at=`${innerWidth}x${innerHeight} @${zoom}${open?' sidebar':''}: `;
   const panes=document.querySelector('.automation-panes'),list=panes.querySelector('.saved-prompt-list');
   for(const pane of panes.children)reachable(panes,pane,at+pane.className);
   for(const row of list.children){
     const text=row.firstElementChild,actions=row.querySelector('.saved-prompt-actions');
     assert(text.offsetWidth>=240,at+'automation text is squeezed to '+text.offsetWidth);
     assert(row.scrollWidth<=row.clientWidth+1,at+'automation card overflows');
     const tops=[...actions.querySelectorAll(':scope > button')].map(button=>box(button).top);
     assert(Math.max(...tops)-Math.min(...tops)<2,at+'automation actions are stacked');
   }
   assert(list.scrollHeight>list.clientHeight&&list.clientHeight>=50,at+'automation list does not scroll: '+list.clientHeight);
   const header=document.querySelector('.automation-list-header'),title=box(header.querySelector('h2')),create=header.querySelector('button');
   const words=document.createRange();words.selectNodeContents(header.querySelector('h2'));
   assert(box(words).right<=box(create).left+1,at+'title runs under New automation');
 }
 window.__savedPromptCheck={passed:true,window:innerWidth+'x'+innerHeight,arrangements:[...arrangements]};
})().catch(error=>{window.__savedPromptCheck={passed:false,error:String(error)};});
"""

if len(sys.argv) < 3:
    runs = [subprocess.Popen([sys.executable, __file__, str(w), str(h)]) for w, h in SIZES]
    sys.exit(max(run.wait() for run in runs))
sys.exit(run_fixture(script, timeout=50, ephemeral=True))
