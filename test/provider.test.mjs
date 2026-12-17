import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {ProviderSettings,providerGenerator} from '../src/provider.mjs';

const draft={baseUrl:'https://api.example/v1',protocol:'chat',model:'example-model',apiKey:'fixture-secret',enabled:true,noKey:false,clearKey:false};
async function fixture(t,fetcher){
  const dir=await mkdtemp(path.join(tmpdir(),'atlas-provider-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return new ProviderSettings(path.join(dir,'provider.json'),{OPENAI_API_KEY:'environment-secret',OPENAI_MODEL:'environment-model'},fetcher);
}

test('provider settings persist without returning credentials and retain keys only for the same endpoint',async t=>{
  const provider=await fixture(t);
  assert.equal((await provider.public()).source,'environment');
  const saved=await provider.save(draft);
  assert.equal(saved.hasKey,true);assert.ok(!JSON.stringify(saved).includes('fixture-secret'));assert.equal(saved.apiKey,undefined);
  await provider.save({...draft,apiKey:''});assert.equal((await provider.load()).apiKey,'fixture-secret');
  await assert.rejects(()=>provider.save({...draft,baseUrl:'https://another.example/v1',apiKey:''}),/API key/);
  assert.equal((await provider.load()).baseUrl,draft.baseUrl);
  await provider.save({...draft,apiKey:'',clearKey:true,enabled:false});
  const fresh=new ProviderSettings(provider.file,provider.env);
  assert.equal((await fresh.public()).hasKey,false);assert.equal(await fresh.generator(),null);
});

test('connection tests use unsaved settings without changing saved configuration',async t=>{
  let called;
  const provider=await fixture(t,async(url,options)=>{
    called={url,options};return Response.json({choices:[{message:{content:'{"ready":true}'}}]});
  });
  const before=await provider.public();
  assert.deepEqual(await provider.test(draft),{ok:true});
  assert.equal(called.url,'https://api.example/v1/chat/completions');
  assert.equal(called.options.headers.Authorization,'Bearer fixture-secret');assert.equal(called.options.redirect,'error');
  assert.deepEqual(await provider.public(),before);
});

test('provider validation rejects unsafe URLs and supports an explicitly keyless local endpoint',async t=>{
  const provider=await fixture(t);
  for(const baseUrl of ['http://remote.example/v1','https://user:pass@api.example/v1','file:///api','https://api.example/v1?key=secret']){
    await assert.rejects(()=>provider.save({...draft,baseUrl}),/HTTPS/);
  }
  const saved=await provider.save({...draft,baseUrl:'http://127.0.0.1:11434/v1',apiKey:'',noKey:true});
  assert.equal(saved.configured,true);assert.equal(saved.hasKey,false);
});

test('Responses API requests use configured models and keep provider failures free of secret response bodies',async()=>{
  let request;
  const generate=providerGenerator({...draft,protocol:'responses'},async(url,options)=>{
    request={url,body:JSON.parse(options.body)};return Response.json({status:'completed',output:[{content:[{type:'output_text',text:'A lesson'}]}]});
  });
  assert.equal(await generate('task','instructions'),'A lesson');assert.equal(request.url,draft.baseUrl+'/responses');
  assert.equal(request.body.store,false);assert.equal(request.body.model,draft.model);
  const failed=providerGenerator(draft,async()=>Response.json({error:'fixture-secret'},{status:401}));
  await assert.rejects(()=>failed('task','instructions'),error=>error.status===502&&!error.message.includes('fixture-secret'));
});

test('a provider that cannot return valid JSON fails the connection test',async t=>{
  const provider=await fixture(t,async()=>Response.json({choices:[{message:{content:'not JSON'}}]}));
  await assert.rejects(()=>provider.test(draft),/required JSON/);
});


test('hosted AI supports independent compatible-provider environment settings',async()=>{
 const {openAI}=await import('../src/ai.mjs');let request;
 const generate=openAI({VERCEL:'1',OPENAI_API_KEY:'fake-env-key',OPENAI_MODEL:'test-model',OPENAI_API_BASE:'https://openrouter.ai/api/v1',OPENAI_API_PROTOCOL:'chat'},async(url,options)=>{
  request={url,...options};return Response.json({choices:[{message:{content:'A lesson'}}]});
 });
 assert.equal(await generate('task','instructions'),'A lesson');
 assert.equal(request.url,'https://openrouter.ai/api/v1/chat/completions');
 assert.equal(request.headers.Authorization,'Bearer fake-env-key');
 assert.equal(openAI({}),null);
 assert.throws(()=>openAI({VERCEL:'1',OPENAI_API_KEY:'fake',OPENAI_MODEL:'test',OPENAI_API_BASE:'http://localhost:11434/v1'}));
});
