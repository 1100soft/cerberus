import { architectureReviewEnabled, automationConditions, emittedHandoff, isArchitectureApprovalOutput, projectTargets, validHandoffName } from './automationDefinition';
import type { SavedPrompt } from './savedPrompts';
import type { Repository } from '../types';

type Output = { name: string; flags?: string[] };

function outgoingHandoffs(job: SavedPrompt, repositoryId?: string): Output[] {
  if (job.architectureRole === 'review') {
    return [{ name: 'architecture-repair', flags: [] }, { name: 'integrate', flags: ['architectureOnly'] }];
  }
  const outputs: Output[] = (job.emitsHandoffs || []).map(emittedHandoff)
    .filter(output => job.kind !== 'notification' || !output.conditional);
  if (job.kind !== 'notification' && architectureReviewEnabled(job, repositoryId) &&
      outputs.some(output => isArchitectureApprovalOutput(output.name))) {
    outputs.push({ name: 'architecture-reviewed', flags: [] });
  }
  return outputs;
}

function incomingName(job: SavedPrompt) {
  return automationConditions(job).includes('handoff') ? job.handoffName : undefined;
}

export function knownHandoffNames(jobs: SavedPrompt[]) {
  const names = jobs.flatMap(job => [incomingName(job) || '', ...outgoingHandoffs(job).map(output => output.name)]);
  return [...new Set(names.filter(validHandoffName))].sort((a,b) => a.localeCompare(b));
}

export function handoffPairWarnings(jobs: SavedPrompt[], repositories: Repository[]) {
  const uses = new Map<string, { outputs: Output[]; requirements: string[][] }>();
  const pairFor = (repositoryId: string, name: string) => {
    const key = `${repositoryId}\u0000${name}`;
    const pair = uses.get(key) || { outputs: [], requirements: [] };
    uses.set(key, pair);
    return pair;
  };
  for (const job of jobs) {
    const incoming = incomingName(job);
    for (const repositoryId of projectTargets(job, repositories)) {
      if (incoming && validHandoffName(incoming)) pairFor(repositoryId, incoming).requirements.push(job.handoffVariables || []);
      for (const output of outgoingHandoffs(job, repositoryId)) {
        if (validHandoffName(output.name)) pairFor(repositoryId, output.name).outputs.push(output);
      }
    }
  }

  const groups = new Map<string, string[]>();
  for (const [key, pair] of uses) {
    const [repositoryId, name] = key.split('\u0000');
    const direction = !pair.requirements.length ? 'trigger' :
      !pair.outputs.length ? 'emit' :
      pair.requirements.some(flags => !pair.outputs.some(output => !output.flags || flags.every(flag => output.flags!.includes(flag)))) ? 'flags' : undefined;
    if (!direction) continue;
    const group = `${name}\u0000${direction}`;
    groups.set(group, [...(groups.get(group) || []), repositoryId]);
  }
  return [...groups].map(([key, ids]) => {
    const [name, direction] = key.split('\u0000');
    const target = ids.length === 1 ? repositories.find(repo => repo.id === ids[0])?.displayName || ids[0] : `${ids.length} projects`;
    const need = direction === 'trigger' ? 'trigger an automation' : direction === 'emit' ? 'be emitted by an automation' : 'provide the required flags';
    return `${name} must ${need} for ${target}.`;
  });
}
