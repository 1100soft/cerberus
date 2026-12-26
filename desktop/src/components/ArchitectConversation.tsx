import {useEffect, useState, type ComponentProps} from 'react';
import {AgentComposer} from './AgentComposer';
import {useExternalIdentities} from '../lib/externalIdentities';

const defaultRole = `You are the architect for this project. Read AGENTS.md and its linked architecture and decision documents before making recommendations. Help the user reason about tradeoffs and record agreed decisions, rationale, constraints and verification requirements in the repository. Keep AGENTS.md concise and link to detailed decisions. Distinguish proposals from accepted decisions. Edit documentation only when requested, and leave changes for the user's next commit unless they ask you to commit. Never publish independently.`;

export function useArchitectConversation(repositoryId:string) {
  const key = `gitcerberus.architect:${repositoryId}`;
  const [session,setSession] = useState(() => localStorage.getItem(key) || '');
  useEffect(()=>{
    const changed=(event:Event)=>{if((event as CustomEvent<string>).detail===repositoryId)setSession(localStorage.getItem(key)||'');};
    window.addEventListener('architect-session-changed',changed);
    return()=>window.removeEventListener('architect-session-changed',changed);
  },[repositoryId,key]);
  const [role,setRole] = useState(() => localStorage.getItem(`${key}:role`) || defaultRole);
  return {
    session,role,
    select(id:string) {
      if (id) localStorage.setItem(key,id);
      else localStorage.removeItem(key);
      setSession(id);
    },
    saveRole(value:string) {
      if (value === defaultRole) localStorage.removeItem(`${key}:role`);
      else localStorage.setItem(`${key}:role`,value);
      setRole(value);
    },
  };
}

export function ArchitectSettings({role,onSave,onReset,canReset}:{role:string;onSave:(value:string)=>void;onReset:()=>void;canReset:boolean}) {
  const [draft,setDraft]=useState(role);
  return <details className="architect-settings"><summary>Architect instructions</summary>
    <label>Instructions for new sessions<textarea value={draft} onChange={event=>setDraft(event.target.value)}/></label>
    <button type="button" disabled={!draft.trim()||draft===role} onClick={()=>onSave(draft.trim())}>Save</button>
    <button type="button" onClick={()=>{onSave(defaultRole);setDraft(defaultRole);}}>Restore default</button>
    <button type="button" disabled={!canReset} onClick={onReset}>Start new session</button>
  </details>;
}

export function ArchitectComposer(props:Omit<ComponentProps<typeof AgentComposer>,'externalAccounts'|'architect'|'allowCursor'|'conversationName'|'conversationKey'|'contextReady'|'imported'>) {
  const externalAccounts=useExternalIdentities();
  return <AgentComposer {...props} externalAccounts={externalAccounts} architect allowCursor conversationName="Architect" conversationKey="architect" contextReady imported={false}/>;
}
