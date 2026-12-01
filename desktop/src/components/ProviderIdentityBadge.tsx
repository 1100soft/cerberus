import { Github, Cloud } from 'lucide-react';
import { OpenAILogo } from './OpenAILogo';
import { ClaudeIcon, CursorIcon } from './Icons';
import { useIdentityInitials } from '../lib/identityInitials';

export type IdentityProvider='chatgpt'|'cursor'|'claude'|'github'|'azure';
export function ProviderIdentityBadge({provider,id,label,disconnected=false}:{provider:IdentityProvider;id?:string;label?:string;disconnected?:boolean}){
 const providerName=provider==='azure'?'Azure DevOps':provider;
 const initials=useIdentityInitials(id||'',label||'');
 const icon={chatgpt:<OpenAILogo/>,cursor:<CursorIcon/>,claude:<ClaudeIcon/>,github:<Github/>,azure:<Cloud/>}[provider];
 return <span className={`provider-identity-badge ${provider}${disconnected?' disconnected':''}`} aria-label={label?`${providerName} account: ${label}`:providerName} title={label}>
  {icon}{id && label && <span className="provider-identity-initials" aria-hidden="true">{initials}</span>}
 </span>;
}
