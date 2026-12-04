import test from 'node:test';
import assert from 'node:assert/strict';
import {removeNode, restoreLastNode} from '../public/model.js';
import {validateWorkspace} from '../src/repository.mjs';
import {seed} from '../src/seed.mjs';

test('task deletion cleans references and undo restores notes, attempts, and arrows', () => {
  const original = validateWorkspace(seed);
  original.topics.find(node => node.id === 'vectors').notes = 'Keep this note';
  original.attempts.push({topicId:'vectors', answer:'Example', rating:'learning', at:new Date().toISOString()});
  const removed = removeNode(original, 'vectors');
  validateWorkspace(removed);
  assert.equal(removed.topics.some(node => node.id === 'vectors'), false);
  assert.equal(removed.attempts.length, 0);
  const restored = restoreLastNode(removed);
  validateWorkspace(restored);
  delete restored.trash;
  assert.deepEqual(restored.topics.sort((a,b)=>a.id.localeCompare(b.id)), original.topics.sort((a,b)=>a.id.localeCompare(b.id)));
  assert.deepEqual(restored.attempts, original.attempts);
  assert.equal(restored.roadmaps.find(board=>board.id==='linear').edges.length, original.roadmaps.find(board=>board.id==='linear').edges.length);
});

test('subject deletion removes its whole subtree and remains recoverable after serialization', () => {
  const original = validateWorkspace(seed);
  const subject = original.topics.find(node => node.type === 'subject');
  const removed = removeNode(original, subject.id);
  validateWorkspace(removed);
  assert.equal(removed.topics.length, 0);
  assert.equal(removed.roadmaps.length, 1);
  const restored = restoreLastNode(JSON.parse(JSON.stringify(removed)));
  validateWorkspace(restored);
  assert.deepEqual(restored.topics, original.topics);
  assert.equal(restored.roadmaps.length, original.roadmaps.length);
});
