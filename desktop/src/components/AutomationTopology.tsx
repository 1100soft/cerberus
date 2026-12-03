import {feedback} from '../lib/feedback';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { deriveAutomationTopology, inTopologyProject, type MailboxAvailability, type ManualEligibility, type TopologyEdge, type TopologyNode, type TopologyFolders } from '../lib/automationTopology';
import { automationRequiresMailbox } from '../lib/automationDefinition';
import { resolveAutomationRunAccount } from '../lib/automationAccounts';
import { type SavedPrompt } from '../lib/savedPrompts';
import type { Repository } from '../types';

type AccountInputs = Parameters<typeof resolveAutomationRunAccount> extends [unknown, unknown, unknown, ...infer Inputs] ? Inputs : never;
type Props = {
  jobs: SavedPrompt[];
  repositories: Repository[];
  project?: Repository;
  accounts: AccountInputs;
  edit: (id: string) => void;
};

function useProjectMailbox(projectId: string | undefined, relevant: boolean, needsFolders: boolean): {status: MailboxAvailability; folders?: TopologyFolders} {
  const [version, setVersion] = useState(0);
  const [mailbox, setMailbox] = useState<{projectId: string; version: number; status: MailboxAvailability; folders?: TopologyFolders}>();
  useEffect(() => {
    const changed = (event: Event) => {
      const affected = (event as CustomEvent<string>).detail;
      if (!affected || affected === projectId) setVersion(value => value + 1);
    };
    window.addEventListener('feedback-config-changed', changed);
    return () => window.removeEventListener('feedback-config-changed', changed);
  }, [projectId]);
  useEffect(() => {
    if (!projectId || !relevant) return;
    let live = true;
    const publish = (status: MailboxAvailability, folders?: TopologyFolders) => {
      if (live) setMailbox({projectId, version, status, folders});
    };
    void feedback.config(projectId).then(async config => {
      if (!live) return;
      if (!config?.enabled) { publish('unavailable'); return; }
      publish('available');
      if (needsFolders) {
        try {
          const nodes = await feedback.setup(projectId, config);
          publish('available', {config, nodes});
        } catch {
          // Keep the enabled mailbox fact. Folder compatibility remains unresolved.
        }
      }
    }, () => publish('failed'));
    return () => { live = false; };
  }, [projectId, version, relevant, needsFolders]);
  return mailbox && mailbox.projectId === projectId && mailbox.version === version ?
    mailbox : {status: 'checking' as const};
}

const mailboxLabel: Record<Exclude<MailboxAvailability, 'available'>, string> = {
  checking: 'Checking mailbox eligibility…',
  unavailable: 'Unavailable · No enabled mailbox',
  failed: 'Mailbox eligibility could not be checked',
};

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
  const mail = [filters.feedbackPath?.filter(part => !part.startsWith('\0')).join('/') || filters.feedbackFolder, filters.emailRecipient].filter(Boolean).join(' · ');
  const approval = output.approvalOutput ? ` · ${output.approvalOutput} approval of a commit outside architecture-only paths` : '';
  const producer = edge.trigger === 'commit' && filters.architectureProducerId ?
    ` · producer ${filters.architectureProducerId} · changed paths and Git checks unknown` : '';
  const uncertainty = edge.trigger === 'feedback' ?
    ` · recipient unknown${edge.folderMatch === 'unresolved' ? ' · folder match unresolved' : ''}` :
    edge.trigger === 'commit' ? ' · output branch and commit classification unknown' :
    edge.compatibility === 'uncertain' ? ' · output flags unknown' : '';
  return `Set ${input.setIndex + 1} · ${conditions}${flags}${branch}${filters.commitContent ? ` · ${filters.commitContent} commit` : ''}${mail ? ` · ${mail}` : ''}${approval}${producer}${uncertainty}`;
}

function GraphConnections({edges, board}: {edges: TopologyEdge[]; board: React.RefObject<HTMLDivElement>}) {
  const [paths, setPaths] = useState<{id: string; path: string; uncertain: boolean; blocked: boolean}[]>([]);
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
        const blocked = !!edge.mailbox && edge.mailbox !== 'available';
        return [{ id: edge.id, path, uncertain: edge.compatibility === 'uncertain', blocked }];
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
    {paths.map(item => <path key={item.id} d={item.path} fill="none" stroke="currentColor" className={item.blocked ? 'automation-graph-blocked' : undefined} strokeDasharray={item.blocked ? '1 4' : item.uncertain ? '6 3' : undefined} markerEnd={`url(#${marker})`}/>)}
  </svg>;
}

export function AutomationTopology(props: Props) {
  const {jobs, repositories, project, edit} = props;
  const facts = new Map<string, ManualEligibility>();
  if (project) for (const job of jobs) {
    if (job.trigger !== 'manual') continue;
    const agent = !job.kind || job.kind === 'prompt';
    const account = !agent || (job.target === 'new' &&
      resolveAutomationRunAccount(job, project.id, project, ...props.accounts));
    facts.set(job.id, job.handoffOnly || !account ? 'ineligible' : 'eligible');
  }
  const scoped = project ? jobs.filter(job => facts.get(job.id) !== 'ineligible' && inTopologyProject(job, project)) : [];
  const needsFolders = scoped.some(job => job.declaredOutputs?.some(output => output.kind === 'mail-move'));
  const {status: mailbox, folders} = useProjectMailbox(project?.id, needsFolders || scoped.some(automationRequiresMailbox), needsFolders);
  const factKey = JSON.stringify([...facts]);
  const graph = useMemo(() => deriveAutomationTopology(jobs, repositories, project?.id, facts, mailbox, folders),
    [jobs, repositories, project?.id, factKey, mailbox, folders]);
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
          const counts = {blocked: 0, unknown: 0};
          for (const edge of routes) {
            if (edge.mailbox && edge.mailbox !== 'available') counts.blocked++;
            else if (edge.compatibility === 'uncertain') counts.unknown++;
          }
          return <div className="automation-graph-node" key={node.id}>
            <button type="button" data-graph-node={node.id} aria-label={`Edit ${node.title} from graph`}
              onClick={() => edit(node.id)} className={node.enabled ? '' : 'automation-graph-disabled'}>
              <strong>{node.title}</strong>
              {!node.enabled && <small>Disabled</small>}
              {node.eligibility === 'pending' && <small role="status">Checking run eligibility…</small>}
              {node.mailbox && node.mailbox !== 'available' && <small role="status">{mailboxLabel[node.mailbox]}</small>}
            </button>
            {(routes.length > 0 || node.outputs.length > 0) && <details>
              <summary>Outputs{node.outputs.some(output=>output.kind==='commit') && ' · May commit'}{node.outputs.some(output=>output.kind==='mail-move') && ' · Mail moves'}{counts.blocked > 0 && <span className="automation-route-count blocked">{counts.blocked} mailbox limited</span>}{counts.unknown > 0 && <span className="automation-route-count uncertain">{counts.unknown} uncertain</span>}</summary>
              <ul>
                {routes.map(edge => <li key={edge.id}><strong>{edge.output.name} → {names.get(edge.to)}</strong>
                  <small>{edge.output.conditional ? 'Conditional · ' : ''}{edgeContext(edge)}</small>
                  {edge.mailbox && edge.mailbox !== 'available' && <small>{mailboxLabel[edge.mailbox]}</small>}
                  {edge.precedence?.map(rule => <small key={rule.id}>{rule.title}{rule.priority!==undefined ? ` (priority ${rule.priority})` : ''} takes precedence {rule.recipient ? `for ${rule.recipient}` : 'for any recipient'}{rule.phase === 'dispatch' ? ' when its conditions are satisfied' : ' when eligible'}.</small>)}</li>)}
                {node.outputs.filter(output => !output.matched).map(output => <li key={output.id}><strong>{output.name}</strong>
                  <small>{output.conditional ? 'Conditional · ' : ''}{node.eligibility === 'pending' ? 'Eligibility pending' : output.folderMatch === 'missing' ? 'Destination unavailable' : output.folderMatch === 'unresolved' ? 'Folder match unresolved' : 'No matching trigger'}</small></li>)}
              </ul>
            </details>}
          </div>;
        })}
      </div>)}
    </div>
  </div>;
}
