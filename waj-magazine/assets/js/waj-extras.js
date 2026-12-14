/* WAJ Magazine: holiday banner + "Wear the Culture" merch strip.
   Mount points in the HTML:
     <div data-waj-holiday></div>                 holiday shipping banner (hides itself after Dec 25)
     <div data-waj-merch data-place="home"></div>  merch strip (data-place is used for link tracking)
   Featured merch lives in /content/merch.json. */
(function () {
  var SHOP = 'https://shop.wajmagazine.com';
  var YEAR = 2026;
  var PRINT_CUTOFF = new Date(YEAR, 11, 16, 23, 59, 59); // Wed Dec 16, end of day (visitor's time)
  var HOLIDAY_END = new Date(YEAR, 11, 26, 0, 0, 0);      // banner hides on Dec 26
  var now = new Date();
  var holiday = now < HOLIDAY_END;

  function utm(url, place) {
    var sep = url.indexOf('?') === -1 ? '?' : '&';
    return url + sep + 'utm_source=wajmagazine&utm_medium=' + encodeURIComponent(place || 'site') + '&utm_campaign=' + (holiday ? 'holiday' + YEAR : 'merch');
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function track(name, params) { try { if (window.gtag) window.gtag('event', name, params || {}); } catch (e) {} }

  var css = '' +
    '.waj-hol{background:#0F3B2E;color:#fff;font-family:Montserrat,sans-serif;border-top:3px solid #7A0000;border-bottom:3px solid #7A0000}' +
    '.waj-hol-in{max-width:1200px;margin:0 auto;padding:16px 24px;display:flex;gap:14px 22px;align-items:center;justify-content:space-between;flex-wrap:wrap}' +
    '.waj-hol p{margin:0;font-size:13px;line-height:1.55;color:rgba(255,255,255,.92);flex:1 1 420px}' +
    '.waj-hol strong{color:#fff;letter-spacing:.04em}' +
    '.waj-hol .k{display:inline-block;background:#7A0000;color:#fff;font-size:10px;font-weight:700;letter-spacing:.16em;text-transform:uppercase;padding:4px 9px;margin-right:10px;vertical-align:1px}' +
    '.waj-hol-ctas{display:flex;gap:10px;flex-wrap:wrap}' +
    '.waj-hol-ctas a{display:inline-block;padding:10px 16px;font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase;text-decoration:none;border:1px solid #fff;color:#fff;white-space:nowrap}' +
    '.waj-hol-ctas a.p{background:#fff;color:#0F3B2E}' +
    '.waj-hol-ctas a:hover{text-decoration:none;opacity:.9}' +
    '.waj-merch{padding:64px 40px;background:#FAF7F2;border-top:1px solid #E0E0E0;border-bottom:1px solid #E0E0E0;font-family:Montserrat,sans-serif}' +
    '.waj-merch.compact{padding:36px 0 8px;background:none;border:0}' +
    '.waj-merch-in{max-width:1200px;margin:0 auto}' +
    '.waj-merch-hd{display:flex;align-items:flex-end;justify-content:space-between;gap:12px 24px;flex-wrap:wrap;margin-bottom:22px}' +
    '.waj-merch-hd .eb{font-size:11px;font-weight:700;letter-spacing:.18em;text-transform:uppercase;color:#7A0000;margin:0 0 6px}' +
    '.waj-merch-hd h2{font-family:"Bebas Neue",sans-serif;font-size:clamp(34px,5vw,52px);letter-spacing:.04em;line-height:1;margin:0;color:#1A1A1A;font-weight:400}' +
    '.waj-merch.compact .waj-merch-hd h2{font-size:32px}' +
    '.waj-merch-hd p.sub{margin:8px 0 0;font-size:13px;color:#555;max-width:520px;line-height:1.6}' +
    '.waj-merch-all{display:inline-block;background:#7A0000;color:#fff!important;padding:11px 18px;font-size:11px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;text-decoration:none!important;white-space:nowrap}' +
    '.waj-merch-all:hover{background:#5a0000}' +
    '.waj-merch-row{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(200px,1fr);gap:16px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:10px;-webkit-overflow-scrolling:touch}' +
    '.waj-merch.compact .waj-merch-row{grid-auto-columns:minmax(170px,1fr)}' +
    '.waj-mc{scroll-snap-align:start;display:block;background:#fff;border:1px solid #E6E1D8;color:#1A1A1A!important;text-decoration:none!important;transition:transform .15s,box-shadow .15s}' +
    '.waj-mc:hover{transform:translateY(-3px);box-shadow:0 8px 22px rgba(0,0,0,.08)}' +
    '.waj-mc .im{aspect-ratio:1/1;background:#F2EFEA;overflow:hidden;position:relative}' +
    '.waj-mc img{width:100%;height:100%;object-fit:contain;display:block}' +
    '.waj-mc .tag{position:absolute;top:10px;left:10px;background:#0F3B2E;color:#fff;font-size:9px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;padding:4px 8px}' +
    '.waj-mc .bd{padding:12px 14px 14px}' +
    '.waj-mc .nm{font-size:13px;font-weight:700;line-height:1.35;margin:0 0 6px}' +
    '.waj-mc .pr{font-size:13px;color:#7A0000;font-weight:700}' +
    '.waj-mc .go{display:block;margin-top:10px;font-size:10px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#555}' +
    '@media(max-width:700px){.waj-merch{padding:48px 16px}.waj-merch-row{grid-auto-columns:62%}.waj-merch.compact .waj-merch-row{grid-auto-columns:58%}.waj-hol-in{padding:14px 16px}}';
  var st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);

  // ── HOLIDAY BANNER ──
  if (holiday) {
    var beforeCutoff = now <= PRINT_CUTOFF;
    var msg = beforeCutoff
      ? '<span class="k">Holiday deadline</span><strong>Order print issues by Wednesday, Dec. 16</strong> for the best chance of Christmas delivery. Last-minute? <strong>Digital issues arrive by email within 24 hours</strong>, and We Are Jersey apparel makes an easy gift.'
      : '<span class="k">Last-minute gifts</span>Print orders placed now may arrive after Christmas. <strong>Digital issues arrive by email within 24 hours</strong>. Gifting apparel? Check delivery dates at checkout in our shop.';
    document.querySelectorAll('[data-waj-holiday]').forEach(function (el) {
      el.innerHTML = '<div class="waj-hol" role="region" aria-label="Holiday shipping"><div class="waj-hol-in"><p>' + msg + '</p>' +
        '<div class="waj-hol-ctas"><a class="p" href="/blog/waj-holiday-gift-guide-2026">Gift guide</a>' +
        '<a href="/shop">Shop issues</a><a href="' + utm(SHOP + '/', 'holiday_banner') + '" target="_blank" rel="noopener">Shop apparel ↗</a></div></div></div>';
      el.querySelectorAll('a').forEach(function (a) { a.addEventListener('click', function () { track('select_promotion', { promotion_name: 'holiday_banner', creative_slot: a.textContent.trim() }); }); });
    });
  }

  // ── MERCH STRIP ──
  var mounts = document.querySelectorAll('[data-waj-merch]');
  if (!mounts.length) return;
  fetch('/content/merch.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (data) {
    var items = (data.items || []).slice();
    if (!holiday) items = items.filter(function (i) { return !i.holiday; }).concat(items.filter(function (i) { return i.holiday; }));
    mounts.forEach(function (el) {
      var place = el.getAttribute('data-place') || 'site';
      var compact = el.hasAttribute('data-compact');
      var list = items.slice(0, compact ? 4 : 8);
      var cards = list.map(function (i) {
        return '<a class="waj-mc" href="' + esc(utm(SHOP + '/products/' + i.slug, place)) + '" target="_blank" rel="noopener" data-slug="' + esc(i.slug) + '">' +
          '<div class="im"><img src="' + esc(i.img) + '" alt="' + esc(i.name) + ' by We Are Jersey" loading="lazy" width="360" height="360"/>' +
          (holiday && i.holiday ? '<span class="tag">Holiday</span>' : '') + '</div>' +
          '<div class="bd"><p class="nm">' + esc(i.name) + '</p><span class="pr">$' + Number(i.price).toFixed(2) + '</span><span class="go">Shop now ↗</span></div></a>';
      }).join('');
      el.innerHTML = '<section class="waj-merch' + (compact ? ' compact' : '') + '" aria-label="We Are Jersey apparel"><div class="waj-merch-in">' +
        '<div class="waj-merch-hd"><div><p class="eb">' + (holiday ? 'Gifts for every Jersey creative' : 'Official We Are Jersey apparel') + '</p><h2>Wear the Culture</h2>' +
        (compact ? '' : '<p class="sub">Tees and hoodies from the team behind WAJ Magazine. Every purchase supports independent New Jersey media.</p>') + '</div>' +
        '<a class="waj-merch-all" href="' + esc(utm(SHOP + '/collections/all', place)) + '" target="_blank" rel="noopener">Shop all apparel ↗</a></div>' +
        '<div class="waj-merch-row">' + cards + '</div></div></section>';
      el.querySelectorAll('.waj-mc').forEach(function (a) {
        a.addEventListener('click', function () { track('select_item', { item_list_name: 'merch_' + place, items: [{ item_id: a.getAttribute('data-slug') }] }); });
      });
    });
  }).catch(function () {});
})();
