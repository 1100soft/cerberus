import type { SavedPrompt } from './automationTypes';

const key='gitcerberus.savedPrompts.v1';
const executionKeyFor=(id:string)=>`gitcerberus.savedPromptExecution.v1:${id}`;
const executionFields=['nextAt','lastAt','lastResult','state','errorUnread','sawWorking','feedbackSince','ciSince'] as const;
export type ExecutionUpdate=Partial<Pick<SavedPrompt, typeof executionFields[number]>>;
export let definitionWrite:string|undefined;
const listeners=new Set<()=>void>();
export let jobs:SavedPrompt[]=read();

function read():SavedPrompt[] {
  try {
    const data=JSON.parse(localStorage.getItem(key)||'[]');
    if(!Array.isArray(data))return [];
    const definitions=data.filter(item=>item&&typeof item.id==='string'&&typeof item.prompt==='string'&&typeof item.threadId==='string');
    definitionWrite=definitions[0]?.definitionWrite;
    return definitions.map(({definitionWrite: marker,...definition})=>{
      let job=definition as SavedPrompt;
      try {
        const execution=JSON.parse(localStorage.getItem(executionKeyFor(job.id))||'null');
        if(execution&&execution.definitionWrite===marker&&execution.fields){
          job={...job,...Object.fromEntries(executionFields.filter(field=>Object.hasOwn(execution.fields,field)).map(field=>[field,execution.fields[field]]))};
        }
      }catch{/* Keep the last complete definition snapshot. */}
      if(job.kind==='shell'&&!job.scriptRuntime)job={...job,scriptRuntime:{preset:'bash'}};
      if(job.kind==='git'||job.kind==='shell'||job.kind==='notification'||job.target==='new')return job;
      return {...job,state:'error',lastResult:'Existing-conversation delivery was retired. Create a new in-app automation from this prompt.'};
    });
  }catch{return [];}
}
function writeSavedState(storageKey:string,value:unknown){
  const serialized=JSON.stringify(value);
  localStorage.setItem(storageKey,serialized);
  if(localStorage.getItem(storageKey)!==serialized)throw new Error('Automation could not be saved on this device.');
}
export function publishAutomationDefinitions(next:SavedPrompt[], afterWrite:()=>void){
  const marker=crypto.randomUUID();
  writeSavedState(key,next.map(job=>({...job,definitionWrite:marker})));
  definitionWrite=marker;
  jobs=next;
  afterWrite();
  notifyAutomationSubscribers();
}

export function forgetAutomationExecution(id:string){
  try{localStorage.removeItem(executionKeyFor(id));}catch{/* Obsolete markers are ignored on reload. */}
}

export function updateAutomationExecution(id:string,update:ExecutionUpdate,afterWrite:()=>void){
  const index=jobs.findIndex(job=>job.id===id);
  if(index<0)return;
  const job={...jobs[index],...update};
  const fields=Object.fromEntries(executionFields.map(field=>[field,job[field]]));
  writeSavedState(executionKeyFor(id),{definitionWrite,fields});
  afterWrite();
  jobs=jobs.slice();
  jobs[index]=job;
  notifyAutomationSubscribers();
}

export function subscribeSavedPrompts(listener:()=>void){listeners.add(listener);return()=>{listeners.delete(listener);};}
export function notifyAutomationSubscribers(){for(const listener of listeners)listener();}
export function savedPrompts(){return jobs;}
