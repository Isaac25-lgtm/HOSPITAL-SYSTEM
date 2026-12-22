#!/bin/bash
# Every 2 minutes (vipers-settle.timer): "vipers settle", unless somebody is working on the server: stopped on purpose, a backup
# or restore (they hold the lock), an installation or update (/run/vipers-busy, ignored after 2 hours).
[ ! -f /opt/vipers/maintenance ] && [ -z "$(find /run/vipers-busy -mmin -120 2>/dev/null)" ] || exit 0
exec 9>/run/vipers-ops.lock; flock -n 9 || exit 0
O=$(vipers settle 2>&1); [ -z "$O" ] || echo "$(date '+%F %T') settle: $O" >> /var/log/vipers-guard.log
