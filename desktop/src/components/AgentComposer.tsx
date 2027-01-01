import { enqueueArchitectTurn, useArchitectQueue, removeArchitectTurn, retryArchitectTurn } from '../lib/architectQueue';
import { architectProjectBusy } from '../lib/agentChats';
import { ConversationComposer } from './ConversationLayout';
import { loadAgentProfiles } from '../lib/agentProfiles';
import { ConversationPermissions, ConversationModelControls, ConversationSend, ConversationAccountPicker, ConversationInput, resolveModel } from './ConversationControls';
import {ChatgptConversationUsage,StoredChatgptConversationUsage} from './ConversationUsage';
import { retryConversationAction } from '../lib/savedPrompts';
import { Square } from 'lucide-react';
import { assignedChatgpt,useChatgptAccounts } from '../lib/chatgptAccounts';
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { assignedExternalIdentity, useExternalIdentities } from '../lib/externalIdentities';
import { api, inTauri } from '../lib/api';
import { capabilityKey, useChatgptCapabilities, useSelectedEffort, useSelectedModel } from '../lib/chatgptCapabilities';
import { sendAgentMessage, stopAgentChat, isInteractiveArchitect, useAgentChats, type AgentProfile, historyResumeTarget, type ResumeStatus } from '../lib/agentChats';
import type { CodexMessage } from '../types';
import type { Provider } from './ProviderSetup';
const drafts = new Map<string,string>();
export function AgentComposer({accountKey,repositoryId, chatId, conversationKey, context, contextReady, imported, onSelect, onSetup, initialInstruction, conversationName, allowCursor, architect, externalAccounts, onViewArchitect}: {accountKey:string;repositoryId:string; chatId?:string; conversationKey?:string; context:CodexMessage[]; contextReady:boolean; imported:boolean; onSelect:(id:string)=>void; onSetup:(provider:Provider)=>void;initialInstruction?:string;conversationName?:string;allowCursor?:boolean;architect?:boolean;onViewArchitect?:()=>void;externalAccounts?:ReturnType<typeof useExternalIdentities>}) {
  const accountState=useChatgptAccounts();
  const assignedId=assignedChatgpt(accountState.settings,accountKey);
  const assignedProfile=accountState.profiles.find(profile=>profile.id===assignedId);
  const chats = useAgentChats();
  const chat = chats.find(chat => chat.id === chatId);
  const active = chats.find(item => item.repositoryId === repositoryId && item.running && item.automationContext?.runId===chat?.automationContext?.runId);
  const queue=useArchitectQueue().filter(turn=>architect&&turn.repositoryId===repositoryId);
  const architectBusy=!!architect&&architectProjectBusy(repositoryId);
  const busyElsewhere=!!active&&active.id!==chat?.id;
  const [profiles, setProfiles] = useState<AgentProfile[]>([]);
  const [profileId, setProfileId] = useState('');
  const [mode,setMode]=useState(()=>{try{const value=localStorage.getItem(`gitcerberus.chatPermission:${repositoryId}`);return value&&['analyze','edit','full'].includes(value)?value:'edit';}catch{return 'edit';}});
  const changeMode=(value:string)=>{setMode(value);try{localStorage.setItem(`gitcerberus.chatPermission:${repositoryId}`,value);}catch{}};
  const draftKey = architect?`${repositoryId}:architect`:`${repositoryId}:agent:${chatId || conversationKey || 'new'}`;
  const [draft, setDraft] = useState(drafts.get(draftKey) || '');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [resumeStatus, setResumeStatus] = useState<ResumeStatus>();
  const [storageError, setStorageError] = useState('');
  useEffect(() => { const warn = (event:Event) => setStorageError((event as CustomEvent<string>).detail); window.addEventListener('chat-storage-error', warn); return () => window.removeEventListener('chat-storage-error', warn); }, []);
  useEffect(() => { setDraft(drafts.get(draftKey) || ''); setError(''); }, [draftKey]);
  useEffect(() => {
    let live = true;
    const refresh = () => { if (inTauri()) loadAgentProfiles().then(items => { if (live) { setProfiles(items); setProfileId(current => items.some(item => item.id === current) ? current : items.find(item=>item.provider==='codex'&&!item.disconnected)?.id||''); } }).catch(e => { if (live) setError(String(e)); }); };
    refresh(); window.addEventListener('agent-configuration-changed', refresh);
    return () => { live = false; window.removeEventListener('agent-configuration-changed', refresh); };
  }, []);
  const provider = chat?.profile.provider || historyResumeTarget(conversationKey)?.provider;
  const externalProfiles:AgentProfile[]=(externalAccounts?.identities||[]).filter(item=>
    item.connected&&externalAccounts&&assignedExternalIdentity(externalAccounts.settings,item.provider,accountKey)===item.id,
  ).map(({id,label,provider})=>({id,label,provider}));
  const matchingProfiles = profiles.filter(item => (item.provider==='codex'||allowCursor&&item.provider==='cursor') && !item.disconnected && (!item.subscription || item.id===assignedId) && (!assignedId || item.provider!=='codex' || item.id===assignedId) && (architect || !provider || item.provider === provider));
  const originalProfile = !assignedId || (provider && provider!=='codex') ? matchingProfiles.find(profile => profile.id === chat?.profile.id) : undefined;
  const chosenProfile=matchingProfiles.find(profile=>profile.id===profileId)||matchingProfiles[0];
  const architectAccounts=[...matchingProfiles,...externalProfiles];
  const [architectAccount,setArchitectAccount]=useState('');
  const accountValue=(profile:AgentProfile)=>`${profile.provider}:${profile.id}`;
  const profile = architect
    ? architectAccounts.find(item=>accountValue(item)===architectAccount)
      || (chat ? architectAccounts.find(item=>accountValue(item)===accountValue(chat.profile)) : architectAccounts[0])
    : allowCursor ? matchingProfiles.find(item=>item.id===chat?.profile.id)||chosenProfile : assignedId ? assignedProfile?.disconnected ? undefined : assignedProfile : originalProfile || chosenProfile;
  const externalIdentity=!!profile&&externalProfiles.includes(profile);
  const switchingProvider=!!(architect&&chat?.messages.length&&profile&&(accountValue(chat.profile)!==accountValue(profile)||!!chat.externalAutomation!==externalIdentity));
  const codex=profile?.provider==='codex';
  const modelKey=capabilityKey(profile,externalIdentity);
  const capabilities = useChatgptCapabilities(modelKey);
  const models=capabilities.data?.models||[];
  const preferredModel = useSelectedModel(modelKey);
  const [architectModel,setArchitectModel]=useState<{profileId:string;model:string}>();
  const selectedModel=architect
    ? (architectModel?.profileId===profile?.id ? architectModel?.model : undefined)
      // A session that never chose a model runs on its provider's default; only Codex always names one.
      ?? (codex ? chat?.model : chat&&!switchingProvider&&chat.messages.length ? chat.model||'' : undefined) ?? preferredModel
    : preferredModel;
  const model=modelKey?resolveModel(codex,models,selectedModel):undefined;
  const switchingModel=!!(architect&&chat?.messages.length&&modelKey&&(codex
    ? model&&(chat.model ? model!==chat.model : architectModel?.profileId===profile?.id)
    : model!==(chat.model||undefined)));
  const switchingSession=switchingProvider||switchingModel||!!(architect&&chat?.profile.provider!=='codex'&&chat?.mode&&chat.mode!==mode);
  const effort=useSelectedEffort(modelKey,models.find(item=>item.model===model))||undefined;
  const showAccountPicker = !architect && !!profile && matchingProfiles.length > 0 && (allowCursor||!(assignedId && (!provider || provider === 'codex')));
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{if(!chatId&&!imported)input.current?.focus({preventScroll:true});},[draftKey]);
  const target = chat?.session || historyResumeTarget(conversationKey);
  const targetKey = target ? `${target.source}:${target.provider}:${target.sessionId}` : '';
  const continuing = !!chat || imported;
  useEffect(() => {
    let live = true; setResumeStatus(undefined);
    if (!continuing || !profile || switchingSession) return;
    if(chat && chat.profile.id!==profile.id){setResumeStatus({available:false,reason:'This chat uses another account. Start a new chat with the assigned account to keep billing separate.'});return;}
    if (!target) { setResumeStatus({available:false,reason:'No resumable session was recorded for this chat.'}); return; }
    if (externalIdentity) { setResumeStatus({available:true,reason:''});return; }
    if (!inTauri()) { setResumeStatus({available:false,reason:'Session resume requires the desktop app.'}); return; }
    invoke<ResumeStatus>('agent_resume_status', {profileId:profile.id,repositoryId,target,automationRunId:chat?.automationContext?.runId||null,automationCommit:chat?.automationContext?.commit||null}).then(status => { if (live) setResumeStatus(status); }).catch(e => { if (live) setResumeStatus({available:false,reason:String(e)}); });
    return () => { live = false; };
  }, [repositoryId, profile?.id, targetKey, continuing, chat?.running, switchingSession, externalIdentity]);
  const needsNew = continuing && !switchingSession && resumeStatus?.available === false;
  const checkingResume = continuing && !switchingSession && !resumeStatus;
  async function send(startNew = false) {
    if (needsNew && !startNew) { setError('Choose Start new chat to continue in a separate conversation.'); return; }
    if (!profile || !draft.trim() || (!architect&&active) || sending || checkingResume) return;
    setSending(true); setError('');
    try {
      if(architect){
        await enqueueArchitectTurn([repositoryId,profile,draft.trim(),mode,chatId,[],resumeStatus?.available?target:undefined,startNew,false,model,conversationName,effort,undefined,undefined,initialInstruction,switchingSession&&!startNew,externalIdentity,true]);
        drafts.delete(draftKey);setDraft('');return;
      }
      const id = await sendAgentMessage(repositoryId, profile, draft.trim(), mode, chatId, imported && contextReady ? context : [], resumeStatus?.available ? target : undefined, startNew, false, model, conversationName, effort, undefined, undefined, initialInstruction, switchingSession && !startNew, externalIdentity, architect);
      drafts.delete(draftKey); setDraft(''); onSelect(!startNew && conversationKey && historyResumeTarget(conversationKey) ? conversationKey : `app:${id}`);
    } catch(e) { setError(String(e)); } finally { setSending(false); }
  }
  async function resumeArchitect(){
    if(!architect||!chat?.session||!profile||switchingSession||!resumeStatus?.available||architectBusy||active||sending)return;
    setSending(true);setError('');
    try{
      await enqueueArchitectTurn([repositoryId,chat.profile,
        'Continue the interrupted Architect turn in this session. Check the previous instructions and completed work before acting. Avoid repeating completed effects.',
        chat.mode||mode,chat.id,[],chat.session,false,false,chat.model,conversationName,chat.reasoningEffort,
        undefined,undefined,chat.initialInstruction,false,!!chat.externalAutomation,true],true);
    }catch(error){setError(String(error));}finally{setSending(false);}
  }
  const activeProvider = profile?.provider || provider;
  return <ConversationComposer provider={activeProvider} onSend={()=>void send()} actions={<>
      {architect && architectAccounts.length>0 && <ConversationAccountPicker label="Architect provider and account" value={profile?accountValue(profile):chat?accountValue(chat.profile):''} disabled={!!active||sending} onChange={value=>{setArchitectAccount(value);setArchitectModel(undefined);}} options={[...(!profile&&chat?[{value:accountValue(chat.profile),label:`${chat.profile.label} · unavailable`}]:[]),...architectAccounts.map(item=>({value:accountValue(item),label:`${({codex:'Codex',cursor:'Cursor',claude:'Claude'} as Record<string,string>)[item.provider]} · ${item.label}`}))]}/>}
      <ConversationPermissions label={architect?'Architect permissions':'Codex permissions'} value={mode} onChange={changeMode} disabled={!!active||sending}/>
      <ConversationModelControls profile={profile} connected={externalIdentity} capabilities={capabilities} model={model} effort={effort} disabled={!!active||sending}
        onModelChange={architect&&profile ? value=>setArchitectModel({profileId:profile.id,model:value}) : undefined}/>
      {showAccountPicker && <ConversationAccountPicker label="Chat account" disabled={!!chat || !!originalProfile || sending} value={profile!.id} onChange={setProfileId} options={matchingProfiles.map(profile => ({value:profile.id,label:`${profile.label} · ${profile.provider==='cursor'?'Cursor':profile.subscription ? 'ChatGPT subscription' : 'Codex API'}`}))} />}
      {!architect&&chat?.profile.subscription&&chat.profile.id!==profile?.id
        ? !chat.profile.disconnected&&<StoredChatgptConversationUsage accountId={chat.profile.id}/>
        : <ChatgptConversationUsage provider={profile?.provider} data={capabilities.data}/>}
      {active ? busyElsewhere?(architect?null:isInteractiveArchitect(active)?<button type="button" onClick={onViewArchitect}>View architect</button>:<button type="button" onClick={()=>onSelect(active.originKey||`app:${active.id}`)}>View running conversation</button>):<button type="button" aria-label="Stop Codex" title="Stop Codex" onClick={() => stopAgentChat(repositoryId,active.id).catch(e => setError(String(e)))}><Square size={16}/></button> : <ConversationSend fresh={needsNew} onClick={needsNew ? () => { void send(true); } : undefined}
        disabled={!inTauri() || !profile || !draft.trim() || sending || checkingResume}
        title={needsNew ? contextReady ? 'Start a separate conversation using loaded messages' : 'Start a separate conversation without unavailable history' : undefined}/>}
    </>}>
    <ConversationInput inputRef={input} aria-label="Message agent" placeholder={needsNew ? 'Start a new chat with this conversation as context…' : continuing ? 'Continue this conversation…' : 'Ask the agent about this project…'} value={draft} onChange={event => { setDraft(event.target.value); drafts.set(draftKey,event.target.value); }} onSend={()=>void send()} />
    {architect&&active&&<button type="button" disabled={!profile||!draft.trim()||sending||checkingResume} onClick={()=>void send(needsNew)}>Queue message</button>}
    {architect&&<small role="status">Interactive and automated turns use separate native sessions with shared project context.{architectBusy?' Architect is working. Messages will queue.':''}</small>}
    {queue.length>0&&<details className="architect-queue"><summary>{queue.length} queued {queue.length===1?"turn":"turns"}</summary>{queue.map(turn=><div key={turn.id}><small>{turn.state==='blocked'?turn.error:turn.state==='dispatching'?'Dispatching':'Queued'} · {turn.origin==='interactive'?turn.input[2].slice(0,100):turn.origin==='maintenance'?'Architecture maintenance':'Architecture repair'} · {turn.origin==='interactive'?turn.input[1].label:turn.input.account?.label||turn.input.account?.provider||'Assigned account'}</small>{turn.state==='blocked'&&<button type="button" onClick={()=>void retryArchitectTurn(turn.id).catch(error=>setError(String(error)))}>Retry</button>}<button type="button" disabled={turn.state==='dispatching'} onClick={()=>void removeArchitectTurn(turn.id).catch(error=>setError(String(error)))}>Remove</button></div>)}</details>}
    {!architect && assignedId && (!assignedProfile || assignedProfile.disconnected) && (!provider || provider==='codex') && <small role="alert">The assigned ChatGPT identity is disconnected. Reconnect it in Identities or assign another account.</small>}
    {switchingSession && <small role="status">The selected agent will receive recent conversation history and project context. It won’t have access to the previous model’s internal reasoning.</small>}
    {continuing && profile && !switchingSession && <small role="status">{!resumeStatus ? 'Checking whether this conversation can continue…' : resumeStatus.available ? 'Continuing the existing conversation.' : `New chat required: ${resumeStatus.reason}`}</small>}
    {needsNew && <small>{contextReady ? '“Start new chat” copies the loaded messages. The original conversation is kept.' : 'Stored messages could not be loaded. “Start new chat” sends only the new prompt and keeps the original conversation.'}</small>}
    {architect&&chat?.architectTurn?.state==='interrupted'&&resumeStatus?.available&&!switchingSession&&<button type="button" disabled={architectBusy||!!active||sending} onClick={()=>void resumeArchitect()}>Resume interrupted turn</button>}
    {chat?.retryable && (!needsNew || architect && !target) && !switchingSession && !active && profile && <button type="button" disabled={sending} onClick={async () => { setSending(true); setError(''); try { await retryConversationAction(chat.id); } catch(e) { setError(String(e)); } finally { setSending(false); } }}>Retry last message</button>}
    {chat && !active && resumeStatus?.available && chat.status !== 'Completed' && <button type="button" disabled={!draft.trim() || sending} onClick={() => { void send(true); }}>Start new chat instead</button>}
    {chat?.status.includes('no credits remaining') && <button type="button" onClick={() => api.openExternalUrl('https://platform.openai.com/settings/organization/billing/').catch(e => setError(String(e)))}>Open API billing</button>}
    {busyElsewhere&&<small role="status">Another Codex conversation is running in this checkout.</small>}
    {storageError && <p role="alert">{storageError}</p>}
    {!inTauri() && <small>Sending requires the desktop app.</small>}
    {error && <p role="alert">{error}</p>}
    {!profile&&<small>{allowCursor?'No connected Architect account for this project.':'No connected Codex account for this project.'} <button type="button" onClick={()=>onSetup('codex')}>Set up Codex</button></small>}
    {(capabilities.error||capabilities.data?.modelsError)&&<small role="status">Models unavailable: {capabilities.error||capabilities.data?.modelsError}. {model||'The provider default'} will be used.</small>}
  </ConversationComposer>;
}
