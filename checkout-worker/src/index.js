/**
 * PRML RECORDS — Cloudflare Worker checkout.
 *
 * GET /checkout?cart=<base64 JSON>&customer_email=&customer_name=...
 *   -> validates every line against the SERVER-SIDE catalog, creates a Stripe
 *      Checkout Session, and 303-redirects the browser to Stripe's hosted page.
 * POST /webhook  -> verifies the Stripe signature and acknowledges events.
 * GET /donate                 -> branded Loop Station donation page.
 * GET /donate/config          -> public config (publishable key + amount rules).
 * POST /donate/session        -> embedded Stripe Checkout Session for a donation.
 * GET /donate/thanks          -> branded thank-you page (Stripe return_url).
 * GET /donate/fonts/<name>    -> allowlisted PRML font files, same-origin.
 * GET /          -> health JSON.
 *
 * Environment (Worker secrets, set via Cloudflare API or dashboard):
 *   STRIPE_SECRET_KEY          required: restricted key, Checkout Sessions write
 *   STRIPE_WEBHOOK_SECRET      optional until the webhook endpoint is registered
 *   STRIPE_PUBLISHABLE_KEY     public pk_ key for Embedded Checkout
 *   SITE_URL                   optional: default https://prmlrecords.com
 *   DONATE_RETURN_URL          optional: default https://checkout.prmlrecords.com/donate/thanks?session_id={CHECKOUT_SESSION_ID}
 *
 * Design notes:
 * - The browser NEVER supplies the price that is charged. `price` in the cart
 *   is compared against the catalog and a mismatch is rejected (409), so a
 *   stale catalog never silently charges the wrong amount.
 * - No SDK dependency: direct fetch to api.stripe.com keeps the Worker tiny.
 */
import catalog from './catalog.js';
import { publicDonationConfig, createDonationSession, fetchDonationFont } from './donate.js';
import { renderDonatePage, renderThanksPage } from './donate-pages.js';

const SITE_DEFAULT = 'https://prmlrecords.com';
const MAX_LINES = 50;
const MAX_QTY = 99;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function html(request, status, body) {
  return new Response(request.method === 'HEAD' ? null : body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'strict-origin-when-cross-origin',
    },
  });
}

function normName(s) {
  return String(s || '').replace(/^PRML\s+/i, '').trim().replace(/\s+/g, ' ');
}

function itemKey(name) {
  return normName(name);
}

// The static site builds `name + ' — ' + variant`; catalog keys use the same shape.
function decodeCart(raw) {
  if (!raw) return null;
  // 1) base64 -> UTF-8 JSON (the site's btoa form; tolerate UTF-8 via TextDecoder)
  try {
    const bin = atob(String(raw).replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const parsed = JSON.parse(new TextDecoder().decode(bytes));
    if (Array.isArray(parsed)) return parsed;
  } catch { /* fall through */ }
  // 2) plain JSON (percent-decoded already by URLSearchParams)
  try {
    const parsed = JSON.parse(String(raw));
    if (Array.isArray(parsed)) return parsed;
  } catch { /* fall through */ }
  return null;
}

function priceToCents(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Math.round(Number(value) * 100);
  }
  return null;
}

export function buildLines(cart) {
  if (!Array.isArray(cart) || cart.length === 0) return { error: 'Cart is empty.', status: 400 };
  if (cart.length > MAX_LINES) return { error: 'Too many items in cart.', status: 400 };
  const lines = [];
  for (const raw of cart) {
    const name = itemKey(raw?.name);
    const qty = Number.isInteger(Number(raw?.qty)) ? Number(raw.qty) : 1;
    if (!name) return { error: 'An item is missing its name.', status: 400 };
    if (qty < 1 || qty > MAX_QTY) return { error: `Invalid quantity for ${name}.`, status: 400 };
    const entry = catalog.items[name];
    if (!entry) return { error: `Unknown item: ${name}`, status: 400 };
    const clientCents = priceToCents(raw?.price);
    if (clientCents !== null && clientCents !== entry.cents) {
      return { error: `Price changed for ${name}. Refresh the page and try again.`, status: 409 };
    }
    lines.push({ name, unitAmount: entry.cents, qty });
  }
  return { lines };
}

export function totals(lines) {
  const subtotal = lines.reduce((sum, l) => sum + l.unitAmount * l.qty, 0);
  const fee = subtotal > 0 ? catalog.feeCents : 0;
  const tax = Math.round((subtotal * catalog.taxRateBasisPoints) / 10000);
  return { subtotal, fee, tax, total: subtotal + fee + tax };
}

function receiptSummary(lines) {
  return lines
    .map((l) => `${l.name}${l.qty > 1 ? ' x' + l.qty : ''}`)
    .join('; ')
    .slice(0, 480);
}

export async function createSession(env, { lines, email, successUrl, cancelUrl }) {
  if (!env.STRIPE_SECRET_KEY) return { error: 'Checkout is not configured yet.', status: 503 };
  const p = new URLSearchParams();
  p.append('mode', 'payment');
  p.append('success_url', successUrl);
  p.append('cancel_url', cancelUrl);
  if (email) p.append('customer_email', email);
  const all = [...lines];
  const t = totals(lines);
  if (t.fee > 0) all.push({ name: 'Processing fee', unitAmount: t.fee, qty: 1 });
  if (t.tax > 0) all.push({ name: 'GA Sales Tax (8.9%)', unitAmount: t.tax, qty: 1 });
  all.forEach((l, i) => {
    p.append(`line_items[${i}][price_data][currency]`, catalog.currency);
    p.append(`line_items[${i}][price_data][product_data][name]`, l.name);
    p.append(`line_items[${i}][price_data][unit_amount]`, String(l.unitAmount));
    p.append(`line_items[${i}][quantity]`, String(l.qty));
  });
  p.append('metadata[source]', 'prmlrecords.com');
  p.append('metadata[items]', receiptSummary(lines));

  let res;
  try {
    res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        'content-type': 'application/x-www-form-urlencoded',
        'idempotency-key': crypto.randomUUID(),
      },
      body: p.toString(),
    });
  } catch (err) {
    console.error('stripe network error', err?.message);
    return { error: 'Checkout is temporarily unavailable.', status: 502 };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.url) {
    console.error('stripe session error', res.status, data?.error?.code, data?.error?.message);
    return { error: 'Checkout is temporarily unavailable.', status: 502 };
  }
  return { url: data.url, id: data.id };
}

export async function verifyStripeSignature(payload, header, secret, toleranceSeconds = 300) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(
    String(header)
      .split(',')
      .map((kv) => { const i = kv.indexOf('='); return i > 0 ? [kv.slice(0, i).trim(), kv.slice(i + 1).trim()] : null; })
      .filter(Boolean),
  );
  const timestamp = Number(parts.t);
  if (!Number.isFinite(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - timestamp) > toleranceSeconds) return false;
  const v1s = String(header).split(',').filter((s) => s.trim().startsWith('v1=')).map((s) => s.trim().slice(3));
  if (v1s.length === 0) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${timestamp}.${payload}`)));
  const expected = [...sig].map((b) => b.toString(16).padStart(2, '0')).join('');
  // constant-time-ish compare
  if (expected.length !== v1s[0].length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ v1s[0].charCodeAt(i);
  return diff === 0;
}

async function handleWebhook(request, env) {
  const payload = await request.text();
  const sig = request.headers.get('stripe-signature');
  const ok = await verifyStripeSignature(payload, sig, env.STRIPE_WEBHOOK_SECRET);
  if (!ok) return json(400, { error: 'Invalid signature' });
  let event;
  try { event = JSON.parse(payload); } catch { return json(400, { error: 'Invalid payload' }); }
  if (event?.type === 'checkout.session.completed' || event?.type === 'checkout.session.async_payment_succeeded') {
    const s = event.data?.object;
    // Fulfilment is intentionally left to Stripe's receipt + the site's order log.
    // Log only identifiers, never customer contact details.
    console.log(JSON.stringify({ event: event.type, session: s?.id, amount_total: s?.amount_total, currency: s?.currency, paid: s?.payment_status }));
  }
  return json(200, { received: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    if (url.pathname === '/' || url.pathname === '/health') {
      return json(200, { ok: true, service: 'prml-checkout', configured: Boolean(env.STRIPE_SECRET_KEY) });
    }
    if (url.pathname === '/webhook' && request.method === 'POST') return handleWebhook(request, env);
    if (url.pathname === '/checkout') {
      if (request.method !== 'GET' && request.method !== 'POST') return json(405, { error: 'Method not allowed' });
      let cart;
      if (request.method === 'POST') {
        const body = await request.json().catch(() => null);
        cart = Array.isArray(body) ? body : body?.cart;
        if (!cart) return json(400, { error: 'Cart is empty.' });
      } else {
        cart = decodeCart(url.searchParams.get('cart'));
        if (!cart) return json(400, { error: 'Cart is missing or unreadable.' });
      }
      const built = buildLines(cart);
      if (built.error) return json(built.status, { error: built.error });
      const site = (env.SITE_URL || SITE_DEFAULT).replace(/\/+$/, '');
      const emailRaw = request.method === 'POST' ? undefined : url.searchParams.get('customer_email');
      const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw || '') ? emailRaw : undefined;
      const result = await createSession(env, {
        lines: built.lines,
        email,
        successUrl: `${site}/confirm/?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${site}/shop.html`,
      });
      if (result.error) return json(result.status, { error: result.error });
      return Response.redirect(result.url, 303);
    }
    if (path === '/donate') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Method not allowed' });
      return html(request, 200, renderDonatePage());
    }
    if (path === '/donate/thanks') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Method not allowed' });
      return html(request, 200, renderThanksPage());
    }
    if (path === '/donate/config') {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Method not allowed' });
      return json(200, publicDonationConfig(env));
    }
    if (path === '/donate/session') {
      if (request.method !== 'POST') return json(405, { error: 'Method not allowed' });
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json(400, { error: 'Send a JSON body with amountCents.' });
      }
      const result = await createDonationSession(env, body.amountCents);
      if (result.error) return json(result.status, { error: result.error });
      return json(200, { clientSecret: result.clientSecret, sessionId: result.sessionId });
    }
    if (path.startsWith('/donate/fonts/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return json(405, { error: 'Method not allowed' });
      let name;
      try {
        name = decodeURIComponent(path.slice('/donate/fonts/'.length));
      } catch {
        return json(404, { error: 'Font not found.' });
      }
      const font = await fetchDonationFont(name);
      if (font.error) return json(font.status, { error: font.error });
      return new Response(request.method === 'HEAD' ? null : font.body, {
        status: 200,
        headers: {
          'content-type': font.contentType,
          'cache-control': 'public, max-age=86400',
          'x-content-type-options': 'nosniff',
        },
      });
    }
    return json(404, { error: 'Not found' });
  },
};
