import { useState } from 'react';
import { X } from 'lucide-react';
import { api } from '../lib/api';
import type { Identity } from '../types';

export function AzureIdentityDialog({identity,onClose,onChanged}:{identity?:Identity;onClose:()=>void;onChanged:()=>Promise<void>}) {
  const [organization,setOrganization]=useState(identity?.azureOrganization||'');
  const [token,setToken]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');

  async function save(event:React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.connectAzure(organization,token,identity?.id);
      setToken('');
      await onChanged();
      onClose();
    } catch (failure) {
      setError(String(failure));
      setBusy(false);
    }
  }

  return <div className="panel-backdrop dialog-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget&&!busy)onClose();}}>
    <form className="repo-config" role="dialog" aria-modal="true" aria-label="Azure DevOps identity" onSubmit={save} onKeyDown={event=>{
      if(event.key==='Escape'&&!busy){event.stopPropagation();onClose();}
    }}>
      <header><h2>{identity?'Reconnect Azure DevOps':'Connect Azure DevOps'}</h2><button type="button" disabled={busy} aria-label="Close" onClick={onClose}><X/></button></header>
      <div className="config-grid">
        {identity ? <p className="full">Organization <strong>{organization}</strong></p> :
          <label className="full">Organization name or URL<input autoFocus required value={organization} onChange={event=>setOrganization(event.target.value)} aria-describedby="azure-organization-help"/>
            <small id="azure-organization-help">Paste your Azure DevOps page URL or enter the first part after dev.azure.com/, for example contoso.</small>
          </label>}
        <label className="full">Personal access token<input autoFocus={!!identity} type="password" autoComplete="off" required value={token} onChange={event=>setToken(event.target.value)} aria-describedby="azure-token-help"/></label>
      </div>
      <p id="azure-token-help" className="panel-copy">In Azure DevOps, open <strong>User settings → Personal access tokens → New Token</strong>. Select your organization and enable <strong>Project and Team (Read)</strong> and <strong>Code (Read)</strong>. Select <strong>Create</strong>, then copy the token value from the confirmation and paste it above.</p>
      <p className="panel-copy">For pipelines, add Build (Read). To create remote repositories, choose Code (Read, write &amp; manage).</p>
      <button type="button" disabled={!organization.trim()||busy} onClick={()=>{setError('');void api.openAzureTokenSettings(organization).catch(failure=>setError(String(failure)));}}>Open token settings</button>
      {error&&<p role="alert" className="config-error">{error}</p>}
      <footer><button type="button" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={busy}>{busy?'Checking…':'Connect'}</button></footer>
    </form>
  </div>;
}
