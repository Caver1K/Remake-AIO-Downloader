<?php
defined('ABSPATH') || exit;

/**
 * Saves consoles. Each has a draft (what editors see) and a live version (what visitors see).
 * "rev" goes up with every change, so nobody overwrites someone else's work unnoticed.
 */
class AIO_Store {
	const DB_VERSION = '3';
	const KEEP = 30;

	public static function install(): void {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';
		$charset = $wpdb->get_charset_collate();
		dbDelta("CREATE TABLE {$wpdb->prefix}aio_consoles (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			slug varchar(64) NOT NULL,
			draft longtext NOT NULL,
			live longtext NULL,
			rev bigint(20) unsigned NOT NULL DEFAULT 1,
			updated_by bigint(20) unsigned NOT NULL DEFAULT 0,
			updated_at datetime NOT NULL,
			PRIMARY KEY  (id),
			UNIQUE KEY slug (slug)
		) $charset;");
		dbDelta("CREATE TABLE {$wpdb->prefix}aio_history (
			id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
			slug varchar(64) NOT NULL,
			data longtext NOT NULL,
			user_id bigint(20) unsigned NOT NULL DEFAULT 0,
			created_at datetime NOT NULL,
			PRIMARY KEY  (id),
			KEY slug (slug)
		) $charset;");
		dbDelta("CREATE TABLE {$wpdb->prefix}aio_traffic (
			month char(7) NOT NULL,
			name varchar(100) NOT NULL,
			sent bigint(20) unsigned NOT NULL DEFAULT 0,
			fetched bigint(20) unsigned NOT NULL DEFAULT 0,
			files bigint(20) unsigned NOT NULL DEFAULT 0,
			PRIMARY KEY  (month,name)
		) $charset;");
	}

	/** Version 0.1.1 has a new guide for the Wii. Lists that still have the old one, unchanged, get it too. */
	public static function forget_old_guide(): void {
		global $wpdb;
		$old = ['guideName' => 'Wii Hacks Guide', 'guideUrl' => 'https://wii.hacks.guide/get-started'];
		$new = function (?string $json) use ($old) {
			$data = $json === null ? null : json_decode($json, true);
			if (!$data || array_intersect_key($data['help'] ?? [], $old) != $old) {
				return $json;
			}
			$data['help'] = array_replace($data['help'], ['guideName' => '', 'guideUrl' => '']);
			return self::encode($data);
		};
		foreach ($wpdb->get_results('SELECT id, draft, live FROM ' . self::consoles() . " WHERE slug = 'wii'") as $row) {
			$fields = ['draft' => $new($row->draft), 'live' => $new($row->live)];
			if ($fields !== ['draft' => $row->draft, 'live' => $row->live]) {
				$wpdb->update(self::consoles(), $fields, ['id' => $row->id]);
			}
		}
	}

	/** @return true|WP_Error */
	public static function create(string $slug, array $data, int $user) {
		global $wpdb;
		if (self::row($slug)) {
			return new WP_Error('aio_exists', 'There already is a console with this address name.', ['status' => 409, 'field' => 'slug']);
		}
		$done = $wpdb->insert(self::consoles(), [
			'slug' => $slug,
			'draft' => self::encode($data),
			'updated_by' => $user,
			'updated_at' => self::now(),
		]);
		return $done ? true : self::database_error();
	}

	/** Overview of all consoles, without their downloads. */
	public static function list(): array {
		global $wpdb;
		$rows = $wpdb->get_results('SELECT slug, draft, live FROM ' . self::consoles() . ' ORDER BY id');
		return array_map(function ($row) {
			$draft = json_decode($row->draft, true);
			$shown = $row->live === null ? $draft : json_decode($row->live, true);
			return [
				'slug' => $row->slug,
				'name' => $draft['name'],
				'items' => count($draft['items']),
				'live' => $row->live !== null,
				'unpublished' => $row->draft !== $row->live,
				'visible' => $shown['visible'] ?? true,
			];
		}, $rows);
	}

	/** Is the draft different from what visitors see? */
	public static function is_unpublished(string $slug): bool {
		$row = self::row($slug);
		return $row && $row->draft !== $row->live;
	}

	/** @return ?array{rev: int, data: array, savedBy: string} */
	public static function draft(string $slug): ?array {
		$row = self::row($slug);
		return $row ? ['rev' => (int) $row->rev, 'data' => json_decode($row->draft, true), 'savedBy' => self::user_name((int) $row->updated_by)] : null;
	}

	public static function live(string $slug): ?array {
		$row = self::row($slug);
		return $row && $row->live !== null ? json_decode($row->live, true) : null;
	}

	/** @return int|WP_Error The new rev. */
	public static function save_draft(string $slug, array $data, int $rev, int $user) {
		return self::update($slug, $rev, $user, ['draft' => self::encode($data)]);
	}

	/** Makes the draft live. @return int|WP_Error The new rev. */
	public static function publish(string $slug, int $rev, int $user) {
		$row = self::row($slug);
		if (!$row) {
			return self::missing();
		}
		// If the draft changed after this line, its rev did too, and the update is refused.
		$new = self::update($slug, $rev, $user, ['live' => $row->draft]);
		if (!is_wp_error($new)) {
			self::remember($slug, $row->draft, $user);
		}
		return $new;
	}

	/** Makes the draft the same as the live version. @return int|WP_Error */
	public static function discard(string $slug, int $rev, int $user) {
		$row = self::row($slug);
		if (!$row) {
			return self::missing();
		}
		if ($row->live === null) {
			return new WP_Error('aio_not_live', 'This console was never published, so there is nothing to go back to.', ['status' => 409]);
		}
		return self::update($slug, $rev, $user, ['draft' => $row->live]);
	}

	/**
	 * What publishing would change, by name. "settings" covers everything except the downloads.
	 * "on" and "off" are downloads that were switched. "visible" is null if that stays as it is.
	 */
	public static function changes(string $slug): array {
		// Both in the form of this version. What an older one saved lacks some fields, and that is no change anyone made.
		$tidy = function (array $data): array {
			$clean = AIO_Schema::clean($data);
			return is_wp_error($clean) ? $data : $clean;
		};
		$draft = $tidy(self::draft($slug)['data'] ?? ['items' => []]);
		$live = $tidy(self::live($slug) ?? ['items' => []]);
		$new = array_column($draft['items'], null, 'id');
		$old = array_column($live['items'], null, 'id');
		$names = fn(array $items) => array_column($items, 'name');
		$changed = array_filter($new, fn($item) => isset($old[$item['id']]) && ['enabled' => true] + $old[$item['id']] !== ['enabled' => true] + $item);
		$switched = fn(bool $on) => $names(array_filter($new, fn($item) => $item['enabled'] === $on && isset($old[$item['id']]) && $old[$item['id']]['enabled'] !== $on));
		$was_live = isset($live['name']);
		$visible = $was_live && $draft['visible'] !== $live['visible'] ? $draft['visible'] : null;

		$order = fn(array $a, array $b) => array_keys(array_intersect_key($a, $b));
		unset($draft['items'], $live['items'], $draft['visible'], $live['visible']);
		return [
			'added' => $names(array_diff_key($new, $old)),
			'on' => $switched(true),
			'off' => $switched(false),
			'changed' => $names($changed),
			'removed' => $names(array_diff_key($old, $new)),
			'settings' => $draft !== $live || $order($new, $old) !== $order($old, $new),
			'visible' => $visible,
		];
	}

	/** @return array{id: int, time: string, user: string, items: int}[] Newest first. */
	public static function history(string $slug): array {
		global $wpdb;
		$rows = $wpdb->get_results($wpdb->prepare('SELECT * FROM ' . self::versions() . ' WHERE slug = %s ORDER BY id DESC', $slug));
		return array_map(fn($row) => [
			'id' => (int) $row->id,
			'time' => str_replace(' ', 'T', $row->created_at) . 'Z',
			'user' => self::user_name((int) $row->user_id),
			'items' => count(json_decode($row->data, true)['items']),
		], $rows);
	}

	/** Makes an earlier version live at once. A draft with unpublished changes is kept. @return int|WP_Error */
	public static function restore(string $slug, int $history_id, int $user) {
		global $wpdb;
		$row = self::row($slug);
		$data = $wpdb->get_var($wpdb->prepare('SELECT data FROM ' . self::versions() . ' WHERE id = %d AND slug = %s', $history_id, $slug));
		if (!$row || $data === null) {
			return self::missing();
		}
		$fields = ['live' => $data];
		if ($row->draft === $row->live) {
			$fields['draft'] = $data;
		}
		$new = self::update($slug, (int) $row->rev, $user, $fields);
		if (!is_wp_error($new)) {
			self::remember($slug, $data, $user);
		}
		return $new;
	}

	public static function delete(string $slug): void {
		global $wpdb;
		$wpdb->delete(self::consoles(), ['slug' => $slug]);
		$wpdb->delete(self::versions(), ['slug' => $slug]);
	}

	/** Changes a console only if nobody else did since $rev. One query, so two saves cannot both win. */
	private static function update(string $slug, int $rev, int $user, array $fields) {
		global $wpdb;
		$set = '';
		foreach (array_keys($fields) as $name) {
			$set .= "$name = %s, ";
		}
		$sql = 'UPDATE ' . self::consoles() . " SET {$set}rev = rev + 1, updated_by = %d, updated_at = %s WHERE slug = %s AND rev = %d";
		$done = $wpdb->query($wpdb->prepare($sql, ...array_values($fields), ...[$user, self::now(), $slug, $rev]));
		if ($done === false) {
			return self::database_error();
		}
		if ($done === 0) {
			$row = self::row($slug);
			if (!$row) {
				return self::missing();
			}
			$who = self::user_name((int) $row->updated_by);
			return new WP_Error('aio_conflict', "$who changed this console in the meantime. Copy what you need, then reload the page.", ['status' => 409]);
		}
		return $rev + 1;
	}

	private static function remember(string $slug, string $json, int $user): void {
		global $wpdb;
		$wpdb->insert(self::versions(), ['slug' => $slug, 'data' => $json, 'user_id' => $user, 'created_at' => self::now()]);
		$oldest = $wpdb->get_var($wpdb->prepare('SELECT id FROM ' . self::versions() . ' WHERE slug = %s ORDER BY id DESC LIMIT 1 OFFSET %d', $slug, self::KEEP - 1));
		if ($oldest) {
			$wpdb->query($wpdb->prepare('DELETE FROM ' . self::versions() . ' WHERE slug = %s AND id < %d', $slug, $oldest));
		}
	}

	private static function row(string $slug): ?object {
		global $wpdb;
		return $wpdb->get_row($wpdb->prepare('SELECT * FROM ' . self::consoles() . ' WHERE slug = %s', $slug));
	}

	private static function consoles(): string {
		global $wpdb;
		return $wpdb->prefix . 'aio_consoles';
	}

	private static function versions(): string {
		global $wpdb;
		return $wpdb->prefix . 'aio_history';
	}

	private static function encode(array $data): string {
		return wp_json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
	}

	private static function now(): string {
		return gmdate('Y-m-d H:i:s');
	}

	private static function user_name(int $id): string {
		return $id === 0 ? 'AIO Downloader' : get_userdata($id)->user_login ?? 'Someone';
	}

	private static function missing(): WP_Error {
		return new WP_Error('aio_not_found', 'This was not found. It may have been deleted.', ['status' => 404]);
	}

	private static function database_error(): WP_Error {
		global $wpdb;
		error_log('AIO Downloader: database error: ' . $wpdb->last_error);
		return new WP_Error('aio_database', 'The database refused the change. Details are in the WordPress error log.', ['status' => 500]);
	}
}
