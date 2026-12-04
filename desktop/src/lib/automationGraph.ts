import {graphStrokeGeometry} from './automationGraphStrokes';
import {candidateNodeOrders} from './automationGraphOrdering';
import {isUnconditionalRoute, layoutConnectedAutomationGraph} from './focusedAutomationGraph';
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
  const enabled=new Set(ranked.nodes.filter(node=>node.enabled).map(node=>node.id));
  const connections = [
    ...displayRoutes(ranked.edges).map(matches=>({...matches[0],conditional:!matches.some(edge=>isUnconditionalRoute(edge,enabled))})),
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
  const base=layout;
  const tryLayout=(positions:typeof layout.positions,width:number,height:number)=>{
    const candidate=routeAutomationGraph(positions,width,height,connections);
    if(compareRouting(candidate.quality,routes.quality)<0){
      layout={...ranked,width,height,positions};
      routes=candidate;
    }
  };
  // Give return arrows extra room without losing straight feeder alignment.
  for (const [horizontal,vertical] of [[2,1],[2,2],[3,2],[3,3]]) {
    if(connections.length>32 && routes.size===connections.length) break;
    const positions=new Map([...base.positions].map(([id,{x,y}])=>[id,{x:x*horizontal,y:y*vertical}]));
    tryLayout(positions,base.width*horizontal,base.height*vertical);
  }
  return {layout,routes,strokes:graphStrokeGeometry(routes,connections),unrouted:connections.length-routes.size};
}

export type RoutedChain = ReturnType<typeof routeAutomationChain>;
export const emptyAutomationChain = {layout: layoutConnectedAutomationGraph([],[],''),
  routes: new Map() as Pick<RoutedChain['routes'],'get'>, strokes:{segments:[],bends:[]} as RoutedChain['strokes'], unrouted:0};
