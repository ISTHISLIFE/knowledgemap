import test from 'node:test';
import assert from 'node:assert/strict';
import {createProposal, approveProposal, validateProposal, proposalBoard} from '../public/proposals.js';
import {assistantResponse} from '../src/assistant.mjs';
import {validateWorkspace} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';

function setup() {
  const workspace=validateWorkspace(seed);
  let number=0;
  const makeId=()=>`draft-${++number}`;
  const result={tasks:[{key:'a',title:'Explain a vector',objective:'Describe direction.',lesson:'A vector has direction.'},{key:'b',title:'Apply vector notation',objective:'Write coordinates.',lesson:'Try a two dimensional example.'}],edges:[{from:'vectors',to:'a'},{from:'a',to:'b'}]};
  return {workspace,makeId,result};
}

test('drafts overlay the board without entering approved nodes, attempts, or task totals',()=>{
  const {workspace,makeId,result}=setup();
  const before=structuredClone(workspace);
  const proposal=createProposal(workspace,'linear','Learn vectors',result,makeId);
  workspace.proposals=[proposal];
  validateWorkspace(workspace);
  assert.deepEqual(workspace.topics,before.topics);
  assert.deepEqual(workspace.roadmaps,before.roadmaps);
  assert.equal(proposalBoard(workspace,'linear').edges.length,before.roadmaps[0].edges.length+2);
  assert.equal(proposal.tasks.every(task=>task.pending),true);
});

test('approval is atomic and strips preview state, while preserving original knowledge',()=>{
  const {workspace,makeId,result}=setup();
  workspace.topics[0].notes='Personal explanation';
  const proposal=createProposal(workspace,'linear','Learn vectors',result,makeId);
  workspace.proposals=[proposal];
  const approved=approveProposal(workspace,proposal.id);
  validateWorkspace(approved);
  assert.equal(approved.proposals.length,0);
  assert.equal(approved.topics.length,workspace.topics.length+2);
  assert.equal(approved.topics[0].notes,'Personal explanation');
  assert.equal(approved.topics.at(-1).pending,undefined);
  assert.equal(workspace.proposals.length,1);
  assert.throws(()=>approveProposal(approved,proposal.id),/changed/);
});

test('retry replaces only the board proposal and invalid references and cycles are rejected',()=>{
  const {workspace,makeId,result}=setup();
  const first=createProposal(workspace,'linear','First draft',result,makeId);
  const second=createProposal(workspace,'linear','Make it practical',result,makeId);
  workspace.proposals=[second];
  validateWorkspace(workspace);
  assert.notEqual(first.id,second.id);
  const invalid=structuredClone(second);invalid.edges.push({from:'unknown',to:invalid.tasks[0].id});
  assert.throws(()=>validateProposal(workspace,invalid),/connection/);
  const cyclic=structuredClone(second);cyclic.edges.push({from:cyclic.tasks[1].id,to:'vectors'});
  assert.throws(()=>validateProposal(workspace,cyclic),/circular/);
  const wrongBoard=structuredClone(second);wrongBoard.boardId=workspace.rootRoadmapId;
  assert.throws(()=>validateProposal(workspace,wrongBoard),/connection/);
});

test('chat navigation works without an AI call, and model navigation ids are verified',async()=>{
  const {workspace}=setup();
  const response=await assistantResponse(workspace,{boardId:workspace.rootRoadmapId,message:'Open Linear algebra',intent:'chat'},()=>{throw new Error('Unexpected model call');});
  assert.equal(response.boardId,'linear');
  await assert.rejects(assistantResponse(workspace,{boardId:'linear',message:'Navigate somewhere',intent:'chat'},async()=>JSON.stringify({action:'navigate',boardId:'unknown',message:'Opened'})),/unknown subject/);
});
