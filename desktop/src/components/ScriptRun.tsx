import {acknowledgeAutomationError,subscribeSavedPrompts} from '../lib/savedPrompts';
import {useEffect,useState} from 'react';
import {conversationScrollKey,useConversationScroll} from '../lib/conversationScroll';
import {api,type AutomationLog,type AutomationLogSummary} from '../lib/api';
import {currentAutomationLogs,subscribeAutomationLogs} from '../lib/automationLogs';
import {AutomationRunContent} from './AutomationRunContent';
import {CopyButton} from './CopyButton';
export function ScriptRun({run,active=true}:{run:AutomationLogSummary;active?:boolean}){
 useEffect(()=>{if(!active)return;const acknowledge=()=>acknowledgeAutomationError(run.automationId);acknowledge();return subscribeSavedPrompts(acknowledge);},[run.automationId,active]);
 const [entry,setEntry]=useState<AutomationLog>(),[error,setError]=useState('');
 const scroll=useConversationScroll(conversationScrollKey(run.repositoryId,`script:${run.automationId}:${run.runId}`),active&&!!entry,entry);
 useEffect(()=>{
  let stopped=false;
  const local=()=>currentAutomationLogs(run.automationId).find(item=>item.repositoryId===run.repositoryId&&item.runId===run.runId);
  setEntry(local());setError('');
  const refresh=()=>{const cached=local();if(cached)setEntry(cached);else void api.readAutomationLog(run.automationId,run.repositoryId,run.runId).then(value=>{if(!stopped)setEntry(local()||value);}).catch(reason=>{if(!stopped)setError(String(reason));});};
  refresh();const unsubscribe=subscribeAutomationLogs(id=>{if(id===run.automationId)refresh();});
  return()=>{stopped=true;unsubscribe();};
 },[run.automationId,run.repositoryId,run.runId]);
 return <div className="script-run-view"><header><strong>{run.title||'Script automation'} · {entry?.status||run.status}</strong><CopyButton label="Copy script log" disabled={!entry} value={entry?[entry.command,entry.stdout,entry.stderr,entry.response,entry.activity].filter(Boolean).join('\n\n'):''}/></header><div ref={scroll.pane} className="codex-messages script-log-messages" aria-label="Script log" onScroll={scroll.onScroll}>{error&&<p role="alert">{error}</p>}{entry?<><details><summary>Script</summary><pre>{entry.command}</pre></details><AutomationRunContent entry={entry}/></>:!error&&<p>Loading script log…</p>}</div></div>;
}
