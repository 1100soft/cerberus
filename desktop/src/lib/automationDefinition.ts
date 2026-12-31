import { mailboxFolderScope } from './mailboxPath';
import type { SavedPrompt, Trigger } from './automationTypes';
import type { Repository } from '../types';
import type { GithubCiRun } from './api';

// Pure definition rules shared by config, editor, topology, scheduler, mail, and handoff callers.
export function automationConditionSets(job: SavedPrompt): Trigger[][] {
  if (job.conditionSets?.length) return job.conditionSets;
  // Some saved jobs have only a trigger or an older conditions list.
  return [job.conditions?.length && job.conditions[0] === job.trigger ? job.conditions : [job.trigger]];
}

export function automationConditions(job: SavedPrompt): Trigger[] {
  return [...new Set(automationConditionSets(job).flat())];
}

const exclusiveConditions = new Set<Trigger>(['commit', 'ciPass', 'ciFail', 'feedback']);

export function conditionsCompatible(current: Trigger[], next: Trigger) {
  if (current.includes(next) || next === 'manual' || current.includes('manual')) return false;
  if (exclusiveConditions.has(next) && current.some(item => exclusiveConditions.has(item))) return false;
  return true;
}

const supportedTriggers = new Set<Trigger>([
  'automationFailed', 'feedback', 'manual', 'interval', 'afterIdle', 'fileChange', 'changeCount',
  'commit', 'ciPass', 'ciFail', 'handoff', 'idleTime', 'push', 'pullRequest',
]);

export function validConditionSets(conditionSets: unknown, preserveManualAlternative = false): conditionSets is Trigger[][] {
  if (!Array.isArray(conditionSets) || conditionSets.length === 0) return false;
  return conditionSets.every(set => {
    if (!Array.isArray(set) || !set.length) return false;
    // Manual can stand alone, or remain as an alternative when migrating older definitions.
    if (set.includes('manual')) return set.length === 1 && (conditionSets.length === 1 || preserveManualAlternative);
    return set.every((condition, index) =>
      supportedTriggers.has(condition) && conditionsCompatible(set.slice(0, index), condition));
  });
}

export function validHandoffName(name: string) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name);
}

export function emittedHandoff(value: string) {
  const conditional = value.startsWith('(') && value.endsWith(')');
  return { name: conditional ? value.slice(1, -1) : value, conditional };
}

export function validEmittedHandoff(value: string) {
  return validHandoffName(emittedHandoff(value).name);
}

export function commitBranchPatterns(value: string) {
  return value.split(',').map(part => part.trim()).filter(Boolean);
}

export function validCommitBranchPatterns(value: string) {
  const patterns = commitBranchPatterns(value);
  if (patterns.length === 0) return false;
  return patterns.every(pattern => !pattern.startsWith('/') && !pattern.endsWith('/') &&
    !pattern.includes('..') && ![...pattern].some(char => /\s/.test(char) || '~^:?[]\\'.includes(char)));
}

export function matchesCommitBranch(branch: string, patterns: string, allExcept = false) {
  const matched = commitBranchPatterns(patterns).some(pattern=>new RegExp(`^${pattern.split('*').map(part=>part.replace(/[|\\{}()[\]\^$+?.]/g,'\\$&')).join('.*')}$`).test(branch));
  return allExcept ? !matched : matched;
}

// Match CI facts against the same branch and creation-time rules at intake and dispatch.
export function ciRunMatchesBranchAndTime(job: SavedPrompt, run: GithubCiRun) {
  const updated = Date.parse(run.updatedAt);
  const since = job.ciSince === undefined ? 0 : job.ciSince;
  return Number.isFinite(updated) && updated >= Math.floor(since / 1000) * 1000 &&
    matchesCommitBranch(run.headBranch || '', job.commitBranch || '*', job.commitAllExcept);
}

export function matchingCiCondition(job: SavedPrompt, run: GithubCiRun) {
  // Preserve the first matching trigger in definition order. The scheduler queues
  // that trigger in each matching set, keeping partial AND rows independent.
  const condition = automationConditions(job).find(condition =>
    condition === 'ciPass' && run.conclusion === 'success' ||
    condition === 'ciFail' && (run.conclusion === 'failure' || run.conclusion === 'timed_out' ||
      run.conclusion === 'startup_failure'));
  if (condition && ciRunMatchesBranchAndTime(job, run)) return condition;
}

export const normalizeHandoffName = (value: string) => value.trim().toLowerCase();
export const validHandoffFlag = (name: string) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);

export function handoffOutputsError(kind: SavedPrompt['kind'], outputs: string[]) {
  if (outputs.some(value => !validEmittedHandoff(value))) return 'Enter valid outgoing handoff names.';
  const names = outputs.map(value => emittedHandoff(value).name.toLowerCase());
  if (new Set(names).size !== names.length) return 'List each outgoing handoff name only once.';
  if (kind === 'notification' && outputs.some(value => emittedHandoff(value).conditional))
    return 'Conditional handoffs need an Agent or Script action.';
  if (kind === 'shell') {
    const variables = names.map(name => name.replaceAll('-', '_'));
    if (new Set(variables).size !== variables.length || variables.includes('input'))
      return 'Outgoing handoff names must have distinct shell variables and cannot use the reserved input variable.';
  }
  return '';
}

export const completedProducerHandoffs = new Set([
  'publish', 'integrate', 'architecture-reviewed', 'architecture-check', 'architecture-repair',
  'delivery-fallback', 'release-ready',
]);

export function requiresCompletedHandoffProducer(job: SavedPrompt, name: string) {
  if (job.gitAction === 'deliver' || name === 'delivery-fallback' || name === 'release-ready') return true;
  return !!job.architectureRole && completedProducerHandoffs.has(name);
}

export const emailRoles = ['guard', 'triage', 'support', 'feedback', 'follow-up', 'admin', 'security', 'expense', 'review'] as const;

export function emailRoleDefinitionError(
  job: Pick<SavedPrompt, 'emailRole' | 'kind' | 'scope' | 'requiresMailbox' | 'inboxBatch' | 'handoffName' | 'emitsHandoffs' | 'feedbackPath'>,
  sets: Trigger[][],
) {
  if (job.emailRole === undefined) return '';
  const invalidRoleMessage =
    'Email roles require a mailbox-only agent with an email, screened triage handoff, or manual Inbox trigger.';
  if (!emailRoles.includes(job.emailRole) || job.kind !== 'prompt' || job.scope === 'app' || !job.requiresMailbox)
    return invalidRoleMessage;
  const hasEligibleConditionSets = sets.every(set => {
    if (job.emailRole === 'triage') return job.handoffName === 'triage' && set.includes('handoff');
    return set.includes('feedback') ||
      job.emailRole === 'guard' && job.inboxBatch === true && set.includes('manual');
  });
  if (!hasEligibleConditionSets) return invalidRoleMessage;
  if (job.emailRole === 'expense') {
    const feedbackPath = job.feedbackPath;
    if (feedbackPath?.[0] !== mailboxFolderScope || feedbackPath.length < 2 ||
        feedbackPath.at(-1)?.toUpperCase() === 'INBOX')
      return 'Expense roles require an explicit screened queue outside Inbox.';
  }
  if ((job.emitsHandoffs || []).some(output => job.emailRole !== 'guard' || output !== '(triage)'))
    return 'Mail roles may emit only the conditional screening handoff from the guard.';
  return '';
}

export function nativeMailMoveDefinitionError(
  job: Pick<SavedPrompt, 'nativeMailMove' | 'kind' | 'scope' | 'emailRecipient' | 'declaredOutputs' | 'feedbackPath' | 'emitsHandoffs'>,
  sets: Trigger[][],
) {
  if (!job.nativeMailMove) return '';
  const invalidMoveMessage =
    'Native mail moves require a single explicit source folder and one distinct destination, without recipient filtering.';
  if (job.kind !== 'notification' || job.scope === 'app' || job.emitsHandoffs?.length || job.emailRecipient ||
      job.feedbackPath?.[0] !== mailboxFolderScope || job.feedbackPath.length < 2)
    return invalidMoveMessage;
  const hasOneFeedbackCondition = sets.length === 1 && sets[0].length === 1 && sets[0][0] === 'feedback';
  if (!hasOneFeedbackCondition) return invalidMoveMessage;
  const hasDistinctMailMoveOutput = job.declaredOutputs?.length === 1 &&
    job.declaredOutputs[0].kind === 'mail-move' &&
    JSON.stringify(job.feedbackPath) !== JSON.stringify(job.declaredOutputs[0].destination);
  if (!hasDistinctMailMoveOutput) return invalidMoveMessage;
  return '';
}

export function nativeDeliveryDefinitionError(
  job: Pick<SavedPrompt, 'kind' | 'gitAction' | 'deliveryMerge' | 'scope' | 'handoffName' | 'emitsHandoffs'>,
  sets: Trigger[][],
) {
  if (job.gitAction !== 'deliver') {
    if (job.deliveryMerge !== undefined) return 'Merge policy requires native delivery.';
    return '';
  }
  if (job.kind !== 'git' || job.scope === 'app' || !['publish', 'integrate'].includes(job.handoffName || '') ||
      sets.some(set => !set.includes('handoff')))
    return 'Native delivery requires a publish or integrate handoff in every condition set.';
  if (!job.emitsHandoffs?.includes('(delivery-fallback)'))
    return 'Add the conditional delivery-fallback output before running Delivery.';
  if ((job.emitsHandoffs || []).some(value => !['(delivery-fallback)', '(release-ready)'].includes(value)))
    return 'Native delivery supports conditional delivery-fallback and release-ready outputs.';
  return '';
}

// Rules every start path checks before a saved definition may run.
export function runtimeDefinitionError(job: SavedPrompt) {
  const sets = automationConditionSets(job);
  return nativeDeliveryDefinitionError(job, sets) || emailRoleDefinitionError(job, sets) ||
    nativeMailMoveDefinitionError(job, sets);
}

export function nativeReleaseSubscriptionError(job: SavedPrompt, jobs: SavedPrompt[]) {
  if (job.gitAction !== 'deliver' || !job.emitsHandoffs?.includes('(release-ready)')) return '';
  const consumers = jobs.filter(rule => rule.id !== job.id && rule.scope !== 'app' && (!job.enabled || rule.enabled) &&
    rule.handoffName === 'release-ready' && automationConditions(rule).includes('handoff') &&
    ['release', 'releaseReady'].every(flag => rule.handoffVariables?.includes(flag)));
  const covered = job.includeFutureRepositories ? consumers.some(rule => rule.includeFutureRepositories) :
    explicitProjectIds(job).every(project =>
      consumers.some(rule => rule.includeFutureRepositories || explicitProjectIds(rule).includes(project)));
  return covered ? '' : 'Configure a release-ready subscriber requiring release and releaseReady for every Delivery project.';
}

export function explicitProjectIds(job: Pick<SavedPrompt, 'repositoryId' | 'repositoryIds'>) {
  return job.repositoryIds?.length ? job.repositoryIds : [job.repositoryId].filter(Boolean);
}

type ProjectScope = Pick<SavedPrompt, 'repositoryId' | 'repositoryIds' | 'includeFutureRepositories'>;
type Project = Pick<Repository, 'id' | 'localPresent' | 'localPath'>;

export const localAutomationProjects = <T extends Project>(repositories: T[]) =>
  repositories.filter(repo => repo.localPresent !== false && !!repo.localPath);

export function targetsProject(job: ProjectScope, repositoryId: string, inLiveScope: (id: string) => boolean) {
  return job.includeFutureRepositories ? inLiveScope(repositoryId) : explicitProjectIds(job).includes(repositoryId);
}

export function projectTargets(job: ProjectScope, repositories: Project[], live = job.includeFutureRepositories) {
  return [...new Set(live ? localAutomationProjects(repositories).map(repo => repo.id) : explicitProjectIds(job))];
}

export function architectureReviewEnabled(job: SavedPrompt, repositoryId?: string) {
  return !!job.architectureReview && (!repositoryId || !job.architectureProjectIds || job.architectureProjectIds.includes(repositoryId));
}

export function hasStagedArchitectureReview(
  jobs: SavedPrompt[], inProject: (job: SavedPrompt) => boolean,
) {
  const hasStage = (role: SavedPrompt['architectureRole'], handoff: string) => jobs.some(job =>
    job.enabled && job.architectureRole === role && job.handoffName === handoff &&
    automationConditions(job).includes('handoff') && inProject(job));
  return hasStage('maintain', 'architecture-reviewed') &&
    hasStage('review', 'architecture-check') && hasStage('repair', 'architecture-repair');
}

export function isArchitectureApprovalOutput(name: string) {
  return name === 'publish' || name === 'integrate' || name === 'architecture-local-approved';
}

export function usesLiveManualScope(job: Pick<SavedPrompt, 'trigger' | 'includeFutureRepositories'>) {
  return job.trigger === 'manual' || !!job.includeFutureRepositories;
}

export function automationRequiresMailbox(job: SavedPrompt) {
  return !!job.requiresMailbox || automationConditions(job).includes('feedback');
}

export function matchesArchitectureProducer(
  job: Pick<SavedPrompt, 'id' | 'reuseSession' | 'sessionGroup'>,
  producer: string,
) {
  return job.id === producer || !!job.reuseSession && job.sessionGroup === producer;
}

export type MailMoveOutput = { kind: 'mail-move'; destination: string[] };
export type DeclaredOutput = { kind: 'commit' } | MailMoveOutput;

export function validDeclaredOutputs(value: unknown): value is DeclaredOutput[] {
  if (!Array.isArray(value)) return false;
  const seen = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || !Object.hasOwn(entry, 'kind')) return false;
    const keys = Object.keys(entry);
    if (entry.kind === 'commit') {
      if (keys.length !== 1 || seen.has('commit')) return false;
      seen.add('commit');
      continue;
    }
    if (entry.kind !== 'mail-move') return false;
    const path = entry.destination;
    if (keys.length !== 2 || !Object.hasOwn(entry, 'destination') || !Array.isArray(path) ||
        path[0] !== mailboxFolderScope || path.length < 2 ||
        !path.slice(1).every(part => typeof part === 'string' && !!part.trim() && !/[\r\n\0]/.test(part))) return false;
    const key = JSON.stringify(path);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

export function matchingConditionSets(job: SavedPrompt, trigger: Trigger) {
  const occurrences = new Map<string, number>();
  return automationConditionSets(job).flatMap((conditions, setIndex) => {
    if (!conditions.includes(trigger)) return [];
    // Sorting makes a set's identity stable if its condition order changes; the count keeps duplicates distinct.
    const signature = JSON.stringify([...conditions].sort());
    const count = occurrences.get(signature) || 0;
    occurrences.set(signature, count + 1);
    return [{ id: JSON.stringify([signature, count]), conditions, setIndex }];
  });
}

export function ciInfrastructureDefinitionError(
  job: Pick<SavedPrompt, 'retryCiInfrastructure' | 'scope'>,
  sets: Trigger[][],
): string {
  return job.retryCiInfrastructure !== undefined &&
    (job.scope === 'app' || sets.length !== 1 || sets[0].length !== 1 || sets[0][0] !== 'ciFail')
    ? 'Infrastructure retry requires a standalone CI failure condition.'
    : '';
}
