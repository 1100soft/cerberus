import { architectureReviewEnabled, matchingConditionSets, emittedHandoff, isArchitectureApprovalOutput, projectTargets, validHandoffName } from './automationDefinition';
import type { SavedPrompt } from './automationTypes';
import type { Repository } from '../types';

export type HandoffOutput = {
  id: string;
  name: string;
  conditional: boolean;
  flags?: string[];
  knownTrueFlags?: string[];
  knownFalseFlags?: string[];
  declarationIndex?: number;
  generated?: 'reviewed' | 'repair' | 'integrate' | 'check' | 'publish';
};

/** coordination.rs emits these itself, and sets these flags on a verdict. */
const submittedHandoffs = ['checkpoint-ready', 'plan-update', 'task-assigned'];
const appFlags: Record<string, string[]> = { 'checkpoint-reviewed': ['accepted', 'revise', 'blocked'] };

export function outgoingHandoffs(job: SavedPrompt, repositoryId?: string): HandoffOutput[] {
  if (job.kind !== 'notification' && job.architectureRole === 'review') {
    if (job.kind === 'shell' || job.kind === 'git') return [];
    return [
      ...(job.handoffName==='architecture-check'? [
        {id:'review:publish',name:'publish',conditional:true,generated:'publish' as const},
        {id:'review:combined',name:'integrate',conditional:true,generated:'integrate' as const},
      ]:[]),
      { id: 'review:repair', name: 'architecture-repair', conditional: true, flags: [], generated: 'repair' },
      { id: 'review:integrate', name: 'integrate', conditional: true, flags: ['architectureOnly'], generated: 'integrate' },
    ];
  }
  const names = new Set<string>();
  const outputs: HandoffOutput[] = [];
  for (const [declarationIndex,value] of (job.emitsHandoffs || []).entries()) {
    const output = emittedHandoff(value);
    if (!validHandoffName(output.name) || (job.kind === 'notification' && output.conditional)) continue;
    if (names.has(output.name)) continue;
    names.add(output.name);
    const nativeFlags=job.gitAction==='deliver'?(output.name==='delivery-fallback'?{
      knownTrueFlags:[job.handoffName==='publish'?'nativePublish':'nativeIntegrate'],
      knownFalseFlags:[job.handoffName==='publish'?'nativeIntegrate':'nativePublish'],
    }:output.name==='release-ready'?{knownTrueFlags:['release','releaseReady']}:{}):{};
    outputs.push({ ...output, ...(appFlags[output.name] && { flags: appFlags[output.name] }), ...nativeFlags, declarationIndex, id: JSON.stringify(['declared', output.name]) });
  }
  if (job.kind !== 'notification' && architectureReviewEnabled(job, repositoryId) &&
    !names.has('architecture-reviewed') && outputs.some(output => isArchitectureApprovalOutput(output.name))) {
    outputs.push({id: 'architecture-reviewed', name: 'architecture-reviewed', conditional: true, flags: [], generated: 'reviewed'});
  }
  if ((job.architectureRole==='maintain'||job.architectureRole==='repair') &&
      job.kind!=='notification'&&job.kind!=='git'&&job.kind!=='shell') {
    outputs.push(
      {id:'architecture:check',name:'architecture-check',conditional:true,generated:'check'},
      {id:'architecture:repair',name:'architecture-repair',conditional:true,generated:'repair'},
      {id:'architecture:publish',name:'publish',conditional:true,generated:'publish'},
      {id:'architecture:integrate',name:'integrate',conditional:true,generated:'integrate'},
    );
  }
  return outputs;
}

export function incomingHandoffs(job: SavedPrompt) {
  const name = job.handoffName;
  if (!name || !validHandoffName(name)) return [];
  return matchingConditionSets(job, 'handoff').map(set => ({...set, name, flags: job.handoffVariables || []}));
}

export function handoffCompatibility(output: HandoffOutput, flags: string[]) {
  if (!flags.length) return 'compatible';
  if(output.knownFalseFlags?.some(flag=>flags.includes(flag)))return 'incompatible';
  if(output.knownTrueFlags&&flags.every(flag=>output.knownTrueFlags!.includes(flag)))return 'compatible';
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
      !pair.outputs.length ? (submittedHandoffs.includes(name) ? undefined : 'emit') :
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
