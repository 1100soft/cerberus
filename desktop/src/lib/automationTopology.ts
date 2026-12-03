import { localAutomationProjects, targetsProject } from './automationDefinition';
import { handoffCompatibility, incomingHandoffs, outgoingHandoffs, type HandoffOutput } from './handoffNames';
import type { SavedPrompt } from './savedPrompts';
import type { Repository } from '../types';

export type ManualEligibility = 'eligible' | 'ineligible' | 'pending';
export type TopologyNode = {
  id: string;
  title: string;
  enabled: boolean;
  eligibility?: ManualEligibility;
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
  filters: Pick<SavedPrompt, 'commitBranch' | 'commitAllExcept' | 'commitContent' | 'feedbackPath' | 'feedbackFolder' | 'emailRecipient'>;
};

export function deriveAutomationTopology(
  definitions: SavedPrompt[],
  catalog: Repository[],
  projectId: string | undefined,
  manual: ReadonlyMap<string, ManualEligibility>,
) {
  const nodes: TopologyNode[] = [];
  const edges: TopologyEdge[] = [];
  const project = catalog.find(item => item.id === projectId);
  if (!project) return { nodes, edges };
  const local = localAutomationProjects([project]).length > 0;
  const inLiveScope = () => local;

  const consumers = new Map<string, { job: SavedPrompt; input: TopologyEdge['input'] }[]>();
  for (const job of definitions) {
    const eligibility = job.trigger === 'manual' ? manual.get(job.id) || 'pending' : undefined;
    if (eligibility === 'ineligible' || (!eligibility && !targetsProject(job, project.id, inLiveScope))) continue;
    nodes.push({ id: job.id, title: job.title, enabled: job.enabled, eligibility,
      outputs: outgoingHandoffs(job, projectId).map(output => ({ ...output, matched: false })) });
    if (eligibility === 'pending') continue;
    for (const input of incomingHandoffs(job)) {
      const group = consumers.get(input.name) || [];
      group.push({ job, input });
      consumers.set(input.name, group);
    }
  }
  for (const node of nodes) {
    if (node.eligibility === 'pending') continue;
    for (const output of node.outputs) {
      for (const {job, input} of consumers.get(output.name) || []) {
        const compatibility = handoffCompatibility(output, input.flags);
        if (compatibility === 'incompatible') continue;
        const {commitBranch, commitAllExcept, commitContent, feedbackPath, feedbackFolder, emailRecipient} = job;
        output.matched = true;
        edges.push({ id: JSON.stringify([node.id, output.id, job.id, input.id]), from: node.id, to: job.id,
          trigger: 'handoff', output, input, compatibility,
          filters: {commitBranch, commitAllExcept, commitContent, feedbackPath, feedbackFolder, emailRecipient} });
      }
    }
  }
  return { nodes, edges };
}
