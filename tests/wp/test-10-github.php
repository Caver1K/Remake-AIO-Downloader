<?php
// Asking GitHub as little as possible, and updates of the plugin itself. GitHub is made up here.
$admin = get_users(['role' => 'administrator'])[0]->ID;
wp_set_current_user($admin);
$hub = (object) ['asked' => [], 'tag' => 'v1', 'status' => 200, 'headers' => [], 'notes' => '', 'files' => ['tool.exe'], 'path' => 'https://github.com/a/b/releases/download/'];
$fake = function ($pre, $args, $url) use ($hub) {
	if (!str_contains($url, 'api.github.com')) {
		return $pre;
	}
	$hub->asked[] = ['url' => $url, 'have' => $args['headers']['If-None-Match'] ?? null, 'token' => $args['headers']['Authorization'] ?? null];
	$status = is_callable($hub->status) ? ($hub->status)($args['headers']) : $hub->status;
	$tag = "W/\"$hub->tag" . ($hub->notes === '' ? '' : md5($hub->notes)) . '"';
	if ($status === 200 && ($args['headers']['If-None-Match'] ?? null) === $tag) {
		$status = 304;
	}
	return ['response' => ['code' => $status, 'message' => ''], 'headers' => ['etag' => $tag] + $hub->headers, 'cookies' => [], 'filename' => null, 'body' => $status !== 200 ? '' : json_encode([
		'tag_name' => $hub->tag, 'draft' => false, 'body' => $hub->notes,
		'assets' => array_map(fn($name) => ['name' => $name, 'size' => 5, 'browser_download_url' => "$hub->path$hub->tag/$name"], $hub->files),
	])];
};
add_filter('pre_http_request', $fake, 10, 3);
/** What an expired memory looks like. Nothing in the tests waits for 5 minutes. */
$later = function (string $what = 'now') {
	global $wpdb;
	foreach ($wpdb->get_col($wpdb->prepare("SELECT option_name FROM $wpdb->options WHERE option_name LIKE %s", $wpdb->esc_like("_transient_aio_gh_{$what}_") . '%')) as $name) {
		delete_transient(substr($name, strlen('_transient_')));
	}
};
$ask = fn(string $repo, bool $by_hand = false) => AIO_Rest::resolver($by_hand)->release($repo, false);
$last = fn() => end($hub->asked);
$count = fn() => count($hub->asked);
$fresh = fn() => 'me/r' . uniqid();
/** Exactly these are saved. */
$tokens = function (string ...$new) {
	foreach (AIO_Github::left() as ['id' => $id]) {
		AIO_Settings::set(['remove_token' => $id]);
	}
	AIO_Settings::set(['add_tokens' => $new]);
};
$left = fn(int $n = 0) => AIO_Github::left()[$n];
$tokens('one' . uniqid());

$repo = $fresh();
check('the first time, everything is fetched', $ask($repo)['version'] === 'v1' && $last()['have'] === null && $count() === 1);
$ask($repo);
check('remembered for 5 minutes', $count() === 1);
$later();
$same = $ask($repo);
check('then GitHub is only asked if something is new', $same['version'] === 'v1' && $same['assets'][0]['name'] === 'tool.exe' && $last()['have'] === 'W/"v1"' && $count() === 2, [$same, $last()]);
$ask($repo);
check('and "nothing new" is remembered too', $count() === 2);
check('by hand it asks at once', $ask($repo, true)['version'] === 'v1' && $count() === 3 && $last()['have'] === 'W/"v1"');
$hub->tag = 'v2';
check('a new release is found', $ask($repo, true)['version'] === 'v2' && $ask($repo)['version'] === 'v2');
$later();
check('and is what counts from then on', $ask($repo)['version'] === 'v2' && $last()['have'] === 'W/"v2"');
$hub->status = 500;
$later();
check('GitHub is down', $ask($repo)->get_error_code() === 'aio_github_down');
$hub->status = 200;
$later();
check('and works again', $ask($repo)['version'] === 'v2' && $last()['have'] === 'W/"v2"');
$tokens('two' . uniqid());
check('another token starts from the beginning', $ask($repo)['version'] === 'v2' && $last()['have'] === null);
$hub->status = 304;
check('"nothing new" without anything to compare is no answer', is_wp_error($ask($fresh())));

// The limit
$hub->status = 200;
$hub->headers = ['x-ratelimit-limit' => '5000', 'x-ratelimit-remaining' => '4990', 'x-ratelimit-reset' => (string) (time() + 1200)];
$ask($fresh());
check('how many lookups are left', $left()['limit'] === 5000 && $left()['remaining'] === 4990 && abs($left()['reset'] - time() - 1200) < 5 && $left()['paused'] === 0, $left());
$hub->status = 403;
$hub->headers = ['x-ratelimit-limit' => '5000', 'x-ratelimit-remaining' => '0', 'x-ratelimit-reset' => (string) (time() + 1200)];
$before = $count();
check('the limit is reached, also without a token', $ask($fresh())->get_error_code() === 'aio_github_limit' && $count() === $before + 2 && $last()['token'] === null);
$hub->status = 200;
check('then nothing is asked until GitHub allows it', $ask($fresh())->get_error_code() === 'aio_github_limit' && $ask($fresh(), true)->get_error_code() === 'aio_github_limit' && $count() === $before + 2);
check('and the settings say until when', abs($left()['paused'] - time() - 1200) < 5, $left());
check('what is remembered can still be used', $ask($repo)['version'] === 'v2');
$later('pause');
$hub->headers = [];
check('afterwards it goes on', $ask($fresh())['version'] === 'v2');

$hub->status = 429;
foreach ([[['retry-after' => '90'], 90], [['retry-after' => '99999'], HOUR_IN_SECONDS], [['x-ratelimit-remaining' => '0', 'x-ratelimit-reset' => (string) (time() - 50)], 60]] as [$headers, $seconds]) {
	$hub->headers = $headers;
	$ask($fresh());
	check("a pause of $seconds seconds", abs($left()['paused'] - time() - $seconds) < 5, $left());
	$later('pause');
}
$hub->status = 403;
$hub->headers = [];
$ask($fresh());
check('a refusal for one repository does not stop the others', $left()['paused'] === 0);
$hub->headers = ['retry-after' => '600'];
$ask($fresh());
$tokens('three' . uniqid());
$hub->headers = [];
$hub->status = 200;
check('another token works at once', !is_wp_error($ask($fresh())));

// Several tokens
$before = 0;
$by = function () use (&$before, $hub) { // Which token each request had since $before.
	return array_slice(array_map(fn($one) => $one['token'] === null ? '-' : substr($one['token'], 7), $hub->asked), $before);
};
$used_up = fn(string ...$which) => fn(array $headers) => in_array(substr($headers['Authorization'] ?? 'Bearer -', 7), $which, true) ? 403 : 200;
$limit = ['x-ratelimit-limit' => '5000', 'x-ratelimit-remaining' => '0', 'x-ratelimit-reset' => (string) (time() + 1200)];
[$a, $b] = ['a' . uniqid(), 'b' . uniqid()];
$tokens($a, $b);
$before = $count();
$ask($fresh());
check('the first token is used as long as it works', $by() === [$a], $by());
$hub->status = $used_up($a);
$hub->headers = $limit;
$before = $count();
check('its limit is reached: the next one', ($ask($fresh())['version'] ?? '') === 'v2' && $by() === [$a, $b], $by());
$hub->headers = [];
$before = $count();
check('and the first is left alone until then', ($ask($fresh())['version'] ?? '') === 'v2' && $by() === [$b] && $left(0)['paused'] > time() && $left(1)['paused'] === 0, [$by(), AIO_Github::left()]);
$hub->status = $used_up($a, $b, '-');
$hub->headers = $limit;
check('all of them are used up', $ask($fresh())->get_error_code() === 'aio_github_limit');
$before = $count();
check('then nothing is asked', $ask($fresh())->get_error_code() === 'aio_github_limit' && $count() === $before);
$later('pause');
$hub->headers = [];
[$a, $b] = ['a' . uniqid(), 'b' . uniqid()];
$tokens($a, $b);
$hub->status = fn(array $headers) => $headers['Authorization'] === "Bearer $a" ? 401 : 200;
$before = $count();
check('one has ended: the next one', ($ask($fresh())['version'] ?? '') === 'v2' && $by() === [$a, $b], $by());
$before = $count();
$ask($fresh());
check('it is not tried every time, and the settings say so', $by() === [$b] && $left(0)['refused'] && !$left(1)['refused'], [$by(), AIO_Github::left()]);
$tokens($a);
$before = $count();
check('only an ended one: without a token it still works', ($ask($fresh())['version'] ?? '') === 'v2' && $by() === ['-'], $by());
$hub->status = 401;
$later('pause');
check('unless GitHub refuses everything', $ask($fresh())->get_error_code() === 'aio_github_token');
$hub->status = 200;
check('refused by mistake: visitors do not ask again', $ask($fresh())->get_error_code() === 'aio_github_token');
check('but by hand it asks at once, and then all is well', !is_wp_error($ask($fresh(), true)) && !is_wp_error($ask($fresh())) && !$left()['refused'], $left());
$hub->status = 500;
$tokens('c' . uniqid(), 'd' . uniqid());
$before = $count();
check('GitHub is down: the others are not tried', $ask($fresh())->get_error_code() === 'aio_github_down' && count($by()) === 1);
$hub->status = 200;

// Saving them
$tokens(" $a ", $b, $a, '');
check('each token once', AIO_Settings::get('github_tokens') === [$a, $b]);
check('the settings show only the end', array_column(AIO_Github::left(), 'end') === [substr($a, -4), substr($b, -4)]);
AIO_Settings::set(['remove_token' => $left(0)['id']]);
check('remove one', AIO_Settings::get('github_tokens') === [$b]);
$wrong = AIO_Settings::set(['add_tokens' => ['fine', 'not a token']]);
check('a wrong one: which, and nothing is saved', is_wp_error($wrong) && $wrong->get_error_data()['field'] === 'add_tokens.1' && AIO_Settings::get('github_tokens') === [$b], $wrong);
check('not too many', is_wp_error(AIO_Settings::set(['add_tokens' => array_map(fn($n) => "t$n", range(1, 10))])));
$tokens();
$old = get_option(AIO_Settings::OPTION);
update_option(AIO_Settings::OPTION, array_diff_key($old, ['github_tokens' => 1]) + ['github_token' => 'from013']);
check('the token of version 0.1.3 stays', AIO_Settings::get('github_tokens') === ['from013'] && !isset(AIO_Settings::all()['github_token']));
AIO_Settings::set(['zip_wait' => 60]);
check('also after saving', AIO_Settings::get('github_tokens') === ['from013']);
$tokens();

// Updates of the plugin
$tokens('spare');
$file = plugin_basename(AIO_FILE);
$head = get_plugin_data(AIO_FILE, false, false);
check('WordPress asks us and not wordpress.org', $head['UpdateURI'] === 'https://github.com/' . AIO_Updates::REPO);
$hub->path = 'https://github.com/' . AIO_Updates::REPO . '/releases/download/';
$hub->tag = 'v99.1.0';
$hub->files = ['aio-downloader-99.1.0.zip'];
$hub->notes = "- **Fast** <script>alert(1)</script> and `x`\r\n- Second\r\n\r\nUpload aio-downloader-99.1.0.zip in WordPress";
$offer = fn(string $of = '') => AIO_Updates::offer(false, $head, $of ?: $file);
$found = $offer();
check('an update', $found['version'] === '99.1.0' && $found['package'] === "{$hub->path}v99.1.0/aio-downloader-99.1.0.zip" && $found['slug'] === 'aio-downloader', $found);
check('not for other plugins from GitHub', AIO_Updates::offer('x', $head, 'other/other.php') === 'x');
$details = AIO_Updates::details(false, 'plugin_information', (object) ['slug' => 'aio-downloader']);
check('what is new, as plain text', $details->version === '99.1.0' && $details->sections['changelog'] === '<ul><li><strong>Fast</strong> &lt;script&gt;alert(1)&lt;/script&gt; and x</li><li>Second</li></ul>', $details);
$hub->notes = str_repeat("- A point of the changelog, long enough to fill it.\n", 150) . '- The last point';
$later();
check('long notes are not cut off', str_contains(AIO_Updates::details(false, 'plugin_information', (object) ['slug' => 'aio-downloader'])->sections['changelog'], 'The last point'));
$hub->notes = '- Short';
check('details of other plugins come from WordPress', AIO_Updates::details(false, 'plugin_information', (object) ['slug' => 'akismet']) === false);
$hub->status = fn(array $headers) => isset($headers['Authorization']) ? 401 : 200;
$before = $count();
check('updates do not use the token', ($offer()['version'] ?? '') === '99.1.0' && $by() === ['-'], $by());
$hub->status = $used_up('-');
$hub->headers = $limit;
$before = $count();
check('only if the limit without one is reached', ($offer()['version'] ?? '') === '99.1.0' && $by() === ['-', 'spare'], $by());
$hub->headers = [];
$hub->status = 200;
$later('pause');
foreach (['a file from elsewhere' => ['path' => 'https://github.com/evil/x/releases/download/'], 'no zip' => ['files' => ['readme.txt']], 'GitHub cannot be reached' => ['status' => 500], 'the repository is private' => ['status' => 404]] as $name => $change) {
	$old = clone $hub;
	foreach ($change as $key => $value) {
		$hub->$key = $value;
	}
	$hub->tag = 'v99.2.' . strlen($name);
	check("no update: $name", $offer() === false);
	foreach (get_object_vars($old) as $key => $value) {
		$hub->$key = $value;
	}
}

$shop = fn($pre, $args, $url) => str_contains($url, 'api.wordpress.org') ? ['response' => ['code' => 200, 'message' => ''], 'headers' => [], 'cookies' => [], 'filename' => null, 'body' => '{"plugins":[],"translations":[],"no_update":[]}'] : $pre;
add_filter('pre_http_request', $shop, 10, 3);
add_filter('update_plugins_github.com', ['AIO_Updates', 'offer'], 10, 3);
$look = function () {
	delete_site_transient('update_plugins');
	wp_update_plugins();
	return get_site_transient('update_plugins');
};
check('WordPress shows it', ($look()->response[$file]->new_version ?? '') === '99.1.0');
$state = AIO_Updates::state();
check('and so does the panel', $state['version'] === AIO_VERSION && $state['newest'] === '99.1.0', $state);
$hub->tag = 'v' . AIO_VERSION;
$hub->files = ['aio-downloader-' . AIO_VERSION . '.zip'];
check('this is the newest already', empty($look()->response[$file]) && isset($look()->no_update[$file]) && AIO_Updates::state()['newest'] === AIO_VERSION);
$hub->status = 404;
$look();
check('not known', AIO_Updates::state()['newest'] === '');
remove_filter('update_plugins_github.com', ['AIO_Updates', 'offer'], 10);
remove_filter('pre_http_request', $shop, 10);
remove_filter('pre_http_request', $fake, 10);
delete_site_transient('update_plugins');
// While WordPress updates a plugin, it looks for updates once without it, and would remember that nothing is known.
set_site_transient('update_plugins', (object) ['last_checked' => time(), 'response' => [], 'no_update' => []]);
update_option('aio_version', '0.0.1');
aio_new_version();
check('after an update, WordPress looks again', get_site_transient('update_plugins') === false && get_option('aio_version') === AIO_VERSION);
set_site_transient('update_plugins', (object) ['last_checked' => time()]);
aio_new_version();
check('but only once', get_site_transient('update_plugins') !== false);
delete_site_transient('update_plugins');
check('the local site keeps the files of the repository', !has_filter('update_plugins_github.com'));
$tokens();
