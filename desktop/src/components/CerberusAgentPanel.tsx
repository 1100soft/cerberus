import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Bot, ChevronsLeft, ChevronsRight } from 'lucide-react';
import { ConversationMessage } from './ConversationMessage';
import { inTauri } from '../lib/api';
import {
  askCerberus, configureCerberusAgent, dismissCerberusCorrection, useCerberusAgent,
  type CerberusAccount,
} from '../lib/cerberusAgent';
import { applyCerberusCorrection, savedPrompts } from '../lib/savedPrompts';
import { useExternalIdentities } from '../lib/externalIdentities';
import type { Identity } from '../types';
import { Select } from './Select';

type Profile = { id: string; label: string; provider: string; disconnected?: boolean };
const providerNames: Record<string, string> = {
  codex: 'Codex', cursor: 'Cursor', copilot: 'Copilot', claude: 'Claude',
};
const accountKey = (account: CerberusAccount) => `${account.provider}:${account.kind}:${account.id}`;

export function CerberusAgentPanel({ identities }: { identities: Identity[] }) {
  const [open, setOpen] = useState(false);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [accountError, setAccountError] = useState('');
  useEffect(() => {
    if (!open || !inTauri()) return;
    let live = true;
    const refresh = () => void invoke<Profile[]>('agent_profiles').then(items => {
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
  const [confirmUnattended, setConfirmUnattended] = useState(false);
  const accounts: CerberusAccount[] = [
    ...profiles.filter(profile => !profile.disconnected && ['codex', 'cursor'].includes(profile.provider))
      .map(profile => ({ ...profile, kind: 'profile' as const })),
    ...external.identities.filter(identity => identity.connected)
      .map(identity => ({ ...identity, kind: 'connected' as const })),
    ...identities.filter(identity => identity.connected && identity.providerUsername)
      .map(identity => ({ id: identity.id, label: identity.label, provider: 'copilot', kind: 'connected' as const })),
  ];
  const account = accounts.find(item => state.account && accountKey(item) === accountKey(state.account));
  const locked = state.busy || saving || !!state.correction;

  function configure(next: Parameters<typeof configureCerberusAgent>[0]) {
    try {
      configureCerberusAgent(next);
      setResult('');
    } catch (error) {
      setResult(String(error));
    }
  }

  async function apply(retry: boolean) {
    if (!state.correction || saving) return;
    setSaving(true);
    setResult('');
    try {
      const warning = await applyCerberusCorrection(state.correction, retry);
      dismissCerberusCorrection();
      setResult(warning || (retry ? 'Action updated. See the automation log for the retry result.' : 'Action updated.'));
    } catch (error) {
      setResult(String(error));
    } finally {
      setSaving(false);
    }
  }

  if (!inTauri()) return null;
  return <>
    {!open && <button type="button" className="cerberus-edge-toggle" title="Talk to Cerberus" aria-label="Talk to Cerberus"
      aria-expanded={false} aria-controls="cerberus-panel" onClick={() => setOpen(true)}><ChevronsLeft size={19}/><Bot size={16}/></button>}
    <section className="agent-card cerberus-agent-panel" id="cerberus-panel" hidden={!open} aria-labelledby="cerberus-agent-heading">
    <header><h2 id="cerberus-agent-heading">Cerberus agent</h2>
      <button type="button" aria-label="Hide Cerberus" title="Hide Cerberus" onClick={() => setOpen(false)}><ChevronsRight size={19}/></button>
    </header>
    <div className="cerberus-panel-content">
    <p>Ask about app configuration or diagnose failed automations across projects.</p>
    <div className="cerberus-agent-controls">
      <Select label="Cerberus agent account" value={state.account ? accountKey(state.account) : ''} disabled={locked || (!accounts.length && !state.account)}
        options={[
          { value: '', label: 'Off' },
          ...(!account && state.account ? [{ value: accountKey(state.account), label: `${state.account.label} · Disconnected` }] : []),
          ...accounts.map(item => ({ value: accountKey(item), label: `${providerNames[item.provider]} · ${item.label}` })),
        ]}
        onChange={key => configure({ account: accounts.find(item => accountKey(item) === key), diagnose: !!key && state.diagnose, workflowActions: 'required' })}/>
      <label><input type="checkbox" checked={state.diagnose} disabled={!account || locked}
        onChange={event => configure({ account, diagnose: event.target.checked, workflowActions: state.workflowActions })}/> Diagnose automation failures automatically</label>
    </div>
    {state.diagnose && <>
      <p>The selected provider receives the action text and a short error excerpt.</p>
      <div className="cerberus-agent-controls">
        <span>Workflow corrections</span>
        <Select label="Workflow correction approval" value={state.workflowActions} disabled={locked || !account}
          options={[{ value: 'required', label: 'Require approval' }, { value: 'unattended', label: 'Apply and retry unattended' }]}
          onChange={value => {
            if (value === 'unattended' && state.workflowActions !== value) setConfirmUnattended(true);
            else { setConfirmUnattended(false); configure({ account, diagnose: true, workflowActions: state.workflowActions === value ? state.workflowActions : 'required' }); }
          }}/>
      </div>
      {confirmUnattended && account && <section aria-label="Enable unattended workflow corrections">
        <p>Unattended mode lets the selected agent replace prompts and scripts and retry runs with their existing permissions. A bad suggestion or instructions hidden in an error can run unwanted commands or repeat external effects such as sending messages.</p>
        <div className="agent-actions">
          <button type="button" onClick={() => setConfirmUnattended(false)}>Keep approval</button>
          <button type="button" disabled={locked} onClick={() => {
            configure({ account, diagnose: true, workflowActions: 'unattended' });
            setConfirmUnattended(false);
          }}>Enable unattended corrections</button>
        </div>
      </section>}
    </>}
    {!account && <p>{state.account ? 'Reconnect the selected account or choose another.' : 'Select a connected account to use the Cerberus agent.'}</p>}
    <div className="cerberus-chat-transcript" aria-label="Cerberus conversation">
      {state.messages.map(message => <ConversationMessage key={message.id} message={message} repositoryId=""/>)}
    </div>
    {account && <form onSubmit={event => {
      event.preventDefault();
      if (locked || !request.trim()) return;
      setResult('');
      void askCerberus(request, savedPrompts().map(job => ({ name: job.title, kind: job.kind, enabled: job.enabled })));
      setRequest('');
    }}>
      <textarea aria-label="Ask Cerberus" placeholder="Ask about app configuration…" maxLength={8000}
        value={request} onChange={event => setRequest(event.target.value)}/>
      <button type="submit" disabled={locked || !request.trim()}>Ask Cerberus</button>
    </form>}
    {state.request && <h3>{state.request}</h3>}
    {state.busy && <p role="status">Working…</p>}
    {state.response && <p className="cerberus-agent-response">{state.response}</p>}
    {state.correction && <div className="cerberus-correction">
      <div><h3>Current action</h3><pre>{state.correction.before}</pre></div>
      <div><h3>Proposed action</h3><pre>{state.correction.replacement}</pre></div>
      <div className="agent-actions">
        <button type="button" disabled={saving} onClick={dismissCerberusCorrection}>Discard</button>
        <button type="button" disabled={saving} onClick={() => void apply(false)}>Apply</button>
        <button type="button" disabled={saving} title="Retry uses the original inputs and may repeat side effects from the failed attempt." onClick={() => void apply(true)}>Apply and retry</button>
      </div>
    </div>}
    {(state.error || accountError) && <p role="alert">{state.error || accountError}</p>}
    {result && <p role="status">{result}</p>}
    </div>
  </section></>;
}
