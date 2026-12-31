/**
 * PRML Loop Station donation logic.
 *
 * Kept dependency-free like the rest of the Worker: one form-encoded fetch to
 * api.stripe.com. The browser never chooses the price for shop items, but a
 * donation is defined by the donor, so the amount is validated here on the
 * server (integer cents, $1.00 to $1,000.00) before it is sent to Stripe.
 *
 * Stripe account note (checked 2026-12-31): the PRML live account's default API
 * version predates 2026-03-25.dahlia, where Checkout Sessions still use
 * ui_mode=embedded and Stripe.js still exposes initEmbeddedCheckout. The new
 * version renamed those to embedded_page / createEmbeddedCheckoutPage; the
 * page feature-detects both client methods so it survives an account upgrade.
 */

export const DONATION = Object.freeze({
  currency: 'usd',
  productName: 'PRML Loop Station Donation',
  minCents: 100,
  maxCents: 100000,
  presets: Object.freeze([500, 1000, 2500, 5000]),
  returnUrl: 'https://checkout.prmlrecords.com/donate/thanks?session_id={CHECKOUT_SESSION_ID}',
});

/**
 * The approved PRML font files, as hosted on the main site. The Worker serves
 * them same-origin under /donate/fonts/* because prmlrecords.com sends no
 * Access-Control-Allow-Origin header and cross-origin @font-face loads fail
 * without one. Add the header on the site and the browser could load them
 * directly; the files are identical either way.
 */
export const DONATION_FONTS = Object.freeze({
  'RubikMonoOne-Regular.woff2': 'https://prmlrecords.com/loop-station/fonts/RubikMonoOne-Regular.woff2',
  'OdibeeSans-Regular.woff2': 'https://prmlrecords.com/loop-station/fonts/OdibeeSans-Regular.woff2',
  'RobotoSlab-Variable.woff2': 'https://prmlrecords.com/loop-station/fonts/RobotoSlab-Variable.woff2',
});

const MAX_FONT_BYTES = 512 * 1024;
const PUBLISHABLE_KEY_RE = /^pk_(live|test)_[A-Za-z0-9_]{8,}$/;

function dollars(cents) {
  const whole = cents / 100;
  return Number.isInteger(whole) ? `$${whole}` : `$${whole.toFixed(2)}`;
}

/**
 * Validate the donor's amount. Only a JSON number that is an integer number of
 * cents inside the range is accepted; strings, floats, NaN and Infinity are not.
 */
export function validateDonationAmount(value) {
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    return { ok: false, status: 400, error: 'Donation amount must be a whole number of cents.' };
  }
  if (value < DONATION.minCents || value > DONATION.maxCents) {
    return {
      ok: false,
      status: 400,
      error: `Donation must be between ${dollars(DONATION.minCents)} and ${dollars(DONATION.maxCents)}.`,
    };
  }
  return { ok: true, amountCents: value };
}

/**
 * Public config for GET /donate/config. Exposes the publishable key and amount
 * rules only. A value that is not a publishable key (for example a secret key
 * pasted into the wrong variable) is reported as not configured rather than
 * echoed, so a misconfiguration can never leak the secret.
 */
export function publicDonationConfig(env) {
  const raw = typeof env?.STRIPE_PUBLISHABLE_KEY === 'string' ? env.STRIPE_PUBLISHABLE_KEY.trim() : '';
  const publishableKey = PUBLISHABLE_KEY_RE.test(raw) ? raw : null;
  return {
    publishableKey,
    configured: Boolean(publishableKey),
    currency: DONATION.currency,
    minAmountCents: DONATION.minCents,
    maxAmountCents: DONATION.maxCents,
    presets: [...DONATION.presets],
  };
}

/**
 * Create a Stripe Checkout Session in embedded mode for one donation.
 * Returns { clientSecret, sessionId } on success or { error, status }.
 */
export async function createDonationSession(env, amountCents) {
  const check = validateDonationAmount(amountCents);
  if (!check.ok) return { error: check.error, status: check.status };
  if (!env?.STRIPE_SECRET_KEY) {
    return { error: 'Donations are not configured yet.', status: 503 };
  }

  const p = new URLSearchParams();
  p.append('mode', 'payment');
  p.append('ui_mode', 'embedded');
  p.append('submit_type', 'donate');
  p.append('line_items[0][price_data][currency]', DONATION.currency);
  p.append('line_items[0][price_data][product_data][name]', DONATION.productName);
  p.append('line_items[0][price_data][unit_amount]', String(check.amountCents));
  p.append('line_items[0][quantity]', '1');
  p.append('metadata[kind]', 'donation');
  p.append('metadata[campaign]', 'loop_station');
  p.append('metadata[source]', 'donation_page');
  p.append('return_url', env.DONATE_RETURN_URL || DONATION.returnUrl);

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
    console.error('donation network error', err?.message);
    return { error: 'Donations are temporarily unavailable. Please try again.', status: 502 };
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.client_secret || !data?.id) {
    // Log identifiers and Stripe's own error metadata only, never request data.
    console.error('donation session error', res.status, data?.error?.code, data?.error?.type);
    return { error: 'Donations are temporarily unavailable. Please try again.', status: 502 };
  }
  return { clientSecret: data.client_secret, sessionId: data.id };
}

/**
 * Fetch an allowlisted font from the main site for same-origin serving.
 * Returns { body, contentType } or { error, status }.
 */
export async function fetchDonationFont(name) {
  if (!Object.prototype.hasOwnProperty.call(DONATION_FONTS, name)) {
    return { error: 'Font not found.', status: 404 };
  }
  let upstream;
  try {
    upstream = await fetch(DONATION_FONTS[name], { cf: { cacheEverything: true, cacheTtl: 86400 } });
  } catch (err) {
    console.error('font proxy network error', err?.message);
    return { error: 'Font is temporarily unavailable.', status: 502 };
  }
  if (!upstream.ok) {
    console.error('font proxy upstream error', upstream.status);
    return { error: 'Font is temporarily unavailable.', status: 502 };
  }
  const body = await upstream.arrayBuffer();
  if (!body || body.byteLength === 0 || body.byteLength > MAX_FONT_BYTES) {
    console.error('font proxy unexpected size', body?.byteLength);
    return { error: 'Font is temporarily unavailable.', status: 502 };
  }
  return { body, contentType: 'font/woff2' };
}
