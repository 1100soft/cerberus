import {feedback,type MailboxConfig,type MailFolder} from './feedback';
import {folderKey, mailboxFolderScope, mailboxRoot, relativeFolder} from './feedbackFolderPaths';
export * from './feedbackFolderPaths';
export type MailboxTree={id:string;label:string;config:MailboxConfig;nodes:MailFolder[];error?:string;unverified?:boolean};
export function mergedFolderTree(mailboxes:MailboxTree[]):MailFolder[]{
 const entries=new Map<string,{parts:string[];present:Set<string>;selectable:Set<string>}>();
 const add=(parts:string[],id:string,selectable:boolean)=>{
  const key=folderKey(parts),entry=entries.get(key)||{parts,present:new Set<string>(),selectable:new Set<string>()};entry.present.add(id);if(selectable)entry.selectable.add(id);entries.set(key,entry);
 };
 for(const mailbox of mailboxes){
  if(mailbox.error)continue;
  add([mailboxFolderScope],mailbox.id,false);
  for(const node of mailbox.nodes){
   const parts=[mailboxFolderScope,...(node.delimiter?node.path.split(node.delimiter):[node.path])];
   const reserved=[mailbox.config.drafts,mailbox.config.sent,mailbox.config.notes,mailbox.config.metadata].includes(node.path);
   for(let length=2;length<=parts.length;length++)add(parts.slice(0,length),mailbox.id,length===parts.length&&node.selectable&&!reserved);
  }
 }
 if(!entries.size)entries.set(folderKey([]),{parts:[],present:new Set(),selectable:new Set()});
 return [...entries.entries()].map(([path,entry])=>{
  const present=mailboxes.filter(mailbox=>!mailbox.unverified&&entry.present.has(mailbox.id)),selectable=mailboxes.filter(mailbox=>!mailbox.unverified&&entry.selectable.has(mailbox.id));
  const missing=mailboxes.filter(mailbox=>!mailbox.error&&!mailbox.unverified&&!entry.selectable.has(mailbox.id));
  const unknown=mailboxes.filter(mailbox=>mailbox.error||mailbox.unverified);
  return {path,delimiter:'/',selectable:entry.selectable.size>0,label:entry.parts.at(-1)===mailboxFolderScope?'Mailbox':entry.parts.at(-1)||'Mailbox',coverage:present.length,total:mailboxes.length,
   detail:[`Present: ${present.map(mailbox=>mailbox.label).join(', ')||'none'}`,missing.length?`Missing or unavailable: ${missing.map(mailbox=>mailbox.label).join(', ')}`:'',unknown.length?`Unverified: ${unknown.map(mailbox=>mailbox.label).join(', ')}`:'',present.length&&!selectable.length?'Container only':''].filter(Boolean).join('\n')};
 });
}
export async function ensureRelativeFolder(mailbox:MailboxTree,parts:string[]):Promise<MailFolder[]>{
 let nodes=await feedback.setup(mailbox.id,mailbox.config);
 const namespace=parts[0]===mailboxFolderScope;
 let parent=namespace?'':mailboxRoot(mailbox.config,nodes).path;
 for(const name of namespace?parts.slice(1):parts){
  const node=parent?nodes.find(node=>node.path===parent):nodes.find(node=>node.delimiter);if(!node?.delimiter)throw Error(`“${parent}” does not support child folders.`);
  if(!name||name.includes(node.delimiter)||/[\/\\\r\n\0]/.test(name))throw Error('Enter a folder name, not a path.');
  const child=parent?parent+node.delimiter+name:name;
  if(!nodes.some(node=>node.path===child))nodes=await feedback.setup(mailbox.id,mailbox.config,undefined,parent,name);
  if(!nodes.some(node=>node.path===child))throw Error(`The server did not return the created folder “${child}”.`);
  parent=child;
 }
 if(!relativeFolder(mailbox.config,nodes,parts))throw Error('This folder cannot receive email automation events.');
 return nodes;
}
