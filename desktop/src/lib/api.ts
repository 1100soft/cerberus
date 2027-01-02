import type { Plan, PlanInput, PlanStatus, PlanTurn, PlanTurnResult } from './plans';
import {decodeOperationFailure} from './automationRecovery';
import { resolveScriptRuntime } from './scriptRuntime';
import { refreshExternalIdentities } from './externalIdentities';
import type { ScriptRuntime, RuntimeStatus } from './scriptRuntime';
import type { AgentChat } from './agentChats';
import type { AutomationRetry } from './automationTypes';
import { Channel, invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { CodexAccount, CodexThreadPage, CodexMessagePage, Commit, GithubCatalog, GithubAuthStatus, GithubDeviceFlow, Identity, ImportResult, Repository, RepositoryUpdate } from "../types";
import { identitiesWithRepositoryAccess } from "./repositories";

function refreshIdentityOnAgentError(provider:string) {
  return (error:unknown):never=>{
    if(provider==='cursor' && (decodeOperationFailure(error)?.category==='authentication'||String(error).includes('Cursor CLI authentication required.'))){
      void refreshExternalIdentities(true).then(()=>{
        window.dispatchEvent(new Event('agent-configuration-changed'));
      }).catch(console.error);
    }
    throw decodeOperationFailure(error)??error;
  };
}

export const inTauri = () => "__TAURI_INTERNALS__" in window;
export type BranchListEntry={name:string;latestTag?:string;kind:'permanent'|'used'|'retained';worktree?:string;cleanupAt?:number;cleanupNote?:string};
export type BranchSyncStatus={upstream?:string;ahead:number;behind:number;safe:boolean;reason:string};
export type AutomationLogEvent={at:number;stream:'stdout'|'stderr'|'response'|'activity'|'status';text:string};
export type AutomationLog={executionPhase?:'prepared'|'dispatching';operationFailure?:import('./automationRecovery').OperationFailureEnvelope;recoveryInput?:string;definitionRevision?:string;previousRunId?:string;recovery?:import('./automationRecovery').RecoveryState;reviewVerdict?:import('./architectureWorkflow').ReviewVerdict;reviewVerdictStatus?:import('./architectureWorkflow').ReviewVerdictCompleteness;architectureNoChange?:boolean;architectureMaintenanceBypassed?:boolean;triage?:{checkedAt:number;diagnosis:string};architectureStaged?:boolean;architectureTarget?:import('./architectureWorkflow').ArchitectureTarget;feedback?:import('./feedback').MailRef;commitTriggered?:boolean;producedCommits?:string[];title?:string;emittedHandoffs?:string[];emittedHandoffIds?:Record<string,string>;events?:AutomationLogEvent[];inputValues?:import('./automationInputs').AutomationInputValues;dismissed?:boolean;automationId:string;repositoryId:string;runId:string;createdAt:number;branch?:string;commitSha?:string;handoffName?:string;handoffId?:string;kind:'shell'|'agent'|'git'|'notification';status:'running'|'completed'|'error';command:string;stdout:string;stderr:string;response:string;activity:string;conversation?:Partial<AgentChat>&{id:string;prompt:string};retry?:AutomationRetry};
export type AutomationLogSummary=Pick<AutomationLog,'previousRunId'|'recovery'|'reviewVerdict'|'reviewVerdictStatus'|'architectureNoChange'|'architectureMaintenanceBypassed'|'triage'|'automationId'|'title'|'feedback'|'commitTriggered'|'producedCommits'|'emittedHandoffs'|'emittedHandoffIds'|'repositoryId'|'runId'|'createdAt'|'kind'|'status'|'branch'|'commitSha'|'handoffName'|'handoffId'> & {conversationId?:string};
export type GithubCiRun={id:number;workflowId?:number;runAttempt:number;name:string;headBranch?:string|null;headSha:string;conclusion?:string|null;updatedAt:string;htmlUrl:string};
export type GithubRepositoryEvent={id:string;kind:'push'|'pullRequest';branch:string;sha?:string|null;action?:string|null;createdAt:string;htmlUrl:string};
let repositoryRead:Promise<Repository[]>|undefined;
const demoAutomationLogs=new Map<string,AutomationLog>();
const demoHandoffs=new Map<string,{id:string;path:string;claimed:boolean}[]>();

let demoIdentities: Identity[] = [
  { id: "work", label: "Northstar", gitName: "Alex Morgan", gitEmail: "alex@northstar.dev", color: "var(--color-8b7cf6)", providerUsername: "octocat", connected: true },
  { id: "personal", label: "Personal", gitName: "Alex Morgan", gitEmail: "alex@example.com", color: "var(--color-ec8e5b)", providerUsername: "github", connected: true }
];

let demoRepositories: Repository[] = [
  { id: "1", displayName: "backend-api", localPath: "/Users/alex/work/backend-api", canonicalRemote: "git@github.com:northstar/backend-api.git", hostType: "github", defaultBranch: "main", branch: "main", detached: false, stagedCount: 1, modifiedCount: 2, untrackedCount: 0, ahead: 2, behind: 0, lastCommitSummary: "Add audit event pagination", lastCommitAt: new Date(Date.now() - 18 * 60000).toISOString(), identity: demoIdentities[0], identityMismatch: false, tags: ["backend", "production"], manualOrder: 0 },
  { id: "2", displayName: "field-notes", localPath: "/Users/alex/code/field-notes", canonicalRemote: "https://github.com/alex/field-notes.git", hostType: "github", defaultBranch: "main", branch: "feature/offline", detached: false, stagedCount: 0, modifiedCount: 0, untrackedCount: 0, ahead: 0, behind: 3, lastCommitSummary: "Cache notebooks for offline use", lastCommitAt: new Date(Date.now() - 3 * 3600000).toISOString(), identity: demoIdentities[1], identityMismatch: false, tags: ["personal", "mobile"], manualOrder: 1 },
  { id: "3", displayName: "infra-modules", localPath: "/Users/alex/work/infra-modules", canonicalRemote: "git@gitlab.com:northstar/infra-modules.git", hostType: "gitlab", defaultBranch: "main", branch: "main", detached: false, stagedCount: 0, modifiedCount: 1, untrackedCount: 2, ahead: 0, behind: 0, lastCommitSummary: "Pin provider versions", lastCommitAt: new Date(Date.now() - 86400000).toISOString(), identityMismatch: true, tags: ["infra"], manualOrder: 2 }
];

export type BranchRemovalPlan={branch:string;head:string;merged:boolean;worktrees:string[];remote:string|null;remoteHead:string|null};
export type BranchRemovalResult={completed:boolean;steps:string[];error:string|null};
export type RepositoryCommitState={head:string;branch:string;reflog:string;refs?:{key:string;head:string;branch:string;reflog:string}[]};

export type ApprovedReconciliation={originalSource:string;approvalRun:string;deliverySha:string;targetSha:string;remoteName:string;remoteUrl:string;destinationRef:string};
export const api = {
  async workflowConfigSync(automations:Record<string,unknown>[],catalog:unknown):Promise<import('./automationConfig').WorkflowWorkspace>{return invoke('workflow_config_sync',{automations,catalog});},
  async workflowConfigRead():Promise<import('./automationConfig').WorkflowWorkspace>{return invoke('workflow_config_read');},
  async pendingWorkflowUpdate():Promise<string|null>{return invoke('workflow_config_pending_update');},
  async acknowledgeWorkflowUpdate(submitted:string,error?:string):Promise<void>{return invoke('workflow_config_acknowledge_update',{submitted,error});},
  async workflowConfigOpen():Promise<void>{return invoke('workflow_config_open');},

  async cleanupAutomationCheckout(repositoryId:string,runId:string):Promise<boolean>{if(!inTauri())return false;return invoke('cleanup_automation_checkout',{repositoryId,runId});},
  async readArchitectState():Promise<{revision:number;document:import('./architectQueue').ArchitectState|null}>{
    if(!inTauri())return {revision:0,document:null};
    return invoke('read_architect_state');
  },
  async saveArchitectState(revision:number,document:import('./architectQueue').ArchitectState):Promise<number>{
    if(!inTauri())return revision+1;
    return invoke('save_architect_state',{revision,document});
  },
  async agentConversationPage(before?:{updated:number;id:string}):Promise<{records:AgentChat[];next?:{updated:number;id:string}|null}>{
    return invoke('agent_conversation_page',{before:before||null});
  },
  async readAgentConversation(repositoryId:string,conversationId:string):Promise<AgentChat|null>{
    return inTauri()?invoke('read_agent_conversation',{repositoryId,conversationId}):null;
  },
  async agentConversations():Promise<AgentChat[]>{if(!inTauri())return [];return invoke('agent_conversations');},
  async saveAgentConversation(chat:AgentChat):Promise<void>{if(!inTauri())return;return invoke('save_agent_conversation',{chat});},
  async localActivityPresence(active:boolean):Promise<void>{if(!inTauri())return;return invoke('local_activity_presence',{active});},
  async linkRepositoryFolder(expectedRemote: string, path: string, repositoryId?: string): Promise<ImportResult> {
    if (!inTauri()) throw new Error("Linking a checkout is available in the desktop app.");
    return invoke("link_repository_folder", { expectedRemote, path, repositoryId: repositoryId ?? null });
  },
  async githubOrganizations(identityId:string):Promise<string[]> {
    return inTauri()?invoke('github_organizations',{identityId}):[];
  },
  async githubRepositories(): Promise<GithubCatalog> {
    if (inTauri()) return invoke("github_repositories");
    return { repositories: [
      { id: 101, name: "backend-api", fullName: "northstar/backend-api", owner: "northstar", private: true, htmlUrl: "https://github.com/northstar/backend-api", defaultBranch: "main", identityId: "work" },
      { id: 102, name: "field-notes", fullName: "alex/field-notes", owner: "alex", private: false, htmlUrl: "https://github.com/alex/field-notes", defaultBranch: "main", identityId: "personal" },
      { id: 103, name: "design-system", fullName: "northstar/design-system", owner: "northstar", private: true, htmlUrl: "https://github.com/northstar/design-system", defaultBranch: "main", identityId: "work" },
      { id: 104, name: "garden", fullName: "alex/garden", owner: "alex", private: false, htmlUrl: "https://github.com/alex/garden", defaultBranch: "main", identityId: "personal" }
    ], warnings: [] };
  },
  async azureRepositories():Promise<GithubCatalog>{return inTauri()?invoke('azure_repositories'):{repositories:[],warnings:[]};},
  async azureProjects(identityId:string):Promise<string[]>{return inTauri()?invoke('azure_projects',{identityId}):[];},
  async connectAzure(organization:string,token:string,identityId?:string):Promise<Identity>{
    return invoke('azure_connect',{organization,token,identityId:identityId||null});
  },
  async openAzureTokenSettings(organization:string):Promise<void>{return invoke('open_azure_token_settings',{organization});},
  async disconnectAzure(identityId:string):Promise<void>{return invoke('azure_disconnect',{identityId});},
  async cloneAzureRepository(identityId:string,remote:string,parent:string):Promise<ImportResult>{
    return invoke('clone_azure_repository',{identityId,remote,parent});
  },
  async githubCiRuns(repositoryId:string):Promise<GithubCiRun[]> {
    if(inTauri())return invoke('github_ci_runs',{repositoryId});
    return [];
  },
  async retryCiStartup(repositoryId:string,expected:GithubCiRun):Promise<'requested'|'alreadyRetried'|'notEligible'|'uncertain'|'requiresAttention'> {
    return invoke('retry_ci_startup',{repositoryId,expected,authorized:true});
  },
  async githubRepositoryEvents(repositoryId:string):Promise<GithubRepositoryEvent[]> {
    if(inTauri())return invoke('github_repository_events',{repositoryId});
    return [];
  },
  async cloneGithubRepository(identityId: string, fullName: string, parent: string): Promise<ImportResult> {
    if (!inTauri()) throw new Error("Cloning is available in the desktop app.");
    return invoke("clone_github_repository", { identityId, fullName, parent });
  },
  async openCursor(repositoryId: string, conversationId?: string): Promise<void> {
    if (inTauri()) await invoke("open_in_cursor", { repositoryId, conversationId: conversationId ?? null });
  },
  async promptCapability(repositoryId:string,provider:string,threadId:string):Promise<{automatic:boolean;reason:string}>{
    if (!inTauri()) return {automatic:false,reason:'Automatic delivery requires the desktop app.'};
    return invoke('prompt_capability',{repositoryId,provider,threadId});
  },
  async submitSavedPrompt(repositoryId:string,provider:string,threadId:string,prompt:string):Promise<string>{
    if (!inTauri()) throw new Error('Automatic delivery requires the desktop app.');
    return invoke<string>('submit_saved_prompt',{repositoryId,provider,threadId,prompt}).catch(refreshIdentityOnAgentError(provider));
  },
  async runNewAgentConversation(repositoryId:string,provider:string,identityId:string,mode:string,prompt:string,sessionId?:string,requestId?:string,onOutput?:(event:Record<string,unknown>)=>void,automationContext?:{runId:string;commit?:string;refreshCheckout?:boolean},trackingRunId?:string,model?:string,reasoningEffort?:string):Promise<{text:string;sessionId?:string}>{
    if (!inTauri()) throw new Error('Agent execution requires the desktop app.');
    const output=new Channel<Record<string,unknown>>();output.onmessage=onOutput||(()=>{});
    return invoke<{text:string;sessionId?:string}>('run_new_agent_conversation',{repositoryId,provider,identityId,mode,prompt,sessionId:sessionId||null,requestId:requestId||null,automationRunId:automationContext?.runId||null,automationCommit:automationContext?.commit||null,refreshCheckout:automationContext?.refreshCheckout||null,trackingRunId:trackingRunId||automationContext?.runId||null,model:model||null,reasoningEffort:reasoningEffort||null,output}).catch(refreshIdentityOnAgentError(provider));
  },
  async reserveAutomationRetry(log:Pick<AutomationLog,'automationId'|'repositoryId'|'runId'>,input:string,definitionRevision:string,successorId:string,automatic:boolean,deferred:boolean):Promise<{state:'reserved'|'busy'|'unavailable'|'successor';successorId?:string}>{
    if(!inTauri())return {state:'reserved',successorId};
    return invoke('reserve_automation_retry',{automationId:log.automationId,repositoryId:log.repositoryId,runId:log.runId,input,definitionRevision,successorId,automatic,deferred});
  },
  async releaseAutomationRetry(log:Pick<AutomationLog,'automationId'|'repositoryId'|'runId'>,successorId:string):Promise<void>{
    if(inTauri())await invoke('release_automation_retry',{automationId:log.automationId,repositoryId:log.repositoryId,runId:log.runId,successorId});
  },
  async automationRetrySuccessorActive(log:Pick<AutomationLog,'automationId'|'repositoryId'|'runId'|'previousRunId'>):Promise<boolean>{
    if(!inTauri()||!log.previousRunId)return false;
    return invoke('automation_retry_successor_active',{automationId:log.automationId,repositoryId:log.repositoryId,parentId:log.previousRunId,successorId:log.runId});
  },
  async cancelDraft(requestId:string):Promise<void>{
    if (!inTauri()) return;
    return invoke('cancel_draft',{requestId});
  },
  async scriptRuntimePlatform():Promise<string>{return inTauri()?invoke('script_runtime_platform'):(/win/i.test(navigator.platform)?'powershell':'bash');},
  async scriptRuntimeSettings():Promise<ScriptRuntime>{return inTauri()?invoke('script_runtime_settings'):JSON.parse(localStorage.getItem('gitcerberus.scriptRuntime')||'{"preset":"bash"}');},
  async saveScriptRuntime(config:ScriptRuntime){if(inTauri())await invoke('save_script_runtime',{config});else localStorage.setItem('gitcerberus.scriptRuntime',JSON.stringify(config));},
  async scriptRuntimeCandidates(repositoryId?:string):Promise<RuntimeStatus[]>{return inTauri()?invoke('script_runtime_candidates',{repositoryId:repositoryId||null}):[];},
  async checkScriptRuntime(config:ScriptRuntime,repositoryId?:string,script=''):Promise<RuntimeStatus>{if(config.preset==='auto')config=resolveScriptRuntime(script,config,await api.scriptRuntimeSettings());return inTauri()?invoke('check_script_runtime',{config,repositoryId:repositoryId||null}):{preset:config.preset,executable:config.executable||config.preset,version:'Demo runtime'};},
  async runAutomationShell(repositoryId:string|null,script:string,onOutput?:(chunk:{stream:string;text:string})=>void,handoffInputPath?:string,handoffOutputPaths:Record<string,string>={},context:Record<string,string>={},runtime?:ScriptRuntime):Promise<{result:string;stdout:string;stderr:string}>{
    if (!inTauri()) throw new Error('Script automations require the desktop app.');
    const output=new Channel<{stream:string;text:string}>();
    output.onmessage=onOutput||(()=>{});
    if(runtime?.preset==='auto')runtime=resolveScriptRuntime(script,runtime,await api.scriptRuntimeSettings());
    return invoke('run_automation_shell',{repositoryId,script,output,handoffInputPath:handoffInputPath||null,handoffOutputPaths,context,runtime:runtime||null});
  },
  async watchAutomationRepositories(repositoryIds:string[]):Promise<string[]>{
    if (!inTauri()) return [];
    return invoke('watch_automation_repositories',{repositoryIds});
  },
  async repositoryChangedLines(repositoryId:string):Promise<number>{
    if (!inTauri()){const repository=demoRepositories.find(item=>item.id===repositoryId);return (repository?.stagedCount||0)+(repository?.modifiedCount||0)+(repository?.untrackedCount||0);}
    return invoke('repository_changed_lines',{repositoryId});
  },
  async repositoryChangedLinesBatch(repositoryIds:string[]):Promise<Record<string,number>>{
    if (!inTauri())return Object.fromEntries(await Promise.all(repositoryIds.map(async id=>[id,await api.repositoryChangedLines(id)] as const)));
    return invoke('repository_changed_lines_batch',{repositoryIds});
  },
  async repositoryChangeSummary(repositoryId:string):Promise<{head:string;branch:string;reflog:string;changedLines:number}>{
    if (!inTauri()){const repo=demoRepositories.find(item=>item.id===repositoryId);return {head:repo?.lastCommitAt||'demo',branch:repo?.branch||'',reflog:'commit: demo',changedLines:await this.repositoryChangedLines(repositoryId)};}
    return invoke('repository_change_summary',{repositoryId});
  },
  async repositoryCommitState(repositoryId:string):Promise<RepositoryCommitState>{
    if(!inTauri()){const repo=demoRepositories.find(item=>item.id===repositoryId);return {head:repo?.lastCommitAt||'demo',branch:repo?.branch||'',reflog:'commit: demo'};}
    return invoke('repository_commit_state',{repositoryId});
  },
  async repositoryCommitStatesBatch(repositoryIds:string[]):Promise<Record<string,RepositoryCommitState>>{
    if(!inTauri())return Object.fromEntries(await Promise.all(repositoryIds.map(async id=>[id,await api.repositoryCommitState(id)] as const)));
    return invoke('repository_commit_states_batch',{repositoryIds});
  },
  async handoffOutputPath(repositoryId:string,name:string,runId:string):Promise<string>{
    if(!inTauri())return `/tmp/gitcerberus-demo-handoffs/${repositoryId}/${name}/${runId}.txt`;
    return invoke('handoff_output_path',{repositoryId,name,runId});
  },
  async publishHandoff(repositoryId:string,name:string,runId:string,payload?:string,expectedReviewedSha?:string):Promise<boolean>{
    if(!inTauri())return false;
    return invoke('publish_handoff',{repositoryId,name,runId,payload:payload??null,expectedReviewedSha:expectedReviewedSha??null});
  },
  async reviewHandoffVerdict(repositoryId:string,name:string,runId:string,expectedReviewedSha:string):Promise<import('./architectureWorkflow').ReviewVerdict|undefined>{
    if(!inTauri())return undefined;
    return (await invoke<import('./architectureWorkflow').ReviewVerdict|null>('review_handoff_verdict',{repositoryId,name,runId,expectedReviewedSha}))??undefined;
  },
  async hasPendingHandoff(repositoryId:string,name:string,variables:string[]=[]):Promise<boolean>{
    if(!inTauri())return !!demoHandoffs.get(`${repositoryId}:${name}`)?.some(item=>!item.claimed&&!variables.length);
    return invoke('has_pending_handoff',{repositoryId,name,variables});
  },
  async claimHandoff(repositoryId:string,name:string,variables:string[]=[]):Promise<{id:string;path:string}|null>{
    if(!inTauri()){const item=demoHandoffs.get(`${repositoryId}:${name}`)?.find(item=>!item.claimed&&!variables.length);if(!item)return null;item.claimed=true;return {id:item.id,path:item.path};}
    return invoke('claim_handoff',{repositoryId,name,variables});
  },
  async forkHandoffClaim(repositoryId:string,name:string,id:string):Promise<{id:string;path:string}>{
    if(!inTauri()){const original=demoHandoffs.get(`${repositoryId}:${name}`)?.find(item=>item.id===id);if(!original)throw Error('Handoff claim is unavailable.');return {id:crypto.randomUUID(),path:original.path};}
    return invoke('fork_handoff_claim',{repositoryId,name,id});
  },
  async handoffSettings():Promise<{retentionHours:number}>{if(!inTauri())return {retentionHours:Number(localStorage.getItem('gitcerberus.handoffRetentionHours'))||24};return invoke('handoff_settings');},
  async saveHandoffSettings(retentionHours:number):Promise<void>{if(!Number.isInteger(retentionHours)||retentionHours<1||retentionHours>8760)throw new Error('Retention must be 1–8760 hours.');if(!inTauri()){localStorage.setItem('gitcerberus.handoffRetentionHours',String(retentionHours));return;}return invoke('save_handoff_settings',{retentionHours});},
  async listPlans(repositoryId:string):Promise<Plan[]>{return inTauri()?invoke('list_plans',{repositoryId}):[];},
  async activePlans():Promise<Plan[]>{return inTauri()?invoke('active_plans'):[];},
  async savePlan(repositoryId:string,plan:PlanInput):Promise<Plan>{return invoke('save_plan',{repositoryId,plan});},
  async setPlanStatus(repositoryId:string,id:string,status:PlanStatus,answer?:string):Promise<Plan>{return invoke('set_plan_status',{repositoryId,id,status,answer:answer||null});},
  async finishPlanTurn(repositoryId:string,turn:PlanTurn,onOutput:(chunk:{stream:string;text:string})=>void):Promise<PlanTurnResult>{
    const output=new Channel<{stream:string;text:string}>();
    output.onmessage=onOutput;
    return invoke('finish_plan_turn',{repositoryId,turn,output});
  },
  /** Where agents can read how to draft a plan, with this app's own command in it. */
  async planGuide():Promise<string>{return inTauri()?invoke('plan_guide'):'';},
  async deletePlan(repositoryId:string,id:string):Promise<void>{return invoke('delete_plan',{repositoryId,id});},
  async listMatchingHandoffs(repositoryId:string,name:string,variables:string[]=[]):Promise<{id:string;preview:string;retained:boolean}[]>{
    if(!inTauri())return (demoHandoffs.get(`${repositoryId}:${name}`)||[]).filter(item=>!item.claimed&&!variables.length).map(item=>({id:item.id,preview:item.path,retained:false}));
    return invoke('list_matching_handoffs',{repositoryId,name,variables});
  },
  async claimSelectedHandoff(repositoryId:string,name:string,id:string,variables:string[]=[]):Promise<{id:string;path:string}>{
    if(!inTauri()){const item=demoHandoffs.get(`${repositoryId}:${name}`)?.find(item=>item.id===id&&!item.claimed&&!variables.length);if(!item)throw new Error('Selected handoff is unavailable.');item.claimed=true;return {id:item.id,path:item.path};}
    return invoke('claim_selected_handoff',{repositoryId,name,id,variables});
  },
  async handoffRetained(repositoryId:string,name:string,id:string):Promise<boolean>{
    if(!inTauri())return !!demoHandoffs.get(`${repositoryId}:${name}`)?.some(item=>item.id===id&&!item.claimed);
    return invoke('handoff_retained',{repositoryId,name,id});
  },
  async retryHandoff(repositoryId:string,name:string,id:string):Promise<{id:string;path:string}>{
    if(!inTauri())return api.claimSelectedHandoff(repositoryId,name,id);
    return invoke('retry_handoff',{repositoryId,name,id});
  },
  async finishHandoff(repositoryId:string,name:string,id:string):Promise<void>{
    if(!inTauri()){const key=`${repositoryId}:${name}`;demoHandoffs.set(key,(demoHandoffs.get(key)||[]).filter(item=>item.id!==id));return;}
    return invoke('finish_handoff',{repositoryId,name,id});
  },
  async releaseHandoff(repositoryId:string,name:string,id:string):Promise<void>{
    if(!inTauri()){const item=demoHandoffs.get(`${repositoryId}:${name}`)?.find(item=>item.id===id);if(item)item.claimed=false;return;}
    return invoke('release_handoff',{repositoryId,name,id});
  },
  async cleanupStaleHandoffs(repositoryIds:string[]):Promise<number>{
    if(!inTauri())return 0;
    return invoke('cleanup_stale_handoffs',{repositoryIds});
  },
  async sweepAutomationCheckouts(repositoryIds:string[],protectedRunIds:string[]):Promise<number>{if(!inTauri())return 0;return invoke('sweep_automation_checkouts',{repositoryIds,protectedRunIds});},
  async deleteAutomationLog(automationId:string,repositoryId:string,runId:string):Promise<void>{if(!inTauri()){demoAutomationLogs.delete(`${automationId}:${repositoryId}:${runId}`);return;}return invoke('delete_automation_log',{automationId,repositoryId,runId});},
  async writeAutomationLog(entry:AutomationLog):Promise<void>{
    if(!inTauri()){demoAutomationLogs.set(`${entry.automationId}:${entry.repositoryId}:${entry.runId}`,entry);return;}
    return invoke('write_automation_log',{entry});
  },
  async deliveryProducerReadiness(repositoryId:string,name:string,id:string):Promise<{state:'ready'|'pending'|'blocked';reason:string}>{
    if(!inTauri()){
      const logs=[...demoAutomationLogs.values()].filter(log=>log.repositoryId===repositoryId);
      if(logs.some(log=>log.status==='completed'&&log.emittedHandoffs?.includes(name)&&(log.emittedHandoffIds?.[name]||log.runId)===id))return {state:'ready',reason:''};
      return logs.some(log=>log.runId===id&&log.status==='running')?{state:'pending',reason:'Waiting for the producing checkpoint.'}:{state:'blocked',reason:'The producing run has no completed checkpoint.'};
    }
    return invoke('delivery_producer_readiness',{repositoryId,name,id});
  },
  async deliverAutomationApproval(repositoryId:string,route:string,id:string,runId:string,outputs:string[],allowMerge:boolean):Promise<{schema:1;disposition:'delivered'|'alreadyDelivered'|'fallback'|'awaitingReview'|'alreadyReleased';approval:Record<string,unknown>;approvalRun:string;emissionId:string;input?:{schema:1;sourceBranch:string;deliverySha:string};candidate?:{branch:string;sha?:string};observedTip:string|null;verifiedTip:string|null;explanation:string;emitted:string[]}>{
    return invoke('deliver_automation_approval',{repositoryId,route,id,runId,outputs,allowMerge});
  },
  async architectureApprovalRevision(repositoryId:string,name:string,id:string):Promise<import('./architectureWorkflow').ArchitectureApproval|null>{return invoke('architecture_approval_revision',{repositoryId,name,id});},
  async architectureDeliveryBase(repositoryId:string,id:string,claimed=false):Promise<string|null>{
    if(!inTauri())return null;
    return invoke('architecture_delivery_base',{repositoryId,id,claimed});
  },
  async stageArchitectureApproval(repositoryId:string,name:string,runId:string,reviewedSha:string):Promise<boolean>{
    return invoke('stage_architecture_approval',{repositoryId,name,runId,reviewedSha});
  },
  async architectureCheckoutHead(repositoryId:string,runId:string):Promise<string>{return invoke('architecture_checkout_head',{repositoryId,runId});},
  async architectureHandoffTarget(repositoryId:string,name:string,id:string):Promise<import('./architectureWorkflow').ArchitectureApproval>{return invoke('architecture_handoff_target',{repositoryId,name,id});},
  async architectureHandoffRevision(repositoryId:string,name:string,id:string):Promise<string>{return invoke('architecture_handoff_revision',{repositoryId,name,id});},
  /** The approved delivery that a merge commit brings up to date, if Cerberus has its receipt. */
  async automationReconciliation(repositoryId:string,sha:string):Promise<ApprovedReconciliation|null>{return inTauri()?invoke('automation_reconciliation',{repositoryId,sha}):null;},
  async inspectAutomationCommit(repositoryId:string,sha:string,includeDiff=false):Promise<{paths:string[];diagnostics:string;parentSha?:string;diff?:string;mechanicalReview?:string}>{return invoke('inspect_automation_commit',{repositoryId,sha,includeDiff});},
  async repositoryCommitOrigins(repositoryId:string):Promise<Record<string,string[]>>{return inTauri()?invoke('repository_commit_origins',{repositoryId}):{};},
  async repositoryAutomationLogs(repositoryId:string):Promise<AutomationLogSummary[]>{
    if(!inTauri())return [...demoAutomationLogs.values()].filter(item=>item.repositoryId===repositoryId).map(item=>({...item,conversationId:item.conversation?.id}));
    return invoke('repository_automation_logs',{repositoryId});
  },
  async listAutomationLogs(automationId:string):Promise<AutomationLogSummary[]>{
    if(!inTauri())return [...demoAutomationLogs.values()].filter(item=>item.automationId===automationId).sort((a,b)=>b.createdAt-a.createdAt);
    return invoke('list_automation_logs',{automationId});
  },
  async readAutomationLog(automationId:string,repositoryId:string,runId:string):Promise<AutomationLog>{
    if(!inTauri()){const entry=demoAutomationLogs.get(`${automationId}:${repositoryId}:${runId}`);if(!entry)throw new Error('Automation log not found');return entry;}
    return invoke('read_automation_log',{automationId,repositoryId,runId});
  },
  async chooseCodexExecutable(): Promise<boolean> {
    if (!inTauri()) throw new Error("Open the desktop app to select the Codex executable.");
    const path = await open({ title: "Choose the Codex executable", directory: false, multiple: false });
    if (typeof path !== "string") return false;
    await invoke("configure_codex", { path });
    return true;
  },
  async codexAccount(): Promise<CodexAccount> {
    if (!inTauri()) throw new Error("Codex conversations are available in the desktop app. Install the Codex CLI to connect.");
    return invoke("codex_account");
  },
  async codexLogin(): Promise<string> { return invoke("codex_login"); },
  async codexCancelLogin(loginId: string): Promise<void> { return invoke("codex_cancel_login", { loginId }); },
  async installProvider(provider: "codex" | "cursor" | "cursor-agent" | "copilot" | "claude", onOutput: (text: string) => void): Promise<void> {
    const output = new Channel<{text: string}>(); output.onmessage = message => onOutput(message.text);
    return invoke("install_provider", { provider, approved: true, output });
  },
  async cancelProviderInstall(): Promise<void> { return invoke("cancel_provider_install"); },
  async chooseCursorExecutable(): Promise<boolean> {
    const path = await open({ multiple: false, directory: false, title: "Choose cursor-sdk-bridge executable" });
    if (typeof path !== "string") return false;
    await invoke("configure_cursor", { path });
    return true;
  },
  async claudeThreads(repositoryId: string, archived: boolean): Promise<CodexThreadPage> {
    return invoke('claude_threads', { repositoryId, archived });
  },
  async claudeMessages(repositoryId: string, threadId: string): Promise<CodexMessagePage> {
    return invoke('claude_messages', { repositoryId, threadId });
  },
  async copilotThreads(repositoryId: string, archived: boolean): Promise<CodexThreadPage> {
    return invoke('copilot_threads', { repositoryId, archived });
  },
  async copilotMessages(repositoryId: string, threadId: string): Promise<CodexMessagePage> {
    return invoke('copilot_messages', { repositoryId, threadId });
  },
  async cursorThreads(repositoryId: string, archived: boolean, cursor?: string | null): Promise<CodexThreadPage> {
    if (!inTauri()) throw new Error("Cursor history requires the desktop app and Cursor SDK bridge. Open Setup for instructions.");
    return invoke("cursor_threads", { repositoryId, archived, cursor: cursor ?? null });
  },
  async cursorMessages(repositoryId: string, threadId: string): Promise<CodexMessagePage> {
    return invoke("cursor_messages", { repositoryId, threadId });
  },
  async cursorArchiveThread(repositoryId:string, threadId:string, archived:boolean):Promise<void> { return invoke("cursor_archive_thread",{repositoryId,threadId,archived}); },
  async codexThreads(repositoryId: string, archived: boolean, cursor?: string | null): Promise<CodexThreadPage> {
    return invoke("codex_threads", { repositoryId, archived, cursor: cursor ?? null });
  },
  async codexMessages(repositoryId: string, threadId: string, cursor?: string | null): Promise<CodexMessagePage> {
    return invoke("codex_messages", { repositoryId, threadId, cursor: cursor ?? null });
  },
  async codexUpdateThread(repositoryId:string, threadId:string, action:string, name?:string):Promise<void> { return invoke("codex_update_thread",{repositoryId,threadId,action,name:name??null}); },
  async selectLocalFile(title:string,extensions?:string[]):Promise<string|null> {
    if(!inTauri()) return null;
    const selected=await open({title,directory:false,multiple:false,...(extensions?.length?{filters:[{name:'Certificate files',extensions}]}:{})});
    return typeof selected==='string'?selected:null;
  },
  async selectRepositoryDirectory(title = "Choose a folder", linkExisting = false): Promise<string | null> {
    if (!inTauri()) return window.prompt("Absolute path to a local Git repository");
    let defaultPath:string|undefined;
    try{defaultPath=localStorage.getItem('gitcerberus.lastRepositoryDirectory')||undefined;}catch{}
    const selected = linkExisting
      ? await invoke<string|null>('select_link_repository_folder',{title,defaultPath:defaultPath??null})
      : await open({defaultPath, directory:true, multiple:false, title});
    if(typeof selected==='string'){try{localStorage.setItem('gitcerberus.lastRepositoryDirectory',selected);}catch{}return selected;}
    return null;
  },
  async syncRepositoryRemotes(): Promise<Repository[]> {
    return inTauri() ? invoke('sync_repository_remotes') : [...demoRepositories];
  },
  async repositories(): Promise<Repository[]> {
    if(repositoryRead)return repositoryRead;
    const read=(inTauri()?invoke<Repository[]>("list_repositories"):Promise.resolve([...demoRepositories])).finally(()=>{if(repositoryRead===read)repositoryRead=undefined;});
    repositoryRead=read;return read;
  },
  async changeBranch(repositoryId:string,branch:string,create=false,base=''):Promise<void>{
    if(!inTauri())throw Error('Branch switching requires the desktop app.');
    await invoke('change_branch',{repositoryId,branch,create,base});
  },
  async branches(repositoryId: string): Promise<string[]> {
    if (inTauri()) return invoke("list_branches", { repositoryId });
    const repo = demoRepositories.find((repo) => repo.id === repositoryId);
    return [...new Set([repo?.branch || "main", "main", "develop", "feature/offline"])];
  },
  async branchListing(repositoryId:string):Promise<BranchListEntry[]>{if(!inTauri())return (await api.branches(repositoryId)).map(name=>({name,kind:/^(private|correction|integration|revision|temp|tmp)\//.test(name)?'retained':'permanent'}));return invoke('branch_listing',{repositoryId});},
  async branchSyncStatus(repositoryId:string,branch:string):Promise<BranchSyncStatus>{if(!inTauri())return {upstream:'origin/'+branch,ahead:0,behind:2,safe:true,reason:'Fast-forward from upstream (fetches and rechecks first).'};return invoke('branch_sync_status',{repositoryId,branch});},
  async autoFastForward(repositoryId:string):Promise<string[]>{return inTauri()?invoke('auto_fast_forward',{repositoryId}):[];},
  async fastForwardBranch(repositoryId:string,branch:string):Promise<BranchSyncStatus>{if(!inTauri())return {upstream:'origin/'+branch,ahead:0,behind:0,safe:false,reason:'Branch is up to date.'};return invoke('fast_forward_branch',{repositoryId,branch});},
  async branchRemovalPlan(repositoryId:string,branch:string):Promise<BranchRemovalPlan>{
    if(!inTauri())throw new Error('Branch removal requires the desktop app.');
    return invoke('branch_removal_plan',{repositoryId,branch});
  },
  async removeBranch(repositoryId:string,plan:BranchRemovalPlan,confirmedUnmergedHead?:string):Promise<BranchRemovalResult>{
    if(!inTauri())throw new Error('Branch removal requires the desktop app.');
    return invoke('remove_branch',{repositoryId,plan,confirmedUnmergedHead:confirmedUnmergedHead||null});
  },
  async history(repositoryId: string, branch?: string, skip = 0): Promise<Commit[]> {
    if (inTauri()) return invoke("commit_history", { repositoryId, branch: branch ?? null, skip });
    const repo = demoRepositories.find((repo) => repo.id === repositoryId);
    if (!repo?.lastCommitSummary || skip) return [];
    return [repo.lastCommitSummary, `Update ${branch || "main"}`, "Initialize project"].map((summary, index) => ({
      hash: `${repositoryId}${index}a4e9c7b`.padEnd(40, "0"), summary, author: "Alex Morgan", email: "alex@example.com",
      committedAt: new Date(Date.now() - (index + 1) * 3600000).toISOString()
    }));
  },
  async identities(): Promise<Identity[]> {
    return inTauri() ? invoke("list_identities") : demoIdentities;
  },
  async githubAuthStatus(): Promise<GithubAuthStatus> {
    if (!inTauri()) return { browserSignIn: false, githubCli: false };
    return invoke("github_auth_status");
  },
  async beginGithubOAuth(clientId?: string): Promise<GithubDeviceFlow> {
    return invoke("begin_github_oauth", { clientId: clientId || null });
  },
  async completeGithubOAuth(clientId: string, deviceCode: string): Promise<Identity | null> {
    return invoke("complete_github_oauth", { clientId, deviceCode });
  },
  async completeGithubToken(token: string): Promise<Identity> {
    if (inTauri()) return invoke("complete_github_token", { token });
    const identity: Identity = {
      id: crypto.randomUUID(),
      label: "token-user",
      gitName: "Token User",
      gitEmail: "token@example.com",
      providerUsername: "token-user",
      connected: true
    };
    demoIdentities = [...demoIdentities, identity];
    return identity;
  },
  async importGithubCliIdentity(): Promise<Identity> {
    return invoke("import_github_cli_identity");
  },
  async disconnectGithubIdentity(identityId: string): Promise<void> {
    if (inTauri()) {
      await invoke("disconnect_github_identity", { identityId });
      return;
    }
    demoIdentities = demoIdentities.map((identity) => identity.id === identityId ? { ...identity, connected: false } : identity);
  },
  async openProjectWebmail(repositoryId:string,url:string):Promise<void>{
    if(!inTauri()){window.open(url,'_blank','noopener,noreferrer');return;}
    await invoke('open_project_webmail',{repositoryId});
  },
  async openEmailLink(url:string):Promise<void>{if(!inTauri()){window.open(url,'_blank','noopener,noreferrer');return;}await invoke('open_email_link',{url});},
  async openExternalUrl(url: string): Promise<void> {
    if (!inTauri()) { window.open(url, '_blank', 'noopener,noreferrer'); return; }
    await invoke("open_external_url", { url });
  },
  async assignIdentity(repositoryId: string, identityId: string): Promise<void> {
    if (inTauri()) {
      await invoke("assign_repository_identity", { repositoryId, identityId });
      return;
    }
    const repo = demoRepositories.find((item) => item.id === repositoryId);
    const catalog = (await api.githubRepositories()).repositories;
    if (identityId && repo && !identitiesWithRepositoryAccess(demoIdentities, repo, catalog).some((identity) => identity.id === identityId)) {
      throw new Error("This account does not have access to that project.");
    }
    const identity = identityId ? demoIdentities.find((item) => item.id === identityId) : undefined;
    demoRepositories = demoRepositories.map((item) => item.id === repositoryId ? { ...item, identity } : item);
  },
  async importRepository(path: string): Promise<ImportResult> {
    if (inTauri()) return invoke("import_repository", { path });
    throw new Error("Project import is available in the desktop app.");
  },
  async createRepository(update: RepositoryUpdate): Promise<ImportResult> {
    if (inTauri()) return invoke("create_repository", { update });
    const identity = update.identityId ? demoIdentities.find((item) => item.id === update.identityId) : undefined;
    if(update.githubCreate&&(!identity?.providerUsername||!update.canonicalRemote))throw new Error("Choose a GitHub account and project destination.");
    const repository: Repository = {
      id: crypto.randomUUID(),
      displayName: update.displayName,
      localPath: update.localPath,
      ...(update.githubCreate?{github:{id:Date.now(),name:update.canonicalRemote!.split('/').at(-1)!.replace(/\.git$/,''),fullName:update.canonicalRemote!.replace(/^https:\/\/github.com\//,'').replace(/\.git$/,''),owner:update.canonicalRemote!.split('/')[3],private:update.githubCreate.private,htmlUrl:update.canonicalRemote!.replace(/\.git$/,''),identityId:identity!.id}}:{}),
      canonicalRemote: update.canonicalRemote || undefined,
      hostType: update.hostType,
      defaultBranch: update.defaultBranch || "main",
      branch: update.defaultBranch || "main",
      detached: false,
      stagedCount: 0,
      modifiedCount: 0,
      untrackedCount: 0,
      ahead: 0,
      behind: 0,
      lastCommitSummary: undefined,
      lastCommitAt: undefined,
      identity,
      identityMismatch: false,
      tags: update.tags,
      manualOrder: demoRepositories.length
    };
    demoRepositories = [...demoRepositories, repository];
    return { repository, warnings: [] };
  },
  async refresh(id: string): Promise<Repository> {
    if (inTauri()) return invoke("refresh_repository", { repositoryId: id });
    return demoRepositories.find((repo) => repo.id === id)!;
  },
  async git(repositoryId: string, operation: string, args: Record<string, unknown> = {}): Promise<void> {
    if (inTauri()) await invoke("run_git_action", { repositoryId, operation, args });
  },
  async openEditor(repositoryId: string, file?: { path: string; line?: number; column?: number }): Promise<void> {
    if (!inTauri() && file) throw new Error("Opening files in an editor requires the desktop app.");
    if (inTauri()) await invoke("open_in_editor", { repositoryId, file });
  },
  async openHosted(repositoryId: string): Promise<void> {
    if (inTauri()) await invoke("open_hosted_repository", { repositoryId });
  },
  async reorder(ids: string[]): Promise<void> {
    if (inTauri()) await invoke("reorder_repositories", { repositoryIds: ids });
    demoRepositories = ids.map((id,manualOrder) => ({...demoRepositories.find((repo) => repo.id === id)!,manualOrder}));
  },
  async updateRepository(id: string, update: RepositoryUpdate): Promise<Repository> {
    if (inTauri()) return invoke("update_repository", { repositoryId: id, update });
    const identity = update.identityId ? demoIdentities.find((item) => item.id === update.identityId) : undefined;
    demoRepositories = demoRepositories.map((repo) => repo.id === id ? {
      ...repo,
      displayName: update.displayName,
      localPath: update.localPath,
      canonicalRemote: update.canonicalRemote || undefined,
      hostType: update.hostType,
      defaultBranch: update.defaultBranch || undefined,
      identity,
      identityMismatch: repo.identityMismatch,
      tags: update.tags
    } : repo);
    return demoRepositories.find((repo) => repo.id === id)!;
  },
  async removeRepository(id: string): Promise<void> {
    if (inTauri()) await invoke("remove_repository", { repositoryId: id });
    demoRepositories = demoRepositories.filter((repo) => repo.id !== id);
  },
  async openLocalFolder(repositoryId: string): Promise<void> {
    if (inTauri()) await invoke("open_local_folder", { repositoryId });
  }
};
