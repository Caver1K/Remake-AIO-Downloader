#!/bin/sh
# Runs inside the "tools" container with the test tables: fresh site, then the given script.
set -eu
cd /var/www/html
i=0
until [ -f wp-config.php ] && wp db check >/dev/null 2>&1; do
	i=$((i + 1))
	[ "$i" -lt 45 ] || { echo "ERROR: the database did not start within 90 seconds." >&2; exit 1; }
	sleep 2
done
if wp core is-installed 2>/dev/null; then wp db clean --yes >/dev/null; fi
wp core install --url="${TEST_SITE:-http://localhost:8081}" --title=Test --admin_user=admin \
	--admin_password=test-admin-password --admin_email=admin@example.com --skip-email >/dev/null
wp rewrite structure '/%postname%/' >/dev/null
wp plugin activate aio-downloader >/dev/null
wp eval-file "$1" "$2"
