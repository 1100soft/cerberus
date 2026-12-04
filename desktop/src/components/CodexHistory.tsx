import {CopilotConversationUsage,StoredChatgptConversationUsage} from './ConversationUsage';
import {conversationScrollKey,restoreConversationScroll,saveConversationScroll,savedConversationScroll} from '../lib/conversationScroll';
import {ArchitectComposer,ArchitectSettings,useArchitectConversation} from './ArchitectConversation';
import {AgentComposer} from './AgentComposer';
import {repositoryAccountKey} from '../lib/chatgptAccounts';
import {ActivityTime} from './ActivityTime';
import {ScriptRun} from './ScriptRun';
import {HandoffTrail} from './HandoffTrail';
import {activityKey,useRepositoryActivity} from '../lib/repositoryActivity';
import type {AutomationLogSummary} from '../lib/api';
import { blockedConversationRun, canResumeInterruptedAutomation, canRetryConversation, retryConversationAction, refreshBlockedAutomations, subscribeSavedPrompts, savedPrompts, type SavedPrompt } from '../lib/savedPrompts';
import { CopyButton } from './CopyButton';
import { IdentitySignIn } from './IdentitySignIn';
import { VSCodeIcon, CursorIcon, ClaudeIcon } from './Icons';
import { OpenAILogo } from './OpenAILogo';
import { Github } from 'lucide-react';
import { ConversationSearch } from './ConversationSearch';
import { readCheckpointCommitPrompt } from '../lib/checkpointPrompt';
import { CheckpointPromptDialog } from './CheckpointPromptDialog';
import { EditReview } from './EditReview';
import { completeMessages, textMatches, type ConversationHit } from '../lib/conversationSearch';
import { matchesShortcut, shortcuts, type ShortcutCommand } from '../lib/shortcuts';
import { AgentActivity } from './AgentActivity';
import { authoredPromptText, checkpointMessages, conversationMessages, foldIntermediateMessages } from '../lib/conversationDisplay';
import { ConversationContextMenu } from './ConversationContextMenu';
import { matchingHistoryThread } from '../lib/conversationIdentity';
import { api } from '../lib/api';
import { conversationFromLog } from '../lib/conversationRecovery';
import { loadSavedAgentConversation, restoreAgentConversation, useAgentChats, renameAgentChat, archiveAgentChat, isInteractiveArchitect, type AgentChat } from '../lib/agentChats';
import { lazy, Suspense, memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ConversationMarkdown } from "./ConversationMarkdown";
import { cursorDisplayText } from "../lib/conversationText";
import { loadOlderMessages, loadOlderThreads, peekList, peekMessages, refreshMessages, refreshThreadList, retainThreadList, subscribe, warmRepository, listKey, messageKey, providerName, updatedMillis, type Thread } from "../lib/conversationCache";
import { Bot, SquarePen, SquareTerminal, RefreshCw, Pencil, Settings2, ArrowUpToLine, ArrowDownToLine, ChevronUp, ChevronDown, ChevronsLeft, ChevronsRight, LoaderCircle, BookmarkPlus } from "lucide-react";
import { useProviderPreferences } from "../lib/providerPreferences";
import type { CodexMessage, FileEdit, Repository } from "../types";

const RelatedAutomationLogDialog=lazy(()=>import('./AutomationLogDialog').then(module=>({default:module.AutomationLogDialog})));

export const CodexHistory=memo(function CodexHistory({ active=true, repository, unlinkedName, onSetup, onCursorConversation }: { active?:boolean;repository?: Repository; unlinkedName?: string; onSetup: (provider: import("./ProviderSetup").Provider) => void; onCursorConversation?: (repositoryId: string, conversationId?: string) => void }) {
  const [settings, setEnabled] = useProviderPreferences();
  const [scripts,setScripts]=useState(()=>localStorage.getItem('gitcerberus.showScripts')!=='false');
  const changeScripts=(value:boolean)=>{setScripts(value);localStorage.setItem('gitcerberus.showScripts',String(value));};
  const enabled = providers.filter(provider => settings[provider] === true);
  const [revision, setRevision] = useState(0);
  useEffect(()=>{const finished=()=>setRevision(value=>value+1);window.addEventListener('saved-prompt-finished',finished);return()=>window.removeEventListener('saved-prompt-finished',finished);},[]);
  const [cursorConversationId, setCursorConversationId] = useState<string>();
  const [editCheckpoint,setEditCheckpoint]=useState(false);
  const [architectOpen,setArchitectOpen]=useState(()=> {
    try { return localStorage.getItem('gitcerberus.architectOpen')==='true'; } catch { return false; }
  });
  const changeArchitectOpen=(open:boolean)=>{
    setArchitectOpen(open);
    try { localStorage.setItem('gitcerberus.architectOpen',String(open)); } catch { /* Keep the current window state. */ }
  };
  const reportCursorConversation = useCallback((id?: string) => { setCursorConversationId(id); if (repository) onCursorConversation?.(repository.id, id); }, [repository?.id, onCursorConversation]);
  return <section className="codex-panel" aria-label="Agent/Script activity">
    <header><div className="agent-heading"><h2><Bot size={18} />Agent/Script</h2></div><div className="codex-actions">
      {repository && <><button type="button" aria-label="Open in VS Code" title="Continue in VS Code" onClick={() => void api.openEditor(repository.id)}><VSCodeIcon/></button><button type="button" aria-label="Open in Cursor" title={cursorConversationId ? "Open this conversation in the Cursor Agents window" : "Open this project in the Cursor Agents window"} onClick={() => void api.openCursor(repository.id, cursorConversationId)}><CursorIcon/></button></>}
      {repository&&<CopyButton label="Copy checkpoint commit prompt" value={readCheckpointCommitPrompt()}/>}
      {repository&&<button type="button" aria-label="Edit checkpoint commit prompt" title="Edit checkpoint commit prompt" onClick={()=>setEditCheckpoint(true)}><Pencil size={16}/></button>}
      <IdentitySignIn />
      <button type="button" aria-label="Refresh conversations" onClick={() => setRevision((value) => value + 1)}><RefreshCw size={16} /></button>
    </div></header>
    <div className="provider-controls" aria-label="Conversation providers">{providers.map(provider => <div className="provider-control" key={provider}><label className={`provider-name provider-${provider}`} title={`Show ${providerName(provider)} conversations`}><input type="checkbox" checked={settings[provider] === true} onChange={event => setEnabled(provider, event.target.checked)} />{providerIcon[provider]}<span>{providerName(provider)}</span></label><button type="button" className={`provider-name provider-${provider}`} aria-label={`Set up ${providerName(provider)}`} title={`Set up ${providerName(provider)}`} onClick={() => onSetup(provider)}><Settings2 size={14} /></button></div>)}<label className="provider-name provider-script"><input type="checkbox" checked={scripts} onChange={event=>changeScripts(event.target.checked)}/><SquareTerminal size={14}/><span>Script</span></label></div>
    <div className="codex-body">
    {repository && <ConversationBrowser architectOpen={architectOpen} onArchitectOpen={changeArchitectOpen} active={active} key={repository.id} repository={repository} revision={revision} scripts={scripts} enabled={enabled} onSetup={onSetup} onEnableCodex={()=>{if(!settings.codex)setEnabled('codex',true);}} onCursorConversation={reportCursorConversation} />}
    {!repository && <p className="panel-copy">{unlinkedName ? "Link an existing local checkout, or clone a new one, to see its agent and script activity." : "Select a project to see its agent and script activity."}</p>}
    </div>
    {editCheckpoint&&<CheckpointPromptDialog onClose={()=>setEditCheckpoint(false)}/>}
  </section>;
});

type Provider = import("../lib/conversationCache").Provider;
const providerIcon = {codex:<OpenAILogo/>,cursor:<CursorIcon/>,copilot:<Github/>,claude:<ClaudeIcon/>};
const providers: Provider[] = ["codex", "cursor", "copilot", "claude"];


function ConversationBrowser({ active, repository, revision, enabled, scripts, onSetup,onEnableCodex,onCursorConversation,architectOpen,onArchitectOpen }: {architectOpen:boolean;onArchitectOpen:(open:boolean)=>void;onSetup:(provider:import("./ProviderSetup").Provider)=>void;onEnableCodex:()=>void; active:boolean;repository: Repository; revision: number; enabled: Provider[];scripts:boolean; onCursorConversation: (id?: string) => void }) {
  const architectToggle=useRef<HTMLButtonElement>(null);
  const architect=useArchitectConversation(repository.id);
  const switchReader=(open:boolean)=>{
    selectionGeneration.current++;
    scrollIntent.current=undefined;
    userScroll.current={until:0,pointer:false};
    pendingMatch.current=undefined;
    setMessageQuery('');
    onArchitectOpen(open);
  };
  const hideArchitect=()=>{
    switchReader(false);
    requestAnimationFrame(()=>architectToggle.current?.focus({preventScroll:true}));
  };
  const selectionStorage=`gitcerberus.conversationSelection:${repository.id}`;
  const [rememberedSelection]=useState<{key:string;archived:boolean}|undefined>(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem(selectionStorage)||'null');
      return typeof saved?.key==='string' ? saved : undefined;
    } catch { return undefined; }
  });
  const [archived, setArchived] = useState(rememberedSelection?.archived===true);
  const [,setRetryRevision]=useState(0);
  useEffect(()=>{void refreshBlockedAutomations();return subscribeSavedPrompts(()=>setRetryRevision(value=>value+1));},[]);
  const repositoryChats = useAgentChats(active).filter(chat => chat.repositoryId === repository.id);
  const architectId=architect.session;
  const architectChats=repositoryChats.filter(chat=>isInteractiveArchitect(chat,architectId));
  const chats=repositoryChats.filter(chat=>!isInteractiveArchitect(chat,architectId));
  const hiddenThreads=new Set(architectChats.flatMap(chat=>[
    ...(chat.architectSessionKeys||[]),
    ...(chat.session ? [`${chat.session.provider}:${chat.session.sessionId}`] : []),
    ...(chat.originKey ? [chat.originKey] : []),
  ]));
  const listedChats = chats.filter(chat => enabled.includes(chat.profile.provider as Provider) && !chat.originKey && !!chat.archived === archived);
  const activity=useRepositoryActivity(repository.id,revision,active);
  const missingRunChats=[...new Map(activity.runs
    .filter(run=>run.kind==='agent'&&run.automationId!=='conversation'&&run.conversationId&&!chats.some(chat=>chat.id===run.conversationId))
    .slice(0,8).map(run=>[run.conversationId!,run])).values()];
  const missingChatKey=missingRunChats.map(run=>`${run.conversationId}:${run.status}`).join(',');
  useEffect(()=>{
    if(!active)return;
    let stopped=false;
    void (async()=>{
      for(const run of missingRunChats){
        if(stopped)return;
        const saved=await loadSavedAgentConversation(repository.id,run.conversationId!).catch(()=>undefined);
        if(saved||stopped||run.status==='running')continue;
        try{
          const log=await api.readAutomationLog(run.automationId,repository.id,run.runId);
          if(!stopped&&log.conversation?.id===run.conversationId&&log.conversation?.profile){
            restoreAgentConversation(conversationFromLog(log,log.conversation.profile,run.title||'Automation run'));
          }
        }catch{/* Keep the original run link available if its transcript cannot be recovered. */}
      }
    })();
    return()=>{stopped=true;};
  },[active,repository.id,revision,missingChatKey]);
  const scriptRuns=scripts&&!archived?activity.runs.filter(run=>run.kind==='shell'):[];
  const enabledKey = enabled.join(",");
  const [contextMenu,setContextMenu]=useState<{x:number;y:number;chat?:AgentChat;thread?:Thread}>();
  const [menuError,setMenuError]=useState("");
  const [relatedLog,setRelatedLog]=useState<{job:SavedPrompt;run:AutomationLogSummary}>();
  const [cursorNames,setCursorNames]=useState<Record<string,string>>(()=>{try{return JSON.parse(localStorage.getItem('gitcerberus.cursorConversationNames')||'{}')}catch{return {}}});
  const list = peekList(listKey(repository.id, archived, enabled));
  const [threads, setThreads] = useState<Thread[]>(() => list?.threads ?? []);
  const [cursors, setCursors] = useState(() => list?.cursors ?? {});
  const [listError, setListError] = useState(list?.error ?? "");
  const [loading, setLoading] = useState(!list);
  const visible = threads.filter((thread) => enabled.includes(thread.provider)&&!hiddenThreads.has(thread.key)).map(thread=>thread.provider==='cursor' && cursorNames[thread.id]?{...thread,name:cursorNames[thread.id]}:thread);
  const matchingThread=(chat:AgentChat)=>matchingHistoryThread(chat,visible);
  // Automation rows describe runs, not later provider metadata rewrites.
  const runTime=(chat:AgentChat)=>activity.runs.find(run=>run.conversationId===chat.id||!!chat.automationContext&&run.runId===chat.automationContext.runId)?.createdAt;
  const threadRunTimes=new Map<string,number>();
  for(const chat of chats){
    const time=runTime(chat),key=chat.originKey||matchingThread(chat)?.key;
    if(time&&key)threadRunTimes.set(key,Math.max(time,threadRunTimes.get(key)||0));
  }

  const entries: {key:string;time:number;chat?:AgentChat;thread?:Thread;script?:AutomationLogSummary}[] = [
    ...scriptRuns.map(script=>({key:activityKey(script),time:script.createdAt,script})),
    ...listedChats.map(chat=>({key:`app:${chat.id}`,time:runTime(chat)??Math.max(updatedMillis(chat.updatedAt),updatedMillis(matchingThread(chat)?.updatedAt||0)),chat,thread:undefined as Thread|undefined})),
    ...visible.filter(thread=>!listedChats.some(chat=>matchingThread(chat)?.key===thread.key)).map(thread=>({key:thread.key,time:threadRunTimes.get(thread.key)??Math.max(updatedMillis(thread.updatedAt),...chats.filter(chat=>chat.originKey===thread.key).map(chat=>updatedMillis(chat.updatedAt))),chat:undefined as AgentChat|undefined,thread})),
  ].sort((a,b)=>b.time-a.time || a.key.localeCompare(b.key));
  const [selected, setSelected] = useState<string | undefined>(rememberedSelection?.key);
  const [selectionExplicit, setSelectionExplicit] = useState(!!rememberedSelection);
  const [selectedRunContext,setSelectedRunContext]=useState<string>();
  const chooseConversation = (key:string,run?:AutomationLogSummary) => { if(architectOpen)switchReader(false); selectionGeneration.current++; if(key!==selected){scrollIntent.current=undefined;userScroll.current={until:0,pointer:false};}setSelectionExplicit(true); setSelected(key);setSelectedRunContext(run?activityKey(run):undefined); };
  const copyConversationText=async()=>{
    const target=contextMenu;if(!target)throw new Error('No conversation selected.');
    const available=target.thread?(await completeMessages(repository.id,target.thread,()=>false)).messages:undefined;
    const text=(target.chat?.messages||available||[]).map(message=>`${message.role}: ${message.text}`).join('\n\n');
    if(!text)throw new Error('No conversation messages are available to copy.');
    return text;
  };
  const menuAction=async(action:'rename'|'archive'|'copy'|'share'|'retry')=>{
    const target=contextMenu;if(!target)return;const chat=target.chat,thread=target.thread;const title=chat?.name||thread?.name||thread?.preview||'Untitled conversation';
    try {
      if(action==='retry'){if(!chat)throw new Error('No conversation selected.');await retryConversationAction(chat.id);}
      else if(action==='rename'){const name=window.prompt('Conversation name',title)?.trim();if(!name)return;if(chat)renameAgentChat(chat.id,name);else if(thread?.provider==='codex'){await api.codexUpdateThread(repository.id,thread.id,'rename',name);await refreshThreadList(repository.id,archived,enabled,thread.provider,true);}else if(thread){const next={...cursorNames,[thread.id]:name};setCursorNames(next);localStorage.setItem('gitcerberus.cursorConversationNames',JSON.stringify(next));}}
      else if(action==='archive'){if(chat)archiveAgentChat(chat.id,!chat.archived);else if(thread?.provider==='codex'){await api.codexUpdateThread(repository.id,thread.id,archived?'unarchive':'archive');await refreshThreadList(repository.id,archived,enabled,thread.provider,true);}else if(thread){await api.cursorArchiveThread(repository.id,thread.id,!archived);await refreshThreadList(repository.id,archived,enabled,thread.provider,true);}}
      else {const available=thread ? (await completeMessages(repository.id,thread,()=>false)).messages : undefined;const transcript=(chat?.messages||available||[]).map(message=>`${message.role}: ${message.text}`).join('\n\n');if(!transcript)throw new Error('No conversation messages are available to copy.');if(action==='share' && navigator.share)await navigator.share({title,text:transcript});else await navigator.clipboard.writeText(transcript);}
      setMenuError('');
    }catch(error){setMenuError(String(error));}
  };
  const latestKey = entries[0]?.key;
  const knownSelection=entries.some(entry=>entry.key===selected);
  const previousSelection=useRef<{key:string;archived:boolean}>();
  useEffect(()=>{
    if(knownSelection&&selected){
      const selection={key:selected,archived};
      previousSelection.current=selection;
      try { localStorage.setItem(selectionStorage,JSON.stringify(selection)); } catch { /* Keep the current selection. */ }
    }else if(selected&&selected!=='new'&&previousSelection.current?.key===selected){
      setSelected(entries[0]?.key);
    }
  },[knownSelection,selected,archived,latestKey,selectionStorage]);
  const selectedScript=architectOpen?undefined:scriptRuns.find(run=>activityKey(run)===selected);
  const directAppChat = listedChats.find(chat => `app:${chat.id}` === selected);
  const selectedThread = architectOpen || selected === "new" || selectedScript ? undefined : directAppChat ? matchingThread(directAppChat) : visible.find((thread) => thread.key === selected) ?? visible[0];
  const selectedKey = selectedThread?.key;
  const viewKey=`${architectOpen?`architect:${architectId}`:selected||selectedKey||''}:${archived}:${enabledKey}`;
  const currentView=useRef(viewKey);currentView.current=viewKey;
  const saveMessagePrompt=(message:CodexMessage)=>window.dispatchEvent(new CustomEvent('new-automation-from-prompt',{detail:{repositoryId:repository.id,provider:(appChat?.profile.provider||selectedThread?.provider||'codex') as Provider,prompt:message.text}}));
  const linkedChat = selectedKey ? chats.find(chat => chat.originKey === selectedKey) : undefined;
  const normalChat = directAppChat || linkedChat;
  const architectChat=architectChats.find(chat=>chat.id===architectId);
  const appChat = architectOpen ? architectChat : normalChat;
  const cursorConversationId = architectOpen ? (architectChat?.profile.provider==='cursor'?architectChat.session?.sessionId:undefined) : selected === "new" ? undefined : selectedThread?.provider === "cursor" ? selectedThread.id : directAppChat?.profile.provider === "cursor" ? directAppChat.session?.sessionId : undefined;
  useEffect(() => { onCursorConversation(cursorConversationId); }, [cursorConversationId, onCursorConversation]);
  const scrollKey=conversationScrollKey(repository.id,architectOpen?`architect:${architectId}`:appChat?.originKey||(appChat?`app:${appChat.id}`:selectedKey||''));
  const restoredScrollKey=useRef<string>();
  const sentConversation=useRef<string>();
  const selectSentArchitect=(key:string)=>{
    const id=key.replace(/^app:/,'');
    sentConversation.current=id;
    scrollIntent.current={kind:'latest'};
    followLatest.current=true;
    userScroll.current={until:0,pointer:false};
    setMessageQuery('');
    architect.select(id);
    const generation=selectionGeneration.current;
    cancelAnimationFrame(sentFrame.current||0);
    sentFrame.current=requestAnimationFrame(()=>{
      if(generation===selectionGeneration.current&&followLatest.current&&messagePane.current)messagePane.current.scrollTop=messagePane.current.scrollHeight;
    });
  };
  const [loadedMessagesKey,setLoadedMessagesKey]=useState<string>();
  const cached = selectedKey ? peekMessages(messageKey(repository.id, selectedKey)) : undefined;
  const [messages, setMessages] = useState<CodexMessage[]>(() => cached?.messages ?? []);
  const [messageCursor, setMessageCursor] = useState<string | null | undefined>(() => cached?.nextCursor);
  const [reading, setReading] = useState(() => !!selectedKey && !cached);
  const [readError, setReadError] = useState("");
  const threadPane=useRef<HTMLDivElement>(null);
  const messagePane = useRef<HTMLDivElement>(null);
  const contentPane=useRef<HTMLDivElement>(null);
  const userScroll=useRef({until:0,pointer:false});
  const followLatest=useRef(true);
  const sentFrame=useRef<number>();
  const selectionGeneration=useRef(0);
  useEffect(()=>()=>cancelAnimationFrame(sentFrame.current||0),[]);
  const scrollIntent = useRef<{ kind: "latest" } | { kind: "older"; height: number; top: number } | undefined>({ kind: "latest" });
  const [messageQuery,setMessageQuery] = useState('');
  const [repoHits,setRepoHits]=useState<ConversationHit[]>([]);
  const repoSearch=useRef({query:'',index:-1});
  const pendingMatch=useRef<{key:string;id?:string;occurrence:number}>();
  const selectSentConversation=(key:string)=>{
    followLatest.current=true;userScroll.current={until:0,pointer:false};scrollIntent.current={kind:'latest'};
    pendingMatch.current=undefined;setMessageQuery('');chooseConversation(key);sentConversation.current=key;scrollIntent.current={kind:'latest'};
    // Sending is an explicit request to show the new turn, even when the same
    // conversation remains selected and React otherwise reuses its scroll state.
    const generation=selectionGeneration.current;
    cancelAnimationFrame(sentFrame.current||0);sentFrame.current=requestAnimationFrame(()=>{const pane=messagePane.current;if(!pane||generation!==selectionGeneration.current||!followLatest.current)return;pane.scrollTop=pane.scrollHeight;if(scrollIntent.current?.kind==='latest')scrollIntent.current=undefined;});
  };
  const [matchIndex,setMatchIndex] = useState(0);
  const [reviewEdits,setReviewEdits] = useState<FileEdit[]>();
  const [navigationBusy,setNavigationBusy] = useState(false);
  useEffect(()=>setNavigationBusy(false),[viewKey]);
  const searchInput = useRef<HTMLInputElement>(null);
  const loadedProviderMessages=!architectOpen&&loadedMessagesKey===selectedKey?messages:[];
  const providerMessages=appChat?loadedProviderMessages.map(message=>message.role==='user'?{...message,text:authoredPromptText(message.text,appChat.messages)}:message):loadedProviderMessages;
  const displayedMessages=conversationMessages(appChat,providerMessages);
  const conversationRunning=appChat?appChat.running||displayedMessages===providerMessages&&updatedMillis(selectedThread?.updatedAt||0)>appChat.updatedAt&&!!selectedThread?.working:!!selectedThread?.working;
  const foldedMessages=foldIntermediateMessages(displayedMessages);
  const renderedMessages=conversationRunning?checkpointMessages(foldedMessages):foldedMessages;
  const continuedOutside=!!appChat && !!selectedThread && !appChat.running && updatedMillis(selectedThread.updatedAt)>appChat.updatedAt
    && providerMessages.filter(message=>message.role==='user').at(-1)?.text!==appChat.messages.filter(message=>message.role==='user').at(-1)?.text;
  const matchedMessages = textMatches(renderedMessages,messageQuery);
  const searchView=useRef({query:'',key:viewKey,initialized:false});
  const jumpToMessage = (id:string, occurrence?:number) => {
    const pane=messagePane.current; if(!pane)return;
    followLatest.current=false;if(!architectOpen)setSelectionExplicit(true);searchView.current.initialized=true;
    const article=[...pane.querySelectorAll<HTMLElement>('[data-message-id]')].find(node=>node.dataset.messageId===id);
    for(let node:HTMLElement|null|undefined=article;node;node=node.parentElement)if(node instanceof HTMLDetailsElement)node.open=true;
    const node=occurrence===undefined ? article : article?.querySelectorAll<HTMLElement>('mark')[occurrence] || article;
    pane.querySelectorAll('.current-search-match').forEach(node=>node.classList.remove('current-search-match'));
    if(occurrence!==undefined)node?.classList.add('current-search-match');
    if(node) { const scale=pane.getBoundingClientRect().height/pane.offsetHeight || 1; pane.scrollTop+=(node.getBoundingClientRect().top-pane.getBoundingClientRect().top)/scale; }
  };
  const searchJump = (delta:number) => { if(!matchedMessages.length)return; const next=(matchIndex+delta+matchedMessages.length)%matchedMessages.length;setMatchIndex(next);pendingMatch.current=undefined;jumpToMessage(matchedMessages[next].id,matchedMessages[next].occurrence); };
  useEffect(()=>{
    if(searchView.current.query!==messageQuery||searchView.current.key!==viewKey)searchView.current={query:messageQuery,key:viewKey,initialized:false};
    if(!messageQuery.trim())return;
    const pending=pendingMatch.current;
    if(pending&&pending.key===selected){
      const index=matchedMessages.findIndex(match=>match.id===pending.id&&match.occurrence===pending.occurrence);
      if(index<0)return;
      setMatchIndex(index);const frame=requestAnimationFrame(()=>{jumpToMessage(pending.id!,pending.occurrence);pendingMatch.current=undefined;});
      return()=>cancelAnimationFrame(frame);
    }
    if(searchView.current.initialized)return;
    setMatchIndex(0);if(matchedMessages[0]){const first=matchedMessages[0],frame=requestAnimationFrame(()=>jumpToMessage(first.id,0));return()=>cancelAnimationFrame(frame);}
  },[messageQuery,selected,viewKey,displayedMessages,matchedMessages.length]);
  useEffect(()=>{
    if(!messageQuery.trim() || !selectedThread || !messageCursor)return;
    let cancelled=false;setNavigationBusy(true);
    void completeMessages(repository.id,selectedThread,()=>cancelled).catch(error=>{if(!cancelled)setReadError(String(error));}).finally(()=>{if(!cancelled)setNavigationBusy(false);});
    return ()=>{cancelled=true;setNavigationBusy(false);};
  },[messageQuery,selectedKey]);
  const navigate = async (command:ShortcutCommand) => {
    const pane=messagePane.current;if(!pane || navigationBusy)return;
    if(!architectOpen)setSelectionExplicit(true);const key=currentView.current;const valid=()=>pane.isConnected&&key===currentView.current;
    if(command==='message.first') {
      followLatest.current=false;
      if(selectedThread && messageCursor) { setNavigationBusy(true);try { await completeMessages(repository.id,selectedThread,()=>!valid()); } catch(error){if(valid())setReadError(String(error));}finally{if(valid())setNavigationBusy(false);} }
      requestAnimationFrame(()=>{if(valid())pane.scrollTop=0;});return;
    }
    if(command==='message.last'){followLatest.current=true;userScroll.current={until:0,pointer:false};pane.scrollTop=pane.scrollHeight;return;}
    const nodes=[...pane.querySelectorAll<HTMLElement>('[data-message-id]')];
    const top=pane.getBoundingClientRect().top;
    const node=command==='message.previous' ? nodes.reverse().find(node=>node.getBoundingClientRect().top<top-3) : nodes.find(node=>node.getBoundingClientRect().top>top+3);
    if(node)jumpToMessage(node.dataset.messageId!);
    else if(command==='message.previous' && selectedThread && messageCursor) { await moreMessages(); requestAnimationFrame(()=>{if(!valid())return;const previous=[...pane.querySelectorAll<HTMLElement>('[data-message-id]')].reverse().find(node=>node.getBoundingClientRect().top<pane.getBoundingClientRect().top-3);if(previous)jumpToMessage(previous.dataset.messageId!);}); }
  };
  useEffect(()=>{
    const key=(event:KeyboardEvent)=>{
      if(!messagePane.current?.getClientRects().length || event.defaultPrevented || document.querySelector('[role=dialog], [role=listbox]'))return;
      if(matchesShortcut(event,'search.conversations')){event.preventDefault();document.querySelector<HTMLInputElement>('[aria-label="Search project conversations"]')?.focus();return;}
      if(matchesShortcut(event,'search.messages')){event.preventDefault();searchInput.current?.focus();return;}
      for(const command of ['message.first','message.last','message.previous','message.next'] as const)if(matchesShortcut(event,command)){event.preventDefault();void navigate(command);return;}
    };
    document.addEventListener('keydown',key,true);return()=>document.removeEventListener('keydown',key,true);
  });
  const globalMatches=(hits:ConversationHit[])=>hits.flatMap(hit=>(hit.matches.length ? hit.matches : [{id:undefined,occurrence:0}]).map(match=>({hit,...match})));
  const selectRepoMatch=(hits:ConversationHit[],index:number,query:string)=>{
    const match=globalMatches(hits)[index];if(!match)return;
    repoSearch.current.index=index;pendingMatch.current={key:match.hit.key,id:match.id,occurrence:match.occurrence};
    setArchived(match.hit.archived);chooseConversation(match.hit.key);setMessageQuery(query);
    if(match.hit.key===selected && match.id){setMatchIndex(index-globalMatches(hits).findIndex(item=>item.hit.key===match.hit.key));requestAnimationFrame(()=>jumpToMessage(match.id!,match.occurrence));}
  };
  const receiveRepoHits=(query:string,hits:ConversationHit[])=>{
    if(repoSearch.current.query!==query){repoSearch.current={query,index:-1};pendingMatch.current=undefined;setMessageQuery(query);}
    setRepoHits(hits);if(hits.length && repoSearch.current.index<0)selectRepoMatch(hits,0,query);
  };
  const navigateRepoMatch=(delta:number)=>{const count=globalMatches(repoHits).length;if(count)selectRepoMatch(repoHits,(repoSearch.current.index+delta+count)%count,repoSearch.current.query);};
  const lastRepo = useRef(repository.id);
  const scope = `${repository.id}:${archived}:${enabledKey}`;
  const listScope = useRef(scope);
  listScope.current = scope;
  const [seenScope, setSeenScope] = useState(scope);
  if (scope !== seenScope) {
    setSeenScope(scope);
    lastRepo.current = repository.id;
    const next = peekList(listKey(repository.id, archived, enabled));
    const first = selected === 'new' || selected?.startsWith('app:') || selected?.startsWith('script:') ? selected : next?.threads.find(thread => thread.key === selected)?.key || next?.threads[0]?.key;
    const cachedNext = first ? peekMessages(messageKey(repository.id, first)) : undefined;
    setThreads(next?.threads ?? []); setCursors(next?.cursors ?? {}); setListError(next?.error ?? ""); setLoading(!next);
    setSelected(first);
    setMessages(cachedNext?.messages ?? []); setMessageCursor(cachedNext?.nextCursor);
    setReading(!!first && !cachedNext); setReadError("");
    setLoadedMessagesKey(cachedNext?first:undefined);
  }

  function showCached(threadKey: string) {
    const next = peekMessages(messageKey(repository.id, threadKey));
    if (!next) return false;
    setLoadedMessagesKey(threadKey);
    setMessages(next.messages); setMessageCursor(next.nextCursor); setReading(false); setReadError("");
    return true;
  }

  useEffect(() => active ? retainThreadList(listKey(repository.id, archived, enabled)) : undefined, [repository.id, archived, enabledKey, active]);

  useEffect(() => active?subscribe(() => {
    const next = peekList(listKey(repository.id, archived, enabled));
    if (next) { setThreads(next.threads); setCursors(next.cursors); setListError(next.error); setLoading(false); }
    if (selectedKey) showCached(selectedKey);
  }):undefined, [repository.id, archived, enabledKey, selectedKey,active]);

  useEffect(() => {
    const next = peekList(listKey(repository.id, archived, enabled));
    const repoChanged = lastRepo.current !== repository.id;
    lastRepo.current = repository.id;
    setThreads(next?.threads ?? []); setCursors(next?.cursors ?? {}); setListError(next?.error ?? ""); setLoading(!next);
    const nextSelected = selected || (repoChanged ? next?.threads[0]?.key : selectedKey) || next?.threads[0]?.key;
    if (nextSelected !== selected) setSelected(nextSelected);
    if (nextSelected && showCached(nextSelected)) { /* cached paint */ }
    else {
      setLoadedMessagesKey(undefined);
      setMessages([]); setMessageCursor(undefined); setReading(!!nextSelected); setReadError("");
    }
    void refreshThreadList(repository.id, archived, enabled).catch((error) => setListError(String(error)));
  }, [repository.id, archived, enabledKey]);

  useEffect(() => {
    if (!revision) return;
    void refreshThreadList(repository.id, archived, enabled).then((list) => {
      const thread = list.threads.find((item) => item.key === selectedKey) ?? list.threads[0];
      if (thread) return refreshMessages(repository.id, thread, true);
    }).catch((error) => setListError(String(error)));
  }, [revision]);

  useEffect(() => {
    if (!selectionExplicit && latestKey) setSelected(latestKey);
  }, [latestKey, selectionExplicit]);

  useEffect(() => {
    if (!selectedThread) return;
    let live = true;
    if (!showCached(selectedThread.key)) {
      setLoadedMessagesKey(undefined);
      setMessages([]); setMessageCursor(undefined); setReading(true); setReadError("");
    }
    const position=savedConversationScroll(scrollKey);
    const cancelled=()=>!live||restoredScrollKey.current===scrollKey||
      !!peekMessages(messageKey(repository.id,selectedThread.key))?.messages.some(message=>message.id===position?.anchor);
    void (async()=>{
      try {
        const page=await refreshMessages(repository.id, selectedThread);
        if(position?.anchor&&page.nextCursor&&!cancelled())await completeMessages(repository.id,selectedThread,cancelled);
        if(live)showCached(selectedThread.key);
      }catch(error){if(live){setReadError(String(error));setReading(false);}}
    })();
    return () => { live = false; };
  }, [repository.id, selectedThread?.key, selectedThread?.updatedAt, scrollKey]);

  useEffect(() => {
    const revalidate = () => { if(!messagePane.current?.getClientRects().length||document.hidden)return;void refreshThreadList(repository.id, archived, enabled).catch(() => {}); };
    window.addEventListener("focus", revalidate);
    window.addEventListener("projects-page-visible",revalidate);
    const timer = window.setInterval(revalidate, 20000);
    return () => { window.removeEventListener("focus", revalidate);window.removeEventListener("projects-page-visible",revalidate); window.clearInterval(timer); };
  }, [repository.id, archived, enabledKey]);

  const cursorWorking = threads.some((thread) => thread.provider === "cursor" && thread.working);
  useEffect(() => {
    if (!cursorWorking) return;
    const timer = window.setInterval(() => {
      if(!messagePane.current?.getClientRects().length||document.hidden)return;
      void refreshThreadList(repository.id, archived, enabled, "cursor").then((list) => {
        const open = list.threads.find((item) => item.key === selectedKey);
        if (open?.working) return refreshMessages(repository.id, open, true);
      }).catch(() => {});
    }, 3000);
    return () => window.clearInterval(timer);
  }, [repository.id, archived, enabledKey, selectedKey, cursorWorking]);

  useLayoutEffect(() => {
    const pane = messagePane.current,intent=scrollIntent.current;
    if (!pane) { restoredScrollKey.current=undefined; return; }
    if (!active || !pane.clientHeight || (!appChat && selectedKey && loadedMessagesKey!==selectedKey && !readError)) return;
    if (restoredScrollKey.current!==scrollKey) {
      const position=savedConversationScroll(scrollKey);
      const sent=!!sentConversation.current&&(architectOpen ? sentConversation.current===architectId : sentConversation.current===selected||sentConversation.current===selectedKey);
      if(!sent&&position?.anchor&&selectedThread&&messageCursor&&!readError&&
        !renderedMessages.some(message=>message.id===position.anchor)&&
        !loadedProviderMessages.some(message=>message.id===position.anchor))return;
      followLatest.current=restoreConversationScroll(pane,sent?undefined:position);
      restoredScrollKey.current=scrollKey;
      scrollIntent.current=undefined;
      sentConversation.current=undefined;
      return;
    }
    sentConversation.current=undefined;
    if (intent?.kind === "older") {
      pane.scrollTop = intent.top + pane.scrollHeight - intent.height;
      followLatest.current=pane.scrollHeight-pane.scrollTop-pane.clientHeight<=4;
      scrollIntent.current = undefined;
      return;
    }
    if(!intent&&!followLatest.current)return;
    if (!architectOpen && reading && !renderedMessages.length) return;
    followLatest.current=true;
    const align = () => {if(followLatest.current)pane.scrollTop=pane.scrollHeight;};
    align();
    const frame = requestAnimationFrame(align);
    scrollIntent.current = undefined;
    return () => cancelAnimationFrame(frame);
  }, [messages,appChat?.messages,reading,selectedKey,selected,active,conversationRunning,loadedMessagesKey,scrollKey,messageCursor,readError,architectOpen]);
  useEffect(()=>{
    const pane=messagePane.current;if(!pane||!active)return;
    const observer=new ResizeObserver(()=>{if(restoredScrollKey.current===scrollKey&&followLatest.current&&!scrollIntent.current)pane.scrollTop=pane.scrollHeight;});
    const release=()=>{userScroll.current.pointer=false;};
    observer.observe(pane);if(contentPane.current)observer.observe(contentPane.current);
    window.addEventListener('pointerup',release);window.addEventListener('pointercancel',release);
    return()=>{observer.disconnect();release();window.removeEventListener('pointerup',release);window.removeEventListener('pointercancel',release);};
  },[active,selected,scrollKey]);

  useEffect(() => {
    const cycle = (event: Event) => {
      if(!messagePane.current?.getClientRects().length)return;
      const keys = ['new', ...listedChats.map(chat => `app:${chat.id}`), ...visible.map(thread => thread.key)];
      const index = Math.max(0, keys.indexOf(selected || selectedKey || 'new'));
      const delta = (event as CustomEvent<number>).detail;
      chooseConversation(keys[(index + delta + keys.length) % keys.length]);
    };
    window.addEventListener('conversation-cycle', cycle);
    return () => window.removeEventListener('conversation-cycle', cycle);
  }, [selected, selectedKey, chats.map(chat => chat.id).join(','), visible.map(thread => thread.key).join(',')]);
  useEffect(()=>{
    const list=threadPane.current,item=list?.querySelector<HTMLElement>('.active');if(!list||!item||!list.offsetHeight)return;
    const bounds=list.getBoundingClientRect(),row=item.getBoundingClientRect(),scale=bounds.height/list.offsetHeight||1;
    if(row.top<bounds.top)list.scrollTop+=(row.top-bounds.top)/scale;
    else if(row.bottom>bounds.bottom)list.scrollTop+=(row.bottom-bounds.bottom)/scale;
  },[selected]);
  async function moreMessages() {
    if (!selectedThread || reading) return;
    followLatest.current=false;
    const key=currentView.current;const valid=()=>key===currentView.current&&!!messagePane.current?.isConnected;
    const previous = { kind: "older" as const, height: messagePane.current?.scrollHeight ?? 0, top: messagePane.current?.scrollTop ?? 0 };
    setReading(true); setReadError("");
    try {
      const next = await loadOlderMessages(repository.id, selectedThread, messageCursor);
      if(!valid())return;
      scrollIntent.current = previous;
      setMessages(next.messages); setMessageCursor(next.nextCursor);
    } catch (error) { if(valid())setReadError(String(error)); }
    finally { if(valid())setReading(false); }
  }

  async function more(provider: Provider) {
    const key = listScope.current;
    setLoading(true);
    try {
      const next = await loadOlderThreads(repository.id, archived, enabled, provider, cursors[provider]);
      if (key !== listScope.current) return;
      setThreads(next.threads); setCursors(next.cursors);
    } catch (error) {
      if (key === listScope.current) setListError(`${providerName(provider)}: ${String(error)}`);
    } finally {
      if (key === listScope.current) setLoading(false);
    }
  }

  const relatedRun=architectOpen?undefined:selectedScript||(appChat&&(activity.runs.find(run=>activityKey(run)===selectedRunContext&&(run.conversationId===appChat.id||run.runId===appChat.automationContext?.runId))||activity.runs.find(run=>run.conversationId===appChat.id||!!appChat.automationContext&&run.runId===appChat.automationContext.runId)));
  const selectRun=(run:AutomationLogSummary)=>{
    if(run.kind==='shell'){if(!scripts){setMenuError('Enable Script to open this run.');return;}setArchived(false);chooseConversation(activityKey(run));return;}
    const chat=chats.find(chat=>chat.id===run.conversationId||chat.automationContext?.runId===run.runId);
    if(chat&&enabled.includes(chat.profile.provider as Provider)){setArchived(!!chat.archived);chooseConversation(chat.originKey||`app:${chat.id}`,run);}
    else if(run.automationId==='conversation')setMenuError('Enable the related agent provider to open its conversation.');
    else void api.readAutomationLog(run.automationId,run.repositoryId,run.runId).then(log=>{
      const known=savedPrompts().find(job=>job.id===run.automationId);
      const job:SavedPrompt={id:run.automationId,repositoryId:run.repositoryId,provider:'codex',threadId:'',title:run.title||'Automation run',prompt:log.command,trigger:'manual',minutes:5,enabled:false,nextAt:0,editor:'vscode',kind:run.kind==='agent'?'prompt':run.kind,...known};
      setRelatedLog({job:{...job,prompt:log.command,title:run.title||job.title},run});setMenuError('');
    }).catch(error=>setMenuError(String(error)));
  };
  const showComposer=active&&!architectOpen&&!archived&&!selectedScript&&enabled.includes('codex')&&
    (selected==='new'||appChat?.profile.provider==='codex'||!appChat&&selectedThread?.provider==='codex');
  const copilotIdentity=appChat?.profile.provider==='copilot'&&!appChat.profile.disconnected
    ? appChat.profile.id
    : !appChat&&selectedThread?.provider==='copilot'&&repository.identity?.connected!==false&&!repository.identity?.azureOrganization
      ? repository.identity?.id : undefined;
  return <>
    {activity.error&&<p className="config-error" role="status">Automation history unavailable: {activity.error}</p>}
    {listError && <details className="config-error provider-errors"><summary>A configured provider is unavailable · retry or adjust its setup</summary><p role="alert">{listError}</p></details>}
    {menuError && <p className="config-error" role="alert">{menuError}</p>}
    <div className="codex-conversations">
      <div ref={threadPane} className="codex-thread-list" aria-label="Conversations" aria-busy={loading}><ConversationSearch repositoryId={repository.id} enabled={enabled} chats={chats} hiddenThreads={hiddenThreads} onResults={receiveRepoHits} onNavigate={navigateRepoMatch} />
        <div className="conversation-list-tools"><button type="button" aria-label="New Codex conversation" title="New Codex conversation" onClick={()=>{onEnableCodex();setArchived(false);chooseConversation('new');}}><SquarePen size={16}/></button>{!architectOpen&&appChat&&canRetryConversation(appChat.id)&&<button type="button" onClick={()=>{void retryConversationAction(appChat.id).catch(error=>setMenuError(String(error)));}}>{(()=>{const log=blockedConversationRun(appChat.id);return log&&canResumeInterruptedAutomation(log)?'Resume interrupted action':'Retry blocked action';})()}</button>}<label className="codex-archive"><input type="checkbox" checked={archived} onChange={event => setArchived(event.target.checked)} />Archived</label></div>
        {entries.map(entry=>entry.script ? <button type="button" key={entry.key} className={`provider-script ${!architectOpen&&selected===entry.key?'active':''}`} aria-pressed={!architectOpen&&selected===entry.key} onClick={()=>chooseConversation(entry.key)}><span className="conversation-provider-mark"><SquareTerminal size={14}/></span><b>{entry.script.title||'Script automation'}{entry.script.branch?' · '+entry.script.branch:entry.script.commitSha?' · '+entry.script.commitSha.slice(0,8):''}</b><ActivityTime timestamp={entry.time}/>{entry.script.status==='running'&&<LoaderCircle className="conversation-working" size={13} aria-label="Script running"/>}</button> : entry.chat ? <button type="button" key={entry.key} className={`${repoHits.some(hit=>hit.key===entry.key) ? 'search-hit' : ''} provider-${entry.chat.profile.provider} ${!architectOpen&&normalChat?.id === entry.chat.id ? 'active' : ''}`} aria-pressed={!architectOpen&&normalChat?.id === entry.chat.id} title={`${entry.chat.profile.provider} · ${entry.chat.profile.label} · ${new Date(entry.time).toLocaleString()} · ${entry.chat.status}`} onClick={() => chooseConversation(entry.key)} onContextMenu={event=>{event.preventDefault();setContextMenu({x:event.clientX,y:event.clientY,chat:entry.chat});}}><span className="conversation-provider-mark">{providerIcon[entry.chat.profile.provider as Provider] || <Bot/>}</span><b>{entry.chat.name}</b><ActivityTime timestamp={entry.time}/>{(entry.chat.running || matchingThread(entry.chat)?.working) && <LoaderCircle className="conversation-working" size={13} aria-label="Agent working" />}</button> : entry.thread && <button type="button" key={entry.key} className={`${repoHits.some(hit=>hit.key===entry.key) ? 'search-hit' : ''} provider-${entry.thread.provider} ${selectedKey === entry.key ? 'active' : ''}`} aria-pressed={selectedKey === entry.key} onClick={() => chooseConversation(entry.key)} onContextMenu={event=>{event.preventDefault();setContextMenu({x:event.clientX,y:event.clientY,thread:entry.thread});}}><span className="conversation-provider-mark">{providerIcon[entry.thread.provider]}</span><b title={`${providerName(entry.thread.provider)} · ${new Date(updatedMillis(entry.thread.updatedAt)).toLocaleString()}${entry.thread.gitInfo?.branch ? ` · ${entry.thread.gitInfo.branch}` : ''}${entry.thread.provider === "copilot" || entry.thread.provider === "claude" ? " · Live activity unavailable" : ""}
${entry.thread.name || entry.thread.preview}`}>{entry.thread.name || entry.thread.preview || "Untitled conversation"}</b><ActivityTime timestamp={entry.time}/>{(entry.thread.working || chats.some(chat=>chat.originKey===entry.key && chat.running)) && <LoaderCircle className="conversation-working" size={13} aria-label="Agent working" />}</button>)}
        {loading && <p className="panel-copy" role="status">Loading conversations…</p>}
        {!loading && !listError && !entries.length && <p className="panel-copy">No {archived ? "archived conversations" : "agent or script activity"} found for this directory.</p>}
        {providers.filter((provider) => cursors[provider] && enabled.includes(provider)).map((provider) => <button key={provider} type="button" disabled={loading} onClick={() => more(provider)}>Load older {providerName(provider)} conversations</button>)}
      </div>
      <div className={`chat-message-column${architectOpen?' architect-reader':''}`} id="agent-conversation-reader">{architectOpen&&<div className="architect-reader-header"><strong>Architect</strong><ArchitectSettings role={architect.role} onSave={architect.saveRole} canReset={!!architectChat&&!architectChat.running} onReset={()=>architect.select('')}/><button type="button" className="architect-toggle" onClick={hideArchitect} aria-expanded={true} aria-controls="agent-conversation-reader" aria-label="Hide architect" title="Hide architect"><ChevronsRight size={19}/></button></div>}{relatedRun&&<HandoffTrail run={relatedRun} runs={activity.runs} onSelect={selectRun}/>} {selectedScript?<ScriptRun key={activityKey(selectedScript)} run={selectedScript} active={active}/>:<><div className="message-search"><input ref={searchInput} type="search" aria-label="Search this conversation" placeholder="Find in chat · Ctrl+Shift+F" value={messageQuery} onChange={event=>{pendingMatch.current=undefined;setMessageQuery(event.target.value);}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();searchJump(event.shiftKey ? -1 : 1);}}}/>{messageQuery && <><span role="status">{navigationBusy ? 'Searching…' : `${matchedMessages.length ? matchIndex+1 : 0}/${matchedMessages.length} matches`}</span><button title="Previous match · Shift+Enter" aria-label="Previous search match" onClick={()=>searchJump(-1)}>↑</button><button title="Next match · Enter" aria-label="Next search match" onClick={()=>searchJump(1)}>↓</button></>}{active&&copilotIdentity&&<CopilotConversationUsage key={copilotIdentity} identityId={copilotIdentity} assigned={!appChat}/>}
      {active&&!architectOpen&&!showComposer&&appChat?.profile.subscription&&!appChat.profile.disconnected&&<StoredChatgptConversationUsage accountId={appChat.profile.id}/>}</div><div className="message-display"><div ref={messagePane} onWheel={event=>{if(!architectOpen)setSelectionExplicit(true);userScroll.current.until=performance.now()+800;if(event.deltaY<0){followLatest.current=false;scrollIntent.current=undefined;}}} onPointerDown={()=>{if(!architectOpen)setSelectionExplicit(true);userScroll.current.pointer=true;}} onTouchMove={()=>{if(!architectOpen)setSelectionExplicit(true);userScroll.current.until=performance.now()+800;followLatest.current=false;scrollIntent.current=undefined;}} onKeyDown={event=>{if(!event.defaultPrevented&&['ArrowUp','ArrowDown','PageUp','PageDown','Home','End',' '].includes(event.key)){userScroll.current.until=performance.now()+800;if(['ArrowUp','PageUp','Home'].includes(event.key)){followLatest.current=false;scrollIntent.current=undefined;}}}} onScroll={event=>{const pane=event.currentTarget;if(pane.scrollHeight-pane.scrollTop-pane.clientHeight<=4){followLatest.current=true;userScroll.current.until=0;}else if(userScroll.current.pointer||performance.now()<userScroll.current.until){followLatest.current=false;scrollIntent.current=undefined;}if(restoredScrollKey.current===scrollKey&&(appChat||selectedKey))saveConversationScroll(scrollKey,pane,followLatest.current);}} className="codex-messages" aria-label={architectOpen?"Architect conversation":"Conversation messages"} aria-busy={!architectOpen&&reading}><div ref={contentPane} className="conversation-content">
        {appChat ? <>{!architectOpen&&readError && <p className="config-error" role="alert">{readError}</p>}{renderedMessages.map((message,index) => <ConversationMessage repositoryId={repository.id} key={message.id} message={message} query={messageQuery} onReview={setReviewEdits} formatCursor={false} finished={!appChat.running || index < renderedMessages.length-1} onSavePrompt={()=>saveMessagePrompt(message)} />)}<p className="chat-status" role="status">{continuedOutside ? 'Continued outside this app · history is available here' : appChat.status}</p></> : architectOpen ? <p className="panel-copy">Ask the Architect about this project.</p> : selected === 'new' || !selectedThread ? <p className="panel-copy">Choose a conversation, or start a new Codex conversation.</p> : <>
        {messageCursor && <button type="button" disabled={reading} onClick={moreMessages}>Load older messages</button>}
        {reading && <p className="panel-copy" role="status">Loading messages…</p>}
        {readError && <p className="config-error" role="alert">{readError}</p>}
        {!selectedThread && <p className="panel-copy">Choose a conversation from the list.</p>}
        {selectedThread && !reading && !readError && !messages.length && <p className="panel-copy">No stored user or assistant messages in this conversation.</p>}
        {renderedMessages.map((message, index) => <ConversationMessage repositoryId={repository.id} key={`${message.id}-${index}`} message={message} query={messageQuery} onReview={setReviewEdits} formatCursor={!!selected?.startsWith("cursor:")} finished={!selectedThread.working || index < renderedMessages.length - 1} onSavePrompt={()=>saveMessagePrompt(message)} />)}
        {selectedThread.working && <p className={`chat-status provider-${selectedThread.provider}`} role="status"><LoaderCircle className="conversation-working" size={13} aria-label="Agent working" /> Working</p>}
        </>}
      </div></div><div className="conversation-navigation" aria-label="Conversation navigation">{([['message.first',ArrowUpToLine],['message.previous',ChevronUp],['message.next',ChevronDown],['message.last',ArrowDownToLine]] as const).map(([command,Icon])=><button key={command} disabled={navigationBusy} aria-label={shortcuts[command].description} title={`${shortcuts[command].description} · ${shortcuts[command].label}`} onClick={()=>void navigate(command)}><Icon size={16}/><kbd>{shortcuts[command].label}</kbd></button>)}</div></div></>}{active&&architectOpen&&<ArchitectComposer accountKey={repositoryAccountKey(repository)} repositoryId={repository.id} chatId={architectChat?.id} context={architectChat?.messages||[]} initialInstruction={architect.role} onSetup={onSetup} onSelect={selectSentArchitect}/>}
      {showComposer&&<AgentComposer accountKey={repositoryAccountKey(repository)} repositoryId={repository.id} chatId={appChat?.id} conversationKey={selectedKey} context={appChat?.messages||messages} contextReady={!reading&&!readError} imported={!appChat&&!!selectedThread} onSelect={selectSentConversation} onSetup={onSetup} onViewArchitect={()=>onArchitectOpen(true)}/>}</div>
      {active&&!architectOpen&&<button ref={architectToggle} className="architect-toggle architect-edge-toggle" type="button" aria-expanded={false} aria-controls="agent-conversation-reader" aria-label="Talk to architect" title="Talk to architect" onClick={()=>switchReader(true)}><ChevronsLeft size={19}/></button>}
    </div>
    {contextMenu && <ConversationContextMenu x={contextMenu.x} y={contextMenu.y} title={contextMenu.chat?.name||contextMenu.thread?.name||contextMenu.thread?.preview||"Untitled conversation"} archived={archived} canRetry={!!contextMenu.chat&&canRetryConversation(contextMenu.chat.id)} canManage={!contextMenu.thread || contextMenu.thread.provider === "codex" || contextMenu.thread.provider === "cursor"} getCopyText={copyConversationText} onAction={action=>{void menuAction(action);}} onClose={()=>setContextMenu(undefined)}/>}
    {relatedLog&&<Suspense fallback={null}><RelatedAutomationLogDialog job={relatedLog.job} repositories={[repository]} initialRun={relatedLog.run} onClose={()=>setRelatedLog(undefined)}/></Suspense>}
    {reviewEdits && <EditReview edits={reviewEdits} onClose={()=>setReviewEdits(undefined)} />}
  </>;
}

const ConversationMessage = memo(function ConversationMessage({ repositoryId,message, formatCursor,query,onReview,onSavePrompt,finished=true }: { repositoryId:string; message: CodexMessage; formatCursor: boolean;query:string;onReview:(edits:FileEdit[])=>void;onSavePrompt?:()=>void;finished?:boolean }) {
  const text = formatCursor && message.role === "user" ? cursorDisplayText(message.text) : message.text;
  return <article data-message-id={message.id} className={`codex-message ${message.role}`}><ActivityTime timestamp={message.createdAt}/>{message.role === 'assistant' && <AgentActivity steps={message.steps} finished={finished} />}{!!text && <ConversationMarkdown repositoryId={repositoryId} text={text} query={query} agent={message.role === "assistant"}/>}{message.role==='user'&&!!text&&<button type="button" className="save-prompt-edge" aria-label="Save this prompt" title="Save this prompt as an automation" onClick={onSavePrompt}><BookmarkPlus size={14}/></button>}{message.edits?.length ? <button className="turn-edits-button" onClick={()=>onReview(message.edits!)}>Review {new Set(message.edits.map(edit=>edit.path)).size} changed file{message.edits.length === 1 ? '' : 's'}</button> : null}</article>;
});
