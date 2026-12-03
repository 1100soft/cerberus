import { automationRequiresMailbox, localAutomationProjects, targetsProject } from './automationDefinition';
import { handoffCompatibility, incomingHandoffs, outgoingHandoffs, type HandoffOutput } from './handoffNames';
import type { SavedPrompt } from './savedPrompts';
import type { Repository } from '../types';

export type MailboxAvailability = 'checking' | 'available' | 'unavailable' | 'failed';
export type ManualEligibility = 'eligible' | 'ineligible' | 'pending';
export type TopologyNode = {
  id: string;
  title: string;
  enabled: boolean;
  eligibility?: ManualEligibility;
  mailbox?: MailboxAvailability;
  outputs: (HandoffOutput & { matched: boolean })[];
};
export type TopologyEdge = {
  id: string;
  from: string;
  to: string;
  trigger: 'handoff';
  output: HandoffOutput;
  input: ReturnType<typeof incomingHandoffs>[number];
  compatibility: 'compatible' | 'uncertain';
  mailbox?: MailboxAvailability;
  filters: Pick<SavedPrompt, 'commitBranch' | 'commitAllExcept' | 'commitContent' | 'feedbackPath' | 'feedbackFolder' | 'emailRecipient'>;
};

export function inTopologyProject(job: SavedPrompt, project: Repository) {
  const local = () => localAutomationProjects([project]).length > 0;
  return job.trigger === 'manual' ? local() : targetsProject(job, project.id, local);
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
  if (conditions.includes('commit')) filters.commitContent = job.commitContent;
  if (mail) {
    filters.feedbackPath = job.feedbackPath;
    filters.feedbackFolder = job.feedbackFolder;
    filters.emailRecipient = job.emailRecipient;
  }
  return filters;
}

export function deriveAutomationTopology(
  definitions: SavedPrompt[],
  catalog: Repository[],
  projectId: string | undefined,
  manual: ReadonlyMap<string, ManualEligibility>,
  mailbox: MailboxAvailability = 'checking',
) {
  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  const project = catalog.find(item => item.id === projectId);
  if (!project) return { nodes, edges };

  const consumers = new Map<string, { job: SavedPrompt; node: TopologyNode; input: TopologyEdge['input'] }[]>();
  for (const job of definitions) {
    const eligibility = job.trigger === 'manual' ? manual.get(job.id) || 'pending' : undefined;
    if (eligibility === 'ineligible' || !inTopologyProject(job, project)) continue;
    const node = { id: job.id, title: job.title, enabled: job.enabled, eligibility,
      mailbox: automationRequiresMailbox(job) ? mailbox : undefined,
      outputs: outgoingHandoffs(job, projectId).map(output => ({ ...output, matched: false })) };
    nodes.push(node);
    if (eligibility === 'pending') continue;
    for (const input of incomingHandoffs(job)) {
      const group = consumers.get(input.name) || [];
      group.push({ job, node, input });
      consumers.set(input.name, group);
    }
  }
  for (const node of nodes) {
    if (node.eligibility === 'pending') continue;
    for (const output of node.outputs) {
      for (const {job, node: target, input} of consumers.get(output.name) || []) {
        const compatibility = handoffCompatibility(output, input.flags);
        if (compatibility === 'incompatible') continue;
        output.matched = true;
        edges.push({ id: JSON.stringify([node.id, output.id, job.id, input.id]), from: node.id, to: job.id,
          trigger: 'handoff', output, input, compatibility,
          mailbox: node.mailbox ?? target.mailbox, filters: edgeFilters(job, input.conditions) });
      }
    }
  }
  return { nodes, edges };
}
