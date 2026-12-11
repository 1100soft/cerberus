import {useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {feedback} from './feedback';
import {subscribeSavedPrompts,savedPrompts} from './automationStore';
import {automationRequiresMailbox} from './automationDefinition';
import {inTopologyProject,type ManualEligibility,type MailboxAvailability,type TopologyFolders} from './automationTopology';
import {resolveAutomationRunAccount} from './automationAccounts';
import {automationGraphJobKey,type CachedProject,type GraphProjectInput} from './automationGraphCache';
import type {GraphRequest,GraphResponse} from './automationGraph.worker';
import type {Repository} from '../types';

export type GraphAccounts = Parameters<typeof resolveAutomationRunAccount> extends [unknown,unknown,unknown,...infer Rest]?Rest:never;
export type AutomationGraphCache = ReadonlyMap<string,CachedProject>;

function whenIdle(task:()=>void) {
  if(window.requestIdleCallback){
    const handle=window.requestIdleCallback(task);
    return ()=>window.cancelIdleCallback(handle);
  }
  const handle=window.setTimeout(task,80);
  return ()=>window.clearTimeout(handle);
}

function graphWorker(request:GraphRequest, done:(result:GraphResponse)=>void) {
  const worker=new Worker(new URL('./automationGraph.worker.ts',import.meta.url),{type:'module'});
  worker.onmessage=({data}:MessageEvent<GraphResponse>)=>{worker.terminate();done(data);};
  worker.onerror=()=>{worker.terminate();done({projects:[],error:true});};
  worker.postMessage(request);
  return ()=>worker.terminate();
}

type MailboxFact={status:MailboxAvailability;folders?:TopologyFolders};

export function useAutomationGraphPreload(repositories:Repository[],accounts:GraphAccounts,busy:boolean,priority?:string) {
  const jobs=useSyncExternalStore(subscribeSavedPrompts,savedPrompts);
  const visualJobs=useMemo(()=>jobs.map(job=>[job.id,automationGraphJobKey(job)] as const),[jobs]);
  const visualKey=useMemo(()=>JSON.stringify(visualJobs.map(([,key])=>key).sort()),[visualJobs]);
  const {definitions,jobKeys}=useMemo(()=>({definitions:jobs,jobKeys:new Map(visualJobs)}),[visualKey]);
  const [projects,setProjects]=useState<AutomationGraphCache>(()=>new Map());
  const projectRef=useRef(projects);
  const [hydrated,setHydrated]=useState(false);
  const completed=useRef(new Map<string,string>());
  const [mailboxes,setMailboxes]=useState<ReadonlyMap<string,MailboxFact>>(()=>new Map());
  const mailboxReads=useRef(new Map<string,{folders:boolean;token:symbol}>());
  const [mailRevision,setMailRevision]=useState(0);
  const priorityRef=useRef(priority);
  priorityRef.current=priority;
  const inputs=useMemo(()=>{
    return repositories.map(project=>{
      const facts=new Map<string,ManualEligibility>();
      for(const job of definitions){
        if(job.trigger!=='manual')continue;
        const agent=!job.kind||job.kind==='prompt';
        const account=!agent||(job.target==='new'&&resolveAutomationRunAccount(job,project.id,project,...accounts));
        facts.set(job.id,job.handoffOnly||!account?'ineligible':'eligible');
      }
      const scoped=definitions.filter(job=>facts.get(job.id)!=='ineligible'&&inTopologyProject(job,project));
      const needsFolders=scoped.some(job=>job.declaredOutputs?.some(output=>output.kind==='mail-move'));
      const needsMail=needsFolders||scoped.some(automationRequiresMailbox);
      const key=JSON.stringify([scoped.map(job=>jobKeys.get(job.id)).sort(),needsMail,needsFolders]);
      return {id:project.id,scoped,facts,needsFolders,needsMail,key};
    });
  },[definitions,jobKeys,repositories,accounts]);
  const inputsKey=JSON.stringify(inputs.map(({id,key})=>[id,key]).sort());
  const stableInputs=useMemo(()=>inputs,[inputsKey]);

  useEffect(()=>graphWorker({kind:'hydrate'},result=>{
    projectRef.current=new Map(result.projects.map(project=>[project.id,project]));
    setProjects(projectRef.current);
    setHydrated(true);
  }),[]);
  useEffect(()=>{
    const changed=(event:Event)=>{
      const id=(event as CustomEvent<string>).detail;
      if(id)mailboxReads.current.delete(id);else mailboxReads.current.clear();
      setMailboxes(current=>{
        const next=new Map(current);
        if(id)next.delete(id);else next.clear();
        return next;
      });
      setMailRevision(value=>value+1);
    };
    window.addEventListener('feedback-config-changed',changed);
    return ()=>window.removeEventListener('feedback-config-changed',changed);
  },[]);
  useEffect(()=>{
    if(busy)return;
    return whenIdle(()=>{
      for(const project of stableInputs){
        const previous=mailboxReads.current.get(project.id);
        if(!project.needsMail||previous&&(previous.folders||!project.needsFolders))continue;
        const token=Symbol();
        mailboxReads.current.set(project.id,{folders:project.needsFolders,token});
        const publish=(status:MailboxAvailability,folders?:TopologyFolders)=>{
          if(mailboxReads.current.get(project.id)?.token!==token)return;
          setMailboxes(current=>new Map(current).set(project.id,{status,folders}));
        };
        void feedback.config(project.id).then(async config=>{
          if(!config?.enabled){publish('unavailable');return;}
          publish('available');
          if(!project.needsFolders)return;
          try{publish('available',{config,nodes:await feedback.setup(project.id,config)});}
          catch{/* Keep the enabled mailbox fact if the folder lookup fails. */}
        },()=>publish('failed'));
      }
    });
  },[busy,stableInputs,mailRevision]);

  useEffect(()=>{
    if(!hydrated||busy)return;
    let stopped=false;
    let cancel=()=>{};
    const queue=stableInputs.map(item=>{
      const mailbox=item.needsMail?mailboxes.get(item.id):undefined;
      return {item,mailbox,key:JSON.stringify([item.key,mailbox])};
    }).filter(({item,key,mailbox})=>completed.current.get(item.id)!==key&&
      (!item.needsMail||mailbox||!projectRef.current.has(item.id)))
      .sort((a,b)=>Number(b.item.id===priorityRef.current)-Number(a.item.id===priorityRef.current));
    const advance=()=>{
      const next=queue.shift();
      if(!next||stopped)return;
      cancel=whenIdle(()=>{
        const {item,mailbox,key}=next;
        const project:GraphProjectInput=[item.scoped,repositories,item.id,item.facts,mailbox?.status??'checking',mailbox?.folders];
        cancel=graphWorker({kind:'build',project,cached:projectRef.current.get(item.id)},result=>{
          if(stopped)return;
          completed.current.set(item.id,key);
          if(result.projects.length){
            const nextCache=new Map(projectRef.current);
            for(const project of result.projects){
              const previous=new Map(nextCache.get(project.id)?.chains.map(entry=>[entry.fingerprint,entry.chain]));
              nextCache.set(project.id,{...project,chains:project.chains.map(entry=>{
                const chain=previous.get(entry.fingerprint);
                return chain?{...entry,chain}:entry;
              })});
            }
            projectRef.current=nextCache;
            setProjects(nextCache);
          }
          advance();
        });
      });
    };
    advance();
    return ()=>{stopped=true;cancel();};
  },[busy,hydrated,mailboxes,stableInputs,repositories]);
  return projects;
}
