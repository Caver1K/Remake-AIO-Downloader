<?php
defined('ABSPATH') || exit;

/** Finds the current address of a download. */
class AIO_Resolver {
	const GITHUB = 'https://api.github.com/repos/';

	/** @param callable $http (url, headers) -> ['status' => int, 'body' => string], status 0 if there was no answer */
	public function __construct(private $http) {}

	/** @return array{url: string, filename: string, version: string, proxy: bool}|WP_Error filename can be "" if the proxy finds it out */
	public function resolve(array $item, string $system) {
		$source = self::source_for($item, $system);
		if (!$source) {
			return self::error('aio_no_source', 'There is no file for this system.', 404);
		}
		$found = $this->source($source);
		if (!is_wp_error($found) && $found['filename'] === '' && !$found['proxy']) {
			$found['filename'] = $item['name'];
		}
		return $found;
	}

	public static function source_for(array $item, string $system): ?array {
		return $item['sources'][$system] ?? $item['sources']['any'] ?? null;
	}

	/** Does it always go through this site? Google refuses downloads that a page of another website starts, GitHub sends no CORS header. */
	public static function needs_proxy(array $source): bool {
		return in_array($source['type'], ['github', 'drive'], true) || !empty($source['proxy']);
	}

	private function source(array $s) {
		switch ($s['type']) {
			case 'osc':
				// The shop's servers keep files for hours, but only per address.
				return self::found("https://hbb1.oscwii.org/api/contents/{$s['slug']}/{$s['slug']}.zip?t=" . self::unique(), "{$s['slug']}.zip");
			case 'hbas':
				// Without "?t=": that asks its main server, which is often too slow (error 504). Browsers compare the checksum in its app list.
				return self::found("https://{$s['store']}.cdn.fortheusers.org/zips/{$s['slug']}.zip", "{$s['slug']}.zip");
			case 'github':
				return $this->github($s);
			case 'drive':
				return self::found("https://drive.usercontent.google.com/download?id={$s['fileId']}&export=download&confirm=t", '', '', true);
			default:
				$url = $s['url'];
				if ($s['fresh']) {
					$url .= (str_contains($url, '?') ? '&' : '?') . 't=' . self::unique();
				}
				return self::found($url, self::name_from($s['url']), '', $s['proxy']);
		}
	}

	private function github(array $s) {
		$release = $this->release($s['repo'], $s['prerelease']);
		if (is_wp_error($release)) {
			return $release;
		}
		$names = array_column($release['assets'], 'name');
		$test = '/^' . str_replace('\*', '.*', preg_quote($s['asset'], '/')) . '$/i';
		$matches = array_values(array_filter($release['assets'], fn($file) => preg_match($test, $file['name'])));
		if (!$matches) {
			return self::error('aio_no_match', "The newest release of {$s['repo']} ({$release['version']}) has no file like \"{$s['asset']}\". It has: " . implode(', ', $names), 502);
		}
		if (count($matches) > 1) {
			return self::error('aio_many_matches', "\"{$s['asset']}\" fits more than one file: " . implode(', ', array_column($matches, 'name')), 502);
		}
		return self::found($matches[0]['url'], $matches[0]['name'], $release['version'], true);
	}

	/**
	 * The newest release. Also used by the panel to choose a file.
	 * @return array{version: string, notes: string, assets: array{name: string, size: int, url: string}[]}|WP_Error
	 */
	public function release(string $repo, bool $prerelease) {
		$headers = ['Accept' => 'application/vnd.github+json', 'X-GitHub-Api-Version' => '2022-11-28', 'User-Agent' => 'AIO-Downloader'];
		$reply = ($this->http)(self::GITHUB . $repo . ($prerelease ? '/releases?per_page=10' : '/releases/latest'), $headers);
		$data = json_decode($reply['body'], true);

		switch ($reply['status']) {
			case 200:
				break;
			case 401:
				return self::error('aio_github_token', 'GitHub refused the token. It has probably ended. Please save a new one in the settings.', 502);
			case 403:
			case 429:
				return self::error('aio_github_limit', 'GitHub refused the request, probably because the hourly limit is reached. Try again later, or save a GitHub token in the settings.', 502);
			case 404:
				return self::error('aio_github_missing', "GitHub has no release for $repo.", 502);
			default:
				return self::error('aio_github_down', "GitHub could not be reached" . ($reply['status'] ? " (error {$reply['status']})" : '') . '. Try again in a few minutes.', 502);
		}
		if ($prerelease) {
			$data = array_values(array_filter((array) $data, fn($r) => empty($r['draft'])))[0] ?? null;
		}
		if (!isset($data['tag_name'])) {
			return self::error('aio_github_missing', "GitHub has no release for $repo.", 502);
		}
		return [
			'version' => $data['tag_name'],
			'notes' => $data['body'] ?? '',
			'assets' => array_map(fn($a) => ['name' => $a['name'], 'size' => $a['size'], 'url' => $a['browser_download_url']], $data['assets'] ?? []),
		];
	}

	private static function found(string $url, string $filename, string $version = '', bool $proxy = false): array {
		return ['url' => $url, 'filename' => self::safe_name($filename), 'version' => $version, 'proxy' => $proxy];
	}

	/** The last part of an address. SourceForge puts "/download" behind the real name. */
	private static function name_from(string $url): string {
		$parts = explode('/', trim((string) parse_url($url, PHP_URL_PATH), '/'));
		$name = array_pop($parts);
		if ($name === 'download' && $parts) {
			$name = array_pop($parts);
		}
		return rawurldecode($name);
	}

	public static function safe_name(string $name): string {
		if (!preg_match('//u', $name)) { // Not UTF-8, so it could not be sent to the browser.
			$name = preg_replace('/[^\x20-\x7E]+/', '_', $name);
		}
		return trim(preg_replace('~[\\\\/:*?"<>|\x00-\x1F]+~', '_', $name), ' .');
	}

	private static function unique(): string {
		return (string) (int) (microtime(true) * 1000);
	}

	private static function error(string $code, string $message, int $status): WP_Error {
		return new WP_Error($code, $message, ['status' => $status]);
	}
}
