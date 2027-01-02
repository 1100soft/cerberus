import { AutomationEditDialog, automationEditorConditions, type AutomationEditorRequest } from './AutomationEditDialog';
import type {AutomationGraphCache} from '../lib/useAutomationGraph';
import type {GraphEditorTarget} from '../lib/focusedAutomationGraph';
import { PlansPane } from './PlansPane';
import { forProject, useActivePlans } from '../lib/plans';
import { AutomationTopology } from './AutomationTopology';
import { localAutomationProjects, nativeDeliveryDefinitionError } from '../lib/automationDefinition';
import { commitRouteLabel } from '../lib/architectureWorkflow';
import { triggerConflict } from '../lib/emailPrecedence';
import {AutomationConfigDialog} from './AutomationConfigDialog';
import { refreshBlockedAutomations } from '../lib/savedPrompts';
import { AutomationSettingsDialog } from './HandoffRetentionDialog';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play, Plus, Trash2, ScrollText, Pencil, Settings as SettingsIcon } from 'lucide-react';
import { AutomationContextMenu } from './AutomationContextMenu';
import { AutomationRunList } from './AutomationRunList';
import { AutomationRunDialog } from './AutomationRunDialog';
import { Select } from './Select';
import { handoffPairWarnings } from '../lib/handoffNames';
import { automationConditions, automationConditionSets, removePrompt, reorderSavedPrompts, runSavedPrompt, runAppAutomationOnFailures, savePrompt, savedPrompts, subscribeSavedPrompts } from '../lib/savedPrompts';
import { currentAutomationRuns, useAutomationRuns } from '../lib/automationRuns';
import { appAutomationRepository } from '../lib/automationRunPreparation';
import type { AutomationDraft, AutomationScope, SavedPrompt } from '../lib/automationTypes';
import { useCardReorder } from '../lib/cardReorder';
import { splitLayouts, usePaneLayout } from '../lib/paneLayout';
import type { AccountSettings } from '../lib/chatgptAccounts';
import type { ExternalIdentity, Settings } from '../lib/externalIdentities';
import { endAutomationConversation, hasAutomationConversation, type AgentProfile } from '../lib/agentChats';
import type { Identity, Repository } from '../types';

type Props={scope?:AutomationScope;graphCache:AutomationGraphCache;selectedAutomation:string;setSelectedAutomation:(selection:string|((current:string)=>string))=>void;onProjectChange:(id:string)=>void;initialRepositoryId?:string;repositories:Repository[];profiles:AgentProfile[];chatgptSettings:AccountSettings;external:{identities:ExternalIdentity[];settings:Settings};identities:Identity[];draft?:AutomationDraft};
const AutomationLogDialog=lazy(()=>import('./AutomationLogDialog').then(module=>({default:module.AutomationLogDialog})));
export function SavedPromptsPanel({scope='project',graphCache,repositories,profiles,chatgptSettings,external,identities,draft,initialRepositoryId,onProjectChange,selectedAutomation,setSelectedAutomation}:Props){
  const app = scope === 'app', plan = scope === 'plan';
  useActivePlans();
  const conditionChoices=automationEditorConditions(scope);
  const [revision,setRevision]=useState(0);
  const [retentionOpen,setRetentionOpen]=useState(false);
  const [configurationOpen,setConfigurationOpen]=useState(false);
  const [detailJobId,setDetailJobId]=useState('');
  const executionRuns=useAutomationRuns();
  useEffect(()=>{const close=()=>setDetailJobId('');window.addEventListener('automation-log-opened',close);return()=>window.removeEventListener('automation-log-opened',close);},[]);
  const [notice,setNotice]=useState('');
  const [detailRun,setDetailRun]=useState<{repositoryId:string;runId:string}|undefined>();
  const [runtimeJob,setRuntimeJob]=useState<SavedPrompt|null>(null);
  const [context,setContext]=useState<{id:string;x:number;y:number}|null>(null);
  useEffect(()=>{void refreshBlockedAutomations();return subscribeSavedPrompts(()=>setRevision(value=>value+1));},[]);
  const localRepositories=useMemo(()=>localAutomationProjects(repositories),[repositories]);
  const allJobs=savedPrompts();
  const jobs=useMemo(()=>allJobs.filter(job=>(job.scope||'project')===scope),[allJobs,scope]);
  const selectedId=jobs.find(job=>job.id===selectedAutomation)?.id||jobs[0]?.id||'';
  useEffect(()=>{
    if(selectedId!==selectedAutomation)setSelectedAutomation(current=>current===selectedAutomation?selectedId:current);
  },[selectedId,selectedAutomation,setSelectedAutomation]);
  const savedPairWarnings=useMemo(()=>handoffPairWarnings(jobs,localRepositories),[jobs,localRepositories]);
  const conflictingJobs=useMemo(()=>new Set(jobs.filter(job=>triggerConflict(job,jobs)).map(job=>job.id)),[jobs]);
  const graphProject=repositories.find(project=>project.id===initialRepositoryId);
  const conversationHome=app?{id:appAutomationRepository,name:''}:graphProject&&{id:graphProject.id,name:graphProject.displayName};
  // A Plan automation keeps one conversation per plan, so it has one only while a plan runs.
  const conversationOf=(job:SavedPrompt)=>{const running=conversationHome&&forProject(job,conversationHome.id);return running&&(running.sessionGroup||running.id);};
  const startOverLabel=(job:SavedPrompt)=>conversationHome&&job.reuseSession&&!job.architectureRole&&hasAutomationConversation(conversationHome.id,conversationOf(job)||'')
    ?conversationHome.name?`Start over in ${conversationHome.name}`:'Start over':undefined;
  const startOver=(job:SavedPrompt)=>{
    const conversation=conversationOf(job);
    if(!conversationHome||!conversation)return;
    try{
      if(currentAutomationRuns().some(run=>run.automationId===job.id&&run.repositoryId===conversationHome.id))throw Error('Wait for the current run to finish before starting over.');
      endAutomationConversation(conversationHome.id,conversation);
      setNotice(`The next run${conversationHome.name?` in ${conversationHome.name}`:''} starts a new conversation.`);
    }catch(error){setNotice(error instanceof Error?error.message:String(error));}
  };
  const reorderCards=useCardReorder(jobs.map(job=>job.id),ids=>{try{const moving=[...ids];reorderSavedPrompts(allJobs.map(job=>(job.scope||'project')===scope?moving.shift()!:job.id));setNotice('');}catch(error){setNotice(`Could not reorder automations: ${String(error)}`);}});
  const trySave=(job:SavedPrompt)=>{try{savePrompt(job);setNotice('');return true;}catch(error){setNotice(`Automation was not saved: ${String(error)}`);return false;}};
  const openGraphRun=useCallback((id:string,run:{repositoryId:string;runId:string})=>{
    setDetailRun(run);
    setDetailJobId(id);
  },[]);
  useEffect(()=>{void refreshBlockedAutomations();},[jobs.length]);

  const [editorRequest,setEditorRequest]=useState<AutomationEditorRequest>();
  useEffect(()=>{if(draft)setEditorRequest({kind:'create',draft});},[draft]);
  const openGraphEditor=useCallback((id:string,target?:GraphEditorTarget,origin?:HTMLElement|SVGElement)=>{
    const job=savedPrompts().find(item=>item.id===id);
    if(job)setEditorRequest({kind:'edit',job,target,origin});
  },[]);
  const listPane=useRef<HTMLElement>(null);
  const panes=usePaneLayout(splitLayouts);
  const returnEditorFocus=useCallback(()=>{
    listPane.current?.querySelector<HTMLElement>('.automation-definition-row[data-selected="true"] .automation-row-select')?.focus({preventScroll:true});
  },[]);
  const closeEditor=(message?:string)=>{
    setEditorRequest(undefined);
    setNotice(message||'');
  };
  return <section className="saved-prompts" aria-label="Saved automations">
    <header className="automation-list-header"><div><h2>Automations</h2><p className="panel-copy">{plan?'Coordinate and review any project’s running plan. Each plan chooses its own models.':app?'Respond to app events using the configured Cerberus agent.':'Watch projects for events, or run at intervals. Run now uses one project.'}</p></div><button type="button" onClick={()=>setEditorRequest({kind:'create'})}><Plus size={16}/> New automation</button><button type="button" className="automation-settings-button" aria-label="Automation settings" title="Automation settings" onClick={()=>setRetentionOpen(true)}><SettingsIcon size={16}/></button></header>
    {notice&&!editorRequest&&<p role="status" className="panel-copy">{notice}</p>}
    <div ref={panes} className={app?'automation-panes app-automation-panes':'automation-panes'}>
    <section ref={listPane} className="automation-list-pane" aria-label="All automations">
    {savedPairWarnings.length>0&&<details className="automation-pair-warnings"><summary>Handoff warnings ({savedPairWarnings.length})</summary>{savedPairWarnings.map(message=><p key={message}>{message}</p>)}</details>}
    <div className="saved-prompt-list">{jobs.map(job=>{const legacy=job.kind!=='git'&&job.kind!=='shell'&&job.kind!=='notification'&&job.target!=='new';const ids=job.repositoryIds?.length?job.repositoryIds:[job.repositoryId];const names=job.includeFutureRepositories?'all projects':ids.map(id=>repositories.find(item=>item.id===id)?.displayName||id).join(', ');const label=app?'App':plan?'Running plans':job.trigger==='manual'?'Choose one project at run time':job.trigger==='interval'?`Runs in ${names}`:`Watches ${names}`;const dragItem=reorderCards.item(job.id);return <article key={job.id} {...dragItem} {...reorderCards.source(job.id,job.title)} className={`automation-definition-row ${dragItem.className || ''}`} data-automation-id={job.id} data-selected={selectedId===job.id} onContextMenu={event=>{event.preventDefault();setContext({id:job.id,x:event.clientX,y:event.clientY});}} onClick={event=>{if((event.target as HTMLElement).closest('button, input, label'))return;setSelectedAutomation(job.id);}} onKeyDown={event=>{if((event.target as HTMLElement).closest('button:not(.automation-row-select), input, label'))return;if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();const rect=event.currentTarget.getBoundingClientRect();setContext({id:job.id,x:rect.left+20,y:rect.top+20});}if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
        event.preventDefault();
        const index=jobs.indexOf(job);
        const next=event.key==='Home'?0:event.key==='End'?jobs.length-1:Math.max(0,Math.min(jobs.length-1,index+(event.key==='ArrowDown'?1:-1)));
        setSelectedAutomation(jobs[next].id);
        event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-automation-id="${CSS.escape(jobs[next].id)}"] .automation-row-select`)?.focus();
      }}}>
      <div><button type="button" className="automation-row-select" aria-label={`Select ${job.title}`} aria-pressed={selectedId===job.id} onClick={()=>setSelectedAutomation(job.id)}><strong>{job.title}</strong></button><small className={job.kind==='prompt'?`provider-name provider-${job.provider}`:'provider-name'}>{label} · {job.kind==='shell'?'Script':job.kind==='git'?(job.gitAction==='deliver'?'Delivery':'Git'):job.kind==='notification'?'Notification':job.provider} · {job.conditions?.length?automationConditionSets(job).map(set=>set.map(condition=>condition==='commit'&&job.commitContent?commitRouteLabel[job.commitContent]:condition==='handoff'&&job.handoffName?`Handoff ${job.handoffName}`:conditionChoices.find(item=>item.value===condition)?.label||condition).join(' AND ')).join(' OR '):job.trigger==='interval'?`Every ${job.minutes} min`:job.trigger==='fileChange'?`Wait ${job.debounceSeconds||300} sec after changes`:job.trigger==='changeCount'?`${job.changeThreshold||10} changed lines · wait ${job.debounceSeconds||300} sec`:job.trigger==='commit'?`${job.commitAllExcept?'Commit on all except':'Commit on'} ${job.commitBranch}`:job.trigger==='ciPass'?`CI passes on ${job.commitAllExcept?'all except ':''}${job.commitBranch||'*'}`:job.trigger==='ciFail'?`CI fails on ${job.commitAllExcept?'all except ':''}${job.commitBranch||'*'}`:job.trigger==='handoff'?`Handoff ${job.handoffName}`:job.trigger==='afterIdle'?'After work completes':'Manual'}</small></div>
      <div className="saved-prompt-actions"><button type="button" title="Open log" aria-label={`Log for ${job.title}`} onClick={()=>{setDetailRun(undefined);setDetailJobId(job.id);}}><ScrollText size={15}/></button><button type="button" title="Edit automation" aria-label={`Edit ${job.title}`} onClick={()=>setEditorRequest({kind:'edit',job})}><Pencil size={15}/></button>{!legacy&&<button className="automation-primary-action" type="button" title={app?"Run on a saved failure":"Run once in one project"} aria-label={`Run ${job.title} now`} onClick={()=>{setRuntimeJob(job);}}><Play size={15}/></button>}{nativeDeliveryDefinitionError(job,automationConditionSets(job))&&<small className="config-error" role="status">{nativeDeliveryDefinitionError(job,automationConditionSets(job))}</small>}{conflictingJobs.has(job.id)&&<small className="config-error" role="status">Trigger conflict · Set priorities</small>}{job.state==='running'&&!executionRuns.some(run=>run.automationId===job.id)&&<button type="button" onClick={()=>trySave({...job,state:'error',errorUnread:true,lastResult:'Delivery state cleared for review. Check the destinations before running again.'})}>Clear pending</button>}{!legacy&&job.trigger!=='manual'&&<label><input type="checkbox" checked={job.enabled} onChange={event=>trySave({...job,enabled:event.target.checked,nextAt:event.target.checked?Date.now()+job.minutes*60_000:job.nextAt,ciSince:event.target.checked&&automationConditions(job).some(condition=>condition==='ciPass'||condition==='ciFail'||condition==='push'||condition==='pullRequest')?Date.now():job.ciSince,sawWorking:false})}/> Enabled</label>}<button type="button" aria-label={`Remove ${job.title}`} disabled={job.state==='running'} onClick={()=>{try{removePrompt(job.id);}catch(error){setNotice(String(error));}}}><Trash2 size={15}/></button></div>
      {/^Delivery (blocked|deferred) · /.test(job.lastResult||'')&&<small role="status" className={job.lastResult?.startsWith('Delivery blocked')?'config-error':''}>{job.lastResult}</small>}{job.state==='running'&&<small role="status">{executionRuns.some(run=>run.automationId===job.id)?`${executionRuns.filter(run=>run.automationId===job.id).length} active run(s)`:'Interrupted run · inspect log'}</small>}{(job.errorUnread===true||job.state==='error'&&job.errorUnread!==false)&&<small role="status" className="config-error">Error · Inspect for details</small>}
      <AutomationRunList job={job} repositories={repositories} revision={revision} onOpen={openGraphRun}/>
    </article>;})}</div>
    {!jobs.length&&<p className="panel-copy">No automations saved yet.</p>}
    </section>
    {plan&&<PlansPane project={localRepositories.find(project=>project.id===initialRepositoryId)} repositories={localRepositories} jobs={jobs} onProjectChange={onProjectChange}
      profiles={profiles} chatgptSettings={chatgptSettings} external={external} identities={identities}/>}
    {!app&&!plan&&<section className="automation-graph-pane" aria-label="Automation topology">
      <header><h3>Project graph</h3>{repositories.length>0&&<Select label="Graph project" triggerContent={graphProject?undefined:<span>Select a project</span>} value={graphProject?.id||''}
        options={repositories.map(project=>({value:project.id,label:project.displayName}))} onChange={onProjectChange}/>}</header>
      <AutomationTopology key={initialRepositoryId||''} jobs={jobs}
        project={graphProject} selectedId={selectedId} cachedProject={graphProject?graphCache.get(graphProject.id):undefined}
        edit={openGraphEditor}/>
    </section>}
    </div>
    {detailJobId&&jobs.find(item=>item.id===detailJobId)&&<Suspense fallback={<div className="automation-dialog-backdrop" role="status">Loading details…</div>}><AutomationLogDialog job={jobs.find(item=>item.id===detailJobId)!} repositories={repositories} initialRun={detailRun} onClose={()=>{setDetailJobId('');setDetailRun(undefined);}}/></Suspense>}
    {configurationOpen&&<AutomationConfigDialog initialRepositoryId={initialRepositoryId} repositories={localRepositories} profiles={profiles} onClose={()=>setConfigurationOpen(false)}/>}
    {retentionOpen&&<AutomationSettingsDialog repositoryIds={localRepositories.map(repo=>repo.id)} onClose={()=>setRetentionOpen(false)} onConfiguration={()=>{setRetentionOpen(false);setConfigurationOpen(true);}}/> }
    {context&&jobs.find(job=>job.id===context.id)&&<AutomationContextMenu {...context} job={jobs.find(job=>job.id===context.id)!} startOver={startOverLabel(jobs.find(job=>job.id===context.id)!)} onClose={()=>setContext(null)} onAction={action=>{const job=jobs.find(job=>job.id===context.id)!;setContext(null);if(action==='edit')setEditorRequest({kind:'edit',job});else if(action==='run')setRuntimeJob(job);else if(action==='startOver')startOver(job);else if(action==='log'){setDetailRun(undefined);setDetailJobId(job.id);}else if(action==='toggle')trySave({...job,enabled:!job.enabled});else{try{removePrompt(job.id);}catch(error){setNotice(String(error));}}}}/>}
    {runtimeJob&&<AutomationRunDialog initialRepositoryId={initialRepositoryId} job={runtimeJob} repositories={localRepositories} onAppRun={(failures, values)=>{
      void runAppAutomationOnFailures(runtimeJob.id,failures,values).catch(error=>setNotice(String(error)));
      setDetailRun(undefined);setDetailJobId(runtimeJob.id);setRuntimeJob(null);
    }} onClose={()=>setRuntimeJob(null)} onRun={(repositoryId,incoming,ci,branch,sha,conditions,inputValues,mail)=>{void runSavedPrompt(runtimeJob.id,true,repositoryId,incoming,ci,branch,sha,conditions,undefined,inputValues,mail).catch(error=>setNotice(String(error)));const run=currentAutomationRuns().filter(item=>item.automationId===runtimeJob.id&&item.repositoryId===repositoryId).at(-1);setDetailRun(run?{repositoryId,runId:run.id}:undefined);setDetailJobId(runtimeJob.id);setRuntimeJob(null);}}/>}
    <AutomationEditDialog scope={scope} request={editorRequest} repositories={repositories} profiles={profiles}
      chatgptSettings={chatgptSettings} external={external} identities={identities}
      onClose={closeEditor} onReturnFocus={returnEditorFocus}/>
  </section>;
}
