/** The lists of the app stores, loaded fresh each time. */
import { storeAddress } from '#aio/sources';

export const SHOP_LIST = 'https://hbb1.oscwii.org/api/v4/contents';

/** @param {string} address of another list in the same format, "" for the Open Shop Channel */
export async function loadShop(address = '', fetcher = fetch) {
	const response = await fetcher(address || SHOP_LIST, { cache: 'no-store' });
	if (!response.ok) {
		throw new Error(`${address ? 'The app list' : 'The Open Shop Channel'} answered with error ${response.status}`);
	}
	if (!address) {
		return response.json();
	}
	const apps = await response.json().catch(() => null);
	const usable = Array.isArray(apps) ? apps.filter(isApp) : [];
	if (!usable.length) {
		throw new Error('This address has no app list in the format of the Open Shop Channel.');
	}
	return usable;
}

/** Can this entry of another list be shown and downloaded? */
function isApp(app) {
	return typeof app?.name === 'string' && app.name !== '' && typeof app.slug === 'string' && /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(app.slug)
		&& /^https:\/\/[^\s/]/i.test(app.assets?.archive?.url ?? '') && [app.flags, app.supported_platforms].every(list => Array.isArray(list ?? []));
}

/** The app a download comes from, if it comes from the shop. */
export const shopSlug = item => shopSource(item)?.slug;
/** Its `list` is there only for apps of another list, see extraItem(). */
export const shopSource = item => Object.values(item.sources).find(source => source.type === 'osc');

/** The Homebrew App Store for Wii U and Switch: https://hb-app.store */
export async function loadStore(store, fetcher = fetch) {
	const response = await fetcher(`${storeAddress(store)}/repo.json`, { cache: 'no-store' });
	if (!response.ok) {
		throw new Error(`The Homebrew App Store answered with error ${response.status}`);
	}
	return (await response.json()).packages.map(app => ({
		slug: app.name, name: app.title || app.name, version: app.version, author: app.author, category: app.category,
		short: app.description ?? '', icon: `${storeAddress(store)}/packages/${encodeURIComponent(app.name)}/icon.png`,
		size: app.filesize * 1024, // The list says kilobytes.
		hash: app.md5 ?? '', // Of the zip.
	}));
}

// Apps of the Open Shop Channel as downloads of a console --------------------

const platforms = app => (app.supported_platforms ?? []).map(name => name.replaceAll('_', '-'));

/** Does the shop list this app for the console, by its address or name, or for one of its models? */
export function isMadeFor(app, slug, { name = '', models }) {
	return [slug, name.trim().toLowerCase().replaceAll(' ', '-'), ...models.map(({ id }) => id)].some(id => platforms(app).includes(id));
}

/** A download, filled in from the shop. */
export function itemFromShop(app, { models, sections }) {
	const fitting = models.map(({ id }) => id).filter(id => platforms(app).includes(id));
	return {
		id: '', name: app.name, description: (app.description?.short ?? '').slice(0, 500), icon: app.assets?.icon?.url ?? '',
		section: sections[0]?.id ?? '', enabled: true, models: fitting.length === models.length ? [] : fitting,
		writesNand: (app.flags ?? []).includes('WRITES_TO_NAND'),
		skipOuter: false, folder: '', filename: '',
		sources: { any: { type: 'osc', slug: app.slug, unpack: true } },
		rules: { mode: 'keep-except', patterns: [], moves: [] },
	};
}

/** Everything the shop has for this console. If the shop does not know the console, it is everything. */
export function appsFor(apps, slug, data) {
	const fitting = apps.filter(app => isMadeFor(app, slug, data));
	return fitting.length ? fitting : apps;
}

/** An app that a visitor adds to the zip. Its id can never be the one of a download in the list. */
export function extraItem(app, data) {
	const item = { ...itemFromShop(app, data), id: `osc:${app.slug}` };
	if (data.shopUrl) {
		Object.assign(item.sources.any, { list: data.shopUrl, file: app.assets.archive.url, ...(data.shopProxy && { proxy: true }) });
	}
	return item;
}
