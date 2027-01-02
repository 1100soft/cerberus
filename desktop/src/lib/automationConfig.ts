import { planDefinitionError } from './planAutomation';
import {automationConditionSets,validConditionSets, validCommitBranchPatterns, validHandoffName, validHandoffFlag, handoffOutputsError, nativeDeliveryDefinitionError, nativeReleaseSubscriptionError, normalizeHandoffName, validDeclaredOutputs, ciInfrastructureDefinitionError,emailRoleDefinitionError,nativeMailMoveDefinitionError} from './automationDefinition';
import {triggerConflict,validEmailRecipient} from './emailPrecedence';
import type { SavedPrompt } from './automationTypes';
import type {AgentProfile} from './agentChats';
import {inputDefinitionsError,type AutomationInput} from './automationInputs';
import {runtimeError,type ScriptRuntime} from './scriptRuntime';
export type WorkflowDocument={schemaVersion:1|2|3|4|5;revision:string;automations:Record<string,unknown>[]};
export type WorkflowWorkspace={path:string;current:WorkflowDocument;draft:string;guide:string;schema:unknown;validationErrors?:string[]};
const fields=['emailState','nativeMailMove','emailRole','retryCiInfrastructure','scope','planRole','approval','architectureRole','architectureProjectIds','architectureProducerId','sessionGroup','architectureReview','reuseSession','followUpPrompt','resumeInterrupted','architecturePaths','commitContent','emailRecipient','emailPriority','id','title','kind','provider','prompt','enabled','repositoryIds','includeFutureRepositories','runtimeTarget','conditions','conditionSets','minutes','debounceSeconds','changeThreshold','commitBranch','commitAllExcept','handoffName','handoffVariables','emitsHandoffs','declaredOutputs','model','reasoningEffort','mode','scriptRuntime','manualInputs','requiresMailbox','feedbackPath','feedbackFolder','inboxBatch','handoffOnly','gitAction','deliveryMerge'] as const;
function canonical(value:unknown):string{return JSON.stringify(value,(_key,item)=>object(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);}
export function automationConfigurationRevision(jobs:SavedPrompt[]):string {
 return canonical(exportAutomationDefinitions(jobs));
}
// Scheduler passes compare live rules often. An unchanged reference needs no serialization.
export function sameAutomationDefinition(a:SavedPrompt,b:SavedPrompt):boolean {
 return a===b||automationConfigurationRevision([a])===automationConfigurationRevision([b]);
}

export function mergeValidatedAutomationRuntime(next:SavedPrompt[], current:SavedPrompt[]) {
 const byId=new Map(current.map(job=>[job.id,job]));
 return next.map(job=>{
  const live=byId.get(job.id);
  if(!live)return job;
  if(sameAutomationDefinition(job,live))return live;
  return {...job,nextAt:live.nextAt,lastAt:live.lastAt,lastResult:live.lastResult,
    state:live.state,errorUnread:live.errorUnread,sawWorking:live.sawWorking,
    feedbackSince:live.feedbackSince,ciSince:live.ciSince};
 });
}

export function exportAutomationDefinitions(jobs:SavedPrompt[]){return jobs.map(job=>{
 const result:Record<string,unknown>={};for(const field of fields)if(job[field]!==undefined)result[field]=job[field];
 if(!job.declaredOutputs?.length)delete result.declaredOutputs;
 result.kind=job.kind||'prompt';result.conditions=job.conditions||[job.trigger];result.repositoryIds=job.repositoryIds||[job.repositoryId].filter(Boolean);
 if(job.profile?.id)result.accountId=job.profile.id;
 return result;
});}
function object(value:unknown):value is Record<string,unknown>{return !!value&&typeof value==='object'&&!Array.isArray(value);}
function outputVersion(row: Record<string,unknown> | null) {
 if(row?.emailState!==undefined||row?.emailRole!==undefined||row?.nativeMailMove!==undefined)return 5;
 if(row?.gitAction==='deliver'||row?.deliveryMerge!==undefined)return 4;
 const outputs=row?.declaredOutputs;
 return Array.isArray(outputs)&&outputs.some(output=>object(output)&&output.kind==='mail-move')?3:
   row&&Object.hasOwn(row,'declaredOutputs')?2:1;
}
const configurationVersion=(rows:Record<string,unknown>[])=>rows.reduce<WorkflowDocument['schemaVersion']>((version,row)=>{
 const required=outputVersion(row);
 return required>version?required:version;
},1);
const supportedVersion=(version:unknown):version is WorkflowDocument['schemaVersion']=>version===1||version===2||version===3||version===4||version===5;

export function parseWorkflowProposal(text:string,current:WorkflowDocument,jobs:SavedPrompt[],repositoryIds:string[],profiles:AgentProfile[]):SavedPrompt[]{
 if(new TextEncoder().encode(text).length>8*1024*1024)throw Error('Workflow proposals must be at most 8 MiB.');
 const doc:unknown=JSON.parse(text);if(!object(doc)||!supportedVersion(doc.schemaVersion)||typeof doc.revision!=='string'||!Array.isArray(doc.automations))throw Error('Expected schemaVersion 1, 2, 3, 4, or 5, revision, and an automations array.');
 if(Object.keys(doc).some(k=>!['schemaVersion','revision','automations','$schema'].includes(k)))throw Error('Unknown document field. Use schema.json.');
 if(doc.revision!==current.revision)throw Error('Configuration changed since this proposal was exported. Merge your edits into the latest current.json revision, then reload.');
 if(canonical(exportAutomationDefinitions(jobs))!==canonical(current.automations))throw Error('Configuration changed in the app. Reload before applying.');
 const requiredVersion=Math.max(current.schemaVersion,configurationVersion(current.automations));
 if(doc.schemaVersion<requiredVersion)throw Error(`Use schemaVersion ${requiredVersion} to edit this configuration.`);
 const version=doc.schemaVersion;
 const ids=new Set<string>();const next=doc.automations.map((row,index)=>{
 const fail=(message:string):never=>{throw Error(`Automation ${index+1}: ${message}`);};
 if(!object(row))return fail('expected an object.');
 for(const key of Object.keys(row))if(![...fields,'accountId'].includes(key as typeof fields[number]))fail(`unknown field ${key}.`);
 if(typeof row.id!=='string'||!row.id.trim()||row.id.length>128||!/^[A-Za-z0-9_-]+$/.test(row.id)||ids.has(row.id))fail('use a unique ID containing letters, digits, hyphens or underscores.');ids.add(row.id as string);
 const declaredOutputs=row.declaredOutputs===undefined?undefined:
   version>=outputVersion(row)&&validDeclaredOutputs(row.declaredOutputs)?row.declaredOutputs:
     fail('Invalid declaredOutputs. Use schemaVersion 2 for commits or schemaVersion 3 for distinct mailbox-wide mail destinations.');
 const existing=jobs.find(j=>j.id===row.id);
 const prior=existing&&exportAutomationDefinitions([existing])[0];
 if(existing&&canonical(row)===canonical(prior)){const error=nativeDeliveryDefinitionError(existing,automationConditionSets(existing));if(error)fail(error);return existing;}
 const unchanged=(field:string)=>!!prior&&canonical(row[field])===canonical(prior[field]);
 if(typeof row.title!=='string'||!row.title.trim()||typeof row.prompt!=='string'||!row.prompt.trim())fail('title and prompt are required.');
 if(!['prompt','shell','notification','git'].includes(String(row.kind)))fail('unsupported kind.');
 if(!['codex','cursor','copilot','claude'].includes(String(row.provider)))fail('unsupported provider.');
 const app = row.scope === 'app';
 const plan = row.scope === 'plan';
 if(row.scope!==undefined&&row.scope!=='project'&&!app&&!plan)fail('unsupported scope.');
 if(row.approval!==undefined&&(!app||!['required','unattended'].includes(String(row.approval))))fail('invalid app approval policy.');
 if(row.approval==='unattended'&&!unchanged('approval'))fail('enable unattended mode in the automation editor.');
 if(app&&(row.kind==='git'||row.includeFutureRepositories||row.runtimeTarget))fail('app workflows require a supported action and no project targets.');
 if(typeof row.enabled!=='boolean')fail('enabled must be true or false.');
 for(const key of ['nativeMailMove','retryCiInfrastructure','architectureReview','reuseSession','resumeInterrupted','includeFutureRepositories','runtimeTarget','commitAllExcept','requiresMailbox','inboxBatch','handoffOnly','deliveryMerge'])if(row[key]!==undefined&&typeof row[key]!=='boolean')fail(`${key} must be boolean.`);
 for(const key of ['architectureProjectIds','repositoryIds','conditions','handoffVariables','emitsHandoffs','feedbackPath'])if(row[key]!==undefined&&(!Array.isArray(row[key])||!(row[key] as unknown[]).every(x=>typeof x==='string')))fail(`${key} must be an array of strings.`);
 if(!Array.isArray(row.repositoryIds))fail('repositoryIds is required.');
 if(!unchanged('repositoryIds')&&(row.repositoryIds as string[]).some(id=>!repositoryIds.includes(id)))fail('unknown project ID. Use catalog.json.');
 if(app&&(row.repositoryIds as string[]).length)fail('app workflows do not select projects.');
 if(!app&&!plan&&!(row.repositoryIds as string[]).length&&!row.includeFutureRepositories)fail('select projects or include future projects.');
 const conditionSets=row.conditionSets===undefined?[row.conditions]:row.conditionSets;
 const sets=validConditionSets(conditionSets,unchanged('conditionSets')&&unchanged('conditions'))?conditionSets:fail('invalid condition sets; use AND inside each set and OR between sets. Manual must stand alone.');
 const planError=planDefinitionError(row as SavedPrompt,sets,(doc.automations as unknown[]).filter(object) as unknown as SavedPrompt[]);if(planError)fail(planError);
 const ciError=ciInfrastructureDefinitionError(row as SavedPrompt,sets);if(ciError)fail(ciError);
 if(row.retryCiInfrastructure===true&&!unchanged('retryCiInfrastructure'))fail('Enable infrastructure retry in the automation editor.');
 if(app ? sets.length!==1||sets[0].length!==1||sets[0][0]!=='automationFailed' : sets.flat().includes('automationFailed'))fail('choose a trigger for the workflow scope.');
 for(const key of ['minutes','debounceSeconds','changeThreshold'])if(row[key]!==undefined&&(typeof row[key]!=='number'||!Number.isFinite(row[key])||(row[key] as number)<(key==='minutes'?1:0)))fail(`${key} must be a valid positive number (zero allowed for debounce/threshold).`);
 for(const key of ['architectureProducerId','sessionGroup','commitBranch','handoffName','model','reasoningEffort','feedbackFolder'])if(row[key]!==undefined&&typeof row[key]!=='string')fail(`${key} must be text.`);
 if((row.emailState!==undefined||row.emailRole!==undefined||row.nativeMailMove!==undefined)&&version<5)fail('Use schemaVersion 5 for mail roles and native moves.');
 if(row.emailState!==undefined&&(!['read','unread','starred','unstarred'].includes(String(row.emailState))||!sets.some(set=>set.includes('feedback'))))fail('Invalid email state condition.');
 const mailError=emailRoleDefinitionError(row as SavedPrompt,sets)||nativeMailMoveDefinitionError(row as SavedPrompt,sets);
 if(mailError)fail(mailError);
 if(row.emailRecipient!==undefined&&(typeof row.emailRecipient!=='string'||!validEmailRecipient(row.emailRecipient)))fail('invalid emailRecipient.');
 if(row.commitContent!==undefined&&(!['ordinary','architecture','architectureInvalid'].includes(String(row.commitContent))||!sets.some(set=>set.includes('commit'))))fail('Commit routing requires an on-commit condition.');
 if(row.architecturePaths!==undefined&&(!Array.isArray(row.architecturePaths)||!row.architecturePaths.every(path=>typeof path==='string'&&path.length>0&&!path.startsWith('/')&&!/[\\\x00-\x1f]/.test(path)&&path.split('/').every(part=>part&&part!=='.'&&part!=='..'))))fail('Architecture paths must be exact repository-relative paths.');
 if(row.architectureRole!==undefined&&(row.kind!=='prompt'||!['maintain','review','repair'].includes(String(row.architectureRole))))fail('Architecture roles require an agent workflow.');
 if(row.emailPriority!==undefined&&(!Number.isSafeInteger(row.emailPriority)||Number(row.emailPriority)<1))fail('emailPriority must be a positive integer.');
 if(row.followUpPrompt!==undefined&&(typeof row.followUpPrompt!=='string'||!row.followUpPrompt.trim()))fail('followUpPrompt must be nonempty text.');
 if(row.followUpPrompt!==undefined&&(row.kind!=='prompt'||row.reuseSession!==true))fail('followUpPrompt requires an agent with reuseSession.');
 if(row.mode!==undefined&&!['analyze','edit'].includes(String(row.mode)))fail('mode must be analyze or edit.');
 if(row.gitAction!==undefined&&!['fetch','pull','push','stage','unstage','commit','deliver'].includes(String(row.gitAction)))fail('unsupported gitAction.');
 if(row.kind==='git'&&!row.gitAction)fail('gitAction is required for Git actions.');
 if(row.gitAction==='deliver'&&version<4)fail('Use schemaVersion 4 for native delivery.');
 const nativeError=nativeDeliveryDefinitionError(row as SavedPrompt,sets);
 if(nativeError)fail(nativeError);
 const handoffName=typeof row.handoffName==='string'?(unchanged('handoffName')?row.handoffName:normalizeHandoffName(row.handoffName)):undefined;
 if((sets.flat().includes('handoff')||handoffName)&&!validHandoffName(handoffName||''))fail('invalid handoffName.');
 const outputsUnchanged=unchanged('emitsHandoffs');
 const outputs=row.emitsHandoffs as string[]|undefined;
 const emitsHandoffs=outputsUnchanged?outputs:outputs?.map(normalizeHandoffName);
 if(!outputsUnchanged||!unchanged('kind')){
   const error=handoffOutputsError(row.kind as SavedPrompt['kind'],emitsHandoffs||[]);
   if(error)fail(error);
 }
 if(row.handoffVariables&&!(row.handoffVariables as string[]).every(validHandoffFlag))fail('invalid handoff flag name.');
 if(row.manualInputs!==undefined){if(!Array.isArray(row.manualInputs)||!row.manualInputs.every(input=>object(input)&&Object.keys(input).every(k=>['name','type','options','defaultValue','key','label','required'].includes(k))&&(input.required===undefined||typeof input.required==='boolean')&&typeof input.name==='string'&&typeof input.type==='string'&&(input.options===undefined||Array.isArray(input.options)&&input.options.every(x=>typeof x==='string'))&&(input.defaultValue===undefined||typeof input.defaultValue==='string')&&(input.key===undefined||typeof input.key==='string')&&(input.label===undefined||typeof input.label==='string')))fail('invalid manualInputs.');const error=inputDefinitionsError(row.manualInputs as AutomationInput[]);if(error)fail(error);}
 if(row.scriptRuntime!==undefined){if(!object(row.scriptRuntime)||Object.keys(row.scriptRuntime).some(k=>!['preset','executable','args','extension'].includes(k))||(row.scriptRuntime.extension!==undefined&&typeof row.scriptRuntime.extension!=='string')||!['auto','default','bash','powershell','python','node','ruby','custom'].includes(String(row.scriptRuntime.preset))||(row.scriptRuntime.executable!==undefined&&typeof row.scriptRuntime.executable!=='string')||(row.scriptRuntime.args!==undefined&&(!Array.isArray(row.scriptRuntime.args)||!row.scriptRuntime.args.every(x=>typeof x==='string'))))fail('invalid scriptRuntime.');const error=runtimeError(row.scriptRuntime as ScriptRuntime);if(error)fail(error);}
 if(typeof row.commitBranch==='string'&&!validCommitBranchPatterns(row.commitBranch))fail('invalid commitBranch patterns.');
 const {accountId,...definition}=row;
 const profile=accountId===undefined?(existing?.provider===row.provider?existing?.profile:undefined):accountId===existing?.profile?.id&&existing?.provider===row.provider?existing.profile:profiles.find(p=>p.id===accountId&&p.provider===row.provider);if(accountId!==undefined&&!profile)fail('accountId must identify a configured account for this provider.');
 const runtime:Record<string,unknown>={...existing};for(const field of fields)delete runtime[field];
 delete runtime.profile;delete runtime.route;delete runtime.accountsByRepository;
 // Runtime state and per-project account assignments are never accepted from files.
 return {...runtime,...definition,declaredOutputs:declaredOutputs?.length?declaredOutputs:undefined,handoffName,emitsHandoffs,id:row.id,title:row.title,prompt:row.prompt,enabled:row.enabled,kind:row.kind,provider:row.provider,conditions:sets[0],conditionSets:row.conditionSets===undefined?undefined:sets,trigger:sets[0][0],repositoryId:(row.repositoryIds as string[])[0]||'',repositoryIds:row.repositoryIds,threadId:'',target:'new',editor:existing?.editor||'vscode',minutes:row.minutes??60,nextAt:existing?.nextAt??Date.now(),profile,route:accountId===undefined||accountId===existing?.profile?.id?existing?.route:'profile',accountsByRepository:existing?.provider===row.provider&&(accountId===undefined||accountId===existing?.profile?.id)?existing?.accountsByRepository:undefined,lastAt:existing?.lastAt,lastResult:existing?.lastResult,errorUnread:existing?.errorUnread,state:existing?.state} as SavedPrompt;
 });
 for(const job of next){const error=nativeReleaseSubscriptionError(job,next);if(error)throw Error(`${job.title}: ${error}`);}
 if(next.some(job=>!jobs.includes(job)&&triggerConflict(job,next)))throw Error('Confirm priorities for overlapping automations.');
 return next;
}
export function workflowDiff(before:SavedPrompt[],after:SavedPrompt[]){const b=new Map(exportAutomationDefinitions(before).map(x=>[x.id,canonical(x)]));const a=new Map(exportAutomationDefinitions(after).map(x=>[x.id,canonical(x)]));return {added:after.filter(x=>!b.has(x.id)),changed:after.filter(x=>b.has(x.id)&&b.get(x.id)!==a.get(x.id)),removed:before.filter(x=>!a.has(x.id))};}


// A submitted patch carries the previous definition of each affected workflow.
// Unrelated configuration and changes in run state do not invalidate it.
export function prepareSubmittedWorkflowUpdate(text:string,jobs:SavedPrompt[]) {
 const request:unknown=JSON.parse(text);
 if(!object(request)||!supportedVersion(request.schemaVersion)||request.apply!==true||
    typeof request.id!=='string'||!request.id||!Array.isArray(request.changes)||!request.changes.length)
  throw Error('Expected a submitted workflow update with a request ID and changes.');
 const automations=exportAutomationDefinitions(jobs);
 const current:WorkflowDocument={schemaVersion:configurationVersion(automations),revision:request.id,automations};
 const definitions=new Map(current.automations.map(row=>[row.id,row]));
 const seen=new Set<string>();
 for(const change of request.changes){
  if(!object(change)||typeof change.id!=='string'||seen.has(change.id)||
     !(change.before===null||object(change.before)&&change.before.id===change.id)||
     !(change.after===null||object(change.after)&&change.after.id===change.id))
   throw Error('Invalid submitted workflow change.');
  seen.add(change.id);
  const actual=definitions.get(change.id)??null;
  const version=Math.max(outputVersion(actual),outputVersion(change.before),outputVersion(change.after));
  if(request.schemaVersion<version)throw Error(`Use schemaVersion ${version} for updates to this workflow.`);
  if(canonical(actual)===canonical(change.after))continue;
  if(canonical(actual)!==canonical(change.before))throw Error(`Workflow ${change.id} changed since this update was prepared.`);
  if(change.after===null)definitions.delete(change.id);
  else definitions.set(change.id,change.after);
 }
 return {current,proposal:JSON.stringify({...current,schemaVersion:Math.max(current.schemaVersion,request.schemaVersion),automations:[...definitions.values()]})};
}
