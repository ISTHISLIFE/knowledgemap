import test from 'node:test';
import assert from 'node:assert/strict';
import {convertTaskToSubject,completionResolver,nodeReadiness,boardIds,ensureTopicIdentities,setTopicProgress,linkNodeTopic} from '../public/model.js';
import {validateWorkspace,JsonRepository} from '../src/repository.mjs';
import {todayRecommendations} from '../public/today.js';
import {seed} from '../src/seed.mjs';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
const fixture=()=>validateWorkspace(seed);
const resolve=w=>id=>w.topics.find(n=>n.id===id);
function addTask(w,boardId,id){
 const task={...structuredClone(w.topics.find(n=>n.type==='task')),id,title:id,notes:'',sources:[],status:'new',completed:false,reviewAt:null};delete task.topicId;
 w.topics.push(task);w.roadmaps.find(b=>b.id===boardId).sections[0].topicIds.push(id);ensureTopicIdentities(w);return task;
}
function convert(w,id){let i=0;return convertTaskToSubject(w,id,()=>`${id}-nested-${++i}`);}
test('conversion preserves notes, resources, history and arrows, while resetting completion for its new roadmap',()=>{
 const w=fixture(),task=w.topics.find(n=>n.id==='vectors');
 task.notes='Keep my explanation';task.sources=[{title:'Reference',url:'https://example.com'}];
 w.attempts=[{id:'reflection',topicId:task.id,answer:'My answer',rating:'confident',at:new Date().toISOString()}];
 setTopicProgress(w,task.id,{completed:true});
 const parent=w.roadmaps.find(b=>boardIds(b).includes(task.id)),edges=structuredClone(parent.edges),attempts=structuredClone(w.attempts);
 const converted=convert(w,task.id),subject=resolve(converted)(task.id);
 assert.equal(subject.type,'subject');assert.equal(subject.completed,false);assert.notEqual(subject.topicId,task.topicId);
 assert.equal(subject.notes,task.notes);assert.deepEqual(subject.sources,task.sources);assert.deepEqual(converted.attempts,attempts);
 assert.deepEqual(converted.roadmaps.find(b=>b.id===parent.id).edges,edges);
 assert.equal(w.roadmaps.length+1,converted.roadmaps.length);assert.equal(task.type,'task');
 validateWorkspace(converted);
 assert.throws(()=>setTopicProgress(converted,subject.id,{completed:true}),/Only task/);
});
test('dependents unlock only after every contained task completes, and re-lock if a child becomes incomplete',()=>{
 let w=convert(fixture(),'vectors');const subject=resolve(w)('vectors'),parent=w.roadmaps.find(b=>boardIds(b).includes(subject.id));
 const dependent=resolve(w)(parent.edges.find(e=>e.from===subject.id).to);
 addTask(w,subject.childRoadmapId,'child-one');addTask(w,subject.childRoadmapId,'child-two');
 assert.equal(nodeReadiness(parent,dependent,resolve(w),w).state,'blocked');
 setTopicProgress(w,'child-one',{completed:true});assert.equal(subject.completed,false);
 setTopicProgress(w,'child-two',{completed:true});assert.equal(subject.completed,true);
 assert.notEqual(nodeReadiness(parent,dependent,resolve(w),w).state,'blocked');
 setTopicProgress(w,'child-one',{completed:false});assert.equal(subject.completed,false);
 assert.equal(nodeReadiness(parent,dependent,resolve(w),w).state,'blocked');
 const ready=todayRecommendations(w).find(group=>group.title==='Ready to start');
 assert.ok(!ready.items.some(item=>item.id===dependent.id));
});
test('nested and empty subjects cannot be bypassed by stale completion flags',()=>{
 let w=convert(fixture(),'vectors');let parent=resolve(w)('vectors');
 addTask(w,parent.childRoadmapId,'nested');w=convert(w,'nested');parent=resolve(w)('vectors');const nested=resolve(w)('nested');
 addTask(w,parent.childRoadmapId,'done-leaf');setTopicProgress(w,'done-leaf',{completed:true});
 parent.completed=true;nested.completed=true;assert.equal(completionResolver(w)(parent),false);
 ensureTopicIdentities(w);assert.equal(parent.completed,false);assert.equal(nested.completed,false);
 addTask(w,nested.childRoadmapId,'deep-leaf');setTopicProgress(w,'deep-leaf',{completed:true});
 assert.equal(parent.completed,true);assert.equal(nested.completed,true);
 setTopicProgress(w,'deep-leaf',{completed:false});assert.equal(parent.completed,false);
 validateWorkspace(w);
});
test('converting one shared task placement does not convert or reset the other placements',()=>{
 const w=fixture(),first=resolve(w)('vectors'),parent=w.roadmaps.find(b=>boardIds(b).includes(first.id));
 const copy=addTask(w,parent.id,'same-topic');linkNodeTopic(w,copy.id,first.topicId);setTopicProgress(w,copy.id,{completed:true});
 const converted=convert(w,first.id),remaining=resolve(converted)(copy.id);
 assert.equal(remaining.type,'task');assert.equal(remaining.completed,true);assert.equal(remaining.topicId,first.topicId);
 assert.equal(resolve(converted)(first.id).completed,false);validateWorkspace(converted);
});
test('converted subject completion survives repository reloads',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'atlas-convert-'));
 try{
  const repo=new JsonRepository(path.join(dir,'workspace.json'),seed);let w=convert(await repo.load(),'vectors');
  addTask(w,resolve(w)('vectors').childRoadmapId,'inside');setTopicProgress(w,'inside',{completed:true});
  await repo.save(w,w.revision);const loaded=await repo.load();assert.equal(resolve(loaded)('vectors').completed,true);
 }finally{await rm(dir,{recursive:true});}
});

test('unfinished subjects also gate later tasks behind previously completed intermediate tasks',()=>{
 const w=convert(fixture(),'vectors'),subject=resolve(w)('vectors'),board=w.roadmaps.find(b=>boardIds(b).includes(subject.id));
 const middle=resolve(w)(board.edges.find(e=>e.from===subject.id).to);
 setTopicProgress(w,middle.id,{completed:true});
 const later=addTask(w,board.id,'later-task');board.edges.push({from:middle.id,to:later.id});
 assert.ok(nodeReadiness(board,later,resolve(w),w).blockers.some(n=>n.id===subject.id));
 assert.ok(!todayRecommendations(w).find(g=>g.title==='Ready to start').items.some(n=>n.id===later.id));
 addTask(w,subject.childRoadmapId,'required-child');setTopicProgress(w,'required-child',{completed:true});
 assert.equal(nodeReadiness(board,later,resolve(w),w).state,'ready');
});
