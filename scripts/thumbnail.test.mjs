import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { createWasabiThumbnailStore, registerThumbnailRoutes, thumbnailSource } from '../wasabi-thumbnails.js';

function jpeg(width = 480, height = 270, variation = 0) {
  const bytes = Buffer.alloc(128, variation);
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255]).copy(bytes);
  bytes[126] = 0xff; bytes[127] = 0xd9;
  return bytes;
}
const row = { id: 'video-1', video_file_id: 'videos/one.mp4', poster_at: 1 };
function fixture() {
  const objects = new Map(), calls = [];
  let clock = Date.now(), failPut = false, failList = false;
  const storage = async () => ({ cfg: { signingReady: true, bucket: 'private-bucket' }, client: {
    destroy() {},
    async send(command) {
      calls.push(command);
      if (command.constructor.name === 'PutObjectCommand') {
        if (failPut) throw new Error('Simulated storage outage');
        objects.set(command.input.Key, { ...command.input, LastModified: new Date(++clock) }); return {};
      }
      if (failList) throw new Error('Simulated index outage');
      return { Contents: [...objects].map(([Key, object]) => ({ Key, Size: object.Body.length, LastModified: object.LastModified })) };
    },
  } });
  const sign = async (client, command) => 'https://storage.test/' + command.input.Key + '?expires=' + clock;
  const options = { storage, sign, now: () => clock, logger: { warn() {} } };
  return { objects, calls, options, store: createWasabiThumbnailStore(options),
    tick(ms) { clock += ms; }, failPut() { failPut = true; }, failList() { failList = true; } };
}

test('thumbnail association uses the video and source at 3s, independently of title and legacy frame settings', () => {
  const source = thumbnailSource(row);
  assert.match(source, /^[a-f0-9]{24}$/);
  assert.equal(thumbnailSource({ ...row, title: 'Renamed', poster_at: 10 }), source);
  assert.notEqual(thumbnailSource({ ...row, id: 'other-video' }), source);
  assert.notEqual(thumbnailSource({ ...row, video_file_id: 'videos/replacement.mp4' }), source);
});

test('saving a small JPEG stores it in Wasabi, links it immediately and survives a process restart', async () => {
  const h = fixture(), source = thumbnailSource(row);
  const saved = await h.store.save(row, source, jpeg());
  assert.match(saved.key, new RegExp('^thumbnails/' + source + '-\\d{13}-[a-f0-9]{16}\\.jpg$'));
  assert.equal(h.store.urlFor(row), saved.poster_url);
  assert.equal(h.store.urlFor({ ...row, video_file_id: 'replacement.mp4' }), '');
  const put = h.objects.get(saved.key);
  assert.equal(put.ContentType, 'image/jpeg'); assert.equal(put.Metadata['video-id'], row.id);
  const restarted = createWasabiThumbnailStore(h.options);
  await restarted.refresh();
  assert.equal(restarted.urlFor(row), saved.poster_url);
});

test('refreshes are shared, new images get different URLs, and an outage retains the previous thumbnail', async () => {
  const h = fixture();
  const first = await h.store.save(row, thumbnailSource(row), jpeg());
  const next = await h.store.save(row, thumbnailSource(row), jpeg(480, 270, 1));
  assert.notEqual(first.poster_url, next.poster_url); assert.equal(h.objects.size, 2);
  const restarted = createWasabiThumbnailStore(h.options);
  const before = h.calls.length;
  await Promise.all(Array.from({ length: 20 }, () => restarted.refresh()));
  assert.equal(h.calls.length - before, 1); assert.equal(restarted.urlFor(row), next.poster_url);
  h.failList(); h.tick(121000); await restarted.refresh();
  assert.equal(restarted.urlFor(row), next.poster_url);
  h.failPut(); await assert.rejects(h.store.save(row, thumbnailSource(row), jpeg()), /storage outage/);
  assert.equal(h.store.urlFor(row), next.poster_url);
});

test('changed sources, invalid JPEGs and wrong dimensions never upload or replace an image', async () => {
  const h = fixture();
  for (const [source, bytes] of [['wrong-source', jpeg()], [thumbnailSource(row), Buffer.from('<html>bad</html>')],
    [thumbnailSource(row), jpeg(1920, 1080)], [thumbnailSource(row), Buffer.alloc(600000)]]) {
    await assert.rejects(h.store.save(row, source, bytes));
  }
  assert.equal(h.calls.length, 0);
});

test('thumbnail upload requires admin authentication and never reports success after a failed write', async () => {
  const h = fixture(), app = express(); let invalidated = 0;
  registerThumbnailRoutes(app, {
    requireAdmin: (req, res, next) => req.get('cookie') === 'test=admin' ? next() : res.status(401).json({ error: 'Unauthorized' }),
    fetchVideo: async id => ({ data: id === row.id ? row : null }), store: h.store,
    enrich: video => ({ ...video, poster_url: h.store.urlFor(video) }), invalidate: () => invalidated++,
  });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const endpoint = `http://127.0.0.1:${server.address().port}/api/admin/videos/${row.id}/thumbnail?source=${thumbnailSource(row)}`;
  const send = (cookie, type = 'image/jpeg') => fetch(endpoint, { method: 'POST', headers: { Cookie: cookie, 'Content-Type': type }, body: jpeg() });
  try {
    assert.equal((await send('')).status, 401); assert.equal(h.objects.size, 0);
    assert.equal((await send('test=admin', 'text/plain')).status, 415);
    const response = await send('test=admin'); assert.equal(response.status, 200);
    assert.match((await response.json()).video.poster_url, /^https:\/\/storage.test\/thumbnails\//);
    assert.equal(invalidated, 1);
    h.failPut(); assert.equal((await send('test=admin')).status, 502); assert.equal(invalidated, 1);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
