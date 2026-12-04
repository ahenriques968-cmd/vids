import assert from 'node:assert/strict';
import express from 'express';
import { test } from 'node:test';
import { providerForAmount, registerCard2CryptoRoutes } from '../card2crypto.js';

test('Topper is the only provider for every supported order value', () => {
  assert.equal(providerForAmount(9.99), null);
  assert.equal(providerForAmount(10), 'topper');
  assert.equal(providerForAmount(49.99), 'topper');
  assert.equal(providerForAmount(50), 'topper');
  assert.equal(providerForAmount(100), 'topper');
});

test('hosted checkout uses server price, private callback token and selected single provider', async () => {
  const orders = new Map();
  const urls = [];
  const app = express(); app.use(express.json());
  registerCard2CryptoRoutes(app, {
    walletAddress: '0x2D09bc959c171005c4FB16683705136240E31648',
    publicSiteUrl: 'https://store.example',
    getOrder: async () => ({ amount: 24, title: 'From server', product_link: 'https://store.example/download' }),
    recordPending: async order => { orders.set(order.order_id, { ...order, status: 'pending' }); return { ok: true }; },
    completePayment: async () => ({ ok: true }),
    getPayment: async id => orders.get(id),
    fetchImpl: async input => {
      const url = new URL(input); urls.push(url);
      if (url.pathname.endsWith('/wallet.php')) return { ok: true, async json() { return { data: { address_in: '%2FqmLiHO0eXtJKmfbu8pp6gCLBnmeV6LowbE7k3eTv%2FD%2FUxdLIDvMA9EKsPbIPROvT5TM%2BD30U3kM2yJmY6%2BPvA%3D', polygon_address_in: '0xdeposit', ipn_token: 'private-token' } }; } };
      throw new Error('unexpected request');
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api/card2crypto/checkout`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ video_id: 'client-id', amount: 1, email: 'buyer@example.com' }),
    });
    const result = await response.json();
    assert.equal(response.status, 200);
    const checkout = new URL(result.url);
    assert.equal(checkout.origin, 'https://pay.card2crypto.org');
    assert.equal(checkout.searchParams.get('provider'), 'topper');
    assert.equal(checkout.searchParams.get('amount'), '24.00');
    assert.equal(checkout.searchParams.get('address'), '/qmLiHO0eXtJKmfbu8pp6gCLBnmeV6LowbE7k3eTv/D/UxdLIDvMA9EKsPbIPROvT5TM+D30U3kM2yJmY6+PvA=');
    assert.match(checkout.search, /address=%2FqmLiHO0eXt/);
    assert.doesNotMatch(checkout.search, /address=%252F/);
    assert.equal(checkout.searchParams.get('email'), 'buyer@example.com');
    assert.equal(urls.length, 1);
    const saved = orders.get(result.order_id);
    assert.equal(saved.title, 'From server');
    assert.match(saved.callback_token, /^[a-f0-9]{64}$/);
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('checkout rejects invalid email, unsafe origin, and orders below provider minimum', async () => {
  async function request(publicSiteUrl, amount, email) {
    const app = express(); app.use(express.json());
    registerCard2CryptoRoutes(app, {
      walletAddress: '0x2D09bc959c171005c4FB16683705136240E31648', publicSiteUrl,
      getOrder: async () => ({ amount, title: 'Item' }), recordPending: async () => ({ ok: true }),
      completePayment: async () => ({ ok: true }), getPayment: async () => null,
      fetchImpl: async () => { throw new Error('must not request provider'); },
    });
    const server = app.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    try {
      return await fetch(`http://127.0.0.1:${server.address().port}/api/card2crypto/checkout`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ video_id: 'id', email }),
      });
    } finally { await new Promise(resolve => server.close(resolve)); }
  }
  assert.equal((await request('https://store.example', 24, 'nope')).status, 400);
  assert.equal((await request('https://store.example', 9, 'buyer@example.com')).status, 400);
  assert.equal((await request('http://store.example', 24, 'buyer@example.com')).status, 503);
});

test('callback requires its per-order token and provider-verified paid status', async () => {
  const order = { callback_token: 'a'.repeat(64), ipn_token: 'provider-secret', polygon_address_in: '0xdeposit', status: 'pending' };
  let completed = 0;
  const app = express();
  registerCard2CryptoRoutes(app, {
    walletAddress: '0x2D09bc959c171005c4FB16683705136240E31648', publicSiteUrl: 'https://store.example',
    getOrder: async () => null, recordPending: async () => ({ ok: true }), getPayment: async () => order,
    completePayment: async () => { completed++; order.status = 'completed'; return { ok: true }; },
    fetchImpl: async input => {
      assert.match(String(input), /payment-status\.php/);
      assert.match(String(input), /ipn_token=provider-secret/);
      return { ok: true, async json() { return { data: { status: 'paid', txid_out: '0x' + '1'.repeat(64), address_in: '0xdeposit', coin: 'USDC Polygon' } }; } };
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    const base = `http://127.0.0.1:${server.address().port}/api/card2crypto/callback/order-1`;
    const bad = await fetch(base + '?token=wrong&address_in=0xdeposit&txid_out=0x' + '1'.repeat(64) + '&coin=USDC%20Polygon');
    assert.equal(bad.status, 404);
    assert.equal(completed, 0);
    const pending = await fetch(`http://127.0.0.1:${server.address().port}/api/card2crypto/orders/order-1`);
    assert.deepEqual(await pending.json(), { pending: true });
    const good = await fetch(base + '?token=' + order.callback_token + '&address_in=0xdeposit&txid_out=0x' + '1'.repeat(64) + '&coin=USDC%20Polygon');
    assert.equal(good.status, 200);
    assert.equal(completed, 1);
    const paid = await fetch(`http://127.0.0.1:${server.address().port}/api/card2crypto/orders/order-1`);
    assert.equal((await paid.json()).ok, true);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
