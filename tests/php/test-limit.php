<?php
require_once AIO_DIR . 'includes/class-aio-limit.php';
$who = fn(string $ip, string $forwarded = '', string $real = '') => AIO_Limit::addresses(['REMOTE_ADDR' => $ip, 'HTTP_X_FORWARDED_FOR' => $forwarded, 'HTTP_X_REAL_IP' => $real]);
check('the address of the visitor', $who('8.8.8.8') === ['8.8.8.8']);
check('a visitor cannot make up another one', $who('8.8.8.8', '1.1.1.1', '1.1.1.1') === ['8.8.8.8']);
check('behind a web server on the same machine', $who('127.0.0.1', '6.6.6.6, 1.1.1.1') === ['1.1.1.1'] && $who('10.0.0.2', '', '1.1.1.1') === ['1.1.1.1']);
check('nothing usable', $who('127.0.0.1', 'nonsense') === ['127.0.0.1'] && $who('') === ['']);
check('one home with IPv6 counts once', $who('2a00:1:2:3::1') === $who('2a00:1:2:3:ffff::9') && $who('2a00:1:2:3::1') !== $who('2a00:1:2:4::1'));
check('a header that a visitor made up does not help', $who('127.0.0.1', '6.6.6.6', '1.1.1.1') === ['6.6.6.6', '1.1.1.1']);
check('IPv4 written as IPv6', $who('::ffff:8.8.8.8') === ['8.8.8.8'] && $who('::ffff:127.0.0.1', '::ffff:1.1.1.1') === ['1.1.1.1']);
