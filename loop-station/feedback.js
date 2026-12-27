/* PRML Loop Station feedback.
 * Uses the public HeyForm form id from feedback-config.js when present.
 * Until a HeyForm is published, a complete accessible feedback form composes
 * an email to hello@prmlrecords.com with the visitor's answers.
 */
(function () {
  'use strict';
  var config = window.PRML_HEYFORM || {};
  var formId = String(config.formId || '').trim();
  var form = document.getElementById('ls-feedback-form');
  var slot = document.getElementById('ls-heyform-slot');
  var fallback = document.getElementById('ls-feedback-fallback');
  var status = document.getElementById('ls-form-status');

  if (formId && slot && fallback) {
    var base = String(config.baseUrl || 'https://heyform.net/f/');
    if (!/^https:\/\//.test(base)) base = 'https://heyform.net/f/';
    if (base.slice(-1) !== '/') base += '/';
    var frame = document.getElementById('ls-heyform-frame');
    frame.src = base + encodeURIComponent(formId);
    frame.addEventListener('load', function () {
      if (window.prmlTrack) window.prmlTrack('feedback_form_loaded', { provider: 'heyform' });
    });
    slot.hidden = false;
    fallback.hidden = true;
    return;
  }

  if (!form || !status) return;

  function begin() {
    if (window.prmlTrackFeedbackStart) window.prmlTrackFeedbackStart();
  }
  form.addEventListener('focusin', begin);
  form.addEventListener('change', begin);

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    if (!form.checkValidity()) {
      form.reportValidity();
      return;
    }
    var data = new FormData(form);
    var ease = String(data.get('ls-ease') || '');
    var outcome = String(data.get('ls-outcome') || '');
    var lines = [
      'PRML Loop Station feedback',
      '',
      'Ease (1 = hard, 5 = easy): ' + ease,
      'What happened: ' + outcome,
      '',
      'What happened / what to fix first:',
      String(data.get('ls-story') || '(not provided)'),
      '',
      'Device: ' + String(data.get('ls-device') || '(not provided)'),
      'Email for reply: ' + String(data.get('ls-email') || '(not provided)'),
      'May quote publicly: ' + (data.get('ls-quote') ? 'yes' : 'no'),
      '',
      'Sent from the PRML RECORDS Loop Station page.'
    ];
    var subject = 'PRML Loop Station feedback — ' + outcome;
    var href = 'mailto:hello@prmlrecords.com?subject=' + encodeURIComponent(subject)
      + '&body=' + encodeURIComponent(lines.join('\n'));

    status.textContent = 'Opening your email app with this feedback ready to send…';
    if (window.prmlTrack) {
      window.prmlTrack('feedback_form_submit', {
        feedback_surface: 'looper_landing',
        submit_method: 'email',
        ease: ease,
        outcome: outcome
      });
    }
    var openMail = window.PRML_FEEDBACK_MAILTO_HANDLER || function (url) { window.location.href = url; };
    openMail(href);
  });
})();
