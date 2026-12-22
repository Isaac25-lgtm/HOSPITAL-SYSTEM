// Acceptance: cashier - synced patient is a Crater customer; create invoice in UGX; record payment; open receipt.
const { BILL_USER, browser, passGate, showPasswordForm, shot, pdfText, BASE } = require('./lib');
// what is billed follows what the doctor ordered in the same CASE (wf-doctor.js, wf-lab.js)
const CASES = {
  malaria: { items: ['OPD Consultation', 'Rapid test for malaria (RDT)', 'Artemether-Lumefantrine 20/120mg x24'], total: 4200000 },
  followup: { items: ['OPD Consultation', 'Blood Sugar (RBS/FBS)', 'Amlodipine 5mg x30'], total: 4300000 },
};
const BILL = process.env.BILLING || BASE.replace('://demo.', '://billing.');
const R = [];
const ok = (step, pass, note = '') => { R.push({ step, pass, note }); console.log(`${pass ? 'PASS' : 'FAIL'} | ${step}${note ? ' | ' + note : ''}`); };
const dump = (page, re) => page.evaluate(src => {
  const rx = new RegExp(src, 'i'); const t = s => (s || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  return [...document.querySelectorAll('input,button,a,li,label,[role=option],span')].filter(e => e.offsetParent && !e.closest('#vipers-root'))
    .map(e => `${e.tagName.toLowerCase()}${e.id ? '#' + e.id : ''} "${t(e.innerText || e.placeholder || e.value)}"`).filter(s => rx.test(s)).slice(0, 30);
}, re.source);

(async () => {
  const LAST = process.env.LAST, CASE = CASES[process.env.CASE || 'malaria'];
  if (!CASE) throw new Error(`unknown CASE ${process.env.CASE}`);
  const { b, page, errors } = await browser({ width: 1366, height: 900 });
  page.on('response', r => { if (r.request().method() !== 'GET' && /\/api\/v1\//.test(r.url())) console.log('  API', r.request().method(), r.status(), r.url().replace(BILL, '').slice(0, 80)); });
  try {
    await passGate(page, BILL + '/');
    await showPasswordForm(page);
    await page.fill('input[type=email]', BILL_USER[0]);
    await page.fill('input[type=password]', BILL_USER[1]);
    const tl = Date.now();
    await page.click('button[type=submit]');
    await page.waitForURL(/admin\/dashboard/, { timeout: 30000 });
    ok('Cashier login to billing (Crater)', true, `${Date.now() - tl} ms`);
    await shot(page, 'wf-bill-1-dashboard');

    // the Customers list is paged and sorted, so look the patient up with Crater's own search
    await page.goto(BILL + '/admin/customers', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const found = await page.evaluate(last => fetch('/api/v1/customers?search=' + encodeURIComponent(last),
      { headers: { Accept: 'application/json', company: '1' }, credentials: 'same-origin' })
      .then(r => r.json()).then(j => (j.data || []).map(c => c.name)), LAST);
    ok('Patient registered in VIPERS HOSPITAL appears as billing customer (auto-sync)', found.some(n => n.indexOf(LAST) >= 0), found.slice(0, 3).join(', '));

    await page.goto(BILL + '/admin/invoices/create', { waitUntil: 'domcontentloaded' });
    await page.locator('button:has-text("New Customer")').first().click();
    await page.waitForTimeout(800);
    const search = page.locator('input[placeholder*="Search" i]:visible').last();
    await search.fill(LAST); await page.waitForTimeout(1500);
    console.log('  customer popover:', JSON.stringify(await dump(page, new RegExp(LAST))));
    await page.locator(`text=${LAST}`).last().click();
    await page.waitForTimeout(1200);

    const items = CASE.items;
    for (let i = 0; i < items.length; i++) {
      if (i > 0) { await page.locator('text=/Add New Item|Add Item/i').first().click(); await page.waitForTimeout(800); }
      // the item selector of the last row sits just above that row's "Type Item Description" field
      const desc = page.locator('textarea[placeholder*="Item Description" i], [placeholder*="Item Description" i]').last();
      const box = await desc.boundingBox();
      await page.mouse.click(box.x + 150, box.y - 32);
      await page.waitForTimeout(400);
      await page.keyboard.type(items[i].split(' ')[0], { delay: 30 }); await page.waitForTimeout(1500);
      if (i === 0) console.log('  item options:', JSON.stringify(await dump(page, /Consultation|RDT|Artemether|Paracetamol/)));
      await page.locator(`li:has-text("${items[i]}"), [role=option]:has-text("${items[i]}"), span:has-text("${items[i]}")`).first().click();
      await page.waitForTimeout(800);
    }
    await shot(page, 'wf-bill-2-invoice-form');
    const total = (await page.innerText('body')).match(/TOTAL AMOUNT:\s*([^\n]+)/i);
    console.log('  total:', total && total[1]);
    await page.click('button:has-text("Save Invoice")');
    await page.waitForURL(/invoices\/\d+\/view/, { timeout: 30000 });
    const invUrl = page.url();
    const getInv = id => page.evaluate(i => fetch(`/api/v1/invoices/${i}`, { headers: { Accept: 'application/json', company: '1' }, credentials: 'same-origin' }).then(r => r.json()).then(j => j.data), id);
    let inv = await getInv(invUrl.match(/invoices\/(\d+)/)[1]);
    ok(`Create invoice (${items.join(' + ')}) in UGX`,
      inv && inv.currency && inv.currency.code === 'UGX' && inv.total === CASE.total && inv.due_amount === CASE.total && JSON.stringify(inv.items.map(x => x.name).sort()) === JSON.stringify([...items].sort()),
      `${inv.invoice_number}; ${inv.items.map(x => x.name).join(' + ')}; total ${inv.currency.code} ${(inv.total / 100).toLocaleString('en')}`);
    await page.waitForTimeout(3000);
    await shot(page, 'wf-bill-3-invoice');

    // record payment
    const id = invUrl.match(/invoices\/(\d+)/)[1];
    await page.goto(`${BILL}/admin/payments/${id}/create`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    console.log('  payment form:', JSON.stringify(await dump(page, /Payment|Amount|Mode|Cash|Invoice|Save/)));
    // stock Crater left the Customer box looking empty here for any customer past the first page of the list
    const custShown = await page.waitForFunction(last => {
      const l = [...document.querySelectorAll('label')].find(x => /^\s*Customer/.test(x.textContent));
      const g = l && l.parentElement && l.parentElement.parentElement;
      return g && g.innerText.indexOf(last) >= 0;
    }, LAST, { timeout: 8000 }).then(() => true).catch(() => false);
    ok('"Record Payment" form shows the patient in the Customer box', custShown, LAST);
    const lb = await page.locator('label:has-text("Payment Mode"):visible').first().boundingBox();
    await page.mouse.click(lb.x + 60, lb.y + lb.height + 22); await page.waitForTimeout(700);
    await page.locator('li:visible, [role=option]:visible').filter({ hasText: /^\s*Cash\s*$/ }).first().click({ timeout: 10000 });
    await shot(page, 'wf-bill-4-payment-form');
    await page.click('button:has-text("Save Payment")');
    await page.waitForURL(/payments\/\d+\/view/, { timeout: 30000 });
    const pid = page.url().match(/payments\/(\d+)/)[1];
    const paid = await page.evaluate(i => fetch(`/api/v1/payments/${i}`, { headers: { Accept: 'application/json', company: '1' }, credentials: 'same-origin' }).then(r => r.json()).then(j => j.data), pid);
    ok('Payment stored: full amount, this invoice, this patient', paid.amount === CASE.total && String(paid.invoice_id) === id && paid.customer_id === inv.customer_id, `${paid.payment_number}; ${(paid.amount / 100).toLocaleString('en')}; invoice ${paid.invoice_id}`);
    ok('Payment stored: paid in Cash', !!paid.payment_method && paid.payment_method.name === 'Cash', paid.payment_method ? paid.payment_method.name : 'no mode stored');
    await page.waitForTimeout(3000);
    const pdf = await page.$eval('iframe', f => f.src).catch(() => '');
    let pdfOk = false, pdfWhy = 'no receipt iframe';
    if (pdf) { const r = await page.request.get(pdf); const b = await r.body(), t = pdfText(b); const miss = [LAST, paid.payment_number, 'Cash', (paid.amount / 100).toLocaleString('en')].filter(x => !t.includes(x)); pdfWhy = `HTTP ${r.status()}, ${b.length} bytes, starts "${b.subarray(0, 5)}", missing: ${miss.join(', ') || 'nothing'}${miss.length ? '; reads: ' + t.slice(0, 260) : ''}`; pdfOk = r.ok() && b.subarray(0, 5).toString() === '%PDF-' && !miss.length; }
    ok('Generate/view payment receipt (PDF)', pdfOk, pdfWhy);
    await shot(page, 'wf-bill-5-receipt');
    inv = await getInv(id);
    ok('Invoice status updated after payment', inv.paid_status === 'PAID' && inv.due_amount === 0, `paid_status=${inv.paid_status}; due=${inv.due_amount / 100}`);
    await page.goto(`${BILL}/admin/invoices/${id}/view`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(3000);
    await shot(page, 'wf-bill-6-invoice-paid');
  } catch (e) {
    ok('Unexpected error', false, e.message.split('\n')[0]);
    await shot(page, 'wf-bill-fail');
  }
  const bad = [...new Set(errors)];
  ok('no uncaught page errors or 5xx', bad.length === 0, bad.slice(0, 4).join(' || ') || 'none');
  console.log('RESULTS', JSON.stringify(R));
  await b.close();
  process.exitCode = R.every(r => r.pass) ? 0 : 1;
})();
