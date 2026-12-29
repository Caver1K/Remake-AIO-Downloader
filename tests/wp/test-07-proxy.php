<?php
require_once __DIR__ . '/http.php';
/** Every ticket gets a cache place of its own, unless a test names one. */
$ticket = fn(string $path, string $filename = 'file.bin', ?string $key = null, int $newer = 0) => 'http://wordpress-test/?rest_route=/aio/v1/file&ticket='
	. AIO_Ticket::issue(['url' => "http://testhost:9000$path", 'filename' => $filename, 'version' => '', 'key' => $key ?? AIO_Cache::key(['test' => uniqid('', true)]), 'newer' => $newer, 'whole' => false, 'name' => 'Test', 'zip' => ''], time(), AIO_Ticket::key());
$get = fn(string $path, ...$more) => aio_get($ticket($path, ...$more));
$bytes = "\0" . substr(str_repeat('0123456789abcdef', 6400), 1);
$before = AIO_Settings::all();
AIO_Settings::set(['max_mb' => 2, 'proxy_slots' => 4]);

$r = $get('/file.bin');
check('bytes match', $r['status'] === 200 && $r['body'] === $bytes, [$r['status'], substr((string) $r['body'], 0, 200)]);
check('size is passed on', $r['headers']['content-length'] === (string) strlen($bytes));
check('CORS header is for this site only', $r['headers']['access-control-allow-origin'] === 'http://localhost:8081', $r['headers']);
check('never cached', str_contains($r['headers']['cache-control'], 'no-store'));
check('never shown as a page', $r['headers']['content-type'] === 'application/octet-stream' && $r['headers']['x-content-type-options'] === 'nosniff' && str_starts_with($r['headers']['content-disposition'], 'attachment'));
$r = $get('/hidden-page');
check('a page instead of a file is refused', $r['status'] === 502 && str_contains($r['json']['message'], 'web page'), $r);
$r = $get('/page', 'help.html');
check('a wanted page is still only a file', $r['status'] === 200 && $r['headers']['content-type'] === 'application/octet-stream', $r);
check('a program with a wrong type is still sent', $get('/wrong-type')['body'] === "MZ\0\0program");
$r = $get('/text.zip', 'text.zip');
check('a text instead of an archive is refused', $r['status'] === 502 && str_contains($r['json']['message'], 'not an archive'), $r);
check('half a zip is refused', str_contains($get('/half.zip', 'half.zip')['json']['message'] ?? '', 'damaged or incomplete'));
check('a text instead of a program is refused', str_contains($get('/text.exe', 'text.exe')['json']['message'] ?? '', 'a text instead of the file'));
check('an empty file is refused', str_contains($get('/empty')['json']['message'] ?? '', 'empty'));
check('a normal redirect is followed', $get('/moved')['body'] === $bytes);

$r = $get('/named', '');
check("the host's own file name is passed on", str_ends_with($r['headers']['content-disposition'], "filename*=UTF-8''Custom%20IOS.zip"), $r['headers']['content-disposition']);

$r = $get('/no-length.bin');
check('without a size from the host, ours is right', $r['body'] === $bytes && $r['headers']['content-length'] === (string) strlen($bytes));
$r = $get('/cut-off.bin');
check('a cut-off download is an error', $r['status'] === 502 && $r['json']['code'] === 'aio_upstream', [$r['status'], strlen($r['body'])]);

$r = $get('/to-local');
check('a redirect to a local address is refused', $r['status'] === 502 && $r['json']['code'] === 'aio_bad_address', $r['json']);
check('endless redirects', $get('/loop')['json']['code'] === 'aio_upstream');
$r = $get('/missing');
check('404 from the host', $r['status'] === 502 && $r['json']['code'] === 'aio_upstream' && $r['json']['data']['upstreamStatus'] === 404, $r['json']);
check('too big, size known', $get('/big')['json']['code'] === 'aio_too_big');
check('too big, size not known', $get('/big-no-length')['json']['code'] === 'aio_too_big');
$r = aio_get('http://wordpress-test/?rest_route=/aio/v1/file&ticket=made.up');
check('made-up ticket', $r['status'] === 403 && $r['json']['code'] === 'aio_ticket', $r['json']);
$r = aio_get('http://wordpress-test/?rest_route=/aio/v1/file&url=http://testhost:9000/file.bin');
check('an address instead of a ticket', $r['status'] >= 400 && $r['status'] < 500);

AIO_Settings::set(['proxy_slots' => 1]);
$multi = curl_multi_init();
$slow = curl_init($ticket('/slow.bin'));
curl_setopt($slow, CURLOPT_RETURNTRANSFER, true);
curl_multi_add_handle($multi, $slow);
$until = microtime(true) + 1.5;
do {
	curl_multi_exec($multi, $running);
	curl_multi_select($multi, 0.1);
} while (microtime(true) < $until);
$r = $get('/file.bin');
check('busy', $r['status'] === 503 && $r['headers']['retry-after'] === '5' && $r['json']['code'] === 'aio_busy', [$r['status'], $r['json']]);
do {
	curl_multi_exec($multi, $running);
	curl_multi_select($multi, 0.1);
} while ($running);
check('the running download is not disturbed', curl_multi_getcontent($slow) === '1234567890');
check('free again afterwards', $get('/file.bin')['status'] === 200);
AIO_Settings::set($before);

check('settings: limits', is_wp_error(AIO_Settings::set(['proxy_slots' => 0])) && is_wp_error(AIO_Settings::set(['max_mb' => 'x'])) && is_wp_error(AIO_Settings::set(['page_id' => 999999])));

check('settings: at most 50 at once', is_wp_error(AIO_Settings::set(['proxy_slots' => 51])) && AIO_Settings::DEFAULTS['proxy_slots'] === 2 && AIO_Settings::DEFAULTS['zip_wait'] === 60);
