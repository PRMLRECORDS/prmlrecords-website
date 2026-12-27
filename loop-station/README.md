# PRML Loop Station on prmlrecords.com

Published paths:

- `/loop-station/` — landing page, instructions, MPC test guide, feedback form
- `/loop-station/app/` — the browser Loop Station (same tested build as the
  PRML-LOOP-STATION `Web/` edition plus the website analytics hook)
- `/loop-station/guides/` — three original Field Notes:
  browser audio-interface setup, wet/dry/Both exports, and the MPC 3 Desktop
  VST3 test guide
- `/blog/` — the public blog now renders those three guides as crawlable
  articles instead of an empty “Blog coming soon” state. The old remote blog
  API remains an optional enhancement and replaces them only when it returns
  real posts.

## Measurement (consent-gated)

`analytics.js` powers both pages. Google Analytics 4 `G-2PNH2XTRDK` and Meta
Pixel `1244730814514395` are **not loaded** until a visitor clicks **Allow
analytics** in the on-page cookie choices banner. Decline leaves both off.
The choice is stored in `localStorage.prml_cookies` (the same key as the
existing site banner).

Events:

| Event | Where | Purpose |
|---|---|---|
| `page_view` | GA4 auto / Meta `PageView` | arrivals |
| `looper_launch_click` | landing CTAs | which CTA opens the app |
| `ui_click` | app buttons, links, summaries | button-level click map; includes control id/action/label, loop id/state, dialog context, save mode |
| `looper_sound_connected` | successful sound setup | channel mode + whether output routed |
| `looper_loop_created` | finished take | loop id, layer count, first take, loop seconds |
| `looper_transport_changed` | Play all / Stop all | start vs stop |
| `looper_save_complete` | successful download | save mode, file type, byte length |
| `feedback_form_start` | fallback form first interaction | only when no HeyForm id is configured |
| `feedback_form_submit` | fallback email submitted | only when no HeyForm id is configured |
| `feedback_form_loaded` | embedded HeyForm iframe loaded | live on the landing page |

Meta receives the same events as custom events in PascalCase
(`LooperLoopCreated`, `UiClick`, `FeedbackFormSubmit`, etc.). Event parameter
keys matching email/feedback/story/message/password/token/secret/audio are
dropped by `cleanParams`, and no input value is ever read by the tracker.

`analytics.js` exposes `window.prmlTrack(name, params)` and listens for the
app's `prml:track` DOM events. This is how the app reports successful outcomes
without coupling the audio code to GA4 or Meta.

## HeyForm feedback — live

The landing page now embeds the published **PRML Loop Station Feedback** form
at <https://forms.prmlrecords.com/form/x7v20RVT>. The public form has five
questions (ease, outcome, story, optional email, optional device), an optional
quote-permission checkbox, and a thank-you ending. `feedback-config.js` points
at the self-hosted base URL plus form id `x7v20RVT`. The old email panel stays
in the DOM as a fallback and is hidden while this id is present.

The form runs on the PRML server as its own Compose project, `prml-heyform`,
in `/home/prmladmin/prml/heyform`:

- HeyForm community edition pinned by digest, app bound only to
  `127.0.0.1:9157`;
- dedicated MongoDB 7.0 and Redis 7.4 containers, not shared with any other
  stack, with no host ports and persistent volumes;
- `APP_HOMEPAGE_URL=https://forms.prmlrecords.com`,
  `APP_DISABLE_REGISTRATION=true`, email verification disabled (local admin
  account was created before registration was closed);
- Cloudflare DNS CNAME `forms.prmlrecords.com` → the existing `prml-postiz`
  tunnel; tunnel ingress adds `forms.prmlrecords.com → http://127.0.0.1:9157`
  before the catch-all, leaving Postiz and OpenReply rules intact;
- `.env` secrets are server-side mode 600, not in this repo. The local operator
  login is in the PRML secrets store under `.dsh/secrets/heyform.owner.json`.
  Never commit or paste that file.

The form was tested through the real public URL on 2026-12-27: selected an
ease rating and outcome, entered a story, skipped email, submitted, reached
“Thank you”, and the admin API showed `submissionCount: 1` (one obviously
marked automated verification submission).

The initial AGPL-3.0 developer-facing source is
[heyform/heyform](https://github.com/heyform/heyform); docs:
<https://docs.heyform.net/open-source/self-hosting>. No HeyForm API key belongs
in this static-site folder.

## Privacy copy

`privacypolicy.html` section 3 (`#cookies`) now discloses Loop Station
measurement and Meta Pixel in addition to GA4/AdSense, and states that audio,
feedback, and email values are not sent. Review wording with counsel before
relying on it as legal advice.

## Tests

Run a local server from the website repo root:

```powershell
python -m http.server 4180 --bind 127.0.0.1
```

Start a fresh Chrome with remote debugging on 9226, then:

```powershell
node loop-station/tests/browser-check.mjs
```

Current acceptance result: **30/30 checks**. It covers pre-consent network
blocking, decline, accept, GA4/Meta script load, CTA click events, PII-key
filtering, the real HeyForm iframe loading after consent and hiding the email
fallback, `/app/` load and `ui_click`, app outcome to GA4/Meta, three
substantive Field Notes pages, mobile reflow, and zero console errors.
Artifacts land in `deliverables/loop-station-website-launch-2026-12-27/`.

## AdSense readiness

Google's Dec 13, 2026 AdSense status for prmlrecords.com was **Needs attention —
Low value content**. Site-side remediation applied with this release:

- the AdSense loader is now present only on `media.html`, `blog/index.html`,
  and `blog/post-template.html` (was on **39** pages, including contact, legal,
  support, shop, and intake screens); the Loop Station pages have **no**
  AdSense loader;
- `ads.txt` still serves the matching publisher line on both apex and www;
- the homepage carries the official `google-adsense-account` meta tag
  `ca-pub-6350346617000948` for ownership verification;
- privacy disclosure now names Loop Station measurement and Meta Pixel;
- original Field Notes and the Loop Station product page add substantive,
  useful content, with no child-directed positioning.

Account approval, a site ownership click, ad-unit creation, and the
"I confirm I have fixed the issues" request-review action require the owner's
AdSense login and are **not** claimed here. Do not expect approval
automatically: let the new content and scoped ad serving be crawled before
requesting another review.

## MPC 3 Desktop test

The VST3 test ZIP is outside this website repo:
`deliverables/PRML-Loop-Station-MPC-Test-2026-12-27.zip`.

1. MPC 3 Desktop 3.11 on Windows; unzip the package.
2. **Edit → Preferences → Plugins**, add the package's `VST3` folder, tick it,
   **Scan New**.
3. Load **PRML Loop Station** as a VST3 effect on the track/bus you want to loop.
4. In the plugin's Simple view: **Record → Finish → Play**. Try **More tools**
   and **Save recording → With FX / Without FX / Both**.

The VST3 is rebuilt and manifest-verified but was not loaded into MPC in this
environment. The native test executable is blocked by the workstation's
code-integrity policy and unsigned builds may be rejected by MPC on this
machine. That is the first thing to record during the owner test.
