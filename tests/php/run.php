<?php
/** Runs every tests/php/test-*.php. These need no WordPress. */
require __DIR__ . '/../check.php';
require __DIR__ . '/wp-stubs.php';
foreach (glob(__DIR__ . '/test-*.php') as $file) {
	echo '# ' . basename($file) . "\n";
	require $file;
}
exit(check_summary());
