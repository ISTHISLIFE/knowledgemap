import test from 'node:test';
import assert from 'node:assert/strict';
import {claimTab,recoveryState,recoveryStore,WorkspaceWriter} from '../public/persistence.js';

const workspace={revision:3,topics:[{id:'task',notes:'Saved'}]};
const memory=()=>{
  const store=new Map();
  return {
    getItem:key=>store.get(key)??null,setItem:(key,value)=>store.set(key,value),removeItem:key=>store.delete(key),
    key:index=>[...store.keys()][index],get length(){return store.size;},
    clone(){const storage=memory();for(const [key,value] of store)storage.setItem(key,value);return storage;},
  };
};
function gate(){
  let open;
  const ready=new Promise(resolve=>{open=resolve;});
  return {ready,open};
}

test('journal scopes drafts to tab and account, and stale drafts cannot enter the writer',async()=>{
  const storage=memory(),recovery=recoveryStore(storage,'tab-a','owner-a');
  recovery.write(workspace);
  const record=recovery.read();
  assert.equal(record.baseRevision,3);
  assert.equal(recoveryState(record,workspace),'current');
  assert.equal(recoveryStore(storage,'tab-b','owner-a').read(),null);
  assert.equal(recoveryStore(storage,'tab-a','owner-b').read(),null);
  const writer=new WorkspaceWriter({workspace:{...workspace,revision:4},recovery,save:()=>assert.fail('stale write')});
  assert.equal(recoveryState(record,writer.committed),'stale');
  await assert.rejects(writer.recover(record),/older workspace revision/);
  assert.deepEqual(recovery.read(),record);
});

test('duplicated tabs get a fresh recovery ID and cannot clear the original draft',async()=>{
  const held=new Set(),locks={async request(name,options,callback){
    if(held.has(name))return callback(null);
    held.add(name);
    return callback({name});
  }};
  const storage=memory(),tab=await claimTab(storage,locks,()=>'tab-a');
  const recovery=recoveryStore(storage,tab,'local');
  recovery.write(workspace);
  const copy=storage.clone();
  const duplicate=await claimTab(copy,locks,()=>'tab-b');
  assert.equal(duplicate,'tab-b');
  assert.equal(recoveryStore(copy,tab,'local').read(),null);
  assert.equal(recovery.read().baseRevision,3);
});

test('notes typed during autosave stay journaled and serial changes use committed revisions',async()=>{
  const recovery=recoveryStore(memory(),'tab-a','local'),writes=[],started=gate(),response=gate();
  const writer=new WorkspaceWriter({workspace,recovery,save:async (value,expected)=>{
    writes.push([value.topics[0].notes,expected]);
    if(writes.length===1){started.open();await response.ready;}
    return {...value,revision:expected+1};
  }});
  writer.note('task','First');
  const first=writer.flush();
  await started.ready;
  writer.note('task','Second');
  const edit=writer.commit(next=>{next.topics[0].title='Edited';});
  assert.equal(recovery.read().workspace.topics[0].notes,'Second');
  response.open();
  await Promise.all([first,edit]);
  assert.deepEqual(writes,[['First',3],['Second',4],['Second',5]]);
  assert.equal(writer.committed.topics[0].title,'Edited');
  assert.equal(recovery.read(),null);
});

test('the writer blocks note input during structural writes and preserves state after rejection',async()=>{
  const recovery=recoveryStore(memory(),'tab-a','local'),started=gate(),response=gate();
  const writer=new WorkspaceWriter({workspace,recovery,save:async()=>{
    started.open();await response.ready;throw new Error('Rejected structure');
  }});
  const edit=writer.commit(next=>{next.topics=[];});
  await started.ready;
  assert.equal(writer.structural,true);
  assert.throws(()=>writer.note('task','During replacement'),/Wait for/);
  response.open();
  await assert.rejects(edit,/Rejected structure/);
  assert.equal(writer.structural,false);
  assert.deepEqual(writer.view(),workspace);
  writer.note('task','After rejected change');
  assert.equal(recovery.read().workspace.topics[0].notes,'After rejected change');
});
