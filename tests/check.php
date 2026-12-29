<?php
/** Smallest possible test helper: prints one line per check, exits 1 if any failed. */
$GLOBALS['aio_checks'] = ['ok' => 0, 'failed' => 0];

function check(string $name, bool $ok, $detail = null): void {
	$GLOBALS['aio_checks'][$ok ? 'ok' : 'failed']++;
	echo ($ok ? 'ok      ' : 'FAILED  ') . $name . "\n";
	if (!$ok && $detail !== null) {
		echo '        got: ' . json_encode($detail, JSON_UNESCAPED_SLASHES) . "\n";
	}
}

function check_summary(): int {
	$c = $GLOBALS['aio_checks'];
	echo "{$c['ok']} ok, {$c['failed']} failed\n";
	return $c['failed'] || !$c['ok'] ? 1 : 0;
}
