<?php
$raw = json_decode(file_get_contents(AIO_DIR . 'data/wii.json'), true);
$wii = AIO_Schema::clean($raw ?? []);
check('the Wii list is valid', is_array($wii), is_wp_error($wii) ? $wii->get_error_message() . json_encode($wii->get_error_data()) : '');
if (is_array($wii)) {
	check('and already tidy', $wii === $raw);
	$count = array_count_values(array_column($wii['items'], 'section'));
	check('25 downloads', $count === ['essentials' => 10, 'homebrew' => 11, 'pc-tools' => 4], $count);
	$ids = fn(callable $test) => array_values(array_column(array_filter($wii['items'], $test), 'id'));
	check('the preset has all Essentials', count($wii['presets']) === 1 && $wii['presets'][0]['id'] === 'standard' && $wii['presets'][0]['items'] === $ids(fn($i) => $i['section'] === 'essentials'));
	$nand = $ids(fn($i) => $i['writesNand']);
	sort($nand);
	check('system memory labels', $nand === ['anyglobe-changer', 'csm-installer', 'priiloader', 'riivolution', 'savegame-manager-gx', 'system-channel-restorer', 'wiilink-mail-patcher', 'wiixplorer-ss', 'yawm-modmii-edition'], $nand);
	check('PC tools have their own folder', !$ids(fn($i) => ($i['section'] === 'pc-tools') !== str_starts_with($i['folder'], 'PC Tools/')));
	$text = json_encode($wii, JSON_UNESCAPED_SLASHES);
	check('no old addresses', !preg_match('/caver1k\.net|"http:/', $text));
	$github = array_filter(array_merge(...array_map(fn($i) => array_values($i['sources']), $wii['items'])), fn($s) => $s['type'] === 'github');
	check('GitHub tools for all systems', count($github) === 7, count($github));
}

// The two other lists that come with the plugin.
$items = [];
foreach (['wii-u' => ['essentials' => 8, 'homebrew' => 4, 'pc-tools' => 1], 'vwii' => ['wii-u-side' => 3, 'essentials' => 9, 'homebrew' => 7, 'pc-tools' => 4]] as $slug => $sections) {
	$raw = json_decode(file_get_contents(AIO_DIR . "data/$slug.json"), true);
	$list = AIO_Schema::clean($raw ?? []);
	check("$slug: valid and tidy", $list === $raw, is_wp_error($list) ? $list->get_error_message() . json_encode($list->get_error_data()) : '');
	$items[$slug] = array_column($raw['items'], null, 'id');
	check("$slug: sections", array_count_values(array_column($raw['items'], 'section')) === $sections, array_count_values(array_column($raw['items'], 'section')));
	check("$slug: the preset has all downloads of its first sections", $raw['presets'][0]['items'] === array_keys(array_filter($items[$slug], fn($i) => !in_array($i['section'], ['homebrew', 'pc-tools'], true))));
}
// An IOS for the wrong console can brick it.
$of_wii = array_column($wii['items'], null, 'id');
$files = fn(array $list) => array_map(fn($i) => json_encode($i['sources']), array_filter($list, fn($i) => $i['folder'] === 'wad'));
check('vWii: no WAD of the Wii', count($files($items['vwii'])) === 2 && !array_intersect($files($items['vwii']), $files($of_wii)) && !array_intersect_key($files($items['vwii']), $files($of_wii)), $files($items['vwii']));
check('vWii: nothing that is only for the Wii', !array_intersect(['content-bomb', 'gcmm', 'anyglobe-changer', 'd2x-cios'], array_keys($items['vwii'])));

$presets = array_map(fn($slug) => json_decode(file_get_contents(AIO_DIR . "data/$slug.json"), true)['presets'][0]['id'], ['wii', 'wii-u', 'vwii']);
check('a preset of one list never replaces that of another', count(array_unique($presets)) === 3, $presets);
check('Wii U: what installs itself on the console says so', array_keys(array_filter($items['wii-u'], fn($i) => $i['writesNand'])) === ['aroma', 'savemii']);
foreach (['wii' => $of_wii['usb-loader-gx-forwarder'], 'vwii' => $items['vwii']['usb-loader-gx-forwarder-vwii']] as $slug => $forwarder) {
	check("$slug: the forwarder made for it", str_ends_with($forwarder['sources']['any']['url'], $slug === 'wii' ? '_Wii.wad' : '_vWii.wad'));
}
foreach (['wii' => [$of_wii, 'Only for normal Wii'], 'vwii' => [$items['vwii'], 'Only for vWii']] as $slug => [$list, $label]) {
	$labels = array_filter(array_column($list, 'warning', 'id'));
	check("$slug: every WAD says which console it is for, and nothing else does", $labels === array_fill_keys(array_keys($files($list)), $label) && count($labels) === 2, $labels);
}
