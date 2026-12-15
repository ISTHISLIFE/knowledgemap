import test from 'node:test';
import assert from 'node:assert/strict';
import {openTutorLoadingScreen} from '../public/tutor-launch.js';

function fixture({blocked=false}={}){
  const sent=[],navigated=[];
  let opened,closed=false,tick,watchCleared=false;
  const channel={postMessage:message=>sent.push(message),close:()=>closed=true};
  const target={closed:false,opener:{},location:{replace:url=>navigated.push(url)}};
  const loading=openTutorLoadingScreen('Vectors & matrices',{
    origin:'http://localhost:3002',makeId:()=> 'launch-fixture',
    open:url=>{opened=url;return blocked?null:target;},
    createChannel:name=>{assert.equal(name,'atlas-tutor-launch:launch-fixture');return channel;},
    watch:callback=>{tick=callback;return 42;},unwatch:timer=>{assert.equal(timer,42);watchCleared=true;},
  });
  return {loading,target,channel,sent,navigated,opened,tick,get closed(){return closed;},get watchCleared(){return watchCleared;}};
}

test('a real loading page opens before slow work and receives the current stage when ready',()=>{
  const f=fixture();
  assert.equal(f.opened,'http://localhost:3002/tutor-loading.html#launch=launch-fixture');
  assert.equal(f.target.opener,null);
  f.loading.update('Preparing your lesson…');
  // The child can finish loading after the parent's first progress update.
  f.channel.onmessage({data:{type:'ready'}});
  assert.deepEqual(f.sent.at(-1),{title:'Vectors & matrices',phase:'loading',message:'Preparing your lesson…'});
  assert.equal(f.loading.open('http://localhost:8000/?session=lesson-42'),true);
  assert.deepEqual(f.navigated,['http://localhost:8000/?session=lesson-42']);
  assert.equal(f.closed,true);assert.equal(f.watchCleared,true);
});

test('an early failure remains visible even if the loading page becomes ready later',()=>{
  const f=fixture();
  f.loading.fail('Tutor unavailable. Try again.');
  assert.equal(f.target.closed,false);assert.equal(f.closed,false);
  f.channel.onmessage({data:{type:'ready'}});
  assert.deepEqual(f.sent.at(-1),{title:'Vectors & matrices',phase:'error',message:'Tutor unavailable. Try again.'});
  f.channel.onmessage({data:{type:'rendered',phase:'error'}});
  assert.equal(f.closed,true);assert.equal(f.watchCleared,true);assert.deepEqual(f.navigated,[]);
});

test('closing the loading tab does not reopen or navigate it when the lesson completes',()=>{
  const f=fixture();f.target.closed=true;f.tick();
  assert.equal(f.closed,true);assert.equal(f.loading.open('http://localhost:8000/'),false);
  assert.deepEqual(f.navigated,[]);
});

test('blocked popups report an actionable error and release their channel',()=>{
  let closed=false;
  assert.throws(()=>openTutorLoadingScreen('Task',{
    origin:'http://localhost:3002',makeId:()=> 'blocked',open:()=>null,
    createChannel:()=>({close:()=>closed=true}),
  }),/Allow popups/);
  assert.equal(closed,true);
});
