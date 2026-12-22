// The hospital wording of the help, the AI guide and the About page (edge/addons/hospital-text.js).
const fs = require('fs'), path = require('path'), A = process.env.APP || '/app'; let bad = 0;
const ok = (n, p, x = '') => { if (!p) bad++; console.log(`${p ? 'PASS' : 'FAIL'} | ${n}${x ? ' | ' + x : ''}`); };
const { hospitalText, FILES } = require(path.join(A, 'hospital-text.js'));
for (const [f, list] of Object.entries(FILES)) {
  const src = fs.readFileSync(path.join(A, 'public', f), 'utf8').replace(/\r/g, ''), out = hospitalText(f, src, "St. Mary's <b>");
  for (const [from] of list) if (!(from instanceof RegExp ? from.test(src) : src.includes(from))) ok(f + ': sentence still there', false, String(from).slice(0, 80));
  const left = /.{0,40}(\bdemo|fictional|made-up|no password|role card|the card|another card|Enter Billing as).{0,40}/i.exec(out);
  ok(f + ': no demo wording left', !left, left ? left[0] : '');
  if (f.endsWith('.json')) { let j; try { j = JSON.parse(out); } catch (e) { j = null; } ok(f + ': still valid', !!j && Object.keys(j.pages).length === Object.keys(JSON.parse(src).pages).length); }
  if (f === 'about.html') ok("the hospital's name can not add page code", out.includes('St. Mary&#39;s &#60;b&#62;') && !out.includes('<b>'), '');
}
console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
