import { invoke } from '@tauri-apps/api/core';
import type { AgentProfile } from './agentChats';

let pending: Promise<AgentProfile[]> | undefined;
window.addEventListener('agent-configuration-changed', () => { pending = undefined; }, { capture: true });

/** Coalesce profile reads across surfaces without caching account verification. */
export function loadAgentProfiles() {
  if (pending) return pending;
  const request = invoke<AgentProfile[]>('agent_profiles').finally(() => {
    if (pending === request) pending = undefined;
  });
  pending = request;
  return request;
}
