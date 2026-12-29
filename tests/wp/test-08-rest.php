<?php
require_once __DIR__ . '/../php/example.php';

/** Runs one request inside WordPress as a given user (0 = visitor). */
$call = function (string $method, string $path, $body = null, int $user = 0): array {
	wp_set_current_user($user);
	$parts = explode('?', $path, 2);
	$request = new WP_REST_Request($method, "/aio/v1/$parts[0]");
	parse_str($parts[1] ?? '', $query);
	$request->set_query_params($query);
	if ($body !== null) {
		$request->set_header('Content-Type', 'application/json');
		$request->set_body(json_encode($body));
	}
	$response = rest_do_request($request);
	return ['status' => $response->get_status(), 'data' => $response->get_data(), 'headers' => $response->get_headers()];
};
$status = fn(...$args) => $call(...$args)['status'];

$admin = 1;
wp_set_current_user($admin);
foreach (AIO_Store::list() as $console) {
	AIO_Store::delete($console['slug']);
}
$pass = 'correct horse battery';
$data = schema_example();
$item = $data['items'][0];
$data['items'][] = ['id' => 'off', 'name' => 'Off', 'enabled' => false] + $item;
$data['items'][] = ['id' => 'proxied', 'name' => 'Proxied', 'sources' => ['windows' => ['type' => 'url', 'url' => 'https://host.example/tool.exe', 'proxy' => true, 'fresh' => false, 'unpack' => false]]] + $item;
$data = AIO_Schema::clean($data);
foreach (['wii', '3ds'] as $slug) {
	AIO_Store::create($slug, $data, $admin);
}
AIO_Store::publish('wii', 1, $admin);
$editor = AIO_Users::create('eddie', $pass, 'aio_editor', ['wii']);
$other = AIO_Users::create('otto', $pass, 'aio_editor', ['3ds']);
$boss = AIO_Users::create('boss', $pass, 'aio_admin', []);
$subscriber = wp_insert_user(['user_login' => 'reader', 'user_pass' => $pass, 'role' => 'subscriber']);

// Who gets in where: visitor, subscriber, editor of another console, editor, AIO admin.
$table = [
	['GET', 'admin/consoles', [401, 403, 200, 200, 200]],
	['GET', 'admin/console/wii', [401, 403, 403, 200, 200]],
	['GET', 'admin/console/wii/changes', [401, 403, 403, 200, 200]],
	['GET', 'admin/console/wii/history', [401, 403, 403, 200, 200]],
	['GET', 'admin/users', [401, 403, 403, 403, 200]],
	['GET', 'admin/settings', [401, 403, 403, 403, 200]],
	['GET', 'admin/premade', [401, 403, 200, 200, 200]],
	['GET', 'console/wii?draft=1', [401, 403, 403, 200, 200]],
];
$denied = [
	['POST', 'admin/console/wii', ['rev' => 2, 'data' => $data]],
	['POST', 'admin/console/wii/publish', ['rev' => 2]],
	['POST', 'admin/console/wii/discard', []],
	['POST', 'admin/console/wii/restore', ['id' => 1]],
	['POST', 'admin/try', ['console' => 'wii', 'system' => 'any', 'source' => $item['sources']['any']]],
	['POST', 'resolve', ['console' => 'wii', 'item' => 'usbloader-gx', 'system' => 'windows', 'draft' => true]],
];
$denied[] = ['POST', 'zip', ['console' => 'wii', 'draft' => true]];
$denied[] = ['POST', 'resolve', ['slug' => '3ds', 'console' => 'wii', 'item' => 'usbloader-gx', 'system' => 'windows', 'draft' => true]];
$denied[] = ['POST', 'admin/try', ['slug' => '3ds', 'console' => 'wii', 'system' => 'any', 'source' => $item['sources']['any']]];
$people = [0, $subscriber, $other, $editor, $boss];
foreach ($table as [$method, $path, $expected]) {
	$got = array_map(fn($user) => $status($method, $path, null, $user), $people);
	check("$method $path", $got === $expected, $got);
}
foreach ($denied as [$method, $path, $body]) {
	$got = array_map(fn($user) => $status($method, $path, $body, $user), [0, $subscriber, $other]);
	check("$method $path is refused", $got === [401, 403, 403], $got);
}
foreach ([['POST', 'admin/consoles', ['slug' => 'x', 'name' => 'X']], ['DELETE', 'admin/console/wii', null], ['POST', 'admin/users', ['username' => 'new']], ['POST', "admin/users/$boss", ['password' => 'taken over by me']],
	['DELETE', "admin/users/$boss", null], ['POST', 'admin/settings', ['max_mb' => 1]]] as [$method, $path, $body]) {
	check("$method $path is refused for an editor", $status($method, $path, $body, $editor) === 403);
}

// Over HTTP, a login cookie without the nonce counts as a visitor.
$cookie = LOGGED_IN_COOKIE . '=' . rawurlencode(wp_generate_auth_cookie($boss, time() + 600, 'logged_in'));
$http = function (string $extra = '') use ($cookie) {
	$c = curl_init('http://wordpress-test/?rest_route=/aio/v1/admin/settings' . $extra);
	curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_POST => true, CURLOPT_POSTFIELDS => '{"max_mb": 7}', CURLOPT_HTTPHEADER => ["Cookie: $cookie", 'Content-Type: application/json']]);
	curl_exec($c);
	return curl_getinfo($c, CURLINFO_RESPONSE_CODE);
};
check('a change without a nonce is refused', $http() === 401, $http());

// Visitors
require_once __DIR__ . '/http.php';
check('other websites cannot use the routes from a browser', aio_get('http://wordpress-test/?rest_route=/aio/v1/consoles')['headers']['access-control-allow-origin'] === 'http://localhost:8081');
$list = $call('GET', 'consoles')['data']['consoles'];
check('visitors see published consoles only', array_column($list, 'slug') === ['wii'], $list);
$public = $call('GET', 'console/wii');
check('switched-off downloads are hidden', array_column($public['data']['data']['items'], 'id') === ['usbloader-gx', 'proxied']);
check('never cached', $public['headers']['Cache-Control'] === 'no-store, max-age=0', $public['headers']);
check('an unpublished console is hidden', $status('GET', 'console/3ds') === 404);
AIO_Settings::set(['zip_wait' => 0]);
$zip_pass = fn() => $call('POST', 'zip', ['console' => 'wii'])['data']['pass'];
$ask = fn(string $id, array $more = [], int $user = 0) => $call('POST', 'resolve', ['console' => 'wii', 'item' => $id, 'system' => 'windows', 'pass' => $zip_pass()] + $more, $user);
$r = $ask('usbloader-gx');
check('a direct download', $r['status'] === 200 && $r['data']['proxied'] === false && $r['data']['downloadUrl'] === $r['data']['address'] && str_contains($r['data']['address'], '?t='), $r['data']);
$r = $ask('usbloader-gx', ['viaProxy' => true]);
check('never through this site, whatever is asked', $r['data']['proxied'] === false && !str_contains($r['data']['downloadUrl'], '/aio/v1/file'), $r['data']);
$r = $ask('proxied')['data'];
check('a download that needs the proxy', $r['proxied'] === true && $r['address'] === 'https://host.example/tool.exe' && $r['filename'] === 'tool.exe');
check('no file for another system', $call('POST', 'resolve', ['console' => 'wii', 'item' => 'proxied', 'system' => 'mac', 'pass' => $zip_pass()])['status'] === 404);
check('switched-off downloads cannot be fetched', $ask('off')['status'] === 404 && $ask('gone')['status'] === 404);
check('an editor can fetch from the draft', $ask('usbloader-gx', ['draft' => true], $editor)['status'] === 200);

// Editing
$r = $call('GET', 'admin/console/wii', null, $editor)['data'];
check('the panel gets the draft', $r['rev'] === 2 && count($r['data']['items']) === 3, $r['rev']);
$bad = $r['data'];
$bad['items'][0]['folder'] = '../up';
$answer = $call('POST', 'admin/console/wii', ['rev' => 2, 'data' => $bad], $editor);
check('bad data names the field', $answer['status'] === 400 && $answer['data']['data']['field'] === 'items.0.folder', $answer['data']);
$r['data']['name'] = 'Wii (new)';
$saved = $call('POST', 'admin/console/wii', ['rev' => 2, 'data' => $r['data']], $editor);
check('save', $saved['status'] === 200 && $saved['data']['rev'] === 3, $saved);
check('save again with the old number', $status('POST', 'admin/console/wii', ['rev' => 2, 'data' => $r['data']], $boss) === 409);
$c = $call('GET', 'admin/console/wii/changes', null, $editor)['data'];
check('changes', $c['settings'] === true && $c['changed'] === []);
check('discard needs the current number', $status('POST', 'admin/console/wii/discard', ['rev' => 2], $boss) === 409 && $call('GET', 'admin/console/wii', null, $editor)['data']['rev'] === 3);
check('publish', $call('POST', 'admin/console/wii/publish', ['rev' => 3], $editor)['data']['rev'] === 4);
check('visitors see it', $call('GET', 'consoles')['data']['consoles'][0]['name'] === 'Wii (new)');
$history = $call('GET', 'admin/console/wii/history', null, $editor)['data'];
check('restore', $status('POST', 'admin/console/wii/restore', ['id' => $history[1]['id']], $editor) === 200 && $call('GET', 'consoles')['data']['consoles'][0]['name'] === 'Wii');
check('an editor lists only their consoles', array_column($call('GET', 'admin/consoles', null, $editor)['data'], 'slug') === ['wii']);

// Trying out a source
AIO_Settings::set(['max_mb' => 500]);
$try = fn(array $source) => $call('POST', 'admin/try', ['console' => 'wii', 'system' => 'any', 'source' => $source + ['unpack' => true]], $editor)['data'];
$r = $try(['type' => 'url', 'url' => 'https://127.0.0.1/x']);
check('trying a local address', $r['ok'] === false && $r['message'] !== '', $r);
$r = $try(['type' => 'url', 'url' => 'https://testhost/named', 'proxy' => false]);
check('trying gives name, size and CORS', $r['ok'] === true && $r['filename'] === 'Custom IOS.zip' && $r['size'] === 22 && $r['cors'] === true && $r['status'] === 200 && $r['downloadUrl'] !== '', $r);
$r = $try(['type' => 'url', 'url' => 'https://testhost/missing']);
check('trying a dead link', $r['ok'] === false && $r['status'] === 404, $r);
$r = $try(['type' => 'url', 'url' => 'https://testhost/page']);
check('trying a page', $r['ok'] === false && str_contains($r['message'], 'web page'), $r);
$r = $try(['type' => 'url', 'url' => 'https://testhost/hidden-page']);
check('trying a page without the usual start', $r['ok'] === false && str_contains($r['message'], 'web page'), $r);
$r = $try(['type' => 'url', 'url' => 'https://testhost/file.bin']);
check('without a CORS header', $r['ok'] === true && $r['cors'] === false && $r['size'] === 102400, $r);
$r = $try(['type' => 'url', 'url' => 'https://testhost/no-other-sites']);
check('a host that refuses other websites needs the proxy', $r['ok'] === true && $r['cors'] === false && $r['proxied'] === true, $r);

// AIO admin
$new = $call('POST', 'admin/consoles', ['name' => 'Wii U', 'slug' => 'wii-u'], $boss);
check('add a console', $new['status'] === 200 && AIO_Store::draft('wii-u')['data']['sections'] !== [], $new);
check('delete a console', $status('DELETE', 'admin/console/wii-u', null, $boss) === 200 && AIO_Store::draft('wii-u') === null);
$u = $call('POST', 'admin/users', ['username' => 'newbie', 'password' => $pass, 'role' => 'aio_editor', 'consoles' => ['wii']], $boss);
check('add a user', $u['status'] === 200 && is_int($u['data']['id']), $u);
check('change a user', $status('POST', "admin/users/{$u['data']['id']}", ['username' => 'novice'], $boss) === 200 && get_userdata($u['data']['id'])->user_login === 'novice');
check('a WordPress account through the route', $status('POST', 'admin/users/1', ['password' => 'taken over by boss'], $boss) === 403);
check('delete a user', $status('DELETE', "admin/users/{$u['data']['id']}", null, $boss) === 200);
$call('POST', 'admin/settings', ['add_tokens' => ['ghp_secret']], $boss);
$s = $call('GET', 'admin/settings', null, $boss)['data'];
check('the token is never shown', count($s['github']) === 1 && $s['github'][0]['end'] === 'cret' && !str_contains(json_encode($s), 'ghp_secret'), $s);

// Import
$premade = $call('GET', 'admin/premade', null, $editor)['data'];
check('the premade lists', array_column($premade['consoles'], 'slug') === ['wii', 'wii-u', 'vwii'] && $premade['consoles'][2]['data']['name'] === 'vWii');
$before = AIO_Store::live('wii');
$wii = AIO_Store::draft('wii');
$two = AIO_Store::draft('3ds');
$import = fn(array $consoles, int $user) => $call('POST', 'admin/import', ['consoles' => $consoles], $user);
$to_wii = fn(string $name, array $more = []) => $more + ['slug' => 'wii', 'rev' => $wii['rev'], 'data' => ['name' => $name] + $wii['data']];
$new = fn(string $slug) => ['slug' => $slug, 'data' => $premade['consoles'][1]['data']];
$name = fn(string $slug) => AIO_Store::draft($slug)['data']['name'] ?? null;

check('visitors cannot import', $status('POST', 'admin/import', ['consoles' => [$to_wii('X')]]) === 401);
check('an editor cannot import into another console', $import([['slug' => '3ds', 'rev' => $two['rev'], 'data' => $two['data']]], $editor)['status'] === 403);
check('nor make a new one', $import([$new('wii-u')], $editor)['status'] === 403 && $name('wii-u') === null);
check('nor hide it behind a real rev', $import([$new('wii-u') + ['rev' => 1]], $editor)['status'] === 403);
check('one of them is not allowed, so nothing is imported', $import([$to_wii('Half'), ['slug' => '3ds', 'rev' => $two['rev'], 'data' => $two['data']]], $editor)['status'] === 403 && $name('wii') === $wii['data']['name']);
$bad = $new('wii-u');
$bad['data']['items'][0]['folder'] = '../x';
$r = $import([$to_wii('Half'), $bad], $boss);
check('a bad download is named, and nothing is imported', $r['status'] === 400 && str_starts_with($r['data']['message'], 'Aroma: ') && $name('wii') === $wii['data']['name'] && $name('wii-u') === null, $r);
$r = $import([$new('wii-u'), $to_wii('Old', ['rev' => $wii['rev'] - 1])], $boss);
check('someone changed it in the meantime', $r['status'] === 409 && $name('wii-u') === null, $r);
check('a new one never replaces another', $import([['slug' => 'wii', 'data' => $wii['data']]], $boss)['status'] === 409 && $name('wii') === $wii['data']['name']);
foreach ([null, 'x', [], ['x'], [['slug' => 'W i', 'data' => []]], [['slug' => ['wii'], 'data' => []]], [$new('wii-u'), $new('wii-u')]] as $i => $nonsense) {
	check("nonsense $i imports nothing", $status('POST', 'admin/import', ['consoles' => $nonsense], $boss) === 400 && $name('wii-u') === null);
}
check('nor does data that is none', $import([['slug' => 'wii-u', 'data' => 'x']], $boss)['status'] === 400);
$r = $import([$to_wii('By eddie')], $editor);
check('an editor imports into their console, as a draft', $r['status'] === 200 && $name('wii') === 'By eddie' && AIO_Store::live('wii') === $before, $r);
$r = $import([$new('wii-u'), ['slug' => 'vwii', 'data' => $premade['consoles'][2]['data']]], $boss);
check('new consoles are not live', $r['data']['imported'] === ['wii-u', 'vwii'] && AIO_Store::live('wii-u') === null && AIO_Store::draft('vwii')['data'] === $premade['consoles'][2]['data'], $r);
AIO_Store::delete('wii-u');
AIO_Store::delete('vwii');

wp_set_current_user($admin);
foreach ([$editor, $other, $boss] as $id) {
	AIO_Users::delete($id);
}
wp_delete_user($subscriber);
foreach (['wii', '3ds'] as $slug) {
	AIO_Store::delete($slug);
}
AIO_Settings::set(['remove_token' => $s['github'][0]['id']]);

$editor = AIO_Users::create('last-editor', $pass, 'aio_editor', ['wii']);
$boss = AIO_Users::create('last-boss', $pass, 'aio_admin', []);
check('only AIO admins empty the cache', $status('DELETE', 'admin/cache', null, $editor) === 403 && $status('DELETE', 'admin/cache') === 401);
$call('GET', 'consoles');
check('caching plugins are told to keep out', defined('DONOTCACHEPAGE'));

check('a console can be named like on the page', str_contains(do_shortcode('[aio_downloader console="Wii U"]'), '&quot;console&quot;:&quot;wii-u&quot;'));

// GitHub is not asked for every visitor
$asked = 0;
$reply = 200;
$github = function ($pre, $args, $url) use (&$asked, &$reply) {
	if (!str_contains($url, 'api.github.com')) {
		return $pre;
	}
	$asked++;
	return ['response' => ['code' => $reply, 'message' => ''], 'headers' => [], 'cookies' => [], 'filename' => null, 'body' => json_encode(['tag_name' => 'v1', 'draft' => false, 'assets' => [
		['name' => 'tool.exe', 'size' => 5, 'browser_download_url' => 'https://github.com/a/b/releases/download/v1/tool.exe'],
	]])];
};
add_filter('pre_http_request', $github, 10, 3);
$repo = fn(string $name) => ['type' => 'github', 'repo' => $name, 'asset' => 'tool.exe', 'prerelease' => false, 'unpack' => false];
$gh = ['id' => 'gh', 'name' => 'Gh', 'sources' => ['any' => $repo('me/r' . uniqid())]] + $item;
$bad = ['id' => 'bad', 'name' => 'Bad', 'sources' => ['any' => $repo('me/x' . uniqid())]] + $item;
AIO_Store::create('hub', AIO_Schema::clean(['items' => [$gh, $bad]] + $data), $admin);
AIO_Store::publish('hub', 1, $admin);
$hub = fn(string $id) => $call('POST', 'resolve', ['console' => 'hub', 'item' => $id, 'system' => 'windows', 'pass' => $zip_pass()]);
$first = $hub('gh');
check('GitHub is asked once for many visitors', $first['data']['version'] === 'v1' && $hub('gh')['data']['version'] === 'v1' && $hub('gh')['status'] === 200 && $asked === 1, [$asked, $first]);
$reply = 403;
check('a refusal is remembered for a moment too', $hub('bad')['status'] === 502 && $hub('bad')['status'] === 502 && $asked === 2, $asked);
$call('POST', 'admin/console/hub/cache', ['item' => 'gh', 'system' => 'any'], $boss);
check('an update by hand asks again', $asked === 3, $asked);
remove_filter('pre_http_request', $github, 10);
AIO_Store::delete('hub');
