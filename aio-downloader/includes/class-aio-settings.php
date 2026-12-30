<?php
defined('ABSPATH') || exit;

class AIO_Settings {
	const OPTION = 'aio_settings';
	const DEFAULTS = ['github_tokens' => [], 'max_mb' => 500, 'proxy_slots' => 2, 'zip_wait' => 60, 'cache_mb' => 2000, 'page_id' => 0, 'delete_data' => false, 'font' => AIO_Fonts::DEFAULT, 'font_history' => [], 'choice_help' => ['title' => '', 'text' => '', 'endTitle' => '', 'endText' => ''], 'texts' => []];

	public static function all(): array {
		$saved = (array) get_option(self::OPTION, []);
		if (!empty($saved['github_token'])) { // Up to version 0.1.3 there was only one.
			$saved += ['github_tokens' => [$saved['github_token']]];
		}
		unset($saved['github_token']);
		return array_merge(self::DEFAULTS, $saved);
	}

	public static function get(string $key) {
		return self::all()[$key];
	}

	const MOST_TOKENS = 10;

	/** As the panel calls them. */
	const LABELS = ['max_mb' => 'Largest file in MB', 'proxy_slots' => 'Files sent at once', 'zip_wait' => 'Seconds between two zips of one visitor', 'cache_mb' => 'Largest total of stored files in MB'];

	/** Changes only the given settings. Tokens never leave the server, so they come as add_tokens (a list) and remove_token (the id from AIO_Github). @return true|WP_Error */
	public static function set(array $values) {
		$new = self::changed($values);
		if (!is_wp_error($new) && isset($values['font'])) {
			$ready = AIO_Fonts::prepare($new['font']);
			if (is_wp_error($ready)) {
				return $ready;
			}
			// Fetching a font takes a while. What someone else saved in the meantime has to stay.
			wp_cache_delete(self::OPTION, 'options');
			wp_cache_delete('notoptions', 'options');
			$new = self::changed($values);
		}
		if (is_wp_error($new)) {
			return $new;
		}
		update_option(self::OPTION, $new, false);
		return true;
	}

	/** All settings with the new values, not saved yet. @return array|WP_Error */
	private static function changed(array $values) {
		$new = self::all();
		foreach (['max_mb' => [1, 2000], 'proxy_slots' => [1, 50], 'zip_wait' => [0, 3600], 'cache_mb' => [100, 100000]] as $key => [$min, $max]) {
			if (isset($values[$key])) {
				$number = filter_var($values[$key], FILTER_VALIDATE_INT, ['options' => ['min_range' => $min, 'max_range' => $max]]);
				if ($number === false) {
					return self::invalid($key, self::LABELS[$key] . ": use a whole number from $min to $max.");
				}
				$new[$key] = $number;
			}
		}
		if (isset($values['page_id'])) {
			$page = (int) $values['page_id'];
			if ($page && get_post_type($page) !== 'page') {
				return self::invalid('page_id', 'This page does not exist.');
			}
			$new['page_id'] = $page;
		}
		if (isset($values['delete_data'])) {
			$new['delete_data'] = rest_sanitize_boolean($values['delete_data']);
		}
		if (is_array($values['choice_help'] ?? null)) {
			foreach (['title' => 100, 'text' => 1000, 'endTitle' => 100, 'endText' => 1000] as $key => $max) {
				try {
					$new['choice_help'][$key] = AIO_Schema::text($values['choice_help'], $key, "choice_help.$key", $max);
				} catch (AIO_Invalid $e) {
					return self::invalid($e->field, 'Tutorial: ' . lcfirst($e->getMessage()));
				}
			}
		}
		if (is_array($values['texts'] ?? null)) { // Only the ones that are not the built-in text, see texts.js.
			$new['texts'] = [];
			foreach (array_slice($values['texts'], 0, 300, true) as $key => $text) {
				if (preg_match('/^[a-zA-Z]{1,40}$/D', (string) $key) && is_string($text)) {
					try {
						$new['texts'][$key] = AIO_Schema::text([$key => $text], $key, "texts.$key", 500);
					} catch (AIO_Invalid $e) {
						return self::invalid($e->field, $e->getMessage());
					}
				}
			}
			$new['texts'] = array_filter($new['texts'], 'strlen');
		}
		if (isset($values['remove_token'])) {
			$new['github_tokens'] = array_values(array_filter($new['github_tokens'], fn($token) => AIO_Github::who($token) !== $values['remove_token']));
		}
		foreach (is_array($values['add_tokens'] ?? null) ? array_values($values['add_tokens']) : [] as $i => $token) {
			$token = is_string($token) ? trim($token) : '';
			if (!preg_match('/^[A-Za-z0-9_]*$/D', $token)) {
				return self::invalid("add_tokens.$i", 'This does not look like a GitHub token.');
			}
			if ($token !== '' && !in_array($token, $new['github_tokens'], true)) {
				$new['github_tokens'][] = $token;
			}
		}
		if (count($new['github_tokens']) > self::MOST_TOKENS) {
			return self::invalid('add_tokens.0', 'There can be at most ' . self::MOST_TOKENS . ' GitHub tokens.');
		}
		if (isset($values['font'])) {
			$font = is_string($values['font']) ? $values['font'] : AIO_Fonts::DEFAULT;
			if ($font !== $new['font']) { // The last ones, newest first.
				$new['font_history'] = array_slice(array_values(array_diff([$new['font'], ...array_diff($new['font_history'], [$new['font']])], [$font])), 0, 5);
			}
			$new['font'] = $font;
		}
		return $new;
	}

	private static function invalid(string $field, string $message): WP_Error {
		return new WP_Error('aio_invalid', $message, ['status' => 400, 'field' => $field]);
	}
}
