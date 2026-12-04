import {useEffect, useMemo, useRef, useState} from 'react';
import type {GraphRequest} from './automationGraph.worker';
import type {RoutedChain} from './automationGraph';

type Props = {
  jobs: GraphRequest['project'][0];
  repositories: GraphRequest['project'][1];
  projectId: GraphRequest['project'][2];
  selectedId: string;
  facts: GraphRequest['project'][3];
  factKey: string;
  mailbox: GraphRequest['project'][4];
  folders: GraphRequest['project'][5];
};

export function useAutomationGraph({jobs,repositories,projectId,selectedId,facts,factKey,mailbox,folders}: Props) {
  const project = useMemo<GraphRequest['project']>(()=>[jobs,repositories,projectId,facts,mailbox,folders],
    [jobs,repositories,projectId,factKey,mailbox,folders]);
  const cache = useMemo(()=>new Map<string,RoutedChain>(),[project]);
  const requestId = useRef(0);
  const [result,setResult] = useState<{selectedId:string; project:typeof project; chain?:RoutedChain; error?:boolean}>();
  const cached = cache.get(selectedId);
  const current = result?.project===project && result.selectedId===selectedId ? result : undefined;
  const previous = result?.project[2]===projectId && result?.chain?.layout.positions.has(selectedId) ? result.chain : undefined;

  useEffect(()=>{
    if (!projectId || !selectedId || cached) return;
    const worker = new Worker(new URL('./automationGraph.worker.ts',import.meta.url),{type:'module'});
    const id = ++requestId.current;
    let active = true;
    worker.onmessage = ({data})=>{
      if (!active || data.id!==id) return;
      worker.terminate();
      const chain: RoutedChain | undefined = data.chain;
      if (chain) {
        if (!chain.layout.nodes.length) cache.set(selectedId,chain);
        for (const node of chain.layout.nodes) cache.set(node.id,chain);
      }
      setResult({project,selectedId,chain,error:data.error});
    };
    worker.onerror = ()=>{
      if (!active) return;
      worker.terminate();
      setResult({project,selectedId,error:true});
    };
    worker.postMessage({id,project,selectedId} satisfies GraphRequest);
    return ()=>{active=false;worker.terminate();};
  },[cache,cached,project,projectId,selectedId]);

  return {chain:cached ?? current?.chain ?? previous,error:current?.error,pending:!cached&&!current};
}
