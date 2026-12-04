import test from 'node:test';
import assert from 'node:assert/strict';
import {routeConnections,segmentEntersRectangle} from '../public/routing.js';

const board={edges:[{from:'a',to:'b'},{from:'a',to:'c'},{from:'b',to:'d'},{from:'c',to:'d'},{from:'a',to:'d'}]};
const rectangles=[
 {id:'a',x:300,y:800,width:84,height:84,circular:true},
 {id:'b',x:160,y:550,width:84,height:84,circular:true},
 {id:'c',x:440,y:550,width:84,height:84,circular:true},
 {id:'d',x:300,y:300,width:84,height:84,circular:true},
].map(rect=>({...rect,label:{left:rect.x-50,right:rect.x+134,top:rect.y+100,bottom:rect.y+174}}));
const segments=route=>route.points.slice(1).map((point,index)=>[route.points[index],point]);
const intersects=segmentEntersRectangle;
test('routes branches and shared prerequisites around node bodies and labels',()=>{
 const routes=routeConnections(board,rectangles);
 assert.equal(routes.length,board.edges.length);
 for(const route of routes){
  assert.ok(route.path.startsWith('M'));
  for(const [a,b] of segments(route)){
   for(const rect of rectangles){
    assert.equal(intersects(a,b,rect.label),false,`Arrow ${route.index} crosses label ${rect.id}`);
    // Circular source/target boundary stubs may be inside their bounding boxes.
    if(rect.id===route.edge.from||rect.id===route.edge.to)continue;
    assert.equal(intersects(a,b,{left:rect.x,right:rect.x+rect.width,top:rect.y,bottom:rect.y+rect.height}),false);
   }
  }
 }
});
test('parallel prerequisite routes use separate ports and avoid collinear overlaps',()=>{
 const routes=routeConnections(board,rectangles);
 assert.equal(new Set(routes.filter(route=>route.edge.from==='a').map(route=>route.start.x)).size,3);
 for(let i=0;i<routes.length;i++)for(let j=i+1;j<routes.length;j++){
  for(const [a,b] of segments(routes[i]))for(const [c,d] of segments(routes[j])){
   const vertical=a.x===b.x&&c.x===d.x&&a.x===c.x;
   const horizontal=a.y===b.y&&c.y===d.y&&a.y===c.y;
   if(!vertical&&!horizontal)continue;
   const values=vertical?[a.y,b.y,c.y,d.y]:[a.x,b.x,c.x,d.x];
   const overlap=Math.min(Math.max(values[0],values[1]),Math.max(values[2],values[3]))-Math.max(Math.min(values[0],values[1]),Math.min(values[2],values[3]));
   assert.ok(overlap<=0,`Arrows ${i} and ${j} overlap`);
  }
 }
 assert.deepEqual(routeConnections({edges:[]},rectangles),[]);
});

test('unobstructed diagonal connections take the direct shortest route',()=>{
 const rects=[{id:'a',x:0,y:400,width:84,height:84,circular:true},{id:'b',x:250,y:100,width:84,height:84,circular:true}];
 const [route]=routeConnections({edges:[{from:'a',to:'b'}]},rects);
 assert.equal(route.points.length,2);
 const length=Math.hypot(route.end.x-route.start.x,route.end.y-route.start.y);
 assert.ok(Math.abs(length-(Math.hypot(250,300)-84))<1e-6);
});
test('blocked direct connections take a short diagonal detour',()=>{
 const rects=[{id:'a',x:200,y:600,width:84,height:84,circular:true},{id:'b',x:200,y:0,width:84,height:84,circular:true},{id:'obstacle',x:200,y:300,width:84,height:84,circular:true}];
 const [route]=routeConnections({edges:[{from:'a',to:'b'}]},rects);
 assert.ok(route.points.length>2);
 const length=segments(route).reduce((sum,[a,b])=>sum+Math.hypot(a.x-b.x,a.y-b.y),0);
 assert.ok(length<560,`Unnecessary detour: ${length}`);
});

test('identical node centers produce finite distinct ports',()=>{
 const rects=['a','b'].map(id=>({id,x:0,y:0,width:84,height:84,circular:true}));
 const [route]=routeConnections({edges:[{from:'a',to:'b'}]},rects);
 assert.ok(route.points.every(point=>Number.isFinite(point.x)&&Number.isFinite(point.y)));
 assert.notDeepEqual(route.start,route.end);
 assert.doesNotMatch(route.path,/NaN|Infinity/);
});
