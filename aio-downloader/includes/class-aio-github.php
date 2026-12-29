<?php
defined('ABSPATH') || exit;

/**
 * Asks GitHub, as rarely as possible: its limit counts for all visitors together.
 * - An answer is remembered for 5 minutes, a failure for 2, and only one request at a time asks for the same thing.
 * - After that, GitHub is asked if there is something new. "No" is a few bytes, and with a token it does not count.
 * - Once the limit is reached, nothing is asked until GitHub allows it again.
 * - With several tokens, the next one is only used while the one before is used up or has ended. The last try is without any.
 */
class AIO_Github {
	const LONGEST_PAUSE = HOUR_IN_SECONDS;

	/**
	 * @param bool $ask_now Whatever is remembered. For everything an editor does by hand.
	 * @param bool $spare_tokens Without a token first, not last. Tokens are only used if that is not possible at the moment.
	 */
	public static function ask(string $url, array $headers, bool $ask_now, bool $spare_tokens = false): array {
		$tokens = AIO_Settings::get('github_tokens');
		$limited = false;
		foreach ($spare_tokens ? ['', ...$tokens] : [...$tokens, ''] as $token) {
			$answer = self::ask_with($token, $url, $headers, $ask_now);
			if (!in_array($answer['status'], [401, 403, 429], true)) {
				return $answer;
			}
			$limited = $limited || $answer['status'] !== 401;
		}
		return ['status' => $limited ? 429 : 401, 'body' => ''];
	}

	private static function ask_with(string $token, string $url, array $headers, bool $ask_now): array {
		$who = self::who($token);
		if ($token !== '') {
			$headers['Authorization'] = "Bearer $token";
		}
		$id = md5("$url $who " . AIO_VERSION); // Another version may need more of the answer.
		$now = "aio_gh_now_$id";
		$known = $ask_now ? false : get_transient($now);
		if ($known) {
			return $known;
		}
		if (!$ask_now && get_transient("aio_gh_refused_$who")) {
			return ['status' => 401, 'body' => ''];
		}
		if (get_transient("aio_gh_pause_$who")) {
			return ['status' => 429, 'body' => ''];
		}
		$lock = AIO_Proxy::lock($now, 16);
		if (!$ask_now) { // Someone else may have asked while this request waited.
			foreach (["_transient_$now", "_transient_timeout_$now", 'notoptions'] as $option) {
				wp_cache_delete($option, 'options');
			}
			$known = get_transient($now);
		}
		if (!$known) {
			$known = self::request($url, $headers, "aio_gh_last_$id", $who);
			set_transient($now, $known, $known['status'] === 200 ? 5 * MINUTE_IN_SECONDS : 2 * MINUTE_IN_SECONDS);
		}
		if ($lock !== null) {
			AIO_Proxy::unlock($lock);
		}
		return $known;
	}

	/** @param string $name Where the last good answer is kept, with the mark GitHub gave it. */
	private static function request(string $url, array $headers, string $name, string $who): array {
		$last = get_transient($name);
		if ($last) {
			$headers['If-None-Match'] = $last['etag'];
		}
		$reply = wp_remote_get($url, ['headers' => $headers, 'timeout' => 15]);
		if (is_wp_error($reply)) {
			error_log("AIO Downloader: $url failed: " . $reply->get_error_message());
			return ['status' => 0, 'body' => ''];
		}
		$status = (int) wp_remote_retrieve_response_code($reply);
		self::note_limit($reply, $status, $who);
		if ($status === 304 && $last) {
			return ['status' => 200, 'body' => $last['body']];
		}
		$body = self::short(json_decode(wp_remote_retrieve_body($reply), true));
		$etag = (string) wp_remote_retrieve_header($reply, 'etag');
		if ($status === 200 && $etag !== '') {
			set_transient($name, ['etag' => $etag, 'body' => $body], 30 * DAY_IN_SECONDS);
		}
		return ['status' => $status, 'body' => $body];
	}

	/** Only what is used. The full answer can be hundreds of kilobytes. */
	private static function short($data): string {
		$short = fn($release) => [
			'tag_name' => $release['tag_name'] ?? null,
			'draft' => $release['draft'] ?? false,
			'body' => mb_substr((string) ($release['body'] ?? ''), 0, 20000),
			'assets' => array_map(fn($file) => array_intersect_key($file, ['name' => 1, 'size' => 1, 'browser_download_url' => 1]), $release['assets'] ?? []),
		];
		if (is_array($data)) {
			$data = array_is_list($data) ? array_map($short, $data) : $short($data);
		}
		return (string) wp_json_encode($data);
	}

	private static function note_limit(array $reply, int $status, string $who): void {
		if ($status === 401) { // A token that has ended does not come back, so it is not tried for every file.
			set_transient("aio_gh_refused_$who", 1, HOUR_IN_SECONDS);
		} elseif (in_array($status, [200, 304, 404], true)) { // That was a mistake of GitHub, and somebody asked again by hand.
			delete_transient("aio_gh_refused_$who");
		}
		[$limit, $remaining, $reset, $wait] = array_map(fn($name) => wp_remote_retrieve_header($reply, $name), ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after']);
		if (is_numeric($limit) && is_numeric($remaining) && (int) $reset > time()) {
			set_transient("aio_gh_left_$who", ['limit' => (int) $limit, 'remaining' => (int) $remaining, 'reset' => (int) $reset], (int) $reset - time());
		}
		$pause = is_numeric($wait) ? (int) $wait : ($remaining === '0' ? (int) $reset - time() : null);
		if ($pause !== null && in_array($status, [403, 429], true)) {
			$pause = min(max($pause, MINUTE_IN_SECONDS), self::LONGEST_PAUSE);
			set_transient("aio_gh_pause_$who", time() + $pause, $pause);
		}
	}

	/**
	 * For the settings: one entry for each token, or one without an id if there is none. All 0 if nothing was asked in the last hour.
	 * @return array{id: string, end: string, limit: int, remaining: int, reset: int, paused: int, refused: bool}[] Times are in seconds since 1970.
	 */
	public static function left(): array {
		return array_map(function ($token) {
			$who = self::who($token);
			return ['id' => $token === '' ? '' : $who, 'end' => substr($token, -4)]
				+ (get_transient("aio_gh_left_$who") ?: ['limit' => 0, 'remaining' => 0, 'reset' => 0])
				+ ['paused' => (int) get_transient("aio_gh_pause_$who"), 'refused' => (bool) get_transient("aio_gh_refused_$who")];
		}, AIO_Settings::get('github_tokens') ?: ['']);
	}

	/** Names a token without showing it. The limit belongs to the token. */
	public static function who(string $token): string {
		return substr(md5($token === '' ? '' : "Bearer $token"), 0, 12);
	}
}
