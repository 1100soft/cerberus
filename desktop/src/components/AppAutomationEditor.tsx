import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { configureCerberusAgent, defaultFailurePrompt, useCerberusAgent } from '../lib/cerberusAgent';
import { Select } from './Select';

export function AppAutomationEditor() {
  const { failureAutomation, account } = useCerberusAgent();
  const [draft, setDraft] = useState<typeof failureAutomation>();
  const [error, setError] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const openedWorkflow = useRef(failureAutomation);
  function open() {
    setError('');
    openedWorkflow.current = failureAutomation;
    setConfirmed(failureAutomation.approval === 'unattended');
    setDraft(failureAutomation);
  }
  function save() {
    if (!draft || !draft.title.trim() || !draft.prompt.trim() || (draft.approval === 'unattended' && !confirmed)) return;
    if (openedWorkflow.current !== failureAutomation) {
      setError('The Cerberus account or automation changed. Reopen the editor and review the current settings.');
      return;
    }
    try {
      configureCerberusAgent({ account, failureAutomation: { ...draft, title: draft.title.trim() } });
      setDraft(undefined);
    } catch (reason) {
      setError(String(reason));
    }
  }
  return <section className="app-automation-list" aria-label="App automations">
    <article className="agent-card">
      <header><h3>{failureAutomation.title}</h3><button type="button" onClick={open}>Edit</button></header>
      <p>Automation failed · {failureAutomation.enabled ? 'Enabled' : 'Disabled'}</p>
      {failureAutomation.enabled && !account && <p>Select a connected account in the Cerberus panel.</p>}
    </article>
    {draft && <div className="automation-dialog-backdrop automation-editor-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget) setDraft(undefined);
    }}>
      <section className="automation-dialog automation-edit-dialog" role="dialog" aria-modal="true" aria-label="Edit app automation"
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setDraft(undefined); } }}>
        <header><h2>Edit app automation</h2>
          <input className="automation-header-name" aria-label="Automation name" value={draft.title} maxLength={120}
            onChange={event => setDraft({ ...draft, title: event.target.value })}/>
          <button type="button" aria-label="Close edit automation" onClick={() => setDraft(undefined)}><X size={17}/></button>
        </header>
        <div className="automation-dialog-content">
          <div className="saved-prompt-form">
            <div className="cerberus-agent-controls">
              <span>Automation failed</span>
              <label><input type="checkbox" checked={draft.enabled} onChange={event => setDraft({ ...draft, enabled: event.target.checked })}/> Enabled</label>
              <Select label="Correction approval" value={draft.approval}
                options={[{ value: 'required', label: 'Require approval' }, { value: 'unattended', label: 'Apply and retry unattended' }]}
                onChange={value => {
                  if (value !== draft.approval) setConfirmed(false);
                  setDraft({ ...draft, approval: value === 'unattended' ? 'unattended' : 'required' });
                }}/>
            </div>
            {draft.approval === 'unattended' && <label><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)}/>
              I understand that the agent can replace scripts or prompts and retry with existing permissions. A bad suggestion can run unwanted commands or repeat external actions.
            </label>}
            <label>Agent prompt<textarea aria-label="App automation prompt" value={draft.prompt} maxLength={8000}
              onChange={event => setDraft({ ...draft, prompt: event.target.value })}/></label>
            <button type="button" onClick={() => setDraft({ ...draft, prompt: defaultFailurePrompt })}>Restore default prompt</button>
            {error && <p role="alert">{error}</p>}
          </div>
        </div>
        <footer><button type="button" className="automation-primary-action" onClick={save}
          disabled={!draft.title.trim() || !draft.prompt.trim() || (draft.approval === 'unattended' && !confirmed)}>Update automation</button></footer>
      </section>
    </div>}
  </section>;
}
