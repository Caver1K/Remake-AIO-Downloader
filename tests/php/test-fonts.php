<?php
require_once __DIR__ . '/../../aio-downloader/includes/class-aio-fonts.php';
$sfnt = fn(string $start, string ...$tables) => $start . pack('nnnn', count($tables), 0, 0, 0) . implode('', array_map(fn($tag) => $tag . pack('NNN', 0, 0, 4), $tables)) . str_repeat("\0", 40);
$woff = fn(string ...$tables) => 'wOFF' . "\0\1\0\0" . pack('Nnn', 0, count($tables), 0) . str_repeat("\0", 28) . implode('', array_map(fn($tag) => $tag . pack('NNNN', 0, 4, 4, 0), $tables)) . str_repeat("\0", 40);
$dm = file_get_contents(__DIR__ . '/../../aio-downloader/assets/fonts/dm-sans/latin-400.woff2');
check('kinds of fonts', AIO_Fonts::read($dm) === ['ending' => 'woff2', 'variable' => false] && AIO_Fonts::read($sfnt("\0\1\0\0", 'cmap', 'glyf')) === ['ending' => 'ttf', 'variable' => false]
	&& AIO_Fonts::read($sfnt('OTTO', 'CFF ', 'cmap')) === ['ending' => 'otf', 'variable' => false] && AIO_Fonts::read($woff('cmap', 'glyf')) === ['ending' => 'woff', 'variable' => false]);
check('fonts with every weight in one file', AIO_Fonts::read($sfnt("\0\1\0\0", 'cmap', 'fvar'))['variable'] && AIO_Fonts::read($woff('cmap', 'fvar'))['variable']);
// cmap (4 bytes long), glyf (transformed: two lengths, the first of two bytes), fvar
$two = 'wOF2' . "\0\1\0\0" . pack('Nn', 0, 3) . str_repeat("\0", 34) . "\x00\x04" . "\x0A\x81\x00\x05" . "\x2F\x04" . str_repeat("\0", 40);
check('also in WOFF2', AIO_Fonts::read($two) === ['ending' => 'woff2', 'variable' => true], AIO_Fonts::read($two));
$short = substr($two, 0, 50);
foreach (['' => 'empty', 'wOF2' => 'only the start', $short => 'cut off', '<?php echo 1;' => 'a program', '<svg onload="alert(1)">' => 'a picture', $sfnt("\0\1\0\0", 'glyf') => 'without letters', $sfnt('ttcf', 'cmap') => 'several fonts in one'] as $bytes => $what) {
	check("not a font: $what", AIO_Fonts::read((string) $bytes) === null);
}
check('two weights: normal, and what the page uses for bold', array_map([AIO_Fonts::class, 'weights'], [[100, 400, 600, 700], [400, 700], [300], [900], [300, 500, 800], [400, 500], [500, 600], [700, 900]])
	=== [[400, 600], [400, 700], [300], [900], [500, 800], [400], [500, 600], [700]], array_map([AIO_Fonts::class, 'weights'], [[300, 500, 800]]));
$css = AIO_Fonts::css('serif', [
	['file' => 'greek-400.woff2', 'weight' => '400', 'style' => 'normal', 'range' => 'U+0370-03FF'], ['file' => 'x.ttf', 'weight' => '100 1000', 'style' => 'italic', 'range' => ''],
]);
check('the style sheet', substr_count($css, '@font-face') === 2 && str_contains($css, 'src: url("greek-400.woff2") format("woff2"); font-weight: 400; font-style: normal; font-display: swap; unicode-range: U+0370-03FF;')
	&& str_contains($css, 'src: url("x.ttf") format("truetype"); font-weight: 100 1000; font-style: italic; font-display: swap;') && substr_count($css, 'unicode-range') === 1 && str_contains($css, '"AIO Downloader", serif'), $css);
$own = json_decode(file_get_contents(__DIR__ . '/../../aio-downloader/assets/fonts/dm-sans/font.json'), true);
check('DM Sans in the plugin is complete', file_get_contents(__DIR__ . '/../../aio-downloader/assets/fonts/dm-sans/font.css') === AIO_Fonts::css($own['category'], $own['faces'])
	&& array_filter($own['faces'], fn($face) => AIO_Fonts::read(file_get_contents(__DIR__ . "/../../aio-downloader/assets/fonts/dm-sans/{$face['file']}")) === null) === [] && count($own['faces']) === 6 && str_starts_with(end($own['faces'])['file'], 'latin-600'));
