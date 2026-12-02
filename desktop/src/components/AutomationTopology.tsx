import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { deriveAutomationTopology, type ManualEligibility, type TopologyEdge, type TopologyNode } from '../lib/automationTopology';
import { automationRequiresMailbox, localAutomationProjects } from '../lib/automationDefinition';
import { resolveAutomationRunAccount } from '../lib/automationAccounts';
import { mailboxEligible, type SavedPrompt } from '../lib/savedPrompts';
import type { Repository } from '../types';

type AccountInputs = Parameters<typeof resolveAutomationRunAccount> extends [unknown, unknown, unknown, ...infer Inputs] ? Inputs : never;
type Props = {
  jobs: SavedPrompt[];
  repositories: Repository[];
  project?: Repository;
  accounts: AccountInputs;
  edit: (id: string) => void;
};

function useManualEligibility({jobs, project, accounts}: Props) {
  const [version, setVersion] = useState(0);
  const [mailbox, setMailbox] = useState<{revision: number; eligible: boolean}>();
  const mailboxJob = jobs.find(job => job.trigger === 'manual' && automationRequiresMailbox(job));
  const id = project?.id;
  const local = !!project && localAutomationProjects([project]).length > 0;
  useEffect(() => {
    const changed = (event: Event) => {
      const affected = (event as CustomEvent<string>).detail;
      if (!affected || affected === id) setVersion(value => value + 1);
    };
    window.addEventListener('feedback-config-changed', changed);
    return () => window.removeEventListener('feedback-config-changed', changed);
  }, [id]);
  useEffect(() => {
    if (!id || !mailboxJob || !local) return;
    let live = true;
    void mailboxEligible(mailboxJob, id).then(eligible => {
      if (live) setMailbox({revision: version, eligible});
    }, () => {
      // A failed read leaves eligibility unresolved until configuration refresh.
    });
    return () => { live = false; };
  }, [id, version, local, !!mailboxJob]);

  const facts = new Map<string, ManualEligibility>();
  if (!project) return facts;
  for (const job of jobs) {
    if (job.trigger !== 'manual') continue;
    const agent = !job.kind || job.kind === 'prompt';
    const account = !agent || (job.target === 'new' &&
      resolveAutomationRunAccount(job, project.id, project, ...accounts));
    if (!local || job.handoffOnly || !account) facts.set(job.id, 'ineligible');
    else if (!automationRequiresMailbox(job)) facts.set(job.id, 'eligible');
    else facts.set(job.id, mailbox?.revision !== version ? 'pending' : mailbox.eligible ? 'eligible' : 'ineligible');
  }
  return facts;
}

function graphColumns(nodes: TopologyNode[], edges: TopologyEdge[]) {
  const nodesById = new Map(nodes.map(node => [node.id, node]));
  const depths = new Map(nodes.map(node => [node.id, 0]));
  const inbound = new Map(nodes.map(node => [node.id, 0]));
  const outgoing = new Map<string, Set<string>>();
  for (const {from, to} of edges) {
    const targets = outgoing.get(from) || new Set<string>();
    if (targets.has(to)) continue;
    targets.add(to);
    outgoing.set(from, targets);
    inbound.set(to, inbound.get(to)! + 1);
  }
  // Layer acyclic paths in topological order. Cyclic nodes keep their saved order within each column.
  const queue = nodes.filter(node => inbound.get(node.id) === 0);
  for (let index = 0; index < queue.length; index++) {
    const source = queue[index];
    for (const target of outgoing.get(source.id) || []) {
      depths.set(target, Math.max(depths.get(target)!, depths.get(source.id)! + 1));
      const remaining = inbound.get(target)! - 1;
      inbound.set(target, remaining);
      if (!remaining) queue.push(nodesById.get(target)!);
    }
  }
  const columns = new Map<number, TopologyNode[]>();
  for (const node of nodes) {
    const depth = depths.get(node.id)!;
    const column = columns.get(depth) || [];
    column.push(node);
    columns.set(depth, column);
  }
  return [...columns].sort(([a], [b]) => a - b).map(([, column]) => column);
}

function edgeContext(edge: TopologyEdge) {
  const { input, output, filters } = edge;
  const conditions = input.conditions.join(' AND ');
  const flags = input.flags.length ? ` · flags ${input.flags.join(', ')}` : '';
  const branch = filters.commitBranch && (filters.commitBranch !== '*' || filters.commitAllExcept) ?
    ` · ${filters.commitAllExcept ? 'except ' : 'branch '}${filters.commitBranch}` : '';
  const mail = input.conditions.includes('feedback') ?
    [filters.feedbackPath?.filter(part => !part.startsWith('\0')).join('/') || filters.feedbackFolder, filters.emailRecipient].filter(Boolean).join(' · ') : '';
  const approval = output.approvalOutput ? ` · ${output.approvalOutput} approval of a commit outside architecture-only paths` : '';
  return `Set ${input.setIndex + 1} · ${conditions}${flags}${branch}${filters.commitContent ? ` · ${filters.commitContent} commit` : ''}${mail ? ` · ${mail}` : ''}${approval}${edge.compatibility === 'uncertain' ? ' · output flags unknown' : ''}`;
}

function GraphConnections({edges, board}: {edges: TopologyEdge[]; board: React.RefObject<HTMLDivElement>}) {
  const [paths, setPaths] = useState<{id: string; path: string; uncertain: boolean}[]>([]);
  const marker = useId();
  useLayoutEffect(() => {
    const root = board.current;
    if (!root) return;
    const buttons = new Map([...root.querySelectorAll<HTMLElement>('[data-graph-node]')].map(button => [button.dataset.graphNode!, button]));
    const measure = () => {
      const origin = root.getBoundingClientRect();
      if (!root.offsetWidth || !root.offsetHeight) return;
      const scale = origin.width / root.offsetWidth || 1;
      const points = new Map([...buttons].map(([id, button]) => {
        const rect = button.getBoundingClientRect();
        return [id, {left:(rect.left-origin.left)/scale, right:(rect.right-origin.left)/scale, top:(rect.top-origin.top)/scale, height:rect.height/scale}] as const;
      }));
      const lanes = new Map<string, number>();
      setPaths(edges.flatMap(edge => {
        const from = points.get(edge.from), to = points.get(edge.to);
        if (!from || !to) return [];
        const key = JSON.stringify([edge.from, edge.to]);
        const lane = lanes.get(key) || 0;
        lanes.set(key, lane + 1);
        const offset = Math.min(10, lane * 3);
        const x = from.right, y = from.top + from.height / 2 + offset;
        const sameColumn = from.left === to.left;
        const dest = sameColumn ? to.right + 5 : to.left - 5;
        const end = edge.from === edge.to ? to.top + to.height / 4 : to.top + to.height / 2 + offset;
        const entry = sameColumn ? dest + 19 + offset : dest - 28 - offset;
        const path = `M ${x} ${y} C ${x + 28 + offset} ${y}, ${entry} ${end}, ${dest} ${end}`;
        return [{ id: edge.id, path, uncertain: edge.compatibility === 'uncertain' }];
      }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const button of buttons.values()) observer.observe(button);
    measure();
    return () => observer.disconnect();
  }, [board, edges]);
  return <svg className="automation-graph-connections" aria-hidden="true">
    <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
      <path d="M0 0 L7 3.5 L0 7 Z" fill="currentColor"/>
    </marker></defs>
    {paths.map(item => <path key={item.id} d={item.path} fill="none" stroke="currentColor" strokeDasharray={item.uncertain ? '4 3' : undefined} markerEnd={`url(#${marker})`}/>)}
  </svg>;
}

export function AutomationTopology(props: Props) {
  const {jobs, repositories, project, edit} = props;
  const facts = useManualEligibility(props);
  const factKey = JSON.stringify([...facts]);
  const graph = useMemo(() => deriveAutomationTopology(jobs, repositories, project?.id, facts), [jobs, repositories, project?.id, factKey]);
  const columns = useMemo(() => graphColumns(graph.nodes, graph.edges), [graph]);
  const board = useRef<HTMLDivElement>(null);
  const names = new Map(graph.nodes.map(node => [node.id, node.title]));
  const outgoing = new Map<string, TopologyEdge[]>();
  for (const edge of graph.edges) {
    const routes = outgoing.get(edge.from) || [];
    routes.push(edge);
    outgoing.set(edge.from, routes);
  }
  if (!project) return <p className="panel-copy">Select a project to view its automation graph.</p>;
  if (!graph.nodes.length) return <p className="panel-copy">No automations apply to this project.</p>;
  return <div className="automation-graph-scroll" tabIndex={0} aria-label="Project automation graph">
    <div className="automation-graph-board" ref={board}>
      <GraphConnections edges={graph.edges} board={board}/>
      {columns.map((column, index) => <div className="automation-graph-column" key={index}>
        {column.map(node => {
          const routes = outgoing.get(node.id) || [];
          return <div className="automation-graph-node" key={node.id}>
            <button type="button" data-graph-node={node.id} aria-label={`Edit ${node.title} from graph`}
              onClick={() => edit(node.id)} className={node.enabled ? '' : 'automation-graph-disabled'}>
              <strong>{node.title}</strong>
              {!node.enabled && <small>Disabled</small>}
              {node.eligibility === 'pending' && <small role="status">Checking run eligibility…</small>}
            </button>
            {(routes.length > 0 || node.outputs.length > 0) && <details>
              <summary>Outputs</summary>
              <ul>
                {routes.map(edge => <li key={edge.id}><strong>{edge.output.name} → {names.get(edge.to)}</strong>
                  <small>{edge.output.conditional ? 'Conditional · ' : ''}{edgeContext(edge)}</small></li>)}
                {node.outputs.filter(output => !output.matched).map(output => <li key={output.id}><strong>{output.name}</strong>
                  <small>{output.conditional ? 'Conditional · ' : ''}{node.eligibility === 'pending' ? 'Eligibility pending' : 'No matching trigger'}</small></li>)}
              </ul>
            </details>}
          </div>;
        })}
      </div>)}
    </div>
  </div>;
}
