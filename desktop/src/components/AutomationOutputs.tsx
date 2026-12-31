import {useRef, useState, type ReactNode} from 'react';
import {Plus, Trash2} from 'lucide-react';
import {handoffOutputsError, normalizeHandoffName} from '../lib/automationDefinition';
import type {SavedPrompt} from '../lib/automationTypes';
import {folderKey, folderPathLabel} from '../lib/feedbackFolders';
import type {Repository} from '../types';
import {FeedbackTriggerFolders} from './FeedbackTriggerFolders';
import {HandoffNameInput} from './HandoffNameInput';
import {Select} from './Select';

type OutputValue =
  | {kind: ''}
  | {kind: 'handoff'; name: string}
  | {kind: 'commit'}
  | {kind: 'mail-move'; destination?: string[]};

type OutputRow = OutputValue & {id: number};

type OutputDefinition = Pick<SavedPrompt, 'kind' | 'emitsHandoffs' | 'declaredOutputs'>;

// Keep the draft mounted with the shared editor across list and graph requests.
export function useAutomationOutputs(
  kind: 'prompt' | 'shell' | 'notification' | 'delivery',
  deliveryMerge: boolean,
  editingJob: OutputDefinition | null,
) {
  const [rows, setRows] = useState<OutputRow[]>([]);
  const outputId = useRef(0);

  const reset = (job?: OutputDefinition) => {
    setRows([
      ...(job?.emitsHandoffs || []).map(name => ({id: ++outputId.current, kind: 'handoff' as const, name})),
      ...(job?.declaredOutputs || []).map(output => ({...output, id: ++outputId.current})),
    ]);
  };
  const add = () => {
    const id = ++outputId.current;
    setRows(current => [...current, {id, kind: ''}]);
  };
  const addDeliveryFallback = () => {
    setRows(current => current.some(row => row.kind === 'handoff' && row.name === '(delivery-fallback)')
      ? current
      : [...current, {id: ++outputId.current, kind: 'handoff', name: '(delivery-fallback)'}]);
  };

  const draftOutputs = rows.flatMap(row => row.kind === 'handoff' ? [row.name] : []);
  const commitCount = rows.filter(row => row.kind === 'commit').length;
  const mayCommit = commitCount > 0 || kind === 'delivery' && deliveryMerge;
  const mailMoves = rows.flatMap(row => row.kind === 'mail-move' && row.destination ? [row.destination] : []);
  const incompleteOutput = rows.some(row => row.kind === '' || row.kind === 'handoff' && !row.name.trim() ||
    row.kind === 'mail-move' && !row.destination);
  const savedOutputs = editingJob?.emitsHandoffs || [];
  const outputsUnchanged = !!editingJob && kind === (editingJob.kind || 'prompt') &&
    JSON.stringify(draftOutputs) === JSON.stringify(savedOutputs);
  const emitsHandoffs = outputsUnchanged ? savedOutputs : draftOutputs.map(normalizeHandoffName);
  const outputError = incompleteOutput ? 'Complete or remove the unfinished output.' :
    commitCount > 1 ? 'May commit can only be declared once.' :
    new Set(mailMoves.map(folderKey)).size !== mailMoves.length ? 'Each mail destination can only be declared once.' :
    outputsUnchanged ? '' : handoffOutputsError(kind === 'delivery' ? 'git' : kind, emitsHandoffs);

  const reconcileDeclaredOutputs = (currentJob?: OutputDefinition) => {
    const original = editingJob?.declaredOutputs || [];
    const live = currentJob?.declaredOutputs || [];
    const originalCommit = original.some(output => output.kind === 'commit');
    const liveMailMoves = live.filter(output => output.kind === 'mail-move');
    const originalMailMoves = original.flatMap(output => output.kind === 'mail-move' ? [output.destination] : []);
    const mailChanged = JSON.stringify(mailMoves) !== JSON.stringify(originalMailMoves);
    if (mailChanged && JSON.stringify(liveMailMoves.map(output => output.destination)) !== JSON.stringify(originalMailMoves)) {
      return undefined;
    }
    return [
      ...(mayCommit === originalCommit ? live.filter(output => output.kind === 'commit') : mayCommit ? [{kind: 'commit'} as const] : []),
      ...(mailChanged ? mailMoves.map(destination => ({kind: 'mail-move' as const, destination})) : liveMailMoves),
    ];
  };

  return {rows, setRows, reset, add, addDeliveryFallback, emitsHandoffs, mailMoves, outputError, reconcileDeclaredOutputs};
}

function MailDestination({destination, onChange, repositories}: {
  destination?: string[];
  onChange: (destination: string[]) => void;
  repositories: Repository[];
}) {
  const [editing, setEditing] = useState(!destination);
  const label = destination ? folderPathLabel(destination) : '';
  return <div className="automation-output-destination">
    {destination && <span>{label}</span>}
    <button type="button" data-editor-mail={destination && JSON.stringify(destination)}
      aria-label={destination ? `Change mail destination ${label}` : 'Choose mail destination'}
      onClick={() => setEditing(true)}>{destination ? 'Change' : 'Choose destination'}</button>
    {editing && <section aria-label="Mail output destination">
      <FeedbackTriggerFolders selectOnly repositories={repositories} path={destination} onChange={value => {
        onChange(value);
        setEditing(false);
      }}/>
      <button type="button" onClick={() => setEditing(false)}>Cancel</button>
    </section>}
  </div>;
}

export function AutomationOutputs({rows, onChange, add, names, repositories, help, generated}: {
  rows: OutputRow[];
  onChange: (rows: OutputRow[]) => void;
  add: () => void;
  names: string[];
  repositories: Repository[];
  help: ReactNode;
  generated: ReactNode;
}) {
  let handoffIndex = 0;
  return <section className="automation-emits" aria-label="Output">
    <div className="automation-field-heading"><strong>Output</strong>
      <button type="button" title="Add output" aria-label="Add output" onClick={add}><Plus size={16}/></button>
      {help}
    </div>
    {generated}
    {rows.map((row, index) => {
      const update = (value: OutputValue) => onChange(rows.map(item => item.id === row.id ? {...value, id: row.id} : item));
      return <div className="automation-output-row" key={row.id} role="group" aria-label={`Output ${index + 1}`}
        data-editor-output={row.kind} data-editor-handoff={row.kind === 'handoff' ? handoffIndex++ : undefined}>
        <Select label={`Output type ${index + 1}`} value={row.kind} options={[
          {value: '', label: 'Choose output type'},
          {value: 'handoff', label: 'Handoff'},
          {value: 'commit', label: 'May commit', group: 'Manually specified'},
          {value: 'mail-move', label: 'May move mail', group: 'Manually specified'},
        ]} onChange={value => {
          if (value === row.kind) return;
          if (value === 'handoff') update({kind: 'handoff', name: ''});
          else if (value === 'mail-move') update({kind: 'mail-move'});
          else update({kind: value === 'commit' ? 'commit' : ''});
        }}/>
        {row.kind === 'handoff' && <HandoffNameInput label="Outgoing handoff name" value={row.name}
          onChange={name => update({kind: 'handoff', name})} names={names} maxLength={66} conditional/>}
        {row.kind === 'mail-move' && <MailDestination destination={row.destination} repositories={repositories}
          onChange={destination => update({kind: 'mail-move', destination})}/>}
        <button type="button" className="automation-output-remove" aria-label={`Remove output ${index + 1}`}
          onClick={() => onChange(rows.filter(item => item.id !== row.id))}><Trash2 size={14}/></button>
      </div>;
    })}
  </section>;
}
