import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm,rmdir} from 'node:fs/promises';
import http from 'node:http';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {addStarter} from '../public/onboarding.js';
import {moveTask,removeNode,restoreLastNode} from '../public/model.js';
import {createProposal,installProposal} from '../public/proposals.js';
import {recoveryState} from '../public/persistence.js';
import {todayRecommendations} from '../public/today.js';

const port = Number(process.argv[2] ?? 3177);
const origin = `http://127.0.0.1:${port}`;
const directory = await mkdtemp(path.join(tmpdir(),'atlas-smoke-'));
const file = path.join(directory,'workspace.json');
const env = {SystemRoot:process.env.SystemRoot,ATLAS_STORAGE:'local',ATLAS_AUTH:'none',ATLAS_WORKSPACE_FILE:file,PORT:String(port)};
const server = spawn(process.execPath,['server.mjs'],{env,windowsHide:true,stdio:['ignore','pipe','inherit']});

const request = (route,method='GET',body,headers={}) => fetch(origin+route,{
  method,headers:{'Content-Type':'application/json',Origin:origin,...headers},body:body===undefined?undefined:JSON.stringify(body),
});
async function json(route,method,body,code=200,headers){
  const response = await request(route,method,body,headers);
  const value = await response.json();
  assert.equal(response.status,code,JSON.stringify(value));
  return value;
}
const load = () => json('/api/workspace');
const save = (workspace,code) => json('/api/workspace','PUT',{workspace,expectedRevision:workspace.revision},code);

function splitPut(workspace){
  const bytes=Buffer.from(JSON.stringify({workspace,expectedRevision:workspace.revision}));
  const split=bytes.indexOf(Buffer.from('📷'))+2;
  return new Promise((resolve,reject)=>{
    const req=http.request(origin+'/api/workspace',{method:'PUT',headers:{Origin:origin,'Content-Type':'application/json'}},async res=>{
      try{
        assert.equal(res.statusCode,200);
        const chunks=[];for await(const chunk of res)chunks.push(chunk);
        resolve(JSON.parse(Buffer.concat(chunks)));
      }catch(error){reject(error);}
    });
    req.on('error',reject);
    req.write(bytes.subarray(0,split));
    setTimeout(()=>req.end(bytes.subarray(split)),20);
  });
}

try {
  const startup=once(server.stdout,'data',{signal:AbortSignal.timeout(8000)});
  const exited=once(server,'exit').then(([code])=>{throw new Error(`Smoke server exited with code ${code}`);});
  await Promise.race([startup,exited]);
  const installer = spawn(process.execPath,['server.mjs'],{
    env:{...env,VERCEL:'1'},windowsHide:true,stdio:'ignore',
  });
  assert.equal((await once(installer,'exit'))[0],1);

  const loader=await request('/tutor-loading.html');
  assert.equal(loader.status,200);
  assert.equal(loader.headers.get('x-frame-options'),'SAMEORIGIN');
  assert.ok(loader.headers.get('content-security-policy').includes("frame-ancestors 'self'"));
  const html=await request('/');
  assert.equal(html.status,200);
  assert.match(html.headers.get('content-security-policy'),/script-src 'self'/);
  assert.match(await html.text(),/src="\/app.js"/);
  assert.deepEqual(await json('/api/config'),{mode:'local',aiEnabled:false,tutorEnabled:false,storage:'Local file'});
  assert.equal((await json('/api/session')).account,null);
  await json('/api/auth','POST',{action:'sign-in'},404);
  await json('/api/workspace','PUT',{},403,{Origin:'https://different.invalid'});
  await json('/api/workspace','POST',{},405);

  const opened=await load(),old=structuredClone(opened);
  opened.topics[0].notes='方向 📷';
  let workspace=await splitPut(opened);
  assert.equal(workspace.topics[0].notes,opened.topics[0].notes);
  assert.equal(recoveryState({baseRevision:old.revision},workspace),'stale');
  await save(old,409);

  const {source,draft}=await json('/api/generate','POST',{goal:'Read a photograph’s exposure 📷',time:'30 minutes'});
  assert.equal(source,'template');
  const starter=addStarter(workspace,draft);
  workspace=await save(starter.workspace);
  assert.ok(todayRecommendations(workspace).some(group=>group.items.length));
  assert.ok(workspace.roadmaps.some(board=>board.id===starter.boardId));

  const proposal=createProposal(workspace,'linear','Practice vectors',{
    tasks:[{key:'practice',title:'Draw a vector',objective:'Sketch the components.'}],
    edges:[{from:'vectors',to:'practice'}],
  },()=>crypto.randomUUID());
  workspace=await save(installProposal(workspace,proposal));
  assert.throws(()=>moveTask(workspace,'vectors',starter.boardId),/draft connections/);
  workspace=await save(removeNode(workspace,'vectors'));
  workspace=await save(restoreLastNode(workspace));
  assert.deepEqual(workspace.proposals[0].edges,proposal.edges);

  const invalid=structuredClone(workspace);
  invalid.trash=[{nodeId:'missing'}];
  await save(invalid,400);
  assert.deepEqual(await load(),workspace);

  // A Vercel entry point invoked without deployment configuration fails closed.
  const rejected=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--input-type=module','-e',
      "import workspace from './api/workspace.mjs'; workspace({resume(){}},{writeHead(code){process.exitCode=code===503?0:1;},end(){}});"],
      {env:{SystemRoot:process.env.SystemRoot},windowsHide:true,stdio:'ignore'});
    child.once('error',reject);
    child.once('exit',resolve);
  });
  assert.equal(rejected,0);
  console.log(`Smoke passed on port ${port}: static headers, local and Vercel mode, origin, split UTF-8, stale revision, recovery, starter, Today, proposal links and import rejection.`);
} finally {
  if(server.exitCode===null){
    const stopped=once(server,'exit');
    server.kill();
    await stopped;
  }
  await rm(file,{force:true});
  await rm(file+'.tmp',{force:true});
  await rmdir(directory);
}
