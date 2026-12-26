import {useState, type ComponentProps} from 'react';
import {useArchitectSession,selectArchitectSession} from '../lib/architectQueue';
import {AgentComposer} from './AgentComposer';
import {useExternalIdentities} from '../lib/externalIdentities';

const defaultRole = `You are the architect for this project. Read AGENTS.md and its linked architecture and decision documents before making recommendations. Help the user reason about tradeoffs and record agreed decisions, rationale, constraints and verification requirements in the repository. Keep AGENTS.md concise and link to detailed decisions. Distinguish proposals from accepted decisions. Edit documentation only when requested, and leave changes for the user's next commit unless they ask you to commit. Never publish independently.`;

export function useArchitectConversation(repositoryId:string) {
  const key = `gitcerberus.architect:${repositoryId}`;
  const session=useArchitectSession(repositoryId);
  const [role,setRole] = useState(() => localStorage.getItem(`${key}:role`) || defaultRole);
  return {
    session,role,
    select(id:string) {
      void selectArchitectSession(repositoryId,id).catch(error=>window.dispatchEvent(new CustomEvent('automation-storage-error',{detail:String(error)})));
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
