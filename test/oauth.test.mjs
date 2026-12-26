import test from 'node:test';
import assert from 'node:assert/strict';
import {createClient} from '@supabase/supabase-js';
import {cloudAuth,supabaseClients} from '../src/supabase.mjs';

test('development alias uses a separate managed account and rejects incorrect passwords',async()=>{
  let credentials;
  const auth=cloudAuth({auth:()=>({signInWithPassword:async value=>{
    credentials=value;return {data:{user:{id:'dev-user',email:'sandbox@example.com'},session:{access_token:'fixture-access',refresh_token:'fixture-refresh',expires_in:3600}}};
  }})},[],{email:'sandbox@example.com',password:'strong-managed-password'});
  const req={headers:{}},res={setHeader(){}},url=new URL('https://roadmap.example.com/api/auth');
  await assert.rejects(()=>auth.change(req,res,url,{action:'sign-in',email:'dev',password:'wrong'}),error=>error.status===401);
  const result=await auth.change(req,res,url,{action:'sign-in',email:'dev',password:'a'});
  assert.deepEqual(credentials,{email:'sandbox@example.com',password:'strong-managed-password'});
  assert.equal(result.account.id,'dev-user');
  assert.equal(JSON.stringify(result).includes('strong-managed-password'),false);
});

test('social sign-in binds the provider exchange to a browser-only PKCE cookie',async()=>{
  let exchanged;
  const user={id:'5a1b8d16-0957-48cc-9124-60897c950613',email:'learner@example.com'};
  const jwt=['eyJhbGciOiJIUzI1NiJ9',Buffer.from(JSON.stringify({sub:user.id,exp:Math.floor(Date.now()/1000)+3600})).toString('base64url'),'fixture'].join('.');
  const clients=supabaseClients({url:'https://auth.example.com',key:'sb_publishable_fixture'},(url,key,options)=>createClient(url,key,{...options,global:{fetch:async(url,options)=>{
    assert.match(String(url),/\/token\?grant_type=pkce/);
    exchanged=JSON.parse(options.body);
    return new Response(JSON.stringify({access_token:jwt,refresh_token:'fixture-refresh',token_type:'bearer',expires_in:3600,user}),{headers:{'Content-Type':'application/json'}});
  }}}));
  clients.providers=async()=>['google','github'];
  const auth=cloudAuth(clients),headers={};
  const res={setHeader:(name,value)=>headers[name]=value,getHeader:name=>headers[name]};
  const url=new URL('https://roadmap.example.com/api/auth');
  const started=await auth.change({headers:{}},res,url,{action:'oauth',provider:'google'});
  const redirect=new URL(started.url);
  assert.equal(redirect.origin,'https://auth.example.com');
  assert.equal(redirect.searchParams.get('provider'),'google');
  assert.ok(redirect.searchParams.get('code_challenge'));
  const cookie=headers['Set-Cookie'];
  assert.match(cookie,/__Host-atlas-pkce=/);
  assert.match(cookie,/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
  await assert.rejects(()=>auth.callback({headers:{}},res,new URL(url+'?code=fixture-code')),/expired/);
  await auth.callback({headers:{cookie:cookie.split(';')[0]}},res,new URL(url+'?code=fixture-code'));
  assert.equal(exchanged.auth_code,'fixture-code');
  assert.ok(exchanged.code_verifier.length>=43);
  assert.equal(headers['Set-Cookie'].length,3);
  assert.match(headers['Set-Cookie'][0],/__Host-atlas-access=/);
  assert.match(headers['Set-Cookie'][2],/Max-Age=0/);
  await assert.rejects(()=>auth.change({headers:{}},res,url,{action:'oauth',provider:'unconfigured'}),/not configured/);
});

test('social authentication cannot bypass the optional private-pilot account list',async()=>{
  const auth=cloudAuth({oauth:()=>({exchangeCodeForSession:async()=>({data:{user:{email:'other@example.com'},session:{}}})})},['invited@example.com']);
  await assert.rejects(()=>auth.callback({headers:{cookie:'__Host-atlas-pkce=fixture'}},{},new URL('https://roadmap.example.com/api/auth?code=fixture')),error=>error.status===403);
});
