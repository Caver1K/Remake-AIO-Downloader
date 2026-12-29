<?php
defined('ABSPATH') || exit;

/** Who may do what. The page only hides buttons, this decides. */
class AIO_Access {
	const PANEL = 'aio_panel';
	const MANAGE = 'aio_manage';
	/** User meta: marks accounts made by this plugin, and lists an editor's consoles. */
	const ACCOUNT = 'aio_account';
	const CONSOLES = 'aio_consoles';

	public static function install(): void {
		remove_role('aio_admin');
		remove_role('aio_editor');
		add_role('aio_admin', 'AIO admin', ['read' => true, self::PANEL => true, self::MANAGE => true]);
		add_role('aio_editor', 'AIO editor', ['read' => true, self::PANEL => true]);
	}

	public static function is_admin(?int $user = null): bool {
		$user ??= get_current_user_id();
		return user_can($user, self::MANAGE) || user_can($user, 'manage_options');
	}

	public static function can_open_panel(): bool {
		return current_user_can(self::PANEL) || self::is_admin();
	}

	public static function can_edit(string $slug, ?int $user = null): bool {
		$user ??= get_current_user_id();
		return self::is_admin($user) || (user_can($user, self::PANEL) && in_array($slug, self::consoles($user), true));
	}

	/** @return string[] */
	public static function consoles(int $user): array {
		$consoles = get_user_meta($user, self::CONSOLES, true);
		return is_array($consoles) ? $consoles : [];
	}

	/** An account made by this plugin, which must see nothing of WordPress but the panel. */
	public static function is_aio_account(int $user): bool {
		return $user > 0 && get_user_meta($user, self::ACCOUNT, true) === '1' && !user_can($user, 'manage_options');
	}
}
