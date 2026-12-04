import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import express from 'express';
import { thumbnailSource } from '../wasabi-thumbnails.js';
import { registerThumbnailSourceRoute } from '../thumbnail-source.js';

const row = { id: 'registered-video', video_file_id: 'videos/registered/source.mp4' };
const video = Buffer.from('synthetic-video-for-range-testing');
async function withSource(options, run) {
  const record = options.row || row;
  const calls = [], bodies = []; let destroyed = 0, databaseReads = 0;
  const app = express();
  registerThumbnailSourceRoute(app, {
    timeoutMs: options.timeoutMs || 30000,
    requireAdmin: (req, res, next) => req.get('cookie') === 'admin=test' ? next() : res.status(401).json({ error: 'Unauthorized' }),
    fetchVideo: async id => { databaseReads++; return { data: id === record.id ? record : null }; },
    storage: async () => ({ cfg: { endpoint: 'https://s3.storage.test', bucket: 'configured-bucket', signingReady: true }, client: {
      destroy() { destroyed++; },
      async send(command, request) {
        calls.push(command);
        if (options.error) throw options.error;
        if (options.timeoutMs) return new Promise((resolve, reject) => request.abortSignal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true }));
        if (command.constructor.name === 'HeadObjectCommand') return { ContentLength: video.length, ContentType: 'video/mp4' };
        let start = 0, end = video.length - 1;
        if (command.input.Range) {
          const match = /bytes=(\d*)-(\d*)/.exec(command.input.Range);
          start = match[1] ? Number(match[1]) : video.length - Number(match[2]);
          end = match[1] && match[2] ? Number(match[2]) : end;
        }
        const bytes = video.subarray(start, end + 1);
        const Body = options.longStream ? new Readable({ read() { setTimeout(() => { if (!this.destroyed) this.push(Buffer.alloc(32768)); }, 5); } }) : Readable.from([bytes]);
        bodies.push(Body);
        return { Body, ContentType: 'video/mp4', ...(!options.longStream ? { ContentLength: bytes.length } : {}),
          ...(command.input.Range ? { ContentRange: `bytes ${start}-${end}/${video.length}` } : {}) };
      },
    } }),
  });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const url = base + '/api/admin/videos/' + record.id + '/thumbnail-source?source=' + thumbnailSource(record);
  const h = { calls, bodies, url, base, get destroyed() { return destroyed; }, get databaseReads() { return databaseReads; },
    get: (suffix = '', headers = {}, method = 'GET') => fetch(url + suffix, { method, headers: { Cookie: 'admin=test', ...headers } }) };
  try { await run(h); }
  finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}

test('private thumbnail source requires admin auth before any DB or storage request', async () => {
  await withSource({}, async h => {
    for (const suffix of ['', '&probe=1']) assert.equal((await h.get(suffix, { Cookie: '' })).status, 401);
    assert.equal(h.databaseReads, 0); assert.equal(h.calls.length, 0);
  });
});

test('same-origin streaming and range requests read only the registered Wasabi object', async () => {
  await withSource({}, async h => {
    const response = await h.get('&key=videos/other.mp4&url=https://untrusted.test');
    assert.equal(response.status, 200); assert.equal(await response.text(), video.toString());
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    assert.equal(response.headers.get('cache-control'), 'no-store, private');
    const range = await h.get('', { Range: 'bytes=2-6' });
    assert.equal(range.status, 206); assert.equal(range.headers.get('content-range'), `bytes 2-6/${video.length}`);
    assert.equal(await range.text(), video.subarray(2, 7).toString());
    const suffix = await h.get('', { Range: 'bytes=-4' }); assert.equal(await suffix.text(), video.subarray(-4).toString());
    assert.ok(h.calls.every(call => call.input.Key === row.video_file_id && call.input.Bucket === 'configured-bucket'));
  });
});

test('metadata probes and HEAD requests never download the video body', async () => {
  await withSource({}, async h => {
    const probe = await h.get('&probe=1'); assert.deepEqual(await probe.json(), { ok: true });
    const head = await h.get('', {}, 'HEAD'); assert.equal(head.status, 200); assert.equal(await head.text(), '');
    assert.equal(head.headers.get('content-length'), String(video.length));
    assert.ok(h.calls.every(call => call.constructor.name === 'HeadObjectCommand'));
    assert.equal(h.bodies.length, 0); assert.equal(h.destroyed, 2);
  });
});

test('registered Wasabi URLs use the configured bucket with fresh server auth; external URLs are never fetched by the proxy', async () => {
  for (const public_video_url of ['https://s3.storage.test/configured-bucket/videos/a%20b.mp4?X-Amz-Signature=expired',
    'https://configured-bucket.s3.storage.test/videos/a%20b.mp4?X-Amz-Signature=expired']) {
    await withSource({ row: { ...row, public_video_url } }, async h => {
      const response = await h.get(); assert.equal(response.status, 200); await response.arrayBuffer();
      assert.equal(h.calls[0].input.Key, 'videos/a b.mp4');
      assert.doesNotMatch(JSON.stringify(h.calls[0].input), /Signature|expired/);
    });
  }
  await withSource({ row: { ...row, public_video_url: 'https://external.test/video.mp4' } }, async h => {
    const response = await h.get('&probe=1'); assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, external: true });
    assert.equal((await h.get()).status, 400); assert.equal(h.calls.length, 0);
  });
});

test('malformed ranges and stale source identities are rejected before storage access', async () => {
  await withSource({}, async h => {
    for (const Range of ['bytes=5-2', 'bytes=0-1,3-4', 'bytes=-0', 'bytes=999999999999999999999-']) {
      assert.equal((await h.get('', { Range })).status, 416);
    }
    const wrong = await fetch(h.url.replace(thumbnailSource(row), 'invalid'), { headers: { Cookie: 'admin=test' } });
    assert.equal(wrong.status, 409); assert.equal(h.calls.length, 0);
  });
});

test('missing or forbidden files report safe errors without exposing signatures or storage URLs', async () => {
  for (const [name, status, expected] of [['NoSuchKey', 404, 404], ['AccessDenied', 403, 502]]) {
    const error = Object.assign(new Error('https://private.test/video?X-Amz-Signature=must-not-leak'), { name, $metadata: { httpStatusCode: status } });
    await withSource({ error }, async h => {
      const response = await h.get('&probe=1'); assert.equal(response.status, expected);
      const body = await response.text(); assert.doesNotMatch(body, /X-Amz|private.test|must-not-leak/);
      assert.match(body, name === 'NoSuchKey' ? /não encontrado/ : /recusou a leitura/);
      assert.equal(h.destroyed, 1);
    });
  }
});

test('disconnected clients and source timeouts release the storage stream and client', async () => {
  await withSource({ longStream: true }, async h => {
    const controller = new AbortController();
    const response = await fetch(h.url, { headers: { Cookie: 'admin=test' }, signal: controller.signal });
    const reader = response.body.getReader(); await reader.read(); controller.abort();
    for (let i = 0; i < 30 && h.destroyed === 0; i++) await new Promise(resolve => setTimeout(resolve, 10));
    assert.equal(h.destroyed, 1); assert.equal(h.bodies[0].destroyed, true);
  });
  await withSource({ timeoutMs: 25 }, async h => {
    const response = await h.get('&probe=1'); assert.equal(response.status, 504);
    assert.equal(h.destroyed, 1);
  });
});
