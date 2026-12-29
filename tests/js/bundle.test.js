import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildBundle, findConflicts } from '#aio/bundle';
import { JSZip, load7z } from './vendor.js';

const fixture = name => new Uint8Array(readFileSync(new URL(`fixtures/${name}`, import.meta.url)));
const ascii = s => new TextEncoder().encode(s);
const reply = (body, status = 200, headers = {}) => new Response(body, { status, headers });

const item = (id, more = {}) => ({
	id, name: id.toUpperCase(), folder: '', filename: '', skipOuter: false, enabled: true,
	sources: { any: { type: 'url', unpack: true } },
	rules: { mode: 'keep-except', patterns: [], moves: [] }, ...more,
});

async function zipOf(files) {
	const zip = new JSZip();
	for (const [path, content] of Object.entries(files)) zip.file(path, content);
	return zip.generateAsync({ type: 'uint8array' });
}

/** Runs buildBundle against made-up replies: id -> a Response, or a list of them, or an Error. */
async function run(items, replies, options = {}) {
	const log = [], fetches = [], resolves = [], waits = [], failures = [];
	const queue = Object.fromEntries(Object.entries(replies).map(([id, r]) => [id, Array.isArray(r) ? [...r] : [r]]));
	const progress = [];
	const result = await buildBundle({
		onProgress: step => progress.push(step), signal: options.signal, preset: options.preset, sizeOf: options.sizeOf, forEditor: options.forEditor ?? true,
		slug: 'wii', data: { zipName: 'Wii-AIO', items }, items, choice: 'windows',
		onLog: line => log.push(line),
		onFailure: async list => { failures.push(list.map(f => [f.item.id, f.message])); return options.choices.shift(); },
		deps: {
			JSZip, load7z, repacked: options.repacked, idleSeconds: options.idleSeconds, stored: options.stored, markOf: options.markOf, start: options.start,
			now: () => new Date(2026, 11, 28),
			wait: async seconds => { waits.push(seconds); },
			resolve: async request => {
				resolves.push(request);
				const proxied = Boolean(options.proxied);
				return { filename: options.filename ?? `${request.item}.bin`, version: '1.0', address: `https://host.example/${request.item}`, downloadUrl: request.item, proxied, cachedAge: options.cachedAge, hash: options.hash, unsure: options.unsure };
			},
			fetch: async (url, init) => {
				fetches.push([url, init]);
				const next = queue[url].shift();
				if (next === 'silence') return new Promise(() => {});
				if (next instanceof Error) throw next;
				return next;
			},
		},
	});
	const files = {};
	if (result) {
		const zip = await JSZip.loadAsync(await result.blob.arrayBuffer());
		for (const f of Object.values(zip.files)) if (!f.dir) files[f.name] = await f.async('string');
	}
	return { result, files, log, text: log.map(l => l.text).join('\n'), fetches, resolves, waits, failures, progress };
}

test('downloads end up in one zip at the right paths', async () => {
	const r = await run(
		[item('a'), item('b', { folder: 'PC Tools/B', filename: 'tool.exe' }), item('c', { folder: 'wad' })],
		{ a: reply(fixture('demo.7z')), b: reply(ascii('MZ\0')), c: reply(ascii('raw')) },
	);
	assert.deepEqual(Object.keys(r.files).map(f => f.normalize('NFC')).sort(), ['PC Tools/B/tool.exe', 'apps/demo/boot.dol', 'apps/demo/ü.txt', 'wad/c.bin'].sort());
	assert.equal(r.files['PC Tools/B/tool.exe'], 'MZ\0');
	assert.equal(r.result.name, 'Wii-AIO-2026-12-28.zip');
	assert.ok(r.fetches.every(([, init]) => init.cache === 'no-store'));
});

test('an archive can stay packed', async () => {
	const zip = await zipOf({ 'x.txt': 'x' });
	const r = await run([item('a', { folder: 'PC Tools/A', filename: 'a.zip', sources: { linux: {}, windows: { unpack: false } } })], { a: reply(zip) });
	assert.deepEqual(Object.keys(r.files), ['PC Tools/A/a.zip']);
});

test('the lower download wins a shared path, whatever the letter case, and the log says so', async () => {
	const r = await run([item('a'), item('b')], { a: reply(await zipOf({ 'Apps/x': 'first' })), b: reply(await zipOf({ 'apps/x': 'second' })) });
	assert.deepEqual(r.files, { 'apps/x': 'second' });
	assert.match(r.text, /apps\/x is in A and B. The one from B is used/);
	assert.deepEqual(r.result.conflicts, [{ path: 'apps/x', items: ['A', 'B'] }]);
	assert.deepEqual(findConflicts([{ item: 'A', to: 'one' }, { item: 'B', to: 'two' }]), []);
});

test('a failure is asked about before a zip is made; retry repeats only what failed', async () => {
	const r = await run([item('a'), item('b')], { a: reply(ascii('a')), b: [reply('gone', 404), reply(ascii('b'))] }, { choices: ['retry'] });
	assert.deepEqual(r.failures.length, 1);
	assert.equal(r.failures[0][0][0], 'b');
	assert.match(r.failures[0][0][1], /404/);
	assert.deepEqual(r.fetches.map(f => f[0]), ['a', 'b', 'b']);
	assert.deepEqual(Object.keys(r.files).sort(), ['a.bin', 'b.bin']);
});

test('leaving out makes the zip without it, cancelling makes none', async () => {
	const skip = await run([item('a'), item('b')], { a: reply(ascii('a')), b: reply('', 500) }, { choices: ['skip'] });
	assert.deepEqual(Object.keys(skip.files), ['a.bin']);
	assert.match(skip.text, /left out.*B/i);
	const cancel = await run([item('a'), item('b')], { a: reply(ascii('a')), b: reply('', 500) }, { choices: ['cancel'] });
	assert.equal(cancel.result, null);
	const nothing = await run([item('b')], { b: reply('', 500) }, { choices: ['skip'] });
	assert.equal(nothing.result, null);
});

test('a web page instead of a file is a failure', async () => {
	const r = await run([item('a')], { a: reply('<!DOCTYPE html><title>Quota</title>') }, { choices: ['cancel'] });
	assert.match(r.failures[0][0][1], /The host sent a web page instead of the file/);
	const wanted = await run([item('a', { filename: 'help.html' })], { a: reply('<!DOCTYPE html>') });
	assert.deepEqual(Object.keys(wanted.files), ['help.html']);
});

test('a blocked direct download is tried twice, and never through this site', async () => {
	const short = await run([item('a')], { a: [new TypeError('Failed to fetch'), reply(ascii('a'))] });
	assert.deepEqual([short.files, short.waits], [{ 'a.bin': 'a' }, [2]]);
	const twice = await run([item('a')], { a: [new TypeError('x'), new TypeError('x')] }, { choices: ['cancel'] });
	assert.match(twice.failures[0][0][1], /could not be reached, or it refuses/);
	assert.deepEqual([twice.fetches.length, twice.resolves.length], [2, 1]);
});

test('when the proxy is busy the page waits, without looking the address up again', async () => {
	const busy = () => reply('', 503, { 'Retry-After': '5' });
	const r = await run([item('a')], { a: [busy(), busy(), reply(ascii('a'))] }, { proxied: true });
	assert.deepEqual(r.waits, [5, 5]);
	assert.equal(r.resolves.length, 1);
	assert.deepEqual(Object.keys(r.files), ['a.bin']);
	const never = await run([item('a')], { a: Array.from({ length: 120 }, busy) }, { proxied: true, choices: ['cancel'] });
	assert.equal(never.waits.reduce((a, b) => a + b), 480);
	assert.match(never.failures[0][0][1], /busy/);
});

test('a rule that matches nothing is a warning, no files at all is a failure', async () => {
	const rules = { mode: 'keep-except', patterns: ['gone/'], moves: [] };
	const warn = await run([item('a', { rules, skipOuter: true })], { a: reply(await zipOf({ x: '1' })) });
	const warnings = warn.log.filter(l => l.level === 'warning').map(l => l.text).join('\n');
	assert.match(warnings, /gone\//);
	assert.match(warnings, /outer folder/);
	const only = { mode: 'keep-only', patterns: ['apps/'], moves: [] };
	const none = await run([item('a', { rules: only })], { a: reply(await zipOf({ x: '1' })) }, { choices: ['cancel'] });
	assert.match(none.failures[0][0][1], /no files/i);
});

test('an archive that is packed differently now: visitors are warned, and the site is told once', async () => {
	const told = [];
	const options = { forEditor: false, repacked: (...what) => told.push(what) };
	const moves = { mode: 'keep-except', patterns: ['gone.txt'], moves: [{ from: 'old/', to: 'apps' }] };
	const r = await run([item('a', { rules: moves })], { a: reply(await zipOf({ 'new/x': '1' })) }, options);
	assert.deepEqual(told, [['wii', r.failures[0] ?? { ...item('a', { rules: moves }) }, 'windows']]);
	assert.match(r.log.filter(l => l.level === 'warning').map(l => l.text).join('\n'), /^A: its newest version is packed differently.*wrong place$/);
	assert.equal(r.result.warnings, 1);
	const none = await run([item('a', { rules: { mode: 'keep-only', patterns: ['apps/'], moves: [] } })], { a: reply(await zipOf({ x: '1' })) }, { ...options, choices: ['cancel'] });
	assert.equal(told.length, 2, 'also if nothing is left');
	assert.equal(none.failures.length, 1);
	await run([item('a', { rules: { ...moves, moves: [] } })], { a: reply(await zipOf({ x: '1' })) }, options);
	const file = { type: 'url', unpack: true };
	await run([item('a', { rules: moves, sources: { windows: file, linux: file } })], { a: reply(await zipOf({ x: '1' })) }, options);
	assert.equal(told.length, 2, 'not for a missing file that is left out anyway, and not if the rule may be for the file of another system');
});

test('the log has everything needed to find a problem', async () => {
	const r = await run([item('a')], { a: reply(ascii('abc')) });
	const line = r.log.find(l => l.text.includes('https://host.example/a')).text;
	for (const part of ['A', '1.0', '200', '3 bytes', ' s']) assert.ok(line.includes(part), part);
	assert.match(r.text, /a\.bin/);
});

test('the proxy says in its reply why it failed', async () => {
	const body = JSON.stringify({ code: 'aio_too_big', message: 'The file is larger than the limit of 500 MB.' });
	const r = await run([item('a')], { a: reply(body, 502, { 'Content-Type': 'application/json' }) }, { proxied: true, choices: ['cancel'] });
	assert.equal(r.failures[0][0][1], 'The file is larger than the limit of 500 MB.');
});

test('without a known name, the host names the file, or else the download', async () => {
	const named = reply(ascii('\0data'), 200, { 'Content-Disposition': "attachment; filename=\"download\"; filename*=UTF-8''cIOS%20%5B56%5D.wad" });
	const { result } = await run([item('a'), item('b')], { a: named, b: reply(ascii('data')) }, { filename: '', proxied: true });
	assert.deepEqual(result.entries.map(({ to }) => to), ['cIOS [56].wad', 'B']);
});

test('an empty reply is a failure', async () => {
	const r = await run([item('a')], { a: reply('') }, { choices: ['cancel'] });
	assert.match(r.failures[0][0][1], /empty file/);
});

test('a web page is noticed in every disguise', async () => {
	const pages = ['<!-- a --><!-- b -->\n<html>', '<?xml version="1.0"?><!DOCTYPE html PUBLIC "x">', '<head><title>x</title>', '<body>Sorry'];
	for (const page of pages) {
		const r = await run([item('a')], { a: reply(ascii(page)) }, { choices: ['cancel'] });
		assert.match(r.failures[0]?.[0][1] ?? 'no failure', /web page/, page);
	}
	const typed = await run([item('a')], { a: reply(ascii('Sorry'), 200, { 'Content-Type': 'text/html; charset=utf-8' }) }, { choices: ['cancel'] });
	assert.match(typed.failures[0]?.[0][1] ?? 'no failure', /web page/);
	const program = await run([item('a')], { a: reply(new Uint8Array([77, 90, 0, 0]), 200, { 'Content-Type': 'text/html' }) });
	assert.deepEqual(Object.keys(program.files), ['a.bin'], 'a host that calls everything text/html');
	const xml = await run([item('a')], { a: reply(ascii('<?xml version="1.0"?><!-- html --><app version="1">')) });
	assert.deepEqual(Object.keys(xml.files), ['a.bin']);
	const slow = performance.now();
	await run([item('a')], { a: reply(ascii('<!---->'.repeat(500))) });
	assert.ok(performance.now() - slow < 1000);
});

test('a text instead of an archive is a failure', async () => {
	const r = await run([item('a')], { a: reply(ascii('Too many requests')) }, { filename: 'app.zip', choices: ['cancel'] });
	assert.match(r.failures[0]?.[0][1] ?? 'no failure', /not an archive/);
});

test('the log says how old a stored copy is', async () => {
	const line = async cachedAge => (await run([item('a')], { a: reply(ascii('abc')) }, { proxied: true, cachedAge })).text;
	assert.match(await line(null), /\(through this site\)/);
	assert.match(await line(30), /\(stored on this site, checked less than a minute ago\)/);
	assert.match(await line(60), /checked 1 minute ago/);
	assert.match(await line(7200), /checked 2 hours ago/);
});

test('a time limit of the web server is no failure, the site goes on fetching', async () => {
	const gateway = status => reply('<html>Gateway Time-out</html>', status, { 'Content-Type': 'text/html' });
	const r = await run([item('a')], { a: [gateway(504), gateway(502), gateway(524), reply(ascii('a'))] }, { proxied: true });
	assert.deepEqual(r.waits, [5, 5, 5]);
	assert.deepEqual(Object.keys(r.files), ['a.bin']);
	const own = await run([item('a')], { a: reply(JSON.stringify({ message: 'The host answered with error 404.' }), 502) }, { proxied: true, choices: ['cancel'] });
	assert.match(own.failures[0][0][1], /error 404/);
	const direct = await run([item('a')], { a: gateway(504) }, { choices: ['cancel'] });
	assert.match(direct.failures[0][0][1], /error 504/);
});

test('waiting is shown, and never longer than 15 seconds at once', async () => {
	const r = await run([item('a')], { a: [reply('', 503, { 'Retry-After': '600' }), reply(ascii('a'))] }, { proxied: true });
	assert.deepEqual(r.waits, [15]);
	assert.ok(r.progress.some(step => step.active.some(({ waiting }) => waiting)));
});

test('a host that sends nothing is given up', async () => {
	const direct = await run([item('a')], { a: 'silence' }, { idleSeconds: 0.05, choices: ['cancel'] });
	assert.match(direct.failures[0][0][1], /sent nothing/);
	const proxied = await run([item('a')], { a: ['silence', reply(ascii('a'))] }, { idleSeconds: 0.05, proxied: true });
	assert.deepEqual(Object.keys(proxied.files), ['a.bin'], 'the site itself may still be fetching it');
});

test('stopping ends it at once, without a zip and without a failure', { timeout: 5000 }, async () => {
	const stopper = new AbortController();
	setTimeout(() => stopper.abort(), 30);
	const r = await run([item('a'), item('b')], { a: 'silence', b: reply(ascii('b')) }, { signal: stopper.signal });
	assert.equal(r.result, null);
	assert.deepEqual(r.failures, []);
	assert.deepEqual(r.fetches.map(([url]) => url), ['a', 'b']);
	assert.match(r.text, /Cancelled/);
});

test('progress tells how much has arrived', async () => {
	const r = await run([item('a')], { a: reply(ascii('abcdef'), 200, { 'Content-Length': '6' }) });
	const last = r.progress.filter(step => step.active.length).at(-1);
	assert.deepEqual(last.active, [{ name: 'A', received: 6, size: 6, waiting: false }]);
	const percents = r.progress.map(({ percent }) => percent);
	assert.deepEqual(percents, percents.toSorted((a, b) => a - b), 'never goes back');
	assert.deepEqual([r.progress.at(-1).phase, r.progress.at(-1).percent], ['zip', 100]);
});

test('warnings of an attempt that failed do not count any more', async () => {
	const r = await run([item('a')], { a: [reply(ascii('a'), 200, { 'X-AIO-Unsure': '1' })] }, { proxied: true });
	assert.equal(r.result.warnings, 1);
	const rejected = [reply('<!DOCTYPE html>', 200, { 'X-AIO-Unsure': '1' }), reply(ascii('a'))];
	assert.equal((await run([item('a')], { a: rejected }, { proxied: true, choices: ['retry'] })).result.warnings, 0);
	const rules = { mode: 'keep-except', patterns: ['gone/'], moves: [] };
	assert.equal((await run([item('a', { rules })], { a: reply(await zipOf({ x: '1' })) })).result.warnings, 1);
});

test('a text instead of a program is a failure', async () => {
	const r = await run([item('a')], { a: reply(ascii('Too many requests')) }, { filename: 'tool.exe', choices: ['cancel'] });
	assert.match(r.failures[0]?.[0][1] ?? 'no failure', /a text instead of the file/);
	const script = await run([item('a')], { a: reply(ascii('@echo off')) }, { filename: 'tool.bat' });
	assert.deepEqual(Object.keys(script.files), ['tool.bat']);
});

test('direct files are loaded side by side, files through this site one after the other', async () => {
	let direct = 0, site = 0;
	const most = { direct: 0, site: 0 };
	const slow = (body, kind) => new Response(new ReadableStream({ async start(controller) {
		if (kind === 'direct') most.direct = Math.max(most.direct, ++direct); else most.site = Math.max(most.site, ++site);
		await new Promise(done => setTimeout(done, 20));
		controller.enqueue(ascii(body)); controller.close();
		if (kind === 'direct') direct--; else site--;
	} }));
	const github = { any: { type: 'github', unpack: false } };
	const urls = Object.fromEntries('abcdef'.split('').map(id => [id, id]));
	const result = await buildBundle({
		slug: 'wii', data: { zipName: 'Z' }, choice: 'windows', onLog: () => {}, onFailure: async () => 'cancel',
		items: [...'abcdef'].map(id => item(id, id > 'c' ? { sources: github } : {})),
		deps: { JSZip, now: () => new Date(), wait: async () => {},
			resolve: async ({ item }) => ({ filename: urls[item], version: '', address: item, downloadUrl: item, proxied: item > 'c' }),
			fetch: async url => slow(url, url > 'c' ? 'site' : 'direct') },
	});
	assert.equal(result.entries.length, 6);
	assert.deepEqual(result.entries.map(({ to }) => to), [...'abcdef'], 'still in list order');
	assert.deepEqual(most, { direct: 3, site: 1 });
});

test('a copy that could not be checked is a warning', async () => {
	const looked = await run([item('a')], { a: reply(ascii('a')) }, { proxied: true, unsure: true, cachedAge: 7200 });
	assert.match(looked.text, /could not say whether there is a newer version. This one was still the newest 2 hours ago/);
	assert.equal(looked.result.warnings, 1);
	const sent = await run([item('a')], { a: reply(ascii('a'), 200, { 'X-AIO-Unsure': '3600' }) }, { proxied: true });
	assert.match(sent.text, /still the newest 1 hour ago/);
	assert.equal(sent.result.warnings, 1);
});

test('stop also works while something is looked up', { timeout: 3000 }, async () => {
	for (const what of ['start', 'markOf']) {
		const stopper = new AbortController();
		setTimeout(() => stopper.abort(new Error('stopped')), 30);
		const never = () => new Promise(() => {});
		const work = run([item('a', { sources: { any: { type: 'osc', slug: 'x', unpack: false } } })], { a: 'silence' }, { signal: stopper.signal, [what]: never, stored: { get: async () => null } });
		if (what === 'start') {
			await assert.rejects(work, /stopped/);
		} else {
			assert.equal((await work).result, null);
		}
	}
});

test('a zip that may not start says why', async () => {
	await assert.rejects(run([item('a')], {}, { start: async () => { throw new Error('You are rate limited'); } }), /rate limited/);
});

test('known sizes decide about the percent', async () => {
	const r = await run([item('a'), item('b')], { a: reply(ascii('a')), b: reply(ascii('b')) }, { sizeOf: ({ id }) => (id === 'a' ? 900 : 100) });
	const steps = r.progress.filter(({ phase, done }) => phase === 'download' && done === 1);
	assert.ok(steps.every(({ percent }) => percent > 80 || percent < 12), JSON.stringify(steps));
	assert.equal(r.progress.filter(({ phase }) => phase === 'download').at(-1).percent, 95);
});

test('a preset decides about the final zip', async () => {
	const preset = { name: 'P', items: ['a'], zipName: 'Mine', folder: '', rules: { mode: 'keep-except', patterns: ['docs/'], moves: [{ from: 'apps/', to: 'SD/apps' }] } };
	const files = { a: reply(await zipOf({ 'apps/x': '1', 'docs/y': '2' })) };
	const r = await run([item('a')], files, { preset });
	assert.deepEqual(Object.keys(r.files), ['SD/apps/x']);
	assert.match(r.result.name, /^Mine-2026/);
	const inside = await run([item('a')], { a: reply(ascii('a')) }, { preset: { ...preset, zipName: '', folder: 'Card' } });
	assert.deepEqual(Object.keys(inside.files), ['Card/a.bin']);
	assert.match(inside.result.name, /^Wii-AIO/);
	const none = { ...preset, rules: { mode: 'keep-only', patterns: ['x/'], moves: [] } };
	await assert.rejects(run([item('a')], { a: reply(ascii('a')) }, { preset: none }), /rules of the preset "P"/);
});

test('the rules of a preset leave alone what was ticked in addition', async () => {
	const preset = { name: 'P', items: ['a', 'c'], zipName: '', folder: 'Card', rules: { mode: 'keep-only', patterns: ['a.bin', 'gone/'], moves: [] } };
	const r = await run([item('a'), item('b')], { a: reply(ascii('a')), b: reply(ascii('b')) }, { preset });
	assert.deepEqual(Object.keys(r.files), ['Card/a.bin', 'Card/b.bin']);
	assert.equal(r.result.warnings, 0, 'a rule may be for something the visitor unticked');
	const other = await run([item('b')], { b: reply(ascii('b')) }, { preset });
	assert.deepEqual(Object.keys(other.files), ['Card/b.bin']);
	const all = await run([item('a')], { a: reply(ascii('a')) }, { preset: { ...preset, items: ['a'] } });
	assert.match(all.text, /Preset "P": the rule "gone\/" matches nothing any more/);
	assert.equal(all.result.warnings, 1);
	const visitor = await run([item('a')], { a: reply(ascii('a')) }, { preset: { ...preset, items: ['a'] }, forEditor: false });
	assert.equal(visitor.result.warnings, 0, 'visitors cannot do anything about it');
	const same = { mode: 'keep-except', patterns: [], moves: [{ from: 'a.bin', to: 'x' }, { from: 'b.bin', to: 'X' }] };
	const clash = await run([item('a'), item('b')], { a: reply(ascii('a')), b: reply(ascii('b')) }, { preset: { ...preset, items: ['a', 'b'], rules: same } });
	assert.match(clash.text, /puts 2 files there. The one from B is used/);
});
