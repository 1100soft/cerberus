import { unresolvedAutomationFailure } from './automationRecovery';
import { invoke } from '@tauri-apps/api/core';
import { api, type AutomationLog } from './api';

type HistoryCommand = {id:string;repositoryId:string} & (
  | {action:'retry'|'delete';automationId:string;runId:string}
  | {action:'recheckCommit';commitSha:string;branch:string}
);

let processingHistoryCommand=false;
export async function processHistoryCommands(operations: {
  recheckCommit: (repositoryId: string, branch: string, sha: string) => Promise<void>;
  retry: (log: AutomationLog) => Promise<void>;
  remove: (log: AutomationLog) => Promise<void>;
  cleanup: () => Promise<void>;
  acknowledgeError: (id: string) => void;
}){
  if(processingHistoryCommand)return;
  processingHistoryCommand=true;
  try {
    let needsCleanup=false;
    try {
      for(let count=0;count<64;count++){
        const request=await invoke<HistoryCommand|null>('automation_history_pending');
        if(!request)break;
        let error:string|null=null;
        try {
          if(request.action==='recheckCommit'){
            await operations.recheckCommit(request.repositoryId,request.branch,request.commitSha);
          }else{
            const log=await api.readAutomationLog(request.automationId,request.repositoryId,request.runId);
            if(log.status!=='error')throw new Error('Only failed runs can be managed through this command.');
            if(request.action==='retry'){
              if(!unresolvedAutomationFailure(log))throw Error('This failed run has already been resolved.');
              await operations.retry(log);
            }else{
              await operations.remove(log);
              needsCleanup=true;
              if(!(await api.listAutomationLogs(log.automationId)).some(unresolvedAutomationFailure))operations.acknowledgeError(log.automationId);
            }
          }
        }catch(reason){error=String(reason);}
        await invoke('automation_history_finish',{id:request.id,error});
      }
    }finally{
      if(needsCleanup)await operations.cleanup();
    }
  }catch(error){console.warn('Automation history command:',error);}
  finally{processingHistoryCommand=false;}
}
