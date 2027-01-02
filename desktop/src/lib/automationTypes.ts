import type { AgentProfile } from './agentChats';
import type { AutomationLog, GithubCiRun } from './api';
import type { DeclaredOutput } from './automationDefinition';
import type { AutomationInput, AutomationInputValues } from './automationInputs';
import type { Approval } from './cerberusAgent';
import type { Provider } from './conversationCache';
import type { MailRef } from './feedback';
import type { PlanRole } from './plans';
import type { ScriptRuntime } from './scriptRuntime';

export type AutomationScope = 'project' | 'plan' | 'app';
export type Trigger = 'automationFailed' | 'feedback' | 'manual' | 'interval' | 'afterIdle' | 'fileChange' | 'changeCount' | 'commit' | 'ciPass' | 'ciFail' | 'handoff' | 'idleTime' | 'push' | 'pullRequest';
export type GitAction = 'fetch'|'pull'|'push'|'stage'|'unstage'|'commit'|'deliver';
export type AutomationDraft = {repositoryId:string;provider?:Provider;threadId?:string;prompt:string;title?:string};
export type EmailRole = "guard"|"triage"|"support"|"feedback"|"follow-up"|"admin"|"security"|"expense"|"review";
export type SavedPrompt = {emailRole?:EmailRole;emailState?:"read"|"unread"|"starred"|"unstarred";nativeMailMove?:boolean;retryCiInfrastructure?:boolean;scope?:AutomationScope;planRole?:PlanRole;/** These three are set on a run's own copy. Never saved with the definition. */planId?:string;planAssignment?:string;planCommit?:string;approval?:Approval;resumeInterrupted?:boolean;reuseSession?:boolean;followUpPrompt?:string;sessionGroup?:string;architectureRole?:'maintain'|'review'|'repair';architectureReview?:boolean;architectureProjectIds?:string[];architectureProducerId?:string;architecturePaths?:string[];commitContent?:'ordinary'|'architecture'|'architectureInvalid';emailRecipient?:string;emailPriority?:number;inboxBatch?:boolean;requiresMailbox?:boolean;feedbackPath?:string[];feedbackFolder?:string;feedbackSince?:number;scriptRuntime?:ScriptRuntime;manualInputs?:AutomationInput[];id:string;repositoryId:string;repositoryIds?:string[];repositoryLabels?:Record<string,string>;includeFutureRepositories?:boolean;runtimeTarget?:boolean;accountsByRepository?:Record<string,{profile:AgentProfile;route:'profile'|'identity'}>;provider:Provider;threadId:string;title:string;prompt:string;trigger:Trigger;conditions?:Trigger[];conditionSets?:Trigger[][];model?:string;reasoningEffort?:string;minutes:number;debounceSeconds?:number;changeThreshold?:number;commitBranch?:string;commitAllExcept?:boolean;ciSince?:number;handoffName?:string;handoffVariables?:string[];emitsHandoffs?:string[];declaredOutputs?:DeclaredOutput[];enabled:boolean;nextAt:number;editor:'cursor'|'vscode';kind?:'prompt'|'git'|'shell'|'notification';gitAction?:GitAction;deliveryMerge?:boolean;target?:'existing'|'new';profile?:AgentProfile;route?:'profile'|'identity';mode?:'analyze'|'edit';handoffOnly?:boolean;lastAt?:number;lastResult?:string;errorUnread?:boolean;state?:'running'|'accepted'|'completed'|'error';sawWorking?:boolean};
export type ScreenedMailRoute={destination:string;recipient:string;priority?:number;expectedState:string;eligible:boolean};
export type AutomationRetry={screenedRoutes?:ScreenedMailRoute[];screenedRouteAttempt?:boolean;recoveryInput?:string;previousRunId?:string;recovery?:import('./automationRecovery').RecoveryState;cerberusCorrection?:boolean;interrupted?:boolean;autoResumeAttempted?:boolean;feedback?:MailRef;inputValues?:AutomationInputValues;job:SavedPrompt;manual?:boolean;incoming?:HandoffClaim;ciRun?:GithubCiRun;eventBranch?:string;eventSha?:string;matchedConditions?:Trigger[];chatId?:string;reviewChunk?:number;reviewTurnOpen?:boolean};
export type HandoffClaim={id:string;path:string;name:string;repositoryId:string;retained?:boolean};
export type AutomationRunContext={feedback?:MailRef;id:string;automationId:string;repositoryId:string;branch?:string;commitSha?:string;handoffName?:string;handoffId?:string;startedAt:number;status:'preparing'|'running'};

export type AppFailureContext = {
  failure: AutomationLog;
  performAgent?: (runId: string) => Promise<string>;
  response?: string;
};
