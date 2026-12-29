<?php
$code = fn($r) => is_wp_error($r) ? $r->get_error_code() : $r;
$login = fn(string $name, string $password) => !is_wp_error(wp_authenticate($name, $password));
$pass = 'correct horse battery';
$wp_admin = get_user_by('login', 'admin')->ID;
wp_set_current_user($wp_admin);
AIO_Store::create('wii', ['name' => 'Wii', 'items' => []], 1);
AIO_Store::create('3ds', ['name' => '3DS', 'items' => []], 1);

$editor = AIO_Users::create('eddie', $pass, 'aio_editor', ['wii', 'gone']);
check('create an editor', is_int($editor), $code($editor));
check('an editor can log in', $login('eddie', $pass));
check('an editor has only their consoles', AIO_Access::can_edit('wii', $editor) && !AIO_Access::can_edit('3ds', $editor));
check('an editor is no admin', !AIO_Access::is_admin($editor));
check('nobody else gets in', !AIO_Access::can_edit('wii', 0) && !AIO_Access::is_admin(0));

$boss = AIO_Users::create('boss', $pass, 'aio_admin', []);
check('an AIO admin edits everything', AIO_Access::is_admin($boss) && AIO_Access::can_edit('3ds', $boss));
check('an AIO admin is no WordPress admin', !user_can($boss, 'manage_options') && !user_can($boss, 'edit_posts') && !user_can($boss, 'list_users') && !user_can($boss, 'upload_files'));
check('a WordPress admin is an AIO admin', AIO_Access::is_admin($wp_admin));

$list = array_column(AIO_Users::list(), null, 'username');
check('list has only AIO accounts', array_keys($list) === ['boss', 'eddie'], array_keys($list));
check('list', $list['eddie'] === ['id' => $editor, 'username' => 'eddie', 'role' => 'aio_editor', 'consoles' => ['wii']], $list['eddie']);

// Real WordPress accounts must be out of reach, whatever id is sent.
wp_set_current_user($boss);
$reader = wp_insert_user(['user_login' => 'reader', 'user_pass' => $pass, 'role' => 'subscriber']);
foreach (['WordPress admin' => $wp_admin, 'subscriber' => $reader, 'unknown id' => 999999] as $who => $id) {
	check("$who cannot be changed", $code(AIO_Users::update($id, ['password' => 'taken over by boss'])) === 'aio_not_aio_user');
	check("$who cannot be deleted", $code(AIO_Users::delete($id)) === 'aio_not_aio_user');
}
check('the WordPress admin password still works', $login('admin', 'test-admin-password') && get_userdata($reader) !== false);
check('a WordPress role cannot be given', $code(AIO_Users::update($editor, ['role' => 'administrator'])) === 'aio_invalid' && $code(AIO_Users::create('x-admin', $pass, 'administrator', [])) === 'aio_invalid');

check('a taken name is refused', $code(AIO_Users::update($editor, ['username' => 'admin'])) === 'aio_invalid');
check('a short password is refused', $code(AIO_Users::update($editor, ['password' => 'short'])) === 'aio_invalid');
check('a bad name is refused', $code(AIO_Users::create('<b>', $pass, 'aio_editor', [])) === 'aio_invalid');

WP_Session_Tokens::get_instance($editor)->create(time() + 3600);
check('rename', AIO_Users::update($editor, ['username' => 'edith', 'consoles' => ['3ds']]) === true);
check('only the new name logs in', $login('edith', $pass) && !$login('eddie', $pass));
check('renaming ends the sessions', WP_Session_Tokens::get_instance($editor)->get_all() === []);
check('consoles changed', AIO_Access::can_edit('3ds', $editor) && !AIO_Access::can_edit('wii', $editor));
AIO_Users::update($editor, ['password' => 'another long one']);
check('a new password replaces the old', $login('edith', 'another long one') && !$login('edith', $pass));

check('nobody deletes themselves', $code(AIO_Users::delete($boss)) === 'aio_invalid');
check('nobody takes away their own admin role', $code(AIO_Users::update($boss, ['role' => 'aio_editor'])) === 'aio_invalid');
check('delete', AIO_Users::delete($editor) === true && get_userdata($editor) === false);

wp_delete_user($reader);
wp_set_current_user($wp_admin);
AIO_Users::delete($boss);
AIO_Store::delete('wii');
AIO_Store::delete('3ds');

// The real login form, which handles quotes in its own way.
require_once __DIR__ . '/http.php';
$form = function (string $name, string $password): bool {
	$c = curl_init('http://wordpress-test/wp-login.php');
	curl_setopt_array($c, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true, CURLOPT_COOKIE => 'wordpress_test_cookie=WP%20Cookie%20check',
		CURLOPT_POSTFIELDS => http_build_query(['log' => $name, 'pwd' => $password, 'wp-submit' => 'Log In', 'testcookie' => 1])]);
	return str_contains((string) curl_exec($c), 'wordpress_logged_in_');
};
wp_set_current_user($wp_admin);
$odd = 'it\'s a "pass\\word"';
$quoter = AIO_Users::create('quoter', $odd, 'aio_editor', []);
check('quotes in a new password', $form('quoter', $odd));
AIO_Users::update($quoter, ['password' => "$odd 2"]);
check('quotes in a changed password', $form('quoter', "$odd 2") && !$form('quoter', $odd));

wp_update_user(['ID' => $quoter, 'user_email' => 'quoter@example.com']);
check('no way back in by e-mail', is_wp_error(get_password_reset_key(get_userdata($quoter))) && !is_wp_error(get_password_reset_key(get_userdata($wp_admin))));
