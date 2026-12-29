<?php
require_once __DIR__ . '/http.php';
$admin = 1;
wp_set_current_user($admin);
foreach (AIO_Store::list() as $console) {
	AIO_Store::delete($console['slug']);
}
array_map('unlink', [...glob(AIO_Cache::dir() . '/*.json'), ...glob(AIO_Cache::dir() . '/*.bin')]);
$run = uniqid();
$rest = function (string $method, string $path, ?array $body = null, int $user = 0): array {
	wp_set_current_user($user);
	$request = new WP_REST_Request($method, "/aio/v1/$path");
	if ($body !== null) {
		$request->set_header('Content-Type', 'application/json');
		$request->set_body(json_encode($body));
	}
	$response = rest_do_request($request);
	return ['status' => $response->get_status(), 'data' => $response->get_data()];
};
$url = fn(string $path) => ['any' => ['type' => 'url', 'url' => "https://testhost$path", 'proxy' => true, 'fresh' => false, 'unpack' => false]];
$data = AIO_Schema::clean(['name' => 'Wii', 'sections' => [['id' => 's', 'name' => 'S']], 'items' => [
	['id' => 'plain', 'name' => 'Plain', 'section' => 's', 'sources' => $url("/counted?$run")],
	['id' => 'etag', 'name' => 'Etag', 'section' => 's', 'sources' => $url("/counted-etag?$run")],
	['id' => 'deaf', 'name' => 'Deaf', 'section' => 's', 'sources' => $url("/counted-deaf?$run")],
	['id' => 'blunt', 'name' => 'Blunt', 'section' => 's', 'sources' => $url("/counted-plain?$run")],
	['id' => 'date', 'name' => 'Date', 'section' => 's', 'sources' => $url("/counted-date?$run")],
	['id' => 'damaged', 'name' => 'Damaged', 'section' => 's', 'sources' => $url("/counted-damaged?$run")],
	['id' => 'git', 'name' => 'Git', 'section' => 's', 'sources' => ['any' => ['type' => 'github', 'repo' => 'a/b', 'asset' => 'x', 'prerelease' => false, 'unpack' => false]]],
	['id' => 'slow', 'name' => 'Slow', 'section' => 's', 'sources' => $url("/slow.bin?$run")],
	['id' => 'dead', 'name' => 'Dead', 'section' => 's', 'sources' => $url("/missing?$run")],
	['id' => 'direct', 'name' => 'Direct', 'section' => 's', 'sources' => ['any' => ['type' => 'osc', 'slug' => 'x', 'unpack' => true]]],
]]);
check('the test list is valid', !is_wp_error($data), $data);
AIO_Store::create('wii', $data, $admin);
AIO_Store::publish('wii', 1, $admin);
$editor = AIO_Users::create('cacher', 'correct horse battery', 'aio_editor', ['wii']);
$other = AIO_Users::create('stranger', 'correct horse battery', 'aio_editor', []);

$settings = AIO_Settings::all();
AIO_Settings::set(['zip_wait' => 0]);
$pass = fn() => $rest('POST', 'zip', ['console' => 'wii'])['data']['pass'];
$ask = fn(string $id, ?string $with = null) => $rest('POST', 'resolve', ['console' => 'wii', 'item' => $id, 'system' => 'windows', 'pass' => $with ?? $pass()])['data'];
$inside = fn(string $address) => str_replace('http://localhost:8081/', 'http://wordpress-test/', $address);
$load = fn(string $id) => aio_get($inside($ask($id)['downloadUrl']));
$seen = fn(string $path) => json_decode(aio_get('http://testhost:9000/count?of=' . rawurlencode("$path?$run"))['body'], true);
$older = function (float $hours) {
	foreach (glob(AIO_Cache::dir() . '/*.json') as $file) {
		$entry = json_decode(file_get_contents($file), true);
		$entry['time'] -= (int) ($hours * 3600 * 1000);
		file_put_contents($file, json_encode($entry));
	}
};
$files = fn() => count(glob(AIO_Cache::dir() . '/*.bin'));

// One copy for everyone
check('before the first download', $ask('plain')['cachedAge'] === null);
$r = $load('plain');
check('the first download fetches it', $r['status'] === 200 && $r['body'] === 'copy 1', $r);
$r = $load('plain');
check('the second one does not', $r['body'] === 'copy 1' && $r['headers']['content-length'] === '6' && $seen('/counted')['asked'] === 1, $seen('/counted'));
check('and the log can say so', is_int($ask('plain')['cachedAge']) && $ask('plain')['cachedAge'] < 60);
check('visitors still get no cached reply', str_contains($r['headers']['cache-control'], 'no-store'));

// Always the newest version
$minutes = fn(float $count) => $older($count / 60);
$minutes(4);
check('not asked again within 5 minutes', $load('plain')['body'] === 'copy 1');
$late = $inside($ask('plain')['downloadUrl']);
$minutes(2);
$two = [$inside($ask('plain')['downloadUrl']), $inside($ask('plain')['downloadUrl'])];
$count = $files();
check('a newer version is there minutes later', aio_get($two[0])['body'] === 'copy 2');
check('fetched only once, also for someone who asked at the same time', aio_get($two[1])['body'] === 'copy 2' && $seen('/counted')['asked'] === 2, $seen('/counted'));
check('a link from just before still works', aio_get($late)['body'] === 'copy 2');
check('the old copy is gone', $files() === $count, [$count, $files()]);

// Hosts that do not help
$load('blunt');
$minutes(4);
check('a host that cannot tell is not asked for the whole file all the time', $load('blunt')['body'] === 'copy 1' && $seen('/counted-plain')['asked'] === 1);
$minutes(2);
check('but after 5 minutes, like every other', $load('blunt')['body'] === 'copy 2');
foreach ([1, 2, 3] as $i) {
	$load('deaf');
	$minutes(6);
}
check('also a host that sends the same file every time', $seen('/counted-deaf')['asked'] === 3, $seen('/counted-deaf'));
$load('deaf');

// Not changed at the host
$load('etag');
$minutes(6);
$r = $load('etag');
check('not sent again if nothing changed', $r['body'] === 'copy 1' && $seen('/counted-etag') === ['asked' => 2, 'sent' => 1], $seen('/counted-etag'));
check('and then good for another 5 minutes', $ask('etag')['cachedAge'] < 60 && $load('etag')['body'] === 'copy 1' && $seen('/counted-etag')['asked'] === 2);

// A visitor who already has the newest file
$have = $ask('etag');
check('the page learns which file is the newest', strlen($have['hash']) === 64 && $load('etag')['headers']['x-aio-hash'] === $have['hash'], $have);
$r = aio_get($inside($have['downloadUrl']) . '&have=' . $have['hash']);
check('it is not sent a second time', $r['status'] === 204 && $r['body'] === '', $r);
check('an older one is replaced', aio_get($inside($have['downloadUrl']) . '&have=' . str_repeat('0', 64))['body'] === 'copy 1');

// One zip a minute
AIO_Settings::set(['zip_wait' => 60]);
$start = fn(string $address) => aio_post('http://wordpress-test/?rest_route=/aio/v1/zip', ['console' => 'wii'], more: ["X-Forwarded-For: $address"]);
$file = fn(array $started, string $address, string $id = 'etag') => aio_get($inside($ask($id, $started['json']['pass'])['downloadUrl']), more: ["X-Forwarded-For: $address"]);
$first = $start('8.8.8.8');
$again = $start('8.8.8.8');
check('a zip without a file from this site does not count', $first['status'] === 200 && $again['status'] === 200, [$first, $again]);
check('its first file starts the minute', $file($first, '8.8.8.8')['status'] === 200);
$third = $start('8.8.8.8');
check('one zip a minute', $third['status'] === 429 && $third['json']['code'] === 'aio_rate_limit', $third);
check('and it says when to try again', preg_match('/rate limited.*try again in \d+ seconds/', $third['json']['message']) && $third['json']['data']['seconds'] <= 60, $third['json']);
$count = $seen('/counted-deaf')['asked'];
$minutes(6);
$late = $file($again, '8.8.8.8', 'deaf');
check('passes collected before do not help', $late['status'] === 429 && $late['json']['code'] === 'aio_rate_limit' && $seen('/counted-deaf')['asked'] === $count, $late);
check('the zip that has started goes on', $file($first, '8.8.8.8', 'blunt')['status'] === 200);
check('others are not affected', $start('1.1.1.1')['status'] === 200);
check('editors can test as often as they like', $rest('POST', 'zip', ['console' => 'wii', 'draft' => true], $editor)['data'] === ['pass' => '']);
AIO_Settings::set(['zip_wait' => 1]);
sleep(2);
check('a moment later it works again', $start('8.8.8.8')['status'] === 200);
AIO_Settings::set(['zip_wait' => 0]);
check('a page from before an update says to reload', str_contains($rest('POST', 'resolve', ['console' => 'wii', 'item' => 'etag', 'system' => 'any'])['data']['message'], 'reload this page'));
check('nothing from this site without a pass', $rest('POST', 'resolve', ['console' => 'wii', 'item' => 'etag', 'system' => 'any'])['status'] === 403 && $rest('POST', 'resolve', ['console' => 'wii', 'item' => 'etag', 'system' => 'any', 'pass' => 'made.up'])['status'] === 403);
check('direct downloads need none', $rest('POST', 'resolve', ['console' => 'wii', 'item' => 'direct', 'system' => 'any'])['status'] === 200);
$first = $start('8.8.8.8');
$one = $inside($ask('etag', $first['json']['pass'])['downloadUrl']);
$two = $inside($ask('etag', $first['json']['pass'])['downloadUrl']);
$answers = array_map(fn($address) => aio_get($address)['status'], [$one, $one, $two, $two, $one]);
check('a file is sent three times for one zip, not more', $answers === [200, 200, 200, 429, 429], $answers);
$r = $rest('POST', 'admin/try', ['console' => 'wii', 'system' => 'any', 'lookup' => true, 'source' => ['type' => 'hbas', 'store' => 'switch', 'slug' => 'x', 'unpack' => true], 'viaProxy' => true], $editor);
check('the Homebrew App Store never goes through this site', $r['data']['proxied'] === false && str_starts_with($r['data']['downloadUrl'], 'https://switch.cdn.fortheusers.org/'), $r);
AIO_Settings::set(['zip_wait' => 60]);
$server = $_SERVER;
$tricks = array_map(function (string $made_up) use ($server) {
	$_SERVER = ['REMOTE_ADDR' => '127.0.0.1', 'HTTP_X_REAL_IP' => '9.9.9.9', 'HTTP_X_FORWARDED_FOR' => $made_up] + $server;
	return is_wp_error(AIO_Limit::count_file(bin2hex(random_bytes(12)), 'x')) ? 429 : 200;
}, ['1.2.3.4', '1.2.3.5', '1.2.3.6']);
// Three places for each visitor. Every request has its own connection to the database, and so do these.
$mine = $GLOBALS['wpdb'];
$places = [];
foreach (['7.7.7.7', '7.7.7.7', '7.7.7.7', '7.7.7.7', '6.6.6.6'] as $address) {
	$_SERVER = ['REMOTE_ADDR' => $address] + $server;
	$GLOBALS['wpdb'] = $open[] = new wpdb(DB_USER, DB_PASSWORD, DB_NAME, DB_HOST);
	$GLOBALS['wpdb']->set_prefix($mine->prefix);
	$places[] = AIO_Limit::take_place();
}
$GLOBALS['wpdb'] = $mine;
array_map(fn($connection) => $connection->close(), $open);
check('one visitor gets three places, others still get theirs', $places === [true, true, true, false, true], $places);
$_SERVER = $server;
check('a made-up header does not get around the limit', $tricks === [200, 429, 429], $tricks);
AIO_Settings::set(['zip_wait' => 0]);

// Damaged at the host: one try, not one for everybody who asks
$link = $inside($ask('damaged')['downloadUrl']);
$answers = array_map(fn($address) => aio_get($address)['status'], [$link, $link, $link, $inside($ask('damaged')['downloadUrl'])]);
check('a large failure is not fetched again and again', $answers === [502, 502, 502, 502] && $seen('/counted-damaged')['asked'] === 1, [$answers, $seen('/counted-damaged')]);

// Links that do not work are marked in the panel
$dead = fn() => (array) $rest('GET', 'admin/console/wii', null, $editor)['data']['dead'];
$ask('dead') && $load('dead');
check('a failed download is marked', array_keys($dead()) === ['damaged', 'dead'] && $dead()['dead'][0]['message'] === 'The host answered with error 404.' && $dead()['dead'][0]['time'] > time() - 60, $dead());
check('the list of consoles counts them', $rest('GET', 'admin/consoles', null, $editor)['data'][0]['dead'] === 2);
$try = fn(array $source) => $rest('POST', 'admin/try', ['console' => 'wii', 'system' => 'any', 'source' => $source], $editor)['data'];
$sources = array_column($data['items'], 'sources', 'id');
$rest('POST', 'admin/console/wii', ['rev' => AIO_Store::draft('wii')['rev'], 'data' => array_replace_recursive($data, ['items' => [8 => ['sources' => ['any' => ['url' => "https://testhost/file.bin?$run"]]]]])], $editor);
check('another link has no mark', array_keys($dead()) === ['damaged'], $dead());
$blocked = ['proxy' => false, 'url' => "https://testhost/file.bin?blocked$run"] + $sources['plain']['any'];
$try($blocked);
$draft = AIO_Store::draft('wii');
$draft['data']['items'][0]['sources']['any'] = $blocked;
$saved = $rest('POST', 'admin/console/wii', ['rev' => $draft['rev'], 'data' => $draft['data']], $editor)['data'];
check('a link visitors cannot use is marked too', str_contains(((array) $saved['dead'])['plain'][0]['message'] ?? '', 'refuses other websites'), $saved['dead']);
AIO_Links::note(AIO_Cache::key($sources['damaged']['any']), new WP_Error('aio_github_limit', 'x'));
check('a limit of GitHub says nothing about the link', $dead()['damaged'][0]['message'] !== 'x');
AIO_Links::note(AIO_Cache::key($sources['damaged']['any']), true);
check('the mark goes away once it works', array_keys($dead()) === ['plain'], $dead());
$rest('POST', 'admin/console/wii', ['rev' => AIO_Store::draft('wii')['rev'], 'data' => $data], $editor);

// The daily check
$links = AIO_Schema::clean(['name' => 'Links', 'sections' => [['id' => 's', 'name' => 'S']], 'items' => array_map(
	fn($id, $path, $on) => ['id' => $id, 'name' => $id, 'section' => 's', 'enabled' => $on, 'sources' => $url("$path?daily$run")],
	['good', 'gone', 'twin', 'off'], ['/counted', '/missing', '/missing', '/no-file'], [true, true, true, false])]);
AIO_Store::delete('wii');
AIO_Store::create('links', $links, $admin);
AIO_Store::publish('links', 1, $admin);
$links_now = fn() => $rest('GET', 'admin/console/links', null, $admin)['data'];
$queue = fn() => get_option('aio_check_queue');
wp_cache_flush();
check('checked every day', wp_next_scheduled('aio_check_links') !== false && $links_now()['checked'] === 0);
AIO_Links::start_check();
check('nothing is marked after one failure', (array) $links_now()['dead'] === [], $links_now()['dead']);
check('what failed gets a second chance later', count($queue()['now']) === 1 && $queue()['second'] && wp_next_scheduled('aio_check_more') > time() + 300 && $links_now()['checked'] === 0, $queue());
do_action('aio_check_more');
check('then it is finished', $queue() === false && !wp_next_scheduled('aio_check_more') && $links_now()['checked'] > time() - 60);
check('each link that is switched on was tried, once', array_keys((array) $links_now()['dead']) === ['gone', 'twin'], $links_now()['dead']);
update_option('aio_check_queue', ['now' => [$links['items'][0]['sources']['any']], 'again' => []], false);
AIO_Links::go_on(0);
check('what does not fit in goes on a minute later', count($queue()['now']) === 1 && wp_next_scheduled('aio_check_more') <= time() + 60);
do_action('aio_check_more');
update_option('aio_check_queue', ['now' => [$blocked], 'again' => []], false);
AIO_Links::note(AIO_Cache::key($blocked), true);
AIO_Links::go_on();
AIO_Links::go_on();
check('a link visitors cannot use is found as well', $queue() === false && str_contains(get_transient('aio_dead_' . AIO_Cache::key($blocked))['message'] ?? '', 'refuses other websites'));
$lost = array_map(fn($i) => ['url' => "https://testhost/missing?lost$i$run"] + $links['items'][0]['sources']['any'], [1, 2, 3]);
update_option('aio_check_queue', ['now' => $lost, 'again' => []], false);
AIO_Links::go_on();
check('if nothing at all works, it is this server and not the links', $queue() === false && array_filter($lost, fn($source) => get_transient('aio_dead_' . AIO_Cache::key($source))) === []);
AIO_Store::delete('links');
AIO_Store::create('wii', $data, $admin);
AIO_Store::publish('wii', 1, $admin);

// Google Drive
$load('date');
$minutes(6);
$before = AIO_Traffic::summary()['months'][0]['fetched'];
$r = $load('date');
check('the date shows that nothing changed, and the file is not fetched', $r['body'] === 'copy 1' && $seen('/counted-date')['asked'] === 2 && AIO_Traffic::summary()['months'][0]['fetched'] === $before, [$r, $before]);
check('and good for another 5 minutes', $ask('date')['cachedAge'] < 60);

// Hosts that replace a file in unusual ways
$put = fn(array $file) => aio_get('http://testhost:9000/date?' . http_build_query(['of' => "/dated?$run"] + $file, '', '&', PHP_QUERY_RFC3986));
$dated = AIO_Cache::key(['type' => 'url', 'url' => 'dated']);
$now = fn() => (int) (microtime(true) * 1000);
$get = fn() => AIO_Cache::get(['url' => "http://testhost:9000/dated?$run", 'filename' => 'x', 'version' => '', 'key' => $dated, 'newer' => $now() - 1, 'whole' => false, 'name' => 'Dated']);
$text = fn($entry) => is_wp_error($entry) ? $entry->get_error_message() : file_get_contents($entry['path']);
$tuesday = 'Tue, 02 Jan 2024 00:00:00 GMT';
$put(['date' => $tuesday, 'body' => 'one', 'etag' => '']);
check('the first time', $text($get()) === 'one', $text($get()));
$put(['date' => 'Mon, 01 Jan 2024 00:00:00 GMT', 'body' => 'back to an earlier file']);
check('another file with an older date', $text($get()) === 'back to an earlier file', $text($get()));
$put(['date' => $tuesday, 'body' => 'abc', 'etag' => '"1"']);
$get();
$put(['date' => $tuesday, 'body' => 'xyz', 'etag' => '"2"']);
check('the same date and size, but another mark', $text($get()) === 'xyz', $text($get()));
$put(['date' => 'Wed, 03 Jan 2024 00:00:00 GMT', 'body' => 'half of', 'etag' => '"3"', 'missing' => 10]);
check('there is a newer file, but it breaks off: never the old one', is_wp_error($get()), $text($get()));
check('and nobody else gets it either', is_wp_error($get()));
$file = AIO_Cache::dir() . "/$dated.json";
$wpdb->query("DELETE FROM $wpdb->options WHERE option_name LIKE '%transient%aio_failed_%'");
wp_cache_flush();
file_put_contents($file, json_encode(['time' => $now() + 3600_000] + json_decode(file_get_contents($file), true)));
check('a copy from the future is no reason to wait for it', !AIO_Cache::is_fresh(AIO_Cache::find($dated)));

// Archives that are packed differently
$packed = AIO_Schema::clean(['name' => 'Packed', 'sections' => [['id' => 's', 'name' => 'S']], 'items' => [
	['id' => 'moved', 'name' => 'Moved', 'section' => 's', 'sources' => $url("/file.bin?packed$run"), 'rules' => ['mode' => 'keep-except', 'patterns' => [], 'moves' => [['from' => 'a/', 'to' => 'b']]]],
	['id' => 'plain', 'name' => 'Plain', 'section' => 's', 'sources' => $url("/file.bin?plain$run")],
]]);
AIO_Store::create('packed', $packed, $admin);
AIO_Store::publish('packed', 1, $admin);
$tell = fn(string $item, ?string $with = null) => $rest('POST', 'repacked', ['console' => 'packed', 'item' => $item, 'system' => 'any', 'pass' => $with ?? $pass()]);
$marks = fn() => (array) $rest('GET', 'admin/console/packed', null, $admin)['data']['repacked'];
check('nobody said anything yet', $marks() === []);
check('only with a pass', $tell('moved', '')['status'] === 403 && $tell('moved', 'made.up')['status'] === 403 && $marks() === []);
check('a download without rules cannot be packed wrongly', $tell('plain')['status'] === 200 && $tell('nothing')['status'] === 404 && $marks() === []);
$tell('moved');
check('the panel marks the download', array_keys($marks()) === ['moved'] && $marks()['moved'] > time() - 60, $marks());
$overview = array_column($rest('GET', 'admin/consoles', null, $admin)['data'], null, 'slug')['packed'];
check('and counts it in the overview', $overview['repacked'] === 1 && $overview['dead'] === 0, $overview);
$packed['items'][0]['rules']['moves'][0]['from'] = 'c/';
$saved = $rest('POST', 'admin/console/packed', ['rev' => AIO_Store::draft('packed')['rev'], 'data' => $packed], $admin)['data'];
check('with other rules the mark is gone', (array) $saved['repacked'] === [], $saved);
check('saving says whether there is something to publish', $saved['unpublished'] === true);
$packed['items'][0]['rules']['moves'][0]['from'] = 'a/';
check('also if everything is as before', $rest('POST', 'admin/console/packed', ['rev' => $saved['rev'], 'data' => $packed], $admin)['data']['unpublished'] === false);
AIO_Store::delete('packed');

// Traffic
$traffic = AIO_Traffic::summary();
$row = array_column($traffic['downloads'], null, 'name')['Etag'];
check('traffic is counted per download', $row['sent'] === $row['files'] * 6 && $row['files'] >= 4 && $row['fetched'] === 6, $row);
check('and in total', $traffic['months'][0]['month'] === gmdate('Y-m') && $traffic['months'][0]['sent'] === array_sum(array_column($traffic['downloads'], 'sent')), $traffic['months']);
$wpdb->query("UPDATE {$wpdb->prefix}aio_traffic SET month = '2020-01' WHERE name = 'Deaf'");
AIO_Traffic::tidy();
check('old months are deleted', !in_array('2020-01', array_column(AIO_Traffic::summary()['months'], 'month'), true));
$tried = ['type' => 'url', 'url' => 'http://testhost:9000/file.bin?size', 'proxy' => true, 'fresh' => false, 'unpack' => false];
AIO_Links::try_out($tried, AIO_Rest::resolver());
check('a tried link says its size', (AIO_Links::sizes()[AIO_Cache::key($tried)] ?? 0) === 102400, AIO_Links::sizes());
$sizes = $rest('GET', 'console/wii')['data']['sizes'];
check('the page knows the sizes of stored files', $sizes->etag === ['any' => 6] && !isset($sizes->direct), $sizes);

// The host is down
aio_get('http://testhost:9000/break?of=' . rawurlencode("/counted-etag?$run"));
$older(1);
$r = $load('etag');
check('the newest known file is used for a while, and the page can say so', $r['status'] === 200 && $r['body'] === 'copy 1' && $r['headers']['x-aio-unsure'] >= 3600 && $r['headers']['x-aio-unsure'] < 4200, $r);
$key = AIO_Cache::key($data['items'][1]['sources']['any']);
$entry = AIO_Cache::find($key);
$newer = ['url' => 'http://testhost:9000/missing', 'filename' => 'x', 'version' => 'v2', 'key' => $key, 'newer' => $entry['time'], 'whole' => false, 'name' => 'Etag'];
check('never if a newer version is known', is_wp_error(AIO_Cache::get($newer)));
check('nor for an editor who wants a new copy', is_wp_error(AIO_Cache::get(['whole' => true, 'url' => $entry['url']] + $newer)));
$older(8);
check('and not after 8 hours', $load('etag')['status'] === 502);
aio_get('http://testhost:9000/repair?of=' . rawurlencode("/counted-etag?$run"));
$wpdb->query("DELETE FROM $wpdb->options WHERE option_name LIKE '%transient%aio_failed_%'");
wp_cache_flush();

// GitHub does not answer
$git = AIO_Cache::key($data['items'][6]['sources']['any']);
AIO_Cache::get(['url' => "http://testhost:9000/counted-etag?git$run", 'filename' => 'x', 'version' => 'v1', 'key' => $git, 'newer' => 0, 'whole' => false, 'name' => 'Git']);
$older(1);
add_filter('pre_http_request', $github = fn() => ['headers' => [], 'body' => '{}', 'response' => ['code' => 403, 'message' => ''], 'cookies' => [], 'filename' => null]);
$r = $ask('git');
check('a copy from an hour ago is used while GitHub refuses', ($r['unsure'] ?? null) === true && $r['cachedAge'] >= 3600 && $r['proxied'] === true, $r);
$older(8);
check('but not after 8 hours', ($ask('git')['code'] ?? '') === 'aio_github_limit', $ask('git'));
remove_filter('pre_http_request', $github);
$load('etag');


// Failures
$count = $files();
check('a failure is not kept', $load('dead')['status'] === 502 && $load('dead')['status'] === 502 && $files() === $count && !glob(AIO_Cache::dir() . '/*.part'));

// Two at once: the second waits, only one asks the host
$multi = curl_multi_init();
$first = curl_init($inside($ask('slow')['downloadUrl']));
curl_setopt($first, CURLOPT_RETURNTRANSFER, true);
curl_multi_add_handle($multi, $first);
$until = microtime(true) + 1.5;
do {
	curl_multi_exec($multi, $running);
	curl_multi_select($multi, 0.1);
} while (microtime(true) < $until);
check('while it is updated, others wait', $load('slow')['status'] === 503);
do {
	curl_multi_exec($multi, $running);
	curl_multi_select($multi, 0.1);
} while ($running);
check('then everyone has it', curl_multi_getcontent($first) === '1234567890' && $load('slow')['body'] === '1234567890');

// By hand
$path = 'admin/console/wii/cache';
foreach (['visitor' => [0, 401], 'another editor' => [$other, 403]] as $who => [$user, $status]) {
	check("$who cannot see or update it", $rest('GET', $path, null, $user)['status'] === $status && $rest('POST', $path, ['item' => 'plain', 'system' => 'any'], $user)['status'] === $status);
}
$list = array_column($rest('GET', $path, null, $editor)['data'], null, 'item');
check('the list has what goes through this site', array_keys($list) === ['plain', 'etag', 'deaf', 'blunt', 'date', 'damaged', 'git', 'slow', 'dead'], array_keys($list));
check('with size and age', $list['etag']['size'] === 6 && $list['etag']['age'] < 60 && $list['dead']['age'] === null, $list);
$asked = $seen('/counted')['asked'];
$r = $rest('POST', $path, ['item' => 'plain', 'system' => 'any'], $editor);
check('update by hand, whatever its age', $r['status'] === 200 && $r['data']['size'] === 6 && $seen('/counted')['asked'] === $asked + 1 && $load('plain')['body'] === 'copy 3', $r);
$r = $rest('POST', $path, ['item' => 'dead', 'system' => 'any'], $editor);
check('a failed update says why', $r['status'] === 502 && str_contains($r['data']['message'], '404'), $r);
check('an unknown download', $rest('POST', $path, ['item' => 'nope', 'system' => 'any'], $editor)['status'] === 404);
$asked = $seen('/counted')['asked'];
$r = $rest('POST', 'admin/try', ['console' => 'wii', 'system' => 'any', 'lookup' => true, 'source' => $data['items'][0]['sources']['any']], $editor)['data'];
check('"Choose files and folders" always gets the newest file', aio_get($inside($r['downloadUrl']))['body'] === 'copy 4' && $seen('/counted')['asked'] === $asked + 1);

// Damaged on the disk
$copies = $seen('/counted-etag')['sent'];
$entry = AIO_Cache::find(AIO_Cache::key($data['items'][1]['sources']['any']));
file_put_contents($entry['path'], 'co');
check('a damaged copy is fetched again', $load('etag')['body'] === 'copy ' . ($copies + 1), $seen('/counted-etag'));
$rest('POST', $path, ['item' => 'etag', 'system' => 'any'], $editor);
check('by hand always gets the whole file', $seen('/counted-etag')['sent'] === $copies + 2, $seen('/counted-etag'));

// Size
check('keeps room for the rest of the server', !AIO_Cache::has_room(900 * MB_IN_BYTES, 1000 * MB_IN_BYTES) && AIO_Cache::has_room(100 * MB_IN_BYTES, 1000 * MB_IN_BYTES) && AIO_Cache::has_room(1, false));
$sizes = fn() => array_sum(array_map('filesize', glob(AIO_Cache::dir() . '/*.bin')));
$keep = AIO_Cache::find(AIO_Cache::key($data['items'][1]['sources']['any']));
AIO_Cache::tidy($keep['size']);
check('over the limit, the oldest go first', $sizes() === $keep['size'] && AIO_Cache::find(AIO_Cache::key($data['items'][1]['sources']['any'])) !== null, [$sizes(), $files()]);
wp_cache_flush();
check('cleaned every day', wp_next_scheduled('aio_tidy') !== false);
$load('plain');
$unused = ['type' => 'url', 'url' => "https://testhost/counted?unused$run", 'proxy' => true, 'fresh' => false, 'unpack' => false];
aio_get($inside($rest('POST', 'admin/try', ['console' => 'wii', 'system' => 'any', 'lookup' => true, 'source' => $unused], $editor)['data']['downloadUrl']));
check('a tried file is stored', AIO_Cache::find(AIO_Cache::key($unused)) !== null);
$older(25);
AIO_Cache::tidy();
check('but only for a day if no console uses it', AIO_Cache::find(AIO_Cache::key($unused)) === null && AIO_Cache::find(AIO_Cache::key($data['items'][0]['sources']['any'])) !== null);
$boss = AIO_Users::create('cacheboss', 'correct horse battery', 'aio_admin', []);
check('the settings show the size', $rest('GET', 'admin/settings', null, $boss)['data']['cache_size'] === $sizes() && $sizes() > 0);
check('empty the cache', $rest('DELETE', 'admin/cache', null, $boss)['data']['cache_size'] === 0 && $files() === 0);
$load('plain');
$load('etag');

// Tidy
check('strangers cannot read the folder', is_file(AIO_Cache::dir() . '/.htaccess') && is_file(AIO_Cache::dir() . '/index.php'));
check('the same file is shared, whether unpacked or not', AIO_Cache::key(['type' => 'x', 'unpack' => true]) === AIO_Cache::key(['unpack' => false, 'type' => 'x']));
$older(31 * 24);
$rest('POST', $path, ['item' => 'plain', 'system' => 'any'], $editor);
check('copies nobody wanted for 30 days are deleted', $files() === 1 && count(glob(AIO_Cache::dir() . '/*.json')) === 1);
$dir = AIO_Cache::dir();
defined('WP_UNINSTALL_PLUGIN') || define('WP_UNINSTALL_PLUGIN', 'aio-downloader/aio-downloader.php');
include AIO_DIR . 'uninstall.php';
check('removing the plugin removes the copies', !file_exists($dir));
update_option('aio_settings', $settings, false);
