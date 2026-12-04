"""Exercise workflow configuration validation, applying and zoomed layout in WebKitGTK.
Requires the existing Vite server on 127.0.0.1:3000.
"""
import json
import sys
import urllib.request
import gi

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, WebKit2, GLib

urllib.request.urlopen('http://127.0.0.1:3000', timeout=5).close()
script = r"""
(async()=>{
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 const pause=ms=>new Promise(r=>setTimeout(r,ms));
 let stage="load";
 const browserErrors=[];window.addEventListener('error',event=>browserErrors.push(event.error?.stack||event.message));
 const wait=async(fn,attempts=120)=>{window.__automationConfigStage=stage;for(let i=0;i<attempts;i++){const result=fn();if(result)return result;await pause(40);}throw Error('UI timed out at '+stage+': '+document.body.innerText.slice(-1200)+' '+browserErrors.join(' | '));};
 const source=await(await fetch('/src/components/AutomationConfigDialog.tsx')).text();
 const lib=name=>source.match(new RegExp('from "([^"\\n]*/'+name+'\\.ts[^"\\n]*)"'))[1];
 const {api}=await import(lib('api'));const saved=await import(lib('savedPrompts'));
 for(const job of saved.savedPrompts())saved.removePrompt(job.id);
 const config=await import('/src/lib/automationConfig.ts');
 const React=(await import('/node_modules/.vite/deps/react.js')).default;const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
 const {AutomationConfigDialog}=await import('/src/components/AutomationConfigDialog.tsx');
 const original=document.getElementById('root');original.style.display='none';const mount=document.createElement('div');document.body.append(mount);
 let current={schemaVersion:1,revision:'fixture-r1',automations:config.exportAutomationDefinitions(saved.savedPrompts())};
 let draft=JSON.stringify({...current,automations:[...current.automations,{id:'fixture-rule',title:'Fixture rule',kind:'shell',provider:'codex',prompt:'old script',scriptRuntime:{preset:'bash'},enabled:false,repositoryIds:['p1'],conditions:['manual']}]},null,2);
 api.workflowConfigSync=async(rows)=>{current={...current,automations:rows};return {path:'/tmp/fixture-workflows',current,draft,guide:'Fixture guide',schema:{}};};
 api.workflowConfigOpen=async()=>{};
 const root=createRoot(mount);root.render(React.createElement(AutomationConfigDialog,{repositories:[{id:'p1',displayName:'Fixture',localPath:'/tmp/fixture'}],profiles:[{id:'account',provider:'cursor',label:'Fixture account'}],onClose:()=>{}}));
 await wait(()=>[...mount.querySelectorAll('textarea')].some(t=>t.value.includes('fixture-rule')));
 const button=text=>[...mount.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
 assert(button('Apply').disabled,'Apply enabled before validation');
 button('Validate').click();await wait(()=>!button('Apply').disabled);
 assert(mount.innerText.includes('1 added'),'Missing change summary');
 button('Apply').click();await wait(()=>mount.innerText.includes('Applied.'));
 assert(saved.savedPrompts().some(j=>j.id==='fixture-rule'&&!j.enabled),'Proposal not applied or enabled unexpectedly');
 const jsonEditor=mount.querySelector('.automation-dialog-content > .automation-config-editor textarea');
 stage='edit external proposal';
 await wait(()=>!button('Validate').disabled);
 const edited=JSON.parse(jsonEditor.value);
 edited.automations[0].prompt='new script';
 draft=JSON.stringify(edited);
 button('Reload').click();
 await wait(()=>jsonEditor.value.includes('new script')&&!button('Validate').disabled);
 button('Validate').click();await wait(()=>!button('Apply').disabled);
 stage='start blocked fixture';
 let finishRun,runScript;
 api.repositories=async()=>[{id:'p1',displayName:'Fixture',localPath:'/tmp/fixture'}];
 api.runAutomationShell=async(_repository,script)=>{runScript=script;return new Promise(resolve=>{finishRun=resolve;});};
 const running=saved.runSavedPrompt('fixture-rule',true,'p1');
 await wait(()=>finishRun);
 stage='apply during execution';
 button('Apply').click();await wait(()=>saved.savedPrompts().find(job=>job.id==='fixture-rule')?.prompt==='new script');
 assert(runScript==='old script','Applying changed an active execution');
 assert(saved.currentAutomationRuns().some(run=>run.automationId==='fixture-rule'),'Apply stopped the active run');
 finishRun({result:'finished',stdout:'',stderr:''});await running;
 assert(saved.savedPrompts().find(job=>job.id==='fixture-rule')?.prompt==='new script','Run completion overwrote configuration');
 stage='reject stale edits';
 await wait(()=>!button('Validate').disabled);
 button('Validate').click();await wait(()=>!button('Apply').disabled);
 const existing=saved.savedPrompts().find(j=>j.id==='fixture-rule');saved.savePrompt({...existing,title:'Concurrent title'});
 button('Apply').click();await wait(()=>mount.innerText.includes('changed. Reload'));
 assert(saved.savedPrompts().find(j=>j.id==='fixture-rule').title==='Concurrent title','Stale Apply overwrote concurrent edits');
 const details=mount.querySelector('details');details.open=true;await pause(100);
 for(const zoom of [1,1.4,1.5]){
 document.documentElement.style.setProperty('--ui-zoom',String(zoom));document.body.style.zoom=String(zoom);await pause(80);
 const content=mount.querySelector('.automation-dialog-content');content.scrollTop=content.scrollHeight;
 const footer=mount.querySelector('footer'),dialog=mount.querySelector('[role=dialog]');
 assert(dialog.clientHeight<=innerHeight/zoom+20,'Dialog exceeds viewport at '+zoom+' '+JSON.stringify({clientHeight:dialog.clientHeight,innerHeight,maxHeight:getComputedStyle(dialog).maxHeight,zoomVar:getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')}));
 const f=footer.getBoundingClientRect(),d=dialog.getBoundingClientRect();assert(f.bottom<=d.bottom+2,'Footer clipped at '+zoom+' '+JSON.stringify({footer:f.toJSON(),dialog:d.toJSON()}));
 const picker=mount.querySelector('[aria-haspopup="listbox"]');assert(picker,'Account selector missing');picker.scrollIntoView({block:'center'});await pause(60);picker.click();await pause(120);
 assert(document.querySelector('[role="listbox"]'),'App-rendered dropdown missing at '+zoom);
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause(40);
 }
 stage='render topology';
 document.body.style.zoom='';
 document.documentElement.style.setProperty('--ui-zoom','1');
 const {SavedPromptsPanel}=await import('/src/components/SavedPromptsPanel.tsx');
 const {useAutomationGraphPreload}=await import('/src/lib/useAutomationGraph.ts');
 const graphAccounts=[[],{initialized:true,defaultAccount:null,repositories:{}},{identities:[],settings:{defaultAccounts:{},repositories:{}}},[]];
 const schedulerSource=await(await fetch(lib('savedPrompts'))).text();
 const {feedback}=await import(schedulerSource.match(/from "([^"]*\/feedback\.ts[^"]*)"/)[1]);
 const repositories=[{id:'p1',displayName:'Fixture One',localPath:'/tmp/one'},{id:'p2',displayName:'Fixture Two',localPath:'/tmp/two'}];
 const mailboxResolvers=new Map();
 const mailboxReads=new Map();
 feedback.config=id=>new Promise((resolve,reject)=>{
   mailboxReads.set(id,(mailboxReads.get(id)||0)+1);
   mailboxResolvers.set(id,{resolve,reject});
 });
 const base={...existing,trigger:'commit',conditions:['commit'],commitBranch:'*',repositoryId:'p1',repositoryIds:['p1'],emailPriority:1,enabled:false};
 saved.savePrompt({...base,id:'producer',title:'Producer',emitsHandoffs:['(review)']});
 saved.savePrompt({...base,id:'consumer',title:'Consumer',trigger:'handoff',conditions:['handoff'],handoffName:'review',conditionSets:[['handoff'],['commit']],commitContent:'ordinary',commitBranch:'main'});
 saved.savePrompt({...base,id:'consumer-and',title:'AND review',trigger:'handoff',conditions:['handoff','commit'],handoffName:'review',commitContent:'ordinary'});
 saved.savePrompt({...base,id:'consumer-email',title:'Email alternative',trigger:'handoff',conditions:['handoff'],conditionSets:[['handoff'],['feedback']],handoffName:'review',feedbackPath:['Saved Inbox'],emailRecipient:'jobs@example.test'});
 saved.savePrompt({...base,id:'email-source',title:'Email guard',trigger:'feedback',conditions:['feedback'],includeFutureRepositories:true,emitsHandoffs:['triage']});
 saved.savePrompt({...base,id:'email-consumer',title:'Email triage',trigger:'handoff',conditions:['handoff'],includeFutureRepositories:true,requiresMailbox:true,handoffName:'triage',handoffVariables:['screened']});
 saved.savePrompt({...base,id:'plain-producer',title:'Plain producer',trigger:'handoff',conditions:['handoff'],includeFutureRepositories:true,handoffName:'incoming',emitsHandoffs:['ordinary']});
 saved.savePrompt({...base,id:'plain-consumer',title:'Plain consumer',trigger:'handoff',conditions:['handoff'],includeFutureRepositories:true,handoffName:'ordinary'});

 saved.savePrompt({...base,id:'other-project',title:'Other project',repositoryId:'p2',repositoryIds:['p2']});
 saved.savePrompt({...base,id:'mailbox-job',title:'Manual mailbox',trigger:'manual',conditions:['manual'],requiresMailbox:true});
 saved.savePrompt({...base,id:'manual-agent',title:'Manual agent',kind:'prompt',target:'new',trigger:'manual',conditions:['manual'],
   accountsByRepository:{p1:{route:'profile',profile:{id:'fixture',label:'Fixture account',provider:'codex'}}}});
 for(let i=0;i<24;i++)saved.savePrompt({...base,id:'large-'+i,title:'Large graph node '+i,trigger:'handoff',conditions:['handoff'],handoffName:'output-'+(i-1),emitsHandoffs:['output-'+i]});
 const h=React.createElement;
 const graphRequests=[];
 const workerPostMessage=Worker.prototype.postMessage;
 Worker.prototype.postMessage=function(message,...args){
   if(message?.kind==='build'&&message.project?.[2]==='p1')graphRequests.push(message.kind);
   return workerPostMessage.call(this,message,...args);
 };
 function Workspace({open=false,busy=false,initialProject,initialSelection=''}) {
   const [project,setProject]=React.useState(initialProject);
   const [selectedAutomation,setSelectedAutomation]=React.useState(initialSelection);
   const graphCache=useAutomationGraphPreload(repositories,graphAccounts,busy,project);
   if(!open)return h('div',{'data-background-projects':graphCache.has('p1')&&graphCache.has('p2')});
   return h('div',{className:'shell'},h('main',null,h('section',{className:'automation-page'},
     h(SavedPromptsPanel,{graphCache,selectedAutomation,setSelectedAutomation,initialRepositoryId:project,onProjectChange:setProject,repositories,profiles:[],chatgptSettings:{initialized:true,defaultAccount:null,repositories:{}},external:{identities:[],settings:{defaultAccounts:{},repositories:{}}},identities:[]}))));
 }
 stage='prewarm while the graph is closed';
 root.render(h(Workspace));
 await wait(()=>mount.querySelector('[data-background-projects="true"]'),400);
 assert(graphRequests.length>0,'The graph was not built in the background');
 assert(!mount.querySelector('.automation-graph-pane'),'The graph opened before prewarming');
 root.render(h(Workspace,{open:true}));
 const graph=()=>mount.querySelector('.automation-graph-pane');
 const row=id=>mount.querySelector(`[data-automation-id="${id}"] .automation-row-select`);
 const graphSettled=()=>!graph().querySelector('[aria-busy="true"]');
 const select=async id=>{
   (await wait(()=>row(id))).click();
   await wait(()=>row(id).getAttribute('aria-pressed')==='true'&&graphSettled());
 };
 const node=id=>graph()?.querySelector(`[data-graph-node="${id}"]`);
 const graphRoute=(id,route)=>{
   const [output,target]=route.split(' → ');
   return [...graph().querySelectorAll('[data-graph-edge]')].find(edge=>
     edge.dataset.edgeSource===id&&edge.dataset.edgeOutput===output&&
     node(edge.dataset.edgeDestination)?.textContent.trim()===target);
 };
 const routeText=(id,route)=>graphRoute(id,route)?.getAttribute('aria-description')||'';
 const routeKey=(edge,key)=>edge.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
 const triggerKey=async(edge,set=1)=>{
   for(let i=0;i<set;i++){
     routeKey(edge,'ArrowRight');
     await wait(()=>edge.getAttribute('aria-label')?.endsWith('Set '+(i+1)));
   }
   routeKey(edge,'Enter');
 };
 const pick=()=>graph().querySelector('[aria-label="Graph project"]');
 await wait(()=>graph()?.textContent.includes('Select a project to view'));
 assert(mount.querySelector('[aria-label="Select Other project"]'),'Global list hidden without a project');
 pick().click();await wait(()=>document.querySelector('[role=option][data-value=p1]'));
 document.querySelector('[role=option][data-value=p1]').click();
 stage='wait for first project eligibility';
 await wait(()=>mailboxResolvers.has('p1'));
 await select('mailbox-job');
 const graphGeometry=()=>[...graph().querySelectorAll('[data-graph-node], [data-graph-edge]')].map(element=>
   element.matches('[data-graph-node]') ? element.parentElement.getAttribute('style') : element.getAttribute('d')).join('|');
 assert(graph().querySelectorAll('[data-graph-node]').length===1,'Isolated selection included unrelated automations');
 assert(mailboxReads.get('p1')===1,'Multiple definitions caused repeated mailbox reads');
 assert(node('mailbox-job').getAttribute('aria-description').includes('Checking'),'Pending eligibility was hidden');
 await select('manual-agent');
 assert(node('manual-agent'),'Manual agent’s project account was ignored');
 await select('producer');
 await wait(()=>graph().querySelector('svg > path'));
 const initialGeometry=graphGeometry();
 const graphViewport=graph().querySelector('.automation-graph-scroll');
 const initialScrollTop=graphViewport.scrollTop;
 await select('consumer');
 assert(graphGeometry()===initialGeometry,'Selecting another node in the chain changed graph geometry');
 assert(graphViewport.scrollTop===initialScrollTop,'Selecting another automation should preserve a fitted graph');
 assert(!node('mailbox-job'),'The chain included an unrelated automation');
 await select('producer');
 assert(routeText('producer','review → Consumer').includes('branch main')&&!routeText('producer','review → Consumer').includes('ordinary commit'),'Handoff alternative showed the wrong commit evidence');
 assert(routeText('producer','review → AND review').includes('ordinary commit'),'Composite handoff lost its commit requirement');
 assert(!routeText('producer','review → Email alternative').includes('Saved Inbox')&&!routeText('producer','review → Email alternative').includes('jobs@example.test'),'Email alternative leaked filters onto a handoff');
 await select('email-source');
 assert(routeText('email-source','triage → Email triage').includes('Checking'),'Scheduled email route missing its pending status');

 stage='switch projects with delayed checks';
 await pause(80);
 pick().focus();pick().dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
 const projectMenu=await wait(()=>document.querySelector('[role=listbox]'));
 projectMenu.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));
 await wait(()=>projectMenu.querySelector('[data-value=p2].active'));
 projectMenu.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
 await wait(()=>node('email-source')&&mailboxResolvers.has('p2'));
 mailboxResolvers.get('p1').resolve({enabled:true});
 await pause(80);
 assert(routeText('email-source','triage → Email triage').includes('Checking')&&!node('producer'),'Previous project response contaminated current graph');
 await select('producer');
 assert(graph().textContent.includes('outside the selected project')&&row('producer').getAttribute('aria-pressed')==='true','Out-of-project selection was lost');
 await select('email-source');
 assert(!node('manual-agent'),'Manual agent appeared without a usable account');
 mailboxResolvers.get('p2').resolve({enabled:false});
 await wait(()=>routeText('email-source','triage → Email triage').includes('Unavailable'));
 await select('mailbox-job');
 assert(node('mailbox-job').getAttribute('aria-description').includes('Unavailable'),'Manual definition disappeared when its mailbox was disabled');
 await select('email-source');
 assert(graph().querySelector('.automation-graph-strokes [opacity="0.5"] path'),'Blocked connector should be half-opacity');
 await select('plain-producer');
 assert(routeText('plain-producer','ordinary → Plain consumer')&&!routeText('plain-producer','ordinary → Plain consumer').includes('Unavailable'),'Ordinary handoff was gated by mailbox scope');
 await select('email-source');
 const refreshMailbox=async()=>{
   const previous=mailboxResolvers.get('p2');
   window.dispatchEvent(new CustomEvent('feedback-config-changed',{detail:'p2'}));
   await wait(()=>mailboxResolvers.get('p2')!==previous);
   return mailboxResolvers.get('p2');
 };
 const failedRead=await refreshMailbox();
 failedRead.reject(Error('fixture offline'));
 await wait(()=>routeText('email-source','triage → Email triage').includes('could not be checked'));
 const superseded=await refreshMailbox();
 const latest=await refreshMailbox();
 latest.resolve({enabled:true});
 await wait(()=>{const evidence=routeText('email-source','triage → Email triage');return evidence&&!/Checking|Unavailable|could not be checked/.test(evidence);});
 superseded.resolve({enabled:false});
 await pause(100);
 const available=routeText('email-source','triage → Email triage');
 assert(available&&!available.includes('Unavailable')&&!available.includes('could not be checked'),'Newer mailbox configuration was superseded');
 assert(graph().querySelector('.automation-graph-strokes [opacity="0.5"] path'),'Uncertain connector should be half-opacity');

 assert(mount.querySelector('[aria-label="Select Producer"]'),'Out-of-project item missing from global rows');
 stage='edit graph and list';
 const previousProjectRead=mailboxResolvers.get('p1');
 pick().click();await wait(()=>document.querySelector('[role=option][data-value=p1]'));
 document.querySelector('[role=option][data-value=p1]').click();
 await pause(100);
 assert(mailboxResolvers.get('p1')===previousProjectRead,'Opening a cached project reread its mailbox');
 await select('producer');
 await wait(()=>node('producer'));
 stage='edge endpoint editor and keyboard return';
 const closeEdit=async()=>{mount.querySelector('[aria-label="Close edit automation"]').click();await wait(()=>!mount.querySelector('.automation-edit-dialog'));};
 const commitEvent=await wait(()=>graph().querySelector('[aria-label="Edit Commit trigger for Producer"]'));
 assert(getComputedStyle(commitEvent).borderTopLeftRadius==='50%','Event node must be elliptical');
 assert(commitEvent.offsetWidth===2*commitEvent.offsetHeight,'Event node must have a 2:1 aspect ratio');
 commitEvent.focus();
 commitEvent.click();
 await wait(()=>document.activeElement===mount.querySelector('.automation-edit-dialog [data-editor-set="0"] [data-condition="commit"] .automation-condition-edit'));
 await closeEdit();
 assert(document.activeElement===commitEvent,'Focus did not return to the event node');
 const pointerEdge=()=>graphRoute('producer','review → Consumer');
 pointerEdge().focus();routeKey(pointerEdge(),'Enter');
 const outputInput=await wait(()=>document.activeElement?.matches('.automation-edit-dialog [aria-label="Outgoing handoff name"]')&&document.activeElement);
 assert(document.activeElement===outputInput&&outputInput.value.slice(outputInput.selectionStart,outputInput.selectionEnd)==='(review)','Output did not focus the matching handoff token');
 await closeEdit();
 assert(document.activeElement===pointerEdge(),'Focus did not return to the route');
 await triggerKey(pointerEdge());
 await wait(()=>mount.querySelector('.automation-edit-dialog [data-editor-set="0"] [data-condition="handoff"] .automation-condition-edit')===document.activeElement);
 await closeEdit();
 assert(document.activeElement===pointerEdge(),'Focus did not return to the route trigger choice');
 const pointerAlong=(path,ratio)=>{
   const point=path.getPointAtLength(path.getTotalLength()*ratio);
   const svg=path.ownerSVGElement, rect=svg.getBoundingClientRect(), box=svg.viewBox.baseVal;
   return {clientX:rect.left+point.x*rect.width/box.width,clientY:rect.top+point.y*rect.height/box.height,bubbles:true};
 };
 const producerTracks=()=>[...graph().querySelectorAll('[data-graph-track]')].filter(track=>
   JSON.parse(track.dataset.trackRoutes).includes(pointerEdge().dataset.graphEdge));
 const sourcePoint=pointerEdge().getPointAtLength(0);
 const targetPoint=pointerEdge().getPointAtLength(pointerEdge().getTotalLength());
 const distance=(point,at)=>Math.hypot(point.x-at.x,point.y-at.y);
 const nearestTrack=(at)=>producerTracks().filter(track=>JSON.parse(track.dataset.trackRoutes)[0]===pointerEdge().dataset.graphEdge)
   .sort((a,b)=>distance(a.getPointAtLength(a.getTotalLength()/2),at)-distance(b.getPointAtLength(b.getTotalLength()/2),at))[0];
 const shared=await wait(()=>producerTracks().find(track=>JSON.parse(track.dataset.trackRoutes).length>1));
 const single=await wait(()=>producerTracks().find(track=>JSON.parse(track.dataset.trackRoutes).length===1));
 const tooltip=track=>track.getAttribute('title')||track.dataset.zoomTitle;
 assert(tooltip(shared).split('\n').length===JSON.parse(shared.dataset.trackRoutes).length,'Shared track needs one entry per route');
 assert(tooltip(single)==='Producer → (review) → Consumer','Branch tooltip should describe just the local route');
 assert(tooltip(shared).split('\n').every(line=>line.startsWith('Producer → (review) → ')),'Tooltip contained non-route text');
 for(const zoom of [1,1.4,1.5]){
   stage='section tooltips at zoom '+zoom;
   document.documentElement.style.setProperty('--ui-zoom',zoom);await pause(80);
   shared.dispatchEvent(new MouseEvent('mousemove',pointerAlong(shared,.5)));
   await wait(()=>document.querySelector('.zoom-tooltip:not([hidden])')?.textContent===tooltip(shared));
   single.dispatchEvent(new MouseEvent('mousemove',pointerAlong(single,.5)));
   await wait(()=>document.querySelector('.zoom-tooltip:not([hidden])')?.textContent===tooltip(single));
   for(const [position,selector] of [[sourcePoint,'[aria-label="Outgoing handoff name"]'],[targetPoint,'[data-editor-set="0"] [data-condition="handoff"] .automation-condition-edit']]){
     stage='pointer endpoint at zoom '+zoom+' '+selector;
     const hit=nearestTrack(position);
     hit.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'mouse',button:0}));
     hit.dispatchEvent(new MouseEvent('click',pointerAlong(hit,.5)));
     await wait(()=>document.activeElement===mount.querySelector('.automation-edit-dialog '+selector));
     assert(!graph().querySelector('.automation-node-highlight,.automation-route-stroke-active'),'Pointer click highlighted the graph');
     assert(getComputedStyle(hit).outlineStyle==='none','Route received a focus rectangle');
     await closeEdit();
     assert(document.activeElement===hit,'Pointer focus did not return to the track');
   }
 }
 document.documentElement.style.setProperty('--ui-zoom','1');
 stage='parallel generated edges and self-loop';
 saved.savePrompt({...base,id:'approvals',title:'Approvals',architectureReview:true,emitsHandoffs:['(publish)','(integrate)']});
 saved.savePrompt({...base,id:'followup',title:'Generated follow-up',trigger:'handoff',conditions:['handoff'],handoffName:'architecture-reviewed',conditionSets:[['handoff'],['handoff','idleTime']]});
 await select('approvals');
 const approvalRoute=await wait(()=>graphRoute('approvals','architecture-reviewed → Generated follow-up'));
 assert(graph().querySelectorAll('[data-edge-source="approvals"][data-edge-destination="followup"]').length===1,'A generated handoff must have one arrow');
 approvalRoute.focus();routeKey(approvalRoute,'Enter');
 stage='generated approval output';
 const generatedOutput=await wait(()=>document.activeElement?.matches('[data-editor-output="generated"]')&&document.activeElement);
 assert(document.activeElement===generatedOutput&&generatedOutput.textContent.includes('architecture-reviewed'),'Generated output was not focused');
 await closeEdit();
 stage='generated approval trigger';
 await triggerKey(approvalRoute,2);
 await wait(()=>document.activeElement===mount.querySelector('.automation-edit-dialog [data-editor-set="1"] [data-condition="handoff"] .automation-condition-edit'));
 await closeEdit();
 stage='self-loop anomaly';
 saved.savePrompt({...base,id:'loop-fixture',title:'Loop fixture',trigger:'handoff',conditions:['handoff'],handoffName:'loop',emitsHandoffs:['loop'],enabled:true});
 await select('loop-fixture');
 await wait(()=>graph().querySelector('.automation-loop-warning'));
 const loopRoute=await wait(()=>graphRoute('loop-fixture','loop → Loop fixture'));
 stage='self-loop endpoint actions';
 loopRoute.focus();routeKey(loopRoute,'Enter');
 await wait(()=>document.activeElement===mount.querySelector('.automation-edit-dialog [aria-label="Outgoing handoff name"]'));await closeEdit();
 await triggerKey(loopRoute);
 await wait(()=>document.activeElement===mount.querySelector('.automation-edit-dialog [data-condition="handoff"] .automation-condition-edit'));await closeEdit();
 stage='self-loop removal';
 saved.removePrompt('loop-fixture');
 await wait(()=>!row('loop-fixture')&&mount.querySelectorAll('.automation-row-select[aria-pressed=true]').length===1);
 stage='select producer after self-loop removal';
 await select('producer');
 const editName=async (opener,value)=>{
   opener.focus();assert(document.activeElement===opener,'Edit control is not keyboard focusable');opener.click();
   const input=await wait(()=>mount.querySelector('[aria-label="Automation name"]'));
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
   input.dispatchEvent(new Event('input',{bubbles:true}));
   await wait(()=>button('Update automation')&&!button('Update automation').disabled);
   button('Update automation').click();
   await wait(()=>!mount.querySelector('.automation-edit-dialog'));
 };
 await editName(node('producer'),'Graph edit');
 await wait(()=>graphSettled());
 assert(node('producer').textContent.includes('Graph edit')&&mount.querySelector('[aria-label="Select Graph edit"]'),'Graph edit missed a pane');
 await editName(mount.querySelector('[aria-label="Edit Graph edit"]'),'List edit');
 await wait(()=>graphSettled());
 assert(node('producer').textContent.includes('List edit'),'List edit missed graph');
 const addOutput=async(kind)=>{
   const count=mount.querySelectorAll('.automation-output-row').length;
   (await wait(()=>mount.querySelector('[aria-label="Add output"]'))).click();
   const row=await wait(()=>mount.querySelectorAll('.automation-output-row')[count]);
   row.querySelector('.app-select').click();
   (await wait(()=>document.querySelector(`[role="option"][data-value="${kind}"]`))).click();
   await wait(()=>row.dataset.editorOutput===kind);
 };
 stage='commit output rows';
 const setDeclaration=async(opener,enabled)=>{
   opener.click();
   await wait(()=>mount.querySelector('.automation-edit-dialog'));
   const row=mount.querySelector('[data-editor-output="commit"]');
   if(enabled&&!row)await addOutput('commit');
   if(!enabled&&row)row.querySelector('.automation-output-remove').click();
   (await wait(()=>button('Update automation')&&!button('Update automation').disabled&&button('Update automation'))).click();
   await wait(()=>!mount.querySelector('.automation-edit-dialog'));
 };
 await setDeclaration(await wait(()=>node('producer')),true);
 const commitRoute=()=>routeText('producer','May commit → Consumer');
 const graphEvidence=await wait(commitRoute);
 assert(graphEvidence.includes('ordinary commit')&&graphEvidence.includes('output branch and commit classification unknown'),'Declared route lost its evidence');
 const restartUrl=new URL(lib('savedPrompts'),location.href);
 restartUrl.searchParams.set('commitDeclarationFixture','restart');
 const reloaded=await import(restartUrl.href);
 assert(reloaded.savedPrompts().find(job=>job.id==='producer')?.declaredOutputs?.[0]?.kind==='commit','Reload lost the declaration');
 await setDeclaration(mount.querySelector('[aria-label="Edit List edit"]'),false);
 await wait(()=>!commitRoute());
 const applyWorkflowOutput=async(enabled)=>{
   current={schemaVersion:enabled?1:2,revision:'topology-fixture',automations:config.exportAutomationDefinitions(saved.savedPrompts())};
   draft=JSON.stringify({...current,schemaVersion:2,automations:current.automations.map(row=>row.id==='producer'?
     {...row,title:'Workflow edit',declaredOutputs:enabled?[{kind:'commit'}]:undefined}:row)});
   mount.querySelector('[aria-label="Automation settings"]').click();
   (await wait(()=>button('Configure workflows'))).click();
   await wait(()=>mount.querySelector('.automation-config-dialog textarea')?.value.includes('Workflow edit'));
   (await wait(()=>button('Validate')&&!button('Validate').disabled&&button('Validate'))).click();
   (await wait(()=>button('Apply')&&!button('Apply').disabled&&button('Apply'))).click();
   await wait(()=>mount.innerText.includes('Applied.'));
   const close=await wait(()=>{const control=mount.querySelector('[aria-label="Close workflow configuration"]');return control&&!control.disabled&&control;});
   close.click();
   await wait(()=>!mount.querySelector('.automation-config-dialog'));
 };
 await applyWorkflowOutput(true);
 await wait(()=>graphSettled());
 assert(commitRoute()===graphEvidence,'Equivalent editor and workflow declarations produced different graph evidence');
 await applyWorkflowOutput(false);
 await wait(()=>graphSettled());
 assert(!commitRoute()&&mount.querySelector('[aria-label="Select Workflow edit"]'),'Workflow removal did not update the graph and list');
 assert(saved.savedPrompts().find(job=>job.id==='producer').emitsHandoffs[0]==='(review)','Editor or workflow apply changed the conditional output');
 // Simulate a workflow update while a previously opened editor changes only the title.
 (await wait(()=>node('producer'))).click();
 const staleEditor=await wait(()=>mount.querySelector('[aria-label="Automation name"]'));
 saved.savePrompt({...saved.savedPrompts().find(job=>job.id==='producer'),declaredOutputs:[{kind:'commit'}]});
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(staleEditor,'Concurrent declaration');
 staleEditor.dispatchEvent(new Event('input',{bubbles:true}));
 (await wait(()=>button('Update automation')&&!button('Update automation').disabled&&button('Update automation'))).click();
 await wait(()=>!mount.querySelector('.automation-edit-dialog'));
 await wait(()=>graphSettled());
 assert(commitRoute(),'A stale editor stripped a concurrently saved declaration');
 await setDeclaration(await wait(()=>node('producer')),false);
 await setDeclaration(await wait(()=>node('producer')),true);
 await wait(()=>graphSettled());
 const commitDetail=await wait(()=>graphRoute('producer','May commit → Consumer'));
 commitDetail.focus();routeKey(commitDetail,'ArrowRight');
 await wait(()=>commitDetail.getAttribute('aria-label')?.endsWith('Set 2'));
 routeKey(commitDetail,'Enter');
 await wait(()=>document.activeElement===mount.querySelector('.automation-edit-dialog [data-editor-set="1"] [data-condition="commit"] .automation-condition-edit'));
 await closeEdit();
 await setDeclaration(await wait(()=>node('producer')),false);
 stage='mail destination editor and workflow apply';
 const mailboxPath='\0mailbox';
 const mailOutput=folder=>({kind:'mail-move',destination:[mailboxPath,folder]});
 feedback.config=async()=>({enabled:true,inbox:'INBOX'});
 feedback.setup=async(id,setting,password,parent,name)=>{
   assert(parent===undefined&&name===undefined,'Graph or editor tried to create a folder');
   return ['INBOX','Support','Reports'].map(path=>({path,delimiter:id==='p2'?'.':'/',selectable:true}));
 };
 window.dispatchEvent(new CustomEvent('feedback-config-changed',{detail:'p1'}));
 saved.savePrompt({...base,id:'mail-output',title:'Mail output',trigger:'interval',conditions:['interval']});
 saved.savePrompt({...base,id:'mail-support',title:'Support',trigger:'feedback',conditions:['feedback'],emailPriority:2,enabled:true,feedbackPath:[mailboxPath,'Support']});
 const mailExpense={...base,id:'mail-expense',title:'Expense',trigger:'feedback',conditions:['feedback'],emailPriority:1,enabled:false,emailRecipient:'expense@example.test',feedbackPath:[mailboxPath,'Support']};
 saved.savePrompt(mailExpense);
 saved.savePrompt({...base,id:'architect-group',title:'Architect source',declaredOutputs:[{kind:'commit'}]});
 saved.savePrompt({...base,id:'architecture-review',title:'Architecture review',commitContent:'architecture',architectureProducerId:'architect-group'});
 saved.savePrompt({...base,id:'mail-reports',title:'Reports',trigger:'feedback',conditions:['feedback'],feedbackPath:[mailboxPath,'Reports']});
 await select('mail-output');
 const changeDestination=async(action,folder)=>{
   stage='mail output · '+action;
   await wait(()=>node('mail-output'));
   node('mail-output').click();
   if(action==='Add mail destination')await addOutput('mail-move');
   else {
     const selector=action==='Change'?'[data-editor-mail]':'.automation-output-remove';
     (await wait(()=>mount.querySelector('[data-editor-output="mail-move"] '+selector))).click();
   }
   if(folder){
     const pickFolder=await wait(()=>mount.querySelector(`[aria-label="Mail output destination"] [data-folder-path="root/${folder}"] .mail-folder-name`));
     pickFolder.focus();
     assert(document.activeElement===pickFolder,'Mailbox tree destination is not keyboard focusable');
     pickFolder.click();
   }
   (await wait(()=>button('Update automation')&&!button('Update automation').disabled&&button('Update automation'))).click();
   await wait(()=>!mount.querySelector('.automation-edit-dialog'));
 };
 await changeDestination('Add mail destination','Support');
 await wait(()=>routeText('mail-output','May move mail to Support → Support').includes('recipient unknown'));
 assert(!routeText('mail-output','May move mail to Support → Reports'),'Known folder mismatch produced an edge');
 assert(!routeText('mail-output','May move mail to Support → Support').includes('takes precedence'),'Disabled mail rule preempted an eligible rule');
 saved.savePrompt({...mailExpense,enabled:true});
 await wait(()=>routeText('mail-output','May move mail to Support → Support').includes('Expense (priority 1) takes precedence for expense@example.test'));
 assert(routeText('mail-output','May move mail to Support → Expense').includes('recipient unknown'),'Recipient-specific route was hidden');
 await select('architect-group');
 await wait(()=>routeText('architect-group','May commit → Architecture review').includes('producer architect-group'));
 await select('mail-output');
 await changeDestination('Change','Reports');
 await wait(()=>routeText('mail-output','May move mail to Reports → Reports'));
 const mailReloadUrl=new URL(restartUrl);
 mailReloadUrl.searchParams.set('commitDeclarationFixture','mail-restart');
 const mailReload=await import(mailReloadUrl.href);
 assert(mailReload.savedPrompts().find(job=>job.id==='mail-output')?.declaredOutputs?.[0]?.destination[1]==='Reports','Reload lost the changed mail declaration');
 await changeDestination('Remove');
 await wait(()=>graphSettled());
 assert(!routeText('mail-output','May move mail to Reports → Reports'),'Removing the mail declaration left a route');
 const applyMail=async(adding)=>{
   current={schemaVersion:adding?2:3,revision:'mail-topology-fixture',automations:config.exportAutomationDefinitions(saved.savedPrompts())};
   draft=JSON.stringify({...current,schemaVersion:3,automations:current.automations.map(row=>row.id==='mail-output'?
     {...row,title:'Workflow mail output',declaredOutputs:adding?[mailOutput('Support')]:undefined}:row)});
   mount.querySelector('[aria-label="Automation settings"]').click();
   (await wait(()=>button('Configure workflows'))).click();
   await wait(()=>mount.querySelector('.automation-config-dialog textarea')?.value.includes('Workflow mail output'));
   (await wait(()=>button('Validate')&&!button('Validate').disabled&&button('Validate'))).click();
   (await wait(()=>button('Apply')&&!button('Apply').disabled&&button('Apply'))).click();
   await wait(()=>mount.innerText.includes('Applied.'));
   const close=await wait(()=>{const control=mount.querySelector('[aria-label="Close workflow configuration"]');return control&&!control.disabled&&control;});
   close.click();
   await wait(()=>!mount.querySelector('.automation-config-dialog'));
 };
 await applyMail(true);
 await wait(()=>routeText('mail-output','May move mail to Support → Support').includes('recipient unknown'));
 await applyMail(false);
 await wait(()=>graphSettled());
 assert(!routeText('mail-output','May move mail to Support → Support'),'Workflow removal left a mail edge');
 for(let i=0;i<18;i++)saved.savePrompt({...base,id:'fan-'+i,title:'Fan-out '+i,trigger:'handoff',conditions:['handoff'],handoffName:'output-12'});
 await select('large-12');
 await wait(()=>node('large-12')&&node('fan-17'));
 stage='graph mouse panning and zoom';
 const viewport=graph().querySelector('.automation-graph-scroll');
 const canvas=viewport.querySelector('.automation-graph-stage');
 const board=viewport.querySelector('.automation-graph-board');
 const bounds=viewport.getBoundingClientRect();
 const x=bounds.left+bounds.width/2, y=bounds.top+bounds.height/2;
 const sampleNode=node('large-12');
 const graphScale=()=>new DOMMatrix(getComputedStyle(board).transform).a;
 const labelSize=()=>parseFloat(getComputedStyle(sampleNode.querySelector('strong')).fontSize)*graphScale();
 sampleNode.focus({preventScroll:true});
 await wait(()=>sampleNode.classList.contains('automation-node-highlight'));
 const highlightWidth=()=>parseFloat(getComputedStyle(sampleNode).outlineWidth)*graphScale();
 const stroke=()=>graph().querySelector('.automation-graph-strokes path');
 const arrowhead=()=>graph().querySelector('.automation-graph-connections marker');
 const shaftSize=()=>Number(stroke().getAttribute('stroke-width'))*graphScale();
 const headSize=()=>Number(arrowhead().getAttribute('markerWidth'))*graphScale();
 const originalShaft=shaftSize(),originalHead=headSize();
 assert(originalShaft>=2.99&&originalHead>=11.99,'Arrow strokes and heads should be prominent: '+originalShaft+'/'+originalHead);
 assert(graph().querySelector('[aria-label="Arrow legend"]').textContent.includes('UnconditionalConditional'),'Arrow legend missing');
 assert(!graph().querySelector('.automation-graph-strokes [stroke-dasharray]'),'Arrow strokes should be continuous');
 const originalLabelSize=labelSize(),originalOutlineWidth=highlightWidth();
 const fits=()=>{
   const frame=viewport.getBoundingClientRect(), drawing=board.getBoundingClientRect();
   return drawing.left>=frame.left-2&&drawing.top>=frame.top-2&&drawing.right<=frame.right+2&&drawing.bottom<=frame.bottom+2;
 };
 await wait(fits);
 const oldTransform=board.style.transform;
 assert(!graph().querySelector('.automation-graph-node details'),'Output dropdowns should be removed');
 const pointUnderCursor=()=>{
   const rect=board.getBoundingClientRect();
   return [(x-rect.left)/rect.width,(y-rect.top)/rect.height];
 };
 const anchorBefore=pointUnderCursor();
 const wheel=deltaY=>canvas.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:x,clientY:y,deltaY}));
 wheel(-140);
 await wait(()=>board.style.transform!==oldTransform);
 assert(pointUnderCursor().every((point,index)=>Math.abs(point-anchorBefore[index])<0.005),'Wheel zoom moved the point under the cursor');
 assert(Math.abs(labelSize()-originalLabelSize)<0.1,'Graph zoom changed the label size');
 assert(Math.abs(shaftSize()-originalShaft)<0.05,'Graph zoom changed arrow thickness');
 assert(Math.abs(headSize()-originalHead)<0.05,'Graph zoom changed arrowhead size');
 assert(Math.abs(highlightWidth()-originalOutlineWidth)<0.35,'Graph zoom changed the highlight width');
 const position=viewport.scrollLeft;
 const pointer=(type,clientX)=>canvas.dispatchEvent(new PointerEvent(type,{bubbles:true,pointerId:23,pointerType:'mouse',button:0,clientX,clientY:y}));
 pointer('pointerdown',x);
 pointer('pointermove',x-40);
 assert(viewport.scrollLeft>position,'Dragging the canvas did not pan the graph');
 pointer('pointerup',x-40);
 graph().querySelector('[aria-label="Fit graph to viewport"]').click();
 await wait(fits);
 stage='topology viewport and dropdown';
 for(const zoom of [1,1.4,1.5]){
   document.documentElement.style.setProperty('--ui-zoom',String(zoom));await pause(100);
   const main=mount.querySelector('main').getBoundingClientRect();
   const list=mount.querySelector('.saved-prompt-list');
   const scroll=graph().querySelector('.automation-graph-scroll');
   for(const pane of [list,scroll]){
     const rect=pane.getBoundingClientRect();
     assert(rect.width>100&&rect.height>20&&rect.right<=innerWidth+2&&rect.bottom<=innerHeight+2,'Pane bounds at '+zoom+' '+JSON.stringify(rect.toJSON()));
   }
   const listBounds=mount.querySelector('.automation-list-pane').getBoundingClientRect();
   const graphBounds=graph().getBoundingClientRect();
   assert(listBounds.right<=graphBounds.left+1||listBounds.bottom<=graphBounds.top+1,'Pane tracks overlap at '+zoom);
   const paneBottom=mount.querySelector('.automation-panes').getBoundingClientRect().bottom;
   assert(innerHeight-paneBottom<90&&main.bottom>=paneBottom,'Panes do not fill the window at '+zoom);
   assert(list.scrollHeight>list.clientHeight&&scroll.scrollWidth>scroll.clientWidth,'Large graph or list cannot scroll independently');
   list.scrollTop=50;scroll.scrollLeft=50;
   assert(list.scrollTop>0&&scroll.scrollLeft>0,'Scrolling did not stay inside the panes');
   await pause(100);
   stage='open graph dropdown at '+zoom;
   pick().focus();
   pick().dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
   await wait(()=>document.querySelector('[role=listbox]'));
   const menu=document.querySelector('[role=listbox]').getBoundingClientRect();
   assert(menu.left>=-1&&menu.top>=-1&&menu.right<=innerWidth+2&&menu.bottom<=innerHeight+2,'Graph project popup clipped');
   stage='dismiss graph dropdown at '+zoom;
   document.querySelector('[role=listbox]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
   await wait(()=>!document.querySelector('[role=listbox]'));
   stage='outside dismissal at '+zoom;
   pick().click();await wait(()=>document.querySelector('[role=listbox]'));
   document.body.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}));
   await wait(()=>!document.querySelector('[role=listbox]'));
 }
 stage='hydrate a fresh busy session';
 const buildsBeforeReopen=graphRequests.length;
 root.render(h(Workspace,{key:'fresh',open:true,busy:true,initialProject:'p1',initialSelection:'producer'}));
 await wait(()=>node('producer'));
 assert(graphRequests.length===buildsBeforeReopen,'A busy session built topology when opening the graph');
 const type=node('producer');
 assert(type.dataset.automationType==='script','The cached graph lost the node type');
 const contour=getComputedStyle(type).borderColor;
 type.focus();
 await wait(()=>type.classList.contains('automation-node-highlight'));
 assert(getComputedStyle(type).borderColor===contour&&getComputedStyle(type).outlineColor!==contour,'Highlight hid the type contour');
 assert(graph().querySelector('[aria-label="Automation type legend"]').textContent.includes('AgentScriptNotification'),'Type legend missing');
 Worker.prototype.postMessage=workerPostMessage;
 root.unmount();mount.remove();original.style.display='';
 window.__savedPromptCheck={passed:true,checks:'Configuration dialog worker validation, Apply during a live run, stale edit rejection, project topology, mailbox availability and stale reads, scoped route evidence, GUI/workflow commit and mail declaration parity and reload, focused chains and route endpoints, internal scrolling, zoom and dropdowns'};
})().catch(error=>window.__savedPromptCheck={passed:false,error:String(error)});
"""
window=Gtk.OffscreenWindow()
# Clipboard behavior is mocked before React mounts; never touch the host clipboard.
manager=WebKit2.UserContentManager()
manager.add_script(WebKit2.UserScript.new("let fixtureClipboard='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:async()=>fixtureClipboard,writeText:async value=>{fixtureClipboard=value;}}});",WebKit2.UserContentInjectedFrames.TOP_FRAME,WebKit2.UserScriptInjectionTime.START,None,None))
view=WebKit2.WebView(web_context=WebKit2.WebContext.new_ephemeral(), user_content_manager=manager)
view.set_size_request(*(map(int,sys.argv[1:3]) if len(sys.argv)>2 else (900,620)))
window.add(view)
window.show_all()
exit_code=1
started=False
finished=False

def checked(webview,result):
    global exit_code, finished
    try:
        raw=webview.evaluate_javascript_finish(result).to_string()
        if raw in ('undefined','null'):return
        value=json.loads(raw)
        if value is None:return
        print(json.dumps(value))
        exit_code=0 if value['passed'] else 1
        finished=True
        # Unload React and its timers before tearing down WebKit's JS context.
        view.load_html('<!doctype html><html></html>',None)
        GLib.timeout_add(400,lambda:(Gtk.main_quit(),False)[1])
    except Exception as error:
        print(str(error),file=sys.stderr)
        Gtk.main_quit()

def poll():
    if finished:return False
    view.evaluate_javascript('JSON.stringify(window.__savedPromptCheck || null)',-1,None,None,None,checked)
    return True

def loaded(webview,event):
    global started
    if event==WebKit2.LoadEvent.FINISHED and not started:
        started=True
        view.evaluate_javascript(script+'\nvoid 0;',-1,None,None,None,None)
        GLib.timeout_add(300,poll)

view.connect('load-changed',loaded)
view.load_uri('http://127.0.0.1:3000')
def timeout():
    def report(webview,result):
        print('Automation configuration fixture timed out at '+webview.evaluate_javascript_finish(result).to_string(),file=sys.stderr)
        Gtk.main_quit()
    view.evaluate_javascript('window.__automationConfigStage || "startup"',-1,None,None,None,report)
    return False
GLib.timeout_add_seconds(55,timeout)
Gtk.main()
sys.exit(exit_code)
