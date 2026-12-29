<?php
require_once AIO_DIR . 'includes/class-aio-resolver.php';
$release = fn(array $names, string $tag = 'v6.3.0', array $more = []) => $more + ['tag_name' => $tag, 'draft' => false, 'prerelease' => false,
	'assets' => array_map(fn($n) => ['name' => $n, 'size' => 10, 'browser_download_url' => "https://github.com/mq1/TinyWiiBackupManager/releases/download/$tag/$n"], $names)];
$files = ['TinyWiiBackupManager-v6.3.0-windows-x64.exe', 'TinyWiiBackupManager-v6.3.0-windows-arm64.exe', 'TinyWiiBackupManager-v6.3.0-macos-universal.dmg'];

/** Resolves one source with a made-up GitHub reply. Returns [result, requests]. */
$resolve = function (array $source, $reply = null, int $status = 200, string $system = 'windows', string $key = 'any') {
	$asked = [];
	$http = function (string $url, array $headers) use (&$asked, $reply, $status) {
		$asked[] = [$url, $headers];
		return ['status' => $status, 'body' => json_encode($reply)];
	};
	$item = ['id' => 'x', 'name' => 'My Tool', 'filename' => '', 'sources' => [$key => $source + ['unpack' => true, 'proxy' => false, 'fresh' => false]]];
	return [(new AIO_Resolver($http))->resolve($item, $system), $asked];
};
$code = fn($r) => is_wp_error($r) ? $r->get_error_code() : $r;

[$r, $asked] = $resolve(['type' => 'osc', 'slug' => 'usbloader_gx']);
check('shop: always a new address', (bool) preg_match('~^https://hbb1\.oscwii\.org/api/contents/usbloader_gx/usbloader_gx\.zip\?t=\d+$~', $r['url']), $r);
check('shop: direct, and no request by the server', $r['proxy'] === false && $r['filename'] === 'usbloader_gx.zip' && $asked === []);
usleep(2000);
check('shop: different every time', $resolve(['type' => 'osc', 'slug' => 'usbloader_gx'])[0]['url'] !== $r['url']);

$gh = fn(string $asset, bool $pre = false) => ['type' => 'github', 'repo' => 'mq1/TinyWiiBackupManager', 'asset' => $asset, 'prerelease' => $pre];
[$r, $asked] = $resolve($gh('TinyWiiBackupManager-v*-windows-x64.exe'), $release($files));
check('GitHub: newest file', $r['proxy'] === true && $r['version'] === 'v6.3.0' && $r['filename'] === $files[0] && str_ends_with($r['url'], "/v6.3.0/$files[0]"), $r);
check('GitHub: asks for the latest release once', count($asked) === 1 && $asked[0][0] === 'https://api.github.com/repos/mq1/TinyWiiBackupManager/releases/latest');
check('GitHub: tokens are not its business', !isset($resolve($gh('*.dmg'), $release($files))[1][0][1]['Authorization']));

[$r] = $resolve($gh('Renamed-*.exe'), $release($files));
check('GitHub: no match names the pattern and the files', $code($r) === 'aio_no_match' && str_contains($r->get_error_message(), 'Renamed-*.exe') && str_contains($r->get_error_message(), $files[2]), $code($r));
check('GitHub: two matches', $code($resolve($gh('*.exe'), $release($files))[0]) === 'aio_many_matches');
foreach ([403, 429] as $status) {
	[$r] = $resolve($gh('*.dmg'), ['message' => 'rate limit'], $status);
	check("GitHub: status $status", $code($r) === 'aio_github_limit');
}
check('GitHub: no release', $code($resolve($gh('*.dmg'), [], 404)[0]) === 'aio_github_missing');
check('GitHub: bad token', $code($resolve($gh('*.dmg'), [], 401)[0]) === 'aio_github_token');
check('GitHub: not reachable', $code($resolve($gh('*.dmg'), null, 0)[0]) === 'aio_github_down');

$list = [$release(['a.zip'], 'v3', ['draft' => true]), $release(['a.zip'], 'v2-beta', ['prerelease' => true]), $release(['a.zip'], 'v1')];
[$r, $asked] = $resolve($gh('a.zip', true), $list);
check('GitHub: pre-releases, but no drafts', $r['version'] === 'v2-beta' && str_ends_with($asked[0][0], '/releases?per_page=10'), $r);

[$r] = $resolve(['type' => 'drive', 'fileId' => '1AbC_def-234567890123456789']);
check('Drive', $r['url'] === 'https://drive.usercontent.google.com/download?id=1AbC_def-234567890123456789&export=download&confirm=t' && $r['proxy'] === true && $r['filename'] === '', $r);

$url = fn(string $u, bool $proxy = false, bool $fresh = false) => $resolve(['type' => 'url', 'url' => $u, 'proxy' => $proxy, 'fresh' => $fresh])[0];
$r = $url('https://raw.example/USBLoaderGX_forwarder%5BUNEO%5D.wad');
check('direct link', $r['url'] === 'https://raw.example/USBLoaderGX_forwarder%5BUNEO%5D.wad' && $r['filename'] === 'USBLoaderGX_forwarder[UNEO].wad' && $r['proxy'] === false, $r);
check('direct link: SourceForge name', $url('https://sourceforge.net/projects/x/files/UNEO%20Booter.zip/download', true)['filename'] === 'UNEO Booter.zip');
check('direct link: made unique if wanted', (bool) preg_match('~^https://a\.example/f\?v=1&t=\d+$~', $url('https://a.example/f?v=1', false, true)['url']));
check('direct link: no name in the address', $url('https://a.example/')['filename'] === 'My Tool');

check('own file per system', $resolve(['type' => 'url', 'url' => 'https://a.example/l'], null, 200, 'linux', 'linux')[0]['filename'] === 'l');
check('no file for this system', $code($resolve(['type' => 'url', 'url' => 'https://a.example/l'], null, 200, 'mac', 'linux')[0]) === 'aio_no_source');

check('names that are not UTF-8 can still be sent', json_encode(AIO_Resolver::safe_name("caf\xE9.zip")) === '"caf_.zip"', bin2hex(AIO_Resolver::safe_name("caf\xE9.zip")));
check('other letters stay', AIO_Resolver::safe_name('café.zip') === 'café.zip');

$app = (new AIO_Resolver(fn() => [], ''))->resolve(['sources' => ['any' => ['type' => 'hbas', 'store' => 'wiiu', 'slug' => 'appstore', 'unpack' => true]]], 'any');
check('Homebrew App Store', $app['url'] === 'https://wiiu.cdn.fortheusers.org/zips/appstore.zip' && $app['filename'] === 'appstore.zip' && !$app['proxy'], $app);
