import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
const moduleUrl=source=>`data:text/javascript;base64,${Buffer.from(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText).toString('base64')}`;
const read=name=>readFile(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8');
const cache=moduleUrl('export const updatedMillis=value=>value<1e12?value*1000:value;');
const load=async name=>import(moduleUrl((await read(name)).replaceAll("'./conversationCache'",JSON.stringify(cache))));
const {historyThreadMatcher}=await load('conversationIdentity');
const {conversationEntries,conversationRunFinder,activityKey}=await load('conversationList');
const {activityTime,fullTime}=await load('activityTime');
const millis=value=>value<1e12?value*1000:value;

// The direct scans that defined this list before it was indexed.
const scanThread=(chat,threads)=>{
  const provider=chat.profile.provider;
  const exact=threads.find(thread=>thread.provider===provider&&(chat.session?.sessionId===thread.id||chat.originKey===thread.key));
  if(exact)return exact;
  if(provider!=='codex'||chat.session?.sessionId||chat.originKey)return;
  const prompt=chat.messages.find(message=>message.role==='user')?.text.trim();
  if(!prompt)return;
  const found=threads.filter(thread=>thread.provider==='codex'&&Math.abs(millis(thread.updatedAt)-chat.updatedAt)<120_000&&((!!thread.preview?.trim()&&thread.preview.trim().length>=20&&prompt.startsWith(thread.preview.trim()))||thread.name?.trim()===chat.name.trim()));
  return found.length===1?found[0]:undefined;
};
const scanRun=(chat,runs)=>runs.find(run=>run.conversationId===chat.id||!!chat.automationContext&&run.runId===chat.automationContext.runId);
const scanEntries=({scripts,chats,listedChats,threads,runs})=>{
  const times=new Map();
  for(const chat of chats){
    const time=scanRun(chat,runs)?.createdAt,key=chat.originKey||scanThread(chat,threads)?.key;
    if(time&&key)times.set(key,Math.max(time,times.get(key)||0));
  }
  return [
    ...scripts.map(script=>({key:activityKey(script),time:script.createdAt})),
    ...listedChats.map(chat=>({key:`app:${chat.id}`,time:scanRun(chat,runs)?.createdAt??Math.max(millis(chat.updatedAt),millis(scanThread(chat,threads)?.updatedAt||0))})),
    ...threads.filter(thread=>!listedChats.some(chat=>scanThread(chat,threads)?.key===thread.key)).map(thread=>({key:thread.key,time:times.get(thread.key)??Math.max(millis(thread.updatedAt),...chats.filter(chat=>chat.originKey===thread.key).map(chat=>millis(chat.updatedAt)))})),
  ].sort((a,b)=>b.time-a.time||a.key.localeCompare(b.key));
};

let seed=7;const random=limit=>(seed=(seed*1103515245+12345)%2147483648)%limit;
const base=1_790_000_000_000,providers=['codex','cursor','copilot','claude'];
for(let round=0;round<60;round++){
  const threads=Array.from({length:random(25)},(_,index)=>{
    const provider=providers[random(4)],id=`t${random(20)}`;
    return {provider,id,key:`${provider}:${id}`,updatedAt:Math.floor(base/1000)+random(400),name:random(2)?`Name ${random(6)}`:null,preview:random(2)?`A long enough preview ${random(6)}`:'',index};
  });
  const chats=Array.from({length:random(40)},(_,index)=>({
    id:`c${index}`,repositoryId:'repo',profile:{provider:providers[random(4)]},name:`Name ${random(6)}`,updatedAt:base+random(400_000),
    session:random(2)?{sessionId:`t${random(20)}`}:undefined,originKey:random(4)?undefined:`${providers[random(4)]}:t${random(20)}`,
    automationContext:random(2)?{runId:`r${random(40)}`}:undefined,
    messages:random(5)?[{role:'user',text:` A long enough preview ${random(6)} and more`}]:[],
  }));
  const runs=Array.from({length:random(50)},(_,index)=>({automationId:`a${random(5)}`,repositoryId:'repo',runId:`r${random(40)}`,
    conversationId:random(2)?`c${random(40)}`:undefined,createdAt:base+random(500_000)+index,kind:random(2)?'shell':'agent',status:'completed'})).sort((a,b)=>b.createdAt-a.createdAt);
  const scripts=runs.filter(run=>run.kind==='shell'),listedChats=chats.filter(chat=>!chat.originKey);
  const threadFor=historyThreadMatcher(threads),runFor=conversationRunFinder(runs);
  for(const chat of chats){assert.equal(threadFor(chat),scanThread(chat,threads));assert.equal(runFor(chat),scanRun(chat,runs));}
  assert.deepEqual(conversationEntries({scripts,chats,listedChats,threads,runFor,threadFor}).map(({key,time})=>({key,time})),scanEntries({scripts,chats,listedChats,threads,runs}));
}

// Reading each record a bounded number of times keeps a long history off the UI thread.
let reads=0;
const counted=(record,...keys)=>{for(const key of keys){const value=record[key];Object.defineProperty(record,key,{enumerable:true,get(){reads++;return value;}});}return record;};
const size=3000;
const runs=Array.from({length:size},(_,index)=>counted({automationId:'a',repositoryId:'repo',runId:`r${index}`,conversationId:`c${index}`,createdAt:base-index,kind:'agent',status:'completed'},'runId','conversationId'));
const threads=Array.from({length:size},(_,index)=>counted({provider:'codex',id:`t${index}`,key:`codex:t${index}`,updatedAt:base-index,name:null,preview:''},'id','key','provider'));
const chats=Array.from({length:size},(_,index)=>({id:`c${index}`,repositoryId:'repo',profile:{provider:'codex'},name:'Chat',updatedAt:base-index,session:{sessionId:`t${index}`},messages:[]}));
assert.equal(conversationEntries({scripts:[],chats,listedChats:chats,threads,runFor:conversationRunFinder(runs),threadFor:historyThreadMatcher(threads)}).length,size);
assert(reads<size*30,`Building the list read ${reads} fields for ${size} records`);

const noon=new Date(2026,5,15,12,5,9).getTime();
for(const now of [noon+30_000,noon+3_600_000,noon+5*86_400_000,noon+400*86_400_000]){
  const date=new Date(noon),age=now-noon;
  const expected=age<60_000?'Now':age<86_400_000?date.toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',hour12:false}):
    date.toLocaleDateString([],{month:'short',day:'numeric',...(date.getFullYear()!==new Date(now).getFullYear()?{year:'numeric'}:{})});
  assert.equal(activityTime(noon,now),expected);
}
assert.equal(fullTime(new Date(noon)),new Date(noon).toLocaleString());

// A project's view keeps its chat array until one of its own chats changes.
globalThis.window=Object.assign(new EventTarget(),{setTimeout:()=>1,clearTimeout:()=>{}});
globalThis.localStorage={getItem:()=>null,setItem:()=>{},removeItem:()=>{}};
let source=(await read('agentChats')).replace(/^import .*;\r?\n/gm,'');
source=`const agentFailure=value=>value,api={};\n${source}`;
const store=await import(moduleUrl(source));
const chat=(id,repositoryId)=>({id,repositoryId,profile:{id:'p',provider:'codex',label:'P'},name:id,messages:[],status:'Completed',running:false,activity:'',updatedAt:1});
store.restoreAgentConversation(chat('mine','here'));store.restoreAgentConversation(chat('other','there'));
const mine=store.repositoryAgentChats('here');
store.updateAgentChat('other',{status:'Working'});
assert.equal(store.repositoryAgentChats('here'),mine,'Another project re-rendered this one');
store.updateAgentChat('mine',{status:'Working'});
assert.notEqual(store.repositoryAgentChats('here'),mine);
assert.equal(store.repositoryAgentChats('here')[0].status,'Working');
// A run with its own checkout is visible but does not hold work in the project folder.
store.restoreAgentConversation({...chat('reviewer','here'),running:true,automationContext:{runId:'review-run'}});
assert.equal(store.projectFolderChatRunning('here'),false);
store.updateAgentChat('mine',{running:true});
assert.equal(store.projectFolderChatRunning('here'),true);
assert.equal(store.projectFolderChatRunning('there'),false);
console.log('Indexed conversation lists match direct scans, stay linear, and ignore other projects');
