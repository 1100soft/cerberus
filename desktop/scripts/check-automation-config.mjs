import ts from 'typescript';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const dir=await mkdtemp(join(tmpdir(),'cerberus-workflow-'));
try{
 for(const name of ['automationInputs','scriptRuntime','emailPrecedence','architectureWorkflow','automationDefinition','handoffNames','automationConfig','automationTopology']){
 let source=await readFile(new URL(`../src/lib/${name}.ts`,import.meta.url),'utf8');
 source=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ES2022}}).outputText.replace(/from '\.\/(automationInputs|scriptRuntime|emailPrecedence|automationDefinition|handoffNames)'/g,"from './$1.mjs'");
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
 bad(a=>a.push(a[0]));bad(a=>a[0].kind='unknown');bad(a=>a[0].enabled='false');bad(a=>a[0].repositoryIds=['unknown']);bad(a=>a[0].conditions=['manual','commit']);bad(a=>a[0].conditionSets=[['commit','ciFail']]);bad(a=>a[0].conditionSets=[['manual'],['commit']]);bad(a=>a[0].conditions=[]);bad(a=>a[0].minutes=0);bad(a=>a[0].accountsByRepository={});bad(a=>a[0].accountId='unknown');bad(a=>a[0].scriptRuntime={preset:'custom'});bad(a=>a[0].manualInputs=[{name:'x',type:'choice',options:['a','a']}]);bad(a=>a[0].handoffName='../escape');bad(a=>a[0].emitsHandoffs=['../escape']);bad(a=>a[0].commitBranch='bad..branch');
 const legacyOutputJob={...job,kind:'shell',emitsHandoffs:['(Review)']};
 const legacyOutputDoc={...current,automations:exported([legacyOutputJob])};
 const declared={kind:'commit'};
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
 const source={...job,kind:'prompt',title:'Source',trigger:'commit',conditions:['commit'],architectureReview:true,architectureProjectIds:['p1'],includeFutureRepositories:true,emitsHandoffs:['(publish)','integrate','(fan)']};
 const reviewed={...job,id:'reviewed',trigger:'handoff',conditions:undefined,conditionSets:[['handoff','idleTime'],['handoff','push']],handoffName:'architecture-reviewed',enabled:false,includeFutureRepositories:true,emitsHandoffs:['return']};
 const flagged={...reviewed,id:'flagged',handoffVariables:['approved'],emitsHandoffs:[]};
 const legacy={...job,id:'legacy',repositoryIds:undefined,trigger:'handoff',conditions:undefined,handoffName:'fan',emitsHandoffs:['return']};
 const manual={...job,id:'manual',repositoryId:'p2',repositoryIds:['p2']};
 const cycle={...job,id:'cycle',trigger:'handoff',conditions:undefined,handoffName:'return',emitsHandoffs:['fan']};
 const definitions=[source,reviewed,flagged,legacy,manual,cycle];
 const graph=(id,facts=new Map())=>deriveAutomationTopology(definitions,projects,id,facts);
 const first=graph('p1',new Map([['manual','eligible']]));
 assert.equal(first.edges.filter(edge=>edge.to==='reviewed').length,4,'Separate approval outputs and condition sets must have separate edges');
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
     let mailbox='unavailable';
     try{mailbox=(await readJson(`feedback-mailboxes/${project.id}.json`))?.enabled?'available':'unavailable';}
     catch(error){if(error.code!=='ENOENT')mailbox='failed';}
     const live=deriveAutomationTopology(liveDefinitions,liveCatalog,project.id,new Map(),mailbox);
     const titles=new Map(live.nodes.map(node=>[node.id,node.title]));
     const route=(from,to)=>live.edges.filter(edge=>titles.get(edge.from)===from&&titles.get(edge.to)===to);
     const triage=route('Email injection guard','Email triage');
     assert(triage.length&&triage.every(edge=>edge.mailbox===mailbox));
     assert(triage.some(edge=>edge.compatibility==='uncertain'));
     const review=live.edges.filter(edge=>edge.trigger==='handoff'&&titles.get(edge.to)==='Review');
     assert(review.length&&review.every(edge=>!edge.filters.commitContent));
     assert.equal(route('Review','Architect').length,3);
     if(project.name==='Mountlet'){
       assert(route('Integrate','Publish').length&&route('Publish','Release publish').some(edge=>edge.compatibility==='uncertain'));
     }
     const ciFix=liveDefinitions.find(job=>job.title==='CI fix');
     assert(ciFix,'CI fix is missing from the reviewed export');
     const proposed=deriveAutomationTopology(liveDefinitions.map(job=>job===ciFix?{...job,declaredOutputs:[declared]}:job),liveCatalog,project.id,new Map(),mailbox);
     const ciReview=proposed.edges.find(edge=>edge.from===ciFix.id&&titles.get(edge.to)==='Review'&&edge.trigger==='commit');
     assert(ciReview?.filters.commitContent==='ordinary'&&ciReview.compatibility==='uncertain');
     if(ciFix.declaredOutputs?.length)assert(live.edges.some(edge=>edge.id===ciReview.id),'Saved CI fix declaration must produce the Review edge without overrides');
     assert.deepEqual(proposed.edges.filter(edge=>edge.trigger==='handoff').map(edge=>edge.id),live.edges.filter(edge=>edge.trigger==='handoff').map(edge=>edge.id));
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
 const {architectureOnly,classifyCommit,readArchitectureReview}=await import(pathToFileURL(join(dir,'architectureWorkflow.mjs')));
 const reviewRoutes=['ordinary','architecture','architectureInvalid'].map((commitContent,index)=>({...job,id:`route-${index}`,trigger:'commit',conditions:['commit'],commitContent,architectureProducerId:'architect'}));
 assert(reviewRoutes.every(rule=>!triggerConflict(rule,reviewRoutes)),'Disjoint commit routes must not request priorities');
 const owned={paths:['AGENTS.md'],diagnostics:'',producerIds:['architect']};
 assert.deepEqual([classifyCommit(undefined,undefined,'architect'),classifyCommit(owned,undefined,'architect'),classifyCommit({...owned,diagnostics:'conflict marker'},undefined,'architect'),classifyCommit({...owned,producerIds:[]},undefined,'architect'),classifyCommit({...owned,paths:['src/code.ts','AGENTS.md']},undefined,'architect')],['ordinary','architecture','architectureInvalid','ordinary','ordinary']);
 assert(architectureOnly(['AGENTS.md','docs/decisions/custom.adoc']));
 assert(!architectureOnly(['docs/design.md','src/app.ts']));
 assert(!architectureOnly([]));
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
 console.log('Workflow configuration checks passed: create/update/delete, runtime/account preservation, malformed proposals, stale revisions and concurrent edits.');
}finally{await rm(dir,{recursive:true,force:true});}
