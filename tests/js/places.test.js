import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRules, suggestPattern } from '#aio/rules';
import { clash, moved, nameProblem, onlyNow, placesOf, rulesFromPlaces } from '#aio-admin/places';

const NEW = { folder: '', skipOuter: false, rules: { mode: 'keep-except', patterns: [], moves: [] } };
/** Rules for an archive after some files or folders were moved or left out. */
function after(paths, { moves = {}, out = [], item = NEW, mode = 'keep-except', ...more } = {}) {
	let { kept, places } = placesOf(paths, item);
	for (const [from, to] of Object.entries(moves)) {
		places = moved(places, file => places.get(file), from, to);
	}
	kept = new Set([...kept].filter(file => !out.some(path => (path.endsWith('/') ? file.startsWith(path) : file === path))));
	return rulesFromPlaces({ paths, kept, places, mode, item, ...more });
}
const to = (paths, answer) => applyRules(paths, answer).files.map(file => file.to);

test('nothing changed: no rules', () => {
	assert.deepEqual(after(['apps/x/boot.dol', 'readme.txt']), NEW);
});

test('a folder that moves is one rule, and fits the next version', () => {
	const answer = after(['tool_1.2/boot.dol', 'tool_1.2/data/a.bin', 'x.txt'], { moves: { 'tool_1.2/': 'apps/tool/' } });
	assert.deepEqual([answer.folder, answer.rules.moves], ['', [{ from: 'tool_*/', to: 'apps/tool' }]]);
	assert.deepEqual(to(['tool_1.3/boot.dol', 'tool_1.3/new.bin'], answer), ['apps/tool/boot.dol', 'apps/tool/new.bin']);
});

test('a single file: into a folder it keeps the name of each version, renamed it always gets the new name', () => {
	assert.deepEqual(after(['a/x-v1.0.wad', 'a/b.txt'], { moves: { 'a/x-v1.0.wad': 'wad/x-v1.0.wad' } }).rules.moves, [{ from: 'a/x-v*.wad', to: 'wad/' }]);
	assert.deepEqual(after(['a/x-v1.0.wad', 'a/b.txt'], { moves: { 'a/x-v1.0.wad': 'wad/x.wad' } }).rules.moves, [{ from: 'a/x-v*.wad', to: 'wad/x.wad' }]);
});

test('everything goes into one folder: no rule for each file, so new files go there too', () => {
	const paths = ['248.wad', '249.wad', '250.wad'];
	const answer = after(paths, { moves: { '248.wad': 'wad/248.wad', '249.wad': 'wad/249.wad', '250.wad': 'wad/250.wad' } });
	assert.deepEqual(answer, { ...NEW, folder: 'wad' });
	const other = after([...paths, 'read.me'], { item: answer, moves: { 'wad/read.me': 'read.me' } });
	assert.deepEqual([other.folder, other.rules.moves], ['wad', [{ from: 'read.me', to: '/' }]]);
	assert.deepEqual(to([...paths, 'read.me', '251.wad'], other), ['wad/248.wad', 'wad/249.wad', 'wad/250.wad', 'read.me', 'wad/251.wad']);
});

test('the contents of the one outer folder: whatever it is called in the next version', () => {
	const answer = after(['Custom IOS/248.wad', 'Custom IOS/doc/a.txt'], { moves: { 'Custom IOS/': 'wad/' } });
	assert.deepEqual(answer, { ...NEW, folder: 'wad', skipOuter: true });
	assert.deepEqual(to(['Renamed/249.wad'], answer), ['wad/249.wad']);
});

test('out of the folder of the download, renamed too', () => {
	const item = { ...NEW, folder: 'apps/tool' };
	const paths = ['boot.dol', 'meta.xml', 'icon.png', 'extra/save.bin'];
	const answer = after(paths, { item, moves: { 'apps/tool/extra/': 'saves/', 'apps/tool/icon.png': 'icon2.png' } });
	assert.equal(answer.folder, 'apps/tool');
	assert.deepEqual(answer.rules.moves, [{ from: 'extra/', to: '/saves' }, { from: 'icon.png', to: '/icon2.png' }]);
	assert.deepEqual(to(paths, answer), ['apps/tool/boot.dol', 'apps/tool/meta.xml', 'icon2.png', 'saves/save.bin']);
});

test('a preset never changes its folder, because it is also for what visitors add', () => {
	const item = { folder: 'Pack', rules: NEW.rules };
	const answer = after(['wad/x.wad'], { item, fixed: true, moves: { 'Pack/wad/': 'Pack/other/' } });
	assert.deepEqual([answer.folder, answer.rules.moves], ['Pack', [{ from: 'wad/', to: 'other' }]]);
	assert.deepEqual(after(['wad/x.wad'], { item: { ...item, folder: '' }, fixed: true, moves: { 'wad/': 'all/wad/' } }).folder, '');
});

test('the outer folder may be called anything in the next version', () => {
	const inside = ['Copy to SD/apps/tool/boot.dol', 'readme.txt', 'source/main.c'];
	const [now, next] = ['Tool v1.2 (final)', 'Something else'].map(outer => inside.map(path => `${outer}/${path}`));
	for (const mode of ['keep-except', 'keep-only']) {
		const answer = after(now, { mode, moves: { 'Tool v1.2 (final)/Copy to SD/apps/': 'apps/' }, out: ['Tool v1.2 (final)/readme.txt', 'Tool v1.2 (final)/source/'] });
		assert.deepEqual([answer.skipOuter, to(now, answer), to(next, answer)], [true, ['apps/tool/boot.dol'], ['apps/tool/boot.dol']], mode);
	}
	assert.deepEqual(after(now), NEW, 'nobody changed anything');
	assert.equal(after(['apps/a', 'apps/b'], { moves: { 'apps/a': 'a' } }).skipOuter, false, 'this is no wrapping');
});

test('rules that only fit this version', () => {
	const names = ['tool-1.0/a', 'tool-2.0/a'];
	assert.deepEqual(onlyNow(after(names, { out: ['tool-2.0/'] }).rules), ['tool-2.0/']);
	assert.deepEqual(onlyNow(after(['tool-1.0/a', 'b'], { out: ['tool-1.0/'] }).rules), []);
	assert.deepEqual(onlyNow({ patterns: [], moves: [{ from: 'x-v3.wad', to: 'wad/' }] }), ['x-v3.wad']);
});

test('left out: whole folders are one rule, and later files stay or not', () => {
	const paths = ['apps/x/boot.dol', 'src_1.0/a.c', 'src_1.0/b.c', 'LICENSE'];
	assert.deepEqual(after(paths, { out: ['src_1.0/', 'LICENSE'] }).rules, { mode: 'keep-except', patterns: ['src_*/', 'LICENSE'], moves: [] });
	assert.deepEqual(after(paths, { out: ['src_1.0/', 'LICENSE'], mode: 'keep-only' }).rules.patterns, ['apps/']);
	assert.deepEqual(after(['tool-1.0/a', 'tool-2.0/a'], { out: ['tool-2.0/'] }).rules.patterns, ['tool-2.0/'], 'a star would also hit the other folder');
});

test('a folder and some files in it go to different places', () => {
	const paths = ['a/1', 'a/2', 'a/3', 'a/sub/x', 'a/sub/y'];
	const answer = after(paths, { moves: { 'a/': 'apps/a/', 'apps/a/sub/': 'data/', 'data/y': 'z' } });
	assert.deepEqual(to(paths, answer), ['apps/a/1', 'apps/a/2', 'apps/a/3', 'data/x', 'z']);
});

test('random changes always end up as chosen', () => {
	let seed = 7;
	const random = max => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % max; };
	for (let round = 0; round < 400; round++) {
		const paths = [...new Set(Array.from({ length: 1 + random(9) }, () => Array.from({ length: 1 + random(3) }, () => ['a', 'b', 'tool-1.2', 'v3'][random(4)]).join('/') + `/f${random(5)}.bin`.slice(random(2))))]
			.filter((path, _, all) => !all.some(other => other !== path && other.startsWith(`${path}/`)));
		const item = { ...NEW, folder: ['', 'wad', 'apps/x'][random(3)], skipOuter: Boolean(random(2)) };
		let { kept, places } = placesOf(paths, item);
		for (let i = 0; i < 3; i++) {
			const from = [...places.values()][random(paths.length)];
			const parts = from.split('/');
			const cut = 1 + random(parts.length);
			const isFolder = cut < parts.length;
			const next = moved(places, file => places.get(file), parts.slice(0, cut).join('/') + (isFolder ? '/' : ''), ['', 'wad/', 'n/m/'][random(3)] + `x${i}${isFolder ? '/' : ''}`);
			places = clash({ kept, places }, { kept, places: next }) ? places : next;
		}
		kept = new Set(paths.filter((_, i) => i === 0 || random(3)));
		if (clash({ kept, places: new Map(paths.map(path => [path, path])) }, { kept, places })) {
			continue;
		}
		const answer = rulesFromPlaces({ paths, kept, places, mode: ['keep-except', 'keep-only'][random(2)], item });
		assert.deepEqual(new Map(applyRules(paths, answer).files.map(({ from, to }) => [from, to])), new Map([...kept].map(file => [file, places.get(file)]).sort((a, b) => paths.indexOf(a[0]) - paths.indexOf(b[0]))));
	}
});

test('the rules for the files of other systems stay', () => {
	const item = { folder: 'PC Tools', skipOuter: true, rules: { mode: 'keep-except', patterns: ['linux.txt'], moves: [{ from: 'tool.AppImage', to: 'bin/' }] } };
	const answer = after(['tool.exe', 'read.me'], { item, shared: true, out: ['read.me'] });
	assert.deepEqual(answer, { folder: 'PC Tools', skipOuter: true, rules: { mode: 'keep-except', patterns: ['read.me', 'linux.txt'], moves: [{ from: 'tool.AppImage', to: 'bin/' }] } });
	assert.deepEqual(after(['tool.exe', 'read.me'], { item, out: ['read.me'] }).rules, { mode: 'keep-except', patterns: ['read.me'], moves: [] }, 'with one file, old rules go');
});

test('two files at the same place are noticed, also with other letters', () => {
	const kept = new Set(['a', 'b']);
	const before = { kept, places: new Map([['a', 'a'], ['b', 'b']]) };
	assert.equal(clash(before, { kept, places: new Map([['a', 'x/F'], ['b', 'X/f']]) }), 'x/f');
	assert.equal(clash(before, before), '');
});

test('names', () => {
	assert.equal(nameProblem('Tool 1.wad'), '');
	for (const bad of ['', '..', 'a/b', 'a:b', 'end.']) {
		assert.notEqual(nameProblem(bad), '', bad);
	}
});

test('more kinds of version numbers become *, but nothing else', () => {
	assert.deepEqual(['Tool-v3/', 'loader-r1272.wad', 'app_20260131.zip', 'x v12.dol', 'IOS58.wad', '248.wad', 'driver64.dll', 'contents/420000000007E51A/', 'x64/', 'v3d/', 'r2pad.dol'].map(suggestPattern),
		['Tool-v*/', 'loader-r*.wad', 'app_*.zip', 'x v*.dol', 'IOS58.wad', '248.wad', 'driver64.dll', 'contents/420000000007E51A/', 'x64/', 'v3d/', 'r2pad.dol']);
});

const HAND = { folder: '', skipOuter: false, rules: { mode: 'keep-except', patterns: ['*.txt', 'docs*/'], moves: [{ from: '*.wad', to: 'wad/' }] } };
const HANDS = ['a.txt', 'b.txt', 'docs/x', 'one.wad', 'two.wad', 'boot.dol'];

test('rules by hand stay as they are if nobody changed anything', () => {
	assert.deepEqual(after(HANDS, { item: HAND }), HAND);
	const old = { ...NEW, rules: { mode: 'keep-except', patterns: ['Tool-1.2/', 'gone.txt'], moves: [] } };
	assert.deepEqual(after(['Tool-1.2/a', 'b', 'c/d'], { item: old }).rules.patterns, ['Tool-*/'], 'but what is gone goes, and a version number becomes *');
	assert.deepEqual(after(['Tool-1.2/a', 'b', 'c/d'], { item: old, shared: true }).rules.patterns, ['Tool-*/', 'gone.txt']);
});

test('rules by hand stay next to a change', () => {
	const answer = after(HANDS, { item: HAND, moves: { 'boot.dol': 'apps/x/boot.dol' } });
	assert.deepEqual(answer.rules, { mode: 'keep-except', patterns: ['*.txt', 'docs*/'], moves: [{ from: '*.wad', to: 'wad/' }, { from: 'boot.dol', to: 'apps/x/' }] });
	assert.deepEqual(to(['c.txt', 'docs2/x', 'three.wad', 'boot.dol', 'icon.png'], answer), ['wad/three.wad', 'apps/x/boot.dol', 'icon.png']);

	const kept = after(HANDS, { item: HAND, out: ['one.wad'] });
	assert.deepEqual(kept.rules, { mode: 'keep-except', patterns: ['*.txt', 'docs*/', 'one.wad'], moves: [{ from: '*.wad', to: 'wad/' }] });

	const other = after(HANDS, { item: HAND, moves: { 'wad/one.wad': 'one.wad' } });
	assert.deepEqual(to(HANDS, other), ['one.wad', 'wad/two.wad', 'boot.dol']);
	assert.deepEqual(other.rules.patterns, ['*.txt', 'docs*/']);
	const elsewhere = after(['a.txt', 'b.bin', 'c.bin', 'one.wad'], { item: { ...HAND, folder: 'x' }, moves: { 'x/': 'y/' } });
	assert.deepEqual(elsewhere, { ...HAND, folder: 'y', rules: { ...HAND.rules, patterns: ['*.txt'] } }, 'also if the whole folder has another name now');
});

test('a name that starts the same does not stop a rule from fitting the next version', () => {
	const paths = ['Tool-1.2/boot.dol', 'Tool-1.2-src/a.c'];
	const next = ['Tool-1.3/boot.dol', 'Tool-1.3-src/a.c'];
	const moves = { 'Tool-1.2/': 'tool/' };
	for (const mode of ['keep-except', 'keep-only']) {
		const answer = after(paths, { moves, out: ['Tool-1.2-src/'], mode });
		assert.deepEqual(to(next, answer), ['tool/boot.dol'], mode);
		assert.deepEqual(onlyNow(answer.rules), []);
	}
	const both = after(['Tool-1.2/a', 'Tool-1.2-themes/b'], { moves: { ...moves, 'Tool-1.2-themes/': 'themes/' } });
	assert.deepEqual(to(['Tool-1.3/a', 'Tool-1.3-themes/b'], both), ['tool/a', 'themes/b']);
	const exe = after(['Tool-1.2.exe', 'Tool-1.2-x64.exe'], { out: ['Tool-1.2.exe'] });
	assert.deepEqual(to(['Tool-1.3.exe', 'Tool-1.3-x64.exe'], exe), ['Tool-1.3-x64.exe']);
});

test('several files: another folder for one keeps the names in the others', () => {
	const item = { ...NEW, folder: 'PC', rules: { mode: 'keep-except', patterns: [], moves: [{ from: 'linux/tool.AppImage', to: '' }, { from: 'lib/', to: '' }] } };
	const answer = after(['tool.exe', 'bin/a.dll'], { item, shared: true, moves: { 'PC/': 'PC Tools/' } });
	assert.deepEqual(to(['linux/tool.AppImage', 'lib/a.so', 'x'], answer), ['PC/tool.AppImage', 'PC/a.so', 'PC Tools/x']);
});

test('a file cannot have the name of a folder', () => {
	const kept = new Set(['a', 'b']);
	const before = { kept, places: new Map([['a', 'apps/x'], ['b', 'readme']]) };
	assert.equal(clash(before, { kept, places: new Map([['a', 'apps/x'], ['b', 'Apps']]) }), 'apps');
	assert.equal(clash(before, before), '');
});

test('thousands of files in one folder do not take forever', () => {
	const paths = Array.from({ length: 3000 }, (_, i) => `codes/${String(i).padStart(5, '0')}.txt`);
	const start = performance.now();
	after(paths, { out: paths.filter((_, i) => i % 2) });
	assert.ok(performance.now() - start < 1500, `${performance.now() - start} ms`);
});
