<?php
defined('ABSPATH') || exit;

/** Asks another host for a file. Every address, also after a redirect, goes through the guard. */
class AIO_Fetch {
	const MAX_REDIRECTS = 5;
	/** How much of a file is needed to see what it is. */
	const START = 2048;
	/** Files that are never plain text. The same as in download.js. */
	const PROGRAMS = '/\.(exe|msi|dll|dmg|appimage|deb|rpm|jar|apk|wad|dol|elf|rpx|wuhb|cia|3dsx|nds|nro)$/i';
	/** The same as in archive.js. */
	const PAGE_START = '/^\s*(<\?xml[^>]*>\s*|<!--((?!-->)[\s\S])*-->\s*)*<(!doctype\s+html|html|head|body|title|meta|script)\b/i';

	/**
	 * @param callable $on_start (status, headers) -> false to stop. Called once, for the final reply only.
	 * @param callable $on_data  (bytes) -> false to stop.
	 * @return array{status: int, headers: array, error: string}|WP_Error error is "" if everything arrived
	 */
	public static function run(string $url, callable $on_start, callable $on_data, array $request_headers = []) {
		for ($hop = 0; $hop <= self::MAX_REDIRECTS; $hop++) {
			$url = AIO_Url_Guard::dev_url($url);
			$target = AIO_Url_Guard::check($url);
			if (is_wp_error($target)) {
				return $target;
			}
			$reply = self::request($url, $target, $on_start, $on_data, $request_headers);
			if (!self::is_redirect($reply)) {
				return $reply;
			}
			$url = WP_Http::make_absolute_url($reply['headers']['location'], $url);
		}
		return ['status' => 0, 'headers' => [], 'error' => 'too many redirects'];
	}

	private static function request(string $url, array $target, callable $on_start, callable $on_data, array $request_headers): array {
		$status = 0;
		$headers = [];
		$started = false;
		$curl = curl_init($url);
		curl_setopt_array($curl, [
			CURLOPT_FOLLOWLOCATION => false,
			CURLOPT_SUPPRESS_CONNECT_HEADERS => true, // Behind an outgoing proxy, its own "200" would look like the start of the file.
			CURLOPT_PROTOCOLS => AIO_Url_Guard::is_dev_host($url) ? CURLPROTO_HTTP : CURLPROTO_HTTPS,
			// Use exactly the address that was checked.
			CURLOPT_RESOLVE => ["{$target['host']}:{$target['port']}:" . (str_contains($target['ip'], ':') ? "[{$target['ip']}]" : $target['ip'])],
			CURLOPT_CONNECTTIMEOUT => 15,
			CURLOPT_LOW_SPEED_LIMIT => 1024,
			CURLOPT_LOW_SPEED_TIME => 30,
			CURLOPT_USERAGENT => 'AIO-Downloader',
			CURLOPT_HTTPHEADER => ['Accept: */*', 'Accept-Encoding: identity', 'Cache-Control: no-cache', ...$request_headers],
			CURLOPT_HEADERFUNCTION => function ($curl, string $line) use (&$status, &$headers, &$started, $on_start) {
				if (preg_match('~^HTTP/\S+ (\d+)~', $line, $m)) {
					$status = (int) $m[1];
					$headers = [];
				} elseif (str_contains($line, ':')) {
					[$name, $value] = explode(':', $line, 2);
					$headers[strtolower(trim($name))] = trim($value);
				} elseif (trim($line) === '' && $status >= 200 && !self::is_redirect(['status' => $status, 'headers' => $headers])) {
					$started = true;
					if ($on_start($status, $headers) === false) {
						return -1;
					}
				}
				return strlen($line);
			},
			CURLOPT_WRITEFUNCTION => function ($curl, string $bytes) use (&$started, $on_data) {
				return !$started || $on_data($bytes) !== false ? strlen($bytes) : -1;
			},
		]);
		curl_exec($curl);
		return ['status' => $status, 'headers' => $headers, 'error' => curl_error($curl)];
	}

	/**
	 * Tries an address without downloading all of it.
	 * @param bool $like_browser Ask like the visitor's browser would, because some hosts refuse that.
	 * @return array{ok: bool, status: int, size: ?int, cors: bool, filename: string, message: string}
	 */
	public static function probe(string $url, bool $like_browser = false): array {
		$start = '';
		$browser = ['Sec-Fetch-Site: cross-site', 'Sec-Fetch-Mode: cors', 'Sec-Fetch-Dest: empty'];
		$reply = self::run($url, fn($status) => null, function (string $bytes) use (&$start) {
			$start .= $bytes;
			return strlen($start) < self::START;
		}, ['Range: bytes=0-' . (self::START - 1), 'Origin: ' . AIO_Proxy::origin(), ...($like_browser ? $browser : [])]);

		$result = ['ok' => false, 'status' => 0, 'size' => null, 'cors' => false, 'filename' => '', 'message' => ''];
		if (is_wp_error($reply)) {
			return ['message' => $reply->get_error_message()] + $result;
		}
		$headers = $reply['headers'];
		$result['status'] = $reply['status'];
		$size = preg_match('~/(\d+)$~', $headers['content-range'] ?? '', $m) ? $m[1] : ($reply['status'] === 200 ? $headers['content-length'] ?? null : null);
		$result['size'] = $size === null ? null : (int) $size;
		$result['cors'] = in_array($headers['access-control-allow-origin'] ?? '', ['*', AIO_Proxy::origin()], true);
		$result['filename'] = self::announced_name($headers['content-disposition'] ?? '');

		if (!in_array($reply['status'], [200, 206], true)) {
			$result['message'] = self::why($reply);
		} else {
			$result['message'] = self::wrong_content($start, $headers, $result['filename'] ?: (string) parse_url($url, PHP_URL_PATH));
			$result['ok'] = $result['message'] === '';
		}
		return $result;
	}

	/** A failed reply in plain words. */
	public static function why(array $reply): string {
		if ($reply['status'] >= 500) {
			return "The website this file comes from is not working right now (error {$reply['status']}). Try again in a few minutes.";
		}
		if ($reply['status'] !== 200 && $reply['status'] !== 0) {
			return "The host answered with error {$reply['status']}.";
		}
		return preg_match('/too slow|timed out/i', $reply['error']) ? 'The website this file comes from is too slow or down right now. Try again in a few minutes.'
			: ($reply['status'] ? "The download from the host broke off ({$reply['error']})." : "The host could not be reached ({$reply['error']}).");
	}

	const WEB_PAGE = 'The host sent a web page instead of the file. The link may be wrong, or the file was downloaded too often.';

	/** Hosts often send an explanation instead of the file, with status 200. @return string What is wrong, or "". */
	public static function wrong_content(string $start, array $headers, string $filename): string {
		if ($start === '') {
			return 'The host sent an empty file.';
		}
		// Some hosts call programs text/html as well. Those have zero bytes, texts do not.
		$says_page = str_starts_with(strtolower($headers['content-type'] ?? ''), 'text/html') && !str_contains($start, "\0");
		if (($says_page || preg_match(self::PAGE_START, $start)) && !preg_match('/\.html?$/i', $filename)) {
			return self::WEB_PAGE;
		}
		if (preg_match('/\.(zip|7z|rar|tar\.gz|tgz)$/i', $filename) && !preg_match('/^(PK\x03\x04|PK\x05\x06|7z\xBC\xAF\x27\x1C|Rar!\x1A\x07|\x1F\x8B)/', $start)) {
			return 'The host sent something that is not an archive. The link may be wrong, or the file was downloaded too often.';
		}
		if (preg_match(self::PROGRAMS, $filename) && !preg_match('/[\x00-\x08\x0E-\x1F]/', $start)) {
			return 'The host sent a text instead of the file. The link may be wrong, or the file was downloaded too often.';
		}
		return '';
	}

	/** The file name a host sends along, or "". */
	public static function announced_name(string $disposition): string {
		if (preg_match("/filename\*=UTF-8''([^;]+)/i", $disposition, $m)) {
			return AIO_Resolver::safe_name(rawurldecode($m[1]));
		}
		return preg_match('/filename="?([^";]+)/i', $disposition, $m) ? AIO_Resolver::safe_name(rawurldecode($m[1])) : '';
	}

	private static function is_redirect(array $reply): bool {
		return in_array($reply['status'], [301, 302, 303, 307, 308], true) && isset($reply['headers']['location']);
	}
}
