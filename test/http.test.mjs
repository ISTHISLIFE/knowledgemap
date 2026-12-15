import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import {readJson, readVercelJson, requestUrl} from '../src/http.mjs';

function request(chunks, headers = {}) {
  return Object.assign(Readable.from(chunks), {
    headers: {'content-type':'application/json', host:'localhost:3017', ...headers},
    url:'/api/workspace',
  });
}

test('JSON is decoded after buffering split UTF-8 and budgeted in raw bytes', async () => {
  const bytes = Buffer.from(JSON.stringify({note:'方向 🧭'}));
  assert.deepEqual(await readJson(request([...bytes].map(byte => Buffer.of(byte))), bytes.length), {note:'方向 🧭'});
  await assert.rejects(readJson(request([bytes]), bytes.length - 1), {status:413});
  await assert.rejects(readJson(request([Buffer.of(0xff)])), {status:400});
  await assert.rejects(readJson(request([bytes], {'content-type':'text/plain'})), {status:415});
});

test('host and origin must agree with the actual allowed origin', () => {
  const origins = ['http://localhost:3017', 'http://127.0.0.1:3017'];
  assert.equal(requestUrl(request([], {origin:origins[0]}), origins, true).pathname, '/api/workspace');
  assert.throws(() => requestUrl(request([]), origins, true), {status:403});
  assert.throws(() => requestUrl(request([], {origin:origins[1]}), origins), {status:403});
  assert.throws(() => requestUrl(request([], {host:'atlas.invalid', origin:origins[0]}), origins), {status:403});
  assert.throws(() => requestUrl({...request([]), url:'//atlas.invalid/api/workspace'}, origins), {status:400});
});

test('Vercel JSON helpers accept parsed or replayed requests and enforce a byte budget', async () => {
  const parsed = {note:'\u65b9\u5411 \u{1f9ed}'};
  const json = JSON.stringify(parsed);
  const size = Buffer.byteLength(json);
  const consumed = (body, headers) => Object.defineProperty(Object.assign(request([],headers),{body}),'readableEnded',{value:true});
  assert.deepEqual(await readVercelJson(consumed(parsed),size),parsed);
  await assert.rejects(readVercelJson(consumed(parsed),size-1),{status:413});
  await assert.rejects(readVercelJson(consumed(parsed,{'content-length':size+1}),size),{status:413});
  await assert.rejects(readVercelJson(consumed([parsed]),size),{status:400});
  const replayed = () => request(json.split(''));
  assert.deepEqual(await readVercelJson(replayed(),size),parsed);
  await assert.rejects(readVercelJson(replayed(),size-1),{status:413});
  await assert.rejects(readJson(replayed(),size),{status:400});
  const invalid = Object.defineProperty(request([]),'body',{get(){throw new SyntaxError('Invalid JSON');}});
  await assert.rejects(readVercelJson(invalid),{status:400});
});
