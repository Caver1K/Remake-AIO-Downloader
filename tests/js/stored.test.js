import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchItem } from '#aio/download';
import { md5 } from '#aio/md5';
import { openStored } from '#aio/stored';
import { createHosts, createSizes, markFrom } from '#aio/sizes';
import { directTarget, needsSite, sourceKey } from '#aio/sources';

const ascii = text => new TextEncoder().encode(text);

/** The browser's CacheStorage, as small as possible. */
function fakeCaches({ full = false } = {}) {
	const all = new Map();
	const open = async name => {
		if (!all.has(name)) all.set(name, new Map());
		const map = all.get(name);
		return {
			keys: async () => [...map.keys()],
			match: async key => map.get(key)?.clone(),
			put: async (key, response) => { if (full) throw new DOMException('full', 'QuotaExceededError'); map.set(key, response); },
			delete: async key => map.delete(key),
		};
	};
	return { open, delete: async name => all.delete(name) };
}

const shopItem = { id: 'a', name: 'A', filename: '', sources: { any: { type: 'osc', slug: 'app', unpack: false } } };
const siteItem = { id: 'g', name: 'G', filename: '', sources: { any: { type: 'github', repo: 'a/b', asset: 'x', unpack: false } } };

/** Gets an item and counts what was really downloaded. */
async function setUp({ item, stored, hosts, target }) {
	const seen = [];
	const log = [];
	const get = async (body, headers = {}, status = 200) => {
		const { bytes, info } = await fetchItem({
			stored, markOf: hosts?.markOf, current: hosts?.current, wait: async () => {}, resolve: async () => target(),
			fetch: async (url, options) => { seen.push([url, options.cache]); return new Response(body, { status, headers }); },
		}, 'wii', item, 'windows', ({ text }) => log.push(text));
		return [new TextDecoder().decode(bytes), info.filename, info.version];
	};
	return { get, seen, log };
}

test('a file from the shop is kept, and only used while it is the newest', async () => {
	let archive = { hash: 'one', size: 3 };
	const stored = await openStored(fakeCaches());
	let time = 0;
	const hosts = createHosts({ now: () => time, shop: async () => [{ slug: 'app', assets: { archive } }] });
	const { get, seen, log } = await setUp({ item: shopItem, stored, hosts });
	assert.deepEqual(await get('old'), ['old', 'app.zip', '']);
	assert.deepEqual(await get('xxx'), ['old', 'app.zip', '']);
	assert.equal(seen.length, 1);
	assert.match(log.at(-1), /kept in this browser, still the newest/);
	archive = { hash: 'two', size: 3 };
	time += 61_000;
	assert.deepEqual(await get('new'), ['new', 'app.zip', ''], 'a new version is always downloaded');
	assert.equal(seen.length, 2);
	assert.equal(await stored.size(), 3);
});

/** The Homebrew App Store: a copy near the visitor, the main server behind it ("?t="), and the list with checksums. */
async function fromStore({ copy, main, list, stored = null }) {
	const seen = [];
	const log = [];
	const hosts = createHosts({ store: async name => { assert.equal(name, 'wiiu'); if (!list) throw new Error('down'); return [{ slug: 'app', hash: md5(ascii(list)), size: 2048 }]; } });
	const answer = body => (body === null ? new Response('', { status: 504 }) : new Response(body));
	const item = { id: 'h', name: 'H', filename: '', sources: { any: { type: 'hbas', store: 'wiiu', slug: 'app', unpack: false } } };
	const get = async () => new TextDecoder().decode((await fetchItem({
		stored, markOf: hosts.markOf, wait: async () => {},
		fetch: async url => { seen.push(url.replace(/\d+$/, '')); return answer(url.includes('?t=') ? main : copy); },
	}, 'wiiu', item, 'windows', ({ level, text }) => log.push(`${level}: ${text}`))).bytes);
	return { get, seen, log, hosts, source: item.sources.any };
}
const COPY = 'https://wiiu.cdn.fortheusers.org/zips/app.zip';

test('the Homebrew App Store works while its main server is down', async () => {
	const { get, seen, log, hosts, source } = await fromStore({ copy: 'new', main: null, list: 'new' });
	assert.equal(await get(), 'new');
	assert.deepEqual(seen, [COPY], 'the main server is not asked at all');
	assert.ok(!log.some(line => line.startsWith('warning')), log);
	assert.equal(await hosts.sizeOf(source), 2048);
});

test('an old copy of the Homebrew App Store is noticed', async () => {
	const { get, seen, log } = await fromStore({ copy: 'old', main: 'new', list: 'new' });
	assert.equal(await get(), 'new');
	assert.deepEqual(seen, [COPY, `${COPY}?t=`]);
	assert.ok(!log.some(line => line.startsWith('warning')), log);
	const down = await fromStore({ copy: 'old', main: null, list: 'new' });
	assert.equal(await down.get(), 'old');
	assert.match(down.log.join(), /warning: H: .*may not be the newest/);
});

test('a wrong checksum in the list of the store: its main server decides', async () => {
	const stored = await openStored(fakeCaches());
	const { get, seen, log } = await fromStore({ copy: 'same', main: 'same', list: 'something else', stored });
	assert.equal(await get(), 'same');
	assert.ok(!log.some(line => line.startsWith('warning')), log);
	await get();
	assert.equal(seen.length, 4, 'nothing tells when it changes, so it is not kept');
});

test('without the list of the store, its main server is asked right away', async () => {
	const { get, seen } = await fromStore({ copy: 'old', main: 'new', list: null });
	assert.equal(await get(), 'new');
	assert.deepEqual(seen, [`${COPY}?t=`]);
});

test('an app of the Homebrew App Store is kept in the browser while it is the newest', async () => {
	const stored = await openStored(fakeCaches());
	const first = await fromStore({ copy: 'one', main: null, list: 'one', stored });
	assert.equal(await first.get() + await first.get(), 'oneone');
	assert.equal(first.seen.length, 1);
	const later = await fromStore({ copy: 'two', main: null, list: 'two', stored });
	assert.equal(await later.get(), 'two');
});

test('a list that already has another version than its file server is a warning', async () => {
	const hosts = createHosts({ shop: async () => [{ slug: 'app', assets: { archive: { hash: 'one', size: 99 } } }] });
	const { get, log } = await setUp({ item: shopItem, stored: await openStored(fakeCaches()), hosts });
	await get('old');
	assert.match(log.join('\n'), /A: .*may not be the newest/);
});

test('an app of another list always comes from where that list has it now', async () => {
	let list = [{ slug: 'app', assets: { archive: { url: 'https://list/app-2.zip' } } }];
	let time = 0;
	const hosts = createHosts({ shop: async address => { assert.equal(address, 'https://list/apps'); return list; }, now: () => time });
	const extra = { ...shopItem, sources: { any: { type: 'osc', slug: 'app', list: 'https://list/apps', file: 'https://list/app-1.zip', unpack: false } } };
	const { get, seen } = await setUp({ item: extra, hosts });
	await get('new');
	assert.match(seen[0][0], /^https:\/\/list\/app-2\.zip\?t=/);
	list = [];
	time += 61_000;
	await assert.rejects(get('old'), /not in the app list any more/);
	assert.equal(seen.length, 1);
	assert.equal(sourceKey(extra.sources.any), sourceKey({ ...extra.sources.any, file: 'https://list/app-3.zip' }));
});

test('a file that has another mark now is never taken from the memory of the browser', async () => {
	const direct = { id: 'u', name: 'U', filename: '', sources: { any: { type: 'url', url: 'https://h/a', unpack: false } } };
	const stored = await openStored(fakeCaches());
	let date = 'Tue';
	const hosts = createHosts({ fetch: async () => new Response(null, { headers: { 'Content-Length': '3', ...(date && { 'Last-Modified': date }) } }) });
	const { get, seen } = await setUp({ item: direct, stored, hosts });
	await get('new', { 'Last-Modified': 'Tue', 'Content-Length': '3' });
	date = 'Mon'; // Put back to an older file.
	assert.equal((await get('old', { 'Last-Modified': 'Mon', 'Content-Length': '3' }))[0], 'old');
	date = '';
	await get('any');
	assert.deepEqual(seen.map(([, cache]) => cache), ['no-store', 'no-store', 'no-cache']);
});

test('nothing is kept if it does not fit the list, or if the host cannot tell', async () => {
	const stored = await openStored(fakeCaches());
	const wrong = createHosts({ shop: async () => [{ slug: 'app', assets: { archive: { hash: 'one', size: 99 } } }] });
	const { get, seen } = await setUp({ item: shopItem, stored, hosts: wrong });
	await get('old');
	await get('old');
	assert.equal(seen.length, 2);
	const down = createHosts({ shop: async () => { throw new Error('down'); } });
	const other = await setUp({ item: shopItem, stored, hosts: down });
	assert.equal((await other.get('new'))[0], 'new');
	assert.equal(await stored.size(), 0);
});

test('files through this site: the page says what it has', async () => {
	const stored = await openStored(fakeCaches());
	let hash = '';
	const target = () => ({ proxied: true, address: 'https://github.com/x', downloadUrl: 'https://site/file?ticket=t', filename: 'x', version: 'v1', hash });
	const { get, seen } = await setUp({ item: siteItem, stored, target });
	await get('one', { 'X-AIO-Hash': 'h1' });
	assert.deepEqual(await get(null, {}, 204), ['one', 'x', 'v1'], 'not changed');
	assert.equal(seen[1][0], 'https://site/file?ticket=t&have=h1');
	hash = 'h1';
	assert.equal((await get('never asked'))[0], 'one');
	assert.equal(seen.length, 2);
	hash = 'h2';
	assert.equal((await get('two', { 'X-AIO-Hash': 'h2' }))[0], 'two');
});

test('a browser that cannot store anything still works', async () => {
	assert.equal(await openStored(undefined), null);
	const stored = await openStored(fakeCaches({ full: true }));
	await stored.put('a', ascii('x'), { mark: 'm' });
	assert.equal(await stored.get('a'), null);
});

test('kept files can be deleted, and go after 30 days', async () => {
	const stored = await openStored(fakeCaches());
	await stored.put('a', ascii('xyz'), { mark: 'm' });
	await stored.tidy(Date.now() + 29 * 86400_000);
	assert.equal(await stored.size(), 3);
	await stored.tidy(Date.now() + 31 * 86400_000);
	assert.equal(await stored.size(), 0);
	await stored.put('a', ascii('xyz'), { mark: 'm' });
	await stored.clear();
	assert.equal(await stored.size(), 0);
});

test('addresses the browser knows by itself', () => {
	assert.match(directTarget({ type: 'osc', slug: 'app' }).downloadUrl, /contents\/app\/app\.zip\?t=\d+$/);
	assert.equal(directTarget({ type: 'hbas', store: 'switch', slug: 'x' }).downloadUrl, 'https://switch.cdn.fortheusers.org/zips/x.zip', 'the checksum says whether it is the newest');
	assert.equal(directTarget({ type: 'url', url: 'https://h/a/USB%5BX%5D%3A.wad?x=1' }).filename, 'USB[X]_.wad');
	assert.match(directTarget({ type: 'url', url: 'https://h/a?x=1', fresh: true }).downloadUrl, /\?x=1&t=\d+$/);
	assert.equal(directTarget({ type: 'url', url: 'https://h/a', proxy: true }), null);
	assert.ok(needsSite({ type: 'drive' }) && !needsSite({ type: 'osc' }));
	assert.equal(sourceKey({ type: 'x', slug: 'y', unpack: true }), sourceKey({ slug: 'y', unpack: false, type: 'x' }));
});

test('sizes: known, asked once, or unknown', async () => {
	let asked = 0;
	const hosts = createHosts({
		shop: async () => [{ slug: 'app', assets: { archive: { hash: 'x', size: 10 } } }],
		fetch: async (url, { method }) => { asked++; assert.equal(method, 'HEAD'); if (url.includes('bad')) throw new TypeError(); return new Response(null, { headers: { 'Content-Length': '5', 'Last-Modified': 'Mon' } }); },
	});
	const direct = url => ({ id: url, sources: { any: { type: 'url', url: `https://h/${url}` } } });
	const items = [shopItem, siteItem, direct('ok'), direct('bad')];
	const sizes = createSizes(hosts, { g: { any: 7 } });
	assert.deepEqual(sizes.total(items, 'windows'), { bytes: 7, complete: false });
	await sizes.load(items, 'windows');
	await sizes.load(items, 'windows');
	assert.equal(asked, 2);
	assert.deepEqual(sizes.total(items, 'windows'), { bytes: 22, complete: false });
	assert.deepEqual(sizes.total(items.slice(0, 3), 'windows'), { bytes: 22, complete: true });
	assert.equal(await hosts.markOf(direct('ok').sources.any), 'Mon 5');
	assert.equal(await hosts.markOf(direct('bad').sources.any), '');
	assert.equal(markFrom(new Response('', { headers: { 'Content-Length': '5' } })), '', 'a size alone proves nothing');
});

test('a host that never answers holds nothing up for long', { timeout: 3000 }, async () => {
	const never = () => new Promise(() => {});
	const hosts = createHosts({ shop: never, fetch: never, longest: 40 });
	const start = performance.now();
	const marks = [];
	for (let i = 0; i < 20; i++) {
		marks.push(await hosts.markOf({ type: 'osc', slug: `app${i}` }));
	}
	assert.ok(performance.now() - start < 400, 'all wait for the list only once');
	marks.push(await hosts.markOf({ type: 'url', url: 'https://h/x' }));
	assert.deepEqual([...new Set(marks)], ['']);
});

test('there is a limit for everything together, and the oldest files go first', async () => {
	const stored = await openStored(fakeCaches(), 10);
	for (const [key, size] of [['a', 4], ['b', 4], ['c', 4]]) {
		await stored.put(key, new Uint8Array(size), { mark: key });
		await new Promise(done => setTimeout(done, 3)); // So each has its own time.
	}
	assert.equal(await stored.get('a'), null);
	assert.deepEqual([(await stored.get('b')).info.mark, (await stored.get('c')).info.mark], ['b', 'c']);
	assert.equal(await stored.size(), 8);
});

test('an app of a store that goes through this site: the site says where it is, the list its size', async () => {
	const asked = [];
	const hosts = createHosts({ shop: async address => { asked.push(address); return [{ slug: 'app', assets: { archive: { url: 'https://list/app.zip', size: 77 } } }]; } });
	const source = { type: 'osc', slug: 'app', list: 'https://list/apps', file: 'https://list/app.zip', proxy: true, unpack: false };
	assert.equal(directTarget(source), null);
	assert.equal(await hosts.sizeOf(source), 77);
	assert.equal(await hosts.markOf(source), '');
	assert.equal(await hosts.current(source), source, 'the site looks it up itself');
	assert.deepEqual(asked, ['https://list/apps']);
});
