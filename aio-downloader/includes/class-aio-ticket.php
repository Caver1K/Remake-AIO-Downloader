<?php
defined('ABSPATH') || exit;

/**
 * A signed permission to get one file through the proxy, valid for 10 minutes.
 * The pass for one zip works the same way, see AIO_Limit.
 * Only this site can write one, so the proxy cannot be used for anything that is not on the list.
 */
class AIO_Ticket {
	const SECONDS = 600;

	public static function key(): string {
		return wp_salt('auth') . 'aio-ticket';
	}

	/** @param array $target What AIO_Cache::get() needs. */
	public static function issue(array $target, int $now, string $key, int $seconds = self::SECONDS): string {
		$text = self::encode(json_encode([$target, $now + $seconds], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE));
		return $text . '.' . self::sign($text, $key);
	}

	/** @return array|WP_Error The target. */
	public static function open(string $ticket, int $now, string $key) {
		[$text, $signature] = explode('.', $ticket, 2) + ['', ''];
		if (!hash_equals(self::sign($text, $key), $signature)) {
			return self::refuse();
		}
		[$target, $until] = json_decode(self::decode($text), true);
		return $now > $until ? self::refuse() : $target;
	}

	private static function sign(string $text, string $key): string {
		return hash_hmac('sha256', $text, $key);
	}

	private static function encode(string $text): string {
		return rtrim(strtr(base64_encode($text), '+/', '-_'), '=');
	}

	private static function decode(string $text): string {
		return base64_decode(strtr($text, '-_', '+/'));
	}

	private static function refuse(): WP_Error {
		return new WP_Error('aio_ticket', 'This download link is no longer valid. Please start the download again.', ['status' => 403]);
	}
}
