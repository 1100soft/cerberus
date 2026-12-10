"""Exercise automation persistence, in-app delivery, prompt prefill, and zoomed layout in WebKitGTK.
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
 const pause=(ms=80)=>new Promise(resolve=>setTimeout(resolve,ms));
 const assert=(ok,message)=>{if(!ok)throw Error(message)};
 const wait=async(get)=>{for(let i=0;i<100;i++){const result=get();if(result)return result;await pause();}throw Error('Timed out waiting for UI: '+document.body.innerText.slice(-500));};
 localStorage.removeItem('gitcerberus.savedPrompts.v1');
 const cacheModule=await (await fetch('/src/lib/conversationCache.ts')).text();
 const apiPath=cacheModule.match(/from "([^"]*\/api\.ts[^"]*)"/)[1];
 const {api}=await import(apiPath);
 const panelSource=await (await fetch('/src/components/SavedPromptsPanel.tsx')).text();
 const promptPath=panelSource.match(/from "([^"\n]*\/savedPrompts\.ts[^"\n]*)"/)[1];
 const promptSource=await (await fetch(promptPath)).text();
 const logPath=promptSource.match(/from "([^"\n]*\/automationLogs\.ts[^"\n]*)"/)[1];
 const fixtureAutomation=await import(promptPath);
 for(const job of fixtureAutomation.savedPrompts())fixtureAutomation.removePrompt(job.id);
 const savedModule=await import(promptPath);
 for(const job of savedModule.savedPrompts())savedModule.removePrompt(job.id);
 const accountPath=apiPath.replace('/lib/api.ts','/lib/automationAccounts.ts');
 const {automationAccount}=await import(accountPath);
 const githubAssignment=automationAccount({id:'fixture',displayName:'Fixture',localPath:'/tmp/fixture',identity:{id:'github-1',label:'GitHub user',connected:false}},'copilot',[],{defaultAccount:null,initialized:false,repositories:{}},{identities:[],settings:{defaultAccounts:{},repositories:{}}},[]);
 assert(githubAssignment?.profile.id==='github-1'&&githubAssignment.route==='identity','Copilot ignored the project GitHub assignment when the identity list was stale');
 const codexProfiles=['default-codex','project-codex'].map(id=>({id,label:id,provider:'codex',subscription:true}));
 const codexSettings={defaultAccount:'default-codex',initialized:true,repositories:{fixture:'project-codex'}};
 const noExternal={identities:[],settings:{defaultAccounts:{},repositories:{}}};
 assert(automationAccount(undefined,'codex',codexProfiles,codexSettings,noExternal,[])?.profile.id==='default-codex','App route ignored the shared Codex default');
 assert(automationAccount({id:'fixture'},'codex',codexProfiles,codexSettings,noExternal,[])?.profile.id==='project-codex','Project route ignored the project assignment');
 const inferredGithub=automationAccount({id:'fixture-2',displayName:'Inferred',localPath:'/tmp/inferred',accessibleIdentityIds:['github-1']},'copilot',[],{defaultAccount:null,initialized:false,repositories:{}},{identities:[],settings:{defaultAccounts:{},repositories:{}}},[{id:'github-1',label:'GitHub user'}]);
 assert(!inferredGithub,'Catalog access was treated as an assignment before persistence');
 api.codexAccount=async()=>({account:{email:'fixture@example.test'}});
 api.codexThreads=async()=>({data:[{id:'saved-fixture',name:'Saved prompt target',preview:'Target',cwd:'/tmp',updatedAt:1700000000,working:false}]});
 api.cursorThreads=async()=>({data:[]});
 api.codexMessages=async()=>({data:[{id:'user',role:'user',text:'Start'}]});
 window.__automationStage='navigation';
 (await wait(()=>document.querySelector('[aria-label="Toggle navigation"]'))).click();
 (await wait(()=>[...document.querySelectorAll('aside nav button')].find(node=>node.textContent.includes('Automation')))).click();
 assert(!document.querySelector('.saved-prompt-form'),'Creation form is visible before New automation');

 window.__automationStage='handoff retention settings';
 localStorage.removeItem('gitcerberus.handoffRetentionHours');
 (await wait(()=>document.querySelector('[aria-label="Automation settings"]'))).click();
 const retentionDialog=await wait(()=>document.querySelector('[role="dialog"][aria-label="Automation settings"]'));
 const retentionInput=await wait(()=>{const input=retentionDialog.querySelector('input');return input&&!input.disabled?input:null;});
 await document.fonts.ready;await wait(()=>getComputedStyle(retentionDialog.parentElement).alignItems==='start');
 assert(retentionInput.value==='24','Handoff retention does not default to 24 hours');
 for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',String(zoom));await pause();const rect=retentionDialog.getBoundingClientRect();assert(rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight,'Retention dialog overflows at zoom '+zoom+' '+JSON.stringify({left:rect.left,right:rect.right,top:rect.top,bottom:rect.bottom,width:innerWidth,height:innerHeight}));}
 document.documentElement.style.setProperty('--ui-zoom','1');await pause();

 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(retentionInput,'48');retentionInput.dispatchEvent(new Event('input',{bubbles:true}));await pause();
 retentionDialog.querySelector('footer button').click();await wait(()=>!document.querySelector('[role="dialog"][aria-label="Automation settings"]'));
 assert((await api.handoffSettings()).retentionHours===48,'Handoff retention was not saved');
 (await wait(()=>document.querySelector('[aria-label="Automation settings"]'))).click();
 const savedRetentionDialog=await wait(()=>document.querySelector('[role="dialog"][aria-label="Automation settings"]'));
 await wait(()=>savedRetentionDialog.querySelector('input').value==='48');
 savedRetentionDialog.querySelector('[aria-label="Close automation settings"]').click();
 await api.saveHandoffSettings(24);
 (await wait(()=>document.querySelector('.automation-list-header button'))).click();
 await wait(()=>document.querySelector('.automation-dialog'));
 assert(document.querySelector('[role="group"][aria-label="Automation type"]'),'Agent/Shell choice missing');
 assert(!document.querySelector('.automation-dialog [aria-label="Account"]'),'Empty account dropdown still present');
 assert(!document.querySelector('.automation-dialog [aria-label="Permission"]'),'Permission dropdown still present');
 assert(document.querySelector('[aria-label="Paste from clipboard"]'),'Paste action missing');
 assert(document.querySelector('[aria-label="Copy output"]'),'Copy action missing');
 assert(!document.querySelector('[aria-label="Describe automation task"]'),'Retired draft input is visible');
 assert(!document.querySelector('.automation-condition-chip'),'New automation should start without conditions');
 assert(document.querySelector('[aria-label="Model"]').closest('.automation-field-heading')===document.querySelector('[aria-label="Execution agent"]').closest('.automation-field-heading'),'Model occupies a separate row');
 assert(!document.querySelector('[aria-label="Toggle draft"]'),'Retired Draft with AI control is visible');
 const enterText=(node,value)=>{Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));};
 enterText(document.querySelector('[aria-label="Prompt to save"]'),'agent text');await pause();
 document.querySelector('.automation-type button:nth-child(2)').click();await pause();
 assert(document.querySelector('[aria-label="Script content"]').value==='','Shell inherited agent text');enterText(document.querySelector('[aria-label="Script content"]'),'shell text');await pause();
 for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);document.querySelector('[aria-label="Script context help"]').click();await pause();const help=document.querySelector('.info-popover'),r=help.getBoundingClientRect();assert(r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1,'Context popover exceeds viewport '+JSON.stringify({zoom,left:r.left,right:r.right,top:r.top,bottom:r.bottom,w:innerWidth,h:innerHeight,bodyZoom:getComputedStyle(document.body).zoom,style:help.getAttribute('style'),position:getComputedStyle(help).position}));assert(help.textContent.includes('CERBERUS_BRANCH'),'Script context help missing');document.querySelector('[aria-label="Script context help"]').click();await pause();}
 document.documentElement.style.setProperty('--ui-zoom',1);
 document.querySelector('.automation-type button:nth-child(3)').click();await pause();assert(document.querySelector('[aria-label="Notification message"]').value==='','Notification inherited shell text');enterText(document.querySelector('[aria-label="Notification message"]'),'notice text');await pause();
 document.querySelector('.automation-type button:nth-child(1)').click();await pause();assert(document.querySelector('[aria-label="Prompt to save"]').value==='agent text','Agent text not preserved');
 document.querySelector('.automation-type button:nth-child(2)').click();await pause();assert(document.querySelector('[aria-label="Script content"]').value==='shell text','Shell text not preserved');
 document.querySelector('.automation-type button:nth-child(3)').click();await pause();assert(document.querySelector('[aria-label="Notification message"]').value==='notice text','Notification text not preserved');
 document.querySelector('.automation-type button:nth-child(1)').click();await pause();enterText(document.querySelector('[aria-label="Prompt to save"]'),'');await pause();
 assert(!document.querySelector('.automation-repositories'),'Manual automation asks for projects before run');
 assert(document.querySelector('.automation-dialog-content').scrollHeight<=document.querySelector('.automation-dialog-content').clientHeight+2,'Default dialog requires scrolling: '+document.querySelector('.automation-dialog-content').scrollHeight+'/'+document.querySelector('.automation-dialog-content').clientHeight);
 const choose=async(label,value)=>{document.querySelector('.automation-condition-dialog footer button')?.click();await pause();if(label==='Condition'){for(const button of [...document.querySelectorAll('.automation-condition-remove')]){button.click();await pause();}label='Add condition';}const button=document.querySelector('.automation-dialog [aria-label="'+label+'"]');assert(button,'Missing '+label);button.click();await pause(0);const option=[...document.querySelectorAll('[role="option"]')].find(node=>node.dataset.value===value);assert(option,'Missing '+label+' option '+value);option.click();await pause();};
 await choose('Condition','interval');
 assert(document.querySelector('.automation-dialog > header [aria-label="Automation name"]'),'Automation name is not in the header');
 assert(document.querySelector('.automation-conditions > strong')?.textContent==='Conditions','Conditions row is not labeled');
 assert(document.querySelector('.automation-condition-chip').textContent.includes('60 min'),'Interval parameter is missing from its chip');
 assert(document.querySelector('.automation-condition-dialog')&&document.querySelector('.automation-dialog[inert]'),'Condition dialog did not block the automation form');
 document.querySelector('[aria-label="Interval minutes"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));await pause();
 assert(!document.querySelector('.automation-condition-dialog'),'Enter did not close the condition dialog');
 document.querySelector('.automation-condition-chip .automation-condition-edit').click();await pause();
 const intervalInput=document.querySelector('[aria-label="Interval minutes"]');
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(intervalInput,'30');intervalInput.dispatchEvent(new Event('input',{bubbles:true}));await pause();
 assert(document.querySelector('.automation-condition-chip').textContent.includes('30 min'),'Chip did not update after editing the interval');
 document.querySelector('.automation-condition-dialog footer button').click();await pause();
 document.querySelector('.automation-add-set').click();await pause();
 assert(document.querySelector('.automation-alternative-set'),'Missing OR condition row');
 document.querySelector('[aria-label="Add condition to set 2"]').click();await pause();
 [...document.querySelectorAll('[role="option"]')].find(node=>node.dataset.value==='fileChange').click();await pause();
 assert(document.querySelector('.automation-alternative-set').textContent.includes('On file change'),'Alternative set did not retain condition');
 assert(getComputedStyle(document.querySelector('.automation-alternative-set')).borderLeftColor!==getComputedStyle(document.querySelector('.automation-conditions')).borderLeftColor,'Condition rows share a color');
 for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',String(zoom));await pause();document.querySelector('[aria-label="Add condition to set 2"]').click();await pause();assert(document.querySelector('[role="option"]'),'OR row selector not usable at zoom '+zoom);document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause();}
 document.documentElement.style.setProperty('--ui-zoom','1');document.querySelector('[aria-label="Remove condition set 2"]').click();await pause();
 document.querySelector('.automation-condition-chip .automation-condition-edit').click();await pause();

 assert(document.querySelector('.automation-branch > strong')?.textContent==='Branch','Branch selector has no visible label');
 // Offscreen WebKit may suspend animation frames; focus restoration must still run.
 const requestFrame=window.requestAnimationFrame;
 window.requestAnimationFrame=()=>0;
 try{
  document.querySelector('.automation-condition-dialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause();
  assert(!document.querySelector('.automation-condition-dialog')&&!document.querySelector('.automation-dialog[inert]'),'Escape did not restore the main form');
  assert(document.querySelector('[data-condition="interval"] .automation-condition-edit')===document.activeElement,'Focus did not return to the condition chip');
 }finally{window.requestAnimationFrame=requestFrame;}
 const scopeBounds=document.querySelector('.automation-scope').getBoundingClientRect(),branchBounds=document.querySelector('.automation-branch').getBoundingClientRect();
 assert(Math.abs(scopeBounds.top-branchBounds.top)<2&&Math.abs(branchBounds.width-scopeBounds.width)<3,'Project and branch controls are not sharing the row equally: '+[scopeBounds.top,branchBounds.top,scopeBounds.width,branchBounds.width].join('/'));
 assert(document.querySelector('.automation-dialog-content').scrollHeight<=document.querySelector('.automation-dialog-content').clientHeight+2,'Folded interval dialog requires scrolling: '+document.querySelector('.automation-dialog-content').scrollHeight+'/'+document.querySelector('.automation-dialog-content').clientHeight);
 const repoIds=[...document.querySelectorAll('.automation-repository-choices > div input')].map((node,index)=>node.closest('label').textContent.trim());
 assert(!document.querySelector('.automation-repositories').open,'Projects expanded by default');
 assert(!document.querySelector('.automation-scope > .automation-scope-note'),'Project help occupies collapsed space');
 assert(document.querySelector('.automation-conditions').compareDocumentPosition(document.querySelector('.automation-repositories'))&Node.DOCUMENT_POSITION_FOLLOWING,'Condition must precede projects');
 document.querySelector('.automation-repositories summary').click();
 assert(document.querySelector('.automation-repository-choices .automation-scope-note')?.textContent.includes('Runs once per project'),'Expanded project help is missing');
 const all=document.querySelector('[aria-label="Select all projects"]');assert(all&&all.checked,'All projects should be selected by default');await pause();
 const selectedCount=[...document.querySelectorAll('.automation-repository-choices > div input')].filter(node=>node.checked).length;
 assert(selectedCount>=2,'Select all did not select multiple projects');
 const future=[...document.querySelectorAll('.automation-repository-choices label')].find(node=>node.textContent.includes('Include future'));assert(future&&future.querySelector('input').checked,'Future projects should be included by default');await pause();
 assert(document.querySelector('.automation-target-summary').textContent==='All','All scope summary missing');
 assert(document.querySelector('.automation-repositories summary small').textContent.includes(String(selectedCount)),'Selected count missing');
 document.querySelector('.automation-type button:nth-child(2)').click();await pause();
 assert(!document.querySelector('[aria-label="Execution agent"]'),'Shell mode has execution agent');
 assert(document.querySelector('.automation-output').getBoundingClientRect().width>0,'Script editor is hidden');
 const nameInput=document.querySelector('.automation-dialog [aria-label="Automation name"]');assert(nameInput,'Automation name missing');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(nameInput,'Fixture autosave');nameInput.dispatchEvent(new Event('input',{bubbles:true}));await pause();
 const textarea=document.querySelector('.automation-dialog textarea[aria-label="Script content"]');
 Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(textarea,'printf "fixture shell"');textarea.dispatchEvent(new Event('input',{bubbles:true}));await pause();
 assert(document.querySelector('.shell-editor-highlight .hljs-string'),'Shell string syntax is not highlighted');
 window.__automationStage='save retry';
 const originalSet=Storage.prototype.setItem;let failOnce=true;
 Storage.prototype.setItem=function(key,value){if(key==='gitcerberus.savedPrompts.v1'&&failOnce){failOnce=false;throw Error('Fixture storage failure');}return originalSet.call(this,key,value);};
 document.querySelector('.automation-dialog footer button:last-child').click();await pause();
 assert(document.querySelector('.automation-dialog'),'Dialog closed after failed save');
 assert(!document.querySelector('.saved-prompt-list article'),'Failed save appeared as a card');
 Storage.prototype.setItem=originalSet;
 document.querySelector('.automation-dialog footer button:last-child').click();await pause();
 assert(!document.querySelector('.automation-dialog'),'Dialog stayed open after successful save');
 let jobs=JSON.parse(localStorage.getItem('gitcerberus.savedPrompts.v1'));
 assert(jobs.length===1&&jobs[0].kind==='shell'&&!jobs[0].runtimeTarget&&jobs[0].includeFutureRepositories&&jobs[0].repositoryIds.length===selectedCount,'Shell automation did not save all targets');
 assert(document.querySelectorAll('.saved-prompt-list article').length===1,'Saved automation card missing');
 assert(document.querySelector('.saved-prompt-list article strong').textContent==='Fixture autosave','Automation name missing from card');
 assert(!document.querySelector('.saved-prompt-list article').textContent.includes('printf'), 'Automation content leaked onto card');
 const actionButtons=[...document.querySelectorAll('.saved-prompt-list article .saved-prompt-actions > button')];assert(actionButtons.length>=3&&Math.max(...actionButtons.map(button=>button.getBoundingClientRect().top))-Math.min(...actionButtons.map(button=>button.getBoundingClientRect().top))<2,'Automation actions are stacked vertically');
 const oldLogList=api.listAutomationLogs,oldLogRead=api.readAutomationLog;
 const copyFixtureTime=Date.now();
 api.listAutomationLogs=async()=>[{repositoryId:jobs[0].repositoryId,runId:'copy-fixture',createdAt:copyFixtureTime,status:'completed'}];
 api.readAutomationLog=async()=>({repositoryId:jobs[0].repositoryId,runId:'copy-fixture',createdAt:copyFixtureTime,stdout:'fixture stdout',stderr:'fixture stderr',response:'fixture response',activity:'fixture activity'});
 let copiedLog='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copiedLog=text;}}});
 document.querySelector('.saved-prompt-list article [aria-label^="Log for "]').click();await wait(()=>document.querySelector('.automation-log-dialog'));
 await wait(()=>document.querySelector('.automation-log-lines')?.textContent.includes('fixture activity'));
 document.querySelector('[aria-label="Copy automation log"]').click();await pause();
 assert(['fixture stdout','fixture stderr','fixture response','fixture activity'].every(value=>copiedLog.includes(value)),'Copy log omitted saved output sections');
 assert(copiedLog.includes(new Date(copyFixtureTime).toLocaleString()),'Copied log omitted the run timestamp');
 assert(document.querySelector('[aria-label="Copy automation log"]').classList.contains('copied'),'Copy corner badge missing');
 assert(document.querySelector('[aria-label="Copy automation log"]').textContent==='','Copy button should be icon-only');
 let externalClipboard='different clipboard';navigator.clipboard.readText=async()=>externalClipboard;
 window.dispatchEvent(new Event('focus'));await pause();
 assert(!document.querySelector('[aria-label="Copy automation log"]').classList.contains('copied'),'Badge stayed after clipboard content changed');
 delete navigator.clipboard.readText;

 navigator.clipboard.writeText=async()=>{throw Error('Clipboard denied');};
 document.querySelector('[aria-label="Copy automation log"]').click();await pause();
 assert([...document.querySelectorAll('.automation-log-dialog [role="status"]')].some(node=>node.textContent.includes('Clipboard denied')),'Clipboard failure was not shown');
 navigator.clipboard.writeText=async text=>{copiedLog=text;};
 api.listAutomationLogs=oldLogList;api.readAutomationLog=oldLogRead;
 const logStore=await import(logPath);
 const runningLog={automationId:jobs[0].id,repositoryId:jobs[0].repositoryId,runId:'live-fixture',createdAt:Date.now()+1000,kind:'shell',status:'running',command:'echo live',stdout:'',stderr:'',response:'',activity:''};
 await logStore.beginAutomationLog(runningLog);await pause();
 assert(document.querySelector('[aria-label="Automation log run"]').textContent.includes('running'),'Active run was not selected by default');
 logStore.updateAutomationLog(runningLog,{stdout:'live stdout',activity:'live activity'});
 await wait(()=>document.querySelector('.automation-log-dialog').textContent.includes('live activity'));
 assert(!document.querySelector('.automation-log-dialog').textContent.includes('fixture stdout'),'Running log mixed in the previous saved run');
 const scrollingLog=document.querySelector('.automation-detail-pane[aria-label="Automation log"] .automation-detail-scroll');
 const longOutput=Array.from({length:120},(_,index)=>'log line '+index).join('\n');
 logStore.updateAutomationLog(runningLog,{stdout:longOutput});await pause();
 assert(scrollingLog.scrollHeight>scrollingLog.clientHeight,'Log scroll fixture did not overflow');
 assert(scrollingLog.scrollHeight-scrollingLog.clientHeight-scrollingLog.scrollTop<=2,'Live log did not follow output to the bottom');
 scrollingLog.scrollTop=0;scrollingLog.dispatchEvent(new Event('scroll'));await pause();
 logStore.updateAutomationLog(runningLog,{stdout:longOutput+'\nmore output'});await pause();
 assert(scrollingLog.scrollTop===0,'Live output moved a user reading earlier lines');
 scrollingLog.scrollTop=scrollingLog.scrollHeight;scrollingLog.dispatchEvent(new Event('scroll'));await pause();
 logStore.updateAutomationLog(runningLog,{stdout:longOutput+'\nmore output\nlast output'});await pause();
 assert(scrollingLog.scrollHeight-scrollingLog.clientHeight-scrollingLog.scrollTop<=2,'Following did not resume after scrolling to the bottom');
 document.querySelector('[aria-label="Automation log run"]').click();await pause();
 assert(![...document.querySelectorAll('[role="option"]')].some(node=>node.textContent.includes('Choose')),'Log selector contains a placeholder');
 document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause();
 await logStore.finishAutomationLog({...runningLog,status:'completed',stdout:'live final',activity:'finished'});
 await wait(()=>document.querySelector('.automation-log-dialog').textContent.includes('live final'));
 assert(document.querySelector('[aria-label="Automation log run"]').textContent.includes('completed'),'Running entry did not transition to completed');
 assert((await api.listAutomationLogs(jobs[0].id)).filter(log=>log.runId==='live-fixture').length===1,'Progress created duplicate saved log entries');


 assert(document.querySelector('.automation-detail-pane .shell-code').textContent.includes('printf "fixture shell"'),'Inspect view omitted script');
 document.querySelector('[aria-label="Close automation details"]').click();await pause();
 window.__automationStage='edit existing automation';
 const originalId=jobs[0].id;
 document.querySelector('.saved-prompt-list [aria-label^="Edit "]').click();await wait(()=>document.querySelector('[aria-label="Edit automation"]'));
 assert(document.querySelector('[aria-label="Automation name"]').value==='Fixture autosave','Edit did not prefill name');
 assert(document.querySelector('[aria-label="Script content"]').value==='printf "fixture shell"','Edit did not prefill script');
 assert(document.querySelector('.automation-condition-chip').textContent.includes('Every interval'),'Edit did not prefill condition');
 assert(document.querySelector('.automation-target-summary').textContent==='All','Edit did not prefill future project scope');
 enterText(document.querySelector('textarea[aria-label="Script content"]'),'printf "revised shell"');await pause();
 document.querySelector('.automation-dialog footer button:last-child').click();await wait(()=>!document.querySelector('.automation-dialog'));
 jobs=JSON.parse(localStorage.getItem('gitcerberus.savedPrompts.v1'));
 assert(jobs.length===1&&jobs[0].id===originalId&&jobs[0].prompt==='printf "revised shell"'&&jobs[0].enabled,'Edit created a duplicate or lost its schedule');
 const shellCalls=[];api.repositories=async()=>jobs[0].repositoryIds.map(id=>({id,localPath:'/tmp/'+id,displayName:id}));api.runAutomationShell=async(repo,script,onOutput,incoming,outgoing,context)=>{onOutput?.({stream:'stdout',text:'fixture result\n'});await pause(180);shellCalls.push({repo,script,context});return {result:'fixture result',stdout:'fixture result',stderr:''};};
 document.querySelector('.saved-prompt-list [aria-label^="Run "]').click();await wait(()=>document.querySelector('[aria-label="Run automation"]'));
 assert(shellCalls.length===0,'Scheduled job ran before manual project selection');
 const defaultRunButton=document.querySelector('.automation-runtime-dialog footer button:last-child');
 await wait(()=>!defaultRunButton.disabled);assert(!defaultRunButton.disabled,'Run once requires interacting with a visibly selected project');
 const defaultRepositoryLabel=document.querySelector('.automation-runtime-dialog [aria-label="Project"]').textContent;
 document.querySelector('.automation-runtime-dialog footer button:last-child').click();
 await wait(()=>document.querySelector('.automation-detail-pane[aria-label="Automation log"] .automation-log-lines')?.textContent.includes('fixture result'));await wait(()=>shellCalls.length===1);
 assert(shellCalls[0].repo===jobs[0].repositoryIds[0],'Run now did not target the default in-scope project');
 assert(defaultRepositoryLabel.includes(shellCalls[0].repo)||defaultRepositoryLabel.includes('backend-api'),'Displayed project did not match the default run');
 await wait(()=>document.querySelector('[aria-label="Automation log run"]')?.textContent.includes('completed'));
 assert((await wait(()=>document.querySelector('.automation-detail-pane[aria-label="Automation log"] .automation-log-lines'))).textContent.includes('fixture result'),'Shell output was not retained in the log viewer');
 const logBounds=document.querySelector('.automation-log-dialog').getBoundingClientRect();assert(logBounds.left>=-1&&logBounds.right<=innerWidth+1&&logBounds.top>=-1&&logBounds.bottom<=innerHeight+1,'Automation log viewer exceeds the window');
 window.__automationStage='manual details';
 (await wait(()=>document.querySelector('[aria-label="Close automation details"]'))).click();await pause();
 window.__automationStage='manual runtime target';
 document.querySelector('.automation-list-header button').click();await wait(()=>document.querySelector('.automation-dialog'));
 await choose('Condition','manual');
 assert(!document.querySelector('.automation-repositories')&&!document.querySelector('.automation-branch'),'Manual target or branch selection visible');
 document.querySelector('[aria-label="Add condition"]').click();await pause();assert(!document.querySelector('[role="option"]'),'Manual allowed another condition');document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await pause();
 document.querySelector('.automation-type button:nth-child(2)').click();await pause();
 const scriptOutput=document.querySelector('textarea[aria-label="Script content"]');
 enterText(scriptOutput,'printf "generated"');await pause();
 scriptOutput.dispatchEvent(new KeyboardEvent('keydown',{key:'z',ctrlKey:true,bubbles:true,cancelable:true}));await pause();assert(scriptOutput.value==='','Output undo failed');
 scriptOutput.dispatchEvent(new KeyboardEvent('keydown',{key:'y',ctrlKey:true,bubbles:true,cancelable:true}));await pause();assert(scriptOutput.value==='printf "generated"','Output redo failed');
 const manualName=document.querySelector('.automation-dialog [aria-label="Automation name"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(manualName,'Manual shell');manualName.dispatchEvent(new Event('input',{bubbles:true}));await pause();
 const manualScript=document.querySelector('textarea[aria-label="Script content"]');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(manualScript,'printf "manual"');manualScript.dispatchEvent(new Event('input',{bubbles:true}));await pause();
 assert(!document.querySelector('.automation-dialog footer button:last-child').disabled,'Manual Save disabled: '+document.querySelector('.automation-dialog [role="status"]')?.textContent);
 document.querySelector('.automation-dialog footer button:last-child').click();await pause();
 jobs=JSON.parse(localStorage.getItem('gitcerberus.savedPrompts.v1'));const manualJob=jobs.find(item=>item.trigger==='manual');
 assert(manualJob&&manualJob.runtimeTarget&&manualJob.repositoryIds.length===0,'Manual job required targets at creation');
 window.__automationStage='manual choose project';
 [...document.querySelectorAll('.saved-prompt-list [aria-label^="Run "]')].at(-1).click();await wait(()=>document.querySelector('[aria-label="Run automation"]'));
 assert(shellCalls.length===1,'Manual job ran before project selection');
 assert(!document.querySelector('.automation-runtime-dialog footer button:last-child').disabled,'Manual automation did not preselect a project');
 window.__automationStage='manual select project';
 document.querySelector('[aria-label="Project"]').click();await pause();const runtimeOption=document.querySelector('[role="option"][data-value="'+jobs[0].repositoryIds[0]+'"]');assert(runtimeOption,'Runtime project option missing');runtimeOption.click();await pause();
 window.__automationStage='manual run';
 document.querySelector('.automation-runtime-dialog footer button:last-child').click();await wait(()=>shellCalls.length===2);
 (await wait(()=>document.querySelector('[aria-label="Close automation details"]'))).click();await pause();
 window.__automationStage='multi-project agent';
 const savedPath=promptPath;
 const {savePrompt,savedPrompts,removePrompt,runSavedPrompt,checkSavedPromptSchedule,recordAutomationFileChange,recordAutomationCommit}=await import(savedPath);
 const calls=[];api.runNewAgentConversation=async(repo,provider,identity,mode,prompt)=>{calls.push({repo,provider,identity,mode,prompt});return {text:'Fixture reply',sessionId:'session-'+repo};};
 const targetIds=jobs[0].repositoryIds.slice(0,2);
 savePrompt({id:'new-fixture',repositoryId:targetIds[0],repositoryIds:targetIds,provider:'claude',threadId:'',title:'New Claude conversation',prompt:'Summarize this project',manualInputs:[{name:'version',type:'choice',options:['major','minor','patch'],defaultValue:'patch'}],trigger:'manual',minutes:60,enabled:false,nextAt:Date.now(),editor:'vscode',target:'new',route:'identity',mode:'edit',accountsByRepository:Object.fromEntries(targetIds.map((id,index)=>[id,{profile:{id:'claude-'+index,provider:'claude',label:'Fixture'},route:'identity'}]))});
 await runSavedPrompt('new-fixture',true,targetIds[0],undefined,undefined,undefined,undefined,undefined,undefined,{version:'minor'});
 await runSavedPrompt('new-fixture',true,targetIds[1]);
 assert(calls.length===2&&calls[0].identity==='claude-0'&&calls[1].identity==='claude-1','Agent did not use each project account');
 assert(calls[0].prompt.includes('{"version":"minor"}')&&calls[1].prompt.includes('{"version":"patch"}'),'Agent prompt lost manual inputs or defaults');
 assert(calls.every(call=>call.mode==='full'),'Write automation did not receive Git/network permissions');
 assert(JSON.parse(localStorage.getItem('gitcerberus.agentChats')).some(chat=>chat.session?.sessionId==='session-'+targetIds[1]),'New chat not recorded in app history');
 assert(targetIds.every(id=>JSON.parse(localStorage.getItem('gitcerberus.agentChats')).find(chat=>chat.session?.sessionId==='session-'+id)?.name==='New Claude conversation'),'Automation title was not used as conversation name');
 window.__automationStage='file change debounce';
 savePrompt({...jobs[0],id:'file-change-fixture',title:'File change fixture',repositoryIds:[targetIds[0]],repositoryId:targetIds[0],includeFutureRepositories:false,runtimeTarget:false,trigger:'fileChange',conditions:['fileChange'],conditionSets:undefined,debounceSeconds:30,enabled:true,state:undefined});
 const beforeFileRuns=shellCalls.length,clock=Date.now();
 recordAutomationFileChange(targetIds[0],clock+1000);
 await checkSavedPromptSchedule(clock+25000);assert(shellCalls.length===beforeFileRuns,'File automation ran before debounce');
 await checkSavedPromptSchedule(clock+32000);await wait(()=>shellCalls.length===beforeFileRuns+1);await wait(()=>JSON.parse(localStorage.getItem('gitcerberus.savedPromptExecution.v1:file-change-fixture')||'null')?.fields.state==='completed');
 await checkSavedPromptSchedule(clock+65000);assert(shellCalls.length===beforeFileRuns+1,'File automation reran without a new file change');
 window.__automationStage='commit event project scope';
 savePrompt({...savedPrompts().find(job=>job.id==='file-change-fixture'),enabled:false});
 savePrompt({...jobs[0],id:'commit-scope-fixture',title:'Commit scope fixture',repositoryIds:targetIds,repositoryId:targetIds[0],includeFutureRepositories:false,runtimeTarget:false,trigger:'commit',conditions:['commit'],conditionSets:undefined,commitBranch:'*',enabled:true,state:'running'});
 const beforeCommitRuns=shellCalls.length;
 const waitCommitRuns=async(count)=>{await wait(()=>{void checkSavedPromptSchedule();return shellCalls.length>=count;});};
 await recordAutomationCommit(targetIds[1],{head:'commit-before',branch:'wip',reflog:'commit: baseline'});
 await recordAutomationCommit(targetIds[1],{head:'commit-after',branch:'wip',reflog:'commit: fixture'});
 await waitCommitRuns(beforeCommitRuns+1);
 assert(shellCalls.at(-1).repo===targetIds[1],'Commit in one watched project ran in another project');
 await wait(()=>{void checkSavedPromptSchedule();return savedPrompts().find(job=>job.id==='commit-scope-fixture')?.state==='completed';});
 const branchRef=(branch,head,reflog='commit: worktree')=>({key:'refs/heads/'+branch,branch,head,reflog});
 const state=(refs)=>({head:'primary-unchanged',branch:'main',reflog:'commit: primary',refs});
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged','branch: baseline')]));
 const worktreeBefore=shellCalls.length;
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged'),branchRef('agent/new','primary-unchanged','branch: Created from HEAD')]));
 await pause();assert(shellCalls.length===worktreeBefore,'Branch creation incorrectly triggered a commit automation');
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged'),branchRef('agent/new','worktree-commit')]));
 await waitCommitRuns(worktreeBefore+1);await wait(()=>{void checkSavedPromptSchedule();return savedPrompts().find(job=>job.id==='commit-scope-fixture')?.state==='completed';});
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged'),branchRef('agent/new','worktree-commit')]));
 await pause();assert(shellCalls.length===worktreeBefore+1,'Duplicate worktree events retriggered the automation');
 assert(shellCalls.at(-1).context.CERBERUS_BRANCH==='agent/new'&&shellCalls.at(-1).context.CERBERUS_COMMIT_SHA==='worktree-commit','Worktree branch and commit context was lost');
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged'),branchRef('agent/new','worktree-commit-2'),branchRef('agent/second','second-commit')]));
 await waitCommitRuns(worktreeBefore+2);await wait(()=>{void checkSavedPromptSchedule();return savedPrompts().find(job=>job.id==='commit-scope-fixture')?.state==='completed';});
 await waitCommitRuns(worktreeBefore+3);await wait(()=>{void checkSavedPromptSchedule();return savedPrompts().find(job=>job.id==='commit-scope-fixture')?.state==='completed';});
 assert(shellCalls.slice(-2).map(call=>call.context.CERBERUS_BRANCH).sort().join(',')==='agent/new,agent/second','Concurrent branch commits overwrote a pending event');

 window.__automationStage='stale aggregate state with OR commit triggers';
 savePrompt({...savedPrompts().find(job=>job.id==='commit-scope-fixture'),state:'running',conditions:['handoff'],conditionSets:[['handoff'],['commit']],handoffName:'fixture-unavailable'});
 const beforeStaleComposite=shellCalls.length;
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged'),branchRef('agent/new','imported-from-remote','merge refs/remotes/origin/wip: Fast-forward'),branchRef('agent/second','second-commit')]));
 await checkSavedPromptSchedule();await pause();
 assert(shellCalls.length===beforeStaleComposite,'Catching up from remote triggered a commit automation');
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged'),branchRef('agent/new','fresh-after-interruption'),branchRef('agent/second','second-commit')]));
 await waitCommitRuns(beforeStaleComposite+1);
 await wait(()=>{void checkSavedPromptSchedule();return savedPrompts().find(job=>job.id==='commit-scope-fixture')?.state==='completed';});
 assert(shellCalls.at(-1).context.CERBERUS_COMMIT_SHA==='fresh-after-interruption','Stale aggregate state lost the new context');
 assert(savedPrompts().find(job=>job.id==='commit-scope-fixture').enabled,'Recovery disabled the automation');
 window.__automationStage='distinct commits in an OR trigger';
 const beforeQueuedComposite=shellCalls.length;
 await recordAutomationCommit(targetIds[1],state([branchRef('main','primary-unchanged'),branchRef('agent/new','queued-first'),branchRef('agent/second','queued-second')]));
 await waitCommitRuns(beforeQueuedComposite+2);
 assert(shellCalls.slice(-2).map(call=>call.context.CERBERUS_COMMIT_SHA).sort().join(',')==='queued-first,queued-second','An OR trigger discarded a separate commit context');
 await wait(()=>{void checkSavedPromptSchedule();return savedPrompts().find(job=>job.id==='commit-scope-fixture')?.state==='completed';});
 const recoveredRepo=targetIds[0];
 localStorage.setItem('gitcerberus.commitCheckpoint.v1:'+recoveredRepo,JSON.stringify([['refs/heads/wip','before-restart']]));
 const beforeCheckpoint=shellCalls.length;
 await recordAutomationCommit(recoveredRepo,state([branchRef('wip','after-restart')]));
 await waitCommitRuns(beforeCheckpoint+1);
 assert(shellCalls.at(-1).context.CERBERUS_COMMIT_SHA==='after-restart','A persisted branch checkpoint was treated as a first observation');
 await wait(()=>{void checkSavedPromptSchedule();return savedPrompts().find(job=>job.id==='commit-scope-fixture')?.state==='completed';});
 savePrompt({...savedPrompts().find(job=>job.id==='commit-scope-fixture'),enabled:false});
 window.__automationStage='interval project scope';
 // Drop the original interval rule from competition so this fixture stays on the simple per-project schedule path.
 savePrompt({...savedPrompts().find(job=>job.id===jobs[0].id),enabled:false,trigger:'manual',conditions:['manual'],conditionSets:undefined});
 savePrompt({...jobs[0],id:'interval-scope-fixture',title:'Interval scope fixture',repositoryIds:targetIds,repositoryId:targetIds[0],includeFutureRepositories:false,runtimeTarget:false,trigger:'interval',conditions:undefined,conditionSets:undefined,commitBranch:'*',nextAt:0,enabled:true,state:undefined});
 const beforeIntervalRuns=shellCalls.length;
 await checkSavedPromptSchedule();
 await wait(()=>shellCalls.length===beforeIntervalRuns+targetIds.length);
 assert(targetIds.every(id=>shellCalls.slice(beforeIntervalRuns).some(call=>call.repo===id)),'Scheduled interval did not run separately in every selected project');
 await wait(()=>savedPrompts().find(job=>job.id==='interval-scope-fixture')?.state==='completed');
 savePrompt({...savedPrompts().find(job=>job.id==='interval-scope-fixture'),enabled:false});
 window.__automationStage='changed lines threshold';
 savePrompt({...savedPrompts().find(job=>job.id==='file-change-fixture'),enabled:false});
 let changedLines=2;api.repositoryChangeSummary=async()=>({head:'fixture-head',changedLines});
 savePrompt({...jobs[0],id:'changed-lines-fixture',title:'Changed lines fixture',repositoryIds:[targetIds[0]],repositoryId:targetIds[0],includeFutureRepositories:false,runtimeTarget:false,trigger:'changeCount',conditions:['changeCount'],conditionSets:undefined,changeThreshold:3,debounceSeconds:30,enabled:true,state:undefined});
 const beforeThresholdRuns=shellCalls.length,thresholdClock=Date.now();
 recordAutomationFileChange(targetIds[0],thresholdClock);await checkSavedPromptSchedule(thresholdClock+31000);
 assert(shellCalls.length===beforeThresholdRuns,'Threshold automation ran below three changed lines');
 changedLines=3;recordAutomationFileChange(targetIds[0],thresholdClock+32000);await checkSavedPromptSchedule(thresholdClock+64000);
 await wait(()=>shellCalls.length===beforeThresholdRuns+1);
 // Priority peers include disabled rules; clear finished fixtures so the layout dialog only asks for a name.
 for(const id of ['file-change-fixture','changed-lines-fixture','interval-scope-fixture','commit-scope-fixture'])removePrompt(id);
 window.__automationStage='dialog layout';
 document.querySelector('.automation-list-header button').click();await wait(()=>document.querySelector('.automation-dialog'));
 await choose('Condition','fileChange');await choose('Add condition','idleTime');assert(document.querySelector('[aria-label="Idle time minutes"]').value==='5','Idle time default is not five minutes');assert(document.querySelector('.automation-dialog > footer .automation-validation-hint')?.textContent.includes('Name this automation')&&document.querySelector('.automation-dialog > footer .automation-primary-action').disabled,'Missing footer validation and disabled Save');assert(document.querySelector('.automation-dialog-content').scrollHeight<=document.querySelector('.automation-dialog-content').clientHeight+2,'File change dialog requires scrolling at default size');
 await choose('Condition','changeCount');assert(document.querySelector('[aria-label="Changed lines threshold"]').value==='10','Changed-lines threshold default is not ten');assert(document.querySelector('.automation-dialog-content').scrollHeight<=document.querySelector('.automation-dialog-content').clientHeight+2,'Changed-lines dialog requires scrolling at default size');
 await choose('Condition','manual');
 assert(document.querySelector('.automation-output [aria-label="Execution agent"]'),'Execution agent selector is detached from the Agent prompt');
 for(const zoom of [1,1.4,1.5]){
  document.documentElement.style.setProperty('--ui-zoom',zoom);await pause();
  const pane=document.querySelector('.automation-dialog'),bounds=pane.getBoundingClientRect();
  assert(bounds.left>=-1&&bounds.right<=innerWidth+2&&pane.scrollWidth<=pane.clientWidth+2,'Dialog overflow at '+zoom);
  const providerSelect=pane.querySelector('[aria-label="Execution agent"]');providerSelect.click();await pause();
  const menu=document.querySelector('[role="listbox"]');assert(menu,'Provider menu did not open');
  const rect=menu.getBoundingClientRect();assert(rect.left>=-1&&rect.right<=innerWidth+1&&rect.top>=-1&&rect.bottom<=innerHeight+1,'Provider menu outside viewport at '+zoom);
  menu.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await pause();
 }
 document.documentElement.style.setProperty('--ui-zoom',1);
 document.querySelector('[aria-label="Close new automation"]').click();
 window.__automationStage='prompt edge icon';
 [...document.querySelectorAll('aside nav button')].find(node=>node.textContent.includes('Projects')).click();
 const row=await wait(()=>document.querySelector('.repo-row'));row.click();await pause();
 const copyCheckpoint=await wait(()=>document.querySelector('[aria-label="Copy checkpoint commit prompt"]'));
 let checkpointText='';const clipboardDescriptor=Object.getOwnPropertyDescriptor(navigator,'clipboard');
 Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>{checkpointText=text;}}});
 copyCheckpoint.click();await wait(()=>checkpointText);
 assert(checkpointText.startsWith('Create a checkpoint commit for the work you have been performing in this task.')&&checkpointText.includes('Account for every modified, deleted, and untracked file.')&&checkpointText.includes('Do not push.')&&checkpointText.endsWith('Treat the repository state as authoritative if it differs from your recollection of the work.'),'Built-in checkpoint prompt differs from the requested template');
 document.querySelector('[aria-label="Edit checkpoint commit prompt"]').click();
 const checkpointEditor=await wait(()=>document.querySelector('textarea[aria-label="Checkpoint commit prompt"]'));
 assert(checkpointEditor.value===checkpointText,'Checkpoint editor did not load the current template');
 Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(checkpointEditor,'Custom checkpoint instruction');checkpointEditor.dispatchEvent(new Event('input',{bubbles:true}));await pause();
 document.querySelector('.checkpoint-prompt-dialog footer .automation-primary-action').click();await wait(()=>!document.querySelector('.checkpoint-prompt-dialog'));
 checkpointText='';copyCheckpoint.click();await wait(()=>checkpointText);
 assert(checkpointText==='Custom checkpoint instruction','Copy did not use the saved custom template');
 document.querySelector('[aria-label="Edit checkpoint commit prompt"]').click();await wait(()=>document.querySelector('.checkpoint-prompt-dialog'));
 assert(document.querySelector('textarea[aria-label="Checkpoint commit prompt"]').value==='Custom checkpoint instruction','Saved custom prompt was not restored in the editor');
 document.querySelector('.checkpoint-prompt-dialog footer button:first-of-type').click();await pause();
 assert(document.querySelector('textarea[aria-label="Checkpoint commit prompt"]').value.startsWith('Create a checkpoint commit for the work you have been performing'),'Restore default did not restore the requested template');
 document.querySelector('.checkpoint-prompt-dialog footer .automation-primary-action').click();await wait(()=>!document.querySelector('.checkpoint-prompt-dialog'));
 checkpointText='';copyCheckpoint.click();await wait(()=>checkpointText);
 assert(checkpointText.includes('Do not push.'),'Restored template was not copied');
 if(clipboardDescriptor)Object.defineProperty(navigator,'clipboard',clipboardDescriptor);else delete navigator.clipboard;
 const checkbox=await wait(()=>document.querySelector('.provider-controls label.provider-codex input'));if(!checkbox.checked)checkbox.click();
 document.querySelector('[aria-label="Refresh conversations"]').click();
 (await wait(()=>[...document.querySelectorAll('.codex-thread-list button')].find(node=>node.textContent.includes('Saved prompt target')))).click();
 await wait(()=>document.querySelector('.codex-message.user .save-prompt-edge'));await pause(200);
 document.querySelector('.codex-message.user .save-prompt-edge').click();
 const prefilled=await wait(()=>document.querySelector('.automation-dialog textarea[aria-label="Prompt to save"]'));
 assert(prefilled.value==='Start','Prompt text was not prefilled');
 assert(document.querySelector('.automation-dialog [aria-label="Execution agent"]').textContent.includes('Codex'),'Provider was not prefilled');
 window.__automationStage='notification and commit';
 document.querySelector('[aria-label="Close new automation"]').click();
 [...document.querySelectorAll('aside nav button')].find(node=>node.textContent.includes('Automation')).click();
 (await wait(()=>document.querySelector('.automation-list-header button'))).click();await pause();
 [...document.querySelectorAll('.automation-type button')].find(node=>node.textContent==='Notification').click();await pause();
 assert(document.querySelector('[aria-label="Notification message"]'),'Notification message field missing');
 const addOutput=await wait(()=>document.querySelector('[aria-label="Add output"]'));
 assert(addOutput.title==='Add output','Add output tooltip missing');
 addOutput.click();await pause();
 document.querySelector('[aria-label="Output type 1"]').click();await pause();
 const handoffOutput=await wait(()=>document.querySelector('[role="option"][data-value="handoff"]'));
 assert(document.querySelector('.app-select-group')?.textContent==='Manually specified','Manual outputs should be grouped in the dropdown');
 handoffOutput.click();await pause();
 assert(document.querySelector('[aria-label="Outgoing handoff name"]'),'Notification handoff field missing');
 assert(!document.querySelector('.automation-draft'),'Notification editor should not show agent drafting');
 const commitSelect=document.querySelector('[aria-label="Add condition"]');commitSelect.click();await pause();
 const commitOption=[...document.querySelectorAll('[role="option"]')].find(node=>node.textContent.includes('On commit'));assert(commitOption,'Commit condition missing');commitOption.click();await pause();
 assert(document.querySelector('[aria-label="Branch patterns"]')&&document.querySelector('[aria-label="All except"]'),'Commit branch pattern controls missing');
 assert(!document.querySelector('.automation-dialog-content .automation-pair-warnings'),'Pair warning is taking dialog content space');
 commitSelect.click();await pause();
 const handoffOption=[...document.querySelectorAll('[role="option"]')].find(node=>node.textContent==='Handoff');assert(handoffOption,'Handoff condition missing');handoffOption.click();await pause();
 assert(document.querySelector('[aria-label="Incoming handoff name"]'),'Incoming handoff field missing');
 const incomingName=document.querySelector('[aria-label="Incoming handoff name"]');
 assert(!incomingName.placeholder,'Incoming handoff field has hint text');
 incomingName.focus();document.execCommand('insertText',false,'review');await pause();
 assert(incomingName.value==='review','Incoming handoff field rejected a new name');
 const requiredVariables=document.querySelector('[aria-label="Required handoff flags"]');assert(requiredVariables,'Missing handoff variable requirements');
 requiredVariables.focus();document.execCommand('insertText',false,'v, ready');await pause();
 assert(requiredVariables.value==='v, ready','Variable requirements did not update');
 for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',String(zoom));await pause();const dialog=document.querySelector('.automation-condition-dialog').getBoundingClientRect();const field=requiredVariables.getBoundingClientRect();assert(dialog.top>=-2&&dialog.bottom<=innerHeight+2&&field.right<=dialog.right+2,'Handoff variables overflow at zoom '+zoom);}
 document.documentElement.style.setProperty('--ui-zoom','1');await pause();
 document.querySelector('.automation-condition-dialog footer button').click();await pause();
 assert(document.querySelector('[data-condition="handoff"]').textContent.includes('v + ready true'),'Variable requirements absent from condition chip');
 [...document.querySelectorAll('.automation-type button')].find(node=>node.textContent==='Agent').click();await pause();
 assert(document.querySelector('[aria-label="Outgoing handoff name"]'),'Outgoing handoff field missing');
 const outgoingName=document.querySelector('[aria-label="Outgoing handoff name"]');
 assert(!outgoingName.placeholder,'Outgoing handoff field has hint text');
 outgoingName.focus();document.execCommand('insertText',false,'correction');await pause();
 assert(outgoingName.value==='correction','Outgoing handoff field rejected a new name');
 document.querySelector('[aria-label="Handoff help"]').click();await pause();assert(document.querySelector('.info-popover').textContent.includes('Handoffs trigger'),'Handoff help popover is missing');assert(document.querySelector('.info-popover').textContent.includes('Agent:')&&document.querySelector('.info-popover').textContent.includes('Script:')&&document.querySelector('.info-popover').textContent.includes('CERBERUS_HANDOFF_REVIEW'),'Flag help missing Agent or Script example');document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await pause();assert(!document.querySelector('.info-popover')&&document.querySelector('.automation-dialog'),'Popover Escape closed the dialog');
 assert(document.querySelector('.automation-emits').getBoundingClientRect().top>=document.querySelector('.automation-output textarea').getBoundingClientRect().bottom-2,'Emit field is not below the prompt');
 outgoingName.focus();outgoingName.select();document.execCommand('insertText',false,'(new-handoff)');await pause();
 assert(document.querySelector('[aria-label="Outgoing handoff name"]').value==='(new-handoff)','The field rejected a new handoff name');
 const promptModule=await import(promptPath);
 const noticeModule=await import(apiPath.replace('/lib/api.ts','/lib/automationNotifications.ts'));
 const targetId=jobs[0].repositoryIds[0];
 promptModule.savePrompt({id:'fixture-notification',kind:'notification',title:'Fixture notice',repositoryId:targetId,repositoryIds:[targetId],repositoryLabels:{[targetId]:'Fixture project'},provider:'codex',threadId:'',prompt:'Ready to review',emitsHandoffs:['notice'],trigger:'manual',minutes:60,enabled:false,nextAt:0,editor:'vscode'});
 const emitted=[];const originalPublish=api.publishHandoff;api.publishHandoff=async(repo,name,runId,payload)=>{emitted.push({repo,name,payload});return false;};
 await promptModule.runSavedPrompt('fixture-notification',true,targetId);api.publishHandoff=originalPublish;
 assert(emitted.length===1&&emitted[0].repo===targetId&&emitted[0].name==='notice'&&emitted[0].payload==='Ready to review','Notification did not emit its message as a handoff');
 assert(noticeModule.useAutomationNotices,'Notification store unavailable');
 assert(localStorage.getItem('gitcerberus.automationNotifications.v1').includes('Fixture project'),'Triggered notification omitted project name');
 window.__automationStage='failed automation actions and manual branch override';
 document.querySelector('[aria-label="Close new automation"]')?.click();await pause();
 const correction={...jobs[0],id:'manual-correction-fixture',title:'Post-commit review (correction) fixture',repositoryId:targetId,repositoryIds:[targetId],includeFutureRepositories:false,trigger:'commit',conditions:['commit'],conditionSets:undefined,commitBranch:'correction/*',commitAllExcept:false,kind:'shell',emitsHandoffs:[],prompt:'correction fixture',enabled:true,state:undefined};
 promptModule.savePrompt(correction);
 const originalCommitState=api.repositoryCommitState;api.repositoryCommitState=async()=>({branch:'wip',sha:'fixture',reflog:[],refs:[]});
 let correctionCalls=0;
 api.runAutomationShell=async()=>{correctionCalls++;throw Error('Correction fixture failure');};
 await promptModule.runSavedPrompt(correction.id,false,targetId);
 assert(correctionCalls===0,'Automatic branch filter was bypassed');
 await promptModule.runSavedPrompt(correction.id,true,targetId);
 assert(correctionCalls===1,'Manual run silently skipped a nonmatching branch');
 assert(promptModule.savedPrompts().find(job=>job.id===correction.id).enabled,'Action failure disabled the automation');
 const failedNotice=JSON.parse(localStorage.getItem('gitcerberus.automationNotifications.v1')).find(item=>item.automationId===correction.id&&item.status==='failed');
 assert(failedNotice?.runId,'Failure notification does not identify its run');
 api.runAutomationShell=async()=>({result:'Later successful run',stdout:'Later successful run',stderr:''});
 await promptModule.runSavedPrompt(correction.id,true,targetId);await pause();
 document.querySelector('.notification-trigger').click();await pause();
 const failureItem=[...document.querySelectorAll('.notification-item.failed')].find(item=>item.textContent.includes(correction.title));
 assert(failureItem,'Failure notification is missing');
 [...failureItem.querySelectorAll('button')].find(button=>button.textContent==='Open log').click();
 const failureDialog=await wait(()=>document.querySelector('.automation-log-dialog'));
 await wait(()=>failureDialog.textContent.includes('Correction fixture failure'));
 assert(!failureDialog.textContent.includes('Later successful run'),'Open log selected a later run instead of the failed run');
 document.querySelector('[aria-label="Close automation details"]').click();await pause();
 document.querySelector('.notification-trigger').click();await pause();
 const disableItem=[...document.querySelectorAll('.notification-item.failed')].find(item=>item.textContent.includes(correction.title));
 [...disableItem.querySelectorAll('button')].find(button=>button.textContent==='Disable automation').click();await pause();
 assert(!promptModule.savedPrompts().find(job=>job.id===correction.id).enabled,'Explicit disable action was not saved');
 assert(disableItem.textContent.includes('Automation disabled'),'Notification did not reflect explicit disable');
 window.__automationStage='retry preserved handoff and original command';
 document.querySelector('.notification-trigger').click();await pause();
 const blockedJob={...correction,id:'blocked-handoff-fixture',title:'Blocked revision fixture',trigger:'handoff',conditions:['handoff'],conditionSets:undefined,handoffName:'revise',commitBranch:'*',prompt:'original revision command',enabled:true,emailPriority:1};
 promptModule.savePrompt(blockedJob);
 const originalFinish=api.finishHandoff,originalRetry=api.retryHandoff,originalRetentionCheck=api.handoffRetained;
 api.handoffRetained=async()=>true;
 let archived=0,reclaimed=0,retryScript='',retryInput='',retryConditions='';
 api.finishHandoff=async(repo,name,id)=>{assert(name==='revise'&&id==='original-emission','Wrong handoff archived');archived++;};
 api.retryHandoff=async(repo,name,id)=>{assert(name==='revise'&&id==='original-emission','Retry claimed a different emission');reclaimed++;return {id,path:'/fixture/original-handoff.txt'};};
 api.runAutomationShell=async()=>{throw Error('Login fixture blocked');};
 await promptModule.runSavedPrompt(blockedJob.id,false,targetId,{repositoryId:targetId,name:'revise',id:'original-emission',path:'/fixture/original-handoff.txt'});
 assert(archived===1,'Blocked handoff was not archived');
 let blocked=promptModule.blockedAutomationRuns(blockedJob.id);
 assert(blocked.length===1&&blocked[0].retry.incoming.id==='original-emission','Blocked action context missing');
 await wait(()=>document.querySelector('[aria-label="Retry blocked Blocked revision fixture"]'));
 promptModule.savePrompt({...blockedJob,prompt:'edited command must not be used'});
 api.runAutomationShell=async(repo,script,output,input,outgoing,context)=>{retryScript=script;retryInput=input;retryConditions=context.CERBERUS_CONDITIONS;return {result:'Retried',stdout:'Retried',stderr:''};};
 await promptModule.retryBlockedAutomation(blocked[0]);
 assert(reclaimed===1&&archived===2,'Retry did not reclaim and archive the same handoff');
 assert(retryScript==='original revision command'&&retryInput==='/fixture/original-handoff.txt'&&retryConditions==='handoff','Retry lost the original request');
 assert(promptModule.blockedAutomationRuns(blockedJob.id).length===0,'Successful retry remains blocked');
 await promptModule.refreshBlockedAutomations();
 assert(promptModule.blockedAutomationRuns(blockedJob.id).length===0,'Old retry resurrected from logs');

 const blockedAgent={...blockedJob,id:'blocked-agent-fixture',title:'Blocked agent fixture',kind:'prompt',target:'new',provider:'claude',route:'identity',accountsByRepository:{[targetId]:{profile:{id:'claude-fixture',provider:'claude',label:'Fixture'},route:'identity'}}};
 promptModule.savePrompt(blockedAgent);
 const agentRequests=[];api.runNewAgentConversation=async(repo,provider,identity,mode,prompt)=>{agentRequests.push(prompt);throw Error('Agent login fixture blocked');};
 await promptModule.runSavedPrompt(blockedAgent.id,false,targetId,{repositoryId:targetId,name:'revise',id:'original-emission',path:'/fixture/original-handoff.txt'});
 const blockedAgentRun=promptModule.blockedAutomationRuns(blockedAgent.id)[0];
 assert(blockedAgentRun.retry.chatId,'Blocked agent lost its conversation link');
 assert(JSON.parse(localStorage.getItem('gitcerberus.agentChats')).find(chat=>chat.id===blockedAgentRun.retry.chatId).name===blockedAgent.title,'Blocked automation conversation title is wrong');
 assert(promptModule.canRetryConversation(blockedAgentRun.retry.chatId),'Conversation retry option unavailable');
 const conversationId=blockedAgentRun.retry.chatId;
 api.runNewAgentConversation=async(repo,provider,identity,mode,prompt)=>{agentRequests.push(prompt);return {text:'Revision complete',sessionId:'retried-session'};};
 await promptModule.retryConversationAction(conversationId);
 assert(agentRequests.length===2&&agentRequests[0]===agentRequests[1],'Conversation retry changed the original prompt or handoff');
 assert(JSON.parse(localStorage.getItem('gitcerberus.agentChats')).find(chat=>chat.id===conversationId).status==='Completed','Retry did not update original conversation');
 assert(JSON.parse(localStorage.getItem('gitcerberus.agentChats')).find(chat=>chat.id===conversationId).name===blockedAgent.title,'Retry changed the automation conversation title');
 assert(!promptModule.canRetryConversation(conversationId),'Completed conversation still offers blocked retry');

 api.runNewAgentConversation=async()=>{throw Error('Expired handoff fixture blocked');};
 await promptModule.runSavedPrompt(blockedAgent.id,false,targetId,{repositoryId:targetId,name:'revise',id:'original-emission',path:'/fixture/original-handoff.txt'});
 const expiredRun=promptModule.blockedAutomationRuns(blockedAgent.id)[0];
 const originalRetained=api.handoffRetained;api.handoffRetained=async()=>false;
 await promptModule.refreshBlockedAutomations();
 assert(promptModule.blockedAutomationRuns(blockedAgent.id).length===0,'Expired handoff still offers automation retry');
 assert(!promptModule.canRetryConversation(expiredRun.retry.chatId),'Expired handoff still offers conversation retry');
 api.handoffRetained=originalRetained;
 api.finishHandoff=originalFinish;api.retryHandoff=originalRetry;api.handoffRetained=originalRetentionCheck;

 document.querySelector('.notification-trigger').click();await pause();
 await promptModule.runSavedPrompt(correction.id,true,targetId);
 assert(!promptModule.savedPrompts().find(job=>job.id===correction.id).enabled,'Manual run reenabled a disabled automation');
 promptModule.savePrompt({...correction,enabled:true,state:undefined});
 api.runAutomationShell=async()=>{promptModule.disableAutomation(correction.id);return {result:'Disabled during execution',stdout:'Disabled during execution',stderr:''};};
 await promptModule.runSavedPrompt(correction.id,true,targetId);
 assert(!promptModule.savedPrompts().find(job=>job.id===correction.id).enabled,'Completion undid a disable action made during execution');
 promptModule.savePrompt({...correction,enabled:true,state:undefined});
 const originalRepositories=api.repositories;api.repositories=async()=>{throw Error('Preflight project failure');};
 await promptModule.runSavedPrompt(correction.id,true,targetId);
 assert(promptModule.savedPrompts().find(job=>job.id===correction.id).enabled,'Preflight failure disabled the automation');
 const preflightLog=(await api.listAutomationLogs(correction.id)).find(item=>item.status==='error'&&item.runId!==failedNotice.runId);
 assert(preflightLog,'Preflight error did not create a log');
 assert((await api.readAutomationLog(correction.id,targetId,preflightLog.runId)).stderr.includes('Preflight project failure'),'Preflight log omitted the error');
 api.repositories=originalRepositories;api.repositoryCommitState=originalCommitState;
 promptModule.removePrompt(correction.id);
 window.__automationStage='GitHub reconnect while catalog refresh is in flight';
 for(const job of promptModule.savedPrompts())promptModule.removePrompt(job.id);
 const originalCatalog=api.githubRepositories,originalIdentities=api.identities,originalAuthStatus=api.githubAuthStatus,originalBegin=api.beginGithubOAuth,originalComplete=api.completeGithubOAuth,originalOpenUrl=api.openExternalUrl;
 const originalNow=Date.now;const futureNow=originalNow()+360_000;Date.now=()=>futureNow;
 let catalogCalls=0,releaseOldCatalog,releaseNewCatalog,identityReads=0;
 api.githubRepositories=()=>{catalogCalls++;return new Promise(resolve=>{if(catalogCalls===1)releaseOldCatalog=resolve;else releaseNewCatalog=resolve;});};
 api.identities=async()=>{identityReads++;return [{id:'github-reconnect-fixture',label:'Reconnect fixture',providerUsername:'fixture',gitName:'Fixture',gitEmail:'fixture@example.test',connected:true}];};
 api.githubAuthStatus=async()=>({browserSignIn:true,cliImport:false});
 api.beginGithubOAuth=async()=>({clientId:'fixture',deviceCode:'fixture',userCode:'FIXTURE',verificationUri:'https://example.invalid',expiresIn:60,interval:1});
 api.completeGithubOAuth=async()=>({id:'github-reconnect-fixture',label:'Reconnect fixture',providerUsername:'fixture',gitName:'Fixture',gitEmail:'fixture@example.test',connected:true});
 api.openExternalUrl=async()=>{};
 window.dispatchEvent(new Event('focus'));await wait(()=>catalogCalls===1);
 window.dispatchEvent(new CustomEvent('show-identities',{detail:{githubLogin:true}}));
 await wait(()=>identityReads>0);await pause();
 assert(catalogCalls===1,'Concurrent reconnect refresh did not wait for the in-flight request');
 [...document.querySelectorAll('aside nav button')].find(button=>button.textContent.includes('Projects')).click();await pause();
 await wait(()=>document.querySelector('.summary'));
 const staleWarningObserver=new MutationObserver(()=>{if(document.querySelector('.github-warning')?.textContent.includes('Stale credential warning'))window.__staleCredentialWarning=true;});staleWarningObserver.observe(document.body,{subtree:true,childList:true,characterData:true});
 releaseOldCatalog({repositories:[],warnings:['Stale credential warning'],failedIdentityIds:[]});
 await wait(()=>catalogCalls===2);await pause();
 assert(!document.querySelector('.github-warning')?.textContent.includes('Stale credential warning'),'Pre-reconnect response overwrote refreshed credential state');
 releaseNewCatalog({repositories:[],warnings:[],failedIdentityIds:[]});await pause();
 staleWarningObserver.disconnect();assert(!window.__staleCredentialWarning,'Stale catalog warnings appeared after reconnect');
 Date.now=originalNow;api.githubRepositories=originalCatalog;api.identities=originalIdentities;api.githubAuthStatus=originalAuthStatus;api.beginGithubOAuth=originalBegin;api.completeGithubOAuth=originalComplete;api.openExternalUrl=originalOpenUrl;
 window.__automationStage='shared App automation editor';
 const scopeButton=label=>[...document.querySelectorAll('.automation-scope-controls button')].find(button=>button.textContent===label);
 [...document.querySelectorAll('aside nav button')].find(button=>button.textContent.includes('Automation')).click();
 (await wait(()=>scopeButton('App'))).click();await pause();
 assert(!document.querySelector('.automation-definition-row'),'App filter shows project cards');
 const failedRule={...jobs[0],id:'app-trigger-fixture',title:'Failed project fixture',enabled:false};
 savedModule.savePrompt(failedRule);
 await api.writeAutomationLog({automationId:failedRule.id,repositoryId:'1',runId:'failed-fixture',createdAt:Date.now(),
   title:failedRule.title,kind:'shell',status:'error',command:'broken',stdout:'',stderr:'fixture failure',response:'',activity:''});
 document.querySelector('.automation-list-header button').click();await wait(()=>document.querySelector('[aria-label="New automation"]'));
 await choose('Condition','automationFailed');
 assert(!document.querySelector('.automation-repositories,.automation-branch'),'App editor contains project targeting');
 assert(document.querySelector('[aria-label="Execution agent"]'),'App editor hides the shared execution provider');
 await choose('Execution agent','cursor');
 assert(document.querySelector('[aria-label="Model"]'),'Cursor App automation hides the shared model selector');
 await choose('Execution agent','codex');

 const appName=document.querySelector('.automation-dialog [aria-label="Automation name"]');
 Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(appName,'Fixture app correction');appName.dispatchEvent(new Event('input',{bubbles:true}));
 enterText(document.querySelector('[aria-label="Prompt to save"]'),'Diagnose the failed action.');await pause();
 document.querySelector('.automation-dialog footer button:last-child').click();await wait(()=>document.querySelector('[aria-label="Edit Fixture app correction"]'));
 const appJob=savedPrompts().find(job=>job.title==='Fixture app correction');
 assert(appJob.scope==='app'&&appJob.trigger==='automationFailed'&&appJob.repositoryIds.length===0,'App workflow was not saved to the shared definitions');
 document.querySelector('[aria-label="Edit Fixture app correction"]').click();await wait(()=>document.querySelector('[aria-label="Edit automation"]'));
 assert(document.querySelector('[aria-label="Correction approval"]').textContent.includes('Require approval'),'App approval did not default to required');
 assert(document.querySelector('.automation-io')&&!document.querySelector('.automation-io').hidden,'App editor hides outputs');
 document.querySelector('.automation-type button:nth-child(2)').click();await pause();
 assert(document.querySelector('[aria-label="Script content"]'),'App script editor is unavailable');
 document.querySelector('.automation-type button:nth-child(3)').click();await pause();
 enterText(document.querySelector('[aria-label="Notification message"]'),'Saved failure was selected');await pause();
 document.querySelector('.automation-dialog footer button:last-child').click();await wait(()=>!document.querySelector('[aria-label="Edit automation"]'));
 assert(savedPrompts().find(job=>job.id===appJob.id).kind==='notification','App notification type did not persist');
 document.querySelector('[aria-label="Run Fixture app correction now"]').click();
 await wait(()=>document.querySelector('[aria-label="Failed automation run"]')?.textContent.includes('Failed project fixture'));
 document.querySelector('.automation-runtime-dialog footer button').click();
 await wait(()=>document.querySelector('.automation-detail-pane .automation-log-lines')?.textContent.includes('Saved failure was selected'));
 document.querySelector('[aria-label="Close automation details"]').click();
 const originalShell=api.runAutomationShell, originalOutputPath=api.handoffOutputPath, originalAppPublish=api.publishHandoff;
 let scriptContext, publishedHandoff;
 api.handoffOutputPath=async()=>'/tmp/mock-handoff';
 api.publishHandoff=async(project,name,run)=>{publishedHandoff={project,name,run};return true;};
 api.runAutomationShell=async(project,script,onOutput,input,outputs,context)=>{
   scriptContext={project,script,outputs,context};return {result:'ok',stdout:'ok',stderr:''};
 };
 await api.writeAutomationLog({automationId:failedRule.id,repositoryId:'1',runId:'second-failed-fixture',createdAt:Date.now(),
   title:failedRule.title,kind:'shell',status:'error',command:'broken',stdout:'',stderr:'second fixture failure',response:'',activity:''});
 savedModule.savePrompt({...savedPrompts().find(job=>job.id===appJob.id),kind:'shell',prompt:'script fixture',emitsHandoffs:['fixture-ready']});
 await pause();
 const appScriptRuns=[];
 const appScriptRunner=api.runAutomationShell;
 api.runAutomationShell=async(...args)=>{const result=await appScriptRunner(...args);appScriptRuns.push(scriptContext);return result;};
 document.querySelector('[aria-label="Run Fixture app correction now"]').click();
 await wait(()=>document.querySelector('[aria-label="Failed automation run"]'));
 document.querySelector('[aria-label="Failed automation run"]').click();
 (await wait(()=>document.querySelector('[role="option"][data-value="all"]'))).click();
 await wait(()=>document.querySelector('[aria-label="Failed automation run"]')?.textContent.includes("All saved failed runs (2)"));
 document.querySelector('.automation-runtime-dialog footer button').click();
 await wait(()=>appScriptRuns.length===2&&publishedHandoff);
 assert(appScriptRuns.every(call=>call.project===null)&&appScriptRuns.some(call=>JSON.parse(call.context.CERBERUS_FAILED_LOG).stderr==='fixture failure'),'App batch did not run scripts against each selected failure');
 assert(scriptContext.outputs['fixture-ready']==='/tmp/mock-handoff'&&publishedHandoff.project==='1'&&publishedHandoff.name==='fixture-ready','App script handoff did not route through the project output mechanism');
 document.querySelector('[aria-label="Close automation details"]').click();
 api.runAutomationShell=originalShell;api.handoffOutputPath=originalOutputPath;api.publishHandoff=originalAppPublish;
 scopeButton('Project').click();await pause();
 assert(!document.querySelector('[aria-label="Edit Fixture app correction"]'),'Project filter shows app cards');
 window.__savedPromptCheck={passed:true,shellCalls,calls,selectedCount};
})().catch(error=>window.__savedPromptCheck={passed:false,error:String(error),stage:window.__automationStage});
"""
window=Gtk.OffscreenWindow()
# Clipboard behavior is mocked before React mounts; never touch the host clipboard.
manager=WebKit2.UserContentManager()
manager.add_script(WebKit2.UserScript.new("let fixtureClipboard='';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{readText:async()=>fixtureClipboard,writeText:async value=>{fixtureClipboard=value;}}});",WebKit2.UserContentInjectedFrames.TOP_FRAME,WebKit2.UserScriptInjectionTime.START,None,None))
view=WebKit2.WebView.new_with_user_content_manager(manager)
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
GLib.timeout_add_seconds(35,lambda:(Gtk.main_quit(),False)[1])
Gtk.main()
sys.exit(exit_code)
