export type ArchitectureTarget = {remoteName:string; upstreamRef:string; localOnly?:false} | {localOnly:true};
export type ArchitectureDelivery = {
  route:'publish'|'integrate';
  approval:Record<string,unknown> & {reviewedSha:string};
};
export type ArchitectureApproval = ArchitectureTarget & {reviewedSha:string;delivery?:ArchitectureDelivery};

export function architectureDeliveryOutput(delivery:ArchitectureDelivery, sha:string, review?:{runId:string;paths:string[]}) {
  return {...delivery.approval, deliverySha:sha,
    ...(review ? {architectureReviewRun:review.runId, architecturePaths:review.paths} : {}),
  };
}

export function verifyArchitectureChild(change:{paths:string[];parentSha?:string}, implementation:string, paths?:string[]) {
  if(change.parentSha!==implementation||!architectureOnly(change.paths,paths)) {
    throw Error('Expected one architecture-only commit directly on the approved implementation.');
  }
}

export function isArchitecturePath(path:string, paths?:string[]) {
  if (paths?.length) return paths.includes(path);
  return /^(?:AGENTS|ARCHITECTURE)\.md$/i.test(path) ||
    /^docs\/[^\0]+\.(?:md|mdx|rst|adoc)$/i.test(path);
}

export function architectureOnly(changes:string[], paths?:string[]) {
  return changes.length > 0 && changes.every(path => isArchitecturePath(path, paths));
}


export type CommitRoute = 'ordinary'|'architecture'|'architectureInvalid';
export type ReviewedCommitChange = {paths:string[];diagnostics:string;producerIds?:string[];stagedArchitecture?:boolean};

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
  let response:unknown;
  const answer=text.trim();
  try{response=JSON.parse(answer);}
  catch{
    const blocks=[...answer.matchAll(/^[ \t]*(`{3,})([^\r\n`]*)\r?\n([\s\S]*?)^[ \t]*\1[ \t]*\r?$/gm)];
    const verdicts=blocks.flatMap(block=>{
      const language=block[2].trim().toLowerCase();
      if(language&&language!=='json')return [];
      try{
        const parsed:unknown=JSON.parse(block[3]);
        return parsed&&typeof parsed==='object'&&'disposition' in parsed?[parsed]:[];
      }catch{return [];}
    });
    if(verdicts.length!==1)throw Error('Expected a single JSON architecture verdict.');
    response=verdicts[0];
  }
  if(!response||typeof response!=='object'||!('disposition' in response))throw Error('Expected a structured architecture review result.');
  const rawFindings='findings' in response?response.findings:undefined;
  const findings=typeof rawFindings==='string'?rawFindings.trim()
    :rawFindings&&typeof rawFindings==='object'&&'summary' in rawFindings&&typeof rawFindings.summary==='string'?rawFindings.summary.trim()
    :'';
  if(response.disposition==='approved')return {disposition:'approved' as const,findings};
  if(response.disposition==='repair'&&findings)return {disposition:'repair' as const,findings};
  throw Error(findings||'The architecture review did not approve this commit or provide actionable repair findings.');
}
