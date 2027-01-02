import ts from 'typescript';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const dir=await mkdtemp(join(tmpdir(),'cerberus-workflow-'));
try{
 for(const name of ['mailboxPath','feedbackFolderPaths','feedbackFolders','automationInputs','scriptRuntime','emailPrecedence','architectureWorkflow','automationDefinition','handoffNames','planAutomation','automationConfig','automationTopology','focusedAutomationGraph','automationGraphRouting','automationGraphOrdering','automationGraphStrokes','automationGraph','automationGraphCache']){
 let source=await readFile(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8');
 if(name==='feedbackFolders')source=source.replace(/^import .* from '\.\/feedback';/m,'const feedback=undefined;');
 source=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '\.\/(automationInputs|planAutomation|scriptRuntime|emailPrecedence|automationDefinition|handoffNames|mailboxPath|feedbackFolders|feedbackFolderPaths|focusedAutomationGraph|automationGraphRouting|automationGraphOrdering|automationGraphStrokes|automationGraph|automationTopology)'/g,"from './$1.mjs'");
 await writeFile(join(dir,`${name}.mjs`),source);
 }
 const {exportAutomationDefinitions:exported,parseWorkflowProposal:parse,workflowDiff,automationConfigurationRevision,mergeValidatedAutomationRuntime,prepareSubmittedWorkflowUpdate}=await import(pathToFileURL(join(dir,'automationConfig.mjs')));
 const profile={id:'a1',provider:'codex',label:'Account'};
 const job={id:'existing',title:'Existing',kind:'notification',provider:'codex',prompt:'Reminder',enabled:true,repositoryId:'p1',repositoryIds:['p1'],conditions:['manual'],trigger:'manual',threadId:'',minutes:60,nextAt:9,editor:'vscode',target:'new',ciSince:123,feedbackSince:456,lastResult:'private runtime output',profile,route:'identity',accountsByRepository:{p1:{profile,route:'identity'}}};
 const current={schemaVersion:1,revision:'r1',automations:exported([job]).map(row=>Object.fromEntries(Object.keys(row).sort().map(k=>[k,row[k]])))};
 const run=rows=>parse(JSON.stringify({...current,automations:rows}),current,[job],['p1'],[profile]);
 assert.equal(runUnchanged(),job);
 function runUnchanged(){return run(current.automations)[0];}
 const rows=structuredClone(current.automations);rows[0].title='Changed';
 let result=run(rows);assert.equal(result[0].ciSince,123);assert.equal(result[0].feedbackSince,456);assert.equal(result[0].route,'identity');assert.deepEqual(result[0].accountsByRepository,job.accountsByRepository);assert.equal(result[0].lastResult,job.lastResult);
 assert(!JSON.stringify(current).includes('private runtime output'));assert(!('accountsByRepository' in current.automations[0]));
 assert.equal(workflowDiff([job],result).changed.length,1);
 assert.equal(run([]).length,0);
 const added={id:'new',title:'New',kind:'shell',provider:'codex',prompt:'echo test',enabled:false,repositoryIds:['p1'],conditions:['manual'],scriptRuntime:{preset:'bash'}};
 assert.equal(run([...rows,added])[1].enabled,false);
 const bad=change=>{const a=structuredClone(rows);change(a);assert.throws(()=>run(a));};
 bad(a=>a.push(a[0]));bad(a=>a[0].retryCiInfrastructure=true);bad(a=>a[0].kind='unknown');bad(a=>a[0].enabled='false');bad(a=>a[0].repositoryIds=['unknown']);bad(a=>a[0].conditions=['manual','commit']);bad(a=>a[0].conditionSets=[['commit','ciFail']]);bad(a=>a[0].conditionSets=[['manual'],['commit']]);bad(a=>a[0].conditions=[]);bad(a=>a[0].minutes=0);bad(a=>a[0].accountsByRepository={});bad(a=>a[0].accountId='unknown');bad(a=>a[0].scriptRuntime={preset:'custom'});bad(a=>a[0].manualInputs=[{name:'x',type:'choice',options:['a','a']}]);bad(a=>a[0].handoffName='../escape');bad(a=>a[0].emitsHandoffs=['../escape']);bad(a=>a[0].commitBranch='bad..branch');
 const app={...added,id:'app-correction',kind:'prompt',scope:'app',approval:'required',
   repositoryIds:[],conditions:['automationFailed'],scriptRuntime:undefined};
 const [savedApp]=run([app]);
 assert.equal(savedApp.scope,'app');assert.equal(savedApp.trigger,'automationFailed');
 assert.deepEqual(exported([savedApp])[0].repositoryIds,[]);
 assert.throws(()=>run([{...app,repositoryIds:['p1']}]),/app workflows do not select projects/);
 assert.throws(()=>run([{...app,approval:'unattended'}]),/enable unattended mode in the automation editor/);
 assert.throws(()=>run([{...app,scope:'project',approval:undefined,repositoryIds:['p1']}]),/trigger for the workflow scope/);
 const legacyOutputJob={...job,kind:'shell',emitsHandoffs:['(Review)']};
 const legacyOutputDoc={...current,automations:exported([legacyOutputJob])};
 const declared={kind:'commit'};
 const agentRow={...current.automations[0],kind:'prompt',conditions:['commit'],conditionSets:undefined,repositoryIds:['p1'],scope:undefined};
 const parseAgent=changes=>parse(JSON.stringify({...current,automations:[{...agentRow,...changes}]}),current,[job],['p1'],[profile]);
 const [persistentAgent]=parseAgent({reuseSession:true,followUpPrompt:'Next event'});
 assert.equal(persistentAgent.followUpPrompt,'Next event');
 assert.equal(exported([persistentAgent])[0].followUpPrompt,'Next event','export keeps the follow-up prompt');
 assert.equal(parseAgent({reuseSession:true})[0].followUpPrompt,undefined);
 for(const changes of [{followUpPrompt:'Next event'},{reuseSession:true,followUpPrompt:' '},{reuseSession:true,followUpPrompt:1},{kind:'shell',reuseSession:true,followUpPrompt:'Next event'}])
   assert.throws(()=>parseAgent(changes),/followUpPrompt/);
 const appAgent={scope:'app',conditions:['automationFailed'],repositoryIds:[],mode:'edit',commitBranch:undefined,includeFutureRepositories:undefined,runtimeTarget:undefined};
 assert.equal(parseAgent({...appAgent,reuseSession:true,followUpPrompt:'Next failure'})[0].followUpPrompt,'Next failure','App agents can keep a conversation');
 const persistentGuide=await readFile(new URL('../docs/persistent-agents.md',import.meta.url),'utf8');
 const guideFence=persistentGuide.match(/```json\r?\n([\s\S]*?)```/);
 assert(guideFence,'the persistent agent guide has a JSON example');
 const guideExample=JSON.parse(guideFence[1]);
 const [guided]=run([{...guideExample,repositoryIds:['p1']}]);
 assert(guided.reuseSession&&guided.followUpPrompt&&!guided.enabled,'the persistent agent guide has a valid, disabled example');
 const version2={...legacyOutputDoc,schemaVersion:2,automations:[{...legacyOutputDoc.automations[0],declaredOutputs:[declared]}]};
 const parseOutputs=(doc,prior=legacyOutputDoc,jobs=[legacyOutputJob])=>parse(JSON.stringify(doc),prior,jobs,['p1'],[profile]);
 const [withOutput]=parseOutputs(version2);
 assert.deepEqual(withOutput.emitsHandoffs,['(Review)']);
 assert.deepEqual(exported([withOutput]),version2.automations);
 assert.throws(()=>parseOutputs({...version2,schemaVersion:1}),/schemaVersion 2/);
 assert.throws(()=>parseOutputs(legacyOutputDoc,version2,[withOutput]),/schemaVersion 2/);
 assert.throws(()=>parseOutputs({...version2,revision:'stale'},version2,[withOutput]),/revision/);
 for(const value of [null,{},[declared,declared],[{kind:'email'}],[{kind:'commit',branch:'main'}]]){
   assert.throws(()=>parseOutputs({...version2,automations:[{...version2.automations[0],declaredOutputs:value}]}),/declaredOutputs/);
 }
 assert.equal(parseOutputs({...legacyOutputDoc,schemaVersion:2},version2,[withOutput])[0].declaredOutputs,undefined);
 assert.equal(parseOutputs({...version2,automations:[{...version2.automations[0],declaredOutputs:[]}]},version2,[withOutput])[0].declaredOutputs,undefined);
 const request=(schemaVersion,before,after)=>JSON.stringify({schemaVersion,id:'output-fixture',apply:true,changes:[{id:before.id,before,after}]});
 const patch=prepareSubmittedWorkflowUpdate(request(2,legacyOutputDoc.automations[0],version2.automations[0]),[legacyOutputJob]);
 assert.deepEqual(parse(patch.proposal,patch.current,[legacyOutputJob],['p1'],[profile])[0].declaredOutputs,[declared]);
 assert.throws(()=>prepareSubmittedWorkflowUpdate(request(1,version2.automations[0],legacyOutputDoc.automations[0]),[withOutput]),/schemaVersion 2/);
 assert.throws(()=>prepareSubmittedWorkflowUpdate(request(1,legacyOutputDoc.automations[0],{...legacyOutputDoc.automations[0],title:'Old client edit'}),[withOutput]),/schemaVersion 2/);
 assert.throws(()=>prepareSubmittedWorkflowUpdate(request(2,legacyOutputDoc.automations[0],{...legacyOutputDoc.automations[0],title:'Stale patch'}),[withOutput]),/changed since/);
 const remove=prepareSubmittedWorkflowUpdate(request(2,version2.automations[0],legacyOutputDoc.automations[0]),[withOutput]);
 assert.equal(parse(remove.proposal,remove.current,[withOutput],['p1'],[profile])[0].declaredOutputs,undefined);
 const other={...job,id:'unrelated'};
 const [untouched]=exported([other]);
 const unrelated=prepareSubmittedWorkflowUpdate(request(1,untouched,{...untouched,title:'Edited by version 1'}),[withOutput,other]);
 assert.deepEqual(parse(unrelated.proposal,unrelated.current,[withOutput,other],['p1'],[profile])[0].declaredOutputs,[declared]);
 const rules=await import(pathToFileURL(join(dir,'automationDefinition.mjs')));
 const {handoffPairWarnings}=await import(pathToFileURL(join(dir,'handoffNames.mjs')));
 for(const [kind,outputs] of [
   ['shell',['review','review']],['shell',['review','(Review)']],
   ['shell',['review-done','review_done']],['shell',['input']],['notification',['(review)']],
 ]){
   assert(rules.handoffOutputsError(kind,outputs));
   assert.throws(()=>run([{...rows[0],kind,emitsHandoffs:outputs}]),/handoff/);
   const legacy={...job,kind,emitsHandoffs:outputs};
   const legacyDoc={...current,automations:exported([legacy])};
   assert.equal(parse(JSON.stringify(legacyDoc),legacyDoc,[legacy],[],[profile])[0],legacy);
   const renamed={...legacyDoc,automations:[{...legacyDoc.automations[0],title:'Renamed'}]};
   assert.deepEqual(parse(JSON.stringify(renamed),legacyDoc,[legacy],[],[profile])[0].emitsHandoffs,outputs);
 }
 const legacySets={...job,conditionSets:[['manual'],['commit']]};
 const legacySetsDoc={...current,automations:exported([legacySets])};
 const renamedSets={...legacySetsDoc,automations:[{...legacySetsDoc.automations[0],title:'Renamed sets'}]};
 assert.deepEqual(parse(JSON.stringify(renamedSets),legacySetsDoc,[legacySets],['p1'],[profile])[0].conditionSets,legacySets.conditionSets);
 const {deriveAutomationTopology}=await import(pathToFileURL(join(dir,'automationTopology.mjs')));
 const projects=[{id:'p1',localPath:'/one'},{id:'p2',localPath:'/two'},{id:'offline',localPath:'/old',localPresent:false}];
 const nativeDefinition={...added,id:'delivery',title:'Native delivery',kind:'git',gitAction:'deliver',prompt:'Deliver exact Review approval',conditions:['handoff'],handoffName:'publish',deliveryMerge:true,scriptRuntime:undefined,emitsHandoffs:['(delivery-fallback)','(release-ready)']};
 const releaseConsumer={...added,id:'release-consumer',title:'Release consumer',conditions:['handoff'],handoffName:'release-ready',handoffVariables:['release','releaseReady']};
 const nativeDoc={...current,schemaVersion:4,automations:[nativeDefinition,releaseConsumer]};
 const parseNative=rows=>parse(JSON.stringify({...nativeDoc,automations:rows}),current,[job],['p1'],[profile]);
 for(const emitsHandoffs of [undefined,[],['(release-ready)'],['delivery-fallback']]){
   assert.throws(()=>parseNative([{...nativeDefinition,emitsHandoffs},releaseConsumer]),/conditional delivery-fallback/);
 }
 assert.throws(()=>parseNative([nativeDefinition]),/release-ready subscriber/);
 const migrationExample=JSON.parse(await readFile(new URL('../docs/automation-prompts/native-delivery.example.json',import.meta.url),'utf8'));
 const migrationRows=migrationExample.automations.map(row=>({...row,repositoryIds:['p1']}));
 assert.equal(parseNative(migrationRows).length,5);

 assert.throws(()=>parseNative([{...nativeDefinition,enabled:true},{...releaseConsumer,enabled:false}]),/release-ready subscriber/);
 assert.throws(()=>parseNative([nativeDefinition,{...releaseConsumer,handoffVariables:['releaseReady']}]),/release-ready subscriber/);
 const [native]=parse(JSON.stringify(nativeDoc),current,[job],['p1'],[profile]);
 assert.equal(native.gitAction,'deliver');assert.equal(native.deliveryMerge,true);
 assert.throws(()=>parse(JSON.stringify({...nativeDoc,schemaVersion:3}),current,[job],['p1'],[profile]),/schemaVersion 4/);
 assert.throws(()=>parse(JSON.stringify({...nativeDoc,automations:[{...nativeDefinition,handoffName:'review'},releaseConsumer]}),current,[job],['p1'],[profile]),/publish or integrate/);
 const nativeMail={...rows[0],id:'native-mail',conditions:['feedback'],requiresMailbox:true,nativeMailMove:true,feedbackPath:['\0mailbox','Queue'],declaredOutputs:[{kind:'mail-move',destination:['\0mailbox','Processed']}]};
 const guardRole={...rows[0],id:'guard-role',kind:'prompt',conditions:['feedback'],requiresMailbox:true,emailRole:'guard',feedbackPath:['\0mailbox','INBOX']};
 const parseMail=(automations,schemaVersion=5)=>parse(JSON.stringify({...current,schemaVersion,automations}),current,[job],['p1'],[profile]);
 const mailExample=JSON.parse(await readFile(new URL('../docs/automation-prompts/email/workflow-v5.example.json',import.meta.url),'utf8'));
 assert.equal(parseMail(mailExample.automations).length,2);
 assert.equal(parseMail([{...nativeMail,emailState:'unread'}])[0].emailState,'unread');
 assert.throws(()=>parseMail([{...nativeMail,emailState:'unknown'}]),/Invalid email state/);
 assert.equal(parseMail([nativeMail])[0].nativeMailMove,true);
 assert.equal(parseMail([guardRole])[0].emailRole,'guard');
 assert.throws(()=>parseMail([{...guardRole,emailRole:'expense'}]),/screened queue outside Inbox/);
 assert.equal(parseMail([{...guardRole,emailRole:'expense',feedbackPath:['\0mailbox','Folders','Expense']}])[0].emailRole,'expense');
 assert.throws(()=>parseMail([guardRole],4),/schemaVersion 5/);
 assert.throws(()=>parseMail([{...nativeMail,emailRecipient:'claim@example.test'}]),/without recipient filtering/);
 assert.throws(()=>parseMail([{...nativeMail,declaredOutputs:[{kind:'mail-move',destination:nativeMail.feedbackPath}]}]),/distinct destination/);
 assert.throws(()=>parseMail([{...guardRole,kind:'shell'}]),/Email roles require/);
 const fallback={...job,id:'fallback',trigger:'handoff',conditions:['handoff'],handoffName:'delivery-fallback'};
 const review={...job,id:'native-review',trigger:'commit',conditions:['commit']};
 const nativeGraph=deriveAutomationTopology([{...native,enabled:true},fallback,review],projects,'p1',new Map());
 assert.equal(nativeGraph.nodes.find(node=>node.id==='delivery').automationType,'delivery');
 assert(nativeGraph.edges.some(edge=>edge.from==='delivery'&&edge.to==='fallback'));
 assert(nativeGraph.edges.some(edge=>edge.from==='delivery'&&edge.to==='native-review'&&edge.trigger==='commit'));
 const source={...job,kind:'prompt',title:'Source',trigger:'commit',conditions:['commit'],architectureReview:true,architectureProjectIds:['p1'],includeFutureRepositories:true,emitsHandoffs:['(publish)','integrate','(fan)']};
 const reviewed={...job,id:'reviewed',trigger:'handoff',conditions:undefined,conditionSets:[['handoff','idleTime'],['handoff','push']],handoffName:'architecture-reviewed',enabled:false,includeFutureRepositories:true,emitsHandoffs:['return']};
 const flagged={...reviewed,id:'flagged',handoffVariables:['approved'],emitsHandoffs:[]};
 const legacy={...job,id:'legacy',repositoryIds:undefined,trigger:'handoff',conditions:undefined,handoffName:'fan',emitsHandoffs:['return']};
 const manual={...job,id:'manual',repositoryId:'p2',repositoryIds:['p2']};
 const cycle={...job,id:'cycle',trigger:'handoff',conditions:undefined,handoffName:'return',emitsHandoffs:['fan']};
 const definitions=[source,reviewed,flagged,legacy,manual,cycle];
 const graph=(id,facts=new Map())=>deriveAutomationTopology(definitions,projects,id,facts);
 const first=graph('p1',new Map([['manual','eligible']]));
 assert.equal(first.edges.filter(edge=>edge.to==='reviewed').length,2,'One generated handoff can match multiple condition sets');
 assert(first.edges.filter(edge=>edge.to==='reviewed').every(edge=>edge.output.generated==='reviewed'&&edge.output.conditional));
 assert(!first.edges.some(edge=>edge.to==='flagged'),'Generated review payload cannot supply flags');
 assert(!first.nodes.find(node=>node.id==='reviewed').enabled);
 assert(first.nodes.find(node=>node.id==='manual').eligibility==='eligible');
 assert.equal(graph('p1').nodes.find(node=>node.id==='manual').eligibility,'pending');
 assert(!graph('p1',new Map([['manual','ineligible']])).nodes.some(node=>node.id==='manual'));
 assert(first.edges.some(edge=>edge.from==='legacy'&&edge.to==='cycle')&&first.edges.some(edge=>edge.from==='cycle'&&edge.to==='legacy'));
 assert(first.nodes[0].outputs.some(output=>output.name==='publish'&&!output.matched));
 assert(!graph('p2').edges.length&&!graph('p2').nodes.some(node=>node.id==='legacy'));
 assert(!graph('offline').nodes.some(node=>node.id===source.id));
 assert.deepEqual(graph(undefined),{nodes:[],edges:[]});
 const filtered={...legacy,handoffVariables:['ready'],conditionSets:[['handoff','feedback']],commitBranch:'main',feedbackPath:['Inbox'],emailRecipient:'jobs@example.test'};
 const filterGraph=deriveAutomationTopology([source,filtered],projects,'p1',new Map());
 const constrained=filterGraph.edges.find(edge=>edge.to===filtered.id);
 assert.equal(constrained.compatibility,'uncertain');
 assert.deepEqual(constrained.input.conditions,['handoff','feedback']);
 assert.deepEqual(constrained.filters.feedbackPath,['Inbox']);
 assert.equal(constrained.filters.commitBranch,undefined);
 const reviewOr={...legacy,commitContent:'ordinary',commitBranch:'main',conditionSets:[['handoff'],['commit']]};
 const reviewAnd={...reviewOr,id:'review-and',conditionSets:[['handoff','commit']]};
 const emailOr={...filtered,id:'email-or',conditionSets:[['handoff'],['feedback']]};
 const emailSource={...source,id:'guard',conditionSets:[['feedback']],emitsHandoffs:['(triage)']};
 const emailConsumer={...legacy,id:'triage',requiresMailbox:true,handoffName:'triage',includeFutureRepositories:true};
 const ungatedConsumer={...emailConsumer,id:'ungated',requiresMailbox:false};
 const gatedConsumer={...legacy,id:'mail-consumer',requiresMailbox:true};
 for(const [id,state] of [['p1','available'],['p2','unavailable'],['p1','failed'],['p1','checking']]){
   const graph=deriveAutomationTopology([source,reviewOr,reviewAnd,emailOr,emailSource,emailConsumer,ungatedConsumer,gatedConsumer],projects,id,new Map(),state);
   const edgeTo=id=>graph.edges.find(edge=>edge.to===id);
   assert.equal(edgeTo('triage').mailbox,state);
   assert.equal(edgeTo('ungated').mailbox,state,'Producer mailbox requirement must gate the route');
   if(id==='p1'){
     assert.equal(edgeTo('mail-consumer').mailbox,state,'Consumer mailbox requirement must gate the route');
     assert.equal(edgeTo(reviewOr.id).mailbox,undefined,'Unrelated handoff must stay available');
     assert.equal(edgeTo(reviewOr.id).filters.commitContent,undefined);
     assert.equal(edgeTo(reviewOr.id).filters.commitBranch,'main');
     assert.equal(edgeTo(reviewAnd.id).filters.commitContent,'ordinary');
     assert.equal(edgeTo(emailOr.id).filters.feedbackPath,undefined);
     assert.equal(edgeTo(emailOr.id).filters.emailRecipient,undefined);
   }
 }
 const reversed={...reviewed,conditionSets:[...reviewed.conditionSets].reverse()};
 const reordered=deriveAutomationTopology([source,reversed],projects,'p1',new Map());
 assert.deepEqual(reordered.edges.map(edge=>edge.id).sort(),first.edges.filter(edge=>edge.to==='reviewed').map(edge=>edge.id).sort());
 assert.deepEqual(first.edges.map(edge=>edge.id),graph('p1').edges.map(edge=>edge.id));
 const ciFix={...source,id:'ci-fix',title:'CI fix',trigger:'ciFail',conditions:['ciFail'],declaredOutputs:[declared],emitsHandoffs:[]};
 const architectReview={...reviewOr,id:'architect-review',commitContent:'architecture',conditionSets:[['commit','push']]};
 const plainReview={...reviewOr,conditionSets:[['handoff'],['commit'],['commit','idleTime']]};
 const outside={...architectReview,id:'outside',repositoryId:'p2',repositoryIds:['p2']};
 const targets=[plainReview,architectReview,outside,source,reviewed];
 const withoutCommit=deriveAutomationTopology(targets,projects,'p1',new Map());
 const withCommit=deriveAutomationTopology([ciFix,...targets],projects,'p1',new Map());
 const commitEdges=withCommit.edges.filter(edge=>edge.from===ciFix.id);
 assert.equal(commitEdges.length,4);
 assert(commitEdges.every(edge=>edge.trigger==='commit'&&edge.compatibility==='uncertain'&&edge.to!==outside.id));
 assert.equal(commitEdges.filter(edge=>edge.to===plainReview.id).length,2);
 assert.equal(commitEdges.find(edge=>edge.to===architectReview.id).filters.commitContent,'architecture');
 assert.equal(commitEdges.find(edge=>edge.to===plainReview.id).filters.commitBranch,'main');
 assert.deepEqual(withCommit.edges.filter(edge=>edge.trigger==='handoff').map(edge=>edge.id),withoutCommit.edges.map(edge=>edge.id));
 assert.equal(deriveAutomationTopology([ciFix],projects,'p1',new Map()).nodes[0].outputs[0].matched,false);
 assert.equal(deriveAutomationTopology([{...ciFix,declaredOutputs:undefined},...targets],projects,'p1',new Map()).edges.some(edge=>edge.trigger==='commit'),false);
 const gatedReview={...architectReview,architectureProducerId:'project-architect'};
 const gatedRepair={...gatedReview,id:'gated-repair',commitContent:'architectureInvalid'};
 const architect={...ciFix,id:'project-architect'};
 const repair={...ciFix,id:'repair',reuseSession:true,sessionGroup:architect.id};
 const ungrouped={...repair,id:'no-session-reuse',reuseSession:false};
 const provenance=deriveAutomationTopology([ciFix,architect,repair,ungrouped,gatedReview,gatedRepair,plainReview],projects,'p1',new Map());
 for(const target of [gatedReview,gatedRepair]){
   const edges=provenance.edges.filter(edge=>edge.to===target.id);
   assert.deepEqual(edges.map(edge=>edge.from),[architect.id,repair.id]);
   assert(edges.every(edge=>edge.filters.architectureProducerId===architect.id&&edge.compatibility==='uncertain'));
 }
 assert(provenance.edges.some(edge=>edge.from===ciFix.id&&edge.to===plainReview.id));
 const mail=(...parts)=>({kind:'mail-move',destination:['\0mailbox',...parts]});
 const mailDoc={...version2,schemaVersion:3,automations:[{...version2.automations[0],declaredOutputs:[declared,mail('INBOX'),mail('INBOX','Support')]}]};
 const [withMail]=parseOutputs(mailDoc);
 assert.deepEqual(exported([withMail]),mailDoc.automations);
 assert.throws(()=>parseOutputs({...mailDoc,schemaVersion:2}),/schemaVersion 3/);
 assert.throws(()=>parseOutputs(version2,mailDoc,[withMail]),/schemaVersion 3/);
 for(const rejected of [[mail('INBOX'),mail('INBOX')],[mail()],[mail('bad\rname')],[{kind:'mail-move',destination:['legacy']}],[{...mail('INBOX'),recipient:'fixture@example.test'}]]){
   assert.throws(()=>parseOutputs({...mailDoc,automations:[{...mailDoc.automations[0],declaredOutputs:rejected}]}),/declaredOutputs/);
 }
 assert.throws(()=>prepareSubmittedWorkflowUpdate(request(2,mailDoc.automations[0],version2.automations[0]),[withMail]),/schemaVersion 3/);
 const mailPatch=prepareSubmittedWorkflowUpdate(request(3,version2.automations[0],mailDoc.automations[0]),[withOutput]);
 assert.deepEqual(parse(mailPatch.proposal,mailPatch.current,[withOutput],['p1'],[profile])[0].declaredOutputs,[declared,mail('INBOX'),mail('INBOX','Support')]);
 const unrelatedV2=prepareSubmittedWorkflowUpdate(request(2,untouched,{...untouched,title:'Version 2 edit'}),[withMail,other]);
 assert.deepEqual(parse(unrelatedV2.proposal,unrelatedV2.current,[withMail,other],['p1'],[profile])[0].declaredOutputs,withMail.declaredOutputs);

 const mover={...ciFix,id:'mover',declaredOutputs:[mail('INBOX'),mail('INBOX','Support'),mail('Missing')]};
 const inboxGuard={...job,id:'guard-mail',title:'Inbox guard',trigger:'feedback',conditions:['feedback'],emailPriority:2,feedbackPath:mail('INBOX').destination};
 const expenseRule={...inboxGuard,id:'expense-mail',title:'Expense',emailPriority:1,emailRecipient:'expense@example.test'};
 const legacyRelative={...inboxGuard,id:'support-mail',title:'Support',feedbackPath:['Support']};
 const legacyAbsolute={...legacyRelative,id:'absolute-mail',feedbackPath:undefined,feedbackFolder:'INBOX.Support'};
 const scopedOut={...expenseRule,id:'outside-mail',repositoryIds:['p2']};
 const pathFacts={config:{enabled:true,inbox:'INBOX'},nodes:['INBOX','INBOX.Support'].map(path=>({path,delimiter:'.',selectable:true}))};
 const mailGraph=(expense=expenseRule,mailbox='available',folders=pathFacts)=>deriveAutomationTopology(
   [mover,inboxGuard,expense,legacyRelative,legacyAbsolute,scopedOut],projects,'p1',new Map(),mailbox,folders);
 const mailRoutes=mailGraph();
 assert.deepEqual(mailRoutes.edges.map(edge=>edge.to),['guard-mail','expense-mail','support-mail','absolute-mail']);
 assert.equal(mailRoutes.edges[0].precedence[0].recipient,expenseRule.emailRecipient);
 assert.equal(mailRoutes.edges[0].precedence[0].phase,'poll');
 assert(mailRoutes.edges.every(edge=>edge.folderMatch==='matched'&&edge.compatibility==='uncertain'));
 assert.equal(mailRoutes.nodes.find(node=>node.id===mover.id).outputs[2].folderMatch,'missing');
 assert.equal(mailGraph({...expenseRule,enabled:false}).edges[0].precedence.length,0);
 assert.equal(mailGraph(expenseRule,'unavailable').edges[0].precedence.length,0);
 const compositeMail=mailGraph({...expenseRule,conditionSets:[['feedback','idleTime']]});
 assert.equal(compositeMail.edges[0].precedence[0].phase,'dispatch');
 const pendingMail=mailGraph(expenseRule,'available',null);
 assert(pendingMail.edges.every(edge=>edge.folderMatch==='unresolved'&&!edge.precedence.length));
 const {layoutAutomationGraph,layoutConnectedAutomationGraph,nearestGraphEndpoint}=await import(pathToFileURL(join(dir,'focusedAutomationGraph.mjs')));
 const layoutNodes=ids=>ids.map(id=>({id,title:id,enabled:true,externalTrigger:false,outputs:[]}));
 const edge=(from,to,conditional=false,compatibility='compatible')=>({
   id:from+'→'+to,from,to,trigger:'handoff',output:{conditional},input:{conditions:['handoff'],flags:[]},filters:{},compatibility,
 });
 const rankedNodes=layoutNodes(['a','b','c','d','e','f']);
 const rankedEdges=[edge('a','b'),edge('b','c'),edge('d','c'),edge('e','b'),edge('b','f')];
 const ranked=layoutAutomationGraph(rankedNodes,rankedEdges);
 const row=id=>ranked.positions.get(id).y;
 assert.equal(row('a'),row('e'));
 assert(row('a')<row('d') && row('d')<row('b') && row('b')<row('c'));
 assert.equal(row('c'),row('f'));
 assert.deepEqual(layoutAutomationGraph([...rankedNodes].reverse(),[...rankedEdges].reverse()),ranked);
 const fanOutLayout=layoutAutomationGraph(layoutNodes(['source','short','long','leaf']),
   [edge('source','short'),edge('source','long'),edge('long','leaf')]);
 assert.equal(fanOutLayout.positions.get('short').y,fanOutLayout.positions.get('long').y);
 assert(fanOutLayout.positions.get('long').y<fanOutLayout.positions.get('leaf').y);
 const projectNodes=[...rankedNodes,...layoutNodes(['isolated','unrelated-a','unrelated-b'])];
 const projectEdges=[...rankedEdges,edge('unrelated-a','unrelated-b')];
 for(const {id} of rankedNodes) assert.deepEqual(layoutConnectedAutomationGraph(projectNodes,projectEdges,id),ranked);
 assert.deepEqual(layoutConnectedAutomationGraph(projectNodes,projectEdges,'isolated').nodes.map(node=>node.id),['isolated']);
 assert.equal(layoutConnectedAutomationGraph(projectNodes,projectEdges,'outside').nodes.length,0);
 const orderedLayout=layoutAutomationGraph(layoutNodes(['a','b','c','d','isolated']),
   [edge('a','b'),edge('b','c'),edge('b','d'),edge('c','a',true)]);
 assert.deepEqual(orderedLayout.nodes.map(node=>node.id),['a','b','c','d','isolated']);
 assert(orderedLayout.positions.get('a').y<orderedLayout.positions.get('b').y);
 assert(orderedLayout.positions.get('b').y<orderedLayout.positions.get('c').y);
 assert.equal(orderedLayout.loops.size,0);
 const horizontal=layoutAutomationGraph(layoutNodes(['a','b','c']),
   [edge('b','a',false,'uncertain'),edge('a','b',true),edge('a','c',true),edge('c','a',true)]);
 assert.equal(new Set([...horizontal.positions.values()].map(point=>point.y)).size,1);
 const cycleNodes=layoutNodes(['a-return','b-next','z-entry']);
 cycleNodes[2].externalTrigger=true;
 const cycleEdges=[edge('z-entry','b-next',true),edge('b-next','a-return',true),edge('a-return','z-entry',true)];
 const rankedCycle=layoutConnectedAutomationGraph(cycleNodes,cycleEdges,'a-return');
 assert(rankedCycle.positions.get('z-entry').y<rankedCycle.positions.get('b-next').y);
 assert(rankedCycle.positions.get('b-next').y<rankedCycle.positions.get('a-return').y);
 assert.equal(rankedCycle.edges.length,3,'Feedback edge must remain visible');
 assert.deepEqual(layoutConnectedAutomationGraph([...cycleNodes].reverse(),[...cycleEdges].reverse(),'z-entry'),rankedCycle);
 const multiEntry=[...cycleNodes,{...cycleNodes[2],id:'short-entry'}];
 const multiEntryLayout=layoutAutomationGraph(multiEntry,[...cycleEdges,edge('a-return','short-entry',true),edge('short-entry','a-return',true)]);
 assert(multiEntryLayout.positions.get('short-entry').y<multiEntryLayout.positions.get('b-next').y);
 const anomaly=layoutAutomationGraph(layoutNodes(['a','b','c']),[edge('a','b'),edge('b','a'),edge('b','c'),edge('a','a')]);
 assert.deepEqual([...anomaly.loops].sort(),['a→a','a→b','b→a']);
 assert(layoutAutomationGraph(layoutNodes(['solo','other']),[]).positions.has('solo'));
 assert.equal(nearestGraphEndpoint({x:5,y:0},{x:0,y:0},{x:10,y:0}),'output');
 assert.equal(nearestGraphEndpoint({x:6,y:0},{x:0,y:0},{x:10,y:0}),'trigger');
 const {compareRouting,routeAutomationGraph}=await import(pathToFileURL(join(dir,'automationGraphRouting.mjs')));
 const {routeAutomationChain}=await import(pathToFileURL(join(dir,'automationGraph.mjs')));
 const ports=new Map([['top',{x:140,y:84}],['bottom',{x:140,y:224}],['right',{x:364,y:84}]]);
 const routed=routeAutomationGraph(ports,504,364,[
   {id:'down',from:'top',to:'bottom'},{id:'up',from:'bottom',to:'top'},
   {id:'lateral',from:'right',to:'top'},{id:'fanin',from:'right',to:'bottom'},
 ]);
 assert.equal(routed.size,4);
 assert.deepEqual(routed.get('down').source,{x:140,y:112});
 assert.deepEqual(routed.get('down').target,{x:140,y:196});
 assert.deepEqual(routed.get('fanin').target,routed.get('down').target,'Incoming arrows must reach the same port');
 assert.deepEqual(routed.get('fanin').points.at(-2),routed.get('down').points.at(-2),'Incoming arrows share the final segment');
 assert.equal(routed.get('up').source.y,224);
 assert.equal(routed.get('lateral').target.y,84);
 const loopRouteMap=routeAutomationGraph(ports,504,364,[{id:'loop',from:'right',to:'right'}]);
 const loopRoute=loopRouteMap.get('loop');
 assert.notDeepEqual(loopRoute.source,loopRoute.target);
 assert(loopRoute.path.includes(' Q '),'Turns must be rounded');
 const verifyGrid=(positions, routes)=>{
   for(const route of routes.values()){
     for(const [i,point] of route.points.entries()){
       assert(point.x%28===0&&point.y%28===0,'Route points must lie on the grid');
       if(i){
         const prior=route.points[i-1];
         assert.equal(Math.abs(prior.x-point.x)+Math.abs(prior.y-point.y),28);
       }
       for(const center of positions.values()) assert(!(Math.abs(center.x-point.x)<56&&Math.abs(center.y-point.y)<28),'Arrow overlaps a node');
     }
   }
 };
 verifyGrid(ports,routed);
 const crossingNodes=new Map([['left',{x:84,y:420}],['right',{x:1484,y:420}],['top',{x:784,y:84}],['bottom',{x:784,y:840}]]);
 const crossings=routeAutomationGraph(crossingNodes,1568,924,[
   {id:'vertical',from:'top',to:'bottom'},{id:'horizontal',from:'left',to:'right'},
 ]);
 assert.equal(crossings.get('vertical').visiblePath.split(' M ').length,2,'Vertical stroke needs a gap at the crossing');
 assert.equal(crossings.get('horizontal').visiblePath,crossings.get('horizontal').path);
 verifyGrid(crossingNodes,crossings);
 const {graphStrokeGeometry,graphStrokePath}=await import(pathToFileURL(join(dir,'automationGraphStrokes.mjs')));
 const mixedConnections=[{id:'solid',from:'top',to:'bottom'},{id:'dashed',from:'top',to:'bottom',conditional:true}];
 const mixed=routeAutomationGraph(ports,504,364,mixedConnections);
 assert.equal(mixed.size,2);
 assert.notDeepEqual(mixed.get('solid').source,mixed.get('dashed').source,'Mixed routes must leave from different sides');
 const shared=graphStrokeGeometry(mixed,mixedConnections).segments.filter(stroke=>stroke.routeIds.length===2);
 assert(shared.length>0 && shared.every(stroke=>!stroke.conditional),'The shared track is rendered once and solid');
 const crossingStrokes=graphStrokeGeometry(crossings,[{id:'vertical'},{id:'horizontal'}]).segments;
 const gapStrokes=crossingStrokes.filter(stroke=>stroke.fromGap||stroke.toGap);
 assert.equal(gapStrokes.length,2);
 const endpoints=path=>path.match(/-?[0-9]+(?:\.[0-9]+)?/g).map(Number);
 const longCorner=[{x:0,y:0},{x:28,y:0},{x:56,y:0},{x:84,y:0},{x:112,y:0},
   {x:112,y:28},{x:112,y:56},{x:112,y:84},{x:112,y:112}];
 const bend=graphStrokeGeometry(new Map([['bend',{points:longCorner}]]),[{id:'bend'}]).bends[0];
 for(const zoom of [0.25,0.5,1,2]){
   for(const stroke of gapStrokes){
     const coordinates=endpoints(graphStrokePath(stroke,zoom));
     const cut=stroke.fromGap?Math.abs(coordinates[1]-stroke.from.y):Math.abs(coordinates[3]-stroke.to.y);
     assert(Math.abs(cut*zoom-6)<0.01,'Crossing gaps should use a fixed screen size');
   }
   const [x,y]=endpoints(graphStrokePath(bend,zoom));
   assert(Math.abs((Math.abs(x-bend.corner.x)+Math.abs(y-bend.corner.y))*zoom-9)<0.01,
     'Turns should use a fixed screen radius');
 }
 assert(crossingStrokes.some(stroke=>stroke.arrow),'Merged straight runs preserve arrowheads');
 const {refreshCachedProject}=await import(pathToFileURL(join(dir,'automationGraphCache.mjs')));
 const cacheJobs=[{...job,id:'cache-a',title:'Cache A',kind:'shell',emitsHandoffs:['cache-output']},
   {...job,id:'cache-b',title:'Cache B',kind:'prompt',trigger:'handoff',conditions:['handoff'],handoffName:'cache-output'},
   {...job,id:'cache-c',title:'Cache C',kind:'notification'}];
 const cacheInput=jobs=>[jobs,projects,'p1',new Map(cacheJobs.map(item=>[item.id,'eligible']))];
 const initialCache=refreshCachedProject(cacheInput(cacheJobs));
 const originalChain=id=>initialCache.chains.find(item=>item.chain.layout.positions.has(id));
 assert.equal(initialCache.chains.length,2);
 assert.equal(originalChain('cache-a').chain.layout.nodes.find(item=>item.id==='cache-a').automationType,'script');
 assert.equal(originalChain('cache-b').chain.layout.nodes.find(item=>item.id==='cache-b').automationType,'agent');
 assert.equal(originalChain('cache-c').chain.layout.nodes[0].automationType,'notification');
 assert.equal(refreshCachedProject(cacheInput(cacheJobs.map(item=>({...item,prompt:'Different body',nextAt:900}))),initialCache),initialCache,
   'Unvisualized edits must preserve the cache');
 const changedCache=refreshCachedProject(cacheInput(cacheJobs.map(item=>item.id==='cache-a'?{...item,title:'New title'}:item)),initialCache);
 assert.notEqual(changedCache.chains[0].chain,originalChain('cache-a').chain);
 assert.equal(changedCache.chains[1],originalChain('cache-c'),'An unrelated component stays cached');
 const liveRoot=process.argv[2];
 if(liveRoot){
   const readJson=name=>readFile(join(liveRoot,name),'utf8').then(JSON.parse);
   const liveCatalog=(await readJson('automation-config/catalog.json')).projects.map(project=>({...project,localPath:project.path}));
   const liveDefinitions=(await readJson('automation-config/current.json')).automations.map(row=>({
     ...row,trigger:row.conditionSets?.[0]?.[0]||row.conditions?.[0],repositoryId:row.repositoryIds?.[0]||'',
   }));
   const reviewedProjects=new Set(['Cerberus','Mountlet','Floating Desktop','1100','InDEx','CI']);
   const reports=[];
   for(const project of liveCatalog.filter(item=>reviewedProjects.has(item.name))){
     let mailbox='unavailable', config;
     try{config=await readJson(`feedback-mailboxes/${project.id}.json`);mailbox=config?.enabled?'available':'unavailable';}
     catch(error){if(error.code!=='ENOENT')mailbox='failed';}
     const releaseScript=liveDefinitions.find(job=>job.title==='Release'&&job.kind==='shell'&&job.trigger==='manual');
     const releaseAgent=liveDefinitions.find(job=>job.title==='Release'&&job.kind==='prompt'&&job.handoffName==='release');
     const eligibility=new Map(releaseScript?[[releaseScript.id,'eligible']]:[]);
     const live=deriveAutomationTopology(liveDefinitions,liveCatalog,project.id,eligibility,mailbox);
     const titles=new Map(live.nodes.map(node=>[node.id,node.title]));
     const route=(from,to)=>live.edges.filter(edge=>titles.get(edge.from)===from&&titles.get(edge.to)===to);
     const triage=route('Email injection guard','Email triage');
     assert(triage.length&&triage.every(edge=>edge.mailbox===mailbox));
     assert(triage.some(edge=>edge.compatibility==='uncertain'));
     const review=live.edges.filter(edge=>edge.trigger==='handoff'&&titles.get(edge.to)==='Review');
     assert(review.length&&review.every(edge=>!edge.filters.commitContent));
     assert.equal(route('Review','Architect').length,1);
     if(project.name==='Mountlet'){
       assert(route('Integrate','Publish').length&&route('Publish','Release publish').some(edge=>edge.compatibility==='uncertain'));
     }
     if(project.name==='Mountlet'||project.name==='Cerberus'){
       const reviewNode=live.nodes.find(node=>node.title==='Review');
       const cycle=layoutConnectedAutomationGraph(live.nodes,live.edges,reviewNode.id);
       const row=title=>cycle.positions.get(cycle.nodes.find(node=>node.title===title).id).y;
       assert(reviewNode.externalTrigger);
       assert(!cycle.nodes.find(node=>node.title==='Architect review').externalTrigger);
       assert(row('Review')<row('Architect'));
       for(const title of ['Integrate','Publish','Revise']) assert.equal(row(title),row('Architect'));
       assert(row('Architect')<row('Architect review'));
       const commitEvent=cycle.events.find(event=>event.targetId===reviewNode.id&&event.title.includes('Commit'));
       assert(commitEvent);
       const rank=id=>cycle.positions.get(id).y;
       assert.equal(rank(commitEvent.id),row('CI fix'));
       assert.equal(rank(releaseAgent.id),row('CI fix'));
       assert(rank(releaseScript.id)<rank(releaseAgent.id)&&rank(releaseAgent.id)<row('Review'));
       const connected=new Map();
       for(const edge of cycle.edges) connected.set(JSON.stringify([edge.from,edge.output.id,edge.to]),edge);
       const connections=[...connected.values(),...cycle.events.map(event=>({id:event.id,from:event.id,to:event.targetId}))];
       const paths=routeAutomationGraph(cycle.positions,cycle.width,cycle.height,connections);
       verifyGrid(cycle.positions,paths);
       const arranged=routeAutomationChain(live.nodes,live.edges,reviewNode.id);
       assert.equal(arranged.unrouted,0);
       assert.equal(arranged.routes.quality.overlaps,0);
       verifyGrid(arranged.layout.positions,arranged.routes);
       const usedSegments=new Map();
       for(const connection of connections){
         const points=arranged.routes.get(connection.id).points.map(({x,y})=>x+','+y);
         for(let index=1;index<points.length;index++){
           const segment=[points[index-1],points[index]].sort().join(':');
           const prefix=points.slice(0,index+1).join(':');
           const suffix=points.slice(index-1).join(':');
           const others=usedSegments.get(segment)||[];
           for(const prior of others){
             assert(prior.prefix===prefix||prior.suffix===suffix,'Arrows may share only a common prefix or suffix');
           }
           others.push({prefix,suffix});
           usedSegments.set(segment,others);
         }
       }
       const portDirections=new Map();
       for(const connection of connections){
         const path=arranged.routes.get(connection.id);
         for(const [point,direction] of [[path.source,'output'],[path.target,'input']]){
           const port=JSON.stringify(point);
           assert(!portDirections.has(port)||portDirections.get(port)===direction,'Node port direction must be exclusive');
           portDirections.set(port,direction);
         }
       }
       const architectReturn=arranged.layout.edges.find(edge=>titles.get(edge.from)==='Architect'&&edge.to===reviewNode.id);
       assert((arranged.routes.get(architectReturn.id).path.match(/ Q /g)||[]).length<=2,'Architect return should avoid unnecessary S turns');

       assert(compareRouting(arranged.routes.quality,paths.quality)<0,'Reordering should improve on fixed node order');
       const byTitle=title=>arranged.layout.nodes.find(node=>node.title===title).id;
       const ciFixId=byTitle('CI fix');
       const ciEvent=arranged.layout.events.find(event=>event.targetId===ciFixId);
       const releaseEdge=arranged.layout.edges.find(edge=>edge.from===releaseScript.id&&edge.to===releaseAgent.id);
       const x=id=>arranged.layout.positions.get(id).x;
       assert.equal(x(releaseScript.id),x(releaseAgent.id));
       assert.equal(x(ciEvent.id),x(ciFixId));
       assert((x(ciFixId)-x(releaseAgent.id))*(x(ciFixId)-x(commitEvent.id))<0,'CI fix should sit between the other Review inputs');
       for(const id of [ciEvent.id,releaseEdge.id]){
         const route=arranged.routes.get(id);
         assert(route.points.every(point=>point.x===route.source.x),'Each feeder arrow should run straight down');
       }
       assert.deepEqual(routeAutomationChain([...live.nodes].reverse(),[...live.edges].reverse(),releaseAgent.id).layout.positions,
         arranged.layout.positions,'Placement must be stable across selection and definition order');

     }
     const ciFix=liveDefinitions.find(job=>job.title==='CI fix');
     assert(ciFix,'CI fix is missing from the reviewed export');
     const proposed=deriveAutomationTopology(liveDefinitions.map(job=>job===ciFix?{...job,declaredOutputs:[declared]}:job),liveCatalog,project.id,eligibility,mailbox);
     const ciReview=proposed.edges.find(edge=>edge.from===ciFix.id&&titles.get(edge.to)==='Review'&&edge.trigger==='commit');
     assert(ciReview?.filters.commitContent==='ordinary'&&ciReview.compatibility==='uncertain');
     if(ciFix.declaredOutputs?.length)assert(live.edges.some(edge=>edge.id===ciReview.id),'Saved CI fix declaration must produce the Review edge without overrides');
     assert.deepEqual(proposed.edges.filter(edge=>edge.trigger==='handoff').map(edge=>edge.id),live.edges.filter(edge=>edge.trigger==='handoff').map(edge=>edge.id));
     assert(!proposed.edges.some(edge=>edge.from===ciFix.id&&edge.trigger==='commit'&&['Architect review','Architect repair'].includes(titles.get(edge.to))));
     assert(route('Architect repair','Architect review').some(edge=>edge.trigger==='commit'&&edge.filters.architectureProducerId==='project-architect'));
     if(project.name==='1100'&&config?.enabled){
       const destinations=[mail('INBOX'),...liveDefinitions.filter(job=>job.title.startsWith('Email')&&job.feedbackPath?.[1]==='Folders')
         .map(job=>mail(...job.feedbackPath.slice(1)))];
       const unique=[...new Map(destinations.map(output=>[JSON.stringify(output),output])).values()];
       const nodes=['INBOX','Folders',...unique.map(output=>output.destination.slice(1).join('/'))]
         .map(path=>({path,delimiter:'/',selectable:path!=='Folders'}));
       const sample=deriveAutomationTopology(liveDefinitions.map(job=>job.title==='Email triage'?{...job,declaredOutputs:unique}:job),
         liveCatalog,project.id,new Map(),mailbox,{config,nodes});
       const triageId=liveDefinitions.find(job=>job.title==='Email triage').id;
       const moves=sample.edges.filter(edge=>edge.from===triageId&&edge.trigger==='feedback');
       assert(moves.some(edge=>titles.get(edge.to)==='Email support'));
       const guard=moves.find(edge=>titles.get(edge.to)==='Email injection guard');
       assert(guard.precedence.some(rule=>rule.title==='Email expense'&&rule.recipient));
       assert(moves.some(edge=>titles.get(edge.to)==='Email expense'));
     }
     reports.push({project:project.name,mailbox,emailRoute:triage[0].mailbox,architectRoutes:route('Review','Architect').length,ciFixToReview:ciReview.compatibility});
   }
   console.log(JSON.stringify(reports));
 }
 const normalized=run([{...added,conditions:['handoff'],conditionSets:[['handoff','idleTime'],['commit']],handoffName:' Review ',emitsHandoffs:[' (Another) ']}])[0];
 assert.equal(normalized.handoffName,'review');
 assert.deepEqual(normalized.emitsHandoffs,['(another)']);
 const producer={...job,kind:'prompt',architectureReview:true,includeFutureRepositories:true,architectureProjectIds:['p1'],emitsHandoffs:['publish']};
 const consumer={...job,id:'consumer',trigger:'commit',conditionSets:[['commit'],['handoff','idleTime']],handoffName:'architecture-reviewed',includeFutureRepositories:true};
 const catalog=[{id:'p1',localPath:'/one',displayName:'One'},{id:'p2',localPath:'/two',displayName:'Two'},{id:'p3',localPath:'/missing',localPresent:false}];
 assert.deepEqual(rules.projectTargets(producer,catalog),['p1','p2']);
 assert.deepEqual(rules.projectTargets({...producer,includeFutureRepositories:false},catalog),['p1']);
 assert.deepEqual(handoffPairWarnings([producer,consumer],catalog).filter(line=>line.startsWith('architecture-reviewed')),['architecture-reviewed must be emitted by an automation for Two.']);
 assert.deepEqual(handoffPairWarnings([producer,consumer],catalog.slice(0,1)).filter(line=>line.startsWith('architecture-reviewed')),[]);
 assert.deepEqual(handoffPairWarnings([producer,{...consumer,handoffVariables:['approved']}],catalog.slice(0,1)).filter(line=>line.startsWith('architecture-reviewed')),['architecture-reviewed must provide the required flags for One.']);
 assert.equal(handoffPairWarnings([{...producer,emitsHandoffs:['unrelated']},consumer],catalog).filter(line=>line.startsWith('architecture-reviewed'))[0],'architecture-reviewed must be emitted by an automation for 2 projects.');
 // Submitted checkpoints reach a reviewer without an emitting automation, and the app sets the verdict flags.
 const reviewer={...consumer,id:'reviewer',architectureRole:undefined,handoffName:'checkpoint-ready',emitsHandoffs:['checkpoint-reviewed']};
 const coordinator=flag=>({...consumer,id:'coordinator',architectureRole:undefined,handoffName:'checkpoint-reviewed',handoffVariables:[flag]});
 assert.deepEqual(handoffPairWarnings([reviewer,coordinator('accepted')],catalog).filter(line=>line.startsWith('checkpoint-')),[]);
 assert.match(handoffPairWarnings([reviewer,coordinator('approved')],catalog).join(),/checkpoint-reviewed must provide the required flags/);
 assert.throws(()=>parse(JSON.stringify({...current,revision:'old'}),current,[job],['p1'],[profile]),/revision|changed/);
 assert.throws(()=>parse(JSON.stringify(current),current,[{...job,title:'concurrent change'}],['p1'],[profile]),/changed/);
 const running={...job,state:'running',nextAt:124,lastResult:'Still running'};
 assert.equal(automationConfigurationRevision([running]),automationConfigurationRevision([job]));
 const merged=mergeValidatedAutomationRuntime(result,[running])[0];
 assert.equal(merged.title,'Changed');assert.equal(merged.state,'running');assert.equal(merged.nextAt,124);
 const update=JSON.stringify({schemaVersion:1,apply:true,id:'submit-test',changes:[{id:job.id,before:exported([job])[0],after:rows[0]}]});
 const prepared=prepareSubmittedWorkflowUpdate(update,[running,{...job,id:'unrelated'}]);
 assert.equal(JSON.parse(prepared.proposal).automations.length,2);
 assert.equal(JSON.parse(prepared.proposal).automations[0].title,'Changed');
 assert.throws(()=>prepareSubmittedWorkflowUpdate(update,[{...job,title:'Concurrent change'}]),/changed/);
 assert.equal(JSON.parse(prepareSubmittedWorkflowUpdate(update,result).proposal).automations[0].title,'Changed');
 const {triggerConflict,matchesRecipient,compactPriorities}=await import(pathToFileURL(join(dir,'emailPrecedence.mjs')));
 const expense={...job,id:'expense',trigger:'feedback',conditions:['feedback'],emailRecipient:'expense@example.test'};
 const guard={...expense,id:'guard',emailRecipient:undefined};
 assert(triggerConflict(expense,[expense,guard]));
 assert(!triggerConflict({...expense,feedbackPath:['INBOX']},[{...guard,feedbackPath:['Other']}]));
 assert(!triggerConflict({...expense,emailPriority:1},[{...guard,emailPriority:2}]));
 assert(matchesRecipient(expense,['EXPENSE@example.test']));
 assert(!matchesRecipient(expense,['example@example.test']));
 assert(!triggerConflict({...expense,emailPriority:1},[{...guard,emailPriority:1}]));
 assert(!triggerConflict(expense,[expense,{...guard,enabled:false}]));
 assert(!triggerConflict({...expense,feedbackPath:['INBOX'],emailPriority:1},[{...expense,id:'w0',feedbackPath:['INBOX'],emailPriority:1},{...expense,id:'w1',feedbackPath:['INBOX'],emailPriority:1}]));
 assert.deepEqual(compactPriorities([1,1,3]),[1,1,2]);
 assert(triggerConflict({...expense,trigger:'handoff',conditions:['handoff'],handoffName:'ready'},[{...guard,trigger:'handoff',conditions:['handoff','idleTime'],handoffName:'ready'}]));
 assert(!triggerConflict({...expense,trigger:'handoff',conditions:['handoff'],handoffName:'ready'},[{...guard,trigger:'handoff',conditions:['handoff'],handoffName:'other'}]));
 const {architectureOnly,classifyCommit,readArchitectureReview,reviewApprovalInstructions,reviewVerdictCompleteness,architectureReviewEvidence,architectureReviewFirstTurnPrompt,architectureReviewFollowUpPrompt,splitArchitectureReviewDiff,architectureReviewChunkBudget,architecturePromptBytes,planArchitectureReviewChunks}=await import(pathToFileURL(join(dir,'architectureWorkflow.mjs')));
 const reviewRoutes=['ordinary','architecture','architectureInvalid'].map((commitContent,index)=>({...job,id:`route-${index}`,trigger:'commit',conditions:['commit'],commitContent,architectureProducerId:'architect'}));
 assert(reviewRoutes.every(rule=>!triggerConflict(rule,reviewRoutes)),'Disjoint commit routes must not request priorities');
 const owned={paths:['AGENTS.md'],diagnostics:'',producerIds:['architect']};
 assert.deepEqual([classifyCommit(undefined,undefined,'architect'),classifyCommit(owned,undefined,'architect'),classifyCommit({...owned,diagnostics:'conflict marker'},undefined,'architect'),classifyCommit({...owned,producerIds:[]},undefined,'architect'),classifyCommit({...owned,paths:['src/code.ts','AGENTS.md']},undefined,'architect')],['ordinary','architecture','architectureInvalid','ordinary','ordinary']);
 assert(architectureOnly(['AGENTS.md','docs/decisions/custom.adoc']));
 assert(!architectureOnly(['docs/design.md','src/app.ts']));
 assert(!architectureOnly([]));
 const approvalInstructions=reviewApprovalInstructions('review-run','a'.repeat(40));
 assert(approvalInstructions.indexOf('Required Review approval field')<100&&approvalInstructions.includes('reviewVerdict')&&approvalInstructions.includes('review-run')&&approvalInstructions.includes('a'.repeat(40))&&approvalInstructions.includes('top level')&&approvalInstructions.includes('disposition blocked')&&approvalInstructions.includes('nonempty findings'),'Review approval instructions must frontload exact verdict provenance and failure shapes');
 assert.equal(reviewVerdictCompleteness(), 'missing');
 assert.equal(reviewVerdictCompleteness({schema:1,reviewedSha:'a'.repeat(40),disposition:'approved'}), 'incomplete');
 assert.equal(reviewVerdictCompleteness({schema:1,reviewedSha:'a'.repeat(40),disposition:'approved',architecture:'none',justification:'Routine change.'}), 'complete');
 assert.deepEqual(readArchitectureReview('```json\n{"disposition":"approved"}\n```'),{disposition:'approved',findings:''});
 assert.equal(readArchitectureReview('{"disposition":"repair","findings":"broken link"}').findings,'broken link');
 const approved='```json\n{"disposition":"approved"}\n```';
 const blocked='```json\n{"disposition":"blocked","findings":"missing diff"}\n```';
 assert.equal(readArchitectureReview('Reviewed the supplied evidence.\n'+approved).disposition,'approved');
 assert.throws(()=>readArchitectureReview(blocked+'\n'+approved),/single JSON/);
 const shell='```bash\ncargo test --help\n```';
 assert.equal(readArchitectureReview(shell+'\n'+approved).disposition,'approved');
 assert.throws(()=>readArchitectureReview(shell+'\n'+blocked),/missing diff/);
 assert.equal(readArchitectureReview(approved+'\nWorktree retained.').disposition,'approved');
 assert.equal(readArchitectureReview('{"disposition":"approved","findings":{"summary":"Links verified"}}').findings,'Links verified');
 assert.throws(()=>readArchitectureReview('{"disposition":"repair"}'));
 const largeDiff=`diff --git a/AGENTS.md b/AGENTS.md\n${'+architecture note\n'.repeat(8_000)}`;
 const reviewChunks=splitArchitectureReviewDiff(largeDiff,4_000);
 assert(reviewChunks.length>1);
 assert.equal(reviewChunks.join(''),largeDiff);
 assert(reviewChunks.every(chunk=>architecturePromptBytes(JSON.stringify(chunk))<=4_000));
 assert.match(architectureReviewEvidence('abc',reviewChunks[0],0,reviewChunks.length),/Do not return a disposition/);
 assert.match(architectureReviewEvidence('abc',reviewChunks.at(-1),reviewChunks.length-1,reviewChunks.length),/final chunk/);
 assert.match(architectureReviewEvidence('abc','small',0,1),/complete diff/);
 assert.match(architectureReviewFirstTurnPrompt('Review this.',false),/Do not return a verdict/);
 assert.equal(architectureReviewFirstTurnPrompt('Review this.',true),'Review this.');
 assert.match(architectureReviewFollowUpPrompt('chunk',false),/Acknowledge this chunk/);
 assert.match(architectureReviewFollowUpPrompt('chunk',true),/final JSON verdict/);
 assert.match(architectureReviewFollowUpPrompt('chunk',false,true),/Continue the interrupted/);
 assert.match(architectureReviewFollowUpPrompt('chunk',false,true),/chunk/);
 const planned=planArchitectureReviewChunks(largeDiff,(chunk,index,total)=>architecturePromptBytes(architectureReviewEvidence('abc',chunk,index,total))+8_000);
 assert(planned.length>1);
 assert.equal(planned.join(''),largeDiff);
 assert(planned.every((chunk,index)=>architecturePromptBytes(architectureReviewEvidence('abc',chunk,index,planned.length))+8_000<=99_000));
 assert.deepEqual(planArchitectureReviewChunks('small',()=>100),['small']);
 assert.throws(()=>architectureReviewChunkBudget(99_000),/no room/);
 assert.throws(()=>planArchitectureReviewChunks(largeDiff,()=>99_001),/no room/);
 // The Plan scope: reusable roles that receive their project, models and text from a running plan.
 const {defaultPlanRoles,planAutomation,planDefinitionError,withCorrectedAction}=await import(pathToFileURL(join(dir,'planAutomation.mjs')));
 const roles=defaultPlanRoles.map(role=>({kind:'prompt',provider:'codex',enabled:true,scope:'plan',repositoryIds:[],conditions:['handoff'],reuseSession:true,...role}));
 for(const role of roles)assert.equal(planDefinitionError(role,[role.conditions],roles),'');
 const withRoles=run([...rows,...roles]);
 assert.deepEqual(withRoles.slice(-3).map(item=>[item.scope,item.planRole]),[['plan','coordinator'],['plan','implementer'],['plan','reviewer']]);
 const badRole=(change,message)=>{const list=structuredClone(roles);change(list[2],list);assert.throws(()=>run([...rows,...list]),message);};
 badRole(role=>role.conditions=['commit'],/start on a handoff/);
 badRole(role=>role.conditionSets=[['handoff'],['commit']],/start on a handoff/);
 badRole(role=>role.repositoryIds=['p1'],/do not select projects/);
 badRole(role=>role.includeFutureRepositories=true,/do not select projects/);
 badRole(role=>role.kind='shell',/agent or a notification/);
 badRole(role=>role.kind='notification',/needs an agent/);
 badRole(role=>role.planRole='coordinator',/already the coordinator/);
 badRole(role=>role.handoffName='checkpoint-reviewed',/starts on the checkpoint-ready/);
 badRole(role=>{role.reuseSession=false;delete role.followUpPrompt;},/keeps one conversation/);
 badRole(role=>role.emitsHandoffs=[],/must emit checkpoint-reviewed/);
 badRole(role=>role.planRole='unknown',/planRole|plan role/i);
 badRole(role=>{role.scope='project';role.repositoryIds=['p1'];},/belong to the Plan scope/);
 const plan={id:'split-routing',repositoryId:'p1',title:'Split routing',text:'Task 1',flag:'plan_split_routing',tip:'t'.repeat(40),tasks:[{id:'extract',title:'Extract',dependsOn:[]},{id:'load',title:'Load lazily',dependsOn:['extract']}],assignment:null,reviewer:{provider:'cursor',model:'grok'}};
 const definition={...roles[2],handoffVariables:['ready'],profile,route:'identity',accountsByRepository:{p1:{profile}}},saved=structuredClone(definition);
 const planJob=planAutomation(definition,plan);
 assert.deepEqual(definition,saved,'Running a plan changed its shared role');
 assert.deepEqual(planJob.repositoryIds,['p1']);assert.deepEqual(planJob.handoffVariables,['ready','plan_split_routing']);
 assert.deepEqual([planJob.provider,planJob.model,planJob.reasoningEffort,planJob.profile,planJob.accountsByRepository],['cursor','grok',undefined,undefined,undefined]);
 assert(planJob.prompt.includes('Task 1')&&planJob.prompt.endsWith(definition.prompt));
 assert.notEqual(planJob.sessionGroup,planAutomation(definition,{...plan,id:'other'}).sessionGroup);
 assert(planJob.prompt.includes('- load: Load lazily (after extract)')&&planJob.planCommit===plan.tip&&!planJob.planAssignment);
 const working={...plan,assignment:{id:'split-routing--load--1',flag:'task_load_1',commit:'c'.repeat(40),implementer:{provider:'claude',model:'opus',effort:'high'}}};
 const worker=planAutomation(roles[1],working);
 assert.deepEqual([worker.provider,worker.model,worker.reasoningEffort,worker.planAssignment,worker.planCommit],['claude','opus','high','split-routing--load--1','c'.repeat(40)]);
 assert.deepEqual(worker.handoffVariables,['plan_split_routing','task_load_1']);
 assert.notEqual(worker.sessionGroup,planAutomation(roles[1],{...working,assignment:{...working.assignment,id:'split-routing--load--2'}}).sessionGroup);
 assert.equal(planAutomation(roles[1],plan).handoffVariables.length,2,'An implementer without a task could take any assignment');
 assert.equal(planAutomation(roles[2],working).planCommit,'c'.repeat(40));assert.equal(planAutomation(roles[0],working).planCommit,plan.tip);
 const corrected=withCorrectedAction(planJob,definition.prompt,'Fixed role').prompt;
 assert(corrected.includes('Task 1')&&corrected.endsWith('Fixed role')&&!corrected.includes(definition.prompt));
 assert.equal(withCorrectedAction(definition,definition.prompt,'Fixed role').prompt,'Fixed role');
 console.log('Workflow configuration checks passed: create/update/delete, runtime/account preservation, malformed proposals, stale revisions and concurrent edits.');
}finally{await rm(dir,{recursive:true,force:true});}
