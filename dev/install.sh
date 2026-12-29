#!/bin/sh
# Runs inside the "tools" container. Safe to run again: it only adds what is missing.
set -eu
cd /var/www/html
URL="http://localhost:${AIO_PORT}"

echo "Waiting for WordPress and the database..."
i=0
until [ -f wp-config.php ] && wp db check >/dev/null 2>&1; do
	i=$((i + 1))
	if [ "$i" -ge 45 ]; then
		echo "ERROR: the database did not start within 90 seconds." >&2
		exit 1
	fi
	sleep 2
done

if ! wp core is-installed 2>/dev/null; then
	wp core install --url="$URL" --title="AIO Downloader (local)" \
		--admin_user=admin --admin_password="$ADMIN_PASSWORD" \
		--admin_email=admin@example.com --skip-email
fi
wp option update siteurl "$URL" >/dev/null
wp option update home "$URL" >/dev/null
wp rewrite structure '/%postname%/' >/dev/null

if ! wp theme is-installed astra; then
	wp theme install astra || echo "NOTE: could not download the Astra theme. The default theme is used instead."
fi
if wp theme is-installed astra; then
	wp theme is-active astra || wp theme activate astra
fi

# In the look of funkyscott47.com. It is under Appearance > Customize > Additional CSS. What someone changed there is never replaced,
# only nothing at all, or exactly what an earlier version of this script put there (the md5 is of that text without spaces).
wp eval '$css = md5(preg_replace("/\s+/", "", wp_get_custom_css())); in_array($css, [md5(""), "bd9c71b7289801d1d5dfcde994f04bc9", "b22f1c4b86168786afacf423059f5cc1"], true) && wp_update_custom_css_post(file_get_contents("/aio-dev/dark.css"));'

wp plugin is-active aio-downloader || wp plugin activate aio-downloader

if [ -z "$(wp post list --post_type=page --name=downloads --field=ID)" ]; then
	wp post create --post_type=page --post_status=publish --post_name=downloads \
		--post_title=Downloads --post_content='[aio_downloader]'
fi
# The panel needs to know this page for the test page and preset links.
wp eval 'AIO_Settings::get("page_id") || AIO_Settings::set(["page_id" => get_page_by_path("downloads")->ID]);'
