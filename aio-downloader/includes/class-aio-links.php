<?php
defined('ABSPATH') || exit;

/**
 * Remembers which links did not work the last time they were tried, so the panel can mark them.
 * A mark belongs to the source, so it is gone once the link is changed. All links are tried once a day.
 * That gets only the first 2 KB of each file.
 */
class AIO_Links {
	const SECONDS = 30 * DAY_IN_SECONDS;
	/** Problems of GitHub as a whole, of this server or of this moment. They say nothing about the link. */
	const NOT_THE_LINK = ['aio_github_limit', 'aio_github_token', 'aio_github_down', 'aio_busy', 'aio_disk_full', 'aio_not_saved'];

	/** One part of the daily check. Servers stop requests that take too long. */
	const AT_ONCE = 40;
	/** What is left of the daily check: sources to try, and those that failed and get a second chance. */
	const QUEUE = 'aio_check_queue';
	/** Bytes of each source, as its host said when it was last tried. */
	const SIZES = 'aio_sizes';
	/** When the last daily check was finished. */
	const CHECKED = 'aio_checked';

	/**
	 * Tries a source without getting the whole file, and remembers whether it worked.
	 * @param bool $mark false: a failure is not remembered yet, because there will be a second try
	 * @return array{0: array|WP_Error, 1: ?array, 2: bool} What the resolver found, what the host answered, and can visitors get it?
	 */
	public static function try_out(array $source, AIO_Resolver $resolver, bool $mark = true): array {
		$note = fn($result) => $mark || !is_wp_error($result) ? self::note(AIO_Cache::key($source), $result) : null;
		$found = $resolver->resolve(['name' => '', 'sources' => ['any' => $source]], 'any');
		if (is_wp_error($found)) {
			$note($found);
			return [$found, null, false];
		}
		$probe = AIO_Fetch::probe($found['url']);
		if ($probe['ok'] && $probe['cors'] && !$found['proxy']) {
			$browser = AIO_Fetch::probe($found['url'], true);
			$probe['cors'] = $browser['ok'] && $browser['cors'];
		}
		if ($probe['ok'] && $probe['size']) {
			self::keep_sizes([AIO_Cache::key($source) => $probe['size']] + self::sizes());
		}
		$blocked = $source['type'] === 'url' && !$source['proxy'] && !$probe['cors'];
		$note(match (true) {
			!$probe['ok'] => new WP_Error('aio_upstream', $probe['message']),
			$blocked => new WP_Error('aio_blocked', 'Its host refuses other websites, so visitors cannot get it. Switch on "Send it through this site (CORS proxy)".'),
			default => true,
		});
		return [$found, $probe, $probe['ok'] && !$blocked];
	}

	/** Once a day: everything that is switched on, for visitors or in a draft, each link once. */
	public static function start_check(): void {
		$sources = [];
		foreach (AIO_Store::list() as ['slug' => $slug]) {
			foreach ([AIO_Store::live($slug), AIO_Store::draft($slug)['data'] ?? null] as $data) {
				foreach ($data['items'] ?? [] as $item) {
					foreach ($item['enabled'] ? $item['sources'] : [] as $source) {
						$sources[AIO_Cache::key($source)] = $source;
					}
				}
			}
		}
		self::keep_sizes(array_intersect_key(self::sizes(), $sources));
		update_option(self::QUEUE, ['now' => array_values($sources), 'again' => [], 'good' => 0], false);
		self::go_on();
	}

	/** Tries links until the time is up. The rest is done a minute later. */
	public static function go_on(int $seconds = self::AT_ONCE): void {
		$lock = AIO_Proxy::lock('check links');
		if ($lock === null) {
			return;
		}
		AIO_Proxy::long_task(true);
		self::later(10 * MINUTE_IN_SECONDS); // In case the server stops this request.
		wp_cache_delete(self::QUEUE, 'options');
		$queue = (array) get_option(self::QUEUE, []) + ['now' => [], 'again' => [], 'good' => 0];
		$second_time = $queue['second'] ?? false;
		$end = time() + $seconds;
		while ($queue['now'] && time() < $end) {
			$source = array_shift($queue['now']);
			update_option(self::QUEUE, $queue, false); // Before trying it, so one bad link never stops the others.
			[, $probe, $works] = self::try_out($source, AIO_Rest::resolver(), $second_time);
			$queue['good'] += empty($probe['ok']) ? 0 : 1;
			if (!$works && !$second_time) {
				$queue['again'][] = $source;
			}
		}
		if (!$queue['now'] && !$queue['good'] && count($queue['again']) > 2) {
			error_log('AIO Downloader: no link at all could be reached, so this server seems to have a problem. The links are checked again tomorrow.');
			$queue['again'] = [];
		}
		if (!$queue['now'] && $queue['again']) { // It may have been a short problem of the host.
			$queue = ['now' => $queue['again'], 'again' => [], 'second' => true] + $queue;
			update_option(self::QUEUE, $queue, false);
		} elseif ($queue['now']) {
			update_option(self::QUEUE, $queue, false);
			self::later(MINUTE_IN_SECONDS);
		} else {
			delete_option(self::QUEUE);
			update_option(self::CHECKED, time(), false);
			wp_clear_scheduled_hook('aio_check_more');
		}
		AIO_Proxy::unlock($lock);
	}

	/** @return array<string, int> By the key of the source. */
	public static function sizes(): array {
		return (array) get_option(self::SIZES, []);
	}

	private static function keep_sizes(array $sizes): void {
		update_option(self::SIZES, $sizes, false);
	}

	private static function later(int $seconds): void {
		wp_clear_scheduled_hook('aio_check_more');
		wp_schedule_single_event(time() + $seconds, 'aio_check_more');
	}

	// Archives that are packed differently ------------------------------------

	/** Do the places of the files depend on what the archive looks like inside? */
	private static function has_places(array $item): bool {
		return $item['skipOuter'] || $item['rules']['moves'] || ($item['rules']['mode'] === 'keep-only' && $item['rules']['patterns']);
	}

	/** The mark belongs to the rules and the source, so it is gone once one of them is changed. */
	private static function packed_name(array $item): string {
		return 'aio_packed_' . md5(wp_json_encode([array_map([AIO_Cache::class, 'key'], $item['sources']), $item['skipOuter'], $item['rules']]));
	}

	/** The browser of a visitor found that the rules of this download do not fit its newest version. This server never looks into archives. */
	public static function note_repacked(array $item): void {
		$name = self::packed_name($item);
		if (self::has_places($item) && (int) get_transient($name) < time() - DAY_IN_SECONDS) {
			set_transient($name, time(), WEEK_IN_SECONDS); // If nobody says it again, its maker has probably corrected it.
		}
	}

	/** @return array<string, int> When it was noticed, by the id of the download. */
	public static function repacked(array $items): array {
		$names = array_map([self::class, 'packed_name'], array_column(array_filter($items, [self::class, 'has_places']), null, 'id'));
		if ($names && !wp_using_ext_object_cache()) {
			wp_prime_option_caches(array_merge(...array_map(fn($name) => ["_transient_$name", "_transient_timeout_$name"], array_values($names))));
		}
		return array_filter(array_map(fn($name) => (int) get_transient($name), $names));
	}

	/** @param mixed $result A WP_Error means that it did not work. */
	public static function note(string $key, $result): void {
		if (!is_wp_error($result)) {
			if (get_transient("aio_dead_$key")) {
				delete_transient("aio_dead_$key");
			}
		} elseif (!in_array($result->get_error_code(), self::NOT_THE_LINK, true)) {
			set_transient("aio_dead_$key", ['message' => $result->get_error_message(), 'time' => time()], self::SECONDS);
		}
	}

	/** @return array<string, array{system: string, message: string, time: int}[]> By the id of the download. */
	public static function dead(array $items): array {
		$keys = [];
		foreach ($items as $item) {
			foreach ($item['sources'] as $system => $source) {
				$keys[] = [$item['id'], $system, AIO_Cache::key($source)];
			}
		}
		if (!wp_using_ext_object_cache()) { // One question to the database instead of one for each link.
			wp_prime_option_caches(array_merge(...array_map(fn($entry) => ["_transient_aio_dead_$entry[2]", "_transient_timeout_aio_dead_$entry[2]"], $keys)));
		}
		$dead = [];
		foreach ($keys as [$id, $system, $key]) {
			$mark = get_transient("aio_dead_$key");
			if ($mark) {
				$dead[$id][] = ['system' => $system] + $mark;
			}
		}
		return $dead;
	}
}
