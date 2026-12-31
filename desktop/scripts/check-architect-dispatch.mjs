// Exercise automatic Architect dispatch and shared queue selection without a browser.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText).toString('base64')}`;
const read = name => readFile(new URL(`../src/lib/${name}.ts`, import.meta.url), 'utf8');

const events = [];
let busy = false, job, onDeliveryBase = () => {}, onClaim = () => {}, retained = false, logged = true;
globalThis.__dispatch = {
  reserve: () => { if (busy) return false; busy = true; return true; },
  release: () => { busy = false; events.push('lease released'); },
  api: {
    listMatchingHandoffs: async () => [{ id: 'input', retained }],
    architectureDeliveryBase: async () => { onDeliveryBase(); return 'base'; },
    claimSelectedHandoff: async () => { events.push('claimed'); onClaim(); return { id: 'input', path: '/input' }; },
    listAutomationLogs: async () => logged ? [{ repositoryId: 'repo', runId: 'turn' }] : [],
  },
};
const source = (await read('architectAutomationDispatch'))
  .replace("'./agentChats'", JSON.stringify(moduleUrl('export const reserveArchitectAutomation=globalThis.__dispatch.reserve,releaseArchitectAutomation=globalThis.__dispatch.release;')))
  .replace("'./api'", JSON.stringify(moduleUrl('export const api=globalThis.__dispatch.api;')))
  .replace("'./automationConfig'", JSON.stringify(moduleUrl('export const automationConfigurationRevision=([job])=>job.prompt;')));
const { dispatchAutomaticArchitect } = await import(moduleUrl(source));

const dispatch = () => dispatchAutomaticArchitect({
  id: 'turn', input: { jobId: 'maintain', repositoryId: 'repo', revision: 'original', conditions: ['handoff'],
    handoff: { name: 'architecture-reviewed', id: 'input', retained } },
}, {
  findJob: () => job,
  producerEligible: async () => true,
  releaseClaim: async claim => { events.push(claim.retained ? 'claim finished' : 'claim returned'); },
  run: async () => { events.push(`ran ${job.prompt}`); },
});
const reset = () => {
  events.length = 0; job = { id: 'maintain', prompt: 'original', enabled: true, architectureRole: 'maintain' };
  onDeliveryBase = onClaim = () => {}; retained = false; logged = true;
};
const edit = () => { job = { ...job, prompt: 'edited' }; };

reset();
assert.equal(await dispatch(), true);
assert.deepEqual(events, ['claimed', 'ran original', 'lease released']);
reset(); logged = false;
assert.equal(await dispatch(), false, 'A run without a durable log acknowledged its queued input');
reset(); onDeliveryBase = edit;
await assert.rejects(dispatch(), /definition changed/);
assert.deepEqual(events, ['lease released'], 'An edit before the claim consumed the handoff');
reset(); onClaim = edit;
await assert.rejects(dispatch(), /definition changed/);
assert.deepEqual(events, ['claimed', 'claim returned', 'lease released'], 'An edit during the claim ran the new rule or kept its input');
reset(); retained = true; onClaim = () => { job = { ...job, enabled: false }; };
await assert.rejects(dispatch(), /disabled/);
assert.deepEqual(events, ['claimed', 'claim finished', 'lease released']);

// Both dispatch paths must clear the same rows and keep independent events queued.
const queueSource = await read('architectQueue');
const start = queueSource.indexOf('type ConditionIdentity'), end = queueSource.indexOf('export function prepareAutomaticArchitectEnqueue');
assert(start >= 0 && end > start);
const { consumedConditionRows } = await import(moduleUrl(queueSource.slice(start, end)));
const run = id => ({ id });
const row = (setIndex, rowEvents, jobId = 'maintain', repositoryId = 'repo') => ({ jobId, repositoryId, setIndex, events: rowEvents });
const selected = row(0, { commit: { at: 1, branch: 'wip', sha: 'a' }, ciPass: { at: 1, ciRun: run(1) } });
const rows = new Map(Object.entries({
  selected,
  partial: row(1, { handoff: { at: 1 } }),
  sameCommit: row(2, { commit: { at: 1, branch: 'wip', sha: 'a' } }),
  otherCommit: row(2, { commit: { at: 1, branch: 'wip', sha: 'b' } }),
  otherBranch: row(2, { commit: { at: 1, branch: 'main', sha: 'a' } }),
  otherCi: row(0, { ciPass: { at: 1, ciRun: run(2) } }),
  otherJob: row(1, {}, 'repair'),
  otherProject: row(1, {}, 'maintain', 'second'),
}));
const consumed = consumedConditionRows(selected, run(1), rows, {
  conditionSets: [['commit', 'ciPass'], ['handoff', 'idleTime'], ['commit']], ciRunKey: item => String(item.id),
}).map(([key]) => key);
assert.deepEqual(consumed, ['selected', 'partial', 'sameCommit']);

console.log('Architect definition rechecks, claim return, lease release and shared queue selection passed');
