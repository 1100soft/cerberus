import {ciIdentity} from './automationRecovery';
import type {GithubCiRun} from './api';
import { useSyncExternalStore } from 'react';
import { mailKey, type MailRef } from './feedback';
import type { AutomationRunContext, HandoffClaim, AppFailureContext } from './automationTypes';

const executions=new Map<string,AutomationRunContext>();
let executionSnapshot:AutomationRunContext[]=[];
const executionListeners=new Set<()=>void>();
export const contextKey=(id:string,repositoryId:string,branch?:string,sha?:string,handoff?:HandoffClaim,mail?:MailRef,ciRun?:GithubCiRun)=>JSON.stringify([id,repositoryId,branch||'',sha||'',handoff?.name||'',handoff?.id||'',mail?mailKey(mail):'',...(ciRun?[ciIdentity(ciRun)]:[])]);
export function currentAutomationRuns(){return executionSnapshot;}
export function useAutomationRuns(){return useSyncExternalStore(listener=>{executionListeners.add(listener);return()=>{executionListeners.delete(listener);};},currentAutomationRuns);}
function publishExecutions(){executionSnapshot=[...executions.values()];for(const listener of executionListeners)listener();}
export function isJobRunning(id:string){return executionSnapshot.some(run=>run.automationId===id);}
export function isAutomationContextRunning(id:string,repositoryId:string,branch?:string,sha?:string,handoff?:HandoffClaim,mail?:MailRef,ciRun?:GithubCiRun){return hasAutomationRun(contextKey(id,repositoryId,branch,sha,handoff,mail,ciRun));}

export function hasAutomationRun(key: string) {
  return executions.has(key);
}
export function setAutomationRun(key: string, run: AutomationRunContext) {
  executions.set(key, run);
  publishExecutions();
}
export function removeAutomationRun(key: string) {
  executions.delete(key);
  publishExecutions();
}

// The key identifies the event for duplicate suppression; a run ID identifies one attempt.
export function automationExecutionKey(id: string, repositoryId?: string, branch?: string, sha?: string,
    incoming?: HandoffClaim, mail?: MailRef, ciRun?: GithubCiRun, app?: AppFailureContext): string {
  return app
    ? JSON.stringify([id,'automationFailed',app.failure.automationId,app.failure.repositoryId,app.failure.runId])
    : contextKey(id,repositoryId||'',branch||ciRun?.headBranch||undefined,sha||ciRun?.headSha,incoming,mail,ciRun);
}

// Allocate only after duplicate and session-lease checks; publish before any async preparation.
export function createAutomationRunContext(id: string, repositoryId: string, branch?: string, sha?: string,
    incoming?: HandoffClaim, mail?: MailRef, ciRun?: GithubCiRun, runId?: string): AutomationRunContext {
  return {feedback:mail,id:runId??crypto.randomUUID(),automationId:id,repositoryId,
    branch:branch||ciRun?.headBranch||undefined,commitSha:sha||ciRun?.headSha,
    handoffName:incoming?.name,handoffId:incoming?.id,startedAt:Date.now(),status:'preparing'};
}
