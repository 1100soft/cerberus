import { memo, type MouseEvent, type ReactNode } from 'react';
import { Bot, Github, LoaderCircle, SquareTerminal } from 'lucide-react';
import { ActivityTime } from './ActivityTime';
import { fullTime } from '../lib/activityTime';
import { ClaudeIcon, CursorIcon } from './Icons';
import { OpenAILogo } from './OpenAILogo';
import { providerName, updatedMillis, type Provider } from '../lib/conversationCache';
import type { ConversationEntry } from '../lib/conversationList';

export const providerIcon:Record<Provider,ReactNode>={codex:<OpenAILogo/>,cursor:<CursorIcon/>,copilot:<Github/>,claude:<ClaudeIcon/>};

type Props={
  entry:ConversationEntry;selected:boolean;searchHit:boolean;working:boolean;
  onChoose:(key:string)=>void;onMenu:(event:MouseEvent,entry:ConversationEntry)=>void;
};

// Refreshes rebuild run and thread records without changing what a row shows.
function sameRow(a:Props,b:Props){
  const before=a.entry,after=b.entry;
  return a.selected===b.selected&&a.searchHit===b.searchHit&&a.working===b.working&&a.onChoose===b.onChoose&&a.onMenu===b.onMenu&&
    before.key===after.key&&before.time===after.time&&before.chat===after.chat&&
    before.thread?.name===after.thread?.name&&before.thread?.preview===after.thread?.preview&&
    before.thread?.updatedAt===after.thread?.updatedAt&&before.thread?.gitInfo?.branch===after.thread?.gitInfo?.branch&&
    before.script?.title===after.script?.title&&before.script?.branch===after.script?.branch&&before.script?.commitSha===after.script?.commitSha;
}

export const ConversationRow=memo(function ConversationRow({entry,selected,searchHit,working,onChoose,onMenu}:Props){
  const {script,chat,thread}=entry;
  if(script)return <button type="button" className={`provider-script ${selected?'active':''}`} aria-pressed={selected} onClick={()=>onChoose(entry.key)}>
    <span className="conversation-provider-mark"><SquareTerminal size={14}/></span>
    <b>{script.title||'Script automation'}{script.branch?' · '+script.branch:script.commitSha?' · '+script.commitSha.slice(0,8):''}</b>
    <ActivityTime timestamp={entry.time}/>{working&&<LoaderCircle className="conversation-working" size={13} aria-label="Script running"/>}
  </button>;
  const provider=(chat?.profile.provider||thread?.provider) as Provider;
  const details=thread&&`${providerName(thread.provider)} · ${fullTime(new Date(updatedMillis(thread.updatedAt)))}${thread.gitInfo?.branch?` · ${thread.gitInfo.branch}`:''}${thread.linkedCheckout?` · In ${thread.cwd}`:''}${thread.provider==='copilot'?' · Live activity unavailable':''}\n${thread.name||thread.preview}`;
  return <button type="button" className={`${searchHit?'search-hit':''} provider-${provider} ${selected?'active':''}`} aria-pressed={selected}
    title={chat&&`${chat.profile.provider} · ${chat.profile.label} · ${fullTime(new Date(entry.time))} · ${chat.status}`}
    onClick={()=>onChoose(entry.key)} onContextMenu={event=>onMenu(event,entry)}>
    <span className="conversation-provider-mark">{providerIcon[provider]||<Bot/>}</span>
    <b title={details}>{chat?chat.name:thread?.name||thread?.preview||'Untitled conversation'}</b>
    <ActivityTime timestamp={entry.time}/>{working&&<LoaderCircle className="conversation-working" size={13} aria-label="Agent working"/>}
  </button>;
},sameRow);
