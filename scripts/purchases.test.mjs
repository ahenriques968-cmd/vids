import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPurchaseRecorder } from '../purchases.js';

test('admin purchase list returns completed sales only', async () => {
  const filters = [];
  const rows = [
    { transaction_id: 'paid-order', status: 'completed' },
    { transaction_id: 'waiting-order', status: 'pending' },
    { transaction_id: 'failed-order', status: 'failed' },
  ];
  const supabase = {
    from(table) {
      assert.equal(table, 'purchases');
      const builder = {
        select() { return builder; },
        eq(column, value) { filters.push([column, value]); return builder; },
        order() { return builder; },
        limit() { return builder; },
        then(resolve) { resolve({ data: rows, error: null }); },
      };
      return builder;
    },
  };
  const recorder = createPurchaseRecorder(() => supabase);
  const purchases = await recorder.listPurchases();
  assert.deepEqual(purchases.map(row => row.transaction_id), ['paid-order']);
  assert.deepEqual(filters, [['status', 'completed']]);
});

test('unconfirmed Card2Crypto orders are stored outside purchases; only paid callbacks create a sale', async () => {
  const calls = [];
  const orderRows = new Map();
  const supabase = {
    from(table) {
      let data = null;
      let updateFields = null;
      const builder = {
        select() { return builder; },
        insert(fields) {
          calls.push({ table, action: 'insert', fields });
          if (table === 'card2crypto_orders') orderRows.set(fields.order_id, { ...fields });
          data = { id: 'purchase-row' };
          return builder;
        },
        update(fields) {
          calls.push({ table, action: 'update', fields });
          updateFields = fields;
          data = { ...orderRows.values().next().value, ...fields };
          return builder;
        },
        eq(column, value) {
          if (table === 'card2crypto_orders' && column === 'order_id') {
            data = orderRows.get(value) || null;
            if (data && updateFields) orderRows.set(value, { ...data, ...updateFields });
          }
          return builder;
        },
        maybeSingle() { return Promise.resolve({ data, error: null }); },
        then(resolve) { return Promise.resolve({ data, error: null }).then(resolve); },
      };
      return builder;
    },
  };
  const recorder = createPurchaseRecorder(() => supabase);
  const order = {
    order_id: '00000000-0000-4000-8000-000000000001', email: 'buyer@example.com', amount: 75,
    title: 'Video', product_link: 'https://example.com/content', provider: 'topper',
    callback_token: 'private-callback', ipn_token: 'private-provider', address_in: 'encoded',
    polygon_address_in: 'deposit', video_id: '00000000-0000-4000-8000-000000000002',
  };
  assert.equal((await recorder.recordCard2CryptoPending(order)).ok, true);
  assert.deepEqual(calls.map(call => call.table), ['card2crypto_orders']);
  assert.equal((await recorder.getCard2CryptoOrder(order.order_id)).status, 'pending');
  const completed = await recorder.completeCard2CryptoOrder(order.order_id, { txid_out: '0xpaid', coin: 'USDC Polygon' });
  assert.equal(completed.ok, true);
  const sale = calls.find(call => call.table === 'purchases' && call.action === 'insert');
  assert.equal(sale.fields.status, 'completed');
  assert.equal(sale.fields.transaction_id, order.order_id);
  assert.equal(sale.fields.metadata.txid_out, '0xpaid');
  assert.equal(orderRows.get(order.order_id).status, 'completed');
});
