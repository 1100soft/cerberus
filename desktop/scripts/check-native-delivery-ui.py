"""Exercise native delivery creation, editing, and responsive layout in WebKit."""
import sys
import webkit_fixture

script = r"""
(async()=>{
 const pause=(ms=80)=>new Promise(resolve=>setTimeout(resolve,ms));
 const assert=(value,message)=>{if(!value)throw Error(message);};
 const wait=async(get)=>{for(let i=0;i<120;i++){const value=get();if(value)return value;await pause();}throw Error('Timed out: '+get.toString()+' '+document.body.innerText.slice(-400));};
 const text=(node,value)=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(node,value);node.dispatchEvent(new Event('input',{bubbles:true}));};
 (await wait(()=>document.querySelector('[aria-label="Toggle navigation"]'))).click();
 (await wait(()=>[...document.querySelectorAll('aside nav button')].find(node=>node.textContent.includes('Automation')))).click();
 (await wait(()=>document.querySelector('.automation-list-header button'))).click();
 await wait(()=>document.querySelector('.automation-dialog'));
 (await wait(()=>[...document.querySelectorAll('.automation-type button')].find(node=>node.textContent==='Delivery'))).click();
 await pause();
 assert(!document.querySelector('[aria-label="Execution agent"]'),'Delivery unexpectedly shows an execution-agent selector');
 const fallbackOutput=()=>[...document.querySelectorAll('[aria-label="Outgoing handoff name"]')].find(node=>node.value==='(delivery-fallback)');
 assert(fallbackOutput(),'Selecting Delivery did not supply the mandatory conditional fallback');

 text(document.querySelector('[aria-label="Automation name"]'),'Native delivery fixture');await pause();
 (await wait(()=>document.querySelector('[aria-label="Add condition"]'))).click();
 (await wait(()=>document.querySelector('[role="option"][data-value="handoff"]'))).click();
 text(await wait(()=>document.querySelector('[aria-label="Incoming handoff name"]')),'publish');
 (await wait(()=>document.querySelector('.automation-condition-dialog footer button'))).click();
 await pause();
 const merge=()=>[...document.querySelectorAll('.automation-dialog label')].find(node=>node.textContent.includes('Prepare a merge candidate'))?.querySelector('input');
 (await wait(merge)).click();
 for(const zoom of [1,1.4,1.5]){
   document.documentElement.style.setProperty('--ui-zoom',String(zoom));await pause();
   const dialog=document.querySelector('.automation-dialog').getBoundingClientRect();
   assert(dialog.bottom<=innerHeight+2&&dialog.right<=innerWidth+2,'Delivery dialog overflows at '+zoom);
   assert(merge().checked,'Merge policy lost at '+zoom);
 }
 document.documentElement.style.setProperty('--ui-zoom','1');await pause();
 const save=document.querySelector('.automation-dialog > footer .automation-primary-action');
 assert(save&&!save.disabled,'Native delivery cannot save: '+document.querySelector('.automation-validation-hint')?.textContent);
 save.click();
 const card=await wait(()=>[...document.querySelectorAll('.saved-prompt-list article')].find(node=>node.textContent.includes('Native delivery fixture')));
 assert(card.textContent.includes('Delivery'),'Saved action did not retain native type');
 card.querySelector('[aria-label="Edit Native delivery fixture"]').click();
 await wait(merge);
 assert(merge().checked,'Editing lost the native merge policy');
 assert(fallbackOutput(),'Editing lost the mandatory fallback');
 const output=fallbackOutput().closest('.automation-output-row');
 const remove=output?.querySelector('button[aria-label^="Remove"]');
 assert(remove,'Missing fallback removal control');
 remove.click();await pause();
 assert(document.querySelector('.automation-dialog > footer .automation-primary-action').disabled,'Removing mandatory fallback allowed Save');
 document.querySelector('.automation-type [aria-pressed="true"]').click();await pause();
 assert(fallbackOutput(),'Selecting Delivery did not repair missing fallback');

 assert(document.querySelector('.automation-type [aria-pressed="true"]').textContent==='Delivery','Editing converted native delivery into a script');
 window.__savedPromptCheck={passed:true,checks:'mandatory fallback, editor repair, merge policy, and 100/140/150% zoom'};
})().catch(error=>window.__savedPromptCheck={passed:false,error:String(error)});
"""
sys.exit(webkit_fixture.run_fixture(script, ephemeral=True))
