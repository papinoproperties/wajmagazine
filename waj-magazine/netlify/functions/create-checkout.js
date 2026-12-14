// netlify/functions/create-checkout.js
// One Stripe Checkout for the whole cart. Prices come from content/catalog.json on the server,
// never from the browser. Shipping: $10 for one print copy, free for 2 or more.
// Needs STRIPE_SECRET_KEY (a restricted key with Checkout Sessions: Write is enough) in Netlify env.
// GET returns {ready} so the shop knows whether to use this or the older Stripe Payment Links.

const catalog = require('../../content/catalog.json');

const BUNDLE = {
  id: 'WAJ-COLLECTION',
  name: 'WAJ Magazine Complete Digital Collection',
  price: 49.99,
  description: 'Every WAJ Magazine issue as a digital PDF, delivered by email within 24 hours',
};
const PRINT_SHIPPING = 10.0;
const FREE_SHIPPING_MIN_PRINT = 2;
const ALLOWED_ORIGINS = new Set(['https://wajmagazine.com', 'https://www.wajmagazine.com']);

const json = (statusCode, body, origin) => ({
  statusCode,
  headers: {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
    ...(origin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : {}),
  },
  body: JSON.stringify(body),
});

const cents = (n) => String(Math.round(n * 100));

exports.handler = async (event) => {
  const origin = event.headers?.origin || event.headers?.Origin || '';
  if (process.env.URL) { try { ALLOWED_ORIGINS.add(new URL(process.env.URL).origin); } catch {} }
  if (process.env.DEPLOY_PRIME_URL) { try { ALLOWED_ORIGINS.add(new URL(process.env.DEPLOY_PRIME_URL).origin); } catch {} }
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : '';
  const key = process.env.STRIPE_SECRET_KEY;

  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: { 'Access-Control-Allow-Origin': allowOrigin, 'Access-Control-Allow-Methods': 'POST, GET', 'Access-Control-Allow-Headers': 'Content-Type' }, body: '' };
  if (event.httpMethod === 'GET') {
    return json(200, { ready: !!key, bundle: { id: BUNDLE.id, price: BUNDLE.price, issues: catalog.issues.length }, freeShippingMinPrint: FREE_SHIPPING_MIN_PRINT }, allowOrigin);
  }
  if (event.httpMethod !== 'POST') return json(405, { error: 'Method not allowed' }, allowOrigin);
  if (origin && !allowOrigin) return json(403, { error: 'Not allowed' });
  if (!key) return json(503, { error: 'checkout_unavailable' }, allowOrigin);

  let items;
  try { items = JSON.parse(event.body || '{}').items; } catch { return json(400, { error: 'Invalid request' }, allowOrigin); }
  if (!Array.isArray(items) || !items.length || items.length > 60) return json(400, { error: 'Cart is empty' }, allowOrigin);

  const byId = new Map(catalog.issues.map((i) => [i.id, i]));
  const hasBundle = items.some((i) => i && i.productId === BUNDLE.id);
  const seen = new Set();
  const lines = [];
  for (const raw of items) {
    if (!raw || typeof raw.productId !== 'string') continue;
    if (raw.productId === BUNDLE.id) {
      if (seen.has(BUNDLE.id)) continue;
      seen.add(BUNDLE.id);
      lines.push({ ref: `${BUNDLE.id}-DIGITAL`, name: BUNDLE.name, description: BUNDLE.description, amount: BUNDLE.price, type: 'digital' });
      continue;
    }
    const issue = byId.get(raw.productId);
    const type = raw.type === 'print' ? 'print' : raw.type === 'digital' ? 'digital' : null;
    if (!issue || !type) return json(400, { error: 'Unknown item in cart' }, allowOrigin);
    if (type === 'print' && issue.inStock === false) return json(400, { error: `${issue.name} print is sold out` }, allowOrigin);
    if (type === 'digital' && hasBundle) continue; // already included in the collection
    const ref = `${issue.id}-${type.toUpperCase()}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    lines.push({
      ref,
      name: `${issue.name} — WAJ Magazine ${issue.edition} (${type === 'print' ? 'Print' : 'Digital PDF'})`,
      description: type === 'print' ? 'Print copy — ships within 5–7 business days' : 'Digital PDF — delivered by email within 24 hours',
      amount: type === 'print' ? issue.pricePrint : issue.priceDigital,
      type,
    });
  }
  if (!lines.length) return json(400, { error: 'Cart is empty' }, allowOrigin);

  const printCount = lines.filter((l) => l.type === 'print').length;
  const siteUrl = 'https://wajmagazine.com';
  const p = new URLSearchParams();
  p.append('mode', 'payment');
  p.append('success_url', `${siteUrl}/order-success?session_id={CHECKOUT_SESSION_ID}`);
  p.append('cancel_url', `${siteUrl}/shop`);
  p.append('client_reference_id', `CART-${lines.length}`);
  p.append('metadata[source]', 'waj-cart');
  p.append('metadata[items]', lines.map((l) => l.ref).join(',').slice(0, 490));
  p.append('metadata[print_count]', String(printCount));
  p.append('payment_intent_data[description]', `WAJ Magazine order: ${lines.map((l) => l.ref).join(', ')}`.slice(0, 990));
  lines.forEach((l, i) => {
    p.append(`line_items[${i}][price_data][currency]`, 'usd');
    p.append(`line_items[${i}][price_data][product_data][name]`, l.name);
    p.append(`line_items[${i}][price_data][product_data][description]`, l.description);
    p.append(`line_items[${i}][price_data][unit_amount]`, cents(l.amount));
    p.append(`line_items[${i}][quantity]`, '1');
  });
  if (printCount > 0) {
    const free = printCount >= FREE_SHIPPING_MIN_PRINT;
    ['US', 'CA', 'GB'].forEach((c) => p.append('shipping_address_collection[allowed_countries][]', c));
    p.append('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
    p.append('shipping_options[0][shipping_rate_data][display_name]', free ? `Free shipping (${printCount} print copies)` : 'Standard shipping');
    p.append('shipping_options[0][shipping_rate_data][fixed_amount][amount]', free ? '0' : cents(PRINT_SHIPPING));
    p.append('shipping_options[0][shipping_rate_data][fixed_amount][currency]', 'usd');
  }

  try {
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: p.toString(),
      signal: AbortSignal.timeout(10000),
    });
    const session = await res.json();
    if (!res.ok || !session.url) {
      console.error('Stripe error:', session.error && session.error.message);
      return json(502, { error: 'checkout_failed' }, allowOrigin);
    }
    return json(200, { url: session.url }, allowOrigin);
  } catch (err) {
    console.error('Checkout error:', err.message);
    return json(502, { error: 'checkout_failed' }, allowOrigin);
  }
};
