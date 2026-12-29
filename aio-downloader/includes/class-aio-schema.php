<?php
defined('ABSPATH') || exit;

/** The shape of a console's data. Everything that is saved goes through clean(). */
class AIO_Schema {
	const SYSTEMS = ['any', 'windows', 'linux', 'mac'];
	/** Before the id of a choice in the dropdown of a section, for a file that is only for that choice. */
	const OPTION = 'option-';
	/** Texts of the "I'm lost" tutorial. Empty means the built-in text, see help.js. */
	const HELP = ['about', 'presets', 'downloads', 'system', 'model', 'zip', 'card', 'extract', 'backup', 'end'];
	/** Its steps, in their order. Each has a title and can be left out. */
	const STEPS = ['about', 'model', 'presets', 'downloads', 'system', 'zip', 'card', 'extract', 'end'];
	/** The built-in steps of "What now?", see NEXT in help.js. Others are of the kind "own". */
	const NEXT = ['extract', 'extractPc', 'eject', 'programs', 'guide'];

	/** @return array|WP_Error Tidied data. An error's data names the field. */
	public static function clean(array $data) {
		try {
			return self::console($data);
		} catch (AIO_Invalid $e) {
			return new WP_Error('aio_invalid', $e->getMessage(), ['status' => 400, 'field' => $e->field]);
		}
	}

	/** "Wii U" -> "wii-u" */
	public static function slug(string $text): string {
		return trim(preg_replace('/[^a-z0-9]+/', '-', strtolower($text)), '-');
	}

	private static function console(array $d): array {
		$models = self::named($d, 'models');
		$sections = self::sections($d);
		$clean = [
			'name' => self::text($d, 'name', 'name', 100, true),
			'description' => self::text($d, 'description', 'description', 200),
			'icon' => self::address($d, 'icon', 'icon', false),
			'visible' => (bool) ($d['visible'] ?? true),
			'zipName' => self::file_name($d, 'zipName', 'zipName') ?: 'AIO',
			'sdCard' => (bool) ($d['sdCard'] ?? false),
			'shopBrowser' => (bool) ($d['shopBrowser'] ?? true),
			'shopTitle' => self::text($d, 'shopTitle', 'shopTitle', 60),
			'shopUrl' => $shop = self::address($d, 'shopUrl', 'shopUrl', false), // Another list in the format of the shop.
			'shopProxy' => $shop !== '' && ($d['shopProxy'] ?? false), // Send that list and its apps through this site.
			'help' => self::help(is_array($d['help'] ?? null) ? $d['help'] : []),
			'models' => $models,
			'sections' => $sections,
			'presets' => [],
			'items' => [],
		];

		$ids = [];
		foreach (self::rows($d, 'items') as $i => $row) {
			$item = self::item($row, "items.$i", array_column($sections, null, 'id'), array_column($models, 'id'));
			if (isset($ids[$item['id']])) {
				throw new AIO_Invalid("items.$i.id", "Two downloads have the same id \"{$item['id']}\".");
			}
			$ids[$item['id']] = true;
			$clean['items'][] = $item;
		}
		$clean['items'] = self::cards($clean['items']);
		// The order the pages show them in, so "the lower one wins" is what people see. The parts of a card follow its first download.
		$order = array_flip(array_column($sections, 'id'));
		$place = array_flip(array_column($clean['items'], 'id'));
		$first = fn($item) => $item['card'] === '' ? $item['id'] : $item['card'];
		$rank = fn($item) => [$order[$item['section']], $place[$first($item)], $item['card'] !== '', $place[$item['id']]];
		usort($clean['items'], fn($a, $b) => $rank($a) <=> $rank($b));
		$card_of = array_map($first, array_column($clean['items'], null, 'id'));

		foreach (self::named($d, 'presets') as $i => $preset) {
			$row = self::rows($d, 'presets')[$i];
			$preset += [
				'description' => self::text($row, 'description', "presets.$i.description", 300),
				'zipName' => self::file_name($row, 'zipName', "presets.$i.zipName"),
				'folder' => self::folder($row['folder'] ?? '', "presets.$i.folder"),
			];
			$preset['rules'] = self::rules(is_array($row['rules'] ?? null) ? $row['rules'] : [], "presets.$i.rules", $preset['folder']);
			$wanted = self::strings($row['items'] ?? []);
			$wanted = array_values(array_filter($wanted, fn($id) => isset($ids[$id])));
			// A card has one tick, so a preset has all its parts or none.
			$cards = array_intersect_key($card_of, array_flip($wanted));
			$parts = array_map('strval', array_keys(array_filter($card_of, fn($card) => in_array($card, $cards, true))));
			$preset['items'] = array_values(array_unique([...$wanted, ...$parts], SORT_STRING));
			$clean['presets'][] = $preset;
		}
		return $clean;
	}

	private static function help(array $h): array {
		$clean = [];
		foreach (self::HELP as $key) {
			$clean[$key] = self::text($h, $key, "help.$key", 1000);
		}
		$clean['guideName'] = self::text($h, 'guideName', 'help.guideName', 100);
		$clean['guideUrl'] = self::address($h, 'guideUrl', 'help.guideUrl', false);
		foreach (self::STEPS as $key) {
			$clean['titles'][$key] = self::text(is_array($h['titles'] ?? null) ? $h['titles'] : [], $key, "help.titles.$key", 100);
		}
		$clean['hidden'] = array_values(array_intersect(self::STEPS, self::strings($h['hidden'] ?? [])));
		$clean['chapters'] = [];
		foreach (self::rows($h, 'chapters') as $row) {
			self::match($row, 'time', 'help.chapters', '/^\d{1,2}(:[0-5]\d){1,2}$/', 'Start each line with a time, for example 2:05');
			$clean['chapters'][] = ['time' => $row['time'], 'name' => self::text($row, 'name', 'help.chapters', 150, true, "Write what there is to see at {$row['time']}.")];
		}
		$clean['next'] = self::next(is_array($h['next'] ?? null) ? $h['next'] : []);
		return $clean;
	}

	/** "What now?" after a zip: a title and steps in their order. Empty texts mean the built-in ones. */
	private static function next(array $n): array {
		$clean = ['title' => self::text($n, 'title', 'help.next.title', 100), 'steps' => []];
		foreach (self::rows($n, 'steps') as $i => $row) {
			$kind = $row['kind'] ?? '';
			if ($kind !== 'own' && (!in_array($kind, self::NEXT, true) || in_array($kind, array_column($clean['steps'], 'kind'), true))) {
				continue;
			}
			$when = in_array($row['when'] ?? '', ['zip', 'card'], true) ? $row['when'] : 'any';
			$clean['steps'][] = [
				'kind' => $kind,
				'when' => $kind === 'own' ? $when : '',
				'show' => (bool) ($row['show'] ?? true),
				'title' => self::text($row, 'title', "help.next.steps.$i.title", 100, $kind === 'own', 'Write a title for this step.'),
				'text' => self::text($row, 'text', "help.next.steps.$i.text", 1000),
			];
		}
		if (count($clean['steps']) > 30) {
			throw new AIO_Invalid('help.next.steps', 'Use at most 30 steps.');
		}
		return $clean;
	}

	/** Downloads on the card of another one: that one has to be in the same section, and is on a card of its own. */
	private static function cards(array $items): array {
		$all = array_column($items, null, 'id');
		$instead = []; // If the first download of a card is gone or in another section, the next one takes its place.
		foreach ($items as &$item) {
			$seen = [$item['id']];
			$next = $item['card'];
			while (isset($all[$next]) && !in_array($next, $seen, true)) {
				$seen[] = $next;
				$next = $all[$next]['card'];
			}
			$first = isset($all[$next]) ? $item['id'] : ($next === '' ? end($seen) : $next); // The first case is a circle.
			if ($first !== $item['id'] && ($all[$first]['section'] ?? null) !== $item['section']) {
				$first = $instead["$first {$item['section']}"] ??= $item['id'];
			}
			$item['card'] = $first === $item['id'] ? '' : $first;
		}
		return $items;
	}

	private static function item(array $d, string $at, array $sections, array $models): array {
		$section = $d['section'] ?? '';
		if (!is_string($section) || !isset($sections[$section])) {
			throw new AIO_Invalid("$at.section", 'Choose a section for this download.');
		}
		$folder = self::folder($d['folder'] ?? '', "$at.folder");
		return [
			'id' => self::id($d, 'id', "$at.id"),
			'name' => self::text($d, 'name', "$at.name", 100, true),
			'description' => self::text($d, 'description', "$at.description", 500),
			'icon' => self::address($d, 'icon', "$at.icon", false),
			'section' => $section,
			'card' => is_string($d['card'] ?? null) ? $d['card'] : '', // The id of the download whose card it is on. See cards().
			'enabled' => (bool) ($d['enabled'] ?? true),
			'models' => array_values(array_intersect($models, self::strings($d['models'] ?? []))),
			'writesNand' => (bool) ($d['writesNand'] ?? false),
			'warning' => self::text($d, 'warning', "$at.warning", 60),
			'skipOuter' => (bool) ($d['skipOuter'] ?? false),
			'folder' => $folder,
			'filename' => self::file_name($d, 'filename', "$at.filename"),
			'sources' => self::sources($d['sources'] ?? [], $at, $sections[$section], self::text($d, 'name', "$at.name", 100, true)),
			'rules' => self::rules(is_array($d['rules'] ?? null) ? $d['rules'] : [], "$at.rules", $folder),
		];
	}

	/** One file for everyone, one for each kind of PC, or one for each choice of the section's dropdown. */
	private static function sources($sources, string $item, array $section, string $download): array {
		$at = "$item.sources";
		$sources = is_array($sources) ? $sources : [];
		$options = array_map(fn($option) => self::OPTION . $option['id'], $section['dropdown']['options'] ?? []);
		foreach (array_keys($sources) as $key) {
			if (str_starts_with((string) $key, self::OPTION) && !in_array($key, $options, true)) {
				$name = $section['name'];
				throw new AIO_Invalid("$item.section", "\"$download\" has files for the choices of a dropdown, and \"$name\" does not have those choices.");
			}
		}
		$clean = [];
		foreach ([...self::SYSTEMS, ...$options] as $key) {
			if (is_array($sources[$key] ?? null)) {
				$clean[$key] = self::source($sources[$key], "$at.$key");
			}
		}
		if (!$clean) {
			throw new AIO_Invalid($at, 'Choose where this download comes from.');
		}
		$kinds = [isset($clean['any']), (bool) array_intersect_key($clean, ['windows' => 1, 'linux' => 1, 'mac' => 1]), (bool) array_intersect(array_keys($clean), $options)];
		if (count(array_filter($kinds)) > 1) {
			throw new AIO_Invalid($at, 'Use either one file for everyone, or separate files for Windows, Linux and Mac, or separate files for each choice of the dropdown.');
		}
		return $clean;
	}

	/** Checks one source. Also used for sources that are only being tried out. */
	public static function source(array $s, string $at): array {
		$unpack = ['unpack' => (bool) ($s['unpack'] ?? true)];
		switch ($s['type'] ?? '') {
			case 'osc':
				self::match($s, 'slug', "$at.slug", '/^[A-Za-z0-9._-]+$/', 'Choose an app from the Open Shop Channel.');
				if (str_contains($s['slug'], '..')) {
					throw new AIO_Invalid("$at.slug", 'Choose an app from the Open Shop Channel.');
				}
				return ['type' => 'osc', 'slug' => $s['slug']] + $unpack;
			case 'hbas':
				self::match($s, 'store', "$at.store", '/^(wiiu|switch)$/', 'Choose Wii U or Switch.');
				self::match($s, 'slug', "$at.slug", '/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/', 'Choose an app from the Homebrew App Store.');
				return ['type' => 'hbas', 'store' => $s['store'], 'slug' => $s['slug']] + $unpack;
			case 'github':
				self::match($s, 'repo', "$at.repo", '~^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$~', 'Write the GitHub repository as owner/name.');
				$asset = self::text($s, 'asset', "$at.asset", 200, true, 'Choose the file of the release.');
				return ['type' => 'github', 'repo' => $s['repo'], 'asset' => $asset, 'prerelease' => (bool) ($s['prerelease'] ?? false)] + $unpack;
			case 'drive':
				self::match($s, 'fileId', "$at.fileId", '/^[A-Za-z0-9_-]{20,100}$/', 'Use the Google Drive link of a single file.');
				return ['type' => 'drive', 'fileId' => $s['fileId']] + $unpack;
			case 'url':
				return [
					'type' => 'url',
					'url' => self::address($s, 'url', "$at.url", true),
					'proxy' => (bool) ($s['proxy'] ?? false),
					'fresh' => (bool) ($s['fresh'] ?? false),
				] + $unpack;
		}
		throw new AIO_Invalid("$at.type", 'Choose where this download comes from.');
	}

	/** @param string $folder where everything goes. A move that starts with "/" does not go into it. */
	private static function rules(array $r, string $at, string $folder): array {
		$mode = $r['mode'] ?? 'keep-except';
		if (!in_array($mode, ['keep-except', 'keep-only'], true)) {
			throw new AIO_Invalid("$at.mode", 'Choose which files to keep.');
		}
		$patterns = array_map(fn($p) => str_replace('\\', '/', $p), array_filter(self::strings($r['patterns'] ?? []), fn($p) => trim($p) !== '')); // A name can begin with a space.
		$moves = [];
		foreach (self::rows($r, 'moves') as $move) {
			$from = str_replace('\\', '/', is_string($move['from'] ?? null) ? $move['from'] : '');
			if (trim($from) !== '') {
				$to = self::folder($move['to'] ?? '', "$at.moves");
				// For a single file, "wad/" is the folder and "wad" would be its new name.
				$into = $to !== '' && !str_ends_with($from, '/') && preg_match('~[/\\\\]\s*$~', $move['to']);
				$home = $folder !== '' && is_string($move['to'] ?? null) && preg_match('~^\s*[/\\\\]~', $move['to']);
				$moves[] = ['from' => $from, 'to' => ($home ? '/' : '') . $to . ($into ? '/' : '')];
			}
		}
		return ['mode' => $mode, 'patterns' => array_values($patterns), 'moves' => $moves];
	}

	/** Lists of {id, name}: models, sections, presets, choices of a dropdown. */
	private static function named(array $d, string $key, string $in = ''): array {
		$clean = [];
		foreach (self::rows($d, $key) as $i => $row) {
			$id = self::id($row, 'id', "$in$key.$i.id");
			if (in_array($id, array_column($clean, 'id'), true)) {
				throw new AIO_Invalid("$in$key.$i.id", "The id \"$id\" is used twice.");
			}
			$clean[] = ['id' => $id, 'name' => self::text($row, 'name', "$in$key.$i.name", 100, true)];
		}
		return $clean;
	}

	/** Sections can have a dropdown for visitors, which chooses between the files of their downloads. */
	private static function sections(array $d): array {
		$clean = self::named($d, 'sections');
		foreach (self::rows($d, 'sections') as $i => $row) {
			$at = "sections.$i.dropdown";
			$given = is_array($row['dropdown'] ?? null) ? $row['dropdown'] : [];
			$enabled = (bool) ($given['enabled'] ?? false);
			$dropdown = ['enabled' => $enabled, 'name' => self::text($given, 'name', "$at.name", 60, $enabled), 'options' => self::named($given, 'options', "$at.")];
			if ($enabled && count($dropdown['options']) < 2) {
				throw new AIO_Invalid($at, 'Add at least two choices, or switch the dropdown off.');
			}
			if ($enabled || $dropdown['name'] !== '' || $dropdown['options']) {
				$clean[$i]['dropdown'] = $dropdown;
			}
		}
		return $clean;
	}

	private static function rows(array $d, string $key): array {
		return is_array($d[$key] ?? null) ? array_values(array_filter($d[$key], 'is_array')) : [];
	}

	private static function strings($list): array {
		return is_array($list) ? array_values(array_filter($list, 'is_string')) : [];
	}

	private static function id(array $d, string $key, string $at): string {
		self::match($d, $key, $at, '/^[a-z0-9][a-z0-9-]{0,63}$/', 'An id has only small letters, numbers and "-".');
		return $d[$key];
	}

	private static function match(array $d, string $key, string $at, string $pattern, string $message): void {
		if (!is_string($d[$key] ?? null) || !preg_match($pattern . 'D', $d[$key])) {
			throw new AIO_Invalid($at, $message);
		}
	}

	public static function text(array $d, string $key, string $at, int $max, bool $required = false, string $message = 'Fill in this field.'): string {
		$text = is_string($d[$key] ?? null) ? $d[$key] : '';
		$text = preg_replace('~</?[a-z!][^>]*>~i', '', $text) ?? '';
		$text = trim(preg_replace('/[\x00-\x1F\x7F]+/', ' ', $text));
		if ($required && $text === '') {
			throw new AIO_Invalid($at, $message);
		}
		if (mb_strlen($text) > $max) {
			throw new AIO_Invalid($at, "Use at most $max characters.");
		}
		return $text;
	}

	private static function address(array $d, string $key, string $at, bool $required): string {
		$url = trim(is_string($d[$key] ?? null) ? $d[$key] : '');
		if ($url === '' && !$required) {
			return '';
		}
		$parts = parse_url($url);
		if (!$parts || strtolower($parts['scheme'] ?? '') !== 'https' || !preg_match('~^[^\s\x00-\x20#%/:<>?@\[\]\\\\^|]+$~D', $parts['host'] ?? '') || preg_match('/[\s"<>\x00-\x1F]/', $url)) {
			throw new AIO_Invalid($at, 'Use a full address that starts with https://');
		}
		return $url;
	}

	private static function file_name(array $d, string $key, string $at): string {
		$name = self::text($d, $key, $at, 150);
		if (preg_match('~[\\\\/:*?"<>|]|^\.+$~', $name)) {
			throw new AIO_Invalid($at, 'A file name cannot contain \\ / : * ? " < > |');
		}
		return $name;
	}

	private static function folder($folder, string $at): string {
		$parts = explode('/', str_replace('\\', '/', is_string($folder) ? trim($folder) : ''));
		$parts = array_values(array_filter($parts, fn($p) => $p !== '' && $p !== '.'));
		foreach ($parts as $part) {
			if ($part === '..' || preg_match('/[:*?"<>|\x00-\x1F]/', $part)) {
				throw new AIO_Invalid($at, 'This path is not allowed. Example: apps/tool');
			}
		}
		return implode('/', $parts);
	}
}

/** Thrown inside AIO_Schema only. */
class AIO_Invalid extends Exception {
	public function __construct(public string $field, string $message) {
		parent::__construct($message);
	}
}
