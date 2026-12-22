<?php
// A staff member's Billing account (called by staff.sh; values come through the environment).
require '/var/www/vendor/autoload.php'; $app = require '/var/www/bootstrap/app.php'; $app->make(Illuminate\Contracts\Console\Kernel::class)->bootstrap();
use Crater\Models\User; use Illuminate\Support\Facades\DB; use Illuminate\Support\Facades\Hash; use Silber\Bouncer\BouncerFacade as Bouncer;
$user = strtolower((string) getenv('VH_USER')); $pass = (string) getenv('VH_PASS'); $act = getenv('VH_ACTION'); $email = $user.'@hospital.local';
$stop = function ($m) { fwrite(STDERR, "Billing: $m\n"); exit(1); };
if (!preg_match('/^[a-z][a-z0-9._-]{2,29}$/', $user)) $stop('bad username');
$u = User::where('email', $email)->first();
$out = function ($u) { DB::table('personal_access_tokens')->where('tokenable_id', $u->id)->delete(); if (DB::getSchemaBuilder()->hasTable('sessions')) DB::table('sessions')->where('user_id', $u->id)->delete(); DB::table('users')->where('id', $u->id)->update(['remember_token' => null]); };
if ($act === 'has') exit($u ? 0 : 1);
if ($act === 'add') {
    if ($u) $stop("$email exists already");
    $u = User::create(['name' => getenv('VH_NAME'), 'email' => $email, 'password' => $pass, 'role' => getenv('VH_ROLE') === 'super admin' ? 'super admin' : 'user', 'creator_id' => 1]);
    $u->setSettings(['language' => 'en']); $u->companies()->syncWithoutDetaching([1]); Bouncer::scope()->to(1); Bouncer::sync($u)->roles([getenv('VH_ROLE')]);
    if (!Hash::check($pass, User::find($u->id)->password)) $stop('password not stored');
    echo "Billing account $email created\n"; exit(0);
}
if (!$u) $stop("no account $email");
if ($act === 'password') { $u->password = $pass; $u->save(); $out($u); if (!Hash::check($pass, User::find($u->id)->password)) $stop('password not stored'); exit(0); }
if ($act === 'remove') { $u->password = bin2hex(random_bytes(24)); $u->save(); Bouncer::scope()->to(1); Bouncer::sync($u)->roles([]); $out($u); echo "Billing account $email stopped\n"; exit(0); }
$stop('unknown action');
