<?php
/** The few WordPress pieces the plain PHP classes use, for tests without WordPress. */
define('ABSPATH', __DIR__);
define('AIO_DIR', dirname(__DIR__, 2) . '/aio-downloader/');

class WP_Error {
	public function __construct(private string $code = '', private string $message = '', private $data = null) {}
	public function get_error_code() { return $this->code; }
	public function get_error_message() { return $this->message; }
	public function get_error_data() { return $this->data; }
}
function is_wp_error($x): bool { return $x instanceof WP_Error; }
