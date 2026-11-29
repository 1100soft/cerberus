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


export function readArchitectureReview(text:string) {
  const response:unknown=JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
  if(!response||typeof response!=='object'||!('disposition' in response))throw Error('Expected a structured architecture review result.');
  const findings='findings' in response&&typeof response.findings==='string'?response.findings.trim():'';
  if(response.disposition==='approved')return {disposition:'approved' as const,findings};
  if(response.disposition==='repair'&&findings)return {disposition:'repair' as const,findings};
  throw Error(findings||'The architecture review did not approve this commit or provide actionable repair findings.');
}
