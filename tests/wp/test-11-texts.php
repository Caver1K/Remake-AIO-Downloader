<?php
// Texts of the page: saved in the settings, delivered with the page itself, and caches of the page are emptied.
$before = wp_get_current_user()->ID;
$admin = get_users(['role' => 'administrator', 'number' => 1])[0]->ID;
wp_set_current_user($admin);
$emptied = 0;
$count = function () use (&$emptied) { $emptied++; };
add_action('litespeed_purge_all', $count);
$save = function (array $values) {
	$request = new WP_REST_Request('POST', '/aio/v1/admin/settings');
	$request->set_header('Content-Type', 'application/json');
	$request->set_body(wp_json_encode($values));
	return rest_do_request($request);
};
$config = function () {
	preg_match('/data-config="([^"]*)"/', AIO_Public::shortcode([]), $found);
	return json_decode(html_entity_decode($found[1], ENT_QUOTES), true);
};
$r = $save(['texts' => ['zip' => ' Get <b>it</b> ', 'card' => '  ', 'bad-key' => 'x', 'list' => ['x'], 'count' => '"{count}" & more']]);
check('texts: saved and tidied', $r->get_status() === 200 && AIO_Settings::get('texts') === ['zip' => 'Get it', 'count' => '"{count}" & more'], AIO_Settings::get('texts'));
check('texts: they come with the page', $config()['texts'] === ['zip' => 'Get it', 'count' => '"{count}" & more'], $config());
check('texts: page caches are emptied', $emptied === 1);
$save(['zip_wait' => 60]);
check('texts: other settings leave them and the caches alone', $emptied === 1 && count(AIO_Settings::get('texts')) === 2);
$save(['texts' => ['zip' => 'Get &quot;it&quot; &amp; <go>', 'loading' => 'Wait &quot;', 'notStarted' => 'No "luck"']]);
check('texts: written with entities, they stay as they are', $config()['texts']['zip'] === AIO_Settings::get('texts')['zip'] && str_contains($config()['texts']['zip'], '&quot;it&quot; &amp;'), $config());
check('texts: before the scripts start', str_contains(AIO_Public::shortcode([]), 'data-later="No &quot;luck&quot;"') && str_contains(AIO_Public::shortcode([]), '>Wait &quot;<'), AIO_Public::shortcode([]));
$save(['texts' => ['zip' => 'x']]);
$emptied = 1;
$r = $save(['texts' => ['zip' => str_repeat('x', 501)]]);
check('texts: too long', $r->get_status() === 400 && $r->get_data()['data']['field'] === 'texts.zip', $r->get_data());
$r = $save(['texts' => []]);
check('texts: all built-in again', AIO_Settings::get('texts') === [] && wp_json_encode($r->get_data()['texts']) === '{}' && $emptied === 2);
remove_action('litespeed_purge_all', $count);
wp_set_current_user($before);
