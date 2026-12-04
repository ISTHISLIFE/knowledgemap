import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';import {JsonRepository,prepareSave,validateWorkspace} from '../src/repository.mjs';import {seed} from '../src/seed.mjs';
test('round trip persists notes, and stale writers cannot overwrite them',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'atlas-'));try{const repo=new JsonRepository(path.join(dir,'workspace.json'),seed);const w=await repo.load();w.topics[0].notes='My understanding';await repo.save(w,0);assert.equal((await repo.load()).topics[0].notes,'My understanding');await assert.rejects(repo.save(seed,0),/another window/);}finally{await rm(dir,{recursive:true});}});
test('concurrent writes are serialized with optimistic revision checks',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'atlas-'));try{const repo=new JsonRepository(path.join(dir,'workspace.json'),seed);const results=await Promise.allSettled([repo.save(seed,0),repo.save(seed,0)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);}finally{await rm(dir,{recursive:true});}});
test('reject dangling references, duplicate topics and prerequisite cycles',()=>{const w=structuredClone(seed);w.roadmaps[0].edges.push({from:'project',to:'vectors'});assert.throws(()=>validateWorkspace(w),/cycle/);const dangling=structuredClone(seed);dangling.roadmaps[0].sections[0].topicIds.push('missing');assert.throws(()=>validateWorkspace(dangling),/reference/);const duplicate=structuredClone(seed);duplicate.topics.push(duplicate.topics[0]);assert.throws(()=>validateWorkspace(duplicate),/topic/);});
test('imports reject executable links and empty workspaces',()=>{const w=structuredClone(seed);w.topics[0].sources.push({title:'Unsafe',url:'javascript:alert(1)'});assert.throws(()=>validateWorkspace(w),/source URL/);assert.throws(()=>validateWorkspace({...seed,roadmaps:[]}),/format/);});

test('imports reject malformed metadata before migration can normalize it',()=>{
 const changes=[
  [w=>w.schemaVersion=3,/format/],
  [w=>w.topics[0].reviewAt='2026-02-30T10:00:00Z',/topic fields/],
  [w=>w.topics[0].completed='false',/topic fields/],
  [w=>w.topics[0].lesson={text:'wrong'},/topic fields/],
  [w=>w.roadmaps[0].goal=7,/roadmap/],
  [w=>w.topics[0].id='bad"<id>',/topic ID/],
  [w=>w.roadmaps[0].sections[0].id='bad.id',/section ID/],
  [w=>w.roadmaps[0].edges.push(w.roadmaps[0].edges[0]),/duplicate/],
  [w=>w.habits=[{id:'daily',title:'Read',completions:['2025-02-29']}],/habit/],
  [w=>w.trash=[{id:'orphan'}],/trash/],
  [w=>w.knowledgeTopics[0].reviewAt='yesterday',/knowledge topic/],
  [w=>w.topics[0].notes='a'.repeat(100001),/topic fields/],
 ];
 for(const [change,error] of changes){
  const workspace=validateWorkspace(seed);
  change(workspace);
  assert.throws(()=>validateWorkspace(workspace),error);
 }
});

test('migration cannot persist more canonical topics than the reader accepts',()=>{
 const workspace=validateWorkspace(seed);
 const spare=5000-workspace.knowledgeTopics.length;
 workspace.knowledgeTopics.push(...Array.from({length:spare},(_,i)=>({
  id:`spare-${i}`,title:'Archived topic',type:'task',status:'new',completed:false,
 })));
 assert.doesNotThrow(()=>validateWorkspace(prepareSave(workspace,0)));
 delete workspace.topics[0].topicId;
 assert.throws(()=>prepareSave(workspace,0),/Invalid knowledge topics/);
});
