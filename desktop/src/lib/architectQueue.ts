import { useSyncExternalStore } from 'react';
import { architectProjectBusy, currentAgentChats, initializeAgentChats, sendAgentMessage, subscribeAgentChats } from './agentChats';

type Input = Parameters<typeof sendAgentMessage>;
type PendingTurn = {schema:1;id:string;input:Input;state:'queued'|'dispatching'|'blocked';error?:string};
const key='gitcerberus.architectQueue.v1';
function read():PendingTurn[]{
  try{return JSON.parse(localStorage.getItem(key)||'[]').filter((turn:PendingTurn)=>turn.schema===1&&Array.isArray(turn.input));}
  catch{return [];}
}
let turns=read();
const listeners=new Set<()=>void>();
const processing=new Set<string>();
function save(next:PendingTurn[]){
  localStorage.setItem(key,JSON.stringify(next));
  turns=next;
  listeners.forEach(listener=>listener());
}
function patch(id:string,changes:Partial<PendingTurn>){
  save(turns.map(turn=>turn.id===id?{...turn,...changes}:turn));
}
export function useArchitectQueue(){
  return useSyncExternalStore(listener=>{listeners.add(listener);return()=>{listeners.delete(listener);};},()=>turns);
}
export function enqueueArchitectTurn(input:Input){
  const id=crypto.randomUUID();
  input[13]=id;
  save([...turns,{schema:1,id,input,state:'queued'}]);
  void pump();
}
export function removeArchitectTurn(id:string){
  if(processing.has(turns.find(turn=>turn.id===id)?.input[0]||''))throw Error('Wait for the Architect to finish dispatching.');
  save(turns.filter(turn=>turn.id!==id));
}
export function retryArchitectTurn(id:string){
  const turn=turns.find(item=>item.id===id);
  if(turn?.state!=='blocked')return;
  if(currentAgentChats().some(chat=>chat.architectTurn?.runId===id||chat.messages.some(message=>message.architectTurn?.runId===id)))throw Error('This message is recorded in the Architect conversation. Resume it there.');
  patch(id,{state:'queued',error:undefined});void pump();
}
async function dispatch(turn:PendingTurn){
  const repositoryId=turn.input[0];
  processing.add(repositoryId);
  try{
    patch(turn.id,{state:'dispatching'});
    const input=[...turn.input] as Input;
    const canonical=localStorage.getItem(`gitcerberus.architect:${repositoryId}`)||undefined;
    if(canonical!==(input[4]||undefined))throw Error('The selected Architect session changed. Restore it before retrying this queued message.');
    const existing=currentAgentChats().find(chat=>chat.id===canonical);
    if(existing&&input[6]&&existing.session?.sessionId!==input[6].sessionId)
      throw Error('The native session changed. Restore the original session before retrying.');
    if(existing&&existing.status!=='Completed'&&!input[5]?.length&&!input[7]&&!input[15])
      throw Error('The previous Architect turn is incomplete. Resume or choose a new session before retrying.');
    const id=await sendAgentMessage(...input);
    localStorage.setItem(`gitcerberus.architect:${repositoryId}`,id);
    window.dispatchEvent(new CustomEvent('architect-session-changed',{detail:repositoryId}));
    save(turns.filter(item=>item.id!==turn.id));
  }catch(error){
    patch(turn.id,{state:'blocked',error:String(error)});
  }finally{processing.delete(repositoryId);}
}
let ready=false;
async function pump(){
  if(!ready)return;
  for(const turn of turns){
    const repositoryId=turn.input[0];
    if(turn.state!=='queued'||processing.has(repositoryId)||architectProjectBusy(repositoryId))continue;
    if(turns.find(item=>item.input[0]===repositoryId)!==turn)continue;
    if(currentAgentChats().some(chat=>chat.repositoryId===repositoryId&&chat.running&&!chat.automationContext))continue;
    void dispatch(turn);
  }
}
export function startArchitectQueue(){
  let stopped=false;
  void initializeAgentChats().then(()=>{
    if(stopped)return;
    // An acknowledged turn belongs to the conversation recovery owner. A
    // dispatch with no durable evidence is uncertain and must never replay.
    if(turns.length)save(turns.flatMap(turn=>{
      if(turn.state!=='dispatching')return [turn];
      const recorded=currentAgentChats().find(chat=>chat.architectTurn?.runId===turn.id||chat.messages.some(message=>message.architectTurn?.runId===turn.id));
      if(recorded){
        const sessionKey=`gitcerberus.architect:${recorded.repositoryId}`;
        if((localStorage.getItem(sessionKey)||undefined)===(turn.input[4]||undefined)){
          localStorage.setItem(sessionKey,recorded.id);
          window.dispatchEvent(new CustomEvent('architect-session-changed',{detail:recorded.repositoryId}));
        }
        return [];
      }
      return [{...turn,state:'blocked',error:'Dispatch was interrupted. Inspect the original session before retrying.'}];
    }));
    ready=true;void pump();
  });
  const unsubscribe=subscribeAgentChats(()=>void pump());
  const timer=window.setInterval(()=>void pump(),1000);
  return()=>{stopped=true;ready=false;unsubscribe();window.clearInterval(timer);};
}
