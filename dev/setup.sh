#!/usr/bin/env bash
# Local WordPress with the plugin, for Fedora (and other Linux).
#   dev/setup.sh          start it
#   dev/setup.sh stop     stop it, keep everything
#   dev/setup.sh reset    delete the local site
#   dev/setup.sh zip      make the plugin zip for WordPress
set -euo pipefail
cd "$(dirname "$0")"

. ./find-compose.sh

random() { head -c 200 /dev/urandom | LC_ALL=C tr -dc 'a-zA-Z0-9' | head -c 24 || true; }

make_env() {
	[ -f .env ] && return
	(umask 077; printf 'DB_PASSWORD=%s\nADMIN_PASSWORD=%s\nAIO_PORT=8080\n' "$(random)" "$(random)" > .env)
}

start() {
	find_compose
	make_env
	"${COMPOSE[@]}" up -d db wordpress
	"${COMPOSE[@]}" --profile tools run --rm -T tools sh /aio-dev/install.sh
	# shellcheck disable=SC1091
	. ./.env
	cat <<TEXT

Ready.
  Page:      http://localhost:${AIO_PORT}/downloads/
  Panel:     http://localhost:${AIO_PORT}/wp-admin/admin.php?page=aio-downloader
  User name: admin
  Password:  ${ADMIN_PASSWORD}
TEXT
}

stop() {
	find_compose
	make_env
	"${COMPOSE[@]}" --profile tools --profile test stop
	echo "Stopped. Nothing was deleted."
}

reset() {
	find_compose
	make_env
	read -r -p "This deletes the local site with all its downloads and users. Type yes to go on: " answer
	[ "$answer" = "yes" ] || { echo "Nothing was deleted."; exit 0; }
	"${COMPOSE[@]}" --profile tools --profile test down -v
	rm -f .env
	echo "The local site was deleted."
}

make_zip() {
	has git || fail "Git is missing. Install it with:" "$(install_hint git git git git)"
	cd ..
	local version
	version=$(sed -n 's/^ \* Version: *//p' aio-downloader/aio-downloader.php | tr -d '\r')
	if [ -n "$(git status --porcelain -- aio-downloader)" ]; then
		echo "NOTE: changes that are not committed yet are not in the zip."
	fi
	mkdir -p dist
	git archive --format=zip --prefix=aio-downloader/ -o "dist/aio-downloader-${version}.zip" HEAD:aio-downloader
	echo "Created dist/aio-downloader-${version}.zip"
}

case "${1:-start}" in
	start) start ;;
	stop) stop ;;
	reset) reset ;;
	zip) make_zip ;;
	*) echo "Use: dev/setup.sh [start|stop|reset|zip]" >&2; exit 1 ;;
esac
