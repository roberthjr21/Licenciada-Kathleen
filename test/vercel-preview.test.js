import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {test} from 'node:test';
import sharp from 'sharp';
import {createHomenaje} from '../api/homenaje.js';
import {privateAlbum} from '../lib/vercel-store.js';

const hostname = 'kathleen-test-preview.vercel.app';
const origin = 'https://' + hostname;
const env = {VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: hostname, KATHLEEN_READ_WRITE_TOKEN: 'test-only-key'};

function fakeBlob() {
  const records = new Map();
  let revision = 0;
  return {
    async get(path, {access, ifNoneMatch}) {
      assert.equal(access, 'private');
      const record = records.get(path);
      if (!record) return null;
      if (record.etag === ifNoneMatch) return {statusCode: 304};
      return {stream: new Response(record.body).body, blob: {etag: record.etag}};
    },
    async put(path, body, {access, allowOverwrite, ifMatch}) {
      assert.equal(access, 'private');
      const record = records.get(path);
      if ((record && !allowOverwrite) || (ifMatch && ifMatch !== record?.etag)) throw new Error('already exists');
      records.set(path, {body, etag: String(++revision)});
    },
    async del(path) {
      records.delete(path);
    }
  };
}

function fixture() {
  const blob = fakeBlob();
  const site = createHomenaje(env, token => privateAlbum(token, blob));
  function call(path, cookie, init = {}) {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('Cookie', cookie);
    return site.fetch(new Request(origin + path, {...init, headers}));
  }
  async function newBrowser() {
    const res = await call('/api/homenaje?__homenaje_path=/');
    assert.equal(res.status, 200);
    const cookie = res.headers.get('Set-Cookie');
    assert.match(cookie, /HttpOnly; Secure; SameSite=Lax/);
    assert.match(await res.text(), /Licenciada Kathleen/);
    return cookie.split(';')[0];
  }
  return {site, call, newBrowser};
}

test('preview host, rewrite and signed ownership cookie', async () => {
  const {site, call, newBrowser} = fixture();
  assert.equal((await site.fetch(new Request('https://licenciada-kathleen.vercel.app/'))).status, 404);
  assert.equal((await createHomenaje({...env, VERCEL_ENV: 'production'}).fetch(new Request(origin))).status, 404);
  assert.equal((await call('/api/fotos')).status, 401);
  const cookie = await newBrowser();
  const tampered = cookie.replace(/.$/, end => end === 'A' ? 'B' : 'A');
  assert.equal((await call('/api/fotos', tampered)).status, 401);
  const asset = await call('/api/homenaje?__homenaje_path=/media/recuerdo-09.webp', cookie);
  assert.equal(asset.headers.get('Content-Type'), 'image/webp');
  assert.ok((await asset.arrayBuffer()).byteLength > 1000);
});

test('two browsers share updates and downloads, with ownership enforced on removal', async () => {
  const {call, newBrowser} = fixture();
  const [author, guest] = await Promise.all([newBrowser(), newBrowser()]);
  const id = randomUUID();
  const jpeg = await sharp({create: {width: 30, height: 20, channels: 3, background: '#e8dce9'}})
    .withExif({IFD0: {Artist: 'Sensitive test metadata'}}).jpeg().toBuffer();
  const body = JSON.stringify({id, caption: 'Para Kathleen <3', foto: jpeg.toString('base64')});
  const request = (cookie, customOrigin = origin) => call('/api/fotos', cookie, {
    method: 'POST', body, headers: {origin: customOrigin, 'Content-Type': 'application/json'}
  });
  const stream = await call('/api/fotos/eventos', guest);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  async function albumEvent() {
    for (;;) {
      const chunk = await reader.read();
      assert.equal(chunk.done, false);
      const event = decoder.decode(chunk.value).split('\n').find(line => line.startsWith('data: '));
      if (event) return JSON.parse(event.slice(6));
    }
  }
  try {
    assert.deepEqual(await albumEvent(), {revision: 0, photos: []});
    assert.equal((await request(author, 'https://other.example')).status, 403);
    assert.equal((await request(author)).status, 201);
    assert.equal((await request(author)).status, 200);
    const shared = await albumEvent();
    assert.deepEqual(shared.photos.map(p => [p.id, p.caption, p.mine]), [[id, 'Para Kathleen <3', false]]);
    const downloaded = await call('/api/fotos/' + id + '/descargar', guest);
    assert.match(downloaded.headers.get('Content-Disposition'), /^attachment/);
    assert.equal((await sharp(Buffer.from(await downloaded.arrayBuffer())).metadata()).exif, undefined);
    const remove = cookie => call('/api/fotos/' + id, cookie, {method: 'DELETE', headers: {origin}});
    assert.equal((await remove(guest)).status, 404);
    assert.equal((await remove(author)).status, 204);
    assert.deepEqual(await albumEvent(), {revision: 2, photos: []});
    assert.equal((await call('/api/fotos/' + id, guest)).status, 404);
  } finally {
    await reader.cancel();
  }
});
