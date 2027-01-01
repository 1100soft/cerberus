import { ConversationComposer, ConversationTranscript } from './ConversationLayout';
import { ConversationMarkdown } from './ConversationMarkdown';
import {ChatgptConversationUsage} from './ConversationUsage';
import { distanceFromConversationEnd, scrollToConversationEnd } from '../lib/conversationScroll';
import { loadAgentProfiles } from '../lib/agentProfiles';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ShieldCheck, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { ConversationMessage } from './ConversationMessage';
import { ConversationAccountPicker, ConversationModelControls, ConversationPermissions, ConversationInput, ConversationSend, useConversationModel } from './ConversationControls';
import { inTauri } from '../lib/api';
import {
  askCerberus, configureCerberusAgent, dismissCerberusCorrection, useCerberusAgent,
  type CerberusAccount,
} from '../lib/cerberusAgent';
import { automationConfigurationRevision } from '../lib/automationConfig';
import { applyCerberusCorrection, resetAppAutomationApproval, savedPrompts } from '../lib/savedPrompts';
import { useExternalIdentities } from '../lib/externalIdentities';
import type { AgentProfile } from '../lib/agentChats';
import type { Identity } from '../types';

const providerNames: Record<string, string> = {
  codex: 'Codex', cursor: 'Cursor', copilot: 'Copilot', claude: 'Claude',
};
const accountKey = (account: CerberusAccount) => `${account.provider}:${account.kind}:${account.id}`;

export function CerberusAgentPanel({ identities }: { identities: Identity[] }) {
  const [open, setOpen] = useState(false);
  const [profiles, setProfiles] = useState<AgentProfile[]>([]);
  const [accountError, setAccountError] = useState('');
  const [mode, setMode] = useState('edit');
  const messagePane = useRef<HTMLDivElement>(null);
  const stickToEnd = useRef(true);
  useEffect(() => {
    if (!open || !inTauri()) return;
    let live = true;
    const refresh = () => void loadAgentProfiles().then(items => {
      if (live) { setProfiles(items); setAccountError(''); }
    }).catch(error => { if (live) setAccountError(String(error)); });
    refresh();
    window.addEventListener('agent-configuration-changed', refresh);
    return () => { live = false; window.removeEventListener('agent-configuration-changed', refresh); };
  }, [open]);
  const state = useCerberusAgent();
  const external = useExternalIdentities();
  const [request, setRequest] = useState('');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState('');
  const accounts: CerberusAccount[] = [
    ...profiles.filter(profile => !profile.disconnected && ['codex', 'cursor'].includes(profile.provider))
      .map(profile => ({ ...profile, kind: 'profile' as const })),
    ...external.identities.filter(identity => identity.connected)
      .map(identity => ({ ...identity, kind: 'connected' as const })),
    ...identities.filter(identity => identity.connected && identity.providerUsername)
      .map(identity => ({ id: identity.id, label: identity.label, provider: 'copilot', kind: 'connected' as const })),
  ];
  const account = accounts.find(item => state.account && accountKey(item) === accountKey(state.account));
  const { capabilities, model, effort } = useConversationModel(open ? account : undefined, account?.kind === 'connected');
  const locked = state.busy || saving || !!state.correction;
  useLayoutEffect(() => {
    const pane = messagePane.current;
    if (pane && stickToEnd.current) scrollToConversationEnd(pane);
  }, [open, state.messages, state.response, state.correction]);

  function selectAccount(key: string) {
    if (state.account && key === accountKey(state.account)) return;
    try {
      resetAppAutomationApproval();
      configureCerberusAgent({
        account: accounts.find(item => accountKey(item) === key),
      });
      setResult('');
    } catch (error) {
      setResult(String(error));
    }
  }

  function send() {
    if (locked || !account || !request.trim()) return;
    stickToEnd.current = true;
    setResult('');
    void askCerberus(request.trim(), savedPrompts()
      .filter(job => job.kind === 'shell' || !job.kind || job.kind === 'prompt')
      .map(job => ({
        log: { automationId: job.id, repositoryId: '', runId: '', title: job.title },
        revision: automationConfigurationRevision([job]), action: job.prompt, kind: job.kind, enabled: job.enabled,
      })), { mode, model, effort });
    setRequest('');
  }

  async function apply(retry: boolean) {
    if (!state.correction || saving) return;
    setSaving(true);
    setResult('');
    try {
      const correction = state.correction;
      const warning = await applyCerberusCorrection(correction, retry);
      dismissCerberusCorrection();
      setResult(warning || (correction.resolution === 'delete' ? 'Failed run deleted.' : correction.resolution === 'retry' ? 'Recovery completed. The old failed entry was removed.' : retry ? 'Action updated. See the automation log for the retry result.' : 'Action updated.'));
    } catch (error) {
      setResult(String(error));
    } finally {
      setSaving(false);
    }
  }

  if (!inTauri()) return null;
  if (!open) return <button type="button" className="cerberus-edge-toggle" title="Talk to Cerberus" aria-label="Talk to Cerberus"
    aria-expanded={false} onClick={() => { stickToEnd.current = true; setOpen(true); }}><ChevronsLeft size={19}/><ShieldCheck size={16}/></button>;

  return <section className="codex-panel chat-message-column cerberus-agent-panel" id="cerberus-panel" aria-labelledby="cerberus-agent-heading">
    <header><h2 id="cerberus-agent-heading">Cerberus</h2>
      <button type="button" aria-label="Hide Cerberus" title="Hide Cerberus" onClick={() => setOpen(false)}><ChevronsRight size={19}/></button>
    </header>
    <ConversationTranscript paneRef={messagePane} viewport={{"aria-label":"Cerberus conversation", onScroll:event => {
      stickToEnd.current = distanceFromConversationEnd(event.currentTarget) < 40;
    }}}>
      {state.messages.map(message => <ConversationMessage key={message.id} message={message} repositoryId=""/>)}
      {state.request && <h3>{state.request}</h3>}
      {state.busy && <p role="status">Working…</p>}
      {state.response && <article className="codex-message assistant"><ConversationMarkdown repositoryId="" text={state.response} agent/></article>}
      {state.correction && <div className="cerberus-correction">
        {state.correction.replacement!==state.correction.before&&<><div><h3>Current action</h3><pre>{state.correction.before}</pre></div>
        <div><h3>Proposed action</h3><pre>{state.correction.replacement}</pre></div></>}
        <div className="agent-actions">
          <button type="button" disabled={saving} onClick={dismissCerberusCorrection}>Discard</button>
          {state.correction.resolution==='delete'?<button type="button" disabled={saving} onClick={()=>void apply(false)}>Delete failed run</button>:
            state.correction.replacement!==state.correction.before&&<button type="button" disabled={saving} onClick={() => void apply(false)}>Apply</button>}
          {!!state.correction.log.runId && state.correction.resolution!=='delete' && <button type="button" disabled={saving} onClick={() => void apply(true)}>{state.correction.replacement===state.correction.before?'Retry failed run':'Apply and retry'}</button>}
        </div>
      </div>}
      {(state.error || accountError) && <p role="alert">{state.error || accountError}</p>}
      {result && <p role="status">{result}</p>}
    </ConversationTranscript>
    <ConversationComposer provider={account?.provider || 'codex'} onSend={send} actions={<>
        <ConversationAccountPicker label="Cerberus provider and account" value={state.account ? accountKey(state.account) : ''} disabled={locked}
          options={[
            { value: '', label: 'Off' },
            ...(!account && state.account ? [{ value: accountKey(state.account), label: `${state.account.label} · Disconnected` }] : []),
            ...accounts.map(item => ({ value: accountKey(item), label: `${providerNames[item.provider]} · ${item.label}` })),
          ]} onChange={selectAccount}/>
        <ConversationPermissions app label="Cerberus permissions" value={mode} onChange={setMode} disabled={locked}/>
        <ConversationModelControls profile={account} connected={account?.kind === 'connected'} capabilities={capabilities} model={model} effort={effort} disabled={locked}/>
        <ChatgptConversationUsage provider={account?.provider} data={capabilities.data}/>
        <ConversationSend disabled={locked || !account || !request.trim()}/>
      </>}>
      <ConversationInput aria-label="Message Cerberus" placeholder="Tell Cerberus what to change…" maxLength={8000} value={request}
        onChange={event => setRequest(event.target.value)} onSend={send}/>
    </ConversationComposer>
  </section>;
}
