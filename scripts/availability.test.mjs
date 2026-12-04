import { test } from 'node:test';
import assert from 'node:assert/strict';
import { healthTargets, startServiceKeepAlive } from '../service-availability.js';
import worker from '../ops/keep-warm-worker.js';

test('keep-alive accepts only configured HTTPS origins and never checkout or arbitrary request paths', () => {
  assert.deepEqual(healthTargets(['https://main.test', 'https://secure.test/', 'https://main.test']),
    ['https://main.test/api/health', 'https://secure.test/api/health']);
  assert.deepEqual(healthTargets(['http://main.test', 'https://user:pass@main.test', 'https://main.test/checkout', 'invalid', 'https://main.test?q=1']), []);
});

test('disabled keep-alive schedules nothing and sends no public requests', async () => {
  const keep = startServiceKeepAlive({ origins: ['https://main.test'], enabled: false,
    fetcher() { assert.fail('Disabled keep-alive must not fetch.'); }, scheduler: {} });
  assert.equal(keep.enabled, false); await keep.ping(); keep.stop();
});

test('enabled keep-alive schedules small health checks, deduplicates concurrent runs and cancels timers', async () => {
  const calls = [], timers = [], cleared = []; let finish;
  const blocker = new Promise(resolve => { finish = resolve; });
  const scheduler = { setTimeout(fn, ms) { timers.push(ms); return 1; }, setInterval(fn, ms) { timers.push(ms); return 2; },
    clearTimeout(id) { cleared.push(id); }, clearInterval(id) { cleared.push(id); } };
  const keep = startServiceKeepAlive({ origins: ['https://main.test', 'https://secure.test'], enabled: true, scheduler,
    fetcher: async (url, init) => { calls.push({ url, init }); await blocker; return new Response('{}'); } });
  const first = keep.ping(); await keep.ping();
  assert.equal(calls.length, 2); assert.deepEqual(timers, [15000, 600000]);
  finish(); await first;
  assert.ok(calls.every(call => call.url.endsWith('/api/health') && call.init.redirect === 'error'));
  keep.stop(); assert.deepEqual(cleared, [1, 2]);
});

test('external recovery worker runs only when enabled and visits only the two health endpoints', async () => {
  const original = globalThis.fetch, calls = [], tasks = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response('{}'); };
  const context = { waitUntil(task) { tasks.push(task); } };
  try {
    await worker.scheduled({}, { KEEP_WARM_ENABLED: 'false', TARGET_ORIGINS: 'https://main.test' }, context);
    assert.equal(calls.length, 0);
    await worker.scheduled({}, { KEEP_WARM_ENABLED: 'true', TARGET_ORIGINS: 'https://main.test,https://secure.test,https://other.test/checkout' }, context);
    await Promise.all(tasks);
    assert.deepEqual(calls.map(call => call.url), ['https://main.test/api/health', 'https://secure.test/api/health']);
    assert.ok(calls.every(call => call.init.redirect === 'error'));
  } finally { globalThis.fetch = original; }
});
