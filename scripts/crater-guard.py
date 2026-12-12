#!/usr/bin/env python3
"""Money safety for Crater (billing), applied to the release's own PHP files (Codex audit 12 Dec 2026, finding 4).

  crater-guard.py <PaymentsController|InvoicesController|PaymentRequest|InvoicesRequest|GeneratesPdfTrait>  < stock.php  > guarded.php

Stock Crater checks "is this number used?" and only then saves, so two saves arriving together are both stored; it lowers
the invoice balance before the payment is stored; and it accepts more than is due, zero, and another customer's invoice.
The guarded controllers do each save in one transaction behind a per-company lock and re-check inside it. Every edit must
match exactly once: a different Crater version stops the setup instead of being patched by guesswork.
Crater also put its own web headers inside every invoice and receipt PDF (203 bytes before %PDF), so strict readers refuse a
saved file; the trait sends the document alone.
Crater is AGPL-3.0; this file is the source of the changes.
"""
import sys

MARK = 'VIPERS money guard v2'

LOCK = '''
    /* %s: one save at a time per company, so every check below sees what the previous save stored. */
    private function vipersLock($request)
    {
        \\DB::table('companies')->where('id', $request->header('company'))->lockForUpdate()->first();
    }

    private function vipersStop($field, $text)
    {
        throw \\Illuminate\\Validation\\ValidationException::withMessages([$field => [$text]]);
    }
''' % MARK

PAY_CHECK = '''
    private function vipersCheck($request, $existing = null)
    {
        $company = $request->header('company');
        $amount = $request->amount;
        if (! is_numeric($amount) || $amount <= 0) {
            $this->vipersStop('amount', 'The amount must be more than zero.');
        }
        $taken = Payment::where('company_id', $company)->where('payment_number', $request->payment_number);
        if ($existing) {
            $taken->where('id', '<>', $existing->id);
        }
        if ($taken->exists()) {
            $this->vipersStop('payment_number', $request->messages()['payment_number.unique']);
        }
        if (! $request->invoice_id) {
            return;
        }
        $invoice = \\Crater\\Models\\Invoice::where('company_id', $company)->where('id', $request->invoice_id)->lockForUpdate()->first();
        if (! $invoice) {
            $this->vipersStop('invoice_id', 'This invoice no longer exists.');
        }
        if ((int) $invoice->customer_id !== (int) $request->customer_id) {
            $this->vipersStop('invoice_id', 'Invoice '.$invoice->invoice_number.' belongs to another patient.');
        }
        $due = $invoice->due_amount + ($existing && (int) $existing->invoice_id === (int) $invoice->id ? $existing->amount : 0);
        if ($amount > $due) {
            $this->vipersStop('amount', $due > 0
                ? 'Only '.number_format($due / 100).' is still due on invoice '.$invoice->invoice_number.'.'
                : 'Invoice '.$invoice->invoice_number.' is already fully paid.');
        }
    }
'''

INV_CHECK = '''
    private function vipersCheck($request)
    {
        if (Invoice::where('company_id', $request->header('company'))->where('invoice_number', $request->invoice_number)->exists()) {
            $this->vipersStop('invoice_number', $request->messages()['invoice_number.unique']);
        }
    }
'''

def messages(model, field, word, same):
    """Two different situations end in "number already used": the same record saved again after a lost reply (do not save
    it twice), and a colleague who saved another patient's record meanwhile (take the next number). Say which one it is."""
    return '''
    /* %(mark)s */
    public function messages()
    {
        $number = (string) $this->%(field)s;
        $used = function ($n) {
            return \\Crater\\Models\\%(model)s::where('company_id', $this->header('company'))->where('%(field)s', $n);
        };
        $was = $used($number)->first();
        if ($was && %(same)s) {
            return ['%(field)s.unique' => 'This %(word)s is already saved as '.$number.'. Do not save it again: open it from the list.'];
        }
        $next = $number;
        for ($i = 0; $i < 500 && preg_match('/^(.*?)(\\d+)$/', $next, $m) && $used($next)->exists(); $i++) {
            $next = $m[1].str_pad((string) ((int) $m[2] + 1), strlen($m[2]), '0', STR_PAD_LEFT);
        }

        return ['%(field)s.unique' => 'Not saved: number '.$number.' was just used for another %(word)s. Change the number to '.$next.' and save again.'];
    }
''' % {'mark': MARK, 'model': model, 'field': field, 'word': word, 'same': same}

SAME_PAY = '(int) $was->customer_id === (int) $this->customer_id && (int) $was->invoice_id === (int) $this->invoice_id && (int) $was->amount === (int) $this->amount'
SAME_INV = '(int) $was->customer_id === (int) $this->customer_id && (int) $was->total === (int) $this->total'

EDITS = {
    'PaymentsController': ([
        ('        $payment = Payment::createPayment($request);\n',
         '        $payment = \\DB::transaction(function () use ($request) {\n            $this->vipersLock($request);\n            $this->vipersCheck($request);\n\n            return Payment::createPayment($request);\n        });\n'),
        ('        $payment = $payment->updatePayment($request);\n',
         '        $payment = \\DB::transaction(function () use ($request, $payment) {\n            $this->vipersLock($request);\n            $payment->refresh();\n            $this->vipersCheck($request, $payment);\n\n            return $payment->updatePayment($request);\n        });\n'),
        ('        Payment::deletePayments($request->ids);\n',
         '        \\DB::transaction(function () use ($request) {\n            $this->vipersLock($request);\n            Payment::deletePayments($request->ids);\n        });\n'),
    ], LOCK + PAY_CHECK),
    'InvoicesController': ([
        ('        $invoice = Invoice::createInvoice($request);\n',
         '        $invoice = \\DB::transaction(function () use ($request) {\n            $this->vipersLock($request);\n            $this->vipersCheck($request);\n\n            return Invoice::createInvoice($request);\n        });\n'),
    ], LOCK + INV_CHECK),
    'GeneratesPdfTrait': ([
        ('        return response()->make($pdf->stream(), 200, [\n',
         '        // %s: the document alone (stream() is a whole web answer, headers included)\n        return response()->make($pdf->output(), 200, [\n' % MARK),
    ], ''),
    'PaymentRequest': ([], messages('Payment', 'payment_number', 'payment', SAME_PAY)),
    'InvoicesRequest': ([], messages('Invoice', 'invoice_number', 'invoice', SAME_INV)),
}

def guard(name, src):
    src = src.replace('\r\n', '\n')
    if MARK in src:
        raise SystemExit('crater-guard: %s is already guarded (give the stock file)' % name)
    edits, extra = EDITS[name]
    for old, new in edits:
        if src.count(old) != 1:
            raise SystemExit('crater-guard: %s: expected exactly one "%s", found %d' % (name, old.strip(), src.count(old)))
        src = src.replace(old, new)
    if 'function messages()' in src and name.endswith('Request'):
        raise SystemExit('crater-guard: %s already defines messages()' % name)
    end = src.rstrip().rfind('}')
    if end < 0:
        raise SystemExit('crater-guard: %s: no closing brace' % name)
    return src[:end].rstrip('\n') + '\n' + extra + '}\n'

if __name__ == '__main__':
    sys.stdout.write(guard(sys.argv[1], sys.stdin.read()))
