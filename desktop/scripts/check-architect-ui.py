"""Exercise the logical Architect reader and native-session selector in WebKitGTK."""
import sys
from webkit_fixture import run_fixture

script = r"""
(async()=>{
 const pause=()=>new Promise(resolve=>setTimeout(resolve,70));
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 let stage='project row';
 const wait=async(predicate)=>{for(let i=0;i<100;i++){const result=predicate();if(result)return result;await pause();}throw Error('Architect UI timed out: '+stage+' '+document.body.innerText.slice(-800));};
 const openSelector=async selector=>{
   selector.scrollIntoView({block:'nearest'});
   await pause();await pause();
   for(let attempt=0;attempt<4;attempt++){
     if(selector.getAttribute('aria-expanded')!=='true')selector.click();
     await pause();
     const menu=document.querySelector('[role="listbox"][aria-label="Architect session"]');
     if(menu)return menu;
     await pause();
   }
   throw Error('Architect selector did not open at '+stage);
 };
 // After an edit Vite serves imports with a version query. Use the application's own
 // module URLs so fixture state reaches the mounted instances.
 const source=await(await fetch('/src/lib/savedPrompts.ts')).text();
 const modulePath=name=>source.match(new RegExp(`from "([^"]*/${name}\\.ts[^"]*)"`))[1];
 const {restoreAgentConversation,updateAgentChat}=await import(modulePath('agentChats'));
 const {selectArchitectSession}=await import(modulePath('architectQueue'));
 const row=await wait(()=>document.querySelector('.repo-row.repo-local'));
 row.click();await pause();
 const repositoryId=row.dataset.repositoryId;
 const profile={id:'fixture-architect',label:'Current fixture account',provider:'codex'};
 const common={repositoryId,profile,name:'Architect',status:'Completed',running:false,activity:'',mode:'analyze',updatedAt:200};
 const earlier={...common,id:'earlier-architect',profile:{...profile,id:'earlier-account',label:'Earlier fixture account'},interactiveArchitect:true,updatedAt:100,
   session:{sessionId:'earlier-session',provider:'codex',source:'app'},messages:[
    {id:'earlier-user',role:'user',createdAt:100,text:'Earlier architecture decision'},
    {id:'earlier-answer',role:'assistant',createdAt:101,text:'Preserved earlier response. '+'Historical details. '.repeat(120)}
   ]};
 const current={...common,id:'current-architect',interactiveArchitect:true,session:{sessionId:'current-session',provider:'codex',source:'app'},messages:[
   ...earlier.messages,...Array.from({length:12},(_,index)=>[
     {id:'question-'+index,role:'user',createdAt:200+index*2,text:'Current question '+index},
     {id:'answer-'+index,role:'assistant',createdAt:201+index*2,text:'Current response '+index+'. '+('Architecture details. ').repeat(70)}
   ]).flat()
 ]};
 const turn={schema:1,origin:'maintenance',runId:'maintenance-run',turnId:'maintenance-turn',accountId:profile.id,provider:'codex',mode:'full',checkout:'isolated',commit:'approved',state:'completed'};
 restoreAgentConversation(earlier);restoreAgentConversation(current);
 restoreAgentConversation({...common,id:'automated-architect',interactiveArchitect:false,updatedAt:500,automationContext:{runId:'isolated',architectOrigin:'maintenance'},messages:[
  {id:'automation-prompt',role:'user',createdAt:499,text:'Automated architecture task',architectTurn:turn},
  {id:'automation-answer',role:'assistant',createdAt:500,text:'Automated maintenance response',architectTurn:turn}
 ]});
 await selectArchitectSession(repositoryId,current.id);
 stage='open Architect';
 (await wait(()=>document.querySelector('[aria-label="Talk to architect"]'))).click();
 stage='reader';
 const pane=await wait(()=>document.querySelector('[aria-label="Architect conversation"]'));
 stage='logical transcript';
 await wait(()=>pane.textContent.includes('Current response 11'));
 assert(pane.textContent.includes('Earlier architecture decision'),'Earlier native session was lost from logical transcript');
 assert(pane.querySelectorAll('[data-message-id="earlier-user"]').length===1,'Copied history appeared twice');
 assert(!pane.textContent.includes('Automated maintenance response'),'Automated turn was visible by default');
 const reveal=document.querySelector('.architect-reader-header input[type="checkbox"]');
 stage='reveal automation';reveal.click();await wait(()=>pane.textContent.includes('Automated maintenance response'));
 assert(pane.textContent.includes('Automated maintenance'),'Automated turn origin missing');
 stage='hide automation';reveal.click();await wait(()=>!pane.textContent.includes('Automated maintenance response'));
 for(const zoom of [1,1.4,1.5]){
   document.documentElement.style.setProperty('--ui-zoom',String(zoom));await pause();await pause();
   stage='open session selector '+zoom;
   const selector=document.querySelector('[aria-label="Architect session"]');
   const menu=await openSelector(selector);
   const bounds=menu.getBoundingClientRect();
   assert(bounds.left>=-2&&bounds.top>=-2&&bounds.right<=innerWidth+2&&bounds.bottom<=innerHeight+2,'Architect session options overflow at '+zoom);
   menu.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));
   await pause();
   menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
   stage='keyboard session selection '+zoom;
   await wait(()=>selector.textContent.includes('Earlier fixture account'));
   assert(pane.textContent.includes('Current response 11'),'Selecting a native session discarded logical history');
   stage='escape '+zoom;const escape=await openSelector(selector);
   escape.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
   await wait(()=>!document.querySelector('[role="listbox"][aria-label="Architect session"]'));
   stage='outside click '+zoom;await openSelector(selector);
   document.querySelector('.architect-reader-header strong').dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
   await wait(()=>!document.querySelector('[role="listbox"][aria-label="Architect session"]'));
 }
 pane.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}));
 pane.scrollTop=0;pane.dispatchEvent(new Event('scroll'));await pause();
 updateAgentChat(current.id,{messages:[...current.messages,{id:'later-answer',role:'assistant',createdAt:1000,text:'Later architectural note'}]});
 await pause();await pause();
 assert(pane.scrollTop<3,'Logical Architect output moved the earlier reading position');
 assert(pane.textContent.includes('Later architectural note'),'New native session output was omitted');
 window.__savedPromptCheck={passed:true,checks:'dual-session history, deduplication, automated reveal, native session selection, scrolling, dropdowns at 100/140/150% zoom'};
})().catch(error=>window.__savedPromptCheck={passed:false,error:String(error)});
"""
sys.exit(run_fixture(script, timeout=60, ephemeral=True))
