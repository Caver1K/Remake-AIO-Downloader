#!/usr/bin/env bash
# Tests the pages in a real browser, on the test site. Needs Node and Playwright.
#   dev/test-e2e.sh           all browser tests
#   dev/test-e2e.sh public    only tests/e2e/public.mjs
set -euo pipefail
cd "$(dirname "$0")"
. ./find-compose.sh
[ -f .env ] || fail "Run dev/setup.sh first."
find_compose
"${COMPOSE[@]}" --profile test up -d testhost wordpress-test
status=0
for file in ../tests/e2e/${1:-*}.mjs; do
	"${COMPOSE[@]}" --profile tools run --rm -T -e WORDPRESS_TABLE_PREFIX=aiotest_ tools sh /aio-dev/test-install.sh /tests/e2e/seed.php ""
	node --test --test-reporter=spec "$file" || status=1
done
exit $status
