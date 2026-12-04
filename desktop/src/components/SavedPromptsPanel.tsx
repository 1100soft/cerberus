import type {GraphEditorTarget} from '../lib/focusedAutomationGraph';
import { AutomationOutputs, type OutputRow } from './AutomationOutputs';
import { AutomationTopology } from './AutomationTopology';
import { matchingConditionSets, handoffOutputsError, localAutomationProjects, normalizeHandoffName, validConditionSets, validHandoffFlag } from '../lib/automationDefinition';
import {commitRouteLabel,type CommitRoute} from '../lib/architectureWorkflow';
import {triggerPriorityGroup,triggerConflict,compactPriorities,validEmailRecipient} from '../lib/emailPrecedence';
import {AutomationConfigDialog} from './AutomationConfigDialog';
import {folderKey,folderPathLabel,mailboxFolderScope} from '../lib/feedbackFolders';
import {FeedbackTriggerFolders} from './FeedbackTriggerFolders';
import { ScriptRuntimeSelector } from './ScriptRuntimeSelector';
import { runtimeLabel, runtimeError, detectScriptRuntime, type ScriptRuntime } from '../lib/scriptRuntime';
import { AutomationInputEditor } from './AutomationInputs';
import { inputDefinitionsError, unifyInput, type AutomationInput } from '../lib/automationInputs';
import { refreshBlockedAutomations } from '../lib/savedPrompts';
import { AutomationSettingsDialog } from './HandoffRetentionDialog';
import { CopyButton } from './CopyButton';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ClipboardPaste, Play, Plus, Trash2, ScrollText, X, WandSparkles, Square, Pencil, RefreshCw, ChevronLeft, ChevronRight, Settings as SettingsIcon } from 'lucide-react';
import { AutomationContextMenu } from './AutomationContextMenu';
import { AutomationRunList } from './AutomationRunList';
import { AutomationRunDialog } from './AutomationRunDialog';
import { InfoPopover } from './InfoPopover';
import { Select } from './Select';
import { HandoffNameInput, SuggestedTextInput } from './HandoffNameInput';
import { knownHandoffNames, handoffPairWarnings } from '../lib/handoffNames';
import { ShellCode, ShellEditor } from './ShellCode';
import { currentAutomationRuns, useAutomationRuns, automationConditions, automationConditionSets, conditionsCompatible, knownBranchSets, removePrompt, reorderSavedPrompts, runSavedPrompt, savePrompt, savedPrompts, subscribeSavedPrompts, validHandoffName, validCommitBranchPatterns, type AutomationDraft, type SavedPrompt, type Trigger } from '../lib/savedPrompts';
import { useCardReorder } from '../lib/cardReorder';
import type { AccountSettings } from '../lib/chatgptAccounts';
import type { ExternalIdentity, Settings } from '../lib/externalIdentities';
import { automationAccount } from '../lib/automationAccounts';
import { sendAgentMessage, stopAgentChat, getAgentChat, waitForAgentChat } from '../lib/agentChats';
import { api } from '../lib/api';
import { useChatgptCapabilities } from '../lib/chatgptCapabilities';
import { supportsHostedAutomation } from '../lib/repositories';
import { useUndoableText } from '../lib/useUndoableText';
import type { AgentProfile } from '../lib/agentChats';
import type { Provider } from '../lib/conversationCache';
import type { Identity, Repository } from '../types';

type Props={selectedAutomation:string;setSelectedAutomation:(selection:string|((current:string)=>string))=>void;onProjectChange:(id:string)=>void;initialRepositoryId?:string;repositories:Repository[];profiles:AgentProfile[];chatgptSettings:AccountSettings;external:{identities:ExternalIdentity[];settings:Settings};identities:Identity[];draft?:AutomationDraft};
const providers:Provider[]=['codex','cursor','copilot','claude'];
const conditionChoices:{value:Trigger;label:string}[]=[{value:'feedback',label:'On email'},{value:'manual',label:'Manual'},{value:'interval',label:'Every interval'},{value:'fileChange',label:'On file change'},{value:'changeCount',label:'After changed lines'},{value:'commit',label:'On commit'},{value:'ciPass',label:'When CI passes'},{value:'ciFail',label:'When CI fails'},{value:'push',label:'On push'},{value:'pullRequest',label:'On pull request'},{value:'handoff',label:'Handoff'},{value:'idleTime',label:'Idle time'}];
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
export function SavedPromptsPanel({repositories,profiles,chatgptSettings,external,identities,draft,initialRepositoryId,onProjectChange,selectedAutomation,setSelectedAutomation}:Props){
  const [revision,setRevision]=useState(0);
  const [retentionOpen,setRetentionOpen]=useState(false);
  const [configurationOpen,setConfigurationOpen]=useState(false);
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [provider,setProvider]=useState<Provider>('codex');
  const [draftProvider,setDraftProvider]=useState<Provider>('codex');
  const [draftRepositoryId,setDraftRepositoryId]=useState('');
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
  const [showDraft,setShowDraft]=useState(false);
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
  const instructionText=useUndoableText();
  const instruction=instructionText.value,setInstruction=instructionText.set;
  const [draftSession,setDraftSession]=useState<{provider:Provider;repositoryId:string;identityId:string;route:'profile'|'identity';sessionId?:string;chatId?:string}|null>(null);
  const previousCondition=useRef<Trigger|null>(null);
  const activeDraft=useRef<{repositoryId:string;route:'profile'|'identity';requestId:string;stopped:boolean}|null>(null);
  const [draftMessages,setDraftMessages]=useState<{role:'user'|'assistant';text:string}[]>([]);
  const [generating,setGenerating]=useState(false);
  useEffect(()=>{void refreshBlockedAutomations();return subscribeSavedPrompts(()=>setRevision(value=>value+1));},[]);
  useEffect(()=>{if(!draft)return;setEditingJob(null);setResumeInterrupted(false);setNewEmailId(crypto.randomUUID());setEmailRecipient('');setEmailPriorities({});setConfirmedPriorityGroup('');setScriptRuntime({preset:'auto'});setManualInputs([]);setKind('prompt');setSelectedIds(localAutomationProjects(repositories).map(item=>item.id));setMinutes(60);setDebounceSeconds(300);setFeedbackFolder('');setFeedbackPath([mailboxFolderScope,'INBOX']);setChangeThreshold(10);setHandoffName('');setHandoffVariablesText('');setOutputRows([]);setTrigger('manual');setMoreConditions([]);setConditionEmpty(true);setOtherSets([]);setShowDraft(false);setEditingCondition(null);setCommitContent(undefined);setCommitBranch('*');setCommitAllExcept(false);setModel('');setReasoningEffort('');setProvider(draft.provider||'codex');setDraftProvider(draft.provider||'codex');setDraftRepositoryId(draft.repositoryId);resetActionTexts(draft.prompt);setName(draft.title||'');setIncludeFuture(true);setRequiresMailbox(false);instructionText.reset();setDraftSession(null);setDraftMessages([]);setNotice('');setDialogOpen(true);},[draft]);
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
  const executionProfileIds=[...new Set(catalogProfiles.map(item=>item!.id))];
  const capabilities=useChatgptCapabilities(executionProfileIds);
  const effectiveModel=capabilities.data?.models.some(item=>item.model===model)?model:'';
  const selectedModel=capabilities.data?.models.find(item=>item.model===effectiveModel);
  const missing=kind==='prompt'&&!editingJob?.architectureRole&&!editingJob?.architectureReview?targets.filter(id=>!routes[id]):[];
  const githubTrigger=allConditions.some(condition=>condition==='ciPass'||condition==='ciFail'||condition==='push'||condition==='pullRequest');
  const ciMissing=githubTrigger?localRepositories.filter(item=>targets.includes(item.id)&&!supportsHostedAutomation(item)):[];
  const draftAccount=(item:Repository)=>automationAccount(item,draftProvider,profiles,chatgptSettings,external,identities);
  const draftScope=!manualOnly?localRepositories.filter(item=>targets.includes(item.id)):localRepositories;
  const autoDraftRepository=draftScope.find(item=>draftAccount(item));
  const jobs=savedPrompts();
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
  const invalidReason=emailError||
    (hasCondition('feedback')&&/[\r\n\0]/.test(feedbackFolder)?'Enter a valid email folder.':'')||
    inputDefinitionsError(manualInputs)||outputError||
    (!validConditionSets([conditions,...otherSets],conditionSetsUnchanged)?'Add valid conditions to every set.':
      !manualOnly&&!targets.length?'Select at least one local project.':
      !name.trim()?'Name this automation.':
      !prompt.trim()?(kind==='shell'?'Enter a script.':kind==='notification'?'Enter a notification message.':'Enter a prompt.'):
      !manualOnly&&!validCommitBranchPatterns(commitBranch)?'Enter valid branch patterns separated by commas.':
      hasCondition('handoff')&&!validHandoffName(incomingName)?'Enter a valid handoff name.':
      hasCondition('handoff')&&!validHandoffVariables?'Enter valid flag names separated by commas.':
      ciMissing.length?'Repository events and CI need a GitHub or Azure DevOps identity for each selected project.':
      !manualOnly&&missing.length?(provider==='copilot'?'Assign a GitHub account to every selected project for Copilot.':`Connect and assign a ${provider} account for every selected project.`):'');
  const savedPairWarnings=useMemo(()=>handoffPairWarnings(jobs,localRepositories),[jobs,localRepositories]);
  const conflictingJobs=useMemo(()=>new Set(jobs.filter(job=>triggerConflict(job,jobs)).map(job=>job.id)),[jobs]);
  const graphAccounts=useMemo(()=>[profiles,chatgptSettings,external,identities] as [typeof profiles,typeof chatgptSettings,typeof external,typeof identities],[profiles,chatgptSettings,external,identities]);
  const graphProject=repositories.find(project=>project.id===initialRepositoryId);
  const reorderCards=useCardReorder(jobs.map(job=>job.id),ids=>{try{reorderSavedPrompts(ids);setNotice('');}catch(error){setNotice(`Could not reorder automations: ${String(error)}`);}});
  const trySave=(job:SavedPrompt,priorities?:Record<string,number>)=>{try{savePrompt(job,priorities);setNotice('');return true;}catch(error){setNotice(`Automation was not saved: ${String(error)}`);return false;}};
  const paste=async()=>{try{setPrompt(await navigator.clipboard.readText());setNotice('');}catch(error){setNotice(`Could not paste: ${String(error)}`);}};

  const stopDraft=async()=>{
    const active=activeDraft.current;if(!active)return;
    active.stopped=true;setNotice('Stopping draft…');
    try{if(active.route==='profile')await stopAgentChat(active.repositoryId);else await api.cancelDraft(active.requestId);}
    catch(error){setNotice(`Could not stop draft: ${String(error)}`);}
  };
  const generate=async()=>{
    if(generating)return;
    const task=instruction.trim();if(!task){setNotice(draftSession?'Enter a follow-up message.':'Describe what you want to automate.');return;}
    const repository=draftRepositoryId?localRepositories.find(item=>item.id===draftRepositoryId):autoDraftRepository;
    const account=repository&&draftAccount(repository);
    if(!repository||!account){setNotice(draftProvider==='copilot'?'Choose a project with an assigned GitHub account for Copilot drafting.':`Assign a connected ${draftProvider} account to ${draftRepositoryId?'the draft context project':'a local project'} to draft this automation.`);return;}
    const continuing=!!draftSession&&draftSession.provider===draftProvider&&draftSession.repositoryId===repository.id&&draftSession.identityId===account.profile.id&&draftSession.route===account.route;
    if(continuing&&!draftSession?.sessionId){setNotice('This draft conversation has no resumable session. Change the draft agent or project to start a new draft.');return;}
    const request=continuing?task:editingJob?`Modify the following existing automation ${editingJob.kind==='shell'||editingJob.kind==='git'?`${runtimeLabel(effectiveRuntime)} script`:'prompt for a coding agent'} according to the user's request. Return the complete revised ${kind==='shell'?'script':'automation prompt'} only, without markdown fences or explanation. ${kind==='shell'?'The script runs from a project directory; make it safe to rerun.':'The prompt will be sent in a new conversation for each target project.'} Preserve behavior that the user did not ask to change. Use the current project as context when your available tools permit it. Do not modify files.\n\nExisting ${editingJob.kind==='shell'||editingJob.kind==='git'?'script':'prompt'}:\n${prompt}\n\nRequested change: ${task}`:`Generate an automation ${kind==='shell'?`${runtimeLabel(effectiveRuntime)} script`:'prompt for a coding agent'} to accomplish the following task. Return only the ${kind==='shell'?`${runtimeLabel(effectiveRuntime)} script`:'automation prompt'} to be copied, without markdown fences or explanation. ${kind==='shell'?'The script runs from a project directory; make it safe to rerun.':'The prompt will be sent in a new conversation for each target project.'} Use the current project as context when your available tools permit it. Do not modify files.\n\nTask: ${task}`;
    const requestId=crypto.randomUUID();
    activeDraft.current={repositoryId:repository.id,route:account.route,requestId,stopped:false};
    if(!continuing)setDraftMessages([]);
    setInstruction(request);setGenerating(true);setNotice('');
    try{
      let raw:string,sessionId:string|undefined,chatId:string|undefined;
      if(account.route==='profile'){
        chatId=await sendAgentMessage(repository.id,account.profile,request,'analyze',continuing?draftSession?.chatId:undefined,[],undefined,!continuing);
        raw=await waitForAgentChat(chatId);
        sessionId=getAgentChat(chatId)?.session?.sessionId;
      }else{
        const result=await api.runNewAgentConversation(repository.id,draftProvider,account.profile.id,'analyze',request,continuing?draftSession?.sessionId:undefined,requestId);
        raw=result.text;sessionId=result.sessionId||draftSession?.sessionId;
      }
      if(activeDraft.current?.stopped){setNotice('Draft stopped.');return;}
      const output=raw.trim().replace(/^```(?:bash|sh|text)?\s*\n?/i,'').replace(/\n?```\s*$/,'').trim();
      if(!output||output==='Completed')throw new Error('The agent completed without a text draft. Inspect its conversation and try again.');
      setPrompt(output);setDraftMessages(current=>[...(continuing?current:[]),{role:'user',text:request},{role:'assistant',text:output}]);
      setDraftSession({provider:draftProvider,repositoryId:repository.id,identityId:account.profile.id,route:account.route,sessionId,chatId});
      instructionText.reset();
    }catch(error){setNotice(activeDraft.current?.stopped?'Draft stopped.':`Could not generate draft: ${String(error)}`);}
    finally{activeDraft.current=null;setGenerating(false);}
  };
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
    const base={...currentEditingJob,resumeInterrupted:kind==='prompt'?resumeInterrupted:undefined,commitContent:emailDraft.commitContent,requiresMailbox:requiresMailbox||hasCondition('feedback'),feedbackPath:hasCondition('feedback')?feedbackPath:undefined,feedbackFolder:hasCondition('feedback')&&feedbackPath===undefined?feedbackFolder.trim():undefined,feedbackSince:hasCondition('feedback')?((editingJob?.feedbackFolder||'')===feedbackFolder.trim()&&JSON.stringify(editingJob?.feedbackPath??(editingJob?.feedbackFolder?undefined:[]))===JSON.stringify(feedbackPath)?editingJob?.feedbackSince||Date.now():Date.now()):undefined,manualInputs,id:emailDraftId,emailRecipient:hasCondition('feedback')?emailRecipient.trim().toLowerCase()||undefined:undefined,emailPriority:currentEditingJob?.emailPriority,title:name.trim(),repositoryId:manualOnly?'':targets[0],repositoryIds:manualOnly?[]:targets,repositoryLabels:Object.fromEntries(localRepositories.filter(item=>!manualOnly&&targets.includes(item.id)).map(item=>[item.id,item.displayName])),includeFutureRepositories:manualOnly||(includeFuture&&selectedAll),runtimeTarget:manualOnly,provider,threadId:'',prompt:prompt.trim(),trigger:[conditions,...otherSets].flat()[0]||trigger,conditions,conditionSets:otherSets.length?[conditions,...otherSets]:undefined,model:kind==='prompt'&&provider==='codex'?effectiveModel||undefined:undefined,reasoningEffort:kind==='prompt'&&provider==='codex'&&effectiveModel?reasoningEffort||undefined:undefined,minutes:duration,debounceSeconds:Math.max(1,Math.min(86400,Math.floor(debounceSeconds)||300)),changeThreshold:Math.max(1,Math.min(1000000,Math.floor(changeThreshold)||10)),commitBranch:manualOnly?'*':commitBranch.trim(),commitAllExcept:!manualOnly&&commitAllExcept,ciSince:githubTrigger&&editingJob?.trigger===trigger&&editingJob.commitBranch===commitBranch.trim()&&!!editingJob.commitAllExcept===commitAllExcept?editingJob.ciSince:githubTrigger?Date.now():undefined,handoffName:hasCondition('handoff')?incomingName:undefined,handoffVariables:hasCondition('handoff')?handoffVariables:undefined,emitsHandoffs,declaredOutputs:declaredOutputs.length?declaredOutputs:undefined,editor:editingJob?.editor||'vscode' as const,enabled:currentEditingJob?currentEditingJob.enabled:!manualOnly,nextAt:Date.now()+duration*60_000};
    const job:SavedPrompt=kind==='notification'?{...base,kind:'notification'}:kind==='shell'?{...base,kind:'shell',scriptRuntime,title:name.trim()}:{...base,kind:'prompt',target:'new',title:name.trim(),mode:editingJob?.kind==='prompt'?editingJob.mode||'edit':'edit',accountsByRepository:Object.fromEntries((manualOnly?[]:targets).filter(id=>routes[id]).map(id=>[id,routes[id]!]))};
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
    if(origin)editorOrigin.current=origin;
    loadRuntimeDefault();
    setScriptRuntime(job.scriptRuntime||{preset:job.kind==='shell'||job.kind==='git'?'bash':'auto'});
    setEmailRecipient(job.emailRecipient||'');setEmailPriorities({});setConfirmedPriorityGroup('');
    setEditingJob(job);setManualInputs((job.manualInputs||[]).map(unifyInput));setShowDraft(false);
    setOtherSets(automationConditionSets(job).slice(1));
    setName(job.title);
    setKind(job.kind==='notification'?'notification':job.kind==='shell'||job.kind==='git'?'shell':'prompt');
    setProvider(job.provider);
    setResumeInterrupted(job.resumeInterrupted??job.mode==='analyze');
    setDraftProvider(job.provider);
    setDraftRepositoryId('');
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
    instructionText.reset();setDraftSession(null);setDraftMessages([]);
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
  const navigateEdit=(offset:number)=>{const next=adjacentJob(offset);if(!next||generating||editingCondition)return;if(save(true))editJob(next);};
  useEffect(()=>{void refreshBlockedAutomations();},[jobs.length]);
  return <section className="saved-prompts" aria-label="Saved automations">
    <header className="automation-list-header"><div><h2>Automations</h2><p className="panel-copy">Watch projects for events, or run at intervals. Run now uses one project.</p></div><button type="button" onClick={()=>{loadRuntimeDefault();setEditingJob(null);setResumeInterrupted(false);setNewEmailId(crypto.randomUUID());setEmailRecipient('');setEmailPriorities({});setConfirmedPriorityGroup('');setScriptRuntime({preset:'auto'});setManualInputs([]);setKind('prompt');setName('');setSelectedIds(localRepositories.map(item=>item.id));setProvider('codex');setDraftProvider('codex');setDraftRepositoryId('');resetActionTexts();setTrigger('manual');setMoreConditions([]);setConditionEmpty(true);setOtherSets([]);setShowDraft(false);setEditingCondition(null);setModel('');setReasoningEffort('');setMinutes(60);setDebounceSeconds(300);setFeedbackFolder('');setFeedbackPath([mailboxFolderScope,'INBOX']);setChangeThreshold(10);setCommitContent(undefined);setCommitBranch('*');setCommitAllExcept(false);setHandoffName('');setHandoffVariablesText('');setOutputRows([]);setIncludeFuture(true);setRequiresMailbox(false);instructionText.reset();setDraftSession(null);setDraftMessages([]);setNotice('');setDialogOpen(true);}}><Plus size={16}/> New automation</button><button type="button" className="automation-settings-button" aria-label="Automation settings" title="Automation settings" onClick={()=>setRetentionOpen(true)}><SettingsIcon size={16}/></button></header>
    {notice&&!dialogOpen&&<p role="status" className="panel-copy">{notice}</p>}
    <div className="automation-panes">
    <section className="automation-list-pane" aria-label="All automations">
    {savedPairWarnings.length>0&&<details className="automation-pair-warnings"><summary>Handoff warnings ({savedPairWarnings.length})</summary>{savedPairWarnings.map(message=><p key={message}>{message}</p>)}</details>}
    <div className="saved-prompt-list">{jobs.map(job=>{const legacy=job.kind!=='git'&&job.kind!=='shell'&&job.kind!=='notification'&&job.target!=='new';const ids=job.repositoryIds?.length?job.repositoryIds:[job.repositoryId];const names=job.includeFutureRepositories?'all projects':ids.map(id=>repositories.find(item=>item.id===id)?.displayName||id).join(', ');const label=job.trigger==='manual'?'Choose one project at run time':job.trigger==='interval'?`Runs in ${names}`:`Watches ${names}`;const dragItem=reorderCards.item(job.id);return <article key={job.id} {...dragItem} {...reorderCards.source(job.id,job.title)} className={`automation-definition-row ${dragItem.className || ''}`} data-automation-id={job.id} data-selected={selectedId===job.id} onContextMenu={event=>{event.preventDefault();setContext({id:job.id,x:event.clientX,y:event.clientY});}} onClick={event=>{if((event.target as HTMLElement).closest('button, input, label'))return;setSelectedAutomation(job.id);}} onKeyDown={event=>{if((event.target as HTMLElement).closest('button:not(.automation-row-select), input, label'))return;if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){event.preventDefault();const rect=event.currentTarget.getBoundingClientRect();setContext({id:job.id,x:rect.left+20,y:rect.top+20});}if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
        event.preventDefault();
        const index=jobs.indexOf(job);
        const next=event.key==='Home'?0:event.key==='End'?jobs.length-1:Math.max(0,Math.min(jobs.length-1,index+(event.key==='ArrowDown'?1:-1)));
        setSelectedAutomation(jobs[next].id);
        event.currentTarget.parentElement?.querySelector<HTMLElement>(`[data-automation-id="${CSS.escape(jobs[next].id)}"] .automation-row-select`)?.focus();
      }}}>
      <div><button type="button" className="automation-row-select" aria-label={`Select ${job.title}`} aria-pressed={selectedId===job.id} onClick={()=>setSelectedAutomation(job.id)}><strong>{job.title}</strong></button><small className={job.kind==='prompt'?`provider-name provider-${job.provider}`:'provider-name'}>{label} · {job.kind==='shell'?'Script':job.kind==='git'?'Git':job.kind==='notification'?'Notification':job.provider} · {job.conditions?.length?automationConditionSets(job).map(set=>set.map(condition=>condition==='commit'&&job.commitContent?commitRouteLabel[job.commitContent]:condition==='handoff'&&job.handoffName?`Handoff ${job.handoffName}`:conditionChoices.find(item=>item.value===condition)?.label||condition).join(' AND ')).join(' OR '):job.trigger==='interval'?`Every ${job.minutes} min`:job.trigger==='fileChange'?`Wait ${job.debounceSeconds||300} sec after changes`:job.trigger==='changeCount'?`${job.changeThreshold||10} changed lines · wait ${job.debounceSeconds||300} sec`:job.trigger==='commit'?`${job.commitAllExcept?'Commit on all except':'Commit on'} ${job.commitBranch}`:job.trigger==='ciPass'?`CI passes on ${job.commitAllExcept?'all except ':''}${job.commitBranch||'*'}`:job.trigger==='ciFail'?`CI fails on ${job.commitAllExcept?'all except ':''}${job.commitBranch||'*'}`:job.trigger==='handoff'?`Handoff ${job.handoffName}`:job.trigger==='afterIdle'?'After work completes':'Manual'}</small></div>
      <div className="saved-prompt-actions"><button type="button" title="Open log" aria-label={`Log for ${job.title}`} onClick={()=>{setDetailRun(undefined);setDetailJobId(job.id);}}><ScrollText size={15}/></button><button type="button" title="Edit automation" aria-label={`Edit ${job.title}`} onClick={()=>editJob(job)}><Pencil size={15}/></button>{!legacy&&<button className="automation-primary-action" type="button" title="Run once in one project" aria-label={`Run ${job.title} now`} onClick={()=>{setRuntimeJob(job);}}><Play size={15}/></button>}{conflictingJobs.has(job.id)&&<small className="config-error" role="status">Trigger conflict · Set priorities</small>}{job.state==='running'&&!executionRuns.some(run=>run.automationId===job.id)&&<button type="button" onClick={()=>trySave({...job,state:'error',errorUnread:true,lastResult:'Delivery state cleared for review. Check the destinations before running again.'})}>Clear pending</button>}{!legacy&&job.trigger!=='manual'&&<label><input type="checkbox" checked={job.enabled} onChange={event=>trySave({...job,enabled:event.target.checked,nextAt:event.target.checked?Date.now()+job.minutes*60_000:job.nextAt,ciSince:event.target.checked&&automationConditions(job).some(condition=>condition==='ciPass'||condition==='ciFail'||condition==='push'||condition==='pullRequest')?Date.now():job.ciSince,sawWorking:false})}/> Enabled</label>}<button type="button" aria-label={`Remove ${job.title}`} disabled={job.state==='running'} onClick={()=>{try{removePrompt(job.id);}catch(error){setNotice(String(error));}}}><Trash2 size={15}/></button></div>
      {job.state==='running'&&<small role="status">{executionRuns.some(run=>run.automationId===job.id)?`${executionRuns.filter(run=>run.automationId===job.id).length} active run(s)`:'Interrupted run · inspect log'}</small>}{(job.errorUnread===true||job.state==='error'&&job.errorUnread!==false)&&<small role="status" className="config-error">Error · Inspect for details</small>}
      <AutomationRunList job={job} repositories={repositories} revision={revision} onOpen={openGraphRun}/>
    </article>;})}</div>
    {!jobs.length&&<p className="panel-copy">No automations saved yet.</p>}
    </section>
    <section className="automation-graph-pane" aria-label="Automation topology">
      <header><h3>Project graph</h3>{repositories.length>0&&<Select label="Graph project" triggerContent={graphProject?undefined:<span>Select a project</span>} value={graphProject?.id||''}
        options={repositories.map(project=>({value:project.id,label:project.displayName}))} onChange={onProjectChange}/>}</header>
      <AutomationTopology key={initialRepositoryId||''} jobs={jobs} repositories={repositories}
        project={graphProject} selectedId={selectedId} accounts={graphAccounts}
        edit={openGraphEditor}/>
    </section>
    </div>
    {detailJobId&&jobs.find(item=>item.id===detailJobId)&&<Suspense fallback={<div className="automation-dialog-backdrop" role="status">Loading details…</div>}><AutomationLogDialog job={jobs.find(item=>item.id===detailJobId)!} repositories={repositories} initialRun={detailRun} onClose={()=>{setDetailJobId('');setDetailRun(undefined);}}/></Suspense>}
    {configurationOpen&&<AutomationConfigDialog initialRepositoryId={initialRepositoryId} repositories={localRepositories} profiles={profiles} onClose={()=>setConfigurationOpen(false)}/>}
    {retentionOpen&&<AutomationSettingsDialog repositoryIds={localRepositories.map(repo=>repo.id)} onClose={()=>setRetentionOpen(false)} onConfiguration={()=>{setRetentionOpen(false);setConfigurationOpen(true);}}/> }
    {context&&jobs.find(job=>job.id===context.id)&&<AutomationContextMenu {...context} job={jobs.find(job=>job.id===context.id)!} onClose={()=>setContext(null)} onAction={action=>{const job=jobs.find(job=>job.id===context.id)!;setContext(null);if(action==='edit')editJob(job);else if(action==='run')setRuntimeJob(job);else if(action==='log'){setDetailRun(undefined);setDetailJobId(job.id);}else if(action==='toggle')trySave({...job,enabled:!job.enabled});else{try{removePrompt(job.id);}catch(error){setNotice(String(error));}}}}/>}
    {runtimeJob&&<AutomationRunDialog initialRepositoryId={initialRepositoryId} job={runtimeJob} repositories={localRepositories} onClose={()=>setRuntimeJob(null)} onRun={(repositoryId,incoming,ci,branch,sha,conditions,inputValues,mail)=>{void runSavedPrompt(runtimeJob.id,true,repositoryId,incoming,ci,branch,sha,conditions,undefined,inputValues,mail).catch(error=>setNotice(String(error)));const run=currentAutomationRuns().filter(item=>item.automationId===runtimeJob.id&&item.repositoryId===repositoryId).at(-1);setDetailRun(run?{repositoryId,runId:run.id}:undefined);setDetailJobId(runtimeJob.id);setRuntimeJob(null);}}/>}
    {dialogOpen&&<div className="automation-dialog-backdrop automation-editor-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)setDialogOpen(false);}}><section className="automation-dialog automation-edit-dialog" role="dialog" aria-modal={editingCondition?undefined:true} aria-label={editingJob?'Edit automation':'New automation'} ref={node=>{editorRoot.current=node;if(node)node.inert=!!editingCondition;}} onKeyDown={event=>{if(event.altKey&&(event.key==='ArrowLeft'||event.key==='ArrowRight')){event.preventDefault();navigateEdit(event.key==='ArrowLeft'?-1:1);}if(event.key==='Escape'){event.stopPropagation();setDialogOpen(false);}}}><header>{editingJob&&<><button type="button" aria-label="Previous automation" title="Previous automation (Alt+Left); saves changes" disabled={!adjacentJob(-1)||generating} onClick={()=>navigateEdit(-1)}><ChevronLeft size={17}/></button><button type="button" aria-label="Next automation" title="Next automation (Alt+Right); saves changes" disabled={!adjacentJob(1)||generating} onClick={()=>navigateEdit(1)}><ChevronRight size={17}/></button></>}<h2>{editingJob?'Edit automation':'New automation'}</h2><input className="automation-header-name" aria-label="Automation name" value={name} onChange={event=>setName(event.target.value)} placeholder="Name this automation" maxLength={120}/><button type="button" aria-label={editingJob?'Close edit automation':'Close new automation'} onClick={()=>setDialogOpen(false)}><X size={17}/></button></header><div className="automation-dialog-content"><div className="saved-prompt-form">
      <div className="automation-type" role="group" aria-label="Automation type"><button type="button" className={kind==='prompt'?'active':''} aria-pressed={kind==='prompt'} onClick={()=>{setKind('prompt');setDraftSession(null);setDraftMessages([]);}}>Agent</button><button type="button" className={kind==='shell'?'active':''} aria-pressed={kind==='shell'} onClick={()=>{setKind('shell');setDraftSession(null);setDraftMessages([]);}}>Script</button><button type="button" className={kind==='notification'?'active':''} aria-pressed={kind==='notification'} onClick={()=>{setKind('notification');setDraftSession(null);setDraftMessages([]);}}>Notification</button></div>
      <div className="automation-conditions" data-editor-set="0" aria-label="Conditions"><strong>Conditions{otherSets.length?' · Set 1':''}</strong><div className="automation-condition-list">{conditions.map((condition,conditionIndex)=><span className={`automation-condition-chip ${editingCondition===condition?'active':''}`} data-condition={condition} key={condition}>{conditionIndex>0&&<small>AND</small>}<button type="button" className="automation-condition-edit" aria-label={`Edit ${conditionLabel(condition)}`} title={parameterConditions.includes(condition)?'Edit condition settings':'No additional settings'} onClick={()=>{if(parameterConditions.includes(condition))setEditingCondition(current=>current===condition?null:condition);}}>{conditionLabel(condition)}</button><button type="button" className="automation-condition-remove" aria-label={`Remove ${conditionLabel(condition)}`} onClick={()=>removeCondition(condition)}><X size={13}/></button></span>)}<Select label="Add condition" value="" onChange={value=>addCondition(value as Trigger)} triggerContent={<Plus size={16}/>} options={conditionChoices.filter(option=>(option.value!=='manual'||!otherSets.length)&&(conditionEmpty||conditionsCompatible(conditions,option.value)))} className="automation-condition-add" title="Add condition"/><button type="button" className="automation-add-set" disabled={allConditions.includes('manual')} onClick={()=>setOtherSets(current=>[...current,[]])}><Plus size={14}/> Add condition set (OR)</button></div></div>
      {otherSets.map((set,index)=><div className="automation-conditions automation-alternative-set" data-editor-set={index+1} style={{borderColor:`hsl(${(index+1)*67+200} 55% 55%)`,background:`hsl(${(index+1)*67+200} 55% 55% / .08)`}} key={index}><strong>OR · Set {index+2}</strong><div className="automation-condition-list">{set.map((condition,conditionIndex)=><span className="automation-condition-chip" data-condition={condition} key={condition}>{conditionIndex>0&&<small>AND</small>}<button type="button" className="automation-condition-edit" onClick={()=>{selectConditionSet(index+1);if(parameterConditions.includes(condition))setEditingCondition(condition);}}>{conditionLabel(condition)}</button><button type="button" aria-label={`Remove ${condition} from set ${index+2}`} onClick={()=>setOtherSets(current=>current.map((item,itemIndex)=>itemIndex===index?item.filter(value=>value!==condition):item))}><X size={13}/></button></span>)}<Select label={`Add condition to set ${index+2}`} value="" onChange={value=>setOtherSets(current=>current.map((item,itemIndex)=>itemIndex===index?[...item,value as Trigger]:item))} triggerContent={<Plus size={16}/>} options={conditionChoices.filter(option=>option.value!=='manual'&&(!set.length||conditionsCompatible(set,option.value)))} className="automation-condition-add"/></div><button type="button" aria-label={`Remove condition set ${index+2}`} onClick={()=>setOtherSets(current=>current.filter((_,itemIndex)=>itemIndex!==index))}><Trash2 size={14}/></button></div>)}
      {otherSets.length>0&&<p className="automation-sets-help">All conditions in a row must match (AND). Any row can trigger the automation (OR). Settings for the same condition are shared across rows.</p>}
      <div className="automation-rule-options"><label><input type="checkbox" checked={requiresMailbox||allConditions.includes('feedback')} disabled={allConditions.includes('feedback')} onChange={event=>setRequiresMailbox(event.target.checked)}/> Configured mailboxes only</label>{kind==='prompt'&&<label title="After an unexpected exit, continue once in the original provider session and worktree. Enable for agents that check for completed effects before acting."><input type="checkbox" checked={resumeInterrupted} onChange={event=>setResumeInterrupted(event.target.checked)}/> Resume after interruption</label>}</div><div className="automation-target-row">{!manualOnly&&<div className="automation-scope"><details className="automation-repositories"><summary><strong>{trigger==='interval'?'Run in projects':'Watch projects'}</strong><span className="automation-target-summary" title={selectedAll&&includeFuture?'All':targets.map(id=>localRepositories.find(item=>item.id===id)?.displayName||id).join(', ')}>{selectedAll&&includeFuture?'All':targets.map(id=>localRepositories.find(item=>item.id===id)?.displayName||id).join(', ')||'Choose projects'}</span><small>{targets.length} selected</small></summary><div className="automation-repository-choices"><label><input type="checkbox" aria-label="Select all projects" checked={selectedAll} ref={node=>{if(node)node.indeterminate=targets.length>0&&!selectedAll;}} onChange={event=>{setSelectedIds(event.target.checked?localRepositories.map(item=>item.id):[]);if(!event.target.checked)setIncludeFuture(false);}}/> Select all <small>({localRepositories.length})</small></label>{selectedAll&&<label><input type="checkbox" checked={includeFuture} onChange={event=>setIncludeFuture(event.target.checked)}/> Include future projects</label>}<div>{localRepositories.map(item=><label key={item.id}><input type="checkbox" checked={targets.includes(item.id)} onChange={event=>{setSelectedIds(event.target.checked?[...new Set([...targets,item.id])]:targets.filter(id=>id!==item.id));if(!event.target.checked)setIncludeFuture(false);}}/><span>{item.displayName}</span></label>)}</div>{!localRepositories.length&&<p className="panel-copy">Link a local project to use automation.</p>}<p className="automation-scope-note">{trigger==='interval'?'Runs once per project at each interval.':'Runs only where the event occurs.'}</p></div></details></div>}{!manualOnly&&(!allConditions.includes('feedback')||allConditions.some(condition=>['commit','ciPass','ciFail','push','pullRequest'].includes(condition)))&&<div className="automation-branch"><strong>Branch</strong><SuggestedTextInput label="Branch patterns" value={commitBranch} onChange={setCommitBranch} onChoose={value=>{setCommitAllExcept(value.startsWith('All except: '));setCommitBranch(value.replace(/^All except: /,''));}} names={branchSets} maxLength={500} showAllOnFocus/><label><input aria-label="All except" type="checkbox" checked={commitAllExcept} onChange={event=>setCommitAllExcept(event.target.checked)}/> All except</label></div>}</div>
      {kind!=='notification'&&<div className="automation-ai-feature"><button type="button" aria-label="Toggle draft" aria-pressed={showDraft} onClick={()=>setShowDraft(value=>!value)}><WandSparkles size={15}/> Draft with AI</button><small>Generating or revising a draft uses your selected agent’s usage quota.</small></div>}
      {kind==='notification'?<div className="automation-output automation-notification-editor"><div className="automation-field-heading"><strong>Notification message</strong><button type="button" title="Paste from clipboard" aria-label="Paste from clipboard" onClick={()=>void paste()}><ClipboardPaste size={16}/></button></div><textarea aria-label="Notification message" placeholder="Message to show when the condition is met" value={prompt} onChange={event=>promptText.input(event.target.value)} onKeyDown={promptText.keyDown} rows={5}/></div>:<div className={`automation-editor-grid ${showDraft?'':'automation-editor-solo'}`}>{showDraft&&<section className="automation-draft" aria-label="Draft with agent"><div className="automation-field-heading"><strong>Draft</strong><Select label="Draft agent" value={draftProvider} onChange={value=>{setDraftProvider(value as Provider);setDraftSession(null);setDraftMessages([]);}} options={providers.map(value=>({value,label:value==='codex'?'Codex':value==='copilot'?'Copilot':value==='claude'?'Claude':'Cursor'}))}/></div><Select label="Draft context project" value={draftRepositoryId} onChange={value=>{setDraftRepositoryId(value);setDraftSession(null);setDraftMessages([]);}} options={[{value:'',label:autoDraftRepository?`Auto: ${autoDraftRepository.displayName}`:'Auto: no available project'},...localRepositories.map(item=>({value:item.id,label:item.displayName}))]}/>{draftMessages.length>0&&<div className="automation-draft-history">{draftMessages.map((message,index)=><p key={index}><b>{message.role==='user'?'You':'Agent'}:</b> {message.text}</p>)}</div>}<textarea aria-label="Describe automation task" placeholder={draftSession?"Ask for a revision…":editingJob?"Describe how to change this automation…":"Describe the task you want to automate…"} value={instruction} onChange={event=>instructionText.input(event.target.value)} onKeyDown={event=>{if(instructionText.keyDown(event))return;if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();void generate();}}} rows={4}/><div className="automation-draft-actions"><button type="button" disabled={generating} onClick={()=>void generate()}><WandSparkles size={16}/>{draftSession?'Send':editingJob?'Draft changes':'Generate draft'}</button>{generating&&<button type="button" onClick={()=>void stopDraft()}><Square size={14}/> Stop</button>}</div></section>}<div className="automation-output"><div className="automation-field-heading"><strong>{kind==='shell'?'Script':'Agent prompt'}</strong>{kind==='prompt'&&<InfoPopover label="Agent automation permissions"><p>Agent automations can edit files, create Git branches and worktrees, commit changes, and access the network. Edit runs use the provider’s full-access mode, without interactive approval. Analyze-only jobs remain read-only.</p></InfoPopover>}{kind==='shell'&&<InfoPopover label="Script context help"><p>Email tools: <code>CERBERUS_EMAIL_TOOL</code> is the executable; pass <code>--cerberus-email</code> and JSON on stdin. <code>CERBERUS_EMAIL_MESSAGE</code> contains the triggering reference. <code>CERBERUS_EMAIL_ROOT_FOLDER</code> is the project’s email root. Actions: read, move, draft, note, send. See the Email documentation for examples.</p><p>Commands run in the triggered project. Use quoted Bash variables, for example <code>printf '%s\n' "$CERBERUS_BRANCH"</code>.</p><p><code>CERBERUS_PROJECT_ID</code>, <code>CERBERUS_PROJECT_NAME</code>, <code>CERBERUS_PROJECT_PATH</code>: selected project.<br/><code>CERBERUS_BRANCH</code>, <code>CERBERUS_COMMIT_SHA</code>: triggering branch and commit, or current checkout when unavailable.<br/><code>CERBERUS_AUTOMATION_ID</code>, <code>CERBERUS_AUTOMATION_NAME</code>, <code>CERBERUS_RUN_ID</code>, <code>CERBERUS_CONDITIONS</code>: run details (comma-separated conditions; “manual” for Run now).<br/><code>CERBERUS_CI_RUN_URL</code>, <code>CERBERUS_CI_CONCLUSION</code>: CI context, empty for other events.<br/><code>CERBERUS_HANDOFF_INPUT</code>, <code>CERBERUS_HANDOFF_NAME</code>: incoming payload and outgoing payload paths. NAME is uppercase with hyphens replaced by underscores.</p><p>Environment access: Bash <code>$CERBERUS_BRANCH</code>; PowerShell <code>$env:CERBERUS_BRANCH</code>; Python <code>os.environ["CERBERUS_BRANCH"]</code>; Node.js <code>process.env.CERBERUS_BRANCH</code>.</p><p>Event branches can differ from the current checkout. Variables pass context without changing the checkout.</p></InfoPopover>}{kind==='prompt'&&<Select label="Execution agent" value={provider} onChange={value=>setProvider(value as Provider)} options={providers.map(value=>({value,label:value==='codex'?'Codex':value==='copilot'?'Copilot':value==='claude'?'Claude':'Cursor'}))}/>}{kind==='prompt'&&provider==='codex'&&<span className="automation-model-controls">{capabilities.data?.runtime&&<InfoPopover label="Codex catalog source"><p>Models and execution use Codex {capabilities.data.runtime.version||'version unknown'}.</p><p>{capabilities.data.runtime.executable}</p><p>Automatic discovery chooses the newest installed runtime. Advanced settings can pin an executable. Model catalogs vary by runtime version and account.</p></InfoPopover>}<Select label="Model" value={effectiveModel} onChange={value=>{setModel(value);setReasoningEffort('');}} options={[{value:'',label:'Provider default'},...(provider==='codex'?(capabilities.data?.models||[]).map(item=>({value:item.model,label:item.displayName})):[])]}/>{model&&!effectiveModel&&<InfoPopover label="Saved model unavailable"><p>The saved model {model} is not listed for the configured accounts. Provider default is shown and will be used if you save.</p></InfoPopover>}{provider==='codex'&&effectiveModel&&<Select label="Reasoning" value={reasoningEffort} onChange={setReasoningEffort} options={[{value:'',label:`Default (${selectedModel?.defaultReasoningEffort||'model'})`},...(selectedModel?.supportedReasoningEfforts||[]).map(item=>({value:item.reasoningEffort,label:item.reasoningEffort}))]}/>}{(capabilities.error||capabilities.data?.modelsError||capabilities.data?.usageError||!executionProfileIds.length)&&<InfoPopover label="Codex model availability"><p>{!executionProfileIds.length?'Connect a ChatGPT account to load the Codex model catalog.':capabilities.error?`Model catalog refresh failed: ${capabilities.error}. Model choices could not be loaded from the configured Codex runtime. Use Refresh Codex models to retry.`:capabilities.data?.modelsError||capabilities.data?.usageError}</p></InfoPopover>}<button type="button" aria-label="Refresh Codex models" title="Refresh models available to the connected account" disabled={!executionProfileIds.length} onClick={()=>window.dispatchEvent(new Event('chatgpt-usage-refresh'))}><RefreshCw size={14}/></button></span>}<span><button type="button" title="Paste from clipboard" aria-label="Paste from clipboard" onClick={()=>void paste()}><ClipboardPaste size={16}/></button><CopyButton label="Copy output" value={prompt} disabled={!prompt} onError={error=>setNotice(`Could not copy: ${String(error)}`)}/></span></div>{kind==='shell'&&<ScriptRuntimeSelector source={prompt} value={scriptRuntime} onChange={setScriptRuntime} repositoryId={targets[0]||localRepositories[0]?.id}/>} {kind==='shell'?<ShellEditor language={effectiveRuntime.preset} value={prompt} onChange={promptText.input} onKeyDown={promptText.keyDown}/>:<textarea aria-label="Prompt to save" placeholder="Prompt to send" value={prompt} onChange={event=>promptText.input(event.target.value)} onKeyDown={promptText.keyDown} rows={5}/>}</div></div>}
      {notice&&<p role="status" className="panel-copy">{notice}</p>}
      <div className="automation-io">
        <AutomationInputEditor inputs={manualInputs} onChange={setManualInputs}/>
        <AutomationOutputs rows={outputRows} onChange={setOutputRows} names={knownNames}
          add={()=>{const id=++outputId.current;setOutputRows(rows=>[...rows,{id,kind:''}]);}}
          repositories={manualOnly?localRepositories:localRepositories.filter(repo=>targets.includes(repo.id))}
          generated={editorTarget?.side==='output'&&editorTarget.edge.output.kind==='handoff'&&editorTarget.edge.output.generated&&
          <small data-editor-output="generated" tabIndex={-1}>Generated {editorTarget.edge.output.name} · {editorTarget.edge.output.generated==='reviewed'?
              'Architecture review approval':'Architecture role: Review'}</small>}
          help={<InfoPopover label="Handoff help"><p>Handoffs trigger another automation in the same project. Enter <code>review</code> for normal emission or <code>(review)</code> for conditional emission.</p><p><strong>Agent:</strong> “Emit review only if issues are found; set the ready flag when review passes.”</p><p><strong>Script:</strong> write the payload only when needed to the path in <code>CERBERUS_HANDOFF_REVIEW</code>, using your language’s environment API. Leave the file absent to skip.</p><p>Flags use JSON: <code>{'{"variables":{"ready":true}}'}</code>. All flags required by the receiving automation must be true.</p><p>See <code>desktop/docs/handoffs.md</code> for commands, examples, and details.</p></InfoPopover>}/>
      </div>
    {emailPeers.length>0&&<fieldset className="automation-priorities"><legend>Trigger priority</legend><p>Priority 1 is highest. A tie allows matching rules at the same rank to run together.</p>{priorityRows.map((row,index)=><div className="automation-priority-row" key={row.id}><Select label={`Priority for ${row.title}`} value={String(ranks[index])} options={Array.from({length:Math.min(priorityRows.length,levels+1)},(_,level)=>({value:String(level+1),label:String(level+1)+(ranks.some((rank,i)=>rank===level+1&&i!==index)?' (tie)':'')}))} onChange={value=>{const updated=compactPriorities(ranks.map((rank,i)=>i===index?Number(value):rank));setEmailPriorities(Object.fromEntries(priorityRows.map((item,i)=>[item.id,updated[i]])));setConfirmedPriorityGroup(groupKey);}}/><span>{row.title}</span></div>)}{priorityError&&<button type="button" onClick={()=>setConfirmedPriorityGroup(groupKey)}>Confirm priorities</button>}</fieldset>}
    </div></div><footer>{invalidReason&&<p className="automation-validation-hint" role="status">{invalidReason}</p>}<button className="automation-primary-action" type="button" disabled={!!invalidReason} onClick={()=>save()}>{editingJob?'Update automation':'Save automation'}</button></footer></section>{editingCondition&&parameterConditions.includes(editingCondition)&&<div className="automation-condition-backdrop"><section className="automation-dialog automation-condition-dialog" role="dialog" aria-modal="true" aria-label={`Edit ${conditionChoices.find(item=>item.value===editingCondition)?.label||editingCondition}`} onKeyDown={event=>{if(event.key==='Escape'||(event.key==='Enter'&&!event.defaultPrevented&&!event.nativeEvent.isComposing)){event.preventDefault();event.stopPropagation();setEditingCondition(null);}if(event.key==='Tab'){const focusable=[...event.currentTarget.querySelectorAll<HTMLElement>('input, button:not([disabled])')];const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}><header><h2>{conditionChoices.find(item=>item.value===editingCondition)?.label||editingCondition}</h2></header><div className="automation-condition-content"><div className={`automation-condition-parameter${editingCondition==='handoff'?' automation-handoff-parameter':editingCondition==='feedback'?' automation-feedback-parameter':''}`}>{editingCondition==='commit'&&<label>Commit filter <Select label="Commit filter" value={commitContent||''} options={[{value:'',label:'All commits'},...Object.entries(commitRouteLabel).map(([value,label])=>({value,label}))]} onChange={value=>setCommitContent(value ? value as CommitRoute : undefined)}/></label>}{editingCondition==='feedback'&&<><label className="automation-email-recipient">Recipient address<input type="email" value={emailRecipient} onChange={event=>setEmailRecipient(event.target.value)}/></label><p>Leave blank for any recipient. Matches an exact address in To, Cc or available delivery headers.</p><FeedbackTriggerFolders repositories={localRepositories.filter(repo=>targets.includes(repo.id))} path={feedbackPath} legacyValue={feedbackFolder} onChange={path=>{setFeedbackPath(path);setFeedbackFolder('');}}/><p>One mailbox per project. Folder choices apply across selected projects; dimmed folders can be created everywhere. New arrivals and messages moved into this folder trigger once per automation. Mail already present when monitoring first connects is excluded. Drafts, Sent, internal notes and receipts cannot trigger automations.</p></>}{editingCondition==='handoff'&&<><label>Handoff name <HandoffNameInput label="Incoming handoff name" value={handoffName} onChange={setHandoffName} names={knownNames}/></label><label>Require flags to be true <input aria-label="Required handoff flags" value={handoffVariablesText} onChange={event=>setHandoffVariablesText(event.target.value)} placeholder="v, ready"/></label><p>Optional, comma-separated names. Every flag must be the boolean true in the handoff’s JSON variables object. Flags are boolean variables. Missing, false, or non-boolean values do not trigger a run. Names are case-sensitive.</p><code>{'{"variables":{"v":true,"ready":true},"details":"Context"}'}</code></>}{editingCondition==='interval'&&<label>Every <input aria-label="Interval minutes" type="number" min={1} max={10080} value={minutes} onChange={event=>setMinutes(Number(event.target.value))}/> minutes</label>}{editingCondition==='changeCount'&&<label>After <input aria-label="Changed lines threshold" type="number" min={1} max={1000000} value={changeThreshold} onChange={event=>setChangeThreshold(Number(event.target.value))}/> lines</label>}{editingCondition==='idleTime'&&<label>Idle time <input aria-label="Idle time minutes" type="number" min={1} max={1440} value={Math.round(debounceSeconds/60)} onChange={event=>setDebounceSeconds(Number(event.target.value)*60)}/> minutes</label>}</div></div><footer><button className="automation-primary-action" type="button" onClick={()=>setEditingCondition(null)}>Done</button></footer></section></div>}</div>}
  </section>;
}
