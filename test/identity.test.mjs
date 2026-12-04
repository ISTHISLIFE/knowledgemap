import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureTopicIdentities,setTopicProgress,linkNodeTopic,migrateWorkspace,removeNode,restoreLastNode} from '../public/model.js';
import {validateWorkspace,JsonRepository} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';
import {approveProposal,createProposal} from '../public/proposals.js';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
function fixture(){return validateWorkspace(seed);}
function duplicate(w,original,title=original.title,id='duplicate'){
 const copy={...structuredClone(original),id,title,status:'new',completed:false};delete copy.topicId;
 w.topics.push(copy);w.roadmaps.find(b=>b.sections.some(s=>s.topicIds.includes(original.id))).sections[0].topicIds.push(id);
 return copy;
}
test('existing duplicate topics inherit the first occurrence, and share completion and understanding',()=>{
 const w=fixture(),first=w.topics.find(n=>n.type==='task');
 setTopicProgress(w,first.id,{status:'confident',completed:true});
 const copy=duplicate(w,first,`  ${first.title.toUpperCase()}  `);
 ensureTopicIdentities(w);
 assert.notEqual(first.id,copy.id);assert.equal(first.topicId,copy.topicId);
 assert.equal(copy.completed,true);assert.equal(copy.status,'confident');
 setTopicProgress(w,copy.id,{status:'learning',completed:false});
 assert.equal(first.status,'learning');assert.equal(first.completed,false);
 const identity=first.topicId;first.title='A new display name';
 assert.equal(migrateWorkspace(w).topics.find(n=>n.id===first.id).topicId,identity);
});
test('explicit linking inherits progress without replacing notes or placement',()=>{
 const w=fixture(),[first,second]=w.topics.filter(n=>n.type==='task');
 setTopicProgress(w,first.id,{completed:true});second.notes='Keep these notes';const position={...second.position};
 linkNodeTopic(w,second.id,first.topicId);
 assert.equal(second.completed,true);assert.equal(second.notes,'Keep these notes');assert.deepEqual(second.position,position);
 assert.throws(()=>linkNodeTopic(w,second.id,w.topics.find(n=>n.type==='subject').topicId),/same node type/);
});
test('deleting, restoring and recreating nodes preserves the shared learning record',()=>{
 let w=fixture();const first=w.topics.find(n=>n.type==='task'),id=first.id;
 setTopicProgress(w,id,{completed:true});const copy=duplicate(w,first);ensureTopicIdentities(w);
 w=removeNode(w,id);setTopicProgress(w,copy.id,{completed:false,status:'learning'});
 w=ensureTopicIdentities(restoreLastNode(w));
 assert.equal(w.topics.find(n=>n.id===id).completed,false);assert.equal(w.topics.find(n=>n.id===id).status,'learning');
});
test('approved AI tasks inherit existing topic progress; drafts do not change it',()=>{
 const w=fixture(),first=w.topics.find(n=>n.type==='task');setTopicProgress(w,first.id,{completed:true});
 let i=0;const proposal=createProposal(w,w.roadmaps.find(b=>b.sections.some(s=>s.topicIds.includes(first.id))).id,'repeat topic',{tasks:[{key:'repeat',title:first.title,objective:'Revisit',lesson:'',icon:''}],edges:[]},()=>`draft-${++i}`);
 w.proposals=[proposal];const approved=approveProposal(w,proposal.id),copy=approved.topics.find(n=>n.id===proposal.tasks[0].id);
 assert.equal(copy.topicId,first.topicId);assert.equal(copy.completed,true);assert.equal(w.topics.length+1,approved.topics.length);
});
test('shared identities and progress survive repository reloads; invalid references are rejected',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'atlas-identity-'));
 try{
  const repo=new JsonRepository(path.join(dir,'workspace.json'),seed),w=await repo.load(),first=w.topics.find(n=>n.type==='task');
  const copy=duplicate(w,first);ensureTopicIdentities(w);setTopicProgress(w,copy.id,{completed:true});
  const saved=await repo.save(w,w.revision),loaded=await repo.load();
  assert.deepEqual(loaded.knowledgeTopics,saved.knowledgeTopics);assert.equal(loaded.topics.find(n=>n.id===first.id).completed,true);
  loaded.topics[0].topicId='missing';assert.throws(()=>validateWorkspace(loaded),/shared topic reference/);
 }finally{await rm(dir,{recursive:true});}
});
test('duplicate subjects inherit the first subject progress while keeping their roadmaps',()=>{
 const w=fixture(),first=w.topics.find(n=>n.type==='subject');
 const copy=duplicate(w,first);copy.childRoadmapId='copy-board';
 w.roadmaps.push({id:'copy-board',title:copy.title,sections:[{id:'copy-section',title:'Nodes',topicIds:[]}],edges:[]});
 for(const n of w.topics.filter(n=>n.type==='task'))setTopicProgress(w,n.id,{completed:true});
 ensureTopicIdentities(w);assert.equal(copy.topicId,first.topicId);assert.equal(copy.completed,true);assert.notEqual(copy.childRoadmapId,first.childRoadmapId);
 validateWorkspace(w);
});
