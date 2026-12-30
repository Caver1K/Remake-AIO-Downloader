/** Choosing instead of typing: apps from the app stores, files of a GitHub release, Google Drive links. */
import { el, picture } from '#aio/browser';
import { formatSize } from '#aio/download';
import { covers, suggestPattern } from '#aio/rules';
import { isMadeFor, itemFromShop, loadShop, loadStore, shopSlug } from '#aio/shop';
import { isUrl } from '#aio/sources';
import { notice, openPanel, selectField, textField } from '#aio-admin/ui';

// Homebrew stores ----------------------------------------------------------------

/** "osc" is the Open Shop Channel. The others are the consoles of the Homebrew App Store. */
export const STORES = { osc: 'Open Shop Channel (Wii, vWii)', wiiu: 'Homebrew App Store (Wii U)', switch: 'Homebrew App Store (Switch)' };
/** Larger than this is a problem for phones and small PCs. */
const LARGE = 300 * 1024 * 1024;

/** A download, filled in from a store. Zips of the Homebrew App Store have two files that only the store's own app needs. */
export function itemFromStore(app, store, data) {
	const { sections } = data;
	return store === 'osc' ? itemFromShop(app, data) : {
		id: '', name: app.name.slice(0, 100), description: app.short.slice(0, 500), icon: app.icon,
		section: sections[0]?.id ?? '', enabled: true, models: [], writesNand: false, warning: '', skipOuter: false, folder: '', filename: '',
		sources: { any: { type: 'hbas', store, slug: app.slug, unpack: true } },
		rules: { mode: 'keep-except', patterns: ['info.json', 'manifest.install'], moves: [] },
	};
}

/** The store that fits a console best, by its address name. */
const storeFor = slug => (slug.includes('switch') ? 'switch' : /wii-?u/.test(slug) ? 'wiiu' : 'osc');

/**
 * Lets the editor choose an app of a store. The list is loaded fresh each time.
 * @param {(app: object, store: string) => void} onPick
 */
export function openStorePicker({ slug, data }, onPick, { stores = Object.keys(STORES), start = storeFor(slug) } = {}) {
	const used = new Set(data.items.flatMap(item => Object.values(item.sources)).filter(({ type }) => type === 'hbas').map(source => `${source.store}/${source.slug}`));
	const usedShop = new Set(data.items.map(shopSlug));
	const { above, close, show } = appPicker('Homebrew store');
	const fromShop = () => loadShop().then(apps => apps.map(app => ({
		app, name: app.name, version: app.version, author: app.author, category: app.category, short: app.description?.short, icon: app.assets?.icon?.url,
		slug: app.slug,
		marks: [!isMadeFor(app, slug, data) && `Not listed for ${data.name}`, usedShop.has(app.slug) && 'Already in the list'],
	})));
	const fromStore = store => loadStore(store).then(apps => apps.map(app => ({
		app, ...app, marks: [app.size > LARGE && `Large: ${formatSize(app.size)}`, used.has(`${store}/${app.slug}`) && 'Already in the list'],
	})));
	const load = store => show(() => (store === 'osc' ? fromShop() : fromStore(store)), app => { close(); onPick(app, store); });
	above.replaceChildren(selectField('Store', start, stores.map(store => [store, STORES[store]]), load));
	load(start);
}

/** A panel with a list of apps, a search and categories. */
function appPicker(title) {
	const above = el('div', {});
	const list = el('div', { class: 'aio-apps' });
	const filters = el('div', { class: 'aio-inline' });
	const body = el('div', {}, above, filters, list);
	const panel = openPanel({ title, wide: true, body });
	let latest = 0;

	async function show(load, onPick) {
		const current = ++latest;
		filters.replaceChildren();
		list.replaceChildren(el('p', {}, 'Loading the list...'));
		let apps;
		try {
			apps = await load();
		} catch (error) {
			console.error(error);
			if (current === latest) {
				list.replaceChildren(notice(`The list could not be loaded. ${error.message}`));
			}
			return;
		}
		if (current !== latest) {
			return; // Another store was chosen meanwhile.
		}
		const rows = [...apps].sort((a, b) => a.name.localeCompare(b.name)).map(({ app, name, version, author, category, short, icon, slug, marks }) => ({
			category,
			text: [name, slug, author, short].join(' ').toLowerCase(),
			node: el('button', { type: 'button', class: 'aio-app', onclick: () => onPick(app) },
				picture(icon, 'aio-row-icon') || el('span', { class: 'aio-row-icon' }),
				el('span', { class: 'aio-app-text' },
					el('strong', {}, name), ` ${version ?? ''} `,
					marks.filter(Boolean).map(mark => el('span', { class: 'aio-mark' }, mark)),
					el('span', { class: 'aio-app-more' }, [author, short].filter(Boolean).join(': ')))),
		}));
		const filter = { text: '', category: '' };
		const draw = () => {
			const found = rows.filter(row => row.text.includes(filter.text) && (!filter.category || row.category === filter.category));
			list.replaceChildren(...(found.length ? found.map(({ node }) => node) : [el('p', {}, 'Nothing found.')]));
		};
		const categories = [...new Set(apps.map(({ category }) => category).filter(Boolean))].sort();
		const search = textField('Search', '', text => { filter.text = text.trim().toLowerCase(); draw(); });
		filters.replaceChildren(search,
			selectField('Category', '', [['', 'All'], ...categories.map(name => [name, name.replace(/^_misc$/, 'Other')])], value => { filter.category = value; draw(); }));
		draw();
		search.querySelector('input').focus();
	}
	return { above, body, show, close: () => panel.close() };
}

// GitHub -----------------------------------------------------------------------

/**
 * "Tool-v6.3.0.exe" becomes "Tool-v*.exe", so it also fits the next release.
 * @param {string[]} all the files of the release. The pattern never fits another one of them
 */
export function assetPattern(name, tag, all = [name]) {
	const [, base, ending = ''] = name.match(/^(.*?)((?:\.tar)?\.[a-z0-9]+)?$/i);
	const version = tag.replace(/^v/i, '');
	const isNumber = /\d/.test(version) && !/^(32|64|86)$/.test(version); // Those are kinds of processors.
	const known = isNumber ? base.replace(new RegExp(`(?<!\\d)${version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`, 'gi'), '*') : base;
	const patterns = [suggestPattern(known), known.replace(/\d+(\.\d+)+/g, '*')].map(text => text + ending);
	return patterns.find(pattern => all.every(other => other === name || !covers(pattern, other))) ?? name;
}

/** Lets the editor choose a file of the newest release. */
export async function openReleasePicker(api, { repo, prerelease }, onPick) {
	const { version, assets } = await api('GET', '/admin/github', undefined, { repo, prerelease: prerelease ? 1 : 0 });
	const panel = openPanel({
		title: `${repo} ${version}`,
		body: el('div', { class: 'aio-apps' },
			assets.length ? assets.map(({ name, size }) => el('button', { type: 'button', class: 'aio-app', onclick: () => { panel.close(); onPick(assetPattern(name, version, assets.map(file => file.name))); } },
				el('strong', {}, name), ` ${formatSize(size)}`)) : el('p', {}, 'This release has no files.')),
	});
}

// Google Drive -----------------------------------------------------------------

export const driveLink = id => (id ? `https://drive.google.com/file/d/${id}/view` : '');

/** The id of a file on Google Drive, from its share link. Null for anything else, such as a folder. */
export function driveId(link) {
	const url = isUrl(link) ? new URL(link) : null;
	if (!url || !/^(drive|docs|drive\.usercontent)\.google\.com$/.test(url.hostname) || url.pathname.includes('/folders/')) {
		return null;
	}
	const id = url.pathname.match(/\/file\/(?:u\/\d+\/)?d\/([\w-]+)/)?.[1] ?? url.searchParams.get('id');
	return /^[\w-]{20,}$/.test(id ?? '') ? id : null;
}
