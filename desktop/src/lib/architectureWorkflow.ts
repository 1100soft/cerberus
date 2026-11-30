export type ArchitectureTarget = {remoteName:string; upstreamRef:string; localOnly?:false} | {localOnly:true};
export type ArchitectureApproval = ArchitectureTarget & {reviewedSha:string};

export function isArchitecturePath(path:string, paths?:string[]) {
  if (paths?.length) return paths.includes(path);
  return /^(?:AGENTS|ARCHITECTURE)\.md$/i.test(path) ||
    /^docs\/[^\0]+\.(?:md|mdx|rst|adoc)$/i.test(path);
}

export function architectureOnly(changes:string[], paths?:string[]) {
  return changes.length > 0 && changes.every(path => isArchitecturePath(path, paths));
}


export type CommitRoute = 'ordinary'|'architecture'|'architectureInvalid';
export type ReviewedCommitChange = {paths:string[];diagnostics:string;producerIds?:string[]};

export const commitRouteLabel:Record<CommitRoute,string> = {
  ordinary:'On ordinary commit',
  architecture:'On architect commit passing Git checks',
  architectureInvalid:'On architect commit failing Git checks',
};

export function classifyCommit(change:ReviewedCommitChange|undefined, paths?:string[], producerId?:string):CommitRoute {
  if(!change||!architectureOnly(change.paths,paths)||producerId&&!change.producerIds?.includes(producerId))return 'ordinary';
  return change.diagnostics?'architectureInvalid':'architecture';
}


export function readArchitectureReview(text:string) {
  const response:unknown=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  if(!response||typeof response!=='object'||!('disposition' in response))throw Error('Expected a structured architecture review result.');
  const findings='findings' in response&&typeof response.findings==='string'?response.findings.trim():'';
  if(response.disposition==='approved')return {disposition:'approved' as const,findings};
  if(response.disposition==='repair'&&findings)return {disposition:'repair' as const,findings};
  throw Error(findings||'The architecture review did not approve this commit or provide actionable repair findings.');
}
