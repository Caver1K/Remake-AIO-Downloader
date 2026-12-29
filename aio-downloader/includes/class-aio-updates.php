<?php
defined('ABSPATH') || exit;

/**
 * Updates of the plugin itself. WordPress looks for them twice a day and shows them under "Plugins", like all others.
 * Because of "Update URI" in the main file it asks here instead of wordpress.org.
 */
class AIO_Updates {
	const REPO = 'Caver1K/Remake-AIO-Downloader';
	const SLUG = 'aio-downloader';

	public static function register(): void {
		if (self::is_local()) {
			return;
		}
		add_filter('update_plugins_github.com', [self::class, 'offer'], 10, 3);
		add_filter('plugins_api', [self::class, 'details'], 10, 3);
	}

	/** The local site uses the files of the repository. An update would overwrite them. */
	private static function is_local(): bool {
		return defined('AIO_DEV_ALLOW_HOST');
	}

	/** The newest release, or null. */
	private static function release(): ?array {
		$release = AIO_Rest::resolver(true, true)->release(self::REPO, false);
		if (is_wp_error($release)) {
			return null;
		}
		$version = ltrim($release['version'], 'v');
		$file = array_column($release['assets'], null, 'name')[self::SLUG . "-$version.zip"] ?? null;
		// WordPress runs what is in this file, so it has to be from our own releases.
		return $file && str_starts_with($file['url'], 'https://github.com/' . self::REPO . '/releases/download/')
			? ['version' => $version, 'package' => $file['url'], 'notes' => $release['notes']] : null;
	}

	/** Tells WordPress the newest version. It compares the versions itself. */
	public static function offer($update, array $plugin, string $file) {
		if ($file !== plugin_basename(AIO_FILE)) {
			return $update;
		}
		$release = self::release();
		return !$release ? $update : [
			'slug' => self::SLUG,
			'version' => $release['version'],
			'url' => 'https://github.com/' . self::REPO . '/releases',
			'package' => $release['package'],
		];
	}

	/** What "View details" shows. */
	public static function details($result, string $action, $args) {
		if ($action !== 'plugin_information' || ($args->slug ?? '') !== self::SLUG) {
			return $result;
		}
		$release = self::release();
		if (!$release) {
			return new WP_Error('aio_github_down', 'GitHub could not be reached. Try again in a few minutes.');
		}
		return (object) [
			'name' => 'AIO Downloader',
			'slug' => self::SLUG,
			'version' => $release['version'],
			'homepage' => 'https://github.com/' . self::REPO,
			'download_link' => $release['package'],
			'sections' => ['changelog' => self::changes($release['notes'])],
		];
	}

	/** The points of the changelog. Of its markup only **bold** is used. */
	private static function changes(string $notes): string {
		preg_match_all('/^- (.+)$/m', str_replace(["\r", '`'], '', $notes), $points);
		return '<ul>' . implode('', array_map(fn($point) => '<li>' . preg_replace('/\*\*(.+?)\*\*/', '<strong>$1</strong>', esc_html($point)) . '</li>', $points[1])) . '</ul>';
	}

	/**
	 * For the settings.
	 * @return array{version: string, newest: string, local: bool, update: string, look: string} newest: "" if it is not known,
	 *   update and look: addresses, "" if this person may not update plugins
	 */
	public static function state(): array {
		$file = plugin_basename(AIO_FILE);
		$known = get_site_transient('update_plugins');
		$newest = $known->response[$file]->new_version ?? $known->no_update[$file]->new_version ?? '';
		$may = current_user_can('update_plugins');
		return [
			'version' => AIO_VERSION,
			'newest' => $newest !== '' && version_compare($newest, AIO_VERSION, '>') ? $newest : ($newest === '' ? '' : AIO_VERSION),
			'local' => self::is_local(),
			'update' => $may ? add_query_arg(['action' => 'upgrade-plugin', 'plugin' => rawurlencode($file), '_wpnonce' => wp_create_nonce("upgrade-plugin_$file")], self_admin_url('update.php')) : '',
			'look' => $may ? self_admin_url('update-core.php?force-check=1') : '',
		];
	}
}
