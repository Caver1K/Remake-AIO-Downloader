<?php
defined('ABSPATH') || exit;

/** The page visitors use, and the same page as a test page for editors. */
class AIO_Public {
	public static function register(): void {
		add_shortcode('aio_downloader', [self::class, 'shortcode']);
		add_action('template_redirect', [self::class, 'never_cache_test_page']);
		wp_register_style('aio-public', AIO_Assets::url('css/public.css'), [], AIO_Assets::version('css/public.css'));
		wp_register_script_module('aio-public', AIO_Assets::url('js/public.js'), array_map(fn($name) => "#aio/$name", array_keys(AIO_Assets::CORE)), AIO_Assets::version('js/public.js'));
	}

	public static function shortcode($attributes): string {
		$console = AIO_Schema::slug((string) (shortcode_atts(['console' => ''], $attributes)['console'])); // "Wii U" is wii-u.
		wp_enqueue_style('aio-public');
		AIO_Fonts::enqueue('aio-public');
		wp_enqueue_script('aio-jszip');
		wp_enqueue_script_module('aio-public');

		$config = AIO_Assets::config() + ['console' => $console, 'draft' => false, 'texts' => (object) AIO_Settings::get('texts')];
		$test = self::test_console();
		if ($test !== '') {
			$config = ['console' => $test, 'draft' => true, 'nonce' => wp_create_nonce('wp_rest'), 'newNonce' => AIO_Assets::new_nonce_url()] + $config;
		}
		// The same built-in texts are in texts.js. They are needed here because the scripts may never load.
		$texts = AIO_Settings::get('texts') + [
			'loading' => 'Loading the downloads...',
			'noScript' => 'This page needs JavaScript.',
			'notStarted' => 'The downloads could not be loaded. Please reload the page or try another browser.',
		];
		return sprintf(
			'<div class="aio" data-config="%s"><p class="aio-status" data-later="%s">%s</p><noscript><p>%s</p></noscript></div>',
			AIO_Assets::json($config), esc_attr($texts['notStarted']), esc_html($texts['loading']), esc_html($texts['noScript'])
		) . wp_get_inline_script_tag(<<<'JS'
			setTimeout(function () {
				document.querySelectorAll('.aio:not([data-started]) .aio-status').forEach(function (node) {
					node.textContent = node.dataset.later;
				});
			}, 15000);
			JS);
	}

	public static function never_cache_test_page(): void {
		if (self::test_console() !== '') {
			defined('DONOTCACHEPAGE') || define('DONOTCACHEPAGE', true); // For caching plugins.
			nocache_headers();
		}
	}

	/** The console whose draft is shown. Empty for everyone who may not edit it. */
	private static function test_console(): string {
		$slug = AIO_Schema::slug((string) wp_unslash(is_string($_GET['aio_test'] ?? null) ? $_GET['aio_test'] : ''));
		return $slug !== '' && AIO_Access::can_edit($slug) ? $slug : '';
	}
}
