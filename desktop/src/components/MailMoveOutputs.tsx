import {useState} from 'react';
import {folderKey, folderPathLabel} from '../lib/feedbackFolders';
import type {Repository} from '../types';
import {FeedbackTriggerFolders} from './FeedbackTriggerFolders';

export function MailMoveOutputs({destinations, onChange, repositories}: {
  destinations: string[][];
  onChange: (paths: string[][]) => void;
  repositories: Repository[];
}) {
  const [editing, setEditing] = useState<number>();
  const [duplicate, setDuplicate] = useState(false);
  return <div className={`automation-mail-outputs${destinations.length || editing !== undefined ? ' expanded' : ''}`}>
    {destinations.map((destination, index) => <div key={folderKey(destination)} className="automation-mail-output">
      <span>May move mail to {folderPathLabel(destination)}</span>
      <button type="button" data-editor-mail={JSON.stringify(destination)} aria-label={`Change mail destination ${folderPathLabel(destination)}`} onClick={() => { setDuplicate(false); setEditing(index); }}>Change</button>
      <button type="button" aria-label={`Remove mail destination ${folderPathLabel(destination)}`} onClick={() => {
        onChange(destinations.filter((_, i) => i !== index)); setEditing(undefined);
      }}>Remove</button>
    </div>)}
    <button type="button" onClick={() => { setDuplicate(false); setEditing(destinations.length); }}>Add mail destination</button>
    {editing !== undefined && <section aria-label="Mail output destination">
      <FeedbackTriggerFolders selectOnly repositories={repositories} path={destinations[editing]} onChange={destination => {
        if (destinations.some((path,index) => index !== editing && folderKey(path) === folderKey(destination))) {
          setDuplicate(true);
          return;
        }
        const next = [...destinations];
        next[editing] = destination;
        onChange(next);
        setEditing(undefined);
      }}/>
      {duplicate && <p role="alert">This destination is already declared.</p>}
      <button type="button" onClick={() => setEditing(undefined)}>Cancel</button>
    </section>}
  </div>;
}
