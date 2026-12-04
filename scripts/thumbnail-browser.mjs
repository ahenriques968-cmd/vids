// Browser verification with a synthetic local video and in-memory object storage.
// No production database, real Wasabi bucket or customer video is accessed.
import express from 'express';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { Readable } from 'node:stream';
import { createWasabiThumbnailStore, registerThumbnailRoutes, thumbnailSource } from '../wasabi-thumbnails.js';
import { registerThumbnailSourceRoute } from '../thumbnail-source.js';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
const objects = new Map(); let base, clip, sourceRequests = 0, invalidations = 0, signedSourceRequests = 0, authenticated = true;
const options = { storage: async () => ({ cfg: { signingReady: true, bucket: 'test-bucket', endpoint: 'https://s3.storage.test' }, client: {
  destroy() {}, async send(command) {
    if (command.constructor.name === 'PutObjectCommand') { objects.set(command.input.Key, command.input); return {}; }
    if (['GetObjectCommand', 'HeadObjectCommand'].includes(command.constructor.name)) {
      if (command.input.Key === 'videos/broken.webm') throw Object.assign(new Error('Missing source'), { name: 'NoSuchKey' });
      if (command.constructor.name === 'HeadObjectCommand') return { ContentType: 'video/webm', ContentLength: clip.length };
      sourceRequests++;
      const range = command.input.Range?.match(/^bytes=(\d+)-(\d*)$/);
      const start = range ? Number(range[1]) : 0, end = range?.[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
      return { ContentType: 'video/webm', ContentLength: end - start + 1, Body: Readable.from([clip.subarray(start, end + 1)]),
        ...(range ? { ContentRange: `bytes ${start}-${end}/${clip.length}` } : {}) };
    }
    return { Contents: [...objects].map(([Key, object]) => ({ Key, Size: object.Body.length })) };
  },
} }), sign: async (client, command) => base + '/objects/' + encodeURIComponent(command.input.Key) };
let store = createWasabiThumbnailStore(options);
const rows = [];
const enrich = row => ({ ...row, wasabi_video_key: row.video_file_id || '', poster_url: store.urlFor(row), thumbnail_source: thumbnailSource(row), thumbnail_generated: Boolean(store.urlFor(row)) });
const app = express();
const requireAdmin = (req, res, next) => authenticated ? next() : res.status(401).json({ error: 'Session expired' });
app.get('/api/admin/me', (req, res) => res.json({ user: authenticated ? { email: 'admin@example.test' } : null }));
app.get('/api/admin/settings', (req, res) => res.json({ telegram_username: 'test_support', crypto: [] }));
app.get('/api/admin/purchases', (req, res) => res.json({ purchases: [] }));
app.get('/api/admin/videos', requireAdmin, async (req, res) => { await store.refresh(); res.json({ videos: rows.map(enrich) }); });
app.get('/api/admin/videos/:id', requireAdmin, async (req, res) => { await store.refresh(); res.json({ video: enrich(rows.find(row => row.id === req.params.id)) }); });
registerThumbnailRoutes(app, { requireAdmin, fetchVideo: async id => ({ data: rows.find(row => row.id === id) }),
  store: { save: (...args) => store.save(...args) }, enrich, invalidate: () => invalidations++ });
registerThumbnailSourceRoute(app, { requireAdmin, fetchVideo: async id => ({ data: rows.find(row => row.id === id) }), storage: options.storage });
app.get('/api/signed-url', (req, res) => { signedSourceRequests++; res.json({ success: true, url: base.replace('127.0.0.1', 'localhost') + '/source-no-cors.webm' }); });
app.get('/source-no-cors.webm', (req, res) => res.type('video/webm').send(clip));
app.get('/source.webm', (req, res) => {
  sourceRequests++; res.set({ 'Content-Type': 'video/webm', 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' });
  const range = req.get('range')?.match(/^bytes=(\d+)-(\d*)$/);
  if (range) {
    const start = Number(range[1]), end = range[2] ? Math.min(Number(range[2]), clip.length - 1) : clip.length - 1;
    res.status(206).set('Content-Range', `bytes ${start}-${end}/${clip.length}`).send(clip.subarray(start, end + 1));
  } else res.send(clip);
});
app.get('/objects/*', (req, res) => { const object = objects.get(req.params[0]); object ? res.type('jpeg').send(object.Body) : res.sendStatus(404); });
const publicPath = fileURLToPath(new URL('../public/', import.meta.url));
app.get('/admin', (req, res) => res.sendFile(publicPath + '/admin.html'));
app.use(express.static(publicPath));
const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
base = 'http://127.0.0.1:' + server.address().port;
rows.push(...['one', 'two', 'broken'].map(id => ({ id, title: 'Synthetic video ' + id, price: 90, is_active: true,
  ...(id === 'two' ? { public_video_url: base.replace('127.0.0.1', 'localhost') + '/source.webm' } : { video_file_id: `videos/${id}.webm` }) })));
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_BROWSER_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_BROWSER_EXECUTABLE } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => ['127.0.0.1', 'localhost'].includes(new URL(route.request().url()).hostname) ? route.continue() : route.abort());
  await page.goto(base + '/admin'); await page.locator('[data-action="thumbnail"]').first().waitFor();
  console.log('Admin loaded without video downloads.');
  assert.equal(sourceRequests, 0, 'Admin must not download videos just to display its table.');
  clip = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270;
    const context = canvas.getContext('2d'), stream = canvas.captureStream(12), chunks = [];
    const started = performance.now();
    const draw = () => { context.fillStyle = performance.now() - started < 2000 ? '#ff0000' : '#0000ff'; context.fillRect(0, 0, 480, 270); };
    draw(); const timer = setInterval(draw, 50);
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8' });
    recorder.ondataavailable = event => chunks.push(event.data);
    const complete = new Promise(resolve => { recorder.onstop = resolve; }); recorder.start(250);
    await new Promise(resolve => setTimeout(resolve, 4300)); recorder.stop();
    await Promise.race([complete, new Promise((resolve, reject) => setTimeout(() => reject(new Error('Synthetic recorder timed out')), 10000))]);
    clearInterval(timer); stream.getTracks().forEach(track => track.stop());
    return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
  }));
  console.log('Synthetic video prepared: ' + clip.length + ' bytes.');
  await page.locator('tr[data-id="one"] [data-action="thumbnail"]').click();
  await page.waitForFunction(() => document.querySelector('tr[data-id="one"] [data-action="thumbnail"]').textContent.includes('Regenerar'));
  console.log('Thumbnail saved and linked.');
  assert.equal(objects.size, 1); assert.equal(invalidations, 1);
  assert.equal(signedSourceRequests, 0, 'Private thumbnail capture must not request cross-origin signed Wasabi URLs.');
  const pixel = await page.evaluate(async () => {
    const img = document.querySelector('tr[data-id="one"] img'); await img.decode();
    const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 270;
    const context = canvas.getContext('2d'); context.drawImage(img, 0, 0);
    return Array.from(context.getImageData(240, 135, 1, 1).data);
  });
  assert.ok(pixel[2] > 180 && pixel[0] < 50, 'The saved image must show the blue frame at 3s, not the red opening frame.');
  const requestsAfterGeneration = sourceRequests;
  store = createWasabiThumbnailStore(options);
  await page.reload(); await page.locator('tr[data-id="one"] img').waitFor({ state: 'visible' });
  assert.equal(sourceRequests, requestsAfterGeneration, 'Persisted thumbnails must reload without decoding the video.');
  await page.locator('#generate-thumbnails-btn').click();
  await page.waitForFunction(() => !document.getElementById('generate-thumbnails-btn').disabled);
  assert.equal(objects.size, 2); assert.equal(invalidations, 2);
  assert.match(await page.locator('#toast').textContent(), /1 gerada\(s\), 1 falhou/);
  assert.match(await page.locator('#toast').textContent(), /não encontrado no Wasabi/);
  assert.deepEqual(errors, []);
  const artifacts = new URL('../artifacts/', import.meta.url); await fs.mkdir(artifacts, { recursive: true });
  await page.screenshot({ path: fileURLToPath(new URL('admin-thumbnails.png', artifacts)), fullPage: true });
  authenticated = false;
  await page.locator('tr[data-id="one"] [data-action="thumbnail"]').click();
  await page.locator('#login-screen').waitFor({ state: 'visible' });
  assert.match(await page.locator('#toast').textContent(), /Sessão expirada/);
  assert.equal(objects.size, 2, 'Expired sessions must not generate or upload another image.');
  await page.reload(); await page.locator('#login-screen').waitFor({ state: 'visible' });
  console.log('Passed: same-origin private capture at 3s, public-source compatibility, persistence, missing-file errors and expired-session handling.');
} finally { await browser.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
