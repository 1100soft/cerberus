import type { SavedPrompt } from './automationTypes';
import {deriveAutomationTopology} from './automationTopology';
import {routeAutomationChain,type RoutedChain} from './automationGraph';

const visualFields = [
  'id','title','kind','enabled','trigger','conditions','conditionSets','minutes','commitBranch','commitAllExcept',
  'commitContent','architectureRole','architectureReview','architectureProjectIds','architectureProducerId','architecturePaths',
  'sessionGroup','reuseSession','nativeMailMove','emailRecipient','emailState','emailPriority','feedbackPath','feedbackFolder','requiresMailbox',
  'handoffName','handoffVariables','emitsHandoffs','declaredOutputs','repositoryId','repositoryIds','includeFutureRepositories',
  'handoffOnly','target','provider',
] as const satisfies readonly (keyof SavedPrompt)[];

export function automationGraphJobKey(job:SavedPrompt) {
  return JSON.stringify(visualFields.map(field=>job[field]));
}

export type CachedChain = {fingerprint:string; jobKeys:Record<string,string>; chain:RoutedChain};
export type CachedProject = {id:string; chains:CachedChain[]};
export type GraphProjectInput = Parameters<typeof deriveAutomationTopology>;

export function refreshCachedProject(project:GraphProjectInput, cached?:CachedProject):CachedProject {
  const [jobs,,projectId]=project;
  const graph=deriveAutomationTopology(...project);
  const previous=new Map(cached?.chains.map(entry=>[entry.fingerprint,entry]));
  const jobKeys=new Map(jobs.map(job=>[job.id,automationGraphJobKey(job)]));
  const links=new Map<string,string[]>();
  for(const edge of graph.edges){
    for(const [from,to] of [[edge.from,edge.to],[edge.to,edge.from]]){
      const linked=links.get(from)||[];
      linked.push(to);
      links.set(from,linked);
    }
  }
  const byId=new Map(graph.nodes.map(node=>[node.id,node]));
  const visited=new Set<string>();
  const chains:CachedChain[]=[];
  for(const id of [...byId.keys()].sort()){
    if(visited.has(id))continue;
    const members=new Set([id]);
    const queue=[id];
    visited.add(id);
    for(const member of queue){
      for(const peer of links.get(member)||[]){
        if(members.has(peer))continue;
        members.add(peer);
        visited.add(peer);
        queue.push(peer);
      }
    }
    const nodes=queue.sort().map(key=>byId.get(key)!);
    const edges=graph.edges.filter(edge=>members.has(edge.from)&&members.has(edge.to))
      .sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
    const keys=Object.fromEntries(nodes.map(node=>[node.id,jobKeys.get(node.id)!]));
    const fingerprint=JSON.stringify([nodes,edges]);
    const existing=previous.get(fingerprint);
    const unchanged=existing&&nodes.every(node=>existing.jobKeys[node.id]===keys[node.id]);
    chains.push(unchanged?existing:existing?{...existing,jobKeys:keys}:
      {fingerprint,jobKeys:keys,chain:routeAutomationChain(nodes,edges,id)});
  }
  if(cached?.chains.length===chains.length&&chains.every((chain,index)=>chain===cached.chains[index]))return cached;
  return {id:projectId!,chains};
}
