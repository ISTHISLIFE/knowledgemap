import test from 'node:test';
import assert from 'node:assert/strict';
import {MIN_ZOOM,MAX_ZOOM,wheelZoom,zoomOrigin,fittedCamera} from '../public/ergonomics.js';
test('wheel zoom is proportional, reversible, and handles pixel, line and page devices',()=>{
 const next=wheelZoom(1,120);assert.ok(next<1&&next>.5);
 assert.ok(Math.abs(wheelZoom(next,-120)-1)<1e-12);
 assert.equal(wheelZoom(1,3,1),wheelZoom(1,48,0));
 assert.equal(wheelZoom(1,1,2,600),wheelZoom(1,600,0));
 assert.equal(wheelZoom(MIN_ZOOM,1000),MIN_ZOOM);
 assert.equal(wheelZoom(MAX_ZOOM,-1000),MAX_ZOOM);
});
test('world point under cursor stays fixed through zoom, including translated or panned cameras',()=>{
 for(const oldZoom of [.001,.2,1,16])for(const newZoom of [.001,.5,2,16]){
  const origin={x:-327,y:190},anchor={x:743,y:412};
  const point={x:(anchor.x-origin.x)/oldZoom,y:(anchor.y-origin.y)/oldZoom};
  const next=zoomOrigin(oldZoom,newZoom,anchor,origin);
  assert.ok(Math.abs(next.x+point.x*newZoom-anchor.x)<1e-6);
  assert.ok(Math.abs(next.y+point.y*newZoom-anchor.y)<1e-6);
 }
});
test('fit includes distant nodes and respects panels without the old 35 percent floor',()=>{
 const content={x:4000,y:1500,width:19000,height:28000};
 const visible={left:360,right:900,top:100,bottom:700};
 const camera=fittedCamera(content,visible);
 assert.ok(camera.zoom<.035&&camera.zoom>=MIN_ZOOM);
 assert.ok(content.x*camera.zoom+camera.x>=visible.left);
 assert.ok((content.x+content.width)*camera.zoom+camera.x<=visible.right);
 assert.ok(content.y*camera.zoom+camera.y>=visible.top);
 assert.ok((content.y+content.height)*camera.zoom+camera.y<=visible.bottom);
});
