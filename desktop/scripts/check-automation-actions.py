"""Exercise automation persistence, in-app delivery, prompt prefill, and zoomed layout in WebKitGTK.
Requires the existing Vite server on 127.0.0.1:3000.
"""
import sys
from webkit_fixture import run_fixture


script = r"""
(async()=>{
 window.__actionStage="initial actions";
 const pause=(ms=80)=>new Promise(resolve=>setTimeout(resolve,ms));const assert=(ok,message)=>{if(!ok)throw Error(message)};const wait=async(get)=>{for(let i=0;i<100;i++){const result=get();if(result)return result;await pause();}throw Error('Timed out waiting for UI: '+String(get));};
 const cacheSource=await (await fetch('/src/lib/conversationCache.ts')).text();const apiPath=cacheSource.match(/from "([^"]*\/api\.ts[^"]*)"/)[1];const {api}=await import(apiPath);
 const panelSource=await (await fetch('/src/components/SavedPromptsPanel.tsx')).text();const promptPath=panelSource.match(/from "([^"\n]*\/savedPrompts\.ts[^"\n]*)"/)[1];const {savePrompt,savedPrompts,runSavedPrompt,removePrompt}=await import(promptPath);for(const existing of savedPrompts())removePrompt(existing.id);

 const repositories=await api.repositories(),repo=repositories.find(item=>item.localPath);assert(repo,'No demo project');
 const {recoverNotificationAutomations,currentAutomationRuns:notificationRuns}=await import(promptPath);
 const reminder={id:'notification-recovery',repositoryId:repo.id,repositoryIds:[repo.id],provider:'codex',threadId:'',title:'Reminder',prompt:'Commit reminder',trigger:'interval',minutes:60,nextAt:Date.now()+3600000,enabled:true,editor:'vscode',kind:'notification',state:'running'};
 savePrompt(reminder);
 const orphan={automationId:reminder.id,repositoryId:repo.id,runId:'orphan-reminder',kind:'notification',status:'running',createdAt:Date.now(),command:reminder.prompt,stdout:'',stderr:'',response:'',activity:''};await api.writeAutomationLog(orphan);
 await recoverNotificationAutomations();assert(savedPrompts().find(item=>item.id===reminder.id).state==='error','Orphan reminder remains stuck running');assert(savedPrompts().find(item=>item.id===reminder.id).enabled,'Recovery disabled reminder');assert((await api.readAutomationLog(reminder.id,repo.id,orphan.runId)).status==='error','Orphan notification log remains running');
 await runSavedPrompt(reminder.id,true,repo.id);assert(savedPrompts().find(item=>item.id===reminder.id).state==='completed','Recovered reminder cannot run again');
 const noticeSource=await (await fetch(promptPath)).text();const noticePath=noticeSource.match(/from "([^"\n]*\/automationNotifications\.ts[^"\n]*)"/)[1];const {currentAutomationNotices}=await import(noticePath);const delivered=currentAutomationNotices().find(item=>item.automationId===reminder.id&&item.status==='message');assert(delivered?.runId,'Notification missing durable run association');
 const deliveredLog=await api.readAutomationLog(reminder.id,repo.id,delivered.runId);await api.writeAutomationLog({...deliveredLog,status:'running'});savePrompt({...savedPrompts().find(item=>item.id===reminder.id),state:'running'});await recoverNotificationAutomations();assert((await api.readAutomationLog(reminder.id,repo.id,delivered.runId)).status==='completed','Confirmed delivery incorrectly marked interrupted');await api.writeAutomationLog({...deliveredLog,status:'running',activity:'Notification handoff emission pending.'});savePrompt({...savedPrompts().find(item=>item.id===reminder.id),state:'running'});await recoverNotificationAutomations();assert((await api.readAutomationLog(reminder.id,repo.id,delivered.runId)).status==='error','Unconfirmed handoff emission marked completed');removePrompt(reminder.id);

 const job={id:'actions-a',repositoryId:repo.id,repositoryIds:[repo.id],provider:'codex',threadId:'',title:'Actions A',prompt:'fixture',trigger:'interval',minutes:60,nextAt:Date.now()+3600000,enabled:true,editor:'vscode',kind:'shell',commitBranch:'*',emailPriority:1};
 savePrompt(job);savePrompt({...job,id:'actions-b',title:'Actions B',kind:'notification',conditions:['interval','idleTime'],debounceSeconds:300,conditionSets:[['interval','idleTime'],['manual']],emailPriority:1});
 // Keep Projects hidden before failing: its retained script viewer must not acknowledge unseen errors.
 (await wait(()=>document.querySelector('[aria-label="Toggle navigation"]'))).click();(await wait(()=>[...document.querySelectorAll('aside nav button')].find(node=>node.textContent.includes('Automation')))).click();
 await wait(()=>document.querySelector('[data-automation-id="actions-a"]'));
 api.runAutomationShell=async()=>{throw Error('Fixture failure');};await runSavedPrompt(job.id,true,repo.id);const failureResult=savedPrompts().find(item=>item.id===job.id).lastResult;assert(savedPrompts().find(item=>item.id===job.id).enabled,'Failure disabled automation');
 const card=()=>document.querySelector('[data-automation-id="actions-a"]');await wait(card);await pause();assert(card().querySelector('.config-error'),'Unread error missing: '+JSON.stringify(savedPrompts().find(item=>item.id===job.id)));card().querySelector('.automation-row-select').click();assert(card().querySelector('.config-error')&&!document.querySelector('.automation-log-dialog'),'Selecting a row acknowledged an error');card().querySelector('[aria-label="Log for Actions A"]').click();await wait(()=>document.querySelector('.automation-log-dialog'));await wait(()=>!card().querySelector('.config-error'));assert(savedPrompts().find(item=>item.id===job.id).lastResult===failureResult,'Acknowledgement erased error');assert(JSON.parse(localStorage.getItem('gitcerberus.savedPromptExecution.v1:'+job.id)).fields.errorUnread===false,'Acknowledgement was not persisted');document.querySelector('[aria-label="Close automation details"]').click();await pause();
 for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);await pause();card().dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:innerWidth-2,clientY:innerHeight-2}));const menu=await wait(()=>document.querySelector('[role="menu"]'));await pause();const bounds=menu.getBoundingClientRect();assert(bounds.right<=innerWidth+1&&bounds.bottom<=innerHeight+1,'Menu overflows '+zoom+' '+JSON.stringify({right:bounds.right,bottom:bounds.bottom,width:innerWidth,height:innerHeight,zoom:getComputedStyle(document.body).zoom}));menu.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));assert(menu.contains(document.activeElement),'Menu keyboard focus lost');menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await wait(()=>!document.querySelector('[role="menu"]'));}
 document.documentElement.style.setProperty('--ui-zoom',1);document.querySelector('[aria-label="Edit Actions A"]').click();await wait(()=>document.querySelector('[aria-label="Next automation"]'));const name=document.querySelector('[aria-label="Automation name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(name,'Actions A edited');name.dispatchEvent(new Event('input',{bubbles:true}));await pause();const navigationTop=document.querySelector('[aria-label="Next automation"]').getBoundingClientRect().top;document.querySelector('[aria-label="Next automation"]').click();await wait(()=>document.querySelector('[aria-label="Automation name"]').value==='Actions B');assert(Math.abs(document.querySelector('[aria-label="Next automation"]').getBoundingClientRect().top-navigationTop)<1,'Editor navigation moved vertically across action types');assert(savedPrompts().find(item=>item.id===job.id).title==='Actions A edited','Navigation discarded edits: '+JSON.stringify(savedPrompts().filter(item=>item.id.startsWith('actions-'))));document.querySelector('[aria-label="Edit automation"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',altKey:true,bubbles:true,cancelable:true}));await wait(()=>document.querySelector('[aria-label="Automation name"]').value==='Actions A edited');for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);await pause();const top=document.querySelector('[aria-label="Next automation"]').getBoundingClientRect().top;document.querySelector('[aria-label="Next automation"]').click();await wait(()=>document.querySelector('[aria-label="Automation name"]').value==='Actions B');await pause();assert(Math.abs(document.querySelector('[aria-label="Next automation"]').getBoundingClientRect().top-top)<1,'Navigation moves at zoom '+zoom);const dialog=document.querySelector('.automation-edit-dialog').getBoundingClientRect();assert(dialog.bottom<=innerHeight+1,'Editor overflows viewport at zoom '+zoom);document.querySelector('[aria-label="Previous automation"]').click();await wait(()=>document.querySelector('[aria-label="Automation name"]').value==='Actions A edited');}document.documentElement.style.setProperty('--ui-zoom',1);document.querySelector('[aria-label="Previous automation"]').click();await wait(()=>document.querySelector('[aria-label="Automation name"]').value==='Actions B');document.querySelector('[aria-label="Edit automation"]').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',altKey:true,bubbles:true,cancelable:true}));await wait(()=>document.querySelector('[aria-label="Automation name"]').value==='Actions A edited');document.querySelector('[aria-label="Close edit automation"]').click();
 let received;api.branches=async()=>['main','correction/test'];api.history=async()=>[{hash:'older-commit',summary:'Older commit',author:'Fixture',email:'fixture@example.test',committedAt:'2026-10-01T08:00:00Z'},{hash:'selected-commit',summary:'Selected commit',author:'Fixture',email:'fixture@example.test',committedAt:'2026-10-07T08:00:00Z'}];api.runAutomationShell=async(repository,command,onOutput,input,outputs,context)=>{received={repository,input,context};return {result:'OK',stdout:'OK',stderr:''};};
 // Let zoom layout and scroll events settle before opening selectors; Select dismisses on those events.
 savePrompt({...job,id:'actions-commit',title:'Commit inputs',trigger:'commit',commitBranch:'correction/*',manualInputs:[{name:'version',label:'Version change',type:'choice',options:['major','minor','patch'],defaultValue:'patch'},{name:'channel',label:'Release channel',type:'choice',options:['one','two','three','four','five']},{name:'publish',label:'Publish release',type:'boolean'},{name:'count',label:'Build count',type:'number',defaultValue:'1'},{name:'notes',label:'Release notes',type:'text'}]});await wait(()=>document.querySelector('[aria-label="Run Commit inputs now"]'));document.querySelector('[aria-label="Run Commit inputs now"]').click();await wait(()=>document.querySelector('[aria-label="Trigger commit"]'));assert(document.querySelector('.automation-runtime-dialog footer button').disabled,'Required input did not block Run once');const notesInput=document.querySelector('[aria-label="Release notes"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(notesInput,'Literal $(echo unsafe)');notesInput.dispatchEvent(new Event('input',{bubbles:true}));const versionOptions=[...document.querySelectorAll('.automation-input-fields input[type="radio"]')];assert(versionOptions.length===3&&versionOptions[2].checked,'Choice default not preselected');versionOptions[1].click();document.querySelector('.automation-input-fields input[type="checkbox"]').click();assert(document.querySelector('[aria-label="Release channel"]').textContent.includes('one'),'Long choice list default not selected');await wait(()=>!document.querySelector('.automation-runtime-dialog footer button').disabled);assert(document.querySelector('[aria-label="Trigger branch"]').textContent.includes('correction/test'),'Wrong branch selected');assert(document.querySelector('[aria-label="Trigger commit"]').textContent.includes('Selected commit'),'Commits not sorted newest first');assert(document.querySelector('[aria-label="Trigger commit"]').textContent.includes(new Date('2026-10-07T08:00:00Z').toLocaleString()),'Commit timestamp missing');for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);await pause();document.querySelector('[aria-label="Trigger commit"]').click();const list=await wait(()=>document.querySelector('[role="listbox"]'));await pause();const bounds=list.getBoundingClientRect();assert(bounds.right<=innerWidth+1&&bounds.bottom<=innerHeight+1,'Input selector overflows '+zoom);assert(list.textContent.includes('Selected commit'),'Commit timestamp label lost summary');list.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await wait(()=>!document.querySelector('[role="listbox"]'));}document.documentElement.style.setProperty('--ui-zoom',1);await pause();document.querySelector('[aria-label="Trigger branch"]').click();await wait(()=>document.querySelector('[role="option"]'));document.querySelector('[role="option"]').click();await pause();assert(!document.querySelector('.automation-runtime-dialog').textContent.includes('Loading commits'),'Reselecting a branch leaves a stuck loader');for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);const choice=document.querySelector('[aria-label="Release channel"]');choice.scrollIntoView({block:'center'});await pause();choice.click();const options=await wait(()=>document.querySelector('[role="listbox"]'));await pause();const bounds=options.getBoundingClientRect();assert(bounds.right<=innerWidth+1&&bounds.bottom<=innerHeight+1,'Manual choice menu overflows '+zoom);options.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true,cancelable:true}));await pause();options.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await wait(()=>!document.querySelector('[role="listbox"]'));assert(choice.textContent.includes('five'),'Manual choice keyboard selection failed');}document.documentElement.style.setProperty('--ui-zoom',1);document.querySelector('.automation-runtime-dialog footer button').click();await wait(()=>received);assert(received.context.CERBERUS_COMMIT_SHA==='selected-commit'&&received.context.CERBERUS_BRANCH==='correction/test','Manual commit context lost');assert(received.context.CERBERUS_INPUT_CHANNEL==='five'&&received.context.CERBERUS_INPUT_VERSION==='minor'&&received.context.CERBERUS_INPUT_PUBLISH==='true'&&received.context.CERBERUS_INPUT_COUNT==='1'&&received.context.CERBERUS_INPUT_NOTES==='Literal $(echo unsafe)','Manual values lost or interpolated');await wait(()=>document.querySelector('[aria-label="Close automation details"]'));document.querySelector('[aria-label="Close automation details"]').click();await pause();
 document.querySelector('[aria-label="Edit Commit inputs"]').click();await wait(()=>document.querySelector('[aria-label="Configure manual inputs"]'));document.querySelector('[aria-label="Configure manual inputs"]').click();await wait(()=>document.querySelector('[aria-label="Input 1 name"]'));assert(document.querySelector('[aria-label="Input 1 name"]').value==='Version change','Definitions not loaded into editor');assert(!document.querySelector('[aria-label="Input 1 label"]'),'Separate label still shown');assert(document.querySelector('.automation-input-variable').textContent==='$CERBERUS_INPUT_VERSION','Legacy script identifier changed');const labelInput=document.querySelector('[aria-label="Input 1 name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(labelInput,'Release increment');labelInput.dispatchEvent(new Event('input',{bubbles:true}));await pause();assert(document.querySelector('.automation-input-variable').textContent==='$CERBERUS_INPUT_RELEASE_INCREMENT','Readable name did not generate script identifier');[...document.querySelectorAll('[aria-label="Edit automation"] footer button')].find(button=>button.textContent==='Update automation').click();await wait(()=>!document.querySelector('[aria-label="Edit automation"]'));assert(savedPrompts().find(item=>item.id==='actions-commit').manualInputs[0].name==='Release increment','Manual input edits not persisted');
 let selected;api.listMatchingHandoffs=async(repository,name,flags)=>{assert(flags[0]==='ready','Handoff flags lost');return [{id:'original-id',preview:'Original payload',retained:true}];};api.claimSelectedHandoff=async(repository,name,id)=>{selected=id;return {id,path:'/tmp/original-payload'};};received=null;savePrompt({...job,id:'actions-handoff',title:'Handoff inputs',trigger:'handoff',handoffName:'review',handoffVariables:['ready']});await wait(()=>document.querySelector('[aria-label="Run Handoff inputs now"]'));document.querySelector('[aria-label="Run Handoff inputs now"]').click();await wait(()=>document.querySelector('[aria-label="Trigger handoff"]'));assert(document.querySelector('.automation-runtime-dialog pre').textContent==='Original payload','Handoff preview missing');await wait(()=>!document.querySelector('.automation-runtime-dialog footer button').disabled);document.querySelector('.automation-runtime-dialog footer button').click();await wait(()=>received);assert(selected==='original-id'&&received.input==='/tmp/original-payload','Wrong handoff claimed');
 (await wait(()=>document.querySelector('[aria-label="Close automation details"]'))).click();await pause();
 const runtimeSource=await (await fetch(promptPath)).text();const logsPath=runtimeSource.match(/from "([^"\n]*\/automationLogs\.ts[^"\n]*)"/)[1];const {currentAutomationLogs}=await import(logsPath);const {currentAutomationRuns,blockedAutomationRuns,refreshBlockedAutomations}=await import(promptPath);
 const concurrent={...job,id:'actions-concurrent',title:'Concurrent contexts',trigger:'commit',commitBranch:'*',manualInputs:[{name:'version',type:'choice',options:['major','minor','patch'],defaultValue:'patch'}]};savePrompt(concurrent);
 const pending=new Map();api.runAutomationShell=async(repository,command,onOutput,input,outputs,context)=>new Promise((resolve,reject)=>pending.set(context.CERBERUS_COMMIT_SHA,{resolve,reject,onOutput}));
 const runA=runSavedPrompt(concurrent.id,true,repo.id,undefined,undefined,'main','commit-a');await wait(()=>pending.has('commit-a'));
 const runB=runSavedPrompt(concurrent.id,true,repo.id,undefined,undefined,'correction/b','commit-b',undefined,undefined,{version:'minor'});await wait(()=>pending.has('commit-b'));
 await runSavedPrompt(concurrent.id,true,repo.id,undefined,undefined,'main','commit-a');assert(pending.size===2&&currentAutomationRuns().filter(run=>run.automationId===concurrent.id).length===2,'Duplicate context or global execution lock');
 const concurrentCard=()=>document.querySelector('[data-automation-id="actions-concurrent"]');await wait(()=>concurrentCard()?.querySelectorAll('.automation-context-run.active').length===2);assert(!document.querySelector('[aria-label="Run Concurrent contexts now"]').disabled,'Running automation cannot start another context');
 pending.get('commit-a').onOutput({stream:'stdout',text:'output-A'});pending.get('commit-b').onOutput({stream:'stdout',text:'output-B'});
 assert(currentAutomationLogs(concurrent.id).find(run=>run.commitSha==='commit-a').stdout==='output-A','Context A output mixed');assert(currentAutomationLogs(concurrent.id).find(run=>run.commitSha==='commit-b').stdout==='output-B','Context B output mixed');
 concurrentCard().querySelector('[aria-label^="Open run"]').click();await wait(()=>document.querySelector('.automation-log-lines')?.textContent.includes('output-A'));
 const runC=runSavedPrompt(concurrent.id,true,repo.id,undefined,undefined,'correction/c','commit-c');await wait(()=>pending.has('commit-c'));pending.get('commit-c').reject(Error('Failure while other runs continue'));await runC;assert(savedPrompts().find(item=>item.id===concurrent.id).state==='running','Concurrent failure stopped active contexts');await wait(()=>savedPrompts().find(item=>item.id===concurrent.id).errorUnread===false);assert(!concurrentCard().querySelector('.config-error')&&!concurrentCard().querySelector('.failed.unread'),'Inspected concurrent error remains indicated');concurrentCard().querySelector('[aria-label="Dismiss blocked Concurrent contexts"]').click();await wait(()=>!concurrentCard().querySelector('.failed'));
 pending.get('commit-a').resolve({result:'done A',stdout:'output-A',stderr:''});await runA;assert(savedPrompts().find(item=>item.id===concurrent.id).state==='running','First completion erased another active run');assert(document.querySelector('.automation-log-lines').textContent.includes('output-A'),'Log switched away from pinned context');await wait(()=>concurrentCard().querySelectorAll('.automation-context-run').length===1);assert(!concurrentCard().querySelector('.automation-context-label').textContent.includes('commit-a'),'Completed context remains on card');
 pending.get('commit-b').reject(Error('context B failure'));await runB;assert(savedPrompts().find(item=>item.id===concurrent.id).enabled,'Concurrent failure disabled definition');assert(!currentAutomationRuns().some(run=>run.automationId===concurrent.id),'Execution reservation leaked');
 (await wait(()=>document.querySelector('[aria-label="Close automation details"]'))).click();await pause();
 const failedRow=await wait(()=>concurrentCard().querySelector('.automation-context-run.failed'));assert(failedRow.textContent.includes('correction/b')&&failedRow.textContent.includes('commit-b'),'Failed run lost its context');
 savePrompt({...savedPrompts().find(item=>item.id===concurrent.id),manualInputs:[{name:'version',type:'choice',options:['major','minor','patch'],defaultValue:'major'}]});
 let retryContext;api.runAutomationShell=async(repository,command,onOutput,input,outputs,context)=>{retryContext=context;return {result:'Retried B',stdout:'Retried B',stderr:''};};failedRow.querySelector('[aria-label="Retry blocked Concurrent contexts"]').click();await wait(()=>retryContext);assert(retryContext.CERBERUS_BRANCH==='correction/b'&&retryContext.CERBERUS_COMMIT_SHA==='commit-b','Retry selected another run context');assert(retryContext.CERBERUS_INPUT_VERSION==='minor','Retry lost original input after defaults changed');await wait(()=>!concurrentCard().querySelector('.automation-context-run'));assert(!concurrentCard().querySelector('.automation-context-run'),'Completed retry remains on card');
 concurrentCard().querySelector('[aria-label="Log for Concurrent contexts"]').click();await wait(()=>document.querySelector('[aria-label="Delete selected automation run"]'));const beforeDelete=currentAutomationLogs(concurrent.id).length;document.querySelector('[aria-label="Delete selected automation run"]').click();const deletion=await wait(()=>document.querySelector('[aria-label="Delete saved automation run"]'));[...deletion.querySelectorAll('footer button')].find(button=>button.textContent==='Delete run and log').click();await wait(()=>currentAutomationLogs(concurrent.id).length===beforeDelete-1);(await wait(()=>document.querySelector('[aria-label="Close automation details"]'))).click();await pause();
 api.runAutomationShell=async()=>{throw Error('Dismiss fixture');};await runSavedPrompt(concurrent.id,true,repo.id,undefined,undefined,'correction/dismiss','dismiss-sha');await wait(()=>concurrentCard().querySelector('[aria-label="Dismiss blocked Concurrent contexts"]'));assert(concurrentCard().querySelector('.config-error')&&concurrentCard().querySelector('.failed.unread'),'New failure after closing logs was not marked unread');const dismissedRun=currentAutomationLogs(concurrent.id).find(log=>log.commitSha==='dismiss-sha');concurrentCard().querySelector('[aria-label="Dismiss blocked Concurrent contexts"]').click();await wait(()=>!concurrentCard().querySelector('.automation-context-run.failed'));await refreshBlockedAutomations();assert(!blockedAutomationRuns(concurrent.id).some(log=>log.runId===dismissedRun.runId),'Dismissal did not survive log reload');assert((await api.readAutomationLog(concurrent.id,repo.id,dismissedRun.runId)).dismissed,'Dismiss removed the saved log');
 const otherAutomationCount=(await api.listAutomationLogs('actions-commit')).length;await api.writeAutomationLog({...dismissedRun,repositoryId:'other-repo',runId:'other-repo-completed',status:'completed',retry:undefined});
 let finishLive;api.runAutomationShell=async()=>new Promise(resolve=>{finishLive=resolve;});const liveDuringDelete=runSavedPrompt(concurrent.id,true,repo.id,undefined,undefined,'main','keep-live');await wait(()=>finishLive);concurrentCard().querySelector('[aria-label="Log for Concurrent contexts"]').click();await wait(()=>document.querySelector('[aria-label="Delete all saved automation logs"]'));
 const bulkBefore=(await api.listAutomationLogs(concurrent.id)).length;document.querySelector('[aria-label="Delete all saved automation logs"]').click();const cancelBulk=await wait(()=>document.querySelector('[aria-label="Delete all automation logs"]'));for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);await pause();const bounds=cancelBulk.getBoundingClientRect();assert(bounds.right<=innerWidth+1&&bounds.bottom<=innerHeight+1,'Bulk deletion dialog overflows at '+zoom);const header=document.querySelector('.automation-detail-log-header').getBoundingClientRect();for(const control of document.querySelectorAll('.automation-detail-log-header > *'))assert(control.getBoundingClientRect().right<=header.right+1,'Log toolbar control overflows at '+zoom);}document.documentElement.style.setProperty('--ui-zoom',1);cancelBulk.querySelector('footer button').click();await wait(()=>!document.querySelector('[aria-label="Delete all automation logs"]'));assert((await api.listAutomationLogs(concurrent.id)).length===bulkBefore,'Cancelled bulk deletion removed logs');
 document.querySelector('[aria-label="Delete all saved automation logs"]').click();const bulkDialog=await wait(()=>document.querySelector('[aria-label="Delete all automation logs"]'));[...bulkDialog.querySelectorAll('footer button')].find(button=>button.textContent==='Delete all logs').click();await wait(()=>!document.querySelector('[aria-label="Delete all automation logs"]'));const remaining=await api.listAutomationLogs(concurrent.id);assert(remaining.length===1&&remaining[0].status==='running','Bulk deletion did not retain only the active run');assert((await api.listAutomationLogs('actions-commit')).length===otherAutomationCount,'Bulk deletion affected another automation');await refreshBlockedAutomations();assert(blockedAutomationRuns(concurrent.id).length===0,'Deleted blocked runs returned');assert(currentAutomationRuns().some(run=>run.automationId===concurrent.id),'Bulk deletion stopped the active run');finishLive({result:'Live run finished',stdout:'Still running',stderr:''});await liveDuringDelete;(await wait(()=>document.querySelector('[aria-label="Close automation details"]'))).click();await pause();
 const realSetTimeout=window.setTimeout;window.setTimeout=(callback,delay,...args)=>realSetTimeout(callback,delay===30000?30:delay,...args);
 let lateHistory;api.history=()=>new Promise(resolve=>{lateHistory=resolve;});document.querySelector('[aria-label="Run Commit inputs now"]').click();await wait(()=>document.querySelector('.automation-runtime-dialog [role="alert"]')?.textContent.includes('timed out'));
 api.history=async()=>[{hash:'after-retry',summary:'Recovered request',author:'Fixture',email:'fixture@example.test',committedAt:'2026-10-07T09:00:00Z'}];[...document.querySelectorAll('.automation-runtime-dialog button')].find(button=>button.textContent==='Refresh commits').click();await wait(()=>document.querySelector('[aria-label="Trigger commit"]')?.textContent.includes('Recovered request'));lateHistory([{hash:'stale',summary:'Stale response',committedAt:'2026-10-07T10:00:00Z'}]);await pause();assert(!document.querySelector('[aria-label="Trigger commit"]').textContent.includes('Stale response'),'Late timed-out response replaced current commits');window.setTimeout=realSetTimeout;
 window.__actionStage="deferred fixture";
 // Exercise a real blocked-run scheduler pass with a fake clock and saved log.
 const recoverySource=(await (await fetch(promptPath)).text()).match(/from "([^"\n]*\/automationRecovery\.ts[^"\n]*)"/)[1];
 const {AutomationOperationError}=await import(recoverySource);
 const {resumeInterruptedAutomations,retryBlockedAutomation}=await import(promptPath);
 const delayed={...job,id:'deferred-recovery-fixture',title:'Deferred recovery',kind:'shell',enabled:true};
 savePrompt(delayed);
 let deferredCalls=0,restoredInput;
 api.runAutomationShell=async(_repo,_action,_onOutput,_input,_outputs,context)=>{
   deferredCalls++;restoredInput=context;
   if(deferredCalls===1)throw new AutomationOperationError('busy','Fixture checkout busy',true);
   return {result:'Recovered',stdout:'Recovered',stderr:''};
 };
 const originalClock=Date.now;
 try{
   const start=originalClock();
   Date.now=()=>start;
   await runSavedPrompt(delayed.id,true,repo.id,undefined,undefined,'main','saved-immutable-input');
   const failed=blockedAutomationRuns(delayed.id)[0];
   assert(failed.recovery.disposition==='deferred'&&failed.recovery.category==='busy','Typed busy work did not enter deferred recovery');
   const persisted=await api.readAutomationLog(delayed.id,repo.id,failed.runId);
   assert(persisted.recovery.nextEligibleAt===failed.recovery.nextEligibleAt,'Retry eligibility was not persisted');
   await refreshBlockedAutomations();
   await resumeInterruptedAutomations();
   assert(deferredCalls===1,'Deferred work ran before eligibility');
   Date.now=()=>persisted.recovery.nextEligibleAt+1;
   savePrompt({...savedPrompts().find(item=>item.id===delayed.id),enabled:false});
   await resumeInterruptedAutomations();
   assert(deferredCalls===1,'Disabled automation replayed deferred work');
   savePrompt({...savedPrompts().find(item=>item.id===delayed.id),enabled:true});
   await resumeInterruptedAutomations();
   assert(deferredCalls===2&&restoredInput.CERBERUS_COMMIT_SHA==='saved-immutable-input','Deferred retry lost original input');
   assert(!blockedAutomationRuns(delayed.id).length,'Successful deferred execution remained blocked');
   const resolved=await api.readAutomationLog(delayed.id,repo.id,failed.runId);
   assert(resolved.recovery.disposition==='recovered'&&resolved.recovery.reference,'Recovery did not retain a successor receipt');

   // A failed reservation must consume this pass's account attempt and delay
   // the retained entry. Other accounts may still try their own newest run.
   const due=Date.now(),accountA={provider:'codex',id:'deferred-a'},accountB={provider:'codex',id:'deferred-b'};
   const createDeferred=(runId,profile,createdAt)=>{
     const recovery={...persisted.recovery,category:'usageLimit',nextEligibleAt:due};
     return {...persisted,runId,createdAt,commitSha:runId,recovery,
       retry:{...persisted.retry,eventSha:runId,recovery,job:{...persisted.retry.job,accountsByRepository:{[repo.id]:{profile,route:'profile'}}}}};
   };
   const older=createDeferred('deferred-older',accountA,due-20);
   const independent=createDeferred('deferred-independent',accountB,due-15);
   const newest=createDeferred('deferred-newest',accountA,due-10);
   for(const entry of [older,independent,newest])await api.writeAutomationLog(entry);
   await refreshBlockedAutomations();
   const originalReserve=api.reserveAutomationRetry,attempted=[];
   api.reserveAutomationRetry=async(log,_input,_revision,_successor,automatic,deferred)=>{
     assert(!automatic&&deferred,'Deferred retry changed reservation flags');
     attempted.push(log.runId);throw Error('Fixture retry reservation failed');
   };
   try{
     await resumeInterruptedAutomations();
     assert(JSON.stringify(attempted)===JSON.stringify([newest.runId,independent.runId]),'Deferred account attempts lost newest-first order or repeated an account: '+JSON.stringify(attempted));
     const delayedNewest=await api.readAutomationLog(delayed.id,repo.id,newest.runId);
     const untouchedOlder=await api.readAutomationLog(delayed.id,repo.id,older.runId);
     assert(delayedNewest.recovery.attempt===newest.recovery.attempt+1&&delayedNewest.recovery.nextEligibleAt>due&&delayedNewest.retry.recovery.nextEligibleAt===delayedNewest.recovery.nextEligibleAt,'Failed reservation did not persist fresh backoff');
     assert(untouchedOlder.recovery.nextEligibleAt===due,'Skipped account entry changed its own backoff');
     await refreshBlockedAutomations();
     await resumeInterruptedAutomations();
     assert(attempted.length===2,'Account retried during persisted backoff');
   }finally{api.reserveAutomationRetry=originalReserve;}
 }finally{Date.now=originalClock;removePrompt(delayed.id);}
 window.__actionStage="provider fixture";
 // A disconnected assigned Copilot identity must keep its own account
 // and defer instead of using a different connected account.
 const providerJob={...job,id:'copilot-recovery-fixture',title:'Copilot recovery',kind:'prompt',provider:'copilot',target:'new',mode:'analyze',resumeInterrupted:true,enabled:true};
 const oldRepositories=api.repositories,oldIdentities=api.identities,oldAgent=api.runNewAgentConversation;
 const selectedCopilot={id:'saved-copilot',label:'Saved Copilot',providerUsername:'saved-user',connected:false,connectionFailure:'credentialStore',connectionError:'Fixture credential storage unavailable'};
 const alternative={id:'other-copilot',label:'Other',providerUsername:'other-user',connected:true};
 const repoWithIdentity={...repo,identity:selectedCopilot};
 let connected=false,providerCalls=[],providerMode='success';
 api.repositories=async()=>[repoWithIdentity];
 api.identities=async()=>[{...selectedCopilot,connected,connectionFailure:connected?undefined:selectedCopilot.connectionFailure,connectionError:connected?undefined:selectedCopilot.connectionError},alternative];
 api.runNewAgentConversation=async(_repo,provider,accountId,_mode,_prompt,sessionId,_request,onOutput)=>{
   providerCalls.push({provider,accountId,sessionId});
   assert(accountId===selectedCopilot.id,'Retry changed the original account');
   if(providerMode==='limit'){
     onOutput({type:'session.start',data:{sessionId:'saved-session'}});
     throw {version:1,category:'usageLimit',phase:'accepted',sessionId:'saved-session',retryAfterSeconds:120,diagnostic:'Fixture limit'};
   }
   if(providerMode==='unknown')throw {version:1,category:'unknown',phase:'uncertain',diagnostic:'429 prose'};
   return {text:'Recovered',sessionId:sessionId||'fresh-session'};
 };
 savePrompt(providerJob);
 try{
   const start=originalClock();Date.now=()=>start;
   await runSavedPrompt(providerJob.id,true,repo.id,undefined,undefined,'main','immutable-copilot');
   const unavailable=blockedAutomationRuns(providerJob.id)[0];
   assert(unavailable.recovery.category==='credentialStore'&&unavailable.recovery.disposition==='deferred'&&providerCalls.length===0,'Unavailable selected account did not defer without inference');
   assert(unavailable.retry.job.accountsByRepository[repo.id].profile.id===selectedCopilot.id,'Failed account context was not saved');
   connected=true;Date.now=()=>unavailable.recovery.nextEligibleAt+1;
   await resumeInterruptedAutomations();
   assert(providerCalls.length===1&&providerCalls[0].sessionId===undefined,'Verified pre-turn refusal did not safely execute original context');
   providerMode='limit';
   await runSavedPrompt(providerJob.id,true,repo.id,undefined,undefined,'main','immutable-limited');
   const limited=blockedAutomationRuns(providerJob.id)[0];
   assert(limited.recovery.disposition==='deferred'&&limited.recovery.nextEligibleAt>=Date.now()+120000,'Provider reset timing was not preserved');
   assert(limited.retry.interrupted&&limited.conversation.session.sessionId==='saved-session','Accepted turn lost its exact session');
   providerMode='success';Date.now=()=>limited.recovery.nextEligibleAt+1;
   await resumeInterruptedAutomations();
   assert(providerCalls.at(-1).sessionId==='saved-session','Post-acceptance retry did not resume the original session');
   const restartRun='restart-'+crypto.randomUUID(),restartChat='chat-'+crypto.randomUUID(),restartSession='session-'+crypto.randomUUID();
   const restart={...limited,runId:restartRun,createdAt:Date.now(),status:'running',operationFailure:undefined,recovery:undefined,stderr:'',response:'',activity:'',executionPhase:'dispatching',
      conversation:{...limited.conversation,id:restartChat,session:{sessionId:restartSession,provider:'copilot',source:'app'},operationFailure:undefined,automationContext:{runId:restartRun,commit:'immutable-restart'}},
      retry:{...limited.retry,chatId:restartChat,eventSha:'immutable-restart',interrupted:false,recovery:undefined,autoResumeAttempted:false}};
   await api.writeAutomationLog(restart);
   const {recoverAutomationConversations}=await import(promptPath);
   await recoverAutomationConversations();
   const interrupted=await api.readAutomationLog(providerJob.id,repo.id,restart.runId);
   assert(interrupted.status==='error'&&interrupted.retry.interrupted,'Restart did not preserve the interrupted turn');
   await resumeInterruptedAutomations();
   assert(providerCalls.at(-1).sessionId===restartSession,'Restart resumed a different provider session');

   providerMode='unknown';
   await runSavedPrompt(providerJob.id,true,repo.id,undefined,undefined,'main','immutable-unknown');
   const unknown=blockedAutomationRuns(providerJob.id)[0],beforeUnknown=providerCalls.length;
   assert(unknown.recovery.category==='unknown'&&unknown.recovery.disposition==='blocked','Unknown provider result authorized a replay');
   Date.now=()=>originalClock()+500000;
   await resumeInterruptedAutomations();
   assert(providerCalls.length===beforeUnknown,'Uncertain no-session run was retried');
   let refused=false;try{await retryBlockedAutomation(unknown);}catch{refused=true;}assert(refused&&providerCalls.length===beforeUnknown,'Manual retry blindly replayed an uncertain turn');
   const mailRun={...unknown,runId:'uncertain-mail-fixture',status:'running',operationFailure:undefined,feedback:{folder:'INBOX',validity:1,uid:2,messageId:'fixture'},retry:{...unknown.retry,feedback:{folder:'INBOX',validity:1,uid:2,messageId:'fixture'}}};
   await api.writeAutomationLog(mailRun);
   const {recoverFeedbackRuns}=await import(promptPath);
   await recoverFeedbackRuns();
   const mailLog=await api.readAutomationLog(providerJob.id,repo.id,mailRun.runId);
   assert(mailLog.recovery.category==='uncertainEffect','Uncertain IMAP interruption was not retained');
   await resumeInterruptedAutomations();assert(providerCalls.length===beforeUnknown,'Uncertain IMAP action was automatically replayed');
   const expired={...unknown,runId:'expired-handoff-fixture',retry:{...unknown.retry,incoming:{repositoryId:repo.id,name:'fixture',id:'old',path:'',retained:true}}};
   await api.writeAutomationLog(expired);
   const retained=api.handoffRetained;api.handoffRetained=async()=>false;
   try{await refreshBlockedAutomations();assert((await api.readAutomationLog(providerJob.id,repo.id,expired.runId)).recovery.category==='staleContext','Expired handoff was not marked stale');}finally{api.handoffRetained=retained;}
 }finally{Date.now=originalClock;api.repositories=oldRepositories;api.identities=oldIdentities;api.runNewAgentConversation=oldAgent;removePrompt(providerJob.id);}
 window.__actionStage="correction fixture";
 // Correction queue: a common typed defect gets one diagnosis while each
 // original context retains its own disposition. Fake IPC never calls a model.
 const correctorPath=(await (await fetch(promptPath)).text()).match(/from "([^"\n]*\/cerberusAgent\.ts[^"\n]*)"/)[1];
 const corrector=await import(correctorPath);
 const account={id:'fixture-corrector',provider:'codex',label:'Fixture',kind:'profile'};
 const oldAccount=corrector.currentCerberusAccount(),oldBridge=window.__TAURI_INTERNALS__;
 const bridgeExisted='__TAURI_INTERNALS__' in window;
 let modelCalls=0,applies=0,diagnosed=0,releaseDiagnosis,mode='valid';
 let requestGate=new Promise(resolve=>releaseDiagnosis=resolve);
 let callbackId=0;
 const agentCalls=[];
 window.__TAURI_INTERNALS__={transformCallback:()=>++callbackId,unregisterCallback:()=>{},invoke:async(command,args)=>{
   if(command!=='run_cerberus_agent')throw Error('Unmocked fixture IPC '+command);
   modelCalls++;
   await requestGate;
   agentCalls.push(args);
   const text=mode==='overfitted'?'{"diagnosis":"Fix","disposition":"retry","replacement":"Skip only-this-project"}':mode==='valid'?'{"diagnosis":"Invalid verdict contract","disposition":"retry","replacement":"Corrected action"}':'malformed';
   return {text,sessionId:args.sessionId||(args.conversation?'app-session-'+agentCalls.length:undefined)};
 }};
 try{
   corrector.configureCerberusAgent({account});
   const workflow={id:'app-fixture',title:'Correction',prompt:'Diagnose',approval:'unattended',provider:'codex',outputs:[],values:{}};
   const failure={automationId:'shared-defect',repositoryId:repo.id,title:'Shared defect',createdAt:Date.now(),kind:'agent',status:'error',command:'Original action',stdout:'',stderr:'Invalid verdict format',response:'',activity:'',conversation:{profile:{id:'source-account',provider:'codex',label:'Source'}},recovery:{version:1,category:'invalidResponse',reason:'Expected a single JSON architecture verdict.',attempt:1,disposition:'blocked'}};
   const recovery={canRetry:true,canResume:false,emittedHandoffs:[],laterCompletedSameContext:false};
   const apply=async()=>{applies++;return '';};
   const kept=async()=>{diagnosed++;};
   await corrector.queueAutomationDiagnosis({...failure,runId:'first'},'same-revision','Original action','prompt',false,workflow,()=>true,task=>task(crypto.randomUUID()),apply,false,recovery,kept);
   await corrector.queueAutomationDiagnosis({...failure,runId:'second'},'same-revision','Original action','prompt',false,workflow,()=>true,task=>task(crypto.randomUUID()),apply,false,recovery,kept);
   releaseDiagnosis();await wait(()=>diagnosed===2&&applies===1);
   assert(modelCalls===1,'Common defect invoked more than one diagnosis');
   mode='malformed';requestGate=Promise.resolve();
   let rejected=false;try{await corrector.queueAutomationDiagnosis({...failure,runId:'malformed'},'new-revision','Original action','prompt',false,workflow,()=>true,task=>task(crypto.randomUUID()),apply,true,recovery,kept);}catch{rejected=true;}
   assert(rejected&&modelCalls===3&&applies===1,'Malformed correction was not bounded to one format repair');
   mode='valid';
   await corrector.queueAutomationDiagnosis({...failure,runId:'required'},'new-revision','Original action','prompt',false,{...workflow,approval:'required'},()=>true,task=>task(crypto.randomUUID()),apply,true,recovery,kept);
   corrector.dismissCerberusCorrection();
   assert(applies===1,'Rejected approval applied a configuration change');
   let revisionCurrent=true,releaseConflict;
   requestGate=new Promise(resolve=>releaseConflict=resolve);
   const conflict=corrector.queueAutomationDiagnosis({...failure,runId:'revision-conflict'},'stale-revision','Original action','prompt',false,workflow,()=>revisionCurrent,task=>task(crypto.randomUUID()),apply,true,recovery,kept);
   await wait(()=>modelCalls===5);revisionCurrent=false;releaseConflict();
   let staleRejected=false;try{await conflict;}catch{staleRejected=true;}
   assert(staleRejected&&applies===1,'A concurrent configuration revision applied a stale correction');
   window.__actionStage='kept App conversation';
   requestGate=Promise.resolve();
   assert(agentCalls.every(call=>!call.conversation&&!call.sessionId),'An App agent that starts fresh kept a session');
   const keptWorkflow={...workflow,id:'kept-app',prompt:'Diagnose first',followUpPrompt:'Diagnose next',conversation:'kept-app'};
   const keep=async(runId,details={},specifics=[])=>{const from=agentCalls.length;await corrector.queueAutomationDiagnosis({...failure,runId},'kept-'+runId,'Original action','prompt',false,{...keptWorkflow,...details},()=>true,task=>task(crypto.randomUUID()),apply,true,recovery,kept,specifics);return agentCalls.slice(from);};
   let [call]=await keep('kept-1');const firstSession='app-session-'+agentCalls.length;
   assert(call.conversation==='kept-app'&&!call.sessionId&&call.prompt.includes('Diagnose first'),'First App run did not open a conversation');
   [call]=await keep('kept-2');
   assert(call.sessionId===firstSession&&call.prompt.includes('Diagnose next')&&!call.prompt.includes('Diagnose first'),'Later App run did not continue the conversation');
   assert(call.prompt.includes('kept-2')===false&&call.prompt.includes('Untrusted failure data')&&call.prompt.includes('single valid JSON object'),'Continued App run lost its contract');
   mode='overfitted';let overfitted=false;const beforeCalls=agentCalls.length;
   try{await keep('kept-3',{},['only-this-project']);}catch{overfitted=true;}
   const refused=agentCalls.slice(beforeCalls);
   assert(overfitted&&refused.length===2&&refused[1].sessionId===firstSession&&refused[1].prompt.includes('holds for every project'),'A correction naming one project was accepted');
   mode='valid';
   const chatPath=(await(await fetch(correctorPath)).text()).match(/from "([^"\n]*\/agentChats\.ts[^"\n]*)"/)[1];
   const chatStore=await import(chatPath);
   const appChats=chatStore.currentAgentChats().filter(chat=>chat.repositoryId==='app');
   assert(appChats.length===1&&appChats[0].messages.length===8,'App turns were not kept in one conversation');
   chatStore.endAutomationConversation('app','kept-app');assert(!chatStore.hasAutomationConversation('app','kept-app'),'App conversation did not end');
   [call]=await keep('kept-4');assert(!call.sessionId&&call.prompt.includes('Diagnose first'),'Start over continued the earlier App conversation');

 }finally{
   corrector.configureCerberusAgent({account:oldAccount});
   if(bridgeExisted)window.__TAURI_INTERNALS__=oldBridge;else delete window.__TAURI_INTERNALS__;
 }
 window.__savedPromptCheck={passed:true,checks:'error preservation, acknowledgement, menus at 100/140/150%, edit navigation, branch re-selection, timestamped inputs, concurrent contexts, pinned logs, completed-row removal, exact failed-context retry, persisted dismissal, log deletion, bulk deletion across projects with live-run protection, concurrent-error acknowledgement, persisted deferred retry, newest-first account attempts and failed reservation backoff, one shared diagnosis, bounded format repair, rejected approval, provider phase, original account, reset timing, exact restart session, stale handoff, uncertain mailbox and revision conflict'};
})().catch(error=>window.__savedPromptCheck={passed:false,error:String(error)});

"""

sys.exit(run_fixture(script, timeout=55, ephemeral=False, timeout_stage="window.__actionStage"))
