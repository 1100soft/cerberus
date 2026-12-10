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
    if(!repository){
      const connected=identities.filter(item=>item.connected===true&&item.providerUsername);
      if(connected.length!==1)return undefined;
      const {id,label}=connected[0];
      return {profile:{id,label,provider},route:'identity'};
    }
    const id=repository.identity?.id;
    if(!id||repository.identity?.azureOrganization)return undefined;
    const identity=identities.find(item=>item.id===id)||repository.identity;
    return {profile:{id,label:identity?.label||id,provider},route:'identity'};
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
  profiles: AgentProfile[], settings: AccountSettings, external: {identities: ExternalIdentity[]; settings: Settings}, identities: Identity[],
): AutomationAccount | undefined {
  const resolve = (provider: Provider) => repository && automationAccount(repository, provider, profiles, settings, external, identities);
  const saved = job.accountsByRepository?.[repositoryId] || resolve(job.provider) ||
    (job.profile && job.route ? {profile: job.profile, route: job.route} : undefined);
  if (saved || (!job.architectureRole && !job.architectureReview)) return saved;
  const assigned = (['codex', 'cursor', 'claude', 'copilot'] as const).map(resolve).find(Boolean);
  const unassigned = profiles.filter(profile => !profile.disconnected && (profile.provider === 'codex' || profile.provider === 'cursor'));
  return assigned || (unassigned.length === 1 ? {profile: unassigned[0], route: 'profile'} : undefined);
}
