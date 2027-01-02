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
import { savePlan, setPlanStatus, useActivePlans, type Plan, type PlanRoleModel, type PlanTask, type PlanTaskProgress } from '../lib/plans';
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
const roleNames = {coordinator: 'Coordinator', reviewer: 'Reviewer'};
const statusNames: Record<Plan['status'], string> = {draft: 'Draft', active: 'Running', paused: 'Paused', finished: 'Finished'};
const noteNames = {question: 'Needs an answer', complete: 'Complete'};
const taskStates: Record<PlanTaskProgress['state'], string> = {
  waiting: 'Waiting', ready: 'Ready', working: 'In progress', inReview: 'In review', accepted: 'Accepted', returned: 'With the coordinator',
};
const describe = (role?: PlanRoleModel) => role ? [providerNames[role.provider], role.model, role.effort].filter(Boolean).join(' · ') : 'Not chosen';
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

function RoleModel({name, value, onChange, onRemove, defaultEffort, project, accounts, disabled}: {
  name: string; value: PlanRoleModel; onChange: (value: PlanRoleModel) => void; onRemove?: () => void;
  /** What an unset reasoning level means here. */
  defaultEffort?: string; project: Repository; accounts: Accounts; disabled: boolean;
}) {
  const account = automationAccount(project, value.provider, accounts.profiles, accounts.chatgptSettings, accounts.external, accounts.identities);
  const capabilities = useChatgptCapabilities(capabilityKey(account?.profile, account?.route === 'identity'));
  const models = capabilities.data?.models || [];
  const selected = models.find(item => item.model === value.model);
  return <div className="plan-role" role="group" aria-label={name}>
    <strong>{name}</strong>
    <Select label={`${name} agent`} value={value.provider} disabled={disabled} onChange={provider => onChange({provider: provider as Provider})}
      options={Object.entries(providerNames).map(([value, label]) => ({value, label}))}/>
    <Select label={`${name} model`} value={value.model || ''} disabled={disabled} onChange={model => onChange({provider: value.provider, model: model || undefined})}
      options={[{value: '', label: 'Provider default'}, ...(value.model && !selected ? [{value: value.model, label: value.model}] : []),
        ...models.map(item => ({value: item.model, label: item.displayName}))]}/>
    {(!!selected?.supportedReasoningEfforts.length || value.effort) && <Select label={`${name} reasoning`} value={value.effort || ''} disabled={disabled}
      onChange={effort => onChange({...value, effort: effort || undefined})}
      options={[{value: '', label: defaultEffort || `Default (${selected?.defaultReasoningEffort || 'model'})`},
        ...(value.effort && !selected?.supportedReasoningEfforts.some(item => item.reasoningEffort === value.effort) ? [{value: value.effort, label: value.effort}] : []),
        ...(selected?.supportedReasoningEfforts || []).map(item => ({value: item.reasoningEffort, label: item.reasoningEffort}))]}/>}
    {onRemove && !disabled && <button type="button" aria-label={`Remove ${name}`} onClick={onRemove}><X size={14}/></button>}
    {!account && <small className="config-error">Connect and assign a {providerNames[value.provider]} account for this project.</small>}
    {account && capabilities.error && <small>Models could not be listed: {capabilities.error}</small>}
  </div>;
}

/** A task being edited. Dependencies use the key, because a new task gets its ID on saving. */
type TaskDraft = { key: string; id?: string; title: string; work: string; after: string[]; checks: string };
const toDrafts = (tasks: PlanTask[]): TaskDraft[] => tasks.map(task => (
  {key: task.id, id: task.id, title: task.title, work: task.work, after: task.dependsOn, checks: task.checks.join('\n')}));
function toTasks(drafts: TaskDraft[]): PlanTask[] {
  const ids = new Map(drafts.flatMap(task => task.id ? [[task.key, task.id] as const] : []));
  const used = new Set(ids.values());
  for (const task of drafts) if (!task.id) {
    const base = task.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28).replace(/^-+|-+$/g, '') || 'task';
    let id = base;
    for (let number = 2; used.has(id); number++) id = `${base}-${number}`;
    used.add(id); ids.set(task.key, id);
  }
  return drafts.map(task => ({
    id: ids.get(task.key)!, title: task.title.trim(), work: task.work.trim(),
    dependsOn: task.after.flatMap(key => ids.get(key) || []),
    checks: task.checks.split('\n').map(line => line.trim()).filter(Boolean),
  }));
}

function TaskEditor({number, task, others, locked, onChange, onRemove}: {
  number: number; task: TaskDraft; others: TaskDraft[]; locked: boolean; onChange: (change: Partial<TaskDraft>) => void; onRemove: () => void;
}) {
  const name = `Task ${number}`, title = (item?: TaskDraft) => item?.title.trim() || 'Untitled task';
  const available = others.filter(item => !task.after.includes(item.key));
  return <details className="plan-task" open={!task.id || undefined}>
    <summary>{number}. {title(task)}</summary>
    <input aria-label={`${name} title`} placeholder="Title" maxLength={120} value={task.title} readOnly={locked} onChange={event => onChange({title: event.target.value})}/>
    <textarea aria-label={`${name} work`} rows={4} value={task.work} readOnly={locked} onChange={event => onChange({work: event.target.value})}
      placeholder="What to do, what must not change, and how to tell it is done"/>
    <textarea aria-label={`${name} checks`} rows={2} value={task.checks} readOnly={locked} onChange={event => onChange({checks: event.target.value})}
      placeholder="Commands that must succeed, one per line"/>
    <div className="plan-task-after">{task.after.length > 0 && <small>After</small>}
      {task.after.map(key => {
        const label = title(others.find(item => item.key === key));
        return locked ? <small key={key}>{label}</small>
          : <button key={key} type="button" aria-label={`Remove dependency ${label}`} onClick={() => onChange({after: task.after.filter(item => item !== key)})}>{label} <X size={12}/></button>;
      })}
      {!locked && available.length > 0 && <Select label={`${name} dependency`} value="" triggerContent={<span>Add dependency</span>}
        options={available.map(item => ({value: item.key, label: title(item)}))} onChange={key => onChange({after: [...task.after, key]})}/>}
      {!locked && <button type="button" className="plan-task-remove" onClick={onRemove}>Remove task</button>}
    </div>
  </details>;
}

function PlanDialog({plan, project, jobs, accounts, onClose}: {
  plan?: Plan; project: Repository; jobs: SavedPrompt[]; accounts: Accounts; onClose: (saved: boolean) => void;
}) {
  const [title, setTitle] = useState(plan?.title || '');
  const [text, setText] = useState(plan?.text || '');
  const [models, setModels] = useState<Record<typeof planRoles[number], PlanRoleModel>>(() => ({
    coordinator: plan?.coordinator || defaultRoleModel(jobs, 'coordinator'),
    reviewer: plan?.reviewer || defaultRoleModel(jobs, 'reviewer'),
  }));
  const [implementers, setImplementers] = useState<PlanRoleModel[]>(() => plan?.implementers.length ? plan.implementers : [defaultRoleModel(jobs, 'implementer')]);
  const [tasks, setTasks] = useState(() => toDrafts(plan?.tasks || []));
  const added = useRef(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const name = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => name.current?.focus(), []);
  const locked = plan?.status === 'active' || plan?.status === 'finished';
  const save = async () => {
    setSaving(true); setError('');
    try { await savePlan(project.id, {id: plan?.id, title, text, ...models, implementers, tasks: toTasks(tasks)}); onClose(true); }
    catch (reason) { setError(message(reason)); setSaving(false); }
  };
  const dismissal = dialogDismissal(() => onClose(false), saving);
  const heading = locked ? 'Plan' : plan ? 'Edit plan' : 'New plan';
  return <div className="automation-dialog-backdrop" onMouseDown={dismissal.onBackdropMouseDown}>
    <section className="automation-dialog plan-dialog" role="dialog" aria-modal="true" aria-label={heading} onKeyDown={dismissal.onEscape}>
      <header><h2>{heading}</h2><button type="button" aria-label="Close plan" disabled={saving} onClick={() => onClose(false)}><X size={17}/></button></header>
      <div className="automation-dialog-content"><div className="saved-prompt-form">
        <input ref={name} aria-label="Plan title" placeholder="Title" maxLength={120} value={title} readOnly={locked} onChange={event => setTitle(event.target.value)}/>
        {planRoles.map(role => <RoleModel key={role} name={roleNames[role]} value={models[role]} disabled={locked} project={project} accounts={accounts}
          onChange={value => setModels(current => ({...current, [role]: value}))}/>)}
        {implementers.map((value, index) => <RoleModel key={index} name={`Implementer ${index + 1}`} value={value} disabled={locked} project={project} accounts={accounts} defaultEffort="Any"
          onChange={next => setImplementers(current => current.map((item, at) => at === index ? next : item))}
          onRemove={implementers.length > 1 ? () => setImplementers(current => current.filter((_, at) => at !== index)) : undefined}/>)}
        {!locked && <button type="button" className="plan-add" onClick={() => setImplementers(current => [...current, {provider: current.at(-1)!.provider}])}><Plus size={14}/> Add implementer</button>}
        <textarea aria-label="Plan text" rows={7} value={text} readOnly={locked} onChange={event => setText(event.target.value)}
          placeholder="Goal, strategy, shared decisions and constraints. Every agent in the plan reads this."/>
        {tasks.map((task, index) => <TaskEditor key={task.key} number={index + 1} task={task} others={tasks.filter(item => item !== task)} locked={locked}
          onChange={change => setTasks(current => current.map(item => item.key === task.key ? {...item, ...change} : item))}
          onRemove={() => setTasks(current => current.filter(item => item.key !== task.key).map(item => ({...item, after: item.after.filter(key => key !== task.key)})))}/>)}
        {!locked && <button type="button" className="plan-add" onClick={() => setTasks(current => [...current, {key: `new:${++added.current}`, title: '', work: '', after: [], checks: ''}])}><Plus size={14}/> Add task</button>}
      </div></div>
      <footer>{(error || plan?.status === 'active') && <p className={error ? 'automation-validation-hint config-error' : 'automation-validation-hint'} role="status">{error || 'Pause the plan to change it.'}</p>}
        {!locked && <button type="button" className="automation-primary-action" disabled={saving || !title.trim() || !text.trim() || tasks.some(task => !task.title.trim())} onClick={() => void save()}>Save plan</button>}</footer>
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
  const [answers, setAnswers] = useState<Record<string, string>>({});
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
      <div className="plan-summary"><strong>{plan.title}</strong><small>{plan.status === 'paused' && plan.note ? noteNames[plan.note.kind] : statusNames[plan.status]}</small>
        {planRoles.map(role => <small key={role}>{roleNames[role]}: {describe(plan[role])}</small>)}
        {plan.implementers.length > 0 && <small>Implementers: {plan.implementers.map(describe).join(', ')}</small>}</div>
      <div className="plan-actions">{finishing === plan.id ? <>
        <small>Finish for good?</small>
        <button type="button" disabled={busy} onClick={() => void act(() => setPlanStatus(plan, 'finished'))}>Finish</button>
        <button type="button" disabled={busy} onClick={() => setFinishing('')}>Cancel</button>
      </> : <>
        {(plan.status === 'draft' || plan.status === 'paused') && <button type="button" className="automation-primary-action" disabled={busy}
          onClick={() => void act(async () => {
            await setPlanStatus(plan, 'active', plan.note ? answers[plan.id] : undefined);
            setAnswers(({[plan.id]: _, ...rest}) => rest);
          })}>{plan.status === 'draft' ? 'Start' : 'Resume'}</button>}
        {plan.status === 'active' && <button type="button" disabled={busy} onClick={() => void act(() => setPlanStatus(plan, 'paused'))}>Pause</button>}
        <button type="button" disabled={busy} onClick={() => setEditing({plan})}>{plan.status === 'active' || plan.status === 'finished' ? 'View' : 'Edit'}</button>
        {(plan.status === 'active' || plan.status === 'paused') && <button type="button" disabled={busy} onClick={() => setFinishing(plan.id)}>Finish</button>}
        {plan.status === 'draft' && <button type="button" disabled={busy} onClick={() => void act(() => api.deletePlan(plan.repositoryId, plan.id))}>Delete</button>}
      </>}</div>
      {plan.note && <div className="plan-note"><p>{plan.note.text}</p>
        {plan.note.branch && <small>Branch: {plan.note.branch}</small>}
        {plan.status === 'paused' && <textarea aria-label={`Answer for ${plan.title}`} rows={2} maxLength={10_000} value={answers[plan.id] || ''}
          placeholder={plan.note.kind === 'question' ? 'Your answer, sent when you resume' : 'What is still missing, sent if you resume'}
          onChange={event => { const value = event.target.value; setAnswers(current => ({...current, [plan.id]: value})); }}/>}
      </div>}
      {plan.progress.length > 0 && <ul className="plan-tasks" aria-label="Tasks">{plan.progress.map(task => <li key={task.id} data-task-state={task.state}>
        <span>{task.title}</span><small>{[taskStates[task.state], task.implementer && describe(task.implementer), task.rounds > 1 && `round ${task.rounds}`].filter(Boolean).join(' · ')}</small></li>)}</ul>}
    </article>)}</div>
    {editing && project && <PlanDialog plan={editing.plan} project={project} jobs={jobs} accounts={accounts}
      onClose={saved => { setEditing(undefined); if (saved) void load(); }}/>}
  </section>;
}
