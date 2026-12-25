/**
 * WAJ Magazine — Client-Side Security Layer
 * Loaded on all pages with forms.
 * Provides: local rate limiting, honeypot enforcement, Turnstile widget init,
 *           form interception to route through the validation function.
 */
(function() {
  'use strict';

  // ── Turnstile site key (public — safe in frontend code)
  // Replace with your actual site key from Cloudflare Turnstile dashboard
  // dash.cloudflare.com → Turnstile → Add Site → Managed mode → copy Site Key
  var TURNSTILE_SITE_KEY = 'YOUR_TURNSTILE_SITE_KEY'; // ← set this

  // ── Local rate limiting via localStorage
  var LIMITS = {
    default:              { count: 3, windowMs: 10 * 60 * 1000 },
    'waj-advertise':      { count: 5, windowMs: 10 * 60 * 1000 },
    'waj-features':       { count: 5, windowMs: 10 * 60 * 1000 },
    'newsletter':         { count: 3, windowMs: 10 * 60 * 1000 },
    'media-kit-download': { count: 5, windowMs: 10 * 60 * 1000 },
  };

  function checkLocalRate(formName) {
    var limits = LIMITS[formName] || LIMITS.default;
    var key = 'waj_rl_' + formName;
    var now = Date.now();
    var entry = { count: 0, start: now };
    try {
      var stored = localStorage.getItem(key);
      if (stored) entry = JSON.parse(stored);
      if (now - entry.start > limits.windowMs) {
        entry = { count: 0, start: now };
      }
    } catch (e) { return false; } // fail open if storage unavailable
    entry.count++;
    try { localStorage.setItem(key, JSON.stringify(entry)); } catch (e) {}
    return entry.count > limits.count;
  }

  // ── Turnstile widget injection
  function injectTurnstile(form) {
    if (!TURNSTILE_SITE_KEY || TURNSTILE_SITE_KEY === 'YOUR_TURNSTILE_SITE_KEY') return;
    if (form.querySelector('.cf-turnstile')) return; // already injected

    // Load Turnstile script once
    if (!document.getElementById('cf-turnstile-script')) {
      var s = document.createElement('script');
      s.id = 'cf-turnstile-script';
      s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
      s.async = true;
      s.defer = true;
      document.head.appendChild(s);
    }

    var container = document.createElement('div');
    container.className = 'cf-turnstile';
    container.setAttribute('data-sitekey', TURNSTILE_SITE_KEY);
    container.setAttribute('data-theme', 'light');
    container.style.marginBottom = '16px';

    // Insert before the submit button
    var submit = form.querySelector('[type="submit"]');
    if (submit) {
      submit.parentNode.insertBefore(container, submit);
    } else {
      form.appendChild(container);
    }
  }

  // ── Secure form submission — routes through validation function
  function secureForm(form) {
    var formName = form.getAttribute('name') || 'unknown';

    // Inject Turnstile
    injectTurnstile(form);

    form.addEventListener('submit', function(e) {
      // Honeypot check (client-side fast path)
      var hp = form.querySelector('[name="bot-field"], [name="_gotcha"], [name="website"]');
      if (hp && hp.value) {
        e.preventDefault();
        return; // silently block
      }

      // Local rate limit check
      if (checkLocalRate(formName)) {
        e.preventDefault();
        showError(form, 'You\'ve submitted too many times recently. Please wait a few minutes.');
        return;
      }

      // If form is using our API endpoint, let it proceed
      var action = (form.getAttribute('action') || '').toLowerCase();
      if (action.includes('/api/submit') || action.includes('validate-submission')) return;

      // Otherwise let Netlify Forms handle it natively (forms with data-netlify)
      // The function is an optional additional layer; native Netlify Forms still work
    });
  }

  // ── Error display helper
  function showError(form, msg) {
    var existing = form.querySelector('.waj-sec-error');
    if (existing) existing.remove();
    var div = document.createElement('div');
    div.className = 'waj-sec-error';
    div.setAttribute('role', 'alert');
    div.style.cssText = 'background:#fff0f0;border:1px solid #c00;color:#7a0000;padding:10px 14px;border-radius:2px;font-size:12px;font-family:inherit;margin-bottom:12px;';
    div.textContent = msg;
    var submit = form.querySelector('[type="submit"]');
    if (submit) submit.parentNode.insertBefore(div, submit);
    else form.prepend(div);
  }

  // ── Init on DOMContentLoaded
  document.addEventListener('DOMContentLoaded', function() {
    var forms = document.querySelectorAll('form[data-netlify], form[data-waj-secure]');
    forms.forEach(secureForm);
  });

})();
