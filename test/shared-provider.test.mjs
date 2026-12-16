import test from 'node:test';
import assert from 'node:assert/strict';
import {SharedProviderSettings} from '../src/shared-provider.mjs';
const config={apiOrigin:'http://tutor.invalid',token:'private-bridge-token'};
const publicValue={api_base:'https://api.openai.com/v1',model:'m',protocol:'responses',has_api_key:true,enabled:true,local_provider:false,configured:true};
const draft={baseUrl:publicValue.api_base,model:'m',protocol:'responses',apiKey:'fake-key',clearKey:false,noKey:false,enabled:true};
test('shared provider authenticates server calls and never exposes credentials',async()=>{
  const calls=[];
  const provider=new SharedProviderSettings(config,async(url,options)=>{
    calls.push({url,...options});
    return Response.json(url.endsWith('/completion')?{answer:'A lesson'}:publicValue);
  });
  const saved=await provider.save(draft);
  assert.equal(saved.source,'shared');assert.equal(saved.hasKey,true);
  assert.ok(!JSON.stringify(saved).includes(draft.apiKey));
  const generate=await provider.generator();assert.equal(await generate('task','teach'),'A lesson');
  assert.equal(calls[0].headers.Authorization,'Bearer '+config.token);
  assert.equal(calls[0].redirect,'error');
  assert.equal(JSON.parse(calls[0].body).api_key,draft.apiKey);
  assert.deepEqual(JSON.parse(calls.at(-1).body),{input:'task',instructions:'teach'});
});
test('blank keys are retained by tutor; removal is explicit',async()=>{
  const provider=new SharedProviderSettings(config);
  assert.equal(provider.body({...draft,apiKey:''}).api_key,'');
  assert.equal(provider.body({...draft,clearKey:true}).clear_api_key,true);
  assert.equal(provider.body({...draft,clearKey:true}).api_key,'');
  assert.throws(()=>provider.body({...draft,protocol:'invalid'}));
});
test('unavailable shared settings keep roadmap usable with actionable feedback',async()=>{
  const provider=new SharedProviderSettings(config,async()=>{throw new Error('offline');});
  assert.equal((await provider.public()).available,false);
  assert.equal(await provider.generator(),null);
  await assert.rejects(provider.save(draft),/tutor server is running/);
});
test('integration authentication errors explain configuration mismatch',async()=>{
  const provider=new SharedProviderSettings(config,async()=>Response.json({}, {status:401}));
  await assert.rejects(provider.test(draft),/token does not match/);
});
