import type { AutomationLog, GithubCiRun } from './api';
import type { AgentChat } from './agentChats';
import type { SavedPrompt } from './automationTypes';

export type FailureCategory = 'interruption' | 'busy' | 'network' | 'credentialStore' |
  'authentication' | 'usageLimit' | 'providerOutage' | 'invalidResponse' |
  'staleContext' | 'uncertainEffect' | 'applicationDefect' | 'configuration' | 'unknown';

export type RecoveryState = {
  version: 1;
  category: FailureCategory;
  reason: string;
  disposition: 'deferred' | 'blocked' | 'recovered' | 'superseded';
  attempt: number;
  nextEligibleAt?: number;
  reference?: string;
};

export type OperationFailureEnvelope={
  version:1;category:FailureCategory;diagnostic:string;phase:'preTurn'|'accepted'|'uncertain';
  retryAfterSeconds?:number;sessionId?:string;cancelled?:boolean;
};
export type StoredOperationFailure={category:FailureCategory;reason:string;safeToRetry:boolean;envelope?:OperationFailureEnvelope};
const categories:FailureCategory[]=['interruption','busy','network','credentialStore','authentication','usageLimit','providerOutage','invalidResponse','staleContext','uncertainEffect','applicationDefect','configuration','unknown'];
const transientCategories:FailureCategory[]=['busy','network','credentialStore','authentication','usageLimit','providerOutage'];
export class AutomationOperationError extends Error {
  constructor(public readonly category: FailureCategory, public readonly reason: string, public readonly safeToRetry = false, diagnostic = reason, public readonly envelope?:OperationFailureEnvelope) {
    super(diagnostic);
  }
}

// Only typed operation failures can grant automatic replay eligibility.
export function recoveryFor(error: unknown, previous?: RecoveryState, now = Date.now(), random = Math.random): RecoveryState {
  const typed = error instanceof AutomationOperationError ? error : undefined;
  const category = typed?.category ?? 'unknown';
  const attempt = (previous?.attempt ?? 0) + 1;
  const deferred = !!typed?.safeToRetry && transientCategories.includes(category);
  const delay = Math.min(3600_000, 30_000 * 2 ** Math.min(attempt - 1, 7));
  return {
    version: 1, category, attempt,
    reason: typed ? typed.reason : 'Inspect the saved diagnostic before recovery.',
    disposition: deferred ? 'deferred' : 'blocked',
    ...(deferred ? {nextEligibleAt: now + Math.max(Math.round(delay * (0.75 + random() * 0.5)),(typed?.envelope?.retryAfterSeconds??0)*1000)} : {}),
  };
}

export function shouldDiagnose(state?: RecoveryState,operation?:OperationFailureEnvelope): boolean {
  if(operation&&operation.category!=='invalidResponse'&&operation.category!=='unknown')return false;
  if(operation?.category==='unknown')return false;
  return !state || state.disposition === 'blocked' &&
    ['unknown', 'invalidResponse', 'configuration'].includes(state.category);
}

export function ciIdentity(run: GithubCiRun): string {
  return JSON.stringify([run.workflowId??run.name, run.id, run.runAttempt || 1, run.headSha]);
}

export function supersededCiFailure(run: GithubCiRun, observed: GithubCiRun[]): boolean {
  return ['failure', 'timed_out', 'startup_failure'].includes(run.conclusion || '') &&
    observed.some(next => next.id === run.id && (next.workflowId??next.name) === (run.workflowId??run.name) && next.headSha === run.headSha &&
      (next.runAttempt || 1) > (run.runAttempt || 1) && next.conclusion === 'success');
}


// Compatibility adapter for fixed native preflight errors. Provider prose is
// deliberately excluded and post-start errors never authorize a fresh replay.
export function nativeAgentFailure(error: unknown, beforeTurn: boolean): AutomationOperationError {
  const message = String(error);
  if (beforeTurn && (message === 'An agent is already running in this checkout' ||
      message === 'This conversation is still working in another client. Wait for its turn to finish before continuing here')) {
    return decodeOperationFailure({version:1,category:'busy',diagnostic:message,phase:'preTurn'})!;
  }
  if (message === 'This ChatGPT identity is disconnected. Reconnect it in Identities.' ||
      message === 'Reconnect the assigned ChatGPT account to restore usage information and agent execution.' ||
      message === 'The saved ChatGPT login does not match the assigned identity. Reconnect it before sending.' ||
      message === 'ChatGPT authentication was rejected. Reconnect this identity and retry; the conversation is preserved.') {
    return decodeOperationFailure({version:1,category:'authentication',diagnostic:message,phase:beforeTurn&&message!=='ChatGPT authentication was rejected. Reconnect this identity and retry; the conversation is preserved.'?'preTurn':'uncertain'})!;
  }
  if (beforeTurn && message.startsWith('ChatGPT credential storage is unavailable. ')) {
    return decodeOperationFailure({version:1,category:'credentialStore',diagnostic:message,phase:'preTurn'})!;
  }
  if (message === 'Agent executable not found. Open provider setup to install it.' ||
      message === 'Agent profile not found') {
    return new AutomationOperationError('applicationDefect', 'The configured agent or executable is unavailable.');
  }
  return new AutomationOperationError('unknown','Inspect the saved provider diagnostic.',false,message,{version:1,category:'unknown',diagnostic:message,phase:'uncertain'});
}

export function structuredProviderFailure(category: unknown): AutomationOperationError | undefined {
  switch (category) {
    case 'usageLimit': return new AutomationOperationError(category,'The assigned account reached a usage or rate limit.');
    case 'providerOutage': return new AutomationOperationError(category,'The provider reported temporary unavailability.');
    case 'network': return new AutomationOperationError(category,'The provider reported a connection failure.');
    case 'authentication': return new AutomationOperationError(category,'Reconnect the assigned account.');
    case 'configuration': return new AutomationOperationError(category,'The provider rejected the turn configuration.');
    case 'applicationDefect': return new AutomationOperationError(category,'The provider could not complete the operation.');
    default: return undefined;
  }
}

/** Native transport failures carry explicit effect phase. Unknown or malformed
 * envelopes never authorize an automatic fresh execution. */
export function decodeOperationFailure(value:unknown):AutomationOperationError|undefined{
  if(value instanceof AutomationOperationError)return value;
  if(!value||typeof value!=='object'||Array.isArray(value))return;
  const raw=value as Partial<OperationFailureEnvelope>;
  if(raw.version!==1||typeof raw.diagnostic!=='string'||!categories.includes(raw.category as FailureCategory)||
    !['preTurn','accepted','uncertain'].includes(raw.phase||''))return;
  const envelope:OperationFailureEnvelope={version:1,category:raw.category!,diagnostic:raw.diagnostic,
    phase:raw.phase!,...(raw.cancelled===true?{cancelled:true}:{}),...(typeof raw.sessionId==='string'&&raw.sessionId?{sessionId:raw.sessionId}:{}),
    ...(typeof raw.retryAfterSeconds==='number'&&Number.isFinite(raw.retryAfterSeconds)&&raw.retryAfterSeconds>=0?{retryAfterSeconds:raw.retryAfterSeconds}:{})};
  const reason=structuredProviderFailure(envelope.category)?.reason??
    (envelope.category==='busy'?'The original checkout or session is busy.':
    envelope.category==='credentialStore'?'Repair access to the system credential store.':
    envelope.category==='interruption'?'The provider operation was interrupted.':
    envelope.category==='staleContext'?'The original session or input is unavailable.':
    envelope.category==='invalidResponse'?'The provider returned an invalid response.':'Inspect the saved provider diagnostic.');
  return new AutomationOperationError(envelope.category,reason,!envelope.cancelled&&envelope.phase==='preTurn'&&transientCategories.includes(envelope.category),envelope.diagnostic,envelope);
}
export function storedOperationFailure(error:AutomationOperationError):StoredOperationFailure{
  return {category:error.category,reason:error.reason,safeToRetry:error.safeToRetry,envelope:error.envelope};
}
export function restoreOperationFailure(failure:StoredOperationFailure,diagnostic:string):AutomationOperationError{
  return decodeOperationFailure(failure.envelope)??new AutomationOperationError(failure.category,failure.reason,false,diagnostic);
}

/** Only typed, repeatable defect evidence can coalesce different run inputs. */
export function diagnosisGroup(log: AutomationLog, revision: string): string | undefined {
  const state=log.recovery;
  if (!revision || !state || !['configuration','invalidResponse'].includes(state.category) ||
      state.reason==='The provider rejected the turn configuration.') return;
  const account=log.conversation?.profile||log.retry?.job.accountsByRepository?.[log.repositoryId]?.profile||log.retry?.job.profile;
  if (!account) return;
  return JSON.stringify([log.automationId, revision, account.provider, account.id, state.category, state.reason]);
}

export function recoveryAccount(log:AutomationLog):string|undefined{
  const account=log.retry?.job.accountsByRepository?.[log.repositoryId]?.profile||log.retry?.job.profile||log.conversation?.profile;
  return account?JSON.stringify([account.provider,account.id]):undefined;
}
export function accountRetryTimes(logs:AutomationLog[]):Map<string,number>{
  const times=new Map<string,number>();
  for(const log of logs){
    const account=recoveryAccount(log);
    if(!account||log.dismissed||log.recovery?.disposition!=='deferred'||log.recovery.category==='busy')continue;
    times.set(account,Math.max(times.get(account)||0,log.recovery.nextEligibleAt||0));
  }
  return times;
}

/** A deferred run must retain its original input and be due independently
 * of the shared account backoff. */
export function eligibleDeferredRetry(log:AutomationLog,job:SavedPrompt|undefined,expired:boolean,retentionHours:number,now:number):boolean{
  const retry=log.retry;
  return !!(log.recovery?.disposition==='deferred'&&retry&&!log.emittedHandoffs?.length&&
    (retry.eventSha||retry.incoming||retry.ciRun||retry.feedback)&&job?.enabled&&
    now-log.createdAt<=retentionHours*3_600_000&&!log.dismissed&&!expired&&
    now>=(log.recovery.nextEligibleAt??Infinity));
}

/** Account-wide delays and the scheduler's attempts for this pass gate a due
 * run. Unbound runs have no shared account restriction. */
export function eligibleDeferredAccount(accountKey:string|undefined,accountAttempts:ReadonlySet<string>,accountTimes:ReadonlyMap<string,number>,now:number):boolean{
  return !accountKey||(!accountAttempts.has(accountKey)&&now>=(accountTimes.get(accountKey)||0));
}

/** Native delivery can reconcile interrupted or uncertain effects using the
 * original approval and receipt. The retry operation verifies that context. */
export function eligibleDeliveryReconciliation(log:AutomationLog,job:SavedPrompt|undefined,retentionHours:number,now:number):boolean{
  const retry=log.retry;
  return !!(retry?.job.gitAction==='deliver'&&job?.enabled&&
    (retry.interrupted||log.recovery?.category==='uncertainEffect')&&
    !retry.autoResumeAttempted&&!log.dismissed&&now-log.createdAt<=retentionHours*3_600_000);
}

/** Immutable inputs are logged separately from the outputs (which may change
 * the observed branch or SHA). A retry successor inherits this identity. */
export function recoveryInputKey(log:Pick<AutomationLog,'branch'|'commitSha'|'handoffName'|'handoffId'|'feedback'|'inputValues'>,ciRun?:GithubCiRun):string {
  const mail=log.feedback;
  return JSON.stringify([log.branch,log.commitSha,log.handoffName,log.handoffId,
    mail?[mail.folder,mail.validity,mail.uid,mail.messageId]:null,
    Object.entries(log.inputValues||{}).sort(([a],[b])=>a.localeCompare(b)),ciRun?ciIdentity(ciRun):null]);
}

// For read-only operations with no declared effects, a completed exact input
// and revision on the same account is sufficient evidence. Delivery and
// other writes require their operation-specific receipt or direct retry lineage.
export function equivalentReadOnlyCompletion(failed:AutomationLog,completed:AutomationLog):boolean{
  const job=failed.retry?.job;
  return !!job&&job.mode==='analyze'&&!job.emitsHandoffs?.length&&!job.declaredOutputs?.length&&
    !failed.feedback&&!failed.emittedHandoffs?.length&&!!failed.commitSha&&
    failed.automationId===completed.automationId&&failed.repositoryId===completed.repositoryId&&
    completed.status==='completed'&&completed.createdAt>failed.createdAt&&
    !!failed.definitionRevision&&failed.definitionRevision===completed.definitionRevision&&
    !!failed.recoveryInput&&failed.recoveryInput===completed.recoveryInput&&
    !!recoveryAccount(failed)&&recoveryAccount(failed)===recoveryAccount(completed);
}

export function unresolvedAutomationFailure(log:Pick<AutomationLog,'status'|'recovery'>):boolean{
  return log.status==='error'&&log.recovery?.disposition!=='recovered'&&log.recovery?.disposition!=='superseded';
}


/** The only post-acceptance automated retry is a continuation of the exact
 * saved provider session, with the existing interruption authorization. */
export function canResumeProviderFailure(failure:OperationFailureEnvelope|undefined,sessionId:string|undefined,
  options:{mode?:string;resumeInterrupted?:boolean;stopped?:boolean;mail?:boolean;emitted?:boolean}):boolean{
  return !!failure&&!failure.cancelled&&failure.phase!=='preTurn'&&
    ['network','usageLimit','providerOutage','authentication','interruption'].includes(failure.category)&&
    !!sessionId&&failure.sessionId===sessionId&&!options.stopped&&!options.mail&&!options.emitted&&
    options.resumeInterrupted!==false&&(options.mode==='analyze'||options.resumeInterrupted===true);
}

export const interruptedMessage='Interrupted before completion was recorded. Retry this run to resume its saved conversation and input.';

export function isInterruptedAutomation(log: Pick<AutomationLog,'retry'|'stderr'>){
  return !!log.retry?.interrupted||log.stderr===interruptedMessage;
}

type RetryChatEvidence=Pick<AgentChat,'session'|'stopRequested'>;

export function canResumeInterruptedAutomation(log:Pick<AutomationLog,'retry'|'stderr'|'conversation'>,chat?:RetryChatEvidence){
  const timedOut=/^Copilot timed out after (?:15 minutes|2 hours) of active execution\. The conversation is preserved\.$/m.test(log.stderr);
  return (isInterruptedAutomation(log)||timedOut)&&!!(log.conversation?.session||log.retry?.chatId&&chat?.session);
}

/** Automatic restart requires interruption evidence and a saved session.
 * The retry operation verifies the original session before dispatch. */
export function eligibleInterruptedResume(log:AutomationLog,job:SavedPrompt|undefined,chat:RetryChatEvidence|undefined,retentionHours:number,now:number):boolean{
  const retry=log.retry;
  if(!retry||!job?.enabled||job.resumeInterrupted===false||
    (log.recovery&&log.recovery.category!=='interruption')||
    now-log.createdAt>retentionHours*3_600_000||log.dismissed||
    retry.feedback||log.emittedHandoffs?.length||
    !isInterruptedAutomation(log)||!canResumeInterruptedAutomation(log,chat))return false;
  if(job.mode!=='analyze'&&job.resumeInterrupted!==true)return false;
  if(retry.job.mode!=='analyze'&&job.resumeInterrupted!==true)return false;
  if(retry.chatId&&chat?.stopRequested||log.conversation?.stopRequested||log.operationFailure?.cancelled)return false;
  return true;
}
