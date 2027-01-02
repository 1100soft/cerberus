"""Run a plan from its first draft to its completed work in WebKitGTK.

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
 const plans=[],handoffs=[],runs=[],turns=[],answers=[],next=[],unknown=new Set();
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
   if(!saved){const id=input.title.toLowerCase().replaceAll(' ','-');saved={id,repositoryId,status:'draft',flag:'plan_'+id.replaceAll('-','_'),assignment:null,tip:head};plans.unshift(saved);}
   Object.assign(saved,input,{id:saved.id});saved.progress=saved.tasks.map(task=>({id:task.id,title:task.title,state:task.dependsOn.length?'waiting':'ready',attempts:0,rounds:0}));return saved;
  },
  set_plan_status:args=>{if(args.status==='active'&&plans.some(item=>item.status==='active'&&item.repositoryId===args.repositoryId))throw 'Pause or finish the other plan first.';Object.assign(plan(args),{status:args.status},args.status==='active'?{note:undefined}:{});answers.push(args.answer);return plan(args);},
  finish_plan_turn:({turn,output})=>{turns.push(turn);output.onmessage({stream:'stdout',text:'check output'});return next.shift()?.(turn)||{sent:[]};},
  automation_checkout_status:()=>null,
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
 assert(roles().map(job=>job.planRole).sort().join()==='coordinator,implementer,reviewer','Default plan roles were not created: '+roles().map(job=>job.title));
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
 const field=label=>document.querySelector('[aria-label="'+label+'"]');
 const choose=async(label,value)=>{(await wait(()=>{const item=document.querySelector('[aria-label="'+label+'"]');return item&&!item.disabled&&item;})).click();
  const option=await wait(()=>[...document.querySelectorAll('[role=option]')].find(item=>item.dataset.value===value));option.click();await wait(()=>!document.querySelector('[role=option]'));await pause();};

 window.__planStage='write a plan';
 await wait(()=>pane.textContent.includes('No plans yet.'));
 button(pane,'New plan').click();await wait(dialog);
 assert(button(dialog(),'Save plan').disabled,'An empty plan can be saved');
 type(dialog().querySelector('[aria-label="Plan title"]'),'Split routing');
 type(field('Plan text'),'Extract first, then load lazily.');
 await choose('Coordinator agent','claude');await wait(()=>[...document.querySelectorAll('.plan-role')][0].textContent.includes('Provider default'));
 await pause(200);await choose('Coordinator model','opus');await choose('Coordinator reasoning','high');
 await choose('Reviewer agent','cursor');await pause(200);await choose('Reviewer model','grok');
 await choose('Implementer 1 agent','claude');await pause(200);await choose('Implementer 1 model','opus');
 assert(field('Implementer 1 reasoning').textContent.includes('Any'),'An open reasoning level is not shown as the coordinator\'s choice');
 button(dialog(),'Add implementer').click();await wait(()=>field('Implementer 2 agent'));await choose('Implementer 2 agent','cursor');await pause(200);await choose('Implementer 2 model','grok');
 button(dialog(),'Add implementer').click();await wait(()=>field('Remove Implementer 3'));field('Remove Implementer 3').click();await wait(()=>!field('Implementer 3 agent'));
 button(dialog(),'Add task').click();await wait(()=>field('Task 1 title'));assert(button(dialog(),'Save plan').disabled,'A task without a title can be saved');
 type(field('Task 1 title'),'Extract the routes');type(field('Task 1 work'),'Move the table.');type(field('Task 1 checks'),'npm ci && npm test\n\n npm run lint ');
 button(dialog(),'Add task').click();await wait(()=>field('Task 2 title'));type(field('Task 2 title'),'Extract the routes');type(field('Task 2 work'),'Load them lazily.');await pause();
 await choose('Task 2 dependency',[...['new:1']][0]);await wait(()=>field('Remove dependency Extract the routes'));
 for(const zoom of ['1','1.4','1.5']){
  document.documentElement.style.setProperty('--ui-zoom',zoom);window.dispatchEvent(new Event('resize'));await pause();
  const box=dialog().getBoundingClientRect(),content=dialog().querySelector('.automation-dialog-content');
  assert(box.left>=-1&&box.right<=innerWidth+1&&box.top>=-1&&box.bottom<=innerHeight+1&&content.scrollWidth<=content.clientWidth+1,'Plan dialog does not fit at '+zoom);
 }
 document.documentElement.style.setProperty('--ui-zoom','1');window.dispatchEvent(new Event('resize'));
 button(dialog(),'Save plan').click();await wait(()=>!dialog());await wait(()=>row('split-routing'));
 assert(row('split-routing').textContent.includes('Claude · opus · high')&&row('split-routing').textContent.includes('Implementers: Claude · opus, Cursor · grok'),'Plan row does not show its models');
 const [first,second]=plans[0].tasks;
 assert(first.id==='extract-the-routes'&&first.checks.join('|')==='npm ci && npm test|npm run lint'&&second.id==='extract-the-routes-2'&&second.dependsOn.join()===first.id,'Tasks were saved wrongly: '+JSON.stringify(plans[0].tasks));
 assert(Object.keys(first).sort().join()==='checks,dependsOn,id,title,work','The native command refuses other task fields');

 window.__planStage='nothing runs before the start';
 const ready=(id,name,...flags)=>handoffs.push({id,name,repositoryId:'p1',flags,state:'pending'});
 const settled=()=>wait(()=>handoffs.every(item=>item.state==='finished'));
 const taskState=(index,state,implementer)=>Object.assign(plans.find(item=>item.id==='split-routing').progress[index],{state,implementer});
 ready('start','plan-update','plan_split_routing');
 await scheduler.checkSavedPromptSchedule();await pause(200);assert(!runs.length,'A draft plan started an agent');

 window.__planStage='coordinate, implement and review';
 const change='c'.repeat(40),main=plans[0];
 const assign=(attempt,provider,model,effort)=>()=>{
  const id='split-routing--extract-the-routes--'+attempt,flag='task_'+attempt;
  main.assignment={id,flag,implementer:{provider,model,effort},commit:head};taskState(0,'working',main.assignment.implementer);
  ready('assign-'+attempt,'task-assigned',main.flag,flag);return {sent:[{name:'task-assigned',id:'assign-'+attempt}]};
 };
 const submit=id=>()=>{main.assignment.commit=change;taskState(0,'inReview',main.assignment.implementer);ready(id,'checkpoint-ready',main.flag);return {sent:[{name:'checkpoint-ready',id}]};};
 const findings=()=>{taskState(0,'working',main.assignment.implementer);ready('findings','task-assigned',main.flag,main.assignment.flag);return {sent:[{name:'task-assigned',id:'findings'}]};};
 const accept=()=>{main.assignment=null;main.tip=change;taskState(0,'accepted');taskState(1,'ready');ready('accepted','plan-update',main.flag);return {sent:[{name:'plan-update',id:'accepted'}]};};
 const ask=()=>{main.note={kind:'question',text:'Which routes stay eager?'};main.status='paused';return {sent:[],note:main.note};};
 next.push(assign(1,'claude','opus','high'),submit('change-1'),findings,submit('change-2'),accept,ask);
 button(row('split-routing'),'Start').click();
 // Every step starts the next one by itself. Nothing here calls the scheduler again.
 await wait(()=>turns.length===6);await settled();
 assert(turns.map(turn=>turn.role).join()==='coordinator,implementer,reviewer,implementer,reviewer,coordinator','Wrong order of work: '+turns.map(turn=>turn.role));
 const [decide,work,review,rework,rereview,second_]=runs;
 assert(decide.provider==='claude'&&decide.model==='opus'&&decide.reasoningEffort==='high'&&decide.mode==='analyze'&&decide.automationCommit===head,'Coordinator did not use the plan\'s model or commit: '+JSON.stringify({...decide,prompt:''}));
 assert(decide.prompt.includes('You coordinate the plan above')&&decide.prompt.includes('- extract-the-routes-2: Extract the routes (after extract-the-routes)')&&decide.prompt.includes('/handoffs/start'),'Coordinator lacks the plan, its tasks or the event');
 assert(work.provider==='claude'&&work.model==='opus'&&work.reasoningEffort==='high'&&work.mode==='full'&&work.prompt.includes('You implement one task')&&work.prompt.includes('/handoffs/assign-1')&&!work.sessionId,'Implementer did not start as assigned');
 assert(review.provider==='cursor'&&review.model==='grok'&&review.automationCommit===change&&review.prompt.includes('/out/checkpoint-reviewed/')&&!review.sessionId,'Reviewer did not get the change');
 assert(rework.sessionId==='session-2'&&rework.prompt.includes('came back')&&rework.automationCommit===change,'Findings did not reach the same implementer');
 assert(rereview.sessionId==='session-3'&&rereview.prompt.includes('Another change is ready')&&!rereview.prompt.includes('Extract first, then'),'Reviewer did not continue its conversation');
 assert(second_.sessionId==='session-1'&&second_.prompt.includes('needs your next decision')&&second_.automationCommit===change,'Coordinator did not continue from the accepted work');
 assert(turns[1].assignment===turns[3].assignment&&turns[1].checkout&&turns[1].checkout===turns[3].checkout&&turns[1].runId!==turns[3].runId,'Revision lost its assignment or worktree: '+JSON.stringify(turns));
 assert(!unknown.has('publish_handoff')&&turns[0].response==='Reply 1','The coordinator\'s answer was not passed on');

 window.__planStage='answer a question';
 await wait(()=>row('split-routing').textContent.includes('Needs an answer')&&row('split-routing').textContent.includes('Which routes stay eager?'));
 ready('resumed','plan-update','plan_split_routing');
 await scheduler.checkSavedPromptSchedule();await pause(200);assert(runs.length===6,'A paused plan started an agent');
 button(row('split-routing'),'Edit').click();await wait(dialog);type(field('Plan text'),'The home route stays eager.');await pause();
 button(dialog(),'Save plan').click();await wait(()=>!dialog());
 type(field('Answer for Split routing'),'Only the home route');await pause();
 next.push(assign(2,'cursor','grok'));next.push(()=>({sent:[]}));
 button(row('split-routing'),'Resume').click();await wait(()=>turns.length===8);await settled();
 assert(answers.at(-1)==='Only the home route','The answer was not sent');
 assert(runs[6].sessionId==='session-1'&&runs[6].prompt.includes('The home route stays eager.'),'A changed plan did not reach the kept conversation');
 assert(runs[7].provider==='cursor'&&!runs[7].reasoningEffort&&!runs[7].sessionId,'A new assignment reused the earlier implementer');

 window.__planStage='another plan';
 button(row('split-routing'),'View').click();await wait(dialog);
 assert(dialog().querySelector('[aria-label="Plan text"]').readOnly&&!button(dialog(),'Save plan'),'A running plan can be changed');
 document.querySelector('[aria-label="Close plan"]').click();await wait(()=>!dialog());
 button(pane,'New plan').click();await wait(dialog);
 type(dialog().querySelector('[aria-label="Plan title"]'),'Second');type(field('Plan text'),'Something else.');
 await choose('Coordinator agent','claude');await choose('Reviewer agent','cursor');button(dialog(),'Save plan').click();await wait(()=>!dialog());await wait(()=>row('second'));
 button(row('second'),'Start').click();await wait(()=>pane.querySelector('[role=alert]')?.textContent.includes('other plan'));
 button(row('split-routing'),'Pause').click();await wait(()=>row('split-routing').dataset.planStatus==='paused');
 ready('stray','plan-update','plan_split_routing');
 button(row('second'),'Start').click();await wait(()=>row('second').dataset.planStatus==='active');
 await scheduler.checkSavedPromptSchedule();await pause(200);assert(runs.length===8,'A plan picked up another plan\'s event');
 ready('own','plan-update','plan_second');await scheduler.checkSavedPromptSchedule();await wait(()=>runs.length===9);
 assert(!runs[8].sessionId&&runs[8].prompt.includes('Something else.')&&!runs[8].prompt.includes('home route'),'Plans share a conversation');
 await wait(()=>handoffs.find(item=>item.id==='own').state==='finished');

 window.__planStage='finish';
 button(row('second'),'Finish').click();await wait(()=>row('second').textContent.includes('Finish for good?'));
 assert(row('second').dataset.planStatus==='active','Finish did not ask first');
 button(row('second'),'Finish').click();await wait(()=>row('second').dataset.planStatus==='finished');
 assert(!planStore.activePlan('p1'),'A finished plan still runs');

 window.__planStage='layout';
 main.assignment=null;main.note={kind:'complete',text:'All routes load lazily. '+'A long summary line. '.repeat(20),branch:'plan/split-routing'};
 Object.assign(main.progress[0],{title:'a-rather-long-task-name-for-a-narrow-pane'.repeat(2),state:'working',rounds:3,implementer:{provider:'claude',model:'opus',effort:'high'}});
 await wait(()=>{const text=row('split-routing').textContent;return text.includes('Complete')&&text.includes('Branch: plan/split-routing')&&text.includes('In progress · Claude · opus · high · round 3');});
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

sys.exit(run_fixture(script.replace("window.__planCheck", "window.__savedPromptCheck"), timeout=110, ephemeral=True, timeout_stage="window.__planStage"))
