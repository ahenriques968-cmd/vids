import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { paypalPurchaseLabel } from '../paypal-label.js';
import { registerPaypalRoutes } from '../paypal-checkout.js';

test('PayPal product labels use the requested brand and three digits, stable for a retried order', () => {
  for (const key of ['order-one', 'order-two', 'order-three']) {
    assert.match(paypalPurchaseLabel(key), /^Alpha Agency \d{3}$/);
    assert.equal(paypalPurchaseLabel(key), paypalPurchaseLabel(key));
  }
});

test('legacy PayPal orders also use Alpha Agency labels while retaining actual product delivery', async () => {
  const env = { PAYPAL_CLIENT_ID: 'mock-client', PAYPAL_CLIENT_SECRET: 'mock-secret', PAYPAL_ENVIRONMENT: 'sandbox' };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const video = { id: 'registered-video', title: 'Actual video title', price: 35, is_active: true, is_free: false, product_link: 'https://content.example/folder' };
  const creates = [], records = [], orders = new Map();
  const app = express(); app.use(express.json());
  registerPaypalRoutes(app, {
    getVideoForCheckout: async id => id === video.id ? video : null,
    getAllVideosForBundle: async () => [video], getTelegramUsername: async () => 'main_support',
    recordPaypalPurchase: async (order, extras) => { records.push({ order, extras }); return { ok: true }; },
  });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith(base)) return originalFetch(input, init);
    assert.ok(url.startsWith('https://api-m.sandbox.paypal.com/'), 'Tests must not contact a live provider');
    const path = new URL(url).pathname;
    if (path === '/v1/oauth2/token') return Response.json({ access_token: 'mock-token' });
    if (path === '/v2/checkout/orders' && init.method === 'POST') {
      const body = JSON.parse(init.body); creates.push(body);
      const id = 'PAYPALORDER' + String(creates.length).padStart(6, '0');
      orders.set(id, { ...body, id, status: 'APPROVED' });
      return Response.json({ id, status: 'CREATED' });
    }
    if (path.endsWith('/capture')) {
      const order = orders.get(path.split('/').at(-2)); order.status = 'COMPLETED';
      order.purchase_units[0].payments = { captures: [{ id: 'CAPTURE-DEMO', status: 'COMPLETED', amount: { currency_code: 'USD', value: order.purchase_units[0].amount.value } }] };
      return Response.json(order);
    }
    return Response.json(orders.get(path.split('/').pop()));
  };
  try {
    for (const body of [{ video_id: video.id }, {}]) {
      const response = await fetch(base + '/api/paypal/orders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      assert.equal(response.status, 200); const created = await response.json();
      const unit = creates.at(-1).purchase_units[0];
      assert.match(unit.description, /^Alpha Agency \d{3}$/); assert.equal(unit.items[0].name, unit.description);
      assert.equal(unit.amount.value, body.video_id ? '35.00' : '100.00');
      assert.deepEqual(unit.amount.breakdown.item_total, unit.items[0].unit_amount);
      assert.doesNotMatch(JSON.stringify(creates.at(-1)), /Actual video title|All Content Promo/);
      const captured = await fetch(base + '/api/paypal/orders/' + created.id + '/capture', { method: 'POST' });
      assert.equal(captured.status, 200);
      assert.equal(records.at(-1).extras.title, body.video_id ? video.title : 'All Content Promo');
      const success = await (await fetch(base + '/api/paypal/success?order_id=' + created.id)).json();
      assert.equal(success.title, body.video_id ? video.title : 'All Content Promo');
      if (body.video_id) assert.equal(success.product_link, video.product_link);
    }
  } finally {
    globalThis.fetch = originalFetch; server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  }
});
