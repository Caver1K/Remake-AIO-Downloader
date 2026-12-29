<?php
defined('ABSPATH') || exit;

/** Counts what goes through this server, per month and download. */
class AIO_Traffic {
	const MONTHS = 13;

	/** @param int $sent bytes to visitors, @param int $fetched bytes from the hosts */
	public static function add(string $name, int $sent, int $fetched, int $files = 0): void {
		global $wpdb;
		$wpdb->query($wpdb->prepare(
			'INSERT INTO ' . self::table() . ' (month, name, sent, fetched, files) VALUES (%s, %s, %d, %d, %d)
			ON DUPLICATE KEY UPDATE sent = sent + VALUES(sent), fetched = fetched + VALUES(fetched), files = files + VALUES(files)',
			gmdate('Y-m'), mb_substr($name === '' ? 'Tests in the panel' : $name, 0, 100), $sent, $fetched, $files
		));
	}

	/** @return array{months: array, downloads: array} Newest month first; the downloads are those of this month, largest first. */
	public static function summary(): array {
		global $wpdb;
		$numbers = fn($row) => array_map(fn($value) => is_numeric($value) ? (int) $value : $value, $row);
		return [
			'months' => array_map($numbers, $wpdb->get_results('SELECT month, SUM(sent) sent, SUM(fetched) fetched, SUM(files) files FROM ' . self::table() . ' GROUP BY month ORDER BY month DESC', ARRAY_A)),
			'downloads' => array_map(fn($row) => ['name' => $row['name']] + $numbers($row), $wpdb->get_results($wpdb->prepare(
				'SELECT name, sent, fetched, files FROM ' . self::table() . ' WHERE month = %s ORDER BY sent DESC, name LIMIT 200', gmdate('Y-m')
			), ARRAY_A)),
		];
	}

	public static function tidy(): void {
		global $wpdb;
		$wpdb->query($wpdb->prepare('DELETE FROM ' . self::table() . ' WHERE month < %s', gmdate('Y-m', strtotime(gmdate('Y-m-01') . ' -' . self::MONTHS . ' months'))));
	}

	private static function table(): string {
		global $wpdb;
		return "{$wpdb->prefix}aio_traffic";
	}
}
