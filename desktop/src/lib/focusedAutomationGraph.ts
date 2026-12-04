import type {TopologyEdge, TopologyEvent, TopologyNode} from './automationTopology';

export type GraphEditorTarget =
  | {side: 'trigger'; edge: TopologyEdge}
  | {side: 'output'; edge: TopologyEdge}
  | {side: 'event'; event: TopologyEvent};

export const graphNodeWidth = 112;
export const graphNodeHeight = 56;
const columnSpacing = 168;
const layerSpacing = 112;
const margin = 56;

function adjacencyFor(edges: TopologyEdge[], reverse = false) {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const [from, to] = reverse ? [edge.to, edge.from] : [edge.from, edge.to];
    const targets = adjacency.get(from) || [];
    targets.push(to);
    adjacency.set(from, targets);
  }
  return adjacency;
}

/** A known, usable handoff with a single receiving condition fixes order even in a cycle. */
export function isUnconditionalRoute(edge: TopologyEdge, enabled: ReadonlySet<string>) {
  return edge.trigger === 'handoff' && !edge.output.conditional && edge.compatibility === 'compatible' &&
    edge.input.conditions.length === 1 && !edge.input.flags.length &&
    !edge.filters.commitBranch && !edge.filters.commitAllExcept &&
    (!edge.mailbox || edge.mailbox === 'available') && enabled.has(edge.from) && enabled.has(edge.to);
}

function stronglyConnected(ids: string[], edges: TopologyEdge[]) {
  const forward = adjacencyFor(edges);
  const reverse = adjacencyFor(edges, true);
  // Find strongly connected components without recursive traversal.
  const visited = new Set<string>();
  const finished: string[] = [];
  for (const id of ids) {
    if (visited.has(id)) continue;
    const stack: {id:string; next:number}[] = [{id,next:0}];
    visited.add(id);
    while (stack.length) {
      const frame = stack.at(-1)!;
      const next = forward.get(frame.id)?.[frame.next++];
      if (next === undefined) {
        finished.push(frame.id);
        stack.pop();
      } else if (!visited.has(next)) {
        visited.add(next);
        stack.push({id:next,next:0});
      }
    }
  }
  const components = new Map<string,string>();
  for (const id of finished.reverse()) {
    if (components.has(id)) continue;
    const members = [id];
    components.set(id,id);
    for (const member of members) {
      for (const next of reverse.get(member) || []) {
        if (components.has(next)) continue;
        components.set(next,id);
        members.push(next);
      }
    }
  }
  return components;
}

function reachable(forward: Map<string, string[]>, roots: Iterable<string>) {
  const distances = new Map<string, number>();
  const queue = [...roots];
  for (const id of queue) distances.set(id, 0);
  for (const id of queue) {
    for (const next of forward.get(id) || []) {
      if (distances.has(next)) continue;
      distances.set(next, distances.get(id)! + 1);
      queue.push(next);
    }
  }
  return distances;
}

function alignPeers(ids: string[], forward: Map<string, string[]>, fanOuts: string[][]) {
  const peers = new Map(ids.map(id => [id, id]));
  const members = new Map(ids.map(id => [id, [id]]));
  const groupedRoutes = () => {
    const grouped = new Map<string, string[]>();
    for (const [from, targets] of forward) {
      const source = peers.get(from)!;
      const next = new Set(grouped.get(source));
      for (const id of targets) {
        const target = peers.get(id)!;
        if (source !== target) next.add(target);
      }
      grouped.set(source, [...next]);
    }
    return grouped;
  };
  let grouped = groupedRoutes();
  for (const targets of fanOuts) {
    for (const [index, id] of targets.entries()) {
      const anchor = peers.get(id)!;
      for (const target of targets.slice(index + 1)) {
        const peer = peers.get(target)!;
        if (peer === anchor || reachable(grouped, [anchor]).has(peer) || reachable(grouped, [peer]).has(anchor)) continue;
        const joined = members.get(peer)!;
        members.get(anchor)!.push(...joined);
        for (const child of joined) peers.set(child, anchor);
        members.delete(peer);
        grouped = groupedRoutes();
      }
    }
  }
  return {grouped, members};
}

export function layoutAutomationGraph(nodes: TopologyNode[], edges: TopologyEdge[]) {
  const compare = (a: {id: string}, b: {id: string}) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const visible = [...nodes].sort(compare);
  const routes = [...edges].sort(compare);
  const ids = visible.map(node => node.id);
  const enabled = new Set(visible.filter(node => node.enabled).map(node => node.id));
  const firm = routes.filter(edge => isUnconditionalRoute(edge, enabled));
  const firmComponents = stronglyConnected(ids, firm);
  const routeComponents = stronglyConnected(ids, routes);
  const loops = new Set(firm.filter(edge => firmComponents.get(edge.from) === firmComponents.get(edge.to)).map(edge => edge.id));

  const crossesCycleBoundary = (edge: TopologyEdge) => routeComponents.get(edge.from) !== routeComponents.get(edge.to);
  const ordering = routes.filter(edge => crossesCycleBoundary(edge) ||
    (isUnconditionalRoute(edge, enabled) && !loops.has(edge.id)));
  const forward = adjacencyFor(ordering);
  const externalEntries = new Set(visible.filter(node => node.externalTrigger && node.enabled).map(node => node.id));
  const boundaryEntries = new Set(routes.filter(crossesCycleBoundary).map(edge=>edge.to));
  const entries = new Set([...externalEntries,...boundaryEntries]);

  // Use explicit routes outward from the entries. Keep returning routes in the drawing.
  const cycleRoutes = routes.filter(edge => !crossesCycleBoundary(edge) &&
    firmComponents.get(edge.from) !== firmComponents.get(edge.to) &&
    enabled.has(edge.from) && enabled.has(edge.to) && (!edge.mailbox || edge.mailbox === 'available') &&
    (edge.trigger === 'handoff' || (edge.trigger === 'commit' && edge.filters.architectureProducerId)));
  const distance = reachable(adjacencyFor(cycleRoutes), entries);
  const rankBefore = (from: string, to: string) => {
    const targets = forward.get(from) || [];
    if (targets.includes(to) || reachable(forward, [to]).has(from)) return;
    targets.push(to);
    forward.set(from, targets);
  };
  // A named handoff from a boundary entry can feed an automation with its own
  // external trigger. The trigger is another way in, not a reason to reverse it.
  for (const edge of cycleRoutes) {
    if (edge.trigger==='handoff' && boundaryEntries.has(edge.from) && externalEntries.has(edge.to)) rankBefore(edge.from,edge.to);
  }
  const candidates = cycleRoutes.filter(edge => distance.has(edge.from) && distance.get(edge.from)! < distance.get(edge.to)! && !entries.has(edge.to) &&
    !isUnconditionalRoute(edge, enabled));
  candidates.sort((a, b) => distance.get(a.from)! - distance.get(b.from)! ||
    Number(b.trigger === 'handoff') - Number(a.trigger === 'handoff') || compare(a, b));
  for (const edge of candidates) rankBefore(edge.from, edge.to);
  const fanOuts = ids.map(id => [...new Set(forward.get(id))].sort()).filter(targets => targets.length > 1);
  const fanIns = visible.filter(node=>node.events?.length)
    .map(node=>ids.filter(id=>forward.get(id)?.includes(node.id))).filter(sources=>sources.length>1);
  // Keep independent external entries ahead of non-entry peers with longer branches.
  for (const entry of externalEntries) {
    const downstream = reachable(forward, [entry]);
    for (const id of ids) {
      if (!externalEntries.has(id) && !downstream.has(id) &&
        routeComponents.get(entry) === routeComponents.get(id) &&
        firmComponents.get(entry) !== firmComponents.get(id)) rankBefore(entry, id);
    }
  }

  const {grouped, members} = alignPeers(ids, forward, [...fanOuts,...fanIns]);
  const ranks = [...members.keys()];
  const inbound = new Map(ranks.map(id => [id, 0]));
  const fromRoot = new Map(ranks.map(id => [id, 0]));
  const toLeaf = new Map(ranks.map(id => [id, 0]));
  for (const targets of grouped.values()) {
    for (const id of targets) inbound.set(id, inbound.get(id)! + 1);
  }

  const ordered = ranks.filter(id => inbound.get(id) === 0);
  for (const id of ordered) {
    for (const next of grouped.get(id) || []) {
      fromRoot.set(next, Math.max(fromRoot.get(next)!, fromRoot.get(id)! + 1));
      inbound.set(next, inbound.get(next)! - 1);
      if (inbound.get(next) === 0) ordered.push(next);
    }
  }
  for (const id of ordered.reverse()) {
    for (const next of grouped.get(id) || []) {
      toLeaf.set(id, Math.max(toLeaf.get(id)!, toLeaf.get(next)! + 1));
    }
  }

  // Longest remaining chain sorts first. Within it, earlier roots precede joins.
  // Sinks share the bottom row regardless of the length of the paths into them.
  const groups = new Map<string, {remaining: number; progress: number; ids: string[]}>();
  for (const id of ranks) {
    const remaining = toLeaf.get(id)!;
    const progress = remaining === 0 ? 0 : fromRoot.get(id)!;
    const key = `${remaining}:${progress}`;
    const group = groups.get(key) || {remaining, progress, ids: []};
    group.ids.push(...members.get(id)!);
    groups.set(key, group);
  }

  const rows = [...groups.values()].sort((a, b) => b.remaining - a.remaining || a.progress - b.progress);
  const nodesById = new Map(visible.map(node => [node.id,node]));
  const positions = new Map<string, {x: number; y: number}>();
  const events: (TopologyEvent & {targetId: string})[] = [];
  const boardRows = [{ids: [] as string[], events: [] as typeof events},
    ...rows.map(row=>({ids: row.ids.sort(), events: [] as typeof events}))];
  rows.forEach((row,index)=>{
    for (const id of row.ids) {
      for (const event of nodesById.get(id)?.events || []) {
        const entry={...event,targetId:id};
        boardRows[index].events.push(entry);
        events.push(entry);
      }
    }
  });
  if (!boardRows[0].events.length) boardRows.shift();
  const width = Math.max(1,...boardRows.map(row=>row.ids.length+row.events.length))*columnSpacing + margin*2;
  boardRows.forEach((row, rank)=>{
    const y=margin+graphNodeHeight/2+rank*layerSpacing;
    const ids=[...row.ids,...row.events.map(event=>event.id)];
    ids.forEach((id,column)=>positions.set(id,{x:width/2+(column-(ids.length-1)/2)*columnSpacing,y}));
  });
  const height = Math.max(0,boardRows.length-1)*layerSpacing+graphNodeHeight+margin*2;
  return {nodes: visible, edges: routes, events, positions, loops, width, height};
}

export function layoutConnectedAutomationGraph(nodes: TopologyNode[], edges: TopologyEdge[], selectedId: string) {
  if (!nodes.some(node => node.id === selectedId)) return layoutAutomationGraph([], []);
  const forward = adjacencyFor(edges);
  const reverse = adjacencyFor(edges, true);
  const connected = new Set([selectedId]);
  const queue = [selectedId];
  for (const id of queue) {
    for (const neighbor of [...(forward.get(id) || []), ...(reverse.get(id) || [])]) {
      if (connected.has(neighbor)) continue;
      connected.add(neighbor);
      queue.push(neighbor);
    }
  }
  return layoutAutomationGraph(nodes.filter(node => connected.has(node.id)),
    edges.filter(edge => connected.has(edge.from) && connected.has(edge.to)));
}

export function nearestGraphEndpoint(
  pointer: {x:number; y:number}, source: {x:number; y:number}, target: {x:number; y:number},
) {
  const distance = (point: {x:number;y:number}) => (pointer.x-point.x)**2+(pointer.y-point.y)**2;
  return distance(source) <= distance(target) ? 'output' : 'trigger';
}

