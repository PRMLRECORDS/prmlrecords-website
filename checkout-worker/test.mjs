import assert from 'node:assert/strict';
import worker, { buildLines, totals, verifyStripeSignature } from './src/index.js';

const env = { STRIPE_SECRET_KEY: 'sk_test_dummy_for_unit_tests', STRIPE_WEBHOOK_SECRET: 'whsec_unit_test_secret', SITE_URL: 'https://prmlrecords.com' };
const b64 = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');

let passed = 0;
async function test(name, fn) { await fn(); passed++; console.log('ok -', name); }

const cart = [
  { name: 'PRML TAP CARD — Charcoal', price: '29.99', qty: 1 },
  { name: 'Business Strategy Session', price: '150.00', qty: 1 },
];

await test('buildLines maps names to server-side prices and ignores nothing', () => {
  const r = buildLines(cart);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.lines.map((l) => l.unitAmount), [2999, 15000]);
});

await test('totals: subtotal + $6 fee + 8.9% tax', () => {
  const t = totals(buildLines(cart).lines);
  assert.equal(t.subtotal, 17999);
  assert.equal(t.fee, 600);
  assert.equal(t.tax, Math.round(17999 * 0.089));
  assert.equal(t.total, 17999 + 600 + t.tax);
});

await test('rejects unknown item', () => {
  const r = buildLines([{ name: 'Mystery Item', price: '1.00', qty: 1 }]);
  assert.equal(r.status, 400);
});

await test('rejects stale/tampered price', () => {
  const r = buildLines([{ name: 'Business Strategy Session', price: '1.00', qty: 1 }]);
  assert.equal(r.status, 409);
});

await test('rejects empty cart and bad quantity', () => {
  assert.equal(buildLines([]).status, 400);
  assert.equal(buildLines([{ name: 'Business Strategy Session', price: '150.00', qty: 0 }]).status, 400);
});

await test('without a Stripe key /checkout answers 503 and never calls Stripe', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}'); };
  const res = await worker.fetch(new Request('https://w.example/checkout?cart=' + encodeURIComponent(b64(cart))), {});
  assert.equal(res.status, 503);
  assert.equal(called, false);
});

await test('/checkout creates a Stripe Checkout Session from server prices and redirects', async () => {
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url, init, body: new URLSearchParams(init.body) };
    return new Response(JSON.stringify({ id: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/cs_test_123' }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const res = await worker.fetch(new Request('https://w.example/checkout?cart=' + encodeURIComponent(b64(cart)) + '&customer_email=qa%40prmlrecords.com'), env);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), 'https://checkout.stripe.com/c/pay/cs_test_123');
  assert.equal(captured.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(captured.init.headers.authorization, `Bearer ${env.STRIPE_SECRET_KEY}`);
  assert.match(captured.init.headers['idempotency-key'], /^[0-9a-f-]{36}$/);
  const p = captured.body;
  assert.equal(p.get('mode'), 'payment');
  assert.equal(p.get('customer_email'), 'qa@prmlrecords.com');
  assert.equal(p.get('line_items[0][price_data][currency]'), 'usd');
  assert.equal(p.get('line_items[0][price_data][unit_amount]'), '2999');
  assert.equal(p.get('line_items[1][price_data][unit_amount]'), '15000');
  assert.equal(p.get('line_items[2][price_data][product_data][name]'), 'Processing fee');
  assert.equal(p.get('line_items[2][price_data][unit_amount]'), '600');
  assert.equal(p.get('line_items[3][price_data][unit_amount]'), String(Math.round(17999 * 0.089)));
  assert.equal(p.get('success_url'), 'https://prmlrecords.com/confirm/?session_id={CHECKOUT_SESSION_ID}');
  assert.equal(p.get('cancel_url'), 'https://prmlrecords.com/shop.html');
});

await test('Stripe error is reported as 502 without leaking details', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'secret-ish internal detail' } }), { status: 401, headers: { 'content-type': 'application/json' } });
  const res = await worker.fetch(new Request('https://w.example/checkout?cart=' + encodeURIComponent(b64(cart))), env);
  assert.equal(res.status, 502);
  const body = await res.text();
  assert.equal(body.includes('secret-ish'), false);
});

await test('health endpoint', async () => {
  const res = await worker.fetch(new Request('https://w.example/'), {});
  assert.equal(res.status, 200);
  assert.equal((await res.json()).configured, false);
});

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function sign(payload, secret) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
}

await test('webhook with a valid signature is accepted', async () => {
  const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { id: 'cs_test_123', amount_total: 17999, currency: 'usd', payment_status: 'paid' } } });
  const t = Math.floor(Date.now() / 1000);
  const sig = `${t}.${payload}`;
  const v1 = await sign(sig, env.STRIPE_WEBHOOK_SECRET);
  const res = await worker.fetch(new Request('https://w.example/webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': `t=${t},v1=${v1}` } }), env);
  assert.equal(res.status, 200);
});

await test('webhook with a bad signature is rejected', async () => {
  const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const t = Math.floor(Date.now() / 1000);
  const res = await worker.fetch(new Request('https://w.example/webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': `t=${t},v1=deadbeef` } }), env);
  assert.equal(res.status, 400);
  assert.equal(await verifyStripeSignature(payload, `t=${t},v1=deadbeef`, env.STRIPE_WEBHOOK_SECRET), false);
});

await test('stale webhook timestamp is rejected', async () => {
  const payload = '{}';
  const t = Math.floor(Date.now() / 1000) - 3600;
  const v1 = await sign(`${t}.${payload}`, env.STRIPE_WEBHOOK_SECRET);
  assert.equal(await verifyStripeSignature(payload, `t=${t},v1=${v1}`, env.STRIPE_WEBHOOK_SECRET), false);
});

console.log(`\n${passed} tests passed`);
