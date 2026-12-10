import type { ReactNode } from 'react';
import { AutomationEditDialog, automationEditorConditions, providers } from './AutomationEditDialog';
import { invoke } from '@tauri-apps/api/core';
import { inTauri } from '../lib/api';
import { resolveCerberusAutomationAccount, useCerberusAgent, type CerberusAccount } from '../lib/cerberusAgent';
import type {AutomationGraphCache} from '../lib/useAutomationGraph';
import type {GraphEditorTarget} from '../lib/focusedAutomationGraph';
import { type OutputRow } from './AutomationOutputs';
import { AutomationTopology } from './AutomationTopology';
import { matchingConditionSets, handoffOutputsError, localAutomationProjects, normalizeHandoffName, validConditionSets, validHandoffFlag } from '../lib/automationDefinition';
import {commitRouteLabel,type CommitRoute} from '../lib/architectureWorkflow';
import {triggerPriorityGroup,triggerConflict,compactPriorities,validEmailRecipient} from '../lib/emailPrecedence';
import {AutomationConfigDialog} from './AutomationConfigDialog';
import {folderKey,folderPathLabel,mailboxFolderScope} from '../lib/feedbackFolders';
import { runtimeError, detectScriptRuntime, type ScriptRuntime } from '../lib/scriptRuntime';
import { inputDefinitionsError, unifyInput, type AutomationInput } from '../lib/automationInputs';
import { refreshBlockedAutomations } from '../lib/savedPrompts';
import { AutomationSettingsDialog } from './HandoffRetentionDialog';
import { CopyButton } from './CopyButton';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Play, Plus, Trash2, ScrollText, X, Pencil, Settings as SettingsIcon } from 'lucide-react';
import { AutomationContextMenu } from './AutomationContextMenu';
import { AutomationRunList } from './AutomationRunList';
import { AutomationRunDialog } from './AutomationRunDialog';
import { InfoPopover } from './InfoPopover';
import { Select } from './Select';
import { knownHandoffNames, handoffPairWarnings } from '../lib/handoffNames';
import { ShellCode } from './ShellCode';
import { currentAutomationRuns, useAutomationRuns, automationConditions, automationConditionSets, conditionsCompatible, knownBranchSets, removePrompt, reorderSavedPrompts, runSavedPrompt, runAppAutomationOnFailures, savePrompt, savedPrompts, subscribeSavedPrompts, validHandoffName, validCommitBranchPatterns, type AutomationDraft, type SavedPrompt, type Trigger } from '../lib/savedPrompts';
import { useCardReorder } from '../lib/cardReorder';
import type { AccountSettings } from '../lib/chatgptAccounts';
import type { ExternalIdentity, Settings } from '../lib/externalIdentities';
import { automationAccount } from '../lib/automationAccounts';
import { api } from '../lib/api';
import { useChatgptCapabilities } from '../lib/chatgptCapabilities';
import { supportsHostedAutomation } from '../lib/repositories';
import { useUndoableText } from '../lib/useUndoableText';
import type { AgentProfile } from '../lib/agentChats';
import type { Provider } from '../lib/conversationCache';
import type { Identity, Repository } from '../types';

type Props={scope?:'app'|'project';graphCache:AutomationGraphCache;selectedAutomation:string;setSelectedAutomation:(selection:string|((current:string)=>string))=>void;onProjectChange:(id:string)=>void;initialRepositoryId?:string;repositories:Repository[];profiles:AgentProfile[];chatgptSettings:AccountSettings;external:{identities:ExternalIdentity[];settings:Settings};identities:Identity[];draft?:AutomationDraft};
const AutomationLogDialog=lazy(()=>import('./AutomationLogDialog').then(module=>({default:module.AutomationLogDialog})));
function legacyGitScript(job:SavedPrompt){
  const quote=(value:string)=>`'${value.replace(/'/g,"'\\''")}'`;
  switch(job.gitAction){
    case 'fetch':return 'git fetch';
    case 'pull':return 'git pull';
    case 'push':return 'git push';
    case 'stage':return `git add -- ${quote(job.prompt)}`;
    case 'unstage':return `git restore --staged -- ${quote(job.prompt)}`;
    case 'commit':return `git commit -m ${quote(job.prompt)}`;
    default:return job.prompt;
  }
}
export function useSavedPromptsPanel({scope='project',graphCache,repositories,profiles,chatgptSettings,external,identities,draft,initialRepositoryId,onProjectChange,selectedAutomation,setSelectedAutomation}:Props){
  const app = scope === 'app';
  const {account:appAccount}=useCerberusAgent();
  const conditionChoices=automationEditorConditions(scope);
  const [approval,setApproval]=useState<'required'|'unattended'>('required');
  const [confirmedApproval,setConfirmedApproval]=useState(false);
  const [revision,setRevision]=useState(0);
  const [retentionOpen,setRetentionOpen]=useState(false);
  const [configurationOpen,setConfigurationOpen]=useState(false);
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [provider,setProvider]=useState<Provider>('codex');
  const [scriptRuntime,setScriptRuntime]=useState<ScriptRuntime>({preset:'auto'});
  const [appRuntime,setAppRuntime]=useState<ScriptRuntime>({preset:'bash'});
  useEffect(()=>{void api.scriptRuntimeSettings().then(setAppRuntime).catch(()=>{});},[]);
  const loadRuntimeDefault=()=>void api.scriptRuntimeSettings().then(setAppRuntime).catch(()=>{});
  const [kind,setKind]=useState<'prompt'|'shell'|'notification'>('prompt');
  const agentText=useUndoableText(),shellText=useUndoableText(),notificationText=useUndoableText();
  const runtimeSource=typeof shellText.value==='string'?shellText.value:'';
  const effectiveRuntime=scriptRuntime.preset==='auto'?{preset:detectScriptRuntime(runtimeSource)||appRuntime.preset}:scriptRuntime.preset==='default'?appRuntime:scriptRuntime;

  const promptText=kind==='shell'?shellText:kind==='notification'?notificationText:agentText;
  const resetActionTexts=(value='',target:typeof kind='prompt')=>{agentText.reset(target==='prompt'?value:'');shellText.reset(target==='shell'?value:'');notificationText.reset(target==='notification'?value:'');};
  const prompt=promptText.value,setPrompt=promptText.set;
  const [trigger,setTrigger]=useState<Trigger>('manual');
  const [moreConditions,setMoreConditions]=useState<Trigger[]>([]);
  const [conditionEmpty,setConditionEmpty]=useState(true);
  const [resumeInterrupted,setResumeInterrupted]=useState(false);
  const [editingCondition,setEditingCondition]=useState<Trigger|null>(null);
  const [model,setModel]=useState('');
  const [reasoningEffort,setReasoningEffort]=useState('');
  const [minutes,setMinutes]=useState(60);
  const [debounceSeconds,setDebounceSeconds]=useState(300);
  const [emailRecipient,setEmailRecipient]=useState('');
  const [emailPriorities,setEmailPriorities]=useState<Record<string,number>>({});
  const [confirmedPriorityGroup,setConfirmedPriorityGroup]=useState('');
  const [newEmailId,setNewEmailId]=useState(()=>crypto.randomUUID());
  const [feedbackFolder,setFeedbackFolder]=useState('');const [feedbackPath,setFeedbackPath]=useState<string[]|undefined>([mailboxFolderScope,'INBOX']);
  const [changeThreshold,setChangeThreshold]=useState(10);const [commitContent,setCommitContent]=useState<CommitRoute>();const [commitBranch,setCommitBranch]=useState('*');const [commitAllExcept,setCommitAllExcept]=useState(false);
  const [handoffName,setHandoffName]=useState('');
  const [handoffVariablesText,setHandoffVariablesText]=useState('');
  const handoffVariables=[...new Set(handoffVariablesText.split(',').map(value=>value.trim()).filter(Boolean))];
  const validHandoffVariables=handoffVariables.every(validHandoffFlag);
  const [outputRows,setOutputRows]=useState<OutputRow[]>([]);
  const outputId=useRef(0);
  const [manualInputs,setManualInputs]=useState<AutomationInput[]>([]);
  const [notice,setNotice]=useState('');
  const [name,setName]=useState('');
  const [detailJobId,setDetailJobId]=useState('');
  const [detailRun,setDetailRun]=useState<{repositoryId:string;runId:string}|undefined>();
  const executionRuns=useAutomationRuns();
  useEffect(()=>{const close=()=>setDetailJobId('');window.addEventListener('automation-log-opened',close);return()=>window.removeEventListener('automation-log-opened',close);},[]);
  const [dialogOpen,setDialogOpen]=useState(false);
  const [editorTarget,setEditorTarget]=useState<GraphEditorTarget>();
  const editorOrigin=useRef<HTMLElement|SVGElement>();
  const editorRoot=useRef<HTMLElement|null>(null);
  const [editingJob,setEditingJob]=useState<SavedPrompt|null>(null);
  const [includeFuture,setIncludeFuture]=useState(false);
  const [requiresMailbox,setRequiresMailbox]=useState(false);
  const [runtimeJob,setRuntimeJob]=useState<SavedPrompt|null>(null);
  const [context,setContext]=useState<{id:string;x:number;y:number}|null>(null);
  const previousCondition=useRef<Trigger|null>(null);
  useEffect(()=>{void refreshBlockedAutomations();return subscribeSavedPrompts(()=>setRevision(value=>value+1));},[]);
  useEffect(()=>{if(!draft)return;setEditingJob(null);setResumeInterrupted(false);setNewEmailId(crypto.randomUUID());setEmailRecipient('');setEmailPriorities({});setConfirmedPriorityGroup('');setScriptRuntime({preset:'auto'});setManualInputs([]);setKind('prompt');setSelectedIds(localAutomationProjects(repositories).map(item=>item.id));setMinutes(60);setDebounceSeconds(300);setFeedbackFolder('');setFeedbackPath([mailboxFolderScope,'INBOX']);setChangeThreshold(10);setHandoffName('');setHandoffVariablesText('');setOutputRows([]);setTrigger('manual');setMoreConditions([]);setConditionEmpty(true);setOtherSets([]);setEditingCondition(null);setCommitContent(undefined);setCommitBranch('*');setCommitAllExcept(false);setModel('');setReasoningEffort('');setProvider(draft.provider||'codex');resetActionTexts(draft.prompt);setName(draft.title||'');setIncludeFuture(true);setRequiresMailbox(false);setNotice('');setDialogOpen(true);},[draft]);
  useLayoutEffect(()=>{if(dialogOpen)document.querySelector<HTMLElement>('.automation-type button')?.focus();},[dialogOpen]);
  // Focus after the DOM commit, even when WebKit is not rendering animation frames.
  useLayoutEffect(()=>{
    if(editingCondition){
      previousCondition.current=editingCondition;
      document.querySelector<HTMLElement>('.automation-condition-dialog input, .automation-condition-dialog footer button')?.focus();
    }else if(dialogOpen&&previousCondition.current){
      const condition=previousCondition.current;
      previousCondition.current=null;
      document.querySelector<HTMLElement>(`[data-condition="${condition}"] .automation-condition-edit`)?.focus();
    }
  },[editingCondition,dialogOpen]);
  const localRepositories=useMemo(()=>localAutomationProjects(repositories),[repositories]);
  const validIds=new Set(localRepositories.map(item=>item.id));
  const targets=includeFuture?localRepositories.map(item=>item.id):selectedIds.filter(id=>validIds.has(id));
  const resolveRoute=(repository:Repository)=>automationAccount(repository,provider,profiles,chatgptSettings,external,identities);
  const routes=Object.fromEntries(localRepositories.filter(item=>targets.includes(item.id)).map(item=>[item.id,resolveRoute(item)]));
  const [otherSets,setOtherSets]=useState<Trigger[][]>([]);
  const conditions=conditionEmpty?[]:[trigger,...moreConditions];
  const allConditions=[...new Set([...conditions,...otherSets.flat()])];
  const manualOnly=!allConditions.length||allConditions.length===1&&allConditions[0]==='manual';
  const selectConditionSet=(index:number)=>{const sets=[conditions,...otherSets];const selected=sets.splice(index,1)[0];setOtherSets(sets);setTrigger(selected[0]||'manual');setMoreConditions(selected.slice(1));setConditionEmpty(!selected.length);setEditingCondition(null);};

  const parameterConditions:Trigger[]=['commit','feedback','interval','changeCount','handoff','idleTime'];
  const conditionLabel=(condition:Trigger)=>{const label=condition==='commit'&&commitContent?commitRouteLabel[commitContent]:conditionChoices.find(item=>item.value===condition)?.label||condition;switch(condition){case 'feedback':return `${label}: ${feedbackPath?.length?folderPathLabel(feedbackPath):feedbackFolder||'Existing folder'}`;case 'interval':return `${label}: ${minutes} min`;case 'changeCount':return `${label}: ${changeThreshold} lines`;case 'handoff':return `${label}: ${handoffName.trim()||'set name'}${handoffVariables.length?' · '+handoffVariables.join(' + ')+' true':''}`;case 'idleTime':return `${label}: ${Math.round(debounceSeconds/60)} min`;default:return label;}};
  const removeCondition=(condition:Trigger)=>{const remaining=conditions.filter(item=>item!==condition);if(!remaining.length){setTrigger('manual');setMoreConditions([]);setConditionEmpty(true);}else{setTrigger(remaining[0]);setMoreConditions(remaining.slice(1));}if(editingCondition===condition)setEditingCondition(null);};
  const addCondition=(condition:Trigger)=>{if(!condition||(!conditionEmpty&&!conditionsCompatible(conditions,condition)))return;if(conditionEmpty){setTrigger(condition);setMoreConditions([]);}else setMoreConditions(current=>[...current,condition]);setConditionEmpty(false);setEditingCondition(parameterConditions.includes(condition)?condition:null);};
  const hasCondition=(condition:Trigger)=>allConditions.includes(condition);
  const executionProfiles=provider==='codex'?localRepositories.filter(item=>manualOnly||targets.includes(item.id)).map(item=>resolveRoute(item)?.profile).filter(item=>item?.subscription&&!item.disconnected):[];
  const catalogProfiles=executionProfiles.length?executionProfiles:provider==='codex'?profiles.filter(item=>item.provider==='codex'&&item.subscription&&!item.disconnected):[];
  const modelProvider=provider;
  const [resolvedAppAccount,setResolvedAppAccount]=useState<CerberusAccount>();
  useEffect(()=>{
    if(!app||!dialogOpen||kind!=='prompt'||!inTauri()||appAccount?.provider===provider)return;
    let live=true;
    void resolveCerberusAutomationAccount(provider).then(account=>{if(live)setResolvedAppAccount(account);})
      .catch(()=>{if(live)setResolvedAppAccount(undefined);});
    return()=>{live=false;};
  },[app,dialogOpen,kind,provider,appAccount]);
  const boundAppAccount=appAccount?.provider===provider?appAccount:resolvedAppAccount?.provider===provider?resolvedAppAccount:undefined;
  const executionProfileIds=app
    ? boundAppAccount?.provider==='codex'&&boundAppAccount.kind==='profile'&&(boundAppAccount.subscription||profiles.some(item=>item.id===boundAppAccount.id&&item.subscription&&!item.disconnected))?[boundAppAccount.id]:(!boundAppAccount&&provider==='codex'?profiles.filter(item=>item.subscription&&!item.disconnected).map(item=>item.id):[])
    : [...new Set(catalogProfiles.map(item=>item!.id))];
  const capabilities=useChatgptCapabilities(executionProfileIds);
  const cursorAccounts=provider!=='cursor'?[]:app?(boundAppAccount?[boundAppAccount]:[]):
    localRepositories.filter(item=>manualOnly||targets.includes(item.id)).flatMap(item=>{
      const route=resolveRoute(item);
      return route?.profile.provider==='cursor'?[{id:route.profile.id,kind:route.route==='profile'?'profile':'connected'}]:[];
    });
  const cursorCatalogKey=JSON.stringify([...new Map(cursorAccounts.map(({id,kind})=>[`${kind}:${id}`,{id,kind}])).values()]);
  type CatalogModel={model:string;displayName:string};
  const [cursorCatalog,setCursorCatalog]=useState<{key:string;models?:CatalogModel[];error?:string}>();
  useEffect(()=>{
    if(!dialogOpen||kind!=='prompt'||cursorCatalogKey==='[]'||!inTauri())return;
    let live=true;
    const accounts=JSON.parse(cursorCatalogKey) as {id:string;kind:string}[];
    void Promise.all(accounts.map(({id:accountId,kind:accountKind})=>invoke<CatalogModel[]>('cursor_available_models',{accountId,accountKind})))
      .then(([first,...others])=>{if(live)setCursorCatalog({key:cursorCatalogKey,models:first.filter(row=>others.every(list=>list.some(item=>item.model===row.model)))});})
      .catch(error=>{if(live)setCursorCatalog({key:cursorCatalogKey,error:String(error)});});
    return()=>{live=false;};
  },[dialogOpen,kind,cursorCatalogKey]);
  const cursorModels=cursorCatalog?.key===cursorCatalogKey?cursorCatalog.models:undefined;
  const modelOptions=modelProvider==='cursor'?cursorModels:capabilities.data?.models;
  const effectiveModel=modelOptions?.some(item=>item.model===model)?model:'';
  const supportsModel=modelProvider==='codex'||modelProvider==='cursor';
  const selectedModel=capabilities.data?.models.find(item=>item.model===effectiveModel);
  const missing=kind==='prompt'&&!editingJob?.architectureRole&&!editingJob?.architectureReview?targets.filter(id=>!routes[id]):[];
  const githubTrigger=allConditions.some(condition=>condition==='ciPass'||condition==='ciFail'||condition==='push'||condition==='pullRequest');
  const ciMissing=githubTrigger?localRepositories.filter(item=>targets.includes(item.id)&&!supportsHostedAutomation(item)):[];
  const allJobs=savedPrompts();
  const jobs=useMemo(()=>allJobs.filter(job=>(job.scope||'project')===scope),[allJobs,scope]);
  const selectedId=jobs.find(job=>job.id===selectedAutomation)?.id||jobs[0]?.id||'';
  useEffect(()=>{
    if(selectedId!==selectedAutomation)setSelectedAutomation(current=>current===selectedAutomation?selectedId:current);
  },[selectedId,selectedAutomation,setSelectedAutomation]);
  const knownNames=useMemo(()=>knownHandoffNames(jobs),[jobs]);
  const branchSets=useMemo(()=>knownBranchSets(jobs,editingJob?.id),[jobs,editingJob?.id]);
  const draftOutputs=outputRows.flatMap(row=>row.kind==='handoff'?[row.name]:[]);
  const commitCount=outputRows.filter(row=>row.kind==='commit').length;
  const mayCommit=commitCount>0;
  const mailMoves=outputRows.flatMap(row=>row.kind==='mail-move'&&row.destination?[row.destination]:[]);
  const incompleteOutput=outputRows.some(row=>row.kind==='' || row.kind==='handoff'&&!row.name.trim() ||
    row.kind==='mail-move'&&!row.destination);
  const savedOutputs=editingJob?.emitsHandoffs||[];
  const outputsUnchanged=!!editingJob&&kind===(editingJob.kind||'prompt')&&
    JSON.stringify(draftOutputs)===JSON.stringify(savedOutputs);
  const emitsHandoffs=outputsUnchanged?savedOutputs:draftOutputs.map(normalizeHandoffName);
  const outputError=incompleteOutput?'Complete or remove the unfinished output.':
    commitCount>1?'May commit can only be declared once.':
    new Set(mailMoves.map(folderKey)).size!==mailMoves.length?'Each mail destination can only be declared once.':
    outputsUnchanged?'':handoffOutputsError(kind,emitsHandoffs);
  const incomingName=handoffName.trim()===editingJob?.handoffName?editingJob.handoffName:normalizeHandoffName(handoffName);
  const selectedAll=localRepositories.length>0&&targets.length===localRepositories.length;
  const emailDraftId=editingJob?.id||newEmailId;
  const emailDraft={commitContent:hasCondition('commit')?commitContent:undefined,architecturePaths:editingJob?.architecturePaths,architectureProducerId:editingJob?.architectureProducerId,id:emailDraftId,title:name||'This automation',conditions:allConditions,repositoryIds:targets,includeFutureRepositories:includeFuture&&selectedAll,feedbackPath,feedbackFolder,emailRecipient,handoffName,commitBranch,commitAllExcept,conditionSets:[conditions,...otherSets]} as SavedPrompt;
  const emailPeers=triggerPriorityGroup(emailDraft,jobs).slice(1);
  const priorityRows=[{...emailDraft,emailPriority:editingJob?.emailPriority},...emailPeers];
  const ranks=compactPriorities(priorityRows.map(row=>emailPriorities[row.id]??row.emailPriority??1));
  const levels=Math.max(...ranks);
  const groupKey=priorityRows.map(row=>row.id).sort().join(':');
  const priorityError=emailPeers.length>0&&priorityRows.some(row=>row.emailPriority===undefined)&&confirmedPriorityGroup!==groupKey;
  const emailError=hasCondition('feedback')&&!validEmailRecipient(emailRecipient.trim())?'Enter one valid recipient address.':priorityError?'Confirm priorities for overlapping automations.':'';
  const conditionSetsUnchanged=!!editingJob&&JSON.stringify([conditions,...otherSets])===JSON.stringify(automationConditionSets(editingJob));
  const invalidReason=(app&&(conditions.length!==1||conditions[0]!=='automationFailed'||otherSets.length>0)?'Choose Automation failed.':
    app&&kind==='prompt'&&approval==='unattended'&&!confirmedApproval?'Confirm the risks of unattended corrections.':'')||emailError||
    (hasCondition('feedback')&&/[\r\n\0]/.test(feedbackFolder)?'Enter a valid email folder.':'')||
    inputDefinitionsError(manualInputs)||outputError||
    (!validConditionSets([conditions,...otherSets],conditionSetsUnchanged)?'Add valid conditions to every set.':
      !app&&!manualOnly&&!targets.length?'Select at least one local project.':
      !name.trim()?'Name this automation.':
      !prompt.trim()?(kind==='shell'?'Enter a script.':kind==='notification'?'Enter a notification message.':'Enter a prompt.'):
      !app&&!manualOnly&&!validCommitBranchPatterns(commitBranch)?'Enter valid branch patterns separated by commas.':
      hasCondition('handoff')&&!validHandoffName(incomingName)?'Enter a valid handoff name.':
      hasCondition('handoff')&&!validHandoffVariables?'Enter valid flag names separated by commas.':
      ciMissing.length?'Repository events and CI need a GitHub or Azure DevOps identity for each selected project.':
      !app&&!manualOnly&&missing.length?(provider==='copilot'?'Assign a GitHub account to every selected project for Copilot.':`Connect and assign a ${provider} account for every selected project.`):'');
  const savedPairWarnings=useMemo(()=>handoffPairWarnings(jobs,localRepositories),[jobs,localRepositories]);
  const conflictingJobs=useMemo(()=>new Set(jobs.filter(job=>triggerConflict(job,jobs)).map(job=>job.id)),[jobs]);
  const graphProject=repositories.find(project=>project.id===initialRepositoryId);
  const reorderCards=useCardReorder(jobs.map(job=>job.id),ids=>{try{const moving=[...ids];reorderSavedPrompts(allJobs.map(job=>(job.scope||'project')===scope?moving.shift()!:job.id));setNotice('');}catch(error){setNotice(`Could not reorder automations: ${String(error)}`);}});
  const trySave=(job:SavedPrompt,priorities?:Record<string,number>)=>{try{savePrompt(job,priorities);setNotice('');return true;}catch(error){setNotice(`Automation was not saved: ${String(error)}`);return false;}};
  const paste=async()=>{try{setPrompt(await navigator.clipboard.readText());setNotice('');}catch(error){setNotice(`Could not paste: ${String(error)}`);}};

  const save=(keepOpen=false)=>{
    if(invalidReason){setNotice(invalidReason);return;}
    if(kind==='shell'&&runtimeError(scriptRuntime)){setNotice(runtimeError(scriptRuntime));return;}
    const duration=Math.max(1,Math.min(10080,Math.floor(minutes)||60));
    const currentEditingJob=editingJob?jobs.find(item=>item.id===editingJob.id)||editingJob:undefined;
    const original=editingJob?.declaredOutputs||[];
    const live=currentEditingJob?.declaredOutputs||[];
    const originalCommit=original.some(output=>output.kind==='commit');
    const liveMailMoves=live.filter(output=>output.kind==='mail-move');
    const originalMailMoves=original.flatMap(output=>output.kind==='mail-move'?[output.destination]:[]);
    const mailChanged=JSON.stringify(mailMoves)!==JSON.stringify(originalMailMoves);
    if(mailChanged&&JSON.stringify(liveMailMoves.map(output=>output.destination))!==JSON.stringify(originalMailMoves)){
      setNotice('Mail destinations changed while this editor was open. Reopen the automation to edit them.');
      return;
    }
    const declaredOutputs=[
      ...(mayCommit===originalCommit?live.filter(output=>output.kind==='commit'):mayCommit?[{kind:'commit'} as const]:[]),
      ...(mailChanged?mailMoves.map(destination=>({kind:'mail-move' as const,destination})):liveMailMoves),
    ];
    if(app&&kind==='prompt'&&approval==='unattended'&&editingJob?.approval==='unattended'&&currentEditingJob?.approval!=='unattended'){
      setConfirmedApproval(false);
      setNotice('Approval settings changed while this editor was open. Confirm unattended mode again.');
      return;
    }
    const base={...currentEditingJob,scope:app?'app' as const:undefined,approval:app&&kind==='prompt'?approval:undefined,resumeInterrupted:kind==='prompt'?resumeInterrupted:undefined,commitContent:emailDraft.commitContent,requiresMailbox:requiresMailbox||hasCondition('feedback'),feedbackPath:hasCondition('feedback')?feedbackPath:undefined,feedbackFolder:hasCondition('feedback')&&feedbackPath===undefined?feedbackFolder.trim():undefined,feedbackSince:hasCondition('feedback')?((editingJob?.feedbackFolder||'')===feedbackFolder.trim()&&JSON.stringify(editingJob?.feedbackPath??(editingJob?.feedbackFolder?undefined:[]))===JSON.stringify(feedbackPath)?editingJob?.feedbackSince||Date.now():Date.now()):undefined,manualInputs,id:emailDraftId,emailRecipient:hasCondition('feedback')?emailRecipient.trim().toLowerCase()||undefined:undefined,emailPriority:currentEditingJob?.emailPriority,title:name.trim(),repositoryId:app||manualOnly?'':targets[0],repositoryIds:app||manualOnly?[]:targets,repositoryLabels:Object.fromEntries(localRepositories.filter(item=>!manualOnly&&targets.includes(item.id)).map(item=>[item.id,item.displayName])),includeFutureRepositories:!app&&(manualOnly||(includeFuture&&selectedAll)),runtimeTarget:!app&&manualOnly,provider,threadId:'',prompt:prompt.trim(),trigger:[conditions,...otherSets].flat()[0]||trigger,conditions,conditionSets:otherSets.length?[conditions,...otherSets]:undefined,model:kind==='prompt'&&supportsModel?(effectiveModel||(!modelOptions&&model?model:undefined)):undefined,reasoningEffort:kind==='prompt'&&modelProvider==='codex'&&effectiveModel?reasoningEffort||undefined:undefined,minutes:duration,debounceSeconds:Math.max(1,Math.min(86400,Math.floor(debounceSeconds)||300)),changeThreshold:Math.max(1,Math.min(1000000,Math.floor(changeThreshold)||10)),commitBranch:manualOnly?'*':commitBranch.trim(),commitAllExcept:!manualOnly&&commitAllExcept,ciSince:githubTrigger&&editingJob?.trigger===trigger&&editingJob.commitBranch===commitBranch.trim()&&!!editingJob.commitAllExcept===commitAllExcept?editingJob.ciSince:githubTrigger?Date.now():undefined,handoffName:hasCondition('handoff')?incomingName:undefined,handoffVariables:hasCondition('handoff')?handoffVariables:undefined,emitsHandoffs,declaredOutputs:declaredOutputs.length?declaredOutputs:undefined,editor:editingJob?.editor||'vscode' as const,enabled:currentEditingJob?currentEditingJob.enabled:!manualOnly,nextAt:Date.now()+duration*60_000};
    const job:SavedPrompt=kind==='notification'?{...base,kind:'notification'}:kind==='shell'?{...base,kind:'shell',scriptRuntime,title:name.trim()}:{...base,kind:'prompt',target:'new',title:name.trim(),mode:editingJob?.kind==='prompt'?editingJob.mode||'edit':'edit',accountsByRepository:Object.fromEntries((app||manualOnly?[]:targets).filter(id=>routes[id]).map(id=>[id,routes[id]!]))};
    if(!trySave(job,emailPeers.length?Object.fromEntries(priorityRows.map((row,index)=>[row.id,ranks[index]])):undefined))return;
    if(!keepOpen){setDialogOpen(false);setEditingJob(null);resetActionTexts();}setNotice(editingJob?'Automation updated.':'Automation saved.');return true;
  };
  useLayoutEffect(()=>{
    if(!dialogOpen){
      const origin=editorOrigin.current;
      editorOrigin.current=undefined;
      if(origin?.isConnected)origin.focus({preventScroll:true});
      else if(origin)document.querySelector<HTMLElement>('.automation-definition-row[data-selected="true"] .automation-row-select')?.focus({preventScroll:true});
      setEditorTarget(undefined);
      return;
    }
    if(!editorTarget||!editingJob)return;
    const root=editorRoot.current;
    if(!root)return;
    let control: HTMLElement|null = null;
    if(editorTarget.side==='event'){
      const {setIndex,condition}=editorTarget.event;
      control=root.querySelector(`[data-editor-set="${setIndex}"] [data-condition="${condition}"] .automation-condition-edit`);
    }else{
      const {edge}=editorTarget;
      if(editorTarget.side==='trigger'){
        const set=matchingConditionSets(editingJob,edge.trigger).find(item=>item.id===edge.input.id);
        if(set)control=root.querySelector(`[data-editor-set="${set.setIndex}"] [data-condition="${edge.trigger}"] .automation-condition-edit`);
      }else if(edge.output.kind==='commit'){
        control=root.querySelector('[data-editor-output="commit"] .app-select');
      }else if(edge.output.kind==='mail-move'){
        control=Array.from(root.querySelectorAll<HTMLElement>('[data-editor-mail]')).find(button=>
          button.dataset.editorMail===JSON.stringify(edge.output.kind==='mail-move'?edge.output.destination:[]))||null;
      }else if(edge.output.declarationIndex!==undefined){
        const input=root.querySelector<HTMLInputElement>(`[data-editor-handoff="${edge.output.declarationIndex}"] input`);
        if(input)control=input;
      }else{
        control=root.querySelector('[data-editor-output="generated"]');
      }
    }
    if(!control)return;
    const target=control;
    let reveal=0;
    const frame=requestAnimationFrame(()=>{
      reveal=requestAnimationFrame(()=>{
        if(!target.isConnected)return;
        target.focus({preventScroll:true});
        if(target instanceof HTMLInputElement && editorTarget.side==='output' && editorTarget.edge.output.kind==='handoff')target.select();
        const pane=root.querySelector<HTMLElement>('.automation-dialog-content');
        if(!pane)return;
        const bounds=pane.getBoundingClientRect(), rect=target.getBoundingClientRect();
        const zoom=parseFloat(getComputedStyle(document.body).zoom)||1;
        if(rect.top<bounds.top)pane.scrollTop+=(rect.top-bounds.top-8)/zoom;
        else if(rect.bottom>bounds.bottom)pane.scrollTop+=(rect.bottom-bounds.bottom+8)/zoom;
      });
    });
    return ()=>{cancelAnimationFrame(frame);cancelAnimationFrame(reveal);};
  },[dialogOpen,editingJob,editorTarget]);

  const editJob=(job:SavedPrompt,target?:GraphEditorTarget,origin?:HTMLElement|SVGElement)=>{
    setEditorTarget(target);
    setApproval(job.approval||'required');setConfirmedApproval(job.approval==='unattended');
    if(origin)editorOrigin.current=origin;
    loadRuntimeDefault();
    setScriptRuntime(job.scriptRuntime||{preset:job.kind==='shell'||job.kind==='git'?'bash':'auto'});
    setEmailRecipient(job.emailRecipient||'');setEmailPriorities({});setConfirmedPriorityGroup('');
    setEditingJob(job);setManualInputs((job.manualInputs||[]).map(unifyInput));
    setOtherSets(automationConditionSets(job).slice(1));
    setName(job.title);
    setKind(job.kind==='notification'?'notification':job.kind==='shell'||job.kind==='git'?'shell':'prompt');
    setProvider(job.provider);
    setResumeInterrupted(job.resumeInterrupted??job.mode==='analyze');
    setSelectedIds(job.includeFutureRepositories&&job.trigger!=='manual'?localRepositories.map(item=>item.id):job.repositoryIds?.length?job.repositoryIds:job.repositoryId?[job.repositoryId]:[]);
    setIncludeFuture(!!job.includeFutureRepositories&&job.trigger!=='manual');setRequiresMailbox(!!job.requiresMailbox);
    const savedConditions=automationConditionSets(job)[0];
    setTrigger(savedConditions[0]==='afterIdle'?'manual':savedConditions[0]);setMoreConditions(savedConditions.slice(1));setConditionEmpty(false);setEditingCondition(null);
    setMinutes(job.minutes);
    setDebounceSeconds(job.debounceSeconds||300);
    setFeedbackFolder(job.feedbackFolder||'');setFeedbackPath(job.feedbackPath??(job.feedbackFolder?undefined:automationConditions(job).includes('feedback')?[]:[mailboxFolderScope,'INBOX']));setChangeThreshold(job.changeThreshold||10);setCommitContent(job.commitContent);setCommitBranch(job.commitBranch||'*');setCommitAllExcept(!!job.commitAllExcept);setModel(job.model||'');setReasoningEffort(job.reasoningEffort||'');
    setHandoffName(job.handoffName||'');setHandoffVariablesText((job.handoffVariables||[]).join(', '));setOutputRows([
      ...(job.emitsHandoffs||[]).map(name=>({id:++outputId.current,kind:'handoff' as const,name})),
      ...(job.declaredOutputs||[]).map(output=>({...output,id:++outputId.current})),
    ]);
    resetActionTexts(job.kind==='git'?legacyGitScript(job):job.prompt,job.kind==='notification'?'notification':job.kind==='shell'||job.kind==='git'?'shell':'prompt');
    setNotice(job.kind==='git'?'This older Git action will be saved as a Script automation.':job.trigger==='afterIdle'?'This older trigger no longer runs automatically. Choose an interval or save it as manual.':job.target!=='new'&&job.kind!=='shell'&&job.kind!=='notification'?'This older conversation target will be saved as a new in-app conversation.':'');
    setDialogOpen(true);
  };
  const openGraphRun=useCallback((id:string,run:{repositoryId:string;runId:string})=>{
    setDetailRun(run);
    setDetailJobId(id);
  },[]);
  const graphEditor=useRef(editJob);
  useLayoutEffect(()=>{graphEditor.current=editJob;},[editJob]);
  const openGraphEditor=useCallback((id:string,target?:GraphEditorTarget,origin?:HTMLElement|SVGElement)=>{
    const job=savedPrompts().find(item=>item.id===id);
    if(job)graphEditor.current(job,target,origin);
  },[]);
  const editIndex=jobs.findIndex(job=>job.id===editingJob?.id);
  const adjacentJob=(offset:number)=>editIndex>=0&&jobs.length>1?jobs[(editIndex+offset+jobs.length)%jobs.length]:undefined;
  const navigateEdit=(offset:number)=>{const next=adjacentJob(offset);if(!next||editingCondition)return;if(save(true))editJob(next);};
  useEffect(()=>{void refreshBlockedAutomations();},[jobs.length]);
  const content = (editor: ReactNode) => <section className="saved-prompts" aria-label="Saved automations">
    <header className="automation-list-header"><div><h2>Automations</h2><p className="panel-copy">{app?'Respond to app events using the configured Cerberus agent.':'Watch projects for events, or run at intervals. Run now uses one project.'}</p></div><button type="button" onClick={()=>{setApproval('required');setConfirmedApproval(false);loadRuntimeDefault();setEditingJob(null);setResumeInterrupted(false);setNewEmailId(crypto.randomUUID());setEmailRecipient('');setEmailPriorities({});setConfirmedPriorityGroup('');setScriptRuntime({preset:'auto'});setManualInputs([]);setKind('prompt');setName('');setSelectedIds(localRepositories.map(item=>item.id));setProvider(app?(appAccount?.provider as Provider||'codex'):'codex');resetActionTexts();setTrigger('manual');setMoreConditions([]);setConditionEmpty(true);setOtherSets([]);setEditingCondition(null);setModel('');setReasoningEffort('');setMinutes(60);setDebounceSeconds(300);setFeedbackFolder('');setFeedbackPath([mailboxFolderScope,'INBOX']);setChangeThreshold(10);setCommitContent(undefined);setCommitBranch('*');setCommitAllExcept(false);setHandoffName('');setHandoffVariablesText('');setOutputRows([]);setIncludeFuture(true);setRequiresMailbox(false);setNotice('');setDialogOpen(true);}}><Plus size={16}/> New automation</button><button type="button" className="automation-settings-button" aria-label="Automation settings" title="Automation settings" onClick={()=>setRetentionOpen(true)}><SettingsIcon size={16}/></button></header>
    {notice&&!dialogOpen&&<p role="status" className="panel-copy">{notice}</p>}
    <div className={app?'automation-panes app-automation-panes':'automation-panes'}>
    <section className="automation-list-pane" aria-label="All automations">
    {savedPairWarnings.length>0&&<details className="automation-pair-warnings"><summary>Handoff warnings ({savedPairWarnings.length})</summary>{savedPairWarnings.map(message=><p key={message}>{message}</p>)}</details>}
    <div className="saved-prompt-list">{jobs.map(job=>{const legacy=job.kind!=='git'&&job.kind!=='shell'&&job.kind!=='notification'&&job.target!=='new';const ids=job.repositoryIds?.length?job.repositoryIds:[job.repositoryId];const names=job.includeFutureRepositories?'all projects':ids.map(id=>repositories.find(item=>item.id===id)?.displayName||id).join(', ');const label=app?'App':job.trigger==='manual'?'Choose one project at run time':job.trigger==='interval'?`Runs in ${names}`:`Watches ${names}`;const dragItem=reorderCards.item(job.id);return <article key={job.id} {...dragItem} {...reorderCards.source(job.id,job.title)} className={`automation-definition-row ${dragItem.className || ''}`} data-automation-id={job.id} data-selected={selectedId===job.id} onContextMenu={event=>{event.preventDefault();setContext({id:job.id,x:event.clientX,y:event.clientY});}} onClick={event=>{if((event.target as HTMLElement).closest('button, input, label'))return;setSelectedAutomation(job.id);}} onKeyDown={event=>{if((event.target as HTMLElement).closest('button:not(.automation-row-select), input, label'))return;if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();const rect=event.currentTarget.getBoundingClientRect();setContext({id:job.id,x:rect.left+20,y:rect.top+20});}if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
        event.preventDefault();
        const index=jobs.indexOf(job);
        const next=event.key==='Home'?0:event.key==='End'?jobs.length-1:Math.max(0,Math.min(jobs.length-1,index+(event.key==='ArrowDown'?1:-1)));
        setSelectedAutomation(jobs[next].id);
        event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-automation-id="${CSS.escape(jobs[next].id)}"] .automation-row-select`)?.focus();
      }}}>
      <div><button type="button" className="automation-row-select" aria-label={`Select ${job.title}`} aria-pressed={selectedId===job.id} onClick={()=>setSelectedAutomation(job.id)}><strong>{job.title}</strong></button><small className={job.kind==='prompt'?`provider-name provider-${job.provider}`:'provider-name'}>{label} · {job.kind==='shell'?'Script':job.kind==='git'?'Git':job.kind==='notification'?'Notification':job.provider} · {job.conditions?.length?automationConditionSets(job).map(set=>set.map(condition=>condition==='commit'&&job.commitContent?commitRouteLabel[job.commitContent]:condition==='handoff'&&job.handoffName?`Handoff ${job.handoffName}`:conditionChoices.find(item=>item.value===condition)?.label||condition).join(' AND ')).join(' OR '):job.trigger==='interval'?`Every ${job.minutes} min`:job.trigger==='fileChange'?`Wait ${job.debounceSeconds||300} sec after changes`:job.trigger==='changeCount'?`${job.changeThreshold||10} changed lines · wait ${job.debounceSeconds||300} sec`:job.trigger==='commit'?`${job.commitAllExcept?'Commit on all except':'Commit on'} ${job.commitBranch}`:job.trigger==='ciPass'?`CI passes on ${job.commitAllExcept?'all except ':''}${job.commitBranch||'*'}`:job.trigger==='ciFail'?`CI fails on ${job.commitAllExcept?'all except ':''}${job.commitBranch||'*'}`:job.trigger==='handoff'?`Handoff ${job.handoffName}`:job.trigger==='afterIdle'?'After work completes':'Manual'}</small></div>
      <div className="saved-prompt-actions"><button type="button" title="Open log" aria-label={`Log for ${job.title}`} onClick={()=>{setDetailRun(undefined);setDetailJobId(job.id);}}><ScrollText size={15}/></button><button type="button" title="Edit automation" aria-label={`Edit ${job.title}`} onClick={()=>editJob(job)}><Pencil size={15}/></button>{!legacy&&<button className="automation-primary-action" type="button" title={app?"Run on a saved failure":"Run once in one project"} aria-label={`Run ${job.title} now`} onClick={()=>{setRuntimeJob(job);}}><Play size={15}/></button>}{conflictingJobs.has(job.id)&&<small className="config-error" role="status">Trigger conflict · Set priorities</small>}{job.state==='running'&&!executionRuns.some(run=>run.automationId===job.id)&&<button type="button" onClick={()=>trySave({...job,state:'error',errorUnread:true,lastResult:'Delivery state cleared for review. Check the destinations before running again.'})}>Clear pending</button>}{!legacy&&job.trigger!=='manual'&&<label><input type="checkbox" checked={job.enabled} onChange={event=>trySave({...job,enabled:event.target.checked,nextAt:event.target.checked?Date.now()+job.minutes*60_000:job.nextAt,ciSince:event.target.checked&&automationConditions(job).some(condition=>condition==='ciPass'||condition==='ciFail'||condition==='push'||condition==='pullRequest')?Date.now():job.ciSince,sawWorking:false})}/> Enabled</label>}<button type="button" aria-label={`Remove ${job.title}`} disabled={job.state==='running'} onClick={()=>{try{removePrompt(job.id);}catch(error){setNotice(String(error));}}}><Trash2 size={15}/></button></div>
      {job.state==='running'&&<small role="status">{executionRuns.some(run=>run.automationId===job.id)?`${executionRuns.filter(run=>run.automationId===job.id).length} active run(s)`:'Interrupted run · inspect log'}</small>}{(job.errorUnread===true||job.state==='error'&&job.errorUnread!==false)&&<small role="status" className="config-error">Error · Inspect for details</small>}
      <AutomationRunList job={job} repositories={repositories} revision={revision} onOpen={openGraphRun}/>
    </article>;})}</div>
    {!jobs.length&&<p className="panel-copy">No automations saved yet.</p>}
    </section>
    {!app&&<section className="automation-graph-pane" aria-label="Automation topology">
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
    {context&&jobs.find(job=>job.id===context.id)&&<AutomationContextMenu {...context} job={jobs.find(job=>job.id===context.id)!} onClose={()=>setContext(null)} onAction={action=>{const job=jobs.find(job=>job.id===context.id)!;setContext(null);if(action==='edit')editJob(job);else if(action==='run')setRuntimeJob(job);else if(action==='log'){setDetailRun(undefined);setDetailJobId(job.id);}else if(action==='toggle')trySave({...job,enabled:!job.enabled});else{try{removePrompt(job.id);}catch(error){setNotice(String(error));}}}}/>}
    {runtimeJob&&<AutomationRunDialog initialRepositoryId={initialRepositoryId} job={runtimeJob} repositories={localRepositories} onAppRun={(failures, values)=>{
      void runAppAutomationOnFailures(runtimeJob.id,failures,values).catch(error=>setNotice(String(error)));
      setDetailRun(undefined);setDetailJobId(runtimeJob.id);setRuntimeJob(null);
    }} onClose={()=>setRuntimeJob(null)} onRun={(repositoryId,incoming,ci,branch,sha,conditions,inputValues,mail)=>{void runSavedPrompt(runtimeJob.id,true,repositoryId,incoming,ci,branch,sha,conditions,undefined,inputValues,mail).catch(error=>setNotice(String(error)));const run=currentAutomationRuns().filter(item=>item.automationId===runtimeJob.id&&item.repositoryId===repositoryId).at(-1);setDetailRun(run?{repositoryId,runId:run.id}:undefined);setDetailJobId(runtimeJob.id);setRuntimeJob(null);}}/>}
    {editor}
  </section>;
  return { content, dialogOpen, editor: {
    addCondition, adjacentJob, allConditions, approval, branchSets, capabilities, changeThreshold,
  commitAllExcept, commitBranch, commitContent, conditionChoices, conditionEmpty, conditionLabel, conditions,
  confirmedApproval, cursorCatalog, debounceSeconds, editingCondition, editingJob, editorRoot, editorTarget,
  effectiveModel, effectiveRuntime, emailPeers, emailRecipient, executionProfileIds, feedbackFolder, feedbackPath,
  groupKey, handoffName, handoffVariablesText, includeFuture, invalidReason, kind, knownNames,
  levels, localRepositories, manualInputs, manualOnly, minutes, model, modelOptions,
  modelProvider, name, navigateEdit, notice, otherSets, outputId, outputRows,
  parameterConditions, paste, priorityError, priorityRows, prompt, promptText, provider,
  ranks, reasoningEffort, removeCondition, requiresMailbox, resumeInterrupted, save, scope,
  scriptRuntime, selectConditionSet, selectedAll, selectedModel, setApproval, setChangeThreshold, setCommitAllExcept,
  setCommitBranch, setCommitContent, setConfirmedApproval, setConfirmedPriorityGroup, setDebounceSeconds, setDialogOpen, setEditingCondition,
  setEmailPriorities, setEmailRecipient, setFeedbackFolder, setFeedbackPath, setHandoffName, setHandoffVariablesText, setIncludeFuture,
  setKind, setManualInputs, setMinutes, setModel, setName, setNotice, setOtherSets,
  setOutputRows, setProvider, setReasoningEffort, setRequiresMailbox, setResumeInterrupted, setScriptRuntime, setSelectedIds,
  supportsModel, targets, trigger,
  }};
}

export function SavedPromptsPanel(props:Props){
  const panel=useSavedPromptsPanel(props);
  return panel.content(panel.dialogOpen ? <AutomationEditDialog {...panel.editor}/> : null);
}
