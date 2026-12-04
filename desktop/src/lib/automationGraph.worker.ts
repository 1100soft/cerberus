import {refreshCachedProject, type CachedProject, type GraphProjectInput} from './automationGraphCache';

export type GraphRequest = {kind:'hydrate'} | {kind:'build'; project:GraphProjectInput; cached?:CachedProject};
export type GraphResponse = {projects:CachedProject[]; error?:boolean};

function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('cerberus-automation-graphs',1);
    request.onupgradeneeded=()=>request.result.createObjectStore('projects',{keyPath:'id'});
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}

async function storedProjects():Promise<CachedProject[]> {
  const db=await openCache();
  try{
    return await new Promise((resolve,reject)=>{
      const request=db.transaction('projects').objectStore('projects').getAll();
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
  }finally{db.close();}
}

async function storeProject(project:CachedProject) {
  const db=await openCache();
  try{
    await new Promise<void>((resolve,reject)=>{
      const transaction=db.transaction('projects','readwrite');
      transaction.oncomplete=()=>resolve();
      transaction.onabort=()=>reject(transaction.error);
      transaction.objectStore('projects').put(project);
    });
  }finally{db.close();}
}

self.onmessage = async ({data}:MessageEvent<GraphRequest>)=>{
  try{
    if(data.kind==='hydrate'){
      self.postMessage({projects:await storedProjects()} satisfies GraphResponse);
      return;
    }
    const project=refreshCachedProject(data.project,data.cached);
    if(project===data.cached){
      self.postMessage({projects:[]} satisfies GraphResponse);
      return;
    }
    await storeProject(project).catch(()=>{});
    self.postMessage({projects:[project]} satisfies GraphResponse);
  }catch{
    self.postMessage({projects:[],error:true} satisfies GraphResponse);
  }
};
