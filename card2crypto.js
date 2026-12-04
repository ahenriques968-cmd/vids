import crypto from 'node:crypto';

const API = 'https://api.card2crypto.org/control';
const CHECKOUT = 'https://pay.card2crypto.org/process-payment.php';
const TOPPER_MINIMUM = 10;

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function normalizeOrigin(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || url.username || url.password) return '';
    return url.origin;
  } catch { return ''; }
}

function decodeProviderAddress(value) {
  const address = String(value || '').trim();
  try { return decodeURIComponent(address); } catch { return address; }
}

export function providerForAmount(amount) {
  const value = Number(amount);
  if (!Number.isFinite(value) || value < TOPPER_MINIMUM) return null;
  return 'topper';
}

export function registerCard2CryptoRoutes(app, {
  walletAddress, publicSiteUrl, getOrder, recordPending, completePayment, getPayment,
  getTelegramUsername = async () => '', fetchImpl = globalThis.fetch,
}) {
  const wallet = String(walletAddress || '').trim();
  const origin = normalizeOrigin(publicSiteUrl);

  async function apiJson(url) {
    const response = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.error) throw new Error('Card checkout is temporarily unavailable.');
    return data;
  }

  app.post('/api/card2crypto/checkout', async (req, res) => {
    try {
      if (!/^0x[a-fA-F0-9]{40}$/.test(wallet) || !origin) return res.status(503).json({ error: 'Card checkout is not configured.' });
      const bundle = req.body?.bundle === true;
      const id = typeof req.body?.video_id === 'string' ? req.body.video_id : '';
      const email = String(req.body?.email || '').trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
      if (!bundle && !id) return res.status(400).json({ error: 'Select a product.' });
      const order = await getOrder({ bundle, id });
      if (!order || !Number.isFinite(Number(order.amount)) || Number(order.amount) < TOPPER_MINIMUM) {
        return res.status(400).json({ error: 'Card payment is available for orders of $10 or more. Choose another method for this item.' });
      }
      const amount = Number(Number(order.amount).toFixed(2));
      const provider = providerForAmount(amount);
      const orderId = crypto.randomUUID();
      const callbackToken = crypto.randomBytes(32).toString('hex');
      const callback = new URL('/api/card2crypto/callback/' + orderId, origin);
      callback.searchParams.set('token', callbackToken);
      const createUrl = new URL(API + '/wallet.php');
      createUrl.searchParams.set('address', wallet);
      createUrl.searchParams.set('callback', callback.href);
      const generated = await apiJson(createUrl);
      const data = generated.data || generated;
      const addressIn = String(data.address_in || '').trim();
      const polygonAddressIn = String(data.polygon_address_in || '').trim();
      const ipnToken = String(data.ipn_token || '').trim();
      if (!addressIn || !polygonAddressIn || !ipnToken) throw new Error('Card checkout could not start.');
      const saved = await recordPending({
        order_id: orderId, callback_token: callbackToken, ipn_token: ipnToken,
        address_in: addressIn, polygon_address_in: polygonAddressIn,
        provider, email, amount, title: order.title, video_id: bundle ? null : id,
        product_link: order.product_link || '', bundle,
      });
      if (!saved?.ok) throw new Error('Could not securely start this order. Please try again.');
      const checkout = new URL(CHECKOUT);
      // address_in is already URL-encoded by Card2Crypto. Decode its one
      // encoding layer before URLSearchParams encodes it for the checkout URL.
      checkout.searchParams.set('address', decodeProviderAddress(addressIn));
      checkout.searchParams.set('amount', amount.toFixed(2));
      checkout.searchParams.set('provider', provider);
      checkout.searchParams.set('email', email);
      checkout.searchParams.set('currency', 'USD');
      res.set('Cache-Control', 'no-store').json({ url: checkout.href, order_id: orderId, provider });
    } catch (error) {
      console.error('Card2Crypto checkout:', error.message || error);
      res.status(502).json({ error: error.message || 'Could not start card checkout.' });
    }
  });

  app.get('/api/card2crypto/callback/:orderId', async (req, res) => {
    try {
      const orderId = String(req.params.orderId || '');
      const order = await getPayment(orderId);
      if (!order || !safeEqual(req.query.token, order.callback_token)) return res.sendStatus(404);
      const callbackAddress = String(req.query.address_in || '').trim();
      const txid = String(req.query.txid_out || '').trim();
      const coin = String(req.query.coin || '').toLowerCase();
      if (![order.address_in, order.polygon_address_in].includes(callbackAddress)
        || !/^0x[a-fA-F0-9]{64}$/.test(txid) || !(coin.includes('polygon') || coin.includes('usdc'))) return res.sendStatus(400);
      const statusUrl = new URL(API + '/payment-status.php');
      statusUrl.searchParams.set('ipn_token', order.ipn_token);
      const statusResult = await apiJson(statusUrl);
      const status = statusResult.data || statusResult;
      if (String(status.status || '').toLowerCase() !== 'paid') return res.sendStatus(503);
      const verifiedAddress = String(status.address_in || status.polygon_address_in || '').trim();
      if (verifiedAddress && ![order.address_in, order.polygon_address_in].includes(verifiedAddress)) return res.sendStatus(400);
      const result = await completePayment(orderId, {
        txid_out: String(status.txid_out || txid),
        coin: String(status.coin || req.query.coin || 'polygon_usdc'),
        value_coin: status.value_coin || req.query.value_coin || null,
      });
      if (!result?.ok) return res.sendStatus(503);
      res.sendStatus(200);
    } catch (error) {
      console.error('Card2Crypto callback:', error.message || error);
      res.sendStatus(503);
    }
  });

  app.get('/api/card2crypto/orders/:orderId', async (req, res) => {
    try {
      const order = await getPayment(String(req.params.orderId || ''));
      if (!order) return res.status(404).json({ error: 'Order not found.' });
      if (order.status !== 'completed') return res.set('Cache-Control', 'no-store').json({ pending: true });
      res.set('Cache-Control', 'no-store').json({
        ok: true, title: order.video_title, amount: order.amount, currency: order.currency || 'usd',
        product_link: order.product_link || '', txid: order.metadata?.txid_out || '',
        telegram_username: await getTelegramUsername(),
      });
    } catch (error) {
      console.error('Card2Crypto order status:', error.message || error);
      res.status(503).json({ error: 'Could not verify payment yet.' });
    }
  });
}
