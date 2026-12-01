import {IssueFeedbackBadge} from './IssueFeedbackBadge';
import {FeedbackMailboxBadge} from './FeedbackMailboxBadge';
import { assignedExternalIdentity, externalProviders, useExternalIdentities } from '../lib/externalIdentities';
import { RepositoryAccounts } from './RepositoryAccounts';
import { ChatgptAccountBadge } from './ChatgptAccountBadge';
import { ProviderIdentityBadge } from './ProviderIdentityBadge';
import { useRepositoryAgentWorking } from '../lib/agentChats';
import { repositoryHistoryWorking, subscribe } from '../lib/conversationCache';
import { assignedChatgpt,repositoryAccountKey,useChatgptAccounts } from '../lib/chatgptAccounts';
import {  AlertTriangle, ArrowDown, ArrowUp, CloudDownload, ExternalLink, FolderOpen, GitBranch, Globe, Lock, Settings2, UserRound, LoaderCircle, Clock3 } from "lucide-react";
import { CursorIcon, VSCodeIcon } from "./Icons";
import { useEffect, useState, useSyncExternalStore } from "react";
import { associatedIdentity, identitiesWithRepositoryAccess, isLocal, ownerColor, repositoryControls, repositoryOwner, repositoryVisibility } from "../lib/repositories";
import type { GithubRepository, Identity, Repository } from "../types";
import type { useCardReorder } from '../lib/cardReorder';
import { useAutomationWorking } from '../lib/savedPrompts';

function AccountBadge({ identity }: { identity?: Identity }) {
  return <ProviderIdentityBadge provider={identity?.azureOrganization?"azure":"github"} id={identity?.id} label={identity?.label} disconnected={identity?.connected===false}/>;
}

type Props = {
  repository: Repository; identities: Identity[]; catalog?: GithubRepository[];
  chatgpt: ReturnType<typeof useChatgptAccounts>; external: ReturnType<typeof useExternalIdentities>;
  onAssignIdentity: (identityId: string) => Promise<void>;
  selected: boolean; actionIndex: number;controlNavigation?:number; busy?: boolean;
  onSelect: (controlIndex?: number, focus?: boolean) => void;
  onAction: (action: string) => void;
  onConfigure: () => void; onContextMenu: (event: React.MouseEvent) => void;
  dragSource?:ReturnType<ReturnType<typeof useCardReorder>['source']>;
  dragItem?:ReturnType<ReturnType<typeof useCardReorder>['item']>;
  changedLines?:number;
};
export function RepositoryCard({ repository: repo, identities, catalog, chatgpt, external, onAssignIdentity, selected, actionIndex, controlNavigation=0, busy, onSelect, onAction, onConfigure, onContextMenu, dragSource, dragItem, changedLines }: Props) {
  const accountKey=repositoryAccountKey(repo);
  const appWorking=useRepositoryAgentWorking(repo.id);
  const historyWorking=useSyncExternalStore(subscribe,()=>repositoryHistoryWorking(repo.id));
  const agentWorking=historyWorking||appWorking;
  const automationWorking=useAutomationWorking(repo.id);
  const assigned=assignedChatgpt(chatgpt.settings,accountKey);
  const chatgptAccount=chatgpt.profiles.find(profile=>profile.id===assigned);
  const [trayActive,setTrayActive]=useState(false);
  useEffect(()=>{if(!selected||!controlNavigation){setTrayActive(false);return;}setTrayActive(true);const timer=setTimeout(()=>setTrayActive(false),1800);return()=>clearTimeout(timer);},[controlNavigation,selected]);
  const [assignOpen, setAssignOpen] = useState(false);
  const local = isLocal(repo);
  const changes = repo.stagedCount + repo.modifiedCount + repo.untrackedCount;
  const owner = repositoryOwner(repo);
  const controls = repositoryControls(repo);
  const visibility = repositoryVisibility(repo);
  const account = associatedIdentity(repo, identities);
  const assignable = identitiesWithRepositoryAccess(identities, repo, catalog);
  const visibilityDetail = repo.github ? `${repo.github.private ? "Private" : "Public"} ${repo.hostType==='azure'?'Azure Repos':'GitHub'} repository` : ['github','azure'].includes(repo.hostType) ? 'Visibility unverified. Connect an account that can access this project.' : 'Visibility is not verified for this host.';
  const icons: Record<string, React.ReactNode> = { editor: <VSCodeIcon />, cursor: <CursorIcon />, hosted: <ExternalLink />, configure: <Settings2 />, clone: <CloudDownload />, locate: <FolderOpen /> };
  useEffect(() => { if (!selected) setAssignOpen(false); }, [selected]);
  return <article {...dragItem} {...dragSource} className={`repo-row ${selected ? "selected" : ""} ${local ? "repo-local" : "repo-remote"} ${dragItem?.className||''}`}
    style={{ "--owner-color": ownerColor(owner) } as React.CSSProperties} data-repository-id={repo.id}
    title={local ? `Local checkout: ${repo.localPath}` : repo.localPath ? `Linked folder unavailable: ${repo.localPath}. Link an existing checkout or clone a new one.` : 'No local folder linked. A checkout may already exist; link it or clone a new one.'}
    tabIndex={selected ? 0 : -1}
    onPointerDown={(event) => { if (!(event.target as HTMLElement).closest("button")) onSelect(); }}
    onFocus={(event) => { if (event.target === event.currentTarget) onSelect(); }}
    onClick={(event) => { if (!(event.target as HTMLElement).closest("button")) onSelect(); }}
    onDoubleClick={(event) => { if (local && !(event.target as HTMLElement).closest("button")) onConfigure(); }}
    onContextMenu={(event) => { event.preventDefault(); onSelect(); onContextMenu(event); }}
    >
    <span className="repo-owner" title={`Owner: ${owner}`}>{owner}</span>
    <div className="row-heading">
      <strong className="row-name" title={repo.displayName}>{repo.displayName}</strong>
      <div className="repo-account-badges">      <AccountBadge identity={account} />
      {assigned && <ChatgptAccountBadge account={chatgptAccount} assignedId={assigned} inherited={!Object.hasOwn(chatgpt.settings.repositories,accountKey)} />}
      {externalProviders.map(({id:provider})=>{const id=assignedExternalIdentity(external.settings,provider,accountKey);const account=external.identities.find(item=>item.id===id);return account?<ProviderIdentityBadge key={provider} provider={provider} id={account.id} label={account.label}/>:null;})}
</div>
      <div className="repo-service-badges">      <FeedbackMailboxBadge repositoryId={repo.id} showEmpty onOpen={()=>window.dispatchEvent(new CustomEvent('open-project-page',{detail:{projectId:repo.id,page:'email'}}))}/><IssueFeedbackBadge repositoryId={repo.id}/>
      {agentWorking && <span title="Agent working"><LoaderCircle className="conversation-working repository-working" aria-label="Agent working"/></span>}
      {automationWorking && <span title="Automation running"><Clock3 className="conversation-working automation-working" aria-label="Automation running"/></span>}</div>
    </div>
    <span className={`repo-visibility ${visibility}`} title={visibilityDetail} aria-label={visibilityDetail}>{repo.github ? (repo.github.private ? <Lock /> : <Globe />) : <span>?</span>}</span>
    <div className="repo-state">
      {local && <><span className="branch" title={`Working branch: ${repo.branch ?? "Detached HEAD"}`}><GitBranch /><span className="branch-name">{repo.branch ?? "Detached HEAD"}</span></span>
      <span className={`ahead-count ${repo.ahead ? "ahead" : "muted"}`} title={`${repo.ahead} commits ahead`}><ArrowUp />{repo.ahead}</span>
      <span className={repo.behind ? "behind" : "muted"} title={`${repo.behind} commits behind`}><ArrowDown />{repo.behind}</span>
      <span className={`change-indicator ${(changedLines??changes)>0 ? "changes" : "clean"}`} title={changedLines===undefined?"Counting changed lines…":`${changedLines} added/deleted lines in the working tree; binary files count as one. Untracked .agent-artifacts/ files are excluded; staged and tracked files are included.`} aria-label={changedLines===undefined?'Counting changed lines':`${changedLines} changed lines since the last commit`}>{changedLines===undefined?'…':changedLines}</span></>}
      {repo.identityMismatch && <AlertTriangle className="row-warning" aria-label="Identity mismatch" />}
    </div>
    {selected && <div className={`row-panel ${trayActive?'keyboard-active':''}`} aria-label={`Controls for ${repo.displayName}`}>
      <div className="row-actions">
      {controls.map((control, index) => control.id === 'identity'
        ? <button key={control.id} data-control-index={index} className={`identity ${actionIndex === index ? "chosen" : ""}`} disabled={busy}
            tabIndex={actionIndex === index ? 0 : -1} onPointerEnter={() => { if (!document.activeElement?.closest('.chat-composer')) onSelect(index, true); }} onFocus={() => onSelect(index)}
            onClick={() => { onSelect(index); setAssignOpen(open=>!open); }} onDoubleClick={event => event.stopPropagation()}
            title={`${control.label} (${control.key})`} aria-label={control.label} aria-expanded={assignOpen}>
            <UserRound /><kbd>{control.key}</kbd>
          </button>
        : <button key={control.id} data-control-index={index} className={actionIndex === index ? "chosen" : ""} disabled={busy}
            tabIndex={actionIndex === index ? 0 : -1} onPointerEnter={() => { if (!document.activeElement?.closest('.chat-composer')) onSelect(index, true); }} onFocus={() => onSelect(index)}
            onClick={() => { onSelect(index); onAction(control.id); }} onDoubleClick={event => event.stopPropagation()} title={`${control.label} (${control.key})`} aria-label={control.label}>
            {icons[control.id]}{control.id === 'locate' && <span>Link folder</span>}{control.id === 'clone' && <span>Clone</span>}<kbd>{control.key}</kbd>
          </button>)}</div>
    </div>}
    {assignOpen && <RepositoryAccounts repository={repo} identities={assignable} onAssignIdentity={onAssignIdentity} onClose={()=>setAssignOpen(false)}/>}
  </article>;
}
