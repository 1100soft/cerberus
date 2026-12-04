import {useState, type ReactNode} from 'react';
import {Plus, Trash2} from 'lucide-react';
import {folderPathLabel} from '../lib/feedbackFolders';
import type {Repository} from '../types';
import {FeedbackTriggerFolders} from './FeedbackTriggerFolders';
import {HandoffNameInput} from './HandoffNameInput';
import {Select} from './Select';

type OutputValue =
  | {kind: ''}
  | {kind: 'handoff'; name: string}
  | {kind: 'commit'}
  | {kind: 'mail-move'; destination?: string[]};

export type OutputRow = OutputValue & {id: number};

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
