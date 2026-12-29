/** How large downloads are, and a "mark" that changes whenever the host has a newer file. */
import { directTarget, keyFor, needsSite, sourceKey } from '#aio/sources';
import { loadShop, loadStore } from '#aio/shop';

const SHOP_IS_NEW = 60_000;
/** Milliseconds. A check must not hold up the download itself. */
const LONGEST_CHECK = 8_000;

export function createHosts({ fetch, now = Date.now, shop = loadShop, store = loadStore, longest = LONGEST_CHECK }) {
	const lists = new Map(); // address, or name of the Homebrew App Store for a console -> { loaded, apps }

	/** The shop's list, at most a minute old. @param {string} address of another list, "" for the shop */
	function shopList(address = '') {
		return load(address).apps;
	}

	function load(address, get = shop) {
		if (!lists.has(address) || now() - lists.get(address).loaded > SHOP_IS_NEW) {
			const apps = get(address).then(all => new Map(all.map(app => [app.slug, app])));
			apps.catch(() => {}); // Asked again a minute later.
			lists.set(address, { loaded: now(), apps });
		}
		return lists.get(address);
	}

	/** The list, if it is there in time. All downloads together wait only once. */
	const soon = (address, get) => {
		const { loaded, apps } = load(address, get);
		return inTime(apps, loaded + longest - now());
	};

	async function ask(source) {
		const response = await fetch(directTarget(source).downloadUrl, { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(longest) });
		return response.ok ? response : null;
	}

	return {
		shopList,

		/** @returns {Promise<string>} "" if the host cannot tell. Then the file has to be downloaded again. */
		async markOf(source) {
			try {
				if (needsSite(source)) {
					return '';
				}
				if (source.type === 'osc') {
					const { hash, size } = (await soon(source.list ?? '')).get(source.slug)?.assets?.archive ?? {};
					return hash ? `${hash} ${size}` : '';
				}
				if (source.type === 'hbas') {
					return (await soon(source.store, store)).get(source.slug)?.hash ?? '';
				}
				return directTarget(source) ? markFrom(await inTime(ask(source), longest)) : '';
			} catch {
				return '';
			}
		},

		/** An app of another list, with the address that list has now. The page may be open since an older version. */
		async current(source) {
			if (!source.list || source.proxy) { // This site looks it up itself.
				return source;
			}
			const app = (await shopList(source.list)).get(source.slug);
			if (!app) {
				throw new Error('It is not in the app list any more');
			}
			return { ...source, file: app.assets.archive.url };
		},

		/** @returns {Promise<?number>} */
		async sizeOf(source) {
			try {
				if (needsSite(source) && source.type !== 'osc') {
					return null;
				}
				const size = source.type === 'osc' ? (await shopList(source.list)).get(source.slug)?.assets?.archive?.size
					: source.type === 'hbas' ? (await load(source.store, store).apps).get(source.slug)?.size
					: Number((await ask(source))?.headers.get('Content-Length'));
				return size > 0 ? size : null;
			} catch {
				return null;
			}
		},
	};
}

async function inTime(promise, milliseconds) {
	let timer;
	try {
		return await Promise.race([promise, new Promise((_, fail) => { timer = setTimeout(() => fail(new Error('No answer in time')), milliseconds); })]);
	} finally {
		clearTimeout(timer);
	}
}

/** The mark a reply itself carries. "" without a date, because a new file can have the same size. */
export function markFrom(response) {
	const date = response?.headers.get('Last-Modified');
	return date ? `${date} ${response.headers.get('Content-Length') ?? ''}` : '';
}

/** Remembers sizes. `known` has those this site told us: item id -> system -> bytes. */
export function createSizes(hosts, known = {}) {
	const found = new Map();
	const of = (item, choice) => {
		const key = keyFor(item, choice);
		return known[item.id]?.[key] ?? found.get(sourceKey(item.sources[key])) ?? null;
	};
	return {
		of,
		/** Asks for the sizes that are not known yet. */
		async load(items, choice) {
			await Promise.all(items.map(async item => {
				const source = item.sources[keyFor(item, choice)];
				const key = sourceKey(source);
				if (of(item, choice) === null && !found.has(key)) {
					found.set(key, null);
					found.set(key, await hosts.sizeOf(source));
				}
			}));
		},
		/** @returns {{bytes: number, complete: boolean}} */
		total(items, choice) {
			const sizes = items.map(item => of(item, choice));
			return { bytes: sizes.reduce((sum, size) => sum + (size ?? 0), 0), complete: !sizes.includes(null) };
		},
	};
}
