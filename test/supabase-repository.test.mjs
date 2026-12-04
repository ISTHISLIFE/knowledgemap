import test from 'node:test';
import assert from 'node:assert/strict';
import {SupabaseRepository} from '../src/supabase-repository.mjs';
import {supabaseClients} from '../src/supabase.mjs';

function fakeDatabase(){
  const rows=new Map();
  function client(caller){
    return {from(table){
      assert.equal(table,'workspaces');
      const query={filters:new Map(),
        select(){return this;}, eq(key,value){this.filters.set(key,value);return this;},
        insert(row){this.inserted=row;return this;}, update(row){this.updated=row;return this;},
        async single(){
          const row=this.inserted;
          if(row.owner_id!==caller)return {error:{code:'42501'}};
          if(rows.has(caller))return {error:{code:'23505'}};
          rows.set(caller,row);
          return {data:row};
        },
        async maybeSingle(){
          const owner=this.filters.get('owner_id'),row=rows.get(owner);
          if(owner!==caller||!row)return {data:null};
          if(!this.updated)return {data:row};
          assert.ok(this.filters.has('revision'));
          if(row.revision!==this.filters.get('revision'))return {data:null};
          const saved={...row,...this.updated};
          rows.set(owner,saved);return {data:saved};
        },
      };
      return query;
    }};
  }
  return client;
}

test('cloud saves are caller scoped and match revision atomically for creation and updates',async()=>{
  const client=fakeDatabase(),repo=new SupabaseRepository(client('a'),'a'),other=new SupabaseRepository(client('b'),'b');
  const workspace=await repo.load();assert.equal(workspace.revision,0);
  const newWrites=await Promise.allSettled([repo.save(workspace,0),repo.save(workspace,0)]);
  assert.equal(newWrites.filter(result=>result.status==='fulfilled').length,1);
  const saved=await repo.load();saved.roadmaps[0].title='Owner A';
  const updates=await Promise.allSettled([repo.save(saved,1),repo.save(saved,1)]);
  assert.equal(updates.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(updates.find(result=>result.status==='rejected').reason.status,409);
  assert.equal((await repo.load()).roadmaps[0].title,'Owner A');
  assert.equal((await other.load()).revision,0);
  const cross=new SupabaseRepository(client('b'),'a');
  assert.equal((await cross.load()).revision,0);
  await assert.rejects(cross.save(workspace,0),{status:502});
});

test('caller client uses the authenticated bearer and disables browser session persistence',async()=>{
  const seen=[];
  const clients=supabaseClients({url:'https://example.invalid',key:'sb_publishable_fixture'},
    (url,key,options)=>{seen.push({url,key,options});return {auth:{}};});
  clients.auth();
  clients.caller('caller-token');
  assert.equal(seen[0].options.auth.persistSession,false);
  assert.equal(seen[0].options.auth.autoRefreshToken,false);
  assert.equal(await seen[1].options.accessToken(),'caller-token');
});
