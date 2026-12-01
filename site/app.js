/* Stock Explainer: a grid of industry cards (top 10 each, expandable) and a detail drawer.
   data/index.json holds one row of ready-made stats per ticker (fast first load);
   data/t/<SYM>.json holds the price history, fetched only when a chart needs it.
   Colour rules match the "How the colours work" note on the page and build.py. */
(function () {
  'use strict';

  var GROUPS = ['Tech', 'Finance', 'Healthcare', 'Consumer', 'Energy & mining', 'Industrials', 'Media & telecom', 'Utilities & property', 'Index funds'];
  var WL_KEY = 'stockExplainer.watchlist', TOP = 10;

  var $ = function (id) { return document.getElementById(id); };
  var IX = null, BY = {}, CACHE = {};
  var st = { mkt: 'all', open: null, sort: 'size', dir: -1, dr: null, drRange: '1Y', cash: false };

  /* ---------- formatting ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function cs(cur) { return cur === 'GBP' ? '£' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : ''; }
  function money(v, cur) { if (cur === 'GBP' && v > 0 && v < 1) return (v * 100).toLocaleString('en-GB', { maximumFractionDigits: 1 }) + 'p'; var d = v >= 1000 ? 0 : v >= 1 ? 2 : 3; return cs(cur) + v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function pct(v, d) { if (v == null) return '–'; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-GB', { maximumFractionDigits: d == null ? 0 : d, minimumFractionDigits: d == null ? 0 : d }) + '%'; }
  function sgn(v) { return v == null ? '' : v >= 0 ? 'up' : 'dn'; }
  function size(v, cur) {
    if (!v) return '';
    var u = [[1e12, 'T'], [1e9, 'B'], [1e6, 'M']];
    for (var i = 0; i < u.length; i++) if (v >= u[i][0]) return cs(cur) + (v / u[i][0]).toFixed(v / u[i][0] >= 100 ? 0 : 1) + u[i][1];
    return '';
  }
  function short(n) {
    return n.replace(/\s*\(The\)$/, '').replace(/^The /, '')
      .replace(/,?\s+(Inc\.?|Incorporated|Corporation|Technology|Technologies|Laboratories|Scientific|Platforms|Corp\.?|p\.l\.c\.?|plc|PLC|Public Limited Company|Limited|Ltd\.?|Holdings?|Group|Company|Co\.|N\.V\.|S\.A\.|S\.E\.|AG|SE|Class [A-C])(?![A-Za-z]).*$/i, '')
      .replace(/\s+UCITS ETF.*$/i, ' ETF').replace(/[\s,&]+$/, '').trim() || n;
  }
  function fdate(s) { return new Date(s + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }

  /* ---------- rules (one place) ---------- */
  function trendTone(t) { return t === 'up' ? ['pos', 'Up'] : t === 'down' ? ['cau', 'Down'] : t === 'flat' ? ['neu', 'Flat'] : ['neu', '–']; }
  function riskTone(v) { return v == null ? ['neu', '–'] : v < 20 ? ['pos', 'Low'] : v > 40 ? ['cau', 'High'] : ['neu', 'Med']; }
  function peTone(r) {
    if (r.type === 'ETF') return ['neu', r.pe ? r.pe.toFixed(0) : '–'];
    if (!r.pe || r.pe <= 0) return ['cau', 'Loss'];
    var v = r.pe.toFixed(r.pe < 10 ? 1 : 0);
    if (r.pe > 60) return ['cau', v];
    if (!r.sector_pe) return ['neu', v];
    var k = r.pe / r.sector_pe;
    return k < 0.8 ? ['pos', v] : k > 1.25 ? ['cau', v] : ['neu', v];
  }
  function yTone(v) { return !v ? ['neu', '–'] : v > 8 ? ['cau', v.toFixed(1) + '%'] : ['', v.toFixed(1) + '%']; }

  function k1(p) { return p == null ? '–' : '£' + Math.round(1000 * (1 + p / 100)).toLocaleString('en-GB'); }
  function ret(p) { return st.cash ? k1(p) : pct(p); }
  function today() { return IX && IX.updated ? IX.updated.slice(0, 10) : new Date().toISOString().slice(0, 10); }
  function daysTo(d) { return Math.round((new Date(d + 'T12:00:00Z') - new Date(today() + 'T12:00:00Z')) / 864e5); }
  function soon(r) { if (!r.next_res) return ''; var n = daysTo(r.next_res); return n >= 0 && n <= 14 ? ' · <em class="soon">results ' + (n === 0 ? 'today' : 'in ' + n + 'd') + '</em>' : ''; }
  function month(ym) { if (!ym) return ''; var d = new Date(ym + '-15T12:00:00Z'); return d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }); }

  /* ---------- the signal: seven fixed checks in three groups, each +1 / 0 / −1 ---------- */
  function yardstick(r) { return r.market === 'US' ? 'VUSA.L' : r.type === 'ETF' && r.s !== 'ISF.L' && r.s !== 'VUKE.L' ? 'VWRL.L' : 'ISF.L'; }
  function yardName(s) { return s === 'VUSA.L' ? 'S&P 500 fund' : s === 'ISF.L' ? 'FTSE 100 fund' : 'Global fund'; }
  function p0(x) { return Math.round(x * 100) + '%'; }
  function score(r) {
    var c = [], fund = r.type === 'ETF';
    function add(g, v, t) { c.push({ g: g, v: v, t: t }); }
    // Business
    if (fund) add('Business', 1, 'A fund: your money is spread over many companies');
    else {
      if (r.eg == null) add('Business', 0, 'No profit-growth figure');
      else add('Business', r.eg > 0.05 ? 1 : r.eg < -0.05 ? -1 : 0, r.eg > 0.05 ? 'Profit grew ' + p0(r.eg) + ' over the last year' : r.eg < -0.05 ? 'Profit fell ' + p0(-r.eg) + ' over the last year' : 'Profit roughly flat over the last year');
      if (r.pm == null) add('Business', 0, 'No profit-margin figure');
      else add('Business', r.pm > 0.15 ? 1 : r.pm < 0 ? -1 : 0, r.pm < 0 ? 'Losing money (margin ' + pct(r.pm * 100) + ')' : 'Keeps ' + Math.round(r.pm * 100) + '% of its sales as profit');
      var finco = r.sector === 'Financial Services';
      if (finco || r.de == null) add('Business', 0, finco ? 'Debt is not comparable for banks and insurers' : 'No debt figure');
      else { var dx = (r.de / 100).toFixed(1) + '× its equity'; add('Business', r.de < 50 ? 1 : r.de > 200 ? -1 : 0, (r.de < 50 ? 'Low debt: ' : r.de > 200 ? 'High debt: ' : 'Moderate debt: ') + dx); }
    }
    // Price
    if (!fund) {
      var pe = peTone(r)[0];
      add('Price', pe === 'pos' ? 1 : pe === 'cau' ? -1 : 0, !r.pe || r.pe <= 0 ? 'No P/E: not profitable over the last year' :
        'P/E ' + r.pe.toFixed(0) + (r.sector_pe ? ' vs ' + r.sector_pe.toFixed(0) + ' for its sector' : '') + (pe === 'pos' ? ': cheaper than peers' : pe === 'cau' ? ': pricier than peers' : ''));
      if (r.sector === 'Financial Services') add('Price', 0, 'Free cash flow is not comparable for banks and insurers');
      else if (r.fcfy == null) add('Price', 0, 'No free-cash-flow figure');
      else if (r.fcfy > 25) add('Price', 0, 'Free-cash figure looks unusual (' + r.fcfy.toFixed(0) + '%), so it is not counted');
      else add('Price', r.fcfy > 4 ? 1 : r.fcfy < 0 ? -1 : 0, r.fcfy < 0 ? 'Spends more cash than it brings in' : 'Free cash a year: ' + r.fcfy.toFixed(1) + '% of its market value');
    }
    // Track record
    var y = BY[yardstick(r)];
    if (y && y.s !== r.s && r.r2 != null && y.r2 != null) {
      var d2 = r.r2 - y.r2;
      add('Track record', d2 > 8 ? 1 : d2 < -8 ? -1 : 0, (d2 > 8 ? 'Beat' : d2 < -8 ? 'Trailed' : 'Matched') + ' the ' + yardName(y.s) + ' over 2 years (' + pct(r.r2) + ' vs ' + pct(y.r2) + ' in £)');
    }
    add('Track record', r.trend === 'up' ? 1 : r.trend === 'down' ? -1 : 0, r.trend === 'up' ? 'Price above its 200-day average (uptrend)' : r.trend === 'down' ? 'Price below its 200-day average (downtrend)' : 'Price close to its 200-day average');
    var pts = c.reduce(function (a, x) { return a + x.v; }, 0);
    return { pts: pts, label: pts >= 3 ? 'Strong' : pts <= -3 ? 'Weak' : 'Mixed', tone: pts >= 3 ? 'pos' : pts <= -3 ? 'cau' : 'neu', checks: c };
  }

  /* ---------- industry cards ---------- */
  var GCOL = { 'Tech': '#6366f1', 'Finance': '#0ea5e9', 'Healthcare': '#ec4899', 'Consumer': '#f97316', 'Energy & mining': '#84cc16', 'Industrials': '#8b5cf6', 'Media & telecom': '#3b82f6', 'Utilities & property': '#14b8a6', 'Index funds': '#334e8c', '★ Watchlist': '#eab308' };
  var CCOLS = [['size', 'Share', 'Sort by company size'], ['r1', '1Y £', 'Sort by 1-year return in £'], ['r2', '2Y £', 'Sort by 2-year return in £'], ['sc', 'Signal', 'Sort by signal score']];
  st.csort = {}; st.cdir = {};

  var FILTERS = {
    div: ['Pays a dividend', function (r) { return r.dy > 0; }],
    strong: ['Strong signal', function (r) { return r.score.label === 'Strong'; }],
    calm: ['Fell less than its index', function (r) { var y = BY[yardstick(r)]; return r.dd2 != null && y && y.dd2 != null && r.dd2 <= y.dd2; }],
    high: ['Near its 2-year high', function (r) { return r.off_hi2 != null && r.off_hi2 <= 5; }]
  };
  st.flt = [];
  function passF(r) { return st.flt.every(function (k) { return FILTERS[k][1](r); }); }
  function members(g) {
    var wl = getWl();
    return IX.tickers.filter(function (r) {
      if (st.mkt !== 'all' && r.market !== st.mkt) return false;
      if (!passF(r)) return false;
      return g === '★ Watchlist' ? wl.indexOf(r.s) >= 0 : r.group === g;
    });
  }
  function sorted(a, k, d) {
    return a.slice().sort(function (x, y) {
      var p = k === 'name' ? y.name.localeCompare(x.name) : (x[k] == null ? -Infinity : x[k]) - (y[k] == null ? -Infinity : y[k]);
      return p * d || (y.size || 0) - (x.size || 0);
    });
  }
  function sig2(r) { return '<span class="sigb ' + r.score.tone + '">' + r.score.label + '</span>'; }
  function idxTag() { return '<span class="sigb idx">Index fund</span>'; }
  function vsIdx(r) {
    var y = BY[yardstick(r)];
    if (!y || y.s === r.s || r.r2 == null || y.r2 == null) return '';
    var d = r.r2 - y.r2;
    return '<small class="vs ' + (d >= 0 ? 'up' : 'dn') + '" title="' + (d >= 0 ? 'Beat' : 'Behind') + ' the ' + yardName(y.s) + ' (' + pct(y.r2) + ') over 2 years">' + (d >= 0 ? 'beat index' : 'behind index') + '</small>';
  }
  function feeTxt(f) { return +f.toFixed(3) + '%'; }
  function yld(r) { return r.dy ? r.dy.toFixed(1) + '% yield' : 'no dividend'; }
  function row(r) {
    return '<button type="button" class="it" data-open="' + esc(r.s) + '"><span class="it-n"><b>' + esc(short(r.name)) + '</b><small>' + esc(r.s.replace(/\.L$/, '')) + (r.type === 'ETF' && r.fee != null ? ' · ' + feeTxt(r.fee) + ' fee' : '') + ' · ' + yld(r) + soon(r) + (hit(r) ? ' · <em class="al-t hit">🔔 alert hit</em>' : getWl().indexOf(r.s) >= 0 && alTxt(r) ? ' · <em class="al-t">🔔 ' + alTxt(r) + '</em>' : '') + '</small></span>' +
      '<span class="it-r it-r1 ' + sgn(r.r1) + '">' + ret(r.r1) + '</span><span class="it-r ' + sgn(r.r2) + '">' + ret(r.r2) + vsIdx(r) + '</span><span class="it-s">' + sig2(r) + '</span></button>';
  }
  function card(g) {
    var all = members(g);
    if (!all.length) return '';
    var k = st.csort[g] || 'size', d = st.cdir[g] || -1, a = sorted(all, k, d), col = GCOL[g] || '#0f2350';
    var h = '<article class="ind" data-g="' + esc(g) + '" style="--gc:' + col + '"><header class="ind-h"><div class="ind-t"><h2>' + esc(g) + '</h2></div><span class="ind-n">' + all.length + (all.length === 1 ? ' share' : ' shares') + '</span></header>';
    h += '<div class="ind-cols" role="group" aria-label="Sort ' + esc(g) + '">' + CCOLS.map(function (x) {
      var on = k === x[0];
      return '<button type="button" data-csort="' + x[0] + '" data-g="' + esc(g) + '" title="' + x[2] + '" class="' + (on ? 'on' : '') + '">' + (x[0] === 'size' ? 'Share' + (on ? '<em> · by size</em>' : '') : x[1]) + (on ? (d < 0 ? ' ↓' : ' ↑') : '') + '</button>';
    }).join('') + '</div>';
    h += '<div class="ind-l">' + a.slice(0, TOP).map(row).join('') + '</div>';
    h += '<button type="button" class="ind-more" data-expand="' + esc(g) + '">' + (all.length > TOP ? 'See all ' + all.length + ' with more figures' : 'See more figures') + ' <span>→</span></button>';
    return h + '</article>';
  }

  var COLS = [
    { k: 'name', h: 'Share' }, { k: 'price', h: 'Price' }, { k: 'r1', h: '1Y £' }, { k: 'r2', h: '2Y £' },
    { k: 'off_hi2', h: 'From 2Y high', tip: 'How far the price is below its highest close of the last 2 years' },
    { k: 'dd2', h: 'Worst fall', tip: 'Biggest drop from a high in the last 2 years' },
    { k: 'dy', h: 'Yield' }, { k: 'pe', h: 'P/E', tip: 'Price ÷ yearly profit per share; sector median in grey' },
    { k: 'eg', h: 'Profit growth', tip: 'Change in profit over the last year' }, { k: 'pm', h: 'Margin', tip: 'Share of sales kept as profit' },
    { k: 'sc', h: 'Signal', tip: 'Seven checks on business, price and track record; open a share to see them' }
  ];
  function full(g) {
    var a = sorted(members(g), st.sort, st.dir), col = GCOL[g] || '#0f2350';
    var isF = g === 'Index funds', cols = isF ? COLS.filter(function (c) { return c.k !== 'eg' && c.k !== 'pm'; }) : COLS;
    if (isF) cols.splice(cols.length - 1, 0, { k: 'fee', h: 'Yearly fee', tip: 'Ongoing charge, taken from the fund each year' });
    var h = '<article class="ind open" data-g="' + esc(g) + '" style="--gc:' + col + '"><header class="ind-h"><div class="ind-t"><h2>' + esc(g) + '</h2><small>All ' + a.length + ' shares · tap a column to sort</small></div>' + '<button type="button" class="ind-close" data-collapse>← Back</button></header>';
    h += '<div class="tbl-wrap"><table class="tbl"><thead><tr>' + cols.map(function (c) {
      var on = st.sort === c.k;
      return '<th' + (c.k === 'name' ? ' class="c-co"' : '') + (c.tip ? ' title="' + esc(c.tip) + '"' : '') + '><button type="button" data-sort="' + c.k + '" class="' + (on ? 'on' : '') + '">' + c.h + (on ? (st.dir < 0 ? ' ↓' : ' ↑') : '') + '</button></th>';
    }).join('') + '</tr></thead><tbody>';
    function tr(r, yard) {
      var pe = peTone(r);
      return '<tr' + (yard ? ' class="yard"' : '') + '><td class="c-co"><button type="button" class="co" data-open="' + esc(r.s) + '"><b>' + (yard ? yardName(r.s) : esc(short(r.name))) + '</b><span>' + esc(r.s.replace(/\.L$/, '')) + ' · ' + r.market + '<em class="mp"> · ' + money(r.price, r.cur) + '</em></span></button></td>' +
        '<td class="n">' + money(r.price, r.cur) + '</td>' +
        '<td class="n ' + sgn(r.r1) + '">' + ret(r.r1) + '</td><td class="n ' + sgn(r.r2) + '">' + ret(r.r2) + vsIdx(r) + '</td>' +
        '<td class="n">' + (r.off_hi2 == null ? '–' : r.off_hi2 < 0.5 ? '<span class="up">at high</span>' : '−' + r.off_hi2.toFixed(0) + '%') + '</td>' +
        '<td class="n">' + (r.dd2 == null ? '–' : r.dd2 < 0.5 ? 'none' : '<span class="' + (r.dd2 > 35 ? 'dn' : '') + '">−' + r.dd2.toFixed(0) + '%</span>') + '</td>' +
        '<td class="n">' + (r.dy ? r.dy.toFixed(1) + '%' : '–') + '</td>' +
        '<td class="n">' + (r.type === 'ETF' ? (r.pe ? r.pe.toFixed(0) : '–') : '<span class="tag ' + pe[0] + '">' + pe[1] + '</span>' + (r.sector_pe ? '<small>sector ' + r.sector_pe.toFixed(0) + '</small>' : '')) + '</td>' +
        (isF ? '<td class="n">' + (r.fee == null ? '–' : feeTxt(r.fee)) + '</td>' :
        '<td class="n ' + (r.eg == null ? '' : sgn(r.eg)) + '">' + (r.eg == null ? '–' : pct(r.eg * 100)) + '</td>' +
        '<td class="n ' + (r.pm != null && r.pm < 0 ? 'dn' : '') + '">' + (r.pm == null ? '–' : pct(r.pm * 100).replace('+', '')) + '</td>') +
        '<td class="c">' + sig2(r) + '</td></tr>';
    }
    a.forEach(function (r) { h += tr(r); });
    return h + '</tbody></table></div></article>';
  }

  var FLAG = {
    'VUSA.L': '<svg viewBox="0 0 28 28"><rect width="28" height="28" fill="#b22234"/><path d="M0 3.2h28M0 9.6h28M0 16h28M0 22.4h28" stroke="#fff" stroke-width="2.1"/><rect width="14" height="14" fill="#3c3b6e"/><g fill="#fff"><circle cx="4" cy="4" r=".9"/><circle cx="10" cy="4" r=".9"/><circle cx="7" cy="7" r=".9"/><circle cx="4" cy="10" r=".9"/><circle cx="10" cy="10" r=".9"/></g></svg>',
    'ISF.L': '<svg viewBox="0 0 60 60"><rect width="60" height="60" fill="#012169"/><path d="M0 0L60 60M60 0L0 60" stroke="#fff" stroke-width="12"/><path d="M0 0L60 60M60 0L0 60" stroke="#c8102e" stroke-width="4"/><path d="M30 0v60M0 30h60" stroke="#fff" stroke-width="18"/><path d="M30 0v60M0 30h60" stroke="#c8102e" stroke-width="10"/></svg>',
    'VWRL.L': '<svg viewBox="0 0 28 28"><rect width="28" height="28" fill="#0d9488"/><g fill="none" stroke="#fff" stroke-width="1.5"><circle cx="14" cy="14" r="8.5"/><ellipse cx="14" cy="14" rx="3.6" ry="8.5"/><path d="M5.5 14h17M7 9.8h14M7 18.2h14"/></g></svg>'
  };
  function renderYards() {
    $('yards').innerHTML = '<div class="ys-l"><span>Index funds · 2 years in £</span><span class="ys-u" title="Prices are refreshed once each weekday evening, after the US market closes. They do not change during the day.">Prices as of ' + updatedTxt() + '</span></div>' + ['VUSA.L', 'ISF.L', 'VWRL.L'].map(function (s) {
      var r = BY[s]; if (!r) return '';
      return '<button type="button" class="ys ys-' + s.slice(0, 4).toLowerCase() + '" data-open="' + s + '"><span class="ys-f" aria-hidden="true">' + FLAG[s] + '</span><span class="ys-txt"><span class="ys-n">' + yardName(s).replace(' fund', '<span class="ys-fw"> fund</span>') + ' <small>' + s.replace(/\.L$/, '') + '</small></span><small class="ys-m">£1,000 → ' + k1(r.r2) + (r.fee != null ? ' · ' + feeTxt(r.fee) + ' fee' : '') + '</small></span><b class="' + sgn(r.r2) + '">' + pct(r.r2) + '</b></button>';
    }).join('');
  }

  function renderFlt() {
    var n = IX.tickers.filter(function (r) { return (st.mkt === 'all' || r.market === st.mkt) && passF(r); }).length;
    $('flt').innerHTML = Object.keys(FILTERS).map(function (k) {
      var on = st.flt.indexOf(k) >= 0;
      return '<button type="button" data-f="' + k + '" aria-pressed="' + on + '" class="' + (on ? 'on' : '') + '">' + (on ? '✓ ' : '') + FILTERS[k][0] + '</button>';
    }).join('') + (st.flt.length ? '<span class="flt-n">' + n + (n === 1 ? ' match' : ' matches') + ' · <button type="button" class="flt-x" data-fclear>Clear</button></span>' : '');
  }
  try { localStorage.removeItem('stockExplainer.prefs'); } catch (e) {}   /* settings are no longer saved; clear any old copy */
  function renderGrid() {
    var gs = (getWl().length ? ['★ Watchlist'] : []).concat(GROUPS);
    var html = gs.map(function (g) { return g === st.open ? full(g) : card(g); }).join('');
    $('grid').removeAttribute('aria-busy');
    $('grid').innerHTML = html || '<div class="empty"><p>No shares match ' + (st.flt.length > 1 ? 'all these filters' : 'this filter') + '.</p><button type="button" class="btn" data-fclear>Clear filters</button></div>';
    renderFlt();
  }

  function load(s) {
    if (CACHE[s]) return Promise.resolve(CACHE[s]);
    return fetch('data/t/' + encodeURIComponent(s) + '.json').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { CACHE[s] = d; return d; });
  }

  /* ---------- generic line chart with hover ----------
     opts.base: draw a reference line at this value (1 for growth multiples)
     A log scale is used automatically when the values span more than 4x. */
  function chart(el, dates, lines, fmt, axisFmt, opts) {
    opts = opts || {};
    var W = Math.max(280, el.clientWidth - 16), H = W < 520 ? 210 : 260, pl = 6, pr = 58, pt = 10, pb = 24;
    var all = []; lines.forEach(function (l) { l.vals.forEach(function (v) { if (v != null && v > 0) all.push(v); }); });
    if (opts.base) all.push(opts.base);
    var rlo = Math.min.apply(null, all), rhi = Math.max.apply(null, all), log = rlo > 0 && rhi / rlo > 4;
    var T = log ? function (v) { return Math.log10(v); } : function (v) { return v; };
    var lo = T(rlo), hi = T(rhi), pad = (hi - lo) * 0.06 || 1; lo -= pad; hi += pad;
    var n = dates.length;
    var X = function (k) { return pl + k / Math.max(1, n - 1) * (W - pl - pr); };
    var Y = function (v) { return pt + (1 - (T(v) - lo) / (hi - lo)) * (H - pt - pb); };
    var ticks = [], step = null;
    if (log) {
      var sets = [[1], [1, 2, 5], [1, 1.5, 2, 3, 5, 7]], cand = sets.map(function (set) {
        var out = [];
        for (var e = Math.floor(lo) - 1; e <= Math.ceil(hi); e++) set.forEach(function (m) { var v = m * Math.pow(10, e); if (T(v) >= lo && T(v) <= hi) out.push(v); });
        return out;
      });
      ticks = cand.filter(function (c) { return c.length >= 3 && c.length <= 7; })[0] || (cand[0].length > 7 ? cand[0] : cand[2]);
      if (ticks.length > 7) { var keep = [], every = Math.ceil(ticks.length / 6); for (var t2 = 0; t2 < ticks.length; t2 += every) keep.push(ticks[t2]); ticks = keep; }
    } else {
      var span = hi - lo; step = Math.pow(10, Math.floor(Math.log10(span / 4))); var ee = span / 4 / step;
      step *= ee >= 7.5 ? 10 : ee >= 3 ? 5 : ee >= 1.5 ? 2 : 1;
      for (var v0 = Math.ceil(lo / step) * step; v0 <= hi; v0 += step) ticks.push(+v0.toFixed(10));
    }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '">';
    ticks.forEach(function (v) {
      s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" class="gl' + (opts.base && Math.abs(v - opts.base) < 1e-9 ? ' z' : '') + '"/><text x="' + (W - pr + 6) + '" y="' + (Y(v) + 4) + '" class="yl">' + axisFmt(v, step) + '</text>';
    });
    if (opts.base && ticks.indexOf(opts.base) < 0) s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + Y(opts.base) + '" y2="' + Y(opts.base) + '" class="gl z"/>';
    var years = (new Date(dates[n - 1]) - new Date(dates[0])) / 3.156e10, lastX = -1e9, minGap = 46;
    for (var k = 1; k < n; k++) {
      var yr = years > 2.5, key = yr ? dates[k].slice(0, 4) : dates[k].slice(0, 7), pk = yr ? dates[k - 1].slice(0, 4) : dates[k - 1].slice(0, 7);
      if (key === pk) continue;
      if (yr && years > 12 && +key % (years > 30 ? 10 : 5)) continue;
      if (yr && years > 5 && years <= 12 && +key % 2) continue;
      var x = X(k); if (x - lastX < minGap || x > W - pr - 14) continue;
      var dd = new Date(dates[k] + 'T12:00:00Z');
      var lab = yr ? key : dd.toLocaleDateString('en-GB', { month: 'short' }) + (dd.getUTCMonth() === 0 ? ' ' + dd.getUTCFullYear() : '');
      s += '<text x="' + x + '" y="' + (H - 6) + '" class="xl">' + lab + '</text>'; lastX = x;
    }
    lines.forEach(function (l) {
      var d = '', on = false;
      l.vals.forEach(function (v, k) { if (v == null || v <= 0) { on = false; return; } d += (on ? 'L' : 'M') + X(k).toFixed(1) + ' ' + Y(v).toFixed(1); on = true; });
      s += '<path d="' + d + '" fill="none" stroke="' + l.color + '" stroke-width="' + (l.w || 2) + '"' + (l.dash ? ' stroke-dasharray="' + l.dash + '"' : '') + ' stroke-linejoin="round"/>';
    });
    s += '<line class="hx" y1="' + pt + '" y2="' + (H - pb) + '" x1="-9" x2="-9"/></svg><div class="tip" hidden></div>' + (log ? '<span class="logn">log scale</span>' : '');
    el.innerHTML = s;
    var svg = el.querySelector('svg'), tip = el.querySelector('.tip'), hx = el.querySelector('.hx');
    function mv(ev) {
      var r = svg.getBoundingClientRect(), x = (ev.touches ? ev.touches[0].clientX : ev.clientX) - r.left;
      var k = Math.max(0, Math.min(n - 1, Math.round((x - pl) / (W - pl - pr) * (n - 1))));
      hx.setAttribute('x1', X(k)); hx.setAttribute('x2', X(k));
      tip.hidden = false;
      tip.innerHTML = '<b>' + fdate(dates[k]) + '</b>' + lines.map(function (l) { return l.vals[k] == null ? '' : '<div><i style="background:' + l.color + '"></i>' + esc(l.name) + ' <span>' + fmt(l.vals[k]) + '</span></div>'; }).join('');
      var tx = X(k) + 12; if (tx + 190 > W) tx = X(k) - 200; tip.style.left = Math.max(0, tx) + 'px';
    }
    svg.addEventListener('mousemove', mv); svg.addEventListener('touchstart', mv, { passive: true }); svg.addEventListener('touchmove', mv, { passive: true });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; hx.setAttribute('x1', -9); hx.setAttribute('x2', -9); });
  }
  function growthPct(m) { return pct((m - 1) * 100); }
  function growthAxis(m) {
    if (m >= 2) return '×' + (m >= 10 ? Math.round(m).toLocaleString('en-GB') : +m.toFixed(1));
    return pct((m - 1) * 100);
  }

  /* ---------- detail drawer ---------- */
  function sma(c, n, i) { if (i + 1 < n) return null; var s = 0; for (var k = i - n + 1; k <= i; k++) s += c[k]; return s / n; }
  function rsi(c) {
    var n = 14, g = 0, l = 0, i; if (c.length <= n) return null;
    for (i = 1; i <= n; i++) { var d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    for (i = n + 1; i < c.length; i++) { var e = c[i] - c[i - 1]; g = (g * (n - 1) + Math.max(e, 0)) / n; l = (l * (n - 1) + Math.max(-e, 0)) / n; }
    return l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }

  function openDetail(s) {
    if (!BY[s]) return;
    clearTimeout(st.closeT); $('drawer').classList.remove('closing', 'wide');
    st.dr = s; st.drRange = '1Y'; st.cmpOpen = false; renderTray();
    $('drawer').hidden = false; document.body.classList.add('noscroll');
    $('drBody').innerHTML = '<div class="ld">Loading…</div>';
    saveHash();
    load(s).then(function (d) { if (st.dr === s) renderDetail(d); }).catch(function () { $('drBody').innerHTML = '<div class="ld">Could not load ' + esc(s) + '.</div>'; });
  }
  function closeDrawer() {
    st.dr = null; st.cmpOpen = false; renderTray(); saveHash();
    var dw = $('drawer'); if (dw.hidden) return;
    dw.classList.add('closing');
    clearTimeout(st.closeT); st.closeT = setTimeout(function () { dw.hidden = true; dw.classList.remove('closing', 'wide'); document.body.classList.remove('noscroll'); }, 180);
  }

  function renderDetail(d) {
    var r = BY[d.s], c = d.c, inWl = getWl().indexOf(d.s) >= 0, sc = r.score;
    var rs = rsi(c), tr = trendTone(r.trend), rk = riskTone(r.vol), pe = peTone(r), y = yTone(r.dy);
    var rsT = rs == null ? ['neu', '–'] : rs >= 70 ? ['cau', 'Overbought'] : rs <= 30 ? ['cau', 'Oversold'] : ['neu', 'Normal'];
    var hiT = r.off_hi <= 5 ? 'pos' : r.off_hi >= 25 ? 'cau' : 'neu';
    var tiles = [
      ['1 year', pct(r.r1), sgn(r.r1), 'in £, with dividends'],
      ['2 years', pct(r.r2), sgn(r.r2), 'in £, with dividends'],
      ['Max, per year', pct(r.cagr, 1), sgn(r.cagr), (r.since ? 'since ' + r.since : '') + (r.cur === 'USD' ? ', in $' : '')],
      ['Trend', tr[1], 'tag ' + tr[0], 'vs 200-day average'],
      ['RSI', rs == null ? '–' : rs.toFixed(0), '', '<span class="tag ' + rsT[0] + '">' + rsT[1] + '</span>'],
      ['Below 1-year high', r.off_hi < 0.5 ? 'At high' : '−' + r.off_hi.toFixed(0) + '%', '', '<span class="tag ' + hiT + '">' + (hiT === 'pos' ? 'Near high' : hiT === 'cau' ? 'Far below' : 'Mid-range') + '</span>'],
      r.type === 'ETF' ? ['Yearly fee', r.fee == null ? '–' : feeTxt(r.fee), '', r.fee == null ? '' : '£' + (r.fee * 10).toFixed(2) + ' per £1,000'] : ['P/E', pe[1], 'tag ' + pe[0], r.sector_pe ? 'sector ' + r.sector_pe.toFixed(0) : ''],
      ['Yield', y[1], y[0] === 'cau' ? 'cau-t' : '', 'a year'],
      ['Risk', rk[1], 'tag ' + rk[0], r.vol != null ? r.vol.toFixed(0) + '% swings' : '']
    ];
    var h = '<div class="dr-head"><div><div class="dr-tk">' + esc(d.s) + ' · ' + (d.market === 'UK' ? 'London' : 'US') + (d.sector ? ' · ' + esc(d.sector) : d.type === 'ETF' ? ' · Fund' : '') + '</div><h2 id="drName">' + esc(d.name) + '</h2></div><button type="button" class="dr-x" data-close aria-label="Close">×</button></div>';
    h += '<div class="dr-px"><span class="px-v">' + money(r.price, r.cur) + '</span><span class="' + sgn(r.d1) + '">' + pct(r.d1, 2) + ' today</span><span class="px-d">close ' + fdate(d.d[d.d.length - 1]) + '</span></div>';
    h += '<div class="dr-act"><button type="button" class="btn' + (inWl ? ' on' : '') + '" id="drWl">' + (inWl ? '★ Watching' : '☆ Watch') + '</button><button type="button" class="btn' + (st.cmp.indexOf(d.s) >= 0 ? ' on' : '') + '" id="drCmp">' + (st.cmp.indexOf(d.s) >= 0 ? '✓ In comparison' : '+ Compare') + '</button></div>';
    h += alertBox(r) + summary(r, d) + whatIf(r) + worstFall(r) + divBox(d) + keyFacts(r);
    h += '<div class="dr-sig"><div class="dr-sig-h"><span>Signal</span><span class="sig big ' + sc.tone + '">' + sc.label + '</span><small>' + (sc.pts > 0 ? '+' : sc.pts < 0 ? '−' : '') + Math.abs(sc.pts) + ' from ' + sc.checks.length + ' checks</small></div>' + ['Business', 'Price', 'Track record'].map(function (g) {
      var cs2 = sc.checks.filter(function (c) { return c.g === g; });
      return cs2.length ? '<h4>' + g + '</h4><ul>' + cs2.map(function (c) {
        return '<li class="' + (c.v > 0 ? 'ok' : c.v < 0 ? 'no' : 'mid') + '"><i>' + (c.v > 0 ? '✓' : c.v < 0 ? '✗' : '–') + '</i>' + esc(c.t) + '</li>';
      }).join('') + '</ul>' : '';
    }).join('') + '<p>Based only on past prices and figures. Not a recommendation to buy or sell.</p></div>';
    h += '<div class="dr-ch"><div class="seg" id="drRange">' + ['1Y', '2Y', '5Y', 'Max'].map(function (x) { return '<button type="button" data-r="' + x + '" class="' + (st.drRange === x ? 'on' : '') + '">' + x + '</button>'; }).join('') + '</div><div class="legend" id="drLeg"></div></div><div id="drChart" class="chart"></div>';
    h += '<div class="tiles">' + tiles.map(function (t) {
      var isTag = t[2].indexOf('tag') === 0;
      return '<div class="tile"><span class="tl">' + t[0] + '</span><span class="tv ' + (isTag ? '' : t[2]) + '">' + (isTag ? '<span class="' + t[2] + ' big">' + t[1] + '</span>' : t[1]) + '</span>' + (t[3] ? '<span class="ts">' + t[3] + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    h += '<p class="dr-note">Returns include dividends. Educational information, not a recommendation.</p>';
    $('drBody').innerHTML = h;
    drawDetail(d);
  }

  function whatIf(r) {
    var y = BY[yardstick(r)], rows = [[r, short(r.name)]];
    if (y && y.s !== r.s) rows.push([y, yardName(y.s)]);
    var h = '<div class="dr-box"><h3>£1,000 invested 2 years ago</h3>', max = 0;
    rows.forEach(function (x) { if (x[0].r2 != null) max = Math.max(max, 1 + x[0].r2 / 100); });
    rows.forEach(function (x, i) {
      var v = x[0].r2; if (v == null) return;
      var w = Math.max(4, (1 + v / 100) / max * 100);
      h += '<div class="wi"><span class="wi-n">' + esc(x[1]) + '</span><span class="wi-bar"><i class="' + (i ? 'y' : v >= 0 ? 'up' : 'dn') + '" style="width:' + w.toFixed(1) + '%"></i></span><b class="' + sgn(v) + '">' + k1(v) + '</b></div>';
    });
    return h + '<p class="dr-fine">In pounds, dividends reinvested. Past returns do not predict future ones.</p></div>';
  }
  function summary(r, d) {
    var y = BY[yardstick(r)], nm = short(r.name), out = [];
    if (y && y.s !== r.s && r.r2 != null && y.r2 != null) {
      var gap = r.r2 - y.r2, yn = 'the ' + yardName(y.s);
      var s1 = nm + (Math.abs(gap) < 3 ? ' roughly matched ' : gap > 0 ? ' beat ' : ' trailed ') + yn + ' over 2 years (' + pct(r.r2) + ' vs ' + pct(y.r2) + ', in £)';
      if (r.dd2 != null && y.dd2 != null) {
        var dg = r.dd2 - y.dd2;
        s1 += Math.abs(dg) < 4 ? ', with a similar worst fall' : (gap > 0) === (dg > 0) ? ', but fell ' + (dg > 0 ? 'harder' : 'less') + ' at its worst (−' + r.dd2.toFixed(0) + '% vs −' + y.dd2.toFixed(0) + '%)' : ' and fell ' + (dg > 0 ? 'harder' : 'less') + ' at its worst (−' + r.dd2.toFixed(0) + '% vs −' + y.dd2.toFixed(0) + '%)';
      }
      out.push(s1 + '.');
    } else if (r.r2 != null) {
      out.push(nm + ' returned ' + pct(r.r2) + ' over 2 years in £' + (r.dd2 != null ? ', with a worst fall of −' + r.dd2.toFixed(0) + '%' : '') + '.');
    }
    if (r.type === 'ETF') {
      out.push('It spreads your money over many companies' + (r.fee != null ? ' for a yearly fee of ' + feeTxt(r.fee) : '') + '.');
    } else {
      var b = r.score.checks.filter(function (c) { return c.g === 'Business'; }).reduce(function (a, c) { return a + c.v; }, 0), parts = [];
      parts.push('The business checks are ' + (b >= 2 ? 'strong' : b <= -2 ? 'weak' : 'mixed') + (r.eg != null && Math.abs(r.eg) >= 0.05 ? ', with profits ' + (r.eg > 0 ? 'growing' : 'shrinking') : ''));
      if (!r.pe || r.pe <= 0) parts.push('it is not making a profit at the moment');
      else if (r.sector_pe) { var k = r.pe / r.sector_pe; parts.push('the price looks ' + (k < 0.8 ? 'cheap' : k > 1.25 ? 'expensive' : 'about average') + ' next to its sector (P/E ' + r.pe.toFixed(0) + ' vs ' + r.sector_pe.toFixed(0) + ')'); }
      out.push(parts.join('; ') + '.');
      var now = new Date().getFullYear();
      if (d.dv_cut && d.dv_cut >= now - 3) out.push('It paid a smaller dividend in ' + d.dv_cut + ' than the year before.');
      else if (d.dv_grow >= 10) out.push('It has raised or held its dividend for ' + d.dv_grow + ' years in a row.');
    }
    return out.length ? '<div class="dr-box dr-sum"><h3>In short</h3><p>' + esc(out.join(' ')) + '</p><p class="dr-fine">Describes the past only. Not a forecast or a recommendation.</p></div>' : '';
  }
  function worstFall(r) {
    if (r.dd2 == null) return '';
    var y = BY[yardstick(r)], rows = [[r, short(r.name)]];
    if (y && y.s !== r.s && y.dd2 != null) rows.push([y, yardName(y.s)]);
    var max = Math.max.apply(null, rows.map(function (x) { return x[0].dd2; })) || 1;
    var h = '<div class="dr-box"><h3>Worst fall in the last 2 years</h3>';
    rows.forEach(function (x, i) {
      var v = x[0].dd2;
      h += '<div class="wi"><span class="wi-n">' + esc(x[1]) + '</span><span class="wi-bar"><i class="' + (i ? 'y' : 'dn') + '" style="width:' + Math.max(2, v / max * 100).toFixed(1) + '%"></i></span><b>' + (v < 0.5 ? 'none' : '−' + v.toFixed(0) + '%') + '</b></div>';
    });
    if (r.dd2 >= 0.5) h += '<p class="dr-fine">From its high in ' + month(r.dd2p) + ' to its low in ' + month(r.dd2t) + '. ' + (r.dd2r <= 0 ? 'It has since climbed back above that high.' : 'It is still ' + r.dd2r.toFixed(0) + '% below that high.') + ' This is the drop you would have had to sit through.</p>';
    return h + '</div>';
  }
  function divBox(d) {
    if (!d.dv || !d.dv_paid) return '';
    var r = BY[d.s], v = d.dv, max = Math.max.apply(null, v.map(function (x) { return x[1]; })) || 1, last = v[v.length - 1][0];
    var h = '<div class="dr-box"><h3>Dividend record</h3><div class="kd">';
    h += '<div><span>Paid every year</span><b>' + d.dv_paid + (d.dv_paid === 1 ? ' year' : ' years') + '</b><small>' + (d.dv_paid >= last - d.dv_since + 1 ? 'since at least ' + d.dv_since : 'since ' + (last - d.dv_paid + 1)) + '</small></div>';
    h += '<div><span>Raised or held</span><b>' + (d.dv_grow ? d.dv_grow + (d.dv_grow === 1 ? ' year' : ' years in a row') : 'Not last year') + '</b><small>' + (d.dv_cut ? 'last drop: ' + d.dv_cut : 'no drop in 10 years') + '</small></div></div>';
    h += '<div class="dv">' + v.map(function (x, i) {
      var prev = i ? v[i - 1][1] : null, cut = prev > 0 && x[1] < prev * 0.85;
      return '<div class="dv-c" title="' + x[0] + (!x[1] ? ': nothing paid' : '') + (x[1] && prev > 0 ? ': ' + pct((x[1] / prev - 1) * 100) + ' on the year before' : '') + '"><span class="dv-b"><i class="' + (cut || !x[1] ? 'cut' : '') + '" style="height:' + Math.max(4, x[1] / max * 100).toFixed(1) + '%"></i></span><small>' + String(x[0]).slice(2) + '</small></div>';
    }).join('') + '</div>';
    return h + '<p class="dr-fine">Total paid per share each calendar year; amber marks a year more than 15% below the one before. A one-off special dividend can make the next year look like a drop.</p></div>';
  }
  function keyFacts(r) {
    if (r.type === 'ETF') {
      if (r.fee == null) return '';
      return '<div class="dr-box"><h3>Yearly fee</h3><div class="kd"><div><span>Ongoing charge</span><b>' + feeTxt(r.fee) + ' a year</b><small>about £' + (r.fee * 10).toFixed(2) + ' on every £1,000</small></div><div><span>On £10,000</span><b>about £' + Math.round(r.fee * 100) + ' a year</b><small>more as the fund grows</small></div></div><p class="dr-fine">Taken from the fund’s value, so it is already in the returns shown. Similar funds with lower fees keep more of the return.</p></div>';
    }
    var h = '<div class="dr-box"><h3>Key dates</h3><div class="kd">';
    if (r.next_res) { var n = daysTo(r.next_res); h += '<div><span>Next results</span><b>' + fdate(r.next_res) + '</b><small>' + (n === 0 ? 'today' : 'in ' + n + ' days') + (r.res_est ? ' · estimated' : '') + '</small></div>'; }
    else h += '<div><span>Next results</span><b>Not announced</b></div>';
    if (r.exdiv) { var e = daysTo(r.exdiv); h += '<div><span>' + (e >= 0 ? 'Next' : 'Last') + ' ex-dividend</span><b>' + fdate(r.exdiv) + '</b><small>' + (e >= 0 ? 'own it before this date to get the dividend' : e > -400 ? Math.abs(e) + ' days ago' : '') + '</small></div>'; }
    else h += '<div><span>Ex-dividend</span><b>' + (r.dy ? 'Not announced' : 'No dividend') + '</b></div>';
    h += '</div></div>';
    if (r.an_mean && r.an_n) {
      var m = r.an_mean, word = m <= 1.5 ? 'Strong buy' : m <= 2.5 ? 'Buy' : m <= 3.5 ? 'Hold' : m <= 4.5 ? 'Sell' : 'Strong sell';
      h += '<div class="dr-box an"><h3>What analysts say <small>their opinion, not this page’s</small></h3><div class="an-top"><span class="an-w">' + word + '</span><small>average of ' + r.an_n + ' analysts (' + m.toFixed(1) + ' on a 1–5 scale, 1 = strong buy)</small></div>';
      if (r.tgt) {
        var up = (r.tgt / r.price - 1) * 100;
        h += '<p class="an-t">Average 12-month target <b>' + money(r.tgt, r.cur) + '</b>, <span class="' + sgn(up) + '">' + Math.abs(up).toFixed(0) + '% ' + (up >= 0 ? 'above' : 'below') + '</span> today’s price.</p>';
        if (r.tgt_lo && r.tgt_hi && r.tgt_hi > r.tgt_lo) {
          var lo = Math.min(r.tgt_lo, r.price), hi = Math.max(r.tgt_hi, r.price), P = function (v) { return ((v - lo) / (hi - lo) * 100).toFixed(1) + '%'; };
          h += '<div class="an-bar"><span class="an-rng" style="left:' + P(r.tgt_lo) + ';right:calc(100% - ' + P(r.tgt_hi) + ')"></span><i class="an-now" style="left:' + P(r.price) + '" title="Today"></i><i class="an-avg" style="left:' + P(r.tgt) + '" title="Average target"></i></div>' +
            '<div class="an-lab"><span>Lowest ' + money(r.tgt_lo, r.cur) + '</span><span><i class="an-now"></i>today <i class="an-avg"></i>average</span><span>Highest ' + money(r.tgt_hi, r.cur) + '</span></div>';
        }
      }
      h += '<p class="dr-fine">Analyst targets are often wrong, and many analysts work for banks with their own interests.</p></div>';
    }
    return h;
  }

  function drawDetail(d) {
    var el = $('drChart'), cur = d.cur, f = function (v, step) { var dec = step ? Math.max(0, Math.min(3, -Math.floor(Math.log10(step) + 1e-9))) : (Number.isInteger(+v.toFixed(6)) ? 0 : v >= 1 ? 1 : v >= 0.1 ? 2 : 3); return cs(cur) + v.toLocaleString('en-GB', { minimumFractionDigits: dec, maximumFractionDigits: dec }); };
    if (st.drRange === '1Y' || st.drRange === '2Y') {
      var n = d.c.length, from = Math.max(0, n - (st.drRange === '1Y' ? 252 : 504)), p = [], a50 = [], a200 = [];
      for (var i = from; i < n; i++) { p.push(d.c[i]); a50.push(sma(d.c, 50, i)); a200.push(sma(d.c, 200, i)); }
      $('drLeg').innerHTML = '<span><i style="background:#0f2350"></i>Price</span><span><i style="background:#3b82f6"></i>50-day</span><span><i style="background:#f59e0b"></i>200-day</span>';
      chart(el, d.d.slice(from), [{ vals: a200, color: '#f59e0b', name: '200-day', w: 1.6 }, { vals: a50, color: '#3b82f6', name: '50-day', w: 1.4, dash: '5 3' }, { vals: p, color: '#0f2350', name: 'Price' }], function (v) { return money(v, cur); }, f);
    } else {
      var wd = d.wd, wc = d.wc, start = 0;
      if (st.drRange === '5Y') { var e = new Date(wd[wd.length - 1] + 'T12:00:00Z'); e.setUTCFullYear(e.getUTCFullYear() - 5); var s5 = e.toISOString().slice(0, 10); while (start < wd.length - 1 && wd[start] < s5) start++; }
      $('drLeg').innerHTML = '<span><i style="background:#0f2350"></i>Price, adjusted for dividends</span>';
      chart(el, wd.slice(start), [{ vals: wc.slice(start), color: '#0f2350', name: 'Price' }], function (v) { return money(v, cur); }, f);
    }
  }

  /* ---------- side-by-side comparison ---------- */
  var CMP_COL = ['#4f46e5', '#ea580c', '#0891b2'], FX = null;
  st.cmp = []; st.cmpRange = '2Y';
  function toggleCmp(s) {
    var i = st.cmp.indexOf(s);
    if (i >= 0) st.cmp.splice(i, 1);
    else if (st.cmp.length >= 3) { flash('Compare up to 3 at a time'); return; }
    else st.cmp.push(s);
    renderTray();
  }
  function renderTray() {
    var t = $('tray');
    var show = st.cmp.length && !st.cmpOpen;
    t.hidden = !show; document.body.classList.toggle('has-tray', !!show);
    if (!show) return;
    t.innerHTML = '<div class="tr-l">' + st.cmp.map(function (s, i) {
      return '<span class="tr-c" style="--c:' + CMP_COL[i] + '"><i></i>' + esc(short(BY[s].name)) + '<button type="button" data-untray="' + esc(s) + '" aria-label="Remove ' + esc(short(BY[s].name)) + '">×</button></span>';
    }).join('') + '</div>' + (st.cmp.length < 2 ? '<span class="tr-h">Add another share to compare</span>' : '<button type="button" class="tr-go" data-cmpopen>Compare ' + st.cmp.length + ' →</button>');
  }
  function gbp(dates, vals, cur) {
    if (cur !== 'USD' || !FX) return vals;
    var k = 0;
    return dates.map(function (d, i) { while (k + 1 < FX.d.length && FX.d[k + 1] <= d) k++; return FX.d[k] <= d ? vals[i] / FX.c[k] : null; });
  }
  function openCompare() {
    clearTimeout(st.closeT); $('drawer').classList.remove('closing');
    st.cmpOpen = true; st.dr = null; renderTray();
    $('drawer').hidden = false; $('drawer').classList.add('wide'); document.body.classList.add('noscroll');
    $('drBody').innerHTML = '<div class="ld">Loading…</div>';
    var list = cmpList();
    Promise.all(list.map(load).concat([FX ? FX : fetch('data/fx.json').then(function (r) { return r.json(); }).then(function (f) { FX = f; return f; })]))
      .then(function () { if (st.cmpOpen) renderCompare(); })
      .catch(function () { $('drBody').innerHTML = '<div class="ld">Could not load the comparison.</div>'; });
  }
  function cmpList() {
    var y = yardstick(BY[st.cmp[0]]), a = st.cmp.slice();
    if (a.indexOf(y) < 0 && BY[y]) a.push(y);
    return a;
  }
  function cmpSeries(s) {
    var d = CACHE[s], g = gbp(d.wd, d.wc, d.cur), od = [], oc = [];
    d.wd.forEach(function (x, i) { if (g[i] != null) { od.push(x); oc.push(g[i]); } });
    return { d: od, c: oc };
  }
  function renderCompare() {
    var list = cmpList(), yard = list.length > st.cmp.length ? list[list.length - 1] : null;
    var ser = list.map(cmpSeries), end = ser[0].d[ser[0].d.length - 1];
    var start = ser.reduce(function (m, x) { return x.d[0] > m ? x.d[0] : m; }, '0000');
    if (st.cmpRange !== 'Max') { var e = new Date(end + 'T12:00:00Z'); e.setUTCFullYear(e.getUTCFullYear() - (+st.cmpRange[0])); var s0 = e.toISOString().slice(0, 10); if (s0 > start) start = s0; }
    var base = ser[0].d.filter(function (x) { return x >= start; });
    var lines = ser.map(function (x, i) {
      var k = 0, vals = base.map(function (d) { while (k + 1 < x.d.length && x.d[k + 1] <= d) k++; return x.d[k] <= d ? x.c[k] : null; });
      var b = vals[0]; vals = vals.map(function (v) { return v == null || !b ? null : v / b * 1000; });
      var s = list[i], isY = s === yard;
      return { s: s, vals: vals, color: isY ? '#94a3b8' : CMP_COL[i], name: isY ? yardName(s) : short(BY[s].name), dash: isY ? '5 4' : null, w: isY ? 1.8 : 2.2 };
    });
    var h = '<div class="dr-head"><div><div class="dr-tk">Side by side · in £, dividends reinvested</div><h2 id="drName">£1,000 invested ' + (st.cmpRange === 'Max' ? 'since ' + fdate(base[0]) : st.cmpRange[0] + (st.cmpRange === '1Y' ? ' year' : ' years') + ' ago') + '</h2></div><div class="dr-hb"><button type="button" class="btn" data-cmplink>Copy link</button><button type="button" class="dr-x" data-close aria-label="Close">×</button></div></div>';
    h += '<div class="dr-ch"><div class="seg" id="cmpRange">' + ['1Y', '2Y', '5Y', 'Max'].map(function (x) { return '<button type="button" data-cr="' + x + '" class="' + (st.cmpRange === x ? 'on' : '') + '">' + x + '</button>'; }).join('') + '</div><div class="legend">' + lines.map(function (l) { return '<span><i style="background:' + l.color + '"></i>' + esc(l.name) + '</span>'; }).join('') + '</div></div><div id="cmpChart" class="chart"></div>';
    h += '<div class="tbl-wrap"><table class="tbl cmp-t"><thead><tr><th class="c-co">Share</th><th>£1,000 →</th><th>Worst fall 2Y</th><th>Yield</th><th>P/E or fee</th><th>Signal</th><th></th></tr></thead><tbody>' + lines.map(function (l) {
      var r = BY[l.s], v = l.vals[l.vals.length - 1], isY = l.s === yard, p = v == null ? null : v / 10 - 100;
      return '<tr' + (isY ? ' class="yard"' : '') + '><td class="c-co"><button type="button" class="co" data-open="' + esc(l.s) + '"><b><i class="cmp-dot" style="background:' + l.color + '"></i>' + esc(l.name) + '</b><span>' + esc(l.s.replace(/\.L$/, '')) + ' · ' + r.market + '</span></button></td>' +
        '<td class="n ' + sgn(p) + '"><b>' + (v == null ? '–' : '£' + Math.round(v).toLocaleString('en-GB')) + '</b></td>' +
        '<td class="n">' + (r.dd2 == null ? '–' : r.dd2 < 0.5 ? 'none' : '−' + r.dd2.toFixed(0) + '%') + '</td>' +
        '<td class="n">' + (r.dy ? r.dy.toFixed(1) + '%' : '–') + '</td>' +
        '<td class="n">' + (r.type === 'ETF' ? (r.fee == null ? '–' : feeTxt(r.fee) + ' fee') : r.pe ? r.pe.toFixed(0) + (r.sector_pe ? ' <small>sector ' + r.sector_pe.toFixed(0) + '</small>' : '') : 'no profit') + '</td>' +
        '<td class="c">' + (isY ? idxTag() : sig2(r)) + '</td>' +
        '<td class="c">' + (isY ? '' : '<button type="button" class="cmp-rm" data-cmprm="' + esc(l.s) + '" aria-label="Remove ' + esc(l.name) + '">×</button>') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
    h += '<p class="dr-note">' + (yard ? 'The dashed line is the index fund many people hold instead. ' : '') + 'Past returns do not predict future ones. Educational information, not a recommendation.</p>';
    $('drBody').innerHTML = h;
    saveHash();
    chart($('cmpChart'), base, lines, function (v) { return '£' + Math.round(v).toLocaleString('en-GB'); }, function (v) { return '£' + (v >= 10000 ? Math.round(v / 1000) + 'k' : Math.round(v).toLocaleString('en-GB')); }, { base: 1000 });
  }

  /* ---------- watchlist ---------- */
  /* Saved in this browser only: a list of tickers, each either "AAPL" or {s, lo, hi} when it has a price alert. */
  function wlRaw() { try { var a = JSON.parse(localStorage.getItem(WL_KEY)); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
  function wlKey(x) { return typeof x === 'string' ? x : x && x.s; }
  function wlSave(a) { try { localStorage.setItem(WL_KEY, JSON.stringify(a)); } catch (e) {} }
  function getWl() { return wlRaw().map(wlKey).filter(Boolean); }
  function toggleWl(s) { var a = wlRaw(), i = a.map(wlKey).indexOf(s); if (i >= 0) a.splice(i, 1); else a.push(s); wlSave(a); renderAlerts(); renderGrid(); }
  function getAl(s) { var x = wlRaw().filter(function (x) { return wlKey(x) === s; })[0]; return x && typeof x === 'object' ? { lo: x.lo, hi: x.hi } : {}; }
  function setAl(s, lo, hi) {
    wlSave(wlRaw().map(function (x) { var k = wlKey(x); if (k !== s) return x; var o = { s: k }; if (lo != null) o.lo = lo; if (hi != null) o.hi = hi; return lo == null && hi == null ? k : o; }));
    renderAlerts(); renderGrid();
  }
  function hit(r) { var a = getAl(r.s); return a.lo != null && r.price <= a.lo ? ['lo', a.lo] : a.hi != null && r.price >= a.hi ? ['hi', a.hi] : null; }
  function alTxt(r) { var a = getAl(r.s); return [a.lo != null ? 'below ' + money(a.lo, r.cur) : '', a.hi != null ? 'above ' + money(a.hi, r.cur) : ''].filter(Boolean).join(' or '); }
  function renderAlerts() {
    if (!IX) return;
    var hits = getWl().map(function (s) { return BY[s]; }).filter(function (r) { return r && hit(r); }), el = $('alerts');
    el.hidden = !hits.length;
    el.innerHTML = hits.map(function (r) {
      var h = hit(r);
      return '<div class="al-hit"><span class="al-ic" aria-hidden="true">🔔</span><p><b>' + esc(short(r.name)) + '</b> closed at ' + money(r.price, r.cur) + ', ' + (h[0] === 'lo' ? 'below' : 'above') + ' your ' + money(h[1], r.cur) + ' alert.</p>' +
        '<button type="button" class="btn" data-open="' + esc(r.s) + '">Open</button><button type="button" class="btn ghost" data-alrm="' + esc(r.s) + '">Remove alert</button></div>';
    }).join('');
  }
  function alertBox(r) {
    if (getWl().indexOf(r.s) < 0) return '<div class="dr-box al-box"><h3>Price alert</h3><p class="al-note">Watch this share to set a price alert.</p></div>';
    var a = getAl(r.s), h = hit(r), sym = cs(r.cur), v = function (x) { return x == null ? '' : +x.toFixed(x >= 100 ? 2 : 4); };
    var out = '<div class="dr-box al-box"><h3>Price alert <small>closing price, checked each weekday</small></h3>';
    if (h) out += '<p class="al-on hit">Triggered: closed at ' + money(r.price, r.cur) + ', ' + (h[0] === 'lo' ? 'below' : 'above') + ' ' + money(h[1], r.cur) + '.</p>';
    else if (a.lo != null || a.hi != null) out += '<p class="al-on">Set: alert me if it closes ' + alTxt(r) + '. Now ' + money(r.price, r.cur) + '.</p>';
    out += '<div class="al-f"><label><span>Falls below</span><span class="al-in"><i>' + sym + '</i><input id="alLo" type="number" inputmode="decimal" step="any" min="0" value="' + v(a.lo) + '" placeholder="' + v(r.price * 0.9) + '"></span></label>' +
      '<label><span>Rises above</span><span class="al-in"><i>' + sym + '</i><input id="alHi" type="number" inputmode="decimal" step="any" min="0" value="' + v(a.hi) + '" placeholder="' + v(r.price * 1.1) + '"></span></label></div>';
    out += '<div class="al-q"><button type="button" class="chip" data-alq="0.9">10% below now</button><button type="button" class="chip" data-alq="0.8">20% below</button><button type="button" class="chip" data-alq="1.1">10% above now</button><button type="button" class="chip" data-alq="1.2">20% above</button></div>';
    out += '<div class="al-a"><button type="button" class="btn on" id="alSave">Save alert</button>' + (a.lo != null || a.hi != null ? '<button type="button" class="btn" data-alrm="' + esc(r.s) + '">Remove</button>' : '') + '<span class="al-err" id="alErr"></span></div>';
    out += '<p class="al-note">There is no server, so nothing is emailed or sent anywhere. You will see it at the top of this page next time you open it.</p>';
    return out + '</div>';
  }
  function saveAlert() {
    var r = BY[st.dr], f = function (id) { var t = $(id).value.trim(); return t === '' ? null : +t; }, lo = f('alLo'), hi = f('alHi'), err = $('alErr');
    if ((lo != null && !(lo > 0)) || (hi != null && !(hi > 0))) { err.textContent = 'Enter a price above zero.'; return; }
    if (lo == null && hi == null) { err.textContent = 'Enter at least one level.'; return; }
    if (lo != null && lo >= r.price) { err.textContent = '"Falls below" must be under today\'s ' + money(r.price, r.cur) + '.'; return; }
    if (hi != null && hi <= r.price) { err.textContent = '"Rises above" must be over today\'s ' + money(r.price, r.cur) + '.'; return; }
    setAl(r.s, lo, hi); flash('Alert saved'); return true;
  }

  /* ---------- this week ---------- */
  function renderWeek() {
    var a = IX.tickers.filter(function (r) { return r.type !== 'ETF' && r.w1 != null && (st.mkt === 'all' || r.market === st.mkt); }), el = $('week');
    if (a.length < 8) { el.hidden = true; return; }
    a = a.slice().sort(function (x, y) { return y.w1 - x.w1; });
    var item = function (r) { return '<button type="button" class="wk-i" data-open="' + esc(r.s) + '"><span class="wk-n"><b>' + esc(short(r.name)) + '</b><small>' + esc(r.s.replace(/\.L$/, '')) + ' · ' + esc(r.group) + '</small></span><span class="wk-v ' + sgn(r.w1) + '">' + pct(r.w1, 1) + '</span></button>'; };
    var top = a[0], bot = a[a.length - 1], peek = function (r, up) { return '<span class="wk-p"><i class="' + (up ? 'up' : 'dn') + '">' + (up ? '▲' : '▼') + '</i>' + esc(short(r.name)) + ' <b class="' + sgn(r.w1) + '">' + pct(r.w1, 1) + '</b></span>'; };
    el.hidden = false;
    el.classList.toggle('open', !!st.wkOpen);
    el.innerHTML = '<button type="button" class="wk-h" data-wk aria-expanded="' + !!st.wkOpen + '"><span class="wk-t"><h2>This week</h2><small>Biggest price moves, last 5 trading days</small></span>' +
      '<span class="wk-peek">' + peek(top, true) + peek(bot, false) + '</span><span class="wk-chev" aria-hidden="true"></span></button>' +
      '<div class="wk-body"><p class="wk-note">Among ' + a.length + ' shares. Sharp moves usually follow news or results and say little about what comes next.</p><div class="wk-c"><div class="wk-col"><h3>Risers</h3>' + a.slice(0, 4).filter(function (r) { return r.w1 > 0; }).map(item).join('') + '</div>' +
      '<div class="wk-col"><h3>Fallers</h3>' + a.slice(-4).reverse().filter(function (r) { return r.w1 < 0; }).map(item).join('') + '</div></div></div>';
  }

  /* ---------- clock and market hours (normal hours, bank holidays not counted) ---------- */
  function tzNow(tz) {
    var p = {}; new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).forEach(function (x) { p[x.type] = x.value; });
    return { wd: p.weekday, m: +p.hour * 60 + +p.minute };
  }
  function dur(m) { return m >= 60 ? Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '') : m + 'm'; }
  function ukAt(mins) { return new Date(Date.now() + mins * 6e4).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }); }
  function mktState(tz, o, c) {
    var t = tzNow(tz), wk = t.wd !== 'Sat' && t.wd !== 'Sun';
    if (wk && t.m >= o && t.m < c) return [true, 'Open', 'closes ' + ukAt(c - t.m), dur(c - t.m) + ' left'];
    if (wk && t.m < o) return [false, 'Closed', 'opens ' + ukAt(o - t.m), 'in ' + dur(o - t.m)];
    return [false, 'Closed', '', ''];
  }
  function updatedTxt() { return new Date(IX.updated.replace('Z', ':00Z')).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) + ' UK time'; }
  function tickClock() {
    var now = new Date(), el = $('live'); if (!el) return;
    var time = now.toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    var date = now.toLocaleDateString('en-GB', { timeZone: 'Europe/London', weekday: 'short', day: 'numeric', month: 'short' });
    var seg = function (k, short, x) {
      return '<span class="lv-m' + (x[0] ? ' on' : '') + '" title="' + k + ': ' + x[1].toLowerCase() + (x[2] ? ', ' + x[2] + ' UK time (' + x[3] + ')' : '') + '. Normal hours; bank holidays not counted."><i></i><span class="lv-k">' + k + '</span><span class="lv-ks">' + short + '</span><span class="lv-st">' + x[1] + '</span>' + (x[2] ? '<span class="lv-s">' + x[2] + '</span>' : '') + '</span>';
    };
    el.innerHTML = '<span class="lv-c"><b>' + time + '</b><span class="lv-dt">' + date + '</span><span class="lv-z">UK</span></span>' +
      seg('London', 'LDN', mktState('Europe/London', 480, 990)) + seg('New York', 'NY', mktState('America/New_York', 570, 960));
  }

  /* ---------- search ---------- */
  var sug = [], si = -1;
  function match(q) {
    q = q.trim().toUpperCase(); if (!q) return [];
    return IX.tickers.map(function (t) {
      var base = t.s.replace(/\.L$/, ''), nm = t.name.toUpperCase(), sc = -1;
      if (t.s === q || base === q) sc = 0; else if (t.s.indexOf(q) === 0) sc = 1; else if (nm.indexOf(q) === 0) sc = 2; else if (nm.indexOf(' ' + q) >= 0) sc = 3; else if (nm.indexOf(q) >= 0) sc = 4;
      return { t: t, sc: sc };
    }).filter(function (x) { return x.sc >= 0; }).sort(function (a, b) { return a.sc - b.sc || (b.t.size || 0) - (a.t.size || 0); }).slice(0, 7).map(function (x) { return x.t; });
  }
  function showSug() {
    var q = $('q').value, box = $('sug'); sug = match(q); si = sug.length ? 0 : -1;
    if (!q.trim()) { box.hidden = true; return; }
    box.innerHTML = sug.length ? sug.map(function (t, i) {
      return '<button type="button" class="sug-i' + (i === si ? ' on' : '') + '" data-s="' + esc(t.s) + '"><b>' + esc(t.s.replace(/\.L$/, '')) + '</b><span>' + esc(short(t.name)) + '</span><em>' + t.market + '</em></button>';
    }).join('') : '<div class="sug-none">Not in the list yet</div>';
    box.hidden = false;
  }

  /* ---------- misc ---------- */
  function flash(msg) { var n = document.createElement('div'); n.className = 'toast'; n.textContent = msg; document.body.appendChild(n); setTimeout(function () { n.remove(); }, 2200); }
  function saveHash() { history.replaceState(null, '', st.dr ? '#' + st.dr : st.cmpOpen && st.cmp.length ? '#compare=' + st.cmp.join(',') : location.pathname + location.search); }
  function readHash() {
    var h = decodeURIComponent(location.hash.slice(1)).toUpperCase();
    if (h.indexOf('COMPARE=') === 0) {
      var list = h.slice(8).split(',').filter(function (s, i, a) { return BY[s] && a.indexOf(s) === i; }).slice(0, 3);
      if (list.length) { st.cmp = list; openCompare(); }
      return;
    }
    if (BY[h]) openDetail(h);
  }

  function init() {
    tickClock(); setInterval(tickClock, 1000);
    fetch('data/index.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (ix) {
      IX = ix; ix.tickers.forEach(function (t) {
        BY[t.s] = t;
        if (t.hi5) t.fromHi5 = Math.max(0, (1 - t.price / t.hi5) * 100);
        if (t.lo5) t.fromLo5 = Math.max(0, (t.price / t.lo5 - 1) * 100);
      });
      ix.tickers.forEach(function (t) { t.score = score(t); t.sc = t.score.pts; });
      $('updated').textContent = new Date(ix.updated.replace('Z', ':00Z')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      renderYards(); renderWeek(); renderAlerts(); renderGrid(); renderTray(); readHash();
    }).catch(function () { $('grid').innerHTML = '<p class="ld">Could not load data. Please try again later.</p>'; });

    $('cash').addEventListener('click', function (e) { var b = e.target.closest('[data-c]'); if (!b) return; st.cash = b.dataset.c === '1'; Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); }); renderGrid(); });
    $('mkt').addEventListener('click', function (e) { var b = e.target.closest('[data-m]'); if (!b) return; st.mkt = b.dataset.m; Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); }); renderWeek(); renderGrid(); });
    $('yards').addEventListener('click', function (e) { var o = e.target.closest('[data-open]'); if (o) openDetail(o.dataset.open); });
    $('week').addEventListener('click', function (e) { if (e.target.closest('[data-wk]')) { st.wkOpen = !st.wkOpen; renderWeek(); return; } var o = e.target.closest('[data-open]'); if (o) openDetail(o.dataset.open); });
    $('alerts').addEventListener('click', function (e) {
      var o = e.target.closest('[data-open]'); if (o) { openDetail(o.dataset.open); return; }
      var x = e.target.closest('[data-alrm]'); if (x) { setAl(x.dataset.alrm, null, null); flash('Alert removed'); if (st.dr === x.dataset.alrm && CACHE[st.dr]) renderDetail(CACHE[st.dr]); }
    });
    $('grid').addEventListener('click', function (e) {
      var o = e.target.closest('[data-open]'); if (o) { openDetail(o.dataset.open); return; }
      if (e.target.closest('[data-fclear]')) { st.flt = []; renderGrid(); return; }
      var x = e.target.closest('[data-expand]'); if (x) { st.open = x.dataset.expand; st.sort = st.csort[x.dataset.expand] || 'size'; st.dir = st.cdir[x.dataset.expand] || -1; renderGrid(); var c = $('grid').querySelector('.ind.open'); if (c) c.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
      if (e.target.closest('[data-collapse]')) { var g = st.open; st.open = null; renderGrid(); var k = $('grid').querySelector('[data-g="' + g.replace(/"/g, '') + '"]'); if (k) k.scrollIntoView({ block: 'nearest' }); return; }
      var cs = e.target.closest('[data-csort]'); if (cs) { var g = cs.dataset.g, nk = cs.dataset.csort; st.cdir[g] = (st.csort[g] || 'size') === nk ? -(st.cdir[g] || -1) : -1; st.csort[g] = nk; renderGrid(); return; }
      var so = e.target.closest('[data-sort]'); if (so) { var key = so.dataset.sort; if (st.sort === key) st.dir *= -1; else { st.sort = key; st.dir = key === 'name' ? 1 : -1; } renderGrid(); }
    });
    $('drawer').addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { closeDrawer(); return; }
      var r = e.target.closest('#drRange [data-r]'); if (r) { st.drRange = r.dataset.r; Array.prototype.forEach.call(r.parentNode.children, function (x) { x.classList.toggle('on', x === r); }); drawDetail(CACHE[st.dr]); return; }
      if (e.target.closest('#drWl')) { toggleWl(st.dr); renderDetailKeep(); return; }
      var q = e.target.closest('[data-alq]'); if (q) { var m = +q.dataset.alq, r0 = BY[st.dr], v = +(r0.price * m).toFixed(r0.price * m >= 100 ? 2 : 4); $(m < 1 ? 'alLo' : 'alHi').value = v; $('alErr').textContent = ''; return; }
      if (e.target.closest('#alSave')) { if (saveAlert()) renderDetailKeep(); return; }
      var rm = e.target.closest('[data-alrm]'); if (rm) { setAl(rm.dataset.alrm, null, null); flash('Alert removed'); renderDetailKeep(); return; }
      if (e.target.closest('#drCmp')) { toggleCmp(st.dr); renderDetailKeep(); return; }
      if (e.target.closest('[data-cmplink]')) {
        var url = location.href;
        if (navigator.clipboard) navigator.clipboard.writeText(url).then(function () { flash('Link copied'); }, function () { flash(url); });
        else flash(url);
        return;
      }
      var cr = e.target.closest('[data-cr]'); if (cr) { st.cmpRange = cr.dataset.cr; renderCompare(); return; }
      var rm = e.target.closest('[data-cmprm]'); if (rm) { toggleCmp(rm.dataset.cmprm); if (st.cmp.length) renderCompare(); else closeDrawer(); return; }
      var op = e.target.closest('[data-open]'); if (op) { openDetail(op.dataset.open); return; }
    });
    function renderDetailKeep() { var keep = st.drRange; renderDetail(CACHE[st.dr]); st.drRange = keep; }
    $('drawer').addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.target.id === 'alLo' || e.target.id === 'alHi')) { e.preventDefault(); if (saveAlert()) renderDetailKeep(); } });
    document.addEventListener('keydown', function (e) { if (e.key !== 'Escape') return; if (st.dr || st.cmpOpen) closeDrawer(); $('infoPop').hidden = true; });
    $('tray').addEventListener('click', function (e) {
      var u = e.target.closest('[data-untray]'); if (u) { toggleCmp(u.dataset.untray); if (st.dr && CACHE[st.dr]) renderDetailKeep(); return; }
      if (e.target.closest('[data-cmpopen]')) openCompare();
    });
    $('infoBtn').addEventListener('click', function (e) { e.stopPropagation(); var p = $('infoPop'); p.hidden = !p.hidden; this.setAttribute('aria-expanded', !p.hidden); });
    document.addEventListener('click', function (e) { var p = $('infoPop'); if (!p.hidden && !e.target.closest('#infoPop')) { p.hidden = true; $('infoBtn').setAttribute('aria-expanded', 'false'); } });
    $('infoPop').addEventListener('click', function (e) { if (e.target.closest('[data-rules]')) { e.preventDefault(); this.hidden = true; var f = document.querySelector('details.fine'); f.open = true; f.scrollIntoView({ behavior: 'smooth', block: 'center' }); } });
    $('flt').addEventListener('click', function (e) {
      var f = e.target.closest('[data-f]'), c = e.target.closest('[data-fclear]');
      if (c) st.flt = [];
      else if (f) { var i = st.flt.indexOf(f.dataset.f); if (i >= 0) st.flt.splice(i, 1); else st.flt.push(f.dataset.f); }
      else return;
      renderGrid();
    });

    var q = $('q');
    q.addEventListener('input', showSug); q.addEventListener('focus', showSug);
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!sug.length) return; si = (si + (e.key === 'ArrowDown' ? 1 : -1) + sug.length) % sug.length; Array.prototype.forEach.call($('sug').children, function (c, i) { c.classList.toggle('on', i === si); }); }
      else if (e.key === 'Escape') $('sug').hidden = true;
    });
    $('searchForm').addEventListener('submit', function (e) { e.preventDefault(); if (si >= 0 && sug[si]) { $('sug').hidden = true; q.value = ''; q.blur(); openDetail(sug[si].s); } });
    $('sug').addEventListener('mousedown', function (e) { var b = e.target.closest('[data-s]'); if (b) { e.preventDefault(); $('sug').hidden = true; q.value = ''; q.blur(); openDetail(b.dataset.s); } });
    document.addEventListener('click', function (e) { if (!e.target.closest('#searchForm')) $('sug').hidden = true; });
    var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (st.dr && CACHE[st.dr]) drawDetail(CACHE[st.dr]); }, 200); });
  }
  init();
})();
