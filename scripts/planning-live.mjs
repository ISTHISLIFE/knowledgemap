// Explicit live-provider test: uses real AI calls and a disposable roadmap only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {installProposal,approveProposal} from '../public/proposals.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const directory=await mkdtemp(path.join(tmpdir(),'atlas-planning-live-'));
const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
const origin=`http://127.0.0.1:${port}`;
let child,output='';
function start(){
  child=spawn(process.execPath,['server.mjs'],{cwd:root,windowsHide:true,env:{...process.env,PORT:String(port),ATLAS_ORIGIN:origin,ATLAS_STORAGE:'local',ATLAS_AUTH:'none',ATLAS_SHARED_AI:'true',ATLAS_WORKSPACE_FILE:path.join(directory,'workspace.json')},stdio:['ignore','pipe','pipe']});
  child.on('error',error=>{child.failure=error;});
  for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>{output=(output+chunk).slice(-2000);});
}
async function ready(){
  for(let i=0;i<100;i++){
    if(child.failure)throw child.failure;
    if(child.exitCode!==null)throw new Error(output);
    try{if((await fetch(origin+'/api/config')).ok)return;}catch{}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw new Error('Test server did not start.');
}
async function stop(){if(child&&child.exitCode===null){const done=once(child,'exit');child.kill();await done;}}
async function api(route,method='GET',body){
  const response=await fetch(origin+'/api/'+route,{method,headers:{Origin:origin,'Content-Type':'application/json'},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await response.json();assert.equal(response.status,200,JSON.stringify(data));return data;
}
let workspace;
const save=async next=>workspace=await api('workspace','PUT',{workspace:next,expectedRevision:workspace.revision});
const results=[];
try{
  start();await ready();
  assert.equal((await api('config')).aiEnabled,true,'Configure the shared AI provider before running live tests.');
  workspace=await api('workspace');
  const boardId=workspace.rootRoadmapId;
  Object.assign(workspace.roadmaps.find(b=>b.id===boardId),{title:'Learning plans',goal:'Personalised learning roadmaps across subjects.'});
  await save(workspace);
  const message='Create a roadmap for modelling.';
  const question=await api('assistant','POST',{boardId,message,intent:'generate',planning:{depth:'balanced',width:4},baseRevision:workspace.revision,history:[]});
  assert.equal(question.action,'reply','An ambiguous modelling request should ask before drafting.');
  assert.match(question.message,/\?/,'Clarification should include a question.');
  assert.equal(question.proposal,undefined);
  assert.deepEqual(await api('workspace'),workspace,'Clarification must not alter the workspace.');
  console.log('PASS: ambiguous request asks a question without changing the roadmap.');
  const history=[{role:'user',text:message},{role:'assistant',text:question.message}];
  const answer='Mathematical modelling of population growth with differential equations. I know basic calculus and linear algebra, but no differential equations. I want to build, interpret and validate exponential and logistic population models. Create the learning roadmap here on the current Learning plans board.';
  results.push({case:'clarification',question:question.message,answer});
  for(const planning of [{depth:'overview',width:4},{depth:'balanced',width:4},{depth:'detailed',width:4},{depth:'balanced',width:1},{depth:'balanced',width:20}]){
    const response=await api('assistant','POST',{boardId,message:answer,intent:'chat',planning,baseRevision:workspace.revision,history});
    assert.equal(response.action,'propose',JSON.stringify(response));
    assert.equal(response.proposal.boardId,boardId);
    assert.equal(response.proposal.tasks.length,planning.width);
    assert.ok(response.proposal.tasks.every(task=>task.pending&&task.title&&task.objective&&task.lesson));
    assert.deepEqual(await api('workspace'),workspace,'AI proposals must wait for client installation and approval.');
    results.push({case:'draft',...planning,message:response.message,tasks:response.proposal.tasks.map(({title,objective,lesson})=>({title,objective,lesson})),edges:response.proposal.edges});
    console.log(`PASS: answer creates ${planning.width} topics at ${planning.depth} depth.`);
    if(planning.depth==='detailed'){
      const before=workspace.topics.length;
      await save(installProposal(workspace,response.proposal));
      assert.equal(workspace.topics.length,before);
      const approved=approveProposal(workspace,response.proposal.id);
      await save(approved);
      assert.equal(workspace.topics.length,before+planning.width);
      assert.equal(workspace.proposals.length,0);
      console.log('PASS: draft installs, approves and saves exactly four new tasks.');
      // Keep the width comparisons independent from the approved test draft.
      history.push({role:'assistant',text:'For comparison, make a separate fresh draft at the next selected width; cover the same goal even if the test board already has matching tasks.'});
    }
  }
  const beforeRestart=structuredClone(workspace);
  await stop();start();await ready();
  assert.deepEqual(await api('workspace'),beforeRestart);
  console.log('PASS: approved roadmap persists across a server restart.');
  const report=path.join(root,'data/planning-live-results.json');
  await writeFile(report,JSON.stringify({testedAt:new Date().toISOString(),results},null,2));
  console.log('Saved non-secret results to data/planning-live-results.json');
  if(process.argv.includes('--ui')){
    console.log(`UI_TEST_URL=${origin}/`);
    console.log('Disposable UI server ready. Send Enter to finish and clean up.');
    process.stdin.resume();await once(process.stdin,'data');process.stdin.pause();
  }
}finally{
  await stop();
  if(path.dirname(path.resolve(directory))!==path.resolve(tmpdir()))throw new Error('Refusing cleanup outside temporary storage.');
  await rm(directory,{recursive:true,force:true});
}
