/* PRML Loop Station — consent-gated measurement.
 *
 * Google Analytics 4 + Meta Pixel only load after the visitor presses "Allow
 * analytics". Events contain UI actions and outcome metadata only: no audio,
 * no feedback text, no form field values and no email addresses.
 */
(function () {
  'use strict';

  var GA4_ID = 'G-2PNH2XTRDK';
  var META_PIXEL_ID = '1244730814514395';
  var CONSENT_KEY = 'prml_cookies';
  var surface = document.documentElement.getAttribute('data-prml-surface') || 'loop_station';
  var consent = null;
  var loaded = false;
  var formStarted = false;

  try { consent = localStorage.getItem(CONSENT_KEY); } catch (e) {}

  function safeString(value) {
    return String(value == null ? '' : value).replace(/\s+/g, ' ').trim().slice(0, 100);
  }

  function cleanParams(params) {
    var out = {};
    if (!params) return out;
    Object.keys(params).slice(0, 25).forEach(function (key) {
      if (/email|feedback|story|message|password|token|secret|audio/i.test(key)) return;
      var value = params[key];
      if (value === undefined || value === null) return;
      if (typeof value === 'number' || typeof value === 'boolean') out[key] = value;
      else out[key] = safeString(value);
    });
    return out;
  }

  function metaEventName(name) {
    return name.split('_').filter(Boolean).map(function (part) {
      return part.charAt(0).toUpperCase() + part.slice(1);
    }).join('');
  }

  function loadAnalytics() {
    if (loaded || consent !== 'accepted') return;
    loaded = true;

    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function () { window.dataLayer.push(arguments); };
    window.gtag('js', new Date());
    window.gtag('config', GA4_ID, {
      send_page_view: true,
      page_title: document.title,
      page_location: window.location.href,
      page_surface: surface
    });
    var ga = document.createElement('script');
    ga.async = true;
    ga.src = 'https://www.googletagmanager.com/gtag/js?id=' + encodeURIComponent(GA4_ID);
    document.head.appendChild(ga);

    /* Meta's standard Pixel bootstrap. */
    !function (f, b, e, v, n, t, s) {
      if (f.fbq) return;
      n = f.fbq = function () {
        n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments);
      };
      if (!f._fbq) f._fbq = n;
      n.push = n; n.loaded = true; n.version = '2.0'; n.queue = [];
      t = b.createElement(e); t.async = true; t.src = v;
      s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
    }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
    window.fbq('init', META_PIXEL_ID);
    window.fbq('track', 'PageView');
  }

  function track(name, params) {
    if (!name) return;
    if (consent !== 'accepted') return;
    if (!loaded) loadAnalytics();
    var data = cleanParams(params);
    data.page_surface = surface;
    data.page_path = window.location.pathname;
    if (window.gtag) window.gtag('event', name, data);
    if (window.fbq) window.fbq('trackCustom', metaEventName(name), data);
  }

  function ensureConsentStyles() {
    if (document.getElementById('ls-consent-style')) return;
    var style = document.createElement('style');
    style.id = 'ls-consent-style';
    style.textContent =
      '.ls-consent{position:fixed;z-index:10000;left:50%;bottom:max(14px,env(safe-area-inset-bottom,0px));width:min(760px,calc(100vw - 24px));transform:translateX(-50%);padding:18px 20px;border:3px solid #F6E8C3;border-radius:18px;background:#2E2D2D;color:#F6E8C3;box-shadow:0 12px 40px rgba(0,0,0,.35);font-family:"Roboto Slab",Georgia,serif;text-align:left}' +
      '.ls-consent h2{margin:0 0 6px;font-size:23px;line-height:1.2;font-family:"Roboto Slab",Georgia,serif;letter-spacing:0;color:#F6E8C3}' +
      '.ls-consent p{margin:0;color:#F6E8C3;font-size:15px;line-height:1.5}' +
      '.ls-consent a{color:#CABFA2;text-underline-offset:3px}' +
      '.ls-consent__actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}' +
      '.ls-consent__actions button{min-height:48px;padding:10px 17px;border-radius:10px;font-weight:700;cursor:pointer;font-family:inherit}' +
      '.ls-consent .ls-consent__allow{border:2px solid #F6E8C3;background:#F6E8C3;color:#2E2D2D}' +
      '.ls-consent .ls-consent__decline{border:2px solid #F6E8C3;background:transparent;color:#F6E8C3}' +
      '.ls-consent :where(button,a):focus-visible{outline:4px solid #FE0103;outline-offset:3px}' +
      '@media(max-width:640px){.ls-consent{padding:16px}.ls-consent__actions button{flex:1 1 auto}}';
    document.head.appendChild(style);
  }

  function showConsent() {
    if (document.getElementById('ls-consent')) return;
    ensureConsentStyles();
    var box = document.createElement('section');
    box.id = 'ls-consent';
    box.className = 'ls-consent';
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', 'Cookie choices');
    box.innerHTML =
      '<h2>Your cookie choices</h2>' +
      '<p>We use optional analytics cookies to count page views and button clicks with Google Analytics 4 and Meta Pixel so we can improve the Loop Station. Nothing loads until you choose. ' +
      '<a href="' + (surface === 'looper_landing' ? '../privacypolicy.html#cookies' : '../../privacypolicy.html#cookies') + '">Privacy Policy</a></p>' +
      '<div class="ls-consent__actions">' +
        '<button type="button" class="ls-consent__allow" id="ls-consent-allow">Allow analytics</button>' +
        '<button type="button" class="ls-consent__decline" id="ls-consent-decline">Decline</button>' +
      '</div>';
    document.body.appendChild(box);
    box.querySelector('#ls-consent-allow').addEventListener('click', function () {
      consent = 'accepted';
      try { localStorage.setItem(CONSENT_KEY, consent); } catch (e) {}
      box.remove();
      loadAnalytics();
    });
    box.querySelector('#ls-consent-decline').addEventListener('click', function () {
      consent = 'declined';
      try { localStorage.setItem(CONSENT_KEY, consent); } catch (e) {}
      window['ga-disable-' + GA4_ID] = true;
      box.remove();
    });
  }

  function clickDescription(el) {
    var text = safeString(el.getAttribute('aria-label') || el.querySelector('.pad-label')?.textContent || el.textContent);
    return {
      element_tag: el.tagName.toLowerCase(),
      element_id: el.id || '',
      element_action: el.getAttribute('data-action') || '',
      element_label: text,
      destination_path: el.getAttribute('href') || ''
    };
  }

  /* "Weather clicking": capture every button/anchor/summary click on the app,
     then layer outcome events on top from the app itself. */
  document.addEventListener('click', function (event) {
    var target = event.target instanceof Element
      ? event.target.closest('a, button, summary, [data-prml-event]')
      : null;
    if (!target) return;

    var explicit = target.getAttribute('data-prml-event');
    if (explicit) {
      track(explicit, {
        click_location: target.getAttribute('data-prml-location') || '',
        click_label: target.getAttribute('data-prml-label') || safeString(target.textContent),
        destination: target.getAttribute('href') || ''
      });
    }

    if (surface !== 'looper_app') return;
    var data = clickDescription(target);
    data.control_surface = target.closest('dialog[open]') ? 'dialog' : 'main';
    var card = target.closest('.loop-card');
    if (card) {
      data.loop_id = card.getAttribute('data-track-id') || '';
      data.loop_state = card.getAttribute('data-state') || '';
    }
    if (target.id === 'save-download' || target.closest('#save-download')) {
      var checked = document.querySelector('input[name="save-mode"]:checked');
      data.save_mode = checked ? checked.value : '';
    }
    if (target.id === 'sound-use') data.control_surface = 'sound-setup';
    track('ui_click', data);
  }, true);

  window.addEventListener('prml:track', function (event) {
    if (!event.detail || !event.detail.name) return;
    track(event.detail.name, event.detail.params);
  });

  /* Public helper for the landing-page feedback script. The smoke test supplies
     a handler so it can inspect the composed email without opening a mail app. */
  window.prmlTrack = track;
  window.prmlTrackFeedbackStart = function () {
    if (formStarted) return;
    formStarted = true;
    track('feedback_form_start', { feedback_surface: surface });
  };

  function start() {
    if (consent === 'accepted') loadAnalytics();
    else if (consent !== 'declined') showConsent();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
