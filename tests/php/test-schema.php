<?php
require_once __DIR__ . '/example.php';
require_once AIO_DIR . 'includes/class-aio-schema.php';

/** The example with one item changed. */
function schema_with(array $item): array {
	$data = schema_example();
	$data['items'][0] = array_merge($data['items'][0], $item);
	return $data;
}

/** The field an error names, or null if the data was accepted. */
function schema_error(array $data): ?string {
	$r = AIO_Schema::clean($data);
	return is_wp_error($r) ? $r->get_error_data()['field'] : null;
}

$source = fn(array $s) => schema_with(['sources' => ['any' => $s + ['unpack' => true]]]);

check('the example is unchanged', AIO_Schema::clean(schema_example()) === schema_example(), AIO_Schema::clean(schema_example()));

$html = schema_with(['name' => 'GX <script>alert(1)</script>', 'surprise' => 1]);
$clean = AIO_Schema::clean($html);
check('tags are removed', $clean['items'][0]['name'] === 'GX alert(1)', $clean['items'][0]['name']);
check('unknown fields are dropped', !isset($clean['items'][0]['surprise']));

$twice = schema_example();
$twice['items'][] = $twice['items'][0];
check('two downloads with one id', schema_error($twice) === 'items.1.id', schema_error($twice));
check('unknown section', schema_error(schema_with(['section' => 'nope'])) === 'items.0.section');
check('missing name', schema_error(schema_with(['name' => '  '])) === 'items.0.name');
check('no source', schema_error(schema_with(['sources' => []])) === 'items.0.sources');

check('bad GitHub repository', schema_error($source(['type' => 'github', 'repo' => 'https://x', 'asset' => 'a'])) === 'items.0.sources.any.repo');
check('GitHub needs a file', schema_error($source(['type' => 'github', 'repo' => 'a/b', 'asset' => ''])) === 'items.0.sources.any.asset');
check('plain http', schema_error($source(['type' => 'url', 'url' => 'http://example.com/a.zip'])) === 'items.0.sources.any.url');
check('https is fine', schema_error($source(['type' => 'url', 'url' => 'https://example.com/a%5Bb%5D.zip'])) === null);
check('bad Drive id', schema_error($source(['type' => 'drive', 'fileId' => 'x y'])) === 'items.0.sources.any.fileId');
check('bad shop app', schema_error($source(['type' => 'osc', 'slug' => '../x'])) === 'items.0.sources.any.slug');
check('unknown source type', schema_error($source(['type' => 'ftp'])) === 'items.0.sources.any.type');
$any = ['type' => 'url', 'url' => 'https://example.com/a', 'unpack' => false];
check('any together with windows', schema_error(schema_with(['sources' => ['any' => $any, 'windows' => $any]])) === 'items.0.sources');
check('windows and linux', schema_error(schema_with(['sources' => ['windows' => $any, 'linux' => $any]])) === null);

$folder = fn(string $f) => AIO_Schema::clean(schema_with(['folder' => $f]));
check('folder leaving the zip', schema_error(schema_with(['folder' => '../x'])) === 'items.0.folder');
check('folder with a drive', schema_error(schema_with(['folder' => 'C:\\x'])) === 'items.0.folder');
check('/wad/ becomes wad', $folder('/wad/')['items'][0]['folder'] === 'wad');
check('backslashes', $folder('PC Tools\\X')['items'][0]['folder'] === 'PC Tools/X');
check('file name with a folder', schema_error(schema_with(['filename' => 'a/b.exe'])) === 'items.0.filename');

$rules = fn(array $r) => schema_with(['rules' => $r + ['mode' => 'keep-except', 'patterns' => [], 'moves' => []]]);
$r = AIO_Schema::clean($rules(['patterns' => ['apps/', ''], 'moves' => [['from' => 'a/', 'to' => '/wad/']]]));
check('rules are tidied', $r['items'][0]['rules'] === ['mode' => 'keep-except', 'patterns' => ['apps/'], 'moves' => [['from' => 'a/', 'to' => 'wad']]], $r['items'][0]['rules']);
$r = AIO_Schema::clean($rules(['moves' => [['from' => 'a.wad', 'to' => '/wad//']]]));
check('a file moved into a folder keeps the slash', $r['items'][0]['rules']['moves'][0]['to'] === 'wad/', $r['items'][0]['rules']['moves']);
$r = AIO_Schema::clean($rules(['patterns' => [' notes.txt', ' ', 'end '], 'moves' => [['from' => ' x.wad', 'to' => 'wad/'], ['from' => ' ', 'to' => 'x']]]));
check('a name can begin or end with a space', $r['items'][0]['rules'] === ['mode' => 'keep-except', 'patterns' => [' notes.txt', 'end '], 'moves' => [['from' => ' x.wad', 'to' => 'wad/']]], $r['items'][0]['rules']);
$r = AIO_Schema::clean(schema_with(['folder' => 'apps', 'rules' => ['mode' => 'keep-except', 'patterns' => [], 'moves' => [['from' => 'a.wad', 'to' => ' /wad/ '], ['from' => 'b/', 'to' => '/'], ['from' => 'c/', 'to' => 'x']]]]));
check('with a folder, "/" in front means the main folder of the zip', array_column($r['items'][0]['rules']['moves'], 'to') === ['/wad/', '/', 'x'], $r['items'][0]['rules']['moves']);
check('move leaving the zip', schema_error($rules(['moves' => [['from' => 'a/', 'to' => '../b']]])) === 'items.0.rules.moves');
check('unknown rule mode', schema_error($rules(['mode' => 'x'])) === 'items.0.rules.mode');

$preset = schema_example();
$preset['presets'][0]['items'][] = 'gone';
check('presets lose deleted downloads', AIO_Schema::clean($preset)['presets'][0]['items'] === ['usbloader-gx']);
check('models that do not exist are dropped', AIO_Schema::clean(schema_with(['models' => ['wii', 'x']]))['items'][0]['models'] === ['wii']);
check('names keep umlauts and &', AIO_Schema::clean(schema_with(['name' => 'Ü & <3']))['items'][0]['name'] === 'Ü & <3', AIO_Schema::clean(schema_with(['name' => 'Ü & <3']))['items'][0]['name']);
check('wrong types do not crash', schema_error(['name' => ['x'], 'items' => 'y']) === 'name');

check('slug', AIO_Schema::slug('Wii U / vWii!') === 'wii-u-vwii', AIO_Schema::slug('Wii U / vWii!'));

$sorted = schema_example();
$sorted['sections'][] = ['id' => 'tools', 'name' => 'Tools'];
$sorted['items'] = [['id' => 'c', 'section' => 'tools'] + $sorted['items'][0], $sorted['items'][0], ['id' => 'b'] + $sorted['items'][0]];
check('downloads are in the order the page shows them', array_column(AIO_Schema::clean($sorted)['items'], 'id') === ['usbloader-gx', 'b', 'c']);

// Several downloads on one card, with one tick
$cards = function (array $items) { // id => [card, section]
	$data = schema_example();
	$data['sections'][] = ['id' => 'tools', 'name' => 'Tools'];
	$data['items'] = [];
	foreach ($items as $id => [$card, $section]) {
		$data['items'][] = ['id' => (string) $id, 'card' => $card, 'section' => $section] + schema_example()['items'][0];
	}
	$data['presets'][0]['items'] = [(string) array_key_first($items)];
	return AIO_Schema::clean($data);
};
$card_of = fn(array $data) => array_column($data['items'], 'card', 'id');
$r = $cards(['cia' => ['app', 'essentials'], 'other' => ['', 'essentials'], 'app' => ['', 'essentials'], 'nro' => ['app', 'essentials']]);
check('parts of a card come right after its first download', $card_of($r) === ['other' => '', 'app' => '', 'cia' => 'app', 'nro' => 'app'], $card_of($r));
check('a preset has all parts of a card or none', $r['presets'][0]['items'] === ['cia', 'app', 'nro'], $r['presets'][0]['items']);
$r = $cards(['a' => ['', 'essentials'], 'b' => ['a', 'essentials'], 'c' => ['b', 'essentials']]);
check('a card that joins another one brings its parts along', $card_of($r) === ['a' => '', 'b' => 'a', 'c' => 'a'], $card_of($r));
$r = $cards(['b' => ['gone', 'essentials'], 'c' => ['gone', 'essentials']]);
check('the first download of a card was deleted: the others stay together', $card_of($r) === ['b' => '', 'c' => 'b'], $card_of($r));
$r = $cards(['a' => ['', 'tools'], 'b' => ['a', 'essentials'], 'c' => ['a', 'essentials']]);
check('the first download of a card is in another section now: the others stay together', $card_of($r) === ['b' => '', 'c' => 'b', 'a' => ''], $card_of($r));
$wrong = schema_with(['name' => 'App b', 'sources' => ['option-eu' => ['type' => 'osc', 'slug' => 'x', 'unpack' => true]]]);
check('files for a dropdown that the section does not have: the message names the download', str_starts_with(AIO_Schema::clean($wrong)->get_error_message(), '"App b" has files'), AIO_Schema::clean($wrong)->get_error_message());
$r = $cards(['0' => ['', 'essentials'], '1942' => ['0', 'essentials']]);
check('ids that are numbers stay texts', $r['items'][1]['card'] === '0' && $r['presets'][0]['items'] === ['0', '1942'], $r['presets'][0]['items']);
$r = $cards(['a' => ['b', 'essentials'], 'b' => ['a', 'essentials'], 'c' => ['c', 'essentials'], 'd' => ['gone', 'essentials'], 'e' => ['f', 'tools'], 'f' => ['', 'essentials']]);
check('circles, deleted downloads and other sections: a card of its own', array_unique(array_values($card_of($r))) === [''], $card_of($r));

// Presets decide about the final zip, texts of the tutorial, the Homebrew App Store
$with = fn(array $more) => array_merge(schema_example(), $more);
$preset = fn(array $more) => $with(['presets' => [$more + schema_example()['presets'][0]]]);
$r = AIO_Schema::clean($preset(['description' => ' For <b>most</b> people ', 'zipName' => 'Mine', 'folder' => '/SD/', 'rules' => ['mode' => 'keep-only', 'patterns' => ['apps/'], 'moves' => []]]));
check('presets: zip settings', array_slice($r['presets'][0], 2, 4) === ['description' => 'For most people', 'zipName' => 'Mine', 'folder' => 'SD', 'rules' => ['mode' => 'keep-only', 'patterns' => ['apps/'], 'moves' => []]], $r['presets'][0]);
check('presets: bad folder and name', schema_error($preset(['folder' => '../x'])) === 'presets.0.folder' && schema_error($preset(['zipName' => 'a/b'])) === 'presets.0.zipName');
$shop = fn(array $more) => AIO_Schema::clean($with($more))['shopProxy'];
check('the store goes through the site only if it is another one', $shop(['shopUrl' => 'https://x.example', 'shopProxy' => true]) === true && $shop(['shopUrl' => '', 'shopProxy' => true]) === false && $shop(['shopUrl' => 'https://x.example']) === false);
$old = schema_example();
unset($old['description'], $old['help'], $old['sdCard'], $old['shopBrowser'], $old['shopTitle'], $old['shopUrl'], $old['shopProxy'], $old['presets'][0]['rules'], $old['presets'][0]['zipName'], $old['presets'][0]['folder'], $old['presets'][0]['description']);
check('lists from version 0.0.1 get the new fields', AIO_Schema::clean($old) === schema_example());
check('help: the guide needs https', schema_error($with(['help' => ['guideUrl' => 'http://x.example']])) === 'help.guideUrl' && schema_error($with(['help' => ['guideUrl' => 'https://wii.hacks.guide]/start']])) === 'help.guideUrl' && schema_error($with(['help' => ['guideUrl' => 'https://wii.hacks.guide:8443/get-started?a[]=1#x']])) === null && AIO_Schema::clean($with(['help' => ['zip' => 'Click <i>it</i>']]))['help']['zip'] === 'Click it');
$help = fn(array $help) => $with(['help' => $help]);
$r = AIO_Schema::clean($help(['titles' => ['zip' => ' <b>Get it</b> ', 'other' => 'x'], 'hidden' => ['card', 'other', 'backup'], 'chapters' => [['time' => '1:02:03', 'name' => 'End <3', 'more' => 1]]]))['help'];
check('help: titles, hidden steps and timestamps', $r['titles']['zip'] === 'Get it' && !isset($r['titles']['other']) && $r['hidden'] === ['card'] && $r['chapters'] === [['time' => '1:02:03', 'name' => 'End <3']], $r);
check('help: bad timestamps', schema_error($help(['chapters' => [['time' => '1:75', 'name' => 'x']]])) === 'help.chapters' && schema_error($help(['chapters' => [['time' => '1:05', 'name' => '']]])) === 'help.chapters');
$next = fn(array $steps, string $title = '') => $help(['next' => ['title' => $title, 'steps' => $steps]]);
$r = AIO_Schema::clean($next([
	['kind' => 'guide', 'show' => false, 'when' => 'card'], ['kind' => 'other', 'title' => 'x'], ['kind' => 'guide', 'title' => 'twice'], 'text',
	['kind' => 'own', 'title' => ' Plug <b>it</b> in ', 'text' => 'See https://x.example', 'when' => 'card'], ['kind' => 'own', 'title' => 'B', 'when' => 'never'],
], ' Done '))['help']['next'];
check('"What now?": own steps, order, unknown ones are left out', $r === ['title' => 'Done', 'steps' => [
	['kind' => 'guide', 'when' => '', 'show' => false, 'title' => '', 'text' => ''],
	['kind' => 'own', 'when' => 'card', 'show' => true, 'title' => 'Plug it in', 'text' => 'See https://x.example'],
	['kind' => 'own', 'when' => 'any', 'show' => true, 'title' => 'B', 'text' => ''],
]], $r);
check('"What now?": an own step needs a title', schema_error($next([['kind' => 'extract'], ['kind' => 'own', 'title' => ' ']])) === 'help.next.steps.1.title');
check('"What now?": not endless', schema_error($next(array_fill(0, 31, ['kind' => 'own', 'title' => 'x']))) === 'help.next.steps');
$store = fn(string $store, string $slug) => $source(['type' => 'hbas', 'store' => $store, 'slug' => $slug]);
check('Homebrew App Store', schema_error($store('switch', 'NX-Shell_1.0')) === null && schema_error($store('wii', 'x')) === 'items.0.sources.any.store' && schema_error($store('wiiu', '../x')) === 'items.0.sources.any.slug');

// Dropdowns of sections: each download of the section can have a file for each choice.
$region = fn(array $dropdown, ?array $sources = null) => AIO_Schema::clean(['name' => 'X',
	'sections' => [['id' => 'a', 'name' => 'A', 'dropdown' => $dropdown], ['id' => 'b', 'name' => 'B']],
	'items' => $sources ? [['id' => 'i', 'name' => 'I', 'section' => 'a', 'sources' => $sources]] : []]);
$options = [['id' => 'eu', 'name' => 'Europe'], ['id' => 'us', 'name' => 'USA']];
$osc = ['type' => 'osc', 'slug' => 'x', 'unpack' => true];
$good = $region(['options' => $options, 'name' => 'Region', 'enabled' => true, 'more' => 1], ['option-us' => $osc, 'option-eu' => $osc]);
check('dropdown: kept as it is', is_array($good) && $good['sections'] === [['id' => 'a', 'name' => 'A', 'dropdown' => ['enabled' => true, 'name' => 'Region', 'options' => $options]], ['id' => 'b', 'name' => 'B']], $good);
check('dropdown: files in the order of its choices', is_array($good) && array_keys($good['items'][0]['sources']) === ['option-eu', 'option-us']);
check('dropdown: an empty one that is off is not kept', $region(['enabled' => false, 'name' => '', 'options' => []])['sections'][0] === ['id' => 'a', 'name' => 'A']);
check('dropdown: one that is off keeps what it has', $region(['enabled' => false, 'name' => '', 'options' => $options])['sections'][0]['dropdown']['options'] === $options);
foreach ([
	'sections.0.dropdown.name' => $region(['enabled' => true, 'name' => '', 'options' => $options]),
	'sections.0.dropdown' => $region(['enabled' => true, 'name' => 'Region', 'options' => [$options[0]]]),
	'sections.0.dropdown.options.0.name' => $region(['enabled' => true, 'name' => 'Region', 'options' => [['id' => 'eu', 'name' => ''], $options[1]]]),
	'items.0.section' => $region(['enabled' => true, 'name' => 'Region', 'options' => $options], ['option-jp' => $osc]),
	'items.0.sources' => $region(['enabled' => true, 'name' => 'Region', 'options' => $options], ['any' => $osc, 'option-eu' => $osc]),
] as $field => $answer) {
	check("dropdown: a mistake at $field", is_wp_error($answer) && $answer->get_error_data()['field'] === $field, is_wp_error($answer) ? $answer->get_error_data() : $answer);
}
