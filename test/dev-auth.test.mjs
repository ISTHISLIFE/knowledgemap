import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {DevAuth} from '../src/dev-auth.mjs';
import {createApi} from '../src/api.mjs';
import {validateWorkspace,prepareSave} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';

const origin='http://localhost:3002';
async function fixture(t){
  const dir=await mkdtemp(path.join(tmpdir(),'atlas-dev-account-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  let workspace=validateWorkspace(seed),clock=Date.now();
  const file=path.join(dir,'sessions.json');
  const make=()=>new DevAuth(file,()=>clock);
  const repository={load:async()=>workspace,save:async(value,expected)=>workspace=prepareSave(value,expected)};
  let api;
  const restart=()=>api=createApi({mode:'local',origins:[origin],repository,devAuth:make()});restart();
  async function send(route,{method='GET',body,cookie,headers={}}={}){
    const req=Object.assign(Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]),{
      method,url:'/api/'+route,headers:{host:'localhost:3002',origin,'content-type':'application/json',...(cookie?{cookie}:{}),...headers}});
    const res={headers:{},setHeader(key,value){this.headers[key]=value;},writeHead(status,headers){this.status=status;Object.assign(this.headers,headers);},end(value){this.body=JSON.parse(value);}};
    await api(route,req,res);return res;
  }
  return {send,file,restart,advance:()=>clock+=31*24*60*60*1000};
}

test('development sign-in gates private APIs, persists across restarts, and preserves workspace edits',async t=>{
  const f=await fixture(t);
  assert.equal((await f.send('config')).body.devAccount,true);
  for(const route of ['workspace','session','ai-provider'])assert.equal((await f.send(route)).status,401);
  const login=await f.send('auth',{method:'POST',body:{action:'dev-sign-in'}});
  assert.equal(login.status,200);assert.equal(login.body.account.provider,'development');
  const cookie=login.headers['Set-Cookie'].split(';')[0];
  assert.match(login.headers['Set-Cookie'],/HttpOnly; SameSite=Strict/);
  const rawToken=cookie.split('=')[1];assert.ok(!(await readFile(f.file,'utf8')).includes(rawToken));
  const opened=await f.send('workspace',{cookie});assert.equal(opened.status,200);
  const workspace=opened.body;workspace.topics[0].notes='A development account note';
  assert.equal((await f.send('workspace',{method:'PUT',cookie,body:{workspace,expectedRevision:workspace.revision}})).status,200);
  f.restart();
  assert.equal((await f.send('session',{cookie})).body.account.id,'dev-account');
  assert.equal((await f.send('workspace',{cookie})).body.topics[0].notes,'A development account note');
  assert.equal((await f.send('workspace',{cookie,headers:{'x-atlas-account':'another-user'}})).status,409);
  const logout=await f.send('auth',{method:'POST',cookie,body:{action:'sign-out'}});
  assert.match(logout.headers['Set-Cookie'],/Max-Age=0/);
  assert.equal((await f.send('workspace',{cookie})).status,401);
});

test('forged, expired and rotated development cookies are rejected',async t=>{
  const f=await fixture(t);
  assert.equal((await f.send('workspace',{cookie:'atlas-dev-session='+'a'.repeat(43)})).status,401);
  const first=await f.send('auth',{method:'POST',body:{action:'dev-sign-in'}});
  const cookie=first.headers['Set-Cookie'].split(';')[0];
  const second=await f.send('auth',{method:'POST',cookie,body:{action:'dev-sign-in'}});
  assert.equal((await f.send('workspace',{cookie})).status,401);
  f.advance();assert.equal((await f.send('workspace',{cookie:second.headers['Set-Cookie'].split(';')[0]})).status,401);
});

test('development login rejects cross-origin requests and unsupported identity actions',async t=>{
  const f=await fixture(t);
  assert.equal((await f.send('auth',{method:'POST',body:{action:'dev-sign-in'},headers:{origin:'https://elsewhere.invalid'}})).status,403);
  assert.equal((await f.send('auth',{method:'POST',body:{action:'oauth',provider:'google'}})).status,400);
  assert.equal((await f.send('auth',{method:'POST',body:{action:'sign-in',email:'dev',password:'wrong'}})).status,401);
  assert.equal((await f.send('auth',{method:'POST',body:{action:'sign-in',email:'dev',password:'a'}})).status,200);
  assert.throws(()=>createApi({mode:'supabase',clients:{},origins:[origin],devAuth:{}}),/only available in local/);
});
