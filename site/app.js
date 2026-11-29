/* Stock Explainer: every indicator and every rule lives in this file.
   Data: data/index.json (ticker list, sector P/E medians) and
   data/t/<SYMBOL>.json (two years of daily closes plus a few fundamentals),
   written once each weekday by build.py. */
(function () {
  'use strict';

  /* ---------- Rule thresholds (shown on the page as well) ---------- */
  var R = {
    flatBand: 1,          // % either side of an average counts as "on" it
    rsiHigh: 70, rsiLow: 30, rsiMid: 50,
    nearHigh: 5, farHigh: 25,           // % below the 52-week high
    relBand: 5,                         // percentage points vs the market over 6 months
    volLow: 20, volHigh: 40,            // annualised volatility, %
    ddLow: 15, ddHigh: 35,              // worst fall from a peak in the past year, %
    peCheap: 0.8, peDear: 1.25, peVeryHigh: 60,
    dyHigh: 8
  };
  var WL_KEY = 'stockExplainer.watchlist';
  var EXAMPLES = ['AAPL', 'MSFT', 'VUSA.L', 'VOD.L', 'LLOY.L', 'NVDA'];

  var $ = function (id) { return document.getElementById(id); };
  var INDEX = null, BENCH = {}, CUR = null, RANGE = 252;

  /* ---------- Maths ---------- */
  function sma(c, n, i) {
    if (i + 1 < n) return null;
    var s = 0; for (var k = i - n + 1; k <= i; k++) s += c[k];
    return s / n;
  }
  function rsi(c, n) {
    if (c.length <= n) return null;
    var g = 0, l = 0, i;
    for (i = 1; i <= n; i++) { var d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
    g /= n; l /= n;
    for (i = n + 1; i < c.length; i++) {
      var e = c[i] - c[i - 1];
      g = (g * (n - 1) + Math.max(e, 0)) / n;
      l = (l * (n - 1) + Math.max(-e, 0)) / n;
    }
    return l === 0 ? 100 : 100 - 100 / (1 + g / l);
  }
  function vol(c, days) {
    var a = c.slice(-days - 1), r = [];
    for (var i = 1; i < a.length; i++) r.push(Math.log(a[i] / a[i - 1]));
    var m = r.reduce(function (x, y) { return x + y; }, 0) / r.length;
    var v = r.reduce(function (x, y) { return x + (y - m) * (y - m); }, 0) / (r.length - 1);
    return Math.sqrt(v * 252) * 100;
  }
  function maxDrawdown(c) {
    var peak = c[0], worst = 0;
    for (var i = 1; i < c.length; i++) {
      if (c[i] > peak) peak = c[i];
      worst = Math.min(worst, c[i] / peak - 1);
    }
    return -worst * 100;
  }
  function ret(c, days) {
    if (c.length <= days) return null;
    return (c[c.length - 1] / c[c.length - 1 - days] - 1) * 100;
  }
  function lastCross(c) {
    // index of the most recent day the 50-day average crossed the 200-day
    var prev = null;
    for (var i = c.length - 1; i >= 200; i--) {
      var a = sma(c, 50, i) - sma(c, 200, i) > 0;
      if (prev !== null && a !== prev) return i + 1;
      prev = a;
    }
    return null;
  }

  /* ---------- Formatting ---------- */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]; }); }
  function sym(cur) { return cur === 'GBP' ? '£' : cur === 'USD' ? '$' : cur === 'EUR' ? '€' : ''; }
  function money(v, cur) {
    var d = v >= 1000 ? 0 : v >= 1 ? 2 : 3;
    return sym(cur) + v.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }) + (sym(cur) ? '' : ' ' + cur);
  }
  function pct(v, d) { return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d == null ? 1 : d) + '%'; }
  function abs1(v) { return Math.abs(v).toFixed(1) + '%'; }
  function fmtDate(s) { var d = new Date(s + 'T12:00:00Z'); return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); }
  function big(v, cur) {
    if (!v) return null;
    var u = [[1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million']];
    if (cur === 'GBp' || cur === 'GBX') { v /= 100; cur = 'GBP'; }
    for (var i = 0; i < u.length; i++) if (v >= u[i][0]) return sym(cur) + (v / u[i][0]).toFixed(v / u[i][0] >= 100 ? 0 : 1) + ' ' + u[i][1];
    return money(v, cur);
  }

  /* ---------- Signals ---------- */
  function vsAverage(price, avg, days, what) {
    var d = (price / avg - 1) * 100, tone, sig, phrase;
    if (Math.abs(d) <= R.flatBand) { tone = 'neutral'; sig = 'Sitting on its ' + days + '-day average: no clear ' + what + ' direction'; phrase = 0; }
    else if (d > 0) { tone = 'positive'; sig = 'Above its ' + days + '-day average: ' + what + ' uptrend'; phrase = 1; }
    else { tone = 'caution'; sig = 'Below its ' + days + '-day average: ' + what + ' downtrend'; phrase = -1; }
    return { d: d, tone: tone, sig: sig, phrase: phrase };
  }

  function analyse(t, bench, sectors) {
    var c = t.c, n = c.length, last = c[n - 1], out = [];
    var y = c.slice(-Math.min(252, n));
    var m50 = sma(c, 50, n - 1), m200 = sma(c, 200, n - 1);
    var isFund = t.type === 'ETF';

    // 1. Long-term trend
    if (m200) {
      var a = vsAverage(last, m200, 200, 'long-term');
      out.push({ group: 'Trend', title: '200-day average', value: pct(a.d), unit: 'vs average of ' + money(m200, t.cur),
        tone: a.tone, sig: a.sig, phrase: null, trend: a.phrase,
        explain: 'The average closing price over the last 200 trading days (about 10 months). Traders use it as the dividing line between a long-term uptrend and downtrend. It describes the past; it does not predict the future.' });
    }
    // 2. Short-term trend
    if (m50) {
      var b = vsAverage(last, m50, 50, 'short-term');
      out.push({ group: 'Trend', title: '50-day average', value: pct(b.d), unit: 'vs average of ' + money(m50, t.cur),
        tone: b.tone, sig: b.sig, phrase: null, trend: b.phrase,
        explain: 'The average over the last 50 trading days (about 2½ months). It reacts faster than the 200-day average, so it shows the recent direction.' });
    }
    // 3. Golden / death cross
    if (m50 && m200) {
      var up = m50 > m200, ci = lastCross(c);
      out.push({ group: 'Trend', title: '50-day vs 200-day', value: up ? '50 above 200' : '50 below 200',
        unit: ci ? 'since ' + fmtDate(t.d[ci]) : 'for the whole period shown',
        tone: up ? 'positive' : 'caution',
        sig: up ? 'Short-term average above the long-term one (a "golden cross" state)' : 'Short-term average below the long-term one (a "death cross" state)',
        phrase: null,
        explain: 'When the faster 50-day average is above the slower 200-day average, recent prices are higher than older ones. The moment they cross gets a lot of attention, but on its own it is a weak, late signal.' });
    }
    // 4. RSI
    var r = rsi(c, 14);
    if (r != null) {
      var rt, rs, rp;
      if (r >= R.rsiHigh) { rt = 'caution'; rs = 'Overbought: it has risen fast and often pauses or pulls back'; rp = 'stretched after a fast rise (high RSI)'; }
      else if (r <= R.rsiLow) { rt = 'caution'; rs = 'Oversold: heavy recent selling; it can bounce or keep falling'; rp = 'under heavy selling pressure (low RSI)'; }
      else if (r >= R.rsiMid) { rt = 'positive'; rs = 'Healthy range with more buying than selling lately'; rp = null; }
      else { rt = 'neutral'; rs = 'Healthy range with slightly more selling than buying lately'; rp = null; }
      out.push({ group: 'Momentum', title: 'RSI (14-day)', value: r.toFixed(0), unit: 'on a 0–100 scale', tone: rt, sig: rs, phrase: rp, gauge: r,
        explain: 'The Relative Strength Index compares the size of recent up days with recent down days over 14 trading days. Above 70 is called "overbought", below 30 "oversold". It measures speed, not value.' });
    }
    // 5. 6-month return vs the market
    var r6 = ret(c, 126), b6 = bench ? ret(bench.c, 126) : null;
    if (r6 != null) {
      var rel = b6 != null && t.s !== bench.s ? r6 - b6 : null, mt = 'neutral', ms;
      var bn = bench ? benchName(bench) : 'the market';
      if (rel == null) ms = 'This is the benchmark the other stocks are compared with';
      else if (rel > R.relBand) { mt = 'positive'; ms = 'Beat ' + bn + ' by ' + rel.toFixed(1) + ' points over 6 months'; }
      else if (rel < -R.relBand) { mt = 'caution'; ms = 'Trailed ' + bn + ' by ' + Math.abs(rel).toFixed(1) + ' points over 6 months'; }
      else ms = 'Moved roughly in line with ' + bn + ' over 6 months';
      out.push({ group: 'Momentum', title: '6-month return', value: pct(r6), unit: b6 != null && rel != null ? bn + ': ' + pct(b6) : 'price change only',
        tone: mt, sig: ms, phrase: rel == null ? null : rel > R.relBand ? 'ahead of the market over six months' : rel < -R.relBand ? 'behind the market over six months' : null,
        explain: 'Price change over about 126 trading days, compared with an index fund for the same market: the S&P 500 for US shares, the FTSE 100 for UK shares, and a global fund (FTSE All-World) for UK-listed funds that hold overseas shares. Dividends are not included.' });
    }
    // 6. 52-week range
    var hi = Math.max.apply(null, y), lo = Math.min.apply(null, y);
    var fromHi = (1 - last / hi) * 100, fromLo = (last / lo - 1) * 100, pos = hi > lo ? (last - lo) / (hi - lo) * 100 : 50;
    var wt = fromHi <= R.nearHigh ? 'positive' : fromHi >= R.farHigh ? 'caution' : 'neutral';
    out.push({ group: 'Range & risk', title: '52-week range', value: fromHi < 0.05 ? 'At its high' : abs1(fromHi) + ' below high',
      unit: abs1(fromLo) + ' above the low', tone: wt, range: { lo: lo, hi: hi, pos: pos, cur: t.cur },
      sig: wt === 'positive' ? 'Trading near its highest price of the past year' : wt === 'caution' ? 'Well below its best price of the past year' : 'In the middle part of its one-year range',
      phrase: wt === 'positive' ? 'trading near its 52-week high' : wt === 'caution' ? 'trading well below its 52-week high' : null,
      explain: 'Where today\'s price sits between the lowest and highest closing prices of the past year. Being near the high means recent buyers are mostly in profit; being far below it means many are at a loss.' });
    // 7. Volatility
    var v = vol(c, Math.min(252, n - 1)), bv = bench ? vol(bench.c, Math.min(252, bench.c.length - 1)) : null;
    var vt = v < R.volLow ? 'positive' : v > R.volHigh ? 'caution' : 'neutral';
    out.push({ group: 'Range & risk', title: 'Volatility', value: v.toFixed(0) + '%', unit: bv && t.s !== bench.s ? 'a year · ' + benchName(bench) + ': ' + bv.toFixed(0) + '%' : 'a year',
      tone: vt, sig: vt === 'positive' ? 'Calm: price swings are small' : vt === 'caution' ? 'Large price swings: expect big ups and downs' : 'Typical swings for a single company',
      phrase: vt === 'caution' ? 'very volatile' : vt === 'positive' ? 'relatively calm' : null,
      explain: 'How much the price jumps around, as the yearly standard deviation of daily moves. Roughly, in two years out of three the price ends within this percentage of where it started. Higher means a bumpier ride.' });
    // 8. Max drawdown
    var dd = maxDrawdown(y);
    var dt = dd < R.ddLow ? 'positive' : dd > R.ddHigh ? 'caution' : 'neutral';
    out.push({ group: 'Range & risk', title: 'Worst fall (1 year)', value: '−' + dd.toFixed(0) + '%', unit: 'largest drop from a peak',
      tone: dt, sig: dt === 'positive' ? 'Held up well: no deep fall this past year' : dt === 'caution' ? 'Suffered a deep fall from a peak this past year' : 'A moderate fall from a peak at some point this year',
      phrase: null,
      explain: 'The biggest drop from any high to a later low within the past year. It shows how much an unlucky buyer could have been down, which helps judge whether you could stomach holding it.' });

    // 9. P/E vs sector
    if (isFund) {
      out.push({ group: 'Value & income', title: 'Diversification', value: 'Fund', unit: 'holds many companies', tone: 'positive',
        sig: 'Spreads your money over many companies instead of one', phrase: null,
        explain: 'An index fund or ETF owns a basket of companies, so one company\'s bad news hurts much less. This is why low-cost index funds are the usual baseline.' });
    } else {
      var sec = t.sector && sectors[t.sector], pe = t.pe, pt, ps, pv, pu, pp = null;
      if (!pe || pe <= 0) {
        pt = 'caution'; pv = 'n/a'; pu = 'no positive earnings';
        ps = 'No P/E: the company has no positive earnings over the last year'; pp = 'not currently profitable';
      } else if (sec && sec.n >= 3) {
        var ratio = pe / sec.pe;
        pv = pe.toFixed(1); pu = t.sector + ' median: ' + sec.pe.toFixed(1) + ' (' + sec.n + ' tracked)';
        if (pe > R.peVeryHigh || ratio > R.peDear) { pt = 'caution'; ps = 'Pricier than its sector on earnings: investors expect strong growth'; pp = 'priced above its sector on earnings'; }
        else if (ratio < R.peCheap) { pt = 'positive'; ps = 'Cheaper than its sector on earnings (sometimes for a reason)'; pp = 'priced below its sector on earnings'; }
        else { pt = 'neutral'; ps = 'Valued in line with its sector on earnings'; }
      } else {
        pv = pe.toFixed(1); pu = 'too few sector peers tracked to compare';
        pt = pe > R.peVeryHigh ? 'caution' : 'neutral';
        ps = pe > R.peVeryHigh ? 'A very high P/E: a lot of future growth is priced in' : 'No sector comparison available';
      }
      out.push({ group: 'Value & income', title: 'P/E ratio', value: pv, unit: pu, tone: pt, sig: ps, phrase: pp,
        explain: 'Price divided by the last 12 months of earnings per share: how many years of current profit you pay for. A high P/E means the market expects growth; a low one can mean a bargain or a business in trouble. The sector median is taken from the companies this page tracks.' + (t.fpe ? ' Forward P/E, based on analysts\' estimates for next year: ' + t.fpe.toFixed(1) + '.' : '') });
    }
    // 10. Dividend yield
    var dy = t.dy, yt, ys;
    if (dy == null || dy <= 0) { yt = 'neutral'; ys = isFund ? 'No yield reported (many funds reinvest dividends automatically)' : 'Pays no dividend: common for companies reinvesting to grow'; }
    else if (dy > R.dyHigh) { yt = 'caution'; ys = 'Unusually high yield: the market may expect a dividend cut'; }
    else { yt = 'positive'; ys = 'Pays a regular dividend'; }
    out.push({ group: 'Value & income', title: 'Dividend yield', value: dy > 0 ? dy.toFixed(2) + '%' : 'None', unit: dy > 0 ? 'a year, at today\'s price' : '',
      tone: yt, sig: ys, phrase: null,
      explain: 'Yearly dividends as a share of the price. ' + money(1000, t.cur) + ' invested at ' + (dy > 0 ? dy.toFixed(1) : '0') + '% would pay about ' + money(10 * (dy || 0), t.cur) + ' a year, if the dividend stays the same. Dividends can be cut at any time.' });

    return out;
  }

  function benchName(b) { return b.s === 'SPY' ? 'S&P 500' : b.s === 'ISF.L' ? 'FTSE 100' : b.s === 'VWRL.L' ? 'a global index fund' : b.s; }

  /* ---------- Summary ---------- */
  function summary(t, sigs) {
    var cnt = { positive: 0, neutral: 0, caution: 0 };
    sigs.forEach(function (s) { cnt[s.tone]++; });
    var groups = {};
    sigs.forEach(function (s) { (groups[s.group] = groups[s.group] || []).push(s); });
    var gl = Object.keys(groups).map(function (g) {
      var p = 0, c = 0; groups[g].forEach(function (s) { if (s.tone === 'positive') p++; if (s.tone === 'caution') c++; });
      var tone = p > c ? 'positive' : c > p ? 'caution' : 'neutral';
      var word = { Trend: ['Rising', 'Mixed', 'Falling'], Momentum: ['Strong', 'Steady', 'Weak or stretched'],
        'Range & risk': ['Calmer', 'Moderate', 'Higher risk'], 'Value & income': ['Favourable', 'Neutral', 'Watch points'] }[g] || ['Positive', 'Neutral', 'Caution'];
      return { g: g, tone: tone, word: word[tone === 'positive' ? 0 : tone === 'neutral' ? 1 : 2], p: p, c: c, n: groups[g].length };
    });
    // Plain-English sentence assembled from the signals' short phrases.
    var lt = null, st = null;
    sigs.forEach(function (s) { if (s.title === '200-day average') lt = s.trend; if (s.title === '50-day average') st = s.trend; });
    var parts = [];
    if (lt === 1 && st === 1) parts.push('in an uptrend over both the short and long term');
    else if (lt === -1 && st === -1) parts.push('in a downtrend over both the short and long term');
    else if (lt === 1 && st === -1) parts.push('in a long-term uptrend with a recent dip');
    else if (lt === -1 && st === 1) parts.push('in a long-term downtrend with a recent rise');
    else if (lt === 1) parts.push('in a long-term uptrend');
    else if (lt === -1) parts.push('in a long-term downtrend');
    sigs.forEach(function (s) { if (s.phrase && parts.length < 4) parts.push(s.phrase); });
    var name = shortName(t.name);
    var sentence = parts.length ? name + ' is ' + joinList(parts) + '.' : name + ' shows no strong signals either way right now.';
    return { cnt: cnt, groups: gl, sentence: sentence };
  }
  function joinList(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function shortName(n) {
    return n.replace(/\b(Inc\.?|Incorporated|Corporation|Corp\.?|plc|PLC|Public Limited Company|Limited|Ltd\.?|Holdings?|Group|Company|Co\.|N\.V\.|S\.A\.|\(The\)|Class [A-C]|ORD.*)$/g, '')
      .replace(/^The /, '').replace(/[,\s]+$/, '').replace(/\s+(Inc\.?|plc|PLC|Corporation|Group|Holdings|Company)$/,'').trim() || n;
  }

  /* ---------- Rendering ---------- */
  var TONE_LABEL = { positive: 'Positive', neutral: 'Neutral', caution: 'Caution' };

  function render(t) {
    var bench = BENCH[t.bench], sigs = analyse(t, bench, INDEX.sectors), sum = summary(t, sigs);
    var c = t.c, last = c[c.length - 1], prev = c[c.length - 2], dchg = (last / prev - 1) * 100;
    var inWl = getWl().indexOf(t.s) >= 0;
    var meta = [t.market === 'UK' ? 'London Stock Exchange' : 'US market', t.type === 'ETF' ? 'Fund / ETF' : t.sector, t.industry, big(t.mcap, t.cur) ? 'Market value ' + big(t.mcap, t.cur) : null]
      .filter(Boolean).map(esc).join(' · ');
    var total = sigs.length;
    var bar = ['positive', 'neutral', 'caution'].map(function (k) {
      return sum.cnt[k] ? '<span class="sb-' + k + '" style="flex:' + sum.cnt[k] + '"></span>' : '';
    }).join('');

    var h = '';
    h += '<section class="card head">';
    h += '<div class="hd-row"><div><div class="tk">' + esc(t.s) + '</div><h2>' + esc(t.name) + '</h2><div class="meta">' + meta + '</div></div>';
    h += '<button class="star' + (inWl ? ' on' : '') + '" id="starBtn" type="button" aria-pressed="' + inWl + '">' + (inWl ? '★ In watchlist' : '☆ Add to watchlist') + '</button></div>';
    h += '<div class="px"><span class="px-v">' + money(last, t.cur) + '</span><span class="px-c ' + (dchg >= 0 ? 'up' : 'dn') + '">' + pct(dchg, 2) + ' on the day</span><span class="px-d">Close on ' + fmtDate(t.d[t.d.length - 1]) + '</span></div>';
    h += '<div class="sum"><div class="sum-top"><h3>Rule-based summary</h3><span class="sum-n">' + sum.cnt.positive + ' positive · ' + sum.cnt.neutral + ' neutral · ' + sum.cnt.caution + ' caution, out of ' + total + ' signals</span></div>';
    h += '<div class="sbar" role="img" aria-label="' + sum.cnt.positive + ' positive, ' + sum.cnt.neutral + ' neutral, ' + sum.cnt.caution + ' caution">' + bar + '</div>';
    h += '<p class="sum-s">' + esc(sum.sentence) + '</p><div class="groups">';
    sum.groups.forEach(function (g) {
      h += '<div class="grp"><span class="grp-n">' + esc(g.g) + '</span><span class="pill ' + g.tone + '">' + esc(g.word) + '</span><span class="grp-c">' + g.p + ' of ' + g.n + ' positive</span></div>';
    });
    h += '</div><p class="sum-note">This counts signals using fixed rules (see <a href="#rules">how it is worked out</a>). It describes the past and is not a recommendation to buy or sell.</p></div>';
    h += '</section>';

    h += '<section class="card chart-card"><div class="ch-top"><h3>Price with 50- and 200-day averages</h3><div class="seg" id="rangeSeg">' +
      [[126, '6M'], [252, '1Y'], [504, '2Y']].map(function (r) { return '<button type="button" data-r="' + r[0] + '" class="' + (RANGE === r[0] ? 'on' : '') + '">' + r[1] + '</button>'; }).join('') +
      '</div></div><div class="legend"><span><i class="lg-p"></i>Price</span><span><i class="lg-50"></i>50-day</span><span><i class="lg-200"></i>200-day</span></div><div id="chart" class="chart"></div></section>';

    var curG = null;
    h += '<div class="sigs">';
    sigs.forEach(function (s) {
      if (s.group !== curG) { curG = s.group; h += '<h3 class="g-h">' + esc(curG) + '</h3>'; }
      h += '<article class="sig ' + s.tone + '"><div class="sig-top"><span class="sig-t">' + esc(s.title) + '</span><span class="pill ' + s.tone + '">' + TONE_LABEL[s.tone] + '</span></div>';
      h += '<div class="sig-v">' + esc(s.value) + '<span class="sig-u">' + esc(s.unit) + '</span></div>';
      if (s.gauge != null) h += gauge(s.gauge);
      if (s.range) h += rangeBar(s.range);
      h += '<p class="sig-s">' + esc(s.sig) + '</p><details><summary>What this means</summary><p>' + esc(s.explain) + '</p></details></article>';
    });
    h += '</div>';

    $('result').innerHTML = h;
    $('result').hidden = false;
    $('intro').hidden = true;
    drawChart(t);
    $('starBtn').onclick = function () { toggleWl(t.s); render(t); };
    $('rangeSeg').onclick = function (e) { var b = e.target.closest('button'); if (!b) return; RANGE = +b.dataset.r; render(t); };
    document.title = t.s + ' explained | Stock Explainer | Arash Nassirpour';
  }

  function gauge(v) {
    return '<div class="gauge" aria-hidden="true"><div class="gz gz-l"></div><div class="gz gz-m"></div><div class="gz gz-h"></div><span class="g-dot" style="left:' + Math.max(0, Math.min(100, v)) + '%"></span></div><div class="g-lab"><span>0</span><span>30</span><span>70</span><span>100</span></div>';
  }
  function rangeBar(r) {
    return '<div class="rbar" aria-hidden="true"><span class="r-dot" style="left:' + r.pos.toFixed(1) + '%"></span></div><div class="r-lab"><span>Low ' + money(r.lo, r.cur) + '</span><span>High ' + money(r.hi, r.cur) + '</span></div>';
  }

  function drawChart(t) {
    var el = $('chart'); if (!el) return;
    var c = t.c, n = c.length, from = Math.max(0, n - RANGE);
    var W = Math.max(300, el.clientWidth), H = W < 520 ? 220 : 280, padL = 8, padR = 58, padT = 10, padB = 24;
    var pts = [], m50 = [], m200 = [], i;
    for (i = from; i < n; i++) { pts.push(c[i]); m50.push(sma(c, 50, i)); m200.push(sma(c, 200, i)); }
    var all = pts.concat(m50, m200).filter(function (x) { return x != null; });
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all), pad = (hi - lo) * 0.06 || 1;
    lo -= pad; hi += pad;
    var X = function (k) { return padL + k / (pts.length - 1) * (W - padL - padR); };
    var Y = function (v) { return padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB); };
    function path(arr) {
      var d = '', on = false;
      arr.forEach(function (v, k) { if (v == null) { on = false; return; } d += (on ? 'L' : 'M') + X(k).toFixed(1) + ' ' + Y(v).toFixed(1); on = true; });
      return d;
    }
    var s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '" role="img" aria-label="Price chart for ' + esc(t.s) + '">';
    // grid + y labels
    var ticks = niceTicks(lo, hi, 4);
    var tdec = ticks.length > 1 ? Math.max(0, Math.min(3, -Math.floor(Math.log10(ticks[1] - ticks[0]) + 1e-9))) : 2;
    ticks.forEach(function (v) { s += '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" class="gl"/><text x="' + (W - padR + 6) + '" y="' + (Y(v) + 4) + '" class="yl">' + sym(t.cur) + v.toLocaleString('en-GB', { minimumFractionDigits: tdec, maximumFractionDigits: tdec }) + '</text>'; });
    // x labels: month starts
    var lastM = '', step = RANGE > 300 ? 3 : RANGE > 150 ? 2 : 1, cnt = 0;
    for (i = from; i < n; i++) {
      var m = t.d[i].slice(0, 7);
      if (m !== lastM && lastM) {
        if (cnt++ % step === 0) {
          var dd = new Date(t.d[i] + 'T12:00:00Z'), lab = dd.toLocaleDateString('en-GB', { month: 'short' }) + (dd.getUTCMonth() === 0 ? ' ' + dd.getUTCFullYear() : '');
          s += '<text x="' + X(i - from) + '" y="' + (H - 6) + '" class="xl">' + lab + '</text>';
        }
      }
      lastM = m;
    }
    s += '<path d="' + path(m200) + '" class="l200"/><path d="' + path(m50) + '" class="l50"/><path d="' + path(pts) + '" class="lp"/>';
    s += '<line id="hx" class="hx" y1="' + padT + '" y2="' + (H - padB) + '" x1="-10" x2="-10"/><circle id="hd" r="4" class="hdot" cx="-10" cy="-10"/></svg><div class="tip" id="tip" hidden></div>';
    el.innerHTML = s;
    var svg = el.querySelector('svg'), tip = $('tip');
    function move(ev) {
      var rect = svg.getBoundingClientRect(), x = (ev.touches ? ev.touches[0].clientX : ev.clientX) - rect.left;
      var k = Math.round((x - padL) / (W - padL - padR) * (pts.length - 1)); k = Math.max(0, Math.min(pts.length - 1, k));
      var px = X(k), py = Y(pts[k]);
      $('hx').setAttribute('x1', px); $('hx').setAttribute('x2', px); $('hd').setAttribute('cx', px); $('hd').setAttribute('cy', py);
      tip.hidden = false;
      tip.innerHTML = '<b>' + fmtDate(t.d[from + k]) + '</b><br>Price ' + money(pts[k], t.cur) + (m50[k] ? '<br>50-day ' + money(m50[k], t.cur) : '') + (m200[k] ? '<br>200-day ' + money(m200[k], t.cur) : '');
      var tx = px + 12; if (tx + 150 > W) tx = px - 162;
      tip.style.left = tx + 'px'; tip.style.top = '14px';
    }
    svg.addEventListener('mousemove', move); svg.addEventListener('touchmove', move, { passive: true }); svg.addEventListener('touchstart', move, { passive: true });
    svg.addEventListener('mouseleave', function () { tip.hidden = true; $('hx').setAttribute('x1', -10); $('hx').setAttribute('x2', -10); $('hd').setAttribute('cx', -10); });
  }
  function niceTicks(lo, hi, n) {
    var span = hi - lo, step = Math.pow(10, Math.floor(Math.log10(span / n))), err = span / n / step;
    step *= err >= 7.5 ? 10 : err >= 3 ? 5 : err >= 1.5 ? 2 : 1;
    var out = []; for (var v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(+v.toFixed(6));
    return out;
  }

  /* ---------- Watchlist ---------- */
  function getWl() { try { return JSON.parse(localStorage.getItem(WL_KEY)) || []; } catch (e) { return []; } }
  function setWl(a) { try { localStorage.setItem(WL_KEY, JSON.stringify(a)); } catch (e) {} renderWl(); }
  function toggleWl(s) { var a = getWl(), i = a.indexOf(s); if (i >= 0) a.splice(i, 1); else a.push(s); setWl(a); }
  function renderWl() {
    var a = getWl(), el = $('wl');
    if (!a.length) {
      el.innerHTML = '<span class="wl-l">Try</span>' + EXAMPLES.map(function (s) { return '<button type="button" class="chip" data-s="' + s + '">' + s + '</button>'; }).join('');
    } else {
      el.innerHTML = '<span class="wl-l">Watchlist</span>' + a.map(function (s) {
        return '<span class="chip wl' + (CUR && CUR.s === s ? ' cur' : '') + '"><button type="button" data-s="' + esc(s) + '">' + esc(s) + '</button><button type="button" class="x" data-x="' + esc(s) + '" aria-label="Remove ' + esc(s) + ' from watchlist">×</button></span>';
      }).join('');
    }
  }

  /* ---------- Search ---------- */
  var sugIdx = -1, sugList = [];
  function matches(q) {
    q = q.trim().toUpperCase(); if (!q) return [];
    var res = [];
    INDEX.tickers.forEach(function (t) {
      var s = t.s, base = s.replace(/\.L$/, ''), nm = t.name.toUpperCase(), score = -1;
      if (s === q || base === q) score = 0;
      else if (s.indexOf(q) === 0) score = 1;
      else if (nm.indexOf(q) === 0) score = 2;
      else if (nm.indexOf(' ' + q) >= 0) score = 3;
      else if (nm.indexOf(q) >= 0) score = 4;
      if (score >= 0) res.push({ t: t, score: score });
    });
    res.sort(function (a, b) { return a.score - b.score || (a.t.s.length - b.t.s.length); });
    return res.slice(0, 8).map(function (r) { return r.t; });
  }
  function showSug() {
    var q = $('q').value; sugList = matches(q); sugIdx = sugList.length ? 0 : -1;
    var box = $('sug');
    if (!q.trim()) { box.hidden = true; return; }
    if (!sugList.length) { box.innerHTML = '<div class="sug-none">Not in the tracked list. <a href="#about-data">Which stocks are covered?</a></div>'; box.hidden = false; return; }
    box.innerHTML = sugList.map(function (t, i) {
      return '<button type="button" role="option" class="sug-i' + (i === sugIdx ? ' on' : '') + '" data-s="' + esc(t.s) + '"><b>' + esc(t.s) + '</b><span>' + esc(t.name) + '</span><em>' + (t.market === 'UK' ? 'UK' : 'US') + (t.type === 'ETF' ? ' · fund' : '') + '</em></button>';
    }).join('');
    box.hidden = false;
  }
  function hlSug() { Array.prototype.forEach.call($('sug').children, function (c, i) { c.classList.toggle('on', i === sugIdx); }); }

  function load(s, initial) {
    s = s.toUpperCase();
    $('sug').hidden = true; $('q').value = ''; $('q').blur();
    $('status').textContent = 'Loading ' + s + '…'; $('status').hidden = false;
    fetchJson('data/t/' + encodeURIComponent(s) + '.json').then(function (t) {
      CUR = t;
      return BENCH[t.bench] ? t : fetchJson('data/t/' + encodeURIComponent(t.bench) + '.json').then(function (b) { BENCH[t.bench] = b; return t; }, function () { return t; });
    }).then(function (t) {
      $('status').hidden = true;
      if (location.hash.slice(1).toUpperCase() !== s) history.replaceState(null, '', '#' + s);
      render(t); renderWl();
      if (!initial) {
        var off = $('searchBox').getBoundingClientRect().bottom + 8;
        window.scrollTo({ top: $('result').getBoundingClientRect().top + window.scrollY - off, behavior: 'smooth' });
      }
    }).catch(function () {
      $('status').textContent = 'Could not load ' + s + '. It may not be in the tracked list.';
    });
  }
  function known(h) { h = (h || '').toUpperCase(); return !!INDEX && INDEX.tickers.some(function (t) { return t.s === h; }); }
  function fetchJson(u) { return fetch(u, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }

  function init() {
    fetchJson('data/index.json').then(function (ix) {
      INDEX = ix;
      var d = new Date(ix.updated.replace('Z', ':00Z'));
      $('updated').textContent = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      var us = ix.tickers.filter(function (t) { return t.market === 'US'; }).length;
      $('coverage').textContent = ix.tickers.length + ' (' + us + ' US, ' + (ix.tickers.length - us) + ' UK)';
      renderWl();
      var h = decodeURIComponent(location.hash.slice(1));
      if (known(h)) load(h, true);
    }).catch(function () { $('status').textContent = 'Could not load the stock list. Please try again later.'; $('status').hidden = false; });

    var q = $('q');
    q.addEventListener('input', showSug);
    q.addEventListener('focus', showSug);
    q.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') { e.preventDefault(); if (sugList.length) { sugIdx = (sugIdx + 1) % sugList.length; hlSug(); } }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (sugList.length) { sugIdx = (sugIdx - 1 + sugList.length) % sugList.length; hlSug(); } }
      else if (e.key === 'Escape') { $('sug').hidden = true; }
    });
    $('searchForm').addEventListener('submit', function (e) {
      e.preventDefault(); if (!INDEX) return;
      if (sugIdx >= 0 && sugList[sugIdx]) load(sugList[sugIdx].s);
      else if (q.value.trim()) { $('status').textContent = '"' + q.value.trim() + '" is not in the tracked list.'; $('status').hidden = false; }
    });
    $('sug').addEventListener('mousedown', function (e) { var b = e.target.closest('[data-s]'); if (b) { e.preventDefault(); load(b.dataset.s); } });
    document.addEventListener('click', function (e) { if (!e.target.closest('#searchBox')) $('sug').hidden = true; });
    $('wl').addEventListener('click', function (e) {
      var x = e.target.closest('[data-x]'); if (x) { toggleWl(x.dataset.x); if (CUR) render(CUR); return; }
      var b = e.target.closest('[data-s]'); if (b) load(b.dataset.s);
    });
    window.addEventListener('hashchange', function () { var h = location.hash.slice(1); if (known(h) && (!CUR || CUR.s !== h.toUpperCase())) load(h); });
    var rt; window.addEventListener('resize', function () { clearTimeout(rt); rt = setTimeout(function () { if (CUR && !$('result').hidden) drawChart(CUR); }, 150); });
  }
  init();
})();
