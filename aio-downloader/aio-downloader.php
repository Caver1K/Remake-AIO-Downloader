<?php
/**
 * Plugin Name: AIO Downloader
 * Description: Visitors tick the downloads they want and get one zip for their SD card. Everything is managed in a panel.
 * Version: 1.1.0
 * Requires at least: 6.7
 * Requires PHP: 8.1
 * Author: Caver1K and terese-i-kassan
 * License: GPL-3.0-or-later
 * License URI: https://www.gnu.org/licenses/gpl-3.0.html
 * Update URI: https://github.com/Caver1K/Remake-AIO-Downloader
 */

defined('ABSPATH') || exit;

const AIO_VERSION = '1.1.0';
define('AIO_FILE', __FILE__);
define('AIO_DIR', plugin_dir_path(__FILE__));
define('AIO_URL', plugin_dir_url(__FILE__));

foreach (['schema', 'store', 'access', 'users', 'settings', 'url-guard', 'github', 'resolver', 'updates', 'ticket', 'fetch', 'cache', 'shop', 'fonts', 'links', 'limit', 'traffic', 'proxy', 'rest', 'assets', 'public', 'admin'] as $aio_name) {
	require AIO_DIR . "includes/class-aio-$aio_name.php";
}

/** Tables and roles, and the Wii list on the very first start. Also runs after an update that changed them. */
function aio_install(): void {
	$before = get_option('aio_db_version');
	if ($before === AIO_Store::DB_VERSION) {
		return;
	}
	AIO_Store::install();
	AIO_Access::install();
	update_option('aio_db_version', AIO_Store::DB_VERSION);
	if ($before !== false && $before < 3) {
		AIO_Store::forget_old_guide();
	}

	if ($before === false && !AIO_Store::list()) {
		$wii = AIO_Schema::clean(json_decode(file_get_contents(AIO_DIR . 'data/wii.json'), true));
		if (!is_wp_error($wii) && AIO_Store::create('wii', $wii, 0) === true) {
			AIO_Store::publish('wii', 1, 0);
		}
	}
}
register_activation_hook(__FILE__, function () {
	if (!function_exists('curl_init')) {
		wp_die('The AIO Downloader needs the PHP extension "cURL". Please switch it on in your hosting panel and activate the plugin again.', '', ['back_link' => true]);
	}
	aio_install();
});
register_deactivation_hook(__FILE__, fn() => array_map('wp_clear_scheduled_hook', ['aio_tidy', 'aio_check_links', 'aio_check_more']));
add_action('plugins_loaded', 'aio_install');
add_action('rest_api_init', ['AIO_Rest', 'register']);
add_filter('rest_pre_dispatch', ['AIO_Rest', 'never_cache'], 10, 3);
add_filter('rest_pre_serve_request', ['AIO_Rest', 'own_origin_only'], 20, 3);
add_action('init', ['AIO_Assets', 'register']);
add_action('init', ['AIO_Public', 'register']);
function aio_new_version(): void {
	if (get_option('aio_version') !== AIO_VERSION) {
		update_option('aio_version', AIO_VERSION);
		AIO_Assets::empty_page_caches();
		wp_schedule_single_event(time() + MINUTE_IN_SECONDS, 'aio_check_links'); // So the page knows all sizes soon.
		// During an update, WordPress looks for updates without this plugin and remembers that it knows nothing. So it looks again.
		delete_site_transient('update_plugins');
	}
}
add_action('init', 'aio_new_version', 99); // After the caching plugins.
add_action('aio_tidy', function () {
	AIO_Cache::tidy();
	AIO_Fonts::tidy();
	AIO_Traffic::tidy();
});
add_action('aio_check_links', ['AIO_Links', 'start_check']);
add_action('aio_check_more', fn() => AIO_Links::go_on());
add_action('init', function () {
	wp_next_scheduled('aio_tidy') || wp_schedule_event(time() + HOUR_IN_SECONDS, 'daily', 'aio_tidy');
	wp_next_scheduled('aio_check_links') || wp_schedule_event(time() + 2 * HOUR_IN_SECONDS, 'daily', 'aio_check_links');
});
AIO_Admin::register();
AIO_Updates::register();
