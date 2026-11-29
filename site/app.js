/* Stock Explainer: industry tables, compare up to 4, and a detail drawer.
   data/index.json holds one row of ready-made stats per ticker (fast first load);
   data/t/<SYM>.json holds the price history, fetched only when a chart needs it.
   Colour rules match the "How the colours work" note on the page and build.py. */
(function () {
  'use strict';

  var TABS = ['All', 'Tech', 'Finance', 'Healthcare', 'Consumer', 'Energy & mining', 'Industrials', 'Media & telecom', 'Utilities & property', 'Index funds', '★ Watchlist'];
  var COLORS = ['#1f3d78', '#e0752d', '#16a34a', '#9333ea'];
  var WL_KEY = 'stockExplainer.watchlist', MAX_CMP = 4, PAGE = 10;

  var $ = function (id) { return document.getElementById(id); };
  var IX = null, BY = {}, CACHE = {};
  var st = { tab: 'All', mkt: 'all', sort: 'size', dir: -1, all: false, sel: [], cmpRange: 5, dr: null, drRange: '1Y', view: null };

  /* ---------- formatting ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function cs(cur) { return cur === 'GBP' ? '£' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : ''; }
  function money(v, cur) { var d = v >= 1000 ? 0 : v >= 1 ? 2 : 3; return cs(cur) + v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }); }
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
      .replace(/,?\s+(Inc\.?|Incorporated|Corporation|Corp\.?|plc|PLC|Public Limited Company|Limited|Ltd\.?|Holdings?|Group|Company|Co\.|N\.V\.|S\.A\.|S\.E\.|AG|SE|Class [A-C])(?![A-Za-z]).*$/i, '')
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

  /* ---------- table ---------- */
  var COLS = [
    { k: 'name', h: 'Company', cls: 'c-co' },
    { k: 'price', h: 'Price', cls: 'n' },
    { k: 'spark', h: '1 year', cls: 'c-sp', nosort: 1 },
    { k: 'r1', h: '1Y', cls: 'n', tip: 'Total return over 1 year, dividends included' },
    { k: 'r5', h: '5Y', cls: 'n', tip: 'Total return over 5 years, dividends included' },
    { k: 'cagr', h: 'Max /yr', cls: 'n', tip: 'Average yearly return since the first price on record' },
    { k: 'trend', h: 'Trend', cls: 'c', tip: 'Price against its 200-day average' },
    { k: 'pe', h: 'P/E', cls: 'c', tip: 'Price ÷ yearly profit per share, coloured against the sector' },
    { k: 'dy', h: 'Yield', cls: 'n', tip: 'Dividends a year at today\'s price' },
    { k: 'vol', h: 'Risk', cls: 'c', tip: 'How much the price swings (yearly volatility)' }
  ];

  function rows() {
    var wl = getWl();
    var a = IX.tickers.filter(function (r) {
      if (st.mkt !== 'all' && r.market !== st.mkt) return false;
      if (st.tab === 'All') return r.type !== 'ETF';
      if (st.tab === '★ Watchlist') return wl.indexOf(r.s) >= 0;
      return r.group === st.tab;
    });
    var k = st.sort, d = st.dir;
    a.sort(function (x, y) {
      var p = k === 'name' ? x.name.localeCompare(y.name) * -1 : k === 'trend' ? ({ up: 2, flat: 1, down: 0 }[x.trend] || 0) - ({ up: 2, flat: 1, down: 0 }[y.trend] || 0) : (x[k] == null ? -Infinity : x[k]) - (y[k] == null ? -Infinity : y[k]);
      return p * d;
    });
    return a;
  }

  function spark(vals) {
    if (!vals || vals.length < 2) return '';
    var w = 84, h = 26, lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), r = hi - lo || 1;
    var pts = vals.map(function (v, i) { return (i / (vals.length - 1) * w).toFixed(1) + ',' + (h - 2 - (v - lo) / r * (h - 4)).toFixed(1); }).join(' ');
    return '<svg class="spk ' + (vals[vals.length - 1] >= vals[0] ? 'up' : 'dn') + '" viewBox="0 0 ' + w + ' ' + h + '" width="' + w + '" height="' + h + '" aria-hidden="true"><polyline points="' + pts + '"/></svg>';
  }

  function renderTable() {
    var a = rows(), shown = st.all ? a : a.slice(0, PAGE), wl = getWl();
    var h = '<thead><tr>' + COLS.map(function (c) {
      var on = st.sort === c.k, arrow = on ? (st.dir < 0 ? ' ↓' : ' ↑') : '';
      return '<th class="' + c.cls + '"' + (c.tip ? ' title="' + esc(c.tip) + '"' : '') + '>' + (c.nosort ? c.h : '<button type="button" data-sort="' + c.k + '" class="' + (on ? 'on' : '') + '">' + c.h + arrow + '</button>') + '</th>';
    }).join('') + '</tr></thead><tbody>';
    if (!shown.length) h += '<tr><td colspan="' + COLS.length + '" class="empty">' + (st.tab === '★ Watchlist' ? 'Your watchlist is empty. Open any share and tap ☆ to add it.' : 'Nothing here for this market.') + '</td></tr>';
    shown.forEach(function (r) {
      var sel = st.sel.indexOf(r.s), tr = trendTone(r.trend), rk = riskTone(r.vol), pe = peTone(r), y = yTone(r.dy);
      h += '<tr data-s="' + esc(r.s) + '"' + (sel >= 0 ? ' class="sel" style="--sc:' + COLORS[sel] + '"' : '') + '>';
      h += '<td class="c-co"><div class="co-in"><label class="ck"><input type="checkbox" data-pick="' + esc(r.s) + '"' + (sel >= 0 ? ' checked' : '') + ' aria-label="Compare ' + esc(short(r.name)) + '"><span></span></label>' +
        '<button type="button" class="co" data-open="' + esc(r.s) + '"><b>' + esc(short(r.name)) + (wl.indexOf(r.s) >= 0 ? ' <i class="st">★</i>' : '') + '</b><span>' + esc(r.s.replace(/\.L$/, '')) + ' · ' + r.market + (r.size ? '<em class="sz"> · ' + size(r.size, r.cur) + '</em>' : '') + '<em class="mp"> · ' + money(r.price, r.cur) + '</em></span></button></div></td>';
      h += '<td class="n">' + money(r.price, r.cur) + '<small class="' + sgn(r.d1) + '">' + pct(r.d1, 1) + '</small></td>';
      h += '<td class="c-sp">' + spark(r.spark) + '</td>';
      h += '<td class="n ' + sgn(r.r1) + '">' + pct(r.r1) + '</td>';
      h += '<td class="n ' + sgn(r.r5) + '">' + pct(r.r5) + '</td>';
      h += '<td class="n ' + sgn(r.cagr) + '">' + pct(r.cagr, 1) + (r.since ? '<small>since ' + r.since + '</small>' : '') + '</td>';
      h += '<td class="c"><span class="tag ' + tr[0] + '">' + tr[1] + '</span></td>';
      h += '<td class="c"><span class="tag ' + pe[0] + '">' + pe[1] + '</span></td>';
      h += '<td class="n' + (y[0] === 'cau' ? ' cau-t' : '') + '">' + y[1] + '</td>';
      h += '<td class="c"><span class="tag ' + rk[0] + '">' + rk[1] + '</span></td></tr>';
    });
    $('tbl').innerHTML = h + '</tbody>';
    var more = $('more');
    if (a.length > PAGE) { more.hidden = false; more.textContent = st.all ? 'Show top ' + PAGE : 'Show all ' + a.length; }
    else more.hidden = true;
  }

  function renderTabs() {
    var wl = getWl().length;
    $('tabs').innerHTML = TABS.map(function (t) {
      return '<button type="button" data-tab="' + esc(t) + '" class="' + (st.tab === t ? 'on' : '') + '">' + esc(t) + (t === '★ Watchlist' && wl ? ' <em>' + wl + '</em>' : '') + '</button>';
    }).join('');
  }

  /* ---------- compare ---------- */
  function load(s) {
    if (CACHE[s]) return Promise.resolve(CACHE[s]);
    return fetch('data/t/' + encodeURIComponent(s) + '.json').then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) { CACHE[s] = d; return d; });
  }

  function pick(s) {
    var i = st.sel.indexOf(s);
    if (i >= 0) st.sel.splice(i, 1);
    else if (st.sel.length < MAX_CMP) st.sel.push(s);
    else { flash('You can compare up to ' + MAX_CMP + ' at once'); }
    renderTable(); renderTray(); renderCompare(); saveHash();
  }

  function renderTray() {
    var t = $('tray');
    document.body.classList.toggle('has-tray', st.sel.length > 0);
    if (!st.sel.length) { t.hidden = true; return; }
    t.hidden = false;
    t.innerHTML = '<div class="tr-in"><div class="tr-chips">' + st.sel.map(function (s, i) {
      return '<span class="tr-chip" style="--c:' + COLORS[i] + '"><i></i>' + esc(short(BY[s].name)) + '<button type="button" data-unpick="' + esc(s) + '" aria-label="Remove">×</button></span>';
    }).join('') + '</div>' + (st.sel.length < 2 ? '<span class="tr-hint">Tick one more</span>' : '<button type="button" class="tr-go" id="trGo">Compare ' + st.sel.length + '</button>') +
      '<button type="button" class="tr-clear" data-clear>Clear</button></div>';
  }

  function renderCompare() {
    if (st.view !== 'cmp') return;
    if (st.sel.length < 2) { closeDrawer(); return; }
    var el = $('drBody');
    var sel = st.sel.slice(), recs = sel.map(function (s) { return BY[s]; });
    var h = '<div class="dr-head"><h2 id="drName">Compare</h2><button type="button" class="dr-x" data-close aria-label="Close">×</button></div><div class="cmp-top"><p class="cmp-sub">Growth with dividends reinvested, from the same start date</p><div class="seg" id="cmpRange">' + [[1, '1Y'], [5, '5Y'], [0, 'Max']].map(function (r) {
      return '<button type="button" data-r="' + r[0] + '" class="' + (st.cmpRange === r[0] ? 'on' : '') + '">' + r[1] + '</button>';
    }).join('') + '</div></div><div class="legend">' + recs.map(function (r, i) { return '<span><i style="background:' + COLORS[i] + '"></i>' + esc(short(r.name)) + '</span>'; }).join('') + '</div><div id="cmpChart" class="chart"><div class="ld">Loading…</div></div>';
    var stats = [
      ['Price', function (r) { return money(r.price, r.cur); }],
      ['1 year', function (r) { return '<span class="' + sgn(r.r1) + '">' + pct(r.r1) + '</span>'; }, 'r1'],
      ['5 years', function (r) { return '<span class="' + sgn(r.r5) + '">' + pct(r.r5) + '</span>'; }, 'r5'],
      ['Max, per year', function (r) { return '<span class="' + sgn(r.cagr) + '">' + pct(r.cagr, 1) + '</span>' + (r.since ? ' <small>since ' + r.since + '</small>' : ''); }, 'cagr'],
      ['Trend', function (r) { var t = trendTone(r.trend); return '<span class="tag ' + t[0] + '">' + t[1] + '</span>'; }],
      ['P/E', function (r) { var t = peTone(r); return '<span class="tag ' + t[0] + '">' + t[1] + '</span>' + (r.sector_pe && r.type !== 'ETF' ? ' <small>sector ' + r.sector_pe.toFixed(0) + '</small>' : ''); }],
      ['Yield', function (r) { return yTone(r.dy)[1]; }, 'dy'],
      ['Risk', function (r) { var t = riskTone(r.vol); return '<span class="tag ' + t[0] + '">' + t[1] + '</span> <small>' + (r.vol != null ? r.vol.toFixed(0) + '%' : '') + '</small>'; }],
      ['Below 1-year high', function (r) { return r.off_hi != null ? (r.off_hi < 0.5 ? 'At high' : '−' + r.off_hi.toFixed(0) + '%') : '–'; }],
      ['Size', function (r) { return size(r.size, r.cur) || '–'; }]
    ];
    h += '<div class="tbl-wrap"><table class="ctbl"><thead><tr><th></th>' + recs.map(function (r, i) {
      return '<th style="--c:' + COLORS[i] + '"><button type="button" data-open="' + esc(r.s) + '"><i></i>' + esc(short(r.name)) + '</button><small>' + esc(r.s) + '</small></th>';
    }).join('') + '</tr></thead><tbody>';
    stats.forEach(function (row) {
      var best = null;
      if (row[2]) recs.forEach(function (r) { if (r[row[2]] != null && (best == null || r[row[2]] > best)) best = r[row[2]]; });
      h += '<tr><th>' + row[0] + '</th>' + recs.map(function (r) {
        return '<td' + (row[2] && best != null && r[row[2]] === best ? ' class="best"' : '') + '>' + row[1](r) + '</td>';
      }).join('') + '</tr>';
    });
    h += '</tbody></table></div>';
    el.innerHTML = h;
    Promise.all(sel.map(load)).then(function (ds) {
      if (sel.join() !== st.sel.join()) return;
      drawCompare(ds);
    }).catch(function () { $('cmpChart').innerHTML = '<div class="ld">Could not load prices.</div>'; });
  }

  function drawCompare(ds) {
    var start = ds.map(function (d) { return d.wd[0]; }).sort().pop();     // latest common start
    var end = ds[0].wd[ds[0].wd.length - 1];
    if (st.cmpRange) {
      var e = new Date(end + 'T12:00:00Z'); e.setUTCFullYear(e.getUTCFullYear() - st.cmpRange);
      var s2 = e.toISOString().slice(0, 10); if (s2 > start) start = s2;
    }
    var dates = ds[0].wd.filter(function (d) { return d >= start; });
    var lines = ds.map(function (d, i) {
      var map = {}, last = null, base = null, out = [];
      d.wd.forEach(function (x, k) { map[x] = d.wc[k]; });
      // value at or just before the first date, as the base
      for (var k = 0; k < d.wd.length && d.wd[k] <= dates[0]; k++) base = d.wc[k];
      if (base == null) base = d.wc[0];
      dates.forEach(function (x) { if (map[x] != null) last = map[x]; out.push(last == null ? null : last / base); });
      return { vals: out, color: COLORS[i], name: short(d.name) };
    });
    chart($('cmpChart'), dates, lines, growthPct, growthAxis, { base: 1 });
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
  function maxDd(c) { var p = c[0], w = 0; c.forEach(function (x) { if (x > p) p = x; w = Math.min(w, x / p - 1); }); return -w * 100; }

  function openDetail(s) {
    if (!BY[s]) return;
    st.fromCmp = st.view === 'cmp'; st.dr = s; st.drRange = '1Y'; st.view = 'detail';
    $('drawer').hidden = false; $('drawer').classList.remove('wide'); document.body.classList.add('noscroll');
    $('drBody').innerHTML = '<div class="ld">Loading…</div>';
    saveHash();
    load(s).then(function (d) { if (st.dr === s) renderDetail(d); }).catch(function () { $('drBody').innerHTML = '<div class="ld">Could not load ' + esc(s) + '.</div>'; });
  }
  function closeDrawer() { st.dr = null; st.view = null; st.fromCmp = false; $('drawer').hidden = true; document.body.classList.remove('noscroll'); saveHash(); }
  function openCompare() {
    if (st.sel.length < 2) return;
    st.dr = null; st.view = 'cmp';
    $('drawer').hidden = false; $('drawer').classList.add('wide'); document.body.classList.add('noscroll');
    renderCompare(); saveHash();
  }

  function renderDetail(d) {
    var r = BY[d.s], c = d.c, inWl = getWl().indexOf(d.s) >= 0, inCmp = st.sel.indexOf(d.s) >= 0;
    var rs = rsi(c), dd = maxDd(c.slice(-252)), tr = trendTone(r.trend), rk = riskTone(r.vol), pe = peTone(r), y = yTone(r.dy);
    var rsT = rs == null ? ['neu', '–'] : rs >= 70 ? ['cau', 'Overbought'] : rs <= 30 ? ['cau', 'Oversold'] : ['neu', 'Normal'];
    var hiT = r.off_hi <= 5 ? 'pos' : r.off_hi >= 25 ? 'cau' : 'neu';
    var ddT = dd < 15 ? 'pos' : dd > 35 ? 'cau' : 'neu';
    var tiles = [
      ['1 year', pct(r.r1), sgn(r.r1)],
      ['5 years', pct(r.r5), sgn(r.r5)],
      ['Max, per year', pct(r.cagr, 1), sgn(r.cagr), r.since ? 'since ' + r.since : ''],
      ['Trend', tr[1], 'tag ' + tr[0], 'vs 200-day average'],
      ['RSI', rs == null ? '–' : rs.toFixed(0), '', '<span class="tag ' + rsT[0] + '">' + rsT[1] + '</span>'],
      ['Below 1-year high', r.off_hi < 0.5 ? 'At high' : '−' + r.off_hi.toFixed(0) + '%', '', '<span class="tag ' + hiT + '">' + (hiT === 'pos' ? 'Near high' : hiT === 'cau' ? 'Far below' : 'Mid-range') + '</span>'],
      ['P/E', pe[1], 'tag ' + pe[0], r.type === 'ETF' ? 'fund' : r.sector_pe ? 'sector ' + r.sector_pe.toFixed(0) : ''],
      ['Yield', y[1], y[0] === 'cau' ? 'cau-t' : '', 'a year'],
      ['Risk', rk[1], 'tag ' + rk[0], r.vol != null ? r.vol.toFixed(0) + '% swings' : ''],
      ['Worst fall, 1 year', '−' + dd.toFixed(0) + '%', '', '<span class="tag ' + ddT + '">' + (ddT === 'pos' ? 'Shallow' : ddT === 'cau' ? 'Deep' : 'Moderate') + '</span>']
    ];
    var h = (st.fromCmp ? '<button type="button" class="back" data-back>← Back to compare</button>' : '') + '<div class="dr-head"><div><div class="dr-tk">' + esc(d.s) + ' · ' + (d.market === 'UK' ? 'London' : 'US') + (d.sector ? ' · ' + esc(d.sector) : d.type === 'ETF' ? ' · Fund' : '') + '</div><h2 id="drName">' + esc(d.name) + '</h2></div><button type="button" class="dr-x" data-close aria-label="Close">×</button></div>';
    h += '<div class="dr-px"><span class="px-v">' + money(r.price, r.cur) + '</span><span class="' + sgn(r.d1) + '">' + pct(r.d1, 2) + ' today</span><span class="px-d">close ' + fdate(d.d[d.d.length - 1]) + '</span></div>';
    h += '<div class="dr-act"><button type="button" class="btn' + (inWl ? ' on' : '') + '" id="drWl">' + (inWl ? '★ Watching' : '☆ Watch') + '</button><button type="button" class="btn' + (inCmp ? ' on' : '') + '" id="drCmp">' + (inCmp ? '✓ In compare' : '+ Compare') + '</button></div>';
    h += '<div class="dr-ch"><div class="seg" id="drRange">' + ['1Y', '2Y', '5Y', 'Max'].map(function (x) { return '<button type="button" data-r="' + x + '" class="' + (st.drRange === x ? 'on' : '') + '">' + x + '</button>'; }).join('') + '</div><div class="legend" id="drLeg"></div></div><div id="drChart" class="chart"></div>';
    h += '<div class="tiles">' + tiles.map(function (t) {
      var isTag = t[2].indexOf('tag') === 0;
      return '<div class="tile"><span class="tl">' + t[0] + '</span><span class="tv ' + (isTag ? '' : t[2]) + '">' + (isTag ? '<span class="' + t[2] + ' big">' + t[1] + '</span>' : t[1]) + '</span>' + (t[3] ? '<span class="ts">' + t[3] + '</span>' : '') + '</div>';
    }).join('') + '</div>';
    h += '<p class="dr-note">Returns include dividends. Educational information, not a recommendation.</p>';
    $('drBody').innerHTML = h;
    drawDetail(d);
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

  /* ---------- watchlist ---------- */
  function getWl() { try { return JSON.parse(localStorage.getItem(WL_KEY)) || []; } catch (e) { return []; } }
  function toggleWl(s) { var a = getWl(), i = a.indexOf(s); if (i >= 0) a.splice(i, 1); else a.push(s); try { localStorage.setItem(WL_KEY, JSON.stringify(a)); } catch (e) {} renderTabs(); renderTable(); }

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
  function saveHash() {
    var h = st.dr ? st.dr : st.sel.length ? 'vs=' + st.sel.join(',') : '';
    history.replaceState(null, '', h ? '#' + h : location.pathname + location.search);
  }
  function readHash() {
    var h = decodeURIComponent(location.hash.slice(1));
    if (!h) return;
    if (h.indexOf('vs=') === 0) { st.sel = h.slice(3).split(',').filter(function (s) { return BY[s]; }).slice(0, MAX_CMP); if (st.sel.length > 1) setTimeout(openCompare, 0); }
    else if (BY[h.toUpperCase()]) openDetail(h.toUpperCase());
  }

  function init() {
    fetch('data/index.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (ix) {
      IX = ix; ix.tickers.forEach(function (t) { BY[t.s] = t; });
      $('updated').textContent = new Date(ix.updated.replace('Z', ':00Z')).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      readHash(); renderTabs(); renderTable(); renderTray(); renderCompare();
    }).catch(function () { $('tbl').innerHTML = '<tr><td class="empty">Could not load data. Please try again later.</td></tr>'; });

    $('tabs').addEventListener('click', function (e) { var b = e.target.closest('[data-tab]'); if (!b) return; st.tab = b.dataset.tab; st.all = false; renderTabs(); renderTable(); b.scrollIntoView({ block: 'nearest', inline: 'nearest' }); });
    $('mkt').addEventListener('click', function (e) { var b = e.target.closest('[data-m]'); if (!b) return; st.mkt = b.dataset.m; st.all = false; Array.prototype.forEach.call(this.children, function (x) { x.classList.toggle('on', x === b); }); renderTable(); });
    $('more').addEventListener('click', function () { st.all = !st.all; renderTable(); });
    $('tbl').addEventListener('click', function (e) {
      var so = e.target.closest('[data-sort]'); if (so) { var k = so.dataset.sort; if (st.sort === k) st.dir *= -1; else { st.sort = k; st.dir = k === 'name' ? 1 : -1; } renderTable(); return; }
      var o = e.target.closest('[data-open]'); if (o) { openDetail(o.dataset.open); return; }
    });
    $('tbl').addEventListener('change', function (e) { var p = e.target.closest('[data-pick]'); if (p) pick(p.dataset.pick); });
    $('tray').addEventListener('click', function (e) {
      var u = e.target.closest('[data-unpick]'); if (u) { pick(u.dataset.unpick); return; }
      if (e.target.closest('[data-clear]')) { st.sel = []; renderTable(); renderTray(); renderCompare(); saveHash(); return; }
      if (e.target.closest('#trGo')) openCompare();
    });
    $('drawer').addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) { closeDrawer(); return; }
      if (e.target.closest('[data-back]')) { openCompare(); return; }
      var cr = e.target.closest('#cmpRange [data-r]'); if (cr) { st.cmpRange = +cr.dataset.r; renderCompare(); return; }
      var co = e.target.closest('[data-open]'); if (co) { openDetail(co.dataset.open); return; }
      var r = e.target.closest('#drRange [data-r]'); if (r) { st.drRange = r.dataset.r; Array.prototype.forEach.call(r.parentNode.children, function (x) { x.classList.toggle('on', x === r); }); drawDetail(CACHE[st.dr]); return; }
      if (e.target.closest('#drWl')) { toggleWl(st.dr); renderDetailKeep(); return; }
      if (e.target.closest('#drCmp')) { pick(st.dr); renderDetailKeep(); }
    });
    function renderDetailKeep() { var keep = st.drRange; renderDetail(CACHE[st.dr]); st.drRange = keep; }
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && st.view) closeDrawer(); });

    var q = $('q');
    q.addEventListener('input', showSug); q.addEventListener('focus', showSug);
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!sug.length) return; si = (si + (e.key === 'ArrowDown' ? 1 : -1) + sug.length) % sug.length; Array.prototype.forEach.call($('sug').children, function (c, i) { c.classList.toggle('on', i === si); }); }
      else if (e.key === 'Escape') $('sug').hidden = true;
    });
    $('searchForm').addEventListener('submit', function (e) { e.preventDefault(); if (si >= 0 && sug[si]) { $('sug').hidden = true; q.value = ''; q.blur(); openDetail(sug[si].s); } });
    $('sug').addEventListener('mousedown', function (e) { var b = e.target.closest('[data-s]'); if (b) { e.preventDefault(); $('sug').hidden = true; q.value = ''; q.blur(); openDetail(b.dataset.s); } });
    document.addEventListener('click', function (e) { if (!e.target.closest('#searchForm')) $('sug').hidden = true; });
    var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (st.view === 'cmp') renderCompare(); if (st.dr && CACHE[st.dr]) drawDetail(CACHE[st.dr]); }, 200); });
  }
  init();
})();
