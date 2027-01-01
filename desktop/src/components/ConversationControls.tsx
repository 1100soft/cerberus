import { useImperativeHandle, useLayoutEffect, useRef, type ComponentProps, type Ref } from 'react';
import { matchesShortcut, shortcuts } from '../lib/shortcuts';
import { ArrowUp, SquarePen } from 'lucide-react';
import { Select } from './Select';
import { capabilityKey, chooseEffort, chooseModel, useChatgptCapabilities, useSelectedEffort, useSelectedModel, type ModelOption } from '../lib/chatgptCapabilities';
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
    aria-label={fresh ? 'Start new chat' : 'Send message'} title={title || `Send message · ${shortcuts['chat.send'].label}`}>
    {fresh ? <SquarePen size={18}/> : <ArrowUp size={18}/>}
  </button>;
}

/** The saved choice is sent while a catalog is loading or unavailable, so the picker must show it too. */
export function resolveModel(codex: boolean, models: ModelOption[], preferred?: string) {
  if (!codex) return preferred && (!models.length || models.some(item => item.model === preferred)) ? preferred : undefined;
  return (models.find(item => item.model === preferred) || models.find(item => item.isDefault) || models[0])?.model;
}

export function useConversationModel(profile?: AgentProfile, connected = false) {
  const key = capabilityKey(profile, connected);
  const capabilities = useChatgptCapabilities(key);
  const models = capabilities.data?.models || [];
  const preferred = useSelectedModel(key);
  const model = key ? resolveModel(profile?.provider === 'codex', models, preferred) : undefined;
  const effort = useSelectedEffort(key, models.find(item => item.model === model)) || undefined;
  return { capabilities, model, effort };
}

const providerNames: Record<string, string> = { codex: 'Codex', cursor: 'Cursor', claude: 'Claude', copilot: 'Copilot' };

export function ConversationModelControls({ profile, connected = false, model, effort, capabilities, disabled, onModelChange }: {
  profile?: AgentProfile; connected?: boolean; model?: string; effort?: string; disabled?: boolean;
  capabilities: ReturnType<typeof useChatgptCapabilities>; onModelChange?: (value: string) => void;
}) {
  const key = capabilityKey(profile, connected);
  const models = capabilities.data?.models || [];
  const selected = models.find(item => item.model === model);
  const efforts = selected?.supportedReasoningEfforts || [];
  const codex = profile?.provider === 'codex';
  if (!profile || !key || (codex ? !model || !models.length : !model && !models.length)) return null;
  const name = providerNames[profile.provider] || 'Agent';
  return <>
    <Select label={`${name} model`} value={model || ''} disabled={disabled}
      onChange={onModelChange || (value => chooseModel(key, value))}
      options={[...(codex ? [] : [{value:'',label:'Provider default'}]),
        ...(model && !selected ? [{value:model,label:model}] : []),
        ...models.map(item => ({value:item.model,label:item.displayName}))]}/>
    {model && efforts.length > 0 && <Select label={`${name} reasoning effort`} value={effort || ''} disabled={disabled}
      onChange={value=>chooseEffort(key,model,value)}
      options={[...(selected?.defaultReasoningEffort ? [] : [{value:'',label:'Default effort'}]),
        ...efforts.map(item=>({value:item.reasoningEffort,label:item.reasoningEffort}))]}/>}
  </>;
}

export function ConversationAccountPicker(props: ComponentProps<typeof Select>) {
  return <Select {...props}/>;
}

export function ConversationInput({ inputRef, onSend, ...props }: ComponentProps<'textarea'> & {
  inputRef?: Ref<HTMLTextAreaElement>; onSend: () => void;
}) {
  const textarea = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(inputRef, () => textarea.current!, []);
  useLayoutEffect(() => {
    const input = textarea.current;
    if (!input) return;
    const column = input.closest('.chat-message-column');
    const resize = () => {
      input.style.height = 'auto';
      const available = column?.clientHeight ?? 180;
      input.style.height = `${Math.min(input.scrollHeight, Math.max(50, available - 65))}px`;
    };
    resize();
    if (!column) return;
    const observer = new ResizeObserver(resize);
    observer.observe(column);
    return () => observer.disconnect();
  }, [props.value]);
  return <textarea {...props} ref={textarea} onKeyDown={event => {
    if (matchesShortcut(event.nativeEvent, 'chat.send')) {
      event.preventDefault();
      onSend();
    }
  }}/>;
}
