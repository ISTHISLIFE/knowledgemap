import test from 'node:test';
import assert from 'node:assert/strict';
import {connectionNeighborhood,popupPosition,WorkspaceHistory} from '../public/ergonomics.js';
test('focus follows prerequisites and dependents without leaking into sibling branches',()=>{
 const board={edges:[{from:'root',to:'a'},{from:'root',to:'sibling'},{from:'a',to:'b'},{from:'other',to:'b'},{from:'b',to:'final'}]};
 const context=connectionNeighborhood(board,'a');
 assert.deepEqual([...context.nodes].sort(),['a','b','final','root']);
 assert.deepEqual([...context.edges].sort(),[0,2,4]);
});
test('popup flips below top-edge nodes and stays within screen edges',()=>{
 const bounds={left:12,right:400,top:80,bottom:700};
 const top=popupPosition({left:0,width:40,top:90,bottom:130},{width:280,height:170},bounds);
 assert.equal(top.x,12);assert.equal(top.y,142);
 const right=popupPosition({left:380,width:40,top:650,bottom:690},{width:280,height:170},bounds);
 assert.equal(right.x,120);assert.equal(right.y,468);
});
test('history preserves prior snapshots and ignores revision-only saves',()=>{
 const history=new WorkspaceHistory(2),initial={revision:0,topics:[{id:'a',position:{x:100}}]};
 history.accept(initial,false);history.accept({...initial,revision:1});assert.equal(history.undo.length,0);
 const moved={revision:2,topics:[{id:'a',position:{x:500}}]};history.accept(moved);
 assert.equal(history.undo[0].topics[0].position.x,100);
 moved.topics[0].position.x=900;assert.equal(history.committed.topics[0].position.x,500);
 history.redo.push(initial);history.accept({revision:3,topics:[]});assert.equal(history.redo.length,0);
 history.accept(initial);assert.equal(history.undo.length,2);
 const length=history.undo.length;history.accept(moved,false);assert.equal(history.undo.length,length);
});
