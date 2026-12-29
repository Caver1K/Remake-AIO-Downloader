<?php
defined('ABSPATH') || exit;

/**
 * Keeps the files that go through this site, so they are fetched once for all visitors.
 * After 5 minutes the host is asked whether there is a newer file, which costs nearly no traffic.
 * A host that cannot tell sends the whole file again.
 *
 * Each copy is a data file and a small .json file that describes it:
 * url, filename, version, etag, modified, time of the last check (in milliseconds), file, size, hash.
 */
class AIO_Cache {
	const CHECK = 5 * MINUTE_IN_SECONDS;
	/** So long a copy is good enough while its host has a problem. */
	const SECONDS = 8 * HOUR_IN_SECONDS;
	const UNUSED = 30 * DAY_IN_SECONDS;
	/** Always left free on the disk for everything else on the server. */
	const RESERVE = 200 * MB_IN_BYTES;

	/** One place per source. Drafts, the live list and all systems share it if they use the same source. */
	public static function key(array $source): string {
		global $wpdb;
		unset($source['unpack']);
		ksort($source);
		return hash_hmac('sha256', $wpdb->prefix . wp_json_encode($source), wp_salt('auth') . 'aio-cache');
	}

	/** uninstall.php deletes this folder too. */
	public static function dir(): string {
		global $wpdb;
		return wp_upload_dir(null, false)['basedir'] . "/aio-downloader-cache/{$wpdb->prefix}files";
	}

	/** @return ?array The copy, however old it is, with its age in seconds. Null if it is missing or damaged. */
	public static function find(string $key): ?array {
		$entry = json_decode((string) @file_get_contents(self::dir() . "/$key.json"), true);
		$path = self::dir() . '/' . ($entry['file'] ?? '');
		if (!$entry || !is_file($path) || filesize($path) !== ($entry['size'] ?? -1) || !isset($entry['hash'])) {
			return null;
		}
		if ($entry['time'] > self::now() + MINUTE_IN_SECONDS * 1000) { // The clock was wrong back then, so nobody knows how old it is.
			$entry['time'] = 0;
		}
		return ['path' => $path, 'age' => max(0, intdiv(self::now() - $entry['time'], 1000))] + $entry;
	}

	public static function is_fresh(?array $entry): bool {
		return $entry !== null && $entry['age'] < self::CHECK;
	}

	/**
	 * A copy that was made after the given moment. If there is none, the file is fetched.
	 * @param array{url: string, filename: string, version: string, key: string, newer: int, whole: bool, name: string} $target whole: do not ask whether it changed
	 * @return array|WP_Error With "unsure" if the host could not say whether there is a newer file.
	 */
	public static function get(array $target) {
		$entry = self::find($target['key']);
		if ($entry && $entry['time'] > $target['newer']) {
			return $entry;
		}
		$lock = AIO_Proxy::lock($target['key'], $entry ? 5 : 0); // Asking for a newer version is quick, a first download is not.
		if ($lock === null) {
			return new WP_Error('aio_busy', 'This file is being updated for someone else.', ['status' => 503]);
		}
		$entry = self::find($target['key']); // Someone else may have been faster.
		if (!$entry || $entry['time'] <= $target['newer']) {
			$new = self::failed_before($target) ?? self::update($target, $entry);
			AIO_Links::note($target['key'], $new);
			// The host has a problem, but this file was the newest not long ago. Never if a newer one is known.
			$entry = is_wp_error($new) && empty($new->get_error_data()['newer']) && self::is_usable($entry) && self::is_same($target, $entry) ? ['unsure' => true] + $entry : $new;
		}
		AIO_Proxy::unlock($lock);
		return $entry;
	}

	/** Good enough while its host has a problem? */
	public static function is_usable(?array $entry): bool {
		return $entry !== null && $entry['age'] < self::SECONDS;
	}

	/** Is this copy from the address we want now? A new version on GitHub has another one. */
	private static function is_same(array $target, ?array $entry): bool {
		$plain = fn(string $url) => preg_replace('/([?&])t=\d+$/', '', $url); // Without the part that is new every time.
		return $entry !== null && !$target['whole'] && $plain($entry['url']) === $plain($target['url']);
	}

	private static function failure_name(array $target): string {
		return 'aio_failed_' . md5($target['key'] . $target['url']);
	}

	/** A file that just failed is not fetched again for everyone who asks. */
	private static function failed_before(array $target): ?WP_Error {
		$failure = $target['whole'] ? false : get_transient(self::failure_name($target));
		return $failure ? new WP_Error(...$failure) : null;
	}

	/** @return array|WP_Error */
	private static function update(array $target, ?array $old) {
		AIO_Proxy::long_task(true); // The next visitor can use it, even if this one leaves.
		self::prepare_folder();

		$limit = AIO_Settings::get('max_mb') * MB_IN_BYTES;
		$too_big = new WP_Error('aio_too_big', 'The file is larger than the limit of ' . AIO_Settings::get('max_mb') . ' MB.', ['status' => 502]);
		$full = new WP_Error('aio_disk_full', "This site's disk is nearly full, so the file could not be stored.", ['status' => 500]);
		$refused = null;
		$name = $target['key'] . '-' . bin2hex(random_bytes(6));
		$part = self::dir() . "/$name.part";
		$file = @fopen($part, 'wb');
		if (!$file) {
			return self::not_saved();
		}

		$received = 0;
		$start = '';
		$hash = hash_init('sha256');
		$question = self::only_if_changed($target, $old);
		$unchanged = false;
		$newer = false; // The host has another file than the one stored here.
		$reply = AIO_Fetch::run($target['url'],
			function (int $status, array $headers) use ($limit, $too_big, $full, $old, $target, &$refused, &$unchanged, &$newer) {
				$size = (int) ($headers['content-length'] ?? 0);
				// Google Drive sends everything whatever it is asked, but says first what it is going to send.
				$dated = $status === 200 && self::is_same($target, $old) && ($headers['last-modified'] ?? '') !== '';
				$unchanged = $dated && $size === $old['size'] && $headers['last-modified'] === $old['modified'] && ($headers['etag'] ?? '') === $old['etag'];
				if ($unchanged) {
					return false;
				}
				$newer = $dated && $headers['last-modified'] !== $old['modified'];
				if ($status === 200 && $size > $limit) {
					$refused = $too_big;
				} elseif ($status === 200 && !self::has_room($size)) {
					$refused = $full;
				}
				return $status === 200 && !$refused;
			},
			function (string $bytes) use ($limit, $too_big, $full, $file, $hash, &$refused, &$received, &$start) {
				hash_update($hash, $bytes);
				$before = $received;
				$received += strlen($bytes);
				if ($received > $limit) {
					$refused = $too_big;
				} elseif (fwrite($file, $bytes) !== strlen($bytes)) {
					$refused = self::not_saved();
				} elseif (intdiv($before, 16 * MB_IN_BYTES) !== intdiv($received, 16 * MB_IN_BYTES) && !self::has_room(0)) {
					$refused = $full;
				}
				if (strlen($start) < AIO_Fetch::START) {
					$start = substr($start . $bytes, 0, AIO_Fetch::START);
				}
				return !$refused;
			},
			$question
		);
		AIO_Traffic::add($target['name'], 0, $received);
		if (!fclose($file)) {
			$refused ??= self::not_saved();
		}

		if ($unchanged || ($old && !is_wp_error($reply) && $reply['status'] === 304)) {
			unlink($part);
			return self::describe($target['key'], $old);
		}
		$headers = $reply instanceof WP_Error ? [] : $reply['headers'];
		$filename = $target['filename'] ?: AIO_Fetch::announced_name($headers['content-disposition'] ?? '');
		$error = $refused ?? self::problem($target['url'], $reply, $start, $filename) ?? self::incomplete($part, $start);
		if ($error) {
			unlink($part);
			$error = new WP_Error($error->get_error_code(), $error->get_error_message(), ['newer' => $newer] + (array) $error->get_error_data());
			set_transient(self::failure_name($target), [$error->get_error_code(), $error->get_error_message(), $error->get_error_data()], $received > MB_IN_BYTES ? 2 * MINUTE_IN_SECONDS : 10);
			return $error;
		}
		rename($part, self::dir() . "/$name.bin");
		$entry = self::describe($target['key'], [
			'url' => $target['url'],
			'filename' => $filename,
			'version' => $target['version'],
			'etag' => $headers['etag'] ?? '',
			'modified' => $headers['last-modified'] ?? '',
			'file' => "$name.bin",
			'size' => $received,
			'hash' => hash_final($hash),
		]);
		foreach (is_wp_error($entry) ? [] : glob(self::dir() . "/{$target['key']}-*.bin") as $path) {
			if ($path !== $entry['path']) {
				@unlink($path);
			}
		}
		self::tidy();
		return $entry;
	}

	private static function problem(string $url, $reply, string $start, string $filename): ?WP_Error {
		if (is_wp_error($reply)) {
			return $reply;
		}
		if ($reply['status'] !== 200 || $reply['error'] !== '') {
			error_log("AIO Downloader: $url failed with status {$reply['status']} {$reply['error']}");
			return new WP_Error('aio_upstream', AIO_Fetch::why($reply), ['status' => 502, 'upstreamStatus' => $reply['status']]);
		}
		$wrong = AIO_Fetch::wrong_content($start, $reply['headers'], $filename);
		return $wrong === '' ? null : new WP_Error('aio_wrong_content', $wrong, ['status' => 502]);
	}

	/** Hosts that announce no size can stop in the middle without anyone noticing. Zip and 7z tell where they end. */
	private static function incomplete(string $path, string $start): ?WP_Error {
		clearstatcache(true, $path);
		$size = filesize($path);
		$fine = true;
		if (str_starts_with($start, "PK\x03\x04")) {
			$fine = str_contains((string) file_get_contents($path, false, null, max(0, $size - 65557)), "PK\x05\x06");
		} elseif (str_starts_with($start, "7z\xBC\xAF\x27\x1C") && strlen($start) >= 32) {
			['offset' => $offset, 'length' => $length] = unpack('Poffset/Plength', $start, 12);
			$fine = 32 + $offset + $length <= $size;
		}
		return $fine ? null : new WP_Error('aio_damaged', 'The archive from the host is damaged or incomplete.', ['status' => 502]);
	}

	/** @param int|float|false|null $free Bytes free on the disk, false if the server does not tell. */
	public static function has_room(int $size, $free = null): bool {
		$free ??= function_exists('disk_free_space') ? @disk_free_space(self::dir()) : false;
		return $free === false || $free - $size > self::RESERVE;
	}

	/** Lets the host answer "not changed" instead of sending the same file again. */
	private static function only_if_changed(array $target, ?array $old): array {
		if (!self::is_same($target, $old)) {
			return [];
		}
		// Not "If-Modified-Since": if a file was replaced by one with an older date, hosts answer "not changed".
		return $old['etag'] !== '' ? ["If-None-Match: {$old['etag']}"] : [];
	}

	/** Writes the .json file in one go, so nobody ever reads half of it. */
	private static function describe(string $key, array $entry) {
		$entry = array_diff_key($entry, ['path' => 1, 'age' => 1]);
		$entry['time'] = self::now();
		$path = self::dir() . "/$key.json";
		$text = wp_json_encode($entry, JSON_INVALID_UTF8_SUBSTITUTE);
		if (@file_put_contents("$path.part", $text) !== strlen($text) || !rename("$path.part", $path)) {
			return self::not_saved();
		}
		return self::find($key) ?? self::not_saved();
	}

	private static function prepare_folder(): void {
		$dir = self::dir();
		if (!is_file("$dir/index.php")) {
			wp_mkdir_p($dir);
			@file_put_contents("$dir/.htaccess", "Require all denied\n");
			@file_put_contents("$dir/index.php", "<?php\n");
		}
	}

	/** The total size of all copies. */
	public static function size(): int {
		return array_sum(array_map(fn($path) => (int) @filesize($path), glob(self::dir() . '/*.bin')));
	}

	public static function clear(): void {
		array_map('unlink', [...glob(self::dir() . '/*.json'), ...glob(self::dir() . '/*.bin')]);
	}

	/**
	 * Runs once a day and after every new copy. Deletes what nobody downloaded for 30 days, what no console uses
	 * after one day, what a crash left behind, and the oldest copies if all together are too large.
	 */
	public static function tidy(?int $limit = null): void {
		$limit ??= AIO_Settings::get('cache_mb') * MB_IN_BYTES;
		$wanted = self::used_keys();
		$kept = [];
		foreach (glob(self::dir() . '/*.json') as $path) {
			$key = basename($path, '.json');
			$entry = self::find($key);
			if ($entry && $entry['age'] < (isset($wanted[$key]) ? self::UNUSED : DAY_IN_SECONDS)) {
				$kept[$key] = $entry;
			} else {
				self::delete($key);
			}
		}

		uasort($kept, fn($a, $b) => $b['time'] <=> $a['time']);
		$total = 0;
		foreach ($kept as $key => $entry) {
			$total += $entry['size'];
			if ($total > $limit && $total > $entry['size']) { // The newest one always stays.
				self::delete($key);
				$total -= $entry['size'];
				unset($kept[$key]);
			}
		}

		$files = array_column($kept, 'file');
		foreach ([...glob(self::dir() . '/*.bin'), ...glob(self::dir() . '/*.part')] as $path) {
			// New files may still be waiting for their .json file.
			if (!in_array(basename($path), $files, true) && time() - (int) @filemtime($path) > DAY_IN_SECONDS) {
				@unlink($path);
			}
		}
	}

	/** Every source of every draft and live list. */
	private static function used_keys(): array {
		$keys = [];
		foreach (AIO_Store::list() as ['slug' => $slug]) {
			foreach ([AIO_Store::draft($slug)['data'] ?? [], AIO_Store::live($slug) ?? []] as $data) {
				foreach ($data['items'] ?? [] as $item) {
					foreach ($item['sources'] as $source) {
						$keys[self::key($source)] = true;
					}
				}
			}
		}
		return $keys;
	}

	private static function delete(string $key): void {
		array_map('unlink', [...glob(self::dir() . "/$key.json"), ...glob(self::dir() . "/$key-*.bin")]);
	}

	private static function now(): int {
		return (int) (microtime(true) * 1000);
	}

	private static function not_saved(): WP_Error {
		error_log('AIO Downloader: could not write to ' . self::dir());
		return new WP_Error('aio_not_saved', 'This site could not store the file. Its disk may be full.', ['status' => 500]);
	}
}
