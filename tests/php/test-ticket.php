<?php
require_once AIO_DIR . 'includes/class-aio-ticket.php';
$target = ['url' => 'https://a.example/x?y=1', 'filename' => 'ü.zip', 'version' => 'v1', 'key' => 'abc', 'newer' => 5];
$t = AIO_Ticket::issue($target, 1000, 'key');
$open = fn(string $ticket, int $now, string $key = 'key') => AIO_Ticket::open($ticket, $now, $key);
check('ticket opens for 10 minutes', $open($t, 1600) === $target, $open($t, 1600));
check('ticket ends after 10 minutes', is_wp_error($open($t, 1601)));
check('ticket with another key', is_wp_error($open($t, 1000, 'other')));
check('ticket is safe in an address', rawurlencode($t) === $t);
$all = true;
for ($i = 0; $i < strlen($t); $i++) {
	$changed = $t;
	$changed[$i] = $t[$i] === 'A' ? 'B' : 'A';
	$all = $all && is_wp_error($open($changed, 1000));
}
check('ticket with any one character changed', $all);
check('nonsense is refused', is_wp_error($open('', 1)) && is_wp_error($open('a.b.c', 1)));
