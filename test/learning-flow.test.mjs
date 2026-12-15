import test from 'node:test';
import assert from 'node:assert/strict';
import {fixedLevelPositions,snapLevelPosition,nodeReadiness} from '../public/model.js';
const board={sections:[{topicIds:['a','b','c','d','e']}],edges:[{from:'a',to:'b'},{from:'a',to:'c'},{from:'b',to:'d'},{from:'c',to:'d'}]};
const nodes=new Map(board.sections[0].topicIds.map(id=>[id,{id,type:'task',status:'new',completed:false,notes:''}]));
test('fixed levels ignore legacy vertical placements, align roots and siblings, and preserve column preferences',()=>{
 const copies=new Map([...nodes].map(([id,n])=>[id,structuredClone(n)]));
 copies.get('a').upwardPositions={quest:{x:503,y:10}};
 const positions=fixedLevelPositions(board,id=>copies.get(id));
 assert.equal(positions.get('a').x,500);
 assert.equal(positions.get('a').y,positions.get('e').y);
 assert.equal(positions.get('b').y,positions.get('c').y);
 for(const edge of board.edges)assert.ok(positions.get(edge.from).y>positions.get(edge.to).y);
 for(const p of positions.values())assert.equal(p.x%20,0);
 const added={...board,edges:[...board.edges,{from:'d',to:'e'}]};
 const next=fixedLevelPositions(added,id=>copies.get(id));assert.ok(next.get('d').y>next.get('e').y);
});
test('snapping locks the prerequisite level, finds an unoccupied slot and rejects a full row',()=>{
 const point=snapLevelPosition({x:245,y:9999},380,[{x:240,y:380}]);
 assert.equal(point.y,380);assert.equal(point.x%20,0);assert.ok(Math.abs(point.x-240)>=160);
 assert.deepEqual(snapLevelPosition({x:-50,y:0},160,[]),{x:0,y:160});
 assert.throws(()=>snapLevelPosition({x:0},160,[{x:0,y:160}],{gap:160,maxX:80}),/no free/);
});
test('readiness requires every prerequisite and reacts when completion is reversed',()=>{
 const copies=new Map([...nodes].map(([id,n])=>[id,structuredClone(n)])),resolve=id=>copies.get(id);
 assert.equal(nodeReadiness(board,resolve('a'),resolve).state,'ready');
 assert.equal(nodeReadiness(board,resolve('d'),resolve).blockers.length,2);
 resolve('b').completed=true;assert.equal(nodeReadiness(board,resolve('d'),resolve).state,'blocked');
 resolve('c').completed=true;assert.equal(nodeReadiness(board,resolve('d'),resolve).state,'ready');
 resolve('d').status='learning';assert.equal(nodeReadiness(board,resolve('d'),resolve).state,'in-progress');
 resolve('c').completed=false;assert.equal(nodeReadiness(board,resolve('d'),resolve).state,'blocked');
 resolve('d').completed=true;assert.equal(nodeReadiness(board,resolve('d'),resolve).state,'complete');
 assert.equal(nodeReadiness(board,{...resolve('d'),pending:true},resolve).state,'draft');
});
test('card levels keep wide nodes apart even when saved columns collide',()=>{
 const copies=new Map([...nodes].map(([id,n])=>[id,{...n,upwardPositions:{cards:{x:200,y:0}}}]));
 const positions=fixedLevelPositions(board,id=>copies.get(id),'cards');
 assert.ok(Math.abs(positions.get('b').x-positions.get('c').x)>=320);
 assert.ok(positions.get('a').y-positions.get('b').y>=320);
});
