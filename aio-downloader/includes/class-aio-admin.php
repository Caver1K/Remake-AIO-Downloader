<?php
defined('ABSPATH') || exit;

/** The panel in the WordPress admin, and keeping AIO accounts out of everything else there. */
class AIO_Admin {
	const PAGE = 'aio-downloader';
	/** Parts of the top bar an AIO account keeps. */
	const BAR = ['menu-toggle', 'top-secondary', 'my-account', 'user-actions', 'logout'];

	public static function register(): void {
		add_action('admin_menu', [self::class, 'menu'], 999);
		add_action('admin_enqueue_scripts', [self::class, 'scripts']);
		add_action('admin_init', [self::class, 'only_the_panel']);
		add_action('admin_page_access_denied', [self::class, 'only_the_panel']);
		add_action('wp_before_admin_bar_render', [self::class, 'small_top_bar']);
		add_filter('login_redirect', [self::class, 'after_login'], 10, 3);
		// Both would be a way back in after an AIO admin changed the password.
		add_filter('allow_password_reset', fn($yes, $id) => AIO_Access::is_aio_account((int) $id) ? false : $yes, 10, 2);
		add_filter('wp_is_application_passwords_available_for_user', fn($yes, $user) => $yes && !AIO_Access::is_aio_account($user->ID), 10, 2);
	}

	public static function url(): string {
		return admin_url('admin.php?page=' . self::PAGE);
	}

	public static function menu(): void {
		$needs = current_user_can(AIO_Access::PANEL) ? AIO_Access::PANEL : 'manage_options';
		add_menu_page('AIO Downloader', 'AIO Downloader', $needs, self::PAGE, [self::class, 'page'], 'dashicons-download', 58);
		if (AIO_Access::is_aio_account(get_current_user_id())) {
			global $menu;
			$menu = array_filter($menu, fn($entry) => $entry[2] === self::PAGE);
		}
	}

	public static function page(): void {
		$page = AIO_Settings::get('page_id');
		$config = AIO_Assets::config() + [
			'nonce' => wp_create_nonce('wp_rest'),
			'newNonce' => AIO_Assets::new_nonce_url(),
			'isAdmin' => AIO_Access::is_admin(),
			'pageUrl' => $page ? (string) get_permalink($page) : '',
		];
		printf('<div class="wrap" id="aio-admin" data-config="%s"><h1>AIO Downloader</h1><p>Loading...</p></div>', AIO_Assets::json($config));
	}

	public static function scripts(string $hook): void {
		if ($hook === 'toplevel_page_' . self::PAGE) {
			wp_enqueue_style('aio-admin');
			AIO_Fonts::enqueue('aio-admin');
			wp_enqueue_script('aio-jszip');
			wp_enqueue_script_module('aio-admin');
		}
	}

	public static function only_the_panel(): void {
		global $pagenow;
		$here = $pagenow === 'admin.php' && ($_GET['page'] ?? '') === self::PAGE;
		if (!$here && !wp_doing_ajax() && AIO_Access::is_aio_account(get_current_user_id())) {
			wp_safe_redirect(self::url());
			exit;
		}
	}

	public static function small_top_bar(): void {
		global $wp_admin_bar;
		if (!AIO_Access::is_aio_account(get_current_user_id())) {
			return;
		}
		foreach ($wp_admin_bar->get_nodes() ?? [] as $node) {
			if (!in_array($node->id, self::BAR, true)) {
				$wp_admin_bar->remove_node($node->id);
			}
		}
	}

	public static function after_login($to, $asked, $user) {
		return $user instanceof WP_User && AIO_Access::is_aio_account($user->ID) ? self::url() : $to;
	}
}
