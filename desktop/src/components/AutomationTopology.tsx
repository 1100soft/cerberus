import {focusAutomationGraph, graphNodeHeight, graphNodeWidth, nearestGraphEndpoint, type GraphEditorTarget} from '../lib/focusedAutomationGraph';
import {feedback} from '../lib/feedback';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { deriveAutomationTopology, inTopologyProject, type MailboxAvailability, type ManualEligibility, type TopologyEdge, type TopologyFolders } from '../lib/automationTopology';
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
  selectedId: string;
  edit: (id: string, target?: GraphEditorTarget, origin?: HTMLElement | SVGElement) => void;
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

type GraphLayout = ReturnType<typeof focusAutomationGraph>;
type Highlight = {nodeId: string; edgeId?: string; side?: GraphEditorTarget['side']};
type Point = {x:number; y:number};

function GraphConnections({layout, names, highlight, setHighlight, edit}: {
  layout: GraphLayout; names: Map<string,string>; highlight?: Highlight;
  setHighlight: (value?: Highlight) => void; edit: Props['edit'];
}) {
  const marker = useId();
  const svg = useRef<SVGSVGElement>(null);
  const lanes = new Map<string,number>();
  return <svg ref={svg} className="automation-graph-connections" role="group" aria-label="Route connectors" viewBox={`0 0 ${layout.width} ${layout.height}`}>
    <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3.5" orient="auto">
      <path d="M0 0 L7 3.5 L0 7 Z" fill="currentColor"/>
    </marker></defs>
    {layout.edges.map(edge => {
      const from = layout.positions.get(edge.from)!, to = layout.positions.get(edge.to)!;
      const laneKey = JSON.stringify([edge.from,edge.to].sort());
      const lane = lanes.get(laneKey) || 0;
      lanes.set(laneKey,lane+1);
      const offset = lane === 0 ? 0 : Math.ceil(lane/2)*14*(lane%2 ? 1 : -1);
      const loop = edge.from === edge.to;
      const lateral = !loop && Math.abs(from.y-to.y) < graphNodeHeight;
      const direction = from.y <= to.y ? 1 : -1;
      const start: Point = loop ? {x:from.x+graphNodeWidth/2,y:from.y+14} :
        lateral ? {x:from.x,y:from.y-graphNodeHeight/2} : {x:from.x,y:from.y+direction*graphNodeHeight/2};
      const end: Point = loop ? {x:to.x+graphNodeWidth/2+4,y:to.y-14} :
        lateral ? {x:to.x,y:to.y-graphNodeHeight/2-5} : {x:to.x,y:to.y-direction*(graphNodeHeight/2+5)};
      const bend = Math.max(22,Math.min(72,Math.abs(end.y-start.y)/2));
      const path = loop ?
        `M ${start.x} ${start.y} C ${start.x+36+lane*11} ${start.y+20}, ${end.x+36+lane*11} ${end.y-20}, ${end.x} ${end.y}` :
        lateral ?
          `M ${start.x} ${start.y} C ${start.x} ${start.y-32-lane*11}, ${end.x} ${end.y-32-lane*11}, ${end.x} ${end.y}` :
          `M ${start.x} ${start.y} C ${start.x+offset} ${start.y+bend*direction}, ${end.x+offset} ${end.y-bend*direction}, ${end.x} ${end.y}`;
      const sideAt = (event: MouseEvent<SVGPathElement>) => {
        const rect = svg.current!.getBoundingClientRect();
        return nearestGraphEndpoint({x:(event.clientX-rect.left)*layout.width/rect.width,
          y:(event.clientY-rect.top)*layout.height/rect.height}, loop?start:from, loop?end:to);
      };
      const show = (event: MouseEvent<SVGPathElement>) => {
        const side=sideAt(event);
        setHighlight({edgeId:edge.id,side,nodeId:side==='output'?edge.from:edge.to});
      };
      const active = highlight?.edgeId === edge.id;
      const label = active && highlight.side === 'trigger' ?
        `Edit ${names.get(edge.to)} · ${edge.trigger} · Set ${edge.input.setIndex+1}` :
        `Edit ${names.get(edge.from)} · ${edge.output.name}`;
      const blocked = !!edge.mailbox && edge.mailbox !== 'available';
      return <g key={edge.id} className={active?'automation-route-highlight':undefined}>
        <path d={path} aria-hidden="true" fill="none" stroke="currentColor" className={blocked?'automation-graph-blocked':undefined}
          strokeDasharray={blocked?'1 4':edge.compatibility==='uncertain'?'6 3':undefined} markerEnd={`url(#${marker})`}/>
        <path d={path} data-graph-edge={edge.id} data-edge-source={edge.from} data-edge-destination={edge.to}
          className="automation-route-hit" role="button" aria-label={label} tabIndex={-1} ref={element=>{if(element&&element.getAttribute('title')!==label&&element.dataset.zoomTitle!==label)element.setAttribute('title',label);}}
          onMouseMove={show} onMouseLeave={()=>setHighlight(undefined)}
          onKeyDown={event=>{
            if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter',' '].includes(event.key))return;
            event.preventDefault();event.stopPropagation();
            const side=event.key==='ArrowUp'||event.key==='ArrowLeft'?'output':
              event.key==='ArrowDown'||event.key==='ArrowRight'?'trigger':active?highlight.side||'output':'output';
            const nodeId=side==='output'?edge.from:edge.to;
            if(event.key==='Enter'||event.key===' ')edit(nodeId,{side,edge},event.currentTarget);
            else setHighlight({edgeId:edge.id,side,nodeId});
          }} onClick={event=>{
            const side=sideAt(event);
            edit(side==='output'?edge.from:edge.to,{side,edge},event.currentTarget);
          }}/>
      </g>;
    })}
  </svg>;
}

export function AutomationTopology(props: Props) {
  const {jobs, repositories, project, edit, selectedId} = props;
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
  const selected = graph.nodes.find(node=>node.id===selectedId);
  const layout = useMemo(()=>focusAutomationGraph(graph.nodes,graph.edges,selectedId),[graph,selectedId]);
  const board = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const centered = useRef<string>();
  const [paneHeight,setPaneHeight] = useState(0);
  const [highlight,setHighlight] = useState<Highlight>();
  useLayoutEffect(()=>{
    const pane=scroll.current;
    if(!pane)return;
    const measure=()=>setPaneHeight(pane.clientHeight);
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(pane);
    return ()=>observer.disconnect();
  },[!!selected]);

  const center=layout.positions.get(selectedId);
  const topSpace=center?Math.max(0,paneHeight/2-center.y):0;
  const bottomSpace=center?Math.max(0,paneHeight/2-(layout.height-center.y)):0;
  useLayoutEffect(()=>{
    const point=layout.positions.get(selectedId);
    const pane=scroll.current, root=board.current;
    if(!selected||!point||!pane||!root){centered.current=undefined;return;}
    const key=JSON.stringify([selectedId,paneHeight,pane.clientWidth]);
    if(!paneHeight||centered.current===key)return;
    centered.current=key;
    pane.scrollLeft=root.offsetLeft+point.x-pane.clientWidth/2;
    pane.scrollTop=root.offsetTop+point.y-pane.clientHeight/2;
  },[selected,selectedId,layout,paneHeight]);
  useLayoutEffect(()=>setHighlight(undefined),[selectedId,project?.id]);
  const names = new Map(layout.nodes.map(node => [node.id, node.title]));
  const outgoing = new Map<string, TopologyEdge[]>();
  for (const edge of layout.edges) {
    const routes = outgoing.get(edge.from) || [];
    routes.push(edge);
    outgoing.set(edge.from, routes);
  }
  if (!project) return <p className="panel-copy">Select a project to view its automation graph.</p>;
  if (!selectedId) return <p className="panel-copy">Select an automation to view its chain.</p>;
  if (!selected) return <p className="panel-copy">{jobs.find(job=>job.id===selectedId)?.title || 'This automation'} is outside the selected project.</p>;
  return <div className="automation-graph-scroll" ref={scroll} tabIndex={0} aria-label="Project automation graph">
    {layout.loops.size>0&&<p className="automation-loop-warning" role="status">Unconditional loop in this chain</p>}
    <div className="automation-graph-stage" style={{paddingBlockStart:topSpace,paddingBlockEnd:bottomSpace}}>
    <div className="automation-graph-board" ref={board} style={{width:layout.width,height:layout.height}}>
      <GraphConnections layout={layout} names={names} highlight={highlight} setHighlight={setHighlight} edit={edit}/>
      {layout.nodes.map(node => {
          const point=layout.positions.get(node.id)!;
          const routes = outgoing.get(node.id) || [];
          const counts = {blocked: 0, unknown: 0};
          for (const edge of routes) {
            if (edge.mailbox && edge.mailbox !== 'available') counts.blocked++;
            else if (edge.compatibility === 'uncertain') counts.unknown++;
          }
          return <div className="automation-graph-node" key={node.id} style={{left:point.x-graphNodeWidth/2,top:point.y-graphNodeHeight/2}}>
            <button type="button" data-graph-node={node.id} aria-label={`Edit ${node.title} from graph`}
              title={`Edit ${node.title}`} aria-current={node.id===selectedId?'true':undefined}
              onMouseEnter={()=>setHighlight({nodeId:node.id})} onMouseLeave={()=>setHighlight(undefined)}
              onFocus={()=>setHighlight({nodeId:node.id})} onBlur={()=>setHighlight(undefined)}
              onClick={event=>edit(node.id,undefined,event.currentTarget)}
              className={`${node.enabled?'':'automation-graph-disabled'} ${highlight?.nodeId===node.id?'automation-node-highlight':''}`}>
              <strong>{node.title}</strong>
              {!node.enabled && <small>Disabled</small>}
              {node.eligibility === 'pending' && <small role="status">Checking run eligibility…</small>}
              {node.mailbox && node.mailbox !== 'available' && <small role="status">{mailboxLabel[node.mailbox]}</small>}
            </button>
            {(routes.length > 0 || node.outputs.length > 0) && <details>
              <summary>Outputs{node.outputs.some(output=>output.kind==='commit') && ' · May commit'}{node.outputs.some(output=>output.kind==='mail-move') && ' · Mail moves'}{counts.blocked > 0 && <span className="automation-route-count blocked">{counts.blocked} mailbox limited</span>}{counts.unknown > 0 && <span className="automation-route-count uncertain">{counts.unknown} uncertain</span>}</summary>
              <ul>
                {routes.map(edge => <li key={edge.id} data-route-id={edge.id}><strong>{edge.output.name} → {names.get(edge.to)}</strong>
                  <small>{edge.output.conditional ? 'Conditional · ' : ''}{edgeContext(edge)}</small>
                  {layout.loops.has(edge.id)&&<small>Unconditional loop</small>}
                  {edge.mailbox && edge.mailbox !== 'available' && <small>{mailboxLabel[edge.mailbox]}</small>}
                  <div className="automation-route-actions">{(['output','trigger'] as const).map(side=>{
                    const nodeId=side==='output'?edge.from:edge.to;
                    const label=side==='output'?`Edit output · ${names.get(nodeId)} · ${edge.output.name}`:
                      `Edit trigger · ${names.get(nodeId)} · ${edge.trigger} · Set ${edge.input.setIndex+1}`;
                    return <button key={side} type="button" title={label} aria-label={label}
                      onFocus={()=>setHighlight({edgeId:edge.id,side,nodeId})} onBlur={()=>setHighlight(undefined)}
                      onClick={event=>edit(nodeId,{side,edge},event.currentTarget)}>{side==='output'?'Output':'Trigger'}</button>;
                  })}</div>
                  {edge.precedence?.map(rule => <small key={rule.id}>{rule.title}{rule.priority!==undefined ? ` (priority ${rule.priority})` : ''} takes precedence {rule.recipient ? `for ${rule.recipient}` : 'for any recipient'}{rule.phase === 'dispatch' ? ' when its conditions are satisfied' : ' when eligible'}.</small>)}</li>)}
                {node.outputs.filter(output => !output.matched).map(output => <li key={output.id}><strong>{output.name}</strong>
                  <small>{output.conditional ? 'Conditional · ' : ''}{node.eligibility === 'pending' ? 'Eligibility pending' : output.folderMatch === 'missing' ? 'Destination unavailable' : output.folderMatch === 'unresolved' ? 'Folder match unresolved' : 'No matching trigger'}</small></li>)}
              </ul>
            </details>}
          </div>;
        })}
    </div>
    </div>
  </div>;
}
