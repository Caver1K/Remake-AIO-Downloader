<?php
require_once AIO_DIR . 'includes/class-aio-url-guard.php';
$dns = ['ok.example' => ['93.184.216.34'], 'six.example' => ['2606:2800:220:1::1'], 'loop.example' => ['127.0.0.1'], 'ten.example' => ['10.0.0.1'],
	'home.example' => ['192.168.1.1'], 'meta.example' => ['169.254.169.254'], 'cgn.example' => ['100.64.0.1'], 'zero.example' => ['0.0.0.0'],
	'l6.example' => ['::1'], 'p6.example' => ['fd00::1'], 'mapped.example' => ['::ffff:127.0.0.1'], 'mixed.example' => ['93.184.216.34', '10.0.0.1'], 'none.example' => []];
$lookup = fn(string $host) => $dns[$host] ?? ['127.0.0.1'];
$guard = fn(string $url) => AIO_Url_Guard::check($url, $lookup);

check('public address', $guard('https://ok.example/a.zip') === ['host' => 'ok.example', 'port' => 443, 'ip' => '93.184.216.34']);
check('public IPv6 address', $guard('https://six.example/')['ip'] === '2606:2800:220:1::1');
foreach (['http://ok.example/', 'ftp://ok.example/', 'https://user:pw@ok.example/', 'https://ok.example:8443/', 'https:///x', 'nonsense', 'https://127.0.0.1/', 'https://[::1]/', 'https://2130706433/'] as $url) {
	check("refused: $url", is_wp_error($guard($url)));
}
foreach (['loop', 'ten', 'home', 'meta', 'cgn', 'zero', 'l6', 'p6', 'mapped', 'mixed', 'none'] as $name) {
	check("refused: $name.example", is_wp_error($guard("https://$name.example/")));
}
