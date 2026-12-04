import test from 'node:test';
import assert from 'node:assert/strict';
import {generateStarter} from '../src/starter.mjs';
import {addStarter} from '../public/onboarding.js';
import {validateWorkspace} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';

test('the no-key starter is deterministic and produces a validated atomic addition',async()=>{
  const details={goal:'Explain photography exposure 📷',level:'Beginner',time:'20 minutes',refinement:'Add practice early'};
  const result=await generateStarter(details,null);
  assert.equal(result.source,'template');
  assert.deepEqual(result,await generateStarter(details,null));
  assert.match(result.draft.outcome,/photography exposure 📷/);
  const before=validateWorkspace(seed),copy=structuredClone(before);
  let count=0;
  const {workspace,boardId,firstTaskId}=addStarter(before,result.draft,()=>`new-${++count}`);
  const saved=validateWorkspace(workspace);
  const board=saved.roadmaps.find(item=>item.id===boardId);
  assert.equal(board.sections.length,2);
  assert.equal(board.sections[0].topicIds[0],firstTaskId);
  assert.equal(board.edges.length,3);
  assert.deepEqual(before,copy);
});

test('starter generation rejects invalid provider output and keeps approved state untouched',async()=>{
  const goal={goal:'Learn a new skill'};
  await assert.rejects(generateStarter(goal,async()=>'{"title":"Missing sections"}'),{status:502});
  await assert.rejects(generateStarter({goal:'  '},null),{status:400});
  const before=validateWorkspace(seed);
  const {draft}=await generateStarter(goal,null);
  draft.sections[0].topics[0].lesson=null;
  assert.throws(()=>addStarter(before,draft),/Invalid/);
  assert.equal(before.roadmaps.length,2);
});
