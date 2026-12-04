import type {TopologyEdge, TopologyNode} from './automationTopology';

export type GraphEditorTarget =
  | {side: 'trigger'; edge: TopologyEdge}
  | {side: 'output'; edge: TopologyEdge};

export const graphNodeWidth = 180;
export const graphNodeHeight = 64;
const columnSpacing = 224;
const layerSpacing = 132;
const margin = 56;

function distances(id: string, adjacency: Map<string, string[]>) {
  const distance = new Map([[id, 0]]);
  const queue = [id];
  for (const from of queue) {
    for (const to of adjacency.get(from) || []) {
      if (distance.has(to)) continue;
      distance.set(to, distance.get(from)! + 1);
      queue.push(to);
    }
  }
  return distance;
}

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

/** Only a known, usable handoff with a single receiving condition fixes order. */
export function isUnconditionalRoute(edge: TopologyEdge, enabled: ReadonlySet<string>) {
  return edge.trigger === 'handoff' && !edge.output.conditional && edge.compatibility === 'compatible' &&
    edge.input.conditions.length === 1 && !edge.input.flags.length &&
    !edge.filters.commitBranch && !edge.filters.commitAllExcept &&
    (!edge.mailbox || edge.mailbox === 'available') && enabled.has(edge.from) && enabled.has(edge.to);
}

export function focusAutomationGraph(nodes: TopologyNode[], edges: TopologyEdge[], selected: string) {
  const forward = adjacencyFor(edges);
  const reverse = adjacencyFor(edges,true);
  const connected = new Set([selected]);
  const queue = [selected];
  for (const id of queue) {
    for (const next of [...forward.get(id)||[], ...reverse.get(id)||[]]) {
      if (connected.has(next)) continue;
      connected.add(next);
      queue.push(next);
    }
  }
  const visible = nodes.filter(node => connected.has(node.id));
  const routes = edges.filter(edge => connected.has(edge.from) && connected.has(edge.to));
  const enabled = new Set(visible.filter(node => node.enabled).map(node => node.id));
  const firm = routes.filter(edge => isUnconditionalRoute(edge, enabled));
  const firmForward = adjacencyFor(firm);
  const firmReverse = adjacencyFor(firm,true);
  const firmDown = distances(selected,firmForward);
  const firmUp = distances(selected,firmReverse);
  const down = distances(selected,forward);
  const up = distances(selected,reverse);

  // Find strongly connected components of the firm routes without recursive traversal.
  const visited = new Set<string>();
  const finished: string[] = [];
  for (const {id} of visible) {
    if (visited.has(id)) continue;
    const stack: {id:string; next:number}[] = [{id,next:0}];
    visited.add(id);
    while (stack.length) {
      const frame = stack.at(-1)!;
      const next = firmForward.get(frame.id)?.[frame.next++];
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
      for (const next of firmReverse.get(member) || []) {
        if (components.has(next)) continue;
        components.set(next,id);
        members.push(next);
      }
    }
  }
  const loops = new Set(firm.filter(edge => components.get(edge.from)===components.get(edge.to)).map(edge=>edge.id));
  const levels = new Map<string, number>();
  for (const {id} of visible) {
    const firmResult = firmDown.has(id) !== firmUp.has(id);
    const a = firmResult ? firmDown.get(id) : down.get(id);
    const b = firmResult ? firmUp.get(id) : up.get(id);
    levels.set(id, a !== undefined && b === undefined ? a : b !== undefined && a === undefined ? -b : 0);
  }

  // Order tied peers by the remaining firm DAG, keeping the selected row anchored.
  const ordering = firm.filter(edge => !loops.has(edge.id));
  const inbound = new Map(visible.map(node => [node.id,0]));
  const orderedForward = adjacencyFor(ordering);
  for (const edge of ordering) inbound.set(edge.to,inbound.get(edge.to)!+1);
  const sorted = visible.filter(node => !inbound.get(node.id)).map(node => node.id);
  for (const id of sorted) {
    for (const next of orderedForward.get(id) || []) {
      const level = levels.get(id)!, successor = levels.get(next)!;
      if (next !== selected && level >= successor && (successor >= 0 || level < 0)) {
        levels.set(next, level + 1);
      }
      inbound.set(next,inbound.get(next)!-1);
      if (!inbound.get(next)) sorted.push(next);
    }
  }

  const groups = new Map<number, TopologyNode[]>();
  for (const node of visible) {
    const level = levels.get(node.id)!;
    const group = groups.get(level) || [];
    group.push(node);
    groups.set(level,group);
  }
  const positions = new Map<string,{x:number; y:number}>();
  let y = 0, minX = 0, maxX = 0;
  for (const [level, group] of [...groups].sort(([a],[b]) => a-b)) {
    const center = group.find(node => node.id === selected);
    const peers = group.filter(node => node !== center).sort((a,b) => a.id.localeCompare(b.id));
    const circular = peers.length >= 5;
    const radius = circular ? columnSpacing / (2 * Math.sin(Math.PI / peers.length)) : 0;
    const centerY = y + radius;
    if (center) positions.set(selected,{x:0,y:centerY});
    const slots = center ? [-2,-1,1,2].slice(2-Math.floor(peers.length/2),2+Math.ceil(peers.length/2)) : [];
    peers.forEach((node,index) => {
      const angle = index * Math.PI * 2 / peers.length - Math.PI / 2;
      const x = circular ? Math.cos(angle)*radius : columnSpacing * (center ? slots[index] : index-(peers.length-1)/2);
      const nodeY = circular ? centerY+Math.sin(angle)*radius : centerY;
      positions.set(node.id,{x,y:nodeY});
      minX = Math.min(minX,x);
      maxX = Math.max(maxX,x);
    });
    y += radius * 2 + layerSpacing;
  }
  // Symmetric horizontal padding keeps the selection centered in the board.
  const halfWidth = Math.max(-minX,maxX)+graphNodeWidth/2+margin;
  for (const point of positions.values()) {
    point.x += halfWidth;
    point.y += margin+graphNodeHeight/2;
  }
  return {nodes:visible, edges:routes, positions, loops, width:halfWidth*2,
    height:y-layerSpacing+graphNodeHeight+margin*2};
}

export function nearestGraphEndpoint(
  pointer: {x:number; y:number}, source: {x:number; y:number}, target: {x:number; y:number},
) {
  const distance = (point: {x:number;y:number}) => (pointer.x-point.x)**2+(pointer.y-point.y)**2;
  return distance(source) <= distance(target) ? 'output' : 'trigger';
}

type GraphPoint = {x: number; y: number};

export function graphConnector(from: GraphPoint, to: GraphPoint, loop: boolean, lane: number) {
  const halfWidth = graphNodeWidth / 2;
  const halfHeight = graphNodeHeight / 2;
  const arrowGap = 5;
  const laneOffset = Math.ceil(lane / 2) * 14 * (lane % 2 ? 1 : -1);
  const dx = to.x - from.x;
  const dy = to.y - from.y;

  if (dy > 0.01) {
    const source = {x: from.x, y: from.y + halfHeight};
    const target = {x: to.x, y: to.y - halfHeight - arrowGap};
    const bend = Math.max(22, Math.min(72, (target.y - source.y) / 2));
    const neck = Math.min(12, bend / 2);
    const startY = source.y + neck;
    const endY = target.y - neck;
    const path = `M ${source.x} ${source.y} L ${source.x} ${startY} C ${source.x + laneOffset} ${source.y + bend}, ${target.x + laneOffset} ${target.y - bend}, ${target.x} ${endY} L ${target.x} ${target.y}`;
    return {source, target, path};
  }

  const facing = !loop && Math.abs(dx) >= graphNodeWidth + 30;
  const sourceSide = facing ? Math.sign(dx) : 1;
  const targetSide = facing ? -sourceSide : sourceSide;
  const source = {x: from.x + sourceSide * halfWidth, y: from.y + 12};
  const target = {x: to.x + targetSide * (halfWidth + arrowGap), y: to.y - 12};

  if (!facing) {
    const clearance = Math.max(source.x, target.x) + 34 + lane * 11;
    const path = `M ${source.x} ${source.y} C ${clearance} ${source.y}, ${clearance} ${target.y}, ${target.x} ${target.y}`;
    return {source, target, path};
  }

  const gap = Math.abs(target.x - source.x);
  const neck = Math.min(18, gap / 6);
  const startX = source.x + sourceSide * neck;
  const endX = target.x + targetSide * neck;
  const midX = (source.x + target.x) / 2;
  const midY = Math.abs(dy) < 0.01 && Math.abs(dx) > graphNodeWidth * 2
    ? from.y - halfHeight - 22 - lane * 12
    : (source.y + target.y) / 2 + laneOffset;
  const path = `M ${source.x} ${source.y} C ${startX} ${source.y}, ${startX} ${midY}, ${midX} ${midY} S ${endX} ${target.y}, ${target.x} ${target.y}`;
  return {source, target, path};
}
