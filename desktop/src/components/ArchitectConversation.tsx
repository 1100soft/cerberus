import {useState} from 'react';
import {ConversationMarkdown} from './ConversationMarkdown';
import {AgentComposer} from './AgentComposer';
import {useAgentChats} from '../lib/agentChats';
import type {Provider} from './ProviderSetup';

const defaultRole = `You are the architect for this project. Read AGENTS.md and its linked architecture and decision documents before making recommendations. Help the user reason about tradeoffs and record agreed decisions, rationale, constraints and verification requirements in the repository. Keep AGENTS.md concise and link to detailed decisions. Distinguish proposals from accepted decisions. Edit documentation only when requested, and leave changes for the user's next commit unless they ask you to commit. Never publish independently.`;

export function ArchitectConversation({repositoryId,accountKey,onSetup,onClose}:{repositoryId:string;accountKey:string;onSetup:(provider:Provider)=>void;onClose:()=>void}) {
  const key = `gitcerberus.architect:${repositoryId}`;
  const [session,setSession] = useState(() => localStorage.getItem(key) || '');
  const [role,setRole] = useState(() => localStorage.getItem(`${key}:role`) || defaultRole);
  const [draft,setDraft] = useState(role);
  const chat = useAgentChats().find(item => item.id === session && item.repositoryId === repositoryId);
  const saveRole = (value:string) => {
    if (value === defaultRole) localStorage.removeItem(`${key}:role`);
    else localStorage.setItem(`${key}:role`,value);
    setRole(value);
    setDraft(value);
  };
  return <section className="architect-conversation">
    <header><strong>Architect</strong><button type="button" onClick={onClose} aria-label="Close architect">×</button></header>
      <details><summary>Architect instructions</summary>
        <label>Instructions for new sessions<textarea value={draft} onChange={event=>setDraft(event.target.value)}/></label>
        <button type="button" disabled={!draft.trim()||draft===role} onClick={()=>saveRole(draft.trim())}>Save</button>
        <button type="button" onClick={()=>saveRole(defaultRole)}>Restore default</button>
        {chat&&<button type="button" disabled={chat.running} onClick={()=>{localStorage.removeItem(key);setSession('');}}>Start new session</button>}
      </details>
      <div className="architect-messages" aria-label="Architect conversation">
        {chat?.messages.map(message=><article key={message.id}><strong>{message.role==='user'?'You':'Architect'}</strong><ConversationMarkdown text={message.text} agent={message.role==='assistant'}/></article>)}
        {chat?.running&&<p role="status">Working…</p>}
      </div>
      <AgentComposer accountKey={accountKey} repositoryId={repositoryId} chatId={chat?.id}
        conversationKey="architect" context={chat?.messages||[]} contextReady imported={false}
        architect allowCursor initialInstruction={role} conversationName="Architect" onSetup={onSetup}
        onSelect={id=>{const next=id.replace(/^app:/,'');localStorage.setItem(key,next);setSession(next);}}/>
  </section>;
}
