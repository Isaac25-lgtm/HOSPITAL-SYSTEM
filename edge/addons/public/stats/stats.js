/* VIPERS HOSPITAL Biostatistics page.
 * Data: /openmrs/vipers-stats/data (daily aggregates from scripts/stats-build.py; the server checks the signed-in
 * account first). Calculations: stats-core.js (VStats). Every chart has a table view and hover details; every section
 * has a written analysis computed from the same numbers, which Ask Vipers AI also receives (aggregates only).
 * ASCII only (symbols are written as escapes). */
(function () {
  'use strict';
  var S = window.VStats;
  var DATA_URL = '/openmrs/vipers-stats/data';
  var REFRESH_MS = 20 * 1000;     // live: the server rebuilds within seconds of any change (stats-build.py --if-changed)
  var UP = '\u25B2', DOWN = '\u25BC', DASH = '\u2013', TIMES = '\u00D7';
  var PERIODS = {
    day: { n: 30, name: 'Daily', one: 'day', span: 'last 30 days' },
    week: { n: 26, name: 'Weekly', one: 'week', span: 'last 26 weeks' },
    month: { n: 12, name: 'Monthly', one: 'month', span: 'last 12 months' },
    quarter: { n: 8, name: 'Quarterly', one: 'quarter', span: 'last 8 quarters' },
    custom: { n: 0, name: 'Custom', one: 'day', span: 'chosen period' }      // dates picked on the calendar
  };
  var SECTIONS = [['overview', 'Overview'], ['flow', 'Patient flow'], ['people', 'Age and sex'], ['dx', 'Diagnoses'], ['malaria', 'Malaria'],
    ['lab', 'Laboratory'], ['vitals', 'Vital signs'], ['wards', 'Wards'], ['appts', 'Appointments'], ['rx', 'Prescribing'], ['money', 'Billing'], ['methods', 'Methods']];

  var D = null, G = 'month', B = [], C = [], cur = null, prev = null, WIN = null, P = PERIODS.month;
  var RENDER = [], SUMMARY = [], tipEl = null;
  var RANGE = null;    // custom period {from, to} (ISO days), kept between visits
  try { var saved = localStorage.getItem('vipers.statsPeriod'); if (PERIODS[saved]) G = saved; } catch (e) {}
  try { var sr = JSON.parse(localStorage.getItem('vipers.statsRange') || 'null'); if (sr && /^\d{4}-\d\d-\d\d$/.test(sr.from) && /^\d{4}-\d\d-\d\d$/.test(sr.to)) RANGE = sr; } catch (e) {}

  // ---------- small helpers ----------
  function h(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (attrs[k] === null || attrs[k] === undefined) continue;
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  var NS = 'http://www.w3.org/2000/svg';
  function sv(tag, attrs, text) {
    var e = document.createElementNS(NS, tag);
    for (var k in attrs || {}) if (attrs[k] !== null && attrs[k] !== undefined) e.setAttribute(k, attrs[k]);
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function int(n) { return n === null || n === undefined || isNaN(n) ? DASH : Math.round(n).toLocaleString('en-GB'); }
  function dec(n, d) { return n === null || n === undefined || isNaN(n) ? DASH : n.toLocaleString('en-GB', { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function pct(x, d) { return x === null || x === undefined || isNaN(x) ? DASH : (x * 100).toFixed(d === undefined ? 1 : d) + '%'; }
  function ugx(n) { return 'UGX ' + int(n); }
  function ugxShort(n) {
    var a = Math.abs(n);
    return a >= 1e9 ? dec(n / 1e9, 1) + 'B' : a >= 1e6 ? dec(n / 1e6, 1) + 'M' : a >= 1e4 ? dec(n / 1e3, 0) + 'k' : int(n);
  }
  function hours(x) {
    if (x === null || x === undefined) return DASH;
    if (x < 1) return Math.round(x * 60) + ' min';
    if (x < 48) return dec(x, 1) + ' h';
    return dec(x / 24, 1) + ' days';
  }
  function plural(n, one, many) { return int(n) + ' ' + (Math.round(n) === 1 ? one : (many || one + 's')); }
  function slot(i) { return 'var(--bs-s' + (i + 1) + ')'; }
  function v(key, b) { return S.sum(D.d[key], b); }
  function vals(key, bs) { return (bs || B).map(function (b) { return v(key, b); }); }
  function rate(k, n) { return n > 0 ? k / n : null; }
  function beds() { return (D.wards || []).reduce(function (t, w) { return t + w.beds; }, 0); }
  function sumKeys(keys, b) { return keys.reduce(function (t, k) { return t + v(k, b); }, 0); }

  // ---------- comparisons in words ----------
  // 'on 10 Dec 2026' for a single day, 'in Oct 2026' / 'in 1 - 31 Oct 2026' otherwise
  function inP(b) { return (b.days === 1 ? 'on ' : 'in ') + b.long; }
  function changeWords(ch) {
    if (ch === null || ch === undefined) return '';
    if (Math.abs(ch) < 0.005) return 'unchanged';
    return (ch > 0 ? 'up ' : 'down ') + Math.round(Math.abs(ch) * 100) + '%';
  }
  // a count in the last complete period against the one before (daily rates, so periods of different length compare fairly)
  function compareCount(what, key, unit) {
    if (!prev) return null;
    var a = typeof key === 'function' ? key(cur) : v(key, cur), b = typeof key === 'function' ? key(prev) : v(key, prev);
    var t = S.compareCounts(a, cur.days, b, prev.days);
    var head = what + ': ' + int(a) + (unit ? ' ' + unit : '') + ' ' + inP(cur);
    if (!t || (a === 0 && b === 0)) return head + ', none ' + inP(prev) + ' either.';
    if (b === 0) return head + ', none ' + inP(prev) + '.';
    return head + ', ' + changeWords(t.change) + ' from ' + int(b) + ' ' + inP(prev) + ' (' + S.verdict(t.p) + ', ' + S.sig(t.p) + ').';
  }
  function compareRate(what, k1, n1, k2, n2, extra) {
    var p1 = rate(k1, n1), p2 = rate(k2, n2);
    if (p1 === null) return what + ': no data ' + inP(cur) + '.';
    var ci = S.wilson(k1, n1);
    var s = what + ': ' + pct(p1) + ' ' + inP(cur) + ' (' + int(k1) + ' of ' + int(n1) + (extra ? ' ' + extra : '') + '; 95% CI ' + pct(ci[0]) + DASH + pct(ci[1]) + ')';
    if (p2 === null) return s + '.';
    var t = S.twoProportions(k1, n1, k2, n2);
    var pp = (p1 - p2) * 100;
    return s + ', against ' + pct(p2) + ' ' + inP(prev) + ' (' + (Math.abs(pp) < 0.05 ? 'no change' : (pp > 0 ? '+' : DASH) + dec(Math.abs(pp), 1) + ' percentage points') +
      '; ' + S.verdict(t.p) + ', ' + S.sig(t.p) + ').';
  }
  // trend across the complete periods on screen (least squares); `per` formats one period's change
  function trendWords(what, series, per) {
    var ys = B.map(function (b, i) { return b.complete ? series[i] : null; });
    var t = S.trend(ys);
    if (!t) return null;
    var n = (G === 'custom' ? 'the ' : 'the last ') + t.n + ' complete ' + P.one + 's' + (G === 'custom' ? ' shown' : '');
    if (t.p >= 0.05) return what + ': no clear upward or downward trend over ' + n + ' (' + S.sig(t.p) + ').';
    var step = per(Math.abs(t.slope)), dir = t.slope > 0 ? 'rising' : 'falling';
    // a real but small trend that rounds to zero: say so instead of 'by about 0'
    if (/^0(\.0+)?(\s|%|$)/.test(step)) return what + ': ' + dir + ' slowly, by less than one a ' + P.one + ' over ' + n + ' (' + S.sig(t.p) + ').';
    return what + ': ' + dir + ' by about ' + step + ' per ' + P.one + ' over ' + n + ' (' + S.sig(t.p) + ').';
  }
  function trendLine(series) { return S.trend(B.map(function (b, i) { return b.complete ? series[i] : null; })); }

  // ---------- tooltip ----------
  function tip(evt, html) {
    if (!tipEl) { tipEl = h('div', { class: 'bs-tip', role: 'presentation', 'aria-hidden': 'true' }); document.body.appendChild(tipEl); }
    tipEl.innerHTML = html; tipEl.classList.add('bs-show');
    var x = evt.clientX + 14, y = evt.clientY + 14, r = tipEl.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 8) x = evt.clientX - r.width - 14;
    if (y + r.height > window.innerHeight - 8) y = evt.clientY - r.height - 14;
    tipEl.style.left = Math.max(8, x) + 'px'; tipEl.style.top = Math.max(8, y) + 'px';
  }
  function untip() { if (tipEl) tipEl.classList.remove('bs-show'); }
  function tipRows(title, rows, note) {
    return '<b>' + esc(title) + '</b>' + rows.map(function (r) {
      return '<div class="bs-tr"><span>' + (r.c ? '<i style="background:' + r.c + '"></i>' : '') + esc(r.n) + '</span><span>' + esc(r.v) + '</span></div>';
    }).join('') + (note ? '<em>' + esc(note) + '</em>' : '');
  }

  // ---------- chart frame: title, legend, table view, plot ----------
  function figure(o) {
    var plot = h('div', { class: 'bs-plot' });
    var table = h('div', { class: 'bs-tablewrap', hidden: '' }, [tableOf(o.table, o.title)]);
    var btn = h('button', { type: 'button', class: 'bs-tbtn', 'aria-expanded': 'false', text: 'Table' });
    btn.addEventListener('click', function () {
      var open = table.hasAttribute('hidden');
      if (open) table.removeAttribute('hidden'); else table.setAttribute('hidden', '');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false'); btn.textContent = open ? 'Chart only' : 'Table';
    });
    var legend = o.legend && o.legend.length ? h('div', { class: 'bs-legend' }, o.legend.map(function (l) {
      return h('span', {}, [h('i', { class: l.kind ? 'bs-l-' + l.kind : null, style: l.c ? 'background:' + l.c : null }), l.n]);
    })) : null;
    var fig = h('figure', { class: 'bs-fig' + (o.wide ? ' bs-wide' : '') }, [
      h('figcaption', {}, [h('div', {}, [h('span', { class: 'bs-t', text: o.title }), o.sub ? h('span', { class: 'bs-sub', text: o.sub }) : null]), btn]),
      legend, plot, table
    ]);
    if (o.empty) plot.appendChild(h('div', { class: 'bs-empty', text: o.empty }));
    else RENDER.push(function () { plot.textContent = ''; o.draw(plot, o.title); });
    return fig;
  }
  function tableOf(t, title) {
    if (!t) return h('p', { text: '' });
    return h('table', {}, [h('caption', { text: title }),
      h('thead', {}, [h('tr', {}, t.head.map(function (c) { return h('th', { scope: 'col', text: c }); }))]),
      h('tbody', {}, t.rows.map(function (r) { return h('tr', {}, r.map(function (c, i) { return h(i ? 'td' : 'th', i ? {} : { scope: 'row' }, [String(c)]); })); }))]);
  }
  function svgBox(plot, height, label) {
    var w = Math.max(280, plot.clientWidth || 600);
    var s = sv('svg', { viewBox: '0 0 ' + w + ' ' + height, height: height, role: 'img', 'aria-label': label });
    plot.appendChild(s);
    s.addEventListener('mouseleave', untip);
    return { svg: s, w: w, h: height };
  }
  function niceMax(max, integer) {
    if (!(max > 0)) return { max: integer ? 4 : 1, step: integer ? 1 : 0.25 };
    var raw = max / 4, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), f = raw / mag;
    var step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag;
    if (integer) step = Math.max(1, Math.ceil(step));
    return { max: Math.ceil(max / step - 1e-9) * step, step: step };
  }
  // shared frame for charts over the periods: axes, grid, x labels; returns scales
  function periodFrame(box, yMax, fmtAxis, integer) {
    var m = { l: 50, r: 12, t: 12, b: 26 }, pw = box.w - m.l - m.r, ph = box.h - m.t - m.b, n = B.length, band = pw / n;
    var Y = niceMax(yMax, integer);
    var y = function (val) { return m.t + ph - Math.max(0, Math.min(val, Y.max)) / Y.max * ph; };
    for (var t = 0; t <= Y.max + 1e-9; t += Y.step) {
      box.svg.appendChild(sv('line', { class: t === 0 ? 'bs-axisline' : 'bs-gridline', x1: m.l, x2: box.w - m.r, y1: y(t), y2: y(t) }));
      box.svg.appendChild(sv('text', { x: m.l - 8, y: y(t) + 4, 'text-anchor': 'end' }, fmtAxis(t)));
    }
    var every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(pw / 54))));
    B.forEach(function (b, i) {
      if ((n - 1 - i) % every) return;
      box.svg.appendChild(sv('text', { x: m.l + band * (i + 0.5), y: box.h - 8, 'text-anchor': 'middle' }, b.label));
    });
    return { m: m, pw: pw, ph: ph, band: band, y: y, x: function (i) { return m.l + band * (i + 0.5); }, Y: Y };
  }
  function roundTop(x, y, w, hgt, r) {
    r = Math.min(r, w / 2, hgt);
    return 'M' + x + ',' + (y + hgt) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + hgt) + 'Z';
  }
  function hitAreas(box, F, rowsFor) {
    B.forEach(function (b, i) {
      var r = sv('rect', { class: 'bs-hit', x: F.m.l + F.band * i, y: F.m.t, width: F.band, height: F.ph });
      r.addEventListener('mousemove', function (e) { tip(e, tipRows(b.long + (b.current ? ' (so far)' : !b.complete ? ' (part)' : ''), rowsFor(i, b),
        b.current ? 'Period in progress' : !b.complete ? 'Data start part-way through this period' : '')); });
      box.svg.appendChild(r);
    });
  }

  // columns over the periods: stacked (parts of one total) or grouped (side by side)
  function columns(cfg) {
    return function (plot, title) {
      var box = svgBox(plot, cfg.height || 250, title), sers = cfg.series, n = B.length;
      var totals = B.map(function (b, i) { return sers.reduce(function (t, s) { return t + (s.values[i] || 0); }, 0); });
      var max = cfg.stacked ? Math.max.apply(null, totals) : Math.max.apply(null, sers.map(function (s) { return Math.max.apply(null, s.values); }));
      var F = periodFrame(box, max, cfg.axis || int, cfg.integer !== false);
      B.forEach(function (b, i) {
        var g = sv('g', { opacity: b.complete ? 1 : 0.45 });
        if (cfg.stacked) {
          var bw = Math.min(24, F.band * 0.62), x0 = F.x(i) - bw / 2, base = 0, top = -1;
          sers.forEach(function (s, j) { if (s.values[i] > 0) top = j; });
          sers.forEach(function (s, j) {
            var val = s.values[i]; if (!(val > 0)) return;
            var y1 = F.y(base + val), y0 = F.y(base) - (base > 0 ? 2 : 0), hh = Math.max(0, y0 - y1);
            if (hh > 0) g.appendChild(j === top ? sv('path', { d: roundTop(x0, y1, bw, hh, 4), fill: slot(s.slot) }) : sv('rect', { x: x0, y: y1, width: bw, height: hh, fill: slot(s.slot) }));
            base += val;
          });
        } else {
          var k = sers.length, gw = Math.min(14, (F.band * 0.8 - (k - 1) * 2) / k), start = F.x(i) - (k * gw + (k - 1) * 2) / 2;
          sers.forEach(function (s, j) {
            var val = s.values[i]; if (!(val > 0)) return;
            var y1 = F.y(val), hh = F.y(0) - y1;
            g.appendChild(sv('path', { d: roundTop(start + j * (gw + 2), y1, gw, hh, 4), fill: slot(s.slot) }));
          });
        }
        box.svg.appendChild(g);
      });
      if (cfg.trend) {
        var t = trendLine(totals);
        if (t && t.p < 0.05) {
          var idx = []; B.forEach(function (b, i) { if (b.complete) idx.push(i); });
          var a = idx[0], z = idx[idx.length - 1];
          box.svg.appendChild(sv('line', { class: 'bs-trend', x1: F.x(a), x2: F.x(z), y1: F.y(t.intercept + t.slope * a), y2: F.y(t.intercept + t.slope * z) }));
        }
      }
      hitAreas(box, F, function (i) {
        var rows = sers.map(function (s) { return { c: slot(s.slot), n: s.name, v: (cfg.fmt || int)(s.values[i]) }; });
        if (cfg.stacked && sers.length > 1) rows.push({ n: 'Total', v: (cfg.fmt || int)(totals[i]) });
        return rows;
      });
    };
  }
  // lines over the periods, optional uncertainty band per series and reference lines
  function lineChart(cfg) {
    return function (plot, title) {
      var box = svgBox(plot, cfg.height || 250, title), sers = cfg.series;
      var max = 0;
      sers.forEach(function (s) { s.values.forEach(function (x, i) { if (x !== null) max = Math.max(max, x); if (s.band && s.band[i]) max = Math.max(max, s.band[i][1]); }); });
      (cfg.refs || []).forEach(function (r) { max = Math.max(max, r.value); });
      if (cfg.cap) max = Math.min(max, cfg.cap);
      var F = periodFrame(box, max, cfg.axis || int, !!cfg.integer);
      (cfg.refs || []).forEach(function (r) {
        box.svg.appendChild(sv('line', { class: 'bs-refline', x1: F.m.l, x2: box.w - F.m.r, y1: F.y(r.value), y2: F.y(r.value) }));
        box.svg.appendChild(sv('text', { x: box.w - F.m.r, y: F.y(r.value) - 5, 'text-anchor': 'end', class: 'bs-lab' }, r.label));
      });
      sers.forEach(function (s) {
        var color = slot(s.slot);
        if (s.band) runs(s.band.map(function (b, i) { return b && B[i].complete ? b : null; })).forEach(function (run) {
          var up = run.map(function (i) { return F.x(i) + ',' + F.y(s.band[i][1]); }), dn = run.slice().reverse().map(function (i) { return F.x(i) + ',' + F.y(s.band[i][0]); });
          box.svg.appendChild(sv('polygon', { points: up.concat(dn).join(' '), fill: color, style: 'fill-opacity:var(--bs-band)' }));
        });
        var solid = s.values.map(function (x, i) { return B[i].complete ? x : null; });
        runs(solid).forEach(function (run) {
          box.svg.appendChild(sv('path', { d: run.map(function (i, k) { return (k ? 'L' : 'M') + F.x(i) + ',' + F.y(s.values[i]); }).join(''), fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
        });
        // the period in progress (and a partial first period) joins with a dashed segment
        B.forEach(function (b, i) {
          if (b.complete || s.values[i] === null) return;
          var j = b.current ? i - 1 : i + 1;
          if (j >= 0 && j < B.length && s.values[j] !== null) box.svg.appendChild(sv('line', { x1: F.x(j), y1: F.y(s.values[j]), x2: F.x(i), y2: F.y(s.values[i]), stroke: color, 'stroke-width': 2, 'stroke-dasharray': '4 4', opacity: 0.8 }));
        });
        var dense = B.length <= 14;
        s.values.forEach(function (x, i) {
          if (x === null) return;
          if (!dense && i !== B.length - 1 && !(B[i + 1] && B[i + 1].current)) return;
          box.svg.appendChild(sv('circle', { cx: F.x(i), cy: F.y(x), r: 4, fill: B[i].complete ? color : 'var(--bs-card)', stroke: B[i].complete ? 'var(--bs-card)' : color, 'stroke-width': 2 }));
        });
      });
      var cross = sv('line', { class: 'bs-cross', y1: F.m.t, y2: F.m.t + F.ph, x1: -10, x2: -10 });
      box.svg.appendChild(cross);
      hitAreas(box, F, function (i) {
        cross.setAttribute('x1', F.x(i)); cross.setAttribute('x2', F.x(i));
        return sers.map(function (s) {
          var extra = s.band && s.band[i] ? ' (' + (cfg.fmt || int)(s.band[i][0]) + DASH + (cfg.fmt || int)(s.band[i][1]) + ')' : '';
          return { c: slot(s.slot), n: s.name, v: s.values[i] === null ? 'no data' : (cfg.fmt || int)(s.values[i]) + extra + (s.note ? ' ' + s.note(i) : '') };
        });
      });
    };
  }
  function runs(arr) {
    var out = [], run = [];
    arr.forEach(function (x, i) { if (x === null || x === undefined) { if (run.length) out.push(run); run = []; } else run.push(i); });
    if (run.length) out.push(run);
    return out;
  }
  // ranked horizontal bars (categories in the whole window on screen)
  function hbars(cfg) {
    return function (plot, title) {
      var rows = cfg.rows, rh = 30, box = svgBox(plot, rows.length * rh + 6, title);
      var lw = Math.min(230, box.w * 0.42), vw = 92, bw = box.w - lw - vw - 8, max = Math.max.apply(null, rows.map(function (r) { return r.value; }).concat([0])) || 1;
      rows.forEach(function (r, i) {
        var y = i * rh + 4, len = Math.max(r.value > 0 ? 3 : 0, r.value / max * bw), name = r.name.length > 34 ? r.name.slice(0, 33) + '\u2026' : r.name;
        box.svg.appendChild(sv('text', { x: lw - 10, y: y + 15, 'text-anchor': 'end', class: 'bs-lab' }, name));
        if (len > 0) box.svg.appendChild(sv('path', { d: 'M' + lw + ',' + (y + 4) + 'H' + (lw + len - 4) + 'Q' + (lw + len) + ',' + (y + 4) + ' ' + (lw + len) + ',' + (y + 8) + 'V' + (y + 14) + 'Q' + (lw + len) + ',' + (y + 18) + ' ' + (lw + len - 4) + ',' + (y + 18) + 'H' + lw + 'Z', fill: slot(r.slot === undefined ? 0 : r.slot) }));
        box.svg.appendChild(sv('text', { x: lw + len + 8, y: y + 15, class: 'bs-val' }, r.label));
        var hit = sv('rect', { class: 'bs-hit', x: 0, y: y - 2, width: box.w, height: rh });
        hit.addEventListener('mousemove', function (e) { tip(e, tipRows(r.name, r.tip || [{ n: cfg.what || 'Value', v: r.label }], cfg.note)); });
        box.svg.appendChild(hit);
      });
      box.svg.appendChild(sv('line', { class: 'bs-axisline', x1: lw, x2: lw, y1: 0, y2: rows.length * rh + 4 }));
    };
  }
  // population pyramid: males to the left, females to the right, youngest at the bottom
  function pyramid(cfg) {
    return function (plot, title) {
      var bands = cfg.bands.slice().reverse(), rh = 30, box = svgBox(plot, bands.length * rh + 30, title);
      var mid = box.w / 2, gap = 30, half = mid - gap - 60, max = Math.max.apply(null, cfg.left.concat(cfg.right).concat([1]));
      bands.forEach(function (b, k) {
        var i = cfg.bands.length - 1 - k, y = k * rh + 4, L = cfg.left[i], R = cfg.right[i], lw = L / max * half, rw = R / max * half;
        box.svg.appendChild(sv('text', { x: mid, y: y + 15, 'text-anchor': 'middle', class: 'bs-lab' }, b));
        if (lw > 0) box.svg.appendChild(sv('path', { d: 'M' + (mid - gap) + ',' + (y + 4) + 'H' + (mid - gap - lw + 4) + 'Q' + (mid - gap - lw) + ',' + (y + 4) + ' ' + (mid - gap - lw) + ',' + (y + 8) + 'V' + (y + 14) + 'Q' + (mid - gap - lw) + ',' + (y + 18) + ' ' + (mid - gap - lw + 4) + ',' + (y + 18) + 'H' + (mid - gap) + 'Z', fill: slot(0) }));
        if (rw > 0) box.svg.appendChild(sv('path', { d: 'M' + (mid + gap) + ',' + (y + 4) + 'H' + (mid + gap + rw - 4) + 'Q' + (mid + gap + rw) + ',' + (y + 4) + ' ' + (mid + gap + rw) + ',' + (y + 8) + 'V' + (y + 14) + 'Q' + (mid + gap + rw) + ',' + (y + 18) + ' ' + (mid + gap + rw - 4) + ',' + (y + 18) + 'H' + (mid + gap) + 'Z', fill: slot(1) }));
        box.svg.appendChild(sv('text', { x: mid - gap - lw - 6, y: y + 15, 'text-anchor': 'end', class: 'bs-val' }, int(L)));
        box.svg.appendChild(sv('text', { x: mid + gap + rw + 6, y: y + 15, class: 'bs-val' }, int(R)));
        var hit = sv('rect', { class: 'bs-hit', x: 0, y: y - 2, width: box.w, height: rh });
        hit.addEventListener('mousemove', function (e) { tip(e, tipRows('Age ' + b, [{ c: slot(0), n: 'Male', v: int(L) }, { c: slot(1), n: 'Female', v: int(R) }], 'Outpatient visits, ' + cfg.when)); });
        box.svg.appendChild(hit);
      });
      var yb = bands.length * rh + 8;
      box.svg.appendChild(sv('text', { x: mid - gap, y: yb + 14, 'text-anchor': 'end' }, 'Male'));
      box.svg.appendChild(sv('text', { x: mid + gap, y: yb + 14 }, 'Female'));
    };
  }
  function spark(values) {
    var w = 200, hh = 34, max = Math.max.apply(null, values.concat([0])), min = 0;
    var s = sv('svg', { viewBox: '0 0 ' + w + ' ' + hh, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
    if (values.length < 2 || max === min) return s;
    var pts = values.map(function (x, i) { return (i / (values.length - 1) * (w - 4) + 2) + ',' + (hh - 3 - (x - min) / (max - min) * (hh - 6)); });
    s.appendChild(sv('polyline', { points: pts.join(' '), fill: 'none', stroke: 'var(--bs-s1)', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke', 'stroke-linejoin': 'round' }));
    return s;
  }

  // ---------- page structure ----------
  function section(id, title, kicker, analysis, body, how) {
    analysis = analysis.filter(Boolean);
    analysis.forEach(function (a) { SUMMARY.push(title + ': ' + a); });
    return h('section', { class: 'bs-sec', id: 'sec-' + id, 'aria-labelledby': 'h-' + id }, [
      h('header', {}, [h('h2', { id: 'h-' + id, text: title }), kicker ? h('span', { class: 'bs-kicker', text: kicker }) : null]),
      analysis.length ? h('div', { class: 'bs-analysis' }, [h('h3', { text: 'Analysis' }), h('ul', {}, analysis.map(function (a) { return h('li', { text: a }); }))]) : null,
      body,
      how ? h('details', { class: 'bs-how' }, [h('summary', { text: 'How to read this section' })].concat(how.map(function (p) { return h('p', { text: p }); }))) : null
    ]);
  }
  function grid(kids) { return h('div', { class: 'bs-grid' }, kids); }
  function periodTable(cols) {
    return { head: [P.one.charAt(0).toUpperCase() + P.one.slice(1)].concat(cols.map(function (c) { return c[0]; })),
      rows: B.map(function (b, i) { return [b.long + (b.current ? ' (so far)' : !b.complete ? ' (part)' : '')].concat(cols.map(function (c) { return c[1](i, b); })); }) };
  }
  var winLabel = function () {
    if (G === 'custom') return cur.long + (cur.current ? ' (so far)' : '');
    return B[0].long + ' ' + DASH + ' ' + B[B.length - 1].long + (B[B.length - 1].current ? ' (so far)' : '');
  };
  var progressLegend = { n: 'Faded: period in progress', kind: 'faded' };
  // rank categories over the whole window (top 10 + Other)
  function ranked(r, fmt, slotIx) {
    var rows = r.names.map(function (name, k) { return { name: name, value: S.sum(r.series[k], WIN) }; });
    var other = S.sum(r.other, WIN);
    rows.sort(function (a, b) { return b.value - a.value; });
    rows = rows.filter(function (x) { return x.value > 0; });
    var total = rows.reduce(function (t, x) { return t + x.value; }, 0) + other;
    if (other > 0) rows.push({ name: 'All other', value: other });
    rows.forEach(function (x) { x.share = total ? x.value / total : 0; x.label = (fmt || int)(x.value) + '  ' + pct(x.share, 0); x.slot = slotIx || 0; });
    return { rows: rows, total: total };
  }

  // ---------- sections ----------
  function overview() {
    var tiles = [];
    function tile(label, now, delta, series) {
      tiles.push(h('div', { class: 'bs-kpi' }, [h('span', { class: 'bs-k-label', text: label }), h('span', { class: 'bs-k-num', text: now }),
        h('span', { class: 'bs-k-delta', text: delta }), spark(series)]));
    }
    function countDelta(a, b) {
      if (!prev) return 'No earlier ' + P.one + ' to compare';
      if (b === 0) return a === 0 ? 'None in either ' + P.one : 'None in ' + prev.label;
      var ch = (a / cur.days) / (b / prev.days) - 1;
      return (ch >= 0 ? UP : DOWN) + ' ' + Math.round(Math.abs(ch) * 100) + '% vs ' + prev.label;
    }
    function rateDelta(p1, p2) {
      if (p1 === null || p2 === null) return 'No earlier ' + P.one + ' to compare';
      var d = (p1 - p2) * 100;
      return (d >= 0 ? UP : DOWN) + ' ' + dec(Math.abs(d), 1) + ' points vs ' + prev.label;
    }
    var Cs = C.length ? C : B;
    function cs(key) { return Cs.map(function (b) { return v(key, b); }); }
    var at = cur || B[B.length - 1];
    var posOf = function (b) { return rate(v('mal_pos', b), v('mal_pos', b) + v('mal_neg', b)); };
    var labOf = function (b) { return rate(v('lab_done', b), v('lab_orders', b)); };
    tile('Outpatient visits', int(v('visits', at)), prev ? countDelta(v('visits', cur), v('visits', prev)) : '', cs('visits'));
    tile('New patients', int(v('patients_new', at)), prev ? countDelta(v('patients_new', cur), v('patients_new', prev)) : '', cs('patients_new'));
    tile('Admissions', int(v('adm', at)), prev ? countDelta(v('adm', cur), v('adm', prev)) : '', cs('adm'));
    tile('Malaria test positivity', pct(posOf(at)), prev ? rateDelta(posOf(cur), posOf(prev)) : '', Cs.map(function (b) { return posOf(b) || 0; }));
    tile('Lab orders completed', pct(labOf(at)), prev ? rateDelta(labOf(cur), labOf(prev)) : '', Cs.map(function (b) { return labOf(b) || 0; }));
    tile('Payments collected', 'UGX ' + ugxShort(v('pay_amt', at)), prev ? countDelta(v('pay_amt', cur), v('pay_amt', prev)) : '', cs('pay_amt'));
    var nb = beds();
    var now = h('div', { class: 'bs-now' }, [
      h('span', { class: 'bs-pill', text: 'In clinic now: ' + plural(D.now.open_visits, 'open visit') }),
      h('span', { class: 'bs-pill', text: 'Beds occupied now: ' + int(D.now.in_beds) + ' of ' + int(nb) + (nb ? ' (' + pct(D.now.in_beds / nb, 0) + ')' : '') }),
      h('span', { class: 'bs-pill', text: 'Unpaid bills now: ' + ugx(D.now.due) })
    ]);
    var lines = [];
    if (G === 'custom') lines.push('Figures are for the chosen period, ' + cur.long + (cur.current ? ' (today is included, so far)' : '') + (prev ? ', compared with the ' + plural(cur.length, 'day') + ' before it (' + prev.long + (prev.complete ? '' : ', partly before the data start') + ')' : ' (there is no earlier data to compare with)') + '. The charts show it ' + P.one + ' by ' + P.one + '.');
    else if (cur) lines.push('Figures are for the last complete ' + P.one + ', ' + cur.long + (prev ? ', compared with ' + prev.long : '') + '. The ' + P.one + ' in progress (' + B[B.length - 1].long + ') is shown faded in the charts and is not used for comparisons.');
    else lines.push('There is no complete ' + P.one + ' of data yet: the figures show the ' + P.one + ' in progress. Choose a shorter period to compare.');
    lines.push(compareCount('Outpatient visits', 'visits'));
    lines.push(trendWords('Outpatient visits', vals('visits'), function (x) { return plural(x, 'visit'); }));
    return section('overview', 'Overview', G === 'custom' ? 'Chosen period: ' + cur.long : cur ? cur.long + ' (last complete ' + P.one + ')' : 'Period in progress', lines,
      h('div', {}, [h('div', { class: 'bs-kpis' }, tiles), now]),
      ['Each tile shows the last complete ' + P.one + ' and its change against the ' + P.one + ' before. Counts compare daily rates, so a 31-day month and a 30-day month compare fairly; rates compare percentage points.',
        'The small line under each figure is that measure across the complete ' + P.one + 's on screen. The "now" figures are live counts at the time the data were prepared.']);
  }

  function flow() {
    var keys = [['visits_opd', 'Outpatient (OPD)'], ['visits_emergency', 'Emergency'], ['visits_followup', 'Follow-up']];
    var series = keys.map(function (k, i) { return { name: k[1], slot: i, values: vals(k[0]) }; });
    var total = vals('visits');
    var nw = vals('patients_new'), rt = vals('patients_return');
    var lines = [compareCount('Outpatient attendances (all three visit types)', 'visits'),
      trendWords('Attendances', total, function (x) { return plural(x, 'visit'); })];
    if (cur) {
      var em = v('visits_emergency', cur), all = v('visits', cur);
      if (all) lines.push('Emergency visits were ' + pct(em / all) + ' of attendances ' + inP(cur) + ' (' + int(em) + ' of ' + int(all) + ').');
      var n1 = v('patients_new', cur);
      if (all) lines.push('New patients (first ever visit) made up ' + pct(n1 / all) + ' of attendances; ' + pct(1 - n1 / all) + ' were returning patients.');
    }
    // busiest weekday over the window (average per weekday)
    var wd = [0, 0, 0, 0, 0, 0, 0], wn = [0, 0, 0, 0, 0, 0, 0], names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    for (var i = WIN.from; i <= WIN.to; i++) { var day = new Date(S.parse(S.addDays(D.first, i))).getUTCDay(); wd[day] += D.d.visits[i] || 0; wn[day]++; }
    var avg = wd.map(function (t, k) { return wn[k] ? t / wn[k] : 0; }), best = avg.indexOf(Math.max.apply(null, avg)), low = avg.indexOf(Math.min.apply(null, avg));
    if (avg[best] > 0) lines.push('Busiest day of the week over the ' + P.span + ': ' + names[best] + ' (' + dec(avg[best], 1) + ' visits on average); quietest: ' + names[low] + ' (' + dec(avg[low], 1) + ').');
    return section('flow', 'Patient flow', 'Outpatient attendances by visit type', lines, grid([
      figure({ title: 'Outpatient visits per ' + P.one + ', by visit type', sub: 'Count of visits started' + (C.length >= 3 ? '; dotted line: trend where clear' : ''),
        legend: series.map(function (s) { return { n: s.name, c: slot(s.slot) }; }).concat([progressLegend]),
        draw: columns({ stacked: true, series: series, trend: true }),
        table: periodTable(keys.map(function (k) { return [k[1], function (i) { return int(series[keys.indexOf(k)].values[i]); }]; }).concat([['Total', function (i) { return int(total[i]); }]])) }),
      figure({ title: 'New and returning patients per ' + P.one, sub: 'New: first ever visit to the hospital',
        legend: [{ n: 'New patients', c: slot(0), kind: 'line' }, { n: 'Returning patients', c: slot(1), kind: 'line' }],
        draw: lines2([{ name: 'New patients', slot: 0, values: nw }, { name: 'Returning patients', slot: 1, values: rt }], { integer: true }),
        table: periodTable([['New', function (i) { return int(nw[i]); }], ['Returning', function (i) { return int(rt[i]); }]]) })
    ]), ['Visit types are those chosen when the visit was started at Registration. Inpatient (IPD) visits are counted on the Wards section instead.',
      'Bars of different months cover different numbers of days; the analysis compares daily rates for that reason. The dotted line is a least-squares trend across the complete periods, drawn only when it is statistically clear (p < 0.05).']);
  }
  function lines2(series, opts) { opts = opts || {}; opts.series = series; return lineChart(opts); }

  function people() {
    var L = D.bands.map(function (b) { return S.sum(D.d['age_' + b + '_M'], WIN); }), R = D.bands.map(function (b) { return S.sum(D.d['age_' + b + '_F'], WIN); });
    var tot = L.concat(R).reduce(function (a, b) { return a + b; }, 0), male = L.reduce(function (a, b) { return a + b; }, 0);
    var lines = [];
    if (tot) {
      lines.push('Over ' + winLabel() + ': ' + int(tot) + ' outpatient visits with a recorded age and sex; ' + pct((tot - male) / tot) + ' by women and girls, ' + pct(male / tot) + ' by men and boys.');
      var u5 = L[0] + R[0];
      lines.push('Children under 5 accounted for ' + pct(u5 / tot) + ' of visits (' + int(u5) + '). Children are the group most at risk from malaria and pneumonia.');
      var sums = D.bands.map(function (b, i) { return L[i] + R[i]; }), top = sums.indexOf(Math.max.apply(null, sums));
      lines.push('The largest age group was ' + D.bands[top] + ' years (' + pct(sums[top] / tot) + ' of visits).');
      if (D.quality && D.quality.visits_without_age_or_sex) lines.push(int(D.quality.visits_without_age_or_sex) + ' visit(s) without a recorded age or sex are not shown.');
    }
    return section('people', 'Age and sex', 'Who attends, over ' + winLabel(), lines, grid([
      figure({ title: 'Outpatient visits by age group and sex', sub: winLabel() + '; age at the visit, in years', wide: true,
        legend: [{ n: 'Male', c: slot(0) }, { n: 'Female', c: slot(1) }], empty: tot ? null : 'No visits in this window.',
        draw: pyramid({ bands: D.bands, left: L, right: R, when: winLabel() }),
        table: { head: ['Age group', 'Male', 'Female', 'Total', 'Share'], rows: D.bands.map(function (b, i) { return [b, int(L[i]), int(R[i]), int(L[i] + R[i]), pct(tot ? (L[i] + R[i]) / tot : null)]; }) } })
    ]), ['Each visit counts once, so a patient who came three times counts three times. Ages are worked out from the date of birth at the date of each visit.',
      'The window is the whole range on screen (' + P.span + '), including the ' + P.one + ' in progress.']);
  }

  function diagnoses() {
    var r = D.rank.dx, rk = ranked(r);
    var lines = [];
    if (rk.total) {
      var top = rk.rows[0];
      lines.push('Over ' + winLabel() + ', ' + int(rk.total) + ' diagnoses were recorded. The most common was ' + top.name + ' (' + int(top.value) + ', ' + pct(top.share) + ' of all diagnoses).');
      if (prev) {
        var best = null;
        r.names.forEach(function (name, k) {
          var a = S.sum(r.series[k], cur), b = S.sum(r.series[k], prev), t = S.compareCounts(a, cur.days, b, prev.days);
          if (t && t.p < 0.05 && (!best || t.p < best.t.p)) best = { name: name, a: a, b: b, t: t };
        });
        lines.push(best ? 'Clearest change between ' + prev.long + ' and ' + cur.long + ': ' + best.name + ', ' + int(best.b) + ' \u2192 ' + int(best.a) + ' (' + S.sig(best.t.p) + ').'
          : 'None of the leading diagnoses changed clearly between ' + prev.long + ' and ' + cur.long + ' (all p ' + String.fromCharCode(8805) + ' 0.05).');
      }
      var conf = 0, all = 0;
      r.names.forEach(function (name, k) { all += S.sum(r.series[k], WIN); conf += S.sum((D.rank.dx_confirmed || {})[name], WIN); });
      if (all) lines.push(pct(conf / all) + ' of the leading diagnoses were recorded as confirmed; the rest as presumed (provisional).');
    }
    var top3 = r.names.slice(0, 3).map(function (name, k) { return { name: name, slot: k, values: B.map(function (b) { return S.sum(r.series[k], b); }) }; });
    return section('dx', 'Diagnoses', 'Leading diagnoses recorded at consultations', lines, grid([
      figure({ title: 'Leading diagnoses, ' + winLabel(), sub: 'Count and share of all diagnoses recorded', empty: rk.total ? null : 'No diagnoses recorded in this window.',
        draw: hbars({ rows: rk.rows, what: 'Diagnoses' }), table: { head: ['Diagnosis', 'Count', 'Share'], rows: rk.rows.map(function (x) { return [x.name, int(x.value), pct(x.share)]; }) } }),
      figure({ title: 'Top three diagnoses per ' + P.one, sub: 'Count of visits with each diagnosis', empty: top3.length ? null : 'No diagnoses recorded yet.',
        legend: top3.map(function (s) { return { n: s.name, c: slot(s.slot), kind: 'line' }; }),
        draw: lines2(top3, { integer: true }), table: periodTable(top3.map(function (s) { return [s.name, function (i) { return int(s.values[i]); }]; })) })
    ]), ['A diagnosis counts once per visit, even if the consultation was saved more than once. "All other" adds up every diagnosis outside the top ten.',
      'Rising or falling counts can reflect more patients, a change in who attends, or a change in how clinicians record diagnoses; read them with the visit numbers in Patient flow.']);
  }

  function malaria() {
    var tested = B.map(function (b) { return v('mal_pos', b) + v('mal_neg', b); }), pos = vals('mal_pos'), neg = vals('mal_neg');
    var posRate = B.map(function (b, i) { return rate(pos[i], tested[i]); }), band = B.map(function (b, i) { return S.wilson(pos[i], tested[i]); });
    var lines = [];
    if (cur) lines.push(compareRate('Test positivity', v('mal_pos', cur), v('mal_pos', cur) + v('mal_neg', cur), prev ? v('mal_pos', prev) : 0, prev ? v('mal_pos', prev) + v('mal_neg', prev) : 0, 'tests positive'));
    lines.push(trendWords('Positivity', posRate.map(function (x) { return x === null ? null : x * 100; }), function (x) { return dec(x, 1) + ' percentage points'; }));
    var bt = D.bands.map(function (b) { return S.sum(D.d['malt_' + b], WIN); }), bp = D.bands.map(function (b) { return S.sum(D.d['malp_' + b], WIN); });
    var u5 = rate(bp[0], bt[0]), rest = rate(bp.slice(1).reduce(function (a, b) { return a + b; }, 0), bt.slice(1).reduce(function (a, b) { return a + b; }, 0));
    if (u5 !== null && rest !== null) {
      var t = S.twoProportions(bp[0], bt[0], bp.slice(1).reduce(function (a, b) { return a + b; }, 0), bt.slice(1).reduce(function (a, b) { return a + b; }, 0));
      lines.push('Children under 5: ' + pct(u5) + ' positive against ' + pct(rest) + ' for everyone older, over ' + winLabel() + ' (' + S.verdict(t.p) + ', ' + S.sig(t.p) + ').');
    }
    var cases = S.sum(D.d.mal_pos_visits, WIN), treated = S.sum(D.d.mal_pos_treated, WIN), am = S.sum(D.d.am_visits, WIN), conf = S.sum(D.d.am_confirmed, WIN), untested = S.sum(D.d.am_untested, WIN);
    if (cases) lines.push('Test, treat: ' + int(treated) + ' of ' + int(cases) + ' visits with a positive test (' + pct(treated / cases) + ') had an antimalarial prescribed in the same visit.');
    if (am) lines.push('Treat only when tested: ' + pct(conf / am) + ' of the ' + plural(am, 'visit') + ' with an antimalarial had a positive test; ' + plural(untested, 'visit') + ' had an antimalarial without any malaria test recorded.');
    var ageRows = D.bands.map(function (b, i) {
      var p = rate(bp[i], bt[i]), ci = S.wilson(bp[i], bt[i]);
      return { name: 'Age ' + b, value: p || 0, label: p === null ? 'no tests' : pct(p, 0) + ' of ' + int(bt[i]), slot: 0,
        tip: [{ n: 'Positive', v: int(bp[i]) }, { n: 'Tested', v: int(bt[i]) }, { n: 'Positivity', v: pct(p) + (ci ? ' (95% CI ' + pct(ci[0]) + DASH + pct(ci[1]) + ')' : '') }] };
    });
    return section('malaria', 'Malaria', 'Rapid diagnostic tests and microscopy', lines, grid([
      figure({ title: 'Malaria tests per ' + P.one + ', by result', sub: 'Rapid diagnostic test (RDT) and blood smear results',
        legend: [{ n: 'Positive', c: slot(1) }, { n: 'Negative', c: slot(0) }, progressLegend],
        draw: columns({ stacked: true, series: [{ name: 'Negative', slot: 0, values: neg }, { name: 'Positive', slot: 1, values: pos }] }),
        table: periodTable([['Tested', function (i) { return int(tested[i]); }], ['Positive', function (i) { return int(pos[i]); }], ['Negative', function (i) { return int(neg[i]); }]]) }),
      figure({ title: 'Test positivity per ' + P.one + ' with 95% confidence interval', sub: 'Share of tests that were positive; shaded band: 95% CI (Wilson)',
        legend: [{ n: 'Positivity', c: slot(1), kind: 'line' }, { n: '95% confidence interval', c: slot(1) }],
        draw: lineChart({ series: [{ name: 'Positivity', slot: 1, values: posRate, band: band, note: function (i) { return '(' + int(pos[i]) + '/' + int(tested[i]) + ')'; } }], axis: function (x) { return pct(x, 0); }, fmt: function (x) { return pct(x); }, cap: 1 }),
        table: periodTable([['Positivity', function (i) { return pct(posRate[i]); }], ['95% CI', function (i) { return band[i] ? pct(band[i][0]) + DASH + pct(band[i][1]) : DASH; }], ['Tests', function (i) { return int(tested[i]); }]]) }),
      figure({ title: 'Test positivity by age group, ' + winLabel(), sub: 'Share of tests positive (number tested)', wide: true, empty: bt.some(function (x) { return x; }) ? null : 'No malaria tests in this window.',
        draw: hbars({ rows: ageRows, note: 'Over ' + winLabel() }),
        table: { head: ['Age group', 'Tested', 'Positive', 'Positivity', '95% CI'], rows: D.bands.map(function (b, i) { var ci = S.wilson(bp[i], bt[i]); return [b, int(bt[i]), int(bp[i]), pct(rate(bp[i], bt[i])), ci ? pct(ci[0]) + DASH + pct(ci[1]) : DASH]; }) } })
    ]), ['Test positivity is the share of malaria tests that were positive. It depends on who is tested, so it measures the burden among people with suspected malaria, not how common malaria is in the community.',
      'The shaded band is the 95% confidence interval (Wilson method): with few tests the band is wide and small changes mean little. Changes between periods use a two-proportion z-test; "statistically clear" means p < 0.05.',
      '"Test, treat" follows the WHO T3 approach (test, treat, track): every suspected case tested, every confirmed case treated, and antimalarials kept for confirmed cases. Inconclusive results are left out of positivity.']);
  }

  function lab() {
    var ord = vals('lab_orders'), done = vals('lab_done');
    var tat = B.map(function (b) { return S.within(D.events.tat, b); });
    var med = tat.map(function (x) { return S.median(x); }), iqr = tat.map(function (x) { return x.length >= 2 ? [S.quantile(x, 0.25), S.quantile(x, 0.75)] : null; });
    var lines = [];
    if (cur) {
      lines.push(compareCount('Lab tests ordered', 'lab_orders'));
      lines.push(compareRate('Orders with a result recorded', v('lab_done', cur), v('lab_orders', cur), prev ? v('lab_done', prev) : 0, prev ? v('lab_orders', prev) : 0, 'completed'));
      var tc = S.within(D.events.tat, cur);
      if (tc.length) lines.push('Turnaround (order to result) ' + inP(cur) + ': median ' + hours(S.median(tc)) + ' (middle half of tests between ' + hours(S.quantile(tc, 0.25)) + ' and ' + hours(S.quantile(tc, 0.75)) + '; ' + plural(tc.length, 'test') + ').');
    }
    var waiting = S.sum(D.d.lab_orders, WIN) - S.sum(D.d.lab_done, WIN);
    if (waiting > 0) lines.push(plural(waiting, 'order') + ' placed in ' + winLabel() + ' have no result recorded in the same visit yet.');
    var rk = ranked(D.rank.tests);
    return section('lab', 'Laboratory', 'Orders, completion and turnaround', lines, grid([
      figure({ title: 'Lab tests ordered and completed per ' + P.one, sub: 'Completed: a result recorded in the same visit',
        legend: [{ n: 'Ordered', c: slot(0) }, { n: 'Completed', c: slot(2) }, progressLegend],
        draw: columns({ series: [{ name: 'Ordered', slot: 0, values: ord }, { name: 'Completed', slot: 2, values: done }] }),
        table: periodTable([['Ordered', function (i) { return int(ord[i]); }], ['Completed', function (i) { return int(done[i]); }], ['Completion', function (i) { return pct(rate(done[i], ord[i])); }]]) }),
      figure({ title: 'Turnaround time per ' + P.one, sub: 'Median hours from order to result; band: middle half of tests (25th' + DASH + '75th centile)',
        legend: [{ n: 'Median', c: slot(3), kind: 'line' }, { n: 'Middle half of tests', c: slot(3) }],
        draw: lineChart({ series: [{ name: 'Median', slot: 3, values: med, band: iqr, note: function (i) { return '(' + plural(tat[i].length, 'test') + ')'; } }], axis: function (x) { return dec(x, x < 10 ? 1 : 0) + ' h'; }, fmt: hours }),
        table: periodTable([['Median', function (i) { return hours(med[i]); }], ['25th' + DASH + '75th centile', function (i) { return iqr[i] ? hours(iqr[i][0]) + DASH + hours(iqr[i][1]) : DASH; }], ['Tests', function (i) { return int(tat[i].length); }]]) }),
      figure({ title: 'Most requested tests, ' + winLabel(), sub: 'Orders and share of all lab orders', wide: true, empty: rk.total ? null : 'No lab orders in this window.',
        draw: hbars({ rows: rk.rows, what: 'Orders' }), table: { head: ['Test', 'Orders', 'Share'], rows: rk.rows.map(function (x) { return [x.name, int(x.value), pct(x.share)]; }) } })
    ]), ['An order counts as completed when a result for the same test is recorded in the same visit. Turnaround runs from the moment the doctor placed the order to the moment the result was recorded.',
      'Turnaround uses medians, not averages: one sample left overnight would distort an average. The band shows where the middle half of tests fell.']);
  }

  function vitals() {
    var tn = vals('temp_n'), fv = vals('fever_n'), bn = vals('bp_n'), hn = vals('htn_n');
    var fr = B.map(function (b, i) { return rate(fv[i], tn[i]); }), hr = B.map(function (b, i) { return rate(hn[i], bn[i]); });
    var lines = [];
    if (cur) {
      lines.push(compareRate('Temperatures in the fever range (' + String.fromCharCode(8805) + '38.0 ' + String.fromCharCode(176) + 'C)', v('fever_n', cur), v('temp_n', cur), prev ? v('fever_n', prev) : 0, prev ? v('temp_n', prev) : 0, 'readings'));
      lines.push(compareRate('Blood pressure readings at or above 140/90 mmHg', v('htn_n', cur), v('bp_n', cur), prev ? v('htn_n', prev) : 0, prev ? v('bp_n', prev) : 0, 'readings'));
      var vis = v('visits', cur);
      if (vis) lines.push('Screening coverage: temperature recorded ' + int(v('temp_n', cur)) + ' times and blood pressure ' + int(v('bp_n', cur)) + ' times for ' + plural(vis, 'outpatient visit') + ' ' + inP(cur) + '.');
    }
    return section('vitals', 'Vital signs', 'Fever and raised blood pressure among recorded readings', lines, grid([
      figure({ title: 'Fever and raised blood pressure per ' + P.one, sub: 'Share of readings: temperature ' + String.fromCharCode(8805) + '38.0 ' + String.fromCharCode(176) + 'C; BP ' + String.fromCharCode(8805) + '140 systolic or ' + String.fromCharCode(8805) + '90 diastolic', wide: true,
        legend: [{ n: 'Fever (of temperature readings)', c: slot(1), kind: 'line' }, { n: 'Raised BP (of BP readings)', c: slot(0), kind: 'line' }],
        draw: lineChart({ series: [{ name: 'Fever', slot: 1, values: fr, note: function (i) { return '(' + int(fv[i]) + '/' + int(tn[i]) + ')'; } }, { name: 'Raised BP', slot: 0, values: hr, note: function (i) { return '(' + int(hn[i]) + '/' + int(bn[i]) + ')'; } }], axis: function (x) { return pct(x, 0); }, fmt: function (x) { return pct(x); }, cap: 1 }),
        table: periodTable([['Temperature readings', function (i) { return int(tn[i]); }], ['Fever', function (i) { return pct(fr[i]); }], ['BP readings', function (i) { return int(bn[i]); }], ['Raised BP', function (i) { return pct(hr[i]); }]]) })
    ]), ['These are shares of readings taken, not of patients: a patient measured twice counts twice. A single raised blood pressure reading is not a diagnosis of hypertension.',
      'Thresholds: fever at 38.0 ' + String.fromCharCode(176) + 'C or above; raised blood pressure at 140 mmHg systolic or 90 mmHg diastolic or above, measured in the same Vitals entry.']);
  }

  function wards() {
    var nb = beds(), bd = vals('bed_days');
    var occ = B.map(function (b, i) { return nb && b.days ? bd[i] / (nb * b.days) : null; });
    var adm = vals('adm'), dis = vals('dis');
    var lines = [];
    if (cur && nb) {
      lines.push('Bed occupancy ' + inP(cur) + ': ' + pct(occ[B.indexOf(cur)]) + ' of ' + plural(nb, 'bed') + (prev ? ', against ' + pct(occ[B.indexOf(prev)]) + ' ' + inP(prev) : '') + '. Above about 85% beds are hard to find for new admissions.');
      lines.push(compareCount('Admissions', 'adm'));
      var ls = S.within(D.events.los, cur);
      if (ls.length) lines.push('Length of stay for patients discharged ' + inP(cur) + ': median ' + dec(S.median(ls), 1) + ' days (middle half ' + dec(S.quantile(ls, 0.25), 1) + DASH + dec(S.quantile(ls, 0.75), 1) + ' days; ' + plural(ls.length, 'discharge') + ').');
      if (v('dis', cur)) lines.push('Bed turnover: ' + dec(v('dis', cur) / nb, 2) + ' discharges per bed ' + inP(cur) + '.');
    }
    var wardRows = (D.wards || []).map(function (w, k) {
      var used = S.sum(D.d['bd_' + k], WIN), o = w.beds && WIN.days ? used / (w.beds * WIN.days) : 0;
      return { name: w.name, value: o, label: pct(o, 0) + ' of ' + w.beds, slot: 0, tip: [{ n: 'Occupancy', v: pct(o) }, { n: 'Bed-days used', v: dec(used, 1) }, { n: 'Beds', v: int(w.beds) }] };
    });
    var busiest = wardRows.slice().sort(function (a, b) { return b.value - a.value; })[0];
    if (busiest && busiest.value > 0) lines.push('Busiest ward over ' + winLabel() + ': ' + busiest.name + ' at ' + pct(busiest.value) + ' occupancy.');
    return section('wards', 'Wards', plural(nb, 'bed') + ' in ' + plural((D.wards || []).length, 'ward'), lines, grid([
      figure({ title: 'Bed occupancy per ' + P.one, sub: 'Bed-days used / (beds ' + TIMES + ' days); dashed line: 85%',
        legend: [{ n: 'Occupancy', c: slot(0), kind: 'line' }, { n: '85% reference', kind: 'dash' }],
        draw: lineChart({ series: [{ name: 'Occupancy', slot: 0, values: occ }], axis: function (x) { return pct(x, 0); }, fmt: function (x) { return pct(x); }, refs: [{ value: 0.85, label: '85%' }], cap: 1 }),
        table: periodTable([['Occupancy', function (i) { return pct(occ[i]); }], ['Bed-days', function (i) { return dec(bd[i], 1); }]]) }),
      figure({ title: 'Admissions and discharges per ' + P.one, sub: 'Count of admission and discharge events',
        legend: [{ n: 'Admissions', c: slot(0) }, { n: 'Discharges', c: slot(2) }, progressLegend],
        draw: columns({ series: [{ name: 'Admissions', slot: 0, values: adm }, { name: 'Discharges', slot: 2, values: dis }] }),
        table: periodTable([['Admissions', function (i) { return int(adm[i]); }], ['Discharges', function (i) { return int(dis[i]); }]]) }),
      figure({ title: 'Occupancy by ward, ' + winLabel(), sub: 'Share of the ward\'s bed-days used', wide: true, empty: wardRows.length ? null : 'No wards set up.',
        draw: hbars({ rows: wardRows, what: 'Occupancy' }), table: { head: ['Ward', 'Beds', 'Occupancy'], rows: wardRows.map(function (r, k) { return [r.name, int(D.wards[k].beds), pct(r.value)]; }) } })
    ]), ['Occupancy adds up the hours each bed was assigned to a patient. Length of stay runs from admission to discharge; medians are used because a few long stays would distort an average.',
      'Bed turnover is discharges per bed: high turnover with high occupancy signals pressure on the wards.']);
  }

  function appts() {
    var att = B.map(function (b) { return v('appt_CheckedIn', b) + v('appt_Completed', b); }), miss = vals('appt_Missed'), canc = vals('appt_Cancelled'), sched = vals('appt_Scheduled');
    var due = vals('appt_due'), came = vals('appt_attended'), ar = B.map(function (b, i) { return rate(came[i], due[i]); }), band = B.map(function (b, i) { return S.wilson(came[i], due[i]); });
    var lines = [];
    if (cur) {
      lines.push(compareRate('Attendance (kept appointments)', v('appt_attended', cur), v('appt_due', cur), prev ? v('appt_attended', prev) : 0, prev ? v('appt_due', prev) : 0, 'attended'));
      if (v('appt_Missed', cur)) lines.push(plural(v('appt_Missed', cur), 'appointment') + ' marked missed ' + inP(cur) + '.');
    }
    var rk = ranked(D.rank.services);
    if (rk.rows.length) lines.push('Most booked service over ' + winLabel() + ': ' + rk.rows[0].name + ' (' + pct(rk.rows[0].share) + ' of bookings).');
    return section('appts', 'Appointments', 'Bookings and attendance', lines, grid([
      figure({ title: 'Appointments per ' + P.one + ', by status', sub: 'By appointment date',
        legend: [{ n: 'Attended', c: slot(2) }, { n: 'Missed', c: slot(1) }, { n: 'Cancelled', c: slot(3) }, { n: 'Scheduled', c: slot(0) }, progressLegend],
        draw: columns({ stacked: true, series: [{ name: 'Attended', slot: 2, values: att }, { name: 'Missed', slot: 1, values: miss }, { name: 'Cancelled', slot: 3, values: canc }, { name: 'Scheduled', slot: 0, values: sched }] }),
        table: periodTable([['Attended', function (i) { return int(att[i]); }], ['Missed', function (i) { return int(miss[i]); }], ['Cancelled', function (i) { return int(canc[i]); }], ['Scheduled', function (i) { return int(sched[i]); }]]) }),
      figure({ title: 'Attendance rate per ' + P.one, sub: 'Attended / appointments already due (not cancelled); band: 95% CI',
        legend: [{ n: 'Attendance', c: slot(2), kind: 'line' }, { n: '95% confidence interval', c: slot(2) }],
        draw: lineChart({ series: [{ name: 'Attendance', slot: 2, values: ar, band: band, note: function (i) { return '(' + int(came[i]) + '/' + int(due[i]) + ')'; } }], axis: function (x) { return pct(x, 0); }, fmt: function (x) { return pct(x); }, cap: 1 }),
        table: periodTable([['Attendance', function (i) { return pct(ar[i]); }], ['Due', function (i) { return int(due[i]); }], ['Attended', function (i) { return int(came[i]); }]]) }),
      figure({ title: 'Bookings by service, ' + winLabel(), sub: 'Appointments not cancelled', wide: true, empty: rk.total ? null : 'No appointments in this window.',
        draw: hbars({ rows: rk.rows, what: 'Bookings' }), table: { head: ['Service', 'Bookings', 'Share'], rows: rk.rows.map(function (x) { return [x.name, int(x.value), pct(x.share)]; }) } })
    ]), ['Attendance counts appointments checked in or completed, among appointments whose time has passed and that were not cancelled. "Scheduled" in a past period means the appointment was never updated after its date.',
      'Appointments for future dates are not in these charts until their date arrives.']);
  }

  function rx() {
    var dro = vals('drug_orders'), cons = vals('consultations'), per = B.map(function (b, i) { return rate(dro[i], cons[i]); });
    var lines = [];
    if (cur) {
      lines.push(compareCount('Medicines prescribed', 'drug_orders', 'items'));
      var c1 = v('consultations', cur), r1 = v('rx_visits', cur);
      if (c1) lines.push('Average ' + dec(v('drug_orders', cur) / c1, 2) + ' medicines per consultation ' + inP(cur) + '; ' + plural(r1, 'visit') + ' received at least one prescription.');
    }
    var rk = ranked(D.rank.drugs);
    if (rk.rows.length) lines.push('Most prescribed over ' + winLabel() + ': ' + rk.rows[0].name + ' (' + pct(rk.rows[0].share) + ' of prescriptions).');
    return section('rx', 'Prescribing', 'Medicines ordered at consultations', lines, grid([
      figure({ title: 'Most prescribed medicines, ' + winLabel(), sub: 'Prescriptions and share of all prescriptions', empty: rk.total ? null : 'No prescriptions in this window.',
        draw: hbars({ rows: rk.rows, what: 'Prescriptions' }), table: { head: ['Medicine', 'Prescriptions', 'Share'], rows: rk.rows.map(function (x) { return [x.name, int(x.value), pct(x.share)]; }) } }),
      figure({ title: 'Medicines per consultation, per ' + P.one, sub: 'Prescription items / consultations',
        legend: [{ n: 'Medicines per consultation', c: slot(4), kind: 'line' }],
        draw: lineChart({ series: [{ name: 'Per consultation', slot: 4, values: per, note: function (i) { return '(' + int(dro[i]) + ' items, ' + int(cons[i]) + ' consultations)'; } }], axis: function (x) { return dec(x, 1); }, fmt: function (x) { return dec(x, 2); } }),
        table: periodTable([['Items', function (i) { return int(dro[i]); }], ['Consultations', function (i) { return int(cons[i]); }], ['Per consultation', function (i) { return per[i] === null ? DASH : dec(per[i], 2); }]]) })
    ]), ['Each medicine line on a prescription counts as one item. The WHO prescribing indicators suggest watching the average number of medicines per encounter; higher numbers can signal polypharmacy.',
      'See the Malaria section for how antimalarial prescriptions match positive tests.']);
  }

  function money() {
    var inv = vals('inv_amt'), pay = vals('pay_amt'), cr = B.map(function (b, i) { return inv[i] > 0 ? pay[i] / inv[i] : null; });
    var lines = [];
    if (cur) {
      var a = v('inv_amt', cur), b = prev ? v('inv_amt', prev) : null;
      lines.push('Invoiced ' + inP(cur) + ': ' + ugx(a) + (b !== null && b > 0 ? ' (' + changeWords((a / cur.days) / (b / prev.days) - 1) + ' per day from ' + ugx(b) + ' ' + inP(prev) + ')' : '') + '.');
      var p = v('pay_amt', cur), n = v('inv_n', cur);
      lines.push('Collected: ' + ugx(p) + (a ? ' (' + pct(p / a, 0) + ' of the amount invoiced in the same ' + P.one + ')' : '') + '.');
      if (n) lines.push('Average invoice: ' + ugx(a / n) + ' across ' + plural(n, 'invoice') + '.');
    }
    lines.push('Unpaid balance on all invoices now: ' + ugx(D.now.due) + '.');
    var rk = ranked(D.rank.items, function (x) { return 'UGX ' + ugxShort(x); });
    return section('money', 'Billing', 'Invoices and payments (UGX)', lines, grid([
      figure({ title: 'Invoiced and collected per ' + P.one, sub: 'UGX; by invoice date and payment date',
        legend: [{ n: 'Invoiced', c: slot(0) }, { n: 'Collected', c: slot(2) }, progressLegend],
        draw: columns({ series: [{ name: 'Invoiced', slot: 0, values: inv }, { name: 'Collected', slot: 2, values: pay }], axis: ugxShort, fmt: ugx }),
        table: periodTable([['Invoiced', function (i) { return ugx(inv[i]); }], ['Collected', function (i) { return ugx(pay[i]); }], ['Collected / invoiced', function (i) { return pct(cr[i], 0); }]]) }),
      figure({ title: 'Revenue by item, ' + winLabel(), sub: 'Amount invoiced per billed item', empty: rk.total ? null : 'No invoices in this window.',
        draw: hbars({ rows: rk.rows, what: 'Invoiced' }), table: { head: ['Item', 'Invoiced (UGX)', 'Share'], rows: rk.rows.map(function (x) { return [x.name, int(x.value), pct(x.share)]; }) } })
    ]), ['Invoiced amounts are counted on the invoice date and payments on the payment date, so a bill raised at the end of one period and paid in the next shows in different periods.',
      'Amounts are in Uganda shillings as recorded in Billing; item totals are before any invoice-level discount.']);
  }

  function methods() {
    var defs = [
      ['Periods', 'Daily, weekly (Monday to Sunday), monthly and quarterly periods in East Africa Time. The period in progress is shown faded and never used for comparisons; comparisons use the last complete period and the one before it.'],
      ['Custom period', 'Any first and last day picked on the calendar. Its totals are compared with the same number of days just before it; the charts break it down by day (up to two months), week (up to eight months), month or quarter. Periods cut by the chosen dates are marked "part" and left out of trends.'],
      ['Comparing counts', 'Counts are compared as daily rates with an exact conditional binomial test (are the two daily rates the same?). This allows for periods of different length.'],
      ['Comparing rates', 'Proportions such as test positivity are compared with a two-proportion z-test, and reported in percentage points.'],
      ['Confidence intervals', '95% intervals for proportions use the Wilson score method, which stays sensible for small numbers and for 0% or 100%.'],
      ['Trends', 'A least-squares line across the complete periods on screen; the trend is called rising or falling only when its slope differs from zero with p < 0.05.'],
      ['Statistically clear', 'p < 0.05: a difference this large would be unusual if nothing had really changed. It does not by itself mean the change matters clinically, and with many comparisons on one page some "clear" results are expected by chance.'],
      ['Medians', 'Turnaround times and lengths of stay are summarised with the median and the middle half (25th to 75th centile), which are not distorted by a few extreme values.'],
      ['Data source', 'Counts come from the clinical record (visits, consultations, diagnoses, lab orders and results, vital signs, admissions, appointments, prescriptions) and from Billing. The page is live: the server checks the records every 20 seconds and recalculates as soon as anything changed, and the page picks the new figures up by itself. No names, numbers or other patient details leave the databases: this page receives daily totals only.']
    ];
    var gen = new Date(D.generated);
    var body = h('dl', { class: 'bs-defs' }, defs.reduce(function (a, d) { return a.concat([h('dt', { text: d[0] }), h('dd', { text: d[1] })]); }, []));
    return section('methods', 'Methods and definitions', 'Prepared ' + gen.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), [], body, null);
  }

  // ---------- render ----------
  // a custom range kept inside the data; the default is the last 30 days
  function cleanRange(r) {
    var lo = D.first, hi = D.last, f = r && r.from, t = r && r.to;
    if (!f || !t) { t = hi; f = S.addDays(hi, -29); }
    if (f < lo) f = lo; if (t > hi) t = hi; if (f > hi) f = hi; if (t < lo) t = lo;
    if (f > t) { var x = f; f = t; t = x; }
    return { from: f, to: t };
  }
  function render() {
    if (G === 'custom') {
      RANGE = cleanRange(RANGE);
      var unit = S.rangeUnit(RANGE.from, RANGE.to), pair = S.rangePair(D, RANGE.from, RANGE.to);
      P = { n: 0, name: 'Custom', one: PERIODS[unit].one, span: 'chosen period (' + S.rangeLabel(RANGE.from, RANGE.to) + ')' };
      B = S.rangeBuckets(D, RANGE.from, RANGE.to, unit); C = B.filter(function (b) { return b.complete; });
      cur = pair.cur; prev = pair.prev;
    } else {
      P = PERIODS[G]; B = S.buckets(D, G, P.n); C = B.filter(function (b) { return b.complete; });
      cur = C[C.length - 1] || null; prev = C[C.length - 2] || null;
    }
    WIN = { from: B[0].from, to: B[B.length - 1].to, days: B[B.length - 1].to - B[0].from + 1 };
    RENDER = []; SUMMARY = [];
    var main = document.getElementById('bs');
    var y = window.scrollY;
    main.textContent = '';
    var seg = h('div', { class: 'bs-seg', role: 'radiogroup', 'aria-label': 'Period' }, Object.keys(PERIODS).map(function (k) {
      return h('button', { type: 'button', role: 'radio', 'aria-checked': k === G ? 'true' : 'false', text: PERIODS[k].name, onclick: function () { setPeriod(k); } });
    }));
    // Custom: pick the first and last day on the calendar (inside the data); the page redraws as soon as a date changes
    var pick = null;
    if (G === 'custom') {
      var dateBox = function (id, text, val) {
        var inp = h('input', { type: 'date', id: id, value: val, min: D.first, max: D.last, required: '' });
        inp.addEventListener('change', function () {
          if (!/^\d{4}-\d\d-\d\d$/.test(inp.value)) return;
          var r = { from: document.getElementById('bs-from').value, to: document.getElementById('bs-to').value };
          if (!r.from || !r.to) return;
          RANGE = cleanRange(r); try { localStorage.setItem('vipers.statsRange', JSON.stringify(RANGE)); } catch (e) {}
          render(); var again = document.getElementById(id); if (again) again.focus();
        });
        return h('label', { class: 'bs-date', for: id }, [h('span', { text: text }), inp]);
      };
      pick = h('div', { class: 'bs-range', role: 'group', 'aria-label': 'Custom period' }, [
        dateBox('bs-from', 'From', RANGE.from), dateBox('bs-to', 'To', RANGE.to),
        h('span', { class: 'bs-note', text: 'Shown by ' + P.one + '. Data from ' + S.label(D.first, 'day', true) + ' to today.' })]);
    }
    main.appendChild(h('div', { class: 'bs-hero' }, [
      h('div', {}, [h('h1', { text: 'Biostatistics' }),
        h('p', { text: 'Clinical and operational analysis of VIPERS HOSPITAL: patient flow, diagnoses, malaria, laboratory, vital signs, wards, appointments, prescribing and billing, with trends and tests of change.' }),
        h('div', { class: 'bs-meta' }, [paintLive(h('span', { id: 'bs-live' })),
          h('span', { class: 'bs-pill', text: 'Showing the ' + P.span }),
          D.demo ? h('span', { class: 'bs-pill bs-demo', text: 'Fictional demo data' }) : null])]),
      h('div', { class: 'bs-controls' }, [seg, pick, h('span', { class: 'bs-note', text: 'Live: updates by itself as staff work. Ask Vipers AI can explain any figure on this page.' })])
    ]));
    main.appendChild(h('nav', { class: 'bs-index', 'aria-label': 'Sections' }, SECTIONS.map(function (s) { return h('a', { href: '#sec-' + s[0], text: s[1] }); })));
    [overview, flow, people, diagnoses, malaria, lab, vitals, wards, appts, rx, money, methods].forEach(function (f) {
      try { main.appendChild(f()); } catch (e) { main.appendChild(h('section', { class: 'bs-sec' }, [h('p', { class: 'bs-empty', text: 'This section could not be prepared (' + e.message + ').' })])); }
    });
    main.appendChild(h('footer', { class: 'bs-end' }, [h('strong', { text: 'End of report' }),
      'Figures from ' + S.label(D.first, 'day', true) + ' to ' + S.label(D.last, 'day', true) + '. ',
      h('a', { href: '#bs', onclick: function (e) { e.preventDefault(); window.scrollTo({ top: 0 }); }, text: 'Back to top' })]));
    main.setAttribute('aria-busy', 'false');
    RENDER.forEach(function (f) { try { f(); } catch (e) { /* one chart never breaks the page */ } });
    window.scrollTo(0, y);
    window.VIPERS_STATS = { period: G === 'custom' ? 'Custom: ' + cur.long : P.name, lines: SUMMARY.slice() };
    watchIndex();
  }
  function paintLive(p) {
    var t = new Date(D.generated).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) + ' EAT';
    p.className = 'bs-pill bs-live' + (LIVE_ERR ? ' bs-stale' : '');
    p.textContent = LIVE_ERR ? 'Not updating ' + DASH + ' figures from ' + t : 'Live ' + DASH + ' updated ' + t;
    p.title = LIVE_ERR ? 'The last check failed (' + LIVE_ERR + '). The figures shown are from ' + t + '; the page keeps trying every 20 seconds.'
      : 'Checked every 20 seconds; new work shows within about half a minute';
    p.setAttribute('role', 'status');
    return p;
  }
  function setPeriod(k) {
    if (!PERIODS[k] || k === G) return;
    G = k; try { localStorage.setItem('vipers.statsPeriod', k); } catch (e) {}
    render();
  }
  var indexObs = null;
  function watchIndex() {
    if (!('IntersectionObserver' in window)) return;
    if (indexObs) indexObs.disconnect();
    var links = {}; Array.prototype.forEach.call(document.querySelectorAll('.bs-index a'), function (a) { links[a.getAttribute('href').slice(1)] = a; });
    indexObs = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        for (var k in links) links[k].classList.toggle('bs-here', k === e.target.id);
      });
    }, { rootMargin: '-110px 0px -70% 0px' });
    Array.prototype.forEach.call(document.querySelectorAll('.bs-sec'), function (s) { indexObs.observe(s); });
  }
  var resizeT = null;
  window.addEventListener('resize', function () { clearTimeout(resizeT); resizeT = setTimeout(function () { if (D) RENDER.forEach(function (f) { try { f(); } catch (e) {} }); }, 150); });

  function status(title, text, link) {
    var main = document.getElementById('bs');
    main.textContent = '';
    main.appendChild(h('div', { class: 'bs-status' }, [h('h1', { text: title }), h('p', { text: text }), link ? h('a', { href: link[1], text: link[0] }) : null]));
    main.setAttribute('aria-busy', 'false');
  }
  function load(first) {
    var my = ++SEQ;
    fetch(DATA_URL, { credentials: 'same-origin', cache: 'no-cache', headers: { Accept: 'application/json' } }).then(function (r) {
      if (my < DONE) return;                                                   // a newer check already answered
      if (r.status === 401 || r.status === 403) {
        DONE = my; SHOWING = 'status'; forget();
        return r.status === 401 ? status('Please sign in', 'Biostatistics is available to signed-in staff.', ['Go to sign in', '/bahmni/home/index.html#/login'])
          : status('Not available for this account', 'Your role does not include Biostatistics. An administrator can add the "app:vipers-biostatistics" privilege to your role (doctors and administrators have it).', ['Back to Home', '/bahmni-v2/home/']);
      }
      if (!r.ok) {
        DONE = my;
        if (first || !D || SHOWING !== 'report') { SHOWING = 'status'; return status('Figures not ready yet', 'The statistics are being prepared. Please try again in a minute.', ['Try again', location.pathname]); }
        return stale('the server answered HTTP ' + r.status);                 // keep the figures, but say they are not current
      }
      return r.json().then(function (j) {
        if (my < DONE) return;
        DONE = my;
        if (!(j && j.d && j.days)) return SHOWING === 'report' ? stale('the figures could not be read') : null;
        if (D && SHOWING === 'report') {
          // an older build never replaces a newer one (a slow answer can arrive after a faster, later one)
          if (j.generated && D.generated && Date.parse(j.generated) < Date.parse(D.generated)) return;
          if (j.generated === D.generated) return stale(null);                // nothing new: live again if a check had failed
          if (!first && picking()) { PENDING = j; setTimeout(flush, PICK_MS); return; }   // picking dates right now: redraw just after
        }
        apply(j);                                                              // also after a sign-in or error screen, even if unchanged
      });
    }).catch(function () {
      if (my < DONE) return;
      DONE = my;
      if (first || !D || SHOWING !== 'report') { SHOWING = 'status'; return status('Could not load the figures', 'Check the connection and try again.', ['Try again', location.pathname]); }
      stale('no answer from the server');
    });
  }
  // SEQ/DONE: only the newest check's answer counts. SHOWING: 'report' once figures are on screen, 'status' for a
  // sign-in or error screen. LIVE_ERR: why the last check failed (the Live label then says the figures are not current).
  var SEQ = 0, DONE = 0, SHOWING = 'none', LIVE_ERR = null;
  function stale(why) {
    LIVE_ERR = why || null;
    var p = document.getElementById ? document.getElementById('bs-live') : null;
    if (p) paintLive(p);
  }
  // New figures wait only while someone is actually choosing dates (a key, click or change in the
  // last few seconds); a date box that merely keeps the focus afterwards must not stop live updates.
  var PENDING = null, lastPick = 0, PICK_MS = 8000;
  function rangeInput(a) { return a && a.closest && a.closest('.bs-range') ? a : null; }
  function picking() { return !!rangeInput(document.activeElement) && Date.now() - lastPick < PICK_MS; }
  function apply(j) {
    var list = document.querySelectorAll('.bs-range input'), a = rangeInput(document.activeElement);
    var idx = a ? Array.prototype.indexOf.call(list, a) : -1;
    PENDING = null; LIVE_ERR = null; D = j; SHOWING = 'report'; render();
    if (idx >= 0) { var n = document.querySelectorAll('.bs-range input')[idx]; if (n) try { n.focus({ preventScroll: true }); } catch (e) { n.focus(); } }
  }
  // No access (signed out, or the role changed): nothing read before may come back on screen, not from a waiting redraw, a resize
  // or the AI's key figures. Only a new answer from the server shows figures again (Codex audit 23 Dec 2026).
  function forget() { PENDING = null; D = null; LIVE_ERR = null; SUMMARY = []; RENDER = []; try { delete window.VIPERS_STATS; } catch (e) { window.VIPERS_STATS = undefined; } }
  function flush() { if (!PENDING || SHOWING !== 'report') return; if (picking()) setTimeout(flush, 2000); else apply(PENDING); }
  ['input', 'change', 'keydown', 'pointerdown'].forEach(function (ev) {
    document.addEventListener(ev, function (e) { if (rangeInput(e.target)) lastPick = Date.now(); }, true);
  });
  document.addEventListener('focusout', function () { setTimeout(function () { if (PENDING && SHOWING === 'report' && !picking()) apply(PENDING); }, 50); });
  function start() {
    if (!S) return status('Biostatistics could not start', 'A required file did not load. Please reload the page.', ['Reload', location.pathname]);
    load(true);
    setInterval(function () { if (!document.hidden) load(false); }, REFRESH_MS);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && SHOWING !== 'none') load(false); });   // back on the tab: catch up now
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
