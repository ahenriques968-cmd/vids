import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import http from 'node:http';
import { test } from 'node:test';
import express from 'express';
import { registerSecureCheckoutRedirects } from '../secure-checkout.js';

const browser = { URL, URLSearchParams };
vm.runInNewContext(readFileSync(new URL('../public/js/storefront.js', import.meta.url), 'utf8'), browser);
const storefront = browser.Storefront;

async function withServer(origin, run) {
  const app = express();
  registerSecureCheckoutRedirects(app, origin);
  // A legacy handler must never be reached, including on configuration errors.
  app.get('/api/payjsr-checkout', (req, res) => res.status(500).send('Legacy provider reached'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
}

test('checkout URLs forward to the Dodo checkout on Secure without browser prices or return URLs', async () => {
  await withServer('https://secure.example/old-path/', async base => {
    for (const [path, expected] of [
      [storefront.checkoutUrl('', 0.01, 'Fake', 'Untrusted title', 'video & 1'), { video_id: 'video & 1' }],
      [storefront.bundleCheckoutUrl(), { bundle: 'true' }],
      ['/api/payjsr-checkout?bundle=all&amount=1&success_url=https://untrusted.example', { bundle: 'true' }],
      ['/api/paypal-checkout?video_id=video-2&amount=1', { video_id: 'video-2' }],
      ['/api/walled-checkout?video_id=video-3', { video_id: 'video-3' }],
    ]) {
      const response = await fetch(base + path, { redirect: 'manual' });
      assert.equal(response.status, 303);
      assert.equal(response.headers.get('cache-control'), 'no-store, private');
      const target = new URL(response.headers.get('location'));
      assert.equal(target.origin, 'https://secure.example');
      assert.equal(target.pathname, '/checkout/review');
      assert.match(target.searchParams.get('requestKey'), /^[a-f0-9-]{36}$/);
      target.searchParams.delete('requestKey');
      assert.deepEqual(Object.fromEntries(target.searchParams), { ...expected, method: 'dodo' });
    }
  });
});

test('missing or unsafe Secure configuration cannot fall back to a local provider', async () => {
  for (const origin of ['', 'not-a-url', 'http://secure.example', 'javascript:alert(1)', 'https://user:pass@secure.example']) {
    await withServer(origin, async base => {
      const response = await fetch(base + '/api/payjsr-checkout?video_id=video-1', { redirect: 'manual' });
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('location'), null);
    });
  }
  await withServer('https://secure.example', async base => {
    const status = await new Promise((resolve, reject) => {
      http.get(base + '/api/checkout?video_id=video-1', { headers: { Host: 'secure.example' } }, response => {
        response.resume();
        resolve(response.statusCode);
      }).on('error', reject);
    });
    assert.equal(status, 503);
  });
});

test('missing or ambiguous video identity is rejected', async () => {
  assert.equal(storefront.checkoutUrl('', 10, '', '', ''), null);
  await withServer('https://secure.example', async base => {
    for (const query of ['', '?amount=10', '?video_id=a&video_id=b']) {
      const response = await fetch(base + '/api/checkout' + query, { redirect: 'manual' });
      assert.equal(response.status, 400);
    }
  });
});

test('Telegram payment methods create messages with the order details', () => {
  const item = { id: 'video-42', title: 'Video & bonus #1', price: 25.5 };
  for (const [id, label, instructions] of [
    ['crypto', 'Crypto', /supported coins, network and payment instructions/],
    ['binance-gift-card', 'Gift Card', /pay with a Gift Card/],
  ]) {
    const target = new URL(storefront.telegramPaymentRequestUrl(item, ' @test_support ', id));
    assert.equal(target.origin, 'https://t.me');
    assert.equal(target.pathname, '/test_support');
    const message = target.searchParams.get('text');
    assert.match(message, /Content: Video & bonus #1/);
    assert.match(message, /Price: \$25\.50 USD/);
    assert.match(message, /Reference: video-42/);
    assert.ok(message.includes('Payment method: ' + label + '\n'));
    assert.match(message, instructions);
  }
  for (const method of [undefined, 'stripe', 'cash-app']) {
    assert.equal(storefront.telegramPaymentRequestUrl(item, 'test_support', method), null);
  }
  const cardTarget = new URL(storefront.telegramPaymentRequestUrl(item, 'test_support', 'card'));
  assert.equal(cardTarget.pathname, '/test_support');
  assert.match(cardTarget.searchParams.get('text'), /Payment method: Card/);
  assert.match(cardTarget.searchParams.get('text'), /secure card payment link/);
  assert.equal(storefront.telegramPaymentRequestUrl(item, '', 'card'), null);
});

test('Gift Card options provide requested G2A denominations and route the code to Telegram', () => {
  const links = storefront.giftCardLinksMarkup('gift-link');
  for (const amount of [25, 30, 35, 40, 45, 50, 55, 80, 90, 100]) {
    assert.match(links, new RegExp('aria-label="Buy ' + amount + ' USDT Gift Card"'));
  }
  assert.equal((links.match(/target="_blank"/g) || []).length, 10);
  const exact = storefront.giftCardLinksMarkup('gift-link', 35);
  assert.match(exact, /binance-gift-card-35-usdt/);
  assert.doesNotMatch(exact, /binance-gift-card-25-usdt/);
  assert.match(storefront.giftCardLinksMarkup('gift-link', 80), /binance-gift-card-80-usdt/);
  assert.match(storefront.giftCardLinksMarkup('gift-link', 75), /No exact gift card is available for \$75\.00 USD/);
  const target = new URL(storefront.giftCardTelegramUrl({ id: 'video-42', title: 'Video pack', price: 80 }, '@store_help', 'GC-ABCD 1234'));
  assert.equal(target.origin, 'https://t.me');
  assert.equal(target.pathname, '/store_help');
  assert.match(target.searchParams.get('text'), /redeem/i);
  assert.match(target.searchParams.get('text'), /Content: Video pack/);
  assert.match(target.searchParams.get('text'), /Price: \$80\.00 USD/);
  assert.match(target.searchParams.get('text'), /two free contents included/);
  assert.match(target.searchParams.get('text'), /Gift card code: GC-ABCD 1234/);
  assert.equal(storefront.giftCardTelegramUrl({ title: 'Video pack', price: 80 }, '', 'CODE'), null);
  assert.equal(storefront.giftCardTelegramUrl({ title: 'Video pack', price: 80 }, 'store_help', ''), null);
});

test('Gift Card is the first recommended method and shows the offer copy', () => {
  const source = readFileSync(new URL('../public/js/storefront.js', import.meta.url), 'utf8');
  assert.match(source, /var PAYMENT_METHODS = \[\s*\{ id: 'binance-gift-card', label: 'Gift Card', description: 'Buy a gift card and send your code', recommended: true/);
  assert.match(source, /method\.recommended \? '<span class="payment-method-recommended">Recommended<\/span>'/);
  assert.match(source, /Gift Card offer: receive two free contents with your purchase/);
});

test('Telegram support identifies the selected purchase, price and reference for the configured contact', () => {
  const target = new URL(storefront.telegramSupportUrl({ id: 'video-42', title: 'Collection & bonus #1', price: 25.5 }, ' @main_support '));
  assert.equal(target.origin, 'https://t.me'); assert.equal(target.pathname, '/main_support');
  const message = target.searchParams.get('text');
  assert.match(message, /Content: Collection & bonus #1/); assert.match(message, /Price: \$25\.50 USD/);
  assert.match(message, /Reference: video-42/); assert.match(message, /help.*purchase/);
  assert.equal(storefront.telegramSupportUrl({ title: 'Collection', price: 25 }, ''), null);
});

test('crypto payment proof opens Telegram with the item, amount, wallet addresses and proof request', () => {
  const item = { id: 'video-crypto-1', title: 'Crypto item', price: 19.5 };
  const url = new URL(storefront.tgUrlCryptoProof(item, ' @main_support ', [
    { symbol: 'USDT', label: 'Polygon', address: '0xWalletOne' },
    { symbol: 'BTC', label: 'Bitcoin', address: 'bc1WalletTwo' },
  ]));
  assert.equal(url.origin, 'https://t.me');
  assert.equal(url.pathname, '/main_support');
  const message = url.searchParams.get('text');
  assert.match(message, /Crypto item/);
  assert.match(message, /\$19\.50 USD/);
  assert.match(message, /video-crypto-1/);
  assert.match(message, /POLYGON: 0xWalletOne/);
  assert.match(message, /BITCOIN: bc1WalletTwo/);
  assert.match(message, /attach my payment proof and transaction hash/);
});

test('watch page no longer shows crypto addresses before the customer selects Crypto', () => {
  const html = readFileSync(new URL('../public/watch.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="crypto-section"|id="crypto-list"/);
});

test('temporary card requests route through Telegram and clicks still resolve store support', async () => {
  const destinations = [];
  let contact = 'test_support';
  let requests = 0;
  const context = { URL, URLSearchParams, location: { assign(url) { destinations.push(url); } },
    async fetch(url) {
      assert.equal(url, '/api/site-brief');
      requests++;
      return { ok: true, async json() { return { telegram_username: contact }; } };
    },
  };
  vm.runInNewContext(readFileSync(new URL('../public/js/storefront.js', import.meta.url), 'utf8'), context);
  const item = { title: 'Video', price: 25 };
  const button = { disabled: false, innerHTML: 'Get access — $25.00',
    setAttribute() {}, removeAttribute() {}, classList: { add() {}, remove() {} } };
  await context.Storefront.requestPaymentMethods(item, '', button, 'crypto');
  assert.equal(new URL(destinations[0]).pathname, '/test_support');
  assert.equal(button.disabled, false);
  assert.equal(button.innerHTML, 'Get access — $25.00');
  const result = await context.Storefront.requestPaymentMethods({ ...item, id: 'video-1' }, '', button, 'card');
  assert.equal(result, true);
  const cardTarget = new URL(destinations[1]);
  assert.equal(cardTarget.origin, 'https://t.me');
  assert.equal(cardTarget.pathname, '/test_support');
  assert.match(cardTarget.searchParams.get('text'), /Content: Video/);
  assert.match(cardTarget.searchParams.get('text'), /Price: \$25\.00 USD/);
  assert.match(cardTarget.searchParams.get('text'), /Reference: video-1/);
  assert.match(cardTarget.searchParams.get('text'), /Payment method: Card/);
  assert.equal(button.disabled, false);
  assert.equal(destinations.length, 2);
  assert.equal(requests, 2);
  await context.Storefront.requestPaymentMethods({ ...item, is_free: true }, 'test_support', button, 'crypto');
  assert.equal(destinations.length, 2);
  const controller = new AbortController();
  controller.abort();
  await context.Storefront.requestPaymentMethods(item, 'test_support', button, 'crypto', controller.signal);
  assert.equal(destinations.length, 2);
  assert.equal(button.disabled, false);
});

test('temporary card checkout sends the item, amount and card request to Telegram', async () => {
  const destinations = [];
  const context = { URL, URLSearchParams, location: { assign(url) { destinations.push(url); } },
  };
  vm.runInNewContext(readFileSync(new URL('../public/js/storefront.js', import.meta.url), 'utf8'), context);
  const result = await context.Storefront.requestPaymentMethods({ id: 'video-1', title: 'Video', price: 24 }, 'support', null, 'card');
  assert.equal(result, true);
  const target = new URL(destinations[0]);
  assert.equal(target.origin, 'https://t.me');
  assert.equal(target.pathname, '/support');
  assert.match(target.searchParams.get('text'), /Content: Video/);
  assert.match(target.searchParams.get('text'), /Price: \$24\.00 USD/);
  assert.match(target.searchParams.get('text'), /Reference: video-1/);
  assert.match(target.searchParams.get('text'), /Payment method: Card/);
  await context.Storefront.requestPaymentMethods({ title: 'Full collection', price: 100 }, 'support', null, 'card');
  assert.match(new URL(destinations[1]).searchParams.get('text'), /Price: \$100\.00 USD/);
});

test('Card option clearly says payment is temporarily arranged on Telegram', () => {
  const script = readFileSync(new URL('../public/js/storefront.js', import.meta.url), 'utf8');
  assert.match(script, /id: 'card', label: 'Card', description: 'Continue on Telegram temporarily'/);
  assert.match(script, /Card payments are temporarily arranged on Telegram/);
  assert.match(script, /Please send me a secure card payment link/);
  assert.doesNotMatch(script, /Continue to Dodo Payments/);
});

test('catalog, bundle, and watch Buy now handlers open the method chooser before any navigation', async () => {
  for (const page of ['index', 'watch']) {
    const html = readFileSync(new URL(`../public/${page}.html`, import.meta.url), 'utf8');
    assert.doesNotMatch(html, /PrivacyCheckout|privacy-checkout|dlg-video-payment/);
    // Compile all inline scripts as well as exercising the actual click handlers.
    for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)) new vm.Script(match[1]);
    let selection, errorMessage;
    const context = { URL, URLSearchParams, tgUser: 'test_support', TG_ENV: '', EBOOKS_ORIGIN: 'https://secure.example',
      location: { assign() { assert.fail('Must choose a method before navigating'); } },
      setErr(message) { errorMessage = message; },
    };
    context.window = { location: context.location };
    vm.runInNewContext(readFileSync(new URL('../public/js/storefront.js', import.meta.url), 'utf8'), context);
    context.Storefront = context.window.Storefront;
    context.Storefront.choosePaymentMethod = (item, username, button) => { selection = { item, username, button }; };
    const start = html.match(/      async function startCheckout\([^]*?\n      \}/)[0];
    await vm.runInNewContext(start + '\nstartCheckout(25, null, "Video", "video-1");', context);
    function expectOrder(title, price, reference) {
      assert.equal(selection.username, 'test_support');
      assert.equal(selection.item.title, title);
      assert.equal(selection.item.price, price);
      assert.equal(selection.item.id, reference);
      assert.equal(errorMessage, undefined);
    }
    expectOrder('Video', 25, 'video-1');
    if (page === 'index') {
      const video = html.match(/      function startVideoCheckout\([^]*?\n      \}/)[0];
      await vm.runInNewContext(start + '\n' + video + '\nstartVideoCheckout({id:"video-2",title:"Video",price:35,is_free:false});', context);
      expectOrder('Video', 35, 'video-2');
      const promo = html.match(/      function startPromoCheckout\([^]*?\n      \}/)[0];
      await vm.runInNewContext(promo + '\nstartPromoCheckout();', context);
      expectOrder('All folders/packs — complete collection', 150, null);
      selection = null;
      await vm.runInNewContext('startVideoCheckout({id:"free",is_free:true});', context);
      assert.equal(selection, null);
    } else {
      const elements = { 'v-price': {}, 'btn-pay-label': {}, 'btn-contact-tg': {}, 'btn-pay-instant': {
        disabled: false, innerHTML: 'Get access', setAttribute() {}, removeAttribute() {},
        classList: { add() {}, remove() {} },
      } };
      context.document = { getElementById(id) {
        assert.ok(elements[id], `Unexpected intermediate UI: ${id}`);
        return elements[id];
      } };
      context.cryptoWallets = [];
      const panel = html.match(/      function renderPayPanel\([^]*?\n      \}/)[0];
      vm.runInNewContext(start + '\n' + panel + '\nrenderPayPanel({id:"video-3",title:"Video",price:45,is_free:false});', context);
      await elements['btn-pay-instant'].onclick();
      expectOrder('Video', 45, 'video-3');
      assert.equal(selection.button, elements['btn-pay-instant']);
      assert.equal(elements['btn-pay-label'].textContent, 'Buy now — $45.00');
    }

    // The environment contact still works before the independent settings request resolves.
    context.tgUser = '';
    context.TG_ENV = 'test_support';
    await vm.runInNewContext('startCheckout(25, null, "Video", "video-1");', context);
    expectOrder('Video', 25, 'video-1');
  }
});
