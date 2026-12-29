/** Lets visitors look through the whole Open Shop Channel, or another list like it, and add apps. The list comes straight from there. */
import { el, onClickBeside, picture } from '#aio/browser';
import { formatSize } from '#aio/download';
import { t } from '#aio/texts';

const ORDERS = {
	popular: ['shopPopular', (a, b) => (b.downloads ?? 0) - (a.downloads ?? 0)],
	name: ['shopName', (a, b) => a.name.localeCompare(b.name)],
};
const upper = text => text[0].toUpperCase() + text.slice(1);

/**
 * @param {Element} home where the window is added, so it gets the same styles
 * @param {object} options
 * @param {string} options.name of the window
 * @param {() => Promise<object[]>} options.load the apps, as the shop lists them
 * @param {(app: object) => boolean} options.isChosen
 * @param {(app: object, on: boolean) => void} options.choose
 * @param {(app: object) => string} [options.warning] the label it has in the list of the console
 */
export function openShop(home, { name, load, isChosen, choose, warning = () => '' }) {
	const back = document.activeElement;
	const filter = { text: '', category: '', order: 'popular' };
	let rows = [];

	const list = el('div', { class: 'aio-shop-list', tabindex: '-1' });
	const found = el('p', { class: 'aio-shop-found', role: 'status' });
	const search = el('input', { type: 'search', placeholder: t('shopSearch'), 'aria-label': t('shopSearch'), oninput: () => { filter.text = search.value.trim().toLowerCase(); draw(); } });
	const choice = (label, key, options) => el('select', { 'aria-label': label, onchange: event => { filter[key] = event.target.value; draw(); } },
		options.map(([value, text]) => el('option', { value }, text)));
	const filters = el('div', { class: 'aio-shop-filters' });
	const title = el('h3', { id: 'aio-shop-title' }, name);
	const node = el('dialog', { class: 'aio-shop', 'aria-labelledby': title.id },
		el('div', { class: 'aio-head' }, title, el('button', { type: 'button', class: 'aio-download', onclick: () => node.close() }, t('shopDone'))),
		el('p', {}, t('shopText')),
		filters, found, list);
	onClickBeside(node, () => node.close());
	node.addEventListener('close', () => { node.remove(); back?.focus(); });
	home.append(node);
	node.showModal();
	fill();

	async function fill() {
		list.replaceChildren(el('p', {}, t('shopLoading')));
		try {
			const apps = await load();
			rows = apps.map(app => ({ app, text: [app.name, app.slug, app.author, app.description?.short].join(' ').toLowerCase(), node: row(app) }));
			const categories = [...new Set(apps.map(({ category }) => category).filter(Boolean))].sort();
			filters.replaceChildren(search,
				choice(t('shopCategory'), 'category', [['', t('shopAll')], ...categories.map(name => [name, upper(name)])]),
				choice(t('shopSort'), 'order', Object.entries(ORDERS).map(([key, [name]]) => [key, t(name)])));
			draw();
			search.focus();
		} catch (error) {
			console.error(error);
			list.replaceChildren(el('div', { role: 'alert' },
				el('p', {}, t('shopFailed', { reason: error.message })), el('button', { type: 'button', onclick: fill }, t('tryAgain'))));
		}
	}

	function row(app) {
		const flags = app.flags ?? [];
		const size = app.assets?.archive?.size;
		const input = el('input', { type: 'checkbox', checked: isChosen(app), onchange: () => {
			choose(app, input.checked);
			for (const { app, node } of rows) { // Another app can be on the same card.
				node.control.checked = isChosen(app);
			}
			say();
		} });
		return el('label', { class: 'aio-item' }, input, picture(app.assets?.icon?.url, 'aio-icon'),
			el('span', { class: 'aio-item-text' },
				el('span', { class: 'aio-item-name' }, app.name, ' ', el('span', { class: 'aio-version' }, app.version ?? '')),
				flags.includes('WRITES_TO_NAND') && el('span', { class: 'aio-nand' }, t('nand')),
				flags.includes('DEPRECATED') && el('span', { class: 'aio-nand' }, t('shopOutdated')),
				warning(app) && el('span', { class: 'aio-nand' }, warning(app)),
				el('span', { class: 'aio-description' }, app.description?.short ?? ''),
				el('span', { class: 'aio-description' }, [app.author && t('shopBy', { author: app.author }), size && formatSize(size)].filter(Boolean).join(', '))));
	}

	let shown = 0;
	function draw() {
		const fitting = rows.filter(({ app, text }) => text.includes(filter.text) && (!filter.category || app.category === filter.category))
			.sort((a, b) => ORDERS[filter.order][1](a.app, b.app));
		shown = fitting.length;
		list.replaceChildren(...fitting.map(({ node }) => node));
		list.scrollTop = 0;
		say();
	}

	function say() {
		const chosen = rows.filter(({ app }) => isChosen(app)).length;
		found.textContent = [t(!shown ? 'shopNothing' : shown === 1 ? 'shopOneApp' : 'shopApps', { count: shown }), chosen && t('shopTicked', { count: chosen })].filter(Boolean).join(', ');
	}
}
