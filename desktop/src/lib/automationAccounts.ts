import type { Repository, Identity } from '../types';
import type { AgentProfile } from './agentChats';
import type { Provider } from './conversationCache';
import { assignedChatgpt, repositoryAccountKey, type AccountSettings } from './chatgptAccounts';
import { assignedExternalIdentity, type ExternalIdentity, type Settings } from './externalIdentities';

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
  job: import('./savedPrompts').SavedPrompt, repositoryId: string, repository: Repository | undefined,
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
