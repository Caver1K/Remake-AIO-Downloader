<?php
/** Runs tests/wp/test-*.php inside WordPress. Started by dev/test-wp.sh. */
require __DIR__ . '/../check.php';
$only = $args[0] ?? '';
foreach (glob(__DIR__ . '/test-*.php') as $file) {
	if ($only && !str_contains($file, $only)) {
		continue;
	}
	echo '# ' . basename($file) . "\n";
	require $file;
}
exit(check_summary());
