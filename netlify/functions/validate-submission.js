/**
 * WAJ Magazine — Secure Form Submission Handler
 * Netlify Function: /.netlify/functions/validate-submission
 * Aliased to: /api/submit (via netlify.toml redirect)
 *
 * Security layers (in order):
 *   1. Cloudflare Turnstile server-side token verification
 *   2. Honeypot field rejection
 *   3. IP-based rate limiting (via Netlify Blobs or in-memory fallback)
 *   4. Duplicate payload detection
 *   5. Spam content scoring
 *   6. Input validation & sanitization
 *   7. Forward clean submission to Netlify Forms
 *
 * Environment variables required (set in Netlify dashboard → Site → Environment):
 *   TURNSTILE_SECRET_KEY   — from Cloudflare Turnstile (required for bot protection)
 *   FORM_NOTIFY_EMAIL      — email to notify on new submissions (optional)
 */

// ─── Rate limit store (in-memory; resets per function cold-start)
// For persistent rate limiting, enable Netlify Blobs (see README section below)
const rateStore = new Map();

// ─── Configuration ───────────────────────────────────────────────────────────
const CONFIG = {
  // Thresholds per form type
  limits: {
    default:            { perIP: { count: 3, windowMs: 10 * 60 * 1000 }, daily: 10 },
    'waj-contact':      { perIP: { count: 3, windowMs: 10 * 60 * 1000 }, daily: 10 },
    'waj-advertise':    { perIP: { count: 5, windowMs: 10 * 60 * 1000 }, daily: 20 }, // advertisers may submit more
    'waj-features':     { perIP: { count: 5, windowMs: 10 * 60 * 1000 }, daily: 20 },
    'newsletter':       { perIP: { count: 3, windowMs: 10 * 60 * 1000 }, daily: 5  },
    'media-kit-download': { perIP: { count: 5, windowMs: 10 * 60 * 1000 }, daily: 10 },
    'blog-submission':  { perIP: { count: 2, windowMs: 10 * 60 * 1000 }, daily: 5  },
    'submit-post':      { perIP: { count: 2, windowMs: 10 * 60 * 1000 }, daily: 5  },
    'event-registration': { perIP: { count: 3, windowMs: 10 * 60 * 1000 }, daily: 10 },
  },

  // Max payload size (bytes)
  maxPayloadBytes: 50 * 1024, // 50 KB

  // Spam scoring thresholds (0–100)
  spamThresholdReject: 80,    // reject outright
  spamThresholdQuarantine: 50, // tag as review-needed

  // Turnstile
  turnstileVerifyURL: 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
  turnstileTimeout: 5000,     // ms

  // Legitimate domains for WAJ's editorial workflow
  trustedDomains: [
    'wajmagazine.com', 'wearejerseyent.com', 'instagram.com', 'facebook.com',
    'twitter.com', 'x.com', 'youtube.com', 'soundcloud.com', 'spotify.com',
    'tiktok.com', 'linkedin.com', 'bandcamp.com', 'distrokid.com', 'tunecore.com',
    'submitmusicpr.com', 'prweb.com', 'businesswire.com', 'prnewswire.com',
  ],
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getRealIP(headers) {
  // Prefer Cloudflare's header; fall back to Netlify/generic
  return (
    headers['cf-connecting-ip'] ||
    headers['x-nf-client-connection-ip'] ||
    headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    '0.0.0.0'
  );
}

function isValidEmail(email) {
  if (!email || typeof email !== 'string') return false;
  if (email.length > 254) return false;
  // RFC 5322 simplified
  return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.[a-zA-Z]{2,}$/.test(email);
}

function sanitize(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/[<>]/g, '')                     // strip HTML angle brackets
    .replace(/javascript:/gi, '')             // kill JS protocol
    .replace(/on\w+\s*=/gi, '')              // remove event handlers
    .replace(/\0/g, '')                       // null bytes
    .trim()
    .slice(0, 10000);                         // hard length cap
}

function countLinks(text) {
  if (typeof text !== 'string') return 0;
  const matches = text.match(/https?:\/\/[^\s]+/g) || [];
  return matches.length;
}

function containsTrustedDomain(url) {
  try {
    const host = new URL(url).hostname.replace('www.', '');
    return CONFIG.trustedDomains.some(d => host === d || host.endsWith('.' + d));
  } catch { return false; }
}

function detectEmailHeaderInjection(val) {
  if (typeof val !== 'string') return false;
  return /(\r|\n|%0a|%0d|bcc:|cc:|to:|content-type:)/i.test(val);
}

// ─── Spam scoring ─────────────────────────────────────────────────────────────
function scoreSpam(fields, formName) {
  let score = 0;
  const reasons = [];
  const allText = Object.values(fields).join(' ');

  // Email header injection in any field
  if (Object.values(fields).some(detectEmailHeaderInjection)) {
    score += 95; reasons.push('header-injection');
  }

  // Known malicious patterns
  if (/<script|eval\(|base64_decode|exec\(|system\(/i.test(allText)) {
    score += 90; reasons.push('malicious-script');
  }

  // Excessive links
  const urls = (allText.match(/https?:\/\/[^\s]+/g) || []);
  const untrustedLinks = urls.filter(u => !containsTrustedDomain(u));

  // For editorial forms allow more links; for contact forms flag excessive ones
  const isEditorial = ['waj-features', 'blog-submission', 'submit-post', 'waj-advertise'].includes(formName);
  const linkThreshold = isEditorial ? 20 : 5;
  if (untrustedLinks.length > linkThreshold) {
    score += Math.min(60, untrustedLinks.length * 3);
    reasons.push(`excessive-links:${untrustedLinks.length}`);
  }

  // Spam phrases
  const spamPhrases = [
    /\bviagra\b/i, /\bcialis\b/i, /\bcrypto\s+invest/i, /\bmake money fast/i,
    /\bclick here\b.*\bhttp/i, /\bseo\s+service/i, /\bcheap\s+(followers|likes)/i,
    /\bbet\s+online\b/i, /\bcasino\b/i, /\bloan\s+offer/i,
  ];
  const matchedPhrases = spamPhrases.filter(p => p.test(allText));
  if (matchedPhrases.length > 0) {
    score += matchedPhrases.length * 25;
    reasons.push('spam-phrases');
  }

  // Invalid / disposable email patterns
  const email = fields.email || '';
  if (email && !isValidEmail(email)) {
    score += 40; reasons.push('invalid-email');
  }
  const disposable = /mailinator\.|guerrillamail\.|tempmail\.|throwam\.|yopmail\.|sharklasers\./i;
  if (disposable.test(email)) {
    score += 50; reasons.push('disposable-email');
  }

  // Suspiciously short name + no company on advertise form
  if (formName === 'waj-advertise') {
    const name = (fields.name || '').trim();
    if (name.length < 3) { score += 20; reasons.push('short-name'); }
  }

  return { score, reasons };
}

// ─── Rate limiting ─────────────────────────────────────────────────────────────
function checkRateLimit(ip, formName) {
  const limits = CONFIG.limits[formName] || CONFIG.limits.default;
  const now = Date.now();
  const key = `${ip}:${formName}`;
  const dayKey = `${ip}:${formName}:day`;

  // Window check
  const windowEntry = rateStore.get(key) || { count: 0, windowStart: now };
  if (now - windowEntry.windowStart > limits.perIP.windowMs) {
    // Reset window
    windowEntry.count = 0;
    windowEntry.windowStart = now;
  }
  windowEntry.count++;
  rateStore.set(key, windowEntry);

  // Daily check
  const dayEntry = rateStore.get(dayKey) || { count: 0, dayStart: now };
  if (now - dayEntry.dayStart > 24 * 60 * 60 * 1000) {
    dayEntry.count = 0;
    dayEntry.dayStart = now;
  }
  dayEntry.count++;
  rateStore.set(dayKey, dayEntry);

  if (windowEntry.count > limits.perIP.count) {
    return { blocked: true, reason: `rate-limit-window:${windowEntry.count}` };
  }
  if (dayEntry.count > limits.daily) {
    return { blocked: true, reason: `rate-limit-daily:${dayEntry.count}` };
  }
  return { blocked: false };
}

// ─── Duplicate payload detection ───────────────────────────────────────────────
const recentPayloads = new Map();
function isDuplicate(payload, formName) {
  const key = formName + ':' + JSON.stringify(payload);
  const now = Date.now();
  if (recentPayloads.has(key)) {
    const age = now - recentPayloads.get(key);
    if (age < 5 * 60 * 1000) return true; // same payload within 5 min = duplicate
  }
  recentPayloads.set(key, now);
  // Prune old entries
  for (const [k, t] of recentPayloads) {
    if (now - t > 10 * 60 * 1000) recentPayloads.delete(k);
  }
  return false;
}

// ─── Turnstile verification ────────────────────────────────────────────────────
async function verifyTurnstile(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    // If key not configured, skip verification (log warning)
    console.warn('[WAJ-SECURITY] TURNSTILE_SECRET_KEY not set — skipping verification');
    return { success: true, skipped: true };
  }
  if (!token) return { success: false, reason: 'missing-turnstile-token' };

  const body = new URLSearchParams({
    secret,
    response: token,
    remoteip: ip,
  });

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CONFIG.turnstileTimeout);
    const res = await fetch(CONFIG.turnstileVerifyURL, {
      method: 'POST',
      body,
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    const data = await res.json();
    if (!data.success) {
      return { success: false, reason: 'turnstile-failed', codes: data['error-codes'] };
    }
    return { success: true };
  } catch (err) {
    // Network error — fail open (don't block legitimate users if Cloudflare is unreachable)
    console.error('[WAJ-SECURITY] Turnstile verification error:', err.message);
    return { success: true, skipped: true, warning: 'turnstile-timeout' };
  }
}

// ─── CORS helper ──────────────────────────────────────────────────────────────
function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': 'https://wajmagazine.com',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

// ─── Main handler ─────────────────────────────────────────────────────────────
exports.handler = async function (event) {
  // Preflight
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: corsHeaders(), body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: corsHeaders(), body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  // ── Payload size guard
  const bodyBytes = Buffer.byteLength(event.body || '', 'utf8');
  if (bodyBytes > CONFIG.maxPayloadBytes) {
    return respond(413, { error: 'Payload too large' });
  }

  // ── Parse body
  let fields = {};
  const contentType = (event.headers['content-type'] || '').toLowerCase();
  try {
    if (contentType.includes('application/json')) {
      fields = JSON.parse(event.body || '{}');
    } else {
      // URLEncoded
      const params = new URLSearchParams(event.body || '');
      for (const [k, v] of params) fields[k] = v;
    }
  } catch {
    return respond(400, { error: 'Invalid request body' });
  }

  const formName = sanitize(fields['form-name'] || 'unknown');
  const ip = getRealIP(event.headers);

  // ── 1. Honeypot check
  if (fields['bot-field'] || fields['_gotcha'] || fields['website']) {
    // Bot filled a hidden field — silently accept but discard
    console.log(`[WAJ-SECURITY] Honeypot triggered | form:${formName} ip:${ip}`);
    return respond(200, { ok: true }); // fake success
  }

  // ── 2. Rate limiting
  const rateCheck = checkRateLimit(ip, formName);
  if (rateCheck.blocked) {
    console.log(`[WAJ-SECURITY] Rate limited | form:${formName} ip:${ip} reason:${rateCheck.reason}`);
    return respond(429, { error: 'Too many submissions. Please wait a few minutes and try again.' });
  }

  // ── 3. Cloudflare Turnstile
  const turnstileToken = fields['cf-turnstile-response'] || fields['turnstile-token'];
  const turnstile = await verifyTurnstile(turnstileToken, ip);
  if (!turnstile.success) {
    console.log(`[WAJ-SECURITY] Turnstile failed | form:${formName} ip:${ip} codes:${turnstile.codes}`);
    return respond(403, { error: 'Security verification failed. Please refresh and try again.' });
  }

  // ── 4. Input validation
  if (fields.email && !isValidEmail(fields.email)) {
    return respond(400, { error: 'Please enter a valid email address.' });
  }
  if (detectEmailHeaderInjection(fields.email) || detectEmailHeaderInjection(fields.name)) {
    console.log(`[WAJ-SECURITY] Header injection attempt | form:${formName} ip:${ip}`);
    return respond(400, { error: 'Invalid submission.' });
  }

  // ── 5. Sanitize all fields
  const sanitized = {};
  for (const [k, v] of Object.entries(fields)) {
    sanitized[k] = typeof v === 'string' ? sanitize(v) : v;
  }

  // ── 6. Duplicate detection
  const checkFields = { ...sanitized };
  delete checkFields['cf-turnstile-response'];
  delete checkFields['turnstile-token'];
  if (isDuplicate(checkFields, formName)) {
    console.log(`[WAK-SECURITY] Duplicate payload | form:${formName} ip:${ip}`);
    return respond(200, { ok: true, note: 'duplicate' }); // fake success, don't frustrate user
  }

  // ── 7. Spam scoring
  const { score, reasons } = scoreSpam(sanitized, formName);
  if (score >= CONFIG.spamThresholdReject) {
    console.log(`[WAJ-SECURITY] Spam rejected | form:${formName} ip:${ip} score:${score} reasons:${reasons}`);
    return respond(200, { ok: true }); // fake success — don't tell spammers they're blocked
  }

  // Add quarantine tag for borderline submissions
  if (score >= CONFIG.spamThresholdQuarantine) {
    sanitized['spam-score'] = score;
    sanitized['spam-reasons'] = reasons.join(',');
    sanitized['needs-review'] = 'yes';
    console.log(`[WAJ-SECURITY] Submission quarantined for review | form:${formName} ip:${ip} score:${score}`);
  }

  // ── 8. Forward to Netlify Forms
  // We POST to Netlify's internal form endpoint using URLEncoded body
  // This keeps all form data in Netlify's dashboard and triggers email notifications
  try {
    const formData = new URLSearchParams();
    for (const [k, v] of Object.entries(sanitized)) {
      if (k !== 'cf-turnstile-response' && k !== 'turnstile-token') {
        formData.append(k, v);
      }
    }
    // Netlify Forms requires the form-name field
    if (!formData.has('form-name')) formData.append('form-name', formName);

    const netlifyRes = await fetch('https://wajmagazine.com/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formData.toString(),
    });

    if (!netlifyRes.ok && netlifyRes.status !== 303) {
      console.error(`[WAJ-SECURITY] Netlify Forms relay error: ${netlifyRes.status}`);
    }
  } catch (err) {
    console.error('[WAJ-SECURITY] Netlify Forms relay error:', err.message);
    // Don't block user — submission is still validated; log it
  }

  console.log(`[WAJ-SECURITY] Clean submission | form:${formName} ip:${ip}`);
  return respond(200, { ok: true });
};

function respond(status, body) {
  return {
    statusCode: status,
    headers: { ...corsHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

/**
 * ─── README: Persistent Rate Limiting with Netlify Blobs ─────────────────────
 * The in-memory rateStore resets on each cold start (function instances are
 * short-lived). For true persistent rate limiting across all function instances:
 *
 * 1. Enable Netlify Blobs in your site (automatically available on most plans).
 * 2. Replace the rateStore Map above with Netlify Blobs calls:
 *    const { getStore } = require('@netlify/blobs');
 *    const store = getStore('waj-rate-limits');
 *    // Then use store.get/store.set instead of rateStore.get/set
 *
 * This in-memory implementation still provides meaningful protection because:
 *  - Burst attacks within a single function instance are blocked
 *  - Combined with Turnstile (which blocks most bots before they reach the function)
 *    this covers the vast majority of real-world attack patterns
 */
