import type {MailboxConfig, MailFolder} from './feedback';
export type FeedbackFolderRule={feedbackPath?:string[];feedbackFolder?:string};
import {mailboxFolderScope} from './mailboxPath';
export {mailboxFolderScope} from './mailboxPath';
export const folderPathLabel=(parts:string[])=>parts.filter(part=>part!==mailboxFolderScope).join(' / ');
export const folderKey=(parts:string[])=>['root',...(parts[0]===mailboxFolderScope?parts.slice(1):parts).map(encodeURIComponent)].join('/');
export const folderParts=(key:string)=>key?[mailboxFolderScope,...key.split('/').slice(1).map(decodeURIComponent)]:[mailboxFolderScope];
export function mailboxRoot(config:MailboxConfig,nodes:MailFolder[]){
 const root=nodes.find(node=>node.selectable&&node.path===config.inbox)||
  (config.provider==='proton'?nodes.find(node=>node.selectable&&node.path===`Folders/${config.inbox}`):undefined);
 if(!root)throw Error(`Configured email root “${config.inbox}” was not found.`);
 return root;
}
export const mailboxScopeKey=(config:MailboxConfig)=>JSON.stringify([config.inbox,config.username,config.imapHost,config.imapPort,config.imapSecurity,config.certificatePath]);
export function relativeFolder(config:MailboxConfig,nodes:MailFolder[],parts:string[]):string|null{
 if(parts[0]===mailboxFolderScope){const delimiter=nodes.find(node=>node.delimiter)?.delimiter;const rest=parts.slice(1);if(!rest.length||rest.some(part=>!part||delimiter&&part.includes(delimiter)))return null;const path=rest.join(delimiter||'');return nodes.some(node=>node.path===path&&node.selectable)&&![config.drafts,config.sent,config.notes,config.metadata].includes(path)?path:null;}
 const root=mailboxRoot(config,nodes); // Compatibility for already-saved root-relative rules only.
 if(!parts.length)return root.path;
 if(!root.delimiter)return null;
 if(parts.some(part=>!part||part.includes(root.delimiter!)))return null;
 const path=root.path+root.delimiter+parts.join(root.delimiter);
 return nodes.some(node=>node.path===path&&node.selectable)&&![config.drafts,config.sent,config.notes,config.metadata].includes(path)?path:null;
}
export function resolveFeedbackFolder(config:MailboxConfig,nodes:MailFolder[],rule:FeedbackFolderRule):string|null{
 if(rule.feedbackPath!==undefined)return relativeFolder(config,nodes,rule.feedbackPath);
 return rule.feedbackFolder||config.inbox; // Preserve previously saved absolute rules.
}
