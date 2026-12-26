import type { AutomationLog, GithubCiRun } from './api';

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

export class AutomationOperationError extends Error {
  constructor(public readonly category: FailureCategory, public readonly reason: string, public readonly safeToRetry = false, diagnostic = reason) {
    super(diagnostic);
  }
}

// Only typed operation failures can grant automatic replay eligibility.
export function recoveryFor(error: unknown, previous?: RecoveryState, now = Date.now(), random = Math.random): RecoveryState {
  const typed = error instanceof AutomationOperationError ? error : undefined;
  const category = typed?.category ?? 'unknown';
  const attempt = (previous?.attempt ?? 0) + 1;
  const deferred = !!typed?.safeToRetry && ['busy', 'network', 'credentialStore', 'authentication', 'usageLimit', 'providerOutage'].includes(category);
  const delay = Math.min(3600_000, 30_000 * 2 ** Math.min(attempt - 1, 7));
  return {
    version: 1, category, attempt,
    reason: typed ? typed.reason : 'Inspect the saved diagnostic before recovery.',
    disposition: deferred ? 'deferred' : 'blocked',
    ...(deferred ? {nextEligibleAt: now + Math.round(delay * (0.75 + random() * 0.5))} : {}),
  };
}

export function shouldDiagnose(state?: RecoveryState): boolean {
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
    return new AutomationOperationError('busy', 'The original checkout or session is busy.', true);
  }
  if (message === 'This ChatGPT identity is disconnected. Reconnect it in Identities.' ||
      message === 'Reconnect the assigned ChatGPT account to restore usage information and agent execution.' ||
      message === 'The saved ChatGPT login does not match the assigned identity. Reconnect it before sending.' ||
      message === 'ChatGPT authentication was rejected. Reconnect this identity and retry; the conversation is preserved.') {
    return new AutomationOperationError('authentication', 'Reconnect the original account.', beforeTurn);
  }
  if (beforeTurn && message.startsWith('ChatGPT credential storage is unavailable. ')) {
    return new AutomationOperationError('credentialStore','Repair access to the system credential store.',true);
  }
  if (message === 'Agent executable not found. Open provider setup to install it.' ||
      message === 'Agent profile not found') {
    return new AutomationOperationError('applicationDefect', 'The configured agent or executable is unavailable.');
  }
  return new AutomationOperationError('unknown', 'Inspect the saved provider diagnostic.');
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
