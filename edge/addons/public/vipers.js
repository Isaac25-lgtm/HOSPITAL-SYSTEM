/* VIPERS HOSPITAL in-page layer: branding, contextual help, first-time walkthrough, Ask Vipers AI.
 * Loaded on every HTML page by the edge proxy. Never touches clinical data; the AI only receives
 * a page id, a role name and the user's question. */
(function () {
  'use strict';
  if (window.__vipers || window.top !== window) return;
  window.__vipers = true;

  // Bahmni bug: the In-Patient bed pop-up requests beds/{id}?v=custom:(...identifiers:(uuid,identifier),) and the
  // stray comma makes OpenMRS answer 400 "Unknown property ''" (red error on every occupied bed). Repair that URL.
  (function () {
    var open = XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open = function (method, url) {
      if (typeof url === 'string' && /\/beds\/\d+\?v=/.test(url)) arguments[1] = url.replace(/identifier(\)|%29)(,|%2C)(\)|%29)/i, 'identifier$1$3');
      return open.apply(this, arguments);
    };
  })();

  var BRAND = 'VIPERS HOSPITAL';
  // keep this file ASCII-only (Windows tools have re-encoded literal symbols before)
  var TIMES = String.fromCharCode(215), ELLIPSIS = String.fromCharCode(8230);
  // which of the two sites this is: the web server writes it into the page (a hospital chooses its own names)
  var SIDE = (document.currentScript && document.currentScript.getAttribute('data-side')) || '';
  var BILLING = SIDE ? SIDE === 'billing' : /^billing\./.test(location.hostname);
  // billing.X always pairs with demo.X (03-edge.sh): the way back from Billing to the hospital system
  var HOSPITAL_HOME = '/vipers-gate/to-hospital';
  // Billing sign-ins live in Crater's database: a demo reset (and 24 minutes without use) ends them, and
  // Crater then only shows "Unauthenticated" on every screen. Send the person to the Billing sign-in instead.
  var signingOut = false;   // a deliberate Sign out: its own 401 is not an "ended session"
  var billingBusy = 0;      // the Billing app's requests still running
  // the app's requests held back during a sign-out. If the sign-out is not confirmed they end as failed (the app sees a
  // network error and the person can retry): never re-sent automatically, because a held save could be applied twice.
  var heldXhr = [], heldFetch = [];
  function releaseHeld() {
    var xs = heldXhr.splice(0), fs = heldFetch.splice(0);
    xs.forEach(function (x) {
      ['error', 'loadend'].forEach(function (t) {
        try {
          if (typeof x.dispatchEvent === 'function' && typeof ProgressEvent === 'function') x.dispatchEvent(new ProgressEvent(t));
          else if (typeof x['on' + t] === 'function') x['on' + t]();
        } catch (e) {}
      });
    });
    fs.forEach(function (rej) { try { rej(new TypeError('Billing request stopped: sign-out was not confirmed')); } catch (e) {} });
  }
  if (BILLING) billingSessionWatch();
  // The screens also have addresses without the base software's name: /hospital/... and /app/... (edge/Caddyfile). Everything in this
  // file that asks "which screen is this?" goes through here() and keeps thinking in the original addresses.
  // ... and links people can see or copy are shown in the form this browser uses
  function neat(u) { return NEW_ADDR.test(location.pathname) || /(^|; )vp_addr=new/.test(document.cookie) ? u.replace(/^\/bahmni-v2\//, '/app/').replace(/^\/bahmni\//, '/hospital/') : u; }
  var NEW_ADDR = /^\/(app|hospital)\//;
  // a page from the browser's own store never asked the server, which would have led it to the new address
  if (window.top === window && /^\/bahmni(-v2)?\//.test(location.pathname) && neat(location.pathname) !== location.pathname) { location.replace(neat(location.pathname) + location.search + location.hash); return; }
  function here() { return location.pathname.replace(/^\/app(?=\/|$)/, '/bahmni-v2').replace(/^\/hospital(?=\/|$)/, '/bahmni'); }
  function billingInside() { return /^\/admin(\/|$)/.test(here()); }
  function billingSessionWatch() {
    var gone = false;
    function ended() {
      if (gone || signingOut || !billingInside()) return;
      gone = true;
      try { sessionStorage.setItem('vipers.billingEnded', '1'); } catch (e) {}
      location.replace('/login');
    }
    function api(u) {
      try { var x = new URL(u, location.href); return x.origin === location.origin && /^\/(api\/v1|auth)\//.test(x.pathname) && !/\/auth\/login/.test(x.pathname); }
      catch (e) { return false; }
    }
    var open = XMLHttpRequest.prototype.open, send = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.vpApi = api(u); return open.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      // while signing out, the app's own requests are held back: one still running when the sign-out lands would
      // write the signed-in session back (Crater keeps sessions in its database)
      if (this.vpApi && signingOut && !this.vpOwn) { heldXhr.push(this); return; }
      if (this.vpApi) {
        billingBusy++;
        this.addEventListener('loadend', function () { billingBusy--; });
        this.addEventListener('load', function () { if (this.status === 401) ended(); });
      }
      return send.apply(this, arguments);
    };
    if (window.fetch) {
      var f = window.fetch;
      window.fetch = function (input) {
        var u = typeof input === 'string' ? input : input && input.url;
        if (!api(u)) return f.apply(this, arguments);
        if (signingOut) return new Promise(function (res, rej) { heldFetch.push(rej); });
        billingBusy++;
        var p = f.apply(this, arguments);
        p.then(function (r) { billingBusy--; if (r.status === 401) ended(); }, function () { billingBusy--; });
        return p;
      };
    }
    // Crater's own Logout (user menu) takes the same careful way out as the Sign out button
    document.addEventListener('click', function (e) {
      var t = e.target && e.target.closest && e.target.closest('a, button, li, div');
      if (t && billingInside() && /^\s*log\s?out\s*$/i.test(t.textContent || '')) {
        e.preventDefault(); e.stopPropagation();
        if (!signingOut) billingSignOut();
      }
    }, true);
    // the page may have asked (and been refused) before this script ran: ask once more ourselves
    if (billingInside()) {
      var x = new XMLHttpRequest();
      x.open('GET', '/api/v1/auth/check');
      x.setRequestHeader('Accept', 'application/json');
      x.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      x.send();
    }
  }
  var OUT_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M10.09 15.59 11.5 17l5-5-5-5-1.41 1.41L12.67 11H3v2h9.67zM19 3H5a2 2 0 0 0-2 2v4h2V5h14v14H5v-4H3v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z"/></svg>';
  // Crater's sign-out is hidden in the user picture's menu: the same request as its Logout item, from a visible button
  function billingSignOut() {
    store.set('billingIn', '');
    signingOut = true;
    var btn = root && root.querySelector('.vp-signout-btn');
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    function req(method, url, done) {
      var m = /(?:^|;\s*)XSRF-TOKEN=([^;]+)/.exec(document.cookie), x = new XMLHttpRequest();
      x.vpOwn = true;
      x.open(method, url);
      x.setRequestHeader('Accept', 'application/json');
      x.setRequestHeader('X-Requested-With', 'XMLHttpRequest');
      if (m) x.setRequestHeader('X-XSRF-TOKEN', decodeURIComponent(m[1]));
      x.timeout = 8000;   // a stalled request must not hold the page (status 0 = not confirmed)
      x.onloadend = function () { done(x.status); };
      x.send();
    }
    // a Billing request still in flight can write the signed-in session back after the sign-out (sessions are kept
    // in the database): ask again, and repeat the sign-out until the server confirms it
    function attempt(n) {
      req('POST', '/auth/logout', function () {
        req('GET', '/api/v1/auth/check', function (st) {
          if (st === 401) return location.replace('/login');   // the server confirms: nobody is signed in
          if (n < 4) return setTimeout(function () { attempt(n + 1); }, 700);
          // not confirmed (still signed in, or no answer): never show the sign-in page over a live session
          signingOut = false;
          releaseHeld();
          if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
          signOutFailed();
        });
      });
    }
    // first let the requests already running finish (at most 6 seconds)
    var waited = 0;
    (function settle() {
      if (billingBusy > 0 && waited < 6000) { waited += 100; return setTimeout(settle, 100); }
      attempt(1);
    })();
  }
  // Appointments: never store a time other than the one on the form. Codex (12 Dec 2026) saw 2:30 PM entered and 2:30 AM
  // stored when PM was chosen while the time box still had focus. Before a save (or its conflict check) leaves the
  // browser, its start and end are compared with the date, times and AM/PM shown; if they differ the save is stopped
  // and the receptionist is told exactly what differs. Nothing is changed silently.
  function apptFormTimes() {
    var d = document.querySelector('input[id="Appointment Date"]'), t = document.querySelectorAll('input#time-selector'),
      p = document.querySelectorAll('select[id^="time-picker-select"]');
    var dm = d && /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(d.value || '');
    if (!dm || !t.length || !p.length) return null;
    // the box says which order it uses (day first since 22 Dec 2026; a browser may still hold the older month-first copy)
    var dayFirst = /^dd/i.test(d.placeholder || ''), mo = +dm[dayFirst ? 2 : 1], da = +dm[dayFirst ? 1 : 2];
    var bad = null;
    function at(i) {
      var raw = t[i] ? (t[i].value || '').trim() : '';
      var m = /^(\d{1,2}):(\d{2})$/.exec(raw), ap = p[i] && p[i].value;
      if (!m || !/^(AM|PM)$/.test(ap) || +m[1] < 1 || +m[1] > 12 || +m[2] > 59) {
        if (raw && !bad) bad = (i ? 'the end time' : 'the start time') + ' on the form ("' + raw + '") is not a valid time';
        return null;
      }
      return new Date(+dm[3], mo - 1, da, (+m[1] % 12) + (ap === 'PM' ? 12 : 0), +m[2]).getTime();
    }
    var r = { start: at(0), end: t.length > 1 ? at(1) : null };
    r.bad = bad;
    return r;
  }
  function apptWhen(ms) {
    return new Date(ms).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
  }
  function apptMismatch(body) {
    var j; try { j = JSON.parse(body); } catch (e) { return null; }
    if (!j || !j.startDateTime) return null;
    var f = apptFormTimes(); if (!f) return null;                          // not the appointment form: leave it alone
    if (f.bad) return f.bad + ' (the request says ' + apptWhen(Date.parse(j.startDateTime)) + ')';
    if (f.start === null) return null;
    var s = Date.parse(j.startDateTime), e = j.endDateTime ? Date.parse(j.endDateTime) : null;
    if (Math.abs(s - f.start) > 60000) return 'start ' + apptWhen(s) + ', but the form shows ' + apptWhen(f.start);
    if (e !== null && f.end !== null && Math.abs(e - f.end) > 60000) return 'end ' + apptWhen(e) + ', but the form shows ' + apptWhen(f.end);
    return null;
  }
  function apptWarn(what) {
    var old = document.getElementById('vp-appt-fail'); if (old) old.parentNode.removeChild(old);
    var m = el('div', { id: 'vp-appt-fail', class: 'vp-out-fail vp-appt-fail', role: 'alert',
      text: 'Appointment NOT saved: it would have been stored with ' + what + '. Check the date, the times and AM/PM, then press Check and Save again.' });
    m.addEventListener('click', function () { if (m.parentNode) m.parentNode.removeChild(m); });
    (root || document.body).appendChild(m);
    setTimeout(function () { if (m.parentNode) m.parentNode.removeChild(m); }, 20000);
  }
  if (!BILLING && /^\/appointments(\/|$)/.test(here())) (function () {
    // The form re-commits the OLD AM/PM when a time box loses focus, so a choice made while the box still has focus was
    // undone a moment later. Commit the box first (its blur handler runs synchronously), then apply the choice once.
    // Nothing is restored later: the form's own recalculation of the end time must stay in charge.
    document.addEventListener('change', function (e) {
      var sel = e.target, box = document.activeElement;
      if (!sel || sel.tagName !== 'SELECT' || !/^time-picker-select/.test(sel.id || '') || sel.vpApplying) return;
      if (!box || box.id !== 'time-selector') return;
      var v = sel.value;
      e.stopImmediatePropagation();
      box.blur();
      sel.vpApplying = true;
      try {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(sel, v);
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      } finally { sel.vpApplying = false; }
      sel.focus();
    }, true);
    var aOpen = XMLHttpRequest.prototype.open, aSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) {
      this.vpAppt = /^(POST|PUT)$/i.test(m) && /\/openmrs\/ws\/rest\/v1\/appointments?(\/|\?|$)/.test(String(u)) && !/status-change/.test(String(u));
      return aOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function (body) {
      if (this.vpAppt && typeof body === 'string' && body.indexOf('startDateTime') >= 0) {
        var bad = apptMismatch(body);
        if (bad) {
          var x = this;
          apptWarn(bad);
          setTimeout(function () { ['error', 'loadend'].forEach(function (t) { try { x.dispatchEvent(new ProgressEvent(t)); } catch (e) {} }); }, 0);
          return;
        }
      }
      return aSend.apply(this, arguments);
    };
  })();
  // Appointments, patient box: when the form repeats its input handler with unchanged text it paints "Loading..." over the
  // answer and never searches again, so the list hangs although the server replied. If "Loading..." stays for 1.5 s with
  // the same text and no search running, repeat the search (last letter off and on). At most twice per text.
  if (!BILLING && /^\/appointments(\/|$)/.test(here())) (function () {
    var searching = 0, seen = '', since = 0, tries = 0, sOpen = XMLHttpRequest.prototype.open, sSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.vpSearch = /\/search\/patient/.test(String(u)); return sOpen.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      if (this.vpSearch) { searching++; this.addEventListener('loadend', function () { searching--; }); }
      return sSend.apply(this, arguments);
    };
    setInterval(function () {
      var box = document.getElementById('PatientSearch'), opts = document.querySelectorAll('[role="option"]');
      if (!box || document.activeElement !== box || box.value.length < 3 || opts.length !== 1 || !/^Loading/.test((opts[0].textContent || '').trim()) || searching) { since = 0; return; }
      if (box.value !== seen) { seen = box.value; tries = 0; since = 0; }
      if (!since) { since = Date.now(); return; }
      if (Date.now() - since < 1500 || tries >= 2) return;
      tries++; since = 0;
      var set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set, full = box.value;
      [full.slice(0, -1), full].forEach(function (v) { set.call(box, v); box.dispatchEvent(new Event('input', { bubbles: true })); });
    }, 300);
  })();
  // Print latest medications on a visit with no prescription: the server says so plainly, but the app shows a generic
  // server error. Show the real answer instead.
  if (!BILLING && /^\/bahmni-v2\//.test(here())) (function () {
    var pOpen = XMLHttpRequest.prototype.open, pSend = XMLHttpRequest.prototype.send;
    function nothing() {
      var old = document.getElementById('vp-print-none'); if (old) old.parentNode.removeChild(old);
      var m = el('div', { id: 'vp-print-none', class: 'vp-out-fail vp-note-info', role: 'status',
        text: 'Nothing to print: no medicines were prescribed in this visit.' });
      m.addEventListener('click', function () { if (m.parentNode) m.parentNode.removeChild(m); });
      (root || document.body).appendChild(m);
      var t0 = Date.now(), hide = setInterval(function () {
        Array.prototype.forEach.call(document.querySelectorAll('.cds--toast-notification, .cds--inline-notification, .cds--actionable-notification'), function (n) {
          if (/server encountered an error|no medications prescribed/i.test(n.textContent || '')) n.style.display = 'none';
        });
        if (Date.now() - t0 > 4000) clearInterval(hide);
      }, 50);
      setTimeout(function () { if (m.parentNode) m.parentNode.removeChild(m); }, 8000);
    }
    XMLHttpRequest.prototype.open = function (m, u) { this.vpPrint = /\/template\/api\/render/.test(String(u)); return pOpen.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      if (this.vpPrint) this.addEventListener('load', function () {
        var t = ''; try { t = this.responseType && this.responseType !== 'text' ? JSON.stringify(this.response) : this.responseText; } catch (e) {}
        if (this.status === 400 && /No medications prescribed/i.test(t || '')) nothing();
      });
      return pSend.apply(this, arguments);
    };
  })();
  // ---------------- consultation safety (22 Dec 2026) ----------------
  function q1(id) { return document.querySelector('[data-testid="' + id + '"]'); }
  function askPerson(cls, title, lines, stay, go, onGo) {
    if (!root || root.querySelector('.' + cls)) return;
    var ov = el('div', { class: 'vp-overlay ' + cls, role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title });
    var no = el('button', { type: 'button', class: 'vp-primary', text: stay, onclick: function () { ov.remove(); } });
    var yes = el('button', { type: 'button', class: 'vp-link vp-ask-go', text: go, onclick: function () { ov.remove(); onGo(); } });
    ov.appendChild(el('div', { class: 'vp-tour' }, [el('h2', { text: title })].concat(lines.map(function (t) { return el('p', { text: t }); }),
      [el('div', { class: 'vp-tour-actions' }, [yes, el('span', { class: 'vp-grow' }), no])])));
    ov.addEventListener('keydown', function (e) { if (e.key === 'Escape') ov.remove(); });
    root.appendChild(ov); no.focus();
  }
  // 1. Unsaved work. Home, the menus and Log out left a half-entered consultation or registration without a word.
  var letGo = false;
  function unsaved() {
    if (BILLING || letGo) return '';
    if (/^\/bahmni-v2\/clinical\//.test(here())) {
      var c = q1('consultation-action-button'), d = q1('action-area-primary-button');
      return c && c.disabled && d && !(d.disabled && /^\s*Done\s*$/.test(d.textContent)) ? 'This consultation' : '';
    }
    if (/^\/bahmni-v2\/registration\/patient\/new/.test(here()))
      return [].some.call(document.querySelectorAll('#first-name, #last-name'), function (i) { return i.value.trim(); }) ? 'This registration' : '';
    return '';
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('a[href], #vp-hdr-logout, [role=menuitem], .cds--menu-item'), what;
    if (!t || (root && root.contains(t) && t.id !== 'vp-hdr-logout') || !(what = unsaved())) return;
    if (t.matches('a[href]')) { var u; try { u = new URL(t.href, location.href); } catch (x) { return; } if (t.target === '_blank' || u.pathname === location.pathname || !/^https?:$/.test(u.protocol)) return; }
    else if (t.id !== 'vp-hdr-logout' && !/log\s?out/i.test(t.textContent || '')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    askPerson('vp-unsaved', what + ' is not saved', ['If you leave now, everything entered here since the last save is lost.'], 'Stay here', 'Leave without saving', function () {
      letGo = true; setTimeout(function () { letGo = false; }, 4000);
      if (document.contains(t)) t.click(); else location.href = '/bahmni-v2/home/';
    });
  }, true);
  window.addEventListener('beforeunload', function (e) { if (unsaved()) { e.preventDefault(); e.returnValue = ''; } });
  // 2. Allergies. Bahmni lets a medicine be prescribed to a patient allergic to it without any warning (tried 22 Dec 2026:
  //    severe penicillin allergy, amoxicillin accepted). The names are compared by medicine group. It is a reminder, not a
  //    drug database: it knows the groups below and equal names, and it never decides for the prescriber.
  var ALLERGY_GROUPS = [
    { n: 'penicillins', a: /penicill|cillin|clavulan/i, d: /cillin|penicill|clavulan/i, near: /\bcef|\bceph/i, nearText: 'is a cephalosporin; some people allergic to penicillins react to these too' },
    { n: 'cephalosporins', a: /cephalospor|\bcef|\bceph/i, d: /\bcef|\bceph/i, near: /cillin|penicill/i, nearText: 'is a penicillin; some people allergic to cephalosporins react to these too' },
    { n: 'sulfonamides', a: /sul(?:f|ph)(?:a|on)|trimoxazole|septrin|fansidar/i, d: /sul(?:f|ph)a(?!te)|trimoxazole|septrin|fansidar/i },
    { n: 'aspirin and anti-inflammatory medicines', a: /nsaid|anti-?inflammator|aspirin|acetylsalicyl|ibuprofen|diclofenac|indomet|naproxen|ketorolac|meloxicam|piroxicam/i, d: /aspirin|acetylsalicyl|ibuprofen|diclofenac|indomet|naproxen|ketorolac|meloxicam|piroxicam/i },
    { n: 'opioids', a: /opioid|opiate|morphine|codeine|pethidine|tramadol|fentanyl/i, d: /morphine|codeine|pethidine|tramadol|fentanyl/i },
    { n: 'macrolides', a: /macrolide|erythromycin|azithromycin|clarithromycin/i, d: /erythromycin|azithromycin|clarithromycin/i },
    { n: 'tetracyclines', a: /cycline/i, d: /cycline/i },
    { n: 'quinolones', a: /quinolone|floxacin|nalidixic/i, d: /floxacin|nalidixic/i },
    { n: 'aminoglycosides', a: /aminoglycoside|gentamicin|amikacin|streptomycin|kanamycin|neomycin/i, d: /gentamicin|amikacin|streptomycin|kanamycin|neomycin/i },
    { n: 'nitroimidazoles', a: /nidazole/i, d: /nidazole/i },
    { n: 'artemisinins', a: /artemi|artemether|artesunate/i, d: /artemi|artemether|artesunate/i },
    { n: 'quinine medicines', a: /quinine|chloroquine|primaquine/i, d: /quinine|chloroquine|primaquine/i },
    { n: 'ACE inhibitors', a: /\bace inhib|[a-z]pril\b/i, d: /[a-z]pril\b/i }
  ];
  var COMMON_WORDS = /^(drug|drugs|oral|tablet|tablets|capsule|solution|injection|powder|suspension|syrup|cream|ointment|acid|sodium|sulfate|sulphate|potassium|calcium|allergy|allergic|other|medicine|unknown|chewable|dispersible|hydrochloride|chloride)$/i;
  function allergyConflict(allergen, drug) {
    for (var i = 0; i < ALLERGY_GROUPS.length; i++) {
      var g = ALLERGY_GROUPS[i]; if (!g.a.test(allergen)) continue;
      if (g.d.test(drug)) return { strong: true, text: drug + ' belongs to the same group (' + g.n + ')' };
      if (g.near && g.near.test(drug)) return { strong: false, text: drug + ' ' + g.nearText };
    }
    var words = (allergen.toLowerCase().match(/[a-z]{5,}/g) || []).filter(function (w) {
      return !COMMON_WORDS.test(w) && !ALLERGY_GROUPS.some(function (g) { return g.a.test(w); });   // (a group word is judged by its group: "sulfa" is not in ferrous sulfate)
    }), low = drug.toLowerCase();
    for (var k = 0; k < words.length; k++) if (low.indexOf(words[k]) >= 0) return { strong: true, text: drug + ' contains it' };
    return null;
  }
  var known = { id: '', names: [], state: '' }, accepted = '';
  function loadAllergies(id) {
    known = { id: id, names: [], state: 'loading' }; accepted = '';
    fetch('/openmrs/ws/fhir2/R4/AllergyIntolerance?_count=100&patient=' + id, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/fhir+json' } })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (j) {
        if (known.id !== id) return;
        known.names = (j.entry || []).map(function (e) { return e.resource || {}; })
          .filter(function (a) { var c = JSON.stringify([a.clinicalStatus, a.verificationStatus]); return !/"(inactive|resolved|refuted|entered-in-error)"/.test(c); })
          .map(function (a) { var c = a.code || {}; return c.text || ((c.coding || []).filter(function (x) { return x.display; })[0] || {}).display || ''; }).filter(Boolean);
        known.state = 'ok';
      }).catch(function () { if (known.id === id) known.state = 'failed'; });
  }
  function textsOf(sel) { return [].map.call(document.querySelectorAll(sel), function (e) { return (e.textContent || '').replace(/\s+/g, ' ').trim(); }).filter(Boolean); }
  function conflicts() {
    var all = known.names.concat(textsOf('[data-testid^="allergy-display-name-"]')), out = [], seen = {};
    textsOf('[data-testid^="medication-name-"]').forEach(function (m) {
      m = m.replace(/\s*-\s*[^-]*$/, '');
      all.forEach(function (a) { var c = allergyConflict(a, m), k = m + '|' + a; if (c && !seen[k]) { seen[k] = 1; out.push({ a: a.replace(/\s*\[drug\]\s*/i, ''), m: m, strong: c.strong, text: c.text }); } });
    });
    return out;
  }
  function conflictLines(l) { return l.map(function (c) { return (c.strong ? 'Recorded allergy: ' : 'Caution, recorded allergy: ') + c.a + '. ' + c.text + '.'; }); }
  function allergyWatch() {
    var m = /^\/bahmni-v2\/clinical\/([0-9a-f-]{36})/i.exec(here()), tile = m && q1('medication-form-tile-test-id');
    if (!tile) { known.id = ''; return; }
    if (known.id !== m[1]) loadAllergies(m[1]);
    var meds = document.querySelectorAll('[data-testid^="medication-name-"]').length, l = meds ? conflicts() : [];
    var lines = conflictLines(l); if (meds && known.state === 'failed') lines.push('The recorded allergies could not be read just now. Check them in the patient\'s record before prescribing.');
    var box = tile.querySelector('.vp-allergy'), key = lines.join('\n');
    if (!key) { if (box) box.remove(); return; }
    if (box && box.getAttribute('data-key') === key) return;
    if (box) box.remove();
    box = el('div', { class: 'vp-allergy' + (l.some(function (c) { return c.strong; }) ? '' : ' vp-allergy-soft'), role: 'alert', 'data-key': key }, [el('strong', { text: 'Allergy check' })].concat(lines.map(function (t) { return el('p', { text: t }); })));
    var title = q1('medication-form-title-test-id'); tile.insertBefore(box, title ? title.nextSibling : tile.firstChild);
  }
  if (!BILLING && /^\/bahmni-v2\//.test(here())) {
    setInterval(allergyWatch, 700);
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-testid="action-area-primary-button"]');
      if (!b || !/^\s*Done\s*$/.test(b.textContent) || !q1('medication-form-tile-test-id')) return;
      var l = conflicts().filter(function (c) { return c.strong; }), key = l.map(function (c) { return c.m + '|' + c.a; }).join('\n');
      if (!l.length || key === accepted) return;
      e.preventDefault(); e.stopImmediatePropagation();
      askPerson('vp-allergy-ask', 'Prescribe despite the allergy?', conflictLines(l), 'Go back and change it', 'Prescribe anyway', function () { accepted = key; b.click(); });
    }, true);
  }
  // In-Patient discharge (Codex audit 12 Dec 2026): Bahmni's discharge records the discharge and frees the bed but leaves
  // the visit open, so discharged patients stayed "in clinic" and later work (documents, prints) landed on the old stay.
  // After a confirmed discharge the nurse now chooses explicitly: close the visit now, or keep it open (e.g. the bill is
  // not settled). Closing uses Bahmni's own end-visit call and is confirmed by reading the visit back from the server.
  function dischargeDialog(visitUuid, who) {
    if (!root || root.querySelector('.vp-discharge-dialog')) return;
    var msg = el('p', { class: 'vp-del-msg', role: 'status' });
    var ov = el('div', { class: 'vp-overlay vp-discharge-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Close the visit' });
    var keep = el('button', { type: 'button', class: 'vp-link', text: 'Keep the visit open', onclick: function () { ov.remove(); } });
    var go = el('button', { type: 'button', class: 'vp-del-go vp-close-visit', text: 'Close the visit now' });
    go.addEventListener('click', function () {
      go.setAttribute('disabled', ''); keep.setAttribute('disabled', ''); msg.textContent = 'Closing the visit' + ELLIPSIS;
      var V = '/openmrs/ws/rest/v1/visit/' + encodeURIComponent(visitUuid) + '?v=custom:(uuid,stopDatetime)';
      fetch('/openmrs/ws/rest/v1/bahmnicore/visit/endVisit?visitUuid=' + encodeURIComponent(visitUuid),
        { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: '{}' })
        .catch(function () {})
        .then(function () { return fetch(V, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } }); })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (v) {
          if (v && v.stopDatetime) { msg.textContent = 'Visit closed.'; setTimeout(function () { ov.remove(); }, 1200); return; }
          throw new Error('not closed');
        })
        .catch(function () {
          msg.textContent = 'The visit could NOT be closed (the server did not confirm it). It is still open: try again, or close it from the patient\'s visit.';
          go.removeAttribute('disabled'); keep.removeAttribute('disabled');
        });
    });
    ov.appendChild(el('div', { class: 'vp-tour' }, [
      el('h2', { text: 'Discharged. Close the visit too?' }),
      el('p', { text: (who ? who + ' has' : 'The patient has') + ' been discharged and the bed is free. The hospital visit is still open.' }),
      el('p', { text: 'Close it now if the patient has left and nothing more will be recorded for this stay. Keep it open only if something is still to be done (for example the bill is not settled); it must then be closed later.' }),
      msg,
      el('div', { class: 'vp-tour-actions' }, [keep, el('span', { class: 'vp-grow' }), go])
    ]));
    root.appendChild(ov);
    go.focus();
  }
  if (!BILLING && /^\/bahmni\/adt(\/|$)/.test(here())) (function () {
    var dOpen = XMLHttpRequest.prototype.open, dSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) {
      this.vpDischarge = /^POST$/i.test(m) && /\/bahmnicore\/discharge(\?|$)/.test(String(u));
      return dOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function (body) {
      if (this.vpDischarge) {
        var sent = null; try { sent = JSON.parse(body); } catch (e) {}
        this.addEventListener('load', function () {
          if (this.status < 200 || this.status >= 300) return;
          var got = null; try { got = JSON.parse(this.responseText); } catch (e) {}
          var visit = (got && got.visitUuid) || (sent && sent.visitUuid);
          var nameEl = document.querySelector('.patient-name, [class*="patient-name"], .patient-info .name');
          if (visit) setTimeout(function () { dischargeDialog(visit, nameEl ? (nameEl.textContent || '').trim().split('\n')[0].slice(0, 60) : ''); }, 300);
        });
      }
      return dSend.apply(this, arguments);
    };
  })();
  function signOutFailed() {
    var m = el('div', { class: 'vp-out-fail', role: 'alert', text: 'Not signed out: the server did not confirm it. Check the connection and press Log out again.' });
    (root || document.body).appendChild(m);
    setTimeout(function () { if (m.parentNode) m.parentNode.removeChild(m); }, 9000);
  }
  function timedFetch(url, opt, ms) {
    // one deadline for the whole exchange: the answer's headers AND its body. Past it the request is cancelled and
    // the promise (or the json() read) fails, so a stalled server can never leave sign-out waiting.
    var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null, t = null, settled = false;
    if (ctl) opt.signal = ctl.signal;
    var deadline = new Promise(function (res, rej) {
      t = setTimeout(function () { if (ctl) try { ctl.abort(); } catch (e) {} rej(new Error('timed out')); }, ms);
    });
    deadline.catch(function () {});
    function done(v) { if (!settled) { settled = true; clearTimeout(t); } return v; }
    return Promise.race([fetch(url, opt), deadline]).then(function (r) {
      return { ok: r.ok, status: r.status, json: function () {
        return Promise.race([r.json(), deadline]).then(done, function (e) { done(); throw e; });
      } };
    }, function (e) { done(); throw e; });
  }
  // Sign out of OpenMRS, and open the sign-in page only once the server confirms nobody is signed in:
  // on a shared ward computer a failed sign-out must not leave the previous user's session behind a sign-in page.
  function openmrsSignOut(btn) {
    if (btn) btn.disabled = true;
    var S = '/openmrs/ws/rest/v1/session';
    function attempt(n) {
      timedFetch(S, { method: 'DELETE', credentials: 'same-origin' }, 8000).catch(function () {})
        .then(function () { return timedFetch(S + '?v=custom:(authenticated)', { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } }, 8000); })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return !!j && j.authenticated === false; }, function () { return false; })
        .then(function (gone) {
          if (gone) return location.replace('/bahmni/home/index.html#/login');
          if (n < 3) return setTimeout(function () { attempt(n + 1); }, 700);
          if (btn) btn.disabled = false;
          signOutFailed();
        });
    }
    attempt(1);
  }
  var BACK_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z"/></svg>';
  var store = {
    get: function (k) { try { return localStorage.getItem('vipers.' + k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem('vipers.' + k, v); } catch (e) {} }
  };
  var help = { pages: {}, faq: [] };
  var role = BILLING ? 'Cashier' : 'Staff';

  // ---------------- page detection ----------------
  function pageId() {
    var p = here(), h = location.hash || '';
    if (BILLING) {
      if (billingLoginPage()) return 'billing-login';
      if (/invoices|payments|estimates/.test(p)) return 'billing-invoices';
      if (/customers/.test(p)) return 'billing-customers';
      return 'billing';
    }
    if (/^\/vipers-stats/.test(p)) return 'biostatistics';
    if (/\/bahmni\/home/.test(p)) return /login/.test(h) ? 'login' : 'home';
    if (/^\/bahmni-v2\/home/.test(p)) return 'home';
    if (/^\/bahmni-v2\/registration\/patient\/new/.test(p)) return 'registration';
    if (/^\/bahmni-v2\/registration\/patient\//.test(p)) return 'registration-edit';
    if (/^\/bahmni-v2\/registration/.test(p)) return 'patient-search';
    if (/^\/bahmni-v2\/patient-documents/.test(p)) return 'documents';
    if (/^\/bahmni-v2\/clinical/.test(p)) {
      // the consultation pad and its forms open on the same URL as the dashboard
      var vis = function (sel) { var e = document.querySelector(sel); return e && e.offsetParent !== null; };
      var txt = document.body ? document.body.innerText : '';
      if (/Pulse \(beats\/min\)/.test(txt) && /Save Form/.test(txt)) return 'vitals';
      if (vis('#diagnoses-search') || vis('#medication-search')) return 'consultation';
      return 'patient-dashboard';
    }
    if (/\/bahmni\/registration/.test(p)) return /patient\/[^/]+/.test(h) && !/new/.test(h) ? 'registration-edit' : (/new/.test(h) ? 'registration' : 'patient-search');
    if (/\/bahmni\/clinical/.test(p)) {
      if (/\/search/.test(h) || h === '' || /patient\/search/.test(h)) return 'clinical-search';
      if (/concept-set-group\/observations/.test(h)) return 'vitals';
      if (/diagnosis/.test(h)) return 'diagnosis';
      if (/treatment|medication|drug/.test(h)) return 'prescriptions';
      if (/orders/.test(h)) return 'lab-orders';
      if (/consultation|disposition|summary/.test(h) && !/dashboard/.test(h)) return 'consultation';
      return 'patient-dashboard';
    }
    if (/^\/bahmni-v2/.test(p)) return 'patient-dashboard';
    if (/^\/lab/.test(p)) return /\/lab\/patient\//.test(p) ? 'lab-results' : 'lab-queue';
    if (/^\/appointments/.test(p)) return /\/admin/.test(h) ? 'admin' : 'appointments';
    if (/\/bahmni\/document-upload|\/bahmni\/patient-documents/.test(p)) return 'documents';
    if (/\/bahmni\/adt/.test(p)) return /\/bed$/.test(h) ? 'adt-bed' : 'adt';
    if (/\/bahmni\/orders/.test(p)) return 'orders';
    if (/\/bahmni\/admin|\/openmrs\/admin|\/implementer-interface/.test(p)) return 'admin';
    if (/\/bahmnireports|\/bahmni\/reports/.test(p)) return 'reports';
    return 'home';
  }

  // ---------------- branding ----------------
  // visible text only (never identifiers); case-insensitive so "BAHMNI EMR LOGIN" is covered too
  var BRAND_RE = /\bbahmni(\s+(emr|lite|clinic))?\b/gi;
  // stock wording that misleads demo users (exact phrases, found in QA on 28 Oct 2026)
  var TEXT_FIXES = [
    [/Simple Invoicing for\s+Individuals\s+Small\s+Businesses/, 'Hospital billing for ' + BRAND],
    [/Report successfully uploaded/, 'Saved successfully'],
    [/This week, no appointments are available for any of the Providers/, 'No appointments are assigned to a specific provider this week.'],
    [/^\s*Implementer Interface\s*$/, 'Form Builder'],
    [/^\s*InPatient\s*$/, 'In-Patient'],
    [/Crater helps you track expenses, record payments & generate beautiful invoices & estimates\.?/, 'Invoices, payments and receipts in UGX for ' + BRAND + '.']
  ];
  var FIX_TEST = /bahmni|Crater|Simple Invoicing|successfully uploaded|any of the Providers|Implementer Interface|^\s*InPatient\s*$/i;
  // the billing engine's copyright line is its licence-required attribution (Attribution Assurance License): never rewritten
  var KEEP_TEXT = /copyright/i;
  // Text is rebranded only inside interface chrome, or when the whole text is just a product name or one of the
  // stock phrases above, and never inside patient or clinical content (a patient called Crater keeps their name).
  var CLINICAL_SEL = 'td, textarea, [contenteditable], [class*="patient"], [class*="Patient"], [class*="diagnos"], [class*="Diagnos"], ' +
    '[class*="observation"], [class*="Observation"], [class*="note"], [class*="Note"], [data-testid*="patient"], .dashboard-section, .cds--data-table';
  var CHROME_SEL = 'header, nav, footer, aside, h1, h2, h3, h4, label, button, th, option, legend, [role="menu"], [role="menuitem"], [role="tab"], ' +
    '.login, .cds--header, .cds--side-nav, .bx--header, .dashboard .apps, .app-name';
  var STANDALONE = /^\s*(powered by\s+)?(bahmni(\s+(emr|lite|clinic))?(\s+(login|home))?|crater)\s*[.:!]?\s*$/i;
  // the product's name and nothing else ("Bahmni Home" on the older patient dashboard) is a label wherever it stands
  var ONLY_NAME = /^\s*(powered by\s+)?bahmni(\s+(emr|lite|clinic))?(\s+(login|home))?\s*[.:!]?\s*$/i;
  function brandable(n) {
    var e = n.parentNode;
    if (ONLY_NAME.test(n.nodeValue)) return true;
    if (!e.closest || e.closest(CLINICAL_SEL)) return false;
    if (e.closest(CHROME_SEL)) return true;
    // short labels such as "Bahmni Help" or "About Crater" (up to four words) outside clinical content
    var words = n.nodeValue.trim().split(/\s+/).length;
    return STANDALONE.test(n.nodeValue) || words <= 4 || stockPhrase(n);
  }
  // the exact stock phrases in TEXT_FIXES are interface text, never patient data: they are fixed wherever they appear
  function stockPhrase(n) { return TEXT_FIXES.some(function (f) { return f[0].test(n.nodeValue); }); }
  // Bahmni's own message alone in a table cell (e.g. the appointments sentence) is interface text; clinical
  // free text never consists solely of one of these stock phrases, so it stays untouched everywhere else.
  var CLINICAL_NO_TD = CLINICAL_SEL.replace(/^td, /, '');
  function wholeStockCell(n) {
    if (!/^\/appointments\//.test(here())) return false;   // the sentence belongs to the Appointments app
    var e = n.parentNode, cell = e.closest && e.closest('td');
    if (!cell || e.closest(CLINICAL_NO_TD)) return false;
    // only Bahmni's appointments sentence is known to sit alone in a table cell; short labels such as "InPatient"
    // could be data (a visit type) and stay protected
    var t = cell.textContent.trim(), m = t.match(/This week, no appointments are available for any of the Providers\.?/);
    return !!m && m[0].trim() === t;
  }
  function brandTitle() {
    var t = document.title || '';
    // (the billing engine's title carries its own slogan after its name: the whole title becomes "<brand> Billing")
    var nt = t.replace(BRAND_RE, BRAND).replace(/\bCrater\b.*$/, BRAND + ' Billing').replace(/^OpenMRS\b/, BRAND).replace(/Implementer Interface/, 'Form Builder');
    if (!nt.trim()) nt = BRAND;
    if (nt !== t) document.title = nt;
  }
  function brandNode(root) {
    var w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (n) {
        if (!n.nodeValue || !FIX_TEST.test(n.nodeValue) || KEEP_TEXT.test(n.nodeValue)) return NodeFilter.FILTER_REJECT;
        var p = n.parentNode && n.parentNode.nodeName;
        return /^(SCRIPT|STYLE|TEXTAREA|INPUT|CODE|PRE)$/.test(p) || (n.parentNode.closest && n.parentNode.closest('#vipers-root,[contenteditable]')) || (n.parentNode.closest && n.parentNode.closest(CLINICAL_SEL) && !wholeStockCell(n) && !STANDALONE.test(n.nodeValue)) || !(brandable(n) || stockPhrase(n))
          ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT;
      }
    });
    var n, nodes = [];
    while ((n = w.nextNode())) nodes.push(n);
    nodes.forEach(function (t) {
      // product names only where brandable(); stock phrases anywhere (outside editable fields)
      var v = brandable(t) ? t.nodeValue.replace(BRAND_RE, BRAND).replace(/\bCrater\b/g, BRAND + ' Billing') : t.nodeValue;
      TEXT_FIXES.forEach(function (f) { v = v.replace(f[0], f[1]); });
      if (v !== t.nodeValue) t.nodeValue = v;
    });
  }
  // hints, tips and labels read aloud: the same names in attributes
  function brandAttrs(root) {
    var links = document.querySelectorAll('a[href^="/bahmni/"], a[href^="/bahmni-v2/"]');
    for (var k = 0; k < links.length; k++) { var h0 = links[k].getAttribute('href'), h1 = neat(h0); if (h1 !== h0) links[k].setAttribute('href', h1); }
    var list = (root.querySelectorAll ? root : document).querySelectorAll('[placeholder], [title], [aria-label], [alt]');
    for (var i = 0; i < list.length; i++) ['placeholder', 'title', 'aria-label', 'alt'].forEach(function (a) {
      var t = list[i].getAttribute(a);
      if (!t || !/bahmni|openmrs/i.test(t)) return;
      list[i].setAttribute(a, /identifier type created for use by/i.test(t) ? 'Patient number' : t.replace(BRAND_RE, BRAND).replace(/\bopenmrs\b/gi, BRAND));
    });
  }
  function brandImages(root) {
    var imgs = (root.querySelectorAll ? root : document).querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      var s = imgs[i].getAttribute('src') || '', alt = imgs[i].getAttribute('alt') || '';
      // match by file name or by alt text (e.g. Lab Entry's fingerprinted "Bahmni Logo" image)
      if ((/logo/i.test(s) || /crater-white/i.test(s) || /bahmni.*logo|logo.*bahmni/i.test(alt)) && !/vipers-assets/.test(s) && !/patient|document/i.test(s)) {
        imgs[i].setAttribute('src', /white/i.test(s) ? '/vipers-assets/logo-white.svg' : '/vipers-assets/logo.svg');
        imgs[i].setAttribute('alt', BRAND);
        imgs[i].classList.add('vipers-logo-img');
      }
    }
    // Crater's login page draws its wordmark as an inline SVG
    if (BILLING) {
      var svgs = document.querySelectorAll('svg.w-48.mb-32');
      for (var j = 0; j < svgs.length; j++) {
        var logo = el('img', { src: '/vipers-assets/logo.svg', alt: BRAND, class: 'vipers-logo-img vp-billing-login-logo' });
        svgs[j].parentNode.replaceChild(logo, svgs[j]);
      }
    }
  }
  function brandFavicon() {
    var links = document.querySelectorAll('link[rel*="icon"]');
    var ok = false;
    for (var i = 0; i < links.length; i++) {
      if (/vipers-assets/.test(links[i].href)) ok = true; else links[i].parentNode.removeChild(links[i]);
    }
    if (!ok) { var l = document.createElement('link'); l.rel = 'icon'; l.type = 'image/svg+xml'; l.href = '/vipers-assets/favicon.svg'; document.head.appendChild(l); }
  }
  // Small wordmark in the Carbon (React) app header; upstream help links -> VIPERS help
  function brandHeader() {
    var hdr = document.querySelector('header.cds--header, .cds--header, header.bx--header, .bx--header');
    if (hdr && !hdr.querySelector('#vp-brand')) {
      var a = el('a', { id: 'vp-brand', href: '/bahmni-v2/home/', title: BRAND, 'aria-label': BRAND + ' home' });
      a.appendChild(el('img', { src: '/vipers-assets/logo-white.svg', alt: BRAND }));
      hdr.insertBefore(a, hdr.firstChild);
    }
    // in app headers, show the DEMO label up here and drop the bottom-left badge (it can cover page content)
    if (hdr && !hdr.querySelector('#vp-hdr-badge')) {
      var tag = el('a', { id: 'vp-hdr-badge', href: '/vipers-assets/about.html', target: '_blank', rel: 'noopener', title: liveSite() ? SITE.hospital + '. About & licences' : 'Demo environment - use fictional patient information only. About & licences' }, [liveSite() ? SITE.hospital : 'DEMO ENVIRONMENT']);
      if (SITE === null && !BILLING) tag.style.visibility = 'hidden';   // (until the server has said which kind it is)
      var brand = hdr.querySelector('#vp-brand');
      if (brand && brand.nextSibling) hdr.insertBefore(tag, brand.nextSibling); else hdr.appendChild(tag);
    }
    if (root) root.classList.toggle('vp-has-header', !!hdr);
    var links = document.querySelectorAll('a[href*="bahmni.atlassian.net"]');
    for (var i = 0; i < links.length; i++) { links[i].href = '/vipers-assets/help.html'; links[i].target = '_blank'; }
  }
  function brandAll() {
    try { brandTitle(); if (document.body) { brandNode(document.body); brandImages(document); brandAttrs(document); brandHeader(); if (root) ensureSpacer(); } brandFavicon(); }
    catch (e) { /* never let the overlay break the host application */ }
  }

  // ---------------- DOM helpers ----------------
  function el(tag, attrs, kids) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    (kids || []).forEach(function (c) { if (c) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  var SPARK = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 14l.9 2.6 2.6.9-2.6.9L19 21l-.9-2.6-2.6-.9 2.6-.9z"/></svg>';

  var root, helpPanel, aiPanel, tipEl;
  function build() {
    root = el('div', { id: 'vipers-root' });

    var badge = el('div', { class: 'vp-badge', style: SITE === null ? 'visibility:hidden' : '', title: 'Use fictional patient information only.' }, [
      el('span', { class: 'vp-badge-tag', text: 'DEMO ENVIRONMENT' }),
      el('span', { class: 'vp-badge-note', text: 'Use fictional patient information only' }),
      el('a', { href: '/vipers-assets/about.html', target: '_blank', rel: 'noopener', class: 'vp-badge-about', text: 'About' })
    ]);

    var helpBtn = el('button', { class: 'vp-fab vp-help-btn', type: 'button', 'aria-label': 'Help for this screen', title: 'Help for this screen', onclick: toggleHelp, text: '?' });
    var aiBtn = el('button', { class: 'vp-fab vp-ai-btn', type: 'button', 'aria-label': 'Ask Vipers AI', title: 'Ask Vipers AI', onclick: toggleAI });
    aiBtn.innerHTML = SPARK + '<span>Ask Vipers AI</span>';

    helpPanel = el('section', { class: 'vp-panel vp-help', role: 'dialog', 'aria-label': 'Help', hidden: '' });
    aiPanel = buildAI();

    root.appendChild(badge);
    // evening mode switch sits in the top bar of every screen (fixed, so it works on every module's header)
    var themeBtn = el('button', { class: 'vp-topswitch vp-theme-btn', type: 'button', role: 'switch', onclick: toggleTheme });
    root.appendChild(themeBtn);
    var homeBtn = null, outBtn = null;
    if (BILLING) {
      homeBtn = el('a', { class: 'vp-fab vp-home-btn', href: HOSPITAL_HOME, title: 'Back to ' + BRAND + ' (patients, clinic, wards)', 'aria-label': 'Back to ' + BRAND });
      homeBtn.innerHTML = BACK_ICON + '<span>Hospital</span>';
      outBtn = el('button', { class: 'vp-fab vp-signout-btn', type: 'button', title: 'Sign out of Billing', 'aria-label': 'Sign out of Billing', onclick: billingSignOut });
      outBtn.innerHTML = OUT_ICON + '<span>Sign out</span>';
    }
    root.appendChild(el('div', { class: 'vp-fabs' }, [homeBtn, outBtn, helpBtn, aiBtn]));
    paintThemeBtn(themeBtn);
    placeThemeSwitch();
    root.appendChild(helpPanel);
    root.appendChild(aiPanel);
    document.body.appendChild(root);
    try { buildBg(); } catch (e) { /* the background is decoration only */ }
  }
  // If the page has a fixed/sticky action bar along the bottom (e.g. the consultation pad's
  // Cancel | Done bar), lift the VIPERS buttons, badge and panels above it so they never cover it.
  // the buttons stay fully visible; they step back only while an open dropdown list actually runs underneath them
  function fabsUnderList() {
    var fabs = root && root.querySelector('.vp-fabs');
    if (!fabs) return;
    var f = fabs.getBoundingClientRect(), hit = false;
    var lists = document.querySelectorAll('.cds--list-box--expanded .cds--list-box__menu, .bx--list-box--expanded .bx--list-box__menu, .bx--dropdown--open .bx--dropdown-list, [role=listbox]');
    for (var i = 0; i < lists.length && !hit; i++) {
      if (root.contains(lists[i])) continue;
      var r = lists[i].getBoundingClientRect();
      if (r.width && r.height && !(r.right <= f.left || f.right <= r.left || r.bottom <= f.top || f.bottom <= r.top)) hit = true;
    }
    root.classList.toggle('vp-under-list', hit);
  }
  // an action bar stays at the bottom: either pinned there, or the end of a page/panel with nothing more below it.
  // A card that merely reaches the window's bottom edge while more of the page lies below is not one.
  function pinned(n) {
    var a, se = document.scrollingElement || document.documentElement;
    for (a = n; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      var cs = getComputedStyle(a);
      if (cs.position === 'fixed' || cs.position === 'sticky') return true;
      if (/auto|scroll/.test(cs.overflowY) && a.scrollHeight > a.clientHeight + 2 && a.scrollTop + a.clientHeight < a.scrollHeight - 2) return false;
    }
    return se.scrollHeight - window.innerHeight - window.scrollY <= 2;
  }
  function liftAboveBottomBars() {
    var lift = 0, barLeft = Infinity, w = window.innerWidth, h = window.innerHeight;
    [[w - 40, h - 8], [w - 160, h - 8], [200, h - 8]].forEach(function (pt) {
      var stack = document.elementsFromPoint ? document.elementsFromPoint(pt[0], pt[1]) : [];
      // look a few layers down: a fixed footer inside a fixed, scrolling panel can be listed after that panel
      for (var i = 0, seen = 0, found = false; i < stack.length && !found && seen < 4; i++) {
        var n = stack[i];
        if (n === document.documentElement || n === document.body || (root && root.contains(n)) || n.id === 'vipers-spacer') continue;
        seen++;
        // a short element flush with the window bottom that is (or holds) a button = an action bar
        for (var a = n; a && a !== document.body; a = a.parentElement) {
          var r = a.getBoundingClientRect();
          if (r.height >= 140) break;
          if (r.height > 0 && Math.abs(r.bottom - h) <= 3 && (a.matches('button,a,[role=button]') || a.querySelector('button,a,[role=button]')) && pinned(a)) {
            lift = Math.max(lift, Math.round(h - r.top));
            // the whole bar, not just the button under the point: widen while the parent is still a short strip along the bottom
            var bar = a;
            while (bar.parentElement && bar.parentElement !== document.body) {
              var pr = bar.parentElement.getBoundingClientRect();
              if (pr.height >= 140 || Math.abs(pr.bottom - h) > 3) break;
              bar = bar.parentElement;
            }
            barLeft = Math.min(barLeft, bar.getBoundingClientRect().left);
            found = true;
            break;
          }
        }
      }
    });
    // whatever panel scrolls underneath the floating buttons gets bottom room, so its last row can scroll clear
    var under = document.elementsFromPoint ? document.elementsFromPoint(w - 60, h - 30) : [];
    for (var u = 0; u < under.length; u++) {
      if (root.contains(under[u])) continue;
      for (var s = under[u]; s && s !== document.body && s !== document.documentElement; s = s.parentElement) {
        var st = getComputedStyle(s);
        if (/auto|scroll/.test(st.overflowY) && s.scrollHeight > s.clientHeight + 4) { s.classList.add('vp-scroll-pad'); break; }
      }
      break;
    }
    // a bar that leaves room on its left (the consultation pad beside the patient's record): sit beside the bar, at the
    // bottom, instead of floating over the form's fields above it
    var beside = lift > 0 && lift <= 90 && barLeft >= 460 && barLeft < w - 200;
    root.classList.toggle('vp-beside-bar', beside);
    root.style.setProperty('--vp-side', beside ? Math.round(w - barLeft + 12) + 'px' : '14px');
    root.style.setProperty('--vp-lift', (beside ? 0 : lift) + 'px');
    root.classList.toggle('vp-compact', lift > 0); // inside forms with an action bar: icon-only AI button
  }
  function ensureSpacer() {
    var s = document.getElementById('vipers-spacer');
    if (!s) { s = el('div', { id: 'vipers-spacer', 'aria-hidden': 'true' }); }
    // last flow element of <body>, just before the (fixed-position) VIPERS layer
    if (root.parentNode !== document.body) document.body.appendChild(root); // app re-rendered <body>
    if (s.parentNode !== document.body) document.body.insertBefore(s, root);
  }

  // ---------------- help ----------------
  function currentHelp() {
    var id = pageId();
    return { id: id, h: help.pages[id] || help.pages[id.split('-')[0]] || help.pages.home || { title: 'Help', tip: '', steps: [] } };
  }
  function renderHelp() {
    var c = currentHelp().h;
    helpPanel.innerHTML = '';
    helpPanel.appendChild(el('header', {}, [
      el('h2', { text: c.title }),
      el('button', { class: 'vp-x', type: 'button', 'aria-label': 'Close help', onclick: toggleHelp, text: TIMES })
    ]));
    if (c.tip) helpPanel.appendChild(el('p', { class: 'vp-tip', text: c.tip }));
    if (c.steps && c.steps.length) {
      var ol = el('ol');
      c.steps.forEach(function (s) { ol.appendChild(el('li', { text: s })); });
      helpPanel.appendChild(ol);
    }
    helpPanel.appendChild(el('p', { class: 'vp-more' }, [
      'Still stuck? ',
      el('a', { href: '#', onclick: function (e) { e.preventDefault(); toggleHelp(); toggleAI(true); }, text: 'Ask Vipers AI' }),
      ' ' + String.fromCharCode(183) + ' ',
      el('a', { href: '#', onclick: function (e) { e.preventDefault(); toggleHelp(); startTour(true); }, text: 'Replay tour' })
    ]));
  }
  function toggleHelp() {
    var open = helpPanel.hasAttribute('hidden');
    closePanels();
    if (open) { renderHelp(); helpPanel.removeAttribute('hidden'); }
  }
  function closePanels() { helpPanel.setAttribute('hidden', ''); aiPanel.setAttribute('hidden', ''); }

  function showTip() {
    if (store.get('tips.off') || window.innerWidth < 640) return; // on phones the ? button gives the same help
    var c = currentHelp();
    if (!c.h.tip || store.get('tip.' + c.id) || c.id === 'login' || root.querySelector('.vp-overlay')) return;
    if (tipEl) tipEl.remove();
    tipEl = el('div', { class: 'vp-toast', role: 'status' }, [
      el('strong', { text: 'Quick tip' }),
      el('span', { text: c.h.tip }),
      el('div', { class: 'vp-toast-actions' }, [
        el('button', { type: 'button', text: 'Got it', onclick: function () { store.set('tip.' + c.id, '1'); tipEl.remove(); } }),
        el('button', { type: 'button', class: 'vp-link', text: 'Turn off tips', onclick: function () { store.set('tips.off', '1'); tipEl.remove(); } })
      ])
    ]);
    root.appendChild(tipEl);
    setTimeout(function () { if (tipEl && tipEl.parentNode) { store.set('tip.' + c.id, '1'); tipEl.remove(); } }, 15000);
  }

  // ---------------- walkthrough ----------------
  var TOUR = [
    { t: 'Welcome to VIPERS HOSPITAL', b: 'The home screen shows the modules your role can use, such as Registration, Clinical, Lab, Appointments and Billing. Click a tile to open it. You can always come back with the home icon at the top of each screen.' },
    { t: 'Find a patient, then work on their record', b: 'Most work starts by searching for a patient by name or ID. Open the patient to see their dashboard, start a visit, and record consultations, vitals, diagnoses, prescriptions and lab orders.' },
    { t: 'Help is always here', b: 'Use the ? button for short step-by-step help on the current screen, or Ask Vipers AI to ask how to do something in the system. This is a demo, so please use fictional patient information only.' }
  ];
  function startTour(force) {
    if (!force && (store.get('tour.done') || BILLING)) return;
    var i = 0;
    var ov = el('div', { class: 'vp-overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Welcome tour' });
    var card = el('div', { class: 'vp-tour' });
    ov.appendChild(card);
    function done(remember) { if (remember) store.set('tour.done', '1'); ov.remove(); }
    function render() {
      card.innerHTML = '';
      card.appendChild(el('p', { class: 'vp-step', text: 'Step ' + (i + 1) + ' of ' + TOUR.length }));
      card.appendChild(el('h2', { text: TOUR[i].t }));
      card.appendChild(el('p', { text: liveSite() ? TOUR[i].b.replace(/ This is a demo, .*$/, '') : TOUR[i].b }));
      var actions = el('div', { class: 'vp-tour-actions' }, [
        el('label', { class: 'vp-check' }, [el('input', { type: 'checkbox', id: 'vp-noshow', checked: '' }), " Don't show again"]),
        el('span', { class: 'vp-grow' }),
        el('button', { type: 'button', class: 'vp-link', text: 'Skip', onclick: function () { done(document.getElementById('vp-noshow').checked); } }),
        i > 0 ? el('button', { type: 'button', class: 'vp-secondary', text: 'Back', onclick: function () { i--; render(); } }) : null,
        el('button', { type: 'button', class: 'vp-primary', text: i < TOUR.length - 1 ? 'Next' : 'Finish', onclick: function () {
          if (i < TOUR.length - 1) { i++; render(); } else done(document.getElementById('vp-noshow').checked);
        } })
      ]);
      card.appendChild(actions);
    }
    render();
    root.appendChild(ov);
  }

  // ---------------- Ask Vipers AI ----------------
  var chatHistory = [], aiLog, aiInput, aiSuggest, busy = false;
  function buildAI() {
    var p = el('section', { class: 'vp-panel vp-ai', role: 'dialog', 'aria-label': 'Ask Vipers AI', hidden: '' });
    var orb = el('span', { class: 'vp-ai-orb', 'aria-hidden': 'true' }); orb.innerHTML = SPARK;
    var head = el('header', {}, [
      el('div', { class: 'vp-ai-id' }, [orb, el('div', {}, [el('h2', { text: 'Ask Vipers AI' }), el('p', { class: 'vp-ai-sub', text: 'Your guide to using VIPERS HOSPITAL' })])]),
      el('button', { class: 'vp-x', type: 'button', 'aria-label': 'Close Ask Vipers AI', onclick: toggleAI, text: TIMES })]);
    aiLog = el('div', { class: 'vp-log', 'aria-live': 'polite' });
    aiSuggest = el('div', { class: 'vp-suggest' });
    aiInput = el('input', { type: 'text', maxlength: '400', placeholder: 'Ask how to do something\u2026', 'aria-label': 'Your question' });
    var send = el('button', { type: 'submit', class: 'vp-send', 'aria-label': 'Ask', title: 'Ask' });
    send.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    var form = el('form', { class: 'vp-ask', onsubmit: function (e) { e.preventDefault(); ask(aiInput.value); } }, [aiInput, send]);
    p.appendChild(head);
    p.appendChild(aiLog);
    p.appendChild(aiSuggest);
    p.appendChild(form);
    p.appendChild(el('p', { class: 'vp-fine', text: 'Helps with using the software only - no medical advice. Do not enter patient details.' }));
    return p;
  }
  function addMsg(who, text, src) {
    var m = el('div', { class: 'vp-msg vp-' + who });
    text.split('\n').forEach(function (line, idx) { if (idx) m.appendChild(el('br')); m.appendChild(document.createTextNode(line.replace(/\*\*/g, ''))); });
    if (src && src !== 'ai') m.appendChild(el('span', { class: 'vp-src', text: src === 'help' || src === 'cache' ? 'from Help' : '' }));
    aiLog.appendChild(m);
    // an answer opens at its first line (a long one would otherwise show only its end); the user's own lines at the bottom
    aiLog.scrollTop = who === 'bot' ? Math.max(0, m.offsetTop - 8) : aiLog.scrollHeight;
  }
  function renderSuggestions() {
    var c = currentHelp().h;
    var ex = (c.examples && c.examples.length ? c.examples : (help.pages.home && help.pages.home.examples) || []).slice(0, 3);
    aiSuggest.innerHTML = '';
    // standing question: explains whatever screen is open, from the verified help (instant, no AI call)
    aiSuggest.appendChild(el('button', { type: 'button', class: 'vp-chip vp-chip-explain', text: 'Explain this screen', onclick: explainScreen }));
    ex.forEach(function (q) { aiSuggest.appendChild(el('button', { type: 'button', class: 'vp-chip', text: q, onclick: function () { ask(q); } })); });
  }
  // Biostatistics: the written analysis on screen (hospital totals only), for Ask Vipers AI to explain
  function statsOnScreen() {
    var st = window.VIPERS_STATS;
    return pageId() === 'biostatistics' && st && st.lines ? ['Period shown: ' + st.period].concat(st.lines).slice(0, 60) : undefined;
  }
  function explainScreen() {
    var c = currentHelp().h;
    addMsg('me', 'Explain this screen');
    var lines = [(c.title || 'This screen') + ': ' + (c.tip || '')];
    (c.steps || []).forEach(function (s, i) { lines.push((i + 1) + '. ' + s); });
    var st = statsOnScreen();
    if (st) { lines.push('Key figures now (' + window.VIPERS_STATS.period.toLowerCase() + ' view):'); st.slice(1, 4).forEach(function (s) { lines.push('- ' + s); }); }
    lines.push('Ask me anything else about this screen or what to do next.');
    addMsg('bot', lines.join('\n'), 'help');
    chatHistory.push({ role: 'user', content: 'Explain this screen' }, { role: 'assistant', content: lines.join('\n') });
  }
  function toggleAI(forceOpen) {
    var open = forceOpen === true || aiPanel.hasAttribute('hidden');
    closePanels();
    if (!open) return;
    if (!aiLog.childNodes.length) addMsg('bot', 'Need help using VIPERS HOSPITAL? Ask me how to complete a task.');
    renderSuggestions();
    aiPanel.removeAttribute('hidden');
    aiInput.focus();
  }
  // Visible control labels (buttons, tabs, menus, field labels) so the AI knows what this screen offers.
  // Never patient data: skip patient panels/lists and anything with digits; the server filters again.
  function screenLabels() {
    var seen = {}, out = [];
    var els = document.querySelectorAll('button, [role=tab], .tab-item a, label, th, legend, .section-title, .cds--side-nav__link-text, [class*="AppTile_label"], .cds--breadcrumb-item a, select option:checked');
    for (var i = 0; i < els.length && out.length < 60; i++) {
      var e = els[i];
      if (e.closest('#vipers-root') || !e.offsetParent) continue;
      if (e.closest('[class*="patient" i], [class*="Patient"], .active-patient, [data-testid*="patient" i]')) continue;
      var t = (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
      if (!t || t.length > 40 || /\d|@/.test(t) || seen[t]) continue;
      seen[t] = 1; out.push(t);
    }
    return out;
  }
  function ask(q) {
    q = (q || '').trim();
    if (!q || busy) return;
    busy = true; aiInput.value = '';
    addMsg('me', q);
    var wait = el('div', { class: 'vp-msg vp-bot vp-wait', 'aria-label': 'Thinking' }, [el('span', { class: 'vp-dot' }), el('span', { class: 'vp-dot' }), el('span', { class: 'vp-dot' })]);
    aiLog.appendChild(wait);
    fetch('/vipers-ai/api/chat', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q, page: pageId(), role: role, history: chatHistory.slice(-4), screen: screenLabels(), stats: statsOnScreen() })
    }).then(function (r) { return r.json(); }).then(function (j) {
      wait.remove();
      addMsg('bot', j.answer || 'Sorry, something went wrong. Please use the Help (?) panel.', j.source);
      // a question refused for privacy or scope was not sent anywhere, so it must not travel later as history either
      if (j.source !== 'privacy' && j.source !== 'policy') chatHistory.push({ role: 'user', content: q }, { role: 'assistant', content: j.answer || '' });
    }).catch(function () {
      wait.remove();
      addMsg('bot', 'Ask Vipers AI is not reachable right now. The Help (?) panel still has step-by-step instructions.');
    }).then(function () { busy = false; });
  }

  // ---------------- role ----------------
  var ROLE_BY_USER = { 'demo.reception': 'Receptionist', 'demo.doctor': 'Doctor', 'demo.lab': 'Laboratory technician', 'demo.cashier': 'Cashier', 'demo.admin': 'Demo administrator', 'demo.nurse': 'Ward nurse' };
  // Biostatistics is for roles with this privilege (the server checks it again for the data itself)
  var STATS_PRIVILEGE = 'app:vipers-biostatistics', statsAllowed = false, clinicalAllowed = false;
  // staff of a hospital have usernames of their own: their role says who they are
  var ROLE_BY_ROLE = [['VIPERS Demo Admin', 'Demo administrator'], ['VIPERS Doctor', 'Doctor'], ['VIPERS Ward Nurse', 'Ward nurse'], ['VIPERS Lab Technician', 'Laboratory technician'], ['VIPERS Receptionist', 'Receptionist'], ['VIPERS Cashier', 'Cashier']];
  function roleOf(u) {
    var names = (u.roles || []).map(function (r) { return r.name; }), hit = ROLE_BY_ROLE.filter(function (x) { return names.indexOf(x[0]) >= 0; })[0];
    return ROLE_BY_USER[u.username] || (hit ? hit[1] : 'Staff');
  }
  function roleShown() { return liveSite() ? role.replace('Demo administrator', 'Administrator') : role; }
  function loadRole() {
    if (BILLING) return;
    fetch('/openmrs/ws/rest/v1/session?v=custom:(authenticated,user:(username,privileges:(name),roles:(name)))', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (s) {
        var u = s && s.user;
        if (u && u.username) role = roleOf(u);
        clinicalAllowed = !!u && ((u.privileges || []).some(function (p) { return p.name === 'app:clinical'; }) || (u.roles || []).some(function (r) { return r.name === 'System Developer'; }));
        statsAllowed = !!u && ((u.privileges || []).some(function (p) { return p.name === STATS_PRIVILEGE; }) || (u.roles || []).some(function (r) { return r.name === 'System Developer'; }));
      })
      .catch(function () {});
  }
  // Home: a Biostatistics tile after the module tiles, built from the tile Home already shows (same look and size)
  function ensureStatsTile() {
    if (BILLING || lastPage !== 'home' || !statsAllowed || document.getElementById('vp-stats-tile')) return;
    var tiles = document.querySelectorAll('a[class*="AppTile_tile"][data-testid]');
    if (!tiles.length) return;
    var last = tiles[tiles.length - 1], t = last.cloneNode(true);
    t.id = 'vp-stats-tile'; t.href = '/vipers-stats/'; t.setAttribute('data-testid', 'vipers-biostatistics'); t.removeAttribute('target');
    var label = t.querySelector('[class*="AppTile_label"]'), icon = t.querySelector('[class*="AppTile_bottom"] > span');
    var copied = t.querySelector('.vp-tile-brief'); if (copied) copied.parentNode.removeChild(copied);  // tileBriefs adds its own
    if (label) label.textContent = 'Biostatistics';
    if (icon) icon.innerHTML = pmIcon('stats', 30);
    t.setAttribute('aria-label', 'Biostatistics');
    last.parentNode.appendChild(t);
  }

  // ---------------- warm the browser cache ----------------
  // After the home page has loaded and the browser is idle, pre-download (lowest priority) the code of the
  // modules this user can open, so the first visit to each module is also fast. Code files are cached for a
  // year (fingerprinted names); patient data is never prefetched. Skipped on 2G / data-saver connections.
  function warmModules() {
    var c = navigator.connection || {};
    if (c.saveData || /(^|-)2g$/.test(c.effectiveType || '') || store.get('warmed') === today()) return;
    var map = [[/clinical/, '/bahmni/clinical/index.html'], [/appointments/, '/appointments/index.html'], [/^\/lab|\/lab$/, '/lab/'],
      [/implementer-interface/, '/implementer-interface/index.html'], [/\/admin/, '/bahmni/admin/index.html'], [/reports/, '/bahmni/reports/index.html'],
      [/document-upload/, '/bahmni/document-upload/index.html']];
    var pages = [];
    var tiles = document.querySelectorAll('a[href]');
    for (var i = 0; i < tiles.length; i++) {
      var href = tiles[i].getAttribute('href') || '';
      for (var j = 0; j < map.length; j++) if (map[j][0].test(href) && pages.indexOf(map[j][1]) < 0) pages.push(map[j][1]);
    }
    var seen = {};
    var next = function () {
      var p = pages.shift();
      if (!p) { store.set('warmed', today()); return; }
      fetch(p, { credentials: 'same-origin' }).then(function (r) { return r.text(); }).then(function (html) {
        var base = p.replace(/[^\/]*$/, ''), re = /(?:src|href)="([^"]+\.(?:js|css))(?:\?[^"]*)?"/g, m;
        while ((m = re.exec(html))) {
          var u = new URL(m[1], location.origin + base).pathname;
          if (seen[u]) continue; seen[u] = 1;
          // "as" makes the browser request it as a script/style (without it, it is fetched like a page)
          var l = document.createElement('link'); l.rel = 'prefetch'; l.as = /\.css$/.test(u) ? 'style' : 'script'; l.href = u; document.head.appendChild(l);
        }
      }).catch(function () {}).then(function () { setTimeout(next, 1500); });
    };
    next();
  }
  function today() { return new Date().toISOString().slice(0, 10); }

  // ---------------- one-click demo sign-in ----------------
  // Open demo (fictional data only): the login pages show a card per role instead of a password form.
  // A card fills and submits the stock form, so Bahmni/Crater create their sessions exactly as usual.
  var ACCOUNTS = [
    { u: 'demo.reception', p: 'liverpool', t: 'Reception', d: 'Register patients, start visits, book appointments, upload documents' },
    { u: 'demo.doctor', p: 'arsenal', t: 'Doctor', d: 'Consultations, vital signs, diagnoses, prescriptions, lab orders' },
    { u: 'demo.nurse', p: 'brighton', t: 'Ward Nurse', d: 'Admissions, bed allocation, ward transfers and discharges' },
    { u: 'demo.lab', p: 'chelsea', t: 'Laboratory', d: 'Lab work queue, enter and save test results' },
    { u: 'demo.cashier', p: 'everton', t: 'Cashier', d: 'Patient lookup and the Billing system' },
    { u: 'demo.admin', p: 'fulham', t: 'Administrator', d: 'Reports, audit log, form builder, appointment services' }
  ];
  var BILLING_ACCOUNT = { u: 'demo.cashier@vipers.demo', p: 'everton' };
  var session = {
    get: function (k) { try { return sessionStorage.getItem('vipers.' + k); } catch (e) { return null; } },
    set: function (k, v) { try { sessionStorage.setItem('vipers.' + k, v); } catch (e) {} },
    del: function (k) { try { sessionStorage.removeItem('vipers.' + k); } catch (e) {} }
  };
  // native setter + input event: updates both AngularJS ng-model and Vue v-model
  function setVal(input, v) {
    var proto = input.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, v);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // ---------------- premium icon set (one family everywhere: sign-in cards, Home tiles, admin tiles, dashboard) -----
  // 24x24, 1.8 stroke, soft duotone fill. Drawn for VIPERS; no icon font or internet needed.
  var F = ' fill="currentColor" fill-opacity=".16" stroke="none"';
  var PM_ICONS = {
    registration: '<rect x="3" y="5" width="18" height="14" rx="3.5"' + F + '/><rect x="3" y="5" width="18" height="14" rx="3.5"/><circle cx="9" cy="10.6" r="2.3"/><path d="M5.6 16.2c.7-1.7 1.9-2.6 3.4-2.6s2.7.9 3.4 2.6"/><path d="M14.6 10h4M14.6 13.4h3"/>',
    clinical: '<circle cx="18.6" cy="10.6" r="2.6"' + F + '/><path d="M6 3.5v4.8a4 4 0 0 0 8 0V3.5"/><path d="M4.8 3.5h2.4M12.8 3.5h2.4"/><path d="M10 12.3v2.4a4.6 4.6 0 0 0 9.2 0v-1.5"/><circle cx="18.6" cy="10.6" r="2.4"/>',
    ward: '<path d="M10.5 9.5H18a3 3 0 0 1 3 3V14H10.5z"' + F + '/><path d="M3 5.5v14M3 14h18v5.5"/><path d="M21 14v-1.5a3 3 0 0 0-3-3h-7.5V14"/><circle cx="6.8" cy="10.8" r="2"/>',
    lab: '<path d="M7.4 14.2h9.2l2.5 4.6a1.6 1.6 0 0 1-1.4 2.4H6.3a1.6 1.6 0 0 1-1.4-2.4z"' + F + '/><path d="M9 3h6M10.2 3v5.8L4.9 18.8a1.6 1.6 0 0 0 1.4 2.4h11.4a1.6 1.6 0 0 0 1.4-2.4L13.8 8.8V3"/><path d="M7.4 14.2h9.2"/><circle cx="11" cy="17.6" r=".6"/><circle cx="14" cy="16.4" r=".6"/>',
    cashier: '<rect x="3" y="6.5" width="18" height="13" rx="3"' + F + '/><rect x="3" y="6.5" width="18" height="13" rx="3"/><path d="M6.5 6.5 15 3.6l1.2 2.9"/><path d="M3 10.6h18"/><circle cx="16.8" cy="15" r="1.1"/>',
    administrator: '<path d="M12 3 19.5 6v5.6c0 4.4-3.2 8.1-7.5 9.4-4.3-1.3-7.5-5-7.5-9.4V6z"' + F + '/><path d="M12 3 19.5 6v5.6c0 4.4-3.2 8.1-7.5 9.4-4.3-1.3-7.5-5-7.5-9.4V6z"/><path d="m8.8 12.1 2.2 2.2 4.3-4.4"/>',
    billing: '<path d="M6 3h12v18l-2.4-1.5-2.4 1.5-2.4-1.5-2.4 1.5L6 19.6z"' + F + '/><path d="M6 3h12v18l-2.4-1.5-2.4 1.5-2.4-1.5-2.4 1.5L6 19.6z"/><path d="M9 7.8h6M9 11.2h6M9 14.6h3.6"/>',
    documents: '<path d="M3 7.2a2.2 2.2 0 0 1 2.2-2.2h3.9l2.1 2.1h7.6A2.2 2.2 0 0 1 21 9.3v8.5a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 17.8z"' + F + '/><path d="M3 7.2a2.2 2.2 0 0 1 2.2-2.2h3.9l2.1 2.1h7.6A2.2 2.2 0 0 1 21 9.3v8.5a2.2 2.2 0 0 1-2.2 2.2H5.2A2.2 2.2 0 0 1 3 17.8z"/><path d="M12 10.6v5.4M9.3 13.3h5.4"/>',
    appointments: '<rect x="3" y="5" width="18" height="16" rx="3.2"' + F + '/><rect x="3" y="5" width="18" height="16" rx="3.2"/><path d="M3 10h18M8 3v4M16 3v4"/><path d="m9 15.2 2.1 2.1 4-4.1"/>',
    reports: '<rect x="3" y="3" width="18" height="18" rx="3.5"' + F + '/><rect x="3" y="3" width="18" height="18" rx="3.5"/><path d="M7.5 16.5V13M12 16.5V8M16.5 16.5v-5.5"/>',
    forms: '<rect x="5" y="4.5" width="14" height="16.5" rx="2.6"' + F + '/><rect x="5" y="4.5" width="14" height="16.5" rx="2.6"/><path d="M9 3h6v3.2H9z"/><path d="M8.6 11h6.8M8.6 14.4h6.8M8.6 17.8h4"/>',
    admin: '<circle cx="16" cy="7" r="2.3"' + F + '/><circle cx="8" cy="12" r="2.3"' + F + '/><circle cx="11" cy="17" r="2.3"' + F + '/><path d="M4 7h9.7M18.3 7H20M4 12h1.7M10.3 12H20M4 17h4.7M13.3 17H20"/><circle cx="16" cy="7" r="2.3"/><circle cx="8" cy="12" r="2.3"/><circle cx="11" cy="17" r="2.3"/>',
    orders: '<rect x="4" y="3.5" width="16" height="17" rx="3"' + F + '/><rect x="4" y="3.5" width="16" height="17" rx="3"/><path d="m7.6 8.6 1.4 1.4 2.4-2.4M13.4 9h3.4M7.6 14.6l1.4 1.4 2.4-2.4M13.4 15h3.4"/>',
    people: '<circle cx="9" cy="8" r="3.3"' + F + '/><circle cx="9" cy="8" r="3.3"/><path d="M3 19.5c.8-3.1 3.2-4.8 6-4.8s5.2 1.7 6 4.8"/><path d="M16 4.9a3.1 3.1 0 0 1 0 6.1M18 14.9c1.7.6 2.7 2.1 3 4.6"/>',
    stats: '<rect x="3" y="3" width="18" height="18" rx="3.5"' + F + '/><rect x="3" y="3" width="18" height="18" rx="3.5"/><path d="M6.5 15.5l3.5-4 3 2.5 4.5-6"/><circle cx="17.5" cy="8" r="1.2"/><path d="M6.5 18h11"/>',
    pulse: '<path d="M20.8 8.7A5 5 0 0 0 12 5.5a5 5 0 0 0-8.8 3.2c0 5.6 8.8 11.2 8.8 11.2s8.8-5.6 8.8-11.2z"' + F + '/><path d="M20.8 8.7A5 5 0 0 0 12 5.5a5 5 0 0 0-8.8 3.2c0 5.6 8.8 11.2 8.8 11.2s8.8-5.6 8.8-11.2z"/><path d="M4 12.2h3.8l1.6-3 3 6 2-4h5.6"/>'
  };
  function pmIcon(name, size) {
    return '<svg viewBox="0 0 24 24" width="' + (size || 24) + '" height="' + (size || 24) + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-vp-icon="' + name + '">' + PM_ICONS[name] + '</svg>';
  }
  // sign-in role cards use the same family (card() wraps these paths in its own <svg>)
  var CARD_ICONS = { 'Reception': PM_ICONS.registration, 'Doctor': PM_ICONS.clinical, 'Ward Nurse': PM_ICONS.ward, 'Laboratory': PM_ICONS.lab,
    'Cashier': PM_ICONS.cashier, 'Administrator': PM_ICONS.administrator, 'Billing': PM_ICONS.billing, 'Biostatistics': PM_ICONS.stats };
  var CARD_ICON_DEFAULT = PM_ICONS.billing;
  // Home tiles (2.0): the tile's data-testid ends with the app id
  var TILE_ICONS = [[/registration/, 'registration'], [/clinical/, 'clinical'], [/reports/, 'reports'], [/implementer\.interface/, 'forms'], [/bahmni\.lab/, 'lab'],
    [/document\.upload/, 'documents'], [/appointment/, 'appointments'], [/billing/, 'billing'], [/adt/, 'ward'], [/admin/, 'admin'], [/orders/, 'orders']];
  // older Admin / Reports dashboards: tiles are links with a font icon; pick by their text
  var OLD_TILE_ICONS = [[/patient|registration/i, 'registration'], [/order/i, 'orders'], [/form|concept|dictionary/i, 'forms'], [/report/i, 'reports'],
    [/audit|log/i, 'reports'], [/user|privilege|role/i, 'people'], [/location|ward|bed/i, 'ward'], [/lab|test/i, 'lab'], [/appointment|service/i, 'appointments']];
  // Home tiles: one short line on what the section is for, ending with the next section in the patient's journey
  // (Registration > Clinical > Lab Entry > In-Patient > Billing > Appointment Scheduling > Patient Documents > Reports).
  // Reports, Admin, Form Builder and Biostatistics stand outside the journey, so they have no "Next".
  var TILE_BRIEFS = [
    [/registration/, 'Find or register the patient and start the visit.', 'Clinical'],
    [/clinical/, 'The doctor records vitals, diagnosis, tests and medicines.', 'Lab Entry'],
    [/bahmni\.lab/, 'Enter the results of the tests the doctor ordered.', 'In-Patient'],
    [/adt/, 'If admitted: a ward bed, transfers and discharge.', 'Billing'],
    [/billing/, 'Invoice the visit and record the payment.', 'Appointment Scheduling'],
    [/appointment/, 'Book the patient\'s follow-up visit.', 'Patient Documents'],
    [/document\.upload/, 'Attach scans, letters and reports to the record.', 'Reports'],
    [/reports/, 'Registers and counts of the hospital\'s work.', ''],
    [/implementer\.interface/, 'Design and print the clinical forms.', ''],
    [/admin/, 'Audit log, order sets and data export.', ''],
    [/vipers-biostatistics/, 'Trends and analysis across the whole hospital.', '']
  ];
  function tileBriefs() {
    if (BILLING || lastPage !== 'home') return;
    var tiles = document.querySelectorAll('a[class*="AppTile_tile"][data-testid]');
    for (var i = 0; i < tiles.length; i++) {
      var id = tiles[i].getAttribute('data-testid') || '', b = null;
      for (var k = 0; k < TILE_BRIEFS.length; k++) if (TILE_BRIEFS[k][0].test(id)) { b = TILE_BRIEFS[k]; break; }
      var have = tiles[i].querySelector('.vp-tile-brief');
      if (!b) { if (have) have.parentNode.removeChild(have); continue; }
      if (have && have.getAttribute('data-for') === id) continue;
      if (have) have.parentNode.removeChild(have);
      var p = document.createElement('p');
      p.className = 'vp-tile-brief'; p.setAttribute('data-for', id);
      p.appendChild(document.createTextNode(b[1]));
      // (Reception has no Reports: its journey ends with Patient Documents)
      var has = b[2] !== 'Reports' || [].some.call(tiles, function (x) { return /reports/.test(x.getAttribute('data-testid') || '') || /\/reports/.test(x.getAttribute('href') || ''); });
      if (b[2] && has) { var n = document.createElement('span'); n.className = 'vp-tile-next'; n.textContent = 'Next \u2192 ' + b[2]; p.appendChild(n); }
      tiles[i].appendChild(p);
    }
  }
  function upgradeIcons() {
    var tiles = document.querySelectorAll('a[class*="AppTile_tile"][data-testid]');
    for (var i = 0; i < tiles.length; i++) {
      var span = tiles[i].querySelector('[class*="AppTile_bottom"] > span'), svg = span && span.querySelector('svg');
      if (!svg || svg.getAttribute('data-vp-icon')) continue;
      var id = tiles[i].getAttribute('data-testid') || '', name = 'clinical';
      for (var k = 0; k < TILE_ICONS.length; k++) if (TILE_ICONS[k][0].test(id)) { name = TILE_ICONS[k][1]; break; }
      span.innerHTML = pmIcon(name, 30);
    }
    var old = document.querySelectorAll('.dashboard .apps li > a');
    for (var j = 0; j < old.length; j++) {
      var a = old[j], ico = a.querySelector('i, .fa, img');
      if (!ico || a.querySelector('[data-vp-icon]')) continue;
      var t = a.textContent || '', nm = 'admin';
      for (var m = 0; m < OLD_TILE_ICONS.length; m++) if (OLD_TILE_ICONS[m][0].test(t)) { nm = OLD_TILE_ICONS[m][1]; break; }
      var wrap = document.createElement('span'); wrap.className = 'vp-old-ico'; wrap.innerHTML = pmIcon(nm, 30);
      ico.parentNode.replaceChild(wrap, ico);
    }
  }

  // patients without a photo: OpenMRS answers 500 for their image; show the VIPERS avatar instead of a broken picture
  function avatarFallback(e) {
    var t = e.target;
    if (t && t.tagName === 'IMG' && /patientImage|blank-user|patient\.png/.test(t.src || '') && !t.getAttribute('data-vp-avatar')) {
      t.setAttribute('data-vp-avatar', '1'); t.src = '/vipers-assets/avatar.svg';
    }
  }
  // accessibility labels and tooltips: upstream translation keys ("bahmni.registration.new") and engine names become the
  // element's own visible text - what a screen reader should announce
  function cleanLabels() {
    var els = document.querySelectorAll('[aria-label*="bahmni" i], [title*="bahmni" i], [aria-label*="Implementer Interface"], [title*="Implementer Interface"]');
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (e.closest('#vipers-root')) continue;
      ['aria-label', 'title'].forEach(function (a) {
        var v = e.getAttribute(a);
        if (!v || !/bahmni|Implementer Interface/i.test(v)) return;
        var seen = ((e.innerText || e.textContent || '').trim().split('\n')[0] || '').slice(0, 60);
        var nv = /bahmni\.[\w.]+/i.test(v) ? v.replace(/bahmni\.[\w.]+/gi, seen).replace(/\s+/g, ' ').trim() : v;
        nv = nv.replace(/Implementer Interface/g, 'Form Builder').replace(BRAND_RE, BRAND);
        e.setAttribute(a, nv || BRAND);
      });
    }
  }
  // Bahmni Lite has no radiology module: the legacy patient dashboard's empty "Radiology Orders" panel is hidden
  function hideUnusedPanels() {
    if (lastPage !== 'patient-dashboard') return;
    var h = document.querySelectorAll('.dashboard-section h2.section-title');
    for (var i = 0; i < h.length; i++) if (/^\s*Radiology Orders\s*$/.test(h[i].textContent)) {
      var s = h[i].closest('.dashboard-section') || h[i].parentNode; if (s && s.style.display !== 'none') s.style.display = 'none';
    }
  }

  // ---------------- Home: greeting + live dashboard for the signed-in role ----------------
  // Counts come from the same OpenMRS services the screens use (the user's own session and privileges); a figure
  // the role may not read is simply left out. Each card opens the screen where that work is done.
  function todayRange() { var s = new Date(); s.setHours(0, 0, 0, 0); var e = new Date(s.getTime() + 86400e3 - 1); return [s, e]; }
  // Each refresh reads every figure afresh (ctx.beds() shares one bed-occupancy request between the two bed figures of
  // that refresh only - nothing is cached across refreshes, failures included).
  var STATS = {
    // (who may not open Clinical - Reception, Laboratory, Cashier - goes to the patient search of Registration)
    inClinic: { label: 'Patients in clinic now', icon: 'people', go: function () { return clinicalAllowed ? '/bahmni/clinical/#/default/patient/search' : '/bahmni/registration/#/search'; },
      get: function () { return getJson('/openmrs/ws/rest/v1/visit?includeInactive=false&v=custom:(uuid)&limit=100').then(function (j) { return j.results.length >= 100 ? '100+' : j.results.length; }); } },
    visitsToday: { label: 'Visits started today', icon: 'pulse', go: '/bahmni/registration/#/search',
      // the server filters by start date (counting within a fixed first page would miss visits on a busy system)
      get: function () { var d = todayRange()[0], day = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
        return getJson('/openmrs/ws/rest/v1/visit?includeInactive=true&fromStartDate=' + day + '&v=custom:(uuid)&limit=100').then(function (j) { return j.results.length >= 100 ? '100+' : j.results.length; }); } },
    apptsToday: { label: 'Appointments today', icon: 'appointments', go: '/appointments/#/home/manage/appointments/list',
      get: function () { var d = todayRange();
        return fetch('/openmrs/ws/rest/v1/appointments/search', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ startDate: d[0].toISOString(), endDate: d[1].toISOString() }) }).then(function (r) { if (!r.ok) throw 0; return r.json(); })
          .then(function (j) { return j.filter(function (a) { return a.status !== 'Cancelled'; }).length; }); } },
    admitted: { label: 'Patients admitted', icon: 'ward', go: '/bahmni/adt/#/patient/search',
      get: function (ctx) { return ctx.beds().then(function (b) { return b.occupied; }); } },
    bedsFree: { label: 'Beds available', icon: 'ward', go: '/bahmni/adt/#/patient/search',
      get: function (ctx) { return ctx.beds().then(function (b) { return b.total - b.occupied; }); } }
  };
  function getJson(url) {
    return fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } }).then(function (r) { if (!r.ok) throw 0; return r.json(); });
  }
  function refreshContext() {
    var p = null;
    return { beds: function () {
      return p || (p = getJson('/openmrs/ws/rest/v1/admissionLocation?v=default').then(function (j) {
        var t = 0, o = 0; (j.results || []).forEach(function (w) { t += +w.totalBeds || 0; o += +w.occupiedBeds || 0; });
        if (!t) throw 0; return { total: t, occupied: o };
      }));
    } };
  }
  var DASH_BY_ROLE = {
    'Receptionist': ['inClinic', 'visitsToday', 'apptsToday'],
    'Doctor': ['inClinic', 'apptsToday', 'admitted'],
    'Ward nurse': ['admitted', 'bedsFree', 'inClinic'],
    'Laboratory technician': ['inClinic', 'visitsToday'],
    'Cashier': ['inClinic', 'visitsToday'],
    'Demo administrator': ['inClinic', 'visitsToday', 'apptsToday', 'admitted'],
    'Staff': ['inClinic', 'visitsToday']
  };
  var DASH_REFRESH_MS = 60000;
  var dashFor = null, dashCards = [], dashTimer = null;
  // read every card's figure; a figure that has never loaded is removed (the role may not read it), a later failure
  // keeps the last value shown and is retried at the next refresh
  function refreshDash() {
    if (lastPage !== 'home' || document.hidden || !dashCards.length) return;
    var ctx = refreshContext();
    dashCards.forEach(function (c) {
      c.stat.get(ctx).then(function (v) {
        c.loaded = true; c.num.textContent = v; c.card.classList.remove('vp-loading'); c.card.setAttribute('aria-label', v + ' ' + c.stat.label);
      }).catch(function () { if (!c.loaded) { c.card.remove(); dashCards = dashCards.filter(function (x) { return x !== c; }); } });
    });
  }
  // A hospital's live server: the administrator sees on Home when new patients do not reach Billing, and when the second backup is missing or late (nobody reads logs)
  function backupNotice(grid, before) {
    if (role !== 'Demo administrator') return;
    fetch('/vipers-gate/backup-status', { credentials: 'same-origin', cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !grid.contains(before)) return;
      if ((j.sync === 'late' || j.sync === 'unknown' && liveSite()) && !document.getElementById('vp-sync-note'))
        grid.insertBefore(el('div', { id: 'vp-sync-note', class: 'vp-backup-note', role: 'alert' }, [el('strong', { text: 'Billing needs attention. ' }), document.createTextNode((j.sync === 'late' ? 'New or changed patients are not reaching Billing.' : 'It is not known whether new patients reach Billing.') + ' Tell the person who looks after the server.')]), before);
      if (!liveSite() || j.state === 'ok' || j.state === 'off' || document.getElementById('vp-backup-note')) return;
      var t = j.state === 'none' ? 'No second backup place is set up. If this server\'s disk fails, all records are lost.'
        : (j.hours === null ? 'There is no good second backup yet.' : 'The last good second backup is ' + (j.hours < 48 ? j.hours + ' hours' : Math.floor(j.hours / 24) + ' days') + ' old.') + (j.unplugged ? ' The backup disk is not connected.' : '');
      grid.insertBefore(el('div', { id: 'vp-backup-note', class: 'vp-backup-note', role: 'alert' }, [el('strong', { text: 'Backup needs attention. ' }), document.createTextNode(t + ' Tell the person who looks after the server.')]), before);
    }).catch(function () {});
  }
  function homeDashboard() {
    if (BILLING || lastPage !== 'home') return;
    var grid = document.querySelector('[class*="HomePageGrid_container"]');
    if (!grid || role === 'Staff' && !dashFor && Date.now() - (homeDashboard.t0 || (homeDashboard.t0 = Date.now())) < 2500) return; // let the role load first
    if (grid.querySelector('.vp-dash') && dashFor === role) return;
    var old = grid.querySelectorAll('.vp-welcome, .vp-dash'); for (var i = 0; i < old.length; i++) old[i].remove();
    dashFor = role;
    var h = new Date().getHours(), hello = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    var when = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    var w = el('div', { class: 'vp-welcome' }, [el('h1', { text: hello }), el('p', { text: (role !== 'Staff' ? roleShown() + ' workspace \u00B7 ' : '') + when })]);
    var dash = el('div', { class: 'vp-dash', role: 'list', 'aria-label': 'Today at a glance' });
    dashCards = (DASH_BY_ROLE[role] || DASH_BY_ROLE.Staff).map(function (key) {
      var s = STATS[key];
      var num = el('span', { class: 'vp-stat-num', text: '0' }), ico = el('span', { class: 'vp-stat-ico', 'aria-hidden': 'true' });
      ico.innerHTML = pmIcon(s.icon, 24);
      var card = el('a', { class: 'vp-stat vp-loading', href: typeof s.go === 'function' ? s.go() : s.go, role: 'listitem' }, [num, el('span', { class: 'vp-stat-label', text: s.label }), ico]);
      dash.appendChild(card);
      return { stat: s, card: card, num: num, loaded: false };
    });
    grid.insertBefore(dash, grid.firstChild);
    grid.insertBefore(w, dash);
    backupNotice(grid, dash);
    refreshDash();
    if (!dashTimer) {
      dashTimer = setInterval(refreshDash, DASH_REFRESH_MS);
      document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshDash(); });
    }
  }
  var ARROW = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
  function card(title, desc, onclick, iconKey) {
    var key = iconKey || title;
    var b = el('button', { type: 'button', class: 'vp-card', 'data-role': key.toLowerCase().replace(/[^a-z]+/g, '-'), onclick: onclick });
    var ico = el('span', { class: 'vp-card-ico', 'aria-hidden': 'true' });
    ico.innerHTML = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + (CARD_ICONS[key] || CARD_ICON_DEFAULT) + '</svg>';
    var arrow = el('span', { class: 'vp-card-arrow', 'aria-hidden': 'true' });
    arrow.innerHTML = ARROW;
    b.appendChild(ico);
    b.appendChild(el('span', { class: 'vp-card-title', text: title }));
    b.appendChild(el('span', { class: 'vp-card-desc', text: desc }));
    b.appendChild(arrow);
    return b;
  }
  function cardsBox(id, heading, cards, form) {
    var status = el('p', { class: 'vp-cards-status', role: 'status' });
    var grid = el('div', { class: 'vp-card-grid' }, cards);
    var box = el('div', { id: id, class: 'vp-cards' }, [
      el('p', { class: 'vp-cards-head', text: heading }), grid, status,
      el('a', { href: '#', class: 'vp-cards-manual', text: 'Sign in with a username and password instead', onclick: function (e) {
        e.preventDefault(); form.classList.toggle('vp-manual');
      } })
    ]);
    box.busy = function (msg) {
      status.textContent = msg;
      [].forEach.call(grid.querySelectorAll('button'), function (b) { b.disabled = true; });
      setTimeout(function () { status.textContent = ''; [].forEach.call(grid.querySelectorAll('button'), function (b) { b.disabled = false; }); }, 20000);
    };
    return box;
  }
  // ---------------- evening mode ----------------
  // One switch for every module (Bahmni, Lab, Billing): vipers.css darkens the page and keeps photos, logos and
  // documents in true colour. The choice is a per-device convenience (localStorage).
  var MOON = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
  var SUN = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  function applyTheme() { document.documentElement.classList.toggle('vp-dark', store.get('theme') === 'evening'); }
  function paintThemeBtn(b) {
    var dark = store.get('theme') === 'evening';
    b.innerHTML = '<span class="vp-ts-track"><span class="vp-ts-ico vp-ts-sun">' + SUN + '</span><span class="vp-ts-ico vp-ts-moon">' + MOON +
      '</span><span class="vp-ts-knob"></span></span><span class="vp-ts-label">' + (dark ? 'Evening' : 'Day') + '</span>';
    b.setAttribute('aria-checked', dark ? 'true' : 'false');
    b.setAttribute('aria-label', 'Evening mode');
    b.setAttribute('title', dark ? 'Day mode' : 'Evening mode');
  }
  // tablet and phone headers have no free room: there the switch joins the ? / AI buttons
  function placeThemeSwitch() {
    var b = root.querySelector('.vp-theme-btn'), fabs = root.querySelector('.vp-fabs');
    if (!b || !fabs) return;
    // In the newer screens' top bar the switch sits just left of the hospital selector, measured each time, and
    // only where it is clear of the breadcrumb (in the middle of the bar it covered "Create New Patient" and patient
    // names). Everywhere else it joins the ?/AI buttons, so it never covers a page's own controls.
    var g = !BILLING && window.innerWidth >= 1000 && document.querySelector('.cds--header .cds--header__global');
    var items = g ? [].filter.call(g.children, function (c) { return c.getBoundingClientRect().width > 0; }) : [];
    if (items.length) {
      if (b.parentNode === fabs) root.insertBefore(b, fabs);
      b.classList.add('vp-ts-hdr');
      var hdr = g.closest('.cds--header').getBoundingClientRect(), first = items[0].getBoundingClientRect();
      var name = document.querySelector('.cds--header .cds--header__name'), nameEnd = name ? name.getBoundingClientRect().right : 0;
      var left = Math.round(first.left - b.offsetWidth - 14);
      if (left >= nameEnd + 16) {
        b.style.left = left + 'px';
        b.style.top = Math.round(hdr.top + (hdr.height - b.offsetHeight) / 2) + 'px';
        return;
      }
    }
    b.classList.remove('vp-ts-hdr');
    b.style.left = ''; b.style.top = '';
    // sign-in pages: top right is free (the pages' own rules place it there)
    var signIn = lastPage === 'login' || lastPage === 'billing-login';
    if (!signIn && b.parentNode !== fabs) fabs.insertBefore(b, fabs.firstChild);
    else if (signIn && b.parentNode === fabs) root.insertBefore(b, fabs);
  }
  function toggleTheme() {
    store.set('theme', store.get('theme') === 'evening' ? 'day' : 'evening');
    applyTheme();
    paintThemeBtn(root.querySelector('.vp-theme-btn'));
  }

  // ---------------- hospital trial servers ----------------
  // /vipers-assets/site.json exists only on a hospital's own trial server: {mode:"hospital", hospital, username,
  // billingEmail, expires}. There the role cards are replaced by the hospital's own sign-in and a trial notice.
  var SITE = null;   // null until loaded; {} on the shared demo
  function trialDate() { var d = new Date(SITE.expires); return isNaN(d) ? SITE.expires : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }); }
  // a hospital's own live server: its name where the demo says DEMO ENVIRONMENT, and no word of fictional patients
  function liveSite() { return !!(SITE && SITE.mode === 'production'); }
  function applySiteMode() {
    if (liveSite()) {
      document.documentElement.classList.add('vp-live');
      var b1 = root && root.querySelector('.vp-badge'), t1 = root && root.querySelector('.vp-badge-tag'), n1 = root && root.querySelector('.vp-badge-note');
      if (b1) b1.title = SITE.hospital; if (t1) t1.textContent = SITE.hospital; if (n1) n1.textContent = '';
      var h1 = document.getElementById('vp-hdr-badge'); if (h1) { h1.textContent = SITE.hospital; h1.title = SITE.hospital + '. About & licences'; }
      return;
    }
    if (!SITE || SITE.mode !== 'hospital') return;
    document.documentElement.classList.add('vp-hospital');
    var tag = root && root.querySelector('.vp-badge-tag'), note = root && root.querySelector('.vp-badge-note');
    if (tag) tag.textContent = 'TRIAL';
    if (note) note.textContent = SITE.hospital + ' - all data is deleted on ' + trialDate();
  }
  function hospitalLogin() {
    var notice = 'This is the private trial space of ' + SITE.hospital + '. All data is deleted automatically on ' + trialDate() + '.';
    if (BILLING) {
      if (!billingLoginPage() || document.getElementById('vp-hnotice')) return;
      var email = document.querySelector('input[type=email]'), form = email && email.closest('form');
      if (!form) return;
      if (SITE.billingEmail && !email.value) setVal(email, SITE.billingEmail);
      form.insertBefore(el('p', { id: 'vp-hnotice', class: 'vp-hnotice', text: 'Billing for ' + SITE.hospital + ': sign in with ' + (SITE.billingEmail || 'your billing e-mail') + ' and your account password. ' + notice }), form.firstChild);
      return;
    }
    if (!/\/bahmni\/home/.test(here()) || !/^#\/login/.test(location.hash || '') || document.getElementById('vp-hnotice')) return;
    var f = document.querySelector('form[name=loginForm]');
    if (!f) return;
    var body = f.querySelector('.login-body') || f;
    body.insertBefore(el('div', { id: 'vp-hnotice', class: 'vp-hnotice' }, [
      el('strong', { text: 'Welcome, ' + SITE.hospital }), el('br'), document.createTextNode('Sign in with your hospital username and password. ' + notice)]), body.firstChild);
    var u = document.getElementById('username');
    if (u && SITE.username && !u.value) setVal(u, SITE.username);
  }

  // "Delete account": shown to the signed-in hospital as soon as it is past the sign-in page. Our own dialog
  // (no browser pop-ups); the hospital confirms with its account password, which the server checks.
  function ensureDeleteButton() {
    if (!SITE || SITE.mode !== 'hospital' || BILLING || /login/i.test(location.hash || '') || !document.body) return;
    var hdrTag = document.getElementById('vp-hdr-badge');
    if (hdrTag && hdrTag.textContent !== 'TRIAL') { hdrTag.textContent = 'TRIAL'; hdrTag.title = SITE.hospital + ' - all data is deleted on ' + trialDate(); }
    var b = document.getElementById('vp-del');
    if (!b) b = el('button', { id: 'vp-del', type: 'button', class: 'vp-del-btn', text: 'Delete account', title: 'Delete this hospital account and all its data now', onclick: openDeleteDialog });
    // placed again on every tick: the app header often renders after the first check (the bottom badge is hidden then)
    if (hdrTag && hdrTag.parentNode) { if (b.previousSibling !== hdrTag) hdrTag.parentNode.insertBefore(b, hdrTag.nextSibling); }
    else { var badge = root && root.querySelector('.vp-badge'); if (badge && b.parentNode !== badge) badge.appendChild(b); }
  }
  function openDeleteDialog() {
    if (root.querySelector('.vp-del-dialog')) return;
    var input = el('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Your account password' });
    var go = el('button', { type: 'button', class: 'vp-del-go', text: 'Delete permanently', disabled: '' });
    var msg = el('p', { class: 'vp-del-msg', role: 'status' });
    var ov = el('div', { class: 'vp-overlay vp-del-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Delete account' });
    var close = function () { ov.remove(); };
    var box = el('div', { class: 'vp-tour' }, [
      el('h2', { text: 'Delete this account?' }),
      el('p', { text: 'This permanently deletes the account of ' + SITE.hospital + ' and its whole hospital space, with all its patients, visits, results and invoices. It cannot be undone. (Otherwise it is deleted automatically on ' + trialDate() + '.)' }),
      el('label', { class: 'vp-del-label', text: 'Enter the password of the account "' + SITE.username + '" to confirm:' }), input, msg,
      el('div', { class: 'vp-tour-actions' }, [el('button', { type: 'button', class: 'vp-link', text: 'Cancel', onclick: close }), el('span', { class: 'vp-grow' }), go])
    ]);
    input.addEventListener('input', function () { if (input.value) go.removeAttribute('disabled'); else go.setAttribute('disabled', ''); });
    go.addEventListener('click', function () {
      go.setAttribute('disabled', ''); msg.textContent = 'Deleting' + ELLIPSIS;
      fetch('/vipers-trial/api/self-delete', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: input.value }) })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.status === 202, j: j }; }); })
        .then(function (x) {
          if (!x.ok) { msg.textContent = (x.j && x.j.error) || 'The account could not be deleted. Please try again.'; go.removeAttribute('disabled'); return; }
          box.textContent = '';
          box.appendChild(el('h2', { text: 'Your account is being deleted' }));
          box.appendChild(el('p', { text: 'All data of ' + SITE.hospital + ' is being removed. This page will stop working within a few minutes. Thank you for trying VIPERS HOSPITAL.' }));
          fetch('/openmrs/ws/rest/v1/session', { method: 'DELETE', credentials: 'same-origin' }).catch(function () {});
        })
        .catch(function () { msg.textContent = 'The account could not be deleted. Please check the connection and try again.'; go.removeAttribute('disabled'); });
    });
    ov.addEventListener('click', function (e) { if (e.target === ov) close(); });
    ov.appendChild(box); root.appendChild(ov); input.focus();
  }

  // ---------------- moving background (premium look) ----------------
  // A fixed layer behind every screen, served by this server at /vipers-media/ (works offline). Sign-in and Home play
  // the video clips in turn; each working area crossfades its own health photos with a slow zoom, under a light veil so
  // text stays easy to read. Two frames: the next item loads in the back frame and fades in over the front one.
  // A still picture instead of motion when the user asks for reduced motion or data saving; paused while the tab is hidden.
  var MEDIA = {
    welcome:   { video: true, items: ['doctor-stethoscope', 'doctors-results', 'lab-microscope', 'doctor-notes'] },
    reception: { items: ['reception-1', 'reception-2', 'reception-3'] },
    clinical:  { items: ['clinical-1', 'clinical-2', 'clinical-3'] },
    ward:      { items: ['ward-1', 'ward-2', 'ward-3'] },
    lab:       { items: ['lab-1', 'lab-2', 'lab-3'] },
    office:    { items: ['office-1', 'office-2', 'office-3'] }
  };
  var PHOTO_MS = 9000;
  // slow links (the browser measures them: navigator.connection.downlink, Mbit/s) get photos instead of the video clips on
  // sign-in and Home: a clip is 1.3-2.5 MB, a photo ~150 KB, and the screens themselves must keep the bandwidth
  var WELCOME_PHOTOS = { items: ['clinical-1', 'reception-1', 'ward-1', 'lab-2', 'office-2'] };
  function slowLink() { var c = navigator.connection; return !!(c && typeof c.downlink === 'number' && c.downlink > 0 && c.downlink < 2); }
  function mediaFor(scene) { var m = MEDIA[scene]; return m.video && slowLink() ? WELCOME_PHOTOS : m; }
  var bgEl = null, bgFrames = [], bgFront = 0, bgScene = null, bgMedia = null, bgIndex = 0, bgTimer = null;
  function sceneFor(id) {
    if (/^(login|home|billing-login)$/.test(id)) return 'welcome';
    if (BILLING || /^(reports|admin|documents|biostatistics)$/.test(id)) return 'office';
    if (/^lab-(queue|results)$/.test(id)) return 'lab';
    if (id === 'adt' || id === 'adt-bed') return 'ward';
    if (/^(registration|registration-edit|patient-search|appointments)$/.test(id)) return 'reception';
    return 'clinical';
  }
  // only the user's own choices turn motion off (data saver, reduced motion): the browser's connection-speed estimate
  // jumps between "2g" and "3g" on Ugandan mobile networks, and the media are small (photos ~150 KB, clips 1.3-2.5 MB)
  function quietMotion() {
    var c = navigator.connection;
    return !!((window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) || (c && c.saveData));
  }
  function buildBg() {
    bgEl = el('div', { id: 'vp-bg', 'aria-hidden': 'true' });
    for (var i = 0; i < 2; i++) { var f = el('div', { class: 'vp-frame' }); bgFrames.push(f); bgEl.appendChild(f); }
    bgEl.appendChild(el('div', { class: 'vp-bg-tint' }));
    root.insertBefore(bgEl, root.firstChild);
    document.documentElement.classList.add('vp-bgfx');
    document.addEventListener('visibilitychange', function () {
      var v = bgFrames[bgFront].querySelector('video');
      if (document.hidden) { clearTimeout(bgTimer); if (v) v.pause(); }
      else if (!quietMotion()) { if (v) v.play().catch(function () {}); else scheduleNext(); }
    });
  }
  function scheduleNext() {
    clearTimeout(bgTimer);
    if (bgMedia && bgMedia.items.length > 1 && !bgMedia.video && !quietMotion()) bgTimer = setTimeout(advance, PHOTO_MS);
  }
  function advance() {
    var items = bgMedia.items;
    bgIndex = (bgIndex + 1) % items.length;
    showItem(bgScene, items[bgIndex]);
  }
  // load one item into the back frame; once it can be shown, fade it in and empty the front frame after the fade
  function showItem(scene, name) {
    var m = bgMedia, back = bgFrames[1 - bgFront], front = bgFrames[bgFront], quiet = quietMotion();
    var reveal = function () {
      if (bgScene !== scene) return;                       // the user moved to another area meanwhile
      back.classList.add('vp-on'); front.classList.remove('vp-on'); bgFront = 1 - bgFront;
      setTimeout(function () {
        if (front.classList.contains('vp-on')) return;
        var old = front.querySelector('video'); if (old) old.pause();
        front.textContent = '';
      }, 1600);
      scheduleNext();
    };
    back.textContent = '';
    if (m.video) {
      var v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.disablePictureInPicture = true; v.loop = m.items.length === 1;
      v.setAttribute('muted', ''); v.setAttribute('playsinline', ''); v.setAttribute('tabindex', '-1');
      v.preload = quiet ? 'metadata' : 'auto';
      v.addEventListener('loadeddata', reveal, { once: true });
      v.addEventListener('ended', function () { if (v.parentNode === bgFrames[bgFront] && bgScene === scene) advance(); });
      v.src = '/vipers-media/' + name + '.mp4';
      back.appendChild(v);
      if (quiet) v.load(); else v.play().catch(function () {});   // quiet: the first frame only, as a still
    } else {
      var img = new Image();
      img.alt = ''; img.decoding = 'async';
      img.onload = reveal;
      img.src = '/vipers-media/photos/' + name + '.jpg';
      back.appendChild(img);
    }
  }
  function setBg(id) {
    if (!bgEl) return;
    var scene = sceneFor(id);
    document.documentElement.setAttribute('data-vp-scene', scene);
    if (scene === bgScene) return;
    clearTimeout(bgTimer);
    bgScene = scene; bgIndex = 0;
    // never compete with the screen itself: media load only once the page has loaded and the browser is idle
    bgMedia = mediaFor(scene);
    whenSettled(function () { if (bgScene === scene) showItem(scene, bgMedia.items[0]); });
  }
  function whenSettled(fn) {
    var idle = function () { (window.requestIdleCallback || function (f) { setTimeout(f, 300); })(fn, { timeout: 2500 }); };
    var ready = function () { return document.readyState === 'complete' && document.documentElement.classList.contains('vp-ready'); };
    if (ready()) return idle();
    var t0 = Date.now(), iv = setInterval(function () { if (ready() || Date.now() - t0 > 15000) { clearInterval(iv); idle(); } }, 250);
  }

  // ---------------- shared demo: notice + "Clear my patients" (owner, 12 Dec 2026) ----------------
  // Only on the shared public demo, never on a hospital's server: a notice above the sign-in cards and a button next to the
  // DEMO label. It removes the patients registered from THIS browser and nobody else's (the server keeps the list; see
  // myData in server.js). The full reset is the owner's, on the server.
  var RESET = null;   // null until loaded; false when off; else {enabled, state, patients: [hospital numbers], last}
  var WIPE_NOTE = 'Shared demo: use made-up names only. "Clear my patients" removes the patients you registered from this browser. Nobody else\'s work is touched.';
  function loadReset() {
    fetch('/vipers-gate/my-data', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
      .then(function (j) {
        RESET = j && j.enabled ? j : false;
        if (!RESET) return;
        var note = root && root.querySelector('.vp-badge-note'), badge = root && root.querySelector('.vp-badge');
        if (note) note.textContent = 'Made-up names only';
        if (badge) badge.title = WIPE_NOTE;
      });
  }
  // Public demo: visitors share the demo accounts, so one visitor's new password would lock the others out of that
  // role card (until the guard restores it). Hospital servers keep Change Password.
  // In-Patient ward list: the button that opens a ward's bed layout is an unlabelled grid icon
  function labelBedButtons() {
    var bs = document.querySelectorAll('.section-title button[ng-click="toggleWardView()"]:not(.vp-bedview)');
    for (var i = 0; i < bs.length; i++) {
      bs[i].classList.add('vp-bedview');
      bs[i].title = 'Show the beds in this ward';
      bs[i].appendChild(el('span', { text: 'Beds' }));
    }
  }
  function hideDemoPasswordChange() {
    if (!RESET || (SITE && SITE.mode === 'hospital') || BILLING) return;
    var items = document.querySelectorAll('li[role=menuitem], .cds--menu-item, header a, header button');
    for (var i = 0; i < items.length; i++) {
      if (/^\s*change password\s*$/i.test(items[i].textContent || '') && items[i].style.display !== 'none') {
        var row = items[i].closest('li') || items[i];
        // the menu puts focus on its first item when it opens; hiding a focused item closes the whole menu, so hand the
        // focus to the next item (Logout) first
        if (row.contains(document.activeElement)) {
          for (var nx = row.nextElementSibling; nx; nx = nx.nextElementSibling) {
            var f = nx.matches('[role=menuitem], button, a, [tabindex]') ? nx : nx.querySelector('[role=menuitem], button, a, [tabindex]');
            if (f && getComputedStyle(nx).display !== 'none') { f.focus(); break; }
          }
        }
        row.style.display = 'none';
      }
    }
  }
  document.addEventListener('click', function () { setTimeout(hideDemoPasswordChange, 0); setTimeout(hideDemoPasswordChange, 80); }, true);
  if (window.MutationObserver && !BILLING) {
    new MutationObserver(function (ms) {
      for (var i = 0; i < ms.length; i++) for (var j = 0; j < ms[i].addedNodes.length; j++) {
        var n = ms[i].addedNodes[j];
        if (n.nodeType === 1 && n.matches('ul, li, [role=menu], .cds--menu') && /change password/i.test(n.textContent || '')) { hideDemoPasswordChange(); setTimeout(hideDemoPasswordChange, 30); return; }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  // Lab Entry's patient search ignores Enter (only its Search button searches): make Enter search too
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || !/^\/lab(\/|$)/.test(here())) return;
    var t = e.target;
    if (!t || t.tagName !== 'INPUT' || !/search for a patient/i.test(t.placeholder || '')) return;
    for (var box = t.parentElement; box && box !== document.body; box = box.parentElement) {
      var go = [].filter.call(box.querySelectorAll('button'), function (b) { return /^\s*search\s*$/i.test(b.textContent || ''); })[0];
      // the search box takes in what was typed after a short pause: search once it has
      if (go) { e.preventDefault(); setTimeout(function () { go.click(); }, 400); return; }
    }
  }, true);
  // In-Patient: after Assign / Transfer on a bed the wards fold up and the page stayed scrolled down on empty space,
  // out of sight of the confirmation at the top: go back up
  document.addEventListener('click', function (e) {
    if (!/\/bahmni\/adt/.test(here()) || !e.target.closest || !e.target.closest('.bed-info a, .bed-info button')) return;
    [700, 1600].forEach(function (ms) { setTimeout(function () { window.scrollTo({ top: 0, behavior: 'smooth' }); }, ms); });
  }, true);
  // Some Bahmni 2.0 screens (Patient Documents) show a "User" button with no menu behind it: clicking did nothing, so
  // there was no way to sign out there. Give it a small menu: Home and Log out.
  function closeUserFallback() { var m = root && root.querySelector('.vp-usermenu'); if (m) m.remove(); }
  document.addEventListener('click', function (e) {
    if (BILLING || !e.target.closest) return;
    if (!e.target.closest('.vp-usermenu')) closeUserFallback();
    var b = e.target.closest('[data-testid="global-action-user"]');
    if (!b || b.hasAttribute('aria-expanded') || b.hasAttribute('aria-haspopup')) return;
    e.preventDefault(); e.stopPropagation();
    var r = b.getBoundingClientRect();
    var out = el('button', { type: 'button', text: 'Log out', onclick: function () { openmrsSignOut(out); } });
    var m = el('div', { class: 'vp-usermenu', role: 'menu' }, [el('a', { href: '/bahmni-v2/home/', text: 'Home' }), out]);
    m.style.top = Math.round(r.bottom + 6) + 'px';
    m.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
    root.appendChild(m);
  }, true);
  // Bahmni 2.0 screens hide Log out inside the "Hi, <user>" menu, as one small grey item. Put a clear red Log out button
  // right beside the user menu: one click signs out (confirmed by the server) and returns to the sign-in cards,
  // where another role can be chosen (owner, 12 Dec 2026).
  var HDR_OUT_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/></svg>';
  function headerLogout() {
    var btn = document.getElementById('vp-hdr-logout');
    var u = BILLING ? null : (document.getElementById('user-global-action') || document.querySelector('[data-testid="global-action-user"]'));
    // older screens (Patient Documents, In-Patient, ...) keep Log out behind a small user icon at the header's right end
    var old = !u && !BILLING ? document.querySelector('.opd-header-wrapper .btn-user-info, .reg-header .btn-user-info') : null;
    if (old) u = old;
    if (!u && /^\/vipers-stats/.test(here())) u = document.querySelector('.bs-home');
    if (!u && /^\/lab(\/|$)/.test(here())) u = document.querySelector('header button[name="Users"]');
    var q = u && u.getBoundingClientRect();
    if (!q || q.width < 2 || q.top > 80) { if (btn && btn.parentNode) btn.parentNode.removeChild(btn); return; }
    if (!btn) {
      btn = el('button', { id: 'vp-hdr-logout', class: 'vp-hdr-logout', type: 'button', 'aria-label': 'Log out',
        title: 'Log out and go back to the sign-in cards (to choose another role)', onclick: function () { openmrsSignOut(btn); } });
      btn.innerHTML = HDR_OUT_ICON + '<span>Log out</span>';
    }
    btn.classList.toggle('vp-hdr-logout-old', !!old);   // floats beside the icon (both float right)
    // the icon's own menu must stay its next neighbour, or it hangs open with a second Logout: on older screens the button goes before
    if (old) { if (btn.nextSibling !== u) u.parentNode.insertBefore(btn, u); }
    else if (u.nextSibling !== btn) u.parentNode.insertBefore(btn, u.nextSibling);
    // In-Patient also shows a plain "Logout" link beside the Home button: one clear Log out is enough (the copy in the
    // user icon's menu, at the right end, stays)
    if (old) Array.prototype.forEach.call(document.querySelectorAll('.opd-header-wrapper ul > li > a'), function (a) {
      var r = a.getBoundingClientRect();
      if (r.width > 0 && r.left < innerWidth / 2 && /^\s*(log\s?out|LOGOUT_TRANSLATION_KEY)\s*$/i.test(a.textContent)) a.parentNode.style.display = 'none';
    });
  }
  // Older-style screens (Appointments, the Clinical patient search) have a header with only a Home arrow and no way to
  // log out. Where that header's right end is empty and no Log out is visible, add a small Log out button there.
  var deniedAt = null;
  function legacyLogout() {
    var btn = document.getElementById('vp-legacy-logout'), home = document.getElementById('vp-legacy-home');
    var bar = BILLING ? null : document.querySelector('.opd-header-wrapper');
    var r = bar && bar.getBoundingClientRect();
    var legacyApp = !BILLING && /^\/(bahmni|appointments)\//.test(here()) && !/^\/bahmni\/home\//.test(here());
    // an app the role may not use (e.g. Reception opening Clinical by link) shows only "doesn't have the relevant
    // privilege" on a blank page: no header, so no way out. Offer Home and Log out there too (top right), until the page changes.
    if (legacyApp && !r && document.body && (deniedAt === location.href ||
        (document.body.textContent || '').indexOf('have the relevant privilege') >= 0)) {
      deniedAt = location.href;
      r = { top: 0, height: 52, right: innerWidth };
    } else if (deniedAt && deniedAt !== location.href) deniedAt = null;
    if (deniedAt === location.href && !home) document.body.appendChild(el('a', { id: 'vp-legacy-home', class: 'vp-legacy-logout vp-legacy-home vp-ll-solid', href: '/bahmni-v2/home/', text: 'Home' }));
    else if (deniedAt !== location.href && home) home.parentNode.removeChild(home);
    var ok = r && r.height >= 30 && r.top < 10 && legacyApp;
    if (ok) {
      var shown = [].some.call(document.querySelectorAll('a, button, li'), function (e) {
        if (e.id === 'vp-legacy-logout' || !/^\s*(log\s?out|sign out)\s*$/i.test(e.textContent)) return false;
        // on screen in both directions (a closed slide-in menu parks its Log out beside the screen) and not hidden
        var q = e.getBoundingClientRect(), cs = getComputedStyle(e);
        return q.width > 2 && q.height > 2 && q.bottom > 0 && q.top < innerHeight && q.right > 0 && q.left < innerWidth &&
          cs.visibility !== 'hidden' && +cs.opacity > 0.05;
      });
      if (shown) ok = false;
    }
    if (ok && !btn) {   // place it only if nothing of the page's own sits at the header's right end
      var hit = document.elementFromPoint(Math.max(0, r.right - 70), r.top + r.height / 2);
      if (hit && hit.closest && hit.closest('a, button, input, select, [role=button]')) ok = false;
    }
    if (!ok) { if (btn) btn.parentNode.removeChild(btn); return; }
    // on the no-privilege page there is no dark header behind it: solid style
    if (btn) { btn.classList.toggle('vp-ll-solid', deniedAt === location.href); return; }
    btn = el('button', { id: 'vp-legacy-logout', class: 'vp-legacy-logout', type: 'button', title: 'Log out', onclick: function () { openmrsSignOut(btn); } });
    btn.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5M5 12h11"/></svg><span>Log out</span>';
    btn.style.top = Math.round(r.top + (r.height - 34) / 2) + 'px';
    if (deniedAt === location.href) btn.classList.add('vp-ll-solid');
    document.body.appendChild(btn);
  }
  ['click', 'keyup', 'input'].forEach(function (ev) { document.addEventListener(ev, function () { setTimeout(fabsUnderList, 60); setTimeout(fabsUnderList, 300); }, true); });
  function ensureResetButton() {
    if (!RESET || (SITE && SITE.mode === 'hospital') || !document.body) return;
    // the notice sits above the role cards: every visitor passes the sign-in page, on phones too
    var cards = document.querySelector('.vp-cards');
    if (cards && !cards.querySelector('.vp-cards-wipe')) {
      var head = cards.querySelector('.vp-cards-head');
      cards.insertBefore(el('p', { class: 'vp-cards-wipe', text: WIPE_NOTE }), head ? head.nextSibling : cards.firstChild);
    }
    var hdrTag = document.getElementById('vp-hdr-badge');
    if (hdrTag && hdrTag.title !== 'Demo environment. ' + WIPE_NOTE) hdrTag.title = 'Demo environment. ' + WIPE_NOTE;
    if (BILLING) return;   // (Billing is another address with its own cookies: the button is on the hospital screens)
    var b = document.getElementById('vp-reset');
    if (!b) b = el('button', { id: 'vp-reset', type: 'button', class: 'vp-reset-btn', text: 'Clear my patients', title: 'Remove the patients you registered from this browser. Nobody else\'s work is touched.', onclick: openClearDialog });
    // placed again on every tick: the app header often renders after the first check
    if (hdrTag && hdrTag.parentNode) { if (b.previousSibling !== hdrTag) hdrTag.parentNode.insertBefore(b, hdrTag.nextSibling); }
    else { var badge = root && root.querySelector('.vp-badge'); if (badge && b.parentNode !== badge) badge.appendChild(b); }
  }
  function openClearDialog() {
    if (root.querySelector('.vp-reset-dialog')) return;
    var go = el('button', { type: 'button', class: 'vp-del-go', text: 'Clear my patients', disabled: '' });
    var text = el('p', { text: 'Looking up the patients you registered' + ELLIPSIS });
    var msg = el('p', { class: 'vp-del-msg', role: 'status' });
    var shut = el('button', { type: 'button', class: 'vp-link', text: 'Cancel' });
    var ov = el('div', { class: 'vp-overlay vp-reset-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Clear my patients' });
    var busy = false, gone = false, close = function () { gone = true; ov.remove(); };
    shut.addEventListener('click', close);
    var box = el('div', { class: 'vp-tour' }, [
      el('h2', { text: 'Clear the patients you registered?' }), text,
      el('p', { text: 'Only patients registered from this browser are removed, with their visits, results, appointments and bills. The demo hospital and everyone else\'s patients stay. What you added to other patients stays too.' }),
      msg, el('div', { class: 'vp-tour-actions' }, [shut, el('span', { class: 'vp-grow' }), go])]);
    function ask(opt) { return fetch('/vipers-gate/my-data', Object.assign({ credentials: 'same-origin', cache: 'no-store' }, opt || {})).then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j || {} }; }); }); }
    function list(j) {
      var n = (j.patients || []).length;
      text.textContent = n ? 'You registered ' + n + (n === 1 ? ' patient: ' : ' patients: ') + j.patients.slice(0, 12).join(', ') + (n > 12 ? ' and ' + (n - 12) + ' more' : '') + '.'
        : 'You have not registered any patient from this browser, so there is nothing to clear.';
      if (n) go.removeAttribute('disabled'); else { go.setAttribute('disabled', ''); shut.textContent = 'Close'; }
    }
    function watch(t0) {
      setTimeout(function () {
        ask().then(function (x) {
          if (gone) return;
          if (x.j.state === 'running') {
            if (Date.now() - t0 > 60000) msg.textContent = 'Still clearing' + ELLIPSIS + ' You can close this; it carries on.';
            return watch(t0);
          }
          busy = false; shut.textContent = 'Close'; go.style.display = 'none';
          var l = x.j.last || {}, n = l.removed || 0;
          text.textContent = l.failed ? n + ' cleared. ' + l.failed + ' could NOT be cleared: try again in a few minutes.' : (n === 1 ? 'Your patient has been cleared.' : 'Your ' + n + ' patients have been cleared.');
          msg.textContent = '';
          // a chart of a cleared patient may still be open behind this
          if (n && !l.failed) shut.addEventListener('click', function () { location.href = '/bahmni-v2/home/'; });
        }).catch(function () { if (!gone) watch(t0); });
      }, 2000);
    }
    go.addEventListener('click', function () {
      if (busy) return; busy = true; go.setAttribute('disabled', ''); msg.textContent = 'Clearing your patients' + ELLIPSIS;
      ask({ method: 'POST' }).then(function (x) {
        if (x.s === 202 || x.j.state === 'running') return watch(Date.now());
        busy = false; msg.textContent = x.j.error || ''; if (!x.j.error) list(x.j); else go.removeAttribute('disabled');
      }).catch(function () { busy = false; msg.textContent = 'Not cleared: please check the connection and try again.'; go.removeAttribute('disabled'); });
    });
    ov.addEventListener('click', function (e) { if (e.target === ov && !busy) close(); });
    ov.appendChild(box); root.appendChild(ov); shut.focus();
    ask().then(function (x) { if (gone) return; if (x.j.state === 'running') { busy = true; text.textContent = 'Your patients are being cleared.'; return watch(Date.now()); } list(x.j); })
      .catch(function () { text.textContent = 'Your patients could not be looked up. Please check the connection.'; });
  }

  // ---------------- spinner watchdog ----------------
  // No section may trap a user behind an endless loading wheel: if a loading spinner stays visible for 25 s, a banner
  // explains it and offers Try again / Go to Home (and mentions server errors seen while loading). It disappears on
  // its own when the screen finishes loading.
  var SPIN_SEL = '#overlay, .loader, .spinner, .cds--loading, .bx--loading, .cds--loading-overlay, .bx--loading-overlay, .animate-spin';
  var SPIN_LIMIT = 25000, spinSince = 0, spinBanner = null, spinDismissed = false, lastFailAt = 0, last401At = 0, last403At = 0;
  try {
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (e) {
        var at = performance.timeOrigin + e.responseEnd;
        if (e.responseStatus >= 500) lastFailAt = at;
        if (e.responseStatus === 401) last401At = at;
        if (e.responseStatus === 403) last403At = at;
      });
    }).observe({ type: 'resource', buffered: true });
  } catch (e) { /* older browsers: no server-error hint */ }
  function spinnerVisible() {
    var els = document.querySelectorAll(SPIN_SEL);
    for (var i = 0; i < els.length; i++) {
      var e = els[i];
      if (root && root.contains(e)) continue;
      var r = e.getBoundingClientRect();
      if (r.width < 24 || r.height < 24 || r.bottom < 0 || r.top > window.innerHeight) continue;   // tiny inline icons do not count
      var cs = getComputedStyle(e);
      if (cs.visibility === 'hidden' || cs.display === 'none' || +cs.opacity === 0) continue;
      return true;
    }
    return false;
  }
  function spinWatch() {
    if (!document.body || !root) return;
    if (!spinnerVisible()) { spinSince = 0; spinDismissed = false; if (spinBanner) { spinBanner.remove(); spinBanner = null; } return; }
    if (!spinSince) spinSince = Date.now();
    // only server answers that arrived while THIS spinner was up count (an older refusal must not change the message)
    var since = spinSince - 2000, refused = last403At >= since, expired = last401At >= since, failed = lastFailAt >= since;
    if (spinBanner || spinDismissed || Date.now() - spinSince < (refused || expired ? 5000 : SPIN_LIMIT)) return;
    var home = BILLING ? '/admin/dashboard' : '/bahmni-v2/home/';
    var title = expired ? 'Your session may have ended.' : refused ? 'Your role does not have access to this section.' : 'This screen is taking longer than expected.';
    var hint = expired ? ' Sign in again to continue.' : refused ? ' Go to Home to open the sections available to you, or sign in with a role that has access.'
      : failed ? ' Part of it could not be loaded from the server.' : ' Your connection or the server may be slow.';
    spinBanner = el('div', { class: 'vp-stuck', role: 'alert' }, [
      el('strong', { text: title }), el('span', { text: hint }),
      el('div', { class: 'vp-stuck-actions' }, [
        el('button', { type: 'button', class: 'vp-stuck-retry', text: 'Try again', onclick: function () { location.reload(); } }),
        el('button', { type: 'button', text: 'Go to Home', onclick: function () { location.href = home; } }),
        el('button', { type: 'button', class: 'vp-link', text: 'Dismiss', onclick: function () { spinDismissed = true; spinBanner.remove(); spinBanner = null; } })
      ])
    ]);
    root.appendChild(spinBanner);
  }


  // VIPERS HOSPITAL is English only. Bahmni sometimes leaves the language selector blank, or fills it with junk
  // (once with the text of an HTML page): keep a single "English" option and select it.
  function fixLocale() {
    var loc = document.getElementById("locale");
    if (!loc) return;
    var en = null;
    [].slice.call(loc.options).forEach(function (o) {
      if (o.value === "string:en" && !en) en = o; else o.parentNode.removeChild(o);
    });
    if (!en) { en = document.createElement("option"); en.value = "string:en"; loc.appendChild(en); }
    if (en.textContent !== "English") en.textContent = "English";
    if (loc.value !== "string:en") setVal(loc, "string:en");
  }

  function demoLogin() {
    if (SITE === null) return;
    fixLocale();
    if (SITE.mode === 'hospital') return hospitalLogin();
    if (SITE.mode) return;   // hospital server still being set up: no demo role cards
    if (BILLING) return billingCards();
    var h = location.hash || '';
    if (!/\/bahmni\/home/.test(here()) || !/login/i.test(h)) { session.del('retried'); return; }
    if (/loginLocation/.test(h)) return autoLocation();
    if (!/^#\/login/.test(h) || document.getElementById('vp-cards')) return;
    var form = document.querySelector('form[name=loginForm]');
    var user = document.getElementById('username'), pass = document.getElementById('password');
    if (!form || !user || !pass) return;
    form.classList.add('vp-cards-mode');
    var signIn = function (a, gotoPath) {
      // the Biostatistics card signs in as the administrator and then opens Biostatistics (goStats)
      if (gotoPath) session.set('goto', JSON.stringify({ p: gotoPath, t: Date.now() })); else session.del('goto');
      box.busy('Signing in as ' + a.t + ELLIPSIS);
      session.set('autoloc', String(Date.now()));
      // End any session left over from the previous role (login page reopened without a full logout).
      // Otherwise Bahmni keeps the old user, fails to save the new user's preferences (HTTP 500) and its spinner never stops.
      fetch('/openmrs/ws/rest/v1/session', { method: 'DELETE', credentials: 'same-origin' }).catch(function () {}).then(function () {
        setVal(user, a.u); setVal(pass, a.p);
        form.querySelector('button[type=submit]').click();
      });
      // safety net: if the sign-in has not left the login page after 25 s, reload and retry once
      setTimeout(function () {
        if (!/^#\/login(\?|$)/.test(location.hash)) return;
        if (session.get('retried')) { session.del('retried'); box.querySelector('.vp-cards-status').textContent = 'Sign-in did not finish. Please click your role again.'; return; }
        session.set('retry', a.u); location.reload();
      }, 25000);
    };
    var box = cardsBox('vp-cards', 'Click your role to enter. No password needed.', ACCOUNTS.map(function (a) {
      return card(a.t, a.d, function () { signIn(a); });
    }).concat([card('Billing', 'Invoices, payments and receipts in UGX', function () { location.href = '/vipers-gate/to-billing'; }),
      // last card: Biostatistics stands outside the patient journey; the administrator may open it
      card('Biostatistics', 'Trends and analysis across the whole hospital', function () {
        var adm = ACCOUNTS.filter(function (x) { return x.u === 'demo.admin'; })[0];
        if (adm) signIn(adm, '/vipers-stats/');
      })]), form);
    var body = form.querySelector('.login-body') || form;
    body.insertBefore(box, body.querySelector('.form-field'));
    var retry = session.get('retry');
    if (retry) {
      session.del('retry'); session.set('retried', '1');
      var a = ACCOUNTS.filter(function (x) { return x.u === retry; })[0];
      var gp = null; try { gp = JSON.parse(session.get('goto') || 'null'); } catch (e) {}
      if (a) setTimeout(function () { signIn(a, gp && gp.p); }, 500);   // a retry keeps the Biostatistics destination
    }
  }
  // after the Biostatistics card's sign-in reaches Home, open Biostatistics (only within 3 minutes of the click)
  function goStats() {
    var g = session.get('goto');
    if (!g || BILLING) return;
    var homeNow = /\/bahmni-v2\/home/.test(here()) || (/\/bahmni\/home/.test(here()) && /#\/dashboard/.test(location.hash));
    if (!homeNow) return;
    session.del('goto');
    try { g = JSON.parse(g); } catch (e) { return; }
    if (g && /^\/vipers-stats\/$/.test(g.p) && Date.now() - g.t < 180000) location.replace(g.p);
  }
  // after a card sign-in, pick the hospital on the "choose location" step automatically
  function autoLocation() {
    var t = +session.get('autoloc');
    if (!t || Date.now() - t > 120000) return;
    var btn = [].filter.call(document.querySelectorAll('button'), function (b) { return /continue/i.test(b.textContent); })[0];
    var sels = document.querySelectorAll('select'), sel = sels[sels.length - 1];
    if (!btn || !sel) return;
    var opts = [].filter.call(sel.options, function (o) { return o.value && !/^\?/.test(o.value); });
    if (!opts.length) return;
    var o = opts.filter(function (x) { return /vipers/i.test(x.text); })[0] || opts[0];
    session.del('autoloc');
    setVal(sel, o.value);
    setTimeout(function () { btn.click(); }, 300);
  }
  // Crater serves its login form at / (and /login); other pages with a password field live under /admin
  function billingLoginPage() {
    return (here() === '/' || /login/.test(here())) && !!document.querySelector('form input[type=password]');
  }
  function billingCards() {
    if (!billingLoginPage() || document.getElementById('vp-bcards')) return;
    var email = document.querySelector('input[type=email]'), pass = document.querySelector('input[type=password]');
    var form = email && email.closest('form');
    if (!form || !pass) return;
    form.classList.add('vp-cards-mode');
    var box = cardsBox('vp-bcards', 'Click to enter Billing. No password needed.', [card('Enter Billing as Cashier', 'Invoices, payments and receipts in UGX', function () {
      box.busy('Signing in' + ELLIPSIS);
      setVal(email, BILLING_ACCOUNT.u); setVal(pass, BILLING_ACCOUNT.p);
      setTimeout(function () { (form.querySelector('button[type=submit]') || form.querySelector('button')).click(); }, 50);
    }, 'Billing')], form);
    var endedNote = null;
    try { endedNote = sessionStorage.getItem('vipers.billingEnded'); sessionStorage.removeItem('vipers.billingEnded'); } catch (e) {}
    // also when Crater's server itself sent the browser here (the page never loaded, so nothing above could notice)
    if (store.get('billingIn') === '1') endedNote = '1';
    store.set('billingIn', '');
    if (endedNote) box.insertBefore(el('p', { class: 'vp-cards-ended', role: 'status', text: 'Your Billing session had ended (Billing signs you out after 24 minutes without use, and a full reset of the demo signs everyone out). Click Enter Billing as Cashier to continue.' }), box.firstChild);
    var back = el('a', { class: 'vp-cards-back', href: HOSPITAL_HOME });
    back.innerHTML = BACK_ICON + '<span>Back to ' + BRAND + '</span>';
    box.appendChild(back);
    form.insertBefore(box, form.firstChild);
  }

  // ---------------- In-Patient: diagnoses from the 2.0 consultation ----------------
  // The ward (ADT) screens read only legacy diagnosis records, but the 2.0 consultation stores diagnoses
  // in the newer store (FHIR Condition, category encounter-diagnosis), so the panel always said
  // "No diagnosis for this patient". Fill it from FHIR, as the 2.0 dashboard does.
  function adtDiagnoses() {
    if (!/\/bahmni\/adt/.test(here())) return;
    var m = /patient\/([0-9a-f-]{36})/.exec(location.hash);
    if (!m) return;
    var empty = [].filter.call(document.querySelectorAll('div, span, p, td'), function (e) {
      return !e.children.length && (/^\s*No diagnosis for this patient\s*$/i.test(e.textContent) || e.getAttribute('data-vp-dx-patient') === m[1]) &&
        e.getAttribute('data-vp-dx') !== m[1] && !e.hasAttribute('data-vp-dx-loading') && +(e.getAttribute('data-vp-dx-retry') || 0) < Date.now();
    })[0];
    if (!empty) return;
    empty.setAttribute('data-vp-dx-patient', m[1]);
    empty.setAttribute('data-vp-dx-loading', '1');
    var seen = {}, conditions = [];
    function page(url) {
      var u = new URL(url, location.origin);
      if (u.origin !== location.origin || !/^\/openmrs\/ws\/fhir2\/R4\/Condition(?:$|\?)/.test(u.pathname + u.search) || seen[u.href]) return Promise.reject(new Error('Invalid diagnosis pagination'));
      seen[u.href] = true;
      // bounded: a request that hangs - before the headers OR while the body is read - ends as a failure (and is
      // retried) instead of blocking retries for ever; the deadline is cleared only once the body has been read
      var ctl = typeof AbortController !== "undefined" ? new AbortController() : null, timer;
      var deadline = new Promise(function (_, reject) { timer = setTimeout(function () { if (ctl) ctl.abort(); reject(new Error('Diagnosis request timed out')); }, 15000); });
      return Promise.race([fetch(u.href, { credentials: 'same-origin', headers: { Accept: 'application/fhir+json' }, signal: ctl ? ctl.signal : undefined }).then(function (r) {
        if (!r.ok) throw new Error('Diagnosis request failed');
        return r.json();
      }), deadline]).then(function (b) { clearTimeout(timer); return b; }, function (e) { clearTimeout(timer); throw e; }).then(function (b) {
        if (b.resourceType !== 'Bundle') throw new Error('Invalid diagnosis response');
        conditions = conditions.concat((b.entry || []).map(function (x) { return x.resource; }));
        var next = (b.link || []).filter(function (l) { return l.relation === 'next'; })[0];
        return next ? page(next.url) : conditions;
      });
    }
    page('/openmrs/ws/fhir2/R4/Condition?category=encounter-diagnosis&patient=' + m[1] + '&_count=100&_sort=-_lastUpdated').then(function (all) {
      if (!empty.isConnected || location.hash.indexOf(m[1]) < 0) return;
      var code0 = function (cc) { return (((cc || {}).coding || [])[0] || {}).code || ''; };
      var rows = all.filter(function (c) { return c && c.resourceType === 'Condition' && !/^(refuted|entered-in-error)$/.test(code0(c.verificationStatus)); }).map(function (c) {
        var code = c.code || {}, status = [code0(c.verificationStatus), code0(c.clinicalStatus)].filter(Boolean).join(', ');
        return (code.text || ((code.coding || [])[0] || {}).display || 'Diagnosis') + (status ? ' - ' + status : '') + (c.recordedDate ? ' (' + c.recordedDate.slice(0, 10) + ')' : '');
      });
      empty.textContent = '';
      empty.appendChild(el('p', { class: 'vp-adt-dx-note', text: 'Consultation diagnoses across all visits (most recently updated first):' }));
      if (rows.length) empty.appendChild(el('ul', { class: 'vp-adt-dx' }, rows.map(function (t) { return el('li', { text: t }); })));
      else empty.appendChild(el('p', { text: 'No consultation diagnoses found.' }));
      empty.setAttribute('data-vp-dx', m[1]);
    }).catch(function () {
      if (location.hash.indexOf(m[1]) < 0) return;
      empty.textContent = 'Consultation diagnoses unavailable. Retrying shortly...';
      empty.setAttribute('data-vp-dx-retry', String(Date.now() + 15000));
    }).then(function () { empty.removeAttribute('data-vp-dx-loading'); });
  }

  // In-Patient action buttons (Save / Cancel / Admit / Discharge) share one class; mark Cancel so it is styled as secondary
  function markSecondaryButtons() {
    var b = document.querySelectorAll("button.admit_btn:not(.vp-secondary)");
    for (var i = 0; i < b.length; i++) if (/^\s*Cancel\s*$/i.test(b[i].textContent)) b[i].classList.add("vp-secondary");
  }

  // ---------------- loading hint ----------------
  // On a first visit some modules show a blank page for 10+ seconds while their code downloads. vipers.css
  // shows "Loading VIPERS HOSPITAL..." from first paint (this script only runs after that download);
  // here we mark the page ready once real content is on screen.
  function loadingHint() {
    var t0 = Date.now();
    var hasContent = function () {
      var kids = document.body.children;
      for (var i = 0; i < kids.length; i++) {
        if (kids[i] === root || kids[i].nodeName === 'SCRIPT') continue;
        if (kids[i].offsetHeight > 40 && (kids[i].innerText || '').replace(/\s+/g, '').length > 15) return true;
      }
      return false;
    };
    var iv = setInterval(function () {
      if (hasContent() || Date.now() - t0 > 90000) { clearInterval(iv); document.documentElement.classList.add('vp-ready'); }
    }, 250);
  }

  // ---------------- the hospital system is still starting ----------------
  // After a power cut or an update the pages open minutes before OpenMRS answers: signing in then failed without a reason.
  // Asked twice at page load (one odd answer is not a start-up); the notice goes away and the page continues by itself.
  function systemAnswers() {
    return fetch('/openmrs/ws/rest/v1/session', { credentials: 'omit', cache: 'no-store', redirect: 'manual', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.type !== 'opaqueredirect' && r.status < 500; }).catch(function () { return null; });
  }
  function startingNotice() {
    if (BILLING) return;
    systemAnswers().then(function (a) {
      if (a !== false) return;
      setTimeout(function () { systemAnswers().then(function (b) {
        if (b !== false || document.getElementById('vp-starting')) return;
        document.body.appendChild(el('div', { id: 'vp-starting', class: 'vp-overlay', role: 'alertdialog', 'aria-label': 'The system is starting' }, [el('div', { class: 'vp-tour' }, [
          el('h2', { text: 'The hospital system is starting' }),
          el('p', { text: 'After a power cut or an update this takes about 5 minutes. Nothing is lost. This page continues by itself; you do not need to do anything.' })])]));
        var iv = setInterval(function () { systemAnswers().then(function (c) { if (c === true) { clearInterval(iv); location.reload(); } }); }, 8000);
      }); }, 3000);
    });
  }

  // ---------------- boot ----------------
  var lastPage = null, lastUrl = null;
  function onRoute() {
    // the IPD "care view" dashboard needs a module Bahmni Lite does not include: send old links to the ward screens
    if (/\/bahmni\/adt/.test(here()) && /careViewDashboard/.test(location.hash)) { location.replace('/bahmni/adt/#/patient/search'); return; }
    // the older home page (shown when the sign-in address is opened while signed in) has odd tiles: go to the proper Home
    if (!BILLING && /^\/bahmni\/home/.test(here()) && /^#\/dashboard/.test(location.hash)) { location.replace(neat('/bahmni-v2/home/')); return; }
    var id = pageId(), url = here() + location.hash;
    if (id === lastPage) return;
    // page class on <html> lets the stylesheet apply phone fixes to specific screens only
    if (lastPage) document.documentElement.classList.remove('vp-page-' + lastPage);
    document.documentElement.classList.add('vp-page-' + id);
    if (BILLING && billingInside()) store.set('billingIn', '1');   // so an ended session can be explained at the sign-in
    lastPage = id;
    try { setBg(id); } catch (e) {}
    spinSince = 0; spinDismissed = false;   // a new screen gets its own 25 s
    if (url !== lastUrl) { closePanels(); lastUrl = url; } // keep panels open for in-page changes (e.g. Vitals form)
    else if (!helpPanel.hasAttribute('hidden')) renderHelp();
    loadRole();
    setTimeout(showTip, 1200);
    if (id === 'home') {
      setTimeout(function () { startTour(false); }, 800);
      setTimeout(function () { (window.requestIdleCallback || function (f) { f(); })(warmModules); }, 4000);
    }
  }

  // Billing "New Payment" form (stock Crater bugs, fixed through Crater's own Vue stores):
  // 1. Opened from an invoice ("Record Payment"), the Customer box looked empty: its option list holds only the
  //    first page of customers, so a patient further down the list has no label. We add the chosen customer to
  //    that list and show its name.
  // 2. Re-picking the same customer emptied the Invoice list for good (Crater clears it, but only reloads when the
  //    customer changes). We reload it.
  var payFix = { path: '', tries: 0 };
  function craterParts() {
    var app = document.body && document.body.__vue_app__;
    var pinia = app && app.config && app.config.globalProperties && app.config.globalProperties.$pinia;
    if (!pinia || !pinia._s) return null;
    var ps = pinia._s.get('payment'), cs = pinia._s.get('customer');
    if (!ps || !cs || !ps.currentPayment) return null;
    var found = [];
    (function walk(v, d) {
      if (!v || d > 400) return;
      if (v.component) {
        var c = v.component;
        if (c.proxy && typeof c.proxy.refreshOptions === 'function') found.push(c);
        walk(c.subTree, d + 1);
      }
      if (v.suspense && v.suspense.activeBranch) walk(v.suspense.activeBranch, d + 1);
      if (Array.isArray(v.children)) for (var i = 0; i < v.children.length; i++) walk(v.children[i], d + 1);
    })(document.body._vnode, 0);
    var cust = null, inv = null;
    found.forEach(function (c) {
      var p = c.props || {};
      if (typeof p.options === 'function' && p.trackBy === 'name') cust = c;
      else if (p.trackBy === 'invoice_number') inv = c;
    });
    return { ps: ps, cs: cs, cp: ps.currentPayment, cust: cust, inv: inv };
  }
  function onPaymentForm() { return BILLING && /^\/admin\/payments\/(create|\d+\/create)\/?$/.test(here()); }
  function reloadInvoices(k) {
    // a null-then-back change of customer_id re-runs Crater's own "fetch this customer's invoices"
    var id = k.cp.customer_id;
    if (!id) return;
    k.cp.customer_id = null;
    setTimeout(function () { if (k.cp.customer_id === null) k.cp.customer_id = id; }, 0);
  }
  function paymentFormFix() {
    if (!onPaymentForm()) { payFix.path = ''; return; }
    var k = craterParts();
    if (!k) return;
    if (!k.cs.vpWrapped) {
      var origFetch = k.cs.fetchCustomers;
      k.cs.fetchCustomers = function (params) {
        return origFetch.apply(this, arguments).then(function (res) {
          try {
            var cp = k.ps.currentPayment, id = cp && cp.customer_id, list = res && res.data && res.data.data;
            if (onPaymentForm() && id && Array.isArray(list) && !(params && params.search) &&
                !list.some(function (c) { return c.id == id; }) && cp.customer && cp.customer.id == id) {
              list.unshift(Object.assign({}, cp.customer));
            }
          } catch (e) {}
          return res;
        });
      };
      var origNext = k.ps.getNextNumber;
      k.ps.getNextNumber = function () {
        var r = origNext.apply(this, arguments);
        // Crater calls this right after the user picks a customer (and has just emptied the invoice list)
        setTimeout(function () {
          var n = onPaymentForm() && craterParts();
          // only after Crater has cleared the invoice: a reload with an invoice chosen would add its amount twice
          // to the most that may be paid
          if (!n || !n.inv || !n.cp.customer_id || n.cp.invoice_id) return;
          var opts = n.inv.props.options;
          if (!n.inv.props.loading && Array.isArray(opts) && opts.length === 0) reloadInvoices(n);
        }, 80);
        return r;
      };
      k.cs.vpWrapped = true;
    }
    if (payFix.path !== here()) { payFix.path = here(); payFix.tries = 0; }
    var c = k.cust, id = k.cp.customer_id;
    if (!c || !id || !k.cp.customer || k.cp.customer.id != id) return;
    var px = c.proxy, iv = px.iv;
    if (iv && iv.id == id) return;                       // the name already shows
    var opt = (px.extendedOptions || []).filter(function (o) { return o.id == id; })[0];
    if (opt) { try { c.setupState.iv = opt; } catch (e) {} return; }
    if (payFix.tries < 3) { payFix.tries++; px.refreshOptions(); }   // our fetch wrapper adds the customer
  }

  function start() {
    // one-time repair per browser (bump the key to repeat): 25 Oct warm-up bug cached a damaged appointment.js;
    // 28 Oct: config files had no Cache-Control, so browsers kept old Home tiles/dashboards;
    // (A one-time Clear-Site-Data cache wipe used to run here on a browser's first visit. While Chrome wiped the cache,
    //  other requests to the site stalled - including site.json, so the sign-in cards took up to ~45 s to appear on a
    //  new browser. Cache freshness is now handled by Cache-Control on configuration and by the edge for cached pages.)
    if (BILLING) document.documentElement.classList.add('vp-billing'); // teal theme for Crater
    applyTheme();
    build();
    loadingHint();
    startingNotice();
    brandAll();
    fetch('/vipers-assets/site.json', { credentials: 'same-origin', cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; })
      .then(function (j) { SITE = j || {}; applySiteMode(); var hb = document.getElementById('vp-hdr-badge'); if (hb) hb.style.visibility = ''; var bb = root && root.querySelector('.vp-badge'); if (bb) bb.style.visibility = ''; });
    loadReset();
    fetch('/vipers-assets/help.json', { credentials: 'same-origin' }).then(function (r) { return r.json(); })
      .then(function (j) { help = j; onRoute(); }).catch(onRoute);
    var pending = false;
    new MutationObserver(function () {
      if (pending) return; pending = true;
      setTimeout(function () { pending = false; brandAll(); }, 250);
    }).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    window.addEventListener('hashchange', onRoute);
    document.addEventListener('error', avatarFallback, true);   // image load errors do not bubble: capture phase
    setInterval(function () { onRoute(); spinWatch(); placeThemeSwitch(); ensureDeleteButton(); ensureResetButton(); hideDemoPasswordChange(); labelBedButtons(); try { upgradeIcons(); homeDashboard(); ensureStatsTile(); tileBriefs(); hideUnusedPanels(); cleanLabels(); } catch (e) {} liftAboveBottomBars(); fabsUnderList(); demoLogin(); adtDiagnoses(); markSecondaryButtons(); try { paymentFormFix(); } catch (e) {} try { goStats(); } catch (e) {} try { legacyLogout(); } catch (e) {} try { headerLogout(); } catch (e) {} }, 700);
    window.addEventListener('resize', liftAboveBottomBars); // SPA routes that don't fire hashchange
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePanels(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
