// Exercises the actual independently running servers using temporary data only.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,access,rm} from 'node:fs/promises';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomBytes} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {setTopicProgress} from '../public/model.js';

const root=fileURLToPath(new URL('..',import.meta.url));
const tutor=path.resolve(process.argv[2] ?? path.join(root,'../tutor'));
await access(path.join(tutor,'server/main.py'));
const directory=await mkdtemp(path.join(tmpdir(),'atlas-tutor-integration-'));
const token=randomBytes(32).toString('hex');
async function freePort(){const server=createServer();server.listen(0,'127.0.0.1');await once(server,'listening');const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
const roadmapPort=await freePort(),tutorPort=await freePort();
const roadmapOrigin=`http://127.0.0.1:${roadmapPort}`,tutorOrigin=`http://127.0.0.1:${tutorPort}`;
let children=[];
function start(command,args,cwd,extra){
  const child=spawn(command,args,{cwd,windowsHide:true,env:{...process.env,...extra},stdio:['ignore','pipe','pipe']});
  child.on('error',error=>{child.failure=error;});
  child.log='';for(const stream of [child.stdout,child.stderr])stream.on('data',chunk=>child.log=(child.log+chunk).slice(-5000));
  children.push(child);return child;
}
async function ready(origin,route,child){
  for(let attempt=0;attempt<100;attempt++){
    if(child.failure)throw child.failure;
    if(child.exitCode!==null)throw new Error(child.log);
    try{if((await fetch(origin+route,{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw new Error('Server startup timed out. '+child.log);
}
async function servers(){
  const tutorServer=start(process.env.PYTHON ?? 'python',['-m','uvicorn','server.main:app','--host','127.0.0.1','--port',String(tutorPort)],tutor,{
    TUTOR_DB_PATH:path.join(directory,'tutor.db'),TUTOR_PROVIDER_CONFIG_PATH:path.join(directory,'provider.json'),
    TUTOR_INTEGRATION_TOKEN:token,TUTOR_API_KEY:'',TUTOR_LOCAL_PROVIDER:'false'});
  const roadmapServer=start(process.execPath,['server.mjs'],root,{ATLAS_STORAGE:'local',ATLAS_AUTH:'none',PORT:String(roadmapPort),
    ATLAS_WORKSPACE_FILE:path.join(directory,'workspace.json'),ATLAS_TUTOR_API_URL:tutorOrigin,ATLAS_TUTOR_URL:tutorOrigin,TUTOR_INTEGRATION_TOKEN:token});
  await Promise.all([ready(tutorOrigin,'/api/status',tutorServer),ready(roadmapOrigin,'/api/config',roadmapServer)]);
}
async function stop(){
  const running=children;children=[];
  await Promise.all(running.map(async child=>{if(child.exitCode===null){const stopped=once(child,'exit');child.kill();await stopped;}}));
}
async function json(origin,route,method='GET',body,code=200,headers={}){
  const response=await fetch(origin+route,{method,headers:{'Content-Type':'application/json',Origin:origin,...headers},
    ...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await response.json();assert.equal(response.status,code,JSON.stringify(data));return data;
}
const atlas=(route,method,body,code)=>json(roadmapOrigin,'/api/'+route,method,body,code);
const tutorApi=(route,method,body,code)=>json(tutorOrigin,'/api/'+route,method,body,code);
let workspace;
const save=async()=>workspace=await atlas('workspace','PUT',{workspace,expectedRevision:workspace.revision});
const connect=(id,action='sync',resolution)=>atlas('tutor-session','POST',{topicId:id,action,resolution,baseRevision:workspace.revision});
async function accept(id,result){
  setTopicProgress(workspace,id,{status:result.status});
  workspace.knowledgeTopics.find(r=>r.id===workspace.topics.find(n=>n.id===id).topicId).tutorProgress=result.progress;
  await save();
}
try{
  await servers();
  const draft={baseUrl:'https://api.openai.com/v1',model:'shared-test-model',protocol:'responses',apiKey:'integration-fake-key',clearKey:false,noKey:false,enabled:false};
  const shared=await atlas('ai-provider','PUT',draft);
  assert.equal(shared.source,'shared');assert.equal(shared.hasKey,true);
  assert.ok(!JSON.stringify(shared).includes(draft.apiKey));
  assert.equal((await tutorApi('provider')).model,draft.model);
  // Saving from Tutor must also update Roadmap without reentering the key.
  await tutorApi('provider','PUT',{provider:'openai',api_base:draft.baseUrl,model:'updated-shared-model',protocol:'chat',enabled:false});
  assert.equal((await atlas('ai-provider')).model,'updated-shared-model');
  workspace=await atlas('workspace');
  const task=workspace.topics.find(n=>n.type==='task'),id=task.id;
  task.title='Neural networks';task.objective='';setTopicProgress(workspace,id,{status:'new'});await save();
  const launch=await connect(id,'launch');await accept(id,launch);
  const sid=new URL(launch.url).searchParams.get('session');
  let session=await tutorApi('sessions/'+sid);
  assert.equal(session.topic,'Neural networks');assert.equal(session.description,'');assert.equal(session.progress.value,'not_learnt');
  assert.deepEqual(session.messages.map(message=>message.role),['user','assistant']);
  assert.ok(session.messages[0].content.includes(session.topic));
  assert.ok(session.messages[1].content.includes(session.sections[0].content));
  assert.equal((await connect(id,'launch')).url,launch.url);
  await tutorApi(`sessions/${sid}/progress`,'PATCH',{value:'mastered',expected_revision:0});
  const pull=await connect(id);assert.equal(pull.status,'mastered');await accept(id,pull);
  setTopicProgress(workspace,id,{status:'learning'});await save();
  const push=await connect(id);assert.equal(push.progress.value,'learning');await accept(id,push);
  assert.equal((await tutorApi('sessions/'+sid)).progress.value,'learning');
  await tutorApi(`sessions/${sid}/progress`,'PATCH',{value:'mastered',expected_revision:2});
  setTopicProgress(workspace,id,{status:'confident'});await save();
  assert.equal((await connect(id)).conflict,true);
  const resolved=await connect(id,'sync','local');assert.equal(resolved.conflict,false);await accept(id,resolved);
  assert.equal((await tutorApi(`sessions/${sid}/progress`)).value,'competent');
  // Keep the database and workspace but restart both processes.
  await stop();await servers();
  const persisted=await atlas('ai-provider');
  assert.equal(persisted.model,'updated-shared-model');assert.equal(persisted.hasKey,true);
  assert.equal((await tutorApi('provider')).has_api_key,true);
  workspace=await atlas('workspace');assert.equal(workspace.topics.find(n=>n.id===id).status,'confident');
  assert.equal((await connect(id,'launch')).url,launch.url);
  assert.equal((await tutorApi(`sessions/${sid}/progress`)).value,'competent');
  const saved=workspace.topics.find(n=>n.id===id);saved.title='Python fundamentals';await save();
  const updated=await connect(id,'launch');assert.notEqual(updated.url,launch.url);assert.equal(updated.progress.value,'competent');
  workspace.topics.find(n=>n.id===id).objective='A custom description that requires AI';await save();
  await atlas('tutor-session','POST',{topicId:id,action:'launch',baseRevision:workspace.revision},503);
  console.log('Integration smoke passed: launch/resume, both rating directions, conflicts, shared API keys in both directions across server restarts, changed task context, and provider errors.');
}finally{
  await stop();
  if(path.dirname(path.resolve(directory))!==path.resolve(tmpdir()))throw new Error('Refusing cleanup outside the temporary directory.');
  await rm(directory,{recursive:true,force:true});
}
