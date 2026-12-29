<?php
require_once AIO_DIR . 'includes/class-aio-schema.php';
// The guide for making import files has to fit what the import really takes.
$guide = file_get_contents(__DIR__ . '/../../docs/making-import-files.md');
preg_match('/```json\n(.*?)\n```/s', $guide, $found);
$example = json_decode($found[1] ?? '', true);
check('guide: the example is valid JSON', is_array($example) && count($example['consoles']) === 2);
$fields = [];
$collect = function (array $data) use (&$collect, &$fields) {
	foreach ($data as $key => $value) {
		$fields += is_string($key) ? [$key => true] : [];
		is_array($value) && $collect($value);
	}
};
foreach ($example['consoles'] ?? [] as ['slug' => $slug, 'data' => $data]) {
	$clean = AIO_Schema::clean($data);
	check("guide: $slug can be imported", is_array($clean), is_wp_error($clean) ? [$clean->get_error_message(), $clean->get_error_data()] : '');
	check("guide: nothing of $slug is lost", is_array($clean) && count($clean['items']) === count($data['items']) && ($clean['presets'][0]['items'] ?? []) === ($data['presets'][0]['items'] ?? []) && $slug === AIO_Schema::slug($slug));
	is_array($clean) && $collect($clean);
}
foreach ([['type' => 'osc', 'slug' => 'a'], ['type' => 'hbas', 'store' => 'switch', 'slug' => 'a'], ['type' => 'github', 'repo' => 'a/b', 'asset' => 'c'], ['type' => 'drive', 'fileId' => str_repeat('a', 30)], ['type' => 'url', 'url' => 'https://a.b/c']] as $source) {
	$collect(AIO_Schema::source($source, 'x'));
	check("guide: explains the source {$source['type']}", str_contains($guide, "| `{$source['type']}` |"));
}
$missing = array_values(array_filter(array_keys($fields), fn($key) => !preg_match('/`' . preg_quote($key, '/') . '`/', $guide) && !str_contains($guide, "\"$key\": {")));
check('guide: explains every field', count($fields) > 40 && !$missing, $missing);
preg_match('/^\{ "id": "patches".*$/m', $guide, $found);
$section = json_decode($found[0] ?? '', true);
$source = ['type' => 'osc', 'slug' => 'x', 'unpack' => true];
$clean = AIO_Schema::clean(['name' => 'X', 'sections' => [$section], 'items' => [['id' => 'a', 'name' => 'A', 'section' => 'patches', 'sources' => ['option-eu' => $source, 'option-us' => $source]]]]);
check('guide: the dropdown can be imported', is_array($clean) && $clean['sections'] === [$section], $clean);
