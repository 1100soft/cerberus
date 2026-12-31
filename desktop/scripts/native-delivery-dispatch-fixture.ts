import {api, type AutomationLog} from '../src/lib/api';
import {blockedAutomationRuns, checkSavedPromptSchedule, removePrompt, retryBlockedAutomation, resumeInterruptedAutomations, runSavedPrompt, startArchitectDispatch, recordConditionEvent, savePrompt, savedPrompts} from '../src/lib/savedPrompts';
import {publishAutomationDefinitions} from '../src/lib/automationStore';
import {currentAutomationRuns} from '../src/lib/automationRuns';
import {enqueueArchitectTurn, initializeArchitectState} from '../src/lib/architectQueue';
import {currentAgentChats,architectProjectBusy} from '../src/lib/agentChats';
import type {SavedPrompt} from '../src/lib/automationTypes';

type Payload = Record<string,any>;
type Item = {id:string;name:string;repo:string;payload:Payload;claimed:boolean;retained:boolean;path:string};
const assert=(value:unknown,message:string)=>{if(!value)throw Error(message);};
const pause=()=>new Promise(resolve=>setTimeout(resolve,25));
async function wait(test:()=>unknown,message:string){
  for(let i=0;i<240;i++){if(test())return;await pause();}
  throw Error(message);
}

async function fixture(){
  for(const job of savedPrompts())removePrompt(job.id);
  const repo='project', branch='development', reviewed='a'.repeat(40), child='b'.repeat(40), repaired='d'.repeat(40);
  const identity={id:'fixture-account',label:'Fixture',providerUsername:'fixture',connected:true};
  api.repositories=async()=>[{id:repo,displayName:'Fixture project',localPresent:true,localPath:'/fixture',identity}] as any;
  api.identities=async()=>[identity] as any;
  api.codexThreads=async()=>({data:[]}) as any;
  api.cursorThreads=async()=>({data:[]}) as any;
  api.repositoryCommitState=async()=>({head:reviewed,branch}) as any;
  api.saveAgentConversation=async()=>{};
  api.cleanupAutomationCheckout=async()=>false as any;
  const pending:Item[]=[],outbox=new Map<string,Payload>();
  const add=(name:string,id:string,payload:Payload)=>pending.push({id,name,repo,payload,claimed:false,retained:false,path:'/fixture/'+name+'/'+id});
  const lookup=(name:string,id:string)=>pending.find(item=>item.name===name&&item.id===id);
  const matches=(item:Item,name:string,flags:string[]=[])=>item.name===name&&!item.claimed&&flags.every(flag=>item.payload.variables?.[flag]===true);
  api.reviewHandoffVerdict=async(_repo,name,id)=>outbox.get(name+'/'+id)?.reviewVerdict;
  api.handoffOutputPath=async(_repo,name,id)=>'/fixture/'+name+'/'+id;
  api.publishHandoff=async(_repo,name,id,payload)=>{
    const value=payload?JSON.parse(payload):outbox.get(name+'/'+id);
    if(!value)return false;
    add(name,id,value);return true;
  };
  api.hasPendingHandoff=async(_repo,name,flags)=>pending.some(item=>!item.retained&&matches(item,name,flags));
  api.listMatchingHandoffs=async(_repo,name,flags)=>pending.filter(item=>matches(item,name,flags)).map(item=>({id:item.id,preview:JSON.stringify(item.payload),retained:item.retained}));
  api.claimSelectedHandoff=async(_repo,name,id,flags)=>{
    const item=lookup(name,id);
    if(!item||!matches(item,name,flags))throw Error('Claim unavailable');
    item.claimed=true;return {id,path:item.path};
  };
  api.handoffRetained=async(_repo,name,id)=>!!lookup(name,id);
  api.retryHandoff=async(_repo,name,id)=>api.claimSelectedHandoff(repo,name,id);
  api.releaseHandoff=async(_repo,name,id)=>{const item=lookup(name,id);if(item)item.claimed=false;};
  api.finishHandoff=async(_repo,name,id)=>{const item=lookup(name,id);if(item){item.claimed=false;item.retained=true;}};
  const base={repositoryId:repo,repositoryIds:[repo],provider:'copilot',threadId:'',minutes:60,enabled:true,nextAt:Date.now()+3600000,editor:'vscode'} as const;
  const rule=(values:Partial<SavedPrompt>):SavedPrompt=>({...base,id:'',title:'',prompt:'Fixture',trigger:'handoff',...values} as SavedPrompt);
  const review=rule({id:'review',title:'Review',kind:'prompt',target:'new',prompt:'Fixture Review',trigger:'commit',conditions:['commit'],mode:'analyze',enabled:false,emitsHandoffs:['(publish)']});
  const native=rule({id:'delivery',title:'Delivery',kind:'git',gitAction:'deliver',prompt:'Deliver approval',handoffName:'publish',emitsHandoffs:['(delivery-fallback)','(release-ready)']});
  const fallback=rule({id:'fallback',title:'Fallback',kind:'prompt',target:'new',prompt:'Fixture Fallback',handoffName:'delivery-fallback',handoffVariables:['nativePublish']});
  const release=rule({id:'release-publisher',title:'Release',kind:'shell',prompt:'Fixture release',handoffName:'release-ready',handoffVariables:['release','releaseReady']});
  [review,native,fallback,release].forEach(job=>savePrompt(job));
  let missingRejected=false;
  try{savePrompt({...native,id:'invalid',emitsHandoffs:[]});}catch{missingRejected=true;}
  assert(missingRejected,'Missing fallback definition was saved');
  const legacyInvalid={...native,id:'legacy-invalid',emitsHandoffs:[]};
  publishAutomationDefinitions([...savedPrompts(),legacyInvalid],()=>{});
  let manualRejected=false;
  try{await runSavedPrompt(legacyInvalid.id,true,repo);}catch{manualRejected=true;}
  assert(manualRejected&&savedPrompts().find(job=>job.id===legacyInvalid.id)?.enabled,'Incomplete legacy manual run was not refused while preserving enabled state');
  removePrompt(legacyInvalid.id);

  let modelCalls=0,nativeCalls=0,releaseCalls=0,fallbackCalls=0,stage=false,scenario='ordinary',failOnce=false;
  let repairCalls=0;
  let finalCheckpoint:()=>void=()=>{};
  let waitingCheckpoint=false,holdCheckpoint=true;
  const originalWrite=api.writeAutomationLog;
  api.writeAutomationLog=async(log:AutomationLog)=>{
    if(holdCheckpoint&&log.automationId===review.id&&log.status==='completed'){
      waitingCheckpoint=true;
      await new Promise<void>(resolve=>{finalCheckpoint=resolve;});
    }
    await originalWrite(log);
  };
  let releaseInteractive:()=>void,interactiveStarted=false;
  const calls:{prompt:string;context:any;mode:string;account:string;session?:string}[]=[];
  api.runNewAgentConversation=async(_repo,_provider,_account,_mode,prompt,_session,_request,_events,_context,runId)=>{
    calls.push({prompt,context:_context,mode:_mode,account:_account,session:_session});
    if(!_context&&prompt.includes('Fixture interactive')){
      interactiveStarted=true;
      await new Promise<void>(resolve=>{releaseInteractive=resolve;});
      return {text:'Interactive decision recorded',sessionId:'interactive-architect'};
    }
    modelCalls++;
    if(prompt.includes('Fixture Review')){
      if(scenario==='revise'||scenario==='blocked'){
        const verdict={schema:1,reviewedSha:reviewed,disposition:scenario,architecture:'uncertain',justification:'Fixture uncertainty',findings:'Fixture finding'};
        if(scenario==='revise'){outbox.set('revise/'+runId,{reviewedSha:reviewed,reviewVerdict:verdict});return {text:'Revision required',sessionId:'review-'+runId};}
        return {text:JSON.stringify({reviewVerdict:verdict})+'\nCERBERUS_DISPOSITION: BLOCKED',sessionId:'review-'+runId};
      }
      const approval:Payload={schema:1,sourceBranch:branch,reviewedSha:reviewed,remoteName:'origin',remoteUrl:'fixture',upstreamRef:'refs/heads/development',upstreamSha:'c'.repeat(40)};
      if(scenario!=='legacy')approval.reviewRun=runId;
      if(['selective','needed','uncertain','no-change','mechanical','repair'].includes(scenario))approval.reviewVerdict={schema:1,reviewedSha:reviewed,disposition:'approved',approval:{runId,route:'publish'},architecture:scenario==='selective'?'none':scenario==='uncertain'?'uncertain':'needed',justification:'Fixture architectural assessment'};
      if(scenario==='release'){approval.variables={release:true};approval.releasePlan={schema:1,requestRun:'request'};}
      outbox.set('publish/'+runId,approval);
      return {text:'Approved',sessionId:'review-'+runId};
    }
    if(prompt.includes('Fixture Architecture Review'))return {text:JSON.stringify({disposition:scenario==='repair'&&repairCalls===0?'repair':'approved',findings:'Fixture semantic review'}),sessionId:'arch-review-'+runId};
    if(prompt.includes('Fixture Repair'))repairCalls++;
    if(prompt.includes('Fixture Fallback'))fallbackCalls++;
    return {text:'Completed',sessionId:'fixture-'+runId};
  };
  api.inspectAutomationCommit=async(_repo,sha)=>(sha===child||sha===repaired)?{paths:scenario==='mechanical'?['docs/notes.md']:['AGENTS.md'],parentSha:reviewed,diagnostics:'',diff:'+ doc',mechanicalReview:scenario==='mechanical'?'Verified fixture policy':undefined}:{paths:['src/main.ts'],diagnostics:''} as any;
  api.architectureApprovalRevision=async(_repo,name,id)=>{
    const approval=outbox.get(name+'/'+id);
    return stage&&approval?{...approval,skipMaintenance:scenario==='selective',delivery:{route:'publish',approval}} as any:null;
  };
  api.stageArchitectureApproval=async(_repo,name,id)=>{
    const approval=outbox.get(name+'/'+id)!;
    add('architecture-reviewed',id,{reviewedSha:reviewed,remoteName:'origin',upstreamRef:'refs/heads/development',delivery:{route:name,approval}});
    outbox.delete(name+'/'+id);
    return true;
  };
  api.architectureDeliveryBase=async()=>reviewed;
  api.architectureHandoffTarget=async(_repo,name,id)=>lookup(name,id)!.payload as any;
  api.architectureCheckoutHead=async()=>scenario==='no-change'?reviewed:scenario==='repair'&&repairCalls?repaired:child;
  api.architectureHandoffRevision=async(_repo,name,id)=>lookup(name,id)!.payload.reviewedSha;
  api.runAutomationShell=async()=>{releaseCalls++;return {result:'Released',stdout:'',stderr:''};};
  api.deliverAutomationApproval=async(_repo,route,id,runId,outputs)=>{
    nativeCalls++;
    const approval=lookup(route,id)!.payload;
    assert((await api.deliveryProducerReadiness(repo,route,id)).state==='ready','Native delivery dispatched before durable producer completion');
    assert(outputs.includes('delivery-fallback'),'Mandatory output lost at dispatch');
    if(failOnce){failOnce=false;throw Error('Fixture native interruption');}
    let disposition:'delivered'|'fallback'='delivered';
    const emitted:string[]=[];
    if(scenario==='fallback'){disposition='fallback';emitted.push('delivery-fallback');add('delivery-fallback',id,{...approval,variables:{nativePublish:true},nativeDelivery:{schema:1,route:'publish'}});}
    if(scenario==='release'){emitted.push('release-ready');add('release-ready',id,{...approval,variables:{release:true,releaseReady:true},publishedSha:reviewed,publishRun:runId});}
    if(stage&&scenario==='no-change')assert(approval.deliverySha===reviewed&&!approval.architectureReviewRun,'No-change altered implementation approval');
    else if(stage&&scenario!=='selective')assert(approval.deliverySha===(scenario==='repair'?repaired:child)&&approval.architectureReviewRun,'Staged architecture child lost exact approval');
    return {schema:1,disposition,approval,approvalRun:approval.reviewRun||id,emissionId:id,observedTip:null,verifiedTip:reviewed,explanation:'',emitted};
  };
  const dispatch=async()=>{await checkSavedPromptSchedule();};
  const settled=async(test:()=>unknown,message:string)=>{
    for(let i=0;i<200;i++){await dispatch();if(test()&&!currentAutomationRuns().length)return;await pause();}
    throw Error(message+' '+JSON.stringify(savedPrompts().map(job=>({id:job.id,result:job.lastResult,state:job.state}))));
  };
  const first=runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
  await wait(()=>waitingCheckpoint,'Review did not reach completion checkpoint');
  assert(pending.some(item=>item.name==='publish'),'Approval not published before delayed checkpoint fixture');
  await dispatch();await new Promise(resolve=>setTimeout(resolve,5200));await dispatch();assert(nativeCalls===0&&!pending[0].claimed,'Pending producer consumed or dispatched');
  const held=pending.find(item=>item.name==='publish')!;
  const manualClaim=await api.claimSelectedHandoff(repo,'publish',held.id);
  let manualPending=false;
  try{await runSavedPrompt(native.id,true,repo,{...manualClaim,name:'publish',repositoryId:repo});}catch{manualPending=true;}
  assert(manualPending&&!held.claimed&&nativeCalls===0,'Manual pending approval was not deferred and released');
  holdCheckpoint=false;finalCheckpoint();await first;
  await settled(()=>nativeCalls===1,'Ordinary Review-to-Delivery did not finish');
  assert(modelCalls===1,'Extra model invocation on ordinary delivery');
  // A handoff left by a process interruption is retained but cannot become
  // eligible unless its producing checkpoint explicitly completed.
  add('publish','interrupted-review',{reviewedSha:reviewed,sourceBranch:branch,reviewRun:'interrupted-review'});
  const interrupted:AutomationLog={automationId:review.id,repositoryId:repo,runId:'interrupted-review',kind:'agent',status:'running',createdAt:Date.now(),command:'Review',stdout:'',stderr:'',response:'',activity:''};
  await originalWrite(interrupted);
  await dispatch();assert(!lookup('publish','interrupted-review')?.claimed,'Interrupted producer was claimed');
  await originalWrite({...interrupted,status:'error',emittedHandoffs:['publish']});
  await dispatch();assert(nativeCalls===1&&modelCalls===1&&!lookup('publish','interrupted-review')?.claimed,'Failed producer dispatched or invoked a correction');
  pending.splice(pending.findIndex(item=>item.id==='interrupted-review'),1);


  scenario='legacy';await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
  await settled(()=>nativeCalls===2,'Legacy approval did not finish');
  assert(modelCalls===2,'Legacy delivery invoked another agent');

  scenario='fallback';await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
  await settled(()=>fallbackCalls===1,'Fallback did not dispatch');
  assert(nativeCalls===3&&modelCalls===4,'Fallback routing duplicated a model invocation');

  scenario='ordinary';failOnce=true;
  await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
  await settled(()=>blockedAutomationRuns(native.id).length===1,'Native failure was not retained for retry');
  await retryBlockedAutomation(blockedAutomationRuns(native.id)[0]);
  await settled(()=>nativeCalls===5,'Retry did not complete');
  assert(modelCalls===5,'Native retry invoked an agent');

  scenario='release';await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
  await settled(()=>releaseCalls===1,'Release-ready continuation did not run');
  assert(nativeCalls===6&&modelCalls===6,'Release continuation duplicated model invocation');

  scenario='ordinary';stage=true;
  const stopArchitect=startArchitectDispatch();
  await initializeArchitectState();
  savePrompt({...review,architectureReview:true});
  savePrompt(rule({id:'maintain',title:'Architect',kind:'prompt',target:'new',prompt:'Fixture Architect',architectureRole:'maintain',handoffName:'architecture-reviewed'}));
  savePrompt(rule({id:'architecture-review',title:'Architecture Review',kind:'prompt',target:'new',prompt:'Fixture Architecture Review',architectureRole:'review',handoffName:'architecture-check'}));
  savePrompt(rule({id:'repair',title:'Architecture Repair',kind:'prompt',target:'new',prompt:'Fixture Repair',architectureRole:'repair',handoffName:'architecture-repair'}));
  // Hold the project's interactive turn while a complete commit + handoff
  // maintenance input reaches the durable coordinator.
  savePrompt({...savedPrompts().find(job=>job.id==='maintain')!,conditions:['commit','handoff']});
  await enqueueArchitectTurn([repo,{id:identity.id,label:identity.label,provider:'copilot'},'Fixture interactive','analyze',undefined,[],undefined,false,false,undefined,'Architect',undefined,undefined,undefined,'Fixture instructions',false,true,true]);
  await wait(()=>interactiveStarted&&architectProjectBusy(repo),'Interactive Architect turn did not start');
  await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
  await recordConditionEvent(repo,'commit',Date.now(),{branch,sha:reviewed});
  await dispatch();await pause();
  assert(pending.some(item=>item.name==='architecture-reviewed'&&!item.claimed&&!item.retained),'Queued maintenance consumed its handoff during an interactive turn');
  assert(!calls.some(call=>call.prompt.includes('Fixture Architect')&&!call.prompt.includes('Fixture Architecture Review')),'Maintenance invoked while interactive Architect was working');
  releaseInteractive!();
  await settled(()=>nativeCalls===7,'Staged architecture child did not dispatch');
  assert(modelCalls===9,'Staged path duplicated the delivery agent');
  const interactive=calls.find(call=>!call.context&&call.prompt.includes('Fixture interactive'))!;
  const automated=calls.find(call=>call.prompt.includes('Fixture Architect')&&!call.prompt.includes('Fixture Architecture Review'))!;
  assert(!interactive.context&&interactive.mode==='analyze','Interactive turn inherited automation authority');
  assert(automated.prompt.includes('Fixture interactive')&&automated.prompt.includes('Interactive decision recorded'),'Maintenance lost authored interactive context');
  assert(automated.context?.commit===reviewed&&automated.context?.runId&&automated.mode==='full'&&automated.account===identity.id,'Queued maintenance lost checkout, exact SHA, permission or account');
  assert(currentAgentChats().some(chat=>chat.interactiveArchitect&&chat.session?.sessionId==='interactive-architect'),'Canonical interactive session was lost');
  savePrompt({...savedPrompts().find(job=>job.id==='maintain')!,conditions:['handoff']});

  scenario='selective';
  await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
  await settled(()=>nativeCalls===8,'Selective direct delivery did not finish');
  assert(modelCalls===10,'Selective approval invoked Architect');

  for(const [next,expectedModels] of [['needed',3],['uncertain',3],['no-change',2],['mechanical',2],['repair',5]] as const){
    scenario=next;
    const previousNative=nativeCalls,previousModels=modelCalls;
    await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
    await settled(()=>nativeCalls===previousNative+1,next+' approval did not finish');
    assert(modelCalls===previousModels+expectedModels,next+' invoked an unexpected number of models');
    if(next==='no-change')assert(currentAgentChats().some(chat=>chat.architectTurn?.outcome?.kind==='noChange'),'No-change Architect outcome was not recorded for context filtering');
    if(next==='mechanical')assert(currentAgentChats().some(chat=>chat.architectTurn?.outcome?.kind==='updated'&&chat.architectTurn.outcome.commit===child&&chat.architectTurn.outcome.paths.includes('docs/notes.md')),'Verified documentation reference was not recorded');
  }

  savePrompt({...savedPrompts().find(job=>job.id==='review')!,emitsHandoffs:['(publish)','(revise)']});
  for(const next of ['revise','blocked']){
    scenario=next;
    const before=(await api.listAutomationLogs(review.id)).map(log=>log.runId);
    await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
    const entries=(await api.listAutomationLogs(review.id)).filter(log=>!before.includes(log.runId));
    const entry=await api.readAutomationLog(review.id,repo,entries[0].runId);
    assert(entry.reviewVerdictStatus==='complete'&&entry.reviewVerdict?.disposition===next,next+' verdict completeness was not recorded');
  }

  stopArchitect();

  // Simulate a lost response after the native effect was completed. The
  // automatic retry must reclaim the original approval and receive its receipt.
  stage=false;scenario='ordinary';savePrompt(review);
  const originalDeliver=api.deliverAutomationApproval,originalRetryHandoff=api.retryHandoff,originalReserve=api.reserveAutomationRetry;
  const originalCalls=nativeCalls,originalModels=modelCalls;
  type DeliveryArgs=Parameters<typeof api.deliverAutomationApproval>;
  let firstDelivery:DeliveryArgs|undefined;
  let savedReceipt:Awaited<ReturnType<typeof api.deliverAutomationApproval>>|undefined;
  let reconciled=0,successorId:string|undefined;
  const reclaimed:string[][]=[];
  api.deliverAutomationApproval=async(...args)=>{
    if(!firstDelivery){
      firstDelivery=args;
      savedReceipt={...await originalDeliver(...args),input:{schema:1,sourceBranch:branch,deliverySha:reviewed}};
      throw Error('Fixture response lost after delivery');
    }
    const [repository,route,id,runId,outputs,allowMerge]=args;
    assert(repository===firstDelivery[0]&&route===firstDelivery[1]&&id===firstDelivery[2],'Automatic delivery retry changed original project, route or approval');
    assert(runId===successorId&&runId!==firstDelivery[3],'Automatic delivery retry lost its reserved successor');
    assert(JSON.stringify(outputs)===JSON.stringify(firstDelivery[4])&&allowMerge===firstDelivery[5],'Automatic delivery retry changed the saved delivery settings');
    assert(lookup(route,id)?.claimed,'Automatic delivery retry did not hold the original approval claim');
    reconciled++;nativeCalls++;
    return {...savedReceipt!,disposition:'alreadyDelivered'};
  };
  api.retryHandoff=async(repository,route,id)=>{
    reclaimed.push([repository,route,id]);
    return originalRetryHandoff(repository,route,id);
  };
  try{
    await runSavedPrompt(review.id,true,repo,undefined,undefined,branch,reviewed);
    await settled(()=>blockedAutomationRuns(native.id).length===1,'Uncertain native delivery was not retained');
    const failed=blockedAutomationRuns(native.id)[0];
    assert(failed.recovery?.category==='uncertainEffect'&&failed.runId===firstDelivery?.[3],'Lost delivery response did not retain uncertain recovery');
    assert(failed.retry?.incoming?.id===firstDelivery?.[2]&&failed.retry?.incoming?.name===firstDelivery?.[1]&&failed.retry?.incoming?.repositoryId===repo,'Uncertain delivery lost its original approval');
    assert(lookup(firstDelivery![1],firstDelivery![2])?.retained,'Uncertain delivery approval was not retained');
    api.reserveAutomationRetry=async(log,input,revision,successor,automatic,deferred)=>{
      assert(log.automationId===native.id&&log.repositoryId===repo&&log.runId===failed.runId,'Automatic delivery reserved a different original run');
      assert(automatic&&!deferred&&input===failed.recoveryInput&&revision===failed.definitionRevision,'Automatic delivery changed the exact retry reservation');
      successorId=successor;
      return originalReserve(log,input,revision,successor,automatic,deferred);
    };
    const editedDelivery={...native,handoffName:'integrate',deliveryMerge:true,emitsHandoffs:['(delivery-fallback)']};
    savePrompt({...editedDelivery,enabled:false});
    await resumeInterruptedAutomations();
    assert(reconciled===0&&!successorId,'Disabled delivery reconciled automatically');
    savePrompt(editedDelivery);
    await resumeInterruptedAutomations();
    assert(reconciled===1&&nativeCalls===originalCalls+2&&modelCalls===originalModels+1,'Uncertain delivery did not reconcile once without a new model turn');
    assert(JSON.stringify(reclaimed)===JSON.stringify([[repo,firstDelivery![1],firstDelivery![2]]]),'Automatic delivery reclaimed a different handoff');
    const parent=await api.readAutomationLog(native.id,repo,failed.runId);
    const successor=await api.readAutomationLog(native.id,repo,successorId!);
    const receipt=JSON.parse(successor.response);
    assert(parent.recovery?.disposition==='recovered'&&parent.recovery.reference===successor.runId&&successor.previousRunId===failed.runId,'Automatic delivery lost retry lineage');
    assert(successor.status==='completed'&&successor.recoveryInput===failed.recoveryInput&&successor.handoffId===firstDelivery![2]&&successor.handoffName===firstDelivery![1]&&successor.branch===branch&&successor.commitSha===reviewed,'Reconciled delivery changed the original execution context');
    assert(receipt.disposition==='alreadyDelivered'&&receipt.emissionId===savedReceipt?.emissionId&&receipt.approvalRun===savedReceipt?.approvalRun&&receipt.verifiedTip===reviewed,'Automatic reconciliation lost its original delivery receipt');
    await resumeInterruptedAutomations();
    assert(reconciled===1&&!blockedAutomationRuns(native.id).length,'Completed native reconciliation was retried again');
  }finally{
    api.deliverAutomationApproval=originalDeliver;api.retryHandoff=originalRetryHandoff;api.reserveAutomationRetry=originalReserve;
  }
  (window as any).__savedPromptCheck={passed:true,checks:'ordinary and staged Review, selective bypass, needed/uncertain, no-change, mechanical review, repair, durable checkpoint delay, legacy, fallback, retry and release-ready; automatic reconciliation of original delivery context and receipt; no delivery model calls',nativeCalls,modelCalls};
}
fixture().catch(error=>(window as any).__savedPromptCheck={passed:false,error:String(error)});
