// Acceptance (Codex audit 12 Dec 2026, finding 4): money can not be recorded twice or wrongly. As the Cashier, through the
// real screens and through the same requests the screens send: double click, lost reply then retry, identical saves
// arriving together, two cashiers paying the same bill, more than is due, another patient's invoice. After each case the
// stored invoices and payments are read back and must add up. Uses fictional patients only;
// billing-test-cleanup.sh removes what it made (see the MADE line).
// Run: run-test.sh wf-billing-safety.js LAST=<Wftest name> OTHER=<another Wftest/Mobtest name>
const { browser, passGate, showPasswordForm, shot, pdfText, BASE, OUT } = require('./lib');
const BILL = BASE.replace('://demo.', '://billing.');
let failed = 0;
const ok = (step, pass, note = '') => { if (!pass) failed++; console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
const ugx = v => (v / 100).toLocaleString('en');
(async () => {
  const { LAST, OTHER } = process.env;
  if (![LAST, OTHER].every(x => /^(Wftest|Mobtest)/.test(x || '')) || LAST === OTHER) { console.log('FAIL | needs LAST and OTHER: two fictional Wftest/Mobtest patients'); process.exit(1); }
  const { b, page, errors } = await browser({ width: 1366, height: 900 });
  const invoices = new Set(), payments = new Set();
  const api = (method, path, body) => page.evaluate(async ([m, p, bd]) => {
    const x = decodeURIComponent((document.cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '');
    const r = await fetch('/api/v1' + p, { method: m, credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json', company: '1', 'X-XSRF-TOKEN': x }, body: bd ? JSON.stringify(bd) : undefined });
    return { s: r.status, j: await r.json().catch(() => null) };
  }, [method, path, body]);
  // the same request n times at once
  const together = (path, bodies) => page.evaluate(async ([p, bs]) => {
    const x = decodeURIComponent((document.cookie.match(/XSRF-TOKEN=([^;]+)/) || [])[1] || '');
    return Promise.all(bs.map(b => fetch('/api/v1' + p, { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/json', company: '1', 'X-XSRF-TOKEN': x }, body: JSON.stringify(b) }).then(r => r.status)));
  }, [path, bodies]);
  const customer = async last => { const r = await api('GET', '/customers?search=' + last); const c = (r.j.data || []).filter(x => x.name.includes(last)); if (c.length !== 1) throw new Error(`${c.length} billing customers for ${last}`); return c[0]; };
  const invOf = async id => ((await api('GET', `/invoices?customer_id=${id}&limit=all`)).j.data || []).map(i => { invoices.add(i.id); return i; });
  const payOf = async id => ((await api('GET', `/payments?customer_id=${id}&limit=all`)).j.data || []);
  const savePay = () => page.locator('button:has-text("Save Payment"):visible').first();   // (the page holds a phone and a desktop button)
  const fresh = async key => (await api('GET', `/next-number?key=${key}`)).j.nextNumber;
  let old = { inv: new Set(), pay: new Set() };
  // the invoice as stored, the payments that belong to it, and whether they add up
  const state = async invId => {
    const i = (await api('GET', `/invoices/${invId}`)).j.data, ps = (await payOf(i.customer_id)).filter(p => p.invoice_id === invId);
    ps.forEach(p => payments.add(p.id));
    const paid = ps.reduce((a, p) => a + p.amount, 0);
    return { i, ps, paid, adds: i.due_amount === i.total - paid && i.due_amount >= 0, text: `total ${ugx(i.total)}, ${ps.length} payment(s) ${ugx(paid)}, due ${ugx(i.due_amount)}` };
  };
  try {
    await passGate(page, BILL + '/');
    await showPasswordForm(page);
    await page.fill('input[type=email]', 'demo.cashier@vipers.demo'); await page.fill('input[type=password]', 'everton');
    await page.click('button[type=submit]'); await page.waitForURL(/admin\/dashboard/, { timeout: 30000 });
    const me = await customer(LAST), other = await customer(OTHER);
    ok('the billing customer carries the hospital number', /^ABC\d+$/.test(me.contact_name || ''), `${me.name} / ${me.contact_name}`);
    old = { inv: new Set((await invOf(me.id)).map(i => i.id)), pay: new Set((await payOf(me.id)).map(p => p.id)) };
    const newInv = async () => (await invOf(me.id)).filter(i => !old.inv.has(i.id));

    // 1. double click on Save Invoice, on the real form
    let invBody = null, payBody = null;
    page.on('request', r => { if (r.method() === 'POST' && /\/api\/v1\/invoices$/.test(r.url())) invBody = r.postDataJSON(); if (r.method() === 'POST' && /\/api\/v1\/payments$/.test(r.url())) payBody = r.postDataJSON(); });
    await page.goto(BILL + '/admin/invoices/create', { waitUntil: 'domcontentloaded' });
    await page.locator('button:has-text("New Customer")').first().click(); await page.waitForTimeout(800);
    await page.locator('input[placeholder*="Search" i]:visible').last().fill(LAST); await page.waitForTimeout(1500);
    await page.locator(`text=${LAST}`).last().click(); await page.waitForTimeout(1200);
    const box = await page.locator('textarea[placeholder*="Item Description" i], [placeholder*="Item Description" i]').last().boundingBox();
    await page.mouse.click(box.x + 150, box.y - 32); await page.waitForTimeout(400);
    await page.keyboard.type('OPD', { delay: 30 }); await page.waitForTimeout(1500);
    await page.locator('li:has-text("OPD Consultation"), [role=option]:has-text("OPD Consultation"), span:has-text("OPD Consultation")').first().click(); await page.waitForTimeout(800);
    await page.locator('button:has-text("Save Invoice")').dblclick();
    await page.waitForURL(/invoices\/\d+\/view/, { timeout: 30000 }); await page.waitForTimeout(2500);
    let made = await newInv();
    ok('double click on Save Invoice: one invoice', made.length === 1, `${made.length} stored: ${made.map(i => i.invoice_number).join(', ')}`);
    const A = made[0].id, body = invBody;

    // 2. the same invoice sent six times at once
    const num = await fresh('invoice');
    const st = await together('/invoices', Array(6).fill({ ...body, invoice_number: num }));
    made = await newInv();
    const same = made.filter(i => i.invoice_number === num);
    ok('the same invoice six times at once: stored once', same.length === 1, `${same.length} stored as ${num}; answers ${st.join(' ')}`);

    // 3. double click on Save Payment (part payment), on the real form
    const payForm = async (inv, amount) => {
      await page.goto(`${BILL}/admin/payments/${inv}/create`, { waitUntil: 'domcontentloaded' });
      await savePay().waitFor({ timeout: 30000 }); await page.waitForTimeout(3000);
      if (amount) { const a = page.locator('label:has-text("Amount")').locator('xpath=ancestor::div[.//input][1]//input').first(); await a.click(); await page.keyboard.press('Control+a'); await page.keyboard.type(String(amount), { delay: 40 }); await page.keyboard.press('Tab'); await page.waitForTimeout(500); }
    };
    await payForm(A, 5000);
    await savePay().dblclick();
    await page.waitForURL(/payments\/\d+\/view/, { timeout: 30000 }).catch(() => {}); await page.waitForTimeout(2500);
    let s = await state(A);
    ok('double click on Save Payment: one payment, the balance adds up', s.ps.length === 1 && s.paid === 500000 && s.adds, s.text);
    const pbody = payBody;
// read the papers themselves, not the screen
    const paper = async (kind, hash) => { const r = await page.request.get(`${BILL}/${kind}/pdf/${hash}`); const b = await r.body(); require('fs').writeFileSync(`${OUT}/wf-billing-${kind}.pdf`, b); return { s: r.status(), clean: b.subarray(0, 5).toString() === '%PDF-', t: pdfText(b) }; };
    for (const [kind, hash, number, money] of [['invoices', s.i.unique_hash, s.i.invoice_number, '20,000'], ['payments', s.ps[0] && s.ps[0].unique_hash, s.ps[0] && s.ps[0].payment_number, '5,000']]) {
      const d = await paper(kind, hash), need = ['VIPERS HOSPITAL', me.name.split(' ').pop(), me.contact_name, number, money], gone = need.filter(x => !d.t.includes(x));
      ok(`the printed ${kind === 'invoices' ? 'invoice' : 'receipt'} names hospital, patient, hospital number, document number and amount`, d.s === 200 && d.clean && !gone.length, `${d.clean ? '' : 'stray bytes before the PDF; '}missing: ${gone.join(', ') || 'nothing'}; ${d.t.slice(0, 150)}`);
    }
    ok('the payment is tied to this invoice and this patient', s.ps.length > 0 && s.ps.every(p => p.invoice_id === A && p.customer_id === me.id), `invoice ${A}, customer ${me.id}`);

    // 4. the same payment six times at once
    const pn = await fresh('payment'), n0 = s.ps.length, paid0 = s.paid;
    const pst = await together('/payments', Array(6).fill({ ...pbody, amount: 200000, payment_number: pn }));
    s = await state(A);
    ok('the same payment six times at once: stored once, the balance adds up', s.ps.length === n0 + 1 && s.paid === paid0 + 200000 && s.adds, `${s.text}; answers ${pst.join(' ')}`);

    // 5. more than is due, and a negative or zero amount
    for (const [what, amount] of [['more than is due', s.i.due_amount + 100000], ['zero', 0], ['a negative amount', -100000]]) {
      const was = s.text, r = await api('POST', '/payments', { ...pbody, amount, payment_number: await fresh('payment') });
      s = await state(A);
      ok(`a payment of ${what} is refused and changes nothing`, r.s >= 400 && r.s < 500 && s.text === was, `HTTP ${r.s}; ${s.text}`);
    }
    // 6. another patient paying this invoice
    let was = s.text; const wrong = await api('POST', '/payments', { ...pbody, customer_id: other.id, amount: 100000, payment_number: await fresh('payment') });
    s = await state(A); const strayed = (await payOf(other.id)).filter(p => p.invoice_id === A); strayed.forEach(p => payments.add(p.id));
    ok("another patient's payment on this invoice is refused", wrong.s >= 400 && wrong.s < 500 && s.text === was && !strayed.length, `HTTP ${wrong.s}; ${s.text}; stray payments ${strayed.length}`);

    // 8. the reply to Save Payment is lost; the cashier presses Save again
    await payForm(A, 1000);
    let cut = 0; const wire = [];
    page.on('response', x => { if (x.request().method() === 'POST' && /payments$/.test(x.url())) wire.push(x.status()); });
    await page.route(/\/api\/v1\/payments$/, async route => { if (route.request().method() === 'POST' && !cut++) { wire.push('lost reply, server said ' + await route.fetch().then(x => x.status(), e => e.message.slice(0, 80))); return route.abort('connectionreset'); } return route.continue(); });
    const before = await state(A);
    await savePay().click(); await page.waitForTimeout(5000);
    const still = await savePay().isEnabled().catch(() => false);
    if (still) { await savePay().click().catch(() => {}); await page.waitForTimeout(2500); }
    await page.unroute(/\/api\/v1\/payments$/);
    const page_ = await page.evaluate(() => document.body.innerText);
    const said = await page.evaluate(() => [...document.querySelectorAll('[role=alert], .vp-out-fail, [class*=notification], [class*=toast]')].map(x => x.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' / ').slice(0, 200));
    s = await state(A);
    ok('lost reply, then Save again: the screen says the payment is already saved', /already saved as/.test(said + ' ' + page_), (/This payment is already saved[^.]*\./.exec(said + ' ' + page_) || ['no such message'])[0]);
    ok('lost reply, then Save again: paid once, the balance adds up', cut > 0 && s.ps.length === before.ps.length + 1 && s.paid === before.paid + 100000 && s.adds, `${before.text} -> ${s.text}; could press again: ${still}; wire: ${wire.join(', ')}; screen: ${said || 'nothing'}`);
    await shot(page, 'wf-billing-safety-retry');
    // 7. two cashiers each take the full balance at the same moment, with different receipt numbers
    const B = same[0] && same[0].id;
    if (B) {
      const n = await fresh('payment'), m = /^(.*?)(\d+)$/.exec(n), next = k => m[1] + String(+m[2] + k).padStart(m[2].length, '0'), full = (await state(B)).i.due_amount;
      const r2 = await together('/payments', [0, 1, 2, 3].map(k => ({ ...pbody, invoice_id: B, amount: full, payment_number: next(k) })));
      const t = await state(B);
      ok('four cashiers take the full balance at once: accepted once, nothing overpaid', t.ps.length === 1 && t.paid === full && t.adds, `${t.text}; answers ${r2.join(' ')}`);
    } else ok('four cashiers take the full balance at once', false, 'NOT tested: no second invoice');

    // 9. a colleague saved another patient's payment under the number this form offers: say so, offer the next number
    await payForm(A, 1000);
    const offered = await page.locator('input').evaluateAll(l => (l.map(x => x.value).find(v => /^PAY-\d+$/.test(v)) || ''));
    const theirs = B && (await api('POST', '/invoices', { ...body, invoice_number: await fresh('invoice') })).j.data;
    if (theirs) await api('POST', '/payments', { ...pbody, invoice_id: theirs.id, amount: 300000, payment_number: offered });
    const was9 = await state(A);
    await savePay().click(); await page.waitForTimeout(2500);
    const told = await page.evaluate(() => document.body.innerText), hint = (/Not saved: number[^\n]+/.exec(told) || [''])[0];
    s = await state(A);
    ok("number taken by a colleague's payment: nothing saved, the cashier is told the next number", s.text === was9.text && hint.includes(offered) && /Change the number to PAY-\d+/.test(hint), `offered ${offered}; screen: ${hint || 'no message'}`);
  } catch (e) { ok('Unexpected error', false, e.message.split('\n')[0]); await shot(page, 'wf-billing-safety-error').catch(() => {}); }
  // the Cashier may not delete money records (checked here); billing-test-cleanup.sh removes these on the server
  try {
    const me = await customer(LAST);
    const ps = [...new Set((await payOf(me.id)).map(p => p.id).concat([...payments]))].filter(i => !old.pay.has(i));
    const is = (await invOf(me.id)).map(i => i.id).filter(i => !old.inv.has(i));
    if (is.length) { const d = await api('POST', '/invoices/delete', { ids: is }); const kept = (await invOf(me.id)).filter(i => is.includes(i.id)).length; ok('the Cashier can not delete invoices', d.s >= 400 && d.s < 500 && kept === is.length, `HTTP ${d.s}, ${kept} of ${is.length} still there`); }
    if (ps.length) { const d = await api('POST', '/payments/delete', { ids: ps }); ok('the Cashier can not delete payments', d.s === 403, `HTTP ${d.s}`); }
    console.log(`MADE payments=${ps.join(',') || '-'} invoices=${is.join(',') || '-'}`);
  } catch (e) { ok('listing what this test made', false, e.message.split('\n')[0]); }
  const bad = [...new Set(errors)].filter(e => !/ERR_CONNECTION_RESET/.test(e));
  ok('no uncaught page errors or 5xx', bad.length === 0, bad.slice(0, 4).join(' || ') || 'none');
  await b.close();
  console.log(failed ? `RESULT: ${failed} failed` : 'ALL PASSED');
  process.exitCode = failed ? 1 : 0;
})();
