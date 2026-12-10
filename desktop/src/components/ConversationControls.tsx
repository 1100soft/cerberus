import type { ComponentProps, Ref } from 'react';
import { matchesShortcut } from '../lib/shortcuts';
import { ArrowUp, SquarePen } from 'lucide-react';
import { Select } from './Select';
import { chooseEffort, chooseModel, useChatgptCapabilities, useSelectedEffort, useSelectedModel } from '../lib/chatgptCapabilities';
import type { AgentProfile } from '../lib/agentChats';

export function ConversationPermissions({ label, value, disabled, onChange, app }: {
  label: string; value: string; disabled?: boolean; onChange: (value: string) => void; app?: boolean;
}) {
  return <Select label={label} value={value} onChange={onChange} disabled={disabled}
    options={[{value:'analyze',label:'Read only'},{value:'edit',label:app ? 'App configuration' : 'Project access'},
      ...(!app ? [{value:'full',label:'Full access'}] : [])]}/>;
}

export function ConversationSend({ disabled, fresh, title, onClick }: {
  disabled: boolean; fresh?: boolean; title?: string; onClick?: () => void;
}) {
  return <button className="chat-send" type={fresh ? 'button' : 'submit'} onClick={onClick} disabled={disabled}
    aria-label={fresh ? 'Start new chat' : 'Send message'} title={title || 'Send message · Ctrl+Enter'}>
    {fresh ? <SquarePen size={18}/> : <ArrowUp size={18}/>}
  </button>;
}

export function useConversationModel(profile?: AgentProfile) {
  const capabilities = useChatgptCapabilities(profile?.subscription && !profile.disconnected ? profile.id : undefined);
  const models = capabilities.data?.models || [];
  const fallback = (models.find(model => model.isDefault) || models[0])?.model;
  const preferred = useSelectedModel(profile?.subscription ? profile.id : undefined, fallback);
  const model = models.find(item => item.model === preferred) || models.find(item => item.model === fallback);
  const effort = useSelectedEffort(profile?.subscription ? profile.id : undefined, model);
  return { capabilities, model: model?.model, effort };
}

export function ConversationModelControls({ profile, model, effort, capabilities, disabled, onModelChange }: {
  profile?: AgentProfile; model?: string; effort?: string; disabled?: boolean;
  capabilities: ReturnType<typeof useChatgptCapabilities>; onModelChange?: (value: string) => void;
}) {
  const models = capabilities.data?.models || [];
  const efforts = models.find(item => item.model === model)?.supportedReasoningEfforts || [];
  if (!profile?.subscription || !model || !models.length) return null;
  return <>
    <Select label="Codex model" value={model} disabled={disabled}
      onChange={onModelChange || (value => chooseModel(profile.id, value))}
      options={models.map(item => ({value:item.model,label:item.displayName}))}/>
    {efforts.length > 0 && <Select label="Codex reasoning effort" value={effort!} disabled={disabled}
      onChange={value=>chooseEffort(profile.id,model,value)}
      options={efforts.map(item=>({value:item.reasoningEffort,label:item.reasoningEffort}))}/>}
  </>;
}

export function ConversationAccountPicker(props: ComponentProps<typeof Select>) {
  return <Select {...props}/>;
}

export function ConversationInput({ inputRef, onSend, ...props }: ComponentProps<'textarea'> & {
  inputRef?: Ref<HTMLTextAreaElement>; onSend: () => void;
}) {
  return <textarea {...props} ref={inputRef} onKeyDown={event => {
    if (matchesShortcut(event.nativeEvent, 'chat.send')) {
      event.preventDefault();
      onSend();
    }
  }}/>;
}
