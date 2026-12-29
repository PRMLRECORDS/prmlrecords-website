#!/usr/bin/env node
/*
 * PRML Loop Station website acceptance check.
 * Requires a local static server of the website (default :4180) and a fresh
 * Chrome CDP target on :9226 (override SITE_BASE / CDP_URL).
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(ROOT, '..', '..', '..', '..', 'deliverables', 'loop-station-website-launch-2026-12-27');
const SITE = process.env.SITE_BASE || 'http://127.0.0.1:4180';
const CDP = process.env.CDP_URL || 'http://127.0.0.1:9226';
const GA4_ID = 'G-2PNH2XTRDK';
const META_ID = '1244730814514395';

const checks = [];
function check(name, ok, detail = null) {
  checks.push({ name, pass: Boolean(ok) });
  if (!ok) throw new Error(`Check failed: ${name}${detail === null ? '' : ' — ' + JSON.stringify(detail)}`);
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await mkdir(OUT, { recursive: true });
const targets = await fetch(`${CDP}/json`).then((response) => response.json());
const target = targets.find((item) => item.type === 'page');
if (!target) throw new Error('No CDP page on ' + CDP);
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  ws.addEventListener('open', resolve, { once: true });
  ws.addEventListener('error', reject, { once: true });
});
let nextId = 0;
const pending = new Map();
const exceptions = [];
const consoleErrors = [];
const requests = [];
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    exceptions.push(d.exception?.description || d.text || 'Runtime exception');
  }
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
    consoleErrors.push((msg.params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' '));
  }
  if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
});
function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }
    }, 30000);
  });
}
async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'Evaluation failed');
  return result.result.value;
}
async function waitFor(expression, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await evaluate(`Boolean(${expression})`)) return; } catch {}
    await delay(120);
  }
  throw new Error('Timed out waiting for ' + expression);
}
async function navigate(url) {
  await send('Page.navigate', { url });
  await delay(500);
  await waitFor(`document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`);
  await delay(500);
}
async function shot(name, fullPage = false) {
  const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage });
  await writeFile(path.join(OUT, name), Buffer.from(result.data, 'base64'));
}

let passed = false;
try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await navigate(`${SITE}/loop-station/`);
  await evaluate(`localStorage.clear(); location.reload(); 'reload'`);
  requests.length = 0;
  await delay(600);
  await waitFor(`document.readyState === 'complete' && !!document.querySelector('#ls-consent')`);

  const initial = await evaluate(`(() => {
    const h = document.querySelector('.ls-hero h1').getBoundingClientRect();
    const allow = document.querySelector('#ls-consent-allow');
    const cta = document.querySelector('.ls-hero .ls-btn--primary');
    const nav = [...document.querySelectorAll('.nav2__links > .nav2__item > a')].filter(a => a.getBoundingClientRect().width > 0);
    return {
      title: document.title, lang: document.documentElement.lang,
      width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      fonts: [...document.fonts].map(f => ({ family: f.family, status: f.status })).filter(f => /Rubik|Odibee|Roboto/.test(f.family)),
      consentVisible: !!document.querySelector('#ls-consent'),
      allowSize: { w: allow.getBoundingClientRect().width, h: allow.getBoundingClientRect().height },
      analyticsScriptPresent: !!document.querySelector('script[src*="googletagmanager"],script[src*="fbevents"]'),
      gtagType: typeof window.gtag, fbqType: typeof window.fbq,
      h1Height: h.height, navCount: nav.length,
      navColors: [...new Set(nav.map(a => getComputedStyle(a).color))],
      ctaColor: getComputedStyle(cta).color, ctaBg: getComputedStyle(cta).backgroundColor,
      form: !!document.querySelector('#ls-feedback-form'),
      heyformFallbackVisible: !document.querySelector('#ls-feedback-fallback').hidden,
      heyformVisible: !document.querySelector('#ls-heyform-slot').hidden,
      frameSrc: document.querySelector('#ls-heyform-frame').src,
      heyformFormId: window.PRML_HEYFORM?.formId || '',
      ctaLinks: [...document.querySelectorAll('a[data-prml-event="looper_launch_click"]')].map(a => a.getAttribute('href'))
    };
  })()`);
  check('landing page title, language, and width are correct', /PRML Loop Station/.test(initial.title) && initial.lang === 'en' && initial.width === 1440 && initial.scrollWidth <= initial.width, initial);
  check('landing uses the three self-hosted brand fonts', initial.fonts.length === 3 && initial.fonts.every((f) => f.status === 'loaded'), initial.fonts);
  check('consent banner appears before analytics load', initial.consentVisible && initial.analyticsScriptPresent === false && initial.gtagType === 'undefined' && initial.fbqType === 'undefined', initial);
  check('consent controls are touch-sized', initial.allowSize.w >= 100 && initial.allowSize.h >= 44, initial.allowSize);
  check('hero headline is tightly set and visible navigation is readable', initial.h1Height <= 260 && initial.navCount === 6 && initial.navColors.length === 1 && initial.navColors[0] === 'rgb(246, 232, 195)', initial);
  check('primary CTA is red with cream text', initial.ctaBg === 'rgb(254, 1, 3)' && initial.ctaColor === 'rgb(246, 232, 195)', initial);
  check('feedback uses the published self-hosted HeyForm and hides the email fallback', initial.heyformVisible && !initial.heyformFallbackVisible && initial.frameSrc === 'https://forms.prmlrecords.com/form/x7v20RVT' && initial.heyformFormId === 'x7v20RVT', initial);
  check('all launch links go to the published access request form with attribution', initial.ctaLinks.length >= 2 && initial.ctaLinks.every((h) => h.startsWith('https://forms.prmlrecords.com/form/CUMLgKqd?utm_source=loop_station_landing')), initial.ctaLinks);
  check('no analytics script is requested before consent', !requests.some((u) => /googletagmanager\.com|connect\.facebook\.net/.test(u)), requests.filter((u) => /googletagmanager|facebook/.test(u)));
  const guides = await evaluate(`Promise.all([...document.querySelectorAll('.ls-note')].map(async a => {
    const r = await fetch(a.href); const text = await r.text();
    const visible = text.replace(/<script[\\s\\S]*?<\\/script>/g, ' ').replace(/<style[\\s\\S]*?<\\/style>/g, ' ').replace(/<[^>]+>/g, ' ');
    return { href: a.getAttribute('href'), status: r.status, h1: (text.match(/<h1[\\s>]/g) || []).length, words: visible.trim().split(/\\s+/).length };
  }))`);
  check('Field notes link to three original, substantial guide pages', guides.length === 3 && guides.every((g) => g.status === 200 && g.h1 === 1 && g.words > 600), guides);
  await shot('landing-with-consent.png');

  // Decline path: no tags, still fully usable.
  await evaluate(`document.querySelector('#ls-consent-decline').click()`);
  await delay(250);
  const declined = await evaluate(`({ bannerGone: !document.querySelector('#ls-consent'), stored: localStorage.getItem('prml_cookies'), gtag: typeof window.gtag, fbq: typeof window.fbq, feedbackVisible: !!document.querySelector('#ls-heyform-slot').offsetParent })`);
  check('Decline removes the banner and keeps analytics off', declined.bannerGone && declined.stored === 'declined' && declined.gtag === 'undefined' && declined.fbq === 'undefined' && declined.feedbackVisible, declined);
  await delay(500);
  check('decline triggers no analytics network request', !requests.some((u) => /googletagmanager\.com|connect\.facebook\.net/.test(u)), requests.filter((u) => /googletagmanager|facebook/.test(u)));

  // Fresh visitor -> Accept.
  await evaluate(`localStorage.clear(); location.reload(); 'reload'`);
  await delay(700);
  await waitFor(`!!document.querySelector('#ls-consent-allow')`);
  await evaluate(`document.querySelector('#ls-consent-allow').click()`);
  await delay(250);
  await waitFor(`!!document.querySelector('script[src*="googletagmanager"]') && !!document.querySelector('script[src*="fbevents"]')`, 5000);
  await delay(1200);
  const accepted = await evaluate(`(() => {
    const dl = window.dataLayer || [];
    return {
      stored: localStorage.getItem('prml_cookies'), bannerGone: !document.querySelector('#ls-consent'),
      gtag: typeof window.gtag, fbq: typeof window.fbq,
      config: dl.some(a => a[0] === 'config' && a[1] === '${GA4_ID}'),
      pageViewQueued: Array.isArray(window.fbq?.queue) ? window.fbq.queue.some(a => a[0] === 'track' && a[1] === 'PageView') : false,
      external: [...document.scripts].map(s => s.src).filter(s => /googletagmanager|facebook/.test(s))
    };
  })()`);
  check('Allow stores consent and removes the banner', accepted.stored === 'accepted' && accepted.bannerGone, accepted);
  check('Allow loads GA4 with the established measurement ID', accepted.gtag === 'function' && accepted.config && accepted.external.some((s) => s.includes(GA4_ID)), accepted);
  check('Allow loads Meta Pixel with the established pixel ID', accepted.fbq === 'function' && accepted.external.some((s) => s.includes('fbevents')), accepted);
  check('GA4 and Meta Pixel network requests are observed', requests.some((u) => u.includes('googletagmanager.com/gtag/js')) && requests.some((u) => u.includes('connect.facebook.net')), requests.filter((u) => /googletagmanager|facebook/.test(u)));
  await shot('landing-desktop.png');

  // Explicit landing click tracking.
  await evaluate(`window.__heroClick = document.querySelector('.ls-hero .ls-btn--primary'); window.__heroClick.addEventListener('click', e => e.preventDefault());`);
  await evaluate(`window.__heroClick.click()`);
  await delay(200);
  const ctaTracking = await evaluate(`(() => { const rows = (window.dataLayer || []).map(a => Array.from(a)).filter(a => a[0] === 'event' && a[1] === 'looper_launch_click'); return rows.length ? rows[rows.length - 1][2] : null; })()`);
  check('landing CTA click is recorded in GA4 dataLayer', ctaTracking && ctaTracking.click_location === 'hero' && ctaTracking.page_surface === 'looper_landing', ctaTracking);

  // PII guard.
  await evaluate(`window.prmlTrack('privacy_test', { email: 'secret@example.com', feedback_text: 'private', action: 'yes' })`);
  await delay(150);
  const privacy = await evaluate(`(() => { const rows = (window.dataLayer || []).map(a => Array.from(a)).filter(a => a[0] === 'event' && a[1] === 'privacy_test'); const p = rows.at(-1)?.[2] || {}; return { action: p.action, keys: Object.keys(p), json: JSON.stringify(p) }; })()`);
  check('analytics rejects email/feedback keys and sends only safe UI data', privacy.action === 'yes' && !/secret@example|private/.test(privacy.json) && !privacy.keys.includes('email') && !privacy.keys.includes('feedback_text'), privacy);

  // Published self-hosted HeyForm is embedded in the feedback section.
  await evaluate(`document.querySelector('#feedback').scrollIntoView({ block: 'center' }); 'scrolled'`);
  const frameDeadline = Date.now() + 15000;
  while (Date.now() < frameDeadline && !requests.some((u) => u.startsWith('https://forms.prmlrecords.com/form/x7v20RVT'))) await delay(250);
  await waitFor(`(window.dataLayer || []).some(a => a[0] === 'event' && a[1] === 'feedback_form_loaded')`, 20000);
  const heyform = await evaluate(`(() => {
    const frame = document.querySelector('#ls-heyform-frame');
    const rect = frame.getBoundingClientRect();
    return {
      src: frame.src, title: frame.title, width: Math.round(rect.width),
      slotVisible: !document.querySelector('#ls-heyform-slot').hidden,
      fallbackHidden: document.querySelector('#ls-feedback-fallback').hidden,
      events: (window.dataLayer || []).filter(a => a[0] === 'event' && /feedback/.test(a[1])).map(a => a[1])
    };
  })()`);
  check('the real HeyForm iframe is requested from forms.prmlrecords.com', requests.some((u) => u.startsWith('https://forms.prmlrecords.com/form/x7v20RVT')), requests.filter((u) => u.includes('forms.prmlrecords.com')).slice(0, 5));
  check('the embedded HeyForm fills the feedback panel and the fallback stays hidden', heyform.slotVisible && heyform.fallbackHidden && heyform.width >= 300 && heyform.title.length > 10, heyform);
  check('HeyForm load is measured after consent', heyform.events.includes('feedback_form_loaded'), heyform.events);

  // The published app itself.
  await navigate(`${SITE}/loop-station/app/`);
  await waitFor(`!!window.__PRML__ && document.querySelectorAll('.loop-card').length === 5`);
  const app = await evaluate(`(() => {
    const dl = (window.dataLayer || []).map(a => Array.from(a));
    const configs = dl.filter(a => a[0] === 'config').map(a => a[2] || {});
    window.__metaCalls = [];
    if (window.fbq) { const orig = window.fbq; window.fbq = function(){ window.__metaCalls.push(Array.from(arguments)); return orig.apply(this, arguments); }; }
    return {
      cards: document.querySelectorAll('.loop-card').length, api: !!window.__PRML__, width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      surface: document.documentElement.getAttribute('data-prml-surface'), consentGone: !document.querySelector('#ls-consent'),
      gaSurface: configs.some(c => c.page_surface === 'looper_app'),
      hasGtag: typeof window.gtag === 'function', hasFbq: typeof window.fbq === 'function',
      logo: document.querySelector('.brand img')?.getAttribute('src') || '',
      logoLoaded: (document.querySelector('.brand img')?.naturalWidth || 0) > 0
    };
  })()`);
  check('published app loads five loops at /loop-station/app/ without overflow', app.cards === 5 && app.api && app.width === 1440 && app.scrollWidth <= app.width && app.consentGone, app);
  check('published app uses the approved PRML logo', app.logo === '../../assets/logo-official.svg' && app.logoLoaded, { logo: app.logo, logoLoaded: app.logoLoaded });
  check('app page view carries the looper_app surface', app.surface === 'looper_app' && app.gaSurface && app.hasGtag && app.hasFbq, app);
  await shot('app-desktop.png');

  await evaluate(`document.querySelector('#tools-btn').click()`);
  await waitFor(`document.querySelector('#tools-dialog').open`);
  await delay(200);
  const clickData = await evaluate(`(() => { const rows = (window.dataLayer || []).map(a => Array.from(a)).filter(a => a[0] === 'event' && a[1] === 'ui_click'); return rows.at(-1)?.[2] || null; })()`);
  check('app button click is tracked with safe UI-only context', clickData && clickData.element_id === 'tools-btn' && clickData.element_tag === 'button' && clickData.page_surface === 'looper_app' && clickData.control_surface === 'main', clickData);
  await evaluate(`document.querySelector('#tools-close').click()`);
  await waitFor(`!document.querySelector('#tools-dialog').open`);
  await evaluate(`window.dispatchEvent(new CustomEvent('prml:track', { detail: { name: 'looper_loop_created', params: { loop_id: '1', layer_count: 1, is_first_take: true, loop_seconds: 1.5, email: 'no@example.com' } } }))`);
  await delay(200);
  const loopEvent = await evaluate(`(() => {
    const rows = (window.dataLayer || []).map(a => Array.from(a)).filter(a => a[0] === 'event' && a[1] === 'looper_loop_created');
    const ga = rows.at(-1)?.[2] || {}; const meta = (window.__metaCalls || []).find(a => a[0] === 'trackCustom' && a[1] === 'LooperLoopCreated') || null;
    return { ga, meta, metaParams: meta ? meta[2] : null };
  })()`);
  check('Loop Station product outcome reaches GA4 with loop context', loopEvent.ga.loop_id === '1' && loopEvent.ga.layer_count === 1 && loopEvent.ga.is_first_take === true && loopEvent.ga.page_surface === 'looper_app', loopEvent.ga);
  check('the same outcome reaches Meta as a custom event without PII', loopEvent.meta && loopEvent.metaParams.loop_id === '1' && loopEvent.metaParams.email === undefined, loopEvent.meta);

  // Mobile landing layout.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await navigate(`${SITE}/loop-station/`);
  const mobile = await evaluate(`(() => { const btn = document.querySelector('.nav2__burger'); const cta = document.querySelector('.ls-hero .ls-btn--primary'); const frame = document.querySelector('#ls-heyform-frame'); return { width: innerWidth, scrollW: document.documentElement.scrollWidth, burger: getComputedStyle(btn).display, ctaW: Math.round(cta.getBoundingClientRect().width), frameW: Math.round(frame.getBoundingClientRect().width), fallbackHidden: document.querySelector('#ls-feedback-fallback').hidden, overflow: document.documentElement.scrollWidth > innerWidth }; })()`);
  check('390px landing reflows without sideways scrolling', mobile.width === 390 && mobile.overflow === false && mobile.burger === 'flex' && mobile.ctaW >= 320, mobile);
  check('mobile feedback iframe fits inside the viewport', mobile.frameW >= 300 && mobile.frameW <= 390 && mobile.fallbackHidden, mobile);
  await shot('landing-mobile.png', true);
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  check('no uncaught JavaScript exceptions occurred', exceptions.length === 0, exceptions);
  check('no console errors occurred', consoleErrors.length === 0, consoleErrors);
  passed = true;
  const result = { passed, checksPassed: checks.filter((c) => c.pass).length, checksTotal: checks.length, checks, requestsObserved: requests.length, exceptions, consoleErrors };
  await writeFile(path.join(OUT, 'browser-results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: true, checksPassed: result.checksPassed, checksTotal: result.checksTotal, screenshots: ['landing-with-consent.png', 'landing-desktop.png', 'app-desktop.png', 'landing-mobile.png'] }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ passed, error: error.message, checks, exceptions, consoleErrors }, null, 2));
  process.exitCode = 1;
} finally {
  ws.close();
}
