import {folderPathLabel, mailboxFolderScope, resolveFeedbackFolder} from './feedbackFolderPaths';
import {preemptsEmailAtPoll, preemptsSharedTrigger, triggerCompetitors, triggerConflict} from './emailPrecedence';
import type {MailboxConfig, MailFolder} from './feedback';
import { architectureReviewEnabled, hasStagedArchitectureReview, isArchitectureApprovalOutput, automationConditionSets, automationRequiresMailbox, localAutomationProjects, matchesArchitectureProducer, matchingConditionSets, targetsProject } from './automationDefinition';
import { handoffCompatibility, incomingHandoffs, outgoingHandoffs, type HandoffOutput } from './handoffNames';
import type { SavedPrompt, Trigger } from './automationTypes';
import type { Repository } from '../types';

export type MailboxAvailability = 'checking' | 'available' | 'unavailable' | 'failed';
export type ManualEligibility = 'eligible' | 'ineligible' | 'pending';
type TopologyOutput = (HandoffOutput & {kind: 'handoff'}) |
  {kind: 'commit'; id: 'declared-commit'; name: 'May commit'; conditional: false} |
  {kind: 'mail-move'; id: string; name: string; destination: string[]; conditional: false};
export type TopologyEvent = {id: string; title: string; setIndex: number; condition: Trigger};

export type TopologyNode = {
  id: string;
  title: string;
  automationType: 'agent' | 'script' | 'notification' | 'delivery';
  enabled: boolean;
  externalTrigger: boolean;
  events: TopologyEvent[];
  eligibility?: ManualEligibility;
  mailbox?: MailboxAvailability;
  outputs: (TopologyOutput & { matched: boolean; folderMatch?: 'missing' | 'unresolved' })[];
};
export type TopologyEdge = {
  id: string;
  from: string;
  to: string;
  trigger: 'handoff' | 'commit' | 'feedback';
  output: TopologyOutput;
  input: ReturnType<typeof matchingConditionSets>[number] & {flags: string[]};
  compatibility: 'compatible' | 'uncertain';
  mailbox?: MailboxAvailability;
  folderMatch?: 'matched' | 'unresolved';
  precedence?: { id: string; title: string; priority?: number; recipient?: string; state?: SavedPrompt['emailState']; phase: 'poll' | 'dispatch' }[];
  filters: Pick<SavedPrompt, 'commitBranch' | 'commitAllExcept' | 'commitContent' | 'architectureProducerId' | 'feedbackPath' | 'feedbackFolder' | 'emailRecipient' | 'emailState'>;
};

export function inTopologyProject(job: SavedPrompt, project: Repository) {
  const local = () => localAutomationProjects([project]).length > 0;
  return job.trigger === 'manual' ? local() : targetsProject(job, project.id, local);
}

function externalConditionSets(job: SavedPrompt) {
  const producerScopedCommit = job.architectureProducerId &&
    (job.commitContent === 'architecture' || job.commitContent === 'architectureInvalid');
  return automationConditionSets(job).flatMap((conditions, setIndex) =>
    conditions.length && !conditions.includes('handoff') && !conditions.includes('afterIdle') &&
    !(producerScopedCommit && conditions.includes('commit')) ? [{conditions, setIndex}] : []);
}

function topologyEvents(job: SavedPrompt, sets: ReturnType<typeof externalConditionSets>): TopologyEvent[] {
  const labels: Record<Trigger, string> = { automationFailed:'Automation failed',
    feedback: 'Email', manual: 'Manual', interval: 'Interval', afterIdle: 'After work completes',
    fileChange: 'File change', changeCount: 'Changed lines', commit: 'Commit',
    ciPass: 'CI passes', ciFail: 'CI fails', handoff: 'Handoff', idleTime: 'Idle time',
    push: 'Push', pullRequest: 'Pull request',
  };
  return sets.filter(set => !set.conditions.includes('manual')).map(({conditions, setIndex}) => {
    const filters = edgeFilters(job, conditions);
    const folder = filters.feedbackPath?.length ? folderPathLabel(filters.feedbackPath) : filters.feedbackFolder;
    const details = [filters.commitContent, filters.commitBranch &&
      (filters.commitAllExcept ? 'except ' + filters.commitBranch : filters.commitBranch),
      filters.emailRecipient, filters.emailState, folder, conditions.includes('interval') && job.minutes + ' min'];
    const title = [conditions.map(condition => labels[condition]).join(' + '), ...details].filter(Boolean).join(' · ');
    return {id: JSON.stringify(['event', job.id, setIndex]), title, setIndex, condition: conditions[0]};
  });
}

function edgeFilters(job: SavedPrompt, conditions: TopologyEdge['input']['conditions']): TopologyEdge['filters'] {
  const mail = conditions.includes('feedback');
  const branchEvent = conditions.some(condition => ['commit', 'push', 'pullRequest', 'ciPass', 'ciFail'].includes(condition));
  const filters: TopologyEdge['filters'] = {};
  // The scheduler falls back to the checkout branch for non-email sets.
  // Branch-bearing events are filtered at arrival even within email sets.
  const branch = job.commitBranch || '*';
  if ((!mail || branchEvent) && (branch !== '*' || job.commitAllExcept)) {
    filters.commitBranch = branch;
    filters.commitAllExcept = job.commitAllExcept;
  }
  if (conditions.includes('commit')) {
    filters.commitContent = job.commitContent;
    if (job.commitContent === 'architecture' || job.commitContent === 'architectureInvalid') {
      filters.architectureProducerId = job.architectureProducerId;
    }
  }
  if (mail) {
    filters.feedbackPath = job.feedbackPath;
    filters.feedbackFolder = job.feedbackFolder;
    filters.emailRecipient = job.emailRecipient;
    filters.emailState = job.emailState;
  }
  return filters;
}

export type TopologyFolders = {config: MailboxConfig; nodes: MailFolder[]};

function resolveTopologyFolder(folders: TopologyFolders | undefined, rule: Pick<SavedPrompt,'feedbackPath' | 'feedbackFolder'>) {
  if (!folders) return undefined;
  try {
    return resolveFeedbackFolder(folders.config, folders.nodes, rule);
  } catch {
    return null;
  }
}

export function deriveAutomationTopology(
  definitions: SavedPrompt[],
  catalog: Repository[],
  projectId: string | undefined,
  manual: ReadonlyMap<string, ManualEligibility>,
  mailbox: MailboxAvailability = 'checking',
  folders?: TopologyFolders,
) {
  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  const project = catalog.find(item => item.id === projectId);
  if (!project) return { nodes, edges };

  type Consumer = {job: SavedPrompt; node: TopologyNode; input: TopologyEdge['input']};
  const consumers = new Map<string, Consumer[]>();
  const commitConsumers: Consumer[] = [];
  const emailConsumers: (Consumer & {folder: string | null | undefined})[] = [];
  const stagedArchitecture = hasStagedArchitectureReview(definitions, job => inTopologyProject(job, project));
  const jobsById = new Map(definitions.map(job => [job.id,job]));
  for (const job of definitions) {
    const eligibility = job.trigger === 'manual' ? manual.get(job.id) || 'pending' : undefined;
    if (eligibility === 'ineligible' || !inTopologyProject(job, project)) continue;
    const entrySets = externalConditionSets(job);
    const stagedReview = stagedArchitecture && architectureReviewEnabled(job, project.id);
    const handoffOutputs = outgoingHandoffs(job, project.id)
      .filter(output => !stagedReview || output.name !== 'architecture-local-approved')
      .map(output => stagedReview && isArchitectureApprovalOutput(output.name)
        ? {...output, conditional:true} : output);
    const node: TopologyNode = { id: job.id, title: job.title,
      automationType: job.gitAction==='deliver'?'delivery':job.kind==='notification'?'notification':job.kind==='shell'||job.kind==='git'?'script':'agent', enabled: job.enabled, externalTrigger: entrySets.length > 0, events: topologyEvents(job, entrySets), eligibility,
      mailbox: automationRequiresMailbox(job) ? mailbox : undefined,
      outputs: handoffOutputs.map(output => ({ ...output, kind: 'handoff', matched: false })) };
    const declared = job.declaredOutputs || [];
    const outputs = job.gitAction==='deliver'&&job.deliveryMerge&&!declared.some(output=>output.kind==='commit')
      ? [...declared,{kind:'commit' as const}] : declared;
    for (const output of outputs) {
      if (output.kind === 'commit') {
        node.outputs.push({kind: 'commit', id: 'declared-commit', name: 'May commit', conditional: false, matched: false});
      } else {
        node.outputs.push({...output, id: JSON.stringify(['mail-move', output.destination]),
          name: `${job.nativeMailMove?'Move':'May move'} mail to ${folderPathLabel(output.destination)}`, conditional: false, matched: false});
      }
    }
    nodes.push(node);
    if (eligibility === 'pending') continue;
    for (const set of matchingConditionSets(job, 'commit')) commitConsumers.push({job, node, input: {...set, flags: []}});
    const emailSets = matchingConditionSets(job, 'feedback');
    if (emailSets.length) {
      const folder = resolveTopologyFolder(folders, job);
      for (const set of emailSets) emailConsumers.push({job, node, folder, input: {...set, flags: []}});
    }
    for (const input of incomingHandoffs(job)) {
      const group = consumers.get(input.name) || [];
      group.push({ job, node, input });
      consumers.set(input.name, group);
    }
  }
  const eligibleEmail = mailbox !== 'available' || !folders ? [] :
    emailConsumers.filter(candidate => candidate.folder && candidate.job.enabled &&
      !triggerConflict(candidate.job, definitions));
  for (const node of nodes) {
    if (node.eligibility === 'pending') continue;
    for (const output of node.outputs) {
      if (output.kind === 'mail-move') {
        const destination = resolveTopologyFolder(folders, {feedbackPath: output.destination});
        if (destination === null) {
          output.folderMatch = 'missing';
          continue;
        }
        if (destination === undefined) output.folderMatch = 'unresolved';
        const eligible = destination == null ? [] : eligibleEmail.filter(candidate => candidate.folder === destination);
        for (const {job, node: target, folder, input} of emailConsumers) {
          if (folder === null || (folder !== undefined && destination !== undefined && folder !== destination)) continue;
          if (!folders && job.feedbackPath?.[0] === mailboxFolderScope &&
              JSON.stringify(job.feedbackPath) !== JSON.stringify(output.destination)) continue;
          const precedence = new Map<string, NonNullable<TopologyEdge['precedence']>[number]>();
          for (const candidate of eligible) {
            if (candidate.job.id === job.id || precedence.has(candidate.job.id)) continue;
            const poll = preemptsEmailAtPoll(candidate.job, job);
            const dispatch = preemptsSharedTrigger(candidate.job, job) && triggerCompetitors(job,[candidate.job]).length > 0;
            if (poll || dispatch) precedence.set(candidate.job.id, {id:candidate.job.id, title: candidate.job.title, priority:candidate.job.emailPriority,
              recipient: candidate.job.emailRecipient, state:candidate.job.emailState, phase: poll ? 'poll' : 'dispatch'});
          }
          output.matched = true;
          edges.push({id: JSON.stringify([node.id,output.id,job.id,input.id]), from: node.id, to: job.id,
            trigger: 'feedback', output, input, compatibility: 'uncertain', mailbox,
            folderMatch: folder === undefined || destination === undefined ? 'unresolved' : 'matched',
            precedence: [...precedence.values()], filters: edgeFilters(job,input.conditions)});
        }
        continue;
      }
      const matches = output.kind === 'commit' ? commitConsumers : consumers.get(output.name) || [];
      for (const {job, node: target, input} of matches) {
        const filters = edgeFilters(job, input.conditions);
        if (output.kind === 'commit' && filters.architectureProducerId &&
            !matchesArchitectureProducer(jobsById.get(node.id)!, filters.architectureProducerId)) continue;
        const compatibility = output.kind === 'commit' ? 'uncertain' : handoffCompatibility(output, input.flags);
        if (compatibility === 'incompatible') continue;
        output.matched = true;
        edges.push({ id: JSON.stringify([node.id, output.id, job.id, input.id]), from: node.id, to: job.id,
          trigger: output.kind, output, input, compatibility,
          mailbox: node.mailbox ?? target.mailbox, filters });
      }
    }
  }
  return { nodes, edges };
}
