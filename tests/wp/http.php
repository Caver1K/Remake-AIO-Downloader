<?php
/** Asks the test site over HTTP, like a browser. Returns status, headers and body. */
function aio_get(string $url, int $timeout = 20, array $more = []): array {
	$headers = [];
	$c = curl_init($url);
	curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => $timeout, CURLOPT_HTTPHEADER => ['Origin: https://evil.example', ...$more],
		CURLOPT_HEADERFUNCTION => function ($c, $line) use (&$headers) {
			if (str_contains($line, ':')) {
				[$k, $v] = explode(':', $line, 2);
				$headers[strtolower($k)] = trim($v);
			}
			return strlen($line);
		}]);
	$body = curl_exec($c);
	return ['status' => curl_getinfo($c, CURLINFO_RESPONSE_CODE), 'headers' => $headers, 'body' => $body, 'json' => json_decode((string) $body, true), 'error' => curl_errno($c)];
}

function aio_post(string $url, array $body, array $more = []): array {
	$c = curl_init($url);
	curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 20, CURLOPT_POSTFIELDS => json_encode($body), CURLOPT_HTTPHEADER => ['Content-Type: application/json', ...$more]]);
	$text = (string) curl_exec($c);
	return ['status' => curl_getinfo($c, CURLINFO_RESPONSE_CODE), 'json' => json_decode($text, true), 'body' => $text];
}
