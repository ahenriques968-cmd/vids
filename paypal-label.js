import crypto from 'node:crypto';

export const PAYPAL_BRAND = 'Alpha Agency';

// The order key is random; deriving its label keeps retries consistent.
// This display code is not a sequential counter or a payment identifier.
export function paypalPurchaseLabel(orderKey) {
  const code = crypto.createHash('sha256').update(String(orderKey)).digest().readUInt32BE(0) % 999 + 1;
  return PAYPAL_BRAND + ' ' + String(code).padStart(3, '0');
}
