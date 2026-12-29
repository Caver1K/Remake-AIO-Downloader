/** AIO accounts. The server never lists or changes any other WordPress account. */
import { el } from '#aio/browser';
import { ask, button, checkField, openPanel, run, selectField, textField, toast } from '#aio-admin/ui';

const ROLES = { aio_editor: 'Editor', aio_admin: 'AIO admin' };

export async function usersView(app) {
	const content = el('div', {});
	async function load() {
		const [users, consoles] = await Promise.all([app.api('GET', '/admin/users'), app.api('GET', '/admin/consoles')]);
		const names = new Map(consoles.map(({ slug, name }) => [slug, name]));
		const edit = user => editUser({ app, load, consoles }, user);
		content.replaceChildren(
			el('div', { class: 'aio-toolbar' }, button('Add user', () => edit(null), { primary: true })),
			el('p', { class: 'description' }, 'Editors change, test and publish the consoles ticked for them. AIO admins can do everything here. Neither can do anything else in WordPress. WordPress administrators can always do everything and are not listed.'),
			users.length > 0 && el('table', { class: 'widefat striped' },
				el('thead', {}, el('tr', {}, ['Username', 'Role', 'Consoles', ''].map(text => el('th', {}, text)))),
				el('tbody', {}, users.map(user => el('tr', {},
					el('td', {}, el('strong', {}, user.username)),
					el('td', {}, ROLES[user.role]),
					el('td', {}, user.role === 'aio_admin' ? 'All' : user.consoles.map(slug => names.get(slug)).filter(Boolean).join(', ') || 'None'),
					el('td', {}, button('Edit', () => edit(user), { 'aria-label': `Edit ${user.username}` })))))) || '');
	}
	await load();
	return content;
}

function editUser({ app, load, consoles }, user) {
	const values = { username: user?.username ?? '', role: user?.role ?? 'aio_editor' };
	const ticked = new Set(user?.consoles ?? []);
	const ticks = el('fieldset', { class: 'aio-ticks', hidden: values.role === 'aio_admin' }, el('legend', {}, 'Consoles'),
		el('p', { class: 'description' }, 'Tick at least one. Without one, this person can log in, but has nothing to edit.'),
		consoles.map(({ slug, name }) => checkField(name, ticked.has(slug), on => ticked[on ? 'add' : 'delete'](slug))));
	const path = user ? `/admin/users/${user.id}` : '/admin/users';

	const panel = openPanel({
		title: user ? `Edit ${user.username}` : 'Add user',
		body: el('div', {},
			textField('Username', values.username, text => { values.username = text.trim(); }, { name: 'username', help: user ? 'After a new name, this person has to log in again.' : null }),
			textField('Password', '', text => { values.password = text; }, {
				type: 'password', name: 'password', help: user ? 'Leave empty to keep the current one. Nobody can see it, only replace it.' : 'At least 10 characters.',
			}),
			selectField('Role', values.role, Object.entries(ROLES), role => { values.role = role; ticks.hidden = role === 'aio_admin'; }, { name: 'role' }),
			ticks),
		onSave: async () => {
			toast('');
			const { password, ...rest } = values;
			await app.api('POST', path, { ...rest, ...((password || !user) && { password: password ?? '' }), consoles: [...ticked] });
			await load();
			toast('Saved');
		},
		extra: user ? [button('Delete', event => run(event.target, async () => {
			if (await ask(`Delete ${user.username}?`, 'This person can no longer log in. The downloads stay.', 'Delete', { danger: true })) {
				await app.api('DELETE', path);
				panel.close();
				await load();
			}
		}), { danger: true })] : [],
	});
}
