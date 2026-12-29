import type { Repository } from '../types';
import type { AutomationAgentContext } from './agentChats';
import type { AutomationLog, GithubCiRun } from './api';
import { automationConfigurationRevision } from './automationConfig';
import { automationConditions, projectTargets } from './automationDefinition';
import { inputEnvironment, type AutomationInputValues } from './automationInputs';
import type { AutomationRetry, AutomationRunContext, HandoffClaim, SavedPrompt, Trigger } from './automationTypes';
import type { MailRef } from './feedback';

// Read-only preparation for the runner. The caller owns live reads, leases,
// notices, durable checkpoints and dispatch, including failure disposition.
export const appAutomationRepository = 'app';

export function selectRunTargets(job: SavedPrompt, repositories: Repository[], live: boolean | undefined,
    manual: boolean, repositoryId: string | undefined, app: boolean): string[] {
  const targets = app ? [appAutomationRepository] : projectTargets(job,repositories,live);
  if (!app && manual && !repositoryId) throw Error('Choose one project for this manual run.');
  if (repositoryId) {
    if (!targets.includes(repositoryId)) throw Error('The selected project is outside this automation’s target scope.');
    return [repositoryId];
  }
  if (!targets.length) throw Error('Select at least one project.');
  return targets;
}

// A preparation failure uses the same run identity even if no prepared log exists.
export function runLogSnapshot(job: SavedPrompt, execution: AutomationRunContext, repositoryId: string,
    inputValues: AutomationInputValues, eventSha: string | undefined, matchedConditions: Trigger[] | undefined,
    retry: AutomationRetry | undefined, prepared = true): AutomationLog {
  return {
    definitionRevision:automationConfigurationRevision([job]),previousRunId:retry?.previousRunId,
    feedback:execution.feedback,commitTriggered:!!eventSha&&(matchedConditions||automationConditions(job)).includes('commit'),
    title:job.title,...(prepared?{emittedHandoffs:[]}:{}),inputValues,automationId:execution.automationId,
    repositoryId,runId:execution.id,createdAt:execution.startedAt,branch:execution.branch,commitSha:execution.commitSha,
    handoffName:execution.handoffName,handoffId:execution.handoffId,
    kind:job.kind==='shell'?'shell':job.kind==='git'?'git':job.kind==='notification'?'notification':'agent',
    status:'running',command:job.prompt,stdout:'',stderr:'',response:'',activity:'',
  };
}

export function runRetrySnapshot(job: SavedPrompt, manual: boolean, inputValues: AutomationInputValues, mail: MailRef | undefined,
    incoming: HandoffClaim | undefined, ciRun: GithubCiRun | undefined, eventBranch: string | undefined,
    eventSha: string | undefined, matchedConditions: Trigger[] | undefined, retry: AutomationRetry | undefined): AutomationRetry {
  return {previousRunId:retry?.previousRunId,recovery:retry?.recovery,cerberusCorrection:retry?.cerberusCorrection,
    feedback:mail,inputValues,job:{...job},manual:retry?.manual??manual,incoming,ciRun,eventBranch,eventSha,matchedConditions,
    autoResumeAttempted:retry?.autoResumeAttempted};
}

// Exact retry context takes precedence. The runner resolves HEAD when needed
// and may refresh a shared checkout only after selecting a compatible session.
export function initialCheckoutContext(runId: string, sha?: string, branch?: string, ciRun?: GithubCiRun,
    incoming?: HandoffClaim, mail?: MailRef, retained?: AutomationAgentContext): AutomationAgentContext | undefined {
  return retained || ((sha||branch||ciRun||incoming||mail)
    ? {runId,commit:sha||ciRun?.headSha||(branch?`refs/heads/${branch}`:undefined)}
    : undefined);
}

function appFailureEnvironment(failure?:AutomationLog):Record<string,string>{
 if(!failure)return {};
 const {automationId,runId,repositoryId,title,branch,commitSha}=failure;
 return {
   CERBERUS_FAILED_AUTOMATION_ID:automationId,
   CERBERUS_FAILED_RUN_ID:runId,
   CERBERUS_FAILED_PROJECT_ID:repositoryId,
   CERBERUS_FAILED_LOG:JSON.stringify({automationId,runId,repositoryId,title,branch,commitSha,
     command:failure.command.slice(0,16000),stderr:failure.stderr.slice(-6000)}),
 };
}


// Use the final event revision (architecture handoffs can replace the original SHA).
// App automations expose failure metadata and have no project shell authority.
export function shellRunEnvironment(id: string, job: SavedPrompt, repositoryId: string, repositoryLabel: string, runId: string,
    retry: AutomationRetry, inputValues: AutomationInputValues, eventBranch?: string, eventSha?: string,
    failure?: AutomationLog): Record<string,string> {
  const {feedback:mail,ciRun,matchedConditions,manual}=retry;
  return {
    ...inputEnvironment(inputValues),...appFailureEnvironment(failure),
    CERBERUS_EMAIL_MESSAGE:mail?JSON.stringify(mail):'',
    CERBERUS_FEEDBACK_MESSAGE:mail?JSON.stringify(mail):'',
    CERBERUS_REPOSITORY_ID:failure?'':repositoryId,
    CERBERUS_REPOSITORY_NAME:failure?'':repositoryLabel,
    CERBERUS_AUTOMATION_ID:id,CERBERUS_AUTOMATION_NAME:job.title,CERBERUS_RUN_ID:runId,
    CERBERUS_CONDITIONS:failure?'automationFailed':manual?'manual':(matchedConditions||automationConditions(job)).join(','),
    CERBERUS_BRANCH:eventBranch||ciRun?.headBranch||'',CERBERUS_COMMIT_SHA:eventSha||ciRun?.headSha||'',
    CERBERUS_CI_RUN_URL:ciRun?.htmlUrl||'',CERBERUS_CI_CONCLUSION:ciRun?.conclusion||'',
  };
}
