"""Exercise fast-forward controls, unsafe-state explanations and zoomed layout in WebKitGTK.
Requires the existing Vite server on 127.0.0.1:3000.
"""
import sys

from webkit_fixture import run_fixture


script = r"""
(async()=>{
 const pause=()=>new Promise(r=>setTimeout(r,100));const wait=async(get)=>{for(let i=0;i<100;i++){const v=get();if(v)return v;await pause();}throw Error('UI timeout: '+get.toString());};const assert=(v,m)=>{if(!v)throw Error(m);};
 const source=await(await fetch('/src/lib/conversationCache.ts')).text();const {api}=await import(source.match(/from "([^"\n]*\/api\.ts[^"\n]*)"/)[1]);
 let state={upstream:'refs/remotes/origin/main',ahead:0,behind:3,safe:true,reason:'Fast-forward available'};api.branchSyncStatus=async()=>state;let calls=0;api.fastForwardBranch=async()=>{calls++;state={...state,behind:0,safe:false,reason:'Branch is up to date.'};return state;};
 (await wait(()=>document.querySelector('.repo-row'))).click();await wait(()=>document.querySelector('[aria-label="Fast-forward selected branch"]'));await wait(()=>!document.querySelector('[aria-label="Fast-forward selected branch"]').disabled);
 for(const zoom of [1,1.4,1.5]){document.documentElement.style.setProperty('--ui-zoom',zoom);await pause();const rect=document.querySelector('.branch-sync-status').getBoundingClientRect();assert(rect.right<=innerWidth+1,'Branch state overflows '+zoom);}
 document.querySelector('[aria-label="Fast-forward selected branch"]').click();await wait(()=>calls===1&&document.querySelector('.branch-sync-status').textContent.includes('up to date'));assert(document.querySelector('[aria-label="Fast-forward selected branch"]').disabled,'Up-to-date branch action enabled');
 for(const reason of ['Branch has diverged from upstream','Local changes in worktree /linked','An unfinished Git operation is active','No upstream configured']){state={...state,behind:2,safe:false,reason};document.querySelector('[aria-label="Refresh history"]').click();await wait(()=>document.querySelector('.branch-sync-status').textContent.includes(reason));assert(document.querySelector('[aria-label="Fast-forward selected branch"]').disabled,'Unsafe branch enabled');}
 window.__savedPromptCheck={passed:true,checks:'fast-forward action, updated counts, unsafe explanations and zoom layout'};
})().catch(e=>{window.__savedPromptCheck={passed:false,error:String(e)}});
"""

sys.exit(run_fixture(script))
