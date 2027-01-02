import { useSyncExternalStore } from 'react';
import { api } from './api';
import type { SavedPrompt } from './automationTypes';
import type { Provider } from './conversationCache';
import { planAutomation } from './planAutomation';

export type PlanRole = 'coordinator' | 'implementer' | 'reviewer';
export type PlanRoleModel = { provider: Provider; model?: string; effort?: string };
export type PlanStatus = 'draft' | 'active' | 'paused' | 'finished';
export type PlanTask = { id: string; title: string; work: string; dependsOn: string[]; checks: string[] };
export type PlanTaskProgress = {
  id: string; title: string; state: 'waiting' | 'ready' | 'working' | 'inReview' | 'accepted' | 'returned';
  attempts: number; rounds: number; implementer?: PlanRoleModel;
};
/** Why a plan stopped on its own. */
export type PlanNote = { kind: 'question' | 'complete'; text: string; branch?: string };
export type Plan = {
  id: string; repositoryId: string; title: string; text: string; status: PlanStatus; flag: string;
  coordinator?: PlanRoleModel; reviewer?: PlanRoleModel; implementers: PlanRoleModel[]; tasks: PlanTask[];
  note?: PlanNote; tip?: string; progress: PlanTaskProgress[];
  /** The work an implementer has now. */
  assignment: { id: string; flag: string; implementer: PlanRoleModel; commit: string } | null;
  createdAt: number; updatedAt: number;
};
export type PlanInput = Pick<Plan, 'title' | 'text' | 'coordinator' | 'reviewer' | 'implementers' | 'tasks'> & { id?: string };
/** What an agent's finished run leaves behind, and who hears about it next. */
export type PlanTurn = { plan: string; role: PlanRole; runId: string; response: string; assignment?: string; checkout?: string; blocked?: boolean };
export type PlanTurnResult = { sent: { name: string; id: string }[]; note?: PlanNote };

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
export async function setPlanStatus(plan: Plan, status: PlanStatus, answer?: string) {
  await api.setPlanStatus(plan.repositoryId, plan.id, status, answer);
  await refreshActivePlans();
}
