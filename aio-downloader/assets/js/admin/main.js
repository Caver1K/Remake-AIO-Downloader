/** The panel: tabs and addresses. #consoles, #console/wii, #users, #settings */
import { createApi, el } from '#aio/browser';
import { consoleList, consoleView } from '#aio-admin/consoles';
import { settingsView } from '#aio-admin/settings';
import { ask, notice } from '#aio-admin/ui';
import { usersView } from '#aio-admin/users';

const root = document.getElementById('aio-admin');
const config = JSON.parse(root.dataset.config);
const app = { config, api: createApi(config), go: to => { location.hash = to; }, refresh: () => show(), unsaved: () => false };

const tabs = [
	{ id: 'consoles', name: 'Consoles', view: () => consoleList(app) },
	...(config.isAdmin ? [
		{ id: 'users', name: 'Users', view: () => usersView(app) },
		{ id: 'settings', name: 'Settings', view: () => settingsView(app) },
	] : []),
];
const view = el('div', {});
const nav = el('nav', { class: 'nav-tab-wrapper' });
root.replaceChildren(el('h1', {}, 'AIO Downloader'), nav, view);

let latest = 0;
let here;
async function show() {
	here = location.hash;
	app.unsaved = () => false;
	const [page, slug, open] = location.hash.slice(1).split('/');
	const tab = tabs.find(({ id }) => id === page) ?? tabs[0];
	nav.replaceChildren(...tabs.map(({ id, name }) => el('a', {
		class: `nav-tab${id === tab.id ? ' nav-tab-active' : ''}`, href: `#${id}`, 'aria-current': id === tab.id && 'page',
	}, name)));

	const number = ++latest;
	view.replaceChildren(el('p', {}, 'Loading...'));
	let content;
	try {
		content = page === 'console' && slug ? await consoleView(app, decodeURIComponent(slug), open) : await tab.view();
	} catch (error) {
		console.error(error);
		content = notice(error.message);
	}
	if (number === latest) {
		view.replaceChildren(content);
	}
}
/** Another page of the panel, but not before asking about changes that would be lost. */
async function leave() {
	const to = location.hash;
	if (to === here) {
		return;
	}
	if (app.unsaved()) {
		history.replaceState(null, '', here || location.pathname + location.search);
		if (!await ask('Leave without saving?', 'Your changes in the settings are not saved yet.', 'Leave without saving', { no: 'Keep editing', danger: true })) {
			return;
		}
		history.replaceState(null, '', to);
	}
	show();
}
addEventListener('hashchange', leave);
addEventListener('beforeunload', event => app.unsaved() && event.preventDefault());
show();
