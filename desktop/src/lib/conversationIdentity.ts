import { updatedMillis, type Thread } from './conversationCache';
import type { AgentChat } from './agentChats';

/** Link local app records to provider history even when a provider did not report its session ID. */
export function historyThreadMatcher(threads:Thread[]){
  // The first thread in list order wins, whichever identifier matches it.
  const positions=new Map<string,number>();
  const remember=(identifier:string,index:number)=>{if(!positions.has(identifier))positions.set(identifier,index);};
  threads.forEach((thread,index)=>{
    remember(JSON.stringify([thread.provider,'id',thread.id]),index);
    remember(JSON.stringify([thread.provider,'key',thread.key]),index);
  });
  const codex=threads.filter(thread=>thread.provider==='codex');
  return (chat:AgentChat):Thread|undefined=>{
    const provider=chat.profile.provider;
    const bySession=chat.session?.sessionId?positions.get(JSON.stringify([provider,'id',chat.session.sessionId])):undefined;
    const byOrigin=chat.originKey?positions.get(JSON.stringify([provider,'key',chat.originKey])):undefined;
    if(bySession!==undefined||byOrigin!==undefined)return threads[Math.min(bySession??Infinity,byOrigin??Infinity)];
    if(provider!=='codex'||chat.session?.sessionId||chat.originKey)return;
    const recent=codex.filter(thread=>Math.abs(updatedMillis(thread.updatedAt)-chat.updatedAt)<120_000);
    const prompt=recent.length?chat.messages.find(message=>message.role==='user')?.text.trim():undefined;
    if(!prompt)return;
    const candidates=recent.filter(thread=>{
      const preview=thread.preview?.trim();
      return !!preview&&preview.length>=20&&prompt.startsWith(preview)||thread.name?.trim()===chat.name.trim();
    });
    return candidates.length===1?candidates[0]:undefined;
  };
}
export const matchingHistoryThread=(chat:AgentChat,threads:Thread[])=>historyThreadMatcher(threads)(chat);
