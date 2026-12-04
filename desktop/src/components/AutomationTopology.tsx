import {routeAutomationGraph} from '../lib/automationGraphRouting';
import {layoutConnectedAutomationGraph, graphNodeHeight, graphNodeWidth, nearestGraphEndpoint, type GraphEditorTarget} from '../lib/focusedAutomationGraph';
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
  const approval = output.kind==='handoff' && output.generated==='reviewed' ? ' · Approval of a commit outside architecture-only paths' : '';
  const producer = edge.trigger === 'commit' && filters.architectureProducerId ?
    ` · producer ${filters.architectureProducerId} · changed paths and Git checks unknown` : '';
  const uncertainty = edge.trigger === 'feedback' ?
    ` · recipient unknown${edge.folderMatch === 'unresolved' ? ' · folder match unresolved' : ''}` :
    edge.trigger === 'commit' ? ' · output branch and commit classification unknown' :
    edge.compatibility === 'uncertain' ? ' · output flags unknown' : '';
  return `Set ${input.setIndex + 1} · ${conditions}${flags}${branch}${filters.commitContent ? ` · ${filters.commitContent} commit` : ''}${mail ? ` · ${mail}` : ''}${approval}${producer}${uncertainty}`;
}

type GraphLayout = ReturnType<typeof layoutConnectedAutomationGraph>;
type Highlight = {nodeId: string; edgeId?: string; side?: 'output' | 'trigger'};

function displayRoutes(edges: TopologyEdge[]) {
  const groups = new Map<string, TopologyEdge[]>();
  for (const edge of edges) {
    const key = JSON.stringify([edge.from, edge.output.id, edge.to]);
    const matches = groups.get(key) || [];
    matches.push(edge);
    groups.set(key, matches);
  }
  return [...groups.values()].map(matches => matches.sort((a,b)=>a.input.setIndex-b.input.setIndex));
}

function GraphConnections({layout, routes, names, highlight, setHighlight, edit}: {
  layout: GraphLayout; routes: ReturnType<typeof routeAutomationGraph>; names: Map<string,string>; highlight?: Highlight;
  setHighlight: (value?: Highlight) => void; edit: Props['edit'];
}) {
  const marker = useId();
  const svg = useRef<SVGSVGElement>(null);
  return <svg ref={svg} className="automation-graph-connections" role="group" aria-label="Route connectors" viewBox={`0 0 ${layout.width} ${layout.height}`}>
    <defs><marker id={marker} markerWidth="7" markerHeight="7" refX="7" refY="3.5" orient="auto">
      <path d="M0 0 L7 3.5 L0 7 Z" fill="currentColor"/>
    </marker></defs>
    {displayRoutes(layout.edges).map(([edge]) => {
      const route = routes.get(edge.id);
      if (!route) return null;
      const {path, visiblePath, source, target} = route;
      const sideAt = (event: MouseEvent<SVGPathElement>) => {
        const rect = svg.current!.getBoundingClientRect();
        return nearestGraphEndpoint({x:(event.clientX-rect.left)*layout.width/rect.width,
          y:(event.clientY-rect.top)*layout.height/rect.height}, source,target);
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
        <path d={visiblePath} aria-hidden="true" fill="none" stroke="currentColor" className={blocked?'automation-graph-blocked':undefined}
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
    {layout.events.map(event => {
      const route = routes.get(event.id);
      if (!route) return null;
      return <g key={event.id}>
        <path d={route.visiblePath} aria-hidden="true" fill="none" stroke="currentColor" markerEnd={`url(#${marker})`}/>
        <path d={route.path} data-event-edge={event.id} className="automation-route-hit" role="button"
          aria-label={`Edit ${event.title} trigger`} tabIndex={-1}
          onClick={click=>edit(event.targetId,{side:'event',event},click.currentTarget)}/>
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
  type RoutedChain = {layout: GraphLayout; routes: ReturnType<typeof routeAutomationGraph>; unrouted: number};
  const chains = useMemo(() => new Map<string,RoutedChain>(),[graph]);
  const {layout,routes,unrouted} = useMemo(() => {
    const cached = chains.get(selectedId);
    if (cached) return cached;
    const ranked = layoutConnectedAutomationGraph(graph.nodes,graph.edges,selectedId);
    const connections = [
      ...displayRoutes(ranked.edges).map(([edge])=>edge),
      ...ranked.events.map(event=>({id:event.id,from:event.id,to:event.targetId})),
    ];
    let layout = ranked;
    let routes = routeAutomationGraph(layout.positions,layout.width,layout.height,connections);
    for (const spacing of [2,3]) {
      if (routes.size === connections.length) break;
      const width = ranked.width*spacing, height = ranked.height*spacing;
      const positions = new Map([...ranked.positions].map(([id,{x,y}])=>[id,{x:x*spacing,y:y*spacing}]));
      const candidate = routeAutomationGraph(positions,width,height,connections);
      if (candidate.size > routes.size) {
        layout = {...ranked,width,height,positions};
        routes = candidate;
      }
    }
    const result = {layout,routes,unrouted:connections.length-routes.size};
    for (const node of ranked.nodes) chains.set(node.id,result);
    return result;
  },[chains,graph,selectedId]);
  const scroll = useRef<HTMLDivElement>(null);
  const centered = useRef<string>();
  const zoomAnchor = useRef<{x: number; y: number}>();
  const pan = useRef<{id: number; x: number; y: number; left: number; top: number}>();
  const dragged = useRef(false);
  const [size, setSize] = useState({width: 0, height: 0});
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const [highlight,setHighlight] = useState<Highlight>();
  const hasGraph = layout.nodes.length > 0;
  const pointerPosition = (pane: HTMLDivElement, clientX: number, clientY: number) => {
    const rect = pane.getBoundingClientRect();
    return {x: (clientX - rect.left) * pane.offsetWidth / rect.width,
      y: (clientY - rect.top) * pane.offsetHeight / rect.height};
  };

  useLayoutEffect(() => {
    const pane = scroll.current;
    if (!pane) return;
    const measure = () => setSize({width: pane.clientWidth, height: pane.clientHeight});
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => observer.disconnect();
  }, [hasGraph]);

  useLayoutEffect(() => {
    const pane = scroll.current;
    if (!pane) return;
    const wheel = (event: WheelEvent) => {
      if (!event.deltaY || (event.target instanceof Element && event.target.closest('details[open]'))) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pane.clientHeight : 1);
      const next = Math.min(2.5, Math.max(0.25, zoom * Math.exp(-delta * 0.002)));
      if (next === zoom) return;
      const {x, y} = pointerPosition(pane, event.clientX, event.clientY);
      const ratio = next / zoom;
      zoomAnchor.current = {
        x: (pane.scrollLeft + x - size.width / 2) * ratio + size.width / 2 - x,
        y: (pane.scrollTop + y - size.height / 2) * ratio + size.height / 2 - y,
      };
      setZoom(next);
    };
    pane.addEventListener('wheel', wheel, {passive: false});
    return () => pane.removeEventListener('wheel', wheel);
  }, [hasGraph, zoom, size]);

  useLayoutEffect(() => {
    const pane = scroll.current;
    if (!pane) { centered.current = undefined; return; }
    const anchor = zoomAnchor.current;
    if (anchor) {
      zoomAnchor.current = undefined;
      pane.scrollTo(anchor.x, anchor.y);
    }
    const point = layout.positions.get(selectedId);
    const key = JSON.stringify([project?.id, selectedId]);
    if (!point) centered.current = undefined;
    if (!point || !size.width || centered.current === key) return;
    centered.current = key;
    pane.scrollTo(point.x * zoom, point.y * zoom);
  }, [layout, project?.id, selectedId, size, zoom]);
  useLayoutEffect(()=>setHighlight(undefined),[project?.id]);
  const names = new Map(layout.nodes.map(node => [node.id, node.title]));
  const outgoing = new Map<string, TopologyEdge[]>();
  for (const edge of layout.edges) {
    const routes = outgoing.get(edge.from) || [];
    routes.push(edge);
    outgoing.set(edge.from, routes);
  }
  if (!project) return <p className="panel-copy">Select a project to view its automation graph.</p>;
  if (!selectedId) return <p className="panel-copy">Select an automation to view its chain.</p>;
  if (!hasGraph) return <p className="panel-copy">{jobs.find(job=>job.id===selectedId)?.title || 'This automation'} is outside the selected project.</p>;
  return <>
    {layout.loops.size>0&&<p className="automation-loop-warning" role="status">Unconditional loop in this project</p>}
    {unrouted>0&&<p className="automation-loop-warning" role="status">{unrouted} {unrouted===1?'route could':'routes could'} not fit on the grid. See Outputs for details.</p>}
    <div className={`automation-graph-scroll ${panning ? 'automation-graph-panning' : ''}`} ref={scroll} tabIndex={0}
      aria-label="Project automation graph"
      onPointerDown={event => {
        dragged.current = false;
        if (event.button !== 0 || event.pointerType !== 'mouse' ||
          (event.target instanceof Element && event.target.closest('button, summary, details, [data-graph-edge]'))) return;
        const pane = event.currentTarget;
        if (event.target === pane) return;
        const {x, y} = pointerPosition(pane, event.clientX, event.clientY);
        pan.current = {id: event.pointerId, x, y, left: pane.scrollLeft, top: pane.scrollTop};
      }}
      onPointerMove={event => {
        const start = pan.current;
        if (!start || start.id !== event.pointerId) return;
        const pane = event.currentTarget;
        const {x, y} = pointerPosition(pane, event.clientX, event.clientY);
        if (!dragged.current) {
          if (Math.hypot(x - start.x, y - start.y) < 4) return;
          if (event.isTrusted) pane.setPointerCapture(event.pointerId);
          dragged.current = true;
          setPanning(true);
          setHighlight(undefined);
        }
        pane.scrollTo(start.left + start.x - x, start.top + start.y - y);
      }}
      onPointerLeave={() => { if (!dragged.current) pan.current = undefined; }}
      onPointerUp={() => { pan.current = undefined; setPanning(false); }}
      onPointerCancel={() => { pan.current = undefined; setPanning(false); }}
      onLostPointerCapture={() => { pan.current = undefined; setPanning(false); }}
      onClickCapture={event => {
        if (event.detail && dragged.current) { event.preventDefault(); event.stopPropagation(); }
      }}>
    <div className="automation-graph-stage" style={{width: layout.width * zoom + size.width, height: layout.height * zoom + size.height}}>
    <div className="automation-graph-board" style={{width:layout.width,height:layout.height,
      left: size.width / 2, top: size.height / 2, transform: `scale(${zoom})`}}>
      <GraphConnections layout={layout} routes={routes} names={names} highlight={highlight} setHighlight={setHighlight} edit={edit}/>
      {layout.events.map(event=>{
        const point=layout.positions.get(event.id)!;
        return <div className="automation-graph-node automation-graph-event" key={event.id}
          style={{left:point.x-graphNodeWidth/2,top:point.y-graphNodeHeight/2}}>
          <button type="button" data-graph-event={event.id} title={event.title}
            aria-label={`Edit ${event.title} trigger for ${names.get(event.targetId)}`}
            onClick={click=>edit(event.targetId,{side:'event',event},click.currentTarget)}><strong>{event.title}</strong></button>
        </div>;
      })}
      {layout.nodes.map(node => {
          const point=layout.positions.get(node.id)!;
          const routes = outgoing.get(node.id) || [];
          const counts = {blocked: 0, unknown: 0};
          for (const [edge] of displayRoutes(routes)) {
            if (edge.mailbox && edge.mailbox !== 'available') counts.blocked++;
            else if (edge.compatibility === 'uncertain') counts.unknown++;
          }
          const status = [!node.enabled && 'Disabled', node.eligibility==='pending' && 'Checking run eligibility…',
            node.mailbox && node.mailbox !== 'available' && mailboxLabel[node.mailbox]].filter(Boolean).join(' · ');
          return <div className="automation-graph-node" key={node.id} style={{left:point.x-graphNodeWidth/2,top:point.y-graphNodeHeight/2}}>
            <button type="button" data-graph-node={node.id} aria-label={`Edit ${node.title} from graph`}
              title={status ? `${node.title} · ${status}` : node.title} aria-description={status || undefined}
              onMouseEnter={()=>setHighlight({nodeId:node.id})} onMouseLeave={()=>setHighlight(undefined)}
              onFocus={()=>setHighlight({nodeId:node.id})} onBlur={()=>setHighlight(undefined)}
              onClick={event=>edit(node.id,undefined,event.currentTarget)}
              className={`${node.enabled?'':'automation-graph-disabled'} ${highlight?.nodeId===node.id?'automation-node-highlight':''}`}>
              <strong>{node.title}</strong>
            </button>
            {(routes.length > 0 || node.outputs.length > 0) && <details>
              <summary>Outputs{node.outputs.some(output=>output.kind==='commit') && ' · May commit'}{node.outputs.some(output=>output.kind==='mail-move') && ' · Mail moves'}{counts.blocked > 0 && <span className="automation-route-count blocked">{counts.blocked} mailbox limited</span>}{counts.unknown > 0 && <span className="automation-route-count uncertain">{counts.unknown} uncertain</span>}</summary>
              <ul>
                {displayRoutes(routes).map(([edge, ...otherMatches]) => <li key={edge.id} data-route-id={edge.id}><strong>{edge.output.name} → {names.get(edge.to)}</strong>
                  {[edge, ...otherMatches].map((match, index) => <div key={match.id}>
                  <small>{match.output.conditional ? 'Conditional · ' : ''}{edgeContext(match)}</small>
                  {layout.loops.has(match.id)&&<small>Unconditional loop</small>}
                  {match.mailbox && match.mailbox !== 'available' && <small>{mailboxLabel[match.mailbox]}</small>}
                  <div className="automation-route-actions">{(['output','trigger'] as const).map(side=>{
                    if(side==='output' && index>0)return null;
                    const nodeId=side==='output'?match.from:match.to;
                    const label=side==='output'?`Edit output · ${names.get(nodeId)} · ${edge.output.name}`:
                      `Edit trigger · ${names.get(nodeId)} · ${match.trigger} · Set ${match.input.setIndex+1}`;
                    return <button key={side} type="button" title={label} aria-label={label}
                      onFocus={()=>setHighlight({edgeId:edge.id,side,nodeId})} onBlur={()=>setHighlight(undefined)}
                      onClick={event=>edit(nodeId,{side,edge:match},event.currentTarget)}>{side==='output'?'Output':otherMatches.length?`Trigger · Set ${match.input.setIndex+1}`:'Trigger'}</button>;
                  })}</div>
                  {match.precedence?.map(rule => <small key={rule.id}>{rule.title}{rule.priority!==undefined ? ` (priority ${rule.priority})` : ''} takes precedence {rule.recipient ? `for ${rule.recipient}` : 'for any recipient'}{rule.phase === 'dispatch' ? ' when its conditions are satisfied' : ' when eligible'}.</small>)}</div>)}</li>)}
                {node.outputs.filter(output => !output.matched).map(output => <li key={output.id}><strong>{output.name}</strong>
                  <small>{output.conditional ? 'Conditional · ' : ''}{node.eligibility === 'pending' ? 'Eligibility pending' : output.folderMatch === 'missing' ? 'Destination unavailable' : output.folderMatch === 'unresolved' ? 'Folder match unresolved' : 'No matching trigger'}</small></li>)}
              </ul>
            </details>}
          </div>;
        })}
    </div>
    </div>
    </div>
  </>;
}
