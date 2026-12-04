import {candidateNodeOrders} from './automationGraphOrdering';
import {layoutConnectedAutomationGraph} from './focusedAutomationGraph';
import {compareRouting, routeAutomationGraph} from './automationGraphRouting';
import type {TopologyEdge, TopologyNode} from './automationTopology';

export function displayRoutes(edges: TopologyEdge[]) {
  const groups = new Map<string, TopologyEdge[]>();
  for (const edge of edges) {
    const key = JSON.stringify([edge.from, edge.output.id, edge.to]);
    const matches = groups.get(key) || [];
    matches.push(edge);
    groups.set(key, matches);
  }
  return [...groups.values()].map(matches => matches.sort((a,b)=>a.input.setIndex-b.input.setIndex));
}

export function routeAutomationChain(nodes: TopologyNode[], edges: TopologyEdge[], selectedId: string) {
  const ranked = layoutConnectedAutomationGraph(nodes,edges,selectedId);
  const connections = [
    ...displayRoutes(ranked.edges).map(([edge])=>edge),
    ...ranked.events.map(event=>({id:event.id,from:event.id,to:event.targetId})),
  ];
  let layout = ranked;
  let routes = routeAutomationGraph(layout.positions,layout.width,layout.height,connections);
  for(const positions of candidateNodeOrders(ranked.positions,ranked.width,connections).slice(1)){
    const candidate=routeAutomationGraph(positions,ranked.width,ranked.height,connections);
    if(compareRouting(candidate.quality,routes.quality)<0){
      layout={...ranked,positions};
      routes=candidate;
    }
  }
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
  return {layout,routes,unrouted:connections.length-routes.size};
}

export type RoutedChain = ReturnType<typeof routeAutomationChain>;
export const emptyAutomationChain = {layout: layoutConnectedAutomationGraph([],[],''),
  routes: new Map() as Pick<RoutedChain['routes'],'get'>, unrouted:0};
