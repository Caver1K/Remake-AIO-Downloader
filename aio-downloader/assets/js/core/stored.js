/**
 * Files from earlier zips, kept in the visitor's own browser. A file is only used again after its host
 * said that it is still the newest one ("mark"), so nobody ever gets an old version.
 */
const NAME = 'aio-downloads';
const LARGEST = 200 * 1024 * 1024;
/** For everything together. The oldest files go first. */
const TOTAL = 1024 * 1024 * 1024;
const UNUSED = 30 * 24 * 60 * 60 * 1000;

const addressOf = key => `https://stored.invalid/${encodeURIComponent(key)}`;
const infoOf = response => JSON.parse(decodeURIComponent(response.headers.get('X-Info')));

/** @returns {Promise<object|null>} null if this browser does not offer it, for example on a page without https */
export async function openStored(caches = globalThis.caches, total = TOTAL) {
	let cache;
	try {
		cache = await caches.open(NAME);
	} catch {
		return null;
	}

	async function all() {
		const list = [];
		for (const request of await cache.keys()) {
			const response = await cache.match(request);
			if (response) {
				list.push({ request, info: infoOf(response) });
			}
		}
		return list;
	}

	return {
		/** @returns {Promise<{info: {mark: string, size: number, filename: string, version: string}, bytes: () => Promise<Uint8Array>} | null>} */
		async get(key) {
			try {
				const response = await cache.match(addressOf(key));
				return response ? {
					info: infoOf(response),
					bytes: async () => new Uint8Array(await response.clone().arrayBuffer()),
				} : null;
			} catch {
				return null;
			}
		},
		/** Storing is only a bonus, so a full disk is no problem. */
		async put(key, bytes, info) {
			if (bytes.length > LARGEST) {
				return;
			}
			try {
				await cache.put(addressOf(key), new Response(bytes, {
					headers: { 'X-Info': encodeURIComponent(JSON.stringify({ ...info, size: bytes.length, saved: Date.now() })) },
				}));
				const list = (await all()).sort((a, b) => b.info.saved - a.info.saved);
				let sum = 0;
				for (const { request, info: { size } } of list) {
					sum += size;
					if (sum > total) {
						await cache.delete(request);
					}
				}
			} catch (error) {
				console.warn('Not stored in this browser:', error);
				await cache.delete(addressOf(key)).catch(() => {});
			}
		},
		async size() {
			return (await all()).reduce((sum, { info }) => sum + info.size, 0);
		},
		async tidy(now = Date.now()) {
			for (const { request, info } of await all()) {
				if (now - info.saved > UNUSED) {
					await cache.delete(request);
				}
			}
		},
		clear: () => caches.delete(NAME).then(async () => { cache = await caches.open(NAME); }),
	};
}
