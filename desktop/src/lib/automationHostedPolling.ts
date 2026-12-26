import { api, type GithubCiRun, type GithubRepositoryEvent } from './api';
import { automationConditions, explicitProjectIds } from './automationDefinition';
import { addAutomationNotice } from './automationNotifications';
import { savedPrompts } from './automationStore';
import type { SavedPrompt } from './automationTypes';
import { ciAccessNotice } from './ciAccessNotice';
import { supportsHostedAutomation } from './repositories';

let checkingCi = false;
let checkingGithubEvents = false;

export async function pollGithubEvents(
  scopedTo: (job: SavedPrompt, repositoryId: string) => boolean,
  recordAutomationGithubEvents: (repositoryId: string, events: GithubRepositoryEvent[]) => void | Promise<void>,
){
  if(checkingGithubEvents||!savedPrompts().some(job=>job.enabled&&automationConditions(job).some(condition=>condition==='push'||condition==='pullRequest')))return;
  checkingGithubEvents=true;
  try{
    const repositories=(await api.repositories()).filter(repo=>repo.localPresent!==false&&repo.localPath&&supportsHostedAutomation(repo));
    for(const repo of repositories){
      if(!savedPrompts().some(job=>job.enabled&&automationConditions(job).some(condition=>condition==='push'||condition==='pullRequest')&&scopedTo(job,repo.id)))continue;
      try{await recordAutomationGithubEvents(repo.id,await api.githubRepositoryEvents(repo.id));}
      catch(error){console.warn(`Repository events for ${repo.displayName}:`,error);}
    }
  }catch(error){console.warn('Could not list projects for repository events:',error);}
  finally{checkingGithubEvents=false;}
}
type CiPollFailure={kind:string;message:string;retryAfterSeconds?:number|null};
type CiPollHealth={account?:string;failures:number;retryAt:number;error:CiPollFailure;notified:boolean};
const ciHealthKey='gitcerberus.ciPollHealth.v1';
function loadCiHealth():Map<string,CiPollHealth>{
  try{
    const rows=JSON.parse(localStorage.getItem(ciHealthKey)||'[]');
    return new Map(Array.isArray(rows)?rows.filter(row=>Array.isArray(row)&&typeof row[0]==='string'&&
      Number.isFinite(row[1]?.retryAt)&&Number.isFinite(row[1]?.failures)&&typeof row[1]?.error?.kind==='string'):[]);
  }catch{return new Map();}
}
const ciPollHealth=loadCiHealth();
function persistCiHealth(){
  try{localStorage.setItem(ciHealthKey,JSON.stringify([...ciPollHealth]));}catch(error){console.warn('Could not persist CI monitoring recovery:',error);}
}
let ciOutageNotified=false;
function ciFailure(error:unknown):CiPollFailure{
  if(error&&typeof error==='object'&&'kind' in error&&'message' in error)return error as CiPollFailure;
  return {kind:'transport',message:String(error)};
}
function transientCiError(error:CiPollFailure){return !['authentication','access','configuration','credentialStore'].includes(error.kind);}
export async function pollAutomationCi(
  recordAutomationCiRuns: (repositoryId: string, runs: GithubCiRun[]) => void | Promise<void>,
  now?: number,
){
  const pollTime=()=>now??Date.now();
  if(checkingCi)return;
  const ciJobs=savedPrompts().filter(job=>job.enabled&&automationConditions(job).some(condition=>condition==='ciPass'||condition==='ciFail'));
  if(!ciJobs.length){ciPollHealth.clear();persistCiHealth();ciOutageNotified=false;return;}
  checkingCi=true;
  try{
    const repositories=(await api.repositories()).filter(repo=>repo.localPresent!==false&&repo.localPath&&supportsHostedAutomation(repo)&&ciJobs.some(job=>job.includeFutureRepositories||explicitProjectIds(job).includes(repo.id)));
    const ids=new Set(repositories.map(repo=>repo.id));
    for(const id of ciPollHealth.keys())if(!ids.has(id))ciPollHealth.delete(id);
    // A slow or inaccessible repository must not block checks for every other repository.
    let nextRepository=0;
    await Promise.allSettled(Array.from({length:Math.min(4,repositories.length)},async()=>{
      while(nextRepository<repositories.length){
        const repo=repositories[nextRepository++];
        const account=repo.identity?.id;
        const saved=ciPollHealth.get(repo.id);
        const previous=saved?.account===account?saved:undefined;
        if(previous&&pollTime()<previous.retryAt)continue;
        try{await recordAutomationCiRuns(repo.id,await api.githubCiRuns(repo.id));ciPollHealth.delete(repo.id);}
        catch(error){
          const failure=ciFailure(error),failures=(previous?.failures||0)+1;
          const backoff=Math.min(900,60*2**Math.min(failures-1,4))*(0.85+Math.random()*0.15);
          const retryDelay=Math.max(backoff,Number.isFinite(failure.retryAfterSeconds)?Math.max(0,failure.retryAfterSeconds!):0);
          ciPollHealth.set(repo.id,{account,failures,retryAt:pollTime()+retryDelay*1000,error:failure,notified:previous?.error.kind===failure.kind&&previous.notified||false});
          console.warn(`CI checks for ${repo.displayName} will retry:`,failure.message);
        }
      }
    }));
    const outages=repositories.filter(repo=>{const health=ciPollHealth.get(repo.id);return health&&transientCiError(health.error);});
    if(!outages.length)ciOutageNotified=false;
    const persistent=outages.filter(repo=>ciPollHealth.get(repo.id)!.failures>=3);
    if(persistent.length&&!ciOutageNotified){
      ciOutageNotified=true;
      addAutomationNotice({automationId:'ci-monitor',title:'CI checks delayed',message:`CI monitoring is delayed for ${persistent.map(repo=>repo.displayName).join(', ')}. This is a monitoring problem, not a failed workflow. Checks retry automatically. ${ciPollHealth.get(persistent[0].id)!.error.message}`,status:'message'});
    }
    const denied=repositories.filter(repo=>{const health=ciPollHealth.get(repo.id);return health&&!transientCiError(health.error)&&!health.notified;});
    if(denied.length){
      for(const repo of denied)ciPollHealth.get(repo.id)!.notified=true;
      addAutomationNotice({automationId:'ci-monitor',...ciAccessNotice(denied.map(repo=>({repository:repo.displayName,provider:repo.identity?.azureOrganization?'Azure DevOps':'GitHub',message:ciPollHealth.get(repo.id)!.error.message}))),status:'message'});
    }
  }catch(error){console.warn('Could not list projects for CI monitoring:',error);}
  finally{persistCiHealth();checkingCi=false;}
}
