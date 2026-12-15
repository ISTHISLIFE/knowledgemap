import test from 'node:test';
import assert from 'node:assert/strict';
import {createSessionClient} from '../public/session.js';

const response = (status,body) => Response.json(body,{status});
const expired = () => response(401,{code:'session_required'});
const changed = () => response(409,{error:'The signed-in account changed.'});
const gate = () => Promise.withResolvers();

function sharedLocks() {
  let previous = Promise.resolve();
  return {request(name, operation) {
    assert.equal(name,'atlas-session');
    const next = previous.then(operation);
    previous = next.catch(() => {});
    return next;
  }};
}

test('a late expiry from account A does not replay its write after sign-in to B', async () => {
  const delayed = gate();
  const requests = [];
  let signedIn = 'a';
  const fetch = async (url, {method,headers}) => {
    requests.push([url,method,headers['X-Atlas-Account']]);
    if (url === '/api/workspace') { await delayed.promise; return expired(); }
    if (url === '/api/auth') { signedIn = 'b'; return response(200,{account:{id:signedIn}}); }
    return headers['X-Atlas-Account'] === signedIn ? response(200,{account:{id:signedIn}}) : changed();
  };
  const locks = sharedLocks(), tabA = createSessionClient(fetch,locks), tabB = createSessionClient(fetch,locks);
  const write = tabA.request('/api/workspace',{method:'PUT',body:'{}'},'a');
  await tabB.change({action:'sign-in'});
  delayed.resolve();
  await assert.rejects(write,{status:409});
  assert.deepEqual(requests,[['/api/workspace','PUT','a'],['/api/auth','POST',undefined],['/api/session','POST','a']]);
});

test('session rotation and sign-in are serialized across tabs, and a retry keeps its account header', async () => {
  const started = gate(), rotation = gate(), signedIn = gate();
  let active = 'a', attempts = 0;
  const fetch = async (url,{headers,body}) => {
    if (url === '/api/session') {
      started.resolve();await rotation.promise;
      active = 'a';
      return response(200,{account:{id:active}});
    }
    if (url === '/api/auth') {
      active = 'b';signedIn.resolve();return response(200,{account:{id:active}});
    }
    assert.equal(headers['X-Atlas-Account'],'a');
    assert.equal(body,'{"change":true}');
    if (++attempts === 1) return expired();
    await signedIn.promise;
    return changed();
  };
  const locks = sharedLocks(), tabA = createSessionClient(fetch,locks), tabB = createSessionClient(fetch,locks);
  const pending = tabA.request('/api/workspace',{method:'PUT',body:'{"change":true}'},'a');
  await started.promise;
  const login = tabB.change({action:'sign-in'});
  await Promise.resolve();
  assert.equal(active,'a');
  rotation.resolve();
  await login;
  await assert.rejects(pending,{status:409});
  assert.equal(attempts,2);
  assert.equal(active,'b');
});

test('a pre-operation expiry retries once, while other errors and lockless tabs never replay a write', async () => {
  for (const [failure,locks,writes,refreshes] of [
    [expired,sharedLocks(),2,1],
    [() => response(401,{error:'Other failure'}),sharedLocks(),1,0],
    [expired,undefined,1,0],
  ]) {
    let attempts=0, rotations=0;
    const client=createSessionClient(async url=>{
      if(url==='/api/session'){rotations++;return response(200,{account:{id:'a'}});}
      attempts++;return failure();
    },locks);
    await assert.rejects(client.request('/api/workspace',{method:'PUT'},'a'),{status:401});
    assert.deepEqual([attempts,rotations],[writes,refreshes]);
  }
});
