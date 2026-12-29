<?php
/** Another homebrew store whose list and files go through this site. */
require_once __DIR__ . '/http.php';
$admin = 1;
wp_set_current_user($admin);
$run = uniqid();
$rest = function (string $method, string $path, ?array $body = null, int $user = 0, array $query = []): array {
	wp_set_current_user($user);
	$request = new WP_REST_Request($method, "/aio/v1/$path");
	$request->set_query_params($query);
	if ($body !== null) {
		$request->set_header('Content-Type', 'application/json');
		$request->set_body(json_encode($body));
	}
	$response = rest_do_request($request);
	return ['status' => $response->get_status(), 'data' => $response->get_data()];
};
$settings = AIO_Settings::all();
AIO_Settings::set(['zip_wait' => 0]);
$make = function (string $slug, array $more) use ($admin) {
	AIO_Store::delete($slug);
	$data = AIO_Schema::clean($more + ['name' => 'Store', 'sections' => [['id' => 's', 'name' => 'S']]]);
	check("$slug is valid", !is_wp_error($data), $data);
	AIO_Store::create($slug, $data, $admin);
	AIO_Store::publish($slug, 1, $admin);
};
$store = "https://testhost/store?$run";
$make('via', ['shopUrl' => $store, 'shopProxy' => true]);
$make('straight', ['shopUrl' => $store]);
$make('switched-off', ['shopUrl' => $store, 'shopProxy' => true, 'shopBrowser' => false]);
$make('hidden', ['shopUrl' => $store, 'shopProxy' => true, 'visible' => false]);
$make('nowhere', ['shopUrl' => 'https://testhost/file.bin', 'shopProxy' => true]);
$make('gone', ['shopUrl' => 'https://testhost/missing', 'shopProxy' => true]);
$editor = AIO_Users::create('storekeeper', 'correct horse battery', 'aio_editor', ['via', 'hidden']);

// The list
$r = $rest('GET', 'shop/via');
$apps = array_column($r['data'], null, 'slug');
check('the list comes through this site, without entries nobody could download', $r['status'] === 200 && array_keys($apps) === ['mine', 'counted', 'local'], $r);
check('only with what the page needs', $apps['mine'] === ['slug' => 'mine', 'name' => 'App mine', 'version' => '7', 'author' => 'Someone', 'category' => 'games', 'downloads' => 0,
	'description' => ['short' => 'About mine'], 'flags' => [], 'supported_platforms' => ['wii'],
	'assets' => ['icon' => ['url' => 'https://testhost/icon.png'], 'archive' => ['url' => 'https://testhost/store-app.zip', 'size' => 138, 'hash' => 'x']]], $apps['mine']);
foreach (['straight', 'switched-off', 'hidden', 'none'] as $slug) {
	check("no list for \"$slug\"", $rest('GET', "shop/$slug")['status'] === 404);
}
check('editors see the one of their draft', $rest('GET', 'shop/hidden', null, $editor, ['draft' => 1])['status'] === 200 && $rest('GET', 'shop/hidden', null, 0, ['draft' => 1])['status'] === 401);
$r = $rest('GET', 'shop/nowhere');
check('something else than a list', $r['status'] === 502 && str_contains($r['data']['message'], 'no app list in the format'), $r);
check('a store that is gone', $rest('GET', 'shop/gone')['status'] === 502);
$web = 'http://wordpress-test/?rest_route=/aio/v1/shop/via';
$first = aio_get($web);
check('a browser keeps it, but always asks', $first['status'] === 200 && str_contains($first['headers']['cache-control'], 'no-cache') && !str_contains($first['headers']['cache-control'], 'no-store') && ($first['headers']['etag'] ?? '') !== '', $first['headers']);
$again = aio_get($web, more: ['If-None-Match: W/' . $first['headers']['etag']]);
check('and gets it only once', $again['status'] === 304 && $again['body'] === '', $again);
check('a new version of the plugin sends it again', str_contains($first['headers']['etag'], AIO_VERSION));
check('other websites cannot read it', $first['headers']['access-control-allow-origin'] !== 'https://evil.example');

// The files
$pass = fn() => $rest('POST', 'zip', ['console' => 'via'])['data']['pass'];
$ask = fn(string $item, string $console = 'via', ?string $with = null) => $rest('POST', 'resolve', ['console' => $console, 'item' => $item, 'system' => 'any', 'pass' => $with ?? $pass()]);
$inside = fn(string $address) => str_replace('http://localhost:8081/', 'http://wordpress-test/', $address);
$r = $ask('osc:mine');
check('an app of the store comes through this site', $r['status'] === 200 && $r['data']['proxied'] === true && $r['data']['filename'] === 'store-app.zip' && $r['data']['address'] === 'https://testhost/store-app.zip', $r);
$file = aio_get($inside($r['data']['downloadUrl']));
check('and arrives', $file['status'] === 200 && str_starts_with($file['body'], "PK\x03\x04") && strlen($file['body']) === 138, [$file['status'], strlen($file['body'])]);
check('the second time it is stored here', is_int($ask('osc:mine')['data']['cachedAge']));
check('not without a pass', $ask('osc:mine', with: '')['status'] === 403 && $ask('osc:mine', with: 'made.up')['status'] === 403);
check('only what is in the list of the store', $ask('osc:other')['status'] === 404 && $ask('osc:plain')['status'] === 404 && $ask('osc:https://testhost/file.bin')['status'] === 404);
check('only if the console sends its store through this site', $ask('osc:mine', 'straight')['status'] === 404 && $ask('osc:mine', 'switched-off')['status'] === 404);
$r = $ask('osc:local');
check('a list cannot make this server ask its own network', aio_get($inside($r['data']['downloadUrl']))['status'] === 502, $r);
$seen = fn() => json_decode(aio_get('http://testhost:9000/count?of=' . rawurlencode("/counted-etag?$run"))['body'], true);
aio_get($inside($ask('osc:counted')['data']['downloadUrl']));
aio_get($inside($ask('osc:counted')['data']['downloadUrl']));
check('one copy for everyone', $seen() === ['asked' => 1, 'sent' => 1], $seen());
foreach (glob(AIO_Cache::dir() . '/*.json') as $path) {
	$entry = json_decode(file_get_contents($path), true);
	$entry['time'] -= 6 * 60 * 1000;
	file_put_contents($path, json_encode($entry));
}
aio_get($inside($ask('osc:counted')['data']['downloadUrl']));
check('after 5 minutes the host is asked for a newer one', $seen() === ['asked' => 2, 'sent' => 1], $seen());

// Trying a store in the panel
$try = fn(string $url, int $user) => $rest('POST', 'admin/shop', ['url' => $url], $user);
check('the panel can try a store', $try($store, $editor) === ['status' => 200, 'data' => ['apps' => 3]], $try($store, $editor));
check('and hears why it does not work', $try('https://testhost/page', $editor)['status'] === 502 && $try('http://testhost/store', $editor)['status'] === 400);
check('visitors cannot', $try($store, 0)['status'] === 401);

foreach (['via', 'straight', 'switched-off', 'hidden', 'nowhere', 'gone'] as $slug) {
	AIO_Store::delete($slug);
}
wp_set_current_user($admin);
wp_delete_user($editor);
update_option('aio_settings', $settings, false);
