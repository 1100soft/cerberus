import { memo } from 'react';
import { BookmarkPlus } from 'lucide-react';
import type { CodexMessage, FileEdit } from '../types';
import { ActivityTime } from './ActivityTime';
import { AgentActivity } from './AgentActivity';
import { ConversationMarkdown } from './ConversationMarkdown';
import { cursorDisplayText } from '../lib/conversationText';

export const ConversationMessage = memo(function ConversationMessage({ repositoryId,message, formatCursor=false,query,onReview,onSavePrompt,finished=true }: { repositoryId:string; message: CodexMessage; formatCursor?: boolean;query?:string;onReview?:(edits:FileEdit[])=>void;onSavePrompt?:()=>void;finished?:boolean }) {
  const text = formatCursor && message.role === "user" ? cursorDisplayText(message.text) : message.text;
  return <article data-message-id={message.id} className={`codex-message ${message.role}`}><ActivityTime timestamp={message.createdAt}/>{message.role === 'assistant' && <AgentActivity steps={message.steps} finished={finished} />}{!!text && <ConversationMarkdown repositoryId={repositoryId} text={text} query={query} agent={message.role === "assistant"}/>}{message.role==='user'&&!!text&&onSavePrompt&&<button type="button" className="save-prompt-edge" aria-label="Save this prompt" title="Save this prompt as an automation" onClick={onSavePrompt}><BookmarkPlus size={14}/></button>}{onReview&&message.edits?.length ? <button className="turn-edits-button" onClick={()=>onReview(message.edits!)}>Review {new Set(message.edits.map(edit=>edit.path)).size} changed file{message.edits.length === 1 ? '' : 's'}</button> : null}</article>;
});
