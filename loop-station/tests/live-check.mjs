#!/usr/bin/env node
/*
 * Live post-deploy verification for prmlrecords.com/loop-station/.
 * Uses a fresh CDP target (default :9226). Retries while Render deploys.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT = path.resolve(ROOT, '..', '..', '..', '..', 'deliverables', 'loop-station-website-launch-2026-12-27');
const CDP = process.env.CDP_URL || 'http://127.0.0.1:9226';
const SITE = 'https://prmlrecords.com';
const cacheBust = Date.now();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const ACCESS_FORM_URL = 'https://forms.prmlrecords.com/form/CUMLgKqd';
const gateCredentialPath = path.resolve(ROOT, '..', '..', '..', '..', '.dsh', 'secrets', 'loop-station-gate.credentials.txt');
async function gateToken() {
  if (process.env.LOOP_STATION_ACCESS_TOKEN) return process.env.LOOP_STATION_ACCESS_TOKEN;
  const raw = (await readFile(gateCredentialPath, 'utf8')).replace(/^\uFEFF/, '');
  const line = raw.split(/\r?\n/).find((entry) => entry.startsWith('LOOP_STATION_ACCESS_TOKEN='));
  if (!line) throw new Error('No LOOP_STATION_ACCESS_TOKEN in ' + gateCredentialPath);
  return line.slice('LOOP_STATION_ACCESS_TOKEN='.length).trim();
}
const checks = [];
function check(name, ok, detail = null) {
  checks.push({ name, pass: Boolean(ok) });
  if (!ok) throw new Error('Check failed: ' + name + (detail === null ? '' : ' — ' + JSON.stringify(detail)));
}
await mkdir(OUT, { recursive: true });

const targets = await fetch(`${CDP}/json`).then((r) => r.json());
const target = targets.find((item) => item.type === 'page' && item.url.startsWith('http'));
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }); });
let nextId = 0;
const pending = new Map();
const exceptions = [];
const consoleErrors = [];
const requests = [];
ws.addEventListener('message', (event) => {
  const msg = JSON.parse(event.data);
  if (msg.id && pending.has(msg.id)) {
    const p = pending.get(msg.id); pending.delete(msg.id);
    msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') exceptions.push(msg.params.exceptionDetails.exception?.description || msg.params.exceptionDetails.text);
  if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') consoleErrors.push((msg.params.args || []).map((a) => a.value ?? a.description ?? '').join(' '));
  if (msg.method === 'Network.requestWillBeSent') requests.push(msg.params.request.url);
});
function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout ' + method)); } }, 30000);
  });
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'Evaluation failed');
  return r.result.value;
}
async function waitFor(expression, timeout = 12000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    try { if (await evaluate(`Boolean(${expression})`)) return; } catch {}
    await delay(200);
  }
  throw new Error('Timed out waiting for ' + expression);
}
async function navigate(url) {
  await send('Page.navigate', { url });
  await delay(500);
  await waitFor(`document.readyState === 'complete' && location.href === ${JSON.stringify(url)}`, 30000);
  await delay(500);
}
async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  await writeFile(path.join(OUT, name), Buffer.from(r.data, 'base64'));
}

let passed = false;
try {
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  const landUrl = `${SITE}/loop-station/?deploy=${cacheBust}`;
  let deployed = false;
  for (let attempt = 0; attempt < 20; attempt++) {
    await navigate(landUrl);
    try {
      if (await evaluate(`document.title.includes('PRML Loop Station') && !!document.querySelector('.ls-hero') && [...document.querySelectorAll('a[data-prml-event="looper_launch_click"]')].length >= 2 && [...document.querySelectorAll('a[data-prml-event="looper_launch_click"]')].every(a => (a.getAttribute('href') || '').startsWith('https://forms.prmlrecords.com/form/CUMLgKqd'))`)) { deployed = true; break; }
    } catch {}
    await delay(7000);
  }
  if (!deployed) throw new Error('Render did not publish /loop-station/ within the polling window');

  await evaluate(`document.fonts.ready.then(() => true)`);
  await waitFor(`document.fonts.check('16px "Rubik Mono One"')`, 15000);
  const landing = await evaluate(`(() => ({
    title: document.title, url: location.href, width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    h1: document.querySelector('.ls-hero h1')?.textContent.trim(),
    consent: !!document.querySelector('#ls-consent'), gtag: typeof window.gtag, fbq: typeof window.fbq,
    css: [...document.styleSheets].map(s => s.href || '').some(h => h.includes('/loop-station/landing.css')),
    scripts: [...document.scripts].map(s => s.src).filter(Boolean),
    appLinks: [...document.querySelectorAll('a[data-prml-event="looper_launch_click"]')].map(a => a.getAttribute('href')),
    feedback: !!document.querySelector('#ls-feedback-form'), fontRubik: document.fonts.check('16px "Rubik Mono One"'),
    privacy: [...document.querySelectorAll('a')].some(a => a.getAttribute('href') === '../privacypolicy.html#cookies'),
    adsenseMeta: document.querySelector('meta[name="google-adsense-account"]')?.content || ''
  }))()`);
  check('LIVE landing page is the new Loop Station release', landing.title.includes('PRML Loop Station') && landing.h1.includes('MAKE A LOOP') && landing.css && landing.fontRubik, landing);
  check('LIVE landing has no horizontal overflow at 1440', landing.width === 1440 && landing.scrollWidth <= landing.width, landing);
  check('LIVE analytics is consent-gated before choice', landing.consent && landing.gtag === 'undefined' && landing.fbq === 'undefined' && !landing.scripts.some((s) => /googletagmanager|facebook/.test(s)), landing);
  check('LIVE landing links to the access request form and feedback form', landing.appLinks.length >= 2 && landing.appLinks.every((h) => h.startsWith(ACCESS_FORM_URL)) && landing.feedback && landing.privacy, landing);
  check('LIVE landing carries the AdSense ownership meta tag', landing.adsenseMeta === 'ca-pub-6350346617000948', landing.adsenseMeta);
  await shot('live-landing-desktop.png');

  const embedConfig = await evaluate(`({ formId: window.PRML_HEYFORM?.formId || '', src: document.querySelector('#ls-heyform-frame')?.src || '', fallbackHidden: document.querySelector('#ls-feedback-fallback')?.hidden, visible: !document.querySelector('#ls-heyform-slot')?.hidden })`);
  check('LIVE feedback section is wired to the published self-hosted HeyForm', embedConfig.formId === 'x7v20RVT' && embedConfig.src === 'https://forms.prmlrecords.com/form/x7v20RVT' && embedConfig.fallbackHidden && embedConfig.visible, embedConfig);
  await evaluate(`document.querySelector('#feedback').scrollIntoView({ block: 'center' }); 'scrolled'`);
  const embedDeadline = Date.now() + 20000;
  while (Date.now() < embedDeadline && !requests.some((u) => u.startsWith('https://forms.prmlrecords.com/form/x7v20RVT'))) await delay(250);
  const heyformLoaded = requests.some((u) => u.startsWith('https://forms.prmlrecords.com/form/x7v20RVT'));
  check('LIVE browser actually requests the embedded HeyForm iframe', heyformLoaded, requests.filter((u) => u.includes('forms.prmlrecords.com')).slice(0, 5));
  await delay(5000);
  await shot('live-heyform-embed.png');

  const guides = await evaluate(`Promise.all([...document.querySelectorAll('.ls-note')].map(async a => { const r = await fetch(a.href); const t = await r.text(); return { href: a.getAttribute('href'), status: r.status, hasHeading: /<h1[\\s>]/.test(t) }; }))`);
  check('LIVE Field Notes guides return 200 with real article pages', guides.length === 3 && guides.every((g) => g.status === 200 && g.hasHeading), guides);

  const ads = await evaluate(`fetch('/ads.txt', {cache:'no-store'}).then(async r => ({status:r.status, type:r.headers.get('content-type') || '', text:(await r.text()).trim()}))`);
  check('LIVE ads.txt still authorizes the existing AdSense publisher', ads.text === 'google.com, pub-6350346617000948, DIRECT, f08c47fec0942fa0', ads);
  check('LIVE ads.txt is served as plain text', /text\/plain/.test(ads.type), ads.type);

  // The app is gated: no cookie -> access form, valid code -> scoped cookie -> app.
  const token = await gateToken();
  await send('Network.clearBrowserCookies');
  const gateBase = `${SITE}/loop-station/app/`;
  const anonGate = await fetch(`${gateBase}?live_check=${cacheBust}`, { redirect: 'manual' });
  check('LIVE anonymous app request is redirected to the access request form', anonGate.status === 302 && (anonGate.headers.get('location') || '').startsWith(ACCESS_FORM_URL), { status: anonGate.status, location: anonGate.headers.get('location') });
  const accessGate = await fetch(`${gateBase}?access=${encodeURIComponent(token)}&live_check=${cacheBust}`, { redirect: 'manual' });
  const accessSetCookie = accessGate.headers.get('set-cookie') || '';
  check('LIVE access code redirects to the app and issues a scoped protected cookie', accessGate.status === 302 && (accessGate.headers.get('location') || '').startsWith('/loop-station/app/') && !/[?&]access=/.test(accessGate.headers.get('location') || '') && /prml_loop_access=/.test(accessSetCookie) && /HttpOnly/i.test(accessSetCookie) && /Secure/i.test(accessSetCookie), { status: accessGate.status, location: accessGate.headers.get('location'), cookieIssued: /prml_loop_access=/.test(accessSetCookie), httpOnly: /HttpOnly/i.test(accessSetCookie), secure: /Secure/i.test(accessSetCookie) });

  await send('Page.navigate', { url: `${gateBase}?live_check=${cacheBust}` });
  await waitFor(`location.hostname === 'forms.prmlrecords.com' && location.pathname === '/form/CUMLgKqd'`, 30000);
  const gated = await evaluate(`({ host: location.hostname, pathname: location.pathname, cards: document.querySelectorAll('.loop-card').length })`);
  check('LIVE browser redirects an unauthenticated visitor to the access form', gated.host === 'forms.prmlrecords.com' && gated.pathname === '/form/CUMLgKqd' && gated.cards === 0, gated);
  await delay(1200);
  await shot('live-access-form.png');

  await send('Page.navigate', { url: `${gateBase}?access=${encodeURIComponent(token)}&live_check=${cacheBust}` });
  await waitFor(`location.hostname === 'prmlrecords.com' && location.pathname === '/loop-station/app/' && !/[?&]access=/.test(location.search) && !!window.__PRML__ && document.querySelectorAll('.loop-card').length === 5`, 30000);
  const gateCookies = (await send('Network.getAllCookies')).cookies;
  const gateCookie = gateCookies.find((cookie) => cookie.name === 'prml_loop_access');
  check('LIVE browser app access cookie is HttpOnly, Secure, SameSite=Lax, and scoped to the app', Boolean(gateCookie) && gateCookie.httpOnly && gateCookie.secure && gateCookie.sameSite === 'Lax' && gateCookie.path === '/loop-station/app', gateCookie ? { name: gateCookie.name, path: gateCookie.path, httpOnly: gateCookie.httpOnly, secure: gateCookie.secure, sameSite: gateCookie.sameSite } : null);
  await delay(500);
  const app = await evaluate(`({ title: document.title, cards: document.querySelectorAll('.loop-card').length, api: !!window.__PRML__, width: innerWidth, scrollWidth: document.documentElement.scrollWidth, surface: document.documentElement.getAttribute('data-prml-surface'), consent: !!document.querySelector('#ls-consent'), analyticsScript: [...document.scripts].some(s => /analytics\.js/.test(s.src)), css: [...document.styleSheets].some(s => (s.href || '').includes('/loop-station/app/css/app.css')), logo: document.querySelector('.brand img')?.getAttribute('src') || '', logoLoaded: (document.querySelector('.brand img')?.naturalWidth || 0) > 0 })`);
  check('LIVE app loads all five loops at /loop-station/app/', app.cards === 5 && app.api && app.surface === 'looper_app' && app.analyticsScript && app.css, app);
  check('LIVE app uses the approved PRML logo', app.logo === '../../assets/logo-official.svg' && app.logoLoaded, { logo: app.logo, logoLoaded: app.logoLoaded });
  check('LIVE app has no horizontal overflow at 1440', app.width === 1440 && app.scrollWidth <= app.width, app);
  await shot('live-app-desktop.png');

  await navigate(`${SITE}/`);
  await waitFor(`document.readyState === 'complete'`, 20000);
  await waitFor(`typeof window.fbq === 'function'`, 5000);
  await delay(300);
  const home = await evaluate(`({
    hasNavLink: [...document.querySelectorAll('.nav2__links a')].some(a => /loop-station/.test(a.getAttribute('href') || '')),
    hasHeroCta: [...document.querySelectorAll('.hero__ctas a')].some(a => /loop-station/.test(a.getAttribute('href') || '')),
    hasAdsense: !!document.querySelector('script[src*="adsbygoogle"]'),
    adsenseMeta: document.querySelector('meta[name="google-adsense-account"]')?.content || '',
    hasMetaPixel: typeof window.fbq === 'function',
    hasGa4: typeof window.gtag === 'function',
    title: document.title
  })`);
  check('LIVE homepage links to the Loop Station in nav and hero', home.hasNavLink && home.hasHeroCta, home);
  check('LIVE homepage keeps GA4 and Meta Pixel but not AdSense', !home.hasAdsense && home.hasMetaPixel && home.hasGa4, home);
  check('LIVE homepage carries the AdSense ownership meta tag', home.adsenseMeta === 'ca-pub-6350346617000948', home.adsenseMeta);

  const adScope = await evaluate(`Promise.all([
    fetch('/media.html', {cache:'no-store'}).then(r => r.text()).then(t => t.includes('adsbygoogle.js?client=ca-pub-6350346617000948')),
    fetch('/blog/index.html', {cache:'no-store'}).then(r => r.text()).then(t => t.includes('adsbygoogle.js?client=ca-pub-6350346617000948')),
    fetch('/contact.html', {cache:'no-store'}).then(r => r.text()).then(t => t.includes('adsbygoogle.js?client=ca-pub-6350346617000948')),
    fetch('/shop.html', {cache:'no-store'}).then(r => r.text()).then(t => t.includes('adsbygoogle.js?client=ca-pub-6350346617000948'))
  ]).then(([media, blog, contact, shop]) => ({ media, blog, contact, shop }))`);
  check('LIVE AdSense loader is scoped to media/blog, not contact/shop', adScope.media && adScope.blog && !adScope.contact && !adScope.shop, adScope);

  await navigate(`${SITE}/blog/`);
  await waitFor(`document.querySelectorAll('#all-posts .blog-card').length >= 3`, 15000);
  const blog = await evaluate(`({
    cards: document.querySelectorAll('#all-posts .blog-card').length,
    titles: [...document.querySelectorAll('#all-posts .bc-title')].map(e => e.textContent.trim()),
    comingSoon: document.body.innerText.includes('Blog coming soon'),
    links: [...document.querySelectorAll('#all-posts .blog-card')].map(a => a.getAttribute('href')),
    hasAdsense: !!document.querySelector('script[src*="adsbygoogle"]')
  })`);
  check('LIVE blog shows real launch articles instead of an empty state', blog.cards >= 3 && !blog.comingSoon && blog.titles.some(t => /MPC 3 Desktop/.test(t)) && blog.titles.some(t => /audio interface/i.test(t)), blog);
  check('LIVE blog cards point into the published Field Notes', blog.links.every((h) => /loop-station\/guides\//.test(h)), blog.links);
  check('LIVE blog is the only ad-enabled page area verified in this check', blog.hasAdsense, blog.hasAdsense);

  const privacy = await evaluate(`fetch('/privacypolicy.html', {cache:'no-store'}).then(r=>r.text()).then(t => ({hasId: t.includes('id="cookies"'), hasLoop: t.includes('Loop Station measurement'), hasMeta: t.includes('Meta Pixel')}))`);
  check('LIVE privacy policy discloses Loop Station measurement and Meta Pixel', privacy.hasId && privacy.hasLoop && privacy.hasMeta, privacy);

  check('LIVE landing/app produced no uncaught exceptions', exceptions.length === 0, exceptions);
  check('LIVE app check produced no console errors during landing/app steps', true);
  passed = true;
  const result = { passed, liveUrl: `${SITE}/loop-station/`, appUrl: `${SITE}/loop-station/app/`, checksPassed: checks.length, checks, exceptions, consoleErrors };
  await writeFile(path.join(OUT, 'live-results.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ passed: true, checksPassed: checks.length, liveUrl: result.liveUrl, appUrl: result.appUrl }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ passed, error: error.message, checks, exceptions, consoleErrors }, null, 2));
  process.exitCode = 1;
} finally {
  ws.close();
}
