import test from 'node:test';
import assert from 'node:assert/strict';
import {treeLayoutPositions} from '../public/model.js';

const graph=(ids,edges)=>({sections:[{topicIds:ids}],edges:edges.map(([from,to])=>({from,to}))});

test('tree layout centres parents over branches and orders every prerequisite before dependents',()=>{
 const board=graph(['a','b','c','d','e','f'],[['a','b'],['a','c'],['b','d'],['c','e'],['d','f'],['e','f']]);
 const positions=treeLayoutPositions(board);
 assert.equal(positions.size,6);
 for(const edge of board.edges)assert.ok(positions.get(edge.from).y>positions.get(edge.to).y);
 assert.equal(positions.get('a').x,(positions.get('b').x+positions.get('c').x)/2);
 assert.notEqual(positions.get('b').x,positions.get('c').x);
 assert.equal(new Set([...positions.values()].map(point=>`${point.x},${point.y}`)).size,6);
});

test('disconnected subjects have separate branches, and card spacing avoids overlapping cards',()=>{
 const positions=treeLayoutPositions(graph(['a','b','c'],[['a','b']]),{xGap:370,yGap:300});
 assert.ok(positions.get('a').y-positions.get('b').y>=300);
 assert.ok(Math.abs(positions.get('c').x-positions.get('a').x)>=370);
 assert.equal(positions.get('a').y,positions.get('c').y);
 assert.equal(treeLayoutPositions(graph([],[])).size,0);
 assert.throws(()=>treeLayoutPositions(graph(['a','b'],[['a','b'],['b','a']])),/circular/);
});
