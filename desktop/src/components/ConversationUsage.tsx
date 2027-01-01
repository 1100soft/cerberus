import {useEffect,useState} from 'react';
import {invoke} from '@tauri-apps/api/core';
import {inTauri} from '../lib/api';
import {usageCredits,usageWindows,useChatgptCapabilities,type Capabilities} from '../lib/chatgptCapabilities';
import type {CopilotQuotaResponse} from './CopilotQuota';

/** Remaining allowance per window, as shown on identity cards. */
export function IdentityUsageWindows({data}:{data?:Capabilities}) {
  return <>{usageWindows(data).map((window,index)=><span key={`${window.label}:${index}`}><b>{window.label}</b> {window.remaining}% remaining{window.reset!=='Unknown' && <small> · Resets {window.reset}</small>}</span>)}</>;
}

export function ChatgptConversationUsage({data,provider}:{data?:Capabilities;provider?:string}) {
  const name=provider==='claude'?'Claude usage':'Codex usage';
  const windows=usageWindows(data);
  const credits=usageCredits(data);
  const balance=credits?.unlimited?'Unlimited credits':credits?.balance? `Credits ${credits.balance}`:'';
  const summary=[...windows.map(window=>`${window.label.trim()} ${window.remaining}% left`),balance].filter(Boolean);
  if(!summary.length)return null;
  const resets=windows.filter(window=>window.reset!=='Unknown').map(window=>`${window.label.trim()} resets ${window.reset}`);
  return <small className="conversation-usage" aria-label={`${name} · ${summary.join(' · ')}`} title={[name,...resets].join(' · ')}>{summary.join(' · ')}</small>;
}

export function StoredChatgptConversationUsage({accountId}:{accountId:string}) {
  const {data}=useChatgptCapabilities(accountId);
  return <ChatgptConversationUsage data={data}/>;
}

const quotaCache=new Map<string,{expires:number;request:Promise<CopilotQuotaResponse|undefined>}>();
function copilotQuota(identityId:string) {
  const cached=quotaCache.get(identityId);
  if(cached && cached.expires>Date.now())return cached.request;
  const request=invoke<CopilotQuotaResponse>('copilot_repository_snapshot',{identityId,repository:''}).catch(()=>undefined);
  quotaCache.set(identityId,{request,expires:Date.now()+60_000});
  return request;
}

export function CopilotConversationUsage({identityId,assigned}:{identityId:string;assigned?:boolean}) {
  const [usage,setUsage]=useState<CopilotQuotaResponse>();
  useEffect(()=>{
    if(!inTauri())return;
    let live=true;
    void copilotQuota(identityId).then(result=>{if(live)setUsage(result);});
    return ()=>{live=false;};
  },[identityId]);
  const limit=usage?.quota?.quotaSnapshots?.premium_interactions;
  if(!limit||!Number.isFinite(limit.usedRequests)||!Number.isFinite(limit.entitlementRequests)||limit.entitlementRequests<=0)return null;
  const text=`${limit.usedRequests}/${limit.entitlementRequests} premium requests`;
  const label=assigned?'Assigned Copilot account':'Copilot usage';
  const reset=limit.resetDate?new Date(limit.resetDate):undefined;
  const title=reset&&Number.isFinite(reset.getTime())?`${label} · Resets ${reset.toLocaleDateString()}`:label;
  return <small className="conversation-usage" aria-label={`${label} · ${text}`} title={title}>{text}</small>;
}
