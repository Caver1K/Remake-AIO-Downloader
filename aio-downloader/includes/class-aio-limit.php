<?php
defined('ABSPATH') || exit;

/**
 * Protects the traffic of this server. A visitor can make one zip a minute and gets a pass for it.
 * Without a pass there is no file from this site, and each file is sent only a few times for one pass.
 * The minute starts with the first file this site sends for a zip. A zip without any costs nothing, so it does not count.
 */
class AIO_Limit {
	/** Long enough for a slow connection, or a question that waits for an answer. */
	const PASS_SECONDS = 6 * HOUR_IN_SECONDS;
	/** Enough for trying again after a lost connection. */
	const TIMES = 3;
	/** Files at the same moment, so one visitor cannot take all the places. */
	const PLACES = 3;

	/** @return array|WP_Error The pass for a new zip. */
	public static function start() {
		return self::too_early(self::visitor()) ?? ['pass' => AIO_Ticket::issue(['zip' => bin2hex(random_bytes(12))], time(), self::key(), self::PASS_SECONDS)];
	}

	/** Asked before a file is fetched from its host. @return ?WP_Error Why this zip may not get one. */
	public static function may_start(string $zip): ?WP_Error {
		return self::known("aio_zip_$zip") ? null : self::too_early(self::visitor());
	}

	/** Takes one of the visitor's places until the request ends. */
	public static function take_place(): bool {
		foreach (self::visitor() as $name) {
			$place = null;
			for ($i = 1; $i <= self::PLACES && $place === null; $i++) {
				$place = AIO_Proxy::lock("$name place $i");
			}
			if ($place === null) {
				return false;
			}
		}
		return true;
	}

	/** @return string|WP_Error The id of the zip a pass belongs to. */
	public static function zip_of(string $pass) {
		if ($pass === '') { // The page is from before an update.
			return new WP_Error('aio_old_page', 'The downloader was updated. Please reload this page and start again.', ['status' => 403]);
		}
		$content = AIO_Ticket::open($pass, time(), self::key());
		return is_wp_error($content) ? $content : $content['zip'];
	}

	/** Counts a file for this zip. @return ?WP_Error Why it may not be sent any more. */
	public static function count_file(string $zip, string $file): ?WP_Error {
		$name = "aio_zip_$zip";
		$lock = AIO_Proxy::lock($name, 5);
		$sent = (array) (self::known($name) ?: []);
		$sent[$file] = ($sent[$file] ?? 0) + 1;
		$refused = $lock !== null && $sent[$file] <= self::TIMES ? null
			: self::refuse('You are rate limited: this file was sent too often. Start a new zip.', max(1, AIO_Settings::get('zip_wait')));
		if (!$refused && array_sum($sent) === 1) {
			$refused = self::start_minute();
		}
		if (!$refused) {
			set_transient($name, $sent, self::PASS_SECONDS);
		}
		if ($lock !== null) {
			AIO_Proxy::unlock($lock);
		}
		return $refused;
	}

	/** Of two zips at the same moment, only one gets the minute. */
	private static function start_minute(): ?WP_Error {
		$names = self::visitor();
		$locks = array_map(fn($name) => AIO_Proxy::lock($name, 5), $names);
		$wait = AIO_Settings::get('zip_wait');
		$refused = in_array(null, $locks, true) ? self::refuse('You are rate limited: this site is asked too often.', 5) : self::too_early($names);
		foreach ($refused || $wait === 0 ? [] : $names as $name) {
			set_transient($name, time(), $wait);
		}
		array_map([AIO_Proxy::class, 'unlock'], array_filter($locks));
		return $refused;
	}

	/** @param string[] $names */
	private static function too_early(array $names): ?WP_Error {
		$wait = AIO_Settings::get('zip_wait');
		$left = max(array_map(fn($name) => (int) self::known($name) + $wait - time(), $names));
		return $wait > 0 && $left > 0
			? self::refuse("You are rate limited: one zip every $wait seconds, so that the site stays fast for everyone.", min($left, $wait)) : null;
	}

	/** What is stored now, also if this request has read it before. */
	private static function known(string $name) {
		if (!wp_using_ext_object_cache()) {
			foreach (["_transient_$name", "_transient_timeout_$name", 'notoptions'] as $option) {
				wp_cache_delete($option, 'options');
			}
		}
		return get_transient($name);
	}

	/** @return string[] Names for the visitor's addresses, always in the same order, so nobody waits for each other. */
	private static function visitor(): array {
		$names = array_map(fn($address) => 'aio_visitor_' . substr(hash_hmac('sha256', $address, wp_salt('auth')), 0, 40), self::addresses($_SERVER));
		sort($names);
		return $names;
	}

	/**
	 * Who is asking. Behind a web server on the same machine or network, that one knows the real address.
	 * It says so in one of two headers, and visitors can make up the other one. So both count if they differ.
	 * With IPv6 every home has a whole range, so only that range counts.
	 * @return string[]
	 */
	public static function addresses(array $server): array {
		$public = fn(string $ip) => (string) filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
		$found = [self::plain((string) ($server['REMOTE_ADDR'] ?? ''))];
		if ($public($found[0]) === '') {
			$forwarded = explode(',', (string) ($server['HTTP_X_FORWARDED_FOR'] ?? ''));
			$found = array_filter([$public(self::plain(end($forwarded))), $public(self::plain((string) ($server['HTTP_X_REAL_IP'] ?? '')))]) ?: $found;
		}
		return array_values(array_unique(array_map(function (string $ip) {
			$bytes = @inet_pton($ip);
			return $bytes !== false && strlen($bytes) === 16 ? bin2hex(substr($bytes, 0, 8)) : $ip;
		}, $found)));
	}

	/** Some servers write 1.2.3.4 as ::ffff:1.2.3.4. */
	private static function plain(string $ip): string {
		$bytes = @inet_pton(trim($ip));
		return $bytes !== false && strlen($bytes) === 16 && str_starts_with($bytes, str_repeat("\0", 10) . "\xFF\xFF") ? inet_ntop(substr($bytes, 12)) : trim($ip);
	}

	private static function key(): string {
		return wp_salt('auth') . 'aio-pass';
	}

	private static function refuse(string $why, int $seconds): WP_Error {
		return new WP_Error('aio_rate_limit', "$why Please try again in $seconds second" . ($seconds === 1 ? '' : 's') . '.', ['status' => 429, 'seconds' => $seconds]);
	}
}
