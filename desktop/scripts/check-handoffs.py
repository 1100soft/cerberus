"""Exercise saved handoff configuration and the automation runner in WebKitGTK.
Requires Vite on 127.0.0.1:3000.
"""
import json
import sys
import urllib.request
from webkit_fixture import APP_URL
import gi

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, WebKit2, GLib
urllib.request.urlopen(APP_URL, timeout=5).close()
script = r"""
(async()=>{
 const pause=(ms=40)=>new Promise(resolve=>setTimeout(resolve,ms));
 const wait=async(get)=>{for(let i=0;i<150;i++){const value=get();if(value)return value;await pause();}throw Error('Timed out waiting for handoff');};
 const assert=(value,message)=>{if(!value)throw Error(message);};
 await wait(()=>document.querySelector('[aria-label="Toggle navigation"]'));
 const cache=await (await fetch('/src/lib/conversationCache.ts')).text();
 const apiPath=cache.match(/from "([^"]*\/api\.ts[^"]*)"/)[1];
 const {api}=await import(apiPath);
 const module=await import(apiPath.replace('/lib/api.ts','/lib/savedPrompts.ts'));
 for(const job of module.savedPrompts())module.removePrompt(job.id);
 assert(module.validHandoffName('review')&&!module.validHandoffName('../review'),'Unsafe handoff name accepted');
 assert(module.validCommitBranchPatterns('main, wip, feature/*')&&module.matchesCommitBranch('feature/foo','main, wip, feature/*')&&!module.matchesCommitBranch('release/foo','main, wip, feature/*'),'Commit branch patterns failed');
 assert(module.matchesCommitBranch('wip','main, autosave/*',true)&&!module.matchesCommitBranch('main','main, autosave/*',true)&&!module.matchesCommitBranch('autosave/x','main, autosave/*',true),'Commit branch exclusions failed');
 const augmented=module.automationPromptWithHandoffs('Original task',{id:'one',name:'review',repositoryId:'1',path:'/repo/.git/claimed/review/one.txt'},{correction:'/repo/.git/outgoing/correction/two.txt'});
 assert(augmented.includes('raise the ready flag')&&augmented.includes('actual JSON booleans')&&augmented.includes('preserve flag names and case'),'Agent flag instructions missing');
 assert(augmented.startsWith('Handoff instructions')&&augmented.indexOf('Read the incoming')<augmented.indexOf('Task:')&&augmented.includes('claimed/review/one.txt')&&augmented.includes('outgoing/correction/two.txt'),'Agent prompt did not require reading the handoff first');
 const base={repositoryId:'1',repositoryIds:['1'],repositoryLabels:{'1':'backend-api'},provider:'codex',threadId:'',minutes:60,enabled:true,nextAt:0,editor:'vscode'};
 module.savePrompt({...base,id:'producer',title:'Producer',kind:'shell',prompt:'emit review',trigger:'manual',enabled:false,emitsHandoffs:['review']});
 module.savePrompt({...base,id:'consumer',title:'Consumer',kind:'shell',prompt:'read review',trigger:'handoff',handoffName:'review'});
 const stored=JSON.parse(localStorage.getItem('gitcerberus.savedPrompts.v1'));
 assert(stored.find(item=>item.id==='consumer').handoffName==='review'&&stored.find(item=>item.id==='producer').emitsHandoffs[0]==='review','Handoff configuration was not persisted');
 const namesModule=await import(apiPath.replace('/lib/api.ts','/lib/handoffNames.ts'));
 assert(namesModule.knownHandoffNames(module.savedPrompts()).includes('review'),'Active handoff name missing');
 assert(!namesModule.knownHandoffNames([]).includes('review'),'Deleted handoff name remained suggested');
 const repoList=[{id:'1',displayName:'backend-api',localPresent:true,localPath:'/virtual/1'},{id:'2',displayName:'frontend-ui',localPresent:true,localPath:'/virtual/2'}];
 assert(namesModule.handoffPairWarnings(module.savedPrompts(),repoList).length===0,'Matching handoffs were reported as incomplete');
 const unmatched=[{...base,id:'orphan',title:'Orphan',prompt:'emit',trigger:'manual',includeFutureRepositories:true,emitsHandoffs:['correction']}];
 assert(namesModule.handoffPairWarnings(unmatched,repoList)[0]==='correction must trigger an automation for 2 projects.','Unmatched emission warning is incorrect');
 assert(namesModule.handoffPairWarnings([{...base,id:'reader',title:'Reader',prompt:'read',trigger:'handoff',handoffName:'correction'}],repoList)[0]==='correction must be emitted by an automation for backend-api.','Unmatched trigger warning is incorrect');
 assert(module.validEmittedHandoff('(review)')&&!module.validEmittedHandoff('(review')&&!module.validEmittedHandoff('((review))'),'Conditional emission validation incorrect');
 const conditionalPrompt=module.automationPromptWithHandoffs('Emit review only if issues exist',undefined,{review:'/out/review'},['review']);
 assert(conditionalPrompt.includes('conditional')&&conditionalPrompt.includes('leave its output file absent'),'Conditional prompt instructions missing');
 assert(namesModule.knownHandoffNames([{...base,emitsHandoffs:['(review)']}]).includes('review'),'Conditional name not normalized for suggestions');
 const pending=[];const outputPaths=new Map();const calls=[];let claims=0,finishes=0;
 api.handoffOutputPath=async(repo,name,runId)=>`/virtual/${repo}/${name}/${runId}.txt`;
 api.publishHandoff=async(repo,name,runId)=>{const path=`/virtual/${repo}/${name}/${runId}.txt`;if(!outputPaths.has(path))return false;pending.push({id:runId,path:`/virtual/${repo}/claimed/${name}/${runId}.txt`,name,repo,payload:outputPaths.get(path),claimed:false});return true;};
 const matchPending=(item,repo,name,variables)=>item.repo===repo&&item.name===name&&!item.claimed&&(!variables?.length||variables.every(key=>item.variables?.[key]===true));
 api.hasPendingHandoff=async(repo,name,variables)=>pending.some(item=>matchPending(item,repo,name,variables));
 api.listMatchingHandoffs=async(repo,name,variables)=>pending.filter(item=>matchPending(item,repo,name,variables)).map(item=>({id:item.id,preview:item.payload||item.path,retained:false}));
 api.claimSelectedHandoff=async(repo,name,id,variables)=>{const item=pending.find(item=>item.id===id&&matchPending(item,repo,name,variables));if(!item)throw Error('Selected handoff is unavailable.');item.claimed=true;claims++;return {id:item.id,path:item.path};};
 api.claimHandoff=async(repo,name,variables)=>{const item=pending.find(item=>matchPending(item,repo,name,variables));if(!item)return null;item.claimed=true;claims++;return {id:item.id,path:item.path};};
 api.forkHandoffClaim=async(repo,name,id)=>{const original=pending.find(item=>item.repo===repo&&item.name===name&&item.id===id);if(!original)throw Error('Handoff claim is unavailable.');return {id:'fork-'+id,path:original.path};};
 api.finishHandoff=async(repo,name,id)=>{const index=pending.findIndex(item=>item.repo===repo&&item.name===name&&item.id===id);if(index>=0)pending.splice(index,1);finishes++;};
 api.releaseHandoff=async(repo,name,id)=>{const item=pending.find(item=>item.repo===repo&&item.name===name&&item.id===id);if(item)item.claimed=false;};
 api.codexThreads=async()=>({data:[]});api.cursorThreads=async()=>({data:[]});
 api.runAutomationShell=async(repo,script,onOutput,inputPath,outgoing)=>{calls.push({repo,script,inputPath,outgoing});if(script==='emit review')outputPaths.set(outgoing.review,'payload '+calls.length);else if(script!=='skip review')assert(pending.find(item=>item.path===inputPath)?.payload,'Triggered shell did not receive the claimed payload path');return {result:'done',stdout:'done',stderr:''};};
 for(let emission=1;emission<=2;emission++){
   await module.runSavedPrompt('producer',true,'1');
   await Promise.all([module.checkSavedPromptSchedule(),module.checkSavedPromptSchedule()]);
   await wait(()=>calls.filter(item=>item.script==='read review').length===emission);
   await wait(()=>pending.length===0);
   assert(claims===emission&&finishes===emission,'Handoff was processed more than once or not consumed');
   await module.checkSavedPromptSchedule();await pause();
   assert(calls.filter(item=>item.script==='read review').length===emission,'Consumed handoff retriggered');
 }
 const normalRun=api.runAutomationShell;
 api.runAutomationShell=async(repo,script,onOutput,inputPath,outgoing)=>{if(script==='read review'){calls.push({repo,script,inputPath,outgoing});throw Error('Fixture consumer failure');}return normalRun(repo,script,onOutput,inputPath,outgoing);};
 await module.runSavedPrompt('producer',true,'1');
 await wait(()=>module.savedPrompts().find(item=>item.id==='consumer')?.state==='error');
 assert(finishes===3&&pending.length===0,'Failed action left a claimed handoff that could replay');
 assert(module.savedPrompts().find(item=>item.id==='consumer').enabled,'Failure disabled the handoff consumer');
 await module.checkSavedPromptSchedule();await pause();
 assert(calls.filter(item=>item.script==='read review').length===3,'Failed handoff was processed again');
 module.savePrompt({...module.savedPrompts().find(item=>item.id==='consumer'),handoffVariables:['v','ready']});
 // Variable filters reuse matchPending / listMatchingHandoffs / claimSelectedHandoff from above.
 pending.push({id:'false',path:'/virtual/false',repo:'1',name:'review',payload:'not ready',variables:{v:false,ready:true},claimed:false});
 await module.checkSavedPromptSchedule();await pause();assert(claims===3,'False variable triggered consumer');
 pending.push({id:'true',path:'/virtual/true',repo:'1',name:'review',payload:'ready',variables:{v:true,ready:true},claimed:false});
 api.runAutomationShell=normalRun;
 await module.checkSavedPromptSchedule();await wait(()=>finishes===4);
 assert(pending.length===1&&pending[0].id==='false'&&!pending[0].claimed,'Filtered claim consumed wrong emission');
 module.savePrompt({...base,id:'conditional-producer',title:'Conditional producer',kind:'shell',prompt:'skip review',trigger:'manual',emitsHandoffs:['(review)']});
 assert(JSON.parse(localStorage.getItem('gitcerberus.savedPrompts.v1')||'[]').some(item=>item.id==='conditional-producer'&&item.emitsHandoffs[0]==='(review)'),'Conditional name not persisted');
 await module.runSavedPrompt('conditional-producer',true,'1');
 assert(pending.length===1,'Skipped conditional shell unexpectedly emitted');
 assert(calls.at(-1).outgoing.review&&!calls.at(-1).outgoing['(review)'],'Conditional shell output path uses decorated name');
 module.savePrompt({...module.savedPrompts().find(item=>item.id==='conditional-producer'),prompt:'emit review'});
 await module.runSavedPrompt('conditional-producer',true,'1');
 assert(pending.some(item=>item.name==='review'&&item.id!=='false'),'Chosen conditional shell did not emit');
 for(const job of module.savedPrompts())module.disableAutomation(job.id);
 module.savePrompt({...base,id:'sets-fixture',title:'OR sets',kind:'notification',prompt:'Matched sets',trigger:'commit',conditions:['commit','push'],conditionSets:[['commit','push'],['pullRequest','fileChange']],enabled:true});
 let setRuns=0;api.publishHandoff=async()=>false;
 const originalLog=api.writeAutomationLog;api.writeAutomationLog=async log=>{if(log.automationId==='sets-fixture'&&log.status==='completed')setRuns++;return originalLog(log);};
 module.recordConditionEvent('1','commit');module.recordConditionEvent('1','pullRequest');await module.checkSavedPromptSchedule();await pause();
 assert(setRuns===0,'Partial conditions crossed OR rows');
 module.recordConditionEvent('1','push');await module.checkSavedPromptSchedule();await wait(()=>setRuns===1);
 module.recordConditionEvent('1','fileChange');await module.checkSavedPromptSchedule();await pause();assert(setRuns===1,'Other row reused events after an OR run');
 module.recordConditionEvent('1','pullRequest');await module.checkSavedPromptSchedule();await wait(()=>setRuns===2);
 assert(module.automationConditionSets(module.savedPrompts().find(job=>job.id==='sets-fixture')).length===2,'Condition sets lost in persistence');
 module.savePrompt({...module.savedPrompts().find(job=>job.id==='sets-fixture'),trigger:'ciPass',conditions:['ciPass'],conditionSets:[['ciPass'],['ciFail']],ciSince:0,state:undefined});
 for(const [id,conclusion] of [[901,'success'],[902,'failure']]){module.recordAutomationCiRuns('1',[{id,status:'completed',conclusion,headBranch:'main',headSha:'sha-'+id,updatedAt:new Date().toISOString(),htmlUrl:'https://example.test/'+id,name:'Fixture CI'}]);await wait(()=>setRuns===id-898);}
 // A saved edit invalidates the partial set. A failed save leaves the
 // previous definition and its queued input in place.
 const queued={...base,id:'queue-edit',title:'Queue edit',kind:'notification',prompt:'Current definition',trigger:'commit',conditionSets:[['commit','push']]};
 let queueRuns=0;
 api.writeAutomationLog=async log=>{if(log.automationId===queued.id&&log.status==='completed')queueRuns++;return originalLog(log);};
 module.savePrompt(queued);
 module.recordConditionEvent('1','commit');
 module.savePrompt({...queued,title:'Updated definition'});
 module.recordConditionEvent('1','push');
 await module.checkSavedPromptSchedule();await pause();
 assert(queueRuns===0,'A saved edit reused a previous definition’s partial event');
 const writeLocal=Storage.prototype.setItem;
 Storage.prototype.setItem=function(key,value){if(key==='gitcerberus.savedPrompts.v1')throw Error('Failed edit');return writeLocal.call(this,key,value);};
 try{
   let failed=false;
   try{module.savePrompt({...queued,title:'Failed definition'});}catch{failed=true;}
   assert(failed,'The test edit should have failed at storage');
 }finally{Storage.prototype.setItem=writeLocal;}
 module.recordConditionEvent('1','commit');await wait(()=>queueRuns===1);
 assert(module.savedPrompts().find(job=>job.id===queued.id).title==='Updated definition','Failed edit appeared in the saved list');
 module.removePrompt(queued.id);
 // The declaration uses the existing save invalidation but cannot dispatch work.
 const eventJob={...queued,id:'declared-commit-scheduler'};
 const completed=[];
 api.writeAutomationLog=async log=>{
   if(log.automationId===eventJob.id&&log.status==='completed')completed.push([log.commitSha,log.branch]);
   return originalLog(log);
 };
 const at=Date.now();
 const commit={sha:'declaration-fixture',branch:'main'};
 const push={sha:commit.sha,branch:commit.branch};
 module.savePrompt(eventJob);
 module.recordConditionEvent('1','commit',at,commit);
 module.recordConditionEvent('1','push',at,push);
 await wait(()=>completed.length===1);
 await wait(()=>!module.currentAutomationRuns().some(run=>run.automationId===eventJob.id));
 module.recordConditionEvent('1','commit',at,commit);
 module.savePrompt({...eventJob,declaredOutputs:[{kind:'commit'}]});
 module.recordConditionEvent('1','push',at,push);
 await module.checkSavedPromptSchedule();await pause();
 assert(completed.length===1,'Declaring a commit dispatched work or retained the old pending set');
 module.recordConditionEvent('1','commit',at,commit);
 await wait(()=>completed.length===2);
 assert(JSON.stringify(completed[0])===JSON.stringify(completed[1]),'A declaration changed the dispatched event context');
 module.removePrompt(eventJob.id);
 // A mail-move declaration does not change poll, acknowledgement, or dispatch inputs.
 const schedulerSource=await(await fetch(apiPath.replace('/lib/api.ts','/lib/savedPrompts.ts'))).text();
 const {feedback}=await import(schedulerSource.match(/from "([^"]*\/feedback\.ts[^"]*)"/)[1]);
 const oldConfig=feedback.config,oldRequest=feedback.request,oldRepositories=api.repositories,oldSetup=feedback.setup;
 const mailJob={...base,id:'mail-declaration-fixture',title:'Mail fixture',kind:'notification',prompt:'Process fixture',
   trigger:'feedback',feedbackSince:1};
 const received=[];
 const sample={folder:'INBOX',uid:77,validity:1,messageId:'mail-fixture',recipients:['to@example.test']};
 const mailboxCalls=[];
 let mailOutcome;
 let newMessage=false;
 try{
   api.repositories=async()=>repoList;
   feedback.config=async()=>({enabled:true,inbox:'INBOX'});
   feedback.request=async(_repo,request)=>{
     mailboxCalls.push(request.action);
     if(request.action==='poll'&&newMessage){newMessage=false;return [sample];}
     return [];
   };
   api.writeAutomationLog=async log=>{
     if(log.automationId===mailJob.id&&log.status==='completed')received.push(log.feedback);
     return originalLog(log);
   };
   for(const declaredOutputs of [undefined,[{kind:'mail-move',destination:['\0mailbox','Support']}]]) {
     newMessage=true;
     module.savePrompt({...mailJob,declaredOutputs});
     await module.pollFeedback();
     const expected=declaredOutputs?2:1;
     await wait(()=>received.length===expected&&!module.currentAutomationRuns().some(run=>run.automationId===mailJob.id));
   }
   assert(JSON.stringify(received[0])===JSON.stringify(received[1]),'Mail declaration altered the dispatched message');
   assert(mailboxCalls.filter(action=>action==='ack').length===2&&mailboxCalls.every(action=>['poll','ack'].includes(action)),'Mail declaration changed mailbox side effects');
   module.removePrompt(mailJob.id);
   const guard={...mailJob,id:'mail-guard-fixture',emailPriority:2};
   const expense={...mailJob,id:'mail-expense-fixture',emailPriority:1,emailRecipient:'to@example.test'};
   const observed=[];
   api.writeAutomationLog=async log=>{
     if([guard.id,expense.id,'mail-conflict-fixture'].includes(log.automationId)&&log.status==='completed')observed.push(log.automationId);
     return originalLog(log);
   };
   for(const [expenseState,recipient,expected] of [
     [{enabled:true},'to@example.test',expense.id],
     [{enabled:true},'other@example.test',guard.id],
     [{enabled:false},'to@example.test',guard.id],
     [{enabled:true,repositoryIds:['2'],repositoryId:'2'},'to@example.test',guard.id],
   ]){
     const nextIndex=observed.length+1;
     const delivered=new Set();
     feedback.request=async(repo,request)=>{
       if(repo!=='1'||request.action!=='poll'||delivered.has(request.subscription))return [];
       delivered.add(request.subscription);
       return [{...sample,uid:80+nextIndex,recipients:[recipient]}];
     };
     module.savePrompt(guard);module.savePrompt({...expense,...expenseState});
     await module.pollFeedback();
     await wait(()=>observed.length>=nextIndex&&!module.currentAutomationRuns().some(run=>[guard.id,expense.id].includes(run.automationId)));
     assert(observed.length===nextIndex&&observed.at(-1)===expected,'Unexpected email precedence with disabled, scoped, or recipient-specific rule');
   }
   // Compare the actual manual and poll entry points on identical claimed
   // address/state evidence, including a concurrent arrival and missing folder.
   const manual={...mailJob,id:'manual-inbox-route',trigger:'manual',conditions:['manual'],inboxBatch:true,requiresMailbox:true};
   const conflict={...expense,id:'mail-conflict-fixture',emailRecipient:'other@example.test',emailState:'unread'};
   module.savePrompt(manual);module.savePrompt({...expense,emailState:'unread'});module.savePrompt(conflict);
   feedback.setup=async()=>[{path:'INBOX',delimiter:'/',selectable:true}];
   const cases=[
     [{recipients:['to@example.test'],read:false,starred:false},expense.id],
     [{recipients:['to@example.test'],read:true,starred:false},guard.id],
     [{recipients:['to@example.test','other@example.test'],read:false,starred:false},guard.id],
   ];
   let uid=120;const acknowledgements=new Set();
   const key=(subscription,message)=>subscription+':'+message.uid;
   for(const [metadata,expected] of cases){
     const manualMessage={...sample,...metadata,uid:uid++};
     const polledMessage={...sample,...metadata,uid:uid++};
     let releaseList,listed=false;const gate=new Promise(resolve=>releaseList=resolve);
     feedback.request=async(repo,request)=>{
       if(repo!=='1')return [];
       if(request.action==='list'){listed=true;await gate;return [manualMessage];}
       if(request.action==='handled')return acknowledgements.has(key(request.subscription,request.message));
       if(request.action==='ack'){acknowledgements.add(key(request.subscription,request.message));return {};}
       if(request.action==='poll')return acknowledgements.has(key(request.subscription,polledMessage))?[]:[polledMessage];
       return [];
     };
     const before=observed.length;
     const running=module.runSavedPrompt(manual.id,true,'1');
     await wait(()=>listed);
     let duplicateRejected=false;
     try{await module.runSavedPrompt(manual.id,true,'1');}catch(error){duplicateRejected=String(error).includes('already running for this project');}
     assert(duplicateRejected,'Second manual Inbox batch entered the same project');
     await module.pollFeedback();
     assert(observed.length===before,'A concurrent arrival dispatched while manual snapshot held Inbox');
     releaseList();await running;
     assert(observed.length===before+1&&observed.at(-1)===expected,'Manual recipient/state rule differs from expected');
     await module.pollFeedback();
     await wait(()=>observed.length===before+2);
     assert(observed.at(-1)===expected,'Manual and poll selected different routes');
   }
   feedback.request=async(repo,request)=>request.action==='list'?[{...sample,uid:uid++,recipients:undefined}]:false;
   let missing=false;try{await module.runSavedPrompt(manual.id,true,'1');}catch(error){missing=String(error).includes('Recipient metadata');}
   assert(missing,'Missing recipient metadata did not stop manual routing');
   module.savePrompt({...expense,emailState:'unread',feedbackPath:['\0mailbox','Missing']});
   module.removePrompt(conflict.id);
   feedback.request=async(repo,request)=>request.action==='list'?[{...sample,uid:uid++,read:false,starred:false}]:request.action==='handled'?false:{};
   const before=observed.length;
   await module.runSavedPrompt(manual.id,true,'1');
   assert(observed.length===before+1&&observed.at(-1)===guard.id,'Partial folder coverage altered guard fallback');
   const beforeMissingPoll=observed.length;let missingAck=0;
   feedback.request=async(repo,request)=>request.action==='poll'?[{...sample,uid:uid++,recipients:undefined,read:undefined}]:request.action==='ack'?(()=>{missingAck++;return {};})():[];
   // Restore the recipient route to INBOX for the missing-metadata check.
   module.savePrompt({...expense,emailState:'unread',feedbackPath:undefined});
   await module.pollFeedback();
   assert(observed.length===beforeMissingPoll&&missingAck===0,'Missing metadata dispatched or acknowledged automatic mail');
   // Equal-priority routes run in definition order; receipts follow durable dispatch checkpoints.
   const receiptTimeline=[];
   api.writeAutomationLog=async log=>{
     if(log.feedback&&[guard.id,expense.id].includes(log.automationId))
       receiptTimeline.push([log.automationId,log.feedback.uid,log.status==='running'?log.executionPhase:log.status]);
     return originalLog(log);
   };
   const tiedMessage={...sample,uid:uid++,read:false,starred:false};
   const blockedMessage={...sample,uid:uid++,recipients:['other@example.test'],read:false,starred:false};
   const laterMessage={...blockedMessage,uid:uid++};
   let listedMessages=[tiedMessage];
   feedback.request=async(repo,request)=>{
     if(repo!=='1')return [];
     if(request.action==='list')return listedMessages;
     if(request.action==='handled'){receiptTimeline.push([request.subscription,request.message.uid,'handled']);return false;}
     if(request.action==='ack'){
       receiptTimeline.push([request.subscription,request.message.uid,'ack']);
       if(request.message.uid===blockedMessage.uid)throw Error('Fixture receipt failure');
       return {};
     }
     return [];
   };
   module.savePrompt({...expense,emailState:'unread',emailPriority:guard.emailPriority});
   await module.runSavedPrompt(manual.id,true,'1');
   const expectedTie=[guard.id,expense.id].flatMap(id=>['handled','prepared','dispatching','ack','completed'].map(stage=>[id,tiedMessage.uid,stage]));
   assert(JSON.stringify(receiptTimeline)===JSON.stringify(expectedTie),'Tied Inbox routes or receipt order changed');
   listedMessages=[blockedMessage,laterMessage];
   let paused=false;
   try{await module.runSavedPrompt(manual.id,true,'1');}catch(error){paused=String(error).includes('paused after a blocked message');}
   const expectedBlocked=['handled','prepared','dispatching','ack','error'].map(stage=>[guard.id,blockedMessage.uid,stage]);
   assert(paused&&JSON.stringify(receiptTimeline.slice(expectedTie.length))===JSON.stringify(expectedBlocked),'Blocked Inbox message did not pause before the next message');
   mailOutcome={declarationReceipts:mailboxCalls,routeOrder:observed,acknowledgements:[...acknowledgements],receiptTimeline};
   module.removePrompt(manual.id);
   module.removePrompt(guard.id);module.removePrompt(expense.id);
 }finally{
   module.removePrompt(mailJob.id);
   api.repositories=oldRepositories;feedback.config=oldConfig;feedback.request=oldRequest;feedback.setup=oldSetup;
 }
 // A publication made outside Cerberus has no in-app wakeup. Drive the periodic
 // reconciliation callback with the document hidden and check it consumes once.
 module.savePrompt({...base,id:'reconcile-hidden',title:'Hidden reconciliation',kind:'notification',prompt:'Caught up',trigger:'handoff',handoffName:'hidden'});
 pending.push({id:'missed',path:'/virtual/missed',repo:'1',name:'hidden',payload:'from disk',claimed:false});
 const originalInterval=window.setInterval;
 const hiddenDescriptor=Object.getOwnPropertyDescriptor(document,'hidden');
 let reconcile;
 window.setInterval=(callback,ms,...args)=>{if(ms===2000)reconcile=callback;return originalInterval.call(window,callback,ms,...args);};
 Object.defineProperty(document,'hidden',{configurable:true,value:true});
 const stopScheduler=module.startSavedPromptScheduler();
 window.setInterval=originalInterval;
 try{
   assert(reconcile,'Handoff reconciliation timer was not installed');
   reconcile();
   await wait(()=>!pending.some(item=>item.id==='missed'));
   reconcile();await pause();
   assert(module.savedPrompts().find(job=>job.id==='reconcile-hidden').state==='completed'&&finishes===5,'Hidden reconciliation did not consume exactly once');
 }finally{
   stopScheduler();
   if(hiddenDescriptor)Object.defineProperty(document,'hidden',hiddenDescriptor);
   else delete document.hidden;
 }
 // Successful consuming actions must never put the input back on the trigger queue.
 let completedInputs=0,releasedInputs=0;
 api.finishHandoff=async()=>{completedInputs++;};api.releaseHandoff=async()=>{releasedInputs++;};api.git=async()=>{};
 for(const kind of ['notification','git']){
  const id='success-input-'+kind;module.savePrompt({...base,id,title:id,kind,gitAction:'fetch',prompt:'Success fixture',trigger:'handoff',handoffName:'review',enabled:false});
  await module.runSavedPrompt(id,true,'1',{repositoryId:'1',name:'review',id:'input-'+kind,path:'/fixture/input'});
  assert(module.savedPrompts().find(job=>job.id===id).state==='completed','Consuming action failed: '+kind);
 }
 assert(completedInputs===2&&releasedInputs===0,'Successful action requeued its incoming handoff');
 // Screened recipient dispatch uses the exact durable route snapshot,
 // including a retry after the destination effect was attempted.
 const expensePath=['\0mailbox','Expense'];
 const triage={...base,id:'screened-triage-fixture',kind:'prompt',target:'new',title:'Screened triage',prompt:'Do not invoke a provider for matched routes',trigger:'handoff',handoffName:'triage',handoffVariables:['screened'],requiresMailbox:true,emailRole:'triage',declaredOutputs:[{kind:'mail-move',destination:expensePath}]};
 const expenseSpecialist={...base,id:'screened-expense-fixture',kind:'prompt',target:'new',title:'Expense accounting fixture',prompt:'Preserve accounting',trigger:'feedback',requiresMailbox:true,emailRole:'expense',emailRecipient:'expense@example.test',feedbackPath:expensePath};
 const otherSpecialist={...expenseSpecialist,id:'screened-other-fixture',repositoryId:'2',repositoryIds:['2'],emailRecipient:'other@example.test'};
 module.savePrompt(triage);module.savePrompt(expenseSpecialist);module.savePrompt(otherSpecialist);
 const snapshotLogs=[];let routedCalls=0;
 const restoreWrite=api.writeAutomationLog;
 try{
   api.repositories=async()=>repoList;
   feedback.config=async()=>({enabled:true,inbox:'INBOX'});
   feedback.setup=async()=>[{path:'INBOX',delimiter:'/',selectable:true},{path:'Expense',delimiter:'/',selectable:true}];
   api.writeAutomationLog=async log=>{if(log.automationId===triage.id)snapshotLogs.push(JSON.parse(JSON.stringify(log)));return originalLog(log);};
   feedback.request=async(repo,request)=>{
     assert(repo==='1'&&request.action==='screenedRoute','Screened route dispatched a different mailbox operation');
     const snapshot=snapshotLogs.filter(log=>log.runId===request.subscription).at(-1);
     assert(snapshot.retry.screenedRouteAttempt&&snapshot.retry.screenedRoutes.length===2,'Screened route lacked a durable snapshot');
     assert(snapshot.retry.screenedRoutes.filter(route=>route.eligible).length===1&&snapshot.retry.screenedRoutes.find(route=>route.eligible).recipient==='expense@example.test','Screened route ignored project scope');
     routedCalls++;
     if(routedCalls===1)throw Error('Fixture lost move response');
     return {matched:true,effect:{reference:{folder:'Expense',validity:1,uid:99,messageId:'screened'}}};
   };
   const claim={repositoryId:'1',name:'triage',id:'screened-original',path:'/fixture/screened'};
   await module.runSavedPrompt(triage.id,true,'1',claim);
   const blocked=snapshotLogs.filter(log=>log.status==='error').at(-1);
   assert(blocked.retry.screenedRouteAttempt&&blocked.recovery.category==='uncertainEffect','Uncertain screened move lost retry snapshot');
   module.savePrompt({...expenseSpecialist,enabled:false});
   await module.runSavedPrompt(triage.id,true,'1',claim,undefined,undefined,undefined,['handoff'],blocked.retry);
   assert(routedCalls===2&&snapshotLogs.at(-1).status==='completed','Screened route retry did not reuse its original configured snapshot');
 }finally{
   api.writeAutomationLog=restoreWrite;api.repositories=oldRepositories;feedback.config=oldConfig;feedback.setup=oldSetup;feedback.request=oldRequest;
   module.removePrompt(triage.id);module.removePrompt(expenseSpecialist.id);module.removePrompt(otherSpecialist.id);
 }
 const definitionKey='gitcerberus.savedPrompts.v1';
 const executionKey='gitcerberus.savedPromptExecution.v1:success-input-notification';
 const originalSet=Storage.prototype.setItem;
 let definitionWrites=0, executionWrites=0;
 Storage.prototype.setItem=function(key,value){
   if(key===definitionKey)definitionWrites++;
   if(key===executionKey)executionWrites++;
   return originalSet.call(this,key,value);
 };
 try{
   for(let i=0;i<3;i++)await module.runSavedPrompt('success-input-notification',true,'1');
 }finally{Storage.prototype.setItem=originalSet;}
 assert(definitionWrites===0&&executionWrites>=3,'Run status churn rewrote definitions');
 const execution=JSON.parse(localStorage.getItem(executionKey));
 const restartPath=apiPath.replace('/lib/api.ts','/lib/savedPrompts.ts');
 const restarted=await import(restartPath+(restartPath.includes('?')?'&':'?')+'fixtureRestart=1');
 assert(restarted.savedPrompts().find(job=>job.id==='success-input-notification').lastAt===execution.fields.lastAt,'Restart did not recover execution metadata');
 const failedJob={...base,id:'execution-write-failure',title:'Failed run',kind:'notification',prompt:'Fixture',trigger:'manual',enabled:true,state:'error',errorUnread:true};
 module.savePrompt(failedJob);
 Storage.prototype.setItem=function(key,value){
   if(key==='gitcerberus.savedPromptExecution.v1:'+failedJob.id)throw Error('Fixture execution write failed');
   return originalSet.call(this,key,value);
 };
 try{
   let failed=false;
   try{module.acknowledgeAutomationError(failedJob.id);}catch{failed=true;}
   assert(failed&&module.savedPrompts().find(job=>job.id===failedJob.id).errorUnread,'Failed write became visible as acknowledged');
 }finally{Storage.prototype.setItem=originalSet;}
 module.acknowledgeAutomationError(failedJob.id);
 assert(!module.savedPrompts().find(job=>job.id===failedJob.id).errorUnread,'Retry did not acknowledge the error');
 // Verify graph evidence against the normal scheduler runner's generated payload.
 const {deriveAutomationTopology}=await import(apiPath.replace('/lib/api.ts','/lib/automationTopology.ts'));
 const reviewJob={...base,id:'architecture-source',title:'Architecture source',kind:'shell',prompt:'Review fixture',
   trigger:'commit',enabled:false,repositoryIds:['1','2'],architectureReview:true,architectureProjectIds:['1'],emitsHandoffs:['(publish)']};
 const consumer={...base,id:'architecture-consumer',title:'Architecture consumer',kind:'shell',prompt:'Review follow-up',
   trigger:'handoff',handoffName:'architecture-reviewed',repositoryIds:['1','2'],enabled:false};
 module.savePrompt(reviewJob);module.savePrompt(consumer);
 const emittedReviews=[];
 let reviewedPaths=['src/main.ts'];
 api.runAutomationShell=async()=>({result:'done',stdout:'done',stderr:''});
 api.architectureApprovalRevision=async()=>({reviewedSha:'fixture-sha',localOnly:true});
 api.inspectAutomationCommit=async()=>({paths:reviewedPaths});
 api.publishHandoff=async(repo,name,_id,payload)=>{
   if(name==='architecture-reviewed')emittedReviews.push({repo,payload:JSON.parse(payload)});
   return true;
 };
 await module.runSavedPrompt(reviewJob.id,true,'1');
 await module.runSavedPrompt(reviewJob.id,true,'2');
 reviewedPaths=['AGENTS.md'];
 await module.runSavedPrompt(reviewJob.id,true,'1');
 assert(emittedReviews.length===1&&emittedReviews[0].repo==='1'&&!emittedReviews[0].payload.variables,'Generated review payload ignored project, commit paths or flag rules');
 const projectOne=deriveAutomationTopology([reviewJob,consumer],repoList,'1',new Map());
 const projectTwo=deriveAutomationTopology([reviewJob,consumer],repoList,'2',new Map());
 const flagged=deriveAutomationTopology([reviewJob,{...consumer,handoffVariables:['approved']}],repoList,'1',new Map());
 assert(projectOne.edges.length===1&&!projectTwo.edges.length&&!flagged.edges.length,'Review topology disagrees with the runner');
 // The ordinary approval must remain held until the architecture path completes.
 const stagedConsumer=(id,role,handoffName)=>({...base,id,title:id,kind:'prompt',prompt:'Architecture',
   trigger:'handoff',handoffName,architectureRole:role});
 const stages=[stagedConsumer('staged-maintain','maintain','architecture-reviewed'),
   stagedConsumer('staged-review','review','architecture-check'),
   stagedConsumer('staged-repair','repair','architecture-repair')];
 stages.forEach(module.savePrompt);
 const approval={reviewedSha:'a'.repeat(40),remoteName:'origin',upstreamRef:'refs/heads/wip',sourceBranch:'wip'};
 const delivery={route:'publish',approval};
 const stagedOutputs=[];
 api.architectureApprovalRevision=async()=>({...approval,delivery});
 api.inspectAutomationCommit=async()=>({paths:['src/main.ts']});
 api.stageArchitectureApproval=async(repo,name,id,sha)=>{
   assert(name==='publish'&&sha===approval.reviewedSha,'Unexpected staged route or SHA');
   stagedOutputs.push({name:'architecture-reviewed',payload:{delivery}});
   return true;
 };
 api.publishHandoff=async(repo,name,id,payload)=>{
   stagedOutputs.push({name,payload:payload?JSON.parse(payload):null});
   return true;
 };
 await module.runSavedPrompt(reviewJob.id,true,'1');
 assert(stagedOutputs.length===1&&stagedOutputs[0].name==='architecture-reviewed'&&
   stagedOutputs[0].payload.delivery.approval.upstreamRef===approval.upstreamRef,'Review published before Architect or lost the target');
 const stagedSource={...reviewJob,emitsHandoffs:['(publish)','(integrate)','(revise)','(architecture-local-approved)']};
 const receivers=['revise','publish','integrate'].map(name=>({...consumer,id:name,title:name,handoffName:name}));
 const graphJobs=[stagedSource,...stages,...receivers];
 const targets=graph=>graph.edges.filter(edge=>edge.from===stagedSource.id).map(edge=>edge.to).sort().join(',');
 assert(targets(deriveAutomationTopology(graphJobs,repoList,'1',new Map()))==='integrate,publish,revise,staged-maintain','Staged Review graph must show conditional delivery and maintenance');
 assert(targets(deriveAutomationTopology(graphJobs.filter(job=>job.id!=='staged-repair'),repoList,'1',new Map())).includes('publish'),'Direct route disappeared with an incomplete Architect workflow');
 const {architectureDeliveryOutput,verifyArchitectureChild}=await import(apiPath.replace('/lib/api.ts','/lib/architectureWorkflow.ts'));
 const sha='b'.repeat(40);
 assert(architectureDeliveryOutput(delivery,approval.reviewedSha).deliverySha===approval.reviewedSha,'No-change path must retain the implementation SHA');
 const next=architectureDeliveryOutput(delivery,sha,{runId:'docs-review',paths:['AGENTS.md']});
 assert(next.reviewedSha===approval.reviewedSha&&next.deliverySha===sha&&next.upstreamRef===approval.upstreamRef&&next.architectureReviewRun==='docs-review','Combined approval changed source provenance or destination');
 verifyArchitectureChild({paths:['AGENTS.md'],parentSha:approval.reviewedSha},approval.reviewedSha);
 for(const change of [{paths:['src/main.ts'],parentSha:approval.reviewedSha},{paths:['AGENTS.md'],parentSha:sha}]){
   let refused=false;
   try{verifyArchitectureChild(change,approval.reviewedSha);}catch{refused=true;}
   assert(refused,'Combined approval accepted an invalid architecture commit');
 }
 const {outgoingHandoffs}=await import(apiPath.replace('/lib/api.ts','/lib/handoffNames.ts'));
 assert(outgoingHandoffs(stages[0]).some(item=>item.name==='architecture-check')&&
   outgoingHandoffs(stages[1]).some(item=>item.name==='publish'),'Generated architecture delivery edges are missing');
 // Automatic agent runs with explicit project scopes still need live project identities.
 const githubIdentity={id:'expense-github',label:'Expense GitHub',providerUsername:'fixture',connected:true};
 api.repositories=async()=>[{...repoList[0],identity:githubIdentity},repoList[1]];
 api.identities=async()=>[githubIdentity];
 let copilotAccount;
 api.runNewAgentConversation=async(repo,provider,identity)=>{
   copilotAccount={repo,provider,identity};
   return {text:'Completed fixture',sessionId:'expense-session'};
 };
 const scopedAgent={...base,id:'scoped-copilot',title:'Scoped Copilot fixture',kind:'prompt',
   provider:'copilot',target:'new',trigger:'commit',conditions:['commit'],includeFutureRepositories:false,
   prompt:'Review fixture',mode:'analyze'};
 module.savePrompt(scopedAgent);
 await module.runSavedPrompt(scopedAgent.id,false,'1',undefined,undefined,'wip','fixture-commit');
 assert(copilotAccount?.repo==='1'&&copilotAccount.provider==='copilot'&&copilotAccount.identity===githubIdentity.id,
   'Explicit automatic project scope dropped its configured Copilot identity');
 // Preparation errors occur after reserving an attempt but before dispatching effects.
 const prepJob={...base,id:'failed-preparation',title:'Failed preparation',kind:'shell',prompt:'must not execute',
   trigger:'manual',manualInputs:[{name:'required',type:'text'}]};
 module.savePrompt(prepJob);
 let prepEffects=0,prepFinished=0;
 api.runAutomationShell=async()=>{prepEffects++;throw Error('Unexpected shell dispatch');};
 api.finishHandoff=async(repo,name,id)=>{assert(repo==='1'&&name==='prep'&&id==='prep-input','Wrong preparation claim finished');prepFinished++;};
 await module.runSavedPrompt(prepJob.id,true,'1',{id:'prep-input',path:'/virtual/prep',repositoryId:'1',name:'prep'});
 const prepFailure=module.blockedAutomationRuns(prepJob.id)[0];
 assert(prepFailure?.status==='error'&&prepFailure.retry?.incoming?.id==='prep-input'&&prepFailure.stderr.includes('required'),
   'Failed preparation lost its attempt or claimed input');
 assert(prepEffects===0&&prepFinished===1,
   'Failed preparation dispatched a shell effect or leaked the claim');
 assert(!module.currentAutomationRuns().some(run=>run.automationId===prepJob.id)&&module.savedPrompts().find(job=>job.id===prepJob.id).enabled,
   'Failed preparation leaked its active context or disabled its automation');
 window.__handoffCheck={passed:true,claims,finishes,calls:calls.length,orderedCalls:calls.map(({repo,script})=>({repo,script})),mailOutcome};
})().catch(error=>window.__handoffCheck={passed:false,error:String(error)});
"""

if '--benchmark' in sys.argv:
    script = r'''
(async()=>{
 const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
 const assert=(condition,message)=>{if(!condition)throw Error(message);};
 const source=await(await fetch('/src/lib/conversationCache.ts')).text();
 const apiPath=source.match(/from "([^"]*\/api\.ts[^"]*)"/)[1];
 const {api}=await import(apiPath);
 const scheduler=await import(apiPath.replace('/lib/api.ts','/lib/savedPrompts.ts'));
 for(const job of scheduler.savedPrompts())scheduler.removePrompt(job.id);
 const projects=Array.from({length:30},(_,i)=>({id:'bench-'+i,displayName:'Project '+i,localPath:'/fixture/'+i}));
 const counts={};
 const pending=new Set();
 const delayed=(name,action)=>async(...args)=>{counts[name]=(counts[name]||0)+1;await pause(1);return action(...args);};
 api.repositories=delayed('catalog',()=>projects);
 api.hasPendingHandoff=delayed('probe',(project,name)=>pending.has(project+':'+name));
 api.listMatchingHandoffs=delayed('list',(project,name)=>pending.has(project+':'+name)?[{id:'input',retained:false}]:[]);
 api.claimSelectedHandoff=delayed('claim',(project,name)=>{pending.delete(project+':'+name);return {id:'input',path:'/fixture/input'};});
 api.forkHandoffClaim=delayed('fork',()=>({id:'fork',path:'/fixture/fork'}));
 api.finishHandoff=delayed('finish',()=>{});
 api.releaseHandoff=delayed('release',()=>{});
 api.writeAutomationLog=delayed('log',()=>{});
 const base={kind:'notification',repositoryId:projects[0].id,repositoryIds:projects.map(repo=>repo.id),includeFutureRepositories:true,
   provider:'codex',threadId:'',minutes:60,enabled:true,nextAt:0,editor:'vscode',trigger:'handoff',prompt:'Dispatched'};
 for(let i=0;i<36;i++)scheduler.savePrompt({...base,id:'fixture-'+i,title:'Fixture '+i,handoffName:'fixture-'+i%12,emailPriority:1});
 const measure=async(burst)=>{
   for(const key of Object.keys(counts))delete counts[key];
   const started=performance.now();
   let dispatchMs=null, dispatched=0;
   const unsubscribe=scheduler.subscribeSavedPrompts(()=>{
     const next=scheduler.currentAutomationRuns().length;
     if(next&&dispatchMs===null)dispatchMs=performance.now()-started;
     dispatched=Math.max(dispatched,next);
   });
   if(burst)for(let i=0;i<5;i++)pending.add('bench-'+i+':fixture-'+i);
   await scheduler.checkSavedPromptSchedule();
   const passMs=performance.now()-started;
   // Capture latency through the last dispatch, including batches drained by rechecks.
   const expected=burst?15:0;
   for(let i=0;i<600&&(scheduler.currentAutomationRuns().length||pending.size||
       (counts.finish||0)<expected);i++)await pause(25);
   unsubscribe();
   assert(!pending.size&&(counts.finish||0)===expected,'Burst did not drain exactly once per consumer: '+JSON.stringify(counts));
   return {passMs:Math.round(passMs),firstDispatchMs:dispatchMs===null?null:Math.round(dispatchMs),counts:{...counts},peakRuns:dispatched};
 };
 const idle=await measure(false);
 const burst=await measure(true);
 for(let i=0;i<5;i++)scheduler.savePrompt({...base,id:'producer-'+i,title:'Producer '+i,trigger:'manual',enabled:false,emitsHandoffs:['fixture-'+i]});
 // Exercise the app publication path as well as the identical external burst.
 api.publishHandoff=delayed('publish',(project,name)=>{pending.add(project+':'+name);return true;});
 await pause(200);
 for(const key of Object.keys(counts))delete counts[key];
 const start=performance.now();
 let firstConsumerMs;
 const unsub=scheduler.subscribeSavedPrompts(()=>{
   if(firstConsumerMs===undefined&&scheduler.currentAutomationRuns().some(run=>run.automationId.startsWith('fixture-')))firstConsumerMs=performance.now()-start;
 });
 await Promise.all(projects.slice(0,5).map((project,i)=>scheduler.runSavedPrompt('producer-'+i,true,project.id)));
 for(let i=0;i<600&&(counts.finish||0)<15;i++)await pause(25);
 unsub();
 assert((counts.finish||0)===15&&firstConsumerMs!==undefined,'Targeted publications did not drain the burst');
 const appBurst={firstDispatchMs:Math.round(firstConsumerMs),counts:{...counts}};
 window.__handoffCheck={passed:true,idle,burst,appBurst};
})().catch(error=>window.__handoffCheck={passed:false,error:String(error)});
'''

window=Gtk.OffscreenWindow()
view=WebKit2.WebView()
view.set_size_request(900,620)
window.add(view)
window.show_all()
exit_code=1
started=False

def checked(webview,result):
    global exit_code
    try:
        raw=webview.evaluate_javascript_finish(result).to_string()
        if raw in ('undefined','null'):return
        value=json.loads(raw)
        if value is None:return
        print(json.dumps(value))
        exit_code=0 if value['passed'] else 1
        Gtk.main_quit()
    except Exception as error:
        print(str(error),file=sys.stderr)
        Gtk.main_quit()

def poll():
    view.evaluate_javascript('JSON.stringify(window.__handoffCheck || null)',-1,None,None,None,checked)
    return True

def loaded(webview,event):
    global started
    if event==WebKit2.LoadEvent.FINISHED and not started:
        started=True
        view.evaluate_javascript(script+'\nvoid 0;',-1,None,None,None,None)
        GLib.timeout_add(300,poll)

view.connect('load-changed',loaded)
view.load_uri(APP_URL+'/src/lib/conversationCache.ts' if '--benchmark' in sys.argv else APP_URL)
GLib.timeout_add_seconds(35,lambda:(Gtk.main_quit(),False)[1])
Gtk.main()
sys.exit(exit_code)
