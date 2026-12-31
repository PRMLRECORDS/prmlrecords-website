import assert from 'node:assert/strict';
import worker, { buildLines, totals, verifyStripeSignature } from './src/index.js';
import { validateDonationAmount } from './src/donate.js';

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

// --- Loop Station donation -------------------------------------------------

const donateEnv = {
  ...env,
  STRIPE_PUBLISHABLE_KEY: 'pk_test_donation_unit_tests_123',
};

const postJson = (path, body, environment = donateEnv) =>
  worker.fetch(
    new Request(`https://w.example${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    environment,
  );

await test('donation amount validation accepts whole cents from $1 to $1,000', () => {
  for (const cents of [100, 500, 1000, 2500, 5000, 100000]) {
    const r = validateDonationAmount(cents);
    assert.equal(r.ok, true);
    assert.equal(r.amountCents, cents);
  }
});

await test('donation amount validation rejects out-of-range and non-integer values', () => {
  for (const bad of [0, 99, 100001, -100, 2500.5, '2500', null, undefined, NaN, Infinity, [2500], { amountCents: 2500 }]) {
    const r = validateDonationAmount(bad);
    assert.equal(r.ok, false, `should reject ${String(bad)}`);
    assert.equal(r.status, 400);
    assert.equal(typeof r.error, 'string');
  }
});

await test('/donate serves the branded, self-contained donation page', async () => {
  const res = await worker.fetch(new Request('https://w.example/donate'), donateEnv);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const page = await res.text();

  // Brand: official logo, approved fonts, locked palette, legal footer.
  assert.match(page, /https:\/\/prmlrecords\.com\/assets\/logo\.svg/);
  for (const font of ['RubikMonoOne-Regular.woff2', 'OdibeeSans-Regular.woff2', 'RobotoSlab-Variable.woff2']) {
    assert.match(page, new RegExp(`/donate/fonts/${font.replace('.', '\\.')}`));
  }
  for (const hex of ['#F6E8C3', '#2E2D2D', '#FE0103', '#635D52']) {
    assert.ok(page.includes(hex), `palette ${hex} present`);
  }
  assert.ok(page.includes('PRML RECORDS LLC &middot; 4485 Fulton Industrial Blvd. SW, Ste A1 PMB 1167, Atlanta, GA 30336'));
  assert.ok(page.includes('info@prmlrecords.com'));
  assert.ok(page.includes('(770) 686-7726'));
  assert.ok(page.includes('https://prmlrecords.com/privacypolicy.html'));
  assert.ok(page.includes('https://prmlrecords.com/termsofservice.html'));
  assert.ok(page.includes('https://prmlrecords.com/loop-station/'));

  // Retired hexes and the em dash are banned.
  const upper = page.toUpperCase();
  for (const bad of ['#E01010', '#F5E6C8', '#2B2B2B', '#C4B49A']) {
    assert.equal(upper.includes(bad), false, `retired hex ${bad} must not appear`);
  }
  assert.equal(page.includes('\u2014'), false);

  // Donation form + embedded Stripe Checkout wiring.
  assert.ok(page.includes('id="donate-form"'));
  assert.ok(page.includes('id="donate-cta"'));
  assert.ok(page.includes('name="amount" value="500"'));
  assert.ok(page.includes('name="amount" value="1000"'));
  assert.ok(page.includes('name="amount" value="2500" checked'));
  assert.ok(page.includes('name="amount" value="5000"'));
  assert.ok(page.includes('name="amount" value="custom"'));
  assert.ok(page.includes('id="custom-amount"'));
  assert.ok(page.includes('type="number"'));
  assert.ok(page.includes('inputmode="decimal"'));
  assert.ok(page.includes('aria-live="polite"'));
  assert.ok(page.includes('role="status"'));
  assert.ok(page.includes('https://js.stripe.com/v3/'));
  assert.ok(page.includes('initEmbeddedCheckout'));
  assert.ok(page.includes('createEmbeddedCheckoutPage'));
  assert.ok(page.includes('fetchClientSecret'));
  assert.ok(page.includes('/donate/session'));
  assert.ok(page.includes('/donate/config'));
  assert.match(page, /<html lang="en">/);

  // HEAD returns the headers without a body.
  const head = await worker.fetch(new Request('https://w.example/donate', { method: 'HEAD' }), donateEnv);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
});

await test('/donate/thanks serves the branded thank-you page', async () => {
  const res = await worker.fetch(new Request('https://w.example/donate/thanks?session_id=cs_test_123'), donateEnv);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  const page = await res.text();
  assert.ok(page.includes('https://prmlrecords.com/assets/logo.svg'));
  assert.ok(page.includes('https://prmlrecords.com/loop-station/'));
  assert.ok(page.includes('info@prmlrecords.com'));
  assert.ok(page.includes('(770) 686-7726'));
  assert.ok(page.includes('https://prmlrecords.com/privacypolicy.html'));
  assert.ok(page.includes('https://prmlrecords.com/termsofservice.html'));
  assert.ok(page.includes('noindex, nofollow'));
  for (const hex of ['#F6E8C3', '#2E2D2D', '#FE0103', '#635D52']) assert.ok(page.includes(hex));
  const upper = page.toUpperCase();
  for (const bad of ['#E01010', '#F5E6C8', '#2B2B2B', '#C4B49A']) {
    assert.equal(upper.includes(bad), false, `retired hex ${bad} must not appear`);
  }
  assert.equal(page.includes('\u2014'), false);
  // The session_id is never echoed back into the page.
  assert.equal(page.includes('cs_test_123'), false);
});

await test('/donate/config exposes only the publishable key and amount rules', async () => {
  const res = await worker.fetch(new Request('https://w.example/donate/config'), donateEnv);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const text = await res.text();
  const cfg = JSON.parse(text);
  assert.equal(cfg.publishableKey, donateEnv.STRIPE_PUBLISHABLE_KEY);
  assert.equal(cfg.configured, true);
  assert.equal(cfg.currency, 'usd');
  assert.equal(cfg.minAmountCents, 100);
  assert.equal(cfg.maxAmountCents, 100000);
  assert.deepEqual(cfg.presets, [500, 1000, 2500, 5000]);
  assert.equal(JSON.stringify(cfg).includes(env.STRIPE_SECRET_KEY), false);
  assert.equal(text.includes('sk_test'), false);
  assert.equal(text.includes('STRIPE_SECRET_KEY'), false);
});

await test('/donate/config reports not configured for missing or non-publishable keys', async () => {
  const missing = await worker.fetch(new Request('https://w.example/donate/config'), { STRIPE_SECRET_KEY: 'sk_test_dummy_for_unit_tests' });
  assert.equal(missing.status, 200);
  const missingCfg = await missing.json();
  assert.equal(missingCfg.publishableKey, null);
  assert.equal(missingCfg.configured, false);

  const misplaced = 'sk_test_this_is_not_a_publishable_key';
  const wrong = await worker.fetch(new Request('https://w.example/donate/config'), { STRIPE_SECRET_KEY: 'sk_test_dummy_for_unit_tests', STRIPE_PUBLISHABLE_KEY: misplaced });
  const wrongText = await wrong.text();
  const wrongCfg = JSON.parse(wrongText);
  assert.equal(wrongCfg.publishableKey, null);
  assert.equal(wrongCfg.configured, false);
  assert.equal(wrongText.includes(misplaced), false);
});

await test('/donate/session validates the amount before calling Stripe', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}'); };
  for (const bad of [0, 99, 100001, 2500.5, '2500', null, undefined, {}, []]) {
    const res = await postJson('/donate/session', { amountCents: bad });
    assert.equal(res.status, 400, `amount ${JSON.stringify(bad)} should be rejected`);
    assert.equal((await res.json()).error.length > 0, true);
  }
  assert.equal(called, false, 'Stripe must not be called for an invalid amount');

  const malformed = await postJson('/donate/session', '{not json');
  assert.equal(malformed.status, 400);
  assert.equal(called, false);
});

await test('/donate/session answers 503 without a Stripe key and never calls Stripe', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}'); };
  const res = await postJson('/donate/session', { amountCents: 2500 }, { STRIPE_PUBLISHABLE_KEY: 'pk_test_abc12345678' });
  assert.equal(res.status, 503);
  assert.equal(called, false);
  assert.equal((await res.json()).configured, undefined);
});

await test('/donate/session creates an embedded Checkout Session with donation metadata', async () => {
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url, init, body: new URLSearchParams(init.body) };
    return new Response(JSON.stringify({ id: 'cs_test_donation_123', client_secret: 'cs_test_donation_secret_abc' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const res = await postJson('/donate/session', { amountCents: 2500 });
  assert.equal(res.status, 200);
  const text = await res.text();
  const body = JSON.parse(text);
  assert.equal(body.clientSecret, 'cs_test_donation_secret_abc');
  assert.equal(body.sessionId, 'cs_test_donation_123');
  assert.equal(text.includes(env.STRIPE_SECRET_KEY), false);

  assert.equal(captured.url, 'https://api.stripe.com/v1/checkout/sessions');
  assert.equal(captured.init.method, 'POST');
  assert.equal(captured.init.headers.authorization, `Bearer ${env.STRIPE_SECRET_KEY}`);
  assert.equal(captured.init.headers['content-type'], 'application/x-www-form-urlencoded');
  assert.match(captured.init.headers['idempotency-key'], /^[0-9a-f-]{36}$/);
  const p = captured.body;
  assert.equal(p.get('mode'), 'payment');
  assert.equal(p.get('ui_mode'), 'embedded');
  assert.equal(p.get('submit_type'), 'donate');
  assert.equal(p.get('line_items[0][price_data][currency]'), 'usd');
  assert.equal(p.get('line_items[0][price_data][product_data][name]'), 'PRML Loop Station Donation');
  assert.equal(p.get('line_items[0][price_data][unit_amount]'), '2500');
  assert.equal(p.get('line_items[0][quantity]'), '1');
  assert.equal(p.get('metadata[kind]'), 'donation');
  assert.equal(p.get('metadata[campaign]'), 'loop_station');
  assert.equal(p.get('metadata[source]'), 'donation_page');
  assert.equal(p.get('return_url'), 'https://checkout.prmlrecords.com/donate/thanks?session_id={CHECKOUT_SESSION_ID}');
  assert.equal(p.get('success_url'), null);
  assert.equal(p.get('cancel_url'), null);
});

await test('/donate/session reports Stripe errors as a generic 502', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'secret-ish internal donation detail', code: 'resource_missing' } }), {
    status: 401,
    headers: { 'content-type': 'application/json' },
  });
  const res = await postJson('/donate/session', { amountCents: 2500 });
  assert.equal(res.status, 502);
  const text = await res.text();
  assert.equal(text.includes('secret-ish'), false);
  assert.equal(text.includes('resource_missing'), false);
  assert.equal(text.includes(env.STRIPE_SECRET_KEY), false);
  assert.equal(JSON.parse(text).error.length > 0, true);
});

await test('donation routes reject the wrong methods', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('{}'); };
  const cases = [
    new Request('https://w.example/donate', { method: 'POST' }),
    new Request('https://w.example/donate/thanks', { method: 'POST' }),
    new Request('https://w.example/donate/config', { method: 'POST' }),
    new Request('https://w.example/donate/session', { method: 'GET' }),
    new Request('https://w.example/donate/fonts/RubikMonoOne-Regular.woff2', { method: 'POST' }),
  ];
  for (const request of cases) {
    const res = await worker.fetch(request, donateEnv);
    assert.equal(res.status, 405, `${request.method} ${new URL(request.url).pathname} should be 405`);
  }
  assert.equal(called, false);
});

await test('font proxy serves allowlisted PRML fonts same-origin and rejects everything else', async () => {
  const fontBytes = new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01]);
  let capturedUrl;
  globalThis.fetch = async (url) => {
    capturedUrl = url;
    return new Response(fontBytes, { status: 200, headers: { 'content-type': 'font/woff2' } });
  };
  const res = await worker.fetch(new Request('https://w.example/donate/fonts/RubikMonoOne-Regular.woff2'), donateEnv);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'font/woff2');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=86400');
  assert.equal(capturedUrl, 'https://prmlrecords.com/loop-station/fonts/RubikMonoOne-Regular.woff2');
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [...fontBytes]);

  let called = false;
  globalThis.fetch = async () => { called = true; return new Response('nope'); };
  for (const path of ['/donate/fonts/evil.woff2', '/donate/fonts/..%2F..%2Fpackage.json', '/donate/fonts/']) {
    const blocked = await worker.fetch(new Request(`https://w.example${path}`), donateEnv);
    assert.equal(blocked.status, 404, `${path} should be 404`);
  }
  assert.equal(called, false, 'non-allowlisted font names must never be fetched');
});

console.log(`\n${passed} tests passed`);
