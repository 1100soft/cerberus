import type { KeyboardEvent, MouseEvent } from 'react';

/** Existing dialog dismissal rules, independent of the dialog's layout and focus. */
export function dialogDismissal(close: () => void, blocked = false) {
  return {
    onBackdropMouseDown(event: MouseEvent<HTMLElement>) {
      if (!blocked && event.target === event.currentTarget) close();
    },
    onEscape(event: KeyboardEvent<HTMLElement>) {
      if (blocked || event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    },
  };
}
