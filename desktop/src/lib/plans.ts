import { useSyncExternalStore } from 'react';
import { api } from './api';
import type { SavedPrompt } from './automationTypes';
import type { Provider } from './conversationCache';
import { planAutomation } from './planAutomation';

export type PlanRole = 'coordinator' | 'reviewer';
export type PlanRoleModel = { provider: Provider; model?: string; effort?: string };
export type PlanStatus = 'draft' | 'active' | 'paused' | 'finished';
export type PlanCheckpoint = { id: string; revision: number; verdict: 'accept' | 'revise' | 'blocked' | null; changedAt: number };
export type Plan = {
  id: string; repositoryId: string; title: string; text: string; status: PlanStatus; flag: string;
  coordinator?: PlanRoleModel; reviewer?: PlanRoleModel; createdAt: number; updatedAt: number; checkpoints: PlanCheckpoint[];
};
export type PlanInput = Pick<Plan, 'title' | 'text' | 'coordinator' | 'reviewer'> & { id?: string };

// The app owns every status change, so the scheduler can read this cache.
let active: ReadonlyMap<string, Plan> = new Map();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** The plan running in a project, if any. */
export const activePlan = (repositoryId: string) => active.get(repositoryId);
export const activePlanProjects = () => [...active.keys()];
export const useActivePlans = () => useSyncExternalStore(subscribe, () => active);

let request = 0;
export async function refreshActivePlans() {
  const current = ++request;
  const plans = await api.activePlans();
  // A slower, older answer must not undo a newer one.
  if (current !== request) return;
  active = new Map(plans.map(plan => [plan.repositoryId, plan]));
  for (const listener of listeners) listener();
}

/** A Plan automation as its project's running plan runs it. Undefined without one. */
export function forProject(job: SavedPrompt, repositoryId: string): SavedPrompt | undefined {
  if (job.scope !== 'plan') return job;
  const plan = activePlan(repositoryId);
  return plan && planAutomation(job, plan);
}

// A change can succeed while the refresh fails, so callers hear about both.
export async function savePlan(repositoryId: string, plan: PlanInput) {
  await api.savePlan(repositoryId, plan);
  await refreshActivePlans();
}
export async function setPlanStatus(plan: Plan, status: PlanStatus) {
  await api.setPlanStatus(plan.repositoryId, plan.id, status);
  await refreshActivePlans();
}
