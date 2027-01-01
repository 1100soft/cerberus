import { api } from './api';
import type { Repository, Identity } from '../types';
import type { AgentProfile } from './agentChats';
import type { SavedPrompt, AutomationRetry } from './automationTypes';
import type { AutomaticInput } from './architectQueue';
import { AutomationOperationError, decodeOperationFailure } from './automationRecovery';
import type { Provider } from './conversationCache';
import { assignedChatgpt, currentChatgptAccounts, repositoryAccountKey, type AccountSettings } from './chatgptAccounts';
import { assignedExternalIdentity, currentExternalIdentities, type ExternalIdentity, type Settings } from './externalIdentities';

export type AutomationAccount={profile:AgentProfile;route:'profile'|'identity'};
export function automationAccount(repository:Repository|undefined,provider:Provider,profiles:AgentProfile[],chatgptSettings:AccountSettings,external:{identities:ExternalIdentity[];settings:Settings},identities:Identity[]):AutomationAccount|undefined{
  const key=repository?repositoryAccountKey(repository):undefined;
  if(provider==='codex'){
    const id=key===undefined?chatgptSettings.defaultAccount:assignedChatgpt(chatgptSettings,key);
    const profile=profiles.find(item=>item.provider==='codex'&&!item.disconnected&&item.id===id);
    if(profile)return {profile,route:'profile'};
    if(repository||id)return undefined;
    const candidates=profiles.filter(item=>item.provider==='codex'&&!item.disconnected);
    return candidates.length===1?{profile:candidates[0],route:'profile'}:undefined;
  }
  if(provider==='copilot'){
    const github = identities.filter(item=>item.connected===true && !!item.providerUsername && !item.azureOrganization);
    const assignedId=repository?.identity?.id;
    const assigned = github.find(item=>item.id===assignedId);
    const defaultId = external.settings.defaultAccounts.copilot;
    if(assignedId&&identities.some(item=>item.id===assignedId&&item.providerUsername&&!item.azureOrganization)&&!assigned)return undefined;
    const identity = assigned || (defaultId ? github.find(item=>item.id===defaultId) : github.length===1 ? github[0] : undefined);
    return identity ? {profile:{id:identity.id,label:identity.label,provider},route:'identity'} : undefined;
  }
  const id=key===undefined?external.settings.defaultAccounts[provider]:assignedExternalIdentity(external.settings,provider,key);
  const identity=external.identities.find(item=>item.id===id&&item.provider===provider&&item.connected);
  if(identity)return {profile:{id:identity.id,label:identity.label,provider},route:'identity'};
  const candidates=provider==='cursor'?profiles.filter(item=>item.provider==='cursor'&&!item.disconnected):[];
  if(repository)return candidates.length===1?{profile:candidates[0],route:'profile'}:undefined;
  if(id)return undefined;
  const connected=external.identities.filter(item=>item.provider===provider&&item.connected);
  if(connected.length+candidates.length!==1)return undefined;
  if(candidates.length)return {profile:candidates[0],route:'profile'};
  const account=connected[0];
  return {profile:{id:account.id,label:account.label,provider},route:'identity'};
}

export function resolveAutomationRunAccount(
  job: SavedPrompt, repositoryId: string, repository: Repository | undefined,
  profiles: AgentProfile[], settings: AccountSettings, external: {identities: ExternalIdentity[]; settings: Settings}, identities: Identity[], preserveAccount=false,
): AutomationAccount | undefined {
  const saved = job.accountsByRepository?.[repositoryId];
  if (job.provider === 'copilot') {
    if (preserveAccount && saved?.profile.provider === 'copilot'){
      return identities.some(identity=>identity.id===saved.profile.id&&identity.connected&&identity.providerUsername&&!identity.azureOrganization)?saved:undefined;
    }
    return automationAccount(repository, job.provider, profiles, settings, external, identities);
  }
  if (saved?.profile.provider === job.provider) return saved;
  const assigned = repository && automationAccount(repository, job.provider, profiles, settings, external, identities);
  if (assigned) return assigned;
  if (job.profile?.provider === job.provider && job.route) return {profile: job.profile, route: job.route};
  return undefined;
}

export async function architectQueueAccount(job:SavedPrompt,repositoryId:string):Promise<AutomaticInput['account']>{
  try{
    const [repositories,identities]=await Promise.all([api.repositories(),api.identities()]);
    const chatgpt=currentChatgptAccounts();
    const repository=repositories.find(repo=>repo.id===repositoryId);
    const external=currentExternalIdentities();
    const account=resolveAutomationRunAccount(job,repositoryId,repository,chatgpt.profiles,chatgpt.settings,external,identities);
    if(account)return {id:account.profile.id,label:account.profile.label,provider:account.profile.provider,route:account.route};
    const assigned=job.accountsByRepository?.[repositoryId]||(job.profile&&job.route?{profile:job.profile,route:job.route}:undefined);
    if(assigned?.profile.provider===job.provider)return {id:assigned.profile.id,label:assigned.profile.label,provider:assigned.profile.provider,route:assigned.route};
    // Disconnected assignments still carry identity. Do not silently substitute
    // another account when the queued turn reaches the front of the queue.
    const key=repository?repositoryAccountKey(repository):undefined;
    const id=job.provider==='codex'?(key?assignedChatgpt(chatgpt.settings,key):chatgpt.settings.defaultAccount):
      job.provider==='copilot'?(repository?.identity?.providerUsername?repository.identity.id:external.settings.defaultAccounts.copilot):
      key?assignedExternalIdentity(external.settings,job.provider,key):external.settings.defaultAccounts[job.provider];
    return id?{id,provider:job.provider,route:job.provider==='codex'?'profile':'identity'}:undefined;
  }catch(error){console.warn('Architect account preflight:',error);return undefined;}
}

// Capture the queue's original assignment in the retry definition before dispatch.
export function queuedAutomationJob(job: SavedPrompt, repositoryId: string, account: AutomaticInput['account']): SavedPrompt {
  if (!account) return job;
  return {...job,accountsByRepository:{...job.accountsByRepository,
    [repositoryId]:{profile:{id:account.id,label:account.label||account.id,provider:account.provider},route:account.route}}};
}

// Account resolution occurs immediately before provider execution. Preserve the
// pinned assignment on retry, including a disconnected Copilot identity whose
// diagnostic must be saved with the failure. Only the caller's retry snapshot is updated.
export function prepareAutomationRunAccount(job: SavedPrompt, repositoryId: string, repository: Repository | undefined,
    profiles: AgentProfile[], settings: AccountSettings, external: {identities: ExternalIdentity[]; settings: Settings},
    identities: Identity[], retry: AutomationRetry | undefined, retryContext: AutomationRetry,
    queuedAccount: AutomaticInput['account']): AutomationAccount {
  const account=resolveAutomationRunAccount(job,repositoryId,repository,profiles,settings,external,identities,!!retry);
  if(queuedAccount&&(!account||account.profile.id!==queuedAccount.id||account.profile.provider!==queuedAccount.provider||account.route!==queuedAccount.route)){
    const original=queuedAccount;
    retryContext.job.accountsByRepository={...job.accountsByRepository,[repositoryId]:{profile:{id:original.id,label:original.label||original.id,provider:original.provider},route:original.route}};
    throw new AutomationOperationError('authentication','The queued Architect account changed. Reconnect or restore the original assignment to resume.',false);
  }
  if(retry&&account&&job.accountsByRepository?.[repositoryId]&&account.profile.id!==job.accountsByRepository[repositoryId].profile.id)throw new AutomationOperationError('authentication','Reconnect the original assigned account.',true);
  if(!account){
    if(job.provider==='copilot'){
      const defaultId=external.settings.defaultAccounts.copilot;
      const selectedId=retry?.job.accountsByRepository?.[repositoryId]?.profile.id||
        (identities.find(identity=>identity.id===repository?.identity?.id&&identity.providerUsername&&!identity.azureOrganization)?.id)||defaultId;
      const selected=identities.find(identity=>identity.id===selectedId);
      if(selected){
        if(selected.providerUsername&&!selected.azureOrganization){
          retryContext.job.accountsByRepository={...job.accountsByRepository,[repositoryId]:{profile:{id:selected.id,label:selected.label,provider:'copilot'},route:'identity'}};
          const failure=decodeOperationFailure({version:1,category:selected.connectionFailure||'authentication',
            phase:'preTurn',retryAfterSeconds:selected.connectionRetryAfterSeconds,diagnostic:selected.connectionError||'Reconnect the selected Copilot account.'});
          throw failure??new AutomationOperationError('unknown','The selected Copilot identity could not be verified.');
        }
        throw new AutomationOperationError('configuration','The selected identity cannot execute Copilot.');
      }
      throw new AutomationOperationError('configuration','Connect a GitHub account and choose a Copilot default in Identities.');
    }
    throw new AutomationOperationError('authentication','The configured provider account is unavailable. Reconnect the assigned account.',!!(job.accountsByRepository?.[repositoryId]||job.profile));
  }
  retryContext.job.accountsByRepository={...job.accountsByRepository,[repositoryId]:account};
  return account;
}
