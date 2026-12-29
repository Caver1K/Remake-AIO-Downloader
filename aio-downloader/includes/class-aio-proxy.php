<?php
defined('ABSPATH') || exit;

/** Passes a file on to the visitor and adds the CORS header its host does not send. */
class AIO_Proxy {
	const RETRY_AFTER = 5;

	/**
	 * Sends the file, or a readable error, and ends the request.
	 * @param string $have The hash of the visitor's own copy. If that is still the newest one, nothing is sent.
	 */
	public static function stream(array $target, string $have = ''): void {
		if ($target['zip'] !== '') { // Editors have no limit.
			$refused = AIO_Limit::may_start($target['zip']) ?? (AIO_Limit::take_place() ? null : self::busy());
			if ($refused) {
				self::fail($refused);
			}
		}
		$entry = self::with_slot(fn() => AIO_Cache::get($target), false);
		$file = is_wp_error($entry) ? null : @fopen($entry['path'], 'rb');
		if (!is_wp_error($entry) && !$file) { // Replaced by a newer copy just now.
			$entry = AIO_Cache::find($target['key']);
			$file = $entry ? @fopen($entry['path'], 'rb') : null;
			$entry = $file ? $entry : self::busy();
		}
		if (is_wp_error($entry)) {
			self::fail($entry);
		}
		if (!empty($entry['unsure'])) {
			header("X-AIO-Unsure: {$entry['age']}"); // The page warns about it.
		}
		if ($have !== '' && $have === $entry['hash']) {
			status_header(204);
			self::common_headers();
			exit;
		}
		$refused = $target['zip'] === '' ? null : AIO_Limit::count_file($target['zip'], $target['key']);
		if ($refused) {
			self::fail($refused);
		}

		self::long_task(true); // So the traffic is counted as well if the visitor leaves.
		if (function_exists('ini_set')) {
			ini_set('zlib.output_compression', '0');
		}
		while (ob_get_level()) {
			ob_end_clean();
		}
		self::headers($entry);
		$sent = 0;
		while (!feof($file) && !connection_aborted()) {
			$bytes = fread($file, 65536);
			echo $bytes;
			flush();
			$sent += strlen($bytes);
		}
		AIO_Traffic::add($target['name'], $sent, 0, 1);
		exit;
	}

	/** Some hosting panels switch these PHP functions off. Then the server's own limits apply. */
	public static function long_task(bool $even_if_visitor_leaves): void {
		if (function_exists('set_time_limit')) {
			set_time_limit(0);
		}
		if (function_exists('ignore_user_abort')) {
			ignore_user_abort($even_if_visitor_leaves);
		}
	}

	/**
	 * Only a few files at once, so the rest of the site stays fast.
	 * @param bool $release false keeps the place until the request ends
	 */
	public static function with_slot(callable $task, bool $release = true) {
		for ($slot = 1; $slot <= AIO_Settings::get('proxy_slots'); $slot++) {
			$lock = self::lock("slot $slot");
			if ($lock !== null) {
				$result = $task();
				if ($release) {
					self::unlock($lock);
				}
				return $result;
			}
		}
		return self::busy();
	}

	/**
	 * A lock for all requests of this site. The database frees it when the request ends, even after a crash.
	 * @param int $wait Seconds to wait for it.
	 * @return ?string Something for unlock(), or null if someone else has it.
	 */
	public static function lock(string $what, int $wait = 0): ?string {
		global $wpdb;
		$name = 'aio_' . md5(DB_NAME . $wpdb->prefix . $what);
		return $wpdb->get_var($wpdb->prepare('SELECT GET_LOCK(%s, %d)', $name, $wait)) === '1' ? $name : null;
	}

	public static function unlock(string $lock): void {
		global $wpdb;
		$wpdb->get_var($wpdb->prepare('SELECT RELEASE_LOCK(%s)', $lock));
	}

	private static function headers(array $entry): void {
		$filename = $entry['filename'];
		status_header(200);
		self::common_headers();
		// Always a plain file. Otherwise a page from another host could run on this site.
		header('Content-Type: application/octet-stream');
		header('Content-Disposition: attachment; filename="download"' . ($filename === '' ? '' : "; filename*=UTF-8''" . rawurlencode($filename)));
		header("Content-Length: {$entry['size']}");
		header("X-AIO-Hash: {$entry['hash']}");
	}

	private static function common_headers(): void {
		header('Access-Control-Allow-Origin: ' . self::origin());
		header('Vary: Origin');
		header('Cache-Control: no-store, max-age=0');
		header('X-Content-Type-Options: nosniff');
	}

	/** This site's own address, the only one that may read the reply. */
	public static function origin(): string {
		$home = parse_url(home_url());
		return $home['scheme'] . '://' . $home['host'] . (isset($home['port']) ? ":{$home['port']}" : '');
	}

	private static function busy(): WP_Error {
		return new WP_Error('aio_busy', 'This site is busy with other downloads.', ['status' => 503]);
	}

	private static function fail(WP_Error $error): void {
		$data = $error->get_error_data();
		status_header($data['status']);
		self::common_headers();
		if ($data['status'] === 503) {
			header('Retry-After: ' . self::RETRY_AFTER);
		}
		if (isset($data['seconds'])) {
			header("Retry-After: {$data['seconds']}");
		}
		header('Content-Type: application/json; charset=utf-8');
		echo wp_json_encode(['code' => $error->get_error_code(), 'message' => $error->get_error_message(), 'data' => $data]);
		exit;
	}
}
