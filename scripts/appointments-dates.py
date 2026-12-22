#!/usr/bin/env python3
"""Day-first dates in Bahmni's appointment form:  appointments-dates.py < appointment.js > patched.js
The form is built with American month-first dates and no setting for it: 03/04 typed for 3 April was booked for 4 March
(22 Dec 2026). Every place must be found exactly as often as expected; another release stops the setup instead."""
import sys
Q = '\\"'                              # the bundle keeps its source as text, quotes escaped
EDITS = [('u=n.format(%sMM/DD/YYYY%s)', 'u=n.format(%sDD/MM/YYYY%s)', 1), ('s=void 0===l?%sm/d/Y%s:l', 's=void 0===l?%sd/m/Y%s:l', 1),
         ('dateFormat:%sm/d/Y%s,locale:', 'dateFormat:%sd/m/Y%s,locale:', 1), ('placeholder:%smm/dd/yyyy%s', 'placeholder:%sdd/mm/yyyy%s', 1),
         ('.format(%sMM-DD-YYYY%s)', '.format(%sDD-MM-YYYY%s)', 8)]
s = sys.stdin.buffer.read().decode('utf-8')
for old, new, n in EDITS:
    old, new = old % (Q, Q), new % (Q, Q)
    if s.count(old) != n: raise SystemExit('appointments-dates: expected %d x %s, found %d' % (n, old, s.count(old)))
    s = s.replace(old, new)
sys.stdout.buffer.write(s.encode('utf-8'))
