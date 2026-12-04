import {graphArrowHead, graphArrowWidth, graphStrokePath} from '../lib/automationGraphStrokes';
import {Maximize} from 'lucide-react';
import {displayRoutes, emptyAutomationChain, type RoutedChain} from '../lib/automationGraph';
import {useAutomationGraph} from '../lib/useAutomationGraph';
import {graphNodeHeight, graphNodeWidth, nearestGraphEndpoint, type GraphEditorTarget} from '../lib/focusedAutomationGraph';
import {feedback} from '../lib/feedback';
import { memo, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from 'react';
import { inTopologyProject, type MailboxAvailability, type ManualEligibility, type TopologyEdge, type TopologyFolders } from '../lib/automationTopology';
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

type GraphLayout = RoutedChain['layout'];
type Highlight = {nodeId: string; edgeId?: string; side?: 'output' | 'trigger'; match?: number};

function GraphConnections({layout, routes, strokes, zoom, names, highlight, setHighlight, edit}: {
  layout: GraphLayout; routes: Pick<RoutedChain['routes'],'get'>; strokes:RoutedChain['strokes']; zoom:number; names: Map<string,string>; highlight?: Highlight;
  setHighlight: (value?: Highlight) => void; edit: Props['edit'];
}) {
  const marker = useId();
  const svg = useRef<SVGSVGElement>(null);
  const routeGroups = useMemo(()=>displayRoutes(layout.edges),[layout.edges]);
  const connections = useMemo(()=>new Map(routeGroups.map(matches=>[matches[0].id,matches[0]])),[routeGroups]);
  const events = useMemo(()=>new Map(layout.events.map(event=>[event.id,event])),[layout.events]);
  const tracks = useMemo(()=>[...strokes.segments,...strokes.bends].map(stroke=>{
    const tooltip=stroke.routeIds.map(id=>{
      const edge=connections.get(id);
      if(edge){
        const output=edge.output.conditional?`(${edge.output.name})`:edge.output.name;
        return `${names.get(edge.from)} → ${output} → ${names.get(edge.to)}`;
      }
      const event=events.get(id);
      return event?`${event.title} → ${names.get(event.targetId)}`:undefined;
    }).filter(Boolean).join('\n');
    return {stroke,tooltip,path:graphStrokePath(stroke,zoom)};
  }),[strokes,connections,events,names,zoom]);
  const sideAt = (event:MouseEvent<SVGPathElement>,route:NonNullable<ReturnType<RoutedChain['routes']['get']>>) => {
    const rect=svg.current!.getBoundingClientRect();
    return nearestGraphEndpoint({x:(event.clientX-rect.left)*layout.width/rect.width,
      y:(event.clientY-rect.top)*layout.height/rect.height},route.source,route.target);
  };
  return <svg ref={svg} className="automation-graph-connections" role="group" aria-label="Route connectors" viewBox={`0 0 ${layout.width} ${layout.height}`}>
    <defs><marker id={marker} markerWidth={graphArrowHead/zoom} markerHeight={graphArrowHead/zoom} viewBox="0 0 8 8" refX="8" refY="4" orient="auto" markerUnits="userSpaceOnUse">
      <path d="M0 0 L8 4 L0 8 Z" fill="currentColor"/>
    </marker></defs>
    <g aria-hidden="true" className="automation-graph-strokes">
      {[false,true].map(conditional=><g key={String(conditional)} opacity={conditional?0.5:1}
        data-conditional={conditional}>
        {tracks.filter(({stroke})=>stroke.conditional===conditional).map(({stroke,path})=>{
          const active=!!highlight?.edgeId && stroke.routeIds.includes(highlight.edgeId);
          const width=(active?graphArrowWidth+1:graphArrowWidth)/zoom;
          return <path key={stroke.id} d={path} fill="none" stroke="currentColor"
            className={active?'automation-route-stroke-active':undefined} strokeWidth={width}
            markerEnd={'arrow' in stroke && stroke.arrow?`url(#${marker})`:undefined}/>;
        })}
      </g>)}
    </g>
    {routeGroups.map(matches => {
      const edge=matches[0];
      const route = routes.get(edge.id);
      if (!route) return null;
      const {visiblePath} = route;
      const active = highlight?.edgeId === edge.id;
      const selectedMatch = matches[active ? highlight.match ?? 0 : 0] || edge;
      const evidence = matches.map(match=>[
        edgeContext(match),
        match.mailbox && match.mailbox !== 'available' && mailboxLabel[match.mailbox],
        ...match.precedence?.map(rule=>`${rule.title}${rule.priority!==undefined ? ` (priority ${rule.priority})` : ''} takes precedence ${rule.recipient ? `for ${rule.recipient}` : 'for any recipient'}`) || [],
      ].filter(Boolean).join(' · ')).join(' | ');
      const label = active && highlight.side === 'trigger' ?
        `Edit ${names.get(edge.to)} · ${edge.trigger} · Set ${selectedMatch.input.setIndex+1}` :
        `Edit ${names.get(edge.from)} · ${edge.output.name}`;
      return <g key={edge.id}>
        <path d={visiblePath} data-graph-edge={edge.id} data-edge-source={edge.from} data-edge-destination={edge.to} data-edge-output={edge.output.name}
          className="automation-route-keyboard" role="button" aria-label={label} aria-description={evidence} tabIndex={0}
          onFocus={()=>setHighlight({edgeId:edge.id,side:'output',nodeId:edge.from})} onBlur={()=>setHighlight(undefined)}
          onKeyDown={event=>{
            if(!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Enter',' '].includes(event.key))return;
            event.preventDefault();event.stopPropagation();
            const side=event.key==='ArrowUp'||event.key==='ArrowLeft'?'output':
              event.key==='ArrowDown'||event.key==='ArrowRight'?'trigger':active?highlight.side||'output':'output';
            const nodeId=side==='output'?edge.from:edge.to;
            if(event.key==='Enter'||event.key===' '){
              setHighlight(undefined);
              edit(nodeId,{side,edge:side==='trigger'?selectedMatch:edge},event.currentTarget);
            }else{
              const match=side==='trigger'&&active&&highlight.side==='trigger'?((highlight.match??0)+1)%matches.length:0;
              setHighlight({edgeId:edge.id,side,nodeId,match});
            }
          }}/>
      </g>;
    })}
    {tracks.map(({stroke,path,tooltip})=><path key={stroke.id} d={path} data-graph-track={stroke.id}
      data-track-routes={JSON.stringify(stroke.routeIds)} className="automation-route-hit" tabIndex={-1}
      ref={element=>{
        if(element&&element.getAttribute('title')!==tooltip&&element.dataset.zoomTitle!==tooltip)element.setAttribute('title',tooltip);
      }}
      onMouseDown={event=>{if(event.button===0)event.preventDefault();}}
      onClick={event=>{
        const id=stroke.routeIds[0],edge=connections.get(id),route=routes.get(id);
        setHighlight(undefined);
        if(edge&&route){
          const side=sideAt(event,route);
          edit(side==='output'?edge.from:edge.to,{side,edge},event.currentTarget);
        }else{
          const trigger=events.get(id);
          if(trigger)edit(trigger.targetId,{side:'event',event:trigger},event.currentTarget);
        }
      }}/>)}
  </svg>;
}

export const AutomationTopology = memo(function AutomationTopology(props: Props) {
  const {jobs, repositories, project, edit, selectedId} = props;
  const {facts,needsFolders,needsMailbox,factKey}=useMemo(()=>{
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
    return {facts,needsFolders,needsMailbox:needsFolders || scoped.some(automationRequiresMailbox),factKey:JSON.stringify([...facts])};
  },[jobs,project,props.accounts]);
  const {status: mailbox, folders}=useProjectMailbox(project?.id,needsMailbox,needsFolders);
  const {chain, error, pending} = useAutomationGraph({jobs,repositories,projectId:project?.id,selectedId,facts,factKey,mailbox,folders});
  const {layout,routes,strokes,unrouted} = chain || emptyAutomationChain;
  const scroll = useRef<HTMLDivElement>(null);
  const centered = useRef<string>();
  const fittedChain = useRef<string>();
  const fitMode = useRef(true);
  const zoomAnchor = useRef<{x: number; y: number}>();
  const pan = useRef<{id: number; x: number; y: number; left: number; top: number}>();
  const dragged = useRef(false);
  const [size, setSize] = useState({width: 0, height: 0});
  const [zoom, setZoom] = useState(1);
  const [panning, setPanning] = useState(false);
  const [highlight,setHighlight] = useState<Highlight>();
  const hasGraph = layout.nodes.length > 0;
  const chainKey=JSON.stringify([project?.id,layout.nodes.map(node=>node.id)]);
  const fitGraph=()=>{
    const pane=scroll.current;
    if(!pane || !size.width || !size.height) return;
    const next=Math.min(1,(size.width-12)/layout.width,(size.height-12)/layout.height);
    if(next<=0) return;
    fitMode.current=true;
    zoomAnchor.current={x:layout.width*next/2,y:layout.height*next/2};
    pane.scrollTo(zoomAnchor.current.x,zoomAnchor.current.y);
    setZoom(next);
  };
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
      const next = Math.min(2.5, Math.max(Math.min(0.10,zoom), zoom * Math.exp(-delta * 0.002)));
      if (next === zoom) return;
      fitMode.current=false;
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
    if (!pane) { centered.current = undefined; fittedChain.current=undefined; return; }
    if(size.width && size.height && fittedChain.current!==chainKey){
      fittedChain.current=chainKey;
      fitGraph();
      return;
    }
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
    if(!fitMode.current) pane.scrollTo(point.x * zoom, point.y * zoom);
  }, [layout, chainKey, project?.id, selectedId, size, zoom]);
  useLayoutEffect(()=>setHighlight(undefined),[project?.id]);
  const names = useMemo(()=>new Map(layout.nodes.map(node=>[node.id,node.title])),[layout.nodes]);
  if (!project) return <p className="panel-copy">Select a project to view its automation graph.</p>;
  if (!selectedId) return <p className="panel-copy">Select an automation to view its chain.</p>;
  if (error) return <p className="panel-copy" role="status">Could not lay out the automation graph.</p>;
  if (!chain) return <p className="panel-copy" role="status" aria-busy="true">Laying out the automation graph…</p>;
  if (!hasGraph) return <p className="panel-copy">{jobs.find(job=>job.id===selectedId)?.title || 'This automation'} is outside the selected project.</p>;
  return <>
    {layout.loops.size>0&&<p className="automation-loop-warning" role="status">Unconditional loop in this project</p>}
    {unrouted>0&&<p className="automation-loop-warning" role="status">{unrouted} {unrouted===1?'route could':'routes could'} not fit on the grid.</p>}
    <div className="automation-graph-controls">
      <div className="automation-graph-legend" role="group" aria-label="Arrow legend">
        {[false,true].map(conditional=><span key={String(conditional)}>
          <svg width="32" height={graphArrowHead} viewBox="0 0 32 12" aria-hidden="true" opacity={conditional?0.5:1}>
            <path d="M0 6 H20" fill="none" stroke="currentColor" strokeWidth={graphArrowWidth}/>
            <path d="M20 0 L32 6 L20 12 Z" fill="currentColor"/>
          </svg>
          {conditional?'Conditional':'Unconditional'}
        </span>)}
      </div>
      <button type="button" title="Fit graph to viewport" aria-label="Fit graph to viewport" onClick={fitGraph}><Maximize size={15}/></button>
    </div>
    <div className={`automation-graph-scroll ${panning ? 'automation-graph-panning' : ''}`} ref={scroll} tabIndex={0}
      aria-label="Project automation graph" aria-busy={pending}
      onPointerDown={event => {
        dragged.current = false;
        if (event.button !== 0 || event.pointerType !== 'mouse' ||
          (event.target instanceof Element && event.target.closest('button, summary, details, [data-graph-track]'))) return;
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
          fitMode.current=false;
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
    <div className="automation-graph-board" data-compact-labels={zoom<0.76} style={{width:layout.width,height:layout.height,
      left: size.width / 2, top: size.height / 2, transform: `scale(${zoom})`,
      '--graph-zoom': zoom} as CSSProperties}>
      <GraphConnections layout={layout} routes={routes} strokes={strokes} zoom={zoom} names={names} highlight={highlight} setHighlight={setHighlight} edit={edit}/>
      {layout.events.map(event=>{
        const point=layout.positions.get(event.id)!;
        return <div className="automation-graph-node automation-graph-event" key={event.id}
          style={{left:point.x-graphNodeWidth/2,top:point.y-graphNodeHeight/2}}>
          <button type="button" data-graph-event={event.id} title={event.title}
            aria-label={`Edit ${event.title} trigger for ${names.get(event.targetId)}`}
            className={highlight?.nodeId===event.id?'automation-node-highlight':undefined}
            onFocus={()=>setHighlight({nodeId:event.id,edgeId:event.id})} onBlur={()=>setHighlight(undefined)}
            onMouseEnter={()=>setHighlight({nodeId:event.id,edgeId:event.id})} onMouseLeave={()=>setHighlight(undefined)}
            onClick={click=>edit(event.targetId,{side:'event',event},click.currentTarget)}><strong>{event.title}</strong></button>
        </div>;
      })}
      {layout.nodes.map(node => {
          const point=layout.positions.get(node.id)!;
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
          </div>;
        })}
    </div>
    </div>
    </div>
  </>;
});
