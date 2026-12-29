<?php
require_once ABSPATH . 'wp-admin/includes/plugin.php';
check('plugin active', is_plugin_active('aio-downloader/aio-downloader.php'));
check('version constant', defined('AIO_VERSION') && preg_match('/^\d+\.\d+\.\d+$/', AIO_VERSION) === 1);

$list = AIO_Store::list();
check('the Wii list is there and live after the first activation', count($list) === 1 && $list[0]['slug'] === 'wii' && $list[0]['live'] && !$list[0]['unpublished'] && $list[0]['items'] === 25, $list);
AIO_Store::delete('wii');
aio_install();
check('it does not come back after it was deleted', AIO_Store::list() === []);

// Removing the plugin
global $wpdb;
$tables = fn() => count($wpdb->get_col("SHOW TABLES LIKE '{$wpdb->prefix}aio\\_%'"));
$uninstall = function () {
	defined('WP_UNINSTALL_PLUGIN') || define('WP_UNINSTALL_PLUGIN', 'aio-downloader/aio-downloader.php');
	include AIO_DIR . 'uninstall.php';
};
$account = AIO_Users::create('leaver', 'correct horse battery', 'aio_editor', []);
AIO_Settings::set(['max_mb' => 123]);
$uninstall();
check('removing the plugin keeps the data', $tables() === 3 && AIO_Settings::get('max_mb') === 123 && get_userdata($account));
AIO_Settings::set(['delete_data' => true]);
$uninstall();
wp_cache_flush();
check('unless a setting says otherwise', $tables() === 0 && get_option('aio_settings') === false && get_option('aio_db_version') === false && !get_userdata($account) && !get_role('aio_editor'), $tables());
check('other accounts stay', (bool) get_userdata(1));
aio_install();
check('a new start works', $tables() === 3 && count(AIO_Store::list()) === 1);
AIO_Store::delete('wii');
