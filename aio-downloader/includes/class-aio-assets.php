<?php
defined('ABSPATH') || exit;

/**
 * Tells WordPress about the scripts and styles. Shared modules get a name such as "#aio/bundle",
 * and every address has the plugin version, so an update is never mixed with old copies.
 */
class AIO_Assets {
	const CORE = [
		'paths' => [],
		'rules' => ['paths'],
		'archive' => [],
		'md5' => [],
		'sources' => [],
		'shop' => ['sources'],
		'sizes' => ['shop', 'sources'],
		'download' => ['archive', 'md5', 'sizes', 'sources'],
		'bundle' => ['archive', 'download', 'paths', 'rules', 'sources'],
		'browser' => ['sizes', 'sources'],
		'stored' => [],
		'session' => [],
		'sdcard' => [],
		'help' => ['sources'],
		'texts' => [],
		'shop-browser' => ['browser', 'download', 'texts'],
		'tour' => ['browser', 'help', 'texts'],
	];
	/** The panel. "main" starts the others. */
	const ADMIN = ['ui', 'consoles', 'items', 'files', 'places', 'pickers', 'checks', 'users', 'fonts', 'settings', 'transfer', 'transfer-panel'];

	public static function register(): void {
		foreach (self::CORE as $name => $needs) {
			wp_register_script_module("#aio/$name", self::url("js/core/$name.js"), array_map(fn($n) => "#aio/$n", $needs), self::version("js/core/$name.js"));
		}
		$core = array_map(fn($name) => "#aio/$name", array_keys(self::CORE));
		$parts = array_map(fn($name) => "#aio-admin/$name", self::ADMIN);
		foreach (self::ADMIN as $name) {
			wp_register_script_module("#aio-admin/$name", self::url("js/admin/$name.js"), [], self::version("js/admin/$name.js"));
		}
		wp_register_script_module('aio-admin', self::url('js/admin/main.js'), [...$core, ...$parts], self::version('js/admin/main.js'));
		wp_register_style('aio-admin', self::url('css/admin.css'), [], self::version('css/admin.css'));
		wp_register_script('aio-jszip', self::url('vendor/jszip.min.js'), [], AIO_VERSION, ['in_footer' => true]);
	}

	/** What the scripts need to know about this site. */
	public static function config(): array {
		return [
			'rest' => rest_url(AIO_Rest::SPACE),
			'vendor' => self::url('vendor'),
			'version' => AIO_VERSION,
		];
	}

	/** For a data-... attribute. esc_attr() leaves "&quot;" in a text as it is, and the browser would then read a plain quote there. */
	public static function json(array $config): string {
		return esc_attr(wp_json_encode($config, JSON_HEX_AMP | JSON_HEX_QUOT | JSON_HEX_APOS | JSON_HEX_TAG));
	}

	/** Gives a new nonce after someone logged in again in another tab. */
	public static function new_nonce_url(): string {
		return admin_url('admin-ajax.php?action=rest-nonce');
	}

	/** Pages that caching plugins keep still name the scripts of the last version, so they would not work after an update. */
	public static function empty_page_caches(): void {
		foreach (['wp_cache_clear_cache', 'w3tc_flush_all', 'rocket_clean_domain', 'wpfc_clear_all_cache', 'sg_cachepress_purge_cache', 'wpo_cache_flush'] as $function) {
			if (function_exists($function)) {
				$function();
			}
		}
		foreach (['litespeed_purge_all', 'cache_enabler_clear_complete_cache', 'rt_nginx_helper_purge_all', 'breeze_clear_all_cache'] as $action) {
			do_action($action);
		}
	}

	/** On a test server, a file that changed gets a new address right away, without a new version of the plugin. */
	public static function version(string $path): string {
		return WP_DEBUG ? AIO_VERSION . '-' . filemtime(AIO_DIR . 'assets/' . $path) : AIO_VERSION;
	}

	public static function url(string $path): string {
		return AIO_URL . 'assets/' . $path;
	}
}
