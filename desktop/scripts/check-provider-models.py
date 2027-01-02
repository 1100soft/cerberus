"""Check model choice and allowance for every agent provider in WebKitGTK.

Native commands are replaced, so no provider is contacted. Requires the existing
Vite server on 127.0.0.1:3000 (or CERBERUS_FIXTURE_URL).
"""
import sys
from webkit_fixture import run_fixture

script = r"""
(async()=>{
 const assert=(ok,message)=>{if(!ok)throw Error(message);};
 const pause=(ms=60)=>new Promise(resolve=>setTimeout(resolve,ms));
 window.__modelStage='load';
 const wait=async fn=>{for(let i=0;i<100;i++){const value=fn();if(value)return value;await pause();}throw Error('Timed out at '+window.__modelStage+': '+fn);};
 const efforts=(...names)=>names.map(reasoningEffort=>({reasoningEffort,description:''}));
 const model=(id,name,supported=[],defaultReasoningEffort='')=>({model:id,displayName:name,isDefault:false,defaultReasoningEffort,supportedReasoningEfforts:supported});
 const catalogs={
  claude:{models:[model('opus','Opus fixture',efforts('low','high')),model('haiku','Haiku fixture')],usage:{rateLimitsByLimitId:{claude:{limitName:'All models',
   primary:{usedPercent:18,windowDurationMins:300,resetsAt:1798819200},secondary:{usedPercent:39,windowDurationMins:10080,resetsAt:1799208000}}}}},
  cursor:{models:[model('composer-fixture','Composer fixture')]},
  copilot:{models:[model('gpt-fixture','GPT fixture',efforts('medium','high'),'medium')]},
 };
 const external={identities:[{id:'claude:one',provider:'claude',label:'Claude one',connected:true,detail:''},{id:'cursor:one',provider:'cursor',label:'Cursor one',connected:true,detail:''}],
  settings:{defaultAccounts:{claude:'claude:one',cursor:'cursor:one',copilot:'github-one'},repositories:{}},error:''};
 const identities=[{id:'github-one',label:'GitHub one',providerUsername:'fixture',gitName:'Fixture',gitEmail:'fixture@example.test',connected:true}];
 const queries=[],runs=[],answers={agent_profiles:[],agent_conversations:[],identities,list_identities:identities,
  chatgpt_settings:{defaultAccount:null,initialized:true,repositories:{}},external_identity_snapshot:{identities:external.identities,settings:external.settings},
  read_architect_state:{revision:0,document:null},script_runtime_settings:{preset:'bash'},script_runtime_candidates:[],script_runtime_platform:'bash'};
 let callback=0,failing='';
 window.__TAURI_INTERNALS__={transformCallback:()=>++callback,unregisterCallback:()=>{},invoke:async(command,args)=>{
  if(command==='provider_capabilities'){
   queries.push(args);if(failing===args.provider)throw Error('Catalog fixture offline');
   return catalogs[args.provider];
  }
  if(command==='run_cerberus_agent'){runs.push(args);return {text:JSON.stringify({response:'Done'}),sessionId:null};}
  return answers[command]??null;
 }};
 const React=(await import('/node_modules/.vite/deps/react.js')).default;
 const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
 const {CerberusAgentPanel}=await import('/src/components/CerberusAgentPanel.tsx');
 const {AutomationEditDialog}=await import('/src/components/AutomationEditDialog.tsx');
 const {AgentComposer}=await import('/src/components/AgentComposer.tsx');
 const {ExternalIdentityCards}=await import('/src/components/ExternalIdentityCards.tsx');
 const page=document.getElementById('root');page.style.display='none';
 let mount,root;
 const show=(component,props)=>{root?.unmount();mount?.remove();mount=document.createElement('div');document.body.append(mount);root=createRoot(mount);root.render(React.createElement(component,props));};
 const find=label=>mount.querySelector(`[aria-label="${label}"]`)||document.querySelector(`.automation-dialog [aria-label="${label}"]`);
 const options=async label=>{(await wait(()=>find(label)?.disabled===false&&find(label))).click();await wait(()=>document.querySelector('[role=option]'));return [...document.querySelectorAll('[role=option]')];};
 const choose=async(label,value)=>{const choice=(await options(label)).find(item=>item.dataset.value===value);assert(choice,`${label} does not offer ${value}`);choice.click();await wait(()=>!document.querySelector('[role=option]'));await pause();};
 const names=async label=>{const found=(await options(label)).map(item=>item.textContent.trim());find(label).click();await wait(()=>!document.querySelector('[role=option]'));return found.join('|');};
 const type=(node,value)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));};

 for(const zoom of ['1','1.4','1.5']){
  document.documentElement.style.setProperty('--ui-zoom',zoom);localStorage.removeItem('gitcerberus.selectedModels');
  window.__modelStage='Cerberus panel '+zoom;
  show(CerberusAgentPanel,{identities});
  (await wait(()=>find('Talk to Cerberus'))).click();
  for(const [provider,id,label,first] of [['claude','claude:one','Claude','opus'],['copilot','github-one','Copilot','gpt-fixture'],['cursor','cursor:one','Cursor','composer-fixture']]){
   window.__modelStage=`Cerberus panel ${provider} ${zoom}`;
   const account=(await options('Cerberus provider and account')).find(item=>item.textContent.includes(label+' one')||provider==='copilot'&&item.textContent.includes('GitHub one'));
   account.click();
   const picker=await wait(()=>find(label+' model'));
   if(zoom==='1')assert(picker.textContent.includes('Provider default'),label+' preselected a model');
   await choose(label+' model',first);
   if(provider!=='cursor')await choose(label+' reasoning effort','high');
   else assert(!find('Cursor reasoning effort'),'Cursor offers an effort its CLI does not list');
   const box=find(label+' model').getBoundingClientRect();
   assert(box.width>20&&box.right<=innerWidth+1,label+' model picker leaves the window');
   const before=runs.length;
   type(find('Message Cerberus'),'Fixture request');await pause();find('Send message').click();
   await wait(()=>runs.length>before);
   const run=runs.at(-1);
   assert(run.provider===provider&&run.accountId===id&&run.model===first,label+' run did not use the chosen model');
   assert((run.reasoningEffort||'')===(provider==='cursor'?'':'high'),label+' run did not use the chosen effort');
  }
 }
 document.documentElement.style.setProperty('--ui-zoom','1');
 window.__modelStage='Claude allowance in the composer';
 (await options('Cerberus provider and account')).find(item=>item.textContent.includes('Claude one')).click();
 const usage=await wait(()=>mount.querySelector('.conversation-usage'));
 assert(usage.textContent.includes('5h 82% left')&&usage.textContent.includes('7d 61% left')&&usage.title.startsWith('Claude usage'),'Claude allowance is missing: '+usage.textContent);
 const claudeQueries=queries.filter(item=>item.provider==='claude').length;
 assert(claudeQueries===1,'Switching accounts started Claude Code again: '+claudeQueries);

 window.__modelStage='Claude allowance on the identity card';
 show(ExternalIdentityCards,{});
 await wait(()=>mount.textContent.includes('82% remaining')&&mount.textContent.includes('61% remaining'));
 assert(mount.textContent.includes('Open Claude usage'),'The usage page link was removed');

 window.__modelStage='Architect composer';
 const composer={accountKey:'repo-one',repositoryId:'repo-one',context:[],contextReady:true,imported:false,onSelect(){},onSetup(){},allowCursor:true,architect:true,externalAccounts:external};
 show(AgentComposer,composer);
 await choose('Architect provider and account','claude:claude:one');
 assert((await names('Claude model'))==='Provider default|Opus fixture|Haiku fixture','Architect does not list Claude models');
 await choose('Claude model','haiku');
 assert(find('Claude model').textContent.includes('Haiku fixture')&&!find('Claude reasoning effort'),'Architect did not keep the chosen model');
 await choose('Claude model','');
 assert(find('Claude model').textContent.includes('Provider default'),'Architect cannot return to the provider default');

 window.__modelStage='Automation editor';
 const repositories=[{id:'repo-one',displayName:'Fixture',localPath:'/tmp/fixture'}];
 const base={id:'model-fixture',title:'Model fixture',kind:'prompt',target:'new',provider:'claude',prompt:'Review',trigger:'interval',conditions:['interval'],minutes:60,enabled:false,
  repositoryId:'repo-one',repositoryIds:['repo-one'],threadId:'',editor:'vscode',nextAt:Date.now()+9e9};
 const edit=job=>{show(AutomationEditDialog,{scope:'project',request:{kind:'edit',job},repositories,profiles:[],chatgptSettings:answers.chatgpt_settings,external,identities,onClose(){},onReturnFocus(){}});return wait(()=>find('Execution agent'));};
 await edit({...base,model:'opus',reasoningEffort:'high'});
 await wait(()=>find('Model')?.textContent.includes('Opus fixture'));
 assert(find('Reasoning').textContent.includes('high'),'The saved Claude effort is not shown');
 for(const [provider,name] of [['copilot','GPT fixture'],['cursor','Composer fixture'],['claude','Opus fixture']]){
  await choose('Execution agent',provider);
  await wait(()=>find('Model'));await pause(200);
  assert((await names('Model')).includes(name),provider+' models are missing from the automation editor');
  assert(find('Model').textContent.includes('Provider default'),provider+' kept another provider’s model');
 }
 root.unmount();
 window.__savedPromptCheck={passed:true};
})().catch(error=>window.__savedPromptCheck={passed:false,stage:window.__modelStage,error:String(error)+' '+(error.stack||'')});
"""

sys.exit(run_fixture(script, timeout=55, ephemeral=True, timeout_stage="String(window.__modelStage)"))
