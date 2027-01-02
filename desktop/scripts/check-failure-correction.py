"""Follow project failures through the persistent App correction agent in WebKitGTK.

Native commands are replaced, so no provider is contacted. Like the real app, they
know nothing about the "app" placeholder project. Requires the existing Vite server
on 127.0.0.1:3000 (or CERBERUS_FIXTURE_URL).
"""
import sys
from webkit_fixture import run_fixture

script = r"""
(async()=>{
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 const pause=(ms=50)=>new Promise(resolve=>setTimeout(resolve,ms));
 window.__correctionStage='load';
 const head='a'.repeat(40);
 const identities=[{id:'claude:one',provider:'claude',label:'Claude one',connected:true,detail:''},{id:'cursor:one',provider:'cursor',label:'Cursor one',connected:true,detail:''}];
 const settings={defaultAccounts:{claude:'claude:one',cursor:'cursor:one'},repositories:{}};
 const logs=new Map(),asked=[],worked=[];
 const key=item=>[item.automationId,item.repositoryId,item.runId].join();
 let fails='',answer;
 const native={
  list_repositories:()=>['p1','p2'].map(id=>({id,displayName:'Project '+id,localPath:'/tmp/'+id,localPresent:true})),list_identities:()=>[],agent_profiles:()=>[],agent_conversations:()=>[],
  chatgpt_settings:()=>({defaultAccount:null,initialized:true,repositories:{}}),external_identity_snapshot:()=>({identities,settings}),
  repository_commit_state:()=>({head,branch:'wip',reflog:''}),branch_sync_status:()=>({upstream:null,ahead:0,behind:0}),watch_automation_repositories:()=>[],
  active_plans:()=>[],has_pending_handoff:()=>false,list_matching_handoffs:()=>[],
  write_automation_log:({entry})=>{logs.set(key(entry),structuredClone(entry));},
  read_automation_log:args=>{const entry=logs.get(key(args));if(!entry)throw 'Automation log not found';return structuredClone(entry);},
  list_automation_logs:args=>structuredClone([...logs.values()].filter(item=>item.automationId===args.automationId).sort((a,b)=>b.createdAt-a.createdAt)),
  reserve_automation_retry:args=>({state:'reserved',successorId:args.successorId}),
  run_new_agent_conversation:args=>{worked.push(args);return {text:fails?fails+'\n\nCERBERUS_DISPOSITION: BLOCKED':'Done',sessionId:args.sessionId||'work-'+worked.length};},
  run_cerberus_agent:args=>{asked.push(args);return {text:JSON.stringify(answer),sessionId:args.sessionId||'kept-session'};},
 };
 let callback=0;
 window.__TAURI_INTERNALS__={transformCallback:()=>++callback,unregisterCallback:()=>{},invoke:async(command,args)=>{
  if(args?.repositoryId==='app'&&!command.includes('automation_log'))throw 'Query returned no rows';
  return native[command]?native[command](args):null;
 }};
 const wait=async fn=>{for(let i=0;i<120;i++){const value=await fn();if(value)return value;await pause();}throw Error('Timed out at '+window.__correctionStage+': '+fn+' '+JSON.stringify([...logs.values()].map(item=>[item.title,item.status,item.stderr])));};
 localStorage.clear();
 const scheduler=await import('/src/lib/savedPrompts.ts');
 await(await import('/src/lib/externalIdentities.ts')).refreshExternalIdentities(true);
 for(const job of scheduler.savedPrompts())scheduler.removePrompt(job.id);
 const base={kind:'prompt',target:'new',threadId:'',editor:'vscode',enabled:true,minutes:60,nextAt:0};
 scheduler.savePrompt({...base,id:'fix',title:'Correct failures',scope:'app',approval:'unattended',provider:'cursor',model:'grok',mode:'edit',prompt:'First instructions',followUpPrompt:'Later instructions',
  reuseSession:true,repositoryId:'',repositoryIds:[],trigger:'automationFailed',conditions:['automationFailed']});
 const project=(id,repositoryId)=>scheduler.savePrompt({...base,id,title:'Work '+id,provider:'claude',prompt:'Original action '+id,repositoryId,repositoryIds:[repositoryId],trigger:'commit',conditions:['commit'],commitBranch:'*'});
 const runs=id=>[...logs.values()].filter(item=>item.automationId===id).sort((a,b)=>a.createdAt-b.createdAt);
 const fail=async(id,repositoryId,reason)=>{fails=reason;await scheduler.runSavedPrompt(id,true,repositoryId);};

 window.__correctionStage='first failure';
 project('one','p1');answer={diagnosis:'The branch has no upstream.',disposition:'keep',replacement:null};
 await fail('one','p1','The branch has no upstream.');
 await wait(()=>runs('fix').some(item=>item.status!=='running'));
 assert(runs('fix')[0].status==='completed','The correction agent did not run: '+runs('fix')[0].stderr);
 assert(asked.length===1&&!asked[0].sessionId&&asked[0].conversation==='fix'&&asked[0].model==='grok'&&asked[0].prompt.includes('First instructions'),'The first diagnosis did not start the conversation');
 await wait(()=>runs('one')[0].triage?.diagnosis==='The branch has no upstream.');

 window.__correctionStage='second failure in another project';
 project('two','p2');answer={diagnosis:'The action names a missing tool.',disposition:'retry',replacement:'Corrected action'};
 await fail('two','p2','Unknown tool.');fails='';
 await wait(()=>asked.length===2);
 assert(asked[1].sessionId==='kept-session'&&asked[1].prompt.includes('Later instructions')&&!asked[1].prompt.includes('First instructions'),'The second diagnosis did not continue the conversation');
 await wait(()=>worked.length===3);
 assert(worked[2].prompt.includes('Corrected action'),'The corrected action was not retried');
 assert(scheduler.savedPrompts().find(job=>job.id==='two').prompt==='Corrected action'&&scheduler.savedPrompts().find(job=>job.id==='one').prompt==='Original action one','The correction changed the wrong action');
 await wait(()=>runs('two').at(-1).status==='completed'&&runs('fix').every(item=>item.status==='completed'));
 window.__savedPromptCheck={passed:true};
})().catch(error=>window.__savedPromptCheck={passed:false,stage:window.__correctionStage,error:String(error)});
"""

sys.exit(run_fixture(script, timeout=50, ephemeral=True, timeout_stage="window.__correctionStage"))
