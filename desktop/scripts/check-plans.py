"""Run a plan from its first draft to its coordinator in WebKitGTK.

Native commands are replaced, so no provider is contacted. Requires the existing
Vite server on 127.0.0.1:3000 (or CERBERUS_FIXTURE_URL).
"""
import sys
from webkit_fixture import run_fixture

script = r"""
(async()=>{
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 const pause=(ms=60)=>new Promise(resolve=>setTimeout(resolve,ms));
 window.__planStage='load';
 const wait=async fn=>{for(let i=0;i<120;i++){const value=await fn();if(value)return value;await pause();}throw Error('Timed out at '+window.__planStage+': '+fn+' '+document.querySelector('.saved-prompts')?.innerText.slice(-700));};
 const head='a'.repeat(40);
 const repositories=['p1','p2'].map(id=>({id,displayName:'Project '+id,localPath:'/tmp/'+id,localPresent:true}));
 const identities=[{id:'claude:one',provider:'claude',label:'Claude one',connected:true,detail:''},{id:'cursor:one',provider:'cursor',label:'Cursor one',connected:true,detail:''}];
 const settings={defaultAccounts:{claude:'claude:one',cursor:'cursor:one'},repositories:{}};
 const catalogs={claude:{models:[{model:'opus',displayName:'Opus fixture',isDefault:false,defaultReasoningEffort:'',supportedReasoningEfforts:[{reasoningEffort:'high',description:''}]}]},
  cursor:{models:[{model:'grok',displayName:'Grok fixture',isDefault:false,defaultReasoningEffort:'',supportedReasoningEfforts:[]}]}};
 const plans=[],handoffs=[],runs=[],unknown=new Set();
 const flagged=(item,variables)=>(variables||[]).every(name=>item.flags.includes(name));
 const waiting=args=>handoffs.filter(item=>item.state==='pending'&&item.repositoryId===args.repositoryId&&item.name===args.name&&flagged(item,args.variables));
 const plan=args=>plans.find(item=>item.id===args.id&&item.repositoryId===args.repositoryId);
 const native={
  list_repositories:()=>repositories,list_identities:()=>[],agent_profiles:()=>[],agent_conversations:()=>[],
  chatgpt_settings:()=>({defaultAccount:null,initialized:true,repositories:{}}),external_identity_snapshot:()=>({identities,settings}),
  provider_capabilities:args=>catalogs[args.provider],script_runtime_settings:()=>({preset:'bash'}),read_architect_state:()=>({revision:0,document:null}),
  repository_commit_state:()=>({head,branch:'wip',reflog:''}),watch_automation_repositories:()=>[],list_automation_logs:()=>[],
  active_plans:()=>plans.filter(item=>item.status==='active'),list_plans:args=>plans.filter(item=>item.repositoryId===args.repositoryId),
  save_plan:({repositoryId,plan:input})=>{
   let saved=input.id&&plans.find(item=>item.id===input.id);
   if(!saved){const id=input.title.toLowerCase().replaceAll(' ','-');saved={id,repositoryId,status:'draft',flag:'plan_'+id.replaceAll('-','_'),checkpoints:[]};plans.unshift(saved);}
   Object.assign(saved,input,{id:saved.id});return saved;
  },
  set_plan_status:args=>{if(args.status==='active'&&plans.some(item=>item.status==='active'&&item.repositoryId===args.repositoryId))throw 'Pause or finish the other plan first.';plan(args).status=args.status;return plan(args);},
  delete_plan:args=>{plans.splice(plans.indexOf(plan(args)),1);},
  has_pending_handoff:args=>waiting(args).length>0,
  list_matching_handoffs:args=>waiting(args).map(item=>({id:item.id,preview:item.id,retained:false})),
  claim_selected_handoff:args=>{const item=waiting(args).find(item=>item.id===args.id);if(!item)throw 'Unavailable';item.state='claimed';return {id:item.id,path:'/handoffs/'+item.id};},
  handoff_output_path:args=>'/out/'+args.name+'/'+args.runId,finish_handoff:args=>{handoffs.find(item=>item.id===args.id).state='finished';},
  publish_handoff:args=>{handoffs.push({id:args.runId,name:args.name,repositoryId:args.repositoryId,flags:[...runs.at(-1).flags,'accepted'],state:'pending'});return true;},
  run_new_agent_conversation:args=>{runs.push({...args,flags:handoffs.find(item=>args.prompt.includes('/handoffs/'+item.id))?.flags||[]});return {text:'Reply '+runs.length,sessionId:args.sessionId||'session-'+runs.length};},
 };
 let callback=0;
 window.__TAURI_INTERNALS__={transformCallback:()=>++callback,unregisterCallback:()=>{},invoke:async(command,args)=>{
  if(native[command])return native[command](args);
  unknown.add(command);return null;
 }};
 localStorage.clear();
 const React=(await import('/node_modules/.vite/deps/react.js')).default;
 const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
 const scheduler=await import('/src/lib/savedPrompts.ts');
 const planStore=await import('/src/lib/plans.ts');
 const {SavedPromptsPanel}=await import('/src/components/SavedPromptsPanel.tsx');
 await(await import('/src/lib/externalIdentities.ts')).refreshExternalIdentities(true);
 for(const job of scheduler.savedPrompts())scheduler.removePrompt(job.id);
 window.__planStage='default roles';
 const stop=scheduler.startSavedPromptScheduler();
 const roles=()=>scheduler.savedPrompts().filter(job=>job.scope==='plan');
 assert(roles().map(job=>job.planRole).sort().join()==='coordinator,reviewer','Default plan roles were not created: '+roles().map(job=>job.title));
 assert(roles().every(job=>job.enabled&&job.reuseSession&&job.followUpPrompt&&!job.repositoryIds.length),'Default roles are not reusable');

 document.getElementById('root').style.display='none';
 const mount=document.createElement('main');mount.style.cssText='display:block;height:100vh;padding:8px;box-sizing:border-box';document.body.append(mount);
 const root=createRoot(mount);
 const graphCache={get:()=>undefined,set:()=>{},has:()=>false,delete:()=>{}};
 function Page(){
  const [project,setProject]=React.useState('p1'),[selected,setSelected]=React.useState('');
  return React.createElement('section',{className:'automation-page',style:{height:'100%',display:'grid'}},React.createElement(SavedPromptsPanel,{scope:'plan',graphCache,repositories,profiles:[],chatgptSettings:{defaultAccount:null,repositories:{}},
   external:{identities,settings},identities:[],initialRepositoryId:project,onProjectChange:setProject,selectedAutomation:selected,setSelectedAutomation:setSelected}));
 }
 root.render(React.createElement(Page));
 const pane=await wait(()=>mount.querySelector('.plans-pane'));
 assert(!mount.querySelector('.automation-topology'),'Plan scope shows a project graph');
 const button=(scope,text)=>[...scope.querySelectorAll('button')].find(item=>item.textContent.trim()===text);
 const row=id=>mount.querySelector('[data-plan-id="'+id+'"]');
 const dialog=()=>document.querySelector('.plan-dialog');
 const type=(node,value)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));};
 const choose=async(label,value)=>{(await wait(()=>{const item=document.querySelector('[aria-label="'+label+'"]');return item&&!item.disabled&&item;})).click();
  const option=await wait(()=>[...document.querySelectorAll('[role=option]')].find(item=>item.dataset.value===value));option.click();await wait(()=>!document.querySelector('[role=option]'));await pause();};

 window.__planStage='write a plan';
 await wait(()=>pane.textContent.includes('No plans yet.'));
 button(pane,'New plan').click();await wait(dialog);
 assert(button(dialog(),'Save plan').disabled,'An empty plan can be saved');
 type(dialog().querySelector('[aria-label="Plan title"]'),'Split routing');
 type(dialog().querySelector('[aria-label="Plan text"]'),'Task 1 then task 2.');
 await choose('Coordinator agent','claude');await wait(()=>[...document.querySelectorAll('.plan-role')][0].textContent.includes('Provider default'));
 await pause(200);await choose('Coordinator model','opus');await choose('Coordinator reasoning','high');
 await choose('Reviewer agent','cursor');await pause(200);await choose('Reviewer model','grok');
 for(const zoom of ['1','1.4','1.5']){
  document.documentElement.style.setProperty('--ui-zoom',zoom);window.dispatchEvent(new Event('resize'));await pause();
  const box=dialog().getBoundingClientRect(),content=dialog().querySelector('.automation-dialog-content');
  assert(box.left>=-1&&box.right<=innerWidth+1&&box.top>=-1&&box.bottom<=innerHeight+1&&content.scrollWidth<=content.clientWidth+1,'Plan dialog does not fit at '+zoom);
 }
 document.documentElement.style.setProperty('--ui-zoom','1');window.dispatchEvent(new Event('resize'));
 button(dialog(),'Save plan').click();await wait(()=>!dialog());await wait(()=>row('split-routing'));
 assert(row('split-routing').textContent.includes('Claude · opus · high')&&row('split-routing').textContent.includes('Cursor · grok'),'Plan row does not show its models');

 window.__planStage='nothing runs before the start';
 const ready=(id,flag)=>handoffs.push({id,name:'checkpoint-ready',repositoryId:'p1',flags:[flag],state:'pending'});
 ready('first','plan_split_routing');
 await scheduler.checkSavedPromptSchedule();await pause(200);assert(!runs.length,'A draft plan started an agent');

 window.__planStage='review and coordinate';
 button(row('split-routing'),'Start').click();await wait(()=>row('split-routing').dataset.planStatus==='active');
 await scheduler.checkSavedPromptSchedule();
 await wait(()=>runs.length===2);
 const [review,decision]=runs;
 assert(review.provider==='cursor'&&review.model==='grok'&&review.mode==='full','Reviewer did not use the plan\'s model');
 assert(review.prompt.includes('Task 1 then task 2.')&&review.prompt.includes('/handoffs/first')&&review.prompt.includes('/out/checkpoint-reviewed/'),'Reviewer lacks the plan or its handoffs');
 assert(decision.provider==='claude'&&decision.model==='opus'&&decision.reasoningEffort==='high'&&decision.mode==='analyze','Coordinator did not use the plan\'s model');
 assert(decision.prompt.includes('You coordinate the plan above')&&!decision.sessionId,'Coordinator did not start with its role');
 await wait(()=>handoffs.every(item=>item.state==='finished'));

 window.__planStage='later events';
 ready('second','plan_split_routing');await scheduler.checkSavedPromptSchedule();await wait(()=>runs.length===4);
 assert(runs[2].sessionId==='session-1'&&runs[2].prompt.includes('Another checkpoint is ready')&&!runs[2].prompt.includes('Task 1 then task 2.'),'Reviewer did not continue its conversation');
 assert(runs[3].sessionId==='session-2'&&runs[3].prompt.includes('Another checkpoint review has finished'),'Coordinator did not continue its conversation');
 await wait(()=>handoffs.every(item=>item.state==='finished'));

 window.__planStage='change a paused plan';
 button(row('split-routing'),'Pause').click();await wait(()=>row('split-routing').dataset.planStatus==='paused');
 ready('third','plan_split_routing');await scheduler.checkSavedPromptSchedule();await pause(200);assert(runs.length===4,'A paused plan started an agent');
 button(row('split-routing'),'Edit').click();await wait(dialog);type(dialog().querySelector('[aria-label="Plan text"]'),'Task 2 comes first.');await pause();
 button(dialog(),'Save plan').click();await wait(()=>!dialog());
 button(row('split-routing'),'Resume').click();await wait(()=>row('split-routing').dataset.planStatus==='active');
 await scheduler.checkSavedPromptSchedule();await wait(()=>runs.length===6);
 assert(runs[4].sessionId==='session-1'&&runs[4].prompt.includes('Task 2 comes first.'),'A changed plan did not reach the kept conversation');
 await wait(()=>handoffs.every(item=>item.state==='finished'));

 window.__planStage='another plan';
 button(row('split-routing'),'View').click();await wait(dialog);
 assert(dialog().querySelector('[aria-label="Plan text"]').readOnly&&!button(dialog(),'Save plan'),'A running plan can be changed');
 document.querySelector('[aria-label="Close plan"]').click();await wait(()=>!dialog());
 button(pane,'New plan').click();await wait(dialog);
 type(dialog().querySelector('[aria-label="Plan title"]'),'Second');type(dialog().querySelector('[aria-label="Plan text"]'),'Something else.');
 await choose('Coordinator agent','claude');await choose('Reviewer agent','cursor');button(dialog(),'Save plan').click();await wait(()=>!dialog());await wait(()=>row('second'));
 button(row('second'),'Start').click();await wait(()=>pane.querySelector('[role=alert]')?.textContent.includes('other plan'));
 button(row('split-routing'),'Pause').click();await wait(()=>row('split-routing').dataset.planStatus==='paused');
 ready('stray','plan_split_routing');
 button(row('second'),'Start').click();await wait(()=>row('second').dataset.planStatus==='active');
 await scheduler.checkSavedPromptSchedule();await pause(200);assert(runs.length===6,'A plan picked up another plan\'s checkpoint');
 ready('own','plan_second');await scheduler.checkSavedPromptSchedule();await wait(()=>runs.length===8);
 assert(!runs[6].sessionId&&runs[6].prompt.includes('Something else.')&&!runs[6].prompt.includes('Task 2'),'Plans share a conversation');
 await wait(()=>handoffs.find(item=>item.id==='own').state==='finished');

 window.__planStage='finish';
 button(row('second'),'Finish').click();await wait(()=>row('second').textContent.includes('Finish for good?'));
 assert(row('second').dataset.planStatus==='active','Finish did not ask first');
 button(row('second'),'Finish').click();await wait(()=>row('second').dataset.planStatus==='finished');
 assert(!planStore.activePlan('p1'),'A finished plan still runs');

 window.__planStage='layout';
 plans[0].checkpoints=[{id:'a-rather-long-checkpoint-name-for-a-narrow-pane',revision:3,verdict:'revise',changedAt:1},{id:'next',revision:1,verdict:null,changedAt:2}];
 button(row('split-routing'),'Resume').click();await wait(()=>pane.textContent.includes('Needs changes')&&pane.textContent.includes('In review'));
 for(const zoom of ['1','1.4','1.5']){
  document.documentElement.style.setProperty('--ui-zoom',zoom);window.dispatchEvent(new Event('resize'));await pause(120);
  const list=pane.querySelector('.plan-list');assert(list.scrollWidth<=list.clientWidth+1,'Plans overflow at '+zoom);
  for(const item of pane.querySelectorAll('.plan-row button')){const a=item.getBoundingClientRect(),b=pane.getBoundingClientRect();assert(a.left>=b.left-1&&a.right<=b.right+1,'Plan action clipped at '+zoom);}
 }
 document.documentElement.style.setProperty('--ui-zoom','1');

 window.__planStage='role editor';
 mount.querySelector('[aria-label="Edit Reviewer"]').click();
 const editor=await wait(()=>document.querySelector('[aria-label="Edit automation"]'));
 assert(!editor.querySelector('.automation-repositories,.automation-branch')&&editor.querySelector('[aria-label="Plan role"]').textContent.includes('Reviewer'),'Role editor shows project targeting or no role');
 assert(![...editor.querySelectorAll('.automation-type button')].some(item=>/Script|Delivery/.test(item.textContent)),'Plan editor offers unsupported actions');
 await choose('Plan role','coordinator');
 assert(editor.querySelector('.automation-validation-hint').textContent.includes('already the coordinator'),'Two automations can hold one role');
 await choose('Plan role','reviewer');const before=JSON.stringify(roles().find(job=>job.planRole==='reviewer').prompt);
 editor.querySelector('footer button:last-child').click();await wait(()=>!document.querySelector('[aria-label="Edit automation"]'));
 const saved=roles().find(job=>job.planRole==='reviewer');
 assert(saved.scope==='plan'&&saved.reuseSession&&JSON.stringify(saved.prompt)===before&&saved.mode==='edit'&&!saved.planId,'Saving the role changed it: '+JSON.stringify(saved));
 stop();root.unmount();
 window.__planCheck={passed:true,unmocked:[...unknown]};
})().catch(error=>window.__planCheck={passed:false,stage:window.__planStage,error:String(error)});
"""

sys.exit(run_fixture(script.replace("window.__planCheck", "window.__savedPromptCheck"), timeout=100, ephemeral=True, timeout_stage="window.__planStage"))
