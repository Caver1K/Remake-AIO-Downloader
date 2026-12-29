<?php
/** A made-up download host for the tests. */
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$bytes = "\0" . substr(str_repeat('0123456789abcdef', 6400), 1); // 100 KB
header('Content-Type: application/octet-stream');
switch ($path) {
	case '/file.bin':
		header('Content-Length: ' . strlen($bytes));
		echo $bytes;
		break;
	case '/no-length.bin':
		header('Transfer-Encoding: chunked');
		foreach (str_split($bytes, 40000) as $part) {
			printf("%x\r\n%s\r\n", strlen($part), $part);
			flush();
		}
		echo "0\r\n\r\n";
		break;
	case '/cut-off.bin':
		header('Transfer-Encoding: chunked');
		printf("%x\r\n%s", 50000, substr($bytes, 0, 20000)); // stops in the middle
		break;
	case '/moved':
		header('Location: /file.bin', true, 302);
		break;
	case '/to-local':
		header('Location: http://127.0.0.1/', true, 302);
		break;
	case '/loop':
		header('Location: /loop', true, 302);
		break;
	case '/big':
		header('Content-Length: ' . 3 * 1024 * 1024);
		echo str_repeat('x', 3 * 1024 * 1024);
		break;
	case '/big-no-length':
		header('Transfer-Encoding: chunked');
		for ($i = 0; $i < 30; $i++) {
			printf("%x\r\n%s\r\n", 102400, str_repeat('x', 102400));
		}
		echo "0\r\n\r\n";
		break;
	case '/slow.bin':
		header('Content-Length: 10');
		echo '12345';
		flush();
		sleep(3);
		echo '67890';
		break;
	case '/page':
		header('Content-Type: text/html');
		echo '<!DOCTYPE html><script>alert(1)</script>';
		break;
	case '/manual.html':
		header('Content-Type: text/html');
		echo '<!DOCTYPE html><p>Manual</p>';
		break;
	case '/hidden-page':
		header('Content-Type: text/html; charset=utf-8');
		header('Access-Control-Allow-Origin: *');
		echo 'Too many downloads';
		break;
	case '/counted': // Counts how often it was really sent.
	case '/counted-etag':
	case '/counted-deaf': // Has an ETag, but sends the same file whatever it is asked.
	case '/counted-plain': // Cannot tell whether it changed.
	case '/counted-date': // Like Google Drive: sends everything whatever it is asked, but with a date.
	case '/counted-damaged': // 1.2 MB that are not what they say.
		$file = '/tmp/' . md5($_SERVER['REQUEST_URI']);
		$state = json_decode((string) @file_get_contents($file), true) ?: ['asked' => 0, 'sent' => 0];
		$state['asked']++;
		if (!empty($state['broken'])) {
			file_put_contents($file, json_encode($state));
			http_response_code(500);
			break;
		}
		$same = $path === '/counted-etag' && ($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === '"one"';
		$state['sent'] += $same ? 0 : 1;
		file_put_contents($file, json_encode($state));
		if ($path === '/counted-date') {
			header('Last-Modified: Mon, 01 Jan 2024 00:00:00 GMT');
			header('Content-Length: 6');
			echo "copy {$state['sent']}";
			break;
		}
		if ($path === '/counted-damaged') {
			header('Content-Type: text/html');
			echo str_repeat('Too many downloads ', 70000);
			break;
		}
		if ($path !== '/counted-plain') {
			header('ETag: "one"');
		}
		if ($same) {
			http_response_code(304);
			break;
		}
		echo $path === '/counted-deaf' ? 'always the same' : "copy {$state['sent']}";
		break;
	case '/dated': // Whatever /date said: ?x
		$now = json_decode((string) @file_get_contents('/tmp/' . md5($_SERVER['REQUEST_URI'])), true) ?: [];
		if (isset($_SERVER['HTTP_IF_MODIFIED_SINCE']) && strtotime($now['date']) <= strtotime($_SERVER['HTTP_IF_MODIFIED_SINCE'])) {
			http_response_code(304);
			break;
		}
		header("Last-Modified: {$now['date']}");
		header('Content-Length: ' . (strlen($now['body']) + ($now['missing'] ?? 0)));
		if (!empty($now['etag'])) {
			header("ETag: {$now['etag']}");
		}
		echo $now['body'];
		break;
	case '/date': // ?of=/dated?x&date=...&body=...&etag=...&missing=bytes that never come
		file_put_contents('/tmp/' . md5($_GET['of']), json_encode($_GET));
		break;
	case '/break': // From now on /counted answers with an error: ?of=/counted?x
	case '/repair':
		$file = '/tmp/' . md5($_GET['of']);
		file_put_contents($file, json_encode(['broken' => $path === '/break'] + json_decode(file_get_contents($file), true)));
		break;
	case '/count': // What /counted has seen: ?of=/counted?x
		echo (string) @file_get_contents('/tmp/' . md5($_GET['of']));
		break;
	case '/store': // The list of a homebrew store that sends no CORS header. ?x makes it another one.
		$query = $_SERVER['QUERY_STRING'] ?? '';
		$app = fn(string $slug, string $path, array $more = []) => $more + ['slug' => $slug, 'name' => "App $slug", 'version' => '7', 'author' => 'Someone', 'category' => 'games',
			'description' => ['short' => "About $slug", 'long' => str_repeat('long ', 1000)], 'flags' => [], 'supported_platforms' => ['wii'], 'assets' => ['icon' => ['url' => 'https://testhost/icon.png'], 'archive' => ['url' => $path, 'size' => 138, 'hash' => 'x']]];
		$text = json_encode([
			$app('mine', 'https://testhost/store-app.zip'), $app('counted', "https://testhost/counted-etag?$query"),
			$app('local', 'https://127.0.0.1/secret.zip'), $app('plain', 'http://testhost/file.bin'), $app('../x', 'https://testhost/file.bin'), ['slug' => 'broken'], 'text',
		]);
		header('Content-Type: application/json');
		header('ETag: "store"');
		if (($_SERVER['HTTP_IF_NONE_MATCH'] ?? '') === '"store"') {
			http_response_code(304);
			break;
		}
		echo $text;
		break;
	case '/store-app.zip':
		echo base64_decode('UEsDBBQAAAAAAAAAIQCT06hpBAAAAAQAAAASAAAAYXBwcy9taW5lL2Jvb3QuZG9sbWluZVBLAQIUAxQAAAAAAAAAIQCT06hpBAAAAAQAAAASAAAAAAAAAAAAAACAAQAAAABhcHBzL21pbmUvYm9vdC5kb2xQSwUGAAAAAAEAAQBAAAAANAAAAAAA');
		break;
	case '/wrong-type': // A program from a host that calls everything text/html.
		header('Content-Type: text/html');
		echo "MZ\0\0program";
		break;
	case '/half.zip': // Cut off, and no length that would show it.
		header('Connection: close');
		echo "PK\x03\x04" . str_repeat("\0half", 100);
		break;
	case '/text.exe':
		header('Content-Type: text/plain');
		echo 'Too many requests, try again tomorrow';
		break;
	case '/empty':
		header('Content-Length: 0');
		break;
	case '/text.zip':
		echo 'Too many requests';
		break;
	case '/named':
		header('Content-Disposition: attachment; filename="Custom IOS.zip"');
		header('Access-Control-Allow-Origin: *');
		header('Content-Length: 22');
		echo "PK\x05\x06" . str_repeat("\0", 18); // An empty zip.
		break;
	case '/no-other-sites': // Like Google Drive: fine for a server, refused for a page of another website.
		header('Access-Control-Allow-Origin: *');
		if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? '') === 'cross-site') {
			header_remove('Access-Control-Allow-Origin');
			http_response_code(403);
			exit;
		}
		echo 'data';
		break;
	default:
		http_response_code(404);
		echo 'not here';
}
