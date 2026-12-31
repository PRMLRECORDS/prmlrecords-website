/**
 * Branded Loop Station donation pages, served as self-contained HTML by the
 * Worker (inline CSS and JS, no build step, no external CSS framework).
 *
 * Brand sources:
 * - Palette and font roles: memory/brands/prml-records/brand.json (locked).
 *   primalBeige #F6E8C3, primalCharcoal #2E2D2D, primalRed #FE0103,
 *   primalStone #635D52, plus the registered rule #C4B99E and label #CABFA2.
 * - Button and window treatment mirrored from loop-station/landing.css
 *   (.ls-btn, .ls-btn--primary, .ls-window, .ls-topline) so the checkout looks
 *   like the product it supports.
 * - Logo: https://prmlrecords.com/assets/logo.svg, verified content-identical
 *   to the official v2.0 SVG (99-UNSORTED-REVIEW/PRML_Records/logos/svg/).
 * - Legal footer text: brand.json legal.footerEmail, verbatim.
 *
 * Fonts: the approved files live at https://prmlrecords.com/loop-station/fonts/.
 * The live site sends no Access-Control-Allow-Origin header, and cross-origin
 * @font-face loads are blocked without one, so the Worker serves the same three
 * files same-origin under /donate/fonts/* (see donate.js). If the site header
 * is added later, these URLs can point at prmlrecords.com directly.
 *
 * Design read: single-purpose donation checkout for Loop Station users, in
 * PRML's charcoal-on-beige screen-print language. ENERGY 2 / RHYTHM 1 / MOTION 1.
 * Focal point: the framed checkout window and its red CTA. Identity motif: the
 * landing page's "window" frame (charcoal body, three dots, uppercase bar) and
 * the record-hole dot before the eyebrow. Red is held for the CTA, the selected
 * amount, the window shadow, and thin rules; body copy stays charcoal on beige.
 */

const HOME_URL = 'https://prmlrecords.com/';
const LOOP_STATION_URL = 'https://prmlrecords.com/loop-station/';
const PRIVACY_URL = 'https://prmlrecords.com/privacypolicy.html';
const TERMS_URL = 'https://prmlrecords.com/termsofservice.html';
const SUPPORT_URL = 'https://prmlrecords.com/support.html';
const LOGO_URL = 'https://prmlrecords.com/assets/logo.svg';
const FAVICON_URL = 'https://prmlrecords.com/assets/favicon-32.png';
const OG_IMAGE_URL = 'https://prmlrecords.com/loop-station/assets/loop-station-ui.png';
const DONATE_URL = 'https://checkout.prmlrecords.com/donate';
const THANKS_URL = 'https://checkout.prmlrecords.com/donate/thanks';

const FONT_FACES = `
@font-face {
  font-family: 'Rubik Mono One';
  src: url('/donate/fonts/RubikMonoOne-Regular.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'Odibee Sans';
  src: url('/donate/fonts/OdibeeSans-Regular.woff2') format('woff2');
  font-weight: 400;
  font-style: normal;
  font-display: swap;
}
@font-face {
  font-family: 'Roboto Slab';
  src: url('/donate/fonts/RobotoSlab-Variable.woff2') format('woff2');
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}
`;

const SHARED_CSS = `
:root {
  --ls-cream: #F6E8C3;
  --ls-charcoal: #2E2D2D;
  --ls-red: #FE0103;
  --ls-stone: #635D52;
  --ls-rule: #C4B99E;
  --ls-label: #CABFA2;
  --ls-font-display: 'Rubik Mono One', 'Arial Black', sans-serif;
  --ls-font-label: 'Odibee Sans', 'Arial Narrow', sans-serif;
  --ls-font-body: 'Roboto Slab', Georgia, 'Times New Roman', serif;
  color-scheme: light;
}
*, *::before, *::after { box-sizing: border-box; }
[hidden] { display: none !important; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  min-width: 0;
  background:
    radial-gradient(circle at 1px 1px, rgba(46, 45, 45, 0.10) 1px, transparent 1.5px) 0 0 / 24px 24px,
    var(--ls-cream);
  color: var(--ls-charcoal);
  font-family: var(--ls-font-body);
  font-size: 18px;
  line-height: 1.55;
  overflow-wrap: break-word;
}
img { display: block; max-width: 100%; height: auto; }
a { color: var(--ls-charcoal); text-decoration-color: var(--ls-red); text-underline-offset: 3px; }
button, input { font: inherit; color: inherit; }
:where(a, button, input):focus-visible { outline: 4px solid var(--ls-red); outline-offset: 3px; }
h1, h2, h3 { text-wrap: balance; }
p, li { text-wrap: pretty; }
.ls-skip {
  position: fixed;
  left: 12px;
  top: 12px;
  z-index: 9999;
  padding: 12px 18px;
  border: 3px solid var(--ls-charcoal);
  border-radius: 10px;
  background: var(--ls-cream);
  color: var(--ls-charcoal);
  font-weight: 700;
  transform: translateY(-180%);
}
.ls-skip:focus { transform: translateY(0); }
.ls-wrap { width: min(1160px, 100%); margin: 0 auto; padding-inline: clamp(18px, 4vw, 48px); }

.ls-header { border-top: 8px solid var(--ls-red); background: var(--ls-charcoal); color: var(--ls-cream); }
.ls-header__inner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px 16px;
  min-height: 76px;
  padding-block: 12px;
}
.ls-brand {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  color: var(--ls-cream);
  text-decoration: none;
}
.ls-brand__mark { width: 44px; height: 44px; border-radius: 50%; box-shadow: 0 0 0 2px var(--ls-cream); }
.ls-brand__name {
  font-family: var(--ls-font-display);
  font-size: 20px;
  font-weight: 400;
  letter-spacing: -0.02em;
  line-height: 1;
  white-space: nowrap;
}
.ls-header__link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 14px;
  border: 2px solid var(--ls-cream);
  border-radius: 12px;
  color: var(--ls-cream);
  font-family: var(--ls-font-label);
  font-size: 20px;
  letter-spacing: 0.08em;
  line-height: 1.1;
  text-transform: uppercase;
  text-decoration: none;
}
.ls-header__link:hover { background: var(--ls-cream); color: var(--ls-charcoal); }

.ls-main { display: block; }
.ls-eyebrow {
  margin: 0 0 12px;
  color: var(--ls-stone);
  font-family: var(--ls-font-label);
  font-size: 21px;
  letter-spacing: 0.13em;
  line-height: 1.15;
  text-transform: uppercase;
}
.ls-eyebrow::before {
  content: '';
  display: inline-block;
  width: 11px;
  height: 11px;
  margin-right: 9px;
  border-radius: 50%;
  background: var(--ls-red);
  vertical-align: 0.06em;
}
.ls-lead {
  max-width: 48ch;
  margin: 22px 0 0;
  font-size: clamp(18px, 1.8vw, 22px);
  font-weight: 500;
  line-height: 1.5;
}
.ls-proof {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 20px;
  margin: 22px 0 0;
  padding: 0;
  list-style: none;
  color: var(--ls-stone);
  font-size: 16px;
  font-weight: 600;
}
.ls-proof li::before { content: '\\25CF'; margin-right: 8px; color: var(--ls-red); font-size: 12px; }
.ls-small { margin: 14px 0 0; color: var(--ls-stone); font-size: 15px; line-height: 1.5; }

.ls-window {
  margin: 0;
  padding: 12px;
  border: 3px solid var(--ls-charcoal);
  border-radius: 24px;
  background: var(--ls-charcoal);
  box-shadow: 9px 9px 0 var(--ls-red);
}
.ls-window__bar { display: flex; align-items: center; gap: 7px; padding: 4px 6px 12px; }
.ls-window__bar i { width: 11px; height: 11px; border: 2px solid var(--ls-cream); border-radius: 50%; }
.ls-window__bar span {
  margin-left: auto;
  color: var(--ls-label);
  font-family: var(--ls-font-label);
  font-size: 17px;
  letter-spacing: 0.11em;
  line-height: 1.15;
  text-transform: uppercase;
}
.ls-window__panel {
  padding: clamp(18px, 2.6vw, 28px);
  border-radius: 15px;
  background: var(--ls-cream);
  color: var(--ls-charcoal);
}
.ls-window__panel h2 {
  margin: 0;
  font-family: var(--ls-font-body);
  font-size: clamp(24px, 2.4vw, 30px);
  font-weight: 800;
  letter-spacing: -0.01em;
  line-height: 1.15;
}
.ls-panel__sub { margin: 8px 0 0; color: var(--ls-stone); font-size: 16px; line-height: 1.5; }

.ls-fieldset { min-width: 0; margin: 20px 0 0; padding: 0; border: 0; }
.ls-legend { margin: 0 0 10px; padding: 0; font-size: 17px; font-weight: 700; line-height: 1.3; }
.ls-amounts { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.ls-amount { position: relative; display: block; cursor: pointer; }
.ls-amount input { position: absolute; left: 0; top: 0; width: 1px; height: 1px; margin: 0; opacity: 0; }
.ls-amount__face {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 62px;
  padding: 10px 8px;
  border: 2px solid var(--ls-charcoal);
  border-radius: 14px;
  background: var(--ls-cream);
  color: var(--ls-charcoal);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.1;
  text-align: center;
  transition: background-color 120ms ease, color 120ms ease, box-shadow 120ms ease;
}
.ls-amount:hover .ls-amount__face { background: var(--ls-charcoal); color: var(--ls-cream); }
.ls-amount input:checked + .ls-amount__face {
  background: var(--ls-red);
  color: var(--ls-cream);
  box-shadow: 4px 4px 0 var(--ls-charcoal);
}
.ls-amount:hover input:checked + .ls-amount__face { background: var(--ls-red); color: var(--ls-cream); }
.ls-amount input:focus-visible + .ls-amount__face { outline: 4px solid var(--ls-red); outline-offset: 3px; }
.ls-amount__check { display: none; font-size: 17px; line-height: 1; }
.ls-amount input:checked + .ls-amount__face .ls-amount__check { display: inline; }

.ls-custom { display: grid; grid-template-columns: 108px minmax(0, 1fr); gap: 10px; align-items: end; margin-top: 8px; }
.ls-custom__label { display: block; margin: 0 0 5px; font-size: 15px; font-weight: 700; line-height: 1.3; }
.ls-custom__control {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 54px;
  padding: 0 12px;
  border: 2px solid var(--ls-charcoal);
  border-radius: 12px;
  background: var(--ls-cream);
}
.ls-custom__control:focus-within { outline: 4px solid var(--ls-red); outline-offset: 3px; }
.ls-custom__cur { font-size: 22px; font-weight: 700; color: var(--ls-stone); }
.ls-custom input {
  width: 100%;
  min-width: 0;
  min-height: 48px;
  padding: 8px 0;
  border: 0;
  background: transparent;
  color: var(--ls-charcoal);
  font-family: var(--ls-font-body);
  font-size: 20px;
  font-weight: 600;
}
.ls-custom input:focus-visible { outline: none; }
.ls-custom input::placeholder { color: var(--ls-stone); opacity: 1; }
.ls-help { margin: 8px 0 0; color: var(--ls-stone); font-size: 14px; line-height: 1.5; }

.ls-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  min-height: 56px;
  padding: 14px 22px;
  border: 3px solid var(--ls-charcoal);
  border-radius: 15px;
  background: var(--ls-cream);
  color: var(--ls-charcoal);
  font-family: var(--ls-font-body);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.15;
  text-align: center;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 120ms ease, color 120ms ease, transform 100ms ease, box-shadow 120ms ease;
}
.ls-btn:hover { background: var(--ls-charcoal); color: var(--ls-cream); transform: translateY(-2px); }
.ls-btn:active { transform: translateY(1px); }
.ls-btn--primary { background: var(--ls-red); color: var(--ls-cream); box-shadow: 5px 5px 0 var(--ls-charcoal); }
.ls-btn--primary:hover { background: var(--ls-charcoal); color: var(--ls-cream); }
.ls-btn--big { min-height: 64px; padding: 16px 26px; font-size: 23px; }
.ls-btn:disabled {
  background: var(--ls-stone);
  color: var(--ls-cream);
  border-color: var(--ls-charcoal);
  box-shadow: none;
  cursor: not-allowed;
  transform: none;
}
.ls-btn:disabled:hover { background: var(--ls-stone); color: var(--ls-cream); transform: none; }
.ls-cta { width: 100%; margin-top: 18px; }
.ls-fine { margin: 12px 0 0; color: var(--ls-stone); font-size: 14px; line-height: 1.5; }
.ls-linkbtn {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 4px 6px;
  border: 0;
  border-radius: 8px;
  background: none;
  color: var(--ls-charcoal);
  font-family: var(--ls-font-body);
  font-size: 16px;
  font-weight: 700;
  text-decoration: underline;
  text-decoration-color: var(--ls-red);
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
  cursor: pointer;
}
.ls-linkbtn:hover { background: var(--ls-charcoal); color: var(--ls-cream); }
.ls-text-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ls-charcoal);
  font-weight: 700;
  text-decoration-thickness: 2px;
  text-underline-offset: 4px;
}
.ls-text-link:hover { background: var(--ls-charcoal); color: var(--ls-cream); }

.ls-status { margin: 14px 0 0; padding: 0; font-size: 16px; font-weight: 700; line-height: 1.45; }
.ls-status:empty { display: none; }
.ls-status:focus-visible { outline: 4px solid var(--ls-red); outline-offset: 3px; }
.ls-status[data-tone] {
  padding: 12px 14px;
  border: 2px solid var(--ls-charcoal);
  border-left: 10px solid var(--ls-red);
  border-radius: 12px;
  background: var(--ls-cream);
  color: var(--ls-charcoal);
}
.ls-checkout { margin-top: 18px; }
.ls-checkout__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-bottom: 10px;
}
.ls-checkout__head h2 { margin: 0; font-family: var(--ls-font-body); font-size: 22px; font-weight: 800; line-height: 1.2; }
.ls-stripe {
  min-height: 420px;
  border: 2px solid var(--ls-charcoal);
  border-radius: 14px;
  background: var(--ls-cream);
  overflow: hidden;
}
.ls-noscript {
  margin: 16px 0 0;
  padding: 12px 14px;
  border: 2px solid var(--ls-charcoal);
  border-left: 10px solid var(--ls-red);
  border-radius: 12px;
  font-size: 16px;
  font-weight: 600;
  line-height: 1.5;
}

.ls-footer {
  padding: clamp(26px, 4vw, 40px) 0 calc(30px + env(safe-area-inset-bottom, 0px));
  border-top: 7px solid var(--ls-red);
  background: var(--ls-charcoal);
  color: var(--ls-cream);
}
.ls-footer__grid { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 20px 40px; }
.ls-footer__brand {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  min-height: 44px;
  color: var(--ls-cream);
  font-family: var(--ls-font-display);
  font-size: 18px;
  text-decoration: none;
}
.ls-footer__brand img { width: 38px; height: 38px; border-radius: 50%; box-shadow: 0 0 0 2px var(--ls-cream); }
.ls-footer__legal { flex: 1 1 460px; min-width: 0; margin: 10px 0 0; color: var(--ls-label); font-size: 14px; line-height: 1.6; }
.ls-footer__legal a { color: var(--ls-cream); text-underline-offset: 3px; }
.ls-footer__legal a:hover { color: var(--ls-label); }
.ls-footer__links { display: flex; flex-wrap: wrap; gap: 2px 18px; margin: 0; padding: 0; list-style: none; }
.ls-footer__links a {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ls-cream);
  font-size: 15px;
  font-weight: 600;
  text-underline-offset: 4px;
}
.ls-footer__links a:hover { color: var(--ls-label); }

@media (max-width: 1020px) {
  .ls-window { max-width: 680px; }
}
@media (max-width: 640px) {
  .ls-wrap { padding-inline: 16px; }
  .ls-brand__name { font-size: 16px; }
  .ls-header__inner { gap: 8px 10px; min-height: 68px; }
  .ls-header__link { font-size: 18px; padding: 7px 11px; }
  .ls-amounts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .ls-btn { width: 100%; }
  .ls-custom { grid-template-columns: 104px minmax(0, 1fr); }
  .ls-window { box-shadow: 6px 6px 0 var(--ls-red); }
  .ls-footer__grid { flex-direction: column; }
}
@media (max-width: 420px) {
  .ls-custom { grid-template-columns: 1fr; align-items: stretch; }
  .ls-custom__label { margin-top: 2px; }
}
@media (prefers-reduced-motion: reduce) {
  html { scroll-behavior: auto; }
  *, *::before, *::after { transition-duration: 0.01ms !important; animation-duration: 0.01ms !important; }
}
`;

const DONATE_CSS = `
.ls-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(0, 0.95fr);
  gap: clamp(28px, 5vw, 72px);
  align-items: start;
  padding-block: clamp(40px, 6vw, 82px) clamp(48px, 7vw, 96px);
}
.ls-intro { padding-top: clamp(4px, 2vw, 24px); }
.ls-intro h1 {
  margin: 0;
  font-family: var(--ls-font-display);
  font-size: clamp(34px, 4.1vw, 54px);
  font-weight: 400;
  letter-spacing: -0.045em;
  line-height: 1.02;
}
.ls-intro h1 span { display: block; color: var(--ls-red); }
@media (max-width: 1020px) {
  .ls-layout { grid-template-columns: 1fr; }
}
`;

const THANKS_CSS = `
.ls-thanks { padding-block: clamp(46px, 7vw, 92px) clamp(56px, 8vw, 112px); }
.ls-thanks__head { max-width: 760px; }
.ls-thanks h1 {
  margin: 0;
  font-family: var(--ls-font-display);
  font-size: clamp(44px, 7vw, 88px);
  font-weight: 400;
  letter-spacing: -0.045em;
  line-height: 0.95;
}
.ls-thanks h1 span { display: block; color: var(--ls-red); }
.ls-thanks__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: clamp(24px, 4vw, 56px);
  align-items: start;
  margin-top: clamp(28px, 4vw, 44px);
}
.ls-thanks__card { max-width: 620px; }
.ls-next { margin: 0; padding: 0; list-style: none; display: grid; gap: 14px; }
.ls-next li { padding-left: 18px; border-left: 6px solid var(--ls-red); font-size: 17px; line-height: 1.55; }
.ls-next strong { display: block; font-weight: 800; }
.ls-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 18px; margin-top: 22px; }
.ls-actions .ls-btn { width: auto; }
@media (max-width: 1020px) {
  .ls-thanks__grid { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .ls-actions { align-items: stretch; }
  .ls-actions .ls-btn { width: 100%; }
}
`;

const HEADER_HTML = `
<header class="ls-header">
  <div class="ls-wrap ls-header__inner">
    <a class="ls-brand" href="${HOME_URL}" aria-label="PRML RECORDS home">
      <img class="ls-brand__mark" src="${LOGO_URL}" alt="" width="44" height="44">
      <span class="ls-brand__name">PRML RECORDS</span>
    </a>
    <a class="ls-header__link" href="${LOOP_STATION_URL}">Loop Station</a>
  </div>
</header>`;

const LEGAL_FOOTER_HTML = `PRML RECORDS LLC &middot; 4485 Fulton Industrial Blvd. SW, Ste A1 PMB 1167, Atlanta, GA 30336 &middot; <a href="mailto:info@prmlrecords.com">info@prmlrecords.com</a> &middot; <a href="tel:+17706867726">(770) 686-7726</a>`;

const FOOTER_HTML = `
<footer class="ls-footer">
  <div class="ls-wrap ls-footer__grid">
    <div>
      <a class="ls-footer__brand" href="${HOME_URL}">
        <img src="${LOGO_URL}" alt="" width="38" height="38">
        PRML RECORDS
      </a>
      <p class="ls-footer__legal">${LEGAL_FOOTER_HTML}</p>
    </div>
    <nav aria-label="Footer">
      <ul class="ls-footer__links">
        <li><a href="${LOOP_STATION_URL}">Loop Station</a></li>
        <li><a href="${SUPPORT_URL}">Support</a></li>
        <li><a href="${PRIVACY_URL}">Privacy Policy</a></li>
        <li><a href="${TERMS_URL}">Terms of Service</a></li>
      </ul>
    </nav>
  </div>
</footer>`;

function shell({ title, description, canonical, robots = '', body, css = '', script = '', stripe = false, ogImage = '' }) {
  const og = ogImage ? `\n  <meta property="og:image" content="${ogImage}">` : '';
  const robotsTag = robots ? `\n  <meta name="robots" content="${robots}">` : '';
  const stripeScript = stripe ? '\n<script src="https://js.stripe.com/v3/"></script>' : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${canonical}">${robotsTag}
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="PRML RECORDS">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${canonical}">${og}
  <meta name="twitter:card" content="summary_large_image">
  <meta name="theme-color" content="#2E2D2D">
  <link rel="icon" type="image/png" sizes="32x32" href="${FAVICON_URL}">
  <style>${FONT_FACES}${SHARED_CSS}${css}</style>
</head>
<body>
  <a class="ls-skip" href="#main">Skip to main content</a>${HEADER_HTML}
${body}${FOOTER_HTML}${stripeScript}
${script}
</body>
</html>`;
}

const DONATE_BODY = `
<main id="main" class="ls-main">
  <div class="ls-wrap ls-layout">
    <section class="ls-intro" aria-labelledby="donate-title">
      <p class="ls-eyebrow">PRML Loop Station</p>
      <h1 id="donate-title">Keep the Loop Station <span>free.</span></h1>
      <p class="ls-lead">Five big buttons, no manual, no install. PRML Loop Station is free in your browser. Your donation supports hosting, maintenance, and new loop features.</p>
      <ul class="ls-proof">
        <li>Free in your browser</li>
        <li>No install</li>
        <li>Records stay on your device</li>
      </ul>
      <p class="ls-small">One-time donation in U.S. dollars. No subscription and no account required.</p>
    </section>

    <section class="ls-window" aria-labelledby="checkout-title">
      <div class="ls-window__bar" aria-hidden="true"><i></i><i></i><i></i><span>Secure checkout &middot; Stripe</span></div>
      <div class="ls-window__panel">
        <h2 id="checkout-title">Choose your donation</h2>
        <p class="ls-panel__sub">Pick an amount, then finish the payment in the secure Stripe form.</p>

        <div id="donate-picker">
          <form id="donate-form" novalidate>
            <fieldset class="ls-fieldset">
              <legend class="ls-legend">Amount (USD)</legend>
              <div class="ls-amounts">
                <label class="ls-amount"><input type="radio" name="amount" value="500"><span class="ls-amount__face"><span class="ls-amount__check" aria-hidden="true">&#10003;</span>$5</span></label>
                <label class="ls-amount"><input type="radio" name="amount" value="1000"><span class="ls-amount__face"><span class="ls-amount__check" aria-hidden="true">&#10003;</span>$10</span></label>
                <label class="ls-amount"><input type="radio" name="amount" value="2500" checked><span class="ls-amount__face"><span class="ls-amount__check" aria-hidden="true">&#10003;</span>$25</span></label>
                <label class="ls-amount"><input type="radio" name="amount" value="5000"><span class="ls-amount__face"><span class="ls-amount__check" aria-hidden="true">&#10003;</span>$50</span></label>
              </div>
              <div class="ls-custom">
                <label class="ls-amount"><input type="radio" name="amount" value="custom"><span class="ls-amount__face"><span class="ls-amount__check" aria-hidden="true">&#10003;</span>Custom</span></label>
                <div>
                  <label class="ls-custom__label" for="custom-amount">Custom amount (USD)</label>
                  <div class="ls-custom__control">
                    <span class="ls-custom__cur" aria-hidden="true">$</span>
                    <input id="custom-amount" name="custom-amount" type="number" inputmode="decimal" min="1" max="1000" step="0.01" placeholder="25.00" autocomplete="off" aria-describedby="custom-help">
                  </div>
                </div>
              </div>
              <p id="custom-help" class="ls-help">Enter $1 to $1,000. Typing here selects the custom amount.</p>
            </fieldset>
            <button id="donate-cta" class="ls-btn ls-btn--primary ls-btn--big ls-cta" type="submit" disabled>Loading checkout...</button>
          </form>
          <p class="ls-fine">Payment is handled by Stripe. PRML RECORDS never sees your card number. Donations are not tax-deductible.</p>
          <noscript><p class="ls-noscript">Secure checkout needs JavaScript. Email <a href="mailto:info@prmlrecords.com">info@prmlrecords.com</a> or call <a href="tel:+17706867726">(770) 686-7726</a> for help with a donation.</p></noscript>
        </div>

        <p id="donate-status" class="ls-status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1"></p>

        <section id="checkout-panel" class="ls-checkout" aria-labelledby="checkout-subtitle" hidden>
          <div class="ls-checkout__head">
            <h2 id="checkout-subtitle">Secure checkout</h2>
            <button type="button" id="change-amount" class="ls-linkbtn">Change amount</button>
          </div>
          <p id="checkout-loading" class="ls-help" hidden>Loading your secure checkout...</p>
          <div id="donation-checkout" class="ls-stripe" aria-busy="false"></div>
          <p class="ls-help">Your donation total is set by the amount you chose. Stripe shows the final total before you pay and emails your receipt.</p>
        </section>
      </div>
    </section>
  </div>
</main>`;

// Client script for the donation page. No template literals or backticks inside:
// this whole string is embedded in a <script> block. Safe DOM writes only
// (textContent / createElement via Stripe), never innerHTML.
const DONATE_SCRIPT = `
<script>
(function () {
  'use strict';

  var form = document.getElementById('donate-form');
  var picker = document.getElementById('donate-picker');
  var cta = document.getElementById('donate-cta');
  var statusEl = document.getElementById('donate-status');
  var customInput = document.getElementById('custom-amount');
  var checkoutPanel = document.getElementById('checkout-panel');
  var mountEl = document.getElementById('donation-checkout');
  var loadingEl = document.getElementById('checkout-loading');
  var changeBtn = document.getElementById('change-amount');

  var state = { stripe: null, checkout: null, amountCents: 0, busy: false, ready: false };
  var MIN_CENTS = 100;
  var MAX_CENTS = 100000;

  function money(cents) {
    var whole = cents % 100 === 0;
    return '$' + (cents / 100).toLocaleString('en-US', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 });
  }

  function selectedRadio() {
    return form.querySelector('input[name="amount"]:checked');
  }

  function readAmountCents() {
    var selected = selectedRadio();
    if (!selected) return { error: 'Choose a donation amount.' };
    if (selected.value !== 'custom') {
      var fixed = Number(selected.value);
      if (!isFinite(fixed) || fixed % 1 !== 0) return { error: 'Choose a donation amount.' };
      return { cents: fixed };
    }
    var raw = String(customInput.value).trim();
    if (raw === '') return { error: 'Enter a custom donation amount in dollars.' };
    var dollars = Number(raw);
    if (!isFinite(dollars)) return { error: 'Enter a valid dollar amount, like 25 or 12.50.' };
    var cents = Math.round(dollars * 100);
    if (Math.abs(dollars * 100 - cents) > 0.000001) return { error: 'Enter dollars and cents, like 25 or 12.50.' };
    if (cents < MIN_CENTS) return { error: 'The minimum donation is $1.' };
    if (cents > MAX_CENTS) return { error: 'The maximum donation is $1,000.' };
    return { cents: cents };
  }

  function updateCta() {
    if (state.busy) return;
    var selected = selectedRadio();
    var label = 'Donate';
    if (selected && selected.value !== 'custom') {
      label = 'Donate ' + money(Number(selected.value));
    } else if (selected) {
      var read = readAmountCents();
      if (!read.error) label = 'Donate ' + money(read.cents);
    }
    cta.textContent = label;
  }

  function setStatus(message, tone) {
    statusEl.textContent = message || '';
    if (message && tone) statusEl.setAttribute('data-tone', tone);
    else statusEl.removeAttribute('data-tone');
  }

  function focusStatus() {
    try { statusEl.focus({ preventScroll: false }); } catch (e) { statusEl.focus(); }
  }

  function setBusy(busy, busyLabel) {
    state.busy = busy;
    form.setAttribute('aria-busy', busy ? 'true' : 'false');
    if (busy) {
      cta.disabled = true;
      cta.textContent = busyLabel || 'Preparing secure checkout...';
    } else {
      cta.disabled = !state.ready;
      updateCta();
    }
  }

  function showError(message) {
    setBusy(false);
    setStatus(message, 'error');
    focusStatus();
  }

  function setCheckoutLoading(loading) {
    loadingEl.hidden = !loading;
    mountEl.setAttribute('aria-busy', loading ? 'true' : 'false');
  }

  function clearMount() {
    try { mountEl.replaceChildren(); } catch (e) { mountEl.textContent = ''; }
  }

  function teardownCheckout() {
    if (state.checkout) {
      try { state.checkout.destroy(); } catch (e) { /* instance already gone */ }
      state.checkout = null;
    }
    clearMount();
    setCheckoutLoading(false);
    checkoutPanel.hidden = true;
    picker.hidden = false;
  }

  function changeAmount() {
    if (state.busy) return;
    state.amountCents = 0;
    teardownCheckout();
    setStatus('Choose a new amount to update your donation.', 'info');
    var selected = selectedRadio();
    if (selected) selected.focus();
  }

  function markUnavailable(message) {
    state.ready = false;
    state.stripe = null;
    cta.disabled = true;
    cta.textContent = 'Donations unavailable';
    setStatus(message, 'error');
  }

  function initStripe(cfg) {
    if (!cfg || !cfg.publishableKey) {
      markUnavailable('Donations are not available right now. Please try again shortly or email info@prmlrecords.com.');
      return;
    }
    if (typeof window.Stripe !== 'function') {
      markUnavailable('The secure checkout could not load. Check your connection, then reload this page.');
      return;
    }
    try {
      state.stripe = window.Stripe(cfg.publishableKey);
      state.ready = true;
      cta.disabled = false;
      updateCta();
    } catch (e) {
      markUnavailable('The secure checkout could not start. Reload this page or email info@prmlrecords.com.');
    }
  }

  function loadConfig() {
    fetch('/donate/config', { headers: { accept: 'application/json' } })
      .then(function (res) {
        if (!res.ok) throw new Error('config');
        return res.json();
      })
      .then(initStripe)
      .catch(function () {
        markUnavailable('Donations are not available right now. Check your connection and reload this page.');
      });
  }

  function friendlyMessage(error) {
    if (error && error.friendly) return error.message;
    return 'We could not reach the secure checkout. Check your connection and try again.';
  }

  function startCheckout() {
    if (state.busy) return;
    if (!state.ready || !state.stripe) {
      setStatus('Donations are not available right now. Please try again shortly or email info@prmlrecords.com.', 'error');
      focusStatus();
      return;
    }
    var read = readAmountCents();
    if (read.error) {
      setStatus(read.error, 'error');
      focusStatus();
      return;
    }
    if (state.checkout && state.amountCents === read.cents) {
      setStatus('Your secure checkout is ready. Complete your donation in the form below.', 'info');
      return;
    }

    setBusy(true, 'Preparing secure checkout...');
    setStatus('Preparing your secure checkout...', 'info');

    fetch('/donate/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ amountCents: read.cents }),
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (!res.ok || !data || !data.clientSecret) {
            var message = data && data.error ? data.error : 'We could not start the checkout. Please try again.';
            var error = new Error(message);
            error.friendly = true;
            throw error;
          }
          return data;
        });
      })
      .catch(function (error) {
        showError(friendlyMessage(error));
      })
      .then(function (data) {
        if (!data) return null;
        if (state.checkout) {
          try { state.checkout.destroy(); } catch (e) { /* instance already gone */ }
          state.checkout = null;
          clearMount();
        }
        picker.hidden = true;
        checkoutPanel.hidden = false;
        setCheckoutLoading(true);
        var options = {
          fetchClientSecret: function () { return Promise.resolve(data.clientSecret); },
        };
        var method = null;
        if (typeof state.stripe.initEmbeddedCheckout === 'function') {
          method = state.stripe.initEmbeddedCheckout.bind(state.stripe);
        } else if (typeof state.stripe.createEmbeddedCheckoutPage === 'function') {
          method = state.stripe.createEmbeddedCheckoutPage.bind(state.stripe);
        }
        if (!method) throw new Error('Embedded checkout is unsupported in this browser.');
        return method(options);
      })
      .then(function (checkout) {
        if (!checkout) return;
        checkout.mount('#donation-checkout');
        state.checkout = checkout;
        state.amountCents = read.cents;
        setCheckoutLoading(false);
        setBusy(false);
        setStatus('Secure checkout is ready. Complete your donation in the form below.', 'ok');
        focusStatus();
      })
      .catch(function (error) {
        if (state.checkout) return;
        clearMount();
        picker.hidden = false;
        checkoutPanel.hidden = true;
        setCheckoutLoading(false);
        var message = error && error.message === 'Embedded checkout is unsupported in this browser.'
          ? error.message
          : 'We could not open the secure checkout. Please try again or email info@prmlrecords.com.';
        showError(message);
      });
  }

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    startCheckout();
  });

  form.addEventListener('change', function (event) {
    if (event.target && event.target.name === 'amount') {
      updateCta();
      if (statusEl.getAttribute('data-tone') === 'error') setStatus('', '');
    }
  });

  customInput.addEventListener('input', function () {
    var customRadio = form.querySelector('input[name="amount"][value="custom"]');
    if (customRadio && !customRadio.checked) customRadio.checked = true;
    updateCta();
    if (statusEl.getAttribute('data-tone') === 'error') setStatus('', '');
  });

  changeBtn.addEventListener('click', changeAmount);

  updateCta();
  loadConfig();
})();
</script>`;

const THANKS_BODY = `
<main id="main" class="ls-main">
  <div class="ls-wrap ls-thanks">
    <div class="ls-thanks__head">
      <p class="ls-eyebrow">PRML Loop Station</p>
      <h1>Thank <span>you.</span></h1>
      <p class="ls-lead">Your donation keeps the Loop Station free in your browser and supports the work behind it.</p>
    </div>

    <div class="ls-thanks__grid">
      <section class="ls-window ls-thanks__card" aria-labelledby="next-title">
        <div class="ls-window__bar" aria-hidden="true"><i></i><i></i><i></i><span>Donation complete</span></div>
        <div class="ls-window__panel">
          <h2 id="next-title">What happens next</h2>
          <ul class="ls-next">
            <li><strong>Receipt</strong>Stripe sends the receipt to the email address you used at checkout.</li>
            <li><strong>Record</strong>Your donation is recorded in PRML RECORDS' Stripe account under the Loop Station campaign.</li>
            <li><strong>Questions</strong>Email <a href="mailto:info@prmlrecords.com">info@prmlrecords.com</a> or call <a href="tel:+17706867726">(770) 686-7726</a>.</li>
          </ul>
          <div class="ls-actions">
            <a class="ls-btn ls-btn--primary ls-btn--big" href="${LOOP_STATION_URL}">Back to the Loop Station</a>
            <a class="ls-text-link" href="${DONATE_URL}">Make another donation</a>
          </div>
        </div>
      </section>
      <div>
        <p class="ls-small">If you did not finish the payment, no donation was taken. You can return to the <a href="${DONATE_URL}">donation page</a> and try again.</p>
        <p class="ls-small">Receipt questions: email <a href="mailto:info@prmlrecords.com">info@prmlrecords.com</a> with the date of your donation and the email address you used at checkout.</p>
      </div>
    </div>
  </div>
</main>`;

export function renderDonatePage() {
  return shell({
    title: 'Donate to PRML Loop Station | PRML RECORDS',
    description: 'Support PRML Loop Station with a one-time donation. Choose $5, $10, $25, $50, or a custom amount. Secure checkout by Stripe.',
    canonical: DONATE_URL,
    ogImage: OG_IMAGE_URL,
    body: DONATE_BODY,
    css: DONATE_CSS,
    script: DONATE_SCRIPT,
    stripe: true,
  });
}

export function renderThanksPage() {
  return shell({
    title: 'Thank you | PRML Loop Station Donation | PRML RECORDS',
    description: 'Thank you for supporting PRML Loop Station. Your donation keeps the Loop Station free in your browser.',
    canonical: THANKS_URL,
    robots: 'noindex, nofollow',
    body: THANKS_BODY,
    css: THANKS_CSS,
  });
}
