<?php
defined('ABSPATH') || exit;

/**
 * The font of the download page. Visitors always get it from this site, so no other company sees their address.
 * DM Sans is in the plugin. Any other font has a folder in the uploads with its files, a style sheet and a font.json that describes it.
 * One of the catalogue (fontsource.org) is fetched once, when someone chooses it. Own fonts are uploaded and stay until they are deleted.
 */
class AIO_Fonts {
	const DEFAULT = 'dm-sans';
	const CATALOGUE = 'https://api.fontsource.org/v1/fonts/';
	const FILES = 'https://cdn.jsdelivr.net/fontsource/fonts/';
	const OWN = 'own.';
	/** Largest file of an own font. */
	const MOST = 5 * 1024 * 1024;
	/** Chinese, Japanese and Korean fonts are this large. Visitors only load the parts whose letters are on the page. */
	const MOST_FETCHED = 30 * 1024 * 1024;
	const FORMATS = ['woff2' => 'woff2', 'woff' => 'woff', 'ttf' => 'truetype', 'otf' => 'opentype'];
	const FALLBACKS = ['serif' => 'serif', 'monospace' => 'monospace', 'handwriting' => 'cursive'];

	/** Two sites can share their uploads, so each has its own folder. Visitors can see its name, so it does not tell the prefix of the tables. */
	private static function place(): string {
		return '/aio-downloader-fonts/' . substr(md5(DB_NAME . $GLOBALS['wpdb']->prefix), 0, 8);
	}

	public static function dir(): string {
		return wp_upload_dir(null, false)['basedir'] . self::place();
	}

	private static function url(string $id): string {
		return $id === self::DEFAULT ? AIO_URL . 'assets/fonts/' . self::DEFAULT : set_url_scheme(wp_upload_dir(null, false)['baseurl']) . self::place() . "/$id";
	}

	/** What is stored about a font, or null if it is not (completely) here. */
	private static function find(string $id): ?array {
		if (!preg_match('/^(own\.[a-f0-9]{8}|[a-z0-9][a-z0-9-]{0,99})$/D', $id)) {
			return null;
		}
		$folder = $id === self::DEFAULT ? AIO_DIR . 'assets/fonts/' . self::DEFAULT : self::dir() . "/$id";
		$font = is_file("$folder/font.json") && is_file("$folder/font.css") ? json_decode((string) file_get_contents("$folder/font.json"), true) : null;
		$missing = array_filter($font['faces'] ?? [], fn($face) => !is_file("$folder/{$face['file']}"));
		return is_array($font) && !$missing ? ['id' => $id] + $font : null;
	}

	/** The font visitors see. Null: that of the website. If its files are gone, it is DM Sans. */
	public static function current(): ?array {
		$id = AIO_Settings::get('font');
		return $id === '' ? null : self::find($id) ?? self::find(self::DEFAULT);
	}

	/** Adds the font to the page. The browser keeps its files. */
	/** @param string $after the style sheet it belongs to */
	public static function enqueue(string $after): void {
		$font = self::current();
		if ($font) {
			wp_enqueue_style('aio-font', self::url($font['id']) . '/font.css', [$after], $font['version']);
		}
	}

	/** For the settings. */
	public static function state(): array {
		$id = AIO_Settings::get('font');
		$own = array_values(array_filter(array_map(fn($path) => self::find(basename($path)), glob(self::dir() . '/' . self::OWN . '*') ?: [])));
		usort($own, fn($a, $b) => strcasecmp($a['name'], $b['name']));
		$current = self::current();
		return [
			'current' => $current ? self::view($current) : null,
			'css' => $current ? self::url($current['id']) . "/font.css?ver={$current['version']}" : '',
			'lost' => $id !== '' && !self::find($id),
			'builtIn' => self::view(self::find(self::DEFAULT)),
			'own' => array_map([self::class, 'view'], $own),
			'most' => min(self::MOST, wp_max_upload_size()),
		];
	}

	/** visitors: how many bytes a page with Latin letters loads the first time */
	private static function view(array $font): array {
		return ['id' => $font['id'], 'name' => $font['name'], 'size' => $font['size'], 'visitors' => $font['visitors'], 'url' => self::url($font['id']) . '/' . $font['preview']];
	}

	/** Makes sure that a font is here before visitors get it. @return true|WP_Error */
	public static function prepare(string $id) {
		if ($id === '' || self::find($id)) {
			return true;
		}
		if (str_starts_with($id, self::OWN) || !preg_match('/^[a-z0-9][a-z0-9-]{0,99}$/D', $id)) {
			return self::error('This font is not here any more. Please choose another one.');
		}
		try {
			return self::fetch($id);
		} finally {
			delete_transient(self::progress_name($id));
		}
	}

	/** How many files of a font are here, while someone waits for it. total is 0 if that is not known. @return array{done: int, total: int} */
	public static function progress(string $id): array {
		$progress = get_transient(self::progress_name($id));
		return is_array($progress) ? $progress : ['done' => 0, 'total' => 0];
	}

	private static function progress_name(string $id): string {
		return 'aio_font_' . md5($id);
	}

	/** Gets a font of the catalogue: normal and bold, with all its scripts. @return true|WP_Error */
	private static function fetch(string $id) {
		AIO_Proxy::long_task(true);
		$reply = self::ask(self::CATALOGUE . $id);
		if ($reply === 404) {
			return self::error('This font is not in the catalogue any more. Please choose another one.');
		}
		$font = is_string($reply) ? json_decode($reply, true) : null;
		$name = is_string($font['family'] ?? null) ? sanitize_text_field($font['family']) : '';
		$failed = self::error('This font could not be fetched. Visitors still see the one before. Please try again in a few minutes, or choose another one.', 502);
		if ($name === '' || !is_array($font['variants'] ?? null)) {
			return $failed;
		}
		// The catalogue also names weights and styles that have no files.
		$with = fn(string $style) => array_filter(array_keys($font['variants']), fn($weight) => is_int($weight) && !empty($font['variants'][$weight][$style]));
		$style = $with('normal') ? 'normal' : 'italic';
		$weights = self::weights($with($style));
		if (!$weights) {
			return self::error('The catalogue has no files of this font. Please choose another one.');
		}
		$main = isset($font['variants'][$weights[0]][$style]['latin']) ? 'latin' : (string) ($font['defSubset'] ?? '');
		$files = [];
		$faces = [];
		$size = 0;
		$total = array_sum(array_map(fn($weight) => count($font['variants'][$weight][$style]), $weights));
		foreach ($weights as $weight) {
			$parts = (array) ($font['variants'][$weight][$style] ?? []);
			// If a letter is in several files, browsers take the last one. That has to be the small one nearly every page needs anyway.
			uksort($parts, fn($a, $b) => [$a === $main, $a] <=> [$b === $main, $b]);
			foreach ($parts as $part => $formats) {
				$url = $formats['url']['woff2'] ?? '';
				if (!is_string($url) || !str_starts_with($url, self::FILES) || !preg_match('/^[a-z0-9-]+$/D', (string) $part)) {
					return $failed;
				}
				set_transient(self::progress_name($id), ['done' => count($faces), 'total' => $total], 5 * MINUTE_IN_SECONDS);
				$bytes = self::ask($url);
				$size += is_string($bytes) ? strlen($bytes) : 0;
				if (!is_string($bytes) || (self::read($bytes)['ending'] ?? '') !== 'woff2') {
					return $failed;
				}
				if ($size > self::MOST_FETCHED) {
					return self::error('This font is too large for a website. Please choose another one.');
				}
				$range = $font['unicodeRange'][$part] ?? '';
				$file = "$part-$weight-" . substr(md5($bytes), 0, 8) . '.woff2';
				$files[$file] = $bytes;
				$faces[] = ['file' => $file, 'weight' => (string) $weight, 'style' => $style, 'range' => is_string($range) && preg_match('/^[U+0-9A-F?, -]+$/Di', $range) ? $range : '', 'main' => $part === $main];
			}
		}
		return $faces ? self::store($id, $name, (string) ($font['category'] ?? ''), $faces, $files) : $failed;
	}

	/** @return string|int What the address sent, or the error it answered with (0: nothing) */
	private static function ask(string $url) {
		$reply = wp_remote_get($url, ['timeout' => 30, 'redirection' => 2]);
		$status = is_wp_error($reply) ? 0 : (int) wp_remote_retrieve_response_code($reply);
		if ($status !== 200) {
			error_log("AIO Downloader: $url failed: " . (is_wp_error($reply) ? $reply->get_error_message() : "error $status"));
			return $status;
		}
		return wp_remote_retrieve_body($reply);
	}

	/**
	 * Adds an own font.
	 * @param array $uploads regular and maybe bold, each as PHP describes an uploaded file
	 * @param bool $every_weight The browser found that the regular file has all weights. A variable font can also vary in something else.
	 * @return string|WP_Error its id
	 */
	public static function add(string $name, array $uploads, bool $every_weight = false) {
		$name = sanitize_text_field($name);
		if ($name === '' || mb_strlen($name) > 60) {
			return self::error('Give the font a name with at most 60 characters.', 400, 'name');
		}
		$files = [];
		$faces = [];
		$has_bold = ($uploads['bold']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_NO_FILE;
		foreach (['regular' => '400', 'bold' => '700'] as $part => $weight) {
			$upload = $uploads[$part] ?? null;
			$problem = $upload['error'] ?? UPLOAD_ERR_NO_FILE;
			if ($problem === UPLOAD_ERR_NO_FILE && $part === 'bold') {
				continue;
			}
			if ($problem === UPLOAD_ERR_NO_FILE) {
				return self::error('Choose the file of the font.', 400, $part);
			}
			if (in_array($problem, [UPLOAD_ERR_INI_SIZE, UPLOAD_ERR_FORM_SIZE], true) || ($upload['size'] ?? 0) > self::MOST) {
				return self::error('This file is too large. The most is ' . size_format(min(self::MOST, wp_max_upload_size())) . '.', 400, $part);
			}
			$bytes = $problem === UPLOAD_ERR_OK ? file_get_contents($upload['tmp_name']) : false;
			if ($bytes === false) {
				return self::error('The file did not arrive. Please try again.', 400, $part);
			}
			$kind = self::read($bytes);
			if (!$kind) {
				return self::error('This is not a font that browsers can use. It has to be a WOFF2, WOFF, TTF or OTF file.', 400, $part);
			}
			$file = "$part-" . substr(md5($bytes), 0, 8) . ".{$kind['ending']}";
			$files[$file] = $bytes;
			$faces[] = ['file' => $file, 'weight' => $every_weight && $kind['variable'] && !$has_bold ? '100 1000' : $weight, 'style' => 'normal', 'range' => '', 'main' => true];
		}
		$id = self::OWN . bin2hex(random_bytes(4));
		$done = self::store($id, $name, '', $faces, $files);
		return is_wp_error($done) ? $done : $id;
	}

	/** @return true|WP_Error */
	public static function delete(string $id) {
		if (!str_starts_with($id, self::OWN) || !self::find($id)) {
			return new WP_Error('aio_not_found', 'This font is not here any more.', ['status' => 404]);
		}
		if (AIO_Settings::get('font') === $id) {
			return self::error('Visitors see this font at the moment. Choose another one and save the settings first.', 409);
		}
		self::remove(self::dir() . "/$id");
		return true;
	}

	/** Only the chosen font of the catalogue is kept. Pages that a caching plugin still has may need the one before for a while, so this runs once a day. */
	public static function tidy(): void {
		foreach (is_dir(self::dir()) ? array_diff(scandir(self::dir()), ['.', '..']) : [] as $name) {
			$folder = self::dir() . "/$name";
			$is_old = $name[0] === '.' ? time() - (int) @filemtime($folder) > DAY_IN_SECONDS : !str_starts_with($name, self::OWN) && $name !== AIO_Settings::get('font');
			if ($is_old) {
				self::remove($folder);
			}
		}
	}

	/** Deletes every font, also the own ones. */
	public static function clear(): void {
		foreach (is_dir(self::dir()) ? array_diff(scandir(self::dir()), ['.', '..']) : [] as $name) {
			self::remove(self::dir() . "/$name");
		}
		@rmdir(self::dir());
		@rmdir(dirname(self::dir())); // Only if it is empty.
	}

	/** Everything goes into a new folder first, so there is never half a font. @return true|WP_Error */
	private static function store(string $id, string $name, string $category, array $faces, array $files) {
		$css = self::css($category, $faces);
		$main = array_column(array_filter($faces, fn($face) => $face['main']), 'file');
		$sum = fn(array $names) => array_sum(array_map(fn($name) => strlen($files[$name]), $names));
		$size = $sum(array_keys($files));
		$visitors = strlen($css) + $sum(array_unique($main));
		$files['font.css'] = $css;
		$files['font.json'] = wp_json_encode([
			'name' => $name, 'category' => $category, 'version' => substr(md5($css), 0, 8), 'size' => $size, 'visitors' => $visitors,
			'preview' => $main[0] ?? $faces[0]['file'], 'faces' => $faces,
		]);
		$new = self::dir() . '/.new-' . bin2hex(random_bytes(6));
		$place = self::dir() . "/$id";
		$ok = AIO_Cache::has_room(array_sum(array_map('strlen', $files))) && wp_mkdir_p($new);
		foreach ($files as $file => $bytes) {
			$ok = $ok && file_put_contents("$new/$file", $bytes) === strlen($bytes);
		}
		if ($ok) {
			self::remove($place); // What is left of a font whose files are gone.
			$ok = rename($new, $place);
		}
		if (!$ok) {
			self::remove($new);
			return self::error('The font could not be saved. The disk of this server may be full, or WordPress may not write into its folder "uploads".', 500);
		}
		return true;
	}

	private static function remove(string $folder): void {
		foreach (is_dir($folder) ? array_diff(scandir($folder), ['.', '..']) : [] as $file) {
			@unlink("$folder/$file");
		}
		@rmdir($folder);
	}

	private static function error(string $message, int $status = 400, string $field = 'font'): WP_Error {
		return new WP_Error('aio_invalid', $message, ['status' => $status, 'field' => $field]);
	}

	// Without WordPress ------------------------------------------------------

	/** The weights that are needed: one for texts, and one for what the page shows bold (600). @param int[] $all */
	public static function weights(array $all): array {
		$nearest = function (array $from, int $to) {
			usort($from, fn($a, $b) => [abs($a - $to), $b] <=> [abs($b - $to), $a]);
			return $from[0] ?? null;
		};
		$normal = $nearest($all, 400);
		$bold = $nearest(array_filter($all, fn($weight) => $weight >= 600), 600);
		return array_values(array_unique(array_filter([$normal, $normal < 600 ? $bold : null])));
	}

	/** The style sheet of a font. The log keeps its own, where all letters have the same width. */
	public static function css(string $category, array $faces): string {
		$css = '';
		foreach ($faces as ['file' => $file, 'weight' => $weight, 'style' => $style, 'range' => $range]) {
			$format = self::FORMATS[pathinfo($file, PATHINFO_EXTENSION)];
			$css .= "@font-face { font-family: \"AIO Downloader\"; src: url(\"$file\") format(\"$format\"); font-weight: $weight; font-style: $style; font-display: swap;" . ($range === '' ? '' : " unicode-range: $range;") . " }\n";
		}
		return $css . '.aio, .aio :not(.aio-log, .aio-log *) { font-family: "AIO Downloader", ' . (self::FALLBACKS[$category] ?? 'sans-serif') . "; }\n";
	}

	/** What kind of font this is, or null if it is none. variable: one file has every weight. @return ?array{ending: string, variable: bool} */
	public static function read(string $bytes): ?array {
		$ending = ['wOF2' => 'woff2', 'wOFF' => 'woff', "\0\1\0\0" => 'ttf', 'true' => 'ttf', 'OTTO' => 'otf'][substr($bytes, 0, 4)] ?? null;
		$at = ['woff2' => 48, 'woff' => 44][$ending] ?? 12;
		if ($ending === null || strlen($bytes) <= $at) {
			return null;
		}
		$count = unpack('n', $bytes, $at === 12 ? 4 : 12)[1];
		$tags = $ending === 'woff2' ? self::tags_of_woff2($bytes, $count)
			: array_map(fn($i) => substr($bytes, $at + $i * ($ending === 'woff' ? 20 : 16), 4), range(0, max(0, $count - 1)));
		return in_array('cmap', $tags, true) ? ['ending' => $ending, 'variable' => in_array('fvar', $tags, true)] : null;
	}

	/** The parts of a WOFF2 file, as far as they matter here. Their list has numbers for known names, and lengths of 1 to 5 bytes. */
	private static function tags_of_woff2(string $bytes, int $count): array {
		$at = 48;
		$end = strlen($bytes);
		$skip = function () use ($bytes, &$at, $end): void {
			while ($at < $end && ord($bytes[$at++]) & 0x80);
		};
		$tags = [];
		for ($i = 0; $i < $count; $i++) {
			if ($at >= $end) {
				return []; // Cut off.
			}
			$flags = ord($bytes[$at++]);
			$known = $flags & 63;
			$tags[] = [0 => 'cmap', 10 => 'glyf', 11 => 'loca', 47 => 'fvar', 63 => substr($bytes, $at, 4)][$known] ?? '';
			$at += $known === 63 ? 4 : 0;
			$skip();
			$is_glyphs = $known === 10 || $known === 11;
			if ($is_glyphs ? $flags >> 6 !== 3 : $flags >> 6 !== 0) { // This part was changed to make it smaller, so it has a second length.
				$skip();
			}
		}
		return $at < $end ? $tags : [];
	}
}
