import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { api } from '../lib/api';
import type { AccountSettings } from '../lib/chatgptAccounts';
import type { AgentProfile } from '../lib/agentChats';
import { automationAccount } from '../lib/automationAccounts';
import { useAutomationRuns } from '../lib/automationRuns';
import type { SavedPrompt } from '../lib/automationTypes';
import { capabilityKey, useChatgptCapabilities } from '../lib/chatgptCapabilities';
import type { Provider } from '../lib/conversationCache';
import type { ExternalIdentity, Settings } from '../lib/externalIdentities';
import { defaultRoleModel, planRoles } from '../lib/planAutomation';
import { savePlan, setPlanStatus, useActivePlans, type Plan, type PlanRole, type PlanRoleModel } from '../lib/plans';
import type { Identity, Repository } from '../types';
import { dialogDismissal } from './dialogDismissal';
import { Select } from './Select';

type Accounts = {
  profiles: AgentProfile[];
  chatgptSettings: AccountSettings;
  external: { identities: ExternalIdentity[]; settings: Settings };
  identities: Identity[];
};
const providerNames: Record<Provider, string> = {codex: 'Codex', cursor: 'Cursor', copilot: 'Copilot', claude: 'Claude'};
const roleNames: Record<PlanRole, string> = {coordinator: 'Coordinator', reviewer: 'Reviewer'};
const statusNames: Record<Plan['status'], string> = {draft: 'Draft', active: 'Running', paused: 'Paused', finished: 'Finished'};
const verdictNames = {accept: 'Accepted', revise: 'Needs changes', blocked: 'Blocked'};
const describe = (role?: PlanRoleModel) => role ? [providerNames[role.provider], role.model, role.effort].filter(Boolean).join(' · ') : 'Not chosen';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function RoleModel({role, value, onChange, project, accounts, disabled}: {
  role: PlanRole; value: PlanRoleModel; onChange: (value: PlanRoleModel) => void; project: Repository; accounts: Accounts; disabled: boolean;
}) {
  const account = automationAccount(project, value.provider, accounts.profiles, accounts.chatgptSettings, accounts.external, accounts.identities);
  const capabilities = useChatgptCapabilities(capabilityKey(account?.profile, account?.route === 'identity'));
  const models = capabilities.data?.models || [];
  const selected = models.find(item => item.model === value.model);
  const name = roleNames[role];
  return <div className="plan-role" role="group" aria-label={name}>
    <strong>{name}</strong>
    <Select label={`${name} agent`} value={value.provider} disabled={disabled} onChange={provider => onChange({provider: provider as Provider})}
      options={Object.entries(providerNames).map(([value, label]) => ({value, label}))}/>
    <Select label={`${name} model`} value={value.model || ''} disabled={disabled} onChange={model => onChange({provider: value.provider, model: model || undefined})}
      options={[{value: '', label: 'Provider default'}, ...(value.model && !selected ? [{value: value.model, label: value.model}] : []),
        ...models.map(item => ({value: item.model, label: item.displayName}))]}/>
    {(!!selected?.supportedReasoningEfforts.length || value.effort) && <Select label={`${name} reasoning`} value={value.effort || ''} disabled={disabled}
      onChange={effort => onChange({...value, effort: effort || undefined})}
      options={[{value: '', label: `Default (${selected?.defaultReasoningEffort || 'model'})`},
        ...(value.effort && !selected?.supportedReasoningEfforts.some(item => item.reasoningEffort === value.effort) ? [{value: value.effort, label: value.effort}] : []),
        ...(selected?.supportedReasoningEfforts || []).map(item => ({value: item.reasoningEffort, label: item.reasoningEffort}))]}/>}
    {!account && <small className="config-error">Connect and assign a {providerNames[value.provider]} account for this project.</small>}
    {account && capabilities.error && <small>Models could not be listed: {capabilities.error}</small>}
  </div>;
}

function PlanDialog({plan, project, jobs, accounts, onClose}: {
  plan?: Plan; project: Repository; jobs: SavedPrompt[]; accounts: Accounts; onClose: (saved: boolean) => void;
}) {
  const [title, setTitle] = useState(plan?.title || '');
  const [text, setText] = useState(plan?.text || '');
  const [models, setModels] = useState<Record<PlanRole, PlanRoleModel>>(() => ({
    coordinator: plan?.coordinator || defaultRoleModel(jobs, 'coordinator'),
    reviewer: plan?.reviewer || defaultRoleModel(jobs, 'reviewer'),
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const name = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => name.current?.focus(), []);
  const locked = plan?.status === 'active' || plan?.status === 'finished';
  const save = async () => {
    setSaving(true); setError('');
    try { await savePlan(project.id, {id: plan?.id, title, text, ...models}); onClose(true); }
    catch (reason) { setError(message(reason)); setSaving(false); }
  };
  const dismissal = dialogDismissal(() => onClose(false), saving);
  const heading = locked ? 'Plan' : plan ? 'Edit plan' : 'New plan';
  return <div className="automation-dialog-backdrop" onMouseDown={dismissal.onBackdropMouseDown}>
    <section className="automation-dialog plan-dialog" role="dialog" aria-modal="true" aria-label={heading} onKeyDown={dismissal.onEscape}>
      <header><h2>{heading}</h2><button type="button" aria-label="Close plan" disabled={saving} onClick={() => onClose(false)}><X size={17}/></button></header>
      <div className="automation-dialog-content"><div className="saved-prompt-form">
        <input ref={name} aria-label="Plan title" placeholder="Title" maxLength={120} value={title} readOnly={locked} onChange={event => setTitle(event.target.value)}/>
        {planRoles.map(role => <RoleModel key={role} role={role} value={models[role]} disabled={locked} project={project} accounts={accounts}
          onChange={value => setModels(current => ({...current, [role]: value}))}/>)}
        <textarea aria-label="Plan text" rows={12} value={text} readOnly={locked} onChange={event => setText(event.target.value)}
          placeholder="Goal, strategy, tasks in order, what each depends on, and the checks each must pass"/>
      </div></div>
      <footer>{(error || plan?.status === 'active') && <p className={error ? 'automation-validation-hint config-error' : 'automation-validation-hint'} role="status">{error || 'Pause the plan to change it.'}</p>}
        {!locked && <button type="button" className="automation-primary-action" disabled={saving || !title.trim() || !text.trim()} onClick={() => void save()}>Save plan</button>}</footer>
    </section>
  </div>;
}

/** The selected project's plans. Starting one lets the Plan automations work on it. */
export function PlansPane({project, repositories, jobs, onProjectChange, ...accounts}: Accounts & {
  project?: Repository; repositories: Repository[]; jobs: SavedPrompt[]; onProjectChange: (id: string) => void;
}) {
  const [plans, setPlans] = useState<{project: string; rows: Plan[]}>();
  const [editing, setEditing] = useState<{plan?: Plan}>();
  const [finishing, setFinishing] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = useActivePlans(), runs = useAutomationRuns();
  const id = project?.id;
  const latest = useRef(0);
  const load = useCallback(async () => {
    if (!id) return;
    const request = ++latest.current;
    try { const rows = await api.listPlans(id); if (request === latest.current) setPlans({project: id, rows}); }
    catch (reason) { if (request === latest.current) setError(message(reason)); }
  }, [id]);
  // Reviews finish and agents draft plans while this page is open.
  useEffect(() => { void load(); }, [load, active, runs]);
  useEffect(() => {
    setError(''); setFinishing(''); setEditing(undefined);
    const timer = window.setInterval(() => void load(), 15_000);
    return () => { latest.current++; window.clearInterval(timer); };
  }, [load]);
  const act = async (task: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await task(); } catch (reason) { setError(message(reason)); }
    setFinishing(''); setBusy(false);
    await load();
  };
  const rows = plans && plans.project === id ? plans.rows : undefined;
  return <section className="automation-graph-pane plans-pane" aria-label="Plans">
    <header><h3>Plans</h3>{repositories.length > 0 && <Select label="Plan project" triggerContent={project ? undefined : <span>Select a project</span>}
      value={id || ''} options={repositories.map(item => ({value: item.id, label: item.displayName}))} onChange={onProjectChange}/>}
      <button type="button" disabled={!project} onClick={() => setEditing({})}><Plus size={16}/> New plan</button></header>
    {error && <p role="alert" className="panel-copy config-error">{error}</p>}
    {!project ? <p className="panel-copy">Select a project to see its plans.</p> : rows && !rows.length && <p className="panel-copy">No plans yet.</p>}
    <div className="plan-list">{rows?.map(plan => <article key={plan.id} className="plan-row" data-plan-id={plan.id} data-plan-status={plan.status}>
      <div className="plan-summary"><strong>{plan.title}</strong><small>{statusNames[plan.status]}</small>
        {planRoles.map(role => <small key={role}>{roleNames[role]}: {describe(plan[role])}</small>)}</div>
      <div className="plan-actions">{finishing === plan.id ? <>
        <small>Finish for good?</small>
        <button type="button" disabled={busy} onClick={() => void act(() => setPlanStatus(plan, 'finished'))}>Finish</button>
        <button type="button" disabled={busy} onClick={() => setFinishing('')}>Cancel</button>
      </> : <>
        {(plan.status === 'draft' || plan.status === 'paused') && <button type="button" className="automation-primary-action" disabled={busy}
          onClick={() => void act(() => setPlanStatus(plan, 'active'))}>{plan.status === 'draft' ? 'Start' : 'Resume'}</button>}
        {plan.status === 'active' && <button type="button" disabled={busy} onClick={() => void act(() => setPlanStatus(plan, 'paused'))}>Pause</button>}
        <button type="button" disabled={busy} onClick={() => setEditing({plan})}>{plan.status === 'active' || plan.status === 'finished' ? 'View' : 'Edit'}</button>
        {(plan.status === 'active' || plan.status === 'paused') && <button type="button" disabled={busy} onClick={() => setFinishing(plan.id)}>Finish</button>}
        {plan.status === 'draft' && <button type="button" disabled={busy} onClick={() => void act(() => api.deletePlan(plan.repositoryId, plan.id))}>Delete</button>}
      </>}</div>
      {plan.checkpoints.length > 0 && <ul className="plan-checkpoints" aria-label="Checkpoints">{plan.checkpoints.map(item => <li key={item.id}>
        <span>{item.id}{item.revision > 1 ? ` · revision ${item.revision}` : ''}</span><small>{item.verdict ? verdictNames[item.verdict] : 'In review'}</small></li>)}</ul>}
    </article>)}</div>
    {editing && project && <PlanDialog plan={editing.plan} project={project} jobs={jobs} accounts={accounts}
      onClose={saved => { setEditing(undefined); if (saved) void load(); }}/>}
  </section>;
}
