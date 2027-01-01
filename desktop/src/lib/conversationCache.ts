import { api } from "./api";
import type { CodexMessage, CodexThread } from "../types";

export type Provider = "codex" | "cursor" | "copilot" | "claude";
export type Thread = CodexThread & { provider: Provider; key: string };
export type ThreadList = { threads: Thread[]; cursors: Partial<Record<Provider, string | null>>; error: string };
export type MessageCache = { updatedAt: number; messages: CodexMessage[]; nextCursor?: string | null };

type CachedThreadList = ThreadList & { headKeys?: Partial<Record<Provider, ReadonlySet<string>>> };

const lists = new Map<string, CachedThreadList>();
const activeLists = new Map<string, number>();
const refreshOwners = new Map<string, Map<Provider, object>>();
const activityOwners = new Map<string, object>();
const listCapacity = 32;
const emptyList = (): CachedThreadList => ({ threads: [], cursors: {}, error: "" });

function trimLists() {
  const paging = new Set([...olderInflight.keys()].map(key => key.slice(0, key.lastIndexOf(":"))));
  const inactive = [...lists].filter(([key, list]) =>
    !activeLists.has(key) && !refreshOwners.has(key) && !paging.has(key) && !list.threads.some(thread => thread.working));
  for (const [key] of inactive.slice(0, Math.max(0, inactive.length - listCapacity))) lists.delete(key);
}

function publishList(key: string, list: CachedThreadList) {
  lists.delete(key);
  lists.set(key, list);
  trimLists();
  notify();
}

export function retainThreadList(key: string) {
  activeLists.set(key, (activeLists.get(key) ?? 0) + 1);
  const list = lists.get(key);
  if (list) {
    lists.delete(key);
    lists.set(key, list);
  }
  return () => {
    const count = activeLists.get(key) ?? 1;
    if (count === 1) activeLists.delete(key);
    else activeLists.set(key, count - 1);
    trimLists();
  };
}
const messageStore = new Map<string, MessageCache>();
const messageOrder: string[] = [];
const listInflight = new Map<string, Promise<ThreadList>>();
const olderInflight = new Map<string, { cursor: string; work: Promise<ThreadList> }>();
const messageInflight = new Map<string, Promise<MessageCache>>();
const listeners = new Set<() => void>();
const settledCursor = new Map<string, number>();

export const providerName = (provider: Provider) => ({ codex: "Codex", cursor: "Cursor", copilot: "Copilot", claude: "Claude" })[provider];
/** Providers mix unix seconds and milliseconds. Compare both as milliseconds, newest first. */
export function updatedMillis(value: number) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value > 10_000_000_000 ? value : value * 1000;
}
export const ordered = (threads: Thread[]) => [...new Map([...threads].sort((a,b)=>updatedMillis(a.updatedAt)-updatedMillis(b.updatedAt)).map(thread=>[thread.key,thread])).values()].sort((a, b) => updatedMillis(b.updatedAt) - updatedMillis(a.updatedAt) || a.key.localeCompare(b.key));
export const listKey = (repositoryId: string, archived: boolean, enabled: Provider[]) => `${repositoryId}:${archived ? "1" : "0"}:${enabled.join(",")}`;
export const messageKey = (repositoryId: string, threadKey: string) => `${repositoryId}:${threadKey}`;
export const messagesAreCurrent = (cached: MessageCache | undefined, threadUpdatedAt: number) => !!cached && cached.updatedAt >= threadUpdatedAt;
export const listFingerprint = (list?: ThreadList) => list ? `${list.error}|${list.threads.map((thread) => `${thread.key}:${thread.updatedAt}:${thread.working}`).join(";")}` : "";

function notify() { for (const listener of listeners) listener(); }
export function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function peekList(key: string): ThreadList | undefined { return lists.get(key); }
export function repositoryHistoryWorking(repositoryId:string){
 for(const [key,list] of lists)if(parseListKey(key)?.repositoryId === repositoryId && list.threads.some(thread=>thread.working))return true;
 return false;
}
/** An agent is working in the project's own folder. Work in a linked worktree is
 * visible in the history but must not hold automations that need this folder. */
export function projectFolderWorking(repositoryId:string){
 for(const [key,list] of lists)if(parseListKey(key)?.repositoryId === repositoryId && list.threads.some(holdsProjectFolder))return true;
 return false;
}
export function holdsProjectFolder(thread:{working?:boolean;linkedCheckout?:boolean;provider?:Provider}){
 return !!thread.working&&!thread.linkedCheckout&&thread.provider!=='claude'&&thread.provider!=='copilot';
}
export function peekMessages(key: string) { return messageStore.get(key); }

function threadListRequest(provider: Provider, repositoryId: string, archived: boolean, cursor?: string | null) {
  if (provider === "codex") return api.codexThreads(repositoryId, archived, cursor);
  if (provider === "cursor") return api.cursorThreads(repositoryId, archived, cursor);
  if (provider === "copilot") return api.copilotThreads(repositoryId, archived);
  return api.claudeThreads(repositoryId, archived);
}

export function readMessages(repositoryId: string, key: string, cursor?: string | null) {
  const separator = key.indexOf(":");
  const provider = key.slice(0, separator);
  const thread = key.slice(separator + 1);
  if (provider === "codex") return api.codexMessages(repositoryId, thread, cursor);
  if (provider === "cursor") return api.cursorMessages(repositoryId, thread);
  if (provider === "copilot") return api.copilotMessages(repositoryId, thread);
  return api.claudeMessages(repositoryId, thread);
}

export async function refreshThreadList(repositoryId: string, archived: boolean, enabled: Provider[], only?: Provider, force = false): Promise<ThreadList> {
  const key = listKey(repositoryId, archived, enabled);
  const inflightKey = only ? `${key}:${only}` : key;
  const pending = listInflight.get(inflightKey);
  if (pending && !force) return pending;
  const targets = only ? enabled.filter((provider) => provider === only) : enabled;
  if (!targets.length) {
    const current = lists.get(key);
    if (current || only) return current ?? emptyList();
    const empty = emptyList();
    publishList(key, empty);
    return empty;
  }
  const work = Promise.all(targets.map(async provider => {
    if (force) olderInflight.delete(`${key}:${provider}`);
    const owner = {};
    const owners = refreshOwners.get(key) ?? new Map<Provider, object>();
    refreshOwners.set(key, owners);
    owners.set(provider, owner);
    const activityKey = listKey(repositoryId, archived, [provider]);
    activityOwners.set(activityKey, owner);
    const initialCursor = lists.get(key)?.cursors[provider];
    const prefix = `${providerName(provider)}: `;
    try {
      const page = await threadListRequest(provider, repositoryId, archived);
      if (owners.get(provider) !== owner) return;
      const current = lists.get(key) ?? emptyList();
      const ownsActivity = activityOwners.get(activityKey) === owner;
      const currentActivity = new Map(current.threads.filter(thread => thread.provider === provider).map(thread => [thread.key, thread.working]));
      const fresh = page.data.map(thread => {
        const threadKey = `${provider}:${thread.id}`;
        const working = ownsActivity ? thread.working : currentActivity.get(threadKey) ?? thread.working;
        return settleThread({ ...thread, working, provider, key: threadKey });
      });
      const paginated = !force && current.cursors[provider] !== initialCursor;
      const freshKeys = new Set(fresh.map(thread => thread.key));
      const previousHead = current.headKeys?.[provider];
      const threads = current.threads.filter(thread => thread.provider !== provider ||
        (paginated && !previousHead?.has(thread.key) && !freshKeys.has(thread.key)));
      if (ownsActivity) {
        const activity = new Map(fresh.map(thread => [thread.key, thread.working]));
        for (const [siblingKey, list] of lists) {
          if (siblingKey === key) continue;
          const sibling = parseListKey(siblingKey);
          if (sibling?.repositoryId !== repositoryId || sibling.archived !== archived || !sibling.enabled.includes(provider)) continue;
          let changed = false;
          const threads = list.threads.map(thread => {
            const working = activity.get(thread.key);
            if (working === undefined || working === thread.working) return thread;
            changed = true;
            return { ...thread, working };
          });
          if (changed) lists.set(siblingKey, { ...list, threads });
        }
      }
      publishList(key, {
        threads: ordered([...threads, ...fresh]),
        headKeys: { ...current.headKeys, [provider]: freshKeys },
        cursors: { ...current.cursors, [provider]: paginated ? current.cursors[provider] : page.nextCursor },
        error: current.error.split("\n").filter(line => !line.startsWith(prefix)).join("\n"),
      });
    } catch (error) {
      if (owners.get(provider) !== owner) return;
      const current = lists.get(key) ?? emptyList();
      const errors = current.error.split("\n").filter(line => line && !line.startsWith(prefix));
      publishList(key, { ...current, error: [...errors, `${prefix}${String(error)}`].join("\n") });
    } finally {
      if (activityOwners.get(activityKey) === owner) activityOwners.delete(activityKey);
      if (owners.get(provider) === owner) owners.delete(provider);
      if (!owners.size && refreshOwners.get(key) === owners) refreshOwners.delete(key);
    }
  })).then(() => {
    const result = lists.get(key) ?? emptyList();
    trimLists();
    return result;
  });
  listInflight.set(inflightKey, work);
  try { return await work; } finally { if (listInflight.get(inflightKey) === work) listInflight.delete(inflightKey); }
}

function settleThread(thread: Thread): Thread {
  if (thread.provider !== "cursor" || !thread.working) return thread;
  const settledAt = settledCursor.get(thread.key);
  if (settledAt === undefined) return thread;
  // The completion record can land just after the desktop notification. A later checkpoint is a new run.
  if (updatedMillis(thread.updatedAt) > settledAt + 5000) {
    settledCursor.delete(thread.key);
    return thread;
  }
  return { ...thread, working: false };
}
export function settleCursorActivity() {
  const settledAt = Date.now();
  let changed = false;
  for (const [key, list] of lists) {
    if (!list.threads.some((thread) => thread.provider === "cursor" && thread.working)) continue;
    lists.set(key, { ...list, threads: list.threads.map((thread) => {
      if (thread.provider !== "cursor" || !thread.working) return thread;
      settledCursor.set(thread.key, settledAt);
      changed = true;
      return { ...thread, working: false };
    }) });
  }
  if (changed) notify();
}
function parseListKey(key: string) {
  const providersAt = key.lastIndexOf(":");
  const archivedAt = key.lastIndexOf(":", providersAt - 1);
  if (archivedAt < 1 || providersAt < 0) return undefined;
  const enabled = key.slice(providersAt + 1).split(",").filter((provider): provider is Provider => provider === "codex" || provider === "cursor" || provider === "copilot" || provider === "claude");
  return { repositoryId: key.slice(0, archivedAt), archived: key.slice(archivedAt + 1, providersAt) === "1", enabled };
}
/** Reconcile active cached projects independently of the visible conversation pane. */
export async function refreshWorkingRepositories(provider?:Provider,repositoryId?:string,workingOnly=!provider) {
  const targets = new Map<string, {repositoryId:string; archived:boolean; providers:Set<Provider>}>();
  for (const [key, list] of lists) {
    const parsed = parseListKey(key);
    if (!parsed || repositoryId&&parsed.repositoryId!==repositoryId) continue;
    const targetKey = `${parsed.repositoryId}:${parsed.archived}`;
    if(provider&&!workingOnly){
      if(parsed.enabled.includes(provider))targets.set(targetKey,{...parsed,providers:new Set([provider])});
      continue;
    }
    for (const thread of list.threads) {
      if (!thread.working||provider&&thread.provider!==provider) continue;
      let target = targets.get(targetKey);
      if (!target) { target = {...parsed, providers:new Set()}; targets.set(targetKey,target); }
      target.providers.add(thread.provider);
    }
  }
  if(provider&&!workingOnly&&repositoryId&&!targets.size)targets.set(repositoryId,{repositoryId,archived:false,providers:new Set([provider])});
  await Promise.all([...targets.values()].map(target =>
    refreshThreadList(target.repositoryId, target.archived, [...target.providers])));
}

export function watchWorkingRepositories(projects:()=>{id:string;localPath:string}[]=()=>[]) {
  let stopped = false, pending = false;
  const queued = new Map<string,{provider:Provider;repositoryId?:string}>();
  const configured=()=>{let settings:Partial<Record<Provider,boolean>>={};try{settings=JSON.parse(localStorage.getItem('gitcerberus.providers')||'{}');}catch{}return (['codex','cursor','copilot','claude'] as Provider[]).filter(provider=>settings[provider]===true);};
  const refresh = async () => {
    if (stopped || pending) return;
    pending = true;
    const enabled=new Set(configured());
    const providers=[...queued.values()].filter(({provider})=>enabled.has(provider));queued.clear();
    try { if(providers.length)await Promise.all(providers.map(({provider,repositoryId})=>refreshWorkingRepositories(provider,repositoryId)));else await Promise.all(configured().map(provider=>refreshWorkingRepositories(provider,undefined,true))); }
    catch (error) { console.warn('Agent activity refresh:',error); }
    finally { pending = false; if(!stopped&&queued.size)schedule(); }
  };
  let eventTimer:ReturnType<typeof setTimeout>|undefined;
  const schedule=()=>{if(eventTimer!==undefined)return;eventTimer=setTimeout(()=>{eventTimer=undefined;void refresh();},300);};
  let unlisten:(()=>void)|undefined;
  if('__TAURI_INTERNALS__' in window)void import('@tauri-apps/api/event').then(({listen})=>listen<{provider:Provider;repositoryPath?:string;threadId?:string;working?:boolean}>('agent-history-changed',event=>{
    let configured:Partial<Record<Provider,boolean>>={};try{configured=JSON.parse(localStorage.getItem('gitcerberus.providers')||'{}');}catch{}
    const hint=event.payload;if(configured[hint.provider]!==true)return;
    if(hint.threadId&&hint.working!==undefined){
      let changed=false;
      for(const [key,list] of lists){const threads=list.threads.map(thread=>{if(thread.key!==`${hint.provider}:${hint.threadId}`||thread.working===hint.working)return thread;changed=true;return {...thread,working:hint.working};});lists.set(key,{...list,threads});}
      if(changed)notify();
    }
    const normalize=(path:string)=>path.replaceAll('\\','/').replace(/\/$/,'');
    const project=hint.repositoryPath?projects().find(project=>normalize(project.localPath)===normalize(hint.repositoryPath!)):undefined;
    if(hint.repositoryPath&&!project)return;
    queued.set(`${hint.provider}:${project?.id||''}`,{provider:hint.provider,repositoryId:project?.id});schedule();
  })).then(stop=>{if(stopped)stop();else unlisten=stop;}).catch(error=>console.warn('Agent activity events:',error));
  const timer = setInterval(() => void refresh(),5000);
  const wake = () => { if (!document.hidden) {for(const provider of configured())queued.set(provider,{provider});void refresh();} };
  window.addEventListener('focus',wake);
  document.addEventListener('visibilitychange',wake);
  void refresh();
  return () => { stopped = true; clearInterval(timer);clearTimeout(eventTimer);unlisten?.(); window.removeEventListener('focus',wake); document.removeEventListener('visibilitychange',wake); };
}

export function watchCursorCompletion() {
  if (!("__TAURI_INTERNALS__" in window)) return () => {};
  let stop = false;
  let unlisten: (() => void) | undefined;
  void import("@tauri-apps/api/event").then(({ listen }) => listen("cursor-agent-settled", () => {
    settleCursorActivity();
    for (const key of [...lists.keys()]) {
      const parsed = parseListKey(key);
      if (!parsed?.enabled.includes("cursor")) continue;
      void refreshThreadList(parsed.repositoryId, parsed.archived, parsed.enabled, "cursor").catch(() => {});
    }
  })).then((fn) => { if (stop) fn(); else unlisten = fn; });
  return () => { stop = true; unlisten?.(); };
}
function retainMessages(key: string) {
  const index = messageOrder.indexOf(key);
  if (index >= 0) messageOrder.splice(index, 1);
  messageOrder.push(key);
  while (messageOrder.length > 4) {
    const oldest = messageOrder.shift();
    if (oldest) messageStore.delete(oldest);
  }
}

function transcriptMark(messages: CodexMessage[]) {
  let chars = 0;
  for (const message of messages) chars += message.text.length;
  const last = messages[messages.length - 1];
  return `${messages.length}:${last?.id ?? ""}:${chars}`;
}

export async function refreshMessages(repositoryId: string, thread: Thread, force = false): Promise<MessageCache> {
  const key = messageKey(repositoryId, thread.key);
  const cached = messageStore.get(key);
  if (!force && messagesAreCurrent(cached, thread.updatedAt)) return cached!;
  const pending = messageInflight.get(key);
  if (pending) return pending;
  const work = (async () => {
    const page = await readMessages(repositoryId, thread.key);
    const next: MessageCache = { updatedAt: thread.updatedAt, messages: page.data, nextCursor: page.nextCursor };
    const previous = messageStore.get(key);
    messageStore.set(key, next);
    retainMessages(key);
    if (!previous || previous.updatedAt !== next.updatedAt || previous.nextCursor !== next.nextCursor || transcriptMark(previous.messages) !== transcriptMark(next.messages)) notify();
    return next;
  })();
  messageInflight.set(key, work);
  try { return await work; } finally { messageInflight.delete(key); }
}

export async function loadOlderMessages(repositoryId: string, thread: Thread, cursor: string | null | undefined): Promise<MessageCache> {
  const key = messageKey(repositoryId, thread.key);
  const page = await readMessages(repositoryId, thread.key, cursor);
  const previous = messageStore.get(key);
  const next: MessageCache = { updatedAt: previous?.updatedAt ?? thread.updatedAt, messages: [...page.data, ...(previous?.messages ?? [])], nextCursor: page.nextCursor };
  messageStore.set(key, next);
  retainMessages(key);
  notify();
  return next;
}

export async function loadOlderThreads(repositoryId: string, archived: boolean, enabled: Provider[], provider: Provider, cursor: string | null | undefined): Promise<ThreadList> {
  const key = listKey(repositoryId, archived, enabled);
  const initial = lists.get(key);
  if (!enabled.includes(provider) || !cursor || initial?.cursors[provider] !== cursor) return initial ?? emptyList();
  const requestKey = `${key}:${provider}`;
  const pending = olderInflight.get(requestKey);
  if (pending?.cursor === cursor) return pending.work;
  const work = threadListRequest(provider, repositoryId, archived, cursor).then(page => {
    const current = lists.get(key);
    if (!current || current.cursors[provider] !== cursor || olderInflight.get(requestKey)?.work !== work)
      return current ?? emptyList();
    const knownKeys = new Set(current.threads.map(thread => thread.key));
    const extra = page.data.map(thread => settleThread({ ...thread, provider, key: `${provider}:${thread.id}` }))
      .filter(thread => !knownKeys.has(thread.key));
    const next = { ...current, threads: ordered([...current.threads, ...extra]), cursors: { ...current.cursors, [provider]: page.nextCursor } };
    publishList(key, next);
    return next;
  }, error => {
    const current = lists.get(key);
    if (current?.cursors[provider] === cursor && olderInflight.get(requestKey)?.work === work) throw error;
    return current ?? emptyList();
  });
  olderInflight.set(requestKey, { cursor, work });
  try { return await work; } finally {
    if (olderInflight.get(requestKey)?.work === work) olderInflight.delete(requestKey);
    trimLists();
  }
}

export async function warmRepository(repositoryId: string, enabled: Provider[], archived = false) {
  if (!enabled.length) return;
  const list = await refreshThreadList(repositoryId, archived, enabled);
  for (const thread of list.threads.slice(0, 8)) await refreshMessages(repositoryId, thread);
}
