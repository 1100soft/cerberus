import { useSyncExternalStore } from 'react';
import { api, type GithubCiRun } from './api';
import { architectProjectBusy, currentAgentChats, isInteractiveArchitect, initializeAgentChats, sendAgentMessage, subscribeAgentChats } from './agentChats';
import type { AutomationInputValues } from './automationInputs';
import type { Trigger } from './automationTypes';
import type { ReviewedCommitChange } from './architectureWorkflow';
import type { MailRef } from './feedback';

type InteractiveInput = Parameters<typeof sendAgentMessage>;
export type ConditionEvent = {commitChange?:ReviewedCommitChange;feedback?:MailRef;at:number;branch?:string;sha?:string;ciRun?:GithubCiRun};
export type PendingConditions = {jobId:string;repositoryId:string;setIndex:number;events:Partial<Record<Trigger,ConditionEvent>>};
type StoredConditions = PendingConditions & {revision:string};
export type AutomaticInput = {
  jobId:string;revision:string;repositoryId:string;conditions:Trigger[];
  branch?:string;sha?:string;ciRun?:GithubCiRun;feedback?:MailRef;
  handoff?:{name:string;id:string;retained?:boolean};manual?:boolean;inputValues?:AutomationInputValues;
  account?:{id:string;label?:string;provider:string;route:'profile'|'identity'};
};
export function prepareAutomaticArchitectInput(
  pending: PendingConditions,
  { jobId, revision, conditions, ciRun, handoff }: Pick<AutomaticInput, 'jobId' | 'revision' | 'conditions' | 'ciRun' | 'handoff'>,
): Omit<AutomaticInput, 'account'> {
  const events = Object.values(pending.events);
  const commit = conditions.includes('commit') ? pending.events.commit : undefined;
  return {
    jobId, revision, repositoryId: pending.repositoryId, conditions,
    branch: commit?.branch || events.find(event => event?.branch)?.branch,
    sha: commit?.sha || events.find(event => event?.sha)?.sha,
    ciRun, feedback: pending.events.feedback?.feedback, handoff,
  };
}

type ConditionIdentity = { conditionSets: Trigger[][]; ciRunKey: (run: GithubCiRun) => string };

// Rows consumed by one dispatch: the selected row and the partial alternatives for its
// job and project. Independent CI attempts and complete commit events keep their own turn.
export function consumedConditionRows(
  pending: PendingConditions,
  ciRun: GithubCiRun | undefined,
  pendingRows: ReadonlyMap<string, PendingConditions>,
  { conditionSets, ciRunKey }: ConditionIdentity,
) {
  const commit = pending.events.commit;
  return [...pendingRows].filter(([, item]) => {
    if (item.jobId !== pending.jobId || item.repositoryId !== pending.repositoryId) return false;
    if (item === pending) return true;
    const queuedCi = item.events.ciPass?.ciRun || item.events.ciFail?.ciRun;
    const queuedCommit = item.events.commit;
    const independentCi = queuedCi && ciRun && ciRunKey(queuedCi) !== ciRunKey(ciRun);
    const independentCommit = queuedCommit?.sha && conditionSets[item.setIndex]?.length === 1 &&
      (queuedCommit.sha !== commit?.sha || queuedCommit.branch !== commit?.branch);
    return !independentCi && !independentCommit;
  });
}

type TurnBase = {schema:2;id:string;repositoryId:string;state:'queued'|'dispatching'|'blocked';error?:string;createdAt:number;notBefore?:number};
type InteractiveTurn = TurnBase & {origin:'interactive';input:InteractiveInput;resumeInterrupted?:boolean};
export type AutomaticTurn = TurnBase & {origin:'maintenance'|'repair';input:AutomaticInput;key:string};
export type PendingTurn = InteractiveTurn | AutomaticTurn;
export type ArchitectState = {schema:2;turns:PendingTurn[];conditions:Record<string,StoredConditions>;bindings:Record<string,string>};
const legacyKey='gitcerberus.architectQueue.v1';
const empty=():ArchitectState=>({schema:2,turns:[],conditions:{},bindings:{}});
let state=empty(),revision=0;
let loaded:Promise<void>|undefined;
let operations:Promise<unknown>=Promise.resolve();
const listeners=new Set<()=>void>();
const processing=new Map<string,string>();
export function architectQueueProjectReserved(repositoryId:string){return processing.has(repositoryId);}
const publish=()=>listeners.forEach(listener=>listener());
let automaticDispatcher:((turn:AutomaticTurn)=>Promise<boolean>)|undefined;

function serialize<T>(operation:()=>Promise<T>):Promise<T>{
  const result=operations.then(operation);
  operations=result.catch(()=>{});
  return result;
}
async function persist(next:ArchitectState){
  revision=await api.saveArchitectState(revision,next);
  state=next;publish();
}
function report(error:unknown){
  window.dispatchEvent(new CustomEvent('automation-storage-error',{detail:String(error)}));
}
export function initializeArchitectState(){
  if(!loaded)loaded=serialize(async()=>{
    const saved=await api.readArchitectState();
    revision=saved.revision;
    state=saved.document||empty();
    if(!saved.document){
      const migrated=empty();
      try{
        const old=JSON.parse(localStorage.getItem(legacyKey)||'[]');
        if(Array.isArray(old))for(const turn of old){
          if(turn.schema===1&&Array.isArray(turn.input)&&typeof turn.id==='string')
            migrated.turns.push({...turn,schema:2,repositoryId:turn.input[0],origin:'interactive',createdAt:0});
        }
        for(let index=0;index<localStorage.length;index++){
          const key=localStorage.key(index);
          if(key?.startsWith('gitcerberus.architect:')&&!key.endsWith(':role'))
            migrated.bindings[key.slice('gitcerberus.architect:'.length)]=localStorage.getItem(key)||'';
        }
      }catch(error){report(error);throw error;}
      if(migrated.turns.length||Object.keys(migrated.bindings).length)await persist(migrated);
      try{localStorage.removeItem(legacyKey);}catch{/* Native migration is durable. */}
    }
    publish();
  }).catch(error=>{loaded=undefined;throw error;});
  return loaded;
}
async function mutate(update:(current:ArchitectState)=>ArchitectState){
  await initializeArchitectState();
  return serialize(async()=>{
    const next=update(state);
    if(next!==state)await persist(next);
  });
}
export function useArchitectQueue(){
  return useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},()=>state.turns);
}
export function useArchitectSession(repositoryId:string){
  return useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},()=>state.bindings[repositoryId]??localStorage.getItem(`gitcerberus.architect:${repositoryId}`)??'');
}
export async function selectArchitectSession(repositoryId:string,chatId:string){
  await mutate(current=>({...current,bindings:{...current.bindings,[repositoryId]:chatId}}));
  window.dispatchEvent(new CustomEvent('architect-session-changed',{detail:repositoryId}));
}
export async function saveArchitectCondition(key:string,condition:StoredConditions){
  await mutate(current=>({...current,conditions:{...current.conditions,[key]:condition}}));
}
export async function forgetArchitectConditions(keys:string[]){
  if(!keys.length)return;
  await mutate(current=>{
    const conditions={...current.conditions};
    for(const key of keys)delete conditions[key];
    return {...current,conditions};
  });
}
export function architectHandoffQueued(jobId:string,repositoryId:string,name:string,id:string){
  return state.turns.some(turn=>turn.origin!=='interactive'&&turn.input.jobId===jobId&&turn.repositoryId===repositoryId&&turn.input.handoff?.name===name&&turn.input.handoff.id===id);
}
export async function savedArchitectConditions(){
  await initializeArchitectState();
  return Object.entries(state.conditions);
}
export async function enqueueArchitectTurn(input:InteractiveInput,resumeInterrupted=false){
  const id=crypto.randomUUID();
  input[13]=id;
  await mutate(current=>({...current,turns:[...current.turns,{schema:2,id,repositoryId:input[0],origin:'interactive',input,resumeInterrupted,state:'queued',createdAt:Date.now()}]}));
  void pump();
}
export async function enqueueAutomaticArchitectTurn(input:AutomaticInput,origin:AutomaticTurn['origin'],key:string,transferred:[string,PendingConditions][]){
  await mutate(current=>{
    const conditions={...current.conditions};
    for(const [key,expected] of transferred){
      const saved=conditions[key];
      if(saved?.revision===input.revision&&saved.jobId===expected.jobId&&saved.repositoryId===expected.repositoryId&&saved.setIndex===expected.setIndex&&JSON.stringify(saved.events)===JSON.stringify(expected.events))delete conditions[key];
    }
    if(current.turns.some(turn=>turn.origin!=='interactive'&&turn.key===key))return {...current,conditions};
    const turn:AutomaticTurn={schema:2,id:crypto.randomUUID(),repositoryId:input.repositoryId,origin,input,key,state:'queued',createdAt:Date.now()};
    return {...current,conditions,turns:[...current.turns,turn]};
  });
  void pump();
}

export async function enqueueScheduledArchitectTurn(
  input: AutomaticInput,
  origin: AutomaticTurn['origin'],
  pending: PendingConditions,
  pendingRows: ReadonlyMap<string, PendingConditions>,
  { conditionSets, handoffId, ciRunKey, mailKey, deleteTransferredRow, acknowledgeCi, updateChangeCount }: ConditionIdentity & {
    handoffId?: string;
    mailKey: (mail: MailRef) => string;
    deleteTransferredRow: (key: string, expected: PendingConditions) => void;
    acknowledgeCi: (run: GithubCiRun) => void;
    updateChangeCount: () => Promise<void>;
  },
) {
  const { jobId, repositoryId, conditions, ciRun, branch, sha, feedback } = input;
  const transferred = consumedConditionRows(pending, ciRun, pendingRows, { conditionSets, ciRunKey });
  const key = JSON.stringify([
    jobId, repositoryId, conditions, ciRun ? ciRunKey(ciRun) : null, handoffId, branch, sha, feedback ? mailKey(feedback) : null,
    ciRun || handoffId || sha || feedback ? null : Math.max(...Object.values(pending.events).map(item => item?.at || 0)),
  ]);

  // A duplicate turn still commits the condition transfer before scheduler cleanup.
  await enqueueAutomaticArchitectTurn(input, origin, key, transferred);
  for (const [pendingKey, expected] of transferred) deleteTransferredRow(pendingKey, expected);
  if (ciRun) acknowledgeCi(ciRun);
  if (conditions.includes('changeCount')) await updateChangeCount();
}

async function patch(id:string,changes:Partial<Pick<TurnBase,'state'|'error'|'notBefore'>>){
  await mutate(current=>({...current,turns:current.turns.map(turn=>turn.id===id?{...turn,...changes}:turn)}));
}
async function forget(id:string){
  await mutate(current=>({...current,turns:current.turns.filter(turn=>turn.id!==id)}));
}
export async function removeArchitectTurn(id:string){
  if(processing.get(state.turns.find(turn=>turn.id===id)?.repositoryId||'')===id)throw Error('Wait for the Architect to finish dispatching.');
  await forget(id);void pump();
}
function recordedChat(id:string){
  return currentAgentChats().find(chat=>chat.architectTurn?.runId===id||chat.messages.some(message=>message.architectTurn?.runId===id));
}
async function recordedAutomation(turn:AutomaticTurn){
  return (await api.listAutomationLogs(turn.input.jobId)).some(log=>log.repositoryId===turn.repositoryId&&log.runId===turn.id);
}
export async function retryArchitectTurn(id:string){
  const turn=state.turns.find(item=>item.id===id);
  if(turn?.state!=='blocked')return;
  if(turn.origin==='interactive'?recordedChat(id):await recordedAutomation(turn))
    throw Error('This turn is already recorded. Resume it through the original conversation or automation log.');
  await patch(id,{state:'queued',error:undefined,notBefore:undefined});void pump();
}
async function dispatchInteractive(turn:InteractiveTurn){
  const input=[...turn.input] as InteractiveInput;
  const canonical=state.bindings[turn.repositoryId]??localStorage.getItem(`gitcerberus.architect:${turn.repositoryId}`)??'';
  if(canonical!==(input[4]||''))throw Error('The selected Architect session changed. Restore it before retrying this queued message.');
  const existing=currentAgentChats().find(chat=>chat.id===canonical);
  if(canonical&&!existing)throw Error('The saved Architect conversation is unavailable. Restore it before retrying.');
  // A preceding queued turn may already have completed the requested provider
  // transition. Continue that session instead of repeatedly bootstrapping it.
  if(existing?.session&&input[15]&&!input[7]&&existing.profile.id===input[1].id&&existing.profile.provider===input[1].provider&&
    (existing.model??undefined)===(input[9]??undefined)&&existing.mode===input[3]&&!!existing.externalAutomation===!!input[16]){
    input[15]=false;input[6]=existing.session;
  }
  if(existing&&input[6]&&existing.session?.sessionId!==input[6].sessionId)
    throw Error('The native session changed. Restore the original session before retrying.');
  if(existing&&existing.status!=='Completed'&&!input[5]?.length&&!input[7]&&!input[8]&&!input[15]&&!turn.resumeInterrupted)
    throw Error('The previous Architect turn is incomplete. Resume or choose a new session before retrying.');
  const id=await sendAgentMessage(...input);
  await bindInteractiveTurn(turn,id);
}
async function bindInteractiveTurn(turn:InteractiveTurn,id:string){
  const input=turn.input;
  const canonical=input[4]||'';
  await mutate(current=>{
    const selected=current.bindings[turn.repositoryId]??localStorage.getItem(`gitcerberus.architect:${turn.repositoryId}`)??'';
    if(selected!==canonical)return current;
    const turns=current.turns.map(item=>{
      if(item.origin!=='interactive'||item.id===turn.id||item.repositoryId!==turn.repositoryId||item.state!=='queued'||canonical||
        item.input[4]||item.input[7]||item.input[15]||item.input[1].id!==input[1].id||item.input[1].provider!==input[1].provider||
        item.input[3]!==input[3]||(item.input[9]??undefined)!==(input[9]??undefined)||(item.input[11]??undefined)!==(input[11]??undefined))return item;
      const followUp=[...item.input] as InteractiveInput;
      followUp[4]=id;followUp[6]=undefined;
      return {...item,input:followUp};
    });
    return {...current,turns,bindings:{...current.bindings,[turn.repositoryId]:id}};
  });
  window.dispatchEvent(new CustomEvent('architect-session-changed',{detail:turn.repositoryId}));
}

async function dispatch(turn:PendingTurn){
  const repositoryId=turn.repositoryId;
  processing.set(repositoryId,turn.id);
  try{
    // The durable reservation precedes any provider invocation or handoff claim.
    await patch(turn.id,{state:'dispatching'});
    if(architectProjectBusy(repositoryId)){await patch(turn.id,{state:'queued'});return;}
    if(turn.origin==='interactive')await dispatchInteractive(turn);
    else if(!await automaticDispatcher!(turn)){
      await patch(turn.id,{state:'queued',notBefore:Date.now()+30_000});return;
    }
    await forget(turn.id);
  }catch(error){
    try{await patch(turn.id,{state:'blocked',error:String(error)});}
    catch(storageError){ready=false;report(storageError);}
  }finally{processing.delete(repositoryId);pump();}
}
let ready=false;
function pump(){
  if(!ready)return;
  for(const turn of state.turns){
    const repositoryId=turn.repositoryId;
    if(turn.state!=='queued'||(turn.notBefore||0)>Date.now()||processing.has(repositoryId)||architectProjectBusy(repositoryId))continue;
    if(state.turns.find(item=>item.repositoryId===repositoryId&&item.state==='queued'&&(item.notBefore||0)<=Date.now())!==turn)continue;
    if(turn.origin!=='interactive'&&!automaticDispatcher)continue;
    if(turn.origin==='interactive'&&currentAgentChats().some(chat=>chat.repositoryId===repositoryId&&chat.running&&!chat.automationContext))continue;
    void dispatch(turn);
  }
}
export function registerArchitectAutomation(dispatcher:(turn:AutomaticTurn)=>Promise<boolean>){
  automaticDispatcher=dispatcher;void pump();
  return()=>{if(automaticDispatcher===dispatcher)automaticDispatcher=undefined;};
}
export function startArchitectQueue(){
  let stopped=false;
  void Promise.all([initializeAgentChats(),initializeArchitectState()]).then(async()=>{
    if(stopped)return;
    // A sole legacy native session can be selected without guessing. Explicit
    // New session selections and ambiguous migrations remain user choices.
    const legacy=currentAgentChats().filter(chat=>isInteractiveArchitect(chat)&&!chat.archived&&!!chat.session);
    for(const chat of legacy){
      if(state.bindings[chat.repositoryId]!==undefined||localStorage.getItem(`gitcerberus.architect:${chat.repositoryId}`)!==null)continue;
      if(legacy.filter(item=>item.repositoryId===chat.repositoryId).length===1)await selectArchitectSession(chat.repositoryId,chat.id);
    }
    // The durable log/chat owns recovery after its first checkpoint. A missing
    // checkpoint indicates uncertain dispatch and requires explicit inspection.
    for(const turn of state.turns.filter(item=>item.state==='dispatching')){
      if(turn.origin==='interactive'){
        const recorded=recordedChat(turn.id);
        if(recorded){
          await bindInteractiveTurn(turn,recorded.id);
          await forget(turn.id);continue;
        }
      }else if(await recordedAutomation(turn)){
        await forget(turn.id);continue;
      }
      await patch(turn.id,{state:'blocked',error:'Dispatch was interrupted. Inspect the original session or automation log before retrying.'});
    }
    if(!stopped){ready=true;pump();}
  }).catch(report);
  const unsubscribe=subscribeAgentChats(pump);
  const timer=window.setInterval(pump,1000);
  return()=>{stopped=true;ready=false;unsubscribe();window.clearInterval(timer);};
}
