<?php
defined('ABSPATH') || exit;

/** Decides which addresses this server may ask. Keeps the proxy away from the local network. */
class AIO_Url_Guard {
	/** Not covered by PHP's own filter: shared provider networks, multicast, IPv4 inside IPv6. */
	const ALSO_PRIVATE = '/^(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|2(2[4-9]|3\d)\.|::|64:ff9b:|2002:|ff)/i';

	/**
	 * @param ?callable $lookup host -> list of IP addresses (tests pass their own)
	 * @return array{host: string, port: int, ip: string}|WP_Error
	 */
	public static function check(string $url, ?callable $lookup = null) {
		$parts = parse_url($url);
		$host = strtolower($parts['host'] ?? '');
		$lookup ??= [self::class, 'lookup'];

		if ($host !== '' && self::is_dev_host($url)) {
			return ['host' => $host, 'port' => $parts['port'] ?? 80, 'ip' => $lookup($host)[0] ?? ''];
		}
		if (!$parts || strtolower($parts['scheme'] ?? '') !== 'https' || isset($parts['user']) || ($parts['port'] ?? 443) !== 443) {
			return self::refuse('Only normal https:// addresses are allowed.');
		}
		// Real names only: they contain a dot and do not end in a number.
		if (!preg_match('/^([a-z0-9_-]+\.)+[a-z][a-z0-9-]*$/', $host)) {
			return self::refuse('The address needs a host name such as example.com.');
		}
		$ips = $lookup($host);
		if (!$ips) {
			return self::refuse("The host $host was not found.");
		}
		foreach ($ips as $ip) {
			if (!filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) || preg_match(self::ALSO_PRIVATE, $ip)) {
				return self::refuse("The host $host is on a local network.");
			}
		}
		return ['host' => $host, 'port' => 443, 'ip' => $ips[0]];
	}

	/** The made-up host of the automated tests, such as "testhost:9000". Never set on a normal site. */
	public static function is_dev_host(string $url): bool {
		return defined('AIO_DEV_ALLOW_HOST') && defined('WP_DEBUG') && WP_DEBUG
			&& strtolower((string) parse_url($url, PHP_URL_HOST)) === explode(':', AIO_DEV_ALLOW_HOST)[0];
	}

	/** That host has no https. Every other address stays as it is. */
	public static function dev_url(string $url): string {
		return self::is_dev_host($url) ? preg_replace('~^https?://[^/]+~i', 'http://' . AIO_DEV_ALLOW_HOST, $url) : $url;
	}

	private static function lookup(string $host): array {
		$ips = gethostbynamel($host) ?: [];
		return $ips ?: array_column(@dns_get_record($host, DNS_AAAA) ?: [], 'ipv6');
	}

	private static function refuse(string $message): WP_Error {
		return new WP_Error('aio_bad_address', $message, ['status' => 502]);
	}
}
