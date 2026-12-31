import {useLayoutEffect, useRef} from 'react';

type Position = {top: number; anchor?: string; offset?: number; latest?: true};
const storageKey = 'gitcerberus.conversationScroll';
const positions = new Map<string, Position>();
try {
  const saved: Record<string, Position> = JSON.parse(localStorage.getItem(storageKey) || '{}');
  for (const [key, position] of Object.entries(saved)) {
    if (position && Number.isFinite(position.top)) positions.set(key, position);
  }
} catch { /* Scroll memory still works for the current window. */ }

let scheduled: number | undefined;
function flushPositions() {
  window.clearTimeout(scheduled);
  scheduled = undefined;
  try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(positions))); }
  catch { /* Keep the in-memory positions when storage is unavailable. */ }
}
window.addEventListener('pagehide', flushPositions);

export function conversationScrollKey(repository: string, conversation: string) {
  return JSON.stringify([repository, conversation]);
}
export const savedConversationScroll = (key: string) => positions.get(key);
export function distanceFromConversationEnd(pane: HTMLElement) {
  return pane.scrollHeight - pane.scrollTop - pane.clientHeight;
}
export const atConversationEnd = (pane: HTMLElement) => distanceFromConversationEnd(pane) <= 4;

export function scrollToConversationEnd(pane: HTMLElement) {
  pane.scrollTop = pane.scrollHeight;
}

function scrollGeometry(pane: HTMLElement) {
  const bounds = pane.getBoundingClientRect();
  return {top: bounds.top, scale: bounds.height / pane.offsetHeight || 1};
}

export function alignConversationItem(pane: HTMLElement, item: HTMLElement, offset = 0) {
  const {top, scale} = scrollGeometry(pane);
  pane.scrollTop += (item.getBoundingClientRect().top - top) / scale - offset;
}

export function findConversationMessage(pane: HTMLElement, id: string) {
  return [...pane.querySelectorAll<HTMLElement>('[data-message-id]')]
    .find(node => node.dataset.messageId === id);
}

export function saveConversationScroll(key: string, pane: HTMLElement, latest: boolean) {
  if (!pane.clientHeight) return;
  const {top, scale} = scrollGeometry(pane);
  const anchors = pane.querySelectorAll<HTMLElement>('[data-message-id]');
  // Rows are in transcript order. Locate the first visible one without probing
  // the bounding box of every message in long conversations.
  let low = 0, high = anchors.length;
  while (!latest && low < high) {
    const middle = Math.floor((low + high) / 2);
    if (anchors[middle].getBoundingClientRect().bottom <= top) low = middle + 1;
    else high = middle;
  }
  const anchor = latest ? undefined : anchors[low];
  const offset = anchor ? (anchor.getBoundingClientRect().top - top) / scale : undefined;
  positions.delete(key);
  positions.set(key, {top: pane.scrollTop, anchor: anchor?.dataset.messageId, offset, latest: latest ? true : undefined});
  if (positions.size > 500) positions.delete(positions.keys().next().value!);
  if (scheduled === undefined) scheduled = window.setTimeout(flushPositions, 250);
}

export function restoreConversationScroll(pane: HTMLElement, position?: Position) {
  if (!position || position.latest) {
    scrollToConversationEnd(pane);
    return true;
  }
  const anchor = position.anchor && findConversationMessage(pane, position.anchor);
  if (anchor) {
    alignConversationItem(pane, anchor, position.offset || 0);
  } else {
    pane.scrollTop = position.top;
  }
  return false;
}

/** Standard scroll behavior for readers whose transcript arrives as one snapshot. */
export function useConversationScroll(key: string, ready: boolean, content: unknown, latestRequest?: number) {
  const pane = useRef<HTMLDivElement>(null);
  const restored = useRef<string>();
  const follow = useRef(true);
  const lastRequest = useRef(latestRequest);
  useLayoutEffect(() => {
    const node = pane.current;
    if (!ready || !node?.clientHeight) { restored.current = undefined; return; }
    if (lastRequest.current !== latestRequest) {
      follow.current = true;
      scrollToConversationEnd(node);
      lastRequest.current = latestRequest;
    } else if (restored.current !== key) {
      follow.current = restoreConversationScroll(node, savedConversationScroll(key));
    } else if (follow.current) scrollToConversationEnd(node);
    restored.current = key;
  }, [key, ready, content, latestRequest]);
  const onScroll = (event: React.UIEvent<HTMLDivElement>) => {
    if (!ready || restored.current !== key) return;
    follow.current = atConversationEnd(event.currentTarget);
    saveConversationScroll(key, event.currentTarget, follow.current);
  };
  return {pane, onScroll};
}
