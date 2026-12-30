<?php
/** The font of the page. The catalogue is made up here. */
require_once __DIR__ . '/http.php';
$admin = get_users(['role' => 'administrator'])[0]->ID;
wp_set_current_user($admin);
$before = AIO_Settings::all();
delete_option('aio_settings');
$dm = file_get_contents(AIO_DIR . 'assets/fonts/dm-sans/latin-400.woff2');
$hub = (object) ['asked' => [], 'meanwhile' => null, 'file' => $dm, 'status' => 200, 'json' => null, 'base' => 'https://cdn.jsdelivr.net/fontsource/fonts/'];
$fake = function ($pre, $args, $url) use ($hub) {
	if (!str_contains($url, 'fontsource')) {
		return $pre;
	}
	$hub->asked[] = $url;
	$hub->meanwhile && ($hub->meanwhile)();
	$reply = fn(string $body, int $code = 200) => ['response' => ['code' => $code, 'message' => ''], 'headers' => [], 'cookies' => [], 'filename' => null, 'body' => $body];
	if (!str_starts_with($url, 'https://api.fontsource.org/v1/fonts/')) {
		return $hub->status === 200 ? $reply($hub->file) : $reply('gone', $hub->status);
	}
	$id = basename($url);
	if ($id === 'missing') {
		return $reply('{"error":"Not found"}', 404);
	}
	$file = fn($subset, $weight) => ['url' => ['woff2' => "$hub->base$id@1.0/$subset-$weight-normal.woff2"]];
	return $reply(json_encode($hub->json ?? ['id' => $id, 'family' => 'Test "Font" <b>', 'category' => 'handwriting', 'defSubset' => 'latin', 'weights' => [300, 400, 700], 'styles' => ['italic', 'normal'], 'subsets' => ['latin', 'greek'],
		'unicodeRange' => ['latin' => 'U+0020-007E, U+00A0', 'greek' => 'U+0370-03FF'],
		'variants' => array_combine([300, 400, 700], array_map(fn($w) => ['normal' => ['latin' => $file('latin', $w), 'greek' => $file('greek', $w)], 'italic' => ['latin' => $file('no', $w)]], [300, 400, 700]))]));
};
add_filter('pre_http_request', $fake, 10, 3);
$page = function (): string {
	wp_styles()->registered = array_diff_key(wp_styles()->registered, ['aio-font' => 1]);
	wp_styles()->queue = [];
	AIO_Public::shortcode([]);
	return in_array('aio-font', wp_styles()->queue, true) ? wp_styles()->registered['aio-font']->src : '';
};
$current = fn() => AIO_Fonts::current();
$panel = function (): string {
	wp_styles()->registered = array_diff_key(wp_styles()->registered, ['aio-font' => 1]);
	wp_styles()->queue = [];
	AIO_Admin::scripts('toplevel_page_aio-downloader');
	return in_array('aio-font', wp_styles()->queue, true) ? wp_styles()->registered['aio-font']->src : '';
};
$folders = fn() => array_map('basename', glob(AIO_Fonts::dir() . '/*') ?: []);

check('DM Sans is the default, from the plugin itself', AIO_Settings::get('font') === 'dm-sans' && $current()['name'] === 'DM Sans' && $page() === AIO_URL . 'assets/fonts/dm-sans/font.css' && $hub->asked === [], $page());
check('the panel has it as well', $panel() === $page() && AIO_Fonts::state()['css'] === $page() . '?ver=' . $current()['version'], [$panel(), AIO_Fonts::state()['css']]);
check('the same as the website: nothing is loaded', AIO_Settings::set(['font' => '']) === true && $page() === '' && $current() === null);
check('nor in the panel', $panel() === '' && AIO_Fonts::state()['css'] === '');
check('a font of the catalogue', AIO_Settings::set(['font' => 'test-font']) === true && AIO_Settings::get('font') === 'test-font' && $current()['name'] === 'Test "Font"', $current());
check('also for the panel', $panel() !== '' && $panel() === $page());
check('is fetched once: normal and bold, every script, the Latin letters last', array_slice(array_map('basename', $hub->asked), 1) === ['greek-400-normal.woff2', 'latin-400-normal.woff2', 'greek-700-normal.woff2', 'latin-700-normal.woff2'], $hub->asked);
$address = $page();
$css = aio_get(str_replace('http://localhost:8081/', 'http://wordpress-test/', $address));
check('visitors get it from this site only', str_starts_with($address, wp_upload_dir()['baseurl']) && $css['status'] === 200 && substr_count($css['body'], '@font-face') === 4 && !str_contains($css['body'], '://') && str_contains($css['body'], 'cursive'), [$address, $css['body']]);
preg_match('/url\("([^"]+)"\)/', $css['body'], $m);
$file = aio_get(str_replace('http://localhost:8081/', 'http://wordpress-test/', dirname($address)) . "/$m[1]");
check('with its files', $file['status'] === 200 && $file['body'] === $dm);
$count = count($hub->asked);
check('choosing it again asks nobody', AIO_Settings::set(['font' => 'test-font']) === true && count($hub->asked) === $count);

// Problems never change what visitors see.
$fails = function (string $font) use ($current) {
	$r = AIO_Settings::set(['font' => $font, 'max_mb' => 499]);
	return is_wp_error($r) && $r->get_error_data()['field'] === 'font' && AIO_Settings::get('font') === 'test-font' && AIO_Settings::get('max_mb') === 500 && $current()['id'] === 'test-font' ? $r->get_error_message() : false;
};
check('a font that is not there', str_contains((string) $fails('missing'), 'not in the catalogue'));
foreach (['../x', 'own.12345678', 'A b', 'https://x.example/a'] as $bad) {
	check("no font: $bad", $fails($bad) !== false);
}
$hub->status = 500;
check('its file cannot be fetched', str_contains((string) $fails('other-font'), 'could not be fetched') && $folders() === ['test-font'], $folders());
$hub->status = 200;
$hub->file = '<html>';
check('it is no font', $fails('other-font') !== false && $folders() === ['test-font']);
$hub->file = $dm;
$hub->base = 'https://evil.example/fontsource/';
check('its files are somewhere else', $fails('other-font') !== false && !preg_grep('/evil/', $hub->asked));
$hub->base = 'https://cdn.jsdelivr.net/fontsource/fonts/';
$hub->json = ['family' => 'X'];
check('a strange answer', $fails('other-font') !== false);
$hub->json = null;

check('only the chosen one is kept', AIO_Settings::set(['font' => 'other-font']) === true && count($folders()) === 2 && (AIO_Fonts::tidy() ?? true) && $folders() === ['other-font'], $folders());
array_map('unlink', glob(AIO_Fonts::dir() . '/other-font/*'));
check('its files are gone: DM Sans', $current()['id'] === 'dm-sans' && str_contains($page(), 'dm-sans') && AIO_Fonts::state()['lost'] === true);
check('saving it once more brings it back', AIO_Settings::set(['font' => 'other-font']) === true && $current()['id'] === 'other-font' && AIO_Fonts::state()['lost'] === false);

foreach (glob(AIO_Fonts::dir() . '/other-font/*.woff2') as $gone) {
	unlink($gone);
}
check('also when only some of its files are gone', AIO_Fonts::state()['lost'] === true && $current()['id'] === 'dm-sans');
check('and saving it brings those back too', AIO_Settings::set(['font' => 'other-font']) === true && AIO_Fonts::state()['lost'] === false && count(glob(AIO_Fonts::dir() . '/other-font/*.woff2')) === 4);

// Someone else saves the settings while the font is fetched. That is another process, so it goes straight into the database.
$hub->meanwhile = function () use ($hub) {
	global $wpdb;
	$now = unserialize($wpdb->get_var("SELECT option_value FROM $wpdb->options WHERE option_name = 'aio_settings'"));
	$wpdb->update($wpdb->options, ['option_value' => serialize(['max_mb' => 321, 'github_tokens' => ['other']] + $now)], ['option_name' => 'aio_settings']);
	$hub->meanwhile = null;
};
check('what someone else saves during the fetch stays', AIO_Settings::set(['font' => 'third-font', 'zip_wait' => 7]) === true
	&& [AIO_Settings::get('max_mb'), AIO_Settings::get('github_tokens'), AIO_Settings::get('zip_wait'), AIO_Settings::get('font')] === [321, ['other'], 7, 'third-font'], AIO_Settings::all());
AIO_Settings::set(['max_mb' => 500, 'zip_wait' => 60]);
$count = count($hub->asked);
check('nothing is fetched if another field is wrong', is_wp_error($r = AIO_Settings::set(['font' => 'fourth-font', 'max_mb' => 'x'])) && $r->get_error_data()['field'] === 'max_mb' && count($hub->asked) === $count);

// Progress, and the fonts before
$steps = [];
$hub->meanwhile = function () use (&$steps) { $steps[] = implode('/', AIO_Fonts::progress('fifth-font')); };
AIO_Settings::set(['font' => 'fifth-font']);
$hub->meanwhile = null;
check('how far the fetching is', $steps === ['0/0', '0/4', '1/4', '2/4', '3/4'] && AIO_Fonts::progress('fifth-font') === ['done' => 0, 'total' => 0], $steps);
foreach (['', 'dm-sans', 'sixth-font', 'sixth-font', '', 'test-font'] as $next) {
	AIO_Settings::set(['font' => $next]);
}
check('the last 5 fonts are remembered, each once', AIO_Settings::get('font_history') === ['', 'sixth-font', 'dm-sans', 'fifth-font', 'third-font'], AIO_Settings::get('font_history'));
AIO_Settings::set(['max_mb' => 400, 'font_history' => ['x']]);
check('nothing else changes that list', AIO_Settings::get('font_history')[0] === '' && count(AIO_Settings::get('font_history')) === 5);

// The catalogue names weights and styles that have no files.
$one = fn(string $id) => ['url' => ['woff2' => "https://cdn.jsdelivr.net/fontsource/fonts/$id@1.0/latin-200-italic.woff2"]];
$hub->json = ['family' => 'Gaps', 'weights' => [100, 200, 400], 'styles' => ['italic', 'normal'], 'subsets' => ['latin'], 'defSubset' => 'latin', 'variants' => ['100' => ['normal' => []], '200' => ['italic' => ['latin' => $one('gaps')]]]];
check('then those with files are taken', AIO_Settings::set(['font' => 'gaps']) === true && str_contains($css = file_get_contents(AIO_Fonts::dir() . '/gaps/font.css'), 'font-weight: 200; font-style: italic') && substr_count($css, '@font-face') === 1, $css ?? '');
$hub->json['variants'] = [];
check('and without any it says so', is_wp_error($r = AIO_Settings::set(['font' => 'no-files'])) && str_contains($r->get_error_message(), 'no files') && AIO_Settings::get('font') === 'gaps', $r);
$hub->json = null;
AIO_Fonts::tidy();
AIO_Settings::set(['font' => 'other-font']);
AIO_Fonts::tidy();
$notes = [];
set_error_handler(function ($level, $text) use (&$notes) { error_reporting() & $level && $notes[] = $text; return true; });
AIO_Settings::set(['font' => 'quiet-font']);
restore_error_handler();
check('storing a font leaves nothing in the error log', $notes === [], $notes);
AIO_Settings::set(['font' => 'other-font']);
AIO_Fonts::tidy();

// Own fonts
$rest = function (string $method, string $path, int $user, array $body = [], array $files = []): array {
	wp_set_current_user($user);
	$request = new WP_REST_Request($method, "/aio/v1/$path");
	$method === 'GET' ? $request->set_query_params($body) : $request->set_body_params($body);
	$request->set_file_params(array_map(function ($bytes) {
		$path = tempnam(sys_get_temp_dir(), 'font');
		file_put_contents($path, $bytes);
		return is_int($bytes) ? ['name' => 'x', 'tmp_name' => '', 'error' => $bytes, 'size' => 0] : ['name' => '../../evil.php', 'tmp_name' => $path, 'error' => 0, 'size' => strlen($bytes)];
	}, $files));
	$response = rest_do_request($request);
	return ['status' => $response->get_status(), 'data' => $response->get_data()];
};
$editor = AIO_Users::create('fontless', 'correct horse battery', 'aio_editor', []);
$boss = AIO_Users::create('fontboss', 'correct horse battery', 'aio_admin', []);
check('the progress is only for AIO admins', $rest('GET', 'admin/font-progress', $editor, ['id' => 'x'])['status'] === 403 && $rest('GET', 'admin/font-progress', $boss, ['id' => 'x'])['data'] === ['done' => 0, 'total' => 0]);
check('only AIO admins', $rest('POST', 'admin/fonts', 0, ['name' => 'x'], ['regular' => $dm])['status'] === 401 && $rest('POST', 'admin/fonts', $editor, ['name' => 'x'], ['regular' => $dm])['status'] === 403);
$r = $rest('POST', 'admin/fonts', $boss, ['name' => ' My <i>font</i> '], ['regular' => $dm, 'bold' => $dm]);
$own = $r['data']['id'] ?? '';
check('an own font', $r['status'] === 200 && preg_match('/^own\.[a-f0-9]{8}$/', $own) && $r['data']['own'][0]['name'] === 'My font' && $r['data']['own'][0]['size'] === 2 * strlen($dm), $r);
check('no program and no path from outside gets onto the server', !preg_grep('/php|evil/', array_map('basename', glob(AIO_Fonts::dir() . "/$own/*"))) && count(glob(AIO_Fonts::dir() . "/$own/*")) === 4, glob(AIO_Fonts::dir() . "/$own/*"));
$css = file_get_contents(AIO_Fonts::dir() . "/$own/font.css");
check('normal and bold', str_contains($css, 'font-weight: 400') && str_contains($css, 'font-weight: 700'), $css);
$every = file_get_contents(dirname(__DIR__) . '/e2e/lib/fonts/all-weights.woff2');
$weight = function (array $body) use ($rest, $boss, $every) {
	$id = $rest('POST', 'admin/fonts', $boss, ['name' => 'x'] + $body, ['regular' => $every])['data']['id'];
	$css = file_get_contents(AIO_Fonts::dir() . "/$id/font.css");
	$rest('DELETE', "admin/fonts/$id", $boss);
	return preg_match('/font-weight: ([\d ]+);/', $css, $m) ? $m[1] : '';
};
check('every weight in one file, if the browser found that it really has them', $weight(['every_weight' => '1']) === '100 1000' && $weight([]) === '400');
$bad = fn(array $files, string $name = 'x') => $rest('POST', 'admin/fonts', $boss, ['name' => $name], $files);
$own_count = fn() => count(preg_grep('/^own/', $folders()));
check('a file that is no font', ($r = $bad(['regular' => '<?php echo 1;']))['status'] === 400 && $r['data']['data']['field'] === 'regular' && $bad(['regular' => $dm, 'bold' => 'x'])['data']['data']['field'] === 'bold');
check('no file, no name', $bad([])['data']['data']['field'] === 'regular' && $bad(['regular' => $dm], ' ')['data']['data']['field'] === 'name');
check('too large for this server', str_contains($bad(['regular' => UPLOAD_ERR_INI_SIZE])['data']['message'], 'too large') && str_contains($bad(['regular' => $dm . str_repeat("\0", AIO_Fonts::MOST)])['data']['message'], 'too large'));
check('nothing of that is left', $own_count() === 1, $folders());
check('it can be chosen', AIO_Settings::set(['font' => $own]) === true && str_contains($page(), "/$own/font.css"));
AIO_Fonts::tidy();
$r = $rest('DELETE', "admin/fonts/$own", $boss);
check('not deleted while visitors see it', $r['status'] === 409 && $own_count() === 1, $r);
AIO_Settings::set(['font' => 'dm-sans']);
AIO_Fonts::tidy();
check('own fonts stay, also when they are not used', $folders() === [$own], $folders());
check('until someone deletes them', $rest('DELETE', "admin/fonts/$own", $editor)['status'] === 403 && $rest('DELETE', "admin/fonts/$own", $boss)['data']['own'] === [] && $folders() === []);
$other = dirname(AIO_Fonts::dir()) . '/other-site';
wp_mkdir_p($other);
AIO_Settings::set(['font' => 'test-font']);
check('every site has its own folder, whose name does not tell the prefix of the tables', $folders() === ['test-font'] && !str_contains(AIO_Fonts::dir(), $GLOBALS['wpdb']->prefix));
AIO_Fonts::clear();
check('deleting everything leaves nothing, and other sites alone', !is_dir(AIO_Fonts::dir()) && is_dir($other));
rmdir($other);
check('gone is gone', $rest('DELETE', "admin/fonts/$own", $boss)['status'] === 404);

remove_filter('pre_http_request', $fake);
wp_set_current_user($admin);
wp_delete_user($editor);
wp_delete_user($boss);
update_option('aio_settings', $before, false);
