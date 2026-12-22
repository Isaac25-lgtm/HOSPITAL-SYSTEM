// The help, the guide for Ask Vipers AI and the About page are written for the shared demo (role cards, no passwords,
// made-up patients). On a hospital's own live server the same files are served with these sentences exchanged.
// tests/unit-hospital-text.js checks that every sentence is still found and that no demo wording is left.
const HELP = [
  ['Click the card for your role to enter. No password is needed.', 'Sign in with your own username and password.'],
  ['Click the card for the role you want to explore: Reception, Doctor, Laboratory, Cashier or Administrator.', 'Type the username and password you were given, then click Login.'],
  ['The system signs you in and chooses the location VIPERS HOSPITAL for you.', 'If the system asks for a location, choose where you are working.'],
  ['To switch role, log out and click a different card. The Billing card opens the billing system.', 'Log out when you leave the computer. Everything you record is kept under your name, so never share your password.'],
  ["Billing is a separate application: click 'Enter Billing as Cashier'. No password is needed.", 'Billing is a separate application with its own sign-in: your username followed by @hospital.local, and your password.'],
  ["Click the card 'Enter Billing as Cashier'.", 'Type your billing address (your username followed by @hospital.local) and your password, then click Login.'],
  ['Open the Billing tile (Cashier role), or the Billing card on the sign-in page and click Enter Billing as Cashier. Then:', 'Open the Billing tile (Cashier role) and sign in to Billing. Then:'],
  [' (Demo administrator role.)', ' (Administrator role.)'],
  ['In this demonstration, staff accounts are managed by the system owner, not from the screens available to demo users. In a hospital installation, the administrator creates users and assigns roles.', 'Accounts are created by the person who looks after the server, with the command vipers-staff. Ask them for a new account, a new password, or to stop the account of someone who has left.'],
  ['No password is needed. On the sign-in page, click the card for the role you want to explore: Reception, Doctor, Laboratory, Cashier or Administrator. To switch role, log out and click another card.', 'Your own account: the username and password given to you by the person who looks after the server. Do not use a colleague\'s account.'],
];
const GUIDE = [
  ['(verified screens and buttons; fictional demo data only)', '(verified screens and buttons)'],
  ['click the card for a role (Reception, Doctor, Ward Nurse, Laboratory, Cashier, Administrator) - no password. The Billing card opens the billing system.', 'every person signs in with their own username and password. Billing has its own sign-in: the username followed by @hospital.local, and the password. New accounts and forgotten passwords: the person who looks after the server (command vipers-staff).'],
  [' To change role, log out and click another card.', ' Always log out when leaving the computer.'],
  [/^- Shared public demo: .*\n/m, ''],
  ['Billing (tile or card) > Enter Billing as Cashier.', 'Billing (tile), then sign in to Billing.'],
];
const ABOUT = [
  ['<p class="tag">DEMO ENVIRONMENT</p>', '<p class="tag">__HOSPITAL__</p>'],
  ['About this demonstration', 'About this system'],
  ['VIPERS HOSPITAL is a demonstration configuration of open-source hospital software, prepared for evaluation by prospective hospital clients. It contains fictional data only and is not a production clinical system.', 'VIPERS HOSPITAL is a configuration of open-source hospital software, installed on this hospital\'s own server. All records stay on that server.'],
  ['VIPERS HOSPITAL branding, demo accounts and fictional demonstration data.', 'VIPERS HOSPITAL branding, staff roles, wards and Ugandan clinical settings.'],
  ['navigation assistant (uses DeepSeek; it does not give medical advice)', 'navigation assistant (without internet it answers from the built-in help; it does not give medical advice)'],
  ['Cloud hosting, HTTPS and demo access control.', 'Installation, HTTPS on the hospital network, backups and Biostatistics.'],
  ['Demo configured by', 'Configured by'],
];
const PAGE = [['<p class="tag">DEMO ENVIRONMENT</p>', '<p class="tag">__HOSPITAL__</p>'], ['Demo configured by', 'Configured by']];
const FILES = { 'help.json': HELP, 'system-guide.txt': GUIDE, 'about.html': ABOUT, 'help.html': PAGE };
const html = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
function hospitalText(rel, text, hospital) {
  for (const [from, to] of FILES[rel] || []) text = from instanceof RegExp ? text.replace(from, () => to) : text.split(from).join(to);
  return text.split('__HOSPITAL__').join(html(hospital));
}
module.exports = { hospitalText, FILES };
