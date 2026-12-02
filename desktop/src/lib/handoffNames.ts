import { architectureReviewEnabled, automationConditionSets, emittedHandoff, isArchitectureApprovalOutput, projectTargets, validHandoffName } from './automationDefinition';
import type { SavedPrompt } from './savedPrompts';
import type { Repository } from '../types';

export type HandoffOutput = {
  id: string;
  name: string;
  conditional: boolean;
  flags?: string[];
  approvalOutput?: string;
  generated?: 'reviewed' | 'repair' | 'integrate';
};

export function outgoingHandoffs(job: SavedPrompt, repositoryId?: string): HandoffOutput[] {
  if (job.kind !== 'notification' && job.architectureRole === 'review') {
    if (job.kind === 'shell' || job.kind === 'git') return [];
    return [
      { id: 'review:repair', name: 'architecture-repair', conditional: true, flags: [], generated: 'repair' },
      { id: 'review:integrate', name: 'integrate', conditional: true, flags: ['architectureOnly'], generated: 'integrate' },
    ];
  }
  const occurrences = new Map<string, number>();
  const outputs: HandoffOutput[] = [];
  for (const value of job.emitsHandoffs || []) {
    const output = emittedHandoff(value);
    if (!validHandoffName(output.name) || (job.kind === 'notification' && output.conditional)) continue;
    const occurrence = occurrences.get(value) || 0;
    occurrences.set(value, occurrence + 1);
    outputs.push({ ...output, id: JSON.stringify(['declared', value, occurrence]) });
  }
  if (job.kind === 'notification' || !architectureReviewEnabled(job, repositoryId)) return outputs;
  const derived = outputs.filter(output => isArchitectureApprovalOutput(output.name)).map(output => ({
    id: JSON.stringify(['reviewed', output.id]), name: 'architecture-reviewed', conditional: true,
    flags: [], generated: 'reviewed' as const, approvalOutput: output.name,
  }));
  return [...outputs, ...derived];
}

export function incomingHandoffs(job: SavedPrompt) {
  const name = job.handoffName;
  if (!name || !validHandoffName(name)) return [];
  const occurrences = new Map<string, number>();
  return automationConditionSets(job).flatMap((conditions, setIndex) => {
    if (!conditions.includes('handoff')) return [];
    const signature = JSON.stringify([...conditions].sort());
    const count = occurrences.get(signature) || 0;
    occurrences.set(signature, count + 1);
    return [{ id: JSON.stringify([signature, count]), name, flags: job.handoffVariables || [], conditions, setIndex }];
  });
}

export function handoffCompatibility(output: HandoffOutput, flags: string[]) {
  if (!flags.length) return 'compatible';
  if (!output.flags) return 'uncertain';
  const available = output.flags;
  return flags.every(flag => available.includes(flag)) ? 'compatible' : 'incompatible';
}

export function knownHandoffNames(jobs: SavedPrompt[]) {
  const names = jobs.flatMap(job => [...incomingHandoffs(job).map(input => input.name), ...outgoingHandoffs(job).map(output => output.name)]);
  return [...new Set(names.filter(validHandoffName))].sort((a,b) => a.localeCompare(b));
}

export function handoffPairWarnings(jobs: SavedPrompt[], repositories: Repository[]) {
  const uses = new Map<string, { outputs: HandoffOutput[]; requirements: string[][] }>();
  const pairFor = (repositoryId: string, name: string) => {
    const key = `${repositoryId}\u0000${name}`;
    const pair = uses.get(key) || { outputs: [], requirements: [] };
    uses.set(key, pair);
    return pair;
  };
  for (const job of jobs) {
    const incoming = incomingHandoffs(job);
    for (const repositoryId of projectTargets(job, repositories)) {
      for (const input of incoming) pairFor(repositoryId, input.name).requirements.push(input.flags);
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
      pair.requirements.some(flags => !pair.outputs.some(output => handoffCompatibility(output, flags) !== 'incompatible')) ? 'flags' : undefined;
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
