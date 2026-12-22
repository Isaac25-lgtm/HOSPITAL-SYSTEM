// Two functions or variables with one name in the same scope of vipers.js replace each other without any error (it happened on
// 12 Dec with an icon and on 22 Dec with a dialog). The file's own top level is two spaces deep.
const fs = require('fs'), path = require('path'); const s = fs.readFileSync(path.join(__dirname, '..', 'edge/addons/public/vipers.js'), 'utf8').replace(/\r/g, ''), seen = {};
s.split('\n').forEach((l, i) => { let m = /^  function ([A-Za-z_$][\w$]*)/.exec(l); const add = n => (seen[n] = seen[n] || []).push(i + 1); if (m) add(m[1]); m = /^  var (.*)/.exec(l); if (m) { const f = /^([A-Za-z_$][\w$]*)\s*(=|,|;)/.exec(m[1]); if (f) add(f[1]); if (/^[\w$, ]+;/.test(m[1])) m[1].split(/[,;]/).slice(1).map(x => x.trim()).filter(x => /^[A-Za-z_$][\w$]*$/.test(x)).forEach(add); } });
const dup = Object.entries(seen).filter(([, v]) => v.length > 1); dup.forEach(([n, v]) => console.log(`FAIL | "${n}" is declared more than once: lines ${v.join(', ')}`));
if (!dup.length) console.log(`PASS | ${Object.keys(seen).length} names, each declared once`); console.log(dup.length ? 'RESULT: failed' : 'ALL PASSED'); process.exit(dup.length ? 1 : 0);
