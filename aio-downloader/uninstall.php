<?php
/** Runs when the plugin is deleted in WordPress. Keeps everything unless the settings say otherwise. */
defined('WP_UNINSTALL_PLUGIN') || exit;

global $wpdb;
array_map('wp_clear_scheduled_hook', ['aio_tidy', 'aio_check_links', 'aio_check_more']);
delete_option('aio_check_queue');
delete_option('aio_checked');
delete_option('aio_sizes');
$aio_cache = wp_upload_dir(null, false)['basedir'] . '/aio-downloader-cache';
$aio_files = "$aio_cache/{$wpdb->prefix}files";
foreach (is_dir($aio_files) ? array_diff(scandir($aio_files), ['.', '..']) : [] as $aio_file) {
	@unlink("$aio_files/$aio_file");
}
@rmdir($aio_files);
@rmdir($aio_cache); // Only if it is empty.

$aio_settings = (array) get_option('aio_settings', []);
if (empty($aio_settings['delete_data'])) {
	return;
}

require_once __DIR__ . '/includes/class-aio-fonts.php';
AIO_Fonts::clear();

require_once ABSPATH . 'wp-admin/includes/user.php';
foreach (get_users(['meta_key' => 'aio_account', 'meta_value' => '1']) as $aio_user) {
	if (!user_can($aio_user, 'manage_options')) {
		wp_delete_user($aio_user->ID);
	}
}
$wpdb->query("DROP TABLE IF EXISTS {$wpdb->prefix}aio_consoles, {$wpdb->prefix}aio_history, {$wpdb->prefix}aio_traffic");
remove_role('aio_admin');
remove_role('aio_editor');
delete_option('aio_settings');
delete_option('aio_db_version');
delete_option('aio_version');
