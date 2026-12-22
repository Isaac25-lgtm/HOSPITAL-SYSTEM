#!/usr/bin/env python3
"""The web server settings for a hospital's own network:  lan-edge.py < edge/Caddyfile > Caddyfile
Certificates come from this server's own authority (/opt/vipers/secrets/lan-ca, made once by lan.sh) instead of Let's
Encrypt, which needs the internet; plain http offers the "set up this computer" page and sends everything else to https."""
import sys
s = sys.stdin.read().replace('\r\n', '\n')
def once(old, new):
    global s
    if s.count(old) != 1: raise SystemExit('lan-edge: expected once: %r (found %d)' % (old, s.count(old)))
    s = s.replace(old, new)
once('{\n\torder replace after encode\n', '''{
	order replace after encode
	# visitors who type the server's number send no name: answer with the number's certificate
	default_sni {$LAN_IP}
	skip_install_trust
	# (Caddy's own redirect to https would hide the page on plain http that a new computer needs first)
	auto_https disable_redirects
	pki {
		ca vipers {
			name "VIPERS HOSPITAL"
			root {
				cert /ca/root.crt
				key /ca/root.key
			}
		}
	}
''')
for site in ('{$DEMO_HOSTS} {\n', '{$BILLING_HOSTS} {\n'):
    once(site, site + '\ttls {\n\t\tissuer internal {\n\t\t\tca vipers\n\t\t}\n\t}\n')
s = s.rstrip('\n') + '''

# plain http: set up a computer (it must trust this server's certificate first), everything else to https
http:// {
	header -Server
	handle /vipers-ca.crt {
		root * /ca-public
		header Content-Type application/x-x509-ca-cert
		header Content-Disposition "attachment; filename=vipers-ca.crt"
		file_server
	}
	handle /setup* {
		uri strip_prefix /setup
		root * /srv/setup
		file_server
	}
	handle /vipers-assets/* {
		reverse_proxy vipers-addons:8080
	}
	handle {
		redir https://{host}{uri} 302
	}
}
'''
sys.stdout.write(s)
