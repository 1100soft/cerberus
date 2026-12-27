import { AutomationOperationError, decodeOperationFailure, canResumeProviderFailure, recoveryFor } from './automationRecovery';
import { api, type AutomationLog } from './api';
import { currentAgentChats, initializeAgentChats, restoreAgentConversation, updateAgentChat } from './agentChats';
import { finishAutomationLog } from './automationLogs';
import { currentAutomationNotices } from './automationNotifications';
import { savedPrompts, type ExecutionUpdate } from './automationStore';
import type { AutomationRetry } from './automationTypes';
import { conversationFromLog } from './conversationRecovery';

type RecoveryRuntime = {
  isRunActive: (id: string) => boolean;
  isJobActive: (id: string) => boolean;
  change: (id: string, update: ExecutionUpdate) => void;
  recordBlocked: (log: AutomationLog) => void;
};

export const interruptedMessage='Interrupted before completion was recorded. Retry this run to resume its saved conversation and input.';

export async function recoverNotificationAutomations(runtime: RecoveryRuntime){
  for(const job of savedPrompts().filter(item=>item.scope!=='app'&&item.kind==='notification'))try{
    const summaries=await api.listAutomationLogs(job.id);
    let interruptedRun=false;
    for(const summary of summaries.filter(item=>item.kind==='notification'&&item.status==='running')){
      if(runtime.isRunActive(summary.runId)||await api.automationRetrySuccessorActive(summary))continue;
      const log=await api.readAutomationLog(job.id,summary.repositoryId,summary.runId);
      // Recheck after the read: recovery must never finalize an active execution.
      if(runtime.isRunActive(log.runId)||await api.automationRetrySuccessorActive(log)||log.status!=='running')continue;
      // Mail effects must retain their original reference and retry snapshot.
      // recoverFeedbackRuns owns their receipt-aware recovery.
      if(log.feedback||log.retry?.job.nativeMailMove)continue;
      const delivered=currentAutomationNotices().some(notice=>notice.automationId===job.id&&notice.repositoryId===log.repositoryId&&notice.runId===log.runId&&notice.status==='message');
      const confirmed=delivered&&!log.activity;
      const recovered:AutomationLog={...log,recovery:confirmed?undefined:recoveryFor(new AutomationOperationError('uncertainEffect','Notification delivery or emission was not confirmed.')),status:confirmed?'completed':'error',response:delivered?log.command:log.response,stderr:confirmed?log.stderr:'The app restarted before notification completion was recorded. Delivery or handoff emission could not be confirmed. Future triggers remain enabled; this run was not replayed.',retry:undefined};
      await finishAutomationLog(recovered);
      interruptedRun ||= !confirmed;
    }
    if(job.state==='running'&&!runtime.isJobActive(job.id))runtime.change(job.id,{state:interruptedRun?'error':'completed',...(interruptedRun?{lastResult:'Notification interrupted by app restart. Future triggers remain enabled.'}:{} )});
  }catch(error){console.warn('Could not recover notification automation:',error);}
}
export async function recoverAutomationConversations(runtime: RecoveryRuntime){
  await initializeAgentChats();
  for(const job of savedPrompts().filter(job=>job.scope==='app'||job.kind==='prompt'||!job.kind))try{
    const summaries=await api.listAutomationLogs(job.id);
    for(const summary of summaries.filter(item=>job.scope==='app'||item.kind==='agent')){
      const log=await api.readAutomationLog(job.id,summary.repositoryId,summary.runId);
      if(log.status==='running'&&await api.automationRetrySuccessorActive(log))continue;
      if(job.scope==='app'){
        if(log.status==='running'&&!runtime.isRunActive(log.runId)&&!await api.automationRetrySuccessorActive(log)){
          const message='App automation was interrupted. Future triggers remain enabled.';
          await finishAutomationLog({...log,status:'error',stderr:message});
          if(!runtime.isJobActive(job.id))runtime.change(job.id,{state:'error',lastResult:message});
        }
        continue;
      }
      const profile=log.conversation?.profile||log.retry?.job?.accountsByRepository?.[log.repositoryId]?.profile||job.accountsByRepository?.[log.repositoryId]?.profile||job.profile;
      if(!profile)continue;
      const existing=currentAgentChats().find(chat=>chat.id===log.conversation?.id||chat.id===log.retry?.chatId||chat.automationContext?.runId===log.runId||!!log.conversation?.session&&chat.session?.sessionId===log.conversation.session.sessionId);
      if(existing?.running||log.status!=='running'&&existing&&existing.activity&&existing.messages.at(-1)?.text&&existing.updatedAt>log.createdAt)continue;
      const recovered=conversationFromLog(log,profile,job.title,existing);
      restoreAgentConversation(recovered);
      if(log.status==='running'&&!runtime.isRunActive(log.runId)&&!await api.automationRetrySuccessorActive(log)){
        if(recovered.status==='Completed'&&!(log.retry?.job.emitsHandoffs?.length)&&!log.feedback&&log.retry?.job.mode==='analyze')await api.writeAutomationLog({...log,status:'completed',response:recovered.messages.at(-1)?.text||log.response,retry:undefined});
        else{
          const incoming=log.handoffName&&log.handoffId?{name:log.handoffName,id:log.handoffId,repositoryId:log.repositoryId,path:'',retained:true}:undefined;
          const operationFailure=log.operationFailure??recovered.operationFailure?.envelope;
          const retry:AutomationRetry={...(log.retry||{inputValues:log.inputValues,job:{...job,prompt:log.command},incoming,eventBranch:log.branch,eventSha:log.commitSha}),chatId:recovered.id,interrupted:!recovered.stopRequested&&recovered.status!=='Completed'&&operationFailure?.phase!=='preTurn'};
          const completedTurn=recovered.status==='Completed';
          const typed=decodeOperationFailure(operationFailure);
          const resume=canResumeProviderFailure(operationFailure,recovered.session?.sessionId,{
            mode:retry.job.mode,resumeInterrupted:job.resumeInterrupted??retry.job.resumeInterrupted,
            stopped:recovered.stopRequested,mail:!!log.feedback,emitted:!!log.emittedHandoffs?.length});
          if(operationFailure)retry.interrupted=resume;
          const classified=typed&&resume?new AutomationOperationError(typed.category,typed.reason,true,typed.message,typed.envelope):typed;
          const interruptedLog:AutomationLog={...log,operationFailure,recovery:recoveryFor(operationFailure?classified:completedTurn?new AutomationOperationError('uncertainEffect','The turn finished but its intended effects were not confirmed.'):new AutomationOperationError('interruption','The saved conversation was interrupted.')),status:'error',stderr:log.stderr||(recovered.stopRequested?'Stopped by user.':completedTurn?'The turn finished before effect completion was recorded. Inspect the outputs.':interruptedMessage),retry,conversation:log.conversation||{id:recovered.id,profile:recovered.profile,name:recovered.name,session:recovered.session,automationContext:recovered.automationContext,mode:recovered.mode,model:recovered.model,reasoningEffort:recovered.reasoningEffort,prompt:recovered.messages[0]?.text||log.command}};
          await api.writeAutomationLog(interruptedLog);runtime.recordBlocked(interruptedLog);
          updateAgentChat(recovered.id,{automationRetry:true});
          if(job.state==='running'&&!runtime.isJobActive(job.id))runtime.change(job.id,{state:'error',lastResult:interruptedLog.stderr});
        }
      }
    }
  }catch(error){console.warn('Could not recover automation conversation history:',error);}
}
export async function recoverFeedbackRuns(runtime: RecoveryRuntime){
  for(const job of savedPrompts())try{
    for(const summary of await api.listAutomationLogs(job.id)){
      if(summary.status!=='running'||(!summary.feedback&&summary.handoffName!=='triage')||runtime.isRunActive(summary.runId))continue;
      const log=await api.readAutomationLog(job.id,summary.repositoryId,summary.runId);
      if(runtime.isRunActive(log.runId)||await api.automationRetrySuccessorActive(log)||log.status!=='running')continue;
      if(!log.feedback&&log.retry?.job.emailRole!=='triage')continue;
      const retry=log.retry||{feedback:log.feedback,job:{...job,prompt:log.command},manual:false};
      const interrupted:AutomationLog={...log,operationFailure:{version:1,category:'uncertainEffect',phase:'uncertain',diagnostic:'Inspect the mailbox before replaying this message.'},recovery:recoveryFor(new AutomationOperationError('uncertainEffect','Inspect the mailbox before replaying this message.')),status:'error',stderr:log.stderr||'Email action interrupted. Inspect the mailbox and log before retrying the original message.',retry};
      await api.writeAutomationLog(interrupted);runtime.recordBlocked(interrupted);
      runtime.change(job.id,{state:'error',lastResult:interrupted.stderr});
    }
  }catch(reason){console.warn('Could not recover email run:',reason);}
}

export async function recoverNativeDeliveryRuns(runtime: RecoveryRuntime){
  for(const job of savedPrompts())try{
    for(const summary of await api.listAutomationLogs(job.id)){
      if(summary.kind!=='git'||summary.status!=='running'||runtime.isRunActive(summary.runId))continue;
      const log=await api.readAutomationLog(job.id,summary.repositoryId,summary.runId);
      if(runtime.isRunActive(log.runId)||await api.automationRetrySuccessorActive(log)||log.status!=='running'||log.retry?.job.gitAction!=='deliver')continue;
      const incoming=log.retry?.incoming;
      if(!incoming)continue;
      // The native receipt and exact remote verification make retries safe.
      await api.finishHandoff(incoming.repositoryId,incoming.name,incoming.id);
      const interrupted:AutomationLog={...log,recovery:recoveryFor(new AutomationOperationError('interruption','Reconcile the native delivery receipt.')),status:'error',stderr:'Native delivery was interrupted. Retry to reconcile its saved receipt and remote state.',retry:{...log.retry!,interrupted:true}};
      await finishAutomationLog(interrupted);runtime.recordBlocked(interrupted);
      if(!runtime.isJobActive(job.id))runtime.change(job.id,{state:'error',lastResult:interrupted.stderr});
    }
  }catch(error){console.warn('Could not recover native delivery:',error);}
}

// Shell and ordinary Git operations can have partially completed effects.
// Preserve the checkpoint for inspection, including exact input and successor.
export async function recoverUncertainOperations(runtime:RecoveryRuntime){
  for(const job of savedPrompts())try{
    for(const summary of await api.listAutomationLogs(job.id)){
      if(summary.status!=='running'||!['shell','git'].includes(summary.kind)||runtime.isRunActive(summary.runId))continue;
      const log=await api.readAutomationLog(job.id,summary.repositoryId,summary.runId);
      if(log.status!=='running'||runtime.isRunActive(log.runId)||await api.automationRetrySuccessorActive(log)||log.retry?.job.gitAction==='deliver')continue;
      const recovery=recoveryFor(new AutomationOperationError('uncertainEffect','The operation was interrupted before its external effects were recorded.'));
      const retry=log.retry?{...log.retry,recovery}:undefined;
      const interrupted:AutomationLog={...log,status:'error',recovery,retry,stderr:[log.stderr,recovery.reason].filter(Boolean).join('\n')};
      await finishAutomationLog(interrupted);
      if(retry)runtime.recordBlocked(interrupted);
      if(!runtime.isJobActive(job.id))runtime.change(job.id,{state:'error',lastResult:recovery.reason});
    }
  }catch(error){console.warn('Could not recover interrupted operation:',error);}
}

/** A durable prepared checkpoint predates the first effect-dispatch write.
 * An unbound dispatching agent is uncertain and stays blocked. */
export async function recoverPreparedRuns(runtime:RecoveryRuntime){
  for(const job of savedPrompts())try{
    for(const summary of await api.listAutomationLogs(job.id)){
      if(summary.status!=='running'||runtime.isRunActive(summary.runId)||await api.automationRetrySuccessorActive(summary))continue;
      const log=await api.readAutomationLog(job.id,summary.repositoryId,summary.runId);
      if(log.status!=='running'||runtime.isRunActive(log.runId)||await api.automationRetrySuccessorActive(log))continue;
      const prepared=log.executionPhase==='prepared'&&!!log.retry;
      const unbound=log.kind==='agent'&&log.executionPhase==='dispatching'&&!log.conversation?.profile&&!log.retry?.job.profile&&!log.retry?.job.accountsByRepository?.[log.repositoryId];
      if(!prepared&&!unbound)continue;
      const operationFailure={version:1 as const,category:prepared?'busy' as const:'unknown' as const,
        diagnostic:prepared?'The app stopped before the saved operation was dispatched.':'The app stopped without a verified provider session.',
        phase:prepared?'preTurn' as const:'uncertain' as const};
      const recovery=recoveryFor(decodeOperationFailure(operationFailure),log.recovery);
      const entry:AutomationLog={...log,status:'error',operationFailure,recovery,retry:log.retry?{...log.retry,recovery}:undefined,stderr:operationFailure.diagnostic};
      await finishAutomationLog(entry);
      if(entry.retry)runtime.recordBlocked(entry);
      if(!runtime.isJobActive(job.id))runtime.change(job.id,{state:'error',lastResult:recovery.reason});
    }
  }catch(error){console.warn('Could not recover prepared operation:',error);}
}
