import { useState } from 'react';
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

export function CerberusAgentPanel({ profiles, identities }: { profiles: Profile[]; identities: Identity[] }) {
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

  return <section className="agent-card cerberus-agent-panel" aria-labelledby="cerberus-agent-heading">
    <header><h2 id="cerberus-agent-heading">Cerberus agent</h2></header>
    <p>Ask about app configuration or diagnose failed automations across projects.</p>
    <div className="cerberus-agent-controls">
      <Select label="Cerberus agent account" value={state.account ? accountKey(state.account) : ''} disabled={locked || (!accounts.length && !state.account)}
        options={[
          { value: '', label: 'Off' },
          ...(!account && state.account ? [{ value: accountKey(state.account), label: `${state.account.label} · Disconnected` }] : []),
          ...accounts.map(item => ({ value: accountKey(item), label: `${providerNames[item.provider]} · ${item.label}` })),
        ]}
        onChange={key => configure({ account: accounts.find(item => accountKey(item) === key), diagnose: !!key && state.diagnose })}/>
      <label><input type="checkbox" checked={state.diagnose} disabled={!account || locked}
        onChange={event => configure({ account, diagnose: event.target.checked })}/> Diagnose automation failures automatically</label>
    </div>
    {state.diagnose && <p>The selected provider receives the action text and a short error excerpt. Review corrections before applying them or retrying a run.</p>}
    {!account && <p>{state.account ? 'Reconnect the selected account or choose another.' : 'Select a connected account to use the Cerberus agent.'}</p>}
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
    {state.error && <p role="alert">{state.error}</p>}
    {result && <p role="status">{result}</p>}
  </section>;
}
