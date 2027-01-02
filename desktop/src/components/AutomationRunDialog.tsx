import { unresolvedAutomationFailure } from '../lib/automationRecovery';
import { dialogDismissal } from './dialogDismissal';
import { requiresCompletedHandoffProducer, nativeDeliveryDefinitionError, automationRequiresMailbox, targetsProject, usesLiveManualScope } from '../lib/automationDefinition';
import {resolveFeedbackFolder} from '../lib/feedbackFolders';
import {feedback,type MailRef,type FeedbackMail,mailKey} from '../lib/feedback';
import { AutomationInputFields } from './AutomationInputs';
import { initialInputValues, resolveInputValues, type AutomationInputValues } from '../lib/automationInputs';
import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { requestTimeout } from '../lib/requestTimeout';
import { forProject, useActivePlans } from '../lib/plans';
import { Select } from './Select';
import { api, type AutomationLogSummary, type GithubCiRun, type GithubRepositoryEvent } from '../lib/api';
import { mailboxEligible, savedPrompts, automationConditionSets, matchesCommitBranch } from '../lib/savedPrompts';
import { useAutomationRuns, isAutomationContextRunning } from '../lib/automationRuns';
import type { HandoffClaim, SavedPrompt, Trigger } from '../lib/automationTypes';
import type { Commit, Repository } from '../types';
type Handoff={id:string;preview:string;retained:boolean};
export function AutomationRunDialog({job,repositories,onClose,onRun,onAppRun,initialRepositoryId}:{initialRepositoryId?:string;job:SavedPrompt;repositories:Repository[];onClose:()=>void;onAppRun?:(failures:AutomationLogSummary[],values:AutomationInputValues)=>void;onRun:(repositoryId:string,incoming?:HandoffClaim,ci?:GithubCiRun,branch?:string,sha?:string,conditions?:Trigger[],inputValues?:AutomationInputValues,mail?:MailRef)=>void}){
  useAutomationRuns();
  useActivePlans();
  const [inputValues,setInputValues]=useState(()=>initialInputValues(job.manualInputs||[]));
  let inputError='';try{resolveInputValues(job.manualInputs||[],inputValues);}catch(reason){inputError=String(reason).replace(/^Error: /,'');}
  const app=job.scope==='app';
  const [failures,setFailures]=useState<AutomationLogSummary[]>([]);
  const [selectedFailure,setSelectedFailure]=useState('');
  const failureKey=(entry:AutomationLogSummary)=>JSON.stringify([entry.automationId,entry.repositoryId,entry.runId]);
  const [failureLoading,setFailureLoading]=useState(app);
  const [failureError,setFailureError]=useState('');
  useEffect(()=>{
    if(!app)return;
    let live=true;
    void Promise.all(savedPrompts().map(rule=>api.listAutomationLogs(rule.id))).then(groups=>{
      if(!live)return;
      const rows=groups.flat().filter(unresolvedAutomationFailure).sort((a,b)=>b.createdAt-a.createdAt);
      setFailures(rows);setSelectedFailure(rows.length?failureKey(rows[0]):'');setFailureLoading(false);
    }).catch(error=>{if(live){setFailureError(String(error));setFailureLoading(false);}});
    return()=>{live=false;};
  },[app,job.id]);
  const selectedFailures=selectedFailure==='all'?failures:failures.filter(row=>failureKey(row)===selectedFailure);
  const requiresMailbox=automationRequiresMailbox(job);
  const [mailboxIds,setMailboxIds]=useState<string[]>();
  useEffect(()=>{let alive=true;if(!requiresMailbox){setMailboxIds(undefined);return;}void Promise.all(repositories.map(async repo=>{try{return await mailboxEligible(job,repo.id)?repo.id:undefined;}catch{return undefined;}})).then(ids=>{if(alive)setMailboxIds(ids.filter((id):id is string=>!!id));});return()=>{alive=false;};},[job.id,requiresMailbox,repositories]);
  const scope=repositories.filter(repo=>(job.scope==='plan'?!!forProject(job,repo.id):usesLiveManualScope(job)||targetsProject(job,repo.id,()=>true))&&(!requiresMailbox||mailboxIds?.includes(repo.id)));
  const [repository,setRepository]=useState(initialRepositoryId||scope[0]?.id||'');
  const scopeIds=scope.map(item=>item.id).join(',');
  useEffect(()=>{if(requiresMailbox&&mailboxIds===undefined)return;setRepository(current=>scope.some(item=>item.id===current)?current:scope.some(item=>item.id===initialRepositoryId)?initialRepositoryId!:scope[0]?.id||'');},[scopeIds,mailboxIds,requiresMailbox,initialRepositoryId]);
  const [setIndex,setSetIndex]=useState('0');
  const sets=automationConditionSets(job),conditions=sets[Number(setIndex)]||sets[0];
  const [feedbackFolder,setFeedbackFolder]=useState('');
  const [mailRows,setMailRows]=useState<FeedbackMail[]>([]),[mailId,setMailId]=useState('');
  const [branches,setBranches]=useState<string[]>([]),[branch,setBranch]=useState('');
  const [commits,setCommits]=useState<Commit[]>([]),[commit,setCommit]=useState('');
  const [handoffs,setHandoffs]=useState<Handoff[]>([]),[handoff,setHandoff]=useState('');
  const [events,setEvents]=useState<GithubRepositoryEvent[]>([]),[eventId,setEventId]=useState('');
  const [runs,setRuns]=useState<GithubCiRun[]>([]),[run,setRun]=useState('');
  const [commitRevision,setCommitRevision]=useState(0);
  const [loading,setLoading]=useState(true),[commitLoading,setCommitLoading]=useState(false),[starting,setStarting]=useState(false),[error,setError]=useState('');
  const needsFeedback=conditions.includes('feedback'),needsCommit=conditions.includes('commit'),needsHandoff=conditions.includes('handoff'),needsCi=conditions.includes('ciPass')||conditions.includes('ciFail'),needsEvent=conditions.includes('push')||conditions.includes('pullRequest');
  useEffect(()=>{let active=true;setLoading(true);setError('');setBranches([]);setBranch('');setCommits([]);setCommit('');setHandoffs([]);setHandoff('');setRuns([]);setRun('');setEvents([]);setEventId('');setMailRows([]);setMailId('');setFeedbackFolder('');
    void Promise.all([needsFeedback?(async()=>{const config=await feedback.config(repository);if(!config)throw Error('Configure this project’s email first.');const nodes=job.feedbackPath!==undefined?await feedback.setup(repository,config):[];const folder=resolveFeedbackFolder(config,nodes,job);if(!folder)throw Error('This project does not have the automation’s email folder.');if(active)setFeedbackFolder(folder);return feedback.request<FeedbackMail[]>(repository,{action:'list',folder});})():Promise.resolve([]),needsCommit?api.branches(repository):Promise.resolve([]),needsHandoff?api.listMatchingHandoffs(repository,job.handoffName||'',forProject(job,repository)?.handoffVariables):Promise.resolve([]),needsCi?api.githubCiRuns(repository):Promise.resolve([]),needsEvent?api.githubRepositoryEvents(repository):Promise.resolve([])]).then(([mailItems,allBranches,items,ci,eventItems])=>{if(!active)return;setMailRows(mailItems);setMailId(mailItems[0]?mailKey(mailItems[0]):'');const matching=allBranches.filter(value=>matchesCommitBranch(value,job.commitBranch||'*',job.commitAllExcept));setBranches(matching);setBranch(matching[0]||'');setHandoffs(items);setHandoff(items[0]?.id||'');const matchingCi=ci.filter(item=>(conditions.includes('ciPass')?item.conclusion==='success':['failure','timed_out','action_required','startup_failure'].includes(item.conclusion||''))&&matchesCommitBranch(item.headBranch||'',job.commitBranch||'*',job.commitAllExcept));setRuns(matchingCi);setRun(String(matchingCi[0]?.id||''));const matchingEvents=eventItems.filter(item=>conditions.includes(item.kind)&&matchesCommitBranch(item.branch,job.commitBranch||'*',job.commitAllExcept));setEvents(matchingEvents);setEventId(matchingEvents[0]?.id||'');setLoading(false);}).catch(reason=>{if(active){setError(String(reason));setLoading(false);}});return()=>{active=false;};
  },[repository,setIndex,job.id,JSON.stringify(job.feedbackPath),job.feedbackFolder]);
  useEffect(()=>{let active=true;setCommits([]);setCommit('');if(!needsCommit||!branch){setCommitLoading(false);return;}setCommitLoading(true);void requestTimeout(api.history(repository,branch),'Commit loading').then(items=>{if(active){const ordered=[...items].sort((a,b)=>Date.parse(b.committedAt)-Date.parse(a.committedAt));setCommits(ordered);setCommit(ordered[0]?.hash||'');setCommitLoading(false);}}).catch(reason=>{if(active){setError(String(reason));setCommitLoading(false);}});return()=>{active=false;};},[repository,branch,needsCommit,commitRevision]);
  const selectedCi=runs.find(item=>String(item.id)===run),selectedEvent=events.find(item=>item.id===eventId);
  const selectedBranch=needsCommit?branch:selectedCi?.headBranch||selectedEvent?.branch;
  const selectedSha=needsCommit?commit:selectedCi?.headSha||selectedEvent?.sha||undefined;
  const selectedMail=mailRows.find(row=>mailKey(row)===mailId);
  const duplicate=isAutomationContextRunning(job.id,repository,selectedBranch||undefined,selectedSha,needsHandoff?{id:handoff,name:job.handoffName||'',repositoryId:repository,path:''}:undefined,selectedMail);
  const [producerNotice,setProducerNotice]=useState('');
  useEffect(()=>setProducerNotice(''),[repository,handoff]);
  const definitionError=nativeDeliveryDefinitionError(job,sets);
  const ready=!definitionError&&(app?selectedFailures.length>0&&!failureLoading&&!inputError&&!starting&&!!onAppRun:
  scope.some(item=>item.id===repository)&&!loading&&!commitLoading&&!starting&&!error&&!inputError&&!duplicate&&(!needsCommit||!!commit)&&(!needsHandoff||!!handoff)&&(!needsCi||!!run)&&(!needsEvent||!!eventId)&&(!needsFeedback||!!selectedMail));
  const start=async()=>{if(!ready)return;setStarting(true);try{if(app&&onAppRun){onAppRun(selectedFailures,resolveInputValues(job.manualInputs||[],inputValues));return;}if(needsHandoff&&requiresCompletedHandoffProducer(job,job.handoffName||'')){
    const state=await api.deliveryProducerReadiness(repository,job.handoffName||'',handoff);
    if(state.state!=='ready'){setStarting(false);setProducerNotice(state.reason);return;}
    setProducerNotice('');
  }const incoming=needsHandoff?{...await api.claimSelectedHandoff(repository,job.handoffName||'',handoff,forProject(job,repository)?.handoffVariables),name:job.handoffName||'',repositoryId:repository,retained:handoffs.find(item=>item.id===handoff)?.retained}:undefined;const ci=runs.find(item=>String(item.id)===run),event=events.find(item=>item.id===eventId);onRun(repository,incoming,ci,needsCommit?branch:ci?.headBranch||event?.branch,needsCommit?commit:ci?.headSha||event?.sha||undefined,conditions,resolveInputValues(job.manualInputs||[],inputValues),selectedMail);}catch(reason){setError(String(reason));setStarting(false);}};
  const dismissal=dialogDismissal(onClose,starting);
  return <div className="automation-dialog-backdrop"><section className="automation-dialog automation-runtime-dialog" role="dialog" aria-modal="true" aria-label="Run automation" onKeyDown={dismissal.onEscape}><header><h2>Run {job.title}</h2><button type="button" aria-label="Close run automation" disabled={starting} onClick={onClose}><X size={17}/></button></header><div className="automation-dialog-content">{job.inboxBatch&&<p>Screen all current Inbox emails and pass accepted messages to Triage and the downstream agents. A blocked message pauses the batch.</p>}<p>Choose the input for this run. Timing conditions are bypassed; the saved automation stays unchanged.</p>{app?<>{failureLoading?<p role="status">Loading failed runs…</p>:failureError?<p role="alert">{failureError}</p>:failures.length?
    <Select label="Failed automation run" value={selectedFailure} onChange={setSelectedFailure}
      options={[{value:'all',label:`All saved failed runs (${failures.length})`},...failures.map(row=>({value:failureKey(row),label:`${row.title||row.automationId} · ${repositories.find(repo=>repo.id===row.repositoryId)?.displayName||row.repositoryId} · ${new Date(row.createdAt).toLocaleString()}`}))]}/>
    :<p>No saved failed runs.</p>}</>:<>{scope.length?<Select label="Project" value={repository} onChange={value=>{if(value!==repository){setLoading(true);setRepository(value);}}} options={scope.map(item=>({value:item.id,label:item.displayName}))}/>:<p>{job.scope==='plan'?'No project has a running plan.':'No local projects in this automation’s scope.'}</p>}{sets.length>1&&<Select label="Condition set" value={setIndex} onChange={value=>{if(value!==setIndex){setLoading(true);setSetIndex(value);}}} options={sets.map((set,index)=>({value:String(index),label:`Set ${index+1}: ${set.join(' AND ')}`}))}/>} {loading?<p role="status">Loading inputs…</p>:<>{needsFeedback&&<small>{feedbackFolder}</small>} {needsFeedback&&(mailRows.length?<Select label="Trigger email" value={mailId} onChange={setMailId} options={mailRows.map(mail=>({value:mailKey(mail),label:`${mail.subject||'(No subject)'} · ${mail.from}`}))}/>:<p>No emails in the configured folder.</p>)}{needsCommit&&<>{branches.length?<Select label="Trigger branch" value={branch} onChange={value=>{if(value!==branch){setError('');setCommitLoading(true);setBranch(value);}}} options={branches.map(value=>({value,label:value}))}/>:<p>No branches match this automation.</p>}<p className="panel-copy">Recent commits · newest commit time first</p><button type="button" disabled={commitLoading} onClick={()=>{setError('');setCommitRevision(value=>value+1);}}>Refresh commits</button>{commitLoading?<p>Loading commits…</p>:commits.length?<Select label="Trigger commit" value={commit} onChange={setCommit} options={commits.map(item=>({value:item.hash,label:`${new Date(item.committedAt).toLocaleString()} · ${item.hash.slice(0,8)} · ${item.summary}`}))}/>:<p>No recent commits available.</p>}</>}{needsHandoff&&(handoffs.length?<><Select label="Trigger handoff" value={handoff} onChange={setHandoff} options={handoffs.map(item=>({value:item.id,label:`${job.handoffName} · ${item.id.slice(0,12)}${item.retained?' · retained':''} · ${item.preview.slice(0,60).replace(/\s+/g,' ')}`}))}/><pre className="automation-log-code">{handoffs.find(item=>item.id===handoff)?.preview}</pre></>:<p>No matching handoffs. Required flags must be true.</p>)}{needsEvent&&(events.length?<Select label="Repository event" value={eventId} onChange={setEventId} options={events.map(item=>({value:item.id,label:`${item.kind} · ${item.branch} · ${item.createdAt}`}))}/>:<p>No matching repository events.</p>)}{needsCi&&(runs.length?<Select label="CI run" value={run} onChange={setRun} options={runs.map(item=>({value:String(item.id),label:`${item.name} · ${item.headBranch} · ${item.headSha.slice(0,8)}`}))}/>:<p>No matching completed CI runs.</p>)}</>}</>}<AutomationInputFields inputs={job.manualInputs||[]} values={inputValues} onChange={setInputValues}/>{producerNotice&&<p role="status" className="config-error">{producerNotice}</p>}{definitionError&&<p role="alert" className="config-error">{definitionError}</p>}{inputError&&<p role="status" className="config-error">{inputError}</p>}{duplicate&&<p role="status">This context is already running. Choose a different input or open its log.</p>}{error&&<p role="alert" className="config-error">{error}</p>}</div><footer><button type="button" className="automation-primary-action" disabled={!ready} onClick={()=>void start()}>{starting?'Starting…':'Run once'}</button></footer></section></div>;
}
