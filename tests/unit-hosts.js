// The two addresses of one hospital (HOST_PAIRS in edge/addons/server.js): online demo, hospital names, plain IP with port.
const http = require('http'), { spawn } = require('child_process'), os = require('os'), fs = require('fs'), path = require('path'); let bad = 0;
const get = (port, p, host) => new Promise(d => http.get({ host: '127.0.0.1', port, path: p, headers: { 'X-Forwarded-Host': host } }, r => { r.resume(); d({ s: r.statusCode, l: r.headers.location || '' }); }).on('error', () => d({ s: 0, l: '' })));
const run = async (port, env, cases) => { const s = spawn('node', [path.join(process.env.APP || '/app', 'server.js')], { env: { ...process.env, PORT: String(port), DATA_DIR: fs.mkdtempSync(path.join(os.tmpdir(), 'uh-')), GATE_ENABLED: 'false', AI_ENABLED: 'false', TRIAL_PORTAL: 'false', ...env }, stdio: 'ignore' });
  for (let i = 0; i < 50 && !(await get(port, '/healthz', 'x')).s; i++) await new Promise(r => setTimeout(r, 100));
  for (const [n, p, host, want] of cases) { const r = await get(port, p, host), ok = r.s === 302 && r.l === want; if (!ok) bad++; console.log(`${ok ? 'PASS' : 'FAIL'} | ${n} | ${r.l}`); } s.kill(); };
(async () => {
  const B = '/vipers-gate/to-billing', H = '/vipers-gate/to-hospital';
  await run(18094, {}, [['online: to billing', B, 'demo.x.org', 'https://billing.x.org/'], ['online: back', H, 'billing.x.org', 'https://demo.x.org/bahmni-v2/home/']]);
  await run(18095, { HOST_PAIRS: 'vipers.local=vipers-billing.local, 192.168.1.10=192.168.1.10:9443' }, [
    ['hospital name: to billing', B, 'vipers.local', 'https://vipers-billing.local/'], ['hospital name: back', H, 'vipers-billing.local', 'https://vipers.local/bahmni-v2/home/'],
    ['by number: to billing', B, '192.168.1.10', 'https://192.168.1.10:9443/'], ['by number: back', H, '192.168.1.10:9443', 'https://192.168.1.10/bahmni-v2/home/'],
    ['an unknown address never leads elsewhere', B, 'evil.example', 'https://vipers-billing.local/'], ['nor back', H, 'evil.example', 'https://vipers.local/bahmni-v2/home/']]);
  console.log(bad ? `RESULT: ${bad} failed` : 'ALL PASSED'); process.exit(bad ? 1 : 0);
})();
