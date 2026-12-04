import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {appConfig,createApi} from '../src/api.mjs';
import {prepareSave,validateWorkspace} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';

const origin = 'http://localhost:3127';
const cloud = 'https://atlas.invalid';
const config = {ATLAS_ORIGIN:cloud,SUPABASE_URL:'https://supabase.invalid',SUPABASE_PUBLISHABLE_KEY:'sb_publishable_fixture'};

function request(hostOrigin=origin) {
  return async (api,route,{method='GET',body,headers={},url='/api/'+route}={}) => {
    const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]),{
      method,url,headers:{host:new URL(hostOrigin).host,'content-type':'application/json',...headers},
    });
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
  const refresh=await send(api,'session',{headers:{cookie:'__Host-atlas-refresh=refresh-fixture'}});
  assert.equal(refreshCount,1);assert.equal(refresh.headers['Set-Cookie'].length,2);
  assert.deepEqual(refresh.body,{account:user});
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
