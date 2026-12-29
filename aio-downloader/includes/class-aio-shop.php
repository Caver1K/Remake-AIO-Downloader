<?php
defined('ABSPATH') || exit;

/**
 * Another homebrew store that sends its list and its apps through this site, because its server refuses downloads for other websites.
 * Visitors only name an app. Where it is says the list of the store, so nobody can send this server somewhere else.
 */
class AIO_Shop {
	/** A list is read as a whole, so a huge one could use up the memory. */
	const MOST = 10 * MB_IN_BYTES;
	/** What a visitor's download from the store has in front of its name, see extraItem() in shop.js. */
	const ID = 'osc:';

	/** Does this console send its store through this site? */
	public static function is_on(?array $console): bool {
		return !empty($console['shopProxy']) && !empty($console['shopUrl']) && ($console['shopBrowser'] ?? true);
	}

	/**
	 * The list as it is now, at most 5 minutes old. Like every other file, it is stored here and only fetched again if it changed.
	 * @return array{hash: string, apps: array[]}|WP_Error
	 */
	public static function load(string $url) {
		$key = AIO_Cache::key(['type' => 'shop', 'url' => $url]);
		$copy = AIO_Cache::find($key);
		if (!AIO_Cache::is_fresh($copy)) {
			$copy = AIO_Cache::get(['url' => $url, 'filename' => 'list.json', 'version' => '', 'key' => $key, 'newer' => $copy['time'] ?? 0, 'whole' => false, 'name' => 'Homebrew store: app list']);
		}
		if (is_wp_error($copy)) {
			return $copy;
		}
		$list = $copy['size'] > self::MOST ? null : json_decode((string) @file_get_contents($copy['path']), true);
		$apps = array_values(array_filter(array_map([self::class, 'app'], is_array($list) && array_is_list($list) ? $list : [])));
		return $apps ? ['hash' => $copy['hash'], 'apps' => $apps]
			: new WP_Error('aio_no_list', 'This address has no app list in the format of the Open Shop Channel.', ['status' => 502]);
	}

	/** An app of the store as a download, or null if the store does not have it. @return array|WP_Error|null */
	public static function item(string $url, string $id) {
		$list = self::load($url);
		if (is_wp_error($list)) {
			return $list;
		}
		$app = array_column($list['apps'], null, 'slug')[substr($id, strlen(self::ID))] ?? null;
		return $app ? [
			'name' => mb_substr($app['name'], 0, 100),
			'sources' => ['any' => ['type' => 'url', 'url' => $app['assets']['archive']['url'], 'proxy' => true, 'fresh' => false, 'unpack' => true]],
		] : null;
	}

	/** Only what the page needs, which saves traffic. Null for an entry nobody could download. The same rules as in shop.js. */
	private static function app($app): ?array {
		$text = fn($value) => is_scalar($value) ? (string) $value : '';
		$texts = fn($list) => is_array($list) ? array_values(array_filter($list, 'is_string')) : [];
		$file = $app['assets']['archive'] ?? null;
		if (!is_array($app) || !is_array($file) || $text($app['name'] ?? '') === '' || !preg_match('/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/D', $text($app['slug'] ?? ''))
			|| !preg_match('~^https://[^\s/]~i', $text($file['url'] ?? ''))) {
			return null;
		}
		return [
			'slug' => (string) $app['slug'],
			'name' => (string) $app['name'],
			'version' => $text($app['version'] ?? ''),
			'author' => $text($app['author'] ?? ''),
			'category' => $text($app['category'] ?? ''),
			'downloads' => (int) $text($app['downloads'] ?? 0),
			'description' => ['short' => $text($app['description']['short'] ?? '')],
			'flags' => $texts($app['flags'] ?? []),
			'supported_platforms' => $texts($app['supported_platforms'] ?? []),
			'assets' => [
				'icon' => ['url' => $text($app['assets']['icon']['url'] ?? '')],
				'archive' => ['url' => $file['url'], 'size' => (int) $text($file['size'] ?? 0), 'hash' => $text($file['hash'] ?? '')],
			],
		];
	}
}
