import { releaseArchitectAutomation, reserveArchitectAutomation } from './agentChats';
import { api } from './api';
import type { AutomaticTurn } from './architectQueue';
import { automationConfigurationRevision } from './automationConfig';
import type { HandoffClaim, SavedPrompt } from './automationTypes';

type AutomaticArchitectDispatch = {
  findJob: (id: string) => SavedPrompt | undefined;
  producerEligible: (job: SavedPrompt, repositoryId: string, name: string, id: string) => Promise<boolean>;
  run: (turn: AutomaticTurn, incoming: HandoffClaim | undefined) => Promise<void>;
};

export async function dispatchAutomaticArchitect(
  turn: AutomaticTurn,
  { findJob, producerEligible, run }: AutomaticArchitectDispatch,
): Promise<boolean> {
  const { input, id: runId } = turn;
  const { repositoryId } = input;
  const job = findJob(input.jobId);
  if (!job || automationConfigurationRevision([job]) !== input.revision) {
    throw Error('The automation definition changed after this Architect turn was queued.');
  }
  if (!input.manual && !job.enabled) {
    throw Error('The Architect automation is disabled.');
  }
  if (!reserveArchitectAutomation(repositoryId)) return false;

  try {
    let incoming: HandoffClaim | undefined;
    if (input.handoff) {
      const { name, id, retained } = input.handoff;
      const available = (await api.listMatchingHandoffs(repositoryId, name, job.handoffVariables))
        .find(item => item.id === id);
      if (!available) return false;
      if (available.retained && !retained) {
        throw Error('The selected Architect handoff was already consumed. Inspect the original run.');
      }
      if (!await producerEligible(job, repositoryId, name, id)) return false;
      if (job.architectureRole === 'maintain' && name === 'architecture-reviewed' &&
        !await api.architectureDeliveryBase(repositoryId, id).catch(() => null)) return false;
      const claim = await api.claimSelectedHandoff(repositoryId, name, id, job.handoffVariables);
      incoming = { ...claim, name, repositoryId, retained: available.retained };
    }

    await run(turn, incoming);
    // A preflight return without a durable log leaves the original input queued.
    return (await api.listAutomationLogs(job.id))
      .some(log => log.repositoryId === repositoryId && log.runId === runId);
  } finally {
    releaseArchitectAutomation(repositoryId);
  }
}
