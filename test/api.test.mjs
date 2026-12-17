import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {appConfig,createApi} from '../src/api.mjs';
import {readVercelJson} from '../src/http.mjs';
import {BACKUP_BYTES,MAX_REVISION,WORKSPACE_BYTES,WORKSPACE_REQUEST_BYTES} from '../public/validation.js';
import {prepareSave,validateWorkspace} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';

const origin = 'http://localhost:3127';
const cloud = 'https://atlas.invalid';
const config = {ATLAS_ORIGIN:cloud,SUPABASE_URL:'https://supabase.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};

function request(hostOrigin=origin) {
  return async (api,route,{method='GET',body,headers={},url='/api/'+route,parsedByAdapter=false}={}) => {
    const req = Object.assign(Readable.from(body === undefined || parsedByAdapter ? [] : [Buffer.from(JSON.stringify(body))]),{
      method,url,headers:{host:new URL(hostOrigin).host,'content-type':'application/json',...headers},
    });
    if (parsedByAdapter) Object.defineProperty(req,'body',{get:() => body});
    const res = {
      headers:{},setHeader(key,value){this.headers[key]=value;},
      writeHead(status,values){this.status=status;Object.assign(this.headers,values);},
      end(value){this.body=value===undefined?null:JSON.parse(value);},
    };
    await api(route,req,res);
    return res;
  };
}

test('configuration requires an exact origin and a public caller credential in cloud mode',()=>{
  assert.throws(()=>appConfig({ATLAS_STORAGE:'local',VERCEL:''},3127),/unavailable on Vercel/);
  assert.throws(()=>appConfig({VERCEL:'1'},3127),/ATLAS_ORIGIN/);
  assert.throws(()=>appConfig({...config,SUPABASE_PUBLISHABLE_KEY:'sb_secret_fixture'},3127),/PUBLISHABLE/);
  assert.throws(()=>appConfig({...config,ATLAS_ORIGIN:cloud+'/'},3127),/exact/);
  assert.equal(appConfig(config,3127).mode,'supabase');
  assert.equal(appConfig({ATLAS_STORAGE:'local'},3127).mode,'local');
});

test('local API maps method, origin, missing AI, malformed imports and stale revisions to appropriate responses',async()=>{
  const workspace=validateWorkspace(seed), repository={load:()=>workspace,save:prepareSave};
  const api=createApi({mode:'local',origins:[origin],repository}), send=request();
  const method=await send(api,'config',{method:'POST'});
  assert.equal(method.status,405);
  assert.equal(method.headers.Allow,'GET');
  assert.equal(method.headers['Cache-Control'],'no-store');
  assert.equal((await send(api,'workspace',{method:'PUT',headers:{origin:'http://elsewhere.invalid'}})).status,403);
  assert.equal((await send(api,'auth')).status,404);
  assert.equal((await send(api,'workspaces')).status,404);
  const post=(route,body)=>send(api,route,{method:'POST',headers:{origin},body});
  const put=body=>send(api,'workspace',{method:'PUT',headers:{origin},body});
  assert.equal((await put({expectedRevision:0,workspace:{...workspace,schemaVersion:8}})).status,400);
  assert.equal((await put({expectedRevision:1,workspace})).status,409);
  assert.equal((await post('tutor',{topicId:'vectors',baseRevision:9,question:'Explain'})).status,409);
  assert.equal((await post('tutor',{topicId:'vectors',baseRevision:0,question:'Explain'})).status,503);
  assert.equal((await post('generate',{goal:'Explain vectors'})).body.source,'template');
});

test('cloud auth uses secure cookies, verifies the user, rotates sessions and blocks signed-in account changes',async()=>{
  const user={id:'owner-a',email:'learner@example.invalid'};
  const session={access_token:'access-fixture',refresh_token:'refresh-fixture',expires_in:300};
  const ok={data:{session,user}};
  let revoked, refreshCount=0, logoutError;
  const clients={
    auth:()=>({
      signUp:async ({options})=>{assert.equal(options.emailRedirectTo,cloud+'/api/auth');return {data:{session:null}};},
      signInWithPassword:async ()=>ok,verifyOtp:async()=>ok,
      getUser:async access=>access===session.access_token?{data:{user}}:{error:{status:401}},
      refreshSession:async ()=>{refreshCount++;return ok;},
      admin:{signOut:async(access,scope)=>{revoked={access,scope};return {error:logoutError};}},
    }),
    caller:()=>{throw new Error('Do not query a workspace after rejecting the account header.');},
  };
  const api=createApi({...appConfig(config),clients}), send=request(cloud);
  assert.equal((await send(api,'workspace')).status,401);
  assert.equal((await send(api,'generate',{method:'POST',headers:{origin:cloud},body:{goal:'goal'}})).status,401);
  const post=(body,headers={})=>send(api,'auth',{method:'POST',headers:{origin:cloud,...headers},body});
  const credentials={email:user.email,password:'secret-fixture'};
  assert.equal((await post({action:'sign-up',...credentials})).body.confirmationRequired,true);
  const hash='fixture-email-confirm-token';
  const callback=await send(api,'auth',{url:'/api/auth?type=email&token_hash='+hash});
  assert.equal(callback.status,303);assert.equal(callback.headers.Location,'/#confirm='+hash);
  const login=await post({action:'sign-in',...credentials});
  assert.deepEqual(login.body,{account:user});
  assert.equal(login.headers['Set-Cookie'].length,2);
  for(const cookie of login.headers['Set-Cookie'])assert.match(cookie,/^__Host-atlas-.*; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
  const expired={cookie:'__Host-atlas-refresh=refresh-fixture'};
  const check=await send(api,'session',{headers:expired});
  assert.equal(check.status,401);assert.equal(check.headers['Set-Cookie'],undefined);
  assert.equal((await send(api,'session',{method:'POST',headers:expired})).status,403);
  const refresh=await send(api,'session',{method:'POST',headers:{origin:cloud,...expired}});
  assert.equal(refreshCount,1);assert.equal(refresh.headers['Set-Cookie'].length,2);
  assert.deepEqual(refresh.body,{account:user});
  const valid=await send(api,'session',{method:'POST',headers:{origin:cloud,cookie:'__Host-atlas-access=access-fixture'}});
  assert.equal(valid.headers['Set-Cookie'],undefined);assert.equal(refreshCount,1);
  const headers={cookie:'__Host-atlas-access=access-fixture'};
  assert.equal((await send(api,'workspace',{headers:{...headers,'x-atlas-account':'owner-b'}})).status,409);
  logoutError={status:503};
  const failed=await post({action:'sign-out'},headers);
  assert.equal(failed.status,502);assert.equal(failed.headers['Set-Cookie'],undefined);
  logoutError=undefined;
  const logout=await post({action:'sign-out'},headers);
  assert.deepEqual(revoked,{access:session.access_token,scope:'local'});
  assert.ok(logout.headers['Set-Cookie'].every(cookie=>cookie.includes('Max-Age=0')));
});

test('a Vercel-shaped PUT succeeds with a lazy body getter and no unread stream',async()=>{
  const user={id:'owner-a'};
  const workspace=validateWorkspace(seed);
  workspace.topics[0].notes='\u65b9\u5411 \u{1f9ed}';
  const clients={
    auth:()=>({getUser:async()=>({data:{user}})}),
    caller:()=>({from:()=>({insert:row=>({select:()=>({single:async()=>({data:row})})})})}),
  };
  const api=createApi({...appConfig(config),clients,readBody:readVercelJson});
  const result=await request(cloud)(api,'workspace',{method:'PUT',parsedByAdapter:true,
    headers:{origin:cloud,cookie:'__Host-atlas-access=access-a'},body:{workspace,expectedRevision:0}});
  assert.equal(result.status,200);
  assert.equal(result.body.revision,1);
  assert.equal(result.body.topics[0].notes,workspace.topics[0].notes);
});

test('expired and delayed protected requests cannot overwrite a later sign-in cookie',async()=>{
  const a={id:'owner-a'}, b={id:'owner-b'};
  let active=a, refreshes=0, finish, entered;
  const paused=new Promise(resolve=>{finish=resolve;});
  const started=new Promise(resolve=>{entered=resolve;});
  const clients={auth:()=>({
    getUser:async access=>access==='access-a'?{data:{user:a}}:{error:{status:401}},
    signInWithPassword:async()=>{
      active=b;
      return {data:{user:b,session:{access_token:'access-b',refresh_token:'refresh-b'}}};
    },
    refreshSession:async()=>{refreshes++;return {data:{user:active,session:{access_token:'new-access',refresh_token:'new-refresh'}}};},
  }),caller:()=>({})};
  const api=createApi({...appConfig(config),clients,generate:async()=>{
    entered();await paused;
    const topic={title:'Practice',objective:'Draw a vector',lesson:'Draw an arrow.'};
    return JSON.stringify({title:'Vectors',outcome:'Draw vectors',assumptions:['Start small.'],
      sections:[{title:'Learn',topics:[topic]},{title:'Review',topics:[topic]}]});
  }});
  const send=request(cloud);
  const headers={origin:cloud,'x-atlas-account':a.id,cookie:'__Host-atlas-refresh=refresh-a'};
  const expired=await send(api,'generate',{method:'POST',headers,body:{goal:'Learn vectors'}});
  assert.deepEqual([expired.status,expired.body.code,expired.headers['Set-Cookie'],refreshes],[401,'session_required',undefined,0]);
  const pending=send(api,'generate',{method:'POST',headers:{...headers,cookie:headers.cookie+'; __Host-atlas-access=access-a'},body:{goal:'Learn vectors'}});
  await started;
  const switched=await send(api,'auth',{method:'POST',headers:{origin:cloud},body:{action:'sign-in',email:'b@example.invalid',password:'fixture'}});
  assert.match(switched.headers['Set-Cookie'][0],/access-b/);
  finish();
  const delayed=await pending;
  assert.equal(delayed.status,200);
  assert.equal(delayed.headers['Set-Cookie'],undefined);
  assert.equal(refreshes,0);
  const stale=await send(api,'session',{method:'POST',headers:{...headers,cookie:'__Host-atlas-refresh=refresh-b'}});
  assert.equal(stale.status,409);
  assert.equal(stale.headers['Set-Cookie'],undefined);
});

test('a maximum-size compact workspace backup fits the import envelope',async()=>{
  const workspace=validateWorkspace(seed);
  const topic=workspace.topics[0];
  topic.sources=Array.from({length:20},()=>({title:'Example',url:'https://example.invalid',text:'\u00e9'.repeat(30000)}));
  topic.sources.push(...Array.from({length:6},()=>({title:'Example',url:'https://example.invalid',text:'\u{1f9ed}'.repeat(15000)})));
  const {revision,updatedAt,...data}=workspace;
  const remaining=WORKSPACE_BYTES-Buffer.byteLength(JSON.stringify(data));
  // Use several bounded note fields to fill the remaining byte budget.
  for(let i=0;i<workspace.topics.length;i++)workspace.topics[i].notes='a'.repeat(Math.max(0,Math.min(100_000,remaining-i*100_000)));
  workspace.revision=MAX_REVISION;
  workspace.updatedAt='2026-12-04T10:20:30.000+11:00';
  const backup=JSON.stringify(validateWorkspace(workspace));
  assert.equal(Buffer.byteLength(backup),BACKUP_BYTES);
  const body={workspace:JSON.parse(backup),expectedRevision:MAX_REVISION-1,replace:true};
  assert.equal(Buffer.byteLength(JSON.stringify(body)),WORKSPACE_REQUEST_BYTES-1);
  const api=createApi({mode:'local',origins:[origin],repository:{save:prepareSave}});
  const put=body=>request()(api,'workspace',{method:'PUT',headers:{origin},body});
  const imported=await put(body);
  assert.equal(imported.status,200);
  assert.deepEqual(imported.body.topics,workspace.topics);
  body.workspace.topics[0].sources[0].title+='x';
  assert.match((await put(body)).body.error,/Workspace is too large/);
  body.workspace.topics[0].sources[0].title+='x';
  assert.equal((await put(body)).status,413);
});

test('tutor sends the committed selected task context only',async()=>{
  const workspace=validateWorkspace(seed);
  workspace.topics[0].notes='Saved before asking';
  workspace.topics[1].notes='Other private notes';
  let context;
  const api=createApi({mode:'local',origins:[origin],repository:{load:()=>workspace},
    generate:async input=>{context=JSON.parse(input);return 'Example';}});
  const result=await request()(api,'tutor',{method:'POST',headers:{origin},body:{baseRevision:0,topicId:'vectors',question:'How?'}});
  assert.deepEqual(result.body,{answer:'Example'});
  assert.equal(context.notes,'Saved before asking');
  assert.doesNotMatch(JSON.stringify(context),/Other private notes/);
});


test('private cloud pilot rejects uninvited registrations and authenticated API access',async()=>{
 const clients={auth:()=>({getUser:async()=>({data:{user:{id:'other',email:'other@example.com'}}})}),caller:()=>{throw new Error('Uninvited accounts must not reach storage');}};
 const api=createApi({...appConfig(config),clients,pilotEmails:['owner@example.com']}),send=request(cloud);
 const signup=await send(api,'auth',{method:'POST',headers:{origin:cloud},body:{action:'sign-up',email:'other@example.com',password:'test-password'}});
 assert.equal(signup.status,403);
 const denied=await send(api,'workspace',{headers:{cookie:'__Host-atlas-access=access-fixture'}});
 assert.equal(denied.status,403);
 const settings=appConfig({...config,ATLAS_PILOT_EMAILS:'Owner@example.com, second@example.com'});
 assert.deepEqual(settings.pilotEmails,['owner@example.com','second@example.com']);
});
