import test from 'node:test';
import assert from 'node:assert/strict';
import {todayRecommendations} from '../public/today.js';
import {setTopicProgress,linkNodeTopic} from '../public/model.js';
import {validateWorkspace} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';

test('Today prioritizes due reviews, active work and ready tasks within a bounded, explained list',()=>{
  const workspace=validateWorkspace(seed);
  const now=Date.parse('2026-12-04T10:00:00Z');
  setTopicProgress(workspace,'vectors',{reviewAt:'2026-12-01T10:00:00Z',completed:true});
  setTopicProgress(workspace,'matrices',{reviewAt:'2026-12-02T10:00:00Z'});
  setTopicProgress(workspace,'project',{reviewAt:'2026-12-03T10:00:00Z'});
  const groups=todayRecommendations(workspace,now);
  assert.deepEqual(groups.map(group=>group.items.map(item=>item.id)),[['vectors','matrices'],['magnitude'],['operations']]);
  assert.ok(groups.flatMap(group=>group.items).every(item=>item.boardId==='linear'&&item.reason.includes(' ')));
  linkNodeTopic(workspace,'magnitude',workspace.topics[0].topicId);
  assert.ok(!todayRecommendations(workspace,now).flatMap(group=>group.items).some(item=>item.id==='magnitude'));
});
