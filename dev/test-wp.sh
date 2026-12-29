#!/usr/bin/env bash
# Runs the tests that need WordPress, on separate tables, so the local site is not touched.
#   dev/test-wp.sh            all tests
#   dev/test-wp.sh store      only files with "store" in the name
set -euo pipefail
cd "$(dirname "$0")"
. ./find-compose.sh
[ -f .env ] || fail "Run dev/setup.sh first."
find_compose
"${COMPOSE[@]}" --profile test up -d testhost wordpress-test
"${COMPOSE[@]}" --profile tools run --rm -T -e WORDPRESS_TABLE_PREFIX=aiotest_ tools sh /aio-dev/test-install.sh /tests/wp/run.php "${1:-}"
