<?php
/** Fills the test site for the browser tests. */
foreach (AIO_Store::list() as $console) {
	AIO_Store::delete($console['slug']);
}
AIO_Fonts::clear();
array_map('unlink', [...glob(AIO_Cache::dir() . '/*.json'), ...glob(AIO_Cache::dir() . '/*.bin')]);
$item = fn(string $id, string $name, array $more = []) => $more + [
	'id' => $id, 'name' => $name, 'description' => "About $name", 'section' => 'essentials', 'models' => [], 'writesNand' => false,
	'sources' => ['any' => ['type' => 'osc', 'slug' => $id, 'unpack' => true]], 'rules' => ['mode' => 'keep-except', 'patterns' => ['LICENSE'], 'moves' => []],
];
$url = fn(string $path, array $more = []) => $more + ['type' => 'url', 'url' => "https://testhost$path", 'proxy' => true, 'unpack' => false];
$wii = [
	'name' => 'Wii', 'zipName' => 'Wii-AIO', 'models' => [['id' => 'wii', 'name' => 'Wii']],
	'sections' => [['id' => 'essentials', 'name' => 'Essentials'], ['id' => 'pc-tools', 'name' => 'PC tools']],
	'presets' => [['id' => 'standard', 'name' => 'Standard Wii setup', 'items' => ['loader', 'tool']], ['id' => 'small', 'name' => 'Only the loader', 'items' => ['loader'], 'zipName' => 'Small', 'folder' => 'Card']],
	'help' => ['backup' => 'My own backup text', 'guideName' => 'My guide', 'guideUrl' => 'https://guide.example/wii'],
	'items' => [
		$item('loader', 'USB Loader'),
		$item('writer', 'System Writer', ['writesNand' => true, 'description' => 'Bold? <3 & "quotes"']),
		$item('gone', 'Gone Tool', ['sources' => ['any' => $url('/missing')]]),
		$item('tool', 'Windows Tool', ['section' => 'pc-tools', 'folder' => 'PC Tools/Tool', 'filename' => 'tool.exe', 'sources' => ['windows' => $url('/file.bin')]]),
	],
];
$other = ['name' => 'Two Models', 'zipName' => 'Two', 'models' => [['id' => 'old', 'name' => 'Old one'], ['id' => 'new', 'name' => 'New one']],
	'items' => [$item('both', 'For both'), $item('only-new', 'Only for new', ['models' => ['new']])]] + $wii;
$other['presets'] = [];
$other['sdCard'] = true;

foreach (['wii' => $wii, 'two' => $other] as $slug => $data) {
	$data = AIO_Schema::clean($data);
	if (is_wp_error($data)) {
		throw new Exception($data->get_error_message() . ' ' . wp_json_encode($data->get_error_data()));
	}
	AIO_Store::create($slug, $data, 1);
	AIO_Store::publish($slug, 1, 1);
}
$wii['items'][0]['name'] = 'USB Loader (draft)';
AIO_Store::save_draft('wii', AIO_Schema::clean($wii), 2, 1);

$page = fn(string $slug, string $text) => wp_insert_post(['post_type' => 'page', 'post_status' => 'publish', 'post_name' => $slug, 'post_title' => ucfirst($slug), 'post_content' => $text]);
AIO_Settings::set(['page_id' => $page('downloads', '[aio_downloader]'), 'zip_wait' => 0]);
$page('wii-downloads', '[aio_downloader console="wii"]');
$page('no-downloads', '[aio_downloader console="missing"]');
AIO_Links::try_out(AIO_Store::live('wii')['items'][3]['sources']['windows'], AIO_Rest::resolver()); // As the daily check does it.
wp_set_current_user(1);
AIO_Users::create('eddie', 'correct horse battery', 'aio_editor', ['wii']);
AIO_Users::create('boss', 'correct horse battery', 'aio_admin', []);
update_option('blogname', 'Test site');
