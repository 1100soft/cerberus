import { api, inTauri } from './api';
import { automationConfigurationRevision, exportAutomationDefinitions, prepareSubmittedWorkflowUpdate } from './automationConfig';
import { validateWorkflowProposal } from './automationConfigValidation';
import { addAutomationNotice } from './automationNotifications';
import { savedPrompts } from './automationStore';
import type { SavedPrompt } from './automationTypes';
import { currentChatgptAccounts } from './chatgptAccounts';

let workflowUpdateInProgress=false;
let workflowUpdateUnsupported=false;
export async function applySubmittedWorkflowUpdate(replaceAutomationConfiguration: (next: SavedPrompt[], expected: string) => void){
  if(!inTauri()||workflowUpdateInProgress||workflowUpdateUnsupported)return;
  workflowUpdateInProgress=true;
  try{
    const submitted=await api.pendingWorkflowUpdate();
    if(!submitted)return;
    let error:string|undefined;
    try{
      const currentJobs=savedPrompts();
      const expected=automationConfigurationRevision(currentJobs);
      const {current,proposal}=prepareSubmittedWorkflowUpdate(submitted,currentJobs);
      const repositories=await api.repositories();
      const profiles=currentChatgptAccounts().profiles;
      const validated=await validateWorkflowProposal(proposal,current,currentJobs,repositories.map(repo=>repo.id),profiles);
      // A UI edit may race the worker. Re-read and compare the submitted patch
      // on the next poll so unrelated edits can still be preserved.
      if(automationConfigurationRevision(savedPrompts())!==expected)return;
      replaceAutomationConfiguration(validated,expected);
      try {
        await api.workflowConfigSync(exportAutomationDefinitions(savedPrompts()),{
          projects:repositories.map(repo=>({id:repo.id,name:repo.displayName,path:repo.localPath})),
          accounts:profiles.map(profile=>({id:profile.id,label:profile.label,provider:profile.provider})),
        });
      } catch(snapshotError){console.warn('Workflows applied; could not refresh the configuration snapshot:',snapshotError);}
    }catch(reason){error=String(reason);}
    await api.acknowledgeWorkflowUpdate(submitted,error);
    addAutomationNotice({automationId:'workflow-configuration',title:error?'Workflow update could not be applied':'Workflow configuration updated',
      message:error||'Active runs keep their original settings. Future runs use the updated rules.',status:'message'});
  }catch(error){
    if(String(error).includes('workflow_config_pending_update')&&String(error).includes('not found'))workflowUpdateUnsupported=true;
    else console.warn('Submitted workflow update:',error);
  }finally{workflowUpdateInProgress=false;}
}
