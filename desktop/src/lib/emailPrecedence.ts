import { automationConditions, automationConditionSets, commitBranchPatterns, explicitProjectIds } from './automationDefinition';
import type { SavedPrompt, Trigger } from './automationTypes';

export const validEmailRecipient = (value: string) => !value || /^[^\s<>,@]+@[^\s<>,@]+$/.test(value);
export const watchesEmail = (job: SavedPrompt) =>
  automationConditions(job).includes('feedback');
const folder = (job: SavedPrompt) =>
  job.feedbackPath?.filter(part => part !== '\0mailbox').join('/') || job.feedbackFolder || '';
const timing = new Set(['idleTime', 'afterIdle']);
const arrival = (set: Trigger[]) => set.filter(trigger => !timing.has(trigger));

export function triggerCompetitors(job: SavedPrompt, jobs: SavedPrompt[]) {
  return jobs.filter(other => other.id !== job.id &&
    (job.includeFutureRepositories || other.includeFutureRepositories ||
      explicitProjectIds(job).some(id => explicitProjectIds(other).includes(id))) &&
    automationConditionSets(job).some(left => automationConditionSets(other).some(right => {
      if (left.includes('manual') || right.includes('manual')) return false;
      const shared = arrival(left).filter(trigger => right.includes(trigger));
      if (!shared.length && !(left.every(trigger => timing.has(trigger)) && right.every(trigger => timing.has(trigger)))) return false;
      if (shared.length === 1 && shared[0] === 'commit' && job.commitContent && other.commitContent &&
          job.commitContent !== other.commitContent && job.architectureProducerId === other.architectureProducerId &&
          JSON.stringify([...(job.architecturePaths || [])].sort()) === JSON.stringify([...(other.architecturePaths || [])].sort())) return false;
      if (shared.includes('handoff') && job.handoffName !== other.handoffName) return false;
      if (shared.includes('feedback') && folder(job) && folder(other) && folder(job) !== folder(other)) return false;
      const github = ['commit', 'push', 'pullRequest', 'ciPass', 'ciFail'];
      if (shared.some(trigger => github.includes(trigger)) && !job.commitAllExcept && !other.commitAllExcept) {
        const a = commitBranchPatterns(job.commitBranch || '*');
        const b = commitBranchPatterns(other.commitBranch || '*');
        if (a.every(value => !value.includes('*')) && b.every(value => !value.includes('*')) && !a.some(value => b.includes(value))) return false;
      }
      return true;
    })));
}

export function triggerConflict(job: SavedPrompt, jobs: SavedPrompt[]) {
  return triggerCompetitors(job, jobs).filter(other => other.enabled).some(other =>
    job.emailPriority === undefined || other.emailPriority === undefined);
}

export function compactPriorities(values: number[]) {
  const levels = [...new Set(values)].sort((a, b) => a - b);
  return values.map(value => levels.indexOf(value) + 1);
}

export function matchesRecipient(job: SavedPrompt, recipients: string[]) {
  return !job.emailRecipient || recipients.some(address => address.toLowerCase() === job.emailRecipient?.toLowerCase());
}


export function matchesEmailState(job:SavedPrompt,mail:{read?:boolean;starred?:boolean}){
  switch(job.emailState){
    case 'read':return mail.read===true;
    case 'unread':return mail.read===false;
    case 'starred':return mail.starred===true;
    case 'unstarred':return mail.starred===false;
    default:return true;
  }
}
export function triggerPriorityGroup(job: SavedPrompt, jobs: SavedPrompt[]) {
  const group = [job];
  const visited = new Set([job.id]);
  for (const rule of group) {
    for (const other of triggerCompetitors(rule, jobs)) {
      if (visited.has(other.id)) continue;
      visited.add(other.id);
      group.push(other);
    }
  }
  return group;
}

export const higherEmailPriority = (candidate: SavedPrompt, current: SavedPrompt) =>
  (candidate.emailPriority ?? Infinity) < (current.emailPriority ?? Infinity);

export const preemptsEmailAtPoll = (candidate: SavedPrompt, current: SavedPrompt) =>
  higherEmailPriority(candidate, current) &&
  automationConditionSets(candidate).some(set => set.length === 1 && set[0] === 'feedback');

export const preemptsSharedTrigger = (candidate: SavedPrompt, current: SavedPrompt) =>
  (candidate.emailPriority ?? 1) < (current.emailPriority ?? 1);
