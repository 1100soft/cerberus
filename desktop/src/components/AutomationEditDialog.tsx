import { ChevronLeft, ChevronRight, ClipboardPaste, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { dialogDismissal } from './dialogDismissal';
import { AutomationInputEditor } from './AutomationInputs';
import { AutomationOutputs } from './AutomationOutputs';
import { FeedbackTriggerFolders } from './FeedbackTriggerFolders';
import { HandoffNameInput, SuggestedTextInput } from './HandoffNameInput';
import { InfoPopover } from './InfoPopover';
import { CopyButton } from './CopyButton';
import { ScriptRuntimeSelector } from './ScriptRuntimeSelector';
import { Select } from './Select';
import { ShellEditor } from './ShellCode';
import { commitRouteLabel, type CommitRoute } from '../lib/architectureWorkflow';
import { compactPriorities, triggerPriorityGroup, validEmailRecipient } from '../lib/emailPrecedence';
import type { Provider } from '../lib/conversationCache';
import { invoke } from '@tauri-apps/api/core';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api, inTauri } from '../lib/api';
import { resolveCerberusAutomationAccount, useCerberusAgent, type CerberusAccount } from '../lib/cerberusAgent';
import type { GraphEditorTarget } from '../lib/focusedAutomationGraph';
import type { OutputRow } from './AutomationOutputs';
import { automationConditions, automationConditionSets, conditionsCompatible, matchingConditionSets, handoffOutputsError, nativeDeliveryDefinitionError, localAutomationProjects, normalizeHandoffName, validConditionSets, validHandoffFlag, validHandoffName, validCommitBranchPatterns, emailRoles, emailRoleDefinitionError, nativeMailMoveDefinitionError } from '../lib/automationDefinition';
import { folderKey, folderPathLabel, mailboxFolderScope } from '../lib/feedbackFolders';
import { runtimeError, detectScriptRuntime, type ScriptRuntime } from '../lib/scriptRuntime';
import { inputDefinitionsError, unifyInput, type AutomationInput } from '../lib/automationInputs';
import { knownHandoffNames } from '../lib/handoffNames';
import { knownBranchSets, savePrompt, savedPrompts, subscribeSavedPrompts } from '../lib/savedPrompts';
import type { AutomationDraft, SavedPrompt, Trigger } from '../lib/automationTypes';
import type { AccountSettings } from '../lib/chatgptAccounts';
import type { ExternalIdentity, Settings } from '../lib/externalIdentities';
import { automationAccount } from '../lib/automationAccounts';
import { useChatgptCapabilities } from '../lib/chatgptCapabilities';
import { supportsHostedAutomation } from '../lib/repositories';
import { useUndoableText } from '../lib/useUndoableText';
import type { AgentProfile } from '../lib/agentChats';
import type { Identity, Repository } from '../types';

const providers:Provider[]=['codex','cursor','copilot','claude'];
const projectConditionChoices:{value:Trigger;label:string}[]=[{value:'feedback',label:'On email'},{value:'manual',label:'Manual'},{value:'interval',label:'Every interval'},{value:'fileChange',label:'On file change'},{value:'changeCount',label:'After changed lines'},{value:'commit',label:'On commit'},{value:'ciPass',label:'When CI passes'},{value:'ciFail',label:'When CI fails'},{value:'push',label:'On push'},{value:'pullRequest',label:'On pull request'},{value:'handoff',label:'Handoff'},{value:'idleTime',label:'Idle time'}];

const appConditionChoices:{value:Trigger;label:string}[]=[{value:'automationFailed',label:'Automation failed'}];

export function automationEditorConditions(scope:'app'|'project') {
  return scope==='app'?appConditionChoices:projectConditionChoices;
}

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

export type AutomationEditorRequest =
  | { kind: 'create'; draft?: AutomationDraft }
  | { kind: 'edit'; job: SavedPrompt; target?: GraphEditorTarget; origin?: HTMLElement | SVGElement };

type DialogProps = {
  scope: 'app' | 'project';
  request?: AutomationEditorRequest;
  repositories: Repository[];
  profiles: AgentProfile[];
  chatgptSettings: AccountSettings;
  external: { identities: ExternalIdentity[]; settings: Settings };
  identities: Identity[];
  onClose: (notice?: string) => void;
  onReturnFocus?: () => void;
};

export function AutomationEditDialog({scope,request,repositories,profiles,chatgptSettings,external,identities,onClose,onReturnFocus}:DialogProps) {
  const app = scope === 'app';
  const {account:appAccount}=useCerberusAgent();
  const conditionChoices=automationEditorConditions(scope);
  const [approval,setApproval]=useState<'required'|'unattended'>('required');
  const [confirmedApproval,setConfirmedApproval]=useState(false);
  const [selectedIds,setSelectedIds]=useState<string[]>([]);
  const [provider,setProvider]=useState<Provider>('codex');
  const [scriptRuntime,setScriptRuntime]=useState<ScriptRuntime>({preset:'auto'});
  const [appRuntime,setAppRuntime]=useState<ScriptRuntime>({preset:'bash'});
  useEffect(()=>{void api.scriptRuntimeSettings().then(setAppRuntime).catch(()=>{});},[]);
  const loadRuntimeDefault=()=>void api.scriptRuntimeSettings().then(setAppRuntime).catch(()=>{});
  const [deliveryMerge,setDeliveryMerge]=useState(false);
  const [kind,setKind]=useState<'prompt'|'shell'|'notification'|'delivery'>('prompt');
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
  const [retryCiInfrastructure,setRetryCiInfrastructure]=useState(false);
  const [editingCondition,setEditingCondition]=useState<Trigger|null>(null);
  const [model,setModel]=useState('');
  const [reasoningEffort,setReasoningEffort]=useState('');
  const [minutes,setMinutes]=useState(60);
  const [debounceSeconds,setDebounceSeconds]=useState(300);
  const [emailRecipient,setEmailRecipient]=useState('');
  const [emailState,setEmailState]=useState<SavedPrompt['emailState']>();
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
  const dialogOpen=!!request;
  const [editorTarget,setEditorTarget]=useState<GraphEditorTarget>();
  const editorOrigin=useRef<HTMLElement|SVGElement>();
  const editorRoot=useRef<HTMLElement|null>(null);
  const [editingJob,setEditingJob]=useState<SavedPrompt|null>(null);
  const [includeFuture,setIncludeFuture]=useState(false);
  const [requiresMailbox,setRequiresMailbox]=useState(false);
  const [nativeMailMove,setNativeMailMove]=useState(false);
  const [emailRole,setEmailRole]=useState<SavedPrompt["emailRole"]>();
  const previousCondition=useRef<Trigger|null>(null);
  useLayoutEffect(()=>{if(dialogOpen)editorRoot.current?.querySelector<HTMLElement>('.automation-type button')?.focus();},[dialogOpen]);
  // Focus after the DOM commit, even when WebKit is not rendering animation frames.
  useLayoutEffect(()=>{
    if(editingCondition){
      previousCondition.current=editingCondition;
      document.querySelector<HTMLElement>('.automation-condition-dialog input, .automation-condition-dialog footer button')?.focus();
    }else if(dialogOpen&&previousCondition.current){
      const condition=previousCondition.current;
      previousCondition.current=null;
      editorRoot.current?.querySelector<HTMLElement>(`[data-condition="${condition}"] .automation-condition-edit`)?.focus();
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
  },[app,dialogOpen,kind,provider,appAccount,chatgptSettings.defaultAccount]);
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
  const allJobs=useSyncExternalStore(subscribeSavedPrompts,savedPrompts);
  const jobs=useMemo(()=>allJobs.filter(job=>(job.scope||'project')===scope),[allJobs,scope]);
  const knownNames=useMemo(()=>knownHandoffNames(jobs),[jobs]);
  const branchSets=useMemo(()=>knownBranchSets(jobs,editingJob?.id),[jobs,editingJob?.id]);
  const draftOutputs=outputRows.flatMap(row=>row.kind==='handoff'?[row.name]:[]);
  const commitCount=outputRows.filter(row=>row.kind==='commit').length;
  const mayCommit=commitCount>0||kind==='delivery'&&deliveryMerge;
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
    outputsUnchanged?'':handoffOutputsError(kind==='delivery'?'git':kind,emitsHandoffs);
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
  const nativeError=kind==='delivery'?nativeDeliveryDefinitionError({kind:'git',gitAction:'deliver',deliveryMerge,handoffName:incomingName,emitsHandoffs},[conditions,...otherSets]):'';
  const mailPolicyError=emailRoleDefinitionError({emailRole:kind==='prompt'?emailRole:undefined,kind:kind==='delivery'?'git':kind,scope:app?'app':undefined,requiresMailbox:requiresMailbox||hasCondition('feedback'),inboxBatch:editingJob?.inboxBatch,handoffName:incomingName,emitsHandoffs,feedbackPath},[conditions,...otherSets])||
    nativeMailMoveDefinitionError({nativeMailMove:kind==='notification'&&nativeMailMove,kind:kind==='delivery'?'git':kind,scope:app?'app':undefined,emailRecipient,feedbackPath,emitsHandoffs,declaredOutputs:mailMoves.map(destination=>({kind:'mail-move',destination}))},[conditions,...otherSets]);
  const invalidReason=(app&&(conditions.length!==1||conditions[0]!=='automationFailed'||otherSets.length>0)?'Choose Automation failed.':
    app&&kind==='prompt'&&approval==='unattended'&&!confirmedApproval?'Confirm the risks of unattended corrections.':'')||emailError||mailPolicyError||
    (hasCondition('feedback')&&/[\r\n\0]/.test(feedbackFolder)?'Enter a valid email folder.':'')||
    inputDefinitionsError(manualInputs)||outputError||nativeError||
    (!validConditionSets([conditions,...otherSets],conditionSetsUnchanged)?'Add valid conditions to every set.':
      !app&&!manualOnly&&!targets.length?'Select at least one local project.':
      !name.trim()?'Name this automation.':
      kind!=='delivery'&&!prompt.trim()?(kind==='shell'?'Enter a script.':kind==='notification'?'Enter a notification message.':'Enter a prompt.'):
      !app&&!manualOnly&&!validCommitBranchPatterns(commitBranch)?'Enter valid branch patterns separated by commas.':
      hasCondition('handoff')&&!validHandoffName(incomingName)?'Enter a valid handoff name.':
      hasCondition('handoff')&&!validHandoffVariables?'Enter valid flag names separated by commas.':
      ciMissing.length?'Repository events and CI need a GitHub or Azure DevOps identity for each selected project.':
      !app&&!manualOnly&&missing.length?(provider==='copilot'?'Assign a GitHub account to every selected project for Copilot.':`Connect and assign a ${provider} account for every selected project.`):'');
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
    const base={...currentEditingJob,emailState:hasCondition('feedback')?emailState:undefined,nativeMailMove:kind==='notification'&&nativeMailMove?true:undefined,emailRole:!app&&kind==='prompt'&&(requiresMailbox||hasCondition('feedback'))?emailRole:undefined,gitAction:undefined,deliveryMerge:undefined,scope:app?'app' as const:undefined,approval:app&&kind==='prompt'?approval:undefined,resumeInterrupted:kind==='prompt'?resumeInterrupted:undefined,retryCiInfrastructure:!app&&conditions.length===1&&conditions[0]==='ciFail'&&!otherSets.length&&retryCiInfrastructure?true:undefined,commitContent:emailDraft.commitContent,requiresMailbox:requiresMailbox||hasCondition('feedback'),feedbackPath:hasCondition('feedback')?feedbackPath:undefined,feedbackFolder:hasCondition('feedback')&&feedbackPath===undefined?feedbackFolder.trim():undefined,feedbackSince:hasCondition('feedback')?((editingJob?.feedbackFolder||'')===feedbackFolder.trim()&&JSON.stringify(editingJob?.feedbackPath??(editingJob?.feedbackFolder?undefined:[]))===JSON.stringify(feedbackPath)?editingJob?.feedbackSince||Date.now():Date.now()):undefined,manualInputs,id:emailDraftId,emailRecipient:hasCondition('feedback')?emailRecipient.trim().toLowerCase()||undefined:undefined,emailPriority:currentEditingJob?.emailPriority,title:name.trim(),repositoryId:app||manualOnly?'':targets[0],repositoryIds:app||manualOnly?[]:targets,repositoryLabels:Object.fromEntries(localRepositories.filter(item=>!manualOnly&&targets.includes(item.id)).map(item=>[item.id,item.displayName])),includeFutureRepositories:!app&&(manualOnly||(includeFuture&&selectedAll)),runtimeTarget:!app&&manualOnly,provider,threadId:'',prompt:kind==='delivery'?'Deliver exact Review approval':prompt.trim(),trigger:[conditions,...otherSets].flat()[0]||trigger,conditions,conditionSets:otherSets.length?[conditions,...otherSets]:undefined,model:kind==='prompt'&&supportsModel?(effectiveModel||(!modelOptions&&model?model:undefined)):undefined,reasoningEffort:kind==='prompt'&&modelProvider==='codex'&&effectiveModel?reasoningEffort||undefined:undefined,minutes:duration,debounceSeconds:Math.max(1,Math.min(86400,Math.floor(debounceSeconds)||300)),changeThreshold:Math.max(1,Math.min(1000000,Math.floor(changeThreshold)||10)),commitBranch:manualOnly?'*':commitBranch.trim(),commitAllExcept:!manualOnly&&commitAllExcept,ciSince:githubTrigger&&editingJob?.trigger===trigger&&editingJob.commitBranch===commitBranch.trim()&&!!editingJob.commitAllExcept===commitAllExcept?editingJob.ciSince:githubTrigger?Date.now():undefined,handoffName:hasCondition('handoff')?incomingName:undefined,handoffVariables:hasCondition('handoff')?handoffVariables:undefined,emitsHandoffs,declaredOutputs:declaredOutputs.length?declaredOutputs:undefined,editor:editingJob?.editor||'vscode' as const,enabled:currentEditingJob?currentEditingJob.enabled:!manualOnly,nextAt:Date.now()+duration*60_000};
    const job:SavedPrompt=kind==='delivery'?{...base,kind:'git',gitAction:'deliver',deliveryMerge,architectureRole:undefined}:kind==='notification'?{...base,kind:'notification'}:kind==='shell'?{...base,kind:'shell',scriptRuntime,title:name.trim()}:{...base,kind:'prompt',target:'new',title:name.trim(),mode:editingJob?.kind==='prompt'?editingJob.mode||'edit':'edit',accountsByRepository:Object.fromEntries((app||manualOnly?[]:targets).filter(id=>routes[id]).map(id=>[id,routes[id]!]))};
    if(!trySave(job,emailPeers.length?Object.fromEntries(priorityRows.map((row,index)=>[row.id,ranks[index]])):undefined))return;
    const message=editingJob?'Automation updated.':'Automation saved.';
    if(keepOpen)setNotice(message);
    else {setEditingJob(null);resetActionTexts();onClose(message);}
    return true;
  };
  useLayoutEffect(()=>{
    if(!dialogOpen){
      const origin=editorOrigin.current;
      editorOrigin.current=undefined;
      if(origin?.isConnected)origin.focus({preventScroll:true});
      else if(origin)onReturnFocus?.();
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
  },[dialogOpen,editingJob,editorTarget,onReturnFocus]);

  const editJob=(job:SavedPrompt,target?:GraphEditorTarget,origin?:HTMLElement|SVGElement)=>{
    setEditorTarget(target);
    setApproval(job.approval||'required');setConfirmedApproval(job.approval==='unattended');
    if(origin)editorOrigin.current=origin;
    loadRuntimeDefault();
    setScriptRuntime(job.scriptRuntime||{preset:job.kind==='shell'||job.kind==='git'?'bash':'auto'});
    setEmailRecipient(job.emailRecipient||'');setEmailState(job.emailState);setEmailPriorities({});setConfirmedPriorityGroup('');
    setEditingJob(job);setManualInputs((job.manualInputs||[]).map(unifyInput));
    setOtherSets(automationConditionSets(job).slice(1));
    setName(job.title);
    setDeliveryMerge(job.deliveryMerge===true);
    setKind(job.gitAction==='deliver'?'delivery':job.kind==='notification'?'notification':job.kind==='shell'||job.kind==='git'?'shell':'prompt');
    setProvider(job.provider);
    setResumeInterrupted(job.resumeInterrupted??job.mode==='analyze');
    setRetryCiInfrastructure(job.retryCiInfrastructure===true);
    setSelectedIds(job.includeFutureRepositories&&job.trigger!=='manual'?localRepositories.map(item=>item.id):job.repositoryIds?.length?job.repositoryIds:job.repositoryId?[job.repositoryId]:[]);
    setIncludeFuture(!!job.includeFutureRepositories&&job.trigger!=='manual');setRequiresMailbox(!!job.requiresMailbox);setEmailRole(job.emailRole);setNativeMailMove(!!job.nativeMailMove);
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
    setNotice(job.gitAction==='deliver'&&!job.emitsHandoffs?.includes('(delivery-fallback)')?'Add the conditional delivery-fallback output to repair this definition.':job.gitAction==='deliver'?'':job.kind==='git'?'This older Git action will be saved as a Script automation.':job.trigger==='afterIdle'?'This older trigger no longer runs automatically. Choose an interval or save it as manual.':job.target!=='new'&&job.kind!=='shell'&&job.kind!=='notification'?'This older conversation target will be saved as a new in-app conversation.':'');
  };
  const editIndex=jobs.findIndex(job=>job.id===editingJob?.id);
  const adjacentJob=(offset:number)=>editIndex>=0&&jobs.length>1?jobs[(editIndex+offset+jobs.length)%jobs.length]:undefined;
  const navigateEdit=(offset:number)=>{const next=adjacentJob(offset);if(!next||editingCondition)return;if(save(true))editJob(next);};

  useLayoutEffect(()=>{
    if(!request)return;
    if(request.kind==='edit')editJob(request.job,request.target,request.origin);
    else {
      const draft=request.draft;
      setEditorTarget(undefined);
      if(!draft){
        setApproval('required');
        setConfirmedApproval(false);
        loadRuntimeDefault();
      }
      setEditingJob(null);
      setResumeInterrupted(false);
      setRetryCiInfrastructure(false);
      setNewEmailId(crypto.randomUUID());
      setEmailRecipient('');setEmailState(undefined);setEmailRole(undefined);setNativeMailMove(false);
      setEmailPriorities({});
      setConfirmedPriorityGroup('');
      setScriptRuntime({preset:'auto'});
      setManualInputs([]);
      setKind('prompt');setDeliveryMerge(false);
      setName(draft?.title||'');
      setSelectedIds(localRepositories.map(item=>item.id));
      setProvider(draft?.provider||(draft?'codex':app?(appAccount?.provider as Provider)||'codex':'codex'));
      resetActionTexts(draft?.prompt);
      setTrigger('manual');
      setMoreConditions([]);
      setConditionEmpty(true);
      setOtherSets([]);
      setEditingCondition(null);
      setModel('');
      setReasoningEffort('');
      setMinutes(60);
      setDebounceSeconds(300);
      setFeedbackFolder('');
      setFeedbackPath([mailboxFolderScope,'INBOX']);
      setChangeThreshold(10);
      setCommitContent(undefined);
      setCommitBranch('*');
      setCommitAllExcept(false);
      setHandoffName('');
      setHandoffVariablesText('');
      setOutputRows([]);
      setIncludeFuture(true);
      setRequiresMailbox(false);
      setNotice('');
    }
    // A request initializes the draft once. Catalog and definition refreshes
    // must not overwrite edits while this request is open.
  },[request]);

  if(!dialogOpen)return null;
  const dismissal=dialogDismissal(()=>onClose(notice));
  return <div className="automation-dialog-backdrop automation-editor-backdrop" onMouseDown={dismissal.onBackdropMouseDown}><section className="automation-dialog automation-edit-dialog" role="dialog" aria-modal={editingCondition?undefined:true} aria-label={editingJob?'Edit automation':'New automation'} ref={node=>{editorRoot.current=node;if(node)node.inert=!!editingCondition;}} onKeyDown={event=>{if(event.altKey&&(event.key==='ArrowLeft'||event.key==='ArrowRight')){event.preventDefault();navigateEdit(event.key==='ArrowLeft'?-1:1);}dismissal.onEscape(event);}}><header>{editingJob&&<><button type="button" aria-label="Previous automation" title="Previous automation (Alt+Left); saves changes" disabled={!adjacentJob(-1)} onClick={()=>navigateEdit(-1)}><ChevronLeft size={17}/></button><button type="button" aria-label="Next automation" title="Next automation (Alt+Right); saves changes" disabled={!adjacentJob(1)} onClick={()=>navigateEdit(1)}><ChevronRight size={17}/></button></>}<h2>{editingJob?'Edit automation':'New automation'}</h2><input className="automation-header-name" aria-label="Automation name" value={name} onChange={event=>setName(event.target.value)} placeholder="Name this automation" maxLength={120}/><button type="button" aria-label={editingJob?'Close edit automation':'Close new automation'} onClick={()=>onClose(notice)}><X size={17}/></button></header><div className="automation-dialog-content"><div className="saved-prompt-form">
      <div className="automation-type" role="group" aria-label="Automation type"><button type="button" className={kind==='prompt'?'active':''} aria-pressed={kind==='prompt'} onClick={()=>{setKind('prompt');}}>Agent</button><button type="button" className={kind==='shell'?'active':''} aria-pressed={kind==='shell'} onClick={()=>{setKind('shell');}}>Script</button><button type="button" className={kind==='notification'?'active':''} aria-pressed={kind==='notification'} onClick={()=>{setKind('notification');}}>Notification</button>{!app&&<button type="button" className={kind==='delivery'?'active':''} aria-pressed={kind==='delivery'} onClick={()=>{setKind('delivery');setOutputRows(rows=>rows.some(row=>row.kind==='handoff'&&row.name==='(delivery-fallback)')?rows:[...rows,{id:++outputId.current,kind:'handoff',name:'(delivery-fallback)'}]);}}>Delivery</button>}</div>
      <div className="automation-conditions" data-editor-set="0" aria-label="Conditions"><strong>Conditions{otherSets.length?' · Set 1':''}</strong><div className="automation-condition-list">{conditions.map((condition,conditionIndex)=><span className={`automation-condition-chip ${editingCondition===condition?'active':''}`} data-condition={condition} key={condition}>{conditionIndex>0&&<small>AND</small>}<button type="button" className="automation-condition-edit" aria-label={`Edit ${conditionLabel(condition)}`} title={parameterConditions.includes(condition)?'Edit condition settings':'No additional settings'} onClick={()=>{if(parameterConditions.includes(condition))setEditingCondition(current=>current===condition?null:condition);}}>{conditionLabel(condition)}</button><button type="button" className="automation-condition-remove" aria-label={`Remove ${conditionLabel(condition)}`} onClick={()=>removeCondition(condition)}><X size={13}/></button></span>)}<Select label="Add condition" value="" onChange={value=>addCondition(value as Trigger)} triggerContent={<Plus size={16}/>} options={conditionChoices.filter(option=>(!app||conditionEmpty)&&(option.value!=='manual'||!otherSets.length)&&(conditionEmpty||conditionsCompatible(conditions,option.value)))} className="automation-condition-add" title="Add condition"/><button type="button" className="automation-add-set" disabled={app||allConditions.includes('manual')} onClick={()=>setOtherSets(current=>[...current,[]])}><Plus size={14}/> Add condition set (OR)</button></div></div>
      {otherSets.map((set,index)=><div className="automation-conditions automation-alternative-set" data-editor-set={index+1} style={{borderColor:`hsl(${(index+1)*67+200} 55% 55%)`,background:`hsl(${(index+1)*67+200} 55% 55% / .08)`}} key={index}><strong>OR · Set {index+2}</strong><div className="automation-condition-list">{set.map((condition,conditionIndex)=><span className="automation-condition-chip" data-condition={condition} key={condition}>{conditionIndex>0&&<small>AND</small>}<button type="button" className="automation-condition-edit" onClick={()=>{selectConditionSet(index+1);if(parameterConditions.includes(condition))setEditingCondition(condition);}}>{conditionLabel(condition)}</button><button type="button" aria-label={`Remove ${condition} from set ${index+2}`} onClick={()=>setOtherSets(current=>current.map((item,itemIndex)=>itemIndex===index?item.filter(value=>value!==condition):item))}><X size={13}/></button></span>)}<Select label={`Add condition to set ${index+2}`} value="" onChange={value=>setOtherSets(current=>current.map((item,itemIndex)=>itemIndex===index?[...item,value as Trigger]:item))} triggerContent={<Plus size={16}/>} options={conditionChoices.filter(option=>option.value!=='manual'&&(!set.length||conditionsCompatible(set,option.value)))} className="automation-condition-add"/></div><button type="button" aria-label={`Remove condition set ${index+2}`} onClick={()=>setOtherSets(current=>current.filter((_,itemIndex)=>itemIndex!==index))}><Trash2 size={14}/></button></div>)}
      {otherSets.length>0&&<p className="automation-sets-help">All conditions in a row must match (AND). Any row can trigger the automation (OR). Settings for the same condition are shared across rows.</p>}
      {app?(kind==='prompt'&&<div className="automation-rule-options"><Select label="Correction approval" value={approval} options={[{value:'required',label:'Require approval'},{value:'unattended',label:'Apply and retry unattended'}]} onChange={value=>{setApproval(value==='unattended'?'unattended':'required');setConfirmedApproval(false);}}/>{approval==='unattended'&&<label><input type="checkbox" checked={confirmedApproval} onChange={event=>setConfirmedApproval(event.target.checked)}/> I understand this can replace scripts or prompts and repeat external actions.</label>}</div>):<><div className="automation-rule-options"><label><input type="checkbox" checked={requiresMailbox||allConditions.includes('feedback')} disabled={allConditions.includes('feedback')} onChange={event=>setRequiresMailbox(event.target.checked)}/> Configured mailboxes only</label>{kind==='prompt'&&(requiresMailbox||allConditions.includes('feedback'))&&<Select label="Email role" value={emailRole||''} options={[{value:'',label:'Existing tool permissions'},...emailRoles.map(value=>({value,label:value[0].toUpperCase()+value.slice(1)}))]} onChange={value=>setEmailRole(value as SavedPrompt["emailRole"]||undefined)}/>} {kind==='prompt'&&<label title="After an unexpected exit, continue once in the original provider session and worktree. Enable for agents that check for completed effects before acting."><input type="checkbox" checked={resumeInterrupted} onChange={event=>setResumeInterrupted(event.target.checked)}/> Resume after interruption</label>}</div><div className="automation-target-row">{!manualOnly&&<div className="automation-scope"><details className="automation-repositories"><summary><strong>{trigger==='interval'?'Run in projects':'Watch projects'}</strong><span className="automation-target-summary" title={selectedAll&&includeFuture?'All':targets.map(id=>localRepositories.find(item=>item.id===id)?.displayName||id).join(', ')}>{selectedAll&&includeFuture?'All':targets.map(id=>localRepositories.find(item=>item.id===id)?.displayName||id).join(', ')||'Choose projects'}</span><small>{targets.length} selected</small></summary><div className="automation-repository-choices"><label><input type="checkbox" aria-label="Select all projects" checked={selectedAll} ref={node=>{if(node)node.indeterminate=targets.length>0&&!selectedAll;}} onChange={event=>{setSelectedIds(event.target.checked?localRepositories.map(item=>item.id):[]);if(!event.target.checked)setIncludeFuture(false);}}/> Select all <small>({localRepositories.length})</small></label>{selectedAll&&<label><input type="checkbox" checked={includeFuture} onChange={event=>setIncludeFuture(event.target.checked)}/> Include future projects</label>}<div>{localRepositories.map(item=><label key={item.id}><input type="checkbox" checked={targets.includes(item.id)} onChange={event=>{setSelectedIds(event.target.checked?[...new Set([...targets,item.id])]:targets.filter(id=>id!==item.id));if(!event.target.checked)setIncludeFuture(false);}}/><span>{item.displayName}</span></label>)}</div>{!localRepositories.length&&<p className="panel-copy">Link a local project to use automation.</p>}<p className="automation-scope-note">{trigger==='interval'?'Runs once per project at each interval.':'Runs only where the event occurs.'}</p></div></details></div>}{!manualOnly&&(!allConditions.includes('feedback')||allConditions.some(condition=>['commit','ciPass','ciFail','push','pullRequest'].includes(condition)))&&<div className="automation-branch"><strong>Branch</strong><SuggestedTextInput label="Branch patterns" value={commitBranch} onChange={setCommitBranch} onChoose={value=>{setCommitAllExcept(value.startsWith('All except: '));setCommitBranch(value.replace(/^All except: /,''));}} names={branchSets} maxLength={500} showAllOnFocus/><label><input aria-label="All except" type="checkbox" checked={commitAllExcept} onChange={event=>setCommitAllExcept(event.target.checked)}/> All except</label></div>}</div></>}
      {!app&&conditions.length===1&&conditions[0]==='ciFail'&&!otherSets.length&&<div className="automation-rule-options"><label title="Allow one GitHub Actions rerun when the first attempt fails at startup."><input type="checkbox" checked={retryCiInfrastructure} onChange={event=>setRetryCiInfrastructure(event.target.checked)}/> Retry CI startup failures once</label></div>}
      {kind==='delivery'?<div><p>Deliver the exact approved commit to its verified destination. Configure a conditional delivery-fallback handoff for cases requiring agent judgment.</p><label><input type="checkbox" checked={deliveryMerge} onChange={event=>setDeliveryMerge(event.target.checked)}/> Prepare a merge candidate for Review when histories diverge</label></div>:kind==='notification'?<div className="automation-output automation-notification-editor">{!app&&hasCondition('feedback')&&<label><input type="checkbox" checked={nativeMailMove} onChange={event=>setNativeMailMove(event.target.checked)}/> Move mail to the configured output folder before notifying</label>}<div className="automation-field-heading"><strong>Notification message</strong><button type="button" title="Paste from clipboard" aria-label="Paste from clipboard" onClick={()=>void paste()}><ClipboardPaste size={16}/></button></div><textarea aria-label="Notification message" placeholder="Message to show when the condition is met" value={prompt} onChange={event=>promptText.input(event.target.value)} onKeyDown={promptText.keyDown} rows={5}/></div>:<div className="automation-editor-grid automation-editor-solo"><div className="automation-output"><div className="automation-field-heading"><strong>{kind==='shell'?'Script':'Agent prompt'}</strong>{kind==='prompt'&&!app&&<InfoPopover label="Agent automation permissions"><p>Agent automations can edit files, create Git branches and worktrees, commit changes, and access the network. Edit runs use the provider’s full-access mode, without interactive approval. Analyze-only jobs remain read-only.</p></InfoPopover>}{kind==='shell'&&<InfoPopover label="Script context help"><p>Email tools: <code>CERBERUS_EMAIL_TOOL</code> is the executable; pass <code>--cerberus-email</code> and JSON on stdin. <code>CERBERUS_EMAIL_MESSAGE</code> contains the triggering reference. <code>CERBERUS_EMAIL_ROOT_FOLDER</code> is the project’s email root. Actions: read, move, draft, note, send. See the Email documentation for examples.</p>{app?<p>App scripts run outside project checkouts. Read <code>CERBERUS_FAILED_LOG</code> for the failed action and diagnostic, or use <code>CERBERUS_FAILED_AUTOMATION_ID</code>, <code>CERBERUS_FAILED_RUN_ID</code>, and <code>CERBERUS_FAILED_PROJECT_ID</code>.</p>:<p>Commands run in the triggered project. Use quoted Bash variables, for example <code>printf '%s\n' "$CERBERUS_BRANCH"</code>.</p>}<p><code>CERBERUS_PROJECT_ID</code>, <code>CERBERUS_PROJECT_NAME</code>, <code>CERBERUS_PROJECT_PATH</code>: selected project.<br/><code>CERBERUS_BRANCH</code>, <code>CERBERUS_COMMIT_SHA</code>: triggering branch and commit, or current checkout when unavailable.<br/><code>CERBERUS_AUTOMATION_ID</code>, <code>CERBERUS_AUTOMATION_NAME</code>, <code>CERBERUS_RUN_ID</code>, <code>CERBERUS_CONDITIONS</code>: run details (comma-separated conditions; “manual” for Run now).<br/><code>CERBERUS_CI_RUN_URL</code>, <code>CERBERUS_CI_CONCLUSION</code>: CI context, empty for other events.<br/><code>CERBERUS_HANDOFF_INPUT</code>, <code>CERBERUS_HANDOFF_NAME</code>: incoming payload and outgoing payload paths. NAME is uppercase with hyphens replaced by underscores.</p><p>Environment access: Bash <code>$CERBERUS_BRANCH</code>; PowerShell <code>$env:CERBERUS_BRANCH</code>; Python <code>os.environ["CERBERUS_BRANCH"]</code>; Node.js <code>process.env.CERBERUS_BRANCH</code>.</p><p>Event branches can differ from the current checkout. Variables pass context without changing the checkout.</p></InfoPopover>}{kind==='prompt'&&<Select label="Execution agent" value={provider} onChange={value=>{setProvider(value as Provider);setModel('');setReasoningEffort('');}} options={providers.map(value=>({value,label:value==='codex'?'Codex':value==='copilot'?'Copilot':value==='claude'?'Claude':'Cursor'}))}/>}{kind==='prompt'&&supportsModel&&<span className="automation-model-controls">{capabilities.data?.runtime&&<InfoPopover label="Codex catalog source"><p>Models and execution use Codex {capabilities.data.runtime.version||'version unknown'}.</p><p>{capabilities.data.runtime.executable}</p><p>Automatic discovery chooses the newest installed runtime. Advanced settings can pin an executable. Model catalogs vary by runtime version and account.</p></InfoPopover>}<Select label="Model" value={effectiveModel||(!modelOptions?model:'')} onChange={value=>{setModel(value);setReasoningEffort('');}} options={[{value:'',label:'Provider default'},...(!modelOptions&&model?[{value:model,label:model}]:[]),...(modelOptions||[]).map(item=>({value:item.model,label:item.displayName}))]}/>{model&&modelOptions&&!effectiveModel&&<InfoPopover label="Saved model unavailable"><p>The saved model {model} is not listed for the configured accounts. Provider default is shown and will be used if you save.</p></InfoPopover>}{modelProvider==='codex'&&effectiveModel&&<Select label="Reasoning" value={reasoningEffort} onChange={setReasoningEffort} options={[{value:'',label:`Default (${selectedModel?.defaultReasoningEffort||'model'})`},...(selectedModel?.supportedReasoningEfforts||[]).map(item=>({value:item.reasoningEffort,label:item.reasoningEffort}))]}/>}{modelProvider==='codex'&&(capabilities.error||capabilities.data?.modelsError||capabilities.data?.usageError||!executionProfileIds.length)&&<InfoPopover label="Codex model availability"><p>{!executionProfileIds.length?'Connect a ChatGPT account to load the Codex model catalog.':capabilities.error?`Model catalog refresh failed: ${capabilities.error}. Model choices could not be loaded from the configured Codex runtime. Use Refresh Codex models to retry.`:capabilities.data?.modelsError||capabilities.data?.usageError}</p></InfoPopover>}{modelProvider==='cursor'&&cursorCatalog?.error&&<InfoPopover label="Cursor model availability"><p>{cursorCatalog.error}</p></InfoPopover>}{modelProvider==='codex'&&<button type="button" aria-label="Refresh Codex models" title="Refresh models available to the connected account" disabled={!executionProfileIds.length} onClick={()=>window.dispatchEvent(new Event('chatgpt-usage-refresh'))}><RefreshCw size={14}/></button>}</span>}<span><button type="button" title="Paste from clipboard" aria-label="Paste from clipboard" onClick={()=>void paste()}><ClipboardPaste size={16}/></button><CopyButton label="Copy output" value={prompt} disabled={!prompt} onError={error=>setNotice(`Could not copy: ${String(error)}`)}/></span></div>{kind==='shell'&&<ScriptRuntimeSelector source={prompt} value={scriptRuntime} onChange={setScriptRuntime} repositoryId={app?undefined:targets[0]||localRepositories[0]?.id}/>} {kind==='shell'?<ShellEditor language={effectiveRuntime.preset} value={prompt} onChange={promptText.input} onKeyDown={promptText.keyDown}/>:<textarea aria-label="Prompt to save" placeholder="Prompt to send" value={prompt} onChange={event=>promptText.input(event.target.value)} onKeyDown={promptText.keyDown} rows={5}/>}</div></div>}
      {notice&&<p role="status" className="panel-copy">{notice}</p>}
      <div className="automation-io">
        <AutomationInputEditor inputs={manualInputs} onChange={setManualInputs}/>
        <AutomationOutputs rows={outputRows} onChange={setOutputRows} names={knownNames}
          add={()=>{const id=++outputId.current;setOutputRows(rows=>[...rows,{id,kind:''}]);}}
          repositories={manualOnly?localRepositories:localRepositories.filter(repo=>targets.includes(repo.id))}
          generated={editorTarget?.side==='output'&&editorTarget.edge.output.kind==='handoff'&&editorTarget.edge.output.generated&&
          <small data-editor-output="generated" tabIndex={-1}>Generated {editorTarget.edge.output.name} · {editorTarget.edge.output.generated==='reviewed'?
              'Conditional architecture maintenance':'Architecture workflow'}</small>}
          help={<InfoPopover label="Handoff help"><p>Handoffs trigger another automation in the same project. Enter <code>review</code> for normal emission or <code>(review)</code> for conditional emission.</p><p><strong>Agent:</strong> “Emit review only if issues are found; set the ready flag when review passes.”</p><p><strong>Script:</strong> write the payload only when needed to the path in <code>CERBERUS_HANDOFF_REVIEW</code>, using your language’s environment API. Leave the file absent to skip.</p><p>Flags use JSON: <code>{'{"variables":{"ready":true}}'}</code>. All flags required by the receiving automation must be true.</p><p>See <code>desktop/docs/handoffs.md</code> for commands, examples, and details.</p></InfoPopover>}/>
      </div>
    {emailPeers.length>0&&<fieldset className="automation-priorities"><legend>Trigger priority</legend><p>Priority 1 is highest. A tie allows matching rules at the same rank to run together.</p>{priorityRows.map((row,index)=><div className="automation-priority-row" key={row.id}><Select label={`Priority for ${row.title}`} value={String(ranks[index])} options={Array.from({length:Math.min(priorityRows.length,levels+1)},(_,level)=>({value:String(level+1),label:String(level+1)+(ranks.some((rank,i)=>rank===level+1&&i!==index)?' (tie)':'')}))} onChange={value=>{const updated=compactPriorities(ranks.map((rank,i)=>i===index?Number(value):rank));setEmailPriorities(Object.fromEntries(priorityRows.map((item,i)=>[item.id,updated[i]])));setConfirmedPriorityGroup(groupKey);}}/><span>{row.title}</span></div>)}{priorityError&&<button type="button" onClick={()=>setConfirmedPriorityGroup(groupKey)}>Confirm priorities</button>}</fieldset>}
    </div></div><footer>{invalidReason&&<p className="automation-validation-hint" role="status">{invalidReason}</p>}<button className="automation-primary-action" type="button" disabled={!!invalidReason} onClick={()=>save()}>{editingJob?'Update automation':'Save automation'}</button></footer></section>{editingCondition&&parameterConditions.includes(editingCondition)&&<div className="automation-condition-backdrop"><section className="automation-dialog automation-condition-dialog" role="dialog" aria-modal="true" aria-label={`Edit ${conditionChoices.find(item=>item.value===editingCondition)?.label||editingCondition}`} onKeyDown={event=>{if(event.key==='Escape'||(event.key==='Enter'&&!event.defaultPrevented&&!event.nativeEvent.isComposing)){event.preventDefault();event.stopPropagation();setEditingCondition(null);}if(event.key==='Tab'){const focusable=[...event.currentTarget.querySelectorAll<HTMLElement>('input, button:not([disabled])')];const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus();}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}}}}><header><h2>{conditionChoices.find(item=>item.value===editingCondition)?.label||editingCondition}</h2></header><div className="automation-condition-content"><div className={`automation-condition-parameter${editingCondition==='handoff'?' automation-handoff-parameter':editingCondition==='feedback'?' automation-feedback-parameter':''}`}>{editingCondition==='commit'&&<label>Commit filter <Select label="Commit filter" value={commitContent||''} options={[{value:'',label:'All commits'},...Object.entries(commitRouteLabel).map(([value,label])=>({value,label}))]} onChange={value=>setCommitContent(value ? value as CommitRoute : undefined)}/></label>}{editingCondition==='feedback'&&<><label className="automation-email-recipient">Recipient address<input type="email" value={emailRecipient} onChange={event=>setEmailRecipient(event.target.value)}/></label><p>Leave blank for any recipient. Matches an exact address in the claimed To, Cc or delivery headers. Recipient matching alone does not authenticate the sender.</p><Select label="Message state" value={emailState||''} options={[{value:'',label:'Any state'},{value:'read',label:'Read'},{value:'unread',label:'Unread'},{value:'starred',label:'Starred'},{value:'unstarred',label:'Unstarred'}]} onChange={value=>setEmailState(value as SavedPrompt['emailState']||undefined)}/><FeedbackTriggerFolders repositories={localRepositories.filter(repo=>targets.includes(repo.id))} path={feedbackPath} legacyValue={feedbackFolder} onChange={path=>{setFeedbackPath(path);setFeedbackFolder('');}}/><p>One mailbox per project. Folder choices apply across selected projects; dimmed folders can be created everywhere. New arrivals and messages moved into this folder trigger once per automation. Mail already present when monitoring first connects is excluded. Drafts, Sent, internal notes and receipts cannot trigger automations.</p></>}{editingCondition==='handoff'&&<><label>Handoff name <HandoffNameInput label="Incoming handoff name" value={handoffName} onChange={setHandoffName} names={knownNames}/></label><label>Require flags to be true <input aria-label="Required handoff flags" value={handoffVariablesText} onChange={event=>setHandoffVariablesText(event.target.value)} placeholder="v, ready"/></label><p>Optional, comma-separated names. Every flag must be the boolean true in the handoff’s JSON variables object. Flags are boolean variables. Missing, false, or non-boolean values do not trigger a run. Names are case-sensitive.</p><code>{'{"variables":{"v":true,"ready":true},"details":"Context"}'}</code></>}{editingCondition==='interval'&&<label>Every <input aria-label="Interval minutes" type="number" min={1} max={10080} value={minutes} onChange={event=>setMinutes(Number(event.target.value))}/> minutes</label>}{editingCondition==='changeCount'&&<label>After <input aria-label="Changed lines threshold" type="number" min={1} max={1000000} value={changeThreshold} onChange={event=>setChangeThreshold(Number(event.target.value))}/> lines</label>}{editingCondition==='idleTime'&&<label>Idle time <input aria-label="Idle time minutes" type="number" min={1} max={1440} value={Math.round(debounceSeconds/60)} onChange={event=>setDebounceSeconds(Number(event.target.value)*60)}/> minutes</label>}</div></div><footer><button className="automation-primary-action" type="button" onClick={()=>setEditingCondition(null)}>Done</button></footer></section></div>}</div>;
}
