import type { AutomationLogSummary } from './api';
import type { AgentChat } from './agentChats';
import { updatedMillis, type Thread } from './conversationCache';

export type ConversationEntry={key:string;time:number;chat?:AgentChat;thread?:Thread;script?:AutomationLogSummary};
export const activityKey=(run:Pick<AutomationLogSummary,'automationId'|'repositoryId'|'runId'>)=>`script:${run.automationId}:${run.repositoryId}:${run.runId}`;

/** Find the newest run behind a chat. A project can hold thousands of each. */
export function conversationRunFinder(runs:AutomationLogSummary[]){
  const byConversation=new Map<string,number>(),byRun=new Map<string,number>();
  runs.forEach((run,index)=>{
    if(run.conversationId&&!byConversation.has(run.conversationId))byConversation.set(run.conversationId,index);
    if(!byRun.has(run.runId))byRun.set(run.runId,index);
  });
  return (chat:AgentChat):AutomationLogSummary|undefined=>runs[Math.min(
    byConversation.get(chat.id)??Infinity,
    chat.automationContext?byRun.get(chat.automationContext.runId)??Infinity:Infinity,
  )];
}

/** Merge scripts, chats and provider threads into one list, newest first. */
export function conversationEntries({scripts,chats,listedChats,threads,runFor,threadFor}:{
  scripts:AutomationLogSummary[];chats:AgentChat[];listedChats:AgentChat[];threads:Thread[];
  runFor:(chat:AgentChat)=>AutomationLogSummary|undefined;
  threadFor:(chat:AgentChat)=>Thread|undefined;
}):ConversationEntry[]{
  // Automation rows describe runs, not later provider metadata rewrites.
  const threadRunTimes=new Map<string,number>(),threadChatTimes=new Map<string,number>();
  const latest=(times:Map<string,number>,key:string,time:number)=>times.set(key,Math.max(time,times.get(key)||0));
  for(const chat of chats){
    const time=runFor(chat)?.createdAt,key=chat.originKey||threadFor(chat)?.key;
    if(time&&key)latest(threadRunTimes,key,time);
    if(chat.originKey)latest(threadChatTimes,chat.originKey,updatedMillis(chat.updatedAt));
  }
  const listedThreads=new Set<string>();
  const entries:ConversationEntry[]=scripts.map(script=>({key:activityKey(script),time:script.createdAt,script}));
  for(const chat of listedChats){
    const thread=threadFor(chat);
    if(thread)listedThreads.add(thread.key);
    entries.push({key:`app:${chat.id}`,time:runFor(chat)?.createdAt??Math.max(updatedMillis(chat.updatedAt),updatedMillis(thread?.updatedAt||0)),chat});
  }
  for(const thread of threads)if(!listedThreads.has(thread.key))entries.push({
    key:thread.key,thread,
    time:threadRunTimes.get(thread.key)??Math.max(updatedMillis(thread.updatedAt),threadChatTimes.get(thread.key)??0),
  });
  return entries.sort((a,b)=>b.time-a.time||a.key.localeCompare(b.key));
}
