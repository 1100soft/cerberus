import { api, type AutomationLog } from './api';
const entries=new Map<string,AutomationLog>();
const listeners=new Set<(id:string)=>void>();
const writes=new Map<string,Promise<void>>();
const queued=new Map<string,AutomationLog>();
const timers=new Map<string,number>();
const key=(entry:AutomationLog)=>`${entry.automationId}:${entry.repositoryId}:${entry.runId}`;
const publishedLimit=100000,eventLimit=400000;
function publish(entry:AutomationLog){entry={...entry,stdout:entry.stdout.slice(-publishedLimit),stderr:entry.stderr.slice(-publishedLimit),response:entry.response.slice(-publishedLimit),activity:entry.activity.slice(-publishedLimit)};entries.set(key(entry),entry);if(entries.size>32){const oldest=[...entries.values()].filter(item=>item.status!=='running'&&key(item)!==key(entry)).sort((a,b)=>a.createdAt-b.createdAt)[0];if(oldest)entries.delete(key(oldest));}for(const listener of listeners)listener(entry.automationId);}
function persist(entry:AutomationLog){
  // The Rust limit is bytes; JS string length counts UTF-16 code units.
  entry={...entry,stdout:entry.stdout.slice(-450000),stderr:entry.stderr.slice(-450000),response:entry.response.slice(-450000),activity:entry.activity.slice(-450000)};
  const id=key(entry);
  queued.set(id,entry);
  const existing=writes.get(id);if(existing)return existing;
  // One in-flight write plus the latest checkpoint, not a promise chain holding
  // every historical copy when native storage falls behind token updates.
  const pending=(async()=>{while(queued.has(id)){const next=queued.get(id)!;queued.delete(id);await api.writeAutomationLog(next);}})();
  writes.set(id,pending);
  void pending.finally(()=>{if(writes.get(id)===pending)writes.delete(id);}).catch(()=>{});
  return pending;
}
export function currentAutomationLogs(id?:string){return [...entries.values()].filter(entry=>!id||entry.automationId===id);}
function appendedText(before:string,after:string){
  if(after.startsWith(before))return after.slice(before.length);
  // The published snapshot keeps only the tail of a long stream. Locate that tail
  // so each update records its new text instead of appending the whole buffer again.
  if(before.length===publishedLimit){
    const recent=after.slice(-(publishedLimit+eventLimit)),at=recent.indexOf(before);
    if(at>=0)return recent.slice(at+before.length);
  }
  return after;
}
function withEvents(entry:AutomationLog,previous?:AutomationLog):AutomationLog {
  const events=[...(previous?.events||entry.events||[])];
  for(const stream of ['stdout','stderr','response','activity'] as const){
    const before=previous?.[stream]||'',after=entry[stream];
    if(!after||after===before)continue;
    const text=appendedText(before,after);
    if(text)events.push({at:Date.now(),stream,text:text.slice(-eventLimit)});
  }
  if(!previous||entry.status!==previous.status)events.push({at:Date.now(),stream:'status',text:entry.status});
  let size=events.reduce((sum,event)=>sum+event.text.length,0);
  while(events.length>2000||size>eventLimit){size-=events.shift()!.text.length;}
  return {...entry,events};
}
export function subscribeAutomationLogs(listener:(id:string)=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}
export async function beginAutomationLog(entry:AutomationLog){entry=withEvents(entry);publish(entry);try{await persist(entry);}catch(error){publish({...entry,status:'error',stderr:`Log could not be saved: ${String(error)}`});throw error;}}
export function updateAutomationLog(entry:AutomationLog,patch:Partial<AutomationLog>){
  const id=key(entry),previous=entries.get(id)||entry,next=withEvents({...previous,...patch},previous);
  publish(next);
  if(!timers.has(id))timers.set(id,window.setTimeout(()=>{timers.delete(id);void persist(entries.get(id)!).catch(error=>console.warn('Could not checkpoint automation log:',error));},500));
}
export async function checkpointAutomationLog(entry:AutomationLog){
  const id=key(entry);window.clearTimeout(timers.get(id));timers.delete(id);entry=withEvents({...entries.get(id),...entry},entries.get(id));publish(entry);await persist(entry);
}

export const finishAutomationLog=checkpointAutomationLog;

export function notifyAutomationLogViews(automationId:string){for(const listener of listeners)listener(automationId);}
export async function deleteSavedAutomationLog(entry:AutomationLog,notify=true){
  const id=key(entry);window.clearTimeout(timers.get(id));timers.delete(id);
  await writes.get(id)?.catch(()=>{});
  await api.deleteAutomationLog(entry.automationId,entry.repositoryId,entry.runId);
  entries.delete(id);if(notify)notifyAutomationLogViews(entry.automationId);
}
export async function saveDismissedAutomationLog(entry:AutomationLog){await persist(entry);publish(entry);}
