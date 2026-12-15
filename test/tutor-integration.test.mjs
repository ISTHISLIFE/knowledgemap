import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {createTutorIntegration,connectionId,tutorConfig} from '../src/tutor-integration.mjs';
import {createApi} from '../src/api.mjs';
import {prepareSave,validateWorkspace} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';
import {setTopicProgress,linkNodeTopic} from '../public/model.js';
import {learningLevels,toTutorLevel,fromTutorLevel} from '../public/learning-progress.js';

const config=tutorConfig({ATLAS_TUTOR_API_URL:'http://127.0.0.1:8000',ATLAS_TUTOR_URL:'http://127.0.0.1:5173',TUTOR_INTEGRATION_TOKEN:'fixture-secret'});
const scope='http://localhost:3002:local';
function fixture(){const w=validateWorkspace(seed),node=w.topics.find(n=>n.type==='task');return {w,node};}
function transport(handler){return async(url,options)=>{
  assert.equal(options.headers.Authorization,'Bearer fixture-secret');assert.equal(options.redirect,'error');
  assert.ok(url.startsWith(config.apiOrigin));
  const result=await handler(url,options,options.body&&JSON.parse(options.body));
  return Response.json(result?.data??result,{status:result?.code??200});
};}
const result=(value='competent',revision=0)=>({contract_version:1,progress:{value,revision}});
function baseline(w,node,value='competent',revision=0){
  w.knowledgeTopics.find(r=>r.id===node.topicId).tutorProgress={connectionId:connectionId(w,node,scope),value,revision};
}

test('integration origins are explicit, tokens stay on the server, and identities are scoped',()=>{
  assert.equal(tutorConfig({}),undefined);
  assert.throws(()=>tutorConfig({ATLAS_TUTOR_URL:'https://tutor.example'}),/together/);
  for(const url of ['http://public.example','https://tutor.example/','https://user:pass@tutor.example','file:///tutor']){
    assert.throws(()=>tutorConfig({ATLAS_TUTOR_API_URL:url,TUTOR_INTEGRATION_TOKEN:'x'}),/origins/);
  }
  const {w,node}=fixture();
  assert.notEqual(connectionId(w,node,scope),connectionId(w,node,'another-account'));
  assert.equal(connectionId(w,node,scope),connectionId(w,{...node,title:'Renamed',id:'another-placement'},scope));
});

test('launch submits saved title and full description, validates the contract, and builds its own safe URL',async()=>{
  const {w,node}=fixture();node.title='Vectors & matrices 🧭';node.objective='A'.repeat(4000);
  const integrate=createTutorIntegration(config,transport((url,options,body)=>{
    assert.equal(options.method,'POST');assert.equal(body.topic,node.title);assert.equal(body.description,node.objective);
    assert.equal(body.task_id,node.id);assert.equal(body.knowledge_node_id,node.topicId);assert.equal(body.contract_version,1);
    return {...result(),progress:{...result().progress,connectionId:'ignored-extra-field'},session_id:'lesson-42',url:'https://untrusted.invalid/'};
  }));
  const response=await integrate(w,{action:'launch',topicId:node.id,topic:'Ignore this'},scope);
  assert.equal(response.url,'http://127.0.0.1:5173/?session=lesson-42');assert.equal(response.status,'confident');
  assert.equal(response.progress.connectionId,connectionId(w,node,scope));
  node.objective+='B';await assert.rejects(()=>integrate(w,{action:'launch',topicId:node.id},scope),/4,000/);
  await assert.rejects(()=>integrate(w,{action:'launch',topicId:'missing'},scope),/saved task/);
});

test('all four grades persist, retain legacy grades, and share across linked placements',()=>{
  let {w,node}=fixture();const second=w.topics.find(n=>n.type==='task'&&n.id!==node.id);
  linkNodeTopic(w,second.id,node.topicId);
  for(const status of learningLevels){
    setTopicProgress(w,node.id,{status});assert.equal(fromTutorLevel(toTutorLevel(status)),status);
    baseline(w,node,toTutorLevel(status),2);
    w=prepareSave(w,w.revision);assert.equal(w.topics.find(n=>n.id===second.id).status,status);
    assert.equal(w.knowledgeTopics.find(r=>r.id===node.topicId).tutorProgress.value,toTutorLevel(status));
  }
  for(const invalid of ['unsupported','__proto__','constructor','toString']){
    baseline(w,node,invalid);assert.throws(()=>validateWorkspace(w),/knowledge topic/);
    assert.equal(fromTutorLevel(invalid),undefined);
  }
});

test('sync pulls tutor changes and conditionally pushes a pending roadmap rating',async()=>{
  const {w,node}=fixture();baseline(w,node);
  let writes=0;
  const pull=createTutorIntegration(config,transport((url,options)=>{
    assert.equal(options.method,'GET');return result('mastered',2);
  }));
  const remote=await pull(w,{action:'sync',topicId:node.id},scope);assert.equal(remote.status,'mastered');assert.equal(remote.conflict,false);
  setTopicProgress(w,node.id,{status:'learning'});
  const push=createTutorIntegration(config,transport((url,options,body)=>{
    if(options.method==='PUT'){writes++;assert.deepEqual(body,{value:'learning',expected_revision:0});return result('learning',1);}
    return result();
  }));
  const local=await push(w,{action:'sync',topicId:node.id},scope);assert.equal(local.status,'learning');assert.equal(writes,1);
});

test('conflicting edits require an explicit choice and never silently overwrite either rating',async()=>{
  const {w,node}=fixture();baseline(w,node);setTopicProgress(w,node.id,{status:'learning'});
  let writes=0;
  const integrate=createTutorIntegration(config,transport((url,options,body)=>{
    if(options.method==='PUT'){writes++;assert.deepEqual(body,{value:'learning',expected_revision:3});return result('learning',4);}
    return result('mastered',3);
  }));
  const body={action:'sync',topicId:node.id};
  assert.equal((await integrate(w,body,scope)).conflict,true);assert.equal(writes,0);
  assert.equal((await integrate(w,{...body,resolution:'remote'},scope)).status,'mastered');assert.equal(writes,0);
  assert.equal((await integrate(w,{...body,resolution:'local'},scope)).status,'learning');assert.equal(writes,1);
});

test('API enforces origin, account and workspace revision before contacting the tutor',async()=>{
  const {w,node}=fixture();const origin='http://localhost:3002';let calls=0;
  const api=createApi({mode:'local',origins:[origin],repository:{load:()=>w},tutorIntegration:config,
    fetchTutor:transport(()=>{calls++;return {...result(),session_id:'fixture-session'};})});
  async function send(baseRevision=0,requestOrigin=origin){
    const req=Object.assign(Readable.from([Buffer.from(JSON.stringify({action:'launch',topicId:node.id,baseRevision}))]),{
      method:'POST',url:'/api/tutor-session',headers:{host:'localhost:3002',origin:requestOrigin,'content-type':'application/json'}});
    const res={setHeader(){},writeHead(status){this.status=status;},end(body){this.body=JSON.parse(body);}};
    await api('tutor-session',req,res);return res;
  }
  assert.equal((await send(3)).status,409);assert.equal(calls,0);
  assert.equal((await send(0,'https://other.example')).status,403);assert.equal(calls,0);
  assert.equal((await send()).status,200);assert.equal(calls,1);
  const req={method:'GET',url:'/api/config',headers:{host:'localhost:3002'}};
  const res={writeHead(){},end(body){this.body=JSON.parse(body);}};await api('config',req,res);
  assert.equal(res.body.tutorEnabled,true);assert.ok(!JSON.stringify(res.body).includes('fixture-secret'));
});

test('incompatible versions, upstream conflicts and outages leave the workspace untouched',async()=>{
  const {w,node}=fixture();baseline(w,node);const original=structuredClone(w);
  for(const reply of [{...result(),contract_version:2},{...result(),progress:{value:'invalid',revision:0}},
    {code:409,data:{}},{code:503,data:{detail:'private provider details'}}]){
    const integrate=createTutorIntegration(config,transport(()=>reply));
    await assert.rejects(()=>integrate(w,{action:'sync',topicId:node.id},scope));assert.deepEqual(w,original);
  }
  const integrate=createTutorIntegration(config,async()=>{throw new Error('private transport details');});
  await assert.rejects(()=>integrate(w,{action:'sync',topicId:node.id},scope),/Cannot reach/);
});
