import {PageSnapshots} from './pageSnapshots';
import {useRepositoryChats} from './agentChats';
import {savedPrompts} from './automationStore';
import {activityKey} from './conversationList';
import {useEffect,useMemo,useState} from 'react';
import {api,type AutomationLogSummary} from './api';
import {currentAutomationLogs,subscribeAutomationLogs} from './automationLogs';
export {activityKey};
type Snapshot={rows:AutomationLogSummary[];records:Record<string,string[]>};
const snapshots=new PageSnapshots<Snapshot>();
const empty:Snapshot={rows:[],records:{}};
async function readSnapshot(repositoryId:string):Promise<Snapshot>{
 const [rows,records]=await Promise.all([api.repositoryAutomationLogs(repositoryId),api.repositoryCommitOrigins(repositoryId)]);
 // Polling usually returns the same history. Keep the earlier objects so nothing renders.
 const prior=snapshots.peek(repositoryId);
 return prior&&JSON.stringify([prior.rows,prior.records])===JSON.stringify([rows,records])?prior:{rows,records};
}
export function useRepositoryActivity(repositoryId:string,revision:number,active=true){
 const chats=useRepositoryChats(repositoryId,active);
 const [saved,setSaved]=useState<Snapshot>(()=>snapshots.peek(repositoryId)||empty),[change,setChange]=useState(0),[error,setError]=useState('');
 useEffect(()=>active?subscribeAutomationLogs(()=>setChange(value=>value+1)):undefined,[active]);
 useEffect(()=>{
  if(!active)return;
  let stopped=false,generation=0,debounce:number|undefined;
  const refresh=async()=>{const request=++generation;try{const next=await snapshots.load(repositoryId,()=>readSnapshot(repositoryId));if(!stopped&&request===generation){setSaved(next);setError('');}}catch(reason){if(!stopped)setError(String(reason));}};
  setSaved(snapshots.peek(repositoryId)||empty);setError('');
  void refresh();const timer=window.setInterval(()=>void refresh(),15000);
  // Deletions must disappear as soon as local log views are notified.
  const unsubscribe=subscribeAutomationLogs(()=>{window.clearTimeout(debounce);debounce=window.setTimeout(()=>void refresh(),500);});
  return()=>{stopped=true;window.clearInterval(timer);window.clearTimeout(debounce);unsubscribe();};
 },[repositoryId,revision,active]);
 const jobs=savedPrompts();
 const runs=useMemo(()=>{
  const origins=saved.records;
  const merged=new Map(saved.rows.filter(run=>run.repositoryId===repositoryId).map(run=>[activityKey(run),run]));
  for(const run of currentAutomationLogs().filter(run=>run.repositoryId===repositoryId))merged.set(activityKey(run),{...run,conversationId:run.conversation?.id});
  const recorded=new Set(Array.from(merged.values(),run=>run.runId));
  for(const chat of chats){if(!origins[chat.id]?.length||recorded.has(chat.id))continue;
    const run:AutomationLogSummary={automationId:'conversation',repositoryId,runId:chat.id,conversationId:chat.id,title:chat.name,createdAt:chat.messages.find(message=>message.createdAt)?.createdAt||chat.updatedAt,kind:'agent',status:chat.running?'running':'completed'};merged.set(activityKey(run),run);
  }
  const titles=new Map(jobs.map(job=>[job.id,job.title]));
  return [...merged.values()].map(run=>({...run,producedCommits:origins[run.runId]||run.producedCommits,title:run.title||titles.get(run.automationId)})).sort((a,b)=>b.createdAt-a.createdAt);
 // `change` stands for the live logs read above.
 },[saved,chats,jobs,change,repositoryId]);
 return {runs,error};
}
