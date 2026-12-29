<?php
defined('ABSPATH') || exit;

/** AIO accounts. Never shows or changes any other WordPress account. */
class AIO_Users {
	const ROLES = ['aio_admin', 'aio_editor'];
	const SHORTEST_PASSWORD = 10;

	public static function list(): array {
		$users = get_users(['meta_key' => AIO_Access::ACCOUNT, 'meta_value' => '1', 'orderby' => 'login']);
		return array_map(fn($user) => [
			'id' => $user->ID,
			'username' => $user->user_login,
			'role' => in_array('aio_admin', $user->roles, true) ? 'aio_admin' : 'aio_editor',
			'consoles' => AIO_Access::consoles($user->ID),
		], $users);
	}

	/** @return int|WP_Error The new user's id. */
	public static function create(string $username, string $password, string $role, array $consoles) {
		$error = self::check_name($username) ?? self::check_password($password) ?? self::check_role($role);
		if ($error) {
			return $error;
		}
		// The login form adds slashes to quotes, so WordPress expects them in saved passwords too.
		$id = wp_insert_user(['user_login' => $username, 'user_pass' => wp_slash($password), 'role' => $role, 'show_admin_bar_front' => 'false']);
		if (is_wp_error($id)) {
			return self::invalid('username', $id->get_error_message());
		}
		update_user_meta($id, AIO_Access::ACCOUNT, '1');
		update_user_meta($id, AIO_Access::CONSOLES, self::existing($consoles));
		return $id;
	}

	/**
	 * @param array $changes Any of username, password, role, consoles.
	 * @return true|WP_Error
	 */
	public static function update(int $id, array $changes) {
		if (!AIO_Access::is_aio_account($id)) {
			return self::not_ours();
		}
		$user = get_userdata($id);
		$name = $changes['username'] ?? $user->user_login;
		$renamed = $name !== $user->user_login;
		$role = $changes['role'] ?? null;

		$error = ($renamed ? self::check_name($name) : null)
			?? (isset($changes['password']) ? self::check_password($changes['password']) : null)
			?? (isset($role) ? self::check_role($role) : null);
		if ($error) {
			return $error;
		}
		if ($id === get_current_user_id() && $role !== null && !in_array($role, $user->roles, true)) {
			return self::invalid('role', 'You cannot change your own role.');
		}

		if ($role !== null) {
			$user->set_role($role);
		}
		if (isset($changes['consoles'])) {
			update_user_meta($id, AIO_Access::CONSOLES, self::existing($changes['consoles']));
		}
		if (isset($changes['password'])) {
			wp_set_password(wp_slash($changes['password']), $id);
		}
		if ($renamed) {
			self::rename($id, $name);
		}
		return true;
	}

	/** @return true|WP_Error */
	public static function delete(int $id) {
		if (!AIO_Access::is_aio_account($id)) {
			return self::not_ours();
		}
		if ($id === get_current_user_id()) {
			return self::invalid('id', 'You cannot delete your own account.');
		}
		require_once ABSPATH . 'wp-admin/includes/user.php';
		return wp_delete_user($id) ? true : self::invalid('id', 'The account could not be deleted.');
	}

	/** WordPress has no function for this. The login cookie holds the old name, so all sessions end. */
	private static function rename(int $id, string $name): void {
		global $wpdb;
		WP_Session_Tokens::get_instance($id)->destroy_all();
		clean_user_cache($id);
		$wpdb->update($wpdb->users, [
			'user_login' => $name,
			'user_nicename' => mb_substr(sanitize_title($name), 0, 50),
			'display_name' => $name,
		], ['ID' => $id]);
		clean_user_cache($id);
	}

	private static function check_name(string $name): ?WP_Error {
		if (strlen($name) < 3 || strlen($name) > 60 || !validate_username($name)) {
			return self::invalid('username', 'Use 3 to 60 letters, numbers, spaces or . - _ @ for the user name.');
		}
		return username_exists($name) ? self::invalid('username', 'This user name is already taken.') : null;
	}

	private static function check_password(string $password): ?WP_Error {
		return mb_strlen($password) < self::SHORTEST_PASSWORD
			? self::invalid('password', 'Use at least ' . self::SHORTEST_PASSWORD . ' characters for the password.')
			: null;
	}

	private static function check_role(string $role): ?WP_Error {
		return in_array($role, self::ROLES, true) ? null : self::invalid('role', 'Choose Editor or AIO admin.');
	}

	private static function existing(array $consoles): array {
		return array_values(array_intersect(array_column(AIO_Store::list(), 'slug'), $consoles));
	}

	private static function invalid(string $field, string $message): WP_Error {
		return new WP_Error('aio_invalid', $message, ['status' => 400, 'field' => $field]);
	}

	private static function not_ours(): WP_Error {
		return new WP_Error('aio_not_aio_user', 'This account does not belong to the AIO Downloader.', ['status' => 403]);
	}
}
