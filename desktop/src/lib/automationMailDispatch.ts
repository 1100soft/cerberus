import { api } from './api';
import { automationConditionSets, automationConditions, automationRequiresMailbox } from './automationDefinition';
import type { AutomationInputValues } from './automationInputs';
import { currentAutomationLogs } from './automationLogs';
import { addAutomationNotice, currentAutomationNotices } from './automationNotifications';
import { currentAutomationRuns } from './automationRuns';
import { jobs } from './automationStore';
import type { SavedPrompt } from './automationTypes';
import { matchesRecipient, matchesEmailState, preemptsEmailAtPoll, triggerConflict } from './emailPrecedence';
import { feedback, mailKey, mailReference, type MailRef, type MailboxConfig, type MailFolder } from './feedback';
import { resolveFeedbackFolder, mailboxScopeKey } from './feedbackFolders';

// Mail arrival selection and Inbox coordination share project exclusion and poll health.
// The scheduler supplies live scope, queue access, definition updates and dispatch.
export type MailDispatchRuntime = {
  scopedTo(job: SavedPrompt, repositoryId: string): boolean;
  setFeedbackSince(jobId: string, since: number): void;
  hasPendingArrival(jobId: string, repositoryId: string): boolean;
  hasPendingInboxMessage(repositoryId: string, message: MailRef): boolean;
  queueArrival(job: SavedPrompt, repositoryId: string, message: MailRef): Promise<void>;
  wakeScheduler(): void;
  runInboxMessage(jobId: string, manual: boolean, repositoryId: string,
    inputValues: AutomationInputValues | undefined, message: MailRef): Promise<void>;
};

// Email-triggered jobs and their handoff stages must stay within configured mailboxes.
export async function projectMailboxEnabled(repositoryId:string):Promise<boolean>{
  return !!(await feedback.config(repositoryId))?.enabled;
}
export async function mailboxEligible(job:SavedPrompt,repositoryId:string):Promise<boolean>{
  return !automationRequiresMailbox(job)||await projectMailboxEnabled(repositoryId);
}

// Each project holds its Inbox batch until all selected message runs finish.
const inboxBatches = new Set<string>();
type MailArrival = MailRef & { recipients?: string[]; read?: boolean; starred?: boolean };

export async function collectInboxReferences(repositoryId: string): Promise<MailArrival[]> {
  const references: MailArrival[] = [];
  let before: MailRef | undefined;
  let validity: number | undefined;
  while (true) {
    const rows = await feedback.request<MailArrival[]>(repositoryId, {
      action: 'list', folder: 'INBOX', ...(before ? {message: before} : {}),
    }, true);
    if (!rows.length) break;
    for (const row of rows) {
      const ref = mailReference(row);
      if (!Number.isInteger(ref.uid) || ref.uid <= 0 || ref.folder !== 'INBOX' ||
          (before && ref.uid >= before.uid)) {
        throw Error('Inbox changed while collecting messages. Refresh and retry.');
      }
      if (validity !== undefined && ref.validity !== validity) {
        throw Error('Inbox was reset. Refresh and retry.');
      }
      validity = ref.validity;
      references.push({...ref, recipients: row.recipients, read: row.read, starred: row.starred});
    }
    const next = rows.reduce((a, b) => a.uid < b.uid ? a : b);
    before = mailReference(next);
    if (rows.length < 50) break;
  }
  return references;
}

export async function runInboxBatch(id: string, job: SavedPrompt, project: string,
    manualInputValues: AutomationInputValues | undefined, runtime: MailDispatchRuntime): Promise<void> {
  if(inboxBatches.has(project))throw Error('Inbox triage is already running for this project.');
  inboxBatches.add(project);
  try{
    const config=await feedback.config(project);
    if(!config?.enabled)throw Error('Configure Email before running Inbox triage.');
    const folderNodes=await feedback.setup(project,config);
    const messages=await collectInboxReferences(project);
    for(const message of messages){
      if(!jobs.some(item=>item.id===id&&(!job.enabled||item.enabled)))break;
      const latestConfig=await feedback.config(project);
      if(!latestConfig?.enabled||mailboxScopeKey(latestConfig)!==mailboxScopeKey(config))
        throw Error('Mailbox changed during Inbox triage. Refresh and retry.');
      if(currentAutomationRuns().some(run=>run.repositoryId===project&&run.feedback&&mailKey(run.feedback)===mailKey(message)))continue;
      if(runtime.hasPendingInboxMessage(project,message))continue;
      const candidates=emailArrivalCandidates(project,'INBOX',message,config,folderNodes,runtime.scopedTo)
        .filter(rule=>automationConditionSets(rule).some(set=>set.length===1&&set[0]==='feedback'));
      const winners=candidates.filter(rule=>!candidates.some(other=>preemptsEmailAtPoll(other,rule)));
      for(const rule of winners.length?winners:[job]){
        const automatic=rule.id!==id;
        const since=rule.feedbackSince||Date.now();
        if(automatic&&!rule.feedbackSince)runtime.setFeedbackSince(rule.id,since);
        if(automatic&&await feedback.request<boolean>(project,{action:'handled',message:mailReference(message),subscription:rule.id,since}))continue;
        const started=Date.now();
        await runtime.runInboxMessage(rule.id,!automatic,project,automatic?undefined:manualInputValues,message);
        if(currentAutomationLogs(rule.id).some(log=>log.repositoryId===project&&log.feedback&&mailKey(log.feedback)===mailKey(message)&&log.createdAt>=started&&log.status==='error'))
          throw Error('Inbox triage paused after a blocked message. Open its log and retry that message before rerunning the batch.');
      }
    }
    if(!messages.length)addAutomationNotice({automationId:id,repositoryId:project,title:'Inbox is empty',message:'No emails to triage.',status:'message'});
  }finally{inboxBatches.delete(project);}
}

let feedbackPolling=false;
const feedbackErrors=new Map<string,{count:number;next:number;notice:boolean}>();
const feedbackNoticeAt=new Map<string,number>();
function reportEmailPollingFailure(repositoryId:string,repositoryLabel:string,automationTitle:string,folder:string,reason:unknown){
  const title=`${repositoryLabel}: email checks delayed`,now=Date.now();
  const previous=Math.max(feedbackNoticeAt.get(repositoryId)||0,...currentAutomationNotices().filter(notice=>notice.repositoryId===repositoryId&&(notice.automationId==='email-monitor'||notice.title===title)).map(notice=>notice.createdAt));
  if(now-previous<60*60_000)return;
  feedbackNoticeAt.set(repositoryId,now);
  addAutomationNotice({automationId:'email-monitor',repositoryId,title,message:`Mailbox polling could not check ${folder||'the watched folder'} (${automationTitle}). This does not mean an email agent failed. Checks will retry automatically; automations remain enabled.`,details:String(reason),steps:['Open Email and select this project to inspect the affected folder.','For a local mail bridge, check that it is running. Change connection settings only if the mailbox itself cannot be opened.'],status:'message'});
}
export function resetMailPollingErrors() {
  feedbackErrors.clear();
}

function emailArrivalCandidates(project: string, folder: string, arrival: MailArrival,
    config: MailboxConfig, nodes: MailFolder[], scopedTo: MailDispatchRuntime['scopedTo']) {
  const rules = jobs.filter(rule => rule.enabled && !triggerConflict(rule, jobs) &&
    scopedTo(rule, project) && automationConditions(rule).includes('feedback') &&
    (rule.feedbackPath === undefined ? (rule.feedbackFolder || config.inbox) :
      resolveFeedbackFolder(config, nodes, rule)) === folder);
  if (!arrival.recipients && rules.some(rule => rule.emailRecipient)) {
    throw Error('Recipient metadata is unavailable. Update the mailbox backend and retry.');
  }
  if (rules.some(rule =>
    (['read', 'unread'].includes(rule.emailState || '') && arrival.read === undefined) ||
    (['starred', 'unstarred'].includes(rule.emailState || '') && arrival.starred === undefined))) {
    throw Error('Message state metadata is unavailable. Update the mailbox backend and retry.');
  }
  const matched = rules.filter(rule => matchesRecipient(rule, arrival.recipients || []) &&
    matchesEmailState(rule, arrival));
  const addresses = new Set(matched.flatMap(rule => rule.emailRecipient ? [rule.emailRecipient.toLowerCase()] : []));
  if (addresses.size > 1) {
    const fallback = matched.filter(rule => !rule.emailRecipient);
    if (!fallback.length) throw Error('Multiple recipient rules match this message. Configure a screening fallback.');
    return fallback;
  }
  return matched;
}

export async function pollMailArrivals(runtime: MailDispatchRuntime){
  if (feedbackPolling) return;
  feedbackPolling = true;
  try{
    const repositories=await api.repositories();
    const trees=new Map<string,ReturnType<typeof feedback.setup>>();
    for(const job of jobs.filter(job=>job.enabled&&!triggerConflict(job,jobs)&&automationConditions(job).includes('feedback'))){
      for(const repo of repositories.filter(repo=>repo.localPath&&runtime.scopedTo(job,repo.id))){
        const key=`${job.id}:${repo.id}`,health=feedbackErrors.get(key);
        if(health&&Date.now()<health.next)continue;
        if(runtime.hasPendingArrival(job.id,repo.id))continue;
        if(currentAutomationRuns().some(run=>run.automationId===job.id&&run.repositoryId===repo.id&&run.feedback))continue;
        let watchedFolder=job.feedbackFolder||job.feedbackPath?.filter(part=>part!=='\0mailbox').join('/')||'INBOX';
        try{
          const config = await feedback.config(repo.id);
          if (!config?.enabled) continue;
          // Legacy/imported jobs start observing now; never replay the mailbox accidentally.
          if (!job.feedbackSince) {
            runtime.setFeedbackSince(job.id, Date.now());
            continue;
          }
          let folder=job.feedbackFolder||config.inbox;
          let folderNodes: MailFolder[] = [];
          if(job.feedbackPath!==undefined||jobs.some(rule=>rule.enabled&&rule.feedbackPath!==undefined&&runtime.scopedTo(rule,repo.id)&&automationConditions(rule).includes('feedback'))){
            const treeKey=JSON.stringify([repo.id,mailboxScopeKey(config)]);
            if(!trees.has(treeKey))trees.set(treeKey,feedback.setup(repo.id,config));
            folderNodes=await trees.get(treeKey)!;
            const resolved=job.feedbackPath===undefined?folder:resolveFeedbackFolder(config,folderNodes,job);
            if (!resolved) {
              // Partial folder coverage is intentional.
              feedbackErrors.delete(key);
              continue;
            }
            folder=resolved;
          }
          watchedFolder=folder;
          const events=await feedback.request<MailArrival[]>(repo.id,{action:'poll',folder,subscription:job.id,since:job.feedbackSince});
          feedbackErrors.delete(key);
          const latestConfig=await feedback.config(repo.id);
          if(!latestConfig?.enabled||mailboxScopeKey(latestConfig)!==mailboxScopeKey(config))continue;
          const current=jobs.find(item=>item.id===job.id);
          if(!current?.enabled||current.feedbackSince!==job.feedbackSince||current.feedbackFolder!==job.feedbackFolder||JSON.stringify(current.feedbackPath)!==JSON.stringify(job.feedbackPath)||!runtime.scopedTo(current,repo.id))continue;
          if(current.emailRecipient!==job.emailRecipient||current.emailState!==job.emailState||current.emailPriority!==job.emailPriority||triggerConflict(current,jobs))continue;
          let mail:MailRef|undefined;
          for(const arrival of events){
            const reference=mailReference(arrival);
            if(folder==='INBOX'&&inboxBatches.has(repo.id))break;
            const candidates=emailArrivalCandidates(repo.id,folder,arrival,config,folderNodes,runtime.scopedTo);
            const higher=candidates.some(rule=>preemptsEmailAtPoll(rule,current));
            if (candidates.includes(current) && !higher) {
              mail = reference;
              break;
            }
            // A losing subscription consumes its own observation here. The selected run
            // acknowledges at the scheduler's durable dispatch boundary.
            await feedback.request(repo.id,{action:'ack',message:reference,subscription:job.id,since:job.feedbackSince});
          }
          if(!mail||!jobs.includes(current)||folder==='INBOX'&&inboxBatches.has(repo.id))continue;
          await runtime.queueArrival(current,repo.id,mail);
          runtime.wakeScheduler();
        }catch(reason){
          const count=(health?.count||0)+1,notice=health?.notice||count>=3;
          feedbackErrors.set(key,{count,next:Date.now()+Math.min(900000,60000*2**Math.min(count-1,4)),notice});
          if(count>=3&&!health?.notice)reportEmailPollingFailure(repo.id,repo.displayName,job.title,watchedFolder,reason);
        }
      }
    }
  } catch (reason) {
    console.warn('Email polling:', reason);
  } finally {
    feedbackPolling = false;
  }
}
