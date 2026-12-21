import type { ComponentProps, ReactNode, Ref } from 'react';

type TranscriptProps = {
  children: ReactNode;
  navigation?: ReactNode;
  paneRef?: Ref<HTMLDivElement>;
  contentRef?: Ref<HTMLDivElement>;
  viewport?: Omit<ComponentProps<'div'>, 'children' | 'className' | 'ref'>;
};

export function ConversationTranscript({ children, navigation, paneRef, contentRef, viewport }: TranscriptProps) {
  return <div className="message-display">
    <div {...viewport} ref={paneRef} className="codex-messages">
      <div ref={contentRef} className="conversation-content">{children}</div>
    </div>
    {navigation}
  </div>;
}

export function ConversationComposer({ provider, onSend, children, actions }: {
  provider?: string;
  onSend: () => void;
  children: ReactNode;
  actions: ReactNode;
}) {
  return <form className={`chat-composer${provider ? ` provider-${provider}` : ''}`}
    onSubmit={event => { event.preventDefault(); onSend(); }}>
    {children}
    <div className="chat-composer-actions">{actions}</div>
  </form>;
}
