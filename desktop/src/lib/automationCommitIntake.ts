import { api } from './api';
import { createsLocalCommit } from './commitEvents';

const commitHeads=new Map<string,Map<string,string>>();
const commitCheckpointKey=(repositoryId:string)=>`gitcerberus.commitCheckpoint.v1:${repositoryId}`;
function savedCommitHeads(repositoryId:string){
  try{
    const entries=JSON.parse(localStorage.getItem(commitCheckpointKey(repositoryId))||'null');
    if(Array.isArray(entries)&&entries.every(entry=>Array.isArray(entry)&&entry.length===2&&entry.every(value=>typeof value==='string')))return new Map<string,string>(entries);
  }catch(error){console.warn('Could not read commit checkpoint:',error);}
}
function rememberCommitHeads(repositoryId:string,heads:Map<string,string>){
  commitHeads.set(repositoryId,heads);
  try{localStorage.setItem(commitCheckpointKey(repositoryId),JSON.stringify([...heads]));}
  catch(error){console.warn('Could not save commit checkpoint:',error);}
}
const commitChecks=new Map<string,Promise<void>>();

export type CommitSnapshot=Awaited<ReturnType<typeof api.repositoryCommitState>>;
export function commitRefs(state:CommitSnapshot){return state.refs??[{key:'HEAD',...state}];}

export async function observeAutomationCommit(
  repositoryId: string,
  state: CommitSnapshot | undefined,
  routeLocalCommit: (repositoryId: string, ref: ReturnType<typeof commitRefs>[number]) => Promise<void>,
  dispatch: () => void,
){
  const previousCheck=commitChecks.get(repositoryId)||Promise.resolve();
  const check=previousCheck.catch(()=>{}).then(async()=>{
    const current=state||await api.repositoryCommitState(repositoryId);
    const refs=commitRefs(current),previous=commitHeads.get(repositoryId)||savedCommitHeads(repositoryId);
    const heads=new Map(refs.map(ref=>[ref.key,ref.head]));
    if(!previous){rememberCommitHeads(repositoryId,heads);return;}
    if(heads.size===previous.size&&[...heads].every(([key,head])=>previous.get(key)===head)){
      commitHeads.set(repositoryId,previous);
      return;
    }
    for(const ref of refs){
      if(previous.get(ref.key)===ref.head||!ref.head||!createsLocalCommit(ref.reflog))continue;
      await routeLocalCommit(repositoryId,ref);
    }
    rememberCommitHeads(repositoryId,heads);
    dispatch();
  });
  commitChecks.set(repositoryId,check);
  try{await check;}finally{if(commitChecks.get(repositoryId)===check)commitChecks.delete(repositoryId);}
}

export async function seedAutomationCommitHeads(
  ids: string[],
  observe: (repositoryId: string, state?: CommitSnapshot) => Promise<void>,
  isWatched: (id: string) => boolean,
){
  const fresh=ids.filter(id=>!commitHeads.has(id));
  if(fresh.length){
    const recovering=fresh.filter(id=>savedCommitHeads(id));
    const states=await api.repositoryCommitStatesBatch(fresh.filter(id=>!recovering.includes(id)));
    await Promise.allSettled([
      ...recovering.map(id=>observe(id)),
      ...Object.entries(states).filter(([id])=>!commitHeads.has(id)).map(([id,state])=>observe(id,state)),
    ]);
  }
  for(const id of commitHeads.keys())if(!isWatched(id))commitHeads.delete(id);
  return fresh;
}
