/* VIPERS HOSPITAL Biostatistics - calculation core.
 * Pure functions only (no page access), shared by the Biostatistics page and the unit tests (tests/unit-stats.js).
 * Input is the daily data built by scripts/stats-build.py: dense per-day series from `first` to `last`.
 * ASCII only. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.VStats = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var DAY = 86400000;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ---------- dates (UTC arithmetic on calendar days: no time zone can shift a day) ----------
  function parse(s) { var p = s.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function iso(t) { return new Date(t).toISOString().slice(0, 10); }
  function addDays(s, n) { return iso(parse(s) + n * DAY); }
  function dayDiff(a, b) { return Math.round((parse(b) - parse(a)) / DAY); }
  // first day of the period that contains day s
  function periodStart(s, g) {
    var d = new Date(parse(s));
    if (g === 'day') return s;
    if (g === 'week') return addDays(s, -((d.getUTCDay() + 6) % 7));            // ISO weeks start on Monday
    if (g === 'month') return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
    if (g === 'quarter') return iso(Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1));
    throw new Error('unknown period ' + g);
  }
  function nextStart(s, g) {
    var d = new Date(parse(s));
    if (g === 'day') return addDays(s, 1);
    if (g === 'week') return addDays(s, 7);
    if (g === 'month') return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 3, 1));
  }
  function label(s, g, long) {
    var d = new Date(parse(s)), m = MONTHS[d.getUTCMonth()], y = d.getUTCFullYear();
    if (g === 'day') return d.getUTCDate() + ' ' + m + (long ? ' ' + y : '');
    if (g === 'week') { var e = new Date(parse(addDays(s, 6))); return (long ? 'Week of ' : '') + d.getUTCDate() + ' ' + m + (long ? ' - ' + e.getUTCDate() + ' ' + MONTHS[e.getUTCMonth()] + ' ' + e.getUTCFullYear() : ''); }
    if (g === 'month') return m + ' ' + (long ? y : String(y).slice(2));
    return 'Q' + (Math.floor(d.getUTCMonth() / 3) + 1) + ' ' + (long ? y : String(y).slice(2));
  }

  // The last `count` periods of size g that end with the period holding data.last. Each bucket knows its day-index
  // range inside the data (clipped to the data window), how many of its days have data, and whether it is complete:
  // the period holding the last day is still in progress (today is not over), and a period the data window starts
  // inside of is partial.
  function buckets(data, g, count) {
    var out = [], s = periodStart(data.last, g);
    for (var k = 0; k < count; k++) {
      var e = addDays(nextStart(s, g), -1), lo = dayDiff(data.first, s), hi = dayDiff(data.first, e);
      if (hi < 0) break;                                       // period entirely before the data
      var length = hi - lo + 1, a = Math.max(lo, 0), b = Math.min(hi, data.days - 1);
      out.unshift({ start: s, end: e, from: a, to: b, days: b - a + 1, length: length,
        current: k === 0, complete: k !== 0 && lo >= 0,
        label: label(s, g), long: label(s, g, true) });
      s = periodStart(addDays(s, -1), g);
    }
    return out;
  }
  // "3 Nov - 20 Nov 2026" (or one day: "3 Nov 2026")
  function rangeLabel(a, z) {
    var d1 = new Date(parse(a)), d2 = new Date(parse(z));
    if (a === z) return label(a, 'day', true);
    return d1.getUTCDate() + ' ' + MONTHS[d1.getUTCMonth()] + (d1.getUTCFullYear() !== d2.getUTCFullYear() ? ' ' + d1.getUTCFullYear() : '') +
      ' - ' + d2.getUTCDate() + ' ' + MONTHS[d2.getUTCMonth()] + ' ' + d2.getUTCFullYear();
  }
  // the breakdown that suits a chosen range: days up to two months, weeks up to eight months, then months, then quarters
  function rangeUnit(from, to) {
    var n = dayDiff(from, to) + 1;
    return n <= 62 ? 'day' : n <= 245 ? 'week' : n <= 730 ? 'month' : 'quarter';
  }
  // A custom range from..to (inclusive ISO days), cut into periods of size g. Periods are clipped to the range and to
  // the data; a clipped period is "part" (not complete), the one holding data.last is in progress, and only whole,
  // finished periods count as complete (the same rules as buckets()).
  function rangeBuckets(data, from, to, g) {
    var out = [], s = periodStart(from, g);
    while (s <= to) {
      var e = addDays(nextStart(s, g), -1), a = s < from ? from : s, z = e > to ? to : e;
      var lo = dayDiff(data.first, a), hi = dayDiff(data.first, z), A = Math.max(lo, 0), Z = Math.min(hi, data.days - 1);
      if (Z >= A) {
        var whole = a === s && z === e, current = a <= data.last && data.last <= z;
        out.push({ start: a, end: z, from: A, to: Z, days: Z - A + 1, length: dayDiff(a, z) + 1, current: current,
          complete: whole && !current && lo >= 0, label: whole ? label(s, g) : label(a, 'day'), long: whole ? label(s, g, true) : rangeLabel(a, z) });
      }
      s = nextStart(s, g);
    }
    return out;
  }
  // the whole chosen range as one period, and the period of the same length just before it (for comparisons)
  function rangePair(data, from, to) {
    var n = dayDiff(from, to) + 1, last = to < data.last ? to : data.last;
    var one = function (a, z, tag) {
      var A = Math.max(dayDiff(data.first, a), 0), Z = Math.min(dayDiff(data.first, z), data.days - 1);
      return Z >= A ? { start: a, end: z, from: A, to: Z, days: Z - A + 1, length: dayDiff(a, z) + 1, complete: true,
        current: a <= data.last && data.last <= z, label: tag, long: rangeLabel(a, z) } : null;
    };
    var cur = one(from, last, 'chosen period'), pz = addDays(from, -1), pa = addDays(from, -n);
    var prev = pz < data.first ? null : one(pa < data.first ? data.first : pa, pz, 'the ' + n + ' days before');
    if (prev && pa < data.first) prev.complete = false;   // only part of the comparison period has data
    return { cur: cur, prev: prev };
  }
  function sum(arr, b) { var t = 0; if (!arr) return 0; for (var i = b.from; i <= b.to; i++) t += arr[i] || 0; return t; }
  function sums(arr, bs) { return bs.map(function (b) { return sum(arr, b); }); }
  // events: [[dayIndex, value], ...] -> values falling in bucket b
  function within(events, b) { var o = []; (events || []).forEach(function (e) { if (e[0] >= b.from && e[0] <= b.to) o.push(e[1]); }); return o; }

  // ---------- descriptive statistics ----------
  function quantile(values, q) {
    if (!values.length) return null;
    var v = values.slice().sort(function (a, b) { return a - b; }), pos = (v.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return v[lo] + (v[hi] - v[lo]) * (pos - lo);
  }
  function median(values) { return quantile(values, 0.5); }
  function ratio(k, n) { return n > 0 ? k / n : null; }

  // ---------- inference ----------
  function normCdf(z) {   // Abramowitz-Stegun 7.1.26 via erf, |error| < 1.5e-7
    var x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
    var erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
    return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
  }
  // Wilson score interval for a proportion k/n (stays inside 0..1 and behaves for small n and for 0 or n events)
  function wilson(k, n, z) {
    if (!(n > 0)) return null;
    z = z || 1.959964;
    var p = k / n, z2 = z * z, den = 1 + z2 / n, mid = (p + z2 / (2 * n)) / den;
    var half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / den;
    return [Math.max(0, mid - half), Math.min(1, mid + half)];
  }
  // two proportions (pooled z-test); p is two-sided
  function twoProportions(k1, n1, k2, n2) {
    if (!(n1 > 0 && n2 > 0)) return null;
    var p1 = k1 / n1, p2 = k2 / n2, p = (k1 + k2) / (n1 + n2), se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
    if (se === 0) return { diff: p1 - p2, z: 0, p: 1 };
    var z = (p1 - p2) / se;
    return { diff: p1 - p2, z: z, p: 2 * (1 - normCdf(Math.abs(z))) };
  }
  function lnGamma(x) {   // Lanczos approximation
    var c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t);
    var s = 1.000000000190015; for (var j = 0; j < 6; j++) s += c[j] / ++y;
    return -t + Math.log(2.5066282746310005 * s / x);
  }
  function binomPmf(k, n, p) {
    if (p <= 0) return k === 0 ? 1 : 0;
    if (p >= 1) return k === n ? 1 : 0;
    return Math.exp(lnGamma(n + 1) - lnGamma(k + 1) - lnGamma(n - k + 1) + k * Math.log(p) + (n - k) * Math.log(1 - p));
  }
  // Two counts over exposures (e.g. visits in 31 days vs 30 days). Under "same daily rate" the first count, given the
  // total, is binomial with p = e1 / (e1 + e2): exact two-sided test (sum of outcomes no more likely than the one seen).
  function compareCounts(a, e1, b, e2) {
    var n = a + b;
    if (!(e1 > 0 && e2 > 0)) return null;
    var rr = b > 0 ? (a / e1) / (b / e2) : null;
    if (n === 0) return { change: null, rateRatio: rr, p: 1 };
    var p0 = e1 / (e1 + e2), seen = binomPmf(a, n, p0), tot = 0;
    for (var k = 0; k <= n; k++) { var q = binomPmf(k, n, p0); if (q <= seen * (1 + 1e-7)) tot += q; }
    return { change: rr === null ? null : rr - 1, rateRatio: rr, p: Math.min(1, tot) };
  }
  // regularized incomplete beta (continued fraction, Numerical Recipes) for the t distribution
  function betacf(a, b, x) {
    var qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < 1e-30) d = 1e-30; d = 1 / d; var h = d;
    for (var m = 1; m <= 200; m++) {
      var m2 = 2 * m, aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < 1e-30) d = 1e-30; c = 1 + aa / c; if (Math.abs(c) < 1e-30) c = 1e-30; d = 1 / d;
      var del = d * c; h *= del; if (Math.abs(del - 1) < 3e-12) break;
    }
    return h;
  }
  function ibeta(x, a, b) {
    if (x <= 0) return 0; if (x >= 1) return 1;
    var bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
  }
  function tTwoSided(t, df) { return ibeta(df / (df + t * t), df / 2, 0.5); }
  // least-squares trend of y over periods 0..n-1: slope per period and its two-sided p-value (t-test, n-2 df)
  function trend(ys) {
    var pts = []; ys.forEach(function (y, i) { if (y !== null && y !== undefined && isFinite(y)) pts.push([i, y]); });
    var n = pts.length; if (n < 3) return null;
    var mx = 0, my = 0; pts.forEach(function (p) { mx += p[0]; my += p[1]; }); mx /= n; my /= n;
    var sxx = 0, sxy = 0; pts.forEach(function (p) { sxx += (p[0] - mx) * (p[0] - mx); sxy += (p[0] - mx) * (p[1] - my); });
    var slope = sxy / sxx, icpt = my - slope * mx, sse = 0;
    pts.forEach(function (p) { var r = p[1] - icpt - slope * p[0]; sse += r * r; });
    var se = Math.sqrt(sse / (n - 2) / sxx);
    var p = se === 0 ? (slope === 0 ? 1 : 0) : tTwoSided(Math.abs(slope / se), n - 2);
    return { slope: slope, intercept: icpt, p: p, n: n, mean: my };
  }

  // ---------- words ----------
  function sig(p) { return p === null || p === undefined ? '' : p < 0.001 ? 'p < 0.001' : 'p = ' + (p < 0.01 ? p.toFixed(3) : p.toFixed(2)); }
  // plain-language verdict on a comparison or trend; changes are "clear" only at p < 0.05
  function verdict(p) { return p === null || p === undefined ? 'not testable' : p < 0.05 ? 'a statistically clear change' : 'within normal variation'; }

  return { DAY: DAY, parse: parse, iso: iso, addDays: addDays, dayDiff: dayDiff, periodStart: periodStart, nextStart: nextStart,
    label: label, buckets: buckets, rangeLabel: rangeLabel, rangeUnit: rangeUnit, rangeBuckets: rangeBuckets, rangePair: rangePair, sum: sum, sums: sums, within: within, quantile: quantile, median: median, ratio: ratio,
    normCdf: normCdf, wilson: wilson, twoProportions: twoProportions, compareCounts: compareCounts, binomPmf: binomPmf,
    tTwoSided: tTwoSided, trend: trend, sig: sig, verdict: verdict };
});
