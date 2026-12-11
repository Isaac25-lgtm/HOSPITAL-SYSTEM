// Unit tests: Biostatistics calculation core (edge/addons/public/stats/stats-core.js).
// Reference values: Wilson intervals (Newcombe 1998, table I), z-tests and t quantiles from standard tables,
// exact binomial tails computed by hand. Run: node tests/unit-stats.js   (APP=<edge/addons> to point elsewhere)
'use strict';
const path = require('path');
const APP = process.env.APP || path.join(__dirname, '..', 'edge', 'addons');
const S = require(path.join(APP, 'public', 'stats', 'stats-core.js'));
let pass = 0, fail = 0;
const ok = (name, cond, note = '') => { if (cond) pass++; else fail++; console.log(`${cond ? 'PASS' : 'FAIL'} | ${name}${note ? ' | ' + note : ''}`); };
const near = (a, b, tol) => a !== null && Math.abs(a - b) <= tol;

// periods
ok('week starts on Monday', S.periodStart('2026-12-11', 'week') === '2026-12-07');
ok('week of a Sunday belongs to the Monday before', S.periodStart('2026-12-13', 'week') === '2026-12-07');
ok('month start', S.periodStart('2026-12-11', 'month') === '2026-12-01');
ok('quarter start', S.periodStart('2026-11-30', 'quarter') === '2026-10-01' && S.periodStart('2026-01-01', 'quarter') === '2026-01-01');
ok('next month across year end', S.nextStart('2026-12-01', 'month') === '2027-01-01');
ok('labels', S.label('2026-10-01', 'quarter') === 'Q4 26' && S.label('2026-12-01', 'month', true) === 'Dec 2026');

const data = { first: '2026-06-10', last: '2026-12-11', days: S.dayDiff('2026-06-10', '2026-12-11') + 1 };
const m = S.buckets(data, 'month', 12);
ok('months: from the first month with data to the current month', m.length === 7 && m[0].start === '2026-06-01' && m[6].start === '2026-12-01', m.map(b => b.label).join(','));
ok('months: first is partial (data starts 10 June), last is in progress, others complete',
  !m[0].complete && m[0].days === 21 && m[6].current && !m[6].complete && m.slice(1, 6).every(b => b.complete && b.days === b.length));
ok('months: day ranges are contiguous and cover the whole window', m.every((b, i) => i === 0 || b.from === m[i - 1].to + 1) && m[0].from === 0 && m[6].to === data.days - 1);
const w = S.buckets(data, 'week', 4);
ok('weeks: 4 most recent, current one has 5 days so far', w.length === 4 && w[3].start === '2026-12-07' && w[3].days === 5 && w[0].complete);
const series = Array.from({ length: data.days }, () => 1);
ok('sums per bucket equal the days in it', S.sums(series, m).join() === m.map(b => b.days).join());
ok('events fall into their bucket', S.within([[0, 5], [21, 7], [data.days - 1, 9]], m[1]).join() === '7');

// descriptive
ok('median odd/even', S.median([5, 1, 3]) === 3 && S.median([4, 1, 3, 2]) === 2.5);
ok('quartiles (linear interpolation)', S.quantile([1, 2, 3, 4, 5], 0.25) === 2 && S.quantile([1, 2, 3, 4, 5], 0.75) === 4);
ok('median of nothing is null', S.median([]) === null);

// inference
let ci = S.wilson(0, 10); ok('Wilson 0/10 = 0.0000-0.2775', near(ci[0], 0, 1e-9) && near(ci[1], 0.2775, 5e-4), ci.map(x => x.toFixed(4)).join('-'));
ci = S.wilson(5, 10); ok('Wilson 5/10 = 0.2366-0.7634', near(ci[0], 0.2366, 5e-4) && near(ci[1], 0.7634, 5e-4), ci.map(x => x.toFixed(4)).join('-'));
ci = S.wilson(81, 263); ok('Wilson 81/263 = 0.2553-0.3662 (Newcombe)', near(ci[0], 0.2553, 5e-4) && near(ci[1], 0.3662, 5e-4), ci.map(x => x.toFixed(4)).join('-'));
ok('Wilson with no tests is null', S.wilson(0, 0) === null);
ok('normal CDF', near(S.normCdf(1.959964), 0.975, 1e-6) && near(S.normCdf(0), 0.5, 1e-9));
const tp = S.twoProportions(45, 100, 30, 100);
ok('two proportions 45/100 vs 30/100: z = 2.19, p = 0.028', near(tp.z, 2.191, 0.002) && near(tp.p, 0.0285, 0.001), `z=${tp.z.toFixed(3)} p=${tp.p.toFixed(4)}`);
ok('binomial pmf', near(S.binomPmf(3, 10, 0.5), 120 / 1024, 1e-9));
let cc = S.compareCounts(10, 30, 10, 30); ok('equal counts over equal days: p = 1', near(cc.p, 1, 1e-9) && cc.change === 0);
cc = S.compareCounts(30, 7, 15, 7); ok('30 vs 15 over a week each: p = 0.036', near(cc.p, 0.0357, 0.001) && near(cc.rateRatio, 2, 1e-9), `p=${cc.p.toFixed(4)}`);
cc = S.compareCounts(31, 31, 30, 30); ok('31 in 31 days vs 30 in 30 days: same daily rate', near(cc.rateRatio, 1, 1e-9) && cc.p > 0.9);
ok('t distribution: t = 2.228 with 10 df is p = 0.05', near(S.tTwoSided(2.228, 10), 0.05, 5e-4));
ok('t distribution: t = 12.706 with 1 df is p = 0.05', near(S.tTwoSided(12.706, 1), 0.05, 5e-4));
let tr = S.trend([1, 2, 3, 4, 5]); ok('perfect line: slope 1, p = 0', near(tr.slope, 1, 1e-12) && tr.p === 0);
tr = S.trend([5, 5, 5, 5]); ok('flat line: slope 0, p = 1', tr.slope === 0 && tr.p === 1);
tr = S.trend([3, 1, 4, 1, 5, 9, 2, 6]); ok('noisy series: slope 0.536, p = 0.231 (t = 1.33, 6 df)', near(tr.slope, 22.5 / 42, 1e-9) && near(tr.p, 0.231, 0.005), `slope=${tr.slope.toFixed(3)} p=${tr.p.toFixed(3)}`);
ok('trend needs three points', S.trend([1, 2]) === null && S.trend([1, null, 2]) === null);
ok('words', S.sig(0.0004) === 'p < 0.001' && S.sig(0.034) === 'p = 0.03' && S.sig(0.0042) === 'p = 0.004' && S.verdict(0.2) === 'within normal variation');

// custom period picked on the calendar (data: 10 Jun - 11 Dec 2026, today = 11 Dec)
{
  const rb = S.rangeBuckets(data, '2026-11-03', '2026-11-20', 'week');
  ok('custom range by week: clipped first and last weeks, whole weeks between', rb.length === 3 && rb[0].start === '2026-11-03' && rb[0].days === 6 && !rb[0].complete
    && rb[1].start === '2026-11-09' && rb[1].days === 7 && rb[1].complete && rb[2].end === '2026-11-20' && rb[2].days === 5 && !rb[2].complete, JSON.stringify(rb.map(b => [b.start, b.end, b.days, b.complete])));
  const days = S.rangeBuckets(data, '2026-12-01', '2026-12-11', 'day');
  ok('custom range by day: 11 days, today in progress, the rest complete', days.length === 11 && days[10].current && !days[10].complete && days.slice(0, 10).every(b => b.complete));
  ok('custom range sums cover exactly the chosen days', S.sum(Array(data.days).fill(1), { from: rb[0].from, to: rb[2].to }) === 18);
  const pr = S.rangePair(data, '2026-11-03', '2026-11-20');
  ok('compared with the same number of days just before', pr.cur.days === 18 && pr.prev.start === '2026-10-16' && pr.prev.end === '2026-11-02' && pr.prev.days === 18 && pr.prev.complete, JSON.stringify(pr.prev));
  const edge = S.rangePair(data, '2026-06-15', '2026-06-30');
  ok('comparison period cut by the data start is marked partial', edge.prev.start === '2026-06-10' && edge.prev.days === 5 && !edge.prev.complete);
  ok('no comparison before the first day of data', S.rangePair(data, '2026-06-10', '2026-06-20').prev === null);
  ok('a range reaching today is "in progress"', S.rangePair(data, '2026-12-01', '2026-12-11').cur.current === true);
  ok('breakdown follows the length', S.rangeUnit('2026-11-01', '2026-11-30') === 'day' && S.rangeUnit('2026-06-10', '2026-12-11') === 'week' && S.rangeUnit('2025-01-01', '2026-06-30') === 'month');
  ok('range labels', S.rangeLabel('2026-11-03', '2026-11-20') === '3 Nov - 20 Nov 2026' && S.rangeLabel('2025-12-30', '2026-01-02') === '30 Dec 2025 - 2 Jan 2026' && S.rangeLabel('2026-11-03', '2026-11-03') === '3 Nov 2026');
}

console.log(`unit-stats: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
