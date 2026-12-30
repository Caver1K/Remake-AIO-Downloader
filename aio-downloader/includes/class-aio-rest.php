<?php
defined('ABSPATH') || exit;

/** All addresses under /wp-json/aio/v1/. Every one of them checks here who is asking. */
class AIO_Rest {
	const SPACE = 'aio/v1';
	const SLUG = '(?P<slug>[a-z0-9-]+)';

	public static function register(): void {
		$everyone = '__return_true';
		$panel = [AIO_Access::class, 'can_open_panel'];
		$admin = fn() => AIO_Access::is_admin();
		$editor = fn($request) => AIO_Access::can_edit((string) $request['slug']);
		$editor_of = fn($request) => AIO_Access::can_edit((string) $request['console']);
		$or_live = fn(callable $allowed) => fn($request) => !self::flag($request, 'draft') || $allowed($request);

		// Visitors
		self::route('GET', '/consoles', $everyone, 'consoles');
		self::route('GET', '/console/' . self::SLUG, $or_live($editor), 'console');
		self::route('GET', '/shop/' . self::SLUG, $or_live($editor), 'shop');
		self::route('POST', '/zip', $or_live($editor_of), 'start_zip', ['console']);
		self::route('POST', '/resolve', $or_live($editor_of), 'resolve', ['console', 'item', 'system']);
		self::route('POST', '/repacked', $everyone, 'repacked', ['console', 'item', 'pass']);
		self::route('GET', '/file', $everyone, 'file', ['ticket']); // The ticket is the permission.

		// Editors
		self::route('GET', '/admin/consoles', $panel, 'admin_consoles');
		self::route('GET', '/admin/console/' . self::SLUG, $editor, 'admin_console');
		self::route('POST', '/admin/console/' . self::SLUG, $editor, 'save');
		self::route('POST', '/admin/console/' . self::SLUG . '/publish', $editor, 'publish');
		self::route('POST', '/admin/console/' . self::SLUG . '/discard', $editor, 'discard');
		self::route('POST', '/admin/console/' . self::SLUG . '/restore', $editor, 'restore');
		self::route('GET', '/admin/console/' . self::SLUG . '/changes', $editor, 'changes');
		self::route('GET', '/admin/console/' . self::SLUG . '/history', $editor, 'history');
		self::route('GET', '/admin/console/' . self::SLUG . '/cache', $editor, 'cache');
		self::route('POST', '/admin/console/' . self::SLUG . '/cache', $editor, 'update_cache', ['item', 'system']);
		self::route('POST', '/admin/try', $editor_of, 'try_source', ['console', 'system']);
		self::route('GET', '/admin/github', $panel, 'github', ['repo']);
		self::route('POST', '/admin/shop', $panel, 'try_shop', ['url']);
		self::route('GET', '/admin/premade', $panel, 'premade');
		self::route('POST', '/admin/import', $panel, 'import'); // Checks each console itself.

		// AIO admins
		self::route('POST', '/admin/consoles', $admin, 'add_console', ['name']);
		self::route('DELETE', '/admin/console/' . self::SLUG, $admin, 'delete_console');
		self::route('GET', '/admin/users', $admin, 'users');
		self::route('POST', '/admin/users', $admin, 'add_user');
		self::route('POST', '/admin/users/(?P<id>\d+)', $admin, 'change_user');
		self::route('DELETE', '/admin/users/(?P<id>\d+)', $admin, 'delete_user');
		self::route('GET', '/admin/settings', $admin, 'settings');
		self::route('POST', '/admin/settings', $admin, 'change_settings');
		self::route('DELETE', '/admin/cache', $admin, 'empty_cache');
		self::route('POST', '/admin/fonts', $admin, 'add_font', ['name']);
		self::route('GET', '/admin/font-progress', $admin, 'font_progress', ['id']);
		self::route('DELETE', '/admin/fonts/(?P<id>[a-z0-9.]+)', $admin, 'delete_font');
	}

	private static function route(string $method, string $path, callable $allowed, string $callback, array $texts = []): void {
		register_rest_route(self::SPACE, $path, [
			'methods' => $method,
			'permission_callback' => $allowed,
			'args' => array_fill_keys($texts, ['type' => 'string', 'required' => true]),
			'callback' => function ($request) use ($callback) {
				$result = self::$callback($request);
				return is_wp_error($result) || $result instanceof WP_REST_Response ? $result : new WP_REST_Response($result, 200, ['Cache-Control' => 'no-store, max-age=0']);
			},
		]);
	}

	/** Caching plugins must never keep an answer: visitors would see an old list for days. */
	public static function never_cache($result, $server, WP_REST_Request $request) {
		if (str_starts_with($request->get_route(), '/' . self::SPACE . '/')) {
			defined('DONOTCACHEPAGE') || define('DONOTCACHEPAGE', true);
			do_action('litespeed_control_set_nocache', 'AIO Downloader');
		}
		return $result;
	}

	/** WordPress lets every website read its routes. These are only for this one. */
	public static function own_origin_only($served, $result, WP_REST_Request $request) {
		if (str_starts_with($request->get_route(), '/' . self::SPACE . '/')) {
			header('Access-Control-Allow-Origin: ' . AIO_Proxy::origin());
		}
		return $served;
	}

	// Visitors ---------------------------------------------------------------

	private static function consoles(): array {
		$list = [];
		foreach (AIO_Store::list() as ['slug' => $slug]) {
			$data = AIO_Store::live($slug);
			if ($data && $data['visible']) {
				$list[] = ['slug' => $slug, 'name' => $data['name'], 'description' => $data['description'] ?? '', 'icon' => $data['icon']];
			}
		}
		return ['consoles' => $list, 'help' => AIO_Settings::get('choice_help')];
	}

	private static function console($request) {
		$data = self::readable($request['slug'], self::flag($request, 'draft'));
		return $data ? ['slug' => $request['slug'], 'data' => $data, 'sizes' => (object) self::sizes($data['items'])] : self::missing();
	}

	/** Sizes the browser cannot find out by itself: of what is stored here, or what the host said in the last check. */
	private static function sizes(array $items): array {
		$known = AIO_Links::sizes();
		$sizes = [];
		foreach ($items as $item) {
			foreach ($item['sources'] as $system => $source) {
				if (AIO_Resolver::needs_proxy($source)) {
					$key = AIO_Cache::key($source);
					$size = AIO_Cache::find($key)['size'] ?? $known[$key] ?? null;
					if ($size) {
						$sizes[$item['id']][$system] = $size;
					}
				}
			}
		}
		return $sizes;
	}

	/** The apps of a store that goes through this site. Browsers keep the list, but ask every time whether there is a newer one. */
	private static function shop($request) {
		$data = self::readable($request['slug'], self::flag($request, 'draft'));
		if (!AIO_Shop::is_on($data)) {
			return self::missing();
		}
		$list = AIO_Shop::load($data['shopUrl']);
		if (is_wp_error($list)) {
			return $list;
		}
		$mark = $list['hash'] . '-' . AIO_VERSION; // Another version may send other parts of the list.
		$known = str_contains((string) $request->get_header('If-None-Match'), $mark); // Web servers that compress add something to it.
		return new WP_REST_Response($known ? null : $list['apps'], $known ? 304 : 200, ['Cache-Control' => 'private, no-cache', 'ETag' => "\"$mark\""]);
	}

	/** Every zip starts here. Editors can test as often as they like. */
	private static function start_zip($request) {
		return self::flag($request, 'draft') ? ['pass' => ''] : AIO_Limit::start();
	}

	private static function resolve($request) {
		$draft = self::flag($request, 'draft');
		$data = self::readable($request['console'], $draft);
		$item = array_column($data['items'] ?? [], null, 'id')[$request['item']] ?? null;
		if (!$item && AIO_Shop::is_on($data) && str_starts_with($request['item'], AIO_Shop::ID)) {
			$refused = $draft ? null : AIO_Limit::zip_of((string) $request['pass']);
			$item = is_wp_error($refused) ? $refused : AIO_Shop::item($data['shopUrl'], $request['item']);
		}
		if (!$item || is_wp_error($item)) {
			return $item ?? self::missing();
		}
		return self::locate($item, $request['system'], $draft ? null : (string) $request['pass']);
	}

	/**
	 * Where the browser gets a download: straight from its host, or from this site with a ticket.
	 * A stored copy also saves asking GitHub.
	 * @param ?string $pass Needed for files from this site. Null for editors, who have no limit.
	 * @param bool $renew Get a new copy, whatever the age of the stored one.
	 */
	private static function locate(array $item, string $system, ?string $pass, bool $renew = false) {
		$source = AIO_Resolver::source_for($item, $system);
		$copy = null;
		$zip = '';
		// Only what cannot come straight from its host goes through this site, whatever the browser asks for.
		$proxied = $source && AIO_Resolver::needs_proxy($source);
		if ($proxied) {
			$zip = $pass === null ? '' : AIO_Limit::zip_of($pass);
			if (is_wp_error($zip)) {
				return $zip;
			}
			$copy = AIO_Cache::find(AIO_Cache::key($source));
		}
		$stored = fn(bool $unsure) => self::target($copy, $source, true, $copy['time'] - 1, false, $item['name'], $zip)
			+ ['cachedAge' => $copy['age'], 'hash' => $copy['hash'], 'unsure' => $unsure];
		if (!$renew && AIO_Cache::is_fresh($copy)) {
			return $stored(false);
		}
		$found = self::resolver($renew)->resolve($item, $system);
		if (is_wp_error($found)) {
			$source && AIO_Links::note(AIO_Cache::key($source), $found);
			// GitHub cannot be asked right now, but this file was the newest not long ago.
			return !$renew && AIO_Cache::is_usable($copy) && in_array($found->get_error_code(), ['aio_github_limit', 'aio_github_token', 'aio_github_down'], true) ? $stored(true) : $found;
		}
		return self::target($found, $source, $proxied, $copy['time'] ?? 0, $renew, $item['name'], $zip) + ['cachedAge' => null, 'hash' => '', 'unsure' => false];
	}

	/** Nothing of what the visitor sends is shown to anyone, only that it happened. */
	private static function repacked($request) {
		$zip = AIO_Limit::zip_of($request['pass']);
		if (is_wp_error($zip)) {
			return $zip;
		}
		$item = array_column(self::readable($request['console'], false)['items'] ?? [], null, 'id')[$request['item']] ?? null;
		if (!$item) {
			return self::missing();
		}
		AIO_Links::note_repacked($item);
		return ['done' => true];
	}

	private static function file($request) {
		$target = AIO_Ticket::open($request['ticket'], time(), AIO_Ticket::key());
		if (is_wp_error($target)) {
			return $target;
		}
		AIO_Proxy::stream($target, (string) $request['have']);
	}

	/** What the public page and the test page show: without downloads that are switched off, or whose dropdown is. */
	private static function readable(string $slug, bool $draft): ?array {
		$data = $draft ? AIO_Store::draft($slug)['data'] ?? null : AIO_Store::live($slug);
		if (!$data || (!$draft && !$data['visible'])) {
			return null;
		}
		$off = array_column(array_filter($data['sections'], fn($section) => isset($section['dropdown']) && !$section['dropdown']['enabled']), 'id');
		// Without the dropdown nobody can say which file they need.
		$waits = fn($item) => in_array($item['section'], $off, true) && preg_grep('/^' . AIO_Schema::OPTION . '/', array_keys($item['sources']));
		$data['items'] = array_values(array_filter($data['items'], fn($item) => $item['enabled'] && !$waits($item)));
		$ids = array_column($data['items'], 'id');
		foreach ($data['presets'] as &$preset) {
			$preset['items'] = array_values(array_intersect($preset['items'], $ids));
		}
		return $data;
	}

	/** @param int $newer A stored copy is only good if it was made after this moment. */
	private static function target(array $found, array $source, bool $proxied, int $newer, bool $whole, string $name, string $zip): array {
		$ticket = $proxied ? AIO_Ticket::issue(self::for_cache($found, $source, $newer, $whole, $name) + ['zip' => $zip], time(), AIO_Ticket::key()) : '';
		return [
			'filename' => $found['filename'],
			'version' => $found['version'],
			'address' => $found['url'],
			'proxied' => $proxied,
			'downloadUrl' => $proxied ? add_query_arg('ticket', $ticket, rest_url(self::SPACE . '/file')) : $found['url'],
		];
	}

	private static function for_cache(array $found, array $source, int $newer, bool $whole, string $name): array {
		return ['url' => $found['url'], 'filename' => $found['filename'], 'version' => $found['version'], 'key' => AIO_Cache::key($source), 'newer' => $newer, 'whole' => $whole, 'name' => $name];
	}

	// Editors ----------------------------------------------------------------

	private static function admin_consoles(): array {
		$mine = array_filter(AIO_Store::list(), fn($console) => AIO_Access::can_edit($console['slug']));
		return array_values(array_map(function ($console) {
			$items = AIO_Store::draft($console['slug'])['data']['items'] ?? [];
			return $console + ['dead' => count(AIO_Links::dead($items)), 'repacked' => count(AIO_Links::repacked($items))];
		}, $mine));
	}

	private static function admin_console($request) {
		$draft = AIO_Store::draft($request['slug']);
		return $draft ? $draft + self::marks($draft['data']) + ['checked' => (int) get_option(AIO_Links::CHECKED, 0)] : self::missing();
	}

	private static function save($request) {
		$data = AIO_Schema::clean((array) $request['data']);
		if (is_wp_error($data)) {
			return $data;
		}
		$rev = AIO_Store::save_draft($request['slug'], $data, (int) $request['rev'], get_current_user_id());
		return is_wp_error($rev) ? $rev : ['rev' => $rev, 'data' => $data, 'unpublished' => AIO_Store::is_unpublished($request['slug'])] + self::marks($data);
	}

	/** What the panel shows next to downloads that need a look. */
	private static function marks(array $data): array {
		return ['dead' => (object) AIO_Links::dead($data['items']), 'repacked' => (object) AIO_Links::repacked($data['items'])];
	}

	private static function publish($request) {
		return self::rev(AIO_Store::publish($request['slug'], (int) $request['rev'], get_current_user_id()));
	}

	private static function discard($request) {
		return self::rev(AIO_Store::discard($request['slug'], (int) $request['rev'], get_current_user_id()));
	}

	private static function restore($request) {
		return self::rev(AIO_Store::restore($request['slug'], (int) $request['id'], get_current_user_id()));
	}

	private static function changes($request) {
		return AIO_Store::draft($request['slug']) ? AIO_Store::changes($request['slug']) : self::missing();
	}

	private static function history($request): array {
		return AIO_Store::history($request['slug']);
	}

	/** Every download of the draft that goes through this site, with its stored copy. */
	private static function cache($request): array {
		$list = [];
		foreach (AIO_Store::draft($request['slug'])['data']['items'] ?? [] as $item) {
			foreach ($item['sources'] as $system => $source) {
				$copy = AIO_Cache::find(AIO_Cache::key($source));
				if ($copy || AIO_Resolver::needs_proxy($source)) {
					$list[] = self::copy_row($item, $system, $copy);
				}
			}
		}
		return $list;
	}

	private static function update_cache($request) {
		$items = array_column(AIO_Store::draft($request['slug'])['data']['items'] ?? [], null, 'id');
		$item = $items[$request['item']] ?? null;
		$source = $item['sources'][$request['system']] ?? null;
		if (!$source) {
			return self::missing();
		}
		$found = self::resolver(true)->resolve($item, $request['system']);
		if (is_wp_error($found)) {
			AIO_Links::note(AIO_Cache::key($source), $found);
			return $found;
		}
		$old = AIO_Cache::find(AIO_Cache::key($source));
		$copy = AIO_Proxy::with_slot(fn() => AIO_Cache::get(self::for_cache($found, $source, $old['time'] ?? 0, true, $item['name'])));
		return is_wp_error($copy) ? $copy : self::copy_row($item, $request['system'], $copy);
	}

	private static function copy_row(array $item, string $system, ?array $copy): array {
		return ['item' => $item['id'], 'name' => $item['name'], 'system' => $system, 'version' => $copy['version'] ?? '', 'size' => $copy['size'] ?? null, 'age' => $copy['age'] ?? null];
	}

	/** Tries a source that may not be saved yet: is it there, how big is it, does it need the proxy? */
	private static function try_source($request) {
		try {
			$source = AIO_Schema::source((array) $request['source'], 'source');
		} catch (AIO_Invalid $e) {
			return new WP_Error('aio_invalid', $e->getMessage(), ['status' => 400, 'field' => $e->field]);
		}
		$item = ['name' => (string) $request['name'], 'sources' => ['any' => $source]];
		if (self::flag($request, 'lookup')) { // For "Choose files and folders", where the browser downloads it.
			return self::locate($item, 'any', null, true);
		}
		$started = microtime(true);
		[$found, $probe] = AIO_Links::try_out($source, self::resolver(true));
		if (is_wp_error($found)) {
			return ['ok' => false, 'status' => 0, 'message' => $found->get_error_message()];
		}
		$found['filename'] = $probe['filename'] ?: $found['filename'];
		return $probe['ok']
			? self::target($found, $source, $found['proxy'] || !$probe['cors'], 0, false, $item['name'], '') + $probe + ['ms' => (int) ((microtime(true) - $started) * 1000)]
			: $probe + ['address' => $found['url']];
	}

	/** Is there an app list at an address that may not be saved yet? */
	private static function try_shop($request) {
		if (!preg_match('~^https://[^\s/]~i', $request['url'])) {
			return new WP_Error('aio_invalid', 'Use a full address that starts with https://', ['status' => 400, 'field' => 'shopUrl']);
		}
		$list = AIO_Shop::load($request['url']);
		return is_wp_error($list) ? $list : ['apps' => count($list['apps'])];
	}

	private static function github($request) {
		if (!preg_match('~^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$~D', $request['repo'])) {
			return new WP_Error('aio_invalid', 'Write the GitHub repository as owner/name.', ['status' => 400, 'field' => 'repo']);
		}
		return self::resolver(true)->release($request['repo'], self::flag($request, 'prerelease'));
	}

	// AIO admins -------------------------------------------------------------

	private static function add_console($request) {
		$slug = AIO_Schema::slug($request['slug'] ?: $request['name']);
		if ($slug === '') {
			return new WP_Error('aio_invalid', 'Use letters or numbers in the name.', ['status' => 400, 'field' => 'name']);
		}
		$data = AIO_Schema::clean([
			'name' => $request['name'],
			'zipName' => AIO_Resolver::safe_name(str_replace(' ', '-', $request['name'])) . '-AIO',
			'sections' => [['id' => 'downloads', 'name' => 'Downloads']],
		]);
		if (is_wp_error($data)) {
			return $data;
		}
		$done = AIO_Store::create(substr($slug, 0, 64), $data, get_current_user_id());
		return is_wp_error($done) ? $done : ['slug' => substr($slug, 0, 64)];
	}

	private static function delete_console($request): array {
		AIO_Store::delete($request['slug']);
		return ['deleted' => true];
	}

	private static function users(): array {
		return AIO_Users::list();
	}

	private static function add_user($request) {
		$id = AIO_Users::create((string) $request['username'], (string) $request['password'], (string) $request['role'], (array) $request['consoles']);
		return is_wp_error($id) ? $id : ['id' => $id];
	}

	private static function change_user($request) {
		$changes = [];
		foreach (['username', 'password', 'role'] as $key) {
			if (isset($request[$key])) {
				$changes[$key] = (string) $request[$key];
			}
		}
		if (isset($request['consoles'])) {
			$changes['consoles'] = (array) $request['consoles'];
		}
		$done = AIO_Users::update((int) $request['id'], $changes);
		return is_wp_error($done) ? $done : ['saved' => true];
	}

	private static function delete_user($request) {
		$done = AIO_Users::delete((int) $request['id']);
		return is_wp_error($done) ? $done : ['deleted' => true];
	}

	private static function settings(): array {
		$settings = AIO_Settings::all();
		unset($settings['github_tokens']); // They stay on the server.
		$settings['texts'] = (object) $settings['texts']; // An empty list would become [].
		$settings['cache_size'] = AIO_Cache::size();
		$settings['fonts'] = AIO_Fonts::state();
		$settings['github'] = AIO_Github::left();
		$settings['plugin'] = AIO_Updates::state();
		$settings['traffic'] = AIO_Traffic::summary();
		$settings['page_url'] = $settings['page_id'] ? (string) get_permalink($settings['page_id']) : '';
		$settings['pages'] = array_map(fn($page) => ['id' => $page->ID, 'title' => $page->post_title ?: "Page {$page->ID}"], get_pages() ?: []);
		return $settings;
	}

	private static function change_settings($request) {
		$parts = fn() => [AIO_Settings::get('texts'), AIO_Fonts::current()];
		$before = $parts();
		$done = AIO_Settings::set((array) $request->get_json_params());
		if ($before !== $parts()) {
			AIO_Assets::empty_page_caches(); // They are part of the page itself.
		}
		return is_wp_error($done) ? $done : self::settings();
	}

	private static function add_font($request) {
		$id = AIO_Fonts::add($request['name'], $request->get_file_params(), (bool) $request['every_weight']);
		return is_wp_error($id) ? $id : ['id' => $id] + AIO_Fonts::state();
	}

	private static function font_progress($request): array {
		return AIO_Fonts::progress($request['id']);
	}

	private static function delete_font($request) {
		$done = AIO_Fonts::delete($request['id']);
		return is_wp_error($done) ? $done : AIO_Fonts::state();
	}

	private static function empty_cache(): array {
		AIO_Cache::clear();
		return self::settings();
	}

	/** The lists that come with the plugin, in the form of an export file. */
	private static function premade(): array {
		return ['aio' => 2, 'consoles' => array_map(function ($slug) {
			$data = json_decode(file_get_contents(AIO_DIR . "data/$slug.json"), true);
			return ['slug' => $slug, 'name' => $data['name'], 'data' => $data];
		}, ['wii', 'wii-u', 'vwii'])];
	}

	/**
	 * Saves the drafts of several consoles: {slug, data, rev}, without a rev it is a new one. The panel already
	 * put together what was chosen. Checks everything first, so a bad file changes nothing.
	 */
	private static function import($request) {
		$consoles = $request['consoles'];
		$bad = new WP_Error('aio_invalid', 'This is not an export file of the AIO Downloader.', ['status' => 400]);
		if (!is_array($consoles) || !$consoles) {
			return $bad;
		}
		$ready = [];
		foreach ($consoles as $console) {
			$slug = is_string($console['slug'] ?? null) ? $console['slug'] : '';
			if ($slug === '' || $slug !== AIO_Schema::slug($slug) || strlen($slug) > 64 || isset($ready[$slug])) {
				return $bad;
			}
			$rev = (int) ($console['rev'] ?? 0);
			if (!($rev ? AIO_Access::can_edit($slug) : AIO_Access::is_admin())) {
				return new WP_Error('aio_forbidden', $rev ? 'You cannot change this console.' : 'Only an AIO admin can add consoles.', ['status' => 403]);
			}
			$given = is_array($console['data'] ?? null) ? $console['data'] : [];
			$data = AIO_Schema::clean($given);
			if (is_wp_error($data)) {
				$field = $data->get_error_data()['field'];
				$name = preg_match('/^(items|presets)\.(\d+)\./', $field, $m) ? array_values(array_filter($given[$m[1]], 'is_array'))[(int) $m[2]]['name'] ?? '' : '';
				return new WP_Error('aio_invalid', ($name !== '' && is_string($name) ? $name : $slug) . ": {$data->get_error_message()} ($field)", ['status' => 400]);
			}
			$old = AIO_Store::draft($slug);
			if (!$rev && $old) {
				return new WP_Error('aio_exists', "There already is a console with the address name $slug.", ['status' => 409]);
			}
			if ($rev && $rev !== ($old['rev'] ?? 0)) {
				return new WP_Error('aio_conflict', "The console $slug was changed in the meantime. Nothing was imported. Reload the page and try again.", ['status' => 409]);
			}
			$ready[$slug] = [$data, $rev];
		}
		foreach ($ready as $slug => [$data, $rev]) {
			$done = $rev
				? AIO_Store::save_draft($slug, $data, $rev, get_current_user_id())
				: AIO_Store::create($slug, $data, get_current_user_id());
			if (is_wp_error($done)) {
				return $done;
			}
		}
		return ['imported' => array_keys($ready)];
	}

	// Helpers ----------------------------------------------------------------

	/**
	 * @param bool $ask_now Ask GitHub again, whatever is remembered. For everything an editor does by hand.
	 * @param bool $spare_tokens Use the saved GitHub tokens only if GitHub allows no more lookups without one.
	 */
	public static function resolver(bool $ask_now = false, bool $spare_tokens = false): AIO_Resolver {
		return new AIO_Resolver(fn(string $url, array $headers) => AIO_Github::ask($url, $headers, $ask_now, $spare_tokens));
	}

	private static function flag($request, string $name): bool {
		return rest_sanitize_boolean($request[$name] ?? false);
	}

	private static function rev($result) {
		return is_wp_error($result) ? $result : ['rev' => $result];
	}

	private static function missing(): WP_Error {
		return new WP_Error('aio_not_found', 'This was not found. It may have been deleted.', ['status' => 404]);
	}
}
