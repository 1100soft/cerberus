import {deriveAutomationTopology} from './automationTopology';
import {routeAutomationChain} from './automationGraph';

export type GraphRequest = {id: number; selectedId: string; project: Parameters<typeof deriveAutomationTopology>};
self.onmessage = ({data}: MessageEvent<GraphRequest>) => {
  try {
    const graph=deriveAutomationTopology(...data.project);
    const chain=routeAutomationChain(graph.nodes,graph.edges,data.selectedId);
    self.postMessage({id:data.id,chain});
  } catch {
    self.postMessage({id:data.id,error:true});
  }
};
