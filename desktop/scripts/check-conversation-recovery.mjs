import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const moduleUrl=source=>`data:text/javascript;base64,${Buffer.from(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64')}`;
const stored=new Map(),durable=new Map();
let forceQuota=false;const storageNotices=[];
const scheduled=new Map();
let interval,now=1000,scheduleCount=0;
globalThis.window=Object.assign(new EventTarget(),{__TAURI_INTERNALS__:{},setTimeout:callback=>{const id=++scheduleCount;scheduled.set(id,callback);return id;},clearTimeout:id=>{scheduled.delete(id);},setInterval:callback=>{interval=callback;return 2;},clearInterval:()=>{}});
globalThis.CustomEvent=class extends Event{constructor(type,options){super(type);this.detail=options.detail;}};
globalThis.localStorage={getItem:key=>stored.get(key)||null,removeItem:key=>stored.delete(key),setItem:(key,value)=>{if(forceQuota||value.length>100000)throw new DOMException('The quota has been exceeded.','QuotaExceededError');stored.set(key,value);}};
window.addEventListener('chat-storage-error',event=>storageNotices.push(event.detail));
globalThis.__recoveryApi={agentConversations:async()=>[...durable.values()],saveAgentConversation:async chat=>{durable.set(chat.id,structuredClone(chat));}};
let source=await readFile(new URL('../src/lib/agentChats.ts',import.meta.url),'utf8');
source=source.replace("'./api'",JSON.stringify(moduleUrl('export const api=globalThis.__recoveryApi;'))).replace("'react'",JSON.stringify(moduleUrl('export const useSyncExternalStore=(_,read)=>read();'))).replace("'@tauri-apps/api/core'",JSON.stringify(moduleUrl('export class Channel{};export const invoke=async()=>{};')));
for(const name of ['agentEdits','agentOutput','automationRecovery'])source=source.replace(`'./${name}'`,JSON.stringify(moduleUrl(await readFile(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8'))));
const chats=await import(moduleUrl(source));
await chats.initializeAgentChats();
const record={id:'large-chat',repositoryId:'repo',profile:{id:'account',provider:'copilot',label:'Account'},name:'Review',running:false,status:'Completed',updatedAt:100,messages:[{id:'p',role:'user',text:'Original prompt'},{id:'a',role:'assistant',text:'Complete'}],activity:'💬'.repeat(1500000)};
chats.restoreAgentConversation(record);
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(durable.get(record.id).activity,record.activity);
assert.ok(!stored.has('gitcerberus.agentChats'),'Durably saved history should not be duplicated in browser storage');
assert.equal(durable.get(record.id).status,'Completed');
const patch=chats.externalEventPatch({type:'session.start',data:{sessionId:'provider-session'}},record);
assert.equal(patch.session.sessionId,'provider-session');
const reply=chats.externalEventPatch({type:'assistant.message',data:{content:'Live response'}},record);
assert.equal(reply.messages.at(-1).text,'Live response');
// A long suspended timer gap must not turn a live conversation into a timeout.
chats.restoreAgentConversation({...record,id:'sleep-chat',activity:'',running:true,status:'Working'});
const beforeStreaming=scheduleCount;
for(let index=0;index<20;index++)chats.updateAgentChat('sleep-chat',{activity:`Streaming ${index}`});
assert.equal(scheduleCount,beforeStreaming,'Streaming resets the checkpoint timer indefinitely');
for(const [id,callback] of [...scheduled]){scheduled.delete(id);callback();}await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(durable.get('sleep-chat').activity,'Streaming 19','Streaming progress was not checkpointed');
const realNow=Date.now;Date.now=()=>now;
let completed=false;
const wait=chats.waitForAgentChat('sleep-chat',2000).then(()=>completed=true);
now+=3600000;interval();await Promise.resolve();assert.equal(completed,false);
chats.updateAgentChat('sleep-chat',{running:false,status:'Completed'});await wait;Date.now=realNow;
const {conversationFromLog}=await import(moduleUrl(await readFile(new URL('../src/lib/conversationRecovery.ts',import.meta.url),'utf8')));
const log={automationId:'automation',repositoryId:'repo',runId:'run',createdAt:100,kind:'agent',status:'running',command:'Saved prompt',stdout:'',stderr:'',response:'',activity:[{type:'session.start',data:{sessionId:'original-session'}},{type:'assistant.message',data:{content:'Approved'}},{type:'assistant.idle'}].map(JSON.stringify).join('\n'),branch:'correction/ci',commitSha:'exact-sha'};
const recovered=conversationFromLog(log,record.profile,'Review');
assert.equal(recovered.status,'Completed');assert.equal(recovered.messages.at(-1).text,'Approved');assert.equal(recovered.session.sessionId,'original-session');assert.equal(recovered.automationContext.commit,'exact-sha');
const interrupted=conversationFromLog({...log,activity:log.activity+'\n'+JSON.stringify({type:'model.model_call_started'})},record.profile,'Review');
assert.match(interrupted.status,/Interrupted/);assert.equal(interrupted.running,false);
const newerInterrupted={...record,updatedAt:200,status:'Interrupted'};
const preserved=conversationFromLog({...log,activity:'Partial output'},record.profile,'Review',newerInterrupted);
assert.equal(preserved.activity,record.activity);
const omitted=conversationFromLog({...log,activity:'Partial output'},record.profile,'Review',{...newerInterrupted,activity:'',activityStored:true});
assert.equal(omitted.activity,'','A shorter log replaced the activity kept by the native store');assert.equal(omitted.activityStored,true);
assert.deepEqual(preserved.messages,record.messages);assert.match(preserved.status,/Interrupted/);
assert.equal(conversationFromLog({...log,activity:'Partial output'},record.profile,'Review',{...newerInterrupted,status:'Completed'}).status,'Completed');
console.log('Durable conversations survive browser quota, live sessions persist, suspend gaps preserve waits, and recovery uses exact run context');

// Exhausted WebKit storage must not masquerade as a failed native save.
forceQuota=true;storageNotices.length=0;
for(let i=0;i<40;i++)chats.restoreAgentConversation({...record,id:'quota-'+i,activity:'',messages:[{id:'q',role:'user',text:'x'.repeat(15000)}]});
await new Promise(resolve=>setTimeout(resolve,0));
assert(durable.has('quota-39'));assert(!storageNotices.some(Boolean),'Optional backup quota failures reported native save failure');
const saveNative=globalThis.__recoveryApi.saveAgentConversation;
globalThis.__recoveryApi.saveAgentConversation=async()=>{throw Error('disk full');};
chats.restoreAgentConversation({...record,id:'failed-database',activity:''});await new Promise(resolve=>setTimeout(resolve,0));
assert(storageNotices.at(-1).includes('disk full'),'Native database failures were hidden');
globalThis.__recoveryApi.saveAgentConversation=saveNative;
chats.updateAgentChat('failed-database',{status:'Completed'});await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(storageNotices.at(-1),'','Recovered native writes did not clear both UI warnings');
// Keep a legacy browser recovery source intact until every imported record is durable.
const legacy={...record,id:'legacy',activity:'',updatedAt:500,messages:[{id:'legacy-prompt',role:'user',text:'original'.repeat(20000)}]};
const legacyJson=JSON.stringify([legacy]);stored.set('gitcerberus.agentChats',legacyJson);durable.clear();
let releaseSave;const gate=new Promise(resolve=>releaseSave=resolve);
globalThis.__recoveryApi.saveAgentConversation=async chat=>{await gate;await saveNative(chat);};
const migrated=await import(moduleUrl(source+'\n// independent migration fixture'));
await migrated.initializeAgentChats();migrated.restoreAgentConversation(legacy);await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(stored.get('gitcerberus.agentChats'),legacyJson,'Legacy recovery source was truncated before migration');
releaseSave();await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(durable.get('legacy').messages[0].text,legacy.messages[0].text);
assert(!stored.has('gitcerberus.agentChats'),'Migrated browser duplicate was not removed');
// Initial history arrives incrementally, and a linked run can load a saved
// conversation even if it was written after the initial pages were read.
const publish={...record,id:'publish',name:'Publish',updatedAt:900};
const architect={...record,id:'architect',name:'Architect',updatedAt:800};
globalThis.__recoveryApi.agentConversationPage=async before=>before
  ? {records:[architect],next:null}
  : {records:[publish],next:{updated:900,id:'publish'}};
let directReads=0;
globalThis.__recoveryApi.readAgentConversation=async (repo,id)=>{
  directReads++;
  return repo===record.repositoryId&&id==='new-run'?{...record,id,name:'New run',updatedAt:950}:null;
};
const paged=await import(moduleUrl(source+'\n// paged history fixture'));
await paged.initializeAgentChats();
assert.deepEqual(paged.currentAgentChats().map(chat=>chat.name),['Publish','Architect']);
const [firstRead,secondRead]=await Promise.all([
  paged.loadSavedAgentConversation(record.repositoryId,'new-run'),
  paged.loadSavedAgentConversation(record.repositoryId,'new-run'),
]);
assert.equal(firstRead.id,secondRead.id);
assert.equal(directReads,1);
assert(paged.currentAgentChats().some(chat=>chat.id==='new-run'));
// Browser-only mode has no native history: keep a strict bounded recent backup.
globalThis.__recoveryApi.saveAgentConversation=saveNative;delete window.__TAURI_INTERNALS__;forceQuota=false;stored.clear();
const browser=await import(moduleUrl(source+'\n// independent browser fixture'));
for(let i=0;i<40;i++)browser.restoreAgentConversation({...record,id:'browser-'+i,activity:'',messages:[{id:'p',role:'user',text:'long'.repeat(10000)}]});
assert(stored.get('gitcerberus.agentChats').length<=48000);
forceQuota=true;browser.updateAgentChat('browser-39',{status:'Completed'});
assert(storageNotices.at(-1).includes('not agent credits'),'Browser-only storage error was not explained');
forceQuota=false;browser.updateAgentChat('browser-39',{status:'Completed'});assert.equal(storageNotices.at(-1),'');
console.log('Native saves survive exhausted browser quota; backup migration, bounds, real failures and warning recovery passed');

// Mock native error objects and events for each configured provider. Both
// transports must preserve phase evidence and the selected account.
for(const provider of ['copilot','cursor','claude','codex']){
  const profile={provider,id:'account-'+provider,label:provider};
  let diagnostic={version:1,category:'authentication',diagnostic:'Credential revoked',phase:'preTurn'};
  let chatId;
  globalThis.__recoveryApi.runNewAgentConversation=async(_repo,_provider,_account,_mode,_task,_session,_request,onOutput)=>{
    assert.equal(_provider,provider);assert.equal(_account,profile.id);
    onOutput({type:'automation.failure',failure:diagnostic});
    throw diagnostic;
  };
  await assert.rejects(browser.runExternalAutomation('repo',profile,'Exact task','analyze','Fixture',{runId:'pre-'+provider,commit:'immutable'},id=>chatId=id),
    error=>error.category==='authentication'&&error.safeToRetry&&error.envelope.phase==='preTurn');
  assert.equal(browser.getAgentChat(chatId).operationFailure.envelope.phase,'preTurn');
  diagnostic={version:1,category:'usageLimit',diagnostic:'Limit',phase:'accepted',sessionId:'saved-'+provider,retryAfterSeconds:42};
  globalThis.__recoveryApi.runNewAgentConversation=async(_repo,_provider,_account,_mode,_task,_session,_request,onOutput)=>{
    onOutput({type:'session.start',data:{sessionId:diagnostic.sessionId}});
    onOutput({type:'automation.failure',failure:diagnostic});
    // Legacy result transport can still carry a plain string; the event retains evidence.
    throw 'Limit';
  };
  await assert.rejects(browser.runExternalAutomation('repo',profile,'Exact task','analyze','Fixture',{runId:'post-'+provider,commit:'immutable'},id=>chatId=id),
    error=>error.category==='usageLimit'&&!error.safeToRetry&&error.envelope.retryAfterSeconds===42);
  assert.equal(browser.getAgentChat(chatId).session.sessionId,diagnostic.sessionId);
  assert.equal(browser.getAgentChat(chatId).operationFailure.envelope.phase,'accepted');
  globalThis.__recoveryApi.runNewAgentConversation=async()=>{throw 'Quota exceeded 429';};
  await assert.rejects(browser.runExternalAutomation('repo',profile,'Exact task','full','Fixture',{runId:'unknown-'+provider,commit:'immutable'}),
    error=>error.category==='unknown'&&!error.safeToRetry);
}
console.log('All four providers preserve typed preflight and accepted-session failures through returned errors and events');

// A provider adapter must retain separate sessions when checkout or permission
// changes. The logical project lease still allows unrelated projects to work.
const profile={id:'architect-account',provider:'codex',label:'Architect'};
const interactive={profile,mode:'edit',model:'chosen-model'};
const maintenance={...interactive,mode:'full',automationContext:{runId:'isolated-checkout',commit:'approved-sha',architectOrigin:'maintenance'}};
assert(chats.architectSessionTransition(interactive,maintenance));
assert(chats.architectSessionTransition(maintenance,{...maintenance,automationContext:{...maintenance.automationContext,runId:'other-checkout'}}));
assert(!chats.architectSessionTransition(maintenance,{...maintenance,mode:'analyze'}));
const cursorMaintenance={...maintenance,profile:{...maintenance.profile,provider:'cursor'}};
assert(chats.architectSessionTransition(cursorMaintenance,{...cursorMaintenance,mode:'analyze'}));
assert(!chats.architectSessionTransition(maintenance,maintenance));
assert(chats.reserveArchitectAutomation('architect-one'));
assert(!chats.reserveArchitectAutomation('architect-one'));
assert(chats.reserveArchitectAutomation('architect-two'));
chats.releaseArchitectAutomation('architect-one');
assert(!chats.architectProjectBusy('architect-one'));
assert(chats.architectProjectBusy('architect-two'));
chats.releaseArchitectAutomation('architect-two');
const turn=(runId)=>({schema:1,origin:'maintenance',runId,turnId:runId,mode:'full',accountId:profile.id,provider:profile.provider});
const automatic={...record,...maintenance,id:'architect-maintenance',repositoryId:'architect-one',updatedAt:2000,messages:[
  {id:'old',role:'assistant',text:'Routine no-change report',createdAt:10,architectTurn:{...turn('old'),state:'completed',outcome:{kind:'noChange'}}},
  {id:'new',role:'assistant',text:'New result with detailed validation report',createdAt:20,architectTurn:{...turn('new'),state:'completed',outcome:{kind:'updated',commit:'a'.repeat(40),paths:['docs/architecture.md']}}},
]};
chats.restoreAgentConversation(automatic);
assert.deepEqual(chats.architectRunMessages(automatic,'new').map(message=>message.text),['New result with detailed validation report']);
assert.deepEqual(chats.architectRunMessages(automatic,'unknown'),[]);
assert.deepEqual(chats.architectTranscript('architect-one',undefined,false),[]);
assert.equal(chats.architectTranscript('architect-one',undefined,true).length,2);
assert.match(chats.architectContext('architect-one',undefined,true),/docs\/architecture\.md/);
assert.doesNotMatch(chats.architectContext('architect-one',undefined,true),/Routine no-change report|detailed validation report/);
assert.equal(chats.architectContext('architect-two',undefined,true),'');
const interactiveHistory={...record,...interactive,id:'architect-interactive',repositoryId:'architect-one',
  interactiveArchitect:true,running:false,status:'Completed',updatedAt:2100,messages:[
    {id:'decision',role:'user',text:'Use one persistent decision owner.',createdAt:21,architectTurn:{...turn('interactive'),origin:'interactive',state:'completed'}},
    {id:'response',role:'assistant',text:'Understood.',createdAt:22,architectTurn:{...turn('interactive'),origin:'interactive',state:'completed'}}
  ]};
chats.restoreAgentConversation(interactiveHistory);
assert.match(chats.architectContext('architect-one',automatic.id,false),/Use one persistent decision owner/);
assert.match(chats.architectContext('architect-one',interactiveHistory.id,true),/docs\/architecture\.md/);
assert.equal(chats.architectContext('architect-one',automatic.id,false,22),'');
assert.equal(chats.architectContext('architect-two',undefined,true),'');
const blockedTurn={...turn('unresolved'),state:'failed',outcome:{kind:'blocked',reason:'Architecture check requires an ownership decision.'}};
chats.restoreAgentConversation({...automatic,id:'architect-blocked',architectTurn:blockedTurn,automationRetry:true,messages:[{id:'blocked-result',role:'assistant',text:'Long private diagnostic',createdAt:23,architectTurn:blockedTurn}]});
assert.match(chats.architectContext('architect-one',undefined,true),/ownership decision/);
assert.doesNotMatch(chats.architectContext('architect-one',undefined,true),/Long private diagnostic/);
// A finished run publishes its outcome and retry state in one update.
const finishedTurn={...turn('finished'),state:'failed'};
chats.restoreAgentConversation({...automatic,id:'architect-finished',architectTurn:finishedTurn,messages:[{id:'finished-result',role:'assistant',text:'Report',createdAt:23,architectTurn:finishedTurn}]});
let resultUpdates=0;const stopCounting=chats.subscribeAgentChats(()=>resultUpdates++);
chats.recordAutomationResult('architect-finished','finished',{outcome:{kind:'blocked',reason:'Combined update.'},retry:true});
assert.equal(resultUpdates,1);
assert.equal(chats.getAgentChat('architect-finished').automationRetry,true);
assert.equal(chats.getAgentChat('architect-finished').messages[0].architectTurn.outcome.reason,'Combined update.');
chats.recordAutomationResult('architect-finished','another-run',{outcome:{kind:'noChange'}});
chats.recordAutomationResult('architect-finished','finished',{});
assert.equal(resultUpdates,1,'An empty or mismatched result rewrote the conversation');
stopCounting();chats.updateAgentChat('architect-finished',{automationRetry:false});
chats.updateAgentChat('architect-blocked',{automationRetry:false});
assert.doesNotMatch(chats.architectContext('architect-one',undefined,true),/ownership decision/);
chats.restoreAgentConversation({...automatic,id:'architect-legacy',messages:[{id:'legacy',role:'assistant',text:'Legacy verbose report',createdAt:24}]});
assert.doesNotMatch(chats.architectContext('architect-one',undefined,true),/Legacy verbose report/);

console.log('Architect capability fallback, independent project leases, per-run transcript and bounded cross-context history passed');

// Exercise the real coordinator against a revisioned native-store fixture.
// Both origins share its durable ordering; browser quota and reload cannot
// discard an accepted input.
const queueSource=await readFile(new URL('../src/lib/architectQueue.ts',import.meta.url),'utf8');
const queueBusy=new Set(['queue-one']),queueCalls=[],queueChats=[];
let nativeArchitect={revision:0,document:null};
globalThis.__architectQueueFixture={
  busy:id=>queueBusy.has(id),chats:()=>queueChats,
  send:async(...args)=>{
    queueCalls.push(['interactive',...args]);
    const id=args[4]||'session-'+args[0],chat={id,repositoryId:args[0],profile:args[1],mode:args[3],model:args[9],
      status:'Completed',interactiveArchitect:true,session:{sessionId:'native-'+args[0],provider:args[1].provider,source:'app'},messages:[],architectTurn:{runId:args[13]}};
    queueChats.push(chat);return id;
  },
  api:{
    readArchitectState:async()=>structuredClone(nativeArchitect),
    saveArchitectState:async(revision,document)=>{
      assert.equal(revision,nativeArchitect.revision);
      nativeArchitect={revision:revision+1,document:structuredClone(document)};
      return nativeArchitect.revision;
    },
    listAutomationLogs:async()=>[],
  },
};
const queueDependencies=moduleUrl([
  'export const architectProjectBusy=id=>globalThis.__architectQueueFixture.busy(id);',
  'export const currentAgentChats=()=>globalThis.__architectQueueFixture.chats();',
  'export const isInteractiveArchitect=chat=>!!chat.interactiveArchitect;',
  'export const initializeAgentChats=async()=>{};',
  'export const subscribeAgentChats=()=>()=>{};',
  'export const sendAgentMessage=(...args)=>globalThis.__architectQueueFixture.send(...args);',
].join('\n'));
const queueModule=queueSource.replace("'./agentChats'",JSON.stringify(queueDependencies))
  .replace("'./api'",JSON.stringify(moduleUrl('export const api=globalThis.__architectQueueFixture.api;')))
  .replace("'react'",JSON.stringify(moduleUrl('export const useSyncExternalStore=(_,read)=>read();')));
const waitFor=async(predicate)=>{for(let index=0;index<100;index++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,1));}throw Error('Architect queue fixture timed out');};
const queue=await import(moduleUrl(queueModule));
const stopQueue=queue.startArchitectQueue();
await queue.initializeArchitectState();
const unregister=queue.registerArchitectAutomation(async turn=>{queueCalls.push(['automatic',turn]);return true;});
forceQuota=true;
await queue.enqueueArchitectTurn(['queue-one',profile,'Pending architectural decision','analyze']);
const compositeInput={jobId:'architect-maintain',repositoryId:'queue-one',setIndex:0,revision:'fixture',events:{commit:{at:1,sha:'approved-sha'},push:{at:2,sha:'approved-sha'}}};
await queue.saveArchitectCondition('commit-and-push',compositeInput);
await queue.enqueueAutomaticArchitectTurn({jobId:'architect-maintain',revision:'fixture',repositoryId:'queue-one',conditions:['commit','push'],sha:'approved-sha',account:{id:profile.id,provider:'codex',route:'profile'}},'maintenance','ready-condition',[['commit-and-push',compositeInput]]);
assert.deepEqual(nativeArchitect.document.conditions,{});
await queue.enqueueArchitectTurn(['queue-one',profile,'Follow-up decision','analyze']);
await queue.enqueueArchitectTurn(['queue-two',profile,'Independent decision','edit']);
await waitFor(()=>queue.useArchitectQueue().length===3);
assert.deepEqual(queueCalls.map(call=>call[0]),['interactive']);
assert.equal(queueCalls[0][1],'queue-two');
assert.equal(queue.useArchitectQueue()[0].input[2],'Pending architectural decision');
stopQueue();unregister();
const restartedQueue=await import(moduleUrl(queueModule+'\n// Simulated restart'));
await restartedQueue.initializeArchitectState();
assert.equal(restartedQueue.useArchitectQueue().length,3);
queueBusy.clear();
const unregisterRestarted=restartedQueue.registerArchitectAutomation(async turn=>{queueCalls.push(['automatic',turn]);return true;});
const stopRestarted=restartedQueue.startArchitectQueue();
await waitFor(()=>restartedQueue.useArchitectQueue().length===0);
assert.deepEqual(queueCalls.map(call=>call[0]),['interactive','interactive','automatic','interactive']);
assert.equal(queueCalls[1][2].id,profile.id);
assert.equal(queueCalls[1][4],'analyze');
assert.equal(queueCalls[2][1].input.sha,'approved-sha');
assert.equal(queueCalls[2][1].input.account.id,profile.id);
assert.deepEqual(queueCalls[2][1].input.conditions,['commit','push']);
assert.equal(queueCalls[3][5],'session-queue-one','Queued follow-up did not bind to the newly created native session');
stopRestarted();unregisterRestarted();forceQuota=false;
console.log('Native queue persists composite automatic and interactive inputs across quota exhaustion and restart, in project order');
const interruptedInput=['queue-interrupted',profile,'Possibly accepted turn','analyze'];
nativeArchitect.document.turns=[{schema:2,id:'uncertain-turn',repositoryId:'queue-interrupted',origin:'interactive',createdAt:1,input:interruptedInput,state:'dispatching'}];
const interruptedQueue=await import(moduleUrl(queueModule+'\n// Interrupted dispatch fixture'));
const stopInterrupted=interruptedQueue.startArchitectQueue();
await waitFor(()=>interruptedQueue.useArchitectQueue()[0]?.state==='blocked');
assert.equal(queueCalls.length,4,'An uncertain dispatch was replayed after restart');
assert.match(interruptedQueue.useArchitectQueue()[0].error,/interrupted/i);
stopInterrupted();
console.log('Unacknowledged dispatch survives restart without an automatic replay');
